import { db, localUserId } from "@/lib/db";
import { AppError } from "@/lib/errors";

/** Import the configured provider voice once, keeping client requests on internal IDs. */
export async function ensureConfiguredVoice() {
  const providerVoiceId = process.env.ELEVENLABS_DEFAULT_VOICE_ID?.trim();
  if (!providerVoiceId) return;
  const voice = await db.userVoice.upsert({
    where: { providerVoiceId },
    update: {},
    create: {
      userId: localUserId,
      providerVoiceId,
      name: "Configured voice",
      description: "Existing ElevenLabs voice from ELEVENLABS_DEFAULT_VOICE_ID.",
      source: "imported",
      cloneType: "existing",
      status: "READY",
    },
  });
  // Never adopt another local user's record or resurrect a deleted/failed clone.
  if (voice.userId !== localUserId) throw new AppError(409, "The configured voice belongs to another local user.");
  if (voice.status !== "READY") throw new AppError(409, "The configured voice is not ready. Check its status in My Voices or update ELEVENLABS_DEFAULT_VOICE_ID.");
  return voice;
}

export async function listVoices(readyOnly = false) {
  const configured = await ensureConfiguredVoice();
  const voices = await db.userVoice.findMany({
    where: { userId: localUserId, status: readyOnly ? "READY" : { not: "DELETED" } },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  // An explicitly selected default wins; otherwise prefer the configured voice.
  return voices.sort((a, b) => Number(b.isDefault) - Number(a.isDefault)
    || Number(b.id === configured?.id) - Number(a.id === configured?.id));
}
