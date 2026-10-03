// Downloads the eye-tracking models into src-tauri/resources/models.
//
// They are bundled with the app but too large to keep in git. Every file is
// pinned to a commit and checked against its SHA-256, so a changed upstream
// file fails loudly instead of silently changing how gaze behaves.
//
//   npm run models
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "resources", "models");

const LANDMARKS = "https://huggingface.co/senty-au/face_landmarks_detector-ONNX/resolve/337d58218b5b1cc597ca3c67360880b920f6ce7b";
const DETECTOR = "https://huggingface.co/Heliosoph/mediapipe-face-onnx/resolve/40558a441d87663a533137cefb838e853ef491da";

const GAZE = "https://s3.ap-northeast-2.wasabisys.com/pinto-model-zoo/091_gaze-estimation-adas-0002";

// A release asset, not a commit: the checksum is what pins it.
const FACE_GAZE = "https://github.com/yakhyo/gaze-estimation/releases/download/weights";

/**
 * ONNX exports of Google's MediaPipe models and of Intel's
 * gaze-estimation-adas-0002, all Apache-2.0, and a MobileOne gaze network
 * (MIT code) trained on Gaze360, whose data is licensed for research only.
 */
const MODELS = [
  {
    // Full-face gaze: a 448x448 face in, yaw and pitch out.
    file: "mobileone_s0_gaze.onnx",
    url: `${FACE_GAZE}/mobileone_s0_gaze.onnx`,
    sha256: "8b4fdc4e3da44733c9a82e7776b411e4a39f94e8e285aee0fc85a548a55f7d9f",
  },
  {
    // Intel OpenVINO gaze estimation: two eye images in, a gaze vector out.
    // Published as a .tar.gz holding this one file.
    file: "gaze_estimation_adas_0002.onnx",
    url: `${GAZE}/resources_new_onnx_only.tar.gz`,
    archive: true,
    sha256: "f8f13707401547c7c5e146ba22da1bd6ada00f47ebf347be6d97c5acfaf4c2bd",
  },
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

/** Pulls one file out of a .tar.gz: tar is 512-byte headers followed by the data. */
function fromTarGz(archive, name) {
  const tar = gunzipSync(archive);
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const entry = tar.subarray(offset, offset + 100).toString().replace(/\0.*$/, "");
    const size = parseInt(tar.subarray(offset + 124, offset + 136).toString(), 8) || 0;
    if (entry.split("/").pop() === name) return tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in the archive`);
}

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
  const downloaded = Buffer.from(await response.arrayBuffer());
  const bytes = model.archive ? fromTarGz(downloaded, model.file) : downloaded;
  if (sha256(bytes) !== model.sha256) throw new Error(`${model.file}: checksum mismatch, refusing to use it`);
  await writeFile(path, bytes);
  console.log(`fetched  ${model.file} (${(bytes.length / 1e6).toFixed(1)} MB)`);
}
