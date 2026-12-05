"""Locate the sibling ``xai_narrative`` package.

The ONNX classifier reuses ``fatigue_xai.cv_adapter`` rather than copying its
preprocessing and softmax, so there is exactly one definition of how logits
become probabilities. That reuse needs ``fatigue_xai`` importable.
"""
from __future__ import annotations

import os
import sys
from typing import Optional

#: Environment override, useful when the deployment layout differs from the repo.
PATH_ENV = "XAI_NARRATIVE_PATH"


def ensure_xai_narrative_importable() -> str:
    """Put the directory containing ``fatigue_xai/`` on ``sys.path`` and return it."""
    if "fatigue_xai" in sys.modules:
        return sys.modules["fatigue_xai"].__path__[0] if hasattr(
            sys.modules["fatigue_xai"], "__path__") else ""

    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.getenv(PATH_ENV, ""),
        os.path.join(os.path.dirname(here), "xai_narrative"),
        os.path.abspath(os.path.join(here, "..", "xai_narrative")),
        "/app/xai_narrative",
    ]
    for candidate in candidates:
        if candidate and os.path.isdir(os.path.join(candidate, "fatigue_xai")):
            if candidate not in sys.path:
                sys.path.insert(0, candidate)
            return candidate
    raise ImportError(
        "could not locate the xai_narrative package (the directory containing "
        f"fatigue_xai/); set {PATH_ENV} to it"
    )


def resolve_default_model_path(path: Optional[str] = None) -> str:
    """Resolve ONNX model path, respecting explicit paths or searching known locations."""
    if path:
        return path

    env_path = os.getenv("FATIGUE_ONNX")
    if env_path and os.path.isfile(env_path):
        return env_path

    here = os.path.dirname(os.path.abspath(__file__))
    repo_root = os.path.abspath(os.path.join(here, ".."))

    candidates = [
        os.path.join(repo_root, "Prelim_models", "efficientnet_fatigue.onnx"),
        os.path.join(repo_root, "models", "efficientnet_fatigue.onnx"),
        os.path.join(repo_root, "xai_narrative", "models", "efficientnet_fatigue.onnx"),
        "Prelim_models/efficientnet_fatigue.onnx",
        "models/efficientnet_fatigue.onnx",
        "/models/efficientnet_fatigue.onnx",
        "/app/models/efficientnet_fatigue.onnx",
        "/app/Prelim_models/efficientnet_fatigue.onnx",
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c

    return env_path or "Prelim_models/efficientnet_fatigue.onnx"


def resolve_landmarker_model_path(path: Optional[str] = None) -> Optional[str]:
    """Resolve MediaPipe face_landmarker.task model path."""
    if path and os.path.isfile(path):
        return path

    env_path = os.getenv("FACE_LANDMARKER_MODEL")
    if env_path and os.path.isfile(env_path):
        return env_path

    here = os.path.dirname(os.path.abspath(__file__))
    repo_root = os.path.abspath(os.path.join(here, ".."))

    candidates = [
        os.path.join(repo_root, "Prelim_models", "face_landmarker.task"),
        os.path.join(repo_root, "models", "face_landmarker.task"),
        "Prelim_models/face_landmarker.task",
        "models/face_landmarker.task",
        "/models/face_landmarker.task",
        "/app/models/face_landmarker.task",
        "/app/Prelim_models/face_landmarker.task",
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c

    return None
