CREATE TABLE "StudentWorkVersion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "focusQuestion" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "feedbackStrength" TEXT,
  "feedbackGap" TEXT,
  "feedbackNextMove" TEXT,
  "feedbackEvidenceQuote" TEXT,
  "feedbackCriterion" TEXT,
  "reviewedAt" DATETIME,
  CONSTRAINT "StudentWorkVersion_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "StudentWorkVersion_studentSessionId_versionNumber_key" ON "StudentWorkVersion"("studentSessionId", "versionNumber");
CREATE INDEX "StudentWorkVersion_studentSessionId_createdAt_idx" ON "StudentWorkVersion"("studentSessionId", "createdAt");
