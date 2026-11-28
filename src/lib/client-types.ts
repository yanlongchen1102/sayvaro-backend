import type { Generation, UserVoice } from "@prisma/client";
export type VoiceSummary = Omit<UserVoice,"createdAt"|"updatedAt"|"consentAt"|"deletedAt"> & {createdAt:string};
export type GenerationSummary = Omit<Generation,"createdAt"> & {createdAt:string};
