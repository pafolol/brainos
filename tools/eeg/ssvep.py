"""SSVEP signal processing shared by the live session and the offline analysis.

Detection uses canonical correlation analysis (CCA): the EEG window is compared
with sine/cosine references at each stimulus frequency and its harmonics. It
needs no training data.

Requires numpy and scipy.
"""

from __future__ import annotations

import numpy as np
from scipy import signal


# The BrainOS defaults, in its slot order: north, west, south, east.
FREQUENCIES = (8.0, 10.0, 12.0, 15.0)
HARMONICS = 3
LINE_FREQUENCY = 60.0

# Electrode positions of the Unicorn Hybrid Black.
ELECTRODES = {
    "EEG 1": "Fz", "EEG 2": "C3", "EEG 3": "Cz", "EEG 4": "C4",
    "EEG 5": "Pz", "EEG 6": "PO7", "EEG 7": "Oz", "EEG 8": "PO8",
}
# The visual cortex sits under the parieto-occipital electrodes.
DEFAULT_CHANNELS = ("EEG 5", "EEG 6", "EEG 7", "EEG 8")
SATURATION_UV = 749_000  # the amplifier rails at +-750 mV


def preprocess(data: np.ndarray, sample_rate: float) -> np.ndarray:
    """Band-pass 5-50 Hz and notch the mains; `data` is samples x channels."""
    sos = signal.butter(4, [5.0, 50.0], btype="bandpass", fs=sample_rate, output="sos")
    b, a = signal.iirnotch(LINE_FREQUENCY, 30.0, fs=sample_rate)
    filtered = signal.sosfiltfilt(sos, data, axis=0)
    return signal.filtfilt(b, a, filtered, axis=0)


def reference(frequency: float, samples: int, sample_rate: float,
              harmonics: int = HARMONICS) -> np.ndarray:
    t = np.arange(samples) / sample_rate
    columns = []
    for harmonic in range(1, harmonics + 1):
        columns.append(np.sin(2 * np.pi * harmonic * frequency * t))
        columns.append(np.cos(2 * np.pi * harmonic * frequency * t))
    return np.column_stack(columns)


def _largest_canonical_correlation(x: np.ndarray, y: np.ndarray) -> float:
    qx, _ = np.linalg.qr(x - x.mean(axis=0))
    qy, _ = np.linalg.qr(y - y.mean(axis=0))
    return float(np.linalg.svd(qx.T @ qy, compute_uv=False)[0])


def cca_scores(window: np.ndarray, sample_rate: float,
               frequencies=FREQUENCIES, harmonics: int = HARMONICS) -> np.ndarray:
    """One score in [0, 1] per frequency for a filtered samples x channels window."""
    return np.array([
        _largest_canonical_correlation(
            window, reference(frequency, len(window), sample_rate, harmonics)
        )
        for frequency in frequencies
    ])


def decide(scores: np.ndarray, threshold: float, margin: float) -> int | None:
    """Index of the winning frequency, or None when no stimulus stands out."""
    order = np.argsort(scores)
    best, runner_up = scores[order[-1]], scores[order[-2]]
    if best >= threshold and best - runner_up >= margin:
        return int(order[-1])
    return None
