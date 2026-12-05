"""Experimental Remote Photoplethysmography (rPPG) pipeline.

Estimates heart rate (BPM) from facial skin color micro-fluctuations using the
Plane-Orthogonal-to-Skin (POS) algorithm (Wang et al., IEEE TBME 2017).

Research prototype caveat:
rPPG is sensitive to subject motion, uneven illumination, and compression artifacts.
Estimates are strictly experimental, never clinically validated, and are gated by
signal-to-noise ratio (SNR) thresholds and analysis window duration.
"""
from __future__ import annotations

import collections
import logging
import math
import time
from typing import Deque, Dict, List, Optional, Tuple

import cv2
import numpy as np

try:
    import scipy.signal
    HAS_SCIPY = True
except ImportError:
    HAS_SCIPY = False

from .face import FaceCrop
from .features import RppgProvider, RppgResult
from .status import SignalStatus

log = logging.getLogger("vision_service.rppg")

# Physiological heart rate search band: [0.7 Hz, 3.0 Hz] -> [42 BPM, 180 BPM]
MIN_HR_HZ = 0.7
MAX_HR_HZ = 3.0
TARGET_FS_HZ = 15.0

# Minimum samples required before returning any BPM estimate (~4-6 seconds at 15 fps)
MIN_WINDOW_SAMPLES = 60
# Maximum rolling buffer depth (~20 seconds at 15 fps)
MAX_BUFFER_SAMPLES = 300
# Minimum SNR (in dB) required to consider the spectral peak a plausible pulse
MIN_VALID_SNR_DB = -3.5

# Forehead and cheek landmark indices from MediaPipe FaceLandmarker 478-point mesh
FOREHEAD_LANDMARKS = (10, 338, 297, 332, 284, 251, 21, 54, 103, 67, 109)
LEFT_CHEEK_LANDMARKS = (117, 118, 119, 120, 121, 128, 205, 206, 207, 214, 187)
RIGHT_CHEEK_LANDMARKS = (346, 347, 348, 349, 350, 357, 425, 426, 427, 434, 411)


class ExperimentalRppgProvider:
    """Session-isolated, SNR-gated contactless rPPG heart rate estimator."""

    name = "experimental-pos"

    def __init__(self, max_buffer_samples: int = MAX_BUFFER_SAMPLES,
                 min_window_samples: int = MIN_WINDOW_SAMPLES,
                 min_snr_db: float = MIN_VALID_SNR_DB) -> None:
        self.max_buffer_samples = max_buffer_samples
        self.min_window_samples = min_window_samples
        self.min_snr_db = min_snr_db
        # Per-session buffer mapping: session_id -> Deque[(ts, r, g, b)]
        self._buffers: Dict[str, Deque[Tuple[float, float, float, float]]] = {}
        self._last_active: Dict[str, float] = {}

    def reset_session(self, session_id: str) -> None:
        """Cleans up buffer for a disconnected or reset session."""
        self._buffers.pop(session_id, None)
        self._last_active.pop(session_id, None)

    def extract_skin_rgb(self, crop: FaceCrop,
                         landmarks: Optional[List[Tuple[float, float]]] = None) -> Optional[Tuple[float, float, float]]:
        """Extracts spatial mean RGB from genuine facial skin regions."""
        if not crop.detected or crop.image is None:
            return None

        img = np.ascontiguousarray(crop.image, dtype=np.uint8)
        h, w = img.shape[:2]
        if h < 10 or w < 10:
            return None

        mask = np.zeros((h, w), dtype=np.uint8)

        if landmarks and len(landmarks) >= 468:
            # Draw skin ROI masks (forehead and cheeks)
            try:
                for region_idxs in (FOREHEAD_LANDMARKS, LEFT_CHEEK_LANDMARKS, RIGHT_CHEEK_LANDMARKS):
                    pts = np.array([landmarks[i] for i in region_idxs if i < len(landmarks)], dtype=np.int32)
                    if len(pts) >= 3:
                        cv2.fillConvexPoly(mask, pts, 255)
            except Exception as e:
                log.debug("Skin ROI landmark polygon error: %s", e)
                mask.fill(0)

        # Fallback to upper-central face patch if landmarks produced empty mask
        if cv2.countNonZero(mask) < 100:
            y1, y2 = int(h * 0.15), int(h * 0.65)
            x1, x2 = int(w * 0.25), int(w * 0.75)
            mask[y1:y2, x1:x2] = 255

        skin_pixels = img[mask == 255]
        if len(skin_pixels) < 50:
            return None

        # Mean RGB of skin pixels
        mean_rgb = np.mean(skin_pixels, axis=0)
        return float(mean_rgb[0]), float(mean_rgb[1]), float(mean_rgb[2])

    def extract(self, crop: FaceCrop, landmarks: Optional[List[Tuple[float, float]]] = None,
                timestamp: Optional[float] = None,
                session_id: str = "default") -> RppgResult:
        if not HAS_SCIPY:
            return RppgResult(status=SignalStatus.MODEL_UNAVAILABLE)

        ts = timestamp if timestamp is not None else time.time()
        rgb = self.extract_skin_rgb(crop, landmarks)

        # Periodic cleanup of abandoned session buffers (older than 15 minutes)
        now = time.time()
        stale_sessions = [s for s, last_t in self._last_active.items() if now - last_t > 900.0]
        for s in stale_sessions:
            self.reset_session(s)
        self._last_active[session_id] = now

        buf = self._buffers.setdefault(session_id, collections.deque(maxlen=self.max_buffer_samples))

        if rgb is not None:
            buf.append((ts, rgb[0], rgb[1], rgb[2]))

        if len(buf) < self.min_window_samples:
            return RppgResult(
                bpm=None,
                status=SignalStatus.ESTIMATED,
                quality=0.0,
                sample_count=len(buf),
                snr_db=None,
            )

        # Run POS algorithm across the buffered window
        return self._compute_pos_estimate(buf)

    def _compute_pos_estimate(self, buf: Deque[Tuple[float, float, float, float]]) -> RppgResult:
        data = list(buf)
        n = len(data)
        times = np.array([row[0] for row in data])
        duration = times[-1] - times[0]

        if duration <= 1.0 or n < self.min_window_samples:
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        # Calculate effective sampling rate
        fs_eff = (n - 1) / duration
        if fs_eff < 7.0 or fs_eff > 60.0:
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        # Resample to uniform grid TARGET_FS_HZ (15.0 Hz)
        t_uniform = np.linspace(times[0], times[-1], int(duration * TARGET_FS_HZ))
        r_sig = np.interp(t_uniform, times, [row[1] for row in data])
        g_sig = np.interp(t_uniform, times, [row[2] for row in data])
        b_sig = np.interp(t_uniform, times, [row[3] for row in data])

        # Mean normalization
        r_mean = np.mean(r_sig)
        g_mean = np.mean(g_sig)
        b_mean = np.mean(b_sig)

        if min(r_mean, g_mean, b_mean) < 1e-4:
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        r_n = r_sig / r_mean - 1.0
        g_n = g_sig / g_mean - 1.0
        b_n = b_sig / b_mean - 1.0

        # POS projection planes
        s1 = g_n - b_n
        s2 = g_n + b_n - 2.0 * r_n

        std_s2 = np.std(s2)
        alpha = (np.std(s1) / std_s2) if std_s2 > 1e-8 else 1.0
        h = s1 + alpha * s2

        # 3rd-order Butterworth bandpass filter [0.7 Hz, 3.0 Hz]
        try:
            b_filt, a_filt = scipy.signal.butter(3, [MIN_HR_HZ, MAX_HR_HZ], btype="bandpass", fs=TARGET_FS_HZ)
            h_filt = scipy.signal.filtfilt(b_filt, a_filt, h)
        except Exception as e:
            log.debug("rPPG Butterworth filtering error: %s", e)
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        # Welch Power Spectral Density estimation
        nperseg = min(len(h_filt), int(TARGET_FS_HZ * 8.0))
        if nperseg < 32:
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        freqs, psd = scipy.signal.welch(h_filt, fs=TARGET_FS_HZ, nperseg=nperseg)
        passband = (freqs >= MIN_HR_HZ) & (freqs <= MAX_HR_HZ)
        if not np.any(passband):
            return RppgResult(bpm=None, status=SignalStatus.ESTIMATED, quality=0.0, sample_count=n)

        passband_freqs = freqs[passband]
        passband_psd = psd[passband]

        peak_idx = int(np.argmax(passband_psd))
        f_peak = float(passband_freqs[peak_idx])
        est_bpm = round(f_peak * 60.0, 1)

        # Calculate SNR around the peak (+/- 0.15 Hz)
        peak_mask = (passband_freqs >= f_peak - 0.15) & (passband_freqs <= f_peak + 0.15)
        p_signal = float(np.sum(passband_psd[peak_mask]))
        p_noise = float(np.sum(passband_psd[~peak_mask]))
        snr_db = float(10.0 * np.log10(p_signal / max(1e-12, p_noise)))

        # Quality gating check
        if snr_db < self.min_snr_db:
            return RppgResult(
                bpm=None,
                status=SignalStatus.ESTIMATED,
                quality=round(snr_db, 2),
                sample_count=n,
                snr_db=round(snr_db, 2),
            )

        return RppgResult(
            bpm=est_bpm,
            status=SignalStatus.ESTIMATED,
            quality=round(snr_db, 2),
            sample_count=n,
            snr_db=round(snr_db, 2),
        )
