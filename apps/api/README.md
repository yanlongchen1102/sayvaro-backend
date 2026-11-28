# Vox Cloud API — RevenueCat

Cloudflare Workers + D1 + R2 + Workflows，服务原生 VoxPolish App。原 Next.js/Prisma 保持本地工具用途；复用 `packages/core/prompts.ts`，不应将旧单用户 API 直接公开部署。

## 登录与订阅流程

本地录音/编辑 → 首次云操作要求 Apple 登录 → RevenueCat Current Offering paywall → RevenueCat SDK 购买/恢复 → 后端按用户 UUID 查询 RevenueCat REST v1 → D1 原子预留 units → Workflow 调用音频服务 → R2 暂存 → App 下载保存。

没有匿名账号。Apple 登录仍用原 `APPLE_*` 配置和 .p8；**自建后端不再使用 APP_STORE_ISSUER_ID / APP_STORE_KEY_ID / APP_STORE_PRIVATE_KEY**。Apple 内购凭据改在 RevenueCat 后台配置，不能因此删除 Apple 账号中的密钥。

## 配置

2026-10-26 已部署 Sandbox Worker：`https://vox-api.ymy2ctpjkt.workers.dev`。D1 `vox`（两项迁移完成）、私有 R2 `vox-audio`、Workflow `vox-jobs`、每 10 分钟 cron 已配置。Apple / AI / token encryption / RevenueCat v1 / Webhook secrets 已上传；健康、登录 challenge、RevenueCat 测试 Webhook（HTTP 200）已验证。真实 Apple 登录与 Sandbox 购买尚待联调。

RevenueCat 使用独立 VoxPolish Project `e37455c1`；Apple App ID `6827127648`。当前暂停内购：`TESTING_UNLIMITED=true`，Apple 登录后无限测试；个人和每日 credits 限额均不应用到 beta 任务，文件大小、声音数量、速率及并发限制保持有效。R2 生命周期规则按用户选择暂不启用；应用现有过期清理仍按 72 小时结果保留期运行。

| 配置 | 用途 |
| --- | --- |
| `APPLE_CLIENT_ID` | `com.yanlongchen.VoxPolishiOS`，与 Xcode 和 RevenueCat App Bundle ID 一致 |
| `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Sign in with Apple 配置；私钥是 .p8 完整 PEM 内容，不是路径 |
| `TOKEN_ENCRYPTION_KEY` | 32 字节随机值的 64 位 hex，加密 Apple refresh token；不能直接轮换，否则旧授权无法解密 |
| `REVENUECAT_SECRET_API_KEY` | RevenueCat **v1 Secret API key**，仅后端；不是 `appl_` SDK key，也不是 v2-only key |
| `REVENUECAT_ENTITLEMENT_ID` | 当前 App 的 entitlement 标识，如 `pro`，必须匹配后台 |
| `REVENUECAT_ENVIRONMENT` | `Sandbox` / `Production`，建议分别部署 Worker/D1/R2，生产拒绝 sandbox 交易 |
| `REVENUECAT_WEBHOOK_AUTH` | Webhook 的完整 Authorization 值，例如 `Bearer <随机长秘密>`，两边精确一致 |
| `PRODUCTS_JSON` | 商品白名单及每周期额度，如 `{"com.yourapp.monthly":{"units":100,"label":"Monthly"}}`；目前 `{}` |
| `EXAMPLE_VOICES_JSON` | `[{"id":"固定UUID","name":"Professional","providerId":"ElevenLabs ID","previewURL":"https://可信试听地址"}]`；目前 `[]` |
| `ELEVENLABS_API_KEY` | 转写、TTS、Instant Voice Cloning |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | OpenAI-compatible chat completions，base URL 包含所需 `/v1` |
| `DAILY_UNIT_LIMIT` | 全站 UTC 日预算单位，默认 200，不等于美元账单硬限制 |
| `MAX_UPLOAD_BYTES`, `MAX_PERSONAL_VOICES` | 默认 10 MiB / 每用户 2 个声音 |
| `RESULT_RETENTION_HOURS` | 默认 72，修改时同步 R2 生命周期 |

本地秘密放 `.dev.vars`（Git 忽略，权限 0600），生产使用 `wrangler secret put NAME`。不要将私钥或 RevenueCat secret 放入 App。

## RevenueCat 后台设置

1. 使用已有账号，为 VoxPolish 建独立 Project / iOS App，避免影响旧 App 的用户、商品和 Restore Behavior。Bundle ID 为上表值。
2. 根据 RevenueCat 后台要求配置 Apple In-App Purchase / App Store Connect 凭据及 Apple server notifications。无需把这些内购私钥放到 Worker。
3. 从 App Store Connect 导入自动续期商品，关联 entitlement，设置 **Current Offering** 并加入 packages；同步 `PRODUCTS_JSON`。
4. 第一版只支持正常付费周期；不要开启 trial、intro/promotional offers、Family Sharing。暂不支持 lifetime/grace-period 单独授权，避免免费/共享订阅获取付费 AI 额度。
5. Project Settings → Restore Behavior 设置 **Keep with original App User ID**，Sandbox override 也保持一致。SDK 使用服务端 UUID；必须登录原 App 账号才能恢复，不能把额度转移到新账号。删号再建会产生新 UUID，原订阅需要支持人员处理。
6. Webhook URL：`https://API域名/v1/billing/revenuecat`，Authorization 与 `REVENUECAT_WEBHOOK_AUTH` 相同。接收购买、续期、取消、到期、退款、转移等事件。
7. iOS Build Settings 填 **`VOX_REVENUECAT_API_KEY`**：该 iOS App 的公开 SDK key（`appl_` 前缀）。再填 `VOX_API_BASE_URL`、`VOX_PRIVACY_URL`、`VOX_TERMS_URL`。密钥为空不伪造购买成功。

iOS 已接入 RevenueCatUI Paywall 与 Customer Center，由 Current Offering 驱动；Dashboard 的 Paywall 需另行发布。退出 App 登录时不调用 RC `logOut`（它会创建匿名 ID）；所有购买入口受登录限制，下次登录通过 `logIn` 绑定新用户。SDK 可能继续处理原账号已经发起的交易，后端仍只按当前认证身份授权。

## 部署与迁移

```sh
cd apps/api
npm ci
# 初次才复制；不要覆盖已有私钥
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev
```

创建 D1 / 私有 R2，把资源 ID 填到 `wrangler.jsonc`，设置 vars 和 secret 后，执行 `npm run db:remote` 再 `npm run deploy`。Workflow 随绑定发布，cron 每 10 分钟派发排队任务并清理数据。R2 的 `users/` 前缀设置保留期生命周期规则，兜底清理崩溃遗留对象。先观察免费计划 CPU、内存、Workflow 和数据库用量；升级无需改 API，但第三方 AI 和 Apple 开发者费用独立。

新增 `0002_revenuecat.sql` 保留旧任务/额度，失效旧 Apple 权益缓存，付费模式请求必须经 RC 校验。若已经有生产订阅，需先按 RevenueCat 的购买迁移流程导入；本项目尚未上线，本次未执行历史购买导入。

## API

除 health/config/auth/Webhook 外，都需要 `Authorization: Bearer <session>`。错误为 `{error:{code,message}}`。会话有效 30 天，401 后重新 Apple 登录。

| 方法 / 路径 | 请求 / 返回 |
| --- | --- |
| GET `/health`, `/v1/config` | 健康、白名单商品/额度规则、模型、上传限制 |
| POST `/v1/auth/challenge` | `{}` → `{id,nonce}`，5 分钟一次性 challenge |
| POST `/v1/auth/apple` | `{challengeId,identityToken,authorizationCode}` → `{token,userId,expiresAt}` |
| POST `/v1/auth/logout` | 撤销会话 |
| GET / DELETE `/v1/me` | 当前账号与权益 / 202 排队删除云端数据 |
| POST `/v1/billing/sync` | **`{}`**，只按 session 用户查询 RC，不接受 userId/transactionId |
| POST `/v1/billing/revenuecat` | RC Webhook，独立 Authorization 校验，非 App session |
| POST `/v1/uploads` | `{mime,size}` → `{id,uploadPath}`，需订阅 |
| PUT `/v1/uploads/:id` | 一次性原始 bytes 上传，验证大小和音频头 |
| GET `/v1/assets/:id` | 仅本人下载，支持 Range |
| GET `/v1/voices` | 自有与示例声音，不暴露 provider ID |
| GET `/v1/voices/:id/preview` | 示例或已有生成文件，不额外付费生成 |
| DELETE `/v1/voices/:id` | 删除供应商声音 |
| POST `/v1/jobs` | 必须带 16–100 字符 `Idempotency-Key` |
| GET `/v1/jobs`, `/v1/jobs/:id` | 最近 50 项 / 指定任务，仅本人 |

任务示例：

```json
{"kind":"polish","text":"文稿","style":"Professional"}
{"kind":"transcribe","assetId":"上传UUID"}
{"kind":"clone","assetId":"上传UUID","name":"My Voice","consent":true}
{"kind":"generate","text":"确认文稿","voiceId":"声音UUID","settings":{"model":"eleven_v4","delivery":"Professional","intensity":1,"stability":0.4,"similarity":0.85}}
```

状态 QUEUED/RUNNING/COMPLETED/FAILED/UNCERTAIN。结果为 `{text}`、`{voiceId,status}` 或 `{assetId,voiceId,voiceName}`。文字最高 5000 UTF-16 code units；上传 M4A/MP4、MP3、WAV 最高 10 MiB，输出最高 32 MiB。首版通过认证 Worker 上传。

## 额度、安全与恢复

- 润色/生成每开始 1000 字符扣 1 unit，转写 3 units/文件，克隆 10 units/次。每订阅周期一次发放、不结转；单位并非美元成本换算。
- 只相信后端从 RevenueCat REST v1 得到的快照，校验原始用户、指定 entitlement、商品、store、环境、所有权、正常周期、到期和退款。客户端 CustomerInfo 和 Webhook 字段都不直接发额度。
- 按 `store_transaction_id` 唯一发额度。恢复/重复通知不重置 used；旧事件查询最新快照，较旧快照不能覆盖新快照。权益缓存最多 5 分钟，取消续费仍保留已付费且未到期的权益。服务错误不发新额度。
- D1 trigger 原子预留，单用户同时一个运行任务。同 key 同 body 返回同任务，换 body 返回 409。明确失败只退一次。
- 网络/供应商超时、5xx、响应后写库失败为 UNCERTAIN：保留额度，不自动重调付费接口。人工按 job ID 对账，克隆 description 包含该 ID。确认未执行后在事务中只退一次并改 FAILED（UNCERTAIN→FAILED 不触发自动退款）；已执行则恢复已有结果而非再生成。
- 账号删除异步清理供应商声音、R2、Apple 授权、RC Customer 和 D1 内容；外部删除失败由 cron 重试。保留随机化 user tombstone。本地音频保留，Apple 订阅需用户单独取消。不确定的克隆需先对账，避免遗留供应商声音。
- 上传 24 小时、结果默认 72 小时到期，完成/失败任务正文随窗口清空。UNCERTAIN 需运维处理。App 成功后立即下载，不提供跨设备文稿备份。

## 验证

```sh
npm run typecheck
npm test
npx wrangler deploy --dry-run --outdir /tmp/vox-worker-bundle
```

测试使用临时 SQLite 执行真实 migrations 和模拟 RC 响应，覆盖登录、归属、幂等、额度、恢复/续期/退款、Webhook 授权与重投、旧快照和环境隔离。不得把模拟测试当成真实 Sandbox 验证。

补配置后实测 Apple 登录、RevenueCat Sandbox 购买/pending/取消/恢复/续期/退款、Webhook 重投、账号切换和删除、真实 AI 调用、杀进程恢复、免费计划用量。

参考：[RC Customer API](https://www.revenuecat.com/docs/api-v1/customers)、[Webhooks](https://www.revenuecat.com/docs/integrations/webhooks)、[Restore Behavior](https://www.revenuecat.com/docs/projects/restore-behavior)、[iOS SDK](https://www.revenuecat.com/docs/getting-started/installation/ios)。

测试版 App 的 Debug / Release 均关闭 `VOX_PURCHASES_ENABLED`，SDK key 留空，不初始化购买 SDK。`0003_testing_unlimited.sql` 将 beta 任务与付费账本隔离；重新打开付费模式不会把测试权限带入付费额度。Apple 登录、会话过期/退出和未授权访问的自动测试已通过；真实 iPhone Apple 授权由用户稍后验证。

### Eleven v4 generation

`TTS_MODEL=eleven_v4` uses `POST /v1/text-to-dialogue` with one input containing the selected provider voice ID. Stability and similarity map to `settings.stability` and `settings.similarity`; legacy TTS-only controls are omitted. New takes are limited to 2,000 Unicode code points to follow the provider’s reliable request-size guidance. Existing queued jobs retain their captured model and existing audio is unchanged. The iOS app refreshes the model from `/v1/config`; restart the app after changing the deployed model. New local settings default to stability 0.5 and similarity 0.85; saved user settings are preserved.


## Versioned text tools and cleanup (local implementation)

The iOS compact workspace uses `polish`, `translate`, `summarize`, and `isolate` jobs:

- `polish`: `{kind, text, style, removeFillers?, removeRepetitions?}`. Faithful wording improvement, not deep rewriting or summarization.
- `translate`: `{kind, text, language}`. `language` is a supported code from `src/contracts.ts` (30 options); source content is sent as a separate user message.
- `summarize`: `{kind, text, format: "bullets" | "paragraph"}`.
- `isolate`: `{kind, assetId}`. Requires an owned, ready, unexpired audio asset. Returns `{assetId, audioExtension}` after ElevenLabs Audio Isolation, with output signature validation.

All jobs retain authentication, reservation, idempotency and no automatic retries for ambiguous provider outcomes. Text jobs cost 1 internal unit per 1,000 characters; isolation costs 5 internal units. Beta unlimited mode is unchanged. No new SQL migration or secret is required. `/v1/config` advertises `textVersions` and `audioIsolation`; deploy this Worker before using new iOS cloud tools. Local tests do not constitute a production deployment or live provider validation.

Isolation supports background noise reduction only. No API flags for cough removal, mouth-click removal or pause shortening are accepted. The iOS UI marks these as unavailable.

Provider reference: https://elevenlabs.io/docs/api-reference/audio-isolation/convert

Validation: `npm run typecheck` and `npm test` (including input rejection, ownership, idempotency, prompt separation, provider form field and malformed audio rejection).
