// Downloads the eye-tracking models into src-tauri/resources/models.
//
// They are bundled with the app but too large to keep in git. Every file is
// pinned to a commit and checked against its SHA-256, so a changed upstream
// file fails loudly instead of silently changing how gaze behaves.
//
//   npm run models
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "resources", "models");

const LANDMARKS = "https://huggingface.co/senty-au/face_landmarks_detector-ONNX/resolve/337d58218b5b1cc597ca3c67360880b920f6ce7b";
const DETECTOR = "https://huggingface.co/Heliosoph/mediapipe-face-onnx/resolve/40558a441d87663a533137cefb838e853ef491da";

/** Both are ONNX exports of Google's MediaPipe models, Apache-2.0. */
const MODELS = [
  {
    // FaceMesh V2: 478 landmarks, the last ten being the irises.
    file: "face_landmarks.onnx",
    url: `${LANDMARKS}/onnx/model.onnx`,
    sha256: "7d6e82dee82a1dca5fbddb282b3cc74571833a530de317fc22ae325c3358beeb",
  },
  {
    // BlazeFace; its weights live in the .data file next to it.
    file: "face_detector.onnx",
    url: `${DETECTOR}/float/face_detector.onnx`,
    sha256: "7455604fc33f56a5f90b9489ef0fc30d8d8921c23b03ac1c74b95c9a2eb47108",
  },
  {
    file: "face_detector.data",
    url: `${DETECTOR}/float/face_detector.data`,
    sha256: "990a8bec20de1515437cafdae3f5debbc6961ae3e2e6e9f78522853c036d618c",
  },
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

await mkdir(target, { recursive: true });
for (const model of MODELS) {
  const path = join(target, model.file);
  const existing = await readFile(path).catch(() => null);
  if (existing && sha256(existing) === model.sha256) {
    console.log(`ok       ${model.file}`);
    continue;
  }
  const response = await fetch(model.url);
  if (!response.ok) throw new Error(`${model.file}: ${response.status} ${response.statusText}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== model.sha256) throw new Error(`${model.file}: checksum mismatch, refusing to use it`);
  await writeFile(path, bytes);
  console.log(`fetched  ${model.file} (${(bytes.length / 1e6).toFixed(1)} MB)`);
}
