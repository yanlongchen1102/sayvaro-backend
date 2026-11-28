import { AppError } from "@/lib/app-error";

const extensions: Record<string, string> = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav",
  "audio/x-wav": "wav", "audio/wave": "wav", "audio/mp4": "m4a",
  "audio/x-m4a": "m4a", "audio/webm": "webm", "video/webm": "webm",
  "audio/ogg": "ogg", "application/ogg": "ogg", "audio/flac": "flac",
  "audio/x-flac": "flac", "audio/aac": "aac",
};
const mimeByExtension: Record<string, string> = {
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", mp4: "audio/mp4",
  webm: "audio/webm", ogg: "audio/ogg", oga: "audio/ogg", flac: "audio/flac", aac: "audio/aac",
};
export function baseAudioType(type: string) { return type.split(";")[0].trim().toLowerCase(); }
export function recordingFile(chunks: Blob[], mimeType: string, name = "recording") {
  const type = mimeType || chunks.find(chunk => chunk.type)?.type || "";
  const ext = extensions[baseAudioType(type)];
  if (!ext) throw new Error("This browser produced an unsupported recording format.");
  return new File(chunks, `${name}.${ext}`, { type });
}
export function validateAudio(file: File): File {
  if (!file.size) throw new AppError(400, "Audio file is empty. Record or upload a non-empty sample.");
  if (file.size > 100 * 1024 * 1024) throw new AppError(413, "Audio must be under 100 MB.");
  let type = baseAudioType(file.type);
  if (!type || type === "application/octet-stream") type = mimeByExtension[file.name.split(".").pop()?.toLowerCase() || ""] || "";
  if (!extensions[type]) throw new AppError(415, "Unsupported audio type. Use MP3, WAV, M4A, WebM, Ogg, FLAC, or AAC.");
  // Keep the actual bytes; normalize MIME parameters for multipart provider uploads.
  return new File([file], file.name, { type });
}
