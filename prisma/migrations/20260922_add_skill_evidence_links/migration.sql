ALTER TABLE "Message" ADD COLUMN "workVersionId" TEXT;

CREATE TABLE "LearnerProgressReview" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "anchorMessageId" TEXT NOT NULL,
  "learnerContributions" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "whatIsWorking" TEXT,
  "needsAttention" TEXT,
  "nextMove" TEXT NOT NULL,
  "criterion" TEXT,
  "evidenceExchange" INTEGER,
  "evidenceExcerpt" TEXT,
  "supportContext" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LearnerProgressReview_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "LearnerProgressReview_studentSessionId_createdAt_idx" ON "LearnerProgressReview"("studentSessionId", "createdAt");
