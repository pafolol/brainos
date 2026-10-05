"""Analyse an SSVEP recording made by ssvep_session.py (or record_stream.py).

    python ssvep_analyze.py ..\\recordings\\ssvep_20261004_230000.csv
    python ssvep_analyze.py recording.csv --plot

Reports signal quality, how well each cued frequency is detected for several
window lengths, and a suggested threshold for the live detector.

Trials come from the matching _events.csv; without one, from runs of numeric
labels in the recording's `marker` column. Requires numpy and scipy
(and matplotlib for --plot).
"""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

import numpy as np
from scipy import signal

import ssvep


# Skipped at the start of every trial: the response needs time to build up, and
# it absorbs the small error in aligning the two clocks.
ONSET_SKIP_SECONDS = 0.5
WINDOW_SECONDS = (1.0, 2.0, 3.0, 4.0)
MAX_MISSING_FRACTION = 0.10


def load_recording(path: Path, channels: list[str]):
    """Load a recording onto a gap-free time grid.

    Returns the sample rate, the gridded data, the raw values, a mask of the
    scans that were lost, the wall-clock time of sample 0 and the markers.
    """
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.reader(handle)
        header = next(reader)
        rows = list(reader)
    if not rows:
        raise SystemExit(f"{path} has no samples.")
    columns = [header.index(name) for name in channels]
    time_s = np.array([float(row[0]) for row in rows])
    received = np.array([float(row[1]) for row in rows])
    values = np.array([[float(row[c]) for c in columns] for row in rows])
    markers = [row[-1] for row in rows]

    # time_s advances by exactly 1/rate per scan, so its smallest step is the rate.
    steps = np.diff(time_s)
    sample_rate = round(1.0 / steps[steps > 0].min()) if len(rows) > 1 else 250
    index = np.round(time_s * sample_rate).astype(int)
    index -= index[0]
    total = index[-1] + 1

    # Lost scans leave holes; interpolate across them so filtering stays valid.
    grid = np.arange(total)
    data = np.column_stack([np.interp(grid, index, values[:, c]) for c in range(len(channels))])
    missing = np.ones(total, dtype=bool)
    missing[index] = False

    # Frames arrive late and in bursts, never early: the smallest observed delay
    # is the best estimate of the offset between device time and wall time.
    wall_offset = float(np.min(received - index / sample_rate))
    grid_markers = [""] * total
    for position, marker in zip(index, markers):
        grid_markers[position] = marker
    return sample_rate, data, values, missing, wall_offset, grid_markers


def trials_from_events(path: Path, wall_offset: float, sample_rate: int):
    trials, start = [], None
    with path.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            position = int(round((float(row["wall_time"]) - wall_offset) * sample_rate))
            if row["event"] == "trial_start":
                start = (position, float(row["frequency"]))
            elif row["event"] == "trial_end" and start is not None:
                trials.append((start[0], position, start[1]))
                start = None
    return trials


def trials_from_markers(markers: list[str]):
    trials, start = [], None
    for position, marker in enumerate(markers + [""]):
        try:
            frequency = float(marker)
        except ValueError:
            frequency = None
        if start is not None and frequency != start[1]:
            trials.append((start[0], position, start[1]))
            start = None
        if start is None and frequency is not None:
            start = (position, frequency)
    return trials


def report_quality(channels, raw, filtered) -> None:
    print("\nSignal quality (after 5-50 Hz filter)")
    for column, name in enumerate(channels):
        railed = np.mean(np.abs(raw[:, column]) >= ssvep.SATURATION_UV)
        spread = np.std(filtered[:, column])
        note = ""
        if railed > 0.01:
            note = f"  <- saturated {railed:.0%} of the time: electrode not making contact"
        elif spread > 100:
            note = "  <- very noisy: check contact / movement"
        label = f"{name} ({ssvep.ELECTRODES.get(name, '?')})"
        print(f"  {label:12} {spread:9.1f} uV rms{note}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("recording", type=Path)
    parser.add_argument("--events", type=Path, help="default: <recording>_events.csv")
    parser.add_argument("--channels", nargs="+", default=list(ssvep.DEFAULT_CHANNELS))
    parser.add_argument("--frequencies", type=float, nargs="+",
                        help="default: the frequencies cued in the recording")
    parser.add_argument("--plot", action="store_true",
                        help="save a spectrum figure next to the recording")
    args = parser.parse_args()

    rate, data, raw, missing, wall_offset, markers = load_recording(
        args.recording, args.channels
    )
    print(f"{args.recording.name}: {len(data) / rate:.1f} s at {rate} Hz, "
          f"{missing.sum()} scans lost ({missing.mean():.1%})")
    filtered = ssvep.preprocess(data, rate)
    report_quality(args.channels, raw, filtered)

    events = args.events or args.recording.with_name(args.recording.stem + "_events.csv")
    if events.exists():
        trials = trials_from_events(events, wall_offset, rate)
    else:
        trials = trials_from_markers(markers)
    trials = [t for t in trials if t[0] >= 0 and t[1] <= len(data)]
    if not trials:
        print("\nNo trials found (no events file and no numeric markers); nothing to score.")
        return
    frequencies = args.frequencies or sorted({frequency for _, _, frequency in trials})
    skip = int(ONSET_SKIP_SECONDS * rate)

    usable = []
    for start, end, frequency in trials:
        if missing[start:end].mean() > MAX_MISSING_FRACTION:
            continue
        if frequency in frequencies:
            usable.append((start + skip, end, frequencies.index(frequency)))
    print(f"\n{len(trials)} trials, {len(usable)} usable "
          f"(the rest lost more than {MAX_MISSING_FRACTION:.0%} of their scans)")
    if not usable:
        return

    print("\nAccuracy by window length (chance = "
          f"{1 / len(frequencies):.0%})")
    winning_scores = {}
    for seconds in WINDOW_SECONDS:
        length = int(seconds * rate)
        outcomes, best = [], []
        for start, end, target in usable:
            if end - start < length:
                continue
            scores = ssvep.cca_scores(filtered[start:start + length], rate, frequencies)
            outcomes.append((target, int(np.argmax(scores))))
            best.append(scores.max())
        if not outcomes:
            continue
        correct = sum(target == predicted for target, predicted in outcomes)
        print(f"  {seconds:.0f} s: {correct}/{len(outcomes)} = {correct / len(outcomes):.0%}"
              f"   median winning score {np.median(best):.2f}")
        winning_scores[seconds] = (outcomes, best)

    # Details for the live detector's default window when the trials allow it.
    seconds = 3.0 if 3.0 in winning_scores else max(winning_scores)
    outcomes, best = winning_scores[seconds]
    print(f"\nConfusion at {seconds:.0f} s (rows: cued, columns: detected)")
    print("          " + "".join(f"{f:>7g}" for f in frequencies))
    for row, frequency in enumerate(frequencies):
        counts = [sum(1 for t, p in outcomes if t == row and p == col)
                  for col in range(len(frequencies))]
        print(f"  {frequency:>5g} Hz" + "".join(f"{count:>7d}" for count in counts))

    # Scores while nothing is flickering tell us what "no stimulus" looks like.
    length = int(seconds * rate)
    in_trial = np.zeros(len(data), dtype=bool)
    for start, end, _ in trials:
        in_trial[max(start, 0):end] = True
    idle = []
    for start in range(0, len(data) - length, rate // 4):
        if not in_trial[start:start + length].any() and not missing[start:start + length].any():
            idle.append(ssvep.cca_scores(filtered[start:start + length], rate, frequencies).max())
    if len(idle) >= 3:
        ceiling = float(np.percentile(idle, 95))
        print(f"\nIdle windows ({len(idle)}): 95% score below {ceiling:.2f}; "
              f"stimulus trials: median {np.median(best):.2f}")
        if np.median(best) > ceiling:
            print(f"Suggested live setting: --window {seconds:.0f} "
                  f"--threshold {(ceiling + np.median(best)) / 2:.2f}")
        else:
            print("Stimulus and idle scores overlap: the SSVEP response is too weak "
                  "to detect reliably. Check the occipital electrodes first.")
    else:
        print("\nNot enough idle signal between trials to suggest a threshold.")

    if args.plot:
        plot_spectra(args, filtered, rate, usable, frequencies)


def plot_spectra(args, filtered, rate, usable, frequencies) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    # Oz sees the strongest response; fall back to the last channel given.
    column = args.channels.index("EEG 7") if "EEG 7" in args.channels else -1
    figure, axes = plt.subplots(len(frequencies), 1, sharex=True,
                                figsize=(8, 2.2 * len(frequencies)))
    for target, (axis, frequency) in enumerate(zip(np.atleast_1d(axes), frequencies)):
        spectra = []
        for start, end, cued in usable:
            if cued == target:
                f, power = signal.welch(filtered[start:end, column], fs=rate,
                                        nperseg=min(end - start, 2 * rate))
                spectra.append(power)
        if spectra:
            axis.semilogy(f, np.mean(spectra, axis=0), color="#2a6fbb")
        for harmonic in (1, 2):
            axis.axvline(harmonic * frequency, color="#d9534f", linestyle="--", linewidth=1)
        axis.set_xlim(4, 40)
        axis.set_ylabel(f"{frequency:g} Hz cue")
    np.atleast_1d(axes)[-1].set_xlabel("Frequency (Hz) — dashed: cued frequency and 2nd harmonic")
    figure.suptitle(f"{args.channels[column]} spectrum per cued frequency")
    figure.tight_layout()
    output = args.recording.with_name(args.recording.stem + "_spectra.png")
    figure.savefig(output, dpi=120)
    print(f"\nSpectra saved to {output}")


if __name__ == "__main__":
    main()
