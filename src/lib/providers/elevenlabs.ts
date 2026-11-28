import { AppError } from "@/lib/errors";
const api = "https://api.elevenlabs.io/v1";
function key() { const value = process.env.ELEVENLABS_API_KEY; if (!value) throw new AppError(503, "ElevenLabs is not configured. Set ELEVENLABS_API_KEY in .env."); return value; }
async function request(path: string, init: RequestInit) {
  const res = await fetch(`${api}${path}`, { ...init, headers: { "xi-api-key": key(), ...(init.headers || {}) }, signal: AbortSignal.timeout(90_000) });
  if (!res.ok) { const detail = await res.text(); throw new AppError(res.status, `ElevenLabs request failed (${res.status}): ${detail.slice(0, 300)}`); }
  return res;
}
export async function cloneVoice(input: {name:string; description?:string; files: File[]; removeBackgroundNoise?:boolean}) {
  const form = new FormData(); form.set("name", input.name); if (input.description) form.set("description", input.description);
  form.set("remove_background_noise", String(Boolean(input.removeBackgroundNoise)));
  input.files.forEach((file) => form.append("files", file, file.name));
  const res = await request("/voices/add", { method:"POST", body:form });
  return res.json() as Promise<{voice_id:string; requires_verification?:boolean}>;
}
export async function deleteProviderVoice(voiceId: string) { try { await request(`/voices/${encodeURIComponent(voiceId)}`, { method:"DELETE" }); } catch(error) { if (!(error instanceof AppError && error.status === 404)) throw error; } }
export async function synthesize(voiceId:string, text:string, modelId:string) {
  const res = await request(`/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ text, model_id:modelId }) }); return res.arrayBuffer();
}
export async function transcribe(file: File) { const form = new FormData(); form.set("model_id", "scribe_v2"); form.set("file", file, file.name); const res = await request("/speech-to-text", { method:"POST", body:form }); return res.json() as Promise<{text:string}>; }
