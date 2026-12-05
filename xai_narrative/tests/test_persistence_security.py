"""Unit and regression tests for Session Persistence (Issue 5) and Auth/Security (Issue 6)."""
import os
import tempfile
import time
import pytest
from fastapi.testclient import TestClient

from fatigue_xai.api import create_app
from fatigue_xai.db import SessionDatabase
from fatigue_xai.schemas import FrameTelemetry
from fatigue_xai.security import (
    UserClaims,
    create_access_token,
    verify_session_ownership,
    verify_token,
)


def test_jwt_create_and_verify():
    token = create_access_token(subject="driver-42", role="operator", expires_in=3600)
    claims = verify_token(token)
    assert claims.user_id == "driver-42"
    assert claims.role == "operator"
    assert claims.exp > time.time()


def test_jwt_expired_token():
    token = create_access_token(subject="driver-42", role="operator", expires_in=-10)
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc_info:
        verify_token(token)
    assert exc_info.value.status_code == 401
    assert "expired" in str(exc_info.value.detail).lower()


def test_session_ownership_enforcement():
    driver_claims = UserClaims(user_id="driver-1", role="operator", exp=time.time() + 100, iat=time.time())
    other_claims = UserClaims(user_id="driver-2", role="operator", exp=time.time() + 100, iat=time.time())
    admin_claims = UserClaims(user_id="admin-user", role="admin", exp=time.time() + 100, iat=time.time())

    # Driver 1 owns session "driver-1" -> should pass
    verify_session_ownership("driver-1", driver_claims)

    # Admin accessing session "driver-1" -> should pass
    verify_session_ownership("driver-1", admin_claims)

    # Driver 2 accessing session "driver-1" -> should raise 403 Forbidden
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc_info:
        verify_session_ownership("driver-1", other_claims)
    assert exc_info.value.status_code == 403


def test_sqlite_persistence_survives_restart():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = os.path.join(tmpdir, "test_sessions.db")

        # 1. First "service lifetime"
        db1 = SessionDatabase(db_path=db_path)
        db1.upsert_session(session_id="restart-sess-1", user_id="operator-99")
        db1.record_telemetry("restart-sess-1", {
            "ts": 1700000000.0,
            "p_fatigue": 0.45,
            "ear": 0.28,
            "ear_left": 0.29,
            "ear_right": 0.27,
            "au": {"AU4": 1.2, "AU7": 0.5},
            "rppg_bpm": 72.0,
            "risk_score": 0.45,
            "mode": "onnx",
        })
        db1.record_assessment("restart-sess-1", {
            "ts": 1700000000.0,
            "risk_level": "MODERATE",
            "p_fatigue_smoothed": 0.45,
            "findings": [{"id": "droop", "label": "Eyelid droop"}],
        })
        db1.record_narrative("restart-sess-1", {
            "ts": 1700000000.0,
            "headline": "Moderate fatigue warning",
            "explanation": "Driver shows early eyelid droop.",
            "provenance": "live",
        })
        # Simulate shutdown
        db1.close()

        # 2. Second "service lifetime" (after restart)
        db2 = SessionDatabase(db_path=db_path)
        sess = db2.get_session("restart-sess-1")
        assert sess is not None
        assert sess["session_id"] == "restart-sess-1"
        assert sess["user_id"] == "operator-99"
        assert sess["frame_count"] == 1
        assert sess["peak_risk"] == 0.45

        # Check telemetry survived
        telemetry = db2.get_telemetry_history("restart-sess-1")
        assert len(telemetry) == 1
        assert telemetry[0]["ear"] == 0.28
        assert telemetry[0]["au"] == {"AU4": 1.2, "AU7": 0.5}

        # Check narratives survived
        narratives = db2.get_narratives_history("restart-sess-1")
        assert len(narratives) == 1
        assert narratives[0]["headline"] == "Moderate fatigue warning"

        db2.close()


def test_api_auth_and_history_endpoints():
    from fatigue_xai.api import build_registry
    from fatigue_xai.llm import ScriptedLLM

    reg = build_registry(llm=ScriptedLLM(["Test assessment narrative"]), use_env_llm=False)
    app = create_app(reg)
    with TestClient(app) as client:
        # 1. Login to get token
        login_resp = client.post("/v1/auth/token", json={"username": "test_driver", "role": "operator"})
        assert login_resp.status_code == 200
        token_data = login_resp.json()
        assert "access_token" in token_data
        token = token_data["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 2. Ingest telemetry into session preview
        from fatigue_xai.simulator import generate
        frames, *_ = generate("drift_to_microsleep")
        sample_frames = [f.model_dump() for f in frames if f.ts <= 184]
        frame_resp = client.post("/v1/narrative/preview", json={"frames": sample_frames})
        assert frame_resp.status_code == 200
        preview_data = frame_resp.json()
        assert "assessment" in preview_data
        assert "narrative" in preview_data

        # 3. Query history endpoints
        history_resp = client.get("/v1/history/sessions", headers=headers)
        assert history_resp.status_code == 200
        sessions = history_resp.json()
        assert isinstance(sessions, list)

        # 4. Delete session
        # Create an explicit test session in db to delete
        from fatigue_xai.db import get_session_db
        get_session_db().upsert_session("del-sess-1", user_id="test_driver")
        del_resp = client.delete("/v1/history/sessions/del-sess-1", headers=headers)
        assert del_resp.status_code == 200
        assert del_resp.json()["status"] == "deleted"
