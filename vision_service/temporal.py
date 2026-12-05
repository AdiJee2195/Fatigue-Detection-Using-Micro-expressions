"""Temporal sequence modeling and sliding-window feature aggregation.

Provides session-isolated rolling temporal feature analysis:
- PERCLOS (Percentage of Eye Closure time over rolling 30-60s window).
- Blink rate (blinks per minute) and mean blink duration (ms).
- Microsleep episode counting (sustained eye closures >= 1.5s).
- Yawn frequency and sustained yawning duration.
- Linear regression fatigue trend slope.
"""
from __future__ import annotations

import collections
import logging
import time
from dataclasses import dataclass, field
from typing import Deque, Dict, List, Optional

import numpy as np

log = logging.getLogger("vision_service.temporal")

# Eye closure threshold for EAR (Soukupova & Cech 2016 baseline)
DEFAULT_EAR_CLOSED_THRESHOLD = 0.21
# Duration thresholds (in seconds)
MICROSLEEP_MIN_DURATION_S = 1.5
YAWN_MIN_DURATION_S = 2.0
BLINK_MAX_DURATION_S = 0.8
BLINK_MIN_DURATION_S = 0.05

# Window depth (seconds)
ROLLING_WINDOW_S = 60.0


@dataclass
class TemporalFrameRecord:
    ts: float
    ear: Optional[float]
    is_closed: bool
    p_fatigue: float
    au4: float
    au7: float
    au26: float
    au43: float
    is_yawning: bool


@dataclass(frozen=True)
class TemporalFeatures:
    """Aggregated temporal metrics over the rolling window."""

    perclos: float = 0.0
    blink_rate_bpm: float = 0.0
    mean_blink_duration_ms: float = 0.0
    microsleep_count: int = 0
    yawn_frequency_bpm: float = 0.0
    trend_slope: float = 0.0
    window_duration_s: float = 0.0
    frame_count: int = 0

    def as_dict(self) -> Dict[str, float]:
        return {
            "perclos": round(self.perclos, 4),
            "blink_rate_bpm": round(self.blink_rate_bpm, 1),
            "mean_blink_duration_ms": round(self.mean_blink_duration_ms, 1),
            "microsleep_count": float(self.microsleep_count),
            "yawn_frequency_bpm": round(self.yawn_frequency_bpm, 2),
            "trend_slope": round(self.trend_slope, 5),
            "window_duration_s": round(self.window_duration_s, 1),
        }


class TemporalSequenceAnalyzer:
    """Session-isolated temporal feature tracker."""

    def __init__(self, window_s: float = ROLLING_WINDOW_S,
                 ear_threshold: float = DEFAULT_EAR_CLOSED_THRESHOLD) -> None:
        self.window_s = window_s
        self.ear_threshold = ear_threshold
        # session_id -> Deque[TemporalFrameRecord]
        self._buffers: Dict[str, Deque[TemporalFrameRecord]] = {}
        # session_id -> state variables for ongoing events
        self._closure_start: Dict[str, Optional[float]] = {}
        self._yawn_start: Dict[str, Optional[float]] = {}
        self._blinks: Dict[str, Deque[Tuple[float, float]]] = {}  # (end_ts, duration_s)
        self._last_active: Dict[str, float] = {}

    def reset_session(self, session_id: str) -> None:
        self._buffers.pop(session_id, None)
        self._closure_start.pop(session_id, None)
        self._yawn_start.pop(session_id, None)
        self._blinks.pop(session_id, None)
        self._last_active.pop(session_id, None)

    def record_frame(self, session_id: str, ts: float,
                     ear: Optional[float],
                     p_fatigue: float,
                     au: Optional[Dict[str, float]] = None,
                     is_yawning_class: bool = False) -> TemporalFeatures:
        now = time.time()
        self._last_active[session_id] = now

        # Prune dead sessions older than 15 mins
        for s, last_t in list(self._last_active.items()):
            if now - last_t > 900.0:
                self.reset_session(s)

        buf = self._buffers.setdefault(session_id, collections.deque())
        blinks_buf = self._blinks.setdefault(session_id, collections.deque())

        au_map = au or {}
        au4 = float(au_map.get("AU4", 0.0))
        au7 = float(au_map.get("AU7", 0.0))
        au26 = float(au_map.get("AU26", 0.0))
        au43 = float(au_map.get("AU43", 0.0))

        # Determine eye closure state (using EAR and/or AU43 eye closure)
        is_closed = False
        if ear is not None:
            is_closed = ear < self.ear_threshold
        elif au43 >= 2.5:
            is_closed = True

        # Determine yawning state (class prediction or AU26 jaw drop >= 2.5)
        is_yawn = is_yawning_class or (au26 >= 2.5)

        # Track eye closure state transitions (for blink and microsleep detection)
        closure_start = self._closure_start.get(session_id)
        if is_closed and closure_start is None:
            self._closure_start[session_id] = ts
        elif not is_closed and closure_start is not None:
            duration = ts - closure_start
            if BLINK_MIN_DURATION_S <= duration <= BLINK_MAX_DURATION_S:
                blinks_buf.append((ts, duration))
            self._closure_start[session_id] = None

        # Track yawning state transitions
        yawn_start = self._yawn_start.get(session_id)
        if is_yawn and yawn_start is None:
            self._yawn_start[session_id] = ts
        elif not is_yawn and yawn_start is not None:
            self._yawn_start[session_id] = None

        # Record this frame
        rec = TemporalFrameRecord(
            ts=ts,
            ear=ear,
            is_closed=is_closed,
            p_fatigue=p_fatigue,
            au4=au4,
            au7=au7,
            au26=au26,
            au43=au43,
            is_yawning=is_yawn,
        )
        buf.append(rec)

        # Evict records older than window_s
        cutoff = ts - self.window_s
        while buf and buf[0].ts < cutoff:
            buf.popleft()
        while blinks_buf and blinks_buf[0][0] < cutoff:
            blinks_buf.popleft()

        return self._compute_metrics(session_id, buf, blinks_buf, ts)

    def _compute_metrics(self, session_id: str,
                         buf: Deque[TemporalFrameRecord],
                         blinks: Deque[Tuple[float, float]],
                         current_ts: float) -> TemporalFeatures:
        if not buf or len(buf) < 2:
            return TemporalFeatures(frame_count=len(buf))

        n = len(buf)
        t_span = max(1.0, buf[-1].ts - buf[0].ts)

        # 1. PERCLOS: fraction of frames where eyes were closed
        closed_frames = sum(1 for r in buf if r.is_closed)
        perclos = closed_frames / float(n)

        # 2. Blink Rate and Mean Blink Duration
        blink_count = len(blinks)
        blink_rate_bpm = (blink_count / t_span) * 60.0
        mean_blink_ms = (float(np.mean([d for _, d in blinks])) * 1000.0) if blink_count > 0 else 0.0

        # 3. Microsleep Episode Detection: closure segments >= 1.5s
        microsleeps = 0
        closure_run_s = 0.0
        for i in range(1, n):
            dt = buf[i].ts - buf[i - 1].ts
            if buf[i].is_closed and dt < 1.0:
                closure_run_s += dt
                if closure_run_s >= MICROSLEEP_MIN_DURATION_S:
                    microsleeps += 1
                    closure_run_s = 0.0
            else:
                closure_run_s = 0.0

        # Current ongoing closure
        c_start = self._closure_start.get(session_id)
        if c_start is not None and (current_ts - c_start) >= MICROSLEEP_MIN_DURATION_S:
            microsleeps += 1

        # 4. Yawn Frequency
        yawn_frames = sum(1 for r in buf if r.is_yawning)
        yawn_freq_bpm = (yawn_frames / float(n)) * 60.0 if n > 0 else 0.0

        # 5. Trend Slope: Linear regression on p_fatigue over time
        times = np.array([r.ts for r in buf])
        f_vals = np.array([r.p_fatigue for r in buf])
        times_rel = times - times[0]
        denom = np.sum((times_rel - np.mean(times_rel)) ** 2)
        if denom > 1e-4:
            slope = float(np.sum((times_rel - np.mean(times_rel)) * (f_vals - np.mean(f_vals))) / denom)
        else:
            slope = 0.0

        return TemporalFeatures(
            perclos=perclos,
            blink_rate_bpm=blink_rate_bpm,
            mean_blink_duration_ms=mean_blink_ms,
            microsleep_count=microsleeps,
            yawn_frequency_bpm=yawn_freq_bpm,
            trend_slope=slope,
            window_duration_s=t_span,
            frame_count=n,
        )
