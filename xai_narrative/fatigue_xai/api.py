"""FastAPI service: the integration surface for the Java Spring Boot gateway.

WebSocket  /ws/{session_id}
    in : one JSON FrameTelemetry per message (session_id taken from the URL)
    out: {"type": "assessment" | "narrative_start" | "narrative_chunk" |
                  "narrative_retry" | "narrative_final" | "narrative_cancelled" | "error", ...}
REST
    POST /v1/narrative/preview      stateless: list of frames -> assessment + narrative (Postman friendly)
    GET  /v1/sessions/{id}/assessment
    GET  /v1/sessions/{id}/narratives?limit=20
    GET  /health

UI contract: ``narrative_chunk`` text is PROVISIONAL.  Replace whatever has been
streamed with ``narrative_final.text`` (validated, or the deterministic fallback).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import uuid
from contextlib import asynccontextmanager
from dataclasses import replace
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError

from .config import ConfigError, load_env_file
from .db import get_session_db
from .errors import REASON_INVALID_TELEMETRY_FRAME
from .events import NarrativeQueue
from .llm import OllamaClient, llm_from_env
from .narrative import NarrativeConfig, NarrativeService
from .rules import FacsRuleEngine, RuleConfig
from .schemas import FrameTelemetry
from .security import (
    AUTH_ENABLED,
    TokenRequest,
    TokenResponse,
    UserClaims,
    create_access_token,
    get_current_user_optional,
    verify_session_ownership,
    verify_token,
)
from .session import SessionRegistry, is_valid_session_id

log = logging.getLogger("fatigue_xai.api")

load_env_file()


def build_registry(llm=None, use_env_llm: bool = True, rule_cfg: Optional[RuleConfig] = None,
                   narrative_cfg: Optional[NarrativeConfig] = None) -> SessionRegistry:
    load_env_file()
    if llm is None and use_env_llm:
        llm = llm_from_env()
    cfg_path = os.getenv("RULES_JSON")
    if rule_cfg is None and cfg_path:
        rule_cfg = RuleConfig.from_json(cfg_path)
    return SessionRegistry(NarrativeService(llm, narrative_cfg), rule_cfg)


class PreviewRequest(BaseModel):
    frames: List[FrameTelemetry]


def create_app(registry: Optional[SessionRegistry] = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.registry = registry or build_registry()
        llm = app.state.registry.narrator.llm
        if isinstance(llm, OllamaClient) and not await llm.is_up():
            log.warning("Ollama not reachable at %s - narratives will use the deterministic template fallback.",
                        llm.base_url)
        yield
        for s in list(app.state.registry.sessions.values()):
            await s.close()

    app = FastAPI(title="Fatigue Narrative XAI Service", version="0.1.0", lifespan=lifespan)

    allowed_origins = [o.strip() for o in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173,http://127.0.0.1:3000"
    ).split(",") if o.strip()]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    async def health() -> Dict[str, Any]:
        """Liveness plus the narrative provider's *observed* state.

        Only Ollama is actively probed: it is local and free. An external provider
        (Groq) is never probed here — an orchestrator polling every 10 s would spend
        the operator's quota to answer a question the last real call already
        answered. ``provider`` therefore reports what was observed.
        """
        reg: SessionRegistry = app.state.registry
        llm = reg.narrator.llm
        up = await llm.is_up() if isinstance(llm, OllamaClient) else None
        provider_status = reg.narrator.provider_status()
        return {
            "status": "ok",
            "llm": reg.narrator.provider_name() or "none",
            "llm_reachable": up,
            "provider": provider_status.as_dict() if provider_status else {
                "enabled": False, "model": None,
                "reason": "no provider configured (NARRATIVE_LLM=none)",
                "calls": 0, "failures": 0, "last_error_kind": None,
                "last_error_at": None, "last_error_message": None, "last_ok_at": None,
            },
            "sessions": len(reg.sessions),
        }

    @app.websocket("/ws/{session_id}")
    async def ws_endpoint(ws: WebSocket, session_id: str, token: Optional[str] = Query(None)) -> None:
        if not is_valid_session_id(session_id):
            await ws.close(code=1003, reason="invalid session id format")
            return

        user_claims = None
        if token:
            try:
                user_claims = verify_token(token)
            except HTTPException:
                await ws.close(code=1008, reason="invalid or expired token")
                return
        elif AUTH_ENABLED:
            await ws.close(code=1008, reason="authentication required")
            return

        await ws.accept()
        reg: SessionRegistry = app.state.registry
        conn_id = uuid.uuid4().hex
        owner_id = user_claims.user_id if user_claims else conn_id
        queue = NarrativeQueue()

        async def emit(ev: Dict[str, Any]) -> None:
            queue.put_nowait(ev)

        async def sender() -> None:
            while True:
                event = await queue.get()
                if event is None:
                    return
                await ws.send_json(event)

        sess = reg.get(session_id, emit, owner_id=owner_id)
        send_task = asyncio.create_task(sender())
        try:
            while True:
                raw = await ws.receive_text()
                try:
                    data = json.loads(raw)
                    data["session_id"] = session_id
                    frame = FrameTelemetry(**data)
                except (json.JSONDecodeError, ValidationError, TypeError) as e:
                    await emit({
                        "type": "error",
                        "reason": REASON_INVALID_TELEMETRY_FRAME,
                        "message": "invalid telemetry frame",
                        "detail": str(e)[:300],
                    })
                    continue
                await sess.on_frame(frame)
        except WebSocketDisconnect:
            pass
        finally:
            queue.close()
            send_task.cancel()
            if sess.owner_id == owner_id:
                await sess.close()
                reg.drop(session_id, owner_id=owner_id)

    @app.post("/v1/auth/token", response_model=TokenResponse)
    async def login_for_token(req: TokenRequest) -> TokenResponse:
        """Issue an HMAC-SHA256 JWT access token for REST/WebSocket access."""
        if not req.username:
            raise HTTPException(400, "Username required")
        expires_in = 86400
        token = create_access_token(
            subject=req.username,
            role=req.role or "operator",
            expires_in=expires_in,
        )
        return TokenResponse(
            access_token=token,
            token_type="bearer",
            expires_in=expires_in,
            user_id=req.username,
            role=req.role or "operator",
        )

    # -------------------------------------------------------- Historical persistence endpoints (Issue 5 & 6)
    @app.get("/v1/history/sessions")
    async def list_history_sessions(
        limit: int = 50,
        offset: int = 0,
        user: Optional[UserClaims] = Depends(get_current_user_optional),
    ) -> List[Dict[str, Any]]:
        db = get_session_db()
        user_filter = user.user_id if user and user.role != "admin" else None
        return db.list_sessions(limit=min(limit, 200), offset=offset, user_id=user_filter)

    @app.get("/v1/history/sessions/{session_id}")
    async def get_history_session(
        session_id: str,
        user: Optional[UserClaims] = Depends(get_current_user_optional),
    ) -> Dict[str, Any]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        db = get_session_db()
        sess = db.get_session(session_id)
        if not sess:
            raise HTTPException(404, "session not found in history")
        if user and sess.get("user_id"):
            verify_session_ownership(sess["user_id"], user)
        return sess

    @app.get("/v1/history/sessions/{session_id}/telemetry")
    async def get_history_telemetry(
        session_id: str,
        limit: int = 500,
        offset: int = 0,
        user: Optional[UserClaims] = Depends(get_current_user_optional),
    ) -> List[Dict[str, Any]]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        db = get_session_db()
        sess = db.get_session(session_id)
        if sess and user and sess.get("user_id"):
            verify_session_ownership(sess["user_id"], user)
        return db.get_telemetry_history(session_id, limit=min(limit, 1000), offset=offset)

    @app.get("/v1/history/sessions/{session_id}/narratives")
    async def get_history_narratives(
        session_id: str,
        limit: int = 50,
        user: Optional[UserClaims] = Depends(get_current_user_optional),
    ) -> List[Dict[str, Any]]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        db = get_session_db()
        sess = db.get_session(session_id)
        if sess and user and sess.get("user_id"):
            verify_session_ownership(sess["user_id"], user)
        return db.get_narratives_history(session_id, limit=min(limit, 200))

    @app.delete("/v1/history/sessions/{session_id}")
    async def delete_history_session(
        session_id: str,
        user: Optional[UserClaims] = Depends(get_current_user_optional),
    ) -> Dict[str, Any]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        db = get_session_db()
        sess = db.get_session(session_id)
        if sess and user and sess.get("user_id"):
            verify_session_ownership(sess["user_id"], user)
        deleted = db.delete_session(session_id)
        if not deleted:
            raise HTTPException(404, "session not found")
        return {"status": "deleted", "session_id": session_id}

    @app.post("/v1/narrative/preview")
    async def preview(req: PreviewRequest) -> Dict[str, Any]:
        reg: SessionRegistry = app.state.registry
        if not req.frames:
            raise HTTPException(422, "frames must not be empty")
        cfg = replace(reg.cfg or RuleConfig(), assess_every_s=0.0)
        engine = FacsRuleEngine(req.frames[0].session_id, cfg)
        a = None
        for f in req.frames:
            a = engine.ingest(f) or a
        if a is None:
            raise HTTPException(422, "not enough frames to produce an assessment")
        final = await reg.narrator.narrate(a)
        return {"assessment": a.model_dump(), "narrative": final}

    @app.get("/v1/sessions/{session_id}/assessment")
    async def get_assessment(session_id: str) -> Dict[str, Any]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        s = app.state.registry.sessions.get(session_id)
        if not s or not s.latest:
            raise HTTPException(404, "no assessment yet for this session")
        return s.latest.model_dump()

    @app.get("/v1/sessions/{session_id}/narratives")
    async def get_narratives(session_id: str, limit: int = 20) -> List[Dict[str, Any]]:
        if not is_valid_session_id(session_id):
            raise HTTPException(400, "invalid session id format")
        s = app.state.registry.sessions.get(session_id)
        if not s:
            raise HTTPException(404, "unknown session")
        return list(s.narratives)[-max(1, min(limit, 200)):]

    return app


app = create_app()

if __name__ == "__main__":  # pragma: no cover
    import sys

    import uvicorn

    from .config import resolve_host, resolve_port

    # Validate before importing anything heavy. A bad port must produce one
    # readable line and exit 2 — "your configuration is wrong" — rather than a
    # ValueError traceback from inside uvicorn, or a silent bind to a random port
    # that the gateway can never find. See fatigue_xai/config.py for both cases.
    try:
        host, port = resolve_host(), resolve_port()
    except ConfigError as e:
        print(f"fatigue_xai: configuration error: {e}", file=sys.stderr)
        raise SystemExit(2) from None

    log.info("serving narrative XAI on %s:%s", host, port)
    uvicorn.run("fatigue_xai.api:app", host=host, port=port)
