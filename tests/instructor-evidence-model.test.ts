import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  deriveMilestoneProgress,
  flattenEvidenceCheckpoints,
} from "../src/lib/demo/assignment-evidence-model.ts";
import { SYSTEMS_SOCIETY_DEMO } from "../src/lib/demo/complex-systems-demo.ts";
import { calibrateDemoSnapshotAssessments, hasRelevantStudentEvidence } from "../src/lib/demo/snapshot-calibration.ts";

test("outcomes without a fair opportunity are not counted as having relevant work", () => {
  assert.equal(hasRelevantStudentEvidence({ status: "not_evidenced", evidenceSummary: "No fair opportunity to assess this section." }), false);
  assert.equal(hasRelevantStudentEvidence({ status: "1_beginning", evidenceSummary: "The student only recited the formatting rules rather than applied them." }), false);
  assert.equal(hasRelevantStudentEvidence({ status: "2_developing", evidenceSummary: "The student identified plausible data to gather, but has not yet used a source." }), true);
});

test("structured opportunity and application fields decide whether a skill has assessable work", () => {
  assert.equal(hasRelevantStudentEvidence({ status: "3_approaching", evidenceSummary: "Positive-sounding summary", opportunity: "not_offered", applicationObserved: false }), false);
  assert.equal(hasRelevantStudentEvidence({ status: "2_developing", evidenceSummary: "A partial application", opportunity: "attempted", applicationObserved: true }), true);
  const [plannedSource, offeredButNotAttempted] = calibrateDemoSnapshotAssessments([
    { studentSessionId: "s", learningOutcome: "#EvidenceBased", status: "3_approaching", confidence: "medium", evidenceSummary: "The student named possible sources.", opportunity: "attempted", applicationObserved: false, applicationRequirement: "source_use" },
    { studentSessionId: "s", learningOutcome: "#SystemAnalysis", status: "2_developing", confidence: "medium", evidenceSummary: "No response", opportunity: "offered_not_attempted", applicationObserved: false },
  ], 3);
  assert.equal(plannedSource.status, "not_evidenced");
  assert.equal(offeredButNotAttempted.status, "0_no_submission");
});

test("one contribution cannot be interpreted as proficiency", () => {
  const [assessment] = calibrateDemoSnapshotAssessments(
    [
      {
        studentSessionId: "student-1",
        learningOutcome: "#SystemAnalysis",
        status: "4_proficient",
        confidence: "medium",
        evidenceSummary: "The learner offered a plausible decomposition.",
      },
    ],
    1
  );

  assert.equal(assessment.status, "2_developing");
  assert.equal(assessment.confidence, "low");
});

test("an assignment can require applied source use before evidence skill is rated", () => {
  const [planOnly, actualApplication, passiveAbsence] = calibrateDemoSnapshotAssessments([
    {
      studentSessionId: "student-1", learningOutcome: "#EvidenceBased", status: "2_developing",
      confidence: "medium", applicationRequirement: "source_use",
      evidenceSummary: "The student planned to compare data types but said they have not gathered or evaluated any sources yet.",
    },
    {
      studentSessionId: "student-1", learningOutcome: "#EvidenceBased", status: "3_approaching",
      confidence: "medium", applicationRequirement: "source_use",
      evidenceSummary: "The student applied one agency dataset to a claim but did not compare its reliability with other evidence.",
    },
    {
      studentSessionId: "student-1", learningOutcome: "#EvidenceBased", status: "1_beginning",
      confidence: "high", applicationRequirement: "source_use",
      evidenceSummary: "The student named data types, but sources have not been gathered or evaluated. No actual evidence use appears in the draft.",
    },
  ], 3);
  assert.equal(planOnly.status, "not_evidenced");
  assert.equal(actualApplication.status, "3_approaching");
  assert.equal(passiveAbsence.status, "not_evidenced");
});

test("repeated evidence can retain a proficient interpretation", () => {
  const [assessment] = calibrateDemoSnapshotAssessments(
    [
      {
        studentSessionId: "student-1",
        learningOutcome: "#SystemAnalysis",
        status: "4_proficient",
        confidence: "medium",
        evidenceSummary: "The learner justified the decomposition twice.",
      },
    ],
    2
  );

  assert.equal(assessment.status, "4_proficient");
  assert.equal(assessment.confidence, "medium");
});

test("many turns cannot turn one cited skill attempt into proficiency", () => {
  const [singleSource, separateSources] = calibrateDemoSnapshotAssessments(
    [
      {
        studentSessionId: "student-1", learningOutcome: "#SystemAnalysis",
        status: "4_proficient", confidence: "high", evidenceSummary: "A causal link is explained.",
        evidenceReferences: [{ type: "exchange", id: "message-1" }],
      },
      {
        studentSessionId: "student-1", learningOutcome: "#EmergentProperties",
        status: "4_proficient", confidence: "medium", evidenceSummary: "Two attempts show a distinction.",
        evidenceReferences: [{ type: "exchange", id: "message-2" }, { type: "draft", id: "draft-1" }],
      },
    ],
    10
  );
  assert.equal(singleSource.status, "2_developing");
  assert.equal(singleSource.confidence, "low");
  assert.equal(separateSources.status, "4_proficient");
});

test("instructor evidence keeps draft discussions and progress reviews linked without promoting AI feedback to skill proof", () => {
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../prisma/migrations/20260922_add_skill_evidence_links/migration.sql", import.meta.url), "utf8");
  const chat = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");
  const review = readFileSync(new URL("../src/app/api/demo/progress-review/route.ts", import.meta.url), "utf8");
  const snapshot = readFileSync(new URL("../src/lib/demo/instructor-snapshot-generator.ts", import.meta.url), "utf8");
  const evidence = readFileSync(new URL("../src/app/api/demo/evidence/route.ts", import.meta.url), "utf8");
  assert.match(schema, /model LearnerProgressReview/);
  assert.match(schema, /workVersionId\s+String\?/);
  assert.match(migration, /CREATE TABLE "LearnerProgressReview"/);
  assert.match(chat, /workVersionId: discussionVersion\?\.id \?\? null/);
  assert.match(review, /prisma\.learnerProgressReview\.create/);
  assert.match(snapshot, /AI progress reviews and draft feedback only as support context/);
  assert.match(snapshot, /type exchange for a student message and draft for a shared version/);
  assert.match(evidence, /skillInterpretations: analysis\.status === "current"/);
});

test("recalling professionalism rules is not treated as demonstrated practice", () => {
  const [assessment] = calibrateDemoSnapshotAssessments(
    [
      {
        studentSessionId: "student-1",
        learningOutcome: "#Professionalism",
        status: "1_beginning",
        confidence: "medium",
        evidenceSummary:
          "The student stated the APA and word-limit rules, but they were recalled rather than applied in drafted work.",
      },
    ],
    4
  );

  assert.equal(assessment.status, "not_evidenced");
  assert.equal(assessment.confidence, "low");
});

test("assignment evidence architecture separates reusable structure from assignment content", () => {
  const model = SYSTEMS_SOCIETY_DEMO.instructorEvidence;
  const checkpoints = flattenEvidenceCheckpoints(model);

  assert.equal(model.schemaVersion, "1.0");
  assert.equal(model.evidenceSources.length, 3);
  assert.equal(model.milestones.length, 6);
  assert.equal(checkpoints.length, 7);
  assert.deepEqual(
    checkpoints.map((checkpoint) => checkpoint.id),
    [
      "understand-assignment",
      "select-system",
      "explanatory-question",
      "multilevel-interactions",
      "explain-emergence",
      "evidence-and-professionalism",
      "reduced-support-transfer",
    ]
  );
});

test("configured milestones distinguish progress, revision, and sufficient evidence", () => {
  const states = [
    { status: "evidence_sufficient", turnsSpent: 1, evidenceNotes: "Understood." },
    { status: "evidence_sufficient", turnsSpent: 2, evidenceNotes: null },
    { status: "probing", turnsSpent: 1, evidenceNotes: null },
    { status: "evidence_insufficient", turnsSpent: 2, evidenceNotes: "Needs justification." },
    { status: "unseen", turnsSpent: 0, evidenceNotes: null },
    { status: "unseen", turnsSpent: 0, evidenceNotes: null },
    { status: "unseen", turnsSpent: 0, evidenceNotes: null },
  ];

  const progress = deriveMilestoneProgress(
    SYSTEMS_SOCIETY_DEMO.instructorEvidence,
    states
  );

  assert.equal(progress[0].status, "evidence_available");
  assert.equal(progress[1].status, "in_progress");
  assert.equal(progress[2].status, "needs_revision");
  assert.equal(progress[3].status, "not_reached");
  assert.equal(progress[0].turnsSpent, 3);
  assert.equal(progress[2].evidenceNote, "Needs justification.");
});

test("the instructor interface leads with reusable decision questions", () => {
  const source = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(source, /No check-in needed right now/);
  assert.match(source, /Recommended next step/);
  assert.match(source, /What you need to know/);
  assert.match(source, /Where they are/);
  assert.match(source, /What they have shown/);
  assert.match(source, /What still needs checking/);
  assert.match(source, /RECOMMENDED NEXT STEP|Recommended next step/);
  assert.match(source, /How much support did the student use\?/);
  assert.match(source, /What the student has worked on/);
  assert.match(source, /How the student is applying the skills/);
  assert.match(source, /Evidence behind the process scores/);
  assert.match(source, /Student work behind this interpretation/);
  assert.match(source, /How the student&apos;s work changed/);
  assert.match(source, /What is this summary based on\?/);
  assert.match(source, /What would show this clearly:/);
  assert.match(source, /Wait before using the outcome ratings/);
  assert.doesNotMatch(source, /What the instructor should do next/);
  assert.match(source, /Progress summary not ready/);
  assert.match(source, /will not draw conclusions until it can review the complete, current conversation/);

  const renderedInterface = source.slice(source.indexOf("function InstructorBriefingView"));
  const story = renderedInterface.indexOf("What you need to know");
  const skillsOverview = renderedInterface.indexOf("<InstructorAssessmentAndActions");
  const progress = renderedInterface.indexOf("What the student has worked on");
  const outcomes = renderedInterface.indexOf("Evidence behind the process scores");
  const development = renderedInterface.indexOf("How the student&apos;s work changed");
  const boundaries = renderedInterface.indexOf("Keep in mind");

  assert.ok(story < skillsOverview);
  assert.ok(skillsOverview < progress);
  assert.ok(progress < outcomes);
  assert.ok(outcomes < development);
  assert.ok(development < boundaries);
});

test("the instructor snapshot is revision-bound and fails closed", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const route = readFileSync(
    new URL("../src/app/api/demo/evidence/route.ts", import.meta.url),
    "utf8"
  );
  const snapshotGenerator = readFileSync(
    new URL(
      "../src/lib/demo/instructor-snapshot-generator.ts",
      import.meta.url
    ),
    "utf8"
  );

  assert.match(snapshotGenerator, /Output\.array/);
  assert.match(snapshotGenerator, /validateCompleteOutcomeAssessments/);
  assert.doesNotMatch(snapshotGenerator, /lOAssessment\.deleteMany/);
  assert.match(snapshotGenerator, /transaction\.lOAssessment\.create/);
  assert.match(snapshotGenerator, /DEMO_SNAPSHOT_PROMPT_VERSION/);
  assert.match(snapshotGenerator, /snapshotFingerprint/);
  assert.match(snapshotGenerator, /existingStats\?\.snapshotFingerprint === snapshotFingerprint/);
  assert.match(snapshotGenerator, /maxOutputTokens: 3500/);
  assert.match(snapshotGenerator, /validateSkillEvidenceReferences/);
  assert.match(snapshotGenerator, /progressReviews: student\.progressReviews\.map/);
  assert.match(snapshotGenerator, /studentWork: selectedWork\.map/);
  assert.match(snapshotGenerator, /discussedDraftVersionId: message\.workVersionId/);
  assert.match(snapshotGenerator, /model: anthropic\(MODEL_PRIMARY\)/);
  assert.match(snapshotGenerator, /conversation: compactConversation/);
  assert.doesNotMatch(snapshotGenerator, /generateInstructorReport/);
  assert.match(route, /analyzedLearnerContributions/);
  assert.match(route, /deriveInstructorAnalysisState/);
  assert.match(route, /DEMO_SNAPSHOT_PROMPT_VERSION/);
  assert.match(route, /ensureDemoInstructorSnapshot/);
  assert.match(route, /reportUsesCurrentEvidencePolicy/);
  assert.match(route, /generationFailed: Boolean\(reportError\)/);
  assert.match(route, /analysis: \{/);
  assert.match(component, /evidenceSnapshot\.analysis\.status !== "current"/);
  assert.doesNotMatch(component, /refreshInstructorSnapshot\(true\)/);
  assert.match(component, /current\.analysis\.currentLearnerContributions === learnerMessages\.length/);
  assert.match(component, /view === "instructor"/);
  assert.match(component, /evidenceRequestInFlight/);
  assert.match(component, /What you can see now/);
  assert.match(component, /Student work shared/);
  assert.match(component, /Level of support/);
  assert.doesNotMatch(component, /export function LiveInstructorView/);
});
