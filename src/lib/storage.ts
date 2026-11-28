import { mkdir, rename, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
const root = path.join(process.cwd(), "data");
export async function saveAudio(projectId: string, id: string, audio: ArrayBuffer) {
  const dir = path.join(root, "audio", projectId); await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${id}.mp3`), temp = path.join(dir, `.${randomUUID()}.tmp`);
  await writeFile(temp, Buffer.from(audio)); await rename(temp, target); return target;
}
export async function saveTempFile(file: File) {
  const dir = path.join(root, "temp", "uploads"); await mkdir(dir, { recursive: true });
  const ext = path.extname(file.name).toLowerCase() || ".bin";
  const target = path.join(dir, `${randomUUID()}${ext}`); await writeFile(target, Buffer.from(await file.arrayBuffer())); return target;
}
export async function removeFile(filePath: string) { await unlink(filePath).catch(() => undefined); }
export function audioPath(id: string, projectId: string) { return path.join(root, "audio", projectId, `${id}.mp3`); }
