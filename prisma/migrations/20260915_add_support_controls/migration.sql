ALTER TABLE "StudentSession" ADD COLUMN "supportMode" TEXT NOT NULL DEFAULT 'adaptive';
ALTER TABLE "StudentSession" ADD COLUMN "supportRung" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "SupportControlEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "studentSessionId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "fromMode" TEXT NOT NULL,
  "toMode" TEXT NOT NULL,
  "fromRung" INTEGER NOT NULL,
  "toRung" INTEGER NOT NULL,
  "reason" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportControlEvent_studentSessionId_fkey" FOREIGN KEY ("studentSessionId") REFERENCES "StudentSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SupportControlEvent_studentSessionId_createdAt_idx"
ON "SupportControlEvent"("studentSessionId", "createdAt");
