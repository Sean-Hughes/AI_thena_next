import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildProgressReviewExchanges,
  hasPotentialReviewableWork,
  normalizeProgressReview,
} from "../src/lib/demo/learner-progress-review.ts";

test("a fresh review needs new learner work, not a turn or word count", () => {
  for (const message of [
    "Okay.",
    "I don't know",
    "Can you help me?",
    "What do you mean?",
    "What does complex social system mean?",
    "Thanks!",
  ]) {
    assert.equal(hasPotentialReviewableWork(message), false, message);
  }

  for (const message of [
    "Passengers reroute.",
    "My idea is to trace a hospital triage decision across teams.",
    "Could patient rerouting cause longer waits at a nearby hospital?",
    "I don't know if this is right, but crowding might alter triage.",
  ]) {
    assert.equal(hasPotentialReviewableWork(message), true, message);
  }
});

test("progress review uses student contributions with only the preceding coach prompt as context", () => {
  const exchanges = buildProgressReviewExchanges([
    { role: "assistant", content: "What question will guide your analysis?" },
    { role: "user", content: "I want to explain why a delay spreads across lines." },
    { role: "assistant", content: "What connects those lines?" },
    { role: "user", content: "Passengers switch routes, changing crowding elsewhere." },
  ]);

  assert.equal(exchanges.length, 2);
  assert.equal(exchanges[0].exchange, 1);
  assert.match(exchanges[0].coachContext ?? "", /What question/);
  assert.match(exchanges[1].studentContribution, /Passengers switch routes/);
  assert.match(exchanges[1].coachContext ?? "", /What connects/);
});

test("progress review validates the referenced contribution and criterion", () => {
  const exchanges = buildProgressReviewExchanges([
    { role: "user", content: "A delay can spread because passengers change routes." },
  ]);
  const review = normalizeProgressReview({
    review: {
      kind: "work_to_review",
      whatIsWorking: "You identified a cross-level effect—route changes affect crowding.",
      needsAttention: "You have not traced the connection—show how it happens.",
      nextMove: "Trace one delay through a route change to a second line.",
      criterion: "#SystemAnalysis",
      evidenceExchange: 1,
      supportContext: "This was a coached attempt.",
    },
    exchanges,
    criterionLabels: ["#SystemAnalysis", "#EvidenceBased"],
    generatedAt: "2026-09-22T00:00:00.000Z",
  });

  assert.equal(review.criterion, "#SystemAnalysis");
  assert.equal(review.evidenceExchange, 1);
  assert.match(review.evidenceExcerpt ?? "", /A delay can spread/);
  assert.ok(!review.whatIsWorking?.includes("—"));
  assert.ok(!review.needsAttention?.includes("—"));
  assert.equal(review.learnerContributions, 1);
});

test("no-work reviews cannot claim a strength or evidence", () => {
  const review = normalizeProgressReview({
    review: {
      kind: "not_enough_work",
      whatIsWorking: "You understand everything.",
      needsAttention: "Nothing.",
      nextMove: "Explain the task in your own words.",
      criterion: "#SystemAnalysis",
      evidenceExchange: 999,
      supportContext: null,
    },
    exchanges: [{ exchange: 1, coachContext: null, studentContribution: "Help?" }],
    criterionLabels: ["#SystemAnalysis"],
  });

  assert.equal(review.whatIsWorking, null);
  assert.equal(review.needsAttention, null);
  assert.equal(review.evidenceExcerpt, null);
  assert.equal(review.evidenceExchange, null);
  assert.equal(review.criterion, null);
});

test("long model feedback is shortened at a sentence boundary without dropping the review", () => {
  const review = normalizeProgressReview({
    review: {
      kind: "work_to_review",
      whatIsWorking: `You connected a passenger decision to crowding on another line. ${"This is additional detail. ".repeat(20)}`,
      needsAttention: "The causal step still needs evidence.",
      nextMove: "Find one source for that step.",
      criterion: null,
      evidenceExchange: 1,
      supportContext: null,
    },
    exchanges: [{ exchange: 1, coachContext: null, studentContribution: "Passengers change routes." }],
    criterionLabels: [],
  });

  assert.equal(review.whatIsWorking, "You connected a passenger decision to crowding on another line.");
});

test("learner progress review stays separate from chat and instructor scoring", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const route = readFileSync(
    new URL("../src/app/api/demo/progress-review/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(component, /Review my progress/);
  assert.match(component, /fetch\("\/api\/demo\/progress-review"/);
  assert.match(component, /This is feedback, not a grade/);
  assert.doesNotMatch(component, /Your instructor can see your progress review as part of the support you received/);
  assert.doesNotMatch(route, /prisma\.lOAssessment\.(create|update|delete)/);
  assert.doesNotMatch(route, /prisma\.message\.(create|update|delete)/);
  assert.match(route, /matchesLearnerCapability/);
  assert.match(route, /expectedLearnerContributions/);
});

test("each progress review stays beside the chat turn it reviewed", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /anchorAfterMessageId: string/);
  assert.match(component, /setProgressReviews\(\(current\) => \[\.\.\.current,/);
  assert.match(component, /messages\.map\(\(message, index\) => \(\s*<Fragment key=\{message\.id\}>/);
  assert.match(component, /review\.anchorAfterMessageId === message\.id/);
  assert.match(component, /id=\{`learner-progress-review-\$\{review\.id\}`\}/);
  assert.match(component, /selectedSystem,\s*progressReviews,\s*learnerTab,\s*workDraft,\s*workQuestion,\s*discussionWorkVersionId,\s*isSampleRun,\s*\}\)/);
  assert.match(component, /learnerMessages\.slice\(progressReview\.learnerContributions\)/);
  assert.match(component, /hasPotentialReviewableWork\(message\.content\)/);
  assert.match(component, /setProgressReviewNotice\(messagesSinceReview\.length > 0/);
  assert.match(component, /Switch to instructor view/);
  assert.match(component, /Try with less support/);
});
