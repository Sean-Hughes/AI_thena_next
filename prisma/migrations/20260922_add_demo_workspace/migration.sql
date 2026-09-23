ALTER TABLE "StudentSession" ADD COLUMN "demoLabel" TEXT;
ALTER TABLE "StudentSession" ADD COLUMN "demoIsFixture" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudentSession" ADD COLUMN "demoOwnerRun" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudentSession" ADD COLUMN "demoPinned" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudentSession" ADD COLUMN "demoDraftContent" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StudentSession" ADD COLUMN "demoDraftQuestion" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StudentSession" ADD COLUMN "demoDraftSavedAt" DATETIME;
ALTER TABLE "StudentSession" ADD COLUMN "demoSelectedSystem" TEXT;
