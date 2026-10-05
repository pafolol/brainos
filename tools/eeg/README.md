# EEG tools: Unicorn headset, relay stream and SSVEP

Everything needed to use SSVEP with BrainOS from this repository. Reading the
stream and decoding it (`record_stream.py`, the `ssvep_*.py` scripts) runs on
any computer; only talking to the headset itself needs the vendor's library.

## Unicorn C API from Python

These scripts use Python's built-in `ctypes` module to call `Unicorn.dll`,
which comes with g.tec's Unicorn Suite and is not in this repository: copy it
to `tools/Lib/Unicorn.dll`, or pass its path to `UnicornLibrary(dll_path)`.
No Python packages or C compiler are required.

Requirements:

- Windows with the Unicorn drivers/software installed
- A paired Unicorn Hybrid Black
- 64-bit Python 3.10 or newer (the included DLL is 64-bit)

Run from this directory:

```powershell
cd tools/eeg
py -3 example_acquisition.py
```

The script connects to the first paired device, records five seconds at 250 Hz,
and writes `unicorn_data.csv`. Change `DURATION_SECONDS` in
`example_acquisition.py` to record for a different duration.

## Live eight-channel EEG viewer

The live viewer plots `EEG 1` through `EEG 8` over a rolling five-second
window. It excludes the nine auxiliary channels returned by the C API.

```powershell
python live_eeg_viewer.py
```

Close the window to stop acquisition and disconnect safely. It uses Tkinter
from the Python standard library, so Matplotlib is not required.

## Streaming to the relay server

`stream_to_server.py` sends all 17 channels live to the relay server. This
script needs one package: `pip install websockets`.

```powershell
python stream_to_server.py --token <the server's ingest token>
```

The deployed server URL is the default (`--url` overrides it). The token is
not in the repository: pass `--token` or set `UNICORN_INGEST_TOKEN`. Watch the stream at <https://api.canilarpit.com/eeg/>.

It reconnects automatically if the server drops. Add `--simulate` to send
synthetic data without a headset.

## Recording and SSVEP

These scripts read the stream back from the server, so they run on any
computer (no headset or DLL needed): `pip install websockets numpy scipy`.

| Script | What it does |
| --- | --- |
| `record_stream.py` | Records the stream to `tools/recordings/*.csv` (not committed). Type a label + Enter to mark the data. |
| `ssvep_session.py` | Shows the BrainOS layout in the browser (a flickering marker at each edge: up 8, left 10, down 12, right 15 Hz), records the stream and logs each cued trial. |
| `ssvep_session.py --live` | Same stimulus, free viewing; prints the frequency being looked at and outlines its box in green. |
| `ssvep_decoder.py` | The same live detection, connected to BrainOS: it learns from BrainOS what is flickering (the action markers, or the SSVEP keyboard) and reports what was looked at. See the main README. |
| `ssvep_analyze.py <recording.csv>` | Signal quality, detection accuracy per window length, and a suggested `--threshold` for live mode. `--plot` saves spectra. |

Typical order: run `ssvep_session.py` (about 3 minutes, 20 trials), analyse the
recording, then run `ssvep_session.py --live` with the suggested settings. Run
the session on the computer whose screen shows the stimulus, so the trial times
and the recording share one clock.

Detection is CCA over the parieto-occipital channels (`EEG 5`–`EEG 8`: Pz, PO7,
Oz, PO8); the shared code is in `ssvep.py`.

The reusable wrapper is in `unicorn.py`:

```python
from unicorn import UnicornLibrary

api = UnicornLibrary()
serial = api.available_devices()[0]

with api.open(serial) as device:
    device.start()
    one_scan = device.read()[0]
    print(one_scan)
```
