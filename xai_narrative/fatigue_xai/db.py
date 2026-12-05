"""Durable SQLite persistence for sessions, telemetry, assessments, and narratives (Issue 5).

Operates in WAL (Write-Ahead Logging) mode with foreign keys enabled to ensure:
- Zero data loss across service restarts.
- High-throughput non-blocking concurrent writes.
- Cascading referential integrity.
- Full time-series queryability for session history, replay, and XAI provenance.
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

log = logging.getLogger("fatigue_xai.db")

DEFAULT_DB_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fatigue_sessions.db"
)


class SessionDatabase:
    """Thread-safe SQLite storage for fatigue monitoring sessions."""

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or os.getenv("FATIGUE_DB_PATH") or os.getenv("SQLITE_DB_PATH") or DEFAULT_DB_PATH
        self._lock = threading.RLock()
        self._conn = None
        self._init_db()

    def _get_connection(self) -> sqlite3.Connection:
        if self._conn is None:
            # Ensure parent directory exists
            db_dir = os.path.dirname(os.path.abspath(self.db_path))
            if db_dir and not os.path.exists(db_dir):
                os.makedirs(db_dir, exist_ok=True)

            conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=10.0)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            self._conn = conn
        return self._conn

    def _init_db(self) -> None:
        """Create tables and indexes if they do not exist."""
        with self._lock:
            conn = self._get_connection()
            with conn:
                conn.executescript("""
                    CREATE TABLE IF NOT EXISTS sessions (
                        session_id TEXT PRIMARY KEY,
                        user_id TEXT,
                        start_time REAL NOT NULL,
                        end_time REAL,
                        status TEXT NOT NULL DEFAULT 'active',
                        client_info TEXT,
                        frame_count INTEGER NOT NULL DEFAULT 0,
                        peak_risk REAL NOT NULL DEFAULT 0.0,
                        ear_sum REAL NOT NULL DEFAULT 0.0,
                        ear_count INTEGER NOT NULL DEFAULT 0,
                        created_at REAL NOT NULL,
                        updated_at REAL NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS telemetry_records (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        session_id TEXT NOT NULL,
                        ts REAL NOT NULL,
                        p_fatigue REAL,
                        ear REAL,
                        ear_left REAL,
                        ear_right REAL,
                        au_json TEXT,
                        rppg_bpm REAL,
                        rppg_quality REAL,
                        temporal_features_json TEXT,
                        risk_score REAL,
                        mode TEXT,
                        mode_class TEXT,
                        face_detected INTEGER NOT NULL DEFAULT 1,
                        created_at REAL NOT NULL,
                        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS assessments (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        session_id TEXT NOT NULL,
                        ts REAL NOT NULL,
                        risk_level TEXT NOT NULL,
                        score REAL NOT NULL,
                        triggers_json TEXT,
                        guard_applied INTEGER NOT NULL DEFAULT 0,
                        raw_level TEXT,
                        confidence TEXT,
                        created_at REAL NOT NULL,
                        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS narratives (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        session_id TEXT NOT NULL,
                        ts REAL NOT NULL,
                        headline TEXT NOT NULL,
                        explanation TEXT NOT NULL,
                        provenance TEXT NOT NULL,
                        guard_passed INTEGER NOT NULL DEFAULT 1,
                        model_id TEXT,
                        created_at REAL NOT NULL,
                        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
                    );

                    CREATE INDEX IF NOT EXISTS idx_telemetry_session_ts ON telemetry_records(session_id, ts);
                    CREATE INDEX IF NOT EXISTS idx_assessments_session_ts ON assessments(session_id, ts);
                    CREATE INDEX IF NOT EXISTS idx_narratives_session_ts ON narratives(session_id, ts);
                    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
                """)
            log.info("Database initialized with WAL mode at %s", self.db_path)

    # ------------------------------------------------------------- Session lifecycle
    def upsert_session(self, session_id: str, user_id: Optional[str] = None,
                       status: str = "active", client_info: Optional[str] = None,
                       start_time: Optional[float] = None) -> Dict[str, Any]:
        now = time.time()
        st = start_time if start_time is not None else now
        with self._lock:
            conn = self._get_connection()
            with conn:
                row = conn.execute("SELECT * FROM sessions WHERE session_id = ?", (session_id,)).fetchone()
                if row is None:
                    conn.execute("""
                        INSERT INTO sessions (session_id, user_id, start_time, status, client_info, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    """, (session_id, user_id, st, status, client_info, now, now))
                else:
                    conn.execute("""
                        UPDATE sessions
                        SET updated_at = ?,
                            user_id = COALESCE(?, user_id),
                            status = COALESCE(?, status),
                            client_info = COALESCE(?, client_info)
                        WHERE session_id = ?
                    """, (now, user_id, status, client_info, session_id))
            return self.get_session(session_id) or {}

    def end_session(self, session_id: str) -> None:
        now = time.time()
        with self._lock:
            conn = self._get_connection()
            with conn:
                conn.execute("""
                    UPDATE sessions
                    SET status = 'completed', end_time = ?, updated_at = ?
                    WHERE session_id = ?
                """, (now, now, session_id))

    def record_telemetry(self, session_id: str, frame_data: Dict[str, Any]) -> None:
        now = time.time()
        ts = frame_data.get("ts", now)
        p_fatigue = frame_data.get("p_fatigue")
        ear = frame_data.get("ear")
        ear_left = frame_data.get("ear_left")
        ear_right = frame_data.get("ear_right")
        au = frame_data.get("au")
        au_json = json.dumps(au) if au else None
        rppg_bpm = frame_data.get("rppg_bpm")
        rppg_quality = frame_data.get("rppg_quality")
        temporal = frame_data.get("temporal_features")
        temporal_json = json.dumps(temporal) if temporal else None
        risk_score = frame_data.get("risk_score") or p_fatigue or 0.0
        mode = frame_data.get("mode")
        mode_class = frame_data.get("mode_class")
        face_detected = 1 if frame_data.get("face_detected", True) else 0

        with self._lock:
            conn = self._get_connection()
            with conn:
                # Ensure parent session exists
                sess = conn.execute("SELECT session_id, peak_risk, frame_count, ear_sum, ear_count FROM sessions WHERE session_id = ?",
                                    (session_id,)).fetchone()
                if sess is None:
                    conn.execute("""
                        INSERT INTO sessions (session_id, start_time, status, created_at, updated_at)
                        VALUES (?, ?, 'active', ?, ?)
                    """, (session_id, ts, now, now))
                    current_peak = 0.0
                    current_frames = 0
                    current_ear_sum = 0.0
                    current_ear_count = 0
                else:
                    current_peak = sess["peak_risk"]
                    current_frames = sess["frame_count"]
                    current_ear_sum = sess["ear_sum"]
                    current_ear_count = sess["ear_count"]

                # Insert telemetry
                conn.execute("""
                    INSERT INTO telemetry_records (
                        session_id, ts, p_fatigue, ear, ear_left, ear_right, au_json,
                        rppg_bpm, rppg_quality, temporal_features_json, risk_score,
                        mode, mode_class, face_detected, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (session_id, ts, p_fatigue, ear, ear_left, ear_right, au_json,
                      rppg_bpm, rppg_quality, temporal_json, risk_score, mode,
                      mode_class, face_detected, now))

                # Update session aggregate stats
                new_peak = max(current_peak, float(risk_score))
                new_frames = current_frames + 1
                new_ear_sum = current_ear_sum + (float(ear) if ear is not None else 0.0)
                new_ear_count = current_ear_count + (1 if ear is not None else 0)

                conn.execute("""
                    UPDATE sessions
                    SET frame_count = ?, peak_risk = ?, ear_sum = ?, ear_count = ?, updated_at = ?
                    WHERE session_id = ?
                """, (new_frames, new_peak, new_ear_sum, new_ear_count, now, session_id))

    def record_assessment(self, session_id: str, assessment_data: Dict[str, Any]) -> None:
        now = time.time()
        ts = assessment_data.get("ts", now)
        risk_level = assessment_data.get("risk_level", "LOW")
        score = assessment_data.get("p_fatigue_smoothed", assessment_data.get("p_fatigue_now", 0.0))
        triggers = assessment_data.get("findings", [])
        triggers_json = json.dumps(triggers) if triggers else None
        guard_applied = 1 if assessment_data.get("early_drift") or assessment_data.get("confidence") == "low" else 0
        raw_level = assessment_data.get("raw_level", risk_level)
        confidence = assessment_data.get("confidence", "medium")

        with self._lock:
            conn = self._get_connection()
            with conn:
                conn.execute("""
                    INSERT INTO assessments (
                        session_id, ts, risk_level, score, triggers_json, guard_applied,
                        raw_level, confidence, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (session_id, ts, risk_level, score, triggers_json, guard_applied,
                      raw_level, confidence, now))

    def record_narrative(self, session_id: str, narrative_data: Dict[str, Any]) -> None:
        now = time.time()
        ts = narrative_data.get("ts", now)
        headline = narrative_data.get("headline", "")
        explanation = narrative_data.get("explanation", narrative_data.get("narrative", ""))
        provenance = narrative_data.get("provenance", narrative_data.get("mode_class", "unknown"))
        guard_passed = 1 if narrative_data.get("guard_passed", True) else 0
        model_id = narrative_data.get("model_id", "rules_engine")

        with self._lock:
            conn = self._get_connection()
            with conn:
                conn.execute("""
                    INSERT INTO narratives (
                        session_id, ts, headline, explanation, provenance, guard_passed,
                        model_id, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, (session_id, ts, headline, explanation, provenance, guard_passed,
                      model_id, now))

    # ----------------------------------------------------------------- Queries
    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            conn = self._get_connection()
            row = conn.execute("SELECT * FROM sessions WHERE session_id = ?", (session_id,)).fetchone()
            if row is None:
                return None
            d = dict(row)
            d["avg_ear"] = round(d["ear_sum"] / d["ear_count"], 4) if d["ear_count"] > 0 else None
            return d

    def list_sessions(self, limit: int = 50, offset: int = 0,
                      user_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            conn = self._get_connection()
            if user_id:
                cursor = conn.execute("""
                    SELECT * FROM sessions
                    WHERE user_id = ?
                    ORDER BY start_time DESC
                    LIMIT ? OFFSET ?
                """, (user_id, limit, offset))
            else:
                cursor = conn.execute("""
                    SELECT * FROM sessions
                    ORDER BY start_time DESC
                    LIMIT ? OFFSET ?
                """, (limit, offset))
            rows = cursor.fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["avg_ear"] = round(d["ear_sum"] / d["ear_count"], 4) if d["ear_count"] > 0 else None
                out.append(d)
            return out

    def get_telemetry_history(self, session_id: str, limit: int = 500,
                              offset: int = 0) -> List[Dict[str, Any]]:
        with self._lock:
            conn = self._get_connection()
            cursor = conn.execute("""
                SELECT * FROM telemetry_records
                WHERE session_id = ?
                ORDER BY ts ASC
                LIMIT ? OFFSET ?
            """, (session_id, limit, offset))
            out = []
            for r in cursor.fetchall():
                d = dict(r)
                if d.get("au_json"):
                    try:
                        d["au"] = json.loads(d["au_json"])
                    except Exception:
                        d["au"] = {}
                else:
                    d["au"] = {}
                if d.get("temporal_features_json"):
                    try:
                        d["temporal_features"] = json.loads(d["temporal_features_json"])
                    except Exception:
                        d["temporal_features"] = None
                else:
                    d["temporal_features"] = None
                out.append(d)
            return out

    def get_narratives_history(self, session_id: str, limit: int = 50) -> List[Dict[str, Any]]:
        with self._lock:
            conn = self._get_connection()
            cursor = conn.execute("""
                SELECT * FROM narratives
                WHERE session_id = ?
                ORDER BY ts DESC
                LIMIT ?
            """, (session_id, limit))
            return [dict(r) for r in cursor.fetchall()]

    def delete_session(self, session_id: str) -> bool:
        with self._lock:
            conn = self._get_connection()
            with conn:
                cur = conn.execute("DELETE FROM sessions WHERE session_id = ?", (session_id,))
                return cur.rowcount > 0

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None


# Global singleton instance
_global_db: Optional[SessionDatabase] = None


def get_session_db() -> SessionDatabase:
    global _global_db
    if _global_db is None:
        _global_db = SessionDatabase()
    return _global_db
