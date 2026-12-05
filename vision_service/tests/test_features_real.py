"""Unit and regression tests for real feature extraction (Issue 1, 2, 3, 4).

Tests:
- Real FACS Action Unit extraction (AU4, AU7, AU26, AU43) and provenance.
- Real 6-point geometric EAR (Left, Right, Combined) and landmarks.
- Real experimental POS rPPG pipeline with SNR quality gating.
- Temporal sequence analysis (PERCLOS, blink rate, yawn frequency, trend slope).
"""
import builtins

import numpy as np
import pytest
from PIL import Image

from vision_service.face import FaceCrop, FaceSource
from vision_service.features import (
    MediaPipeFaceLandmarkerProvider,
    resolve_landmarker_model_path,
)
from vision_service.rppg import ExperimentalRppgProvider
from vision_service.status import SignalStatus
from vision_service.temporal import TemporalSequenceAnalyzer
import vision_service.features as features
import vision_service.rppg as rppg


@pytest.mark.parametrize('failure', ['missing_model', 'missing_native_library'])
def test_unavailable_landmarker_reports_provenance_without_crashing(monkeypatch, failure):
    original_import = builtins.__import__

    def import_without_mediapipe(name, *args, **kwargs):
        if name == 'mediapipe':
            raise OSError('libEGL.so.1: cannot open shared object file')
        return original_import(name, *args, **kwargs)

    monkeypatch.setattr(
        features,
        'resolve_landmarker_model_path',
        lambda path: None if failure == 'missing_model' else '/models/face_landmarker.task',
    )
    with monkeypatch.context() as patch:
        patch.setattr(builtins, '__import__', import_without_mediapipe)
        provider = MediaPipeFaceLandmarkerProvider()

    result = provider.extract(FaceCrop(image=None, source=FaceSource.NONE))
    assert not provider.available
    assert result.ear_status == SignalStatus.UNAVAILABLE
    assert result.au_status == SignalStatus.UNAVAILABLE
    assert result.ear is None
    assert result.au == {}
    assert result.landmarks is None


def test_mediapipe_landmarker_model_available():
    path = resolve_landmarker_model_path()
    assert path is not None, "face_landmarker.task must be present in Prelim_models/"
    provider = MediaPipeFaceLandmarkerProvider(model_path=path)
    assert provider.available is True


def test_mediapipe_landmarker_real_extraction():
    img_path = ".venv/lib/python3.12/site-packages/matplotlib/mpl-data/sample_data/grace_hopper.jpg"
    try:
        img = Image.open(img_path)
    except FileNotFoundError:
        pytest.skip("grace_hopper.jpg not found")

    rgb = np.array(img.convert("RGB"))
    crop = FaceCrop(image=rgb, source=FaceSource.MEDIAPIPE)

    provider = MediaPipeFaceLandmarkerProvider()
    assert provider.available
    res = provider.extract(crop)

    # 1. EAR checks
    assert res.ear_status == SignalStatus.LIVE
    assert res.ear is not None and 0.15 <= res.ear <= 0.45
    assert res.ear_left is not None and 0.15 <= res.ear_left <= 0.45
    assert res.ear_right is not None and 0.15 <= res.ear_right <= 0.45

    # 2. AU checks
    assert res.au_status == SignalStatus.LIVE
    for au_key in ("AU4", "AU7", "AU26", "AU43"):
        assert au_key in res.au, f"Missing {au_key} in FACS AU results"
        assert 0.0 <= res.au[au_key] <= 5.0, f"{au_key} out of 0-5 scale"
        assert au_key in res.au_normalized
        assert 0.0 <= res.au_normalized[au_key] <= 1.0

    # 3. Landmarks
    assert res.landmarks is not None
    assert len(res.landmarks) >= 468


def test_mediapipe_landmarker_no_face():
    # Blank black image
    blank = np.zeros((200, 200, 3), dtype=np.uint8)
    crop = FaceCrop(image=blank, source=FaceSource.CENTRE_CROP)

    provider = MediaPipeFaceLandmarkerProvider()
    res = provider.extract(crop)

    assert res.ear_status == SignalStatus.NOT_DETECTED
    assert res.au_status == SignalStatus.NOT_DETECTED
    assert res.ear is None
    assert len(res.au) == 0


def test_rppg_synthetic_pulse_recovery():
    provider = ExperimentalRppgProvider(min_window_samples=60)
    fs = 15.0
    duration_s = 5.0
    n_frames = int(duration_s * fs)
    target_bpm = 75.0
    freq_hz = target_bpm / 60.0  # 1.25 Hz

    # Feed frames with a periodic green channel oscillation
    for i in range(n_frames):
        t = 1000.0 + (i / fs)
        pulse = 0.05 * np.sin(2.0 * np.pi * freq_hz * (i / fs))
        # Create a synthetic skin patch (RGB: ~[180, 130, 110])
        patch = np.zeros((100, 100, 3), dtype=np.uint8)
        patch[:, :, 0] = 180
        patch[:, :, 1] = int(np.clip(130 * (1.0 + pulse), 0, 255))
        patch[:, :, 2] = 110

        crop = FaceCrop(image=patch, source=FaceSource.MEDIAPIPE)
        # Provide synthetic landmarks spanning the patch
        landmarks = [(float(x), float(y)) for x in np.linspace(10, 90, 478) for y in [50.0]][:478]
        res = provider.extract(crop, landmarks=landmarks, timestamp=t, session_id="test_pulse")

    assert res.bpm is not None
    assert abs(res.bpm - target_bpm) <= 4.0, f"Recovered BPM {res.bpm} deviated from target {target_bpm}"
    assert res.snr_db is not None and res.snr_db > 0.0
    assert res.status == SignalStatus.ESTIMATED


def test_rppg_insufficient_samples():
    provider = ExperimentalRppgProvider(min_window_samples=100)
    patch = np.zeros((100, 100, 3), dtype=np.uint8)
    crop = FaceCrop(image=patch, source=FaceSource.MEDIAPIPE)

    res = provider.extract(crop, timestamp=1.0, session_id="test_insuff")
    assert res.bpm is None
    assert res.status == SignalStatus.ESTIMATED
    assert res.quality == 0.0


def test_rppg_missing_scipy_reports_unavailable(monkeypatch):
    monkeypatch.setattr(rppg, 'HAS_SCIPY', False)
    provider = ExperimentalRppgProvider()
    result = provider.extract(FaceCrop(image=None, source=FaceSource.NONE))
    assert result.status == SignalStatus.UNAVAILABLE
    assert result.bpm is None


def test_temporal_sequence_analyzer():
    analyzer = TemporalSequenceAnalyzer(window_s=10.0)
    session_id = "sess_temp_test"

    # Simulate 30 frames at 10 fps (3 seconds)
    features = None
    for i in range(30):
        t = 1000.0 + (i * 0.1)
        # Periodic blink: every 10th frame has low EAR
        ear = 0.12 if (i % 10 == 0) else 0.32
        p_fatigue = 0.2 + (i * 0.01)  # slightly increasing trend
        yawn = (i > 25)

        features = analyzer.record_frame(
            session_id=session_id,
            ts=t,
            ear=ear,
            p_fatigue=p_fatigue,
            au={"AU4": 0.1, "AU7": 0.2, "AU26": 0.8 if yawn else 0.05, "AU43": 0.9 if ear < 0.2 else 0.1},
            is_yawning_class=yawn,
        )

    f_dict = features.as_dict()
    assert "perclos" in f_dict
    assert "blink_rate_bpm" in f_dict
    assert "mean_blink_duration_ms" in f_dict
    assert "microsleep_count" in f_dict
    assert "trend_slope" in f_dict
    assert f_dict["trend_slope"] > 0.0  # slope should be positive due to increasing p_fatigue
