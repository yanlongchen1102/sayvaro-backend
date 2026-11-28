# VoxPolish

Local-first AI voiceover workbench: rough script or microphone audio → transcription → LLM rewrite → emotion direction → ElevenLabs TTS MP3.

## Run

```bash
pnpm install
cp .env.example .env
pnpm db:migrate --name init
pnpm dev
```

Open `http://127.0.0.1:3000`. Production verification uses:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Provider configuration

Set the following only in `.env`; secrets are never returned by API routes:

- `ELEVENLABS_DEFAULT_VOICE_ID` imports an existing provider voice into the local list as “Configured voice”. It is selected ahead of other voices unless you explicitly set a different default. Importing does not clone, synthesize, or delete anything at ElevenLabs; provider access is checked when generating. Changing/removing this setting does not delete previously imported voices.
- `ELEVENLABS_API_KEY` enables instant voice cloning, Scribe v2 transcription, test voice, and TTS.
- `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` enable OpenAI-compatible `/chat/completions` rewrite and emotion direction.

The app does not fabricate AI output when keys are absent. Each unavailable capability returns a configuration error while the rest of the local application remains usable.

## API summary

| Endpoint | Purpose |
| --- | --- |
| `GET/POST /api/projects` | List/create projects |
| `GET/PATCH/DELETE /api/projects/:id` | Project persistence and autosave |
| `POST /api/optimize`, `/api/emotion`, `/api/transcribe` | AI content workflow |
| `GET /api/voices`, `POST /api/voices/clone` | Local voice management and IVC creation |
| `DELETE /api/voices/:id`, `POST /api/voices/:id/test` | Managed clone deletion and paid test synthesis |
| `POST /api/generate` | Persisted, server-side ElevenLabs synthesis |
| `GET /api/generations/:id/audio` | Playback/download local MP3 |

The voice APIs take VoxPolish internal IDs; provider voice IDs never become client-controlled resource identifiers. Cloning requires an explicit, recorded consent checkbox. Provider failures are saved as a visible status and paid operations are not automatically retried.

## Limits and future work

This MVP is intentionally local single-user (`LOCAL_USER_ID`). It validates declared audio MIME types and file sizes; production should add binary format probing, malware scanning, a scheduled temporary-upload cleanup job, robust crash compensation for a remote clone created before database persistence, and authenticated multi-user ownership boundaries. Imported existing provider voices have schema support but no administrator import screen in this MVP.

ElevenLabs model availability, account eligibility, exact character limits, and audio-tag behavior remain provider-account dependent. Use real keys to execute the end-to-end acceptance flow; automated tests do not spend provider credits.

## Recording and validation

Microphone recording requires localhost or HTTPS. Recordings use the browser's supported container and matching file extension (WebM, M4A, or Ogg); codec parameters such as `audio/webm;codecs=opus` are accepted. Uploads and cloning share MIME validation, reject empty files, and enforce 100 MB per file; cloning accepts at most five samples. MIME checks are not binary format verification.

Autosave requests are serialized, failures are visible with a retry action, and leaving with unsaved changes prompts a warning. AI results check for intervening edits before replacing text. Network failures release busy controls. Tests mock paid providers and do not use real microphones or provider credits.

Deleting project/generation records retains audio files on disk. Process crashes or ambiguous provider timeouts can still leave in-progress records or remote operations requiring manual reconciliation. The app remains intended for a trusted local single-user environment.

Development writes to `.next-dev`; production build/start uses `.next`. Keep these separate so running `pnpm build` does not invalidate the active development server’s CSS/JS assets.


## Cloud API 与 iOS

新增 `apps/api` Cloudflare Workers + D1 + R2 + Workflows 后端，支持 Apple 登录、RevenueCat 订阅与服务端权益校验和真实 AI 任务。配置、部署与恢复流程见 [Cloud API README](apps/api/README.md)。当前根目录 Next.js/Prisma 应用保持本地单用户工具用途，不应将其原有无用户隔离的 API 直接部署为 App 公共后端。
