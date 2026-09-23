export const VALID_OUTCOME_STATUSES = [
  "not_evidenced",
  "0_no_submission",
  "1_beginning",
  "2_developing",
  "3_proficient",
  "4_advanced",
  // Legacy values retained so existing saved runs remain readable.
  "3_approaching",
  "4_proficient",
  "5_advanced",
] as const;

export const VALID_OUTCOME_CONFIDENCE = ["low", "medium", "high"] as const;

export type OutcomeAssessmentStatus =
  (typeof VALID_OUTCOME_STATUSES)[number];
export type OutcomeAssessmentConfidence =
  (typeof VALID_OUTCOME_CONFIDENCE)[number];

export type GeneratedOutcomeAssessment = {
  studentSessionId: string;
  learningOutcome: string;
  status: OutcomeAssessmentStatus;
  confidence: OutcomeAssessmentConfidence;
  evidenceSummary: string;
};

export type CanonicalOutcomeAssessment = GeneratedOutcomeAssessment & {
  learningOutcome: string;
};

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/^[\d\-*.()\s]+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findOutcome(candidate: string, outcomes: readonly string[]) {
  const normalizedCandidate = normalize(candidate);
  if (!normalizedCandidate) return null;

  return (
    outcomes.find((outcome) => {
      const normalizedOutcome = normalize(outcome);
      return (
        normalizedOutcome === normalizedCandidate ||
        normalizedOutcome.includes(normalizedCandidate) ||
        normalizedCandidate.includes(normalizedOutcome)
      );
    }) ?? null
  );
}

export class IncompleteOutcomeAssessmentError extends Error {
  readonly details: string[];

  constructor(details: string[]) {
    super(`Outcome assessment was incomplete: ${details.join("; ")}`);
    this.name = "IncompleteOutcomeAssessmentError";
    this.details = details;
  }
}

/**
 * Converts model output into the exact student-by-outcome matrix configured for
 * a session. No persistence should occur until this function succeeds.
 */
export function validateCompleteOutcomeAssessments({
  assessments,
  studentSessionIds,
  learningOutcomes,
}: {
  assessments: readonly GeneratedOutcomeAssessment[];
  studentSessionIds: readonly string[];
  learningOutcomes: readonly string[];
}): CanonicalOutcomeAssessment[] {
  const students = new Set(studentSessionIds);
  const expected = new Set(
    studentSessionIds.flatMap((studentSessionId) =>
      learningOutcomes.map(
        (learningOutcome) => `${studentSessionId}::${normalize(learningOutcome)}`
      )
    )
  );
  const normalized = new Map<string, CanonicalOutcomeAssessment>();
  const problems: string[] = [];

  for (const assessment of assessments) {
    if (!students.has(assessment.studentSessionId)) {
      problems.push("an assessment referred to an unknown learner session");
      continue;
    }
    const learningOutcome = findOutcome(
      assessment.learningOutcome,
      learningOutcomes
    );
    if (!learningOutcome) {
      problems.push("an assessment did not match a configured learning outcome");
      continue;
    }
    if (!VALID_OUTCOME_STATUSES.includes(assessment.status)) {
      problems.push(`invalid status for ${learningOutcome}`);
      continue;
    }
    if (!VALID_OUTCOME_CONFIDENCE.includes(assessment.confidence)) {
      problems.push(`invalid confidence for ${learningOutcome}`);
      continue;
    }
    if (!assessment.evidenceSummary.trim()) {
      problems.push(`missing evidence summary for ${learningOutcome}`);
      continue;
    }
    const evidenceSummary = assessment.evidenceSummary.trim();
    const saysNoFairOpportunity =
      /no fair opportunity|no relevant opportunity|only the ai|ai coach (?:mentioned|supplied|provided)|learner did not have an opportunity/i.test(
        evidenceSummary
      );
    if (saysNoFairOpportunity && assessment.status !== "not_evidenced") {
      problems.push(
        `scored ${learningOutcome} despite stating that no fair learner opportunity occurred`
      );
      continue;
    }

    const key = `${assessment.studentSessionId}::${normalize(learningOutcome)}`;
    if (normalized.has(key)) {
      problems.push(`duplicate assessment for ${learningOutcome}`);
      continue;
    }
    normalized.set(key, {
      ...assessment,
      learningOutcome,
      evidenceSummary,
    });
  }

  for (const key of expected) {
    if (!normalized.has(key)) problems.push(`missing ${key.split("::")[1]}`);
  }

  if (problems.length > 0 || normalized.size !== expected.size) {
    throw new IncompleteOutcomeAssessmentError([...new Set(problems)]);
  }

  return [...normalized.values()];
}

export function parseReportStats(value: string | null | undefined) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return {
      learnerContributions:
        typeof parsed.learnerContributions === "number"
          ? parsed.learnerContributions
          : null,
      messageCount:
        typeof parsed.messageCount === "number" ? parsed.messageCount : null,
    };
  } catch {
    return null;
  }
}

export type InstructorAnalysisStatus =
  | "current"
  | "stale"
  | "incomplete"
  | "failed"
  | "unavailable";

export function deriveInstructorAnalysisState({
  generationFailed,
  reportExists,
  currentLearnerContributions,
  analyzedLearnerContributions,
  expectedOutcomeCount,
  interpretedOutcomeCount,
}: {
  generationFailed: boolean;
  reportExists: boolean;
  currentLearnerContributions: number;
  analyzedLearnerContributions: number | null;
  expectedOutcomeCount: number;
  interpretedOutcomeCount: number;
}): { status: InstructorAnalysisStatus; message: string } {
  if (generationFailed) {
    return {
      status: "failed",
      message:
        "The outcome analysis could not be completed. The learner conversation remains available for instructor review.",
    };
  }
  if (!reportExists) {
    return {
      status: "unavailable",
      message:
        "Outcome interpretations have not yet been generated for this conversation.",
    };
  }
  if (analyzedLearnerContributions !== currentLearnerContributions) {
    return {
      status: "stale",
      message:
        "The available outcome interpretations were generated from an earlier version of the conversation.",
    };
  }
  if (interpretedOutcomeCount !== expectedOutcomeCount) {
    return {
      status: "incomplete",
      message:
        "The outcome analysis did not return one interpretation for every configured outcome.",
    };
  }
  return {
    status: "current",
    message:
      "The outcome interpretations match the current learner conversation.",
  };
}
