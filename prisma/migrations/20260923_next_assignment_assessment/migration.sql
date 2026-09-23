ALTER TABLE "Session" ADD COLUMN "demoAssignmentKey" TEXT;
ALTER TABLE "Session" ADD COLUMN "demoRubricVersion" TEXT NOT NULL DEFAULT 'systems-society-1';
CREATE INDEX "Session_demoAssignmentKey_idx" ON "Session"("demoAssignmentKey");

ALTER TABLE "StudentWorkVersion" ADD COLUMN "revisionReason" TEXT;

CREATE TABLE "StudentSubmission" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "versionNumber" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "reflection" TEXT NOT NULL,
  "sourceWorkId" TEXT,
  "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentSubmission_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StudentSubmission_studentSessionId_versionNumber_key" ON "StudentSubmission"("studentSessionId", "versionNumber");
CREATE INDEX "StudentSubmission_studentSessionId_submittedAt_idx" ON "StudentSubmission"("studentSessionId", "submittedAt");

CREATE TABLE "FinalSkillAssessment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "learningOutcome" TEXT NOT NULL,
  "proposedStatus" TEXT NOT NULL,
  "rationale" TEXT NOT NULL,
  "evidenceQuote" TEXT,
  "limitation" TEXT NOT NULL,
  "decision" TEXT NOT NULL DEFAULT 'pending',
  "decidedStatus" TEXT,
  "decisionNote" TEXT,
  "decidedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinalSkillAssessment_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "FinalSkillAssessment_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "StudentSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FinalSkillAssessment_submissionId_learningOutcome_key" ON "FinalSkillAssessment"("submissionId", "learningOutcome");
CREATE INDEX "FinalSkillAssessment_studentSessionId_createdAt_idx" ON "FinalSkillAssessment"("studentSessionId", "createdAt");

CREATE TABLE "InstructorCheckIn" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "note" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InstructorCheckIn_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "InstructorCheckIn_studentSessionId_createdAt_idx" ON "InstructorCheckIn"("studentSessionId", "createdAt");

DROP INDEX "LOAssessment_studentSessionId_learningOutcome_key";
ALTER TABLE "LOAssessment" ADD COLUMN "opportunity" TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE "LOAssessment" ADD COLUMN "applicationObserved" BOOLEAN;
CREATE INDEX "LOAssessment_studentSessionId_learningOutcome_createdAt_idx" ON "LOAssessment"("studentSessionId", "learningOutcome", "createdAt");
