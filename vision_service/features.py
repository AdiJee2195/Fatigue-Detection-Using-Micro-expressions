"""Feature extraction: face crop -> EAR, FACS AU intensities, rPPG.

Each provider declares what it can genuinely produce and reports the provenance of
every value through :class:`~vision_service.status.SignalStatus`.

The guiding rule: **never fabricate a measurement**. The project's central claim is
that eyelid droop and facial strain appear *before* a classifier's fatigue
probability rises. An invented EAR or AU would manufacture that claim, so a provider
that cannot measure returns nothing and says so.
"""
from __future__ import annotations

import logging
import math
import os
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Protocol, Sequence, Tuple

import numpy as np

from .face import FaceCrop
from .status import SignalStatus

log = logging.getLogger("vision_service.features")

# MediaPipe FaceMesh landmark indices for the 6-point eye model
# (Soukupova & Cech, "Real-Time Eye Blink Detection using Facial Landmarks", 2016).
LEFT_EYE = (33, 160, 158, 133, 153, 144)
RIGHT_EYE = (362, 385, 387, 263, 373, 380)

# FACS Action Units scale
AU_MAX_SCALE = 5.0


@dataclass(frozen=True)
class EarAuResult:
    """What an EAR/AU provider managed to measure for one frame."""

    ear: Optional[float] = None
    ear_left: Optional[float] = None
    ear_right: Optional[float] = None
    au: Dict[str, float] = field(default_factory=dict)
    au_normalized: Dict[str, float] = field(default_factory=dict)
    landmarks: Optional[List[Tuple[float, float]]] = None
    ear_status: SignalStatus = SignalStatus.UNAVAILABLE
    au_status: SignalStatus = SignalStatus.NOT_CONFIGURED


@dataclass(frozen=True)
class RppgResult:
    """Heart rate from remote photoplethysmography, or an explanation of its absence."""

    bpm: Optional[float] = None
    status: SignalStatus = SignalStatus.NOT_CONFIGURED
    quality: Optional[float] = None
    sample_count: int = 0
    snr_db: Optional[float] = None


class EarAuProvider(Protocol):
    """Measures eye openness and FACS action-unit intensities from a face crop."""

    name: str

    def extract(self, crop: FaceCrop) -> EarAuResult:
        ...


class RppgProvider(Protocol):
    """Measures heart rate from a face crop (or reports that it cannot)."""

    name: str

    def extract(self, crop: FaceCrop, landmarks: Optional[List[Tuple[float, float]]] = None,
                timestamp: Optional[float] = None) -> RppgResult:
        ...


class UnavailableEarAuProvider:
    """The default: no EAR, no AU intensities, and it says so."""

    name = "unavailable"

    def extract(self, crop: FaceCrop) -> EarAuResult:
        return EarAuResult()


from .paths import resolve_landmarker_model_path


class MediaPipeFaceLandmarkerProvider:
    """Real facial landmark detection, geometric EAR, and FACS Action Units.

    Uses Google MediaPipe FaceLandmarker with blendshape regression.
    Extracts:
    - 478 3D landmarks for real geometric EAR (left eye, right eye, combined).
    - FACS AU4 (Brow Lowerer / frown) from browDownLeft/Right.
    - FACS AU7 (Lid Tightener / squint) from eyeSquintLeft/Right.
    - FACS AU43 (Eyes Closed / blink) from eyeBlinkLeft/Right.
    - FACS AU26 (Jaw Drop / mouth open) from jawOpen.

    Both 0-5 FACS standard intensity scale and 0-1 normalized activation are produced.
    """

    name = "mediapipe-facelandmarker"

    def __init__(self, model_path: Optional[str] = None) -> None:
        self._detector = None
        self._mp = None
        self.model_path = resolve_landmarker_model_path(model_path)

        if not self.model_path:
            log.warning("MediaPipeFaceLandmarkerProvider: face_landmarker.task not found; falling back")
            return

        try:
            import mediapipe as mp
            from mediapipe.tasks import python
            from mediapipe.tasks.python import vision

            base_options = python.BaseOptions(model_asset_path=self.model_path)
            options = vision.FaceLandmarkerOptions(
                base_options=base_options,
                output_face_blendshapes=True,
                output_facial_transformation_matrixes=False,
                num_faces=1,
            )
            self._detector = vision.FaceLandmarker.create_from_options(options)
            self._mp = mp
            log.info("MediaPipe FaceLandmarker loaded successfully from %s", self.model_path)
        except Exception as e:
            log.warning("MediaPipe FaceLandmarker failed to initialize (%s)", e)
            self._detector = None

    @property
    def available(self) -> bool:
        return self._detector is not None

    def extract(self, crop: FaceCrop) -> EarAuResult:
        if self._detector is None:
            return EarAuResult(
                ear_status=SignalStatus.MODEL_UNAVAILABLE,
                au_status=SignalStatus.MODEL_UNAVAILABLE,
            )

        if not crop.detected or crop.image is None:
            return EarAuResult(
                ear_status=SignalStatus.NOT_DETECTED,
                au_status=SignalStatus.NOT_DETECTED,
            )

        img_arr = np.ascontiguousarray(crop.image, dtype=np.uint8)
        if len(img_arr.shape) != 3 or img_arr.shape[2] != 3:
            return EarAuResult(
                ear_status=SignalStatus.NOT_DETECTED,
                au_status=SignalStatus.NOT_DETECTED,
            )

        h, w = img_arr.shape[:2]
        if h <= 0 or w <= 0:
            return EarAuResult(
                ear_status=SignalStatus.NOT_DETECTED,
                au_status=SignalStatus.NOT_DETECTED,
            )

        try:
            mp_img = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=img_arr)
            res = self._detector.detect(mp_img)
        except Exception as e:
            log.debug("FaceLandmarker detection error: %s", e)
            return EarAuResult(
                ear_status=SignalStatus.NOT_DETECTED,
                au_status=SignalStatus.NOT_DETECTED,
            )

        if not res or not res.face_landmarks or len(res.face_landmarks) == 0:
            return EarAuResult(
                ear_status=SignalStatus.NOT_DETECTED,
                au_status=SignalStatus.NOT_DETECTED,
            )

        # 478 landmarks scaled to pixel dimensions
        raw_lms = res.face_landmarks[0]
        pts = [(lm.x * w, lm.y * h) for lm in raw_lms]

        ear_l = eye_aspect_ratio(pts, LEFT_EYE)
        ear_r = eye_aspect_ratio(pts, RIGHT_EYE)
        if ear_l is None or ear_r is None:
            ear = None
            ear_status = SignalStatus.NOT_DETECTED
        else:
            ear = round((ear_l + ear_r) / 2.0, 4)
            ear_status = SignalStatus.LIVE

        # Extract FACS Action Units from blendshapes
        au_dict: Dict[str, float] = {}
        au_norm_dict: Dict[str, float] = {}
        au_status = SignalStatus.NOT_CONFIGURED

        if res.face_blendshapes and len(res.face_blendshapes) > 0:
            b_map = {b.category_name: b.score for b in res.face_blendshapes[0]}

            # AU4: Brow Lowerer (browDownLeft, browDownRight)
            au4_norm = (b_map.get("browDownLeft", 0.0) + b_map.get("browDownRight", 0.0)) / 2.0
            # AU7: Lid Tightener (eyeSquintLeft, eyeSquintRight)
            au7_norm = (b_map.get("eyeSquintLeft", 0.0) + b_map.get("eyeSquintRight", 0.0)) / 2.0
            # AU43: Eyes Closed (eyeBlinkLeft, eyeBlinkRight)
            au43_norm = (b_map.get("eyeBlinkLeft", 0.0) + b_map.get("eyeBlinkRight", 0.0)) / 2.0
            # AU26: Jaw Drop (jawOpen)
            au26_norm = b_map.get("jawOpen", 0.0)

            au_norm_dict = {
                "AU4": round(float(au4_norm), 4),
                "AU7": round(float(au7_norm), 4),
                "AU26": round(float(au26_norm), 4),
                "AU43": round(float(au43_norm), 4),
            }

            # Map to 0-5 FACS intensity scale
            au_dict = {
                k: round(min(AU_MAX_SCALE, max(0.0, v * AU_MAX_SCALE)), 2)
                for k, v in au_norm_dict.items()
            }
            au_status = SignalStatus.LIVE

        return EarAuResult(
            ear=ear,
            ear_left=round(ear_l, 4) if ear_l is not None else None,
            ear_right=round(ear_r, 4) if ear_r is not None else None,
            au=au_dict,
            au_normalized=au_norm_dict,
            landmarks=pts,
            ear_status=ear_status,
            au_status=au_status,
        )


class MediaPipeFaceMeshEarAuProvider:
    """Fallback legacy MediaPipe FaceMesh provider (mp.solutions.face_mesh)."""

    name = "mediapipe-facemesh"

    def __init__(self, refine_landmarks: bool = True, min_detection_confidence: float = 0.5) -> None:
        self._mesh = None
        try:
            import mediapipe as mp
            if hasattr(mp, "solutions") and hasattr(mp.solutions, "face_mesh"):
                self._mesh = mp.solutions.face_mesh.FaceMesh(
                    static_image_mode=True,
                    max_num_faces=1,
                    refine_landmarks=refine_landmarks,
                    min_detection_confidence=min_detection_confidence,
                )
        except Exception as e:
            log.debug("mediapipe face mesh unavailable: %s", e)

    @property
    def available(self) -> bool:
        return self._mesh is not None

    def extract(self, crop: FaceCrop) -> EarAuResult:
        if self._mesh is None:
            return EarAuResult(ear_status=SignalStatus.NOT_CONFIGURED)
        if not crop.detected or crop.image is None:
            return EarAuResult(ear_status=SignalStatus.NOT_DETECTED)

        h, w = crop.image.shape[:2]
        try:
            result = self._mesh.process(crop.image)
        except Exception:
            return EarAuResult(ear_status=SignalStatus.NOT_DETECTED)

        faces = getattr(result, "multi_face_landmarks", None)
        if not faces:
            return EarAuResult(ear_status=SignalStatus.NOT_DETECTED)

        points = [(lm.x * w, lm.y * h) for lm in faces[0].landmark]
        left = eye_aspect_ratio(points, LEFT_EYE)
        right = eye_aspect_ratio(points, RIGHT_EYE)
        if left is None or right is None:
            return EarAuResult(ear_status=SignalStatus.NOT_DETECTED)

        return EarAuResult(
            ear=round((left + right) / 2.0, 4),
            ear_left=round(left, 4),
            ear_right=round(right, 4),
            landmarks=points,
            ear_status=SignalStatus.LIVE,
            au_status=SignalStatus.NOT_CONFIGURED,
        )


def eye_aspect_ratio(points: Sequence[Tuple[float, float]],
                     indices: Sequence[int]) -> Optional[float]:
    """6-point eye aspect ratio, or None when the landmarks are degenerate."""
    try:
        p = [points[i] for i in indices]
    except IndexError:
        return None
    horizontal = math.dist(p[0], p[3])
    if horizontal <= 1e-5:
        return None
    vertical = math.dist(p[1], p[5]) + math.dist(p[2], p[4])
    return vertical / (2.0 * horizontal)


class UnavailableRppgProvider:
    """Default fallback when rPPG is not active."""

    name = "unavailable"

    def extract(self, crop: FaceCrop, landmarks: Optional[List[Tuple[float, float]]] = None,
                timestamp: Optional[float] = None) -> RppgResult:
        return RppgResult()


@dataclass(frozen=True)
class FeatureSet:
    """All optional per-frame signals, each with its provenance."""

    ear: Optional[float]
    ear_left: Optional[float]
    ear_right: Optional[float]
    au: Dict[str, float]
    au_normalized: Dict[str, float]
    landmarks: Optional[List[Tuple[float, float]]]
    rppg_bpm: Optional[float]
    rppg_quality: Optional[float]
    ear_status: SignalStatus
    au_status: SignalStatus
    rppg_status: SignalStatus

    def as_status_map(self) -> Dict[str, str]:
        return {
            "ear": self.ear_status.value,
            "au": self.au_status.value,
            "rppg_bpm": self.rppg_status.value,
        }


class FeatureExtractor:
    """Composes the EAR/AU and rPPG providers into one result."""

    def __init__(self, ear_au: Optional[EarAuProvider] = None,
                 rppg: Optional[RppgProvider] = None) -> None:
        self.ear_au = ear_au or self._default_ear_au()
        self.rppg = rppg or UnavailableRppgProvider()

    @staticmethod
    def _default_ear_au() -> EarAuProvider:
        """Prefers MediaPipeFaceLandmarkerProvider, falls back to legacy or unavailable."""
        provider = MediaPipeFaceLandmarkerProvider()
        if provider.available:
            return provider
        mesh = MediaPipeFaceMeshEarAuProvider()
        if mesh.available:
            return mesh
        return UnavailableEarAuProvider()

    @property
    def ear_au_name(self) -> str:
        return self.ear_au.name

    @property
    def rppg_name(self) -> str:
        return self.rppg.name

    def extract(self, crop: FaceCrop, timestamp: Optional[float] = None) -> FeatureSet:
        ear_au = self.ear_au.extract(crop)
        rppg = self.rppg.extract(crop, landmarks=ear_au.landmarks, timestamp=timestamp)
        return FeatureSet(
            ear=ear_au.ear,
            ear_left=ear_au.ear_left,
            ear_right=ear_au.ear_right,
            au=dict(ear_au.au),
            au_normalized=dict(ear_au.au_normalized),
            landmarks=ear_au.landmarks,
            rppg_bpm=rppg.bpm,
            rppg_quality=rppg.quality,
            ear_status=ear_au.ear_status,
            au_status=ear_au.au_status,
            rppg_status=rppg.status,
        )
