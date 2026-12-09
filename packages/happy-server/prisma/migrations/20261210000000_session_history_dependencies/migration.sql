-- Additive server-side dependency registry and atomic deletion fence.
-- Existing rows stay NULL (unindexed) until a zero-knowledge client indexes them
-- via /v3/sessions/dependency-index so deletions fail closed instead of bypassing
-- legacy continuation or attachment dependencies.
ALTER TABLE "Session" ADD COLUMN "dependencyIndexedMetadataVersion" INTEGER;

CREATE INDEX "Session_unindexed_dependencies_idx"
ON "Session" ("accountId", "id")
WHERE "dependencyIndexedMetadataVersion" IS NULL
   OR "dependencyIndexedMetadataVersion" <> "metadataVersion";

CREATE TABLE "SessionHistoryDependency" (
    "accountId" TEXT NOT NULL REFERENCES "Account"("id") ON DELETE CASCADE,
    "dependentSessionId" TEXT NOT NULL REFERENCES "Session"("id") ON DELETE CASCADE,
    "sourceSessionId" TEXT NOT NULL REFERENCES "Session"("id") ON DELETE RESTRICT,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("dependentSessionId", "sourceSessionId", "kind"),
    CHECK ("dependentSessionId" <> "sourceSessionId"),
    CHECK ("kind" IN ('live_continuation', 'conversation_segment', 'portable_attachments'))
);

CREATE INDEX "SessionHistoryDependency_sourceSessionId_idx"
ON "SessionHistoryDependency" ("sourceSessionId");

CREATE INDEX "SessionHistoryDependency_accountId_sourceSessionId_idx"
ON "SessionHistoryDependency" ("accountId", "sourceSessionId");

CREATE INDEX "SessionHistoryDependency_accountId_dependentSessionId_idx"
ON "SessionHistoryDependency" ("accountId", "dependentSessionId");
