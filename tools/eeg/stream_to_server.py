"""Stream every Unicorn channel to the relay server over a WebSocket.

    python stream_to_server.py --token TOKEN   # deployed server, real headset
    python stream_to_server.py --simulate --token TOKEN   # synthetic data, no headset needed
    python stream_to_server.py --url ws://127.0.0.1:8000/ws/ingest --token SECRET

Requires `pip install websockets` (version 13 or newer).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import struct
import threading
import time

from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

from unicorn import SAMPLE_RATE, UnicornError, UnicornLibrary


CHANNEL_NAMES = (
    [f"EEG {number}" for number in range(1, 9)]
    + [f"Accelerometer {axis}" for axis in "XYZ"]
    + [f"Gyroscope {axis}" for axis in "XYZ"]
    + ["Battery Level", "Counter", "Validation Indicator"]
)
DEFAULT_URL = "wss://api.canilarpit.com/eeg/ws/ingest"
SCANS_PER_FRAME = 10 # 40 ms of data per WebSocket message at 250 Hz
# Frames kept while the server is unreachable (~10 s); older ones are dropped.
MAX_QUEUED_FRAMES = 250
MAX_BACKOFF_SECONDS = 15


class SimulatedDevice:
    """Stands in for the headset so the pipeline can be tested without one."""

    serial = "SIMULATED"

    def __init__(self) -> None:
        self._counter = 0
        self._deadline = time.monotonic()

    def start(self, test_signal: bool = False) -> None:
        self._deadline = time.monotonic()

    def read(self, scans: int = 1) -> list[list[float]]:
        self._deadline += scans / SAMPLE_RATE
        time.sleep(max(0.0, self._deadline - time.monotonic()))
        rows = []
        for _ in range(scans):
            self._counter += 1
            t = self._counter / SAMPLE_RATE
            eeg = [
                50.0 * math.sin(2 * math.pi * (4 + 2 * channel) * t)
                for channel in range(8)
            ]
            rows.append(
                eeg + [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 100.0, float(self._counter), 1.0]
            )
        return rows

    def close(self) -> None:
        pass


def acquired_channel_names(device) -> list[str]:
    """Names of the acquired channels, in the order they appear in each scan."""
    if isinstance(device, SimulatedDevice):
        return list(CHANNEL_NAMES)
    positions = {}
    for name in CHANNEL_NAMES:
        try:
            positions[name] = device.channel_index(name)
        except UnicornError:
            pass  # channel disabled in the amplifier configuration
    return sorted(positions, key=positions.get)


def acquire(device, test_signal, loop, frames, stop) -> None:
    """Blocking acquisition loop; runs in its own thread and owns the device."""

    def offer(item) -> None:
        if frames.full():
            frames.get_nowait()
        frames.put_nowait(item)

    try:
        device.start(test_signal=test_signal)
        while not stop.is_set():
            scans = device.read(SCANS_PER_FRAME)
            values = [value for scan in scans for value in scan]
            # Wire format: little-endian float32, scan after scan.
            frame = struct.pack(f"<{len(values)}f", *values)
            loop.call_soon_threadsafe(offer, frame)
    except BaseException as error:
        if not stop.is_set():
            loop.call_soon_threadsafe(offer, error)  # re-raised by the sender
    finally:
        try:
            device.close()
        except UnicornError as error:
            print(f"Error while closing the device: {error}")


async def send_forever(url: str, token: str, hello: dict, frames: asyncio.Queue) -> None:
    backoff = 1
    while True:
        try:
            async with connect(
                url, additional_headers={"Authorization": f"Bearer {token}"}
            ) as ws:
                await ws.send(json.dumps(hello))
                print(f"Streaming to {url}")
                backoff = 1
                while True:
                    item = await frames.get()
                    if isinstance(item, BaseException):
                        raise item
                    await ws.send(item)
        except (OSError, WebSocketException, asyncio.TimeoutError) as error:
            print(f"Server connection lost ({error}); retrying in {backoff} s...")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, MAX_BACKOFF_SECONDS)


async def run(args: argparse.Namespace) -> None:
    if args.simulate:
        device = SimulatedDevice()
    else:
        api = UnicornLibrary()
        serials = api.available_devices(only_paired=True)
        if not serials:
            raise UnicornError(
                "No paired Unicorn was found. Pair it in Windows Bluetooth settings first."
            )
        print(f"Connecting to {serials[0]}...")
        device = api.open(serials[0])

    try:
        hello = {
            "serial": device.serial,
            "sample_rate": SAMPLE_RATE,
            "channels": acquired_channel_names(device),
        }
    except BaseException:
        device.close()
        raise
    print(f"{len(hello['channels'])} channels at {SAMPLE_RATE} Hz")

    frames: asyncio.Queue = asyncio.Queue(MAX_QUEUED_FRAMES)
    stop = threading.Event()
    thread = threading.Thread(
        target=acquire,
        args=(device, args.test_signal, asyncio.get_running_loop(), frames, stop),
        name="UnicornAcquisition",
        daemon=True,
    )
    thread.start()
    try:
        await send_forever(args.url, args.token, hello, frames)
    finally:
        # The acquisition thread closes the device once its current read returns.
        stop.set()
        await asyncio.to_thread(thread.join, 5)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--url",
        default=os.environ.get("UNICORN_SERVER_URL", DEFAULT_URL),
        help="ingest endpoint (default: %(default)s; or set UNICORN_SERVER_URL)",
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("UNICORN_INGEST_TOKEN"),
        help="the server's INGEST_TOKEN (or set UNICORN_INGEST_TOKEN)",
    )
    parser.add_argument(
        "--simulate", action="store_true", help="send synthetic data; no headset needed"
    )
    parser.add_argument(
        "--test-signal", action="store_true", help="use the amplifier's test signal"
    )
    args = parser.parse_args()
    # The token is a secret of whoever runs the server; it is not kept in the repository.
    if not args.token:
        parser.error("give the server's ingest token with --token or UNICORN_INGEST_TOKEN")

    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        print("Stopped.")
    except (UnicornError, OSError) as error:
        print(f"Error: {error}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
