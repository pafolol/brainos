# EEG tools: SSVEP from the relay stream

These scripts read the headset's stream back from the relay server, so they
run on any computer: no headset, driver or vendor library is needed here.
Sending the headset's data to the server is done elsewhere, on the computer
the headset is connected to.

```powershell
pip install websockets numpy scipy
cd tools/eeg
python ssvep_session.py --live --window 4 --threshold 0.28
```

| Script | What it does |
| --- | --- |
| `record_stream.py` | Records the stream to `tools/recordings/*.csv` (not committed). Type a label + Enter to mark the data. |
| `ssvep_session.py` | Shows the BrainOS layout in the browser (a flickering marker at each edge: up 8, left 10, down 12, right 15 Hz), records the stream and logs each cued trial. |
| `ssvep_session.py --live` | Same stimulus, free viewing; prints the frequency being looked at and outlines its box in green. |
| `ssvep_decoder.py` | The same live detection, connected to BrainOS: it learns from BrainOS what is flickering (the action markers, or the SSVEP keyboard) and reports what was looked at. Its threshold comes from the SSVEP calibration in Settings, under BCI. See the main README. |
| `ssvep_analyze.py <recording.csv>` | Signal quality, detection accuracy per window length, and a suggested `--threshold` for live mode. `--plot` saves spectra. |

Typical order: run `ssvep_session.py` (about 3 minutes, 20 trials), analyse the
recording, then run `ssvep_session.py --live` with the suggested settings. Run
the session on the computer whose screen shows the stimulus, so the trial times
and the recording share one clock.

Detection is CCA over the parieto-occipital channels (`EEG 5`–`EEG 8`: Pz, PO7,
Oz, PO8); the shared code is in `ssvep.py`. Watch the stream at
<https://api.canilarpit.com/eeg/>.
