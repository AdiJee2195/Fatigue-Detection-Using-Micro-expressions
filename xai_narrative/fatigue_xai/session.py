"""Per-operator session: frame in -> assessment/narrative events out.

Frame ingestion never waits for the LLM.  Narration runs as a background task;
a newer, more severe assessment pre-empts an in-flight narrative, a less severe
one is coalesced (latest wins) and runs when the current one finishes.
"""
from __future__ import annotations

import asyncio
import logging
import re
from collections import deque
from typing import Any, Awaitable, Callable, Deque, Dict, List, Optional, Union

from .db import get_session_db
from .narrative import NarrationPolicy, NarrativeService
from .rules import FacsRuleEngine, RuleConfig
from .schemas import LEVELS, Assessment, FrameTelemetry

log = logging.getLogger("fatigue_xai.session")

Emit = Callable[[Dict[str, Any]], Union[Awaitable[None], None]]

SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def is_valid_session_id(session_id: str) -> bool:
    """Validate that session ID matches safe identifier format without path traversal."""
    return bool(session_id and SESSION_ID_PATTERN.match(session_id))


def _rank(level: str) -> int:
    return LEVELS.index(level) if level in LEVELS else 99 if level == "UNKNOWN" else -1


class OperatorSession:
    def __init__(self, session_id: str, narrator: NarrativeService, emit: Optional[Emit] = None,
                 cfg: Optional[RuleConfig] = None, owner_id: Optional[str] = None):
        self.session_id = session_id
        self.engine = FacsRuleEngine(session_id, cfg)
        self.policy = NarrationPolicy()
        self.narrator = narrator
        self.emit = emit
        self.owner_id = owner_id
        self.narratives: Deque[Dict[str, Any]] = deque(maxlen=200)
        self._task: Optional[asyncio.Task] = None
        self._running_rank = -1
        self._pending: Optional[Assessment] = None

    @property
    def latest(self) -> Optional[Assessment]:
        return self.engine.history[-1] if self.engine.history else None

    async def _send(self, ev: Dict[str, Any]) -> None:
        if self.emit is None:
            return
        res = self.emit(ev)
        if asyncio.iscoroutine(res):
            await res

    async def on_frame(self, frame: FrameTelemetry) -> Optional[Assessment]:
        try:
            get_session_db().record_telemetry(self.session_id, frame.model_dump())
        except Exception as e:
            log.debug("Session %s failed to persist telemetry: %s", self.session_id, e)

        a = self.engine.ingest(frame)
        if a is None:
            return None

        try:
            get_session_db().record_assessment(self.session_id, a.model_dump())
        except Exception as e:
            log.debug("Session %s failed to persist assessment: %s", self.session_id, e)

        await self._send({"type": "assessment", "session_id": self.session_id,
                          "assessment": a.model_dump()})
        if self.policy.should_narrate(a):
            self._schedule(a)
        return a

    def _schedule(self, a: Assessment) -> None:
        r = _rank(a.risk_level)
        if self._task and not self._task.done():
            if r > self._running_rank:
                self._task.cancel()
                self._start(a)
            else:
                self._pending = a
            return
        self._start(a)

    def _start(self, a: Assessment) -> None:
        self._running_rank = _rank(a.risk_level)
        self._task = asyncio.create_task(self._run(a))

    async def _run(self, a: Assessment) -> None:
        try:
            async for ev in self.narrator.stream(a):
                if ev["type"] == "narrative_final":
                    self.narratives.append(ev)
                    try:
                        get_session_db().record_narrative(self.session_id, ev)
                    except Exception as e:
                        log.debug("Session %s failed to persist narrative: %s", self.session_id, e)
                await self._send(ev)
        except asyncio.CancelledError:
            await self._send({"type": "narrative_cancelled", "session_id": self.session_id})
            raise
        finally:
            nxt, self._pending = self._pending, None
            if nxt is not None and asyncio.current_task() is self._task:
                self._start(nxt)

    async def drain(self) -> None:
        """Wait for in-flight narration (tests / graceful shutdown)."""
        while self._task and not self._task.done():
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def close(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        try:
            get_session_db().end_session(self.session_id)
        except Exception:
            pass


class SessionRegistry:
    def __init__(self, narrator: NarrativeService, cfg: Optional[RuleConfig] = None):
        self.narrator, self.cfg = narrator, cfg
        self.sessions: Dict[str, OperatorSession] = {}

    def get(self, session_id: str, emit: Optional[Emit] = None, owner_id: Optional[str] = None) -> OperatorSession:
        s = self.sessions.get(session_id)
        if s is None:
            s = self.sessions[session_id] = OperatorSession(session_id, self.narrator, emit, self.cfg, owner_id=owner_id)
            try:
                get_session_db().upsert_session(session_id, user_id=owner_id)
            except Exception as e:
                log.debug("Failed to upsert session in db: %s", e)
        else:
            if emit is not None:
                s.emit = emit
            if owner_id is not None:
                s.owner_id = owner_id
                try:
                    get_session_db().upsert_session(session_id, user_id=owner_id)
                except Exception:
                    pass
        return s

    def drop(self, session_id: str, owner_id: Optional[str] = None) -> bool:
        s = self.sessions.get(session_id)
        if s is None:
            return False
        if owner_id is not None and s.owner_id is not None and s.owner_id != owner_id:
            return False
        try:
            get_session_db().end_session(session_id)
        except Exception:
            pass
        self.sessions.pop(session_id, None)
        return True
