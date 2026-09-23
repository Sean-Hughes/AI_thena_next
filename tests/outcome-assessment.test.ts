import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveInstructorAnalysisState,
  IncompleteOutcomeAssessmentError,
  parseReportStats,
  validateCompleteOutcomeAssessments,
} from "../src/lib/outcome-assessment.ts";

const outcomes = ["#EvidenceBased - Use evidence", "#SystemAnalysis - Analyze systems"];

test("outcome assessment requires one interpretation for every learner and outcome", () => {
  const result = validateCompleteOutcomeAssessments({
    studentSessionIds: ["learner-1"],
    learningOutcomes: outcomes,
    assessments: [
      {
        studentSessionId: "learner-1",
        learningOutcome: "#EvidenceBased - Use evidence",
        status: "2_developing",
        confidence: "medium",
        evidenceSummary: "The learner proposed relevant sources but did not evaluate them.",
      },
      {
        studentSessionId: "learner-1",
        learningOutcome: "#SystemAnalysis - Analyze systems",
        status: "3_approaching",
        confidence: "medium",
        evidenceSummary: "The learner connected agents across levels but did not compare decompositions.",
      },
    ],
  });

  assert.equal(result.length, 2);
  assert.deepEqual(
    result.map((assessment) => assessment.learningOutcome),
    outcomes
  );
});

test("analysis state never presents stale or incomplete judgments as current", () => {
  const base = {
    generationFailed: false,
    reportExists: true,
    currentLearnerContributions: 10,
    analyzedLearnerContributions: 10,
    expectedOutcomeCount: 4,
    interpretedOutcomeCount: 4,
  };

  assert.equal(deriveInstructorAnalysisState(base).status, "current");
  assert.equal(
    deriveInstructorAnalysisState({
      ...base,
      analyzedLearnerContributions: 9,
    }).status,
    "stale"
  );
  assert.equal(
    deriveInstructorAnalysisState({ ...base, interpretedOutcomeCount: 3 })
      .status,
    "incomplete"
  );
  assert.equal(
    deriveInstructorAnalysisState({ ...base, generationFailed: true }).status,
    "failed"
  );
  assert.equal(
    deriveInstructorAnalysisState({ ...base, reportExists: false }).status,
    "unavailable"
  );
});

test("an incomplete model response is rejected instead of becoming no learner evidence", () => {
  assert.throws(
    () =>
      validateCompleteOutcomeAssessments({
        studentSessionIds: ["learner-1"],
        learningOutcomes: outcomes,
        assessments: [
          {
            studentSessionId: "learner-1",
            learningOutcome: outcomes[0],
            status: "not_evidenced",
            confidence: "low",
            evidenceSummary: "No fair opportunity was presented.",
          },
        ],
      }),
    IncompleteOutcomeAssessmentError
  );
});

test("a scored outcome is rejected when its own summary says there was no fair opportunity", () => {
  assert.throws(
    () =>
      validateCompleteOutcomeAssessments({
        studentSessionIds: ["learner-1"],
        learningOutcomes: outcomes,
        assessments: [
          {
            studentSessionId: "learner-1",
            learningOutcome: outcomes[0],
            status: "3_approaching",
            confidence: "medium",
            evidenceSummary:
              "No fair opportunity occurred because only the AI supplied the relevant reasoning.",
          },
          {
            studentSessionId: "learner-1",
            learningOutcome: outcomes[1],
            status: "not_evidenced",
            confidence: "low",
            evidenceSummary: "No relevant opportunity was presented.",
          },
        ],
      }),
    IncompleteOutcomeAssessmentError
  );
});

test("report revision metadata distinguishes current reports from legacy reports", () => {
  assert.deepEqual(
    parseReportStats('{"learnerContributions":10,"messageCount":21}'),
    { learnerContributions: 10, messageCount: 21 }
  );
  assert.deepEqual(parseReportStats('{"exchanges":10}'), {
    learnerContributions: null,
    messageCount: null,
  });
  assert.equal(parseReportStats("not-json"), null);
});
