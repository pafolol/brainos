# Eye-tracking models

The files in this folder are downloaded by `npm run models` and bundled with
the app. They are not kept in git.

| File | What | Source | License |
|---|---|---|---|
| `face_landmarks.onnx` | MediaPipe FaceMesh V2: 478 face landmarks including both irises | [senty-au/face_landmarks_detector-ONNX](https://huggingface.co/senty-au/face_landmarks_detector-ONNX) | Apache-2.0 |
| `face_detector.onnx`, `face_detector.data` | MediaPipe BlazeFace face detector | [Heliosoph/mediapipe-face-onnx](https://huggingface.co/Heliosoph/mediapipe-face-onnx) | Apache-2.0 |

| `gaze_estimation_adas_0002.onnx` | Intel OpenVINO gaze estimation: two eye images in, a gaze vector out | [PINTO_model_zoo 091](https://github.com/PINTO0309/PINTO_model_zoo/tree/main/091_gaze-estimation-adas-0002), a conversion of [Intel's model](https://docs.openvino.ai/2023.3/omz_models_model_gaze_estimation_adas_0002.html) | Apache-2.0 |

The first two are ONNX exports of models published by Google as part of
[MediaPipe](https://github.com/google-ai-edge/mediapipe); the third is an
ONNX conversion of a model published by Intel in the Open Model Zoo. All are
under the Apache License 2.0: <https://www.apache.org/licenses/LICENSE-2.0>,
and are redistributed unmodified.
