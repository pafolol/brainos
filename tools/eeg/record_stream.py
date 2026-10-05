"""Record the live stream from the relay server to a CSV file.

    python record_stream.py                    # record until Ctrl+C
    python record_stream.py --seconds 120      # record two minutes
    python record_stream.py --url ws://127.0.0.1:8000/ws/stream

While it runs, type a label and press Enter to mark what is happening (for
example `10hz`, then `rest`). Every scan from then on carries that label in the
`marker` column. An empty line clears it.

Requires `pip install websockets`. It does not need the headset or its DLL, so
it runs on any computer.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import struct
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException


DEFAULT_URL = "wss://api.canilarpit.com/eeg/ws/stream"
OUTPUT_DIR = Path(__file__).resolve().parents[1] / "recordings"
RETRY_SECONDS = 2


class Recorder:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.marker = ""
        self.scans = 0
        self.lost = 0
        self._file = None
        self._writer = None
        self.channels: list[str] = []
        self.sample_rate = 250
        self._counter_index: int | None = None
        self._first_counter: float | None = None
        self._last_counter: float | None = None

    def configure(self, status: dict) -> None:
        channels = status.get("channels")
        if not channels:
            return
        if self._writer is None:
            self.channels = channels
            self.sample_rate = status["sample_rate"]
            self._counter_index = (
                channels.index("Counter") if "Counter" in channels else None
            )
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._file = self.path.open("w", newline="", encoding="utf-8")
            self._writer = csv.writer(self._file)
            # time_s comes from the device's own sample counter, so it stays
            # exact even though frames reach us in network-sized bursts.
            self._writer.writerow(["time_s", "received_at", *channels, "marker"])
        elif channels != self.channels:
            raise RuntimeError("the stream's channel layout changed mid-recording")

    def write(self, frame: bytes) -> None:
        if self._writer is None:
            return
        width = len(self.channels)
        values = struct.unpack(f"<{len(frame) // 4}f", frame)
        received_at = f"{time.time():.3f}"
        for offset in range(0, len(values), width):
            scan = values[offset : offset + width]
            if self._counter_index is None:
                elapsed = self.scans / self.sample_rate
            else:
                counter = scan[self._counter_index]
                if self._first_counter is None or counter < self._last_counter:
                    # First scan, or the headset restarted its counter.
                    base = 0 if self._first_counter is None else self.scans
                    self._first_counter = counter - base
                elif counter - self._last_counter > 1:
                    self.lost += int(counter - self._last_counter - 1)
                self._last_counter = counter
                elapsed = (counter - self._first_counter) / self.sample_rate
            self._writer.writerow([f"{elapsed:.3f}", received_at, *scan, self.marker])
            self.scans += 1

    def close(self) -> None:
        if self._file is not None and not self._file.closed:
            self._file.close()


def read_markers(recorder: Recorder, loop: asyncio.AbstractEventLoop) -> None:
    def set_marker(text: str) -> None:
        recorder.marker = text
        print(f"  marker = {text!r} at scan {recorder.scans}")

    for line in sys.stdin:
        loop.call_soon_threadsafe(set_marker, line.strip())


async def record(url: str, recorder: Recorder, on_frame=None) -> None:
    """Record forever; `on_frame` also receives each raw binary frame."""
    while True:
        try:
            async with connect(url) as ws:
                async for message in ws:
                    if isinstance(message, bytes):
                        recorder.write(message)
                        if on_frame is not None:
                            on_frame(message)
                        continue
                    status = json.loads(message)
                    if status.get("type") != "status":
                        continue
                    recorder.configure(status)
                    if status["live"]:
                        print(f"Recording {status['serial']} to {recorder.path}")
                    else:
                        print("Waiting for the headset to start streaming...")
        except (OSError, WebSocketException) as error:
            print(f"Connection lost ({error}); retrying in {RETRY_SECONDS} s...")
            await asyncio.sleep(RETRY_SECONDS)


async def report(recorder: Recorder) -> None:
    while True:
        await asyncio.sleep(10)
        if recorder.scans:
            print(f"  {recorder.scans} scans recorded, {recorder.lost} lost")


async def run(args: argparse.Namespace, recorder: Recorder) -> None:
    threading.Thread(
        target=read_markers,
        args=(recorder, asyncio.get_running_loop()),
        name="MarkerInput",
        daemon=True,
    ).start()
    tasks = asyncio.gather(record(args.url, recorder), report(recorder))
    try:
        await asyncio.wait_for(tasks, args.seconds)
    except asyncio.TimeoutError:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default=DEFAULT_URL, help="default: %(default)s")
    parser.add_argument(
        "--seconds", type=float, default=None, help="stop after this long"
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUTPUT_DIR / f"unicorn_{datetime.now():%Y%m%d_%H%M%S}.csv",
        help="CSV file to write (default: recordings/unicorn_<timestamp>.csv)",
    )
    args = parser.parse_args()
    separator = "&" if "?" in args.url else "?"
    args.url += f"{separator}format=binary"

    recorder = Recorder(args.output)
    try:
        asyncio.run(run(args, recorder))
    except KeyboardInterrupt:
        pass
    finally:
        recorder.close()
    print(f"Saved {recorder.scans} scans ({recorder.lost} lost) to {recorder.path}")


if __name__ == "__main__":
    main()
