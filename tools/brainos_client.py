"""Drive BrainOS from Python.

This is the shape a BCI process takes: connect to the local WebSocket, send
commands or signals as JSON, optionally read the events BrainOS emits.

    pip install websockets

    python tools/brainos_client.py MOVE_RIGHT
    python tools/brainos_client.py OPEN code
    python tools/brainos_client.py FOCUS brain SELECT
    python tools/brainos_client.py gaze 0.52 0.31 0.94
    python tools/brainos_client.py ssvep W 0.9
    python tools/brainos_client.py look code.preview.el.0
    python tools/brainos_client.py ssvep 10hz 0.92
    python tools/brainos_client.py state
    python tools/brainos_client.py listen
    python tools/brainos_client.py repl

As a library:

    async with BrainOS() as shell:
        await shell.command("OPEN", target="code")
        await shell.gaze(0.52, 0.31, confidence=0.94)
        await shell.ssvep(frequency=10.0, confidence=0.91)
        async for event in shell.events():   # stimulus changes, focus changes...
            ...
"""

from __future__ import annotations

import argparse
import asyncio
import json
import shlex
import sys
from typing import Any, AsyncIterator

import websockets

DEFAULT_URL = "ws://127.0.0.1:8765"

BARE = {"MOVE_UP", "MOVE_DOWN", "MOVE_LEFT", "MOVE_RIGHT", "SELECT", "BACK", "HOME"}
WITH_TARGET = {"FOCUS", "OPEN", "ACTIVATE"}


class BrainOS:
    """A connection to a running BrainOS shell."""

    def __init__(self, url: str = DEFAULT_URL) -> None:
        self.url = url
        self._socket: Any = None

    async def __aenter__(self) -> "BrainOS":
        self._socket = await websockets.connect(self.url)
        return self

    async def __aexit__(self, *_: object) -> None:
        await self._socket.close()

    async def send(self, message: dict[str, Any]) -> None:
        await self._socket.send(json.dumps(message))

    async def command(self, type: str, **fields: Any) -> None:
        """Send a BrainCommand, e.g. command("OPEN", target="code")."""
        await self.send({"type": type, **fields})

    async def gaze(self, x: float, y: float, confidence: float = 1.0) -> None:
        """Report where the user is looking, in normalised screen coordinates."""
        await self.send({"signal": "gaze", "x": x, "y": y, "confidence": confidence})

    async def ssvep(
        self,
        frequency: float | None = None,
        *,
        position: str | None = None,
        target: str | None = None,
        confidence: float = 1.0,
    ) -> None:
        """Report what the decoder found: the frequency in Hz, or the slot's
        compass point (N, W, S, E), or its target id. BrainOS matches a
        frequency to whichever action flickers at it."""
        message: dict[str, Any] = {"signal": "ssvep", "confidence": confidence}
        if frequency is not None:
            message["frequency"] = frequency
        elif position is not None:
            message["position"] = position
        elif target is not None:
            message["target"] = target
        else:
            raise ValueError("give a frequency, a position or a target")
        await self.send(message)

    async def state(self, timeout: float = 2.0) -> dict[str, Any]:
        """Ask for the current module, focus and the on-screen targets."""
        await self.send({"request": "state"})
        async with asyncio.timeout(timeout):
            async for event in self.events():
                if event.get("event") == "state":
                    return event
        raise TimeoutError("BrainOS did not answer")

    async def events(self) -> AsyncIterator[dict[str, Any]]:
        """Everything BrainOS emits: state, focus, module, stimulus, intent, error."""
        async for raw in self._socket:
            try:
                yield json.loads(raw)
            except json.JSONDecodeError:
                continue


def parse(tokens: list[str]) -> list[dict[str, Any]]:
    """Turn `OPEN code gaze 0.5 0.3` into protocol messages."""
    messages: list[dict[str, Any]] = []
    queue = list(tokens)

    def is_number(text: str) -> bool:
        try:
            float(text)
            return True
        except ValueError:
            return False

    while queue:
        token = queue.pop(0)
        upper = token.upper()
        if token.startswith(("{", "[")):
            messages.append(json.loads(token))
        elif upper == "GAZE":
            x, y = float(queue.pop(0)), float(queue.pop(0))
            confidence = float(queue.pop(0)) if queue and is_number(queue[0]) else 0.95
            messages.append({"signal": "gaze", "x": x, "y": y, "confidence": confidence})
        elif upper == "LOOK":
            messages.append({"simulate": "gaze", "target": queue.pop(0)})
        elif upper == "SSVEP":
            # What was detected: a compass point (N W S E), "10hz", or a target id.
            what = queue.pop(0)
            confidence = float(queue.pop(0)) if queue and is_number(queue[0]) else 0.9
            if what.lower().endswith("hz") and is_number(what[:-2]):
                messages.append({"signal": "ssvep", "frequency": float(what[:-2]), "confidence": confidence})
            elif what.upper() in ("N", "W", "S", "E"):
                messages.append({"signal": "ssvep", "position": what.upper(), "confidence": confidence})
            else:
                messages.append({"signal": "ssvep", "target": what, "confidence": confidence})
        elif upper in WITH_TARGET:
            messages.append({"type": upper, "target": queue.pop(0)})
        elif upper == "CLOSE":
            has_target = bool(queue) and queue[0].upper() not in BARE | WITH_TARGET
            messages.append({"type": "CLOSE", "target": queue.pop(0)} if has_target else {"type": "CLOSE"})
        elif upper == "TEXT":
            messages.append({"type": "TEXT", "value": queue.pop(0) if queue else ""})
        elif upper == "SYSTEM":
            messages.append({"type": "SYSTEM", "action": queue.pop(0)})
        elif upper in BARE:
            messages.append({"type": upper})
        else:
            raise ValueError(f'Unknown command "{token}"')
    return messages


async def repl(shell: BrainOS) -> None:
    print("Connected. Type commands (OPEN code, ssvep W 0.9, gaze 0.5 0.5), 'state', or 'quit'.")

    async def show_events() -> None:
        async for event in shell.events():
            # Stimulus events are for decoders; keep the prompt usable.
            if event.get("event") != "stimulus":
                print(f"\n< {json.dumps(event)}")

    printer = asyncio.create_task(show_events())
    try:
        while True:
            line = (await asyncio.to_thread(input, "brainos> ")).strip()
            if line in {"quit", "exit"}:
                return
            if not line:
                continue
            try:
                messages = [{"request": "state"}] if line == "state" else parse(shlex.split(line))
            except (ValueError, IndexError) as error:
                print(f"  {error or 'missing argument'}")
                continue
            for message in messages:
                await shell.send(message)
    except (EOFError, KeyboardInterrupt):
        pass
    finally:
        printer.cancel()


async def main() -> int:
    parser = argparse.ArgumentParser(description="Send commands and signals to BrainOS.")
    parser.add_argument("words", nargs="*", help="commands, e.g. OPEN code / ssvep 10hz 0.9 / state / listen / repl")
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--delay", type=float, default=0.35, help="seconds between messages")
    options = parser.parse_args()
    mode = options.words[0].lower() if options.words else "repl"

    try:
        async with BrainOS(options.url) as shell:
            if mode == "repl":
                await repl(shell)
            elif mode == "listen":
                async for event in shell.events():
                    print(json.dumps(event))
            elif mode == "state":
                print(json.dumps(await shell.state(), indent=2))
            else:
                for index, message in enumerate(parse(options.words)):
                    if index:
                        await asyncio.sleep(options.delay)
                    await shell.send(message)
                    print(f"> {json.dumps(message)}")
                await asyncio.sleep(0.3)
    except (ValueError, IndexError) as error:
        print(f"{error or 'missing argument'}", file=sys.stderr)
        return 2
    except OSError as error:
        print(f"Could not reach BrainOS at {options.url}: {error}", file=sys.stderr)
        print("Start the desktop app, or `npm run relay` when using the browser preview.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(asyncio.run(main()))
    except KeyboardInterrupt:
        sys.exit(130)
