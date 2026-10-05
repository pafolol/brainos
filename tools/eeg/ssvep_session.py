"""Run an SSVEP session: show the flickering stimulus and record the stream.

    python ssvep_session.py            # calibration: cued trials, for analysis
    python ssvep_session.py --live     # free viewing with live detection

It opens the stimulus in the browser, records the live stream to
recordings/ssvep_<timestamp>.csv and logs what was on screen, with wall-clock
times, to a matching _events.csv. Analyse a calibration run with
ssvep_analyze.py.

Run it on the computer whose screen shows the stimulus. Requires
`pip install websockets numpy scipy`.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import struct
import threading
import time
import webbrowser
from collections import deque
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

import ssvep
from record_stream import DEFAULT_URL, OUTPUT_DIR, Recorder, record


STIMULUS_PAGE = Path(__file__).with_name("ssvep_stimulus.html")
DETECTION_INTERVAL_SECONDS = 0.2
# Extra signal kept before the analysed window so filter edge effects fall outside it.
FILTER_PADDING_SECONDS = 1.0
# The same frequency must win this many evaluations in a row to count.
STABLE_EVALUATIONS = 3
# Each frequency's noise floor is its median score over the last 90 s; the
# median ignores the short spells spent looking at a marker. Raw scores are
# used for the first 10 s, until there is enough history.
BASELINE_EVALUATIONS = int(90 / DETECTION_INTERVAL_SECONDS)
BASELINE_WARMUP_EVALUATIONS = int(10 / DETECTION_INTERVAL_SECONDS)


class Session:
    def __init__(self, args: argparse.Namespace, recorder: Recorder) -> None:
        self.args = args
        self.recorder = recorder
        self.loop: asyncio.AbstractEventLoop | None = None
        self.finished = asyncio.Event()
        self.state: dict = {"detected": None, "scores": []}
        self.buffer: deque | None = None
        self.received = 0
        self._indices: list[int] | None = None
        events_path = recorder.path.with_name(recorder.path.stem + "_events.csv")
        events_path.parent.mkdir(parents=True, exist_ok=True)
        self._events_file = events_path.open("w", newline="", encoding="utf-8")
        self._events = csv.writer(self._events_file)
        self._events.writerow(["wall_time", "event", "frequency", "trial", "detail"])

    def config(self) -> dict:
        args = self.args
        return {
            "mode": "live" if args.live else "calibration",
            "frequencies": args.frequencies,
            "trial_seconds": args.trial_seconds,
            "rest_seconds": args.rest_seconds,
            "cue_seconds": args.cue_seconds,
            "repetitions": args.repetitions,
        }

    def log_event(self, wall_time, event, frequency="", trial="", detail="") -> None:
        self._events.writerow([f"{wall_time:.4f}", event, frequency, trial, detail])
        self._events_file.flush()

    def on_page_event(self, event: dict) -> None:
        name = event.get("event", "")
        frequency = event.get("frequency", "")
        self.log_event(
            float(event.get("time", time.time())), name, frequency,
            event.get("trial", ""), event.get("detail", ""),
        )
        # Approximate label in the recording itself; the events file is exact.
        if name == "trial_start":
            self.recorder.marker = str(frequency)
            print(f"  trial {event['trial'] + 1}: {frequency} Hz")
        elif name == "trial_end":
            self.recorder.marker = ""
        elif name == "session_start":
            print(f"Stimulus started ({event.get('detail')})")
        elif name == "session_end":
            self.finished.set()

    def on_frame(self, frame: bytes) -> None:
        channels = self.recorder.channels
        if self._indices is None:
            self._indices = [channels.index(name) for name in self.args.channels]
            keep = self.args.window + FILTER_PADDING_SECONDS
            self.buffer = deque(maxlen=int(keep * self.recorder.sample_rate))
        width = len(channels)
        values = struct.unpack(f"<{len(frame) // 4}f", frame)
        for offset in range(0, len(values), width):
            self.buffer.append([values[offset + index] for index in self._indices])
            self.received += 1

    async def detect(self) -> None:
        args = self.args
        streak, candidate, announced, seen = 0, None, None, 0
        history: deque = deque(maxlen=BASELINE_EVALUATIONS)
        while True:
            await asyncio.sleep(DETECTION_INTERVAL_SECONDS)
            if self.buffer is None or len(self.buffer) < self.buffer.maxlen:
                continue
            if self.received == seen:  # the stream stalled; do not re-judge old data
                streak, candidate = 0, None
                self.state = {"detected": None, "scores": []}
                continue
            seen = self.received

            rate = self.recorder.sample_rate
            filtered = ssvep.preprocess(np.array(self.buffer), rate)
            window = filtered[-int(args.window * rate):]
            scores = ssvep.cca_scores(window, rate, args.frequencies)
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
            stable = winner if streak >= STABLE_EVALUATIONS else None
            detected = None if stable is None else args.frequencies[stable]
            self.state = {"detected": detected, "scores": [round(s, 3) for s in scores]}
            if streak >= STABLE_EVALUATIONS and detected != announced:
                announced = detected
                shown = "none" if detected is None else f"{detected} Hz"
                print(f"  detected: {shown:8}  scores={self.state['scores']}")
                self.log_event(time.time(), "detected", detected or "", "",
                               " ".join(map(str, self.state["scores"])))

    def close(self) -> None:
        self._events_file.close()


def make_handler(session: Session):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, body: bytes, content_type: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path in ("/", "/index.html"):
                self._send(STIMULUS_PAGE.read_bytes(), "text/html; charset=utf-8")
            elif self.path == "/config":
                self._send(json.dumps(session.config()).encode(), "application/json")
            elif self.path == "/state":
                self._send(json.dumps(session.state).encode(), "application/json")
            else:
                self.send_error(404)

        def do_POST(self) -> None:
            if self.path != "/event":
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("Content-Length", 0))
                event = json.loads(self.rfile.read(length))
            except ValueError:
                self.send_error(400)
                return
            session.loop.call_soon_threadsafe(session.on_page_event, event)
            self._send(b"{}", "application/json")

        def log_message(self, *args) -> None:
            pass

    return Handler


async def run(args: argparse.Namespace, session: Session) -> None:
    session.loop = asyncio.get_running_loop()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(session))
    threading.Thread(target=server.serve_forever, name="Stimulus", daemon=True).start()
    page = f"http://127.0.0.1:{args.port}/"
    print(f"Stimulus page: {page}")
    if not args.no_browser:
        webbrowser.open(page)

    tasks = [asyncio.create_task(record(args.url, session.recorder, session.on_frame))]
    if args.live:
        tasks.append(asyncio.create_task(session.detect()))
    try:
        # A calibration run ends by itself; a live run goes on until Ctrl+C.
        await session.finished.wait()
        await asyncio.sleep(1.0)  # let the last frames of the final trial arrive
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        server.shutdown()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--live", action="store_true",
                        help="free viewing with live detection instead of cued trials")
    parser.add_argument("--url", default=DEFAULT_URL, help="default: %(default)s")
    parser.add_argument("--frequencies", type=float, nargs="+",
                        default=list(ssvep.FREQUENCIES), help="stimulus frequencies in Hz")
    parser.add_argument("--channels", nargs="+", default=list(ssvep.DEFAULT_CHANNELS),
                        help='channels used for detection (default: "EEG 5" ... "EEG 8")')
    parser.add_argument("--repetitions", type=int, default=5,
                        help="calibration trials per frequency")
    parser.add_argument("--trial-seconds", type=float, default=5.0)
    parser.add_argument("--rest-seconds", type=float, default=2.5)
    parser.add_argument("--cue-seconds", type=float, default=1.5)
    parser.add_argument("--window", type=float, default=3.0,
                        help="seconds of signal judged by the live detector")
    parser.add_argument("--threshold", type=float, default=0.40,
                        help="minimum CCA score for a live detection")
    parser.add_argument("--margin", type=float, default=0.05,
                        help="minimum lead over the second-best frequency")
    parser.add_argument("--port", type=int, default=8123)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument(
        "--output", type=Path,
        default=OUTPUT_DIR / f"ssvep_{datetime.now():%Y%m%d_%H%M%S}.csv",
    )
    args = parser.parse_args()
    separator = "&" if "?" in args.url else "?"
    args.url += f"{separator}format=binary"

    recorder = Recorder(args.output)
    session = Session(args, recorder)
    try:
        asyncio.run(run(args, session))
    except KeyboardInterrupt:
        pass
    finally:
        recorder.close()
        session.close()
    print(f"Saved {recorder.scans} scans ({recorder.lost} lost) to {recorder.path}")
    if not args.live and recorder.scans:
        print(f'Next: python ssvep_analyze.py "{recorder.path}"')


if __name__ == "__main__":
    main()
