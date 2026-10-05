"""Small ctypes wrapper for the g.tec Unicorn C API."""

from __future__ import annotations

import ctypes
import struct
from pathlib import Path


SAMPLE_RATE = 250
SERIAL_LENGTH = 14
SUCCESS = 0

Handle = ctypes.c_uint64
DeviceSerial = ctypes.c_char * SERIAL_LENGTH


class UnicornError(RuntimeError):
    """Raised when a Unicorn C API call fails."""


class UnicornLibrary:
    def __init__(self, dll_path: str | Path | None = None) -> None:
        if struct.calcsize("P") != 8:
            raise UnicornError("Unicorn.dll is 64-bit; use a 64-bit Python installation.")

        if dll_path is None:
            dll_path = Path(__file__).resolve().parents[1] / "Lib" / "Unicorn.dll"
        self.dll_path = Path(dll_path).resolve()

        try:
            # The header declares the default C calling convention (cdecl).
            self._dll = ctypes.CDLL(str(self.dll_path))
        except OSError as exc:
            raise UnicornError(f"Could not load {self.dll_path}: {exc}") from exc

        self._declare_functions()

    def _declare_functions(self) -> None:
        dll = self._dll

        dll.UNICORN_GetApiVersion.argtypes = []
        dll.UNICORN_GetApiVersion.restype = ctypes.c_float

        dll.UNICORN_GetLastErrorText.argtypes = []
        dll.UNICORN_GetLastErrorText.restype = ctypes.c_char_p

        dll.UNICORN_GetAvailableDevices.argtypes = [
            ctypes.POINTER(DeviceSerial),
            ctypes.POINTER(ctypes.c_uint32),
            ctypes.c_int32,
        ]
        dll.UNICORN_GetAvailableDevices.restype = ctypes.c_int

        dll.UNICORN_OpenDevice.argtypes = [ctypes.c_char_p, ctypes.POINTER(Handle)]
        dll.UNICORN_OpenDevice.restype = ctypes.c_int

        dll.UNICORN_CloseDevice.argtypes = [ctypes.POINTER(Handle)]
        dll.UNICORN_CloseDevice.restype = ctypes.c_int

        dll.UNICORN_StartAcquisition.argtypes = [Handle, ctypes.c_int32]
        dll.UNICORN_StartAcquisition.restype = ctypes.c_int

        dll.UNICORN_StopAcquisition.argtypes = [Handle]
        dll.UNICORN_StopAcquisition.restype = ctypes.c_int

        dll.UNICORN_GetNumberOfAcquiredChannels.argtypes = [
            Handle,
            ctypes.POINTER(ctypes.c_uint32),
        ]
        dll.UNICORN_GetNumberOfAcquiredChannels.restype = ctypes.c_int

        dll.UNICORN_GetChannelIndex.argtypes = [
            Handle,
            ctypes.c_char_p,
            ctypes.POINTER(ctypes.c_uint32),
        ]
        dll.UNICORN_GetChannelIndex.restype = ctypes.c_int

        dll.UNICORN_GetData.argtypes = [
            Handle,
            ctypes.c_uint32,
            ctypes.POINTER(ctypes.c_float),
            ctypes.c_uint32,
        ]
        dll.UNICORN_GetData.restype = ctypes.c_int

    @property
    def api_version(self) -> float:
        return float(self._dll.UNICORN_GetApiVersion())

    def _check(self, error_code: int) -> None:
        if error_code == SUCCESS:
            return
        message = self._dll.UNICORN_GetLastErrorText()
        text = message.decode("utf-8", errors="replace") if message else "Unknown error"
        raise UnicornError(f"Unicorn error {error_code}: {text}")

    def available_devices(self, only_paired: bool = True) -> list[str]:
        count = ctypes.c_uint32(0)
        self._check(
            self._dll.UNICORN_GetAvailableDevices(
                None, ctypes.byref(count), int(only_paired)
            )
        )
        if count.value == 0:
            return []

        serials = (DeviceSerial * count.value)()
        self._check(
            self._dll.UNICORN_GetAvailableDevices(
                serials, ctypes.byref(count), int(only_paired)
            )
        )
        return [bytes(serial).split(b"\0", 1)[0].decode("ascii") for serial in serials]

    def open(self, serial: str) -> "UnicornDevice":
        handle = Handle(0)
        self._check(
            self._dll.UNICORN_OpenDevice(serial.encode("ascii"), ctypes.byref(handle))
        )
        return UnicornDevice(self, serial, handle)


class UnicornDevice:
    def __init__(self, library: UnicornLibrary, serial: str, handle: Handle) -> None:
        self.library = library
        self.serial = serial
        self._handle = handle
        self._acquiring = False
        self._closed = False

    @property
    def channel_count(self) -> int:
        count = ctypes.c_uint32(0)
        self.library._check(
            self.library._dll.UNICORN_GetNumberOfAcquiredChannels(
                self._handle, ctypes.byref(count)
            )
        )
        return count.value

    def channel_index(self, name: str) -> int:
        """Return the position of a named channel in each acquired scan."""
        index = ctypes.c_uint32(0)
        self.library._check(
            self.library._dll.UNICORN_GetChannelIndex(
                self._handle, name.encode("ascii"), ctypes.byref(index)
            )
        )
        return index.value

    def start(self, test_signal: bool = False) -> None:
        self.library._check(
            self.library._dll.UNICORN_StartAcquisition(
                self._handle, int(test_signal)
            )
        )
        self._acquiring = True

    def read(self, scans: int = 1) -> list[list[float]]:
        if scans < 1:
            raise ValueError("scans must be at least 1")

        channels = self.channel_count
        value_count = scans * channels
        buffer = (ctypes.c_float * value_count)()
        # The vendor C++ example passes the destination buffer size in bytes.
        buffer_size_bytes = ctypes.sizeof(buffer)
        self.library._check(
            self.library._dll.UNICORN_GetData(
                self._handle, scans, buffer, buffer_size_bytes
            )
        )
        return [
            list(buffer[offset : offset + channels])
            for offset in range(0, value_count, channels)
        ]

    def stop(self) -> None:
        if self._acquiring:
            self.library._check(
                self.library._dll.UNICORN_StopAcquisition(self._handle)
            )
            self._acquiring = False

    def close(self) -> None:
        if self._closed:
            return
        try:
            self.stop()
        finally:
            self.library._check(
                self.library._dll.UNICORN_CloseDevice(ctypes.byref(self._handle))
            )
            self._closed = True

    def __enter__(self) -> "UnicornDevice":
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.close()
