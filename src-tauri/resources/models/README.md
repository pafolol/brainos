# Eye-tracking models

The files in this folder are downloaded by `npm run models` and bundled with
the app. They are not kept in git.

| File | What | Source | License |
|---|---|---|---|
| `face_landmarks.onnx` | MediaPipe FaceMesh V2: 478 face landmarks including both irises | [senty-au/face_landmarks_detector-ONNX](https://huggingface.co/senty-au/face_landmarks_detector-ONNX) | Apache-2.0 |
| `face_detector.onnx`, `face_detector.data` | MediaPipe BlazeFace face detector | [Heliosoph/mediapipe-face-onnx](https://huggingface.co/Heliosoph/mediapipe-face-onnx) | Apache-2.0 |

Both are ONNX exports of models published by Google as part of
[MediaPipe](https://github.com/google-ai-edge/mediapipe) under the Apache
License 2.0: <https://www.apache.org/licenses/LICENSE-2.0>. They are
redistributed unmodified.
