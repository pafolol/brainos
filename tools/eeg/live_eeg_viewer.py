"""Live eight-channel EEG viewer for the g.tec Unicorn Hybrid Black."""

from __future__ import annotations

import queue
import threading
import tkinter as tk
from collections import deque

from unicorn import SAMPLE_RATE, UnicornDevice, UnicornError, UnicornLibrary


EEG_NAMES = [f"EEG {number}" for number in range(1, 9)]
WINDOW_SECONDS = 5
SCANS_PER_READ = 10  # 40 ms of data per C API call at 250 Hz
REFRESH_MS = 40

COLORS = (
    "#00d4ff", "#ffcb45", "#63e6be", "#ff6b9d",
    "#b197fc", "#ffa94d", "#74c0fc", "#a9e34b",
)


class LiveEEGViewer:
    def __init__(self, root: tk.Tk, device: UnicornDevice) -> None:
        self.root = root
        self.device = device
        self.channel_indices = [device.channel_index(name) for name in EEG_NAMES]
        self.samples = [
            deque(maxlen=SAMPLE_RATE * WINDOW_SECONDS) for _ in EEG_NAMES
        ]
        self.data_queue: queue.Queue[list[list[float]] | BaseException] = queue.Queue(
            maxsize=20
        )
        self.stop_event = threading.Event()
        self.closed = False

        root.title(f"Unicorn Hybrid Black — {device.serial} — Live EEG")
        root.geometry("1200x800")
        root.minsize(700, 500)
        root.configure(bg="#111318")
        root.protocol("WM_DELETE_WINDOW", self.close)

        self.status = tk.StringVar(value="Starting acquisition...")
        tk.Label(
            root, textvariable=self.status, bg="#111318", fg="#d8dee9",
            anchor="w", padx=12, pady=8, font=("Segoe UI", 10),
        ).pack(fill="x")
        self.canvas = tk.Canvas(
            root, bg="#161a22", highlightthickness=0, borderwidth=0
        )
        self.canvas.pack(fill="both", expand=True, padx=10, pady=(0, 10))

    def start(self) -> None:
        threading.Thread(
            target=self._acquire, name="UnicornAcquisition", daemon=True
        ).start()
        self.root.after(REFRESH_MS, self._refresh)

    def _acquire(self) -> None:
        try:
            self.device.start(test_signal=False)
            while not self.stop_event.is_set():
                scans = self.device.read(SCANS_PER_READ)
                eeg_scans = [
                    [scan[index] for index in self.channel_indices] for scan in scans
                ]
                try:
                    self.data_queue.put_nowait(eeg_scans)
                except queue.Full:
                    try:
                        self.data_queue.get_nowait()
                    except queue.Empty:
                        pass
                    self.data_queue.put_nowait(eeg_scans)
        except BaseException as error:
            try:
                self.data_queue.put_nowait(error)
            except queue.Full:
                pass
        finally:
            try:
                self.device.close()
            except UnicornError as error:
                try:
                    self.data_queue.put_nowait(error)
                except queue.Full:
                    pass

    def _refresh(self) -> None:
        if self.closed:
            return

        received = 0
        try:
            while True:
                item = self.data_queue.get_nowait()
                if isinstance(item, BaseException):
                    self.status.set(f"Acquisition error: {item}")
                    self.stop_event.set()
                    break
                for scan in item:
                    for channel, value in enumerate(scan):
                        self.samples[channel].append(value)
                    received += 1
        except queue.Empty:
            pass

        if received or self.samples[0]:
            buffered = len(self.samples[0]) / SAMPLE_RATE
            self.status.set(
                f"LIVE  •  {self.device.serial}  •  8 EEG channels  •  "
                f"{SAMPLE_RATE} Hz  •  {buffered:.1f} s shown"
            )
            self._draw()
        self.root.after(REFRESH_MS, self._refresh)

    def _draw(self) -> None:
        canvas = self.canvas
        canvas.delete("all")
        width = max(canvas.winfo_width(), 1)
        height = max(canvas.winfo_height(), 1)
        left, right = 72, 12
        plot_width = max(width - left - right, 1)
        lane_height = height / len(EEG_NAMES)

        for channel, (name, color, values_deque) in enumerate(
            zip(EEG_NAMES, COLORS, self.samples)
        ):
            top = channel * lane_height
            middle = top + lane_height / 2
            canvas.create_line(
                left, middle, width - right, middle, fill="#313744", width=1
            )
            if channel:
                canvas.create_line(0, top, width, top, fill="#252a34")
            canvas.create_text(
                10, middle, text=name, anchor="w", fill=color,
                font=("Segoe UI Semibold", 10),
            )

            values = list(values_deque)
            if len(values) < 2:
                continue
            low, high = min(values), max(values)
            span = max(high - low, 1e-9)
            padding = lane_height * 0.12
            usable_height = max(lane_height - 2 * padding, 1)
            step = max(1, len(values) // max(int(plot_width), 1))
            points: list[float] = []
            for index in range(len(values) % step, len(values), step):
                seconds_ago = (len(values) - 1 - index) / SAMPLE_RATE
                x = width - right - (seconds_ago / WINDOW_SECONDS) * plot_width
                normalized = (values[index] - low) / span
                y = top + padding + (1.0 - normalized) * usable_height
                points.extend((x, y))
            if len(points) >= 4:
                canvas.create_line(*points, fill=color, width=1.25)

        canvas.create_text(
            width - right, height - 4, text="now", anchor="se",
            fill="#8992a3", font=("Segoe UI", 8),
        )
        canvas.create_text(
            left, height - 4, text=f"−{WINDOW_SECONDS} s", anchor="sw",
            fill="#8992a3", font=("Segoe UI", 8),
        )

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        self.stop_event.set()
        self.root.destroy()


def main() -> None:
    api = UnicornLibrary()
    serials = api.available_devices(only_paired=True)
    if not serials:
        raise UnicornError("No suite-paired Unicorn device is available.")

    device = api.open(serials[0])
    try:
        root = tk.Tk()
        viewer = LiveEEGViewer(root, device)
    except BaseException:
        device.close()
        raise
    viewer.start()
    root.mainloop()


if __name__ == "__main__":
    try:
        main()
    except (UnicornError, OSError, tk.TclError) as error:
        print(f"Error: {error}")
        raise SystemExit(1)
