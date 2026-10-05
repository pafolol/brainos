"""Decode SSVEP from the live EEG stream and tell BrainOS what was looked at.

    python tools/eeg/ssvep_decoder.py --window 4 --threshold 0.28

It reads the headset's stream from the relay server, listens to BrainOS for
what is flickering (the action markers, or the cells of the SSVEP keyboard)
and, when the EEG follows one of those frequencies, reports that frequency.
BrainOS matches it to whatever flickers at it and acts.

The detection is the one of `ssvep_session.py --live`: CCA over the
parieto-occipital channels, each frequency judged against its own recent
typical score, and the same winner several evaluations in a row. Find
`--threshold` for a headset and a user with `ssvep_analyze.py`.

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


class Decoder:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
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
            print(f"Flicker: {' '.join(f'{f:g}' for f in frequencies)} Hz")
        self.frequencies = frequencies
        self.onset = stimulus.get("onset")
        # Signal from before the flicker started (and while the eyes were
        # still getting there) says nothing about what they chose.
        self.fresh_from = self.received + int(self.args.settle * self.sample_rate)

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
                        elif event.get("event") == "intent" and not event.get("accepted"):
                            print(f"  BrainOS refused it: {event.get('reason')}")
            except (OSError, WebSocketException) as error:
                print(f"BrainOS: not reachable ({error}); retrying in {RETRY_SECONDS} s...")
            finally:
                self.brainos = None
                self.onset = None
                self.fresh_from = None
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

            filtered = ssvep.preprocess(np.array(self.buffer), self.sample_rate)
            scores = ssvep.cca_scores(filtered[-window_samples:], self.sample_rate, frequencies)
            # Background EEG correlates more with slow references, so the
            # lowest frequency would cross a shared threshold by chance far more
            # often. Judge each one against its own recent typical score.
            history.append(scores)
            if len(history) >= BASELINE_WARMUP_EVALUATIONS:
                floor = np.median(history, axis=0)
                scores = scores - floor + floor.mean()
            winner = ssvep.decide(scores, args.threshold, args.margin)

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
            confidence = min(1.0, BRAINOS_CONFIDENCE_BAR * float(scores[winner]) / args.threshold)
            shown = [round(float(score), 3) for score in scores]
            print(f"  detected: {frequency:g} Hz  confidence={confidence:.2f}  scores={shown}")
            announced = (self.onset, frequency)
            if self.brainos is not None and not args.dry_run:
                await self.brainos.send(
                    json.dumps({"signal": "ssvep", "frequency": frequency, "confidence": round(confidence, 3)})
                )


async def run(args: argparse.Namespace) -> None:
    decoder = Decoder(args)
    await asyncio.gather(decoder.read_eeg(), decoder.talk_to_brainos(), decoder.detect())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default=BRAINOS_URL, help="BrainOS socket (default: %(default)s)")
    parser.add_argument("--eeg-url", default=EEG_URL, help="EEG stream (default: %(default)s)")
    parser.add_argument("--channels", nargs="+", default=list(ssvep.DEFAULT_CHANNELS),
                        help='channels used for detection (default: "EEG 5" ... "EEG 8")')
    parser.add_argument("--window", type=float, default=4.0,
                        help="seconds of signal judged (default: %(default)s)")
    parser.add_argument("--threshold", type=float, default=0.28,
                        help="minimum CCA score for a detection (default: %(default)s)")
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
