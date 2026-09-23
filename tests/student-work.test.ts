import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  cleanStudentWork,
  buildWorkDiscussionContext,
  hasStudentWorkChanged,
  isExactDraftExcerpt,
  isReviewableStudentWork,
} from "../src/lib/demo/student-work.ts";

test("student work keeps authored paragraphs and rejects empty or oversized reviews", () => {
  assert.equal(cleanStudentWork("  First line\r\nSecond line  "), "First line\nSecond line");
  assert.equal(isReviewableStudentWork("I do not have a draft yet."), false);
  assert.equal(isReviewableStudentWork("Students change routes during a delay, which may crowd transfer stations and slow boarding."), true);
  assert.equal(isReviewableStudentWork("a".repeat(6001)), false);
});

test("feedback evidence must quote the current draft rather than an invented passage", () => {
  const draft = "Passengers change routes.\nThis crowds transfer stations and slows boarding.";
  assert.equal(isExactDraftExcerpt(draft, "This crowds transfer stations"), true);
  assert.equal(isExactDraftExcerpt(draft, "Passengers change routes. This crowds"), true);
  assert.equal(isExactDraftExcerpt(draft, "The entire network shuts down"), false);
});

test("a new feedback question alone does not make a new student-authored version", () => {
  const draft = "Passengers change routes when one line is delayed, which crowds transfer stations.";
  assert.equal(hasStudentWorkChanged(`  ${draft}  `, draft), false);
  assert.equal(hasStudentWorkChanged(`${draft} This may affect a second line.`, draft), true);
});

test("discussion context distinguishes a student's work from prior AI feedback", () => {
  const context = buildWorkDiscussionContext({
    versionNumber: 2,
    content: "Passengers choose other routes.",
    feedbackStrength: "A causal link is visible.",
    feedbackGap: "A network effect is still missing.",
    feedbackNextMove: "Explain what changes across the network.",
  });
  assert.match(context, /Student-authored work, version 2/);
  assert.match(context, /Prior AI feedback, not student-authored evidence/);
  assert.match(context, /do not rewrite the assignment/);
});

test("work versions are persistent, capability-scoped, and separate from AI feedback", () => {
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../prisma/migrations/20260922_add_student_work_versions/migration.sql", import.meta.url), "utf8");
  const bootstrap = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/demo/work/route.ts", import.meta.url), "utf8");
  const component = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const evidenceRoute = readFileSync(new URL("../src/app/api/demo/evidence/route.ts", import.meta.url), "utf8");
  const snapshot = readFileSync(new URL("../src/lib/demo/instructor-snapshot-generator.ts", import.meta.url), "utf8");
  const chatRoute = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");

  assert.match(schema, /model StudentWorkVersion/);
  assert.match(schema, /@@unique\(\[studentSessionId, versionNumber\]\)/);
  assert.match(migration, /ON DELETE CASCADE/);
  assert.match(bootstrap, /CREATE TABLE IF NOT EXISTS "StudentWorkVersion"/);
  assert.match(route, /matchesLearnerCapability/);
  assert.match(route, /studentSessionId: student\.id/);
  assert.match(route, /isExactDraftExcerpt/);
  assert.match(route, /Do not give a score, grade, general praise, or polished replacement prose/);
  assert.match(route, /if \(version\.reviewedAt\) return NextResponse\.json\(\{ version \}\)/);
  assert.match(component, /My work/);
  assert.match(component, /Review my revision/);
  assert.match(component, /Earlier draft versions/);
  assert.match(component, /This is not a submission or grade/);
  assert.match(component, /Talk through this feedback/);
  assert.match(component, /discussionWorkVersion/);
  assert.match(route, /latest\?\.content === content/);
  assert.doesNotMatch(route, /latest\.focusQuestion === focusQuestion/);
  assert.match(chatRoute, /studentWorkVersion\.findFirst/);
  assert.match(chatRoute, /studentSessionId,\s*reviewedAt: \{ not: null \}/);
  assert.match(chatRoute, /Boolean\(discussionVersion\)/);
  assert.match(component, /options\?\.workVersionId \|\| isHelpRequest\(clean\)/);
  assert.match(evidenceRoute, /workVersions: student\.workVersions\.map/);
  assert.match(snapshot, /studentWork: selectedWork\.map/);
  assert.match(snapshot, /workVersions: student\.workVersions\.map/);
});
