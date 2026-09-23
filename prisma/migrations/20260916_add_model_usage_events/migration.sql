CREATE TABLE "ModelUsageEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sessionId" TEXT NOT NULL,
  "studentSessionId" TEXT,
  "messageId" TEXT,
  "operation" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "retryModel" TEXT,
  "inputTokens" INTEGER NOT NULL DEFAULT 0,
  "cacheCreationInputTokens" INTEGER NOT NULL DEFAULT 0,
  "cacheReadInputTokens" INTEGER NOT NULL DEFAULT 0,
  "outputTokens" INTEGER NOT NULL DEFAULT 0,
  "thinkingTokens" INTEGER NOT NULL DEFAULT 0,
  "latencyMs" INTEGER NOT NULL,
  "timeToFirstTextMs" INTEGER,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "stopReason" TEXT,
  "estimatedCostUsd" REAL NOT NULL DEFAULT 0,
  "pricingVersion" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ModelUsageEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ModelUsageEvent_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ModelUsageEvent_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "ModelUsageEvent_sessionId_createdAt_idx" ON "ModelUsageEvent"("sessionId", "createdAt");
CREATE INDEX "ModelUsageEvent_studentSessionId_createdAt_idx" ON "ModelUsageEvent"("studentSessionId", "createdAt");
