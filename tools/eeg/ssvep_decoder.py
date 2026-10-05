"""Decode SSVEP from the live EEG stream and tell BrainOS what was looked at.

    python tools/eeg/ssvep_decoder.py --window 4 --threshold 0.28

It reads the headset's stream from the relay server, listens to BrainOS for
what is flickering (the action markers, or the cells of the SSVEP keyboard)
and, when the EEG follows one of those frequencies, reports that frequency.
BrainOS matches it to whatever flickers at it and acts.

The detection is the one of `ssvep_session.py --live`: CCA over the
parieto-occipital channels, each frequency judged against its own recent
typical score, and the same winner several evaluations in a row.

The threshold comes from a calibration run from BrainOS (Settings, BCI, SSVEP
calibration): BrainOS cues each flickering key in turn, this script
scores the EEG of every look and settles on the score that separates looking
at a key from not looking at it. The result is kept next to this script, per
set of frequencies, and used again on the next start. `--threshold` overrides it.

Start BrainOS first (or `npm run relay` with the browser preview). Requires
`pip install websockets numpy scipy`.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import struct
import time
from collections import deque
from pathlib import Path

import numpy as np
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

import ssvep


EEG_URL = "wss://api.canilarpit.com/eeg/ws/stream"
BRAINOS_URL = "ws://127.0.0.1:8765"
RETRY_SECONDS = 2
DETECTION_INTERVAL_SECONDS = 0.2
# Extra signal kept before the analysed window so filter edge effects fall outside it.
FILTER_PADDING_SECONDS = 1.0
# The same frequency must win this many evaluations in a row to count.
STABLE_EVALUATIONS = 3
# Each frequency's noise floor is its median score over the last 90 s; the
# median ignores the spells spent looking at that one. Raw scores are used
# for the first 10 s, until there is enough history.
BASELINE_EVALUATIONS = int(90 / DETECTION_INTERVAL_SECONDS)
BASELINE_WARMUP_EVALUATIONS = int(10 / DETECTION_INTERVAL_SECONDS)
# BrainOS accepts a detection from this confidence up by default. A score
# right at --threshold is reported as this, and stronger ones as more.
BRAINOS_CONFIDENCE_BAR = 0.6
# The signal sent to BrainOS to draw: how often, every how many samples, and
# how far behind the newest one (the filter's edge wobbles).
WAVE_INTERVAL_SECONDS = 0.1
# How often BrainOS is told whether the signal is arriving.
STATUS_INTERVAL_SECONDS = 1.0
WAVE_EVERY = 5
WAVE_EDGE_SECONDS = 0.2
# Used until a calibration says otherwise.
DEFAULT_THRESHOLD = 0.28
# A calibration look lasts the settling time and the window, plus this much
# for the stream to arrive: it reaches us through the relay, a little late.
CALIBRATION_SLACK_SECONDS = 1.0
CALIBRATION_FILE = Path(__file__).with_name("ssvep_calibration.json")


def saved_thresholds() -> dict:
    try:
        return json.loads(CALIBRATION_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def frequency_key(frequencies: list[float]) -> str:
    return " ".join(f"{frequency:g}" for frequency in frequencies)


def judge_calibration(trials: list[tuple[int | None, np.ndarray]], count: int) -> dict:
    """What a calibration run says: `trials` holds, for every look, which
    frequency was cued (None for a look at no key) and the score of each."""
    cued = [(cue, scores) for cue, scores in trials if cue is not None]
    if len(cued) < count:
        return {"ok": False, "message": "Too few looks were recorded: is the headset streaming?"}
    # As the live detector does: each frequency against its own typical score.
    floor = np.median([scores for _, scores in trials], axis=0)
    adjusted = [(cue, scores - floor + floor.mean()) for cue, scores in trials]
    correct = sum(int(np.argmax(scores)) == cue for cue, scores in adjusted if cue is not None)
    attended = [float(scores[cue]) for cue, scores in adjusted if cue is not None]
    # What a key scores while it is not the one being looked at.
    unattended = [
        float(np.delete(scores, cue).max() if cue is not None else scores.max()) for cue, scores in adjusted
    ]
    ceiling = float(np.percentile(unattended, 95))
    looked = float(np.median(attended))
    result = {"correct": correct, "total": len(cued)}
    if looked <= ceiling:
        return {**result, "ok": False,
                "message": f"The response is too weak to tell the keys apart ({correct} of {len(cued)} looks "
                           "right). Check the electrodes at the back of the head."}
    threshold = round((ceiling + looked) / 2, 3)
    return {**result, "ok": True, "threshold": threshold,
            "message": f"Calibrated: {correct} of {len(cued)} looks right, threshold {threshold:.2f}"}


class Decoder:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.threshold = args.threshold if args.threshold is not None else DEFAULT_THRESHOLD
        # Samples a second that have been arriving lately; 0 with no stream.
        self.arriving = 0.0
        # A calibration in progress: the looks scored so far, and the one being made.
        self.calibration: dict | None = None
        self.sample_rate = 250.0
        self.buffer: deque | None = None
        self.received = 0
        self._width = 0
        self._indices: list[int] | None = None
        # What BrainOS is flickering, and from which sample on the signal is
        # about it: None while nothing flickers.
        self.frequencies: list[float] = []
        self.onset: float | None = None
        self.fresh_from: int | None = None
        self.brainos = None

    # ---- the EEG stream ---------------------------------------------------

    def configure(self, status: dict) -> None:
        channels = status.get("channels")
        if not channels or self._indices is not None:
            return
        self.sample_rate = float(status["sample_rate"])
        self._width = len(channels)
        self._indices = [channels.index(name) for name in self.args.channels]
        keep = self.args.window + FILTER_PADDING_SECONDS
        self.buffer = deque(maxlen=int(keep * self.sample_rate))

    def on_frame(self, frame: bytes) -> None:
        if self._indices is None:
            return
        values = struct.unpack(f"<{len(frame) // 4}f", frame)
        for offset in range(0, len(values), self._width):
            self.buffer.append([values[offset + index] for index in self._indices])
            self.received += 1

    async def read_eeg(self) -> None:
        while True:
            try:
                async with connect(self.args.eeg_url) as ws:
                    async for message in ws:
                        if isinstance(message, bytes):
                            self.on_frame(message)
                            continue
                        status = json.loads(message)
                        if status.get("type") != "status":
                            continue
                        self.configure(status)
                        print("EEG: streaming" if status.get("live") else "EEG: waiting for the headset...")
            except (OSError, WebSocketException) as error:
                print(f"EEG: connection lost ({error}); retrying in {RETRY_SECONDS} s...")
                await asyncio.sleep(RETRY_SECONDS)

    # ---- BrainOS ----------------------------------------------------------

    def on_stimulus(self, stimulus: dict) -> None:
        if not stimulus.get("active"):
            if self.onset is not None:
                self.onset = None
                self.fresh_from = None
            return
        frequencies = [float(target["frequency"]) for target in stimulus.get("targets", [])]
        # The same flicker is announced again once its refresh rate is known.
        if stimulus.get("onset") == self.onset and frequencies == self.frequencies:
            return
        if frequencies != self.frequencies:
            print(f"Flicker: {frequency_key(frequencies)} Hz")
            self.recall_threshold(frequencies)
        self.frequencies = frequencies
        self.onset = stimulus.get("onset")
        # Signal from before the flicker started (and while the eyes were
        # still getting there) says nothing about what they chose.
        self.fresh_from = self.received + int(self.args.settle * self.sample_rate)

    def recall_threshold(self, frequencies: list[float]) -> None:
        """Use the threshold a calibration found for these frequencies, if any."""
        saved = saved_thresholds().get(frequency_key(frequencies))
        if self.args.threshold is None and isinstance(saved, dict) and "threshold" in saved:
            self.threshold = float(saved["threshold"])
            print(f"Threshold {self.threshold:.2f}, from the calibration of {saved.get('date', 'an earlier day')}")

    def window_scores(self, frequencies: list[float]) -> np.ndarray:
        """The score of each frequency over the latest window of signal."""
        window_samples = int(self.args.window * self.sample_rate)
        filtered = ssvep.preprocess(np.array(self.buffer), self.sample_rate)
        return ssvep.cca_scores(filtered[-window_samples:], self.sample_rate, frequencies)

    async def on_calibration(self, event: dict) -> None:
        """BrainOS is cueing looks: score each one, and settle the threshold at the end."""
        state = event.get("state")
        if state == "query":
            # BrainOS asks what is already known about a set of frequencies,
            # to spare the user a calibration that was made earlier today.
            frequencies = [float(f) for f in event.get("frequencies", [])]
            saved = saved_thresholds().get(frequency_key(frequencies))
            usable = isinstance(saved, dict) and "threshold" in saved
            reply = {"calibration": "saved", "frequencies": frequencies, "found": usable}
            if usable:
                # A threshold belongs to the window it was found with.
                same_window = abs(float(saved.get("window", 0.0)) - self.args.window) < 1e-6
                reply.update({
                    "today": saved.get("date") == time.strftime("%Y-%m-%d") and same_window,
                    "date": saved.get("date"), "threshold": saved["threshold"],
                    "correct": saved.get("correct"), "total": saved.get("total"),
                })
            await self.brainos.send(json.dumps(reply))
        elif state == "start":
            frequencies = [float(f) for f in event.get("frequencies", [])]
            self.calibration = {"frequencies": frequencies, "trials": [], "cue": None, "from": None, "lost": 0}
            seconds = self.args.settle + self.args.window + CALIBRATION_SLACK_SECONDS
            print(f"Calibration: {frequency_key(frequencies)} Hz")
            await self.brainos.send(json.dumps({"calibration": "ready", "trialSeconds": seconds}))
            await self.brainos.send(json.dumps(self.status()))
        elif self.calibration is None:
            return
        elif state == "trial":
            cue = event.get("cue")
            frequencies = self.calibration["frequencies"]
            self.calibration["cue"] = frequencies.index(float(cue)) if cue is not None else None
            self.calibration["from"] = self.received + int(self.args.settle * self.sample_rate)
        elif state == "rest" and self.calibration["from"] is not None:
            start, self.calibration["from"] = self.calibration["from"], None
            enough = self.received - start >= int(self.args.window * self.sample_rate)
            if self.buffer is None or len(self.buffer) < self.buffer.maxlen or not enough:
                self.calibration["lost"] += 1  # the stream stalled or runs too far behind
                await self.brainos.send(json.dumps({"calibration": "look", "recorded": False}))
                return
            scores = self.window_scores(self.calibration["frequencies"])
            cue = self.calibration["cue"]
            shown = "no key" if cue is None else f"{self.calibration['frequencies'][cue]:g} Hz"
            print(f"  look at {shown:8} scores={[round(float(score), 3) for score in scores]}")
            self.calibration["trials"].append((cue, scores))
            # How it is going, look by look: whether the key looked at was the
            # one that scored highest. A look at no key has nothing to be right about.
            right = None if cue is None else bool(int(np.argmax(scores)) == cue)
            await self.brainos.send(json.dumps({"calibration": "look", "recorded": True, "right": right}))
        elif state == "cancel":
            self.calibration = None
            print("Calibration: cancelled")
        elif state == "end":
            done, self.calibration = self.calibration, None
            result = judge_calibration(done["trials"], len(done["frequencies"]))
            if done["lost"]:
                result["message"] += f" ({done['lost']} looks lost: the stream was behind)"
            if result["ok"]:
                self.threshold = result["threshold"]
                saved = saved_thresholds()
                saved[frequency_key(done["frequencies"])] = {
                    "threshold": self.threshold, "window": self.args.window,
                    "correct": result["correct"], "total": result["total"], "date": time.strftime("%Y-%m-%d"),
                }
                CALIBRATION_FILE.write_text(json.dumps(saved, indent=2), encoding="utf-8")
            print(f"Calibration: {result['message']}")
            await self.brainos.send(json.dumps({"calibration": "result", **result}))

    async def talk_to_brainos(self) -> None:
        while True:
            try:
                async with connect(self.args.url) as ws:
                    self.brainos = ws
                    print(f"BrainOS: connected to {self.args.url}")
                    await ws.send(json.dumps({"request": "state"}))
                    async for raw in ws:
                        try:
                            event = json.loads(raw)
                        except json.JSONDecodeError:
                            continue
                        if not isinstance(event, dict):
                            continue
                        if event.get("event") == "stimulus":
                            self.on_stimulus(event)
                        elif event.get("event") == "state" and isinstance(event.get("stimulus"), dict):
                            self.on_stimulus(event["stimulus"])
                        elif event.get("event") == "calibration":
                            await self.on_calibration(event)
                        elif event.get("event") == "intent" and not event.get("accepted"):
                            print(f"  BrainOS refused it: {event.get('reason')}")
            except (OSError, WebSocketException) as error:
                print(f"BrainOS: not reachable ({error}); retrying in {RETRY_SECONDS} s...")
            finally:
                self.brainos = None
                self.onset = None
                self.fresh_from = None
                self.calibration = None
            await asyncio.sleep(RETRY_SECONDS)

    # ---- detection --------------------------------------------------------

    async def detect(self) -> None:
        args = self.args
        streak, candidate, seen = 0, None, 0
        judged: tuple = ()  # the frequencies the history is about
        announced = None  # the flicker and frequency last reported
        history: deque = deque(maxlen=BASELINE_EVALUATIONS)
        while True:
            await asyncio.sleep(DETECTION_INTERVAL_SECONDS)
            window_samples = int(args.window * self.sample_rate)
            if (
                self.buffer is None
                or self.calibration is not None  # looks are being cued, not chosen
                or self.fresh_from is None
                or len(self.buffer) < self.buffer.maxlen
                # The whole analysed window must come from this flicker.
                or self.received - self.fresh_from < window_samples
                or self.received == seen  # the stream stalled; do not re-judge old data
            ):
                streak, candidate = 0, None
                continue
            seen = self.received
            frequencies = list(self.frequencies)
            if tuple(frequencies) != judged:
                judged = tuple(frequencies)
                history.clear()
            if len(frequencies) < 2:
                continue

            scores = self.window_scores(frequencies)
            # Background EEG correlates more with slow references, so the
            # lowest frequency would cross a shared threshold by chance far more
            # often. Judge each one against its own recent typical score.
            history.append(scores)
            if len(history) >= BASELINE_WARMUP_EVALUATIONS:
                floor = np.median(history, axis=0)
                scores = scores - floor + floor.mean()
            winner = ssvep.decide(scores, self.threshold, args.margin)

            streak = streak + 1 if winner == candidate else 1
            candidate = winner
            if streak < STABLE_EVALUATIONS:
                continue
            if winner is None:
                announced = None  # looked away: the same one may be chosen again
                continue
            frequency = frequencies[winner]
            # Once per look. BrainOS restarts the flicker after acting on it.
            if (self.onset, frequency) == announced:
                continue
            confidence = min(1.0, BRAINOS_CONFIDENCE_BAR * float(scores[winner]) / self.threshold)
            shown = [round(float(score), 3) for score in scores]
            print(f"  detected: {frequency:g} Hz  confidence={confidence:.2f}  scores={shown}")
            announced = (self.onset, frequency)
            if self.brainos is not None and not args.dry_run:
                await self.brainos.send(
                    json.dumps({"signal": "ssvep", "frequency": frequency, "confidence": round(confidence, 3)})
                )


    # ---- whether there is a signal at all -------------------------------------

    def status(self) -> dict:
        """Whether EEG is arriving, and how fast: the first thing to know when
        nothing is detected, and before a calibration is worth starting."""
        return {"decoder": {"streaming": self.arriving > 0.5 * self.sample_rate,
                            "samplesPerSecond": round(self.arriving)}}

    async def report_status(self) -> None:
        seen, at = self.received, time.monotonic()
        while True:
            await asyncio.sleep(STATUS_INTERVAL_SECONDS)
            now = time.monotonic()
            self.arriving = (self.received - seen) / (now - at)
            seen, at = self.received, now
            if self.brainos is None:
                continue
            try:
                await self.brainos.send(json.dumps(self.status()))
            except (OSError, WebSocketException):
                pass  # the connection is being re-made

    # ---- the signal, for BrainOS to draw --------------------------------------

    async def show_waves(self) -> None:
        """Sends BrainOS the filtered signal of the detection channels, thinned
        out, a few times a second: enough to draw as waves, so the user can
        see that the headset is on and what it is picking up."""
        rate_out = self.sample_rate / WAVE_EVERY
        sent = 0  # how many samples have been passed on
        while True:
            await asyncio.sleep(WAVE_INTERVAL_SECONDS)
            if self.brainos is None or self.buffer is None or len(self.buffer) < self.buffer.maxlen:
                continue
            # The newest samples sit at the filter's edge, where it is least sure: hold them back.
            end = self.received - int(WAVE_EDGE_SECONDS * self.sample_rate)
            # Nothing older than half a second: after a stall the picture skips ahead.
            start = max(sent, end - int(0.5 * self.sample_rate))
            if end - start < WAVE_EVERY:
                continue
            filtered = ssvep.preprocess(np.array(self.buffer), self.sample_rate)
            chunk = filtered[len(filtered) - (self.received - start):len(filtered) - (self.received - end):WAVE_EVERY]
            sent = end
            names = [ssvep.ELECTRODES.get(name, name) for name in self.args.channels]
            message = {"eeg": {"rate": rate_out, "channels": names, "samples": np.round(chunk, 1).tolist()}}
            try:
                await self.brainos.send(json.dumps(message))
            except (OSError, WebSocketException):
                pass  # the connection is being re-made


async def run(args: argparse.Namespace) -> None:
    decoder = Decoder(args)
    await asyncio.gather(
        decoder.read_eeg(), decoder.talk_to_brainos(), decoder.detect(), decoder.show_waves(), decoder.report_status()
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default=BRAINOS_URL, help="BrainOS socket (default: %(default)s)")
    parser.add_argument("--eeg-url", default=EEG_URL, help="EEG stream (default: %(default)s)")
    parser.add_argument("--channels", nargs="+", default=list(ssvep.DEFAULT_CHANNELS),
                        help='channels used for detection (default: "EEG 5" ... "EEG 8")')
    parser.add_argument("--window", type=float, default=4.0,
                        help="seconds of signal judged (default: %(default)s)")
    parser.add_argument("--threshold", type=float, default=None,
                        help="minimum CCA score for a detection (default: what the last calibration "
                             f"found, or {DEFAULT_THRESHOLD})")
    parser.add_argument("--margin", type=float, default=0.05,
                        help="minimum lead over the second-best frequency")
    parser.add_argument("--settle", type=float, default=0.5,
                        help="seconds ignored after the flicker starts, for the eyes to arrive")
    parser.add_argument("--dry-run", action="store_true", help="print detections without sending them")
    args = parser.parse_args()
    separator = "&" if "?" in args.eeg_url else "?"
    args.eeg_url += f"{separator}format=binary"

    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
