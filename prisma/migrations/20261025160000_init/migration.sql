CREATE TABLE "Project" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "originalText" TEXT NOT NULL DEFAULT '',
  "optimizedText" TEXT NOT NULL DEFAULT '',
  "emotionText" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "TextRevision" ("id" TEXT NOT NULL PRIMARY KEY,"projectId" TEXT NOT NULL,"kind" TEXT NOT NULL,"content" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "TextRevision_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE TABLE "UserVoice" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"name" TEXT NOT NULL,"description" TEXT,"provider" TEXT NOT NULL DEFAULT 'elevenlabs',"providerVoiceId" TEXT,"cloneType" TEXT NOT NULL DEFAULT 'instant',"source" TEXT NOT NULL DEFAULT 'created',"status" TEXT NOT NULL DEFAULT 'CREATING',"requiresVerification" BOOLEAN NOT NULL DEFAULT false,"isDefault" BOOLEAN NOT NULL DEFAULT false,"consentAt" DATETIME,"consentVersion" TEXT,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" DATETIME NOT NULL,"deletedAt" DATETIME);
CREATE TABLE "Generation" ("id" TEXT NOT NULL PRIMARY KEY,"projectId" TEXT NOT NULL,"userVoiceId" TEXT,"sourceText" TEXT NOT NULL,"inputText" TEXT NOT NULL,"voiceId" TEXT NOT NULL,"voiceName" TEXT,"modelId" TEXT NOT NULL,"voiceSettingsJson" TEXT,"emotionEnabled" BOOLEAN NOT NULL DEFAULT false,"status" TEXT NOT NULL,"audioPath" TEXT,"durationSeconds" REAL,"processingMs" INTEGER,"errorMessage" TEXT,"rating" INTEGER,"notes" TEXT,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "Generation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE TABLE "AppSetting" ("key" TEXT NOT NULL PRIMARY KEY,"value" TEXT NOT NULL,"updatedAt" DATETIME NOT NULL);
CREATE TABLE "UsageEvent" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"provider" TEXT NOT NULL,"operation" TEXT NOT NULL,"projectId" TEXT,"generationId" TEXT,"modelId" TEXT,"inputCharacters" INTEGER,"outputCharacters" INTEGER,"audioDurationSeconds" REAL,"estimatedCostUsd" REAL,"actualCostUsd" REAL,"status" TEXT NOT NULL,"createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "UserVoice_providerVoiceId_key" ON "UserVoice"("providerVoiceId");
CREATE INDEX "TextRevision_projectId_createdAt_idx" ON "TextRevision"("projectId", "createdAt");
CREATE INDEX "UserVoice_userId_idx" ON "UserVoice"("userId");
CREATE INDEX "Generation_projectId_createdAt_idx" ON "Generation"("projectId", "createdAt");
