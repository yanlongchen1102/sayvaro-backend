import { AppError } from "@/lib/errors";
import { rewriteSystem } from "../../../packages/core/prompts";

const emotionSystem = "You are an AI voice director familiar with ElevenLabs audio tags. Add sparse, natural tags to guide performance. Never change, insert, remove, or reorder words; only tags, punctuation, and paragraph breaks may change. Output only the tagged script.";
async function chat(system:string, prompt:string) {
  const base = process.env.LLM_BASE_URL, apiKey = process.env.LLM_API_KEY, model = process.env.LLM_MODEL;
  if (!base || !apiKey || !model) throw new AppError(503, "LLM is not configured. Set LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL in .env.");
  const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, { method:"POST", headers:{"Content-Type":"application/json", Authorization:`Bearer ${apiKey}`}, body:JSON.stringify({model,messages:[{role:"system",content:system},{role:"user",content:prompt}],temperature:0.35}), signal:AbortSignal.timeout(90_000) });
  if (!res.ok) throw new AppError(res.status, `LLM request failed (${res.status}): ${(await res.text()).slice(0,300)}`);
  const data = await res.json(); const content=data.choices?.[0]?.message?.content; if (typeof content !== "string") throw new AppError(502,"LLM returned no text."); return content.trim();
}
export function optimize(text:string, mode:string, language:string) { return chat(rewriteSystem, `Optimization strength: ${mode}. Output language: ${language}.\n\nScript:\n${text}`); }
export function directEmotion(text:string, intensity:string) { return chat(emotionSystem, `Emotion intensity: ${intensity}.\n\nScript:\n${text}`); }
export function stripTags(text:string) {
  // Compare lexical units: punctuation/paragraph changes are allowed, word merging is not.
  return (text.replace(/\[[^\]\n]{1,80}\]/g, "").normalize("NFC").match(/[\p{L}\p{N}\p{M}]+/gu) || []).join(" ");
}
