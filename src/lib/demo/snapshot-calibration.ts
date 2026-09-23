export type DemoSnapshotAssessment = {
  studentSessionId: string;
  learningOutcome: string;
  status:
    | "not_evidenced"
    | "0_no_submission"
    | "1_beginning"
    | "2_developing"
    | "3_proficient"
    | "4_advanced"
    | "3_approaching"
    | "4_proficient"
    | "5_advanced";
  confidence: "low" | "medium" | "high";
  evidenceSummary: string;
  evidenceReferences?: Array<{ type: "exchange" | "draft"; id: string }>;
  applicationRequirement?: "source_use";
  opportunity?: "not_offered" | "offered_not_attempted" | "attempted";
  applicationObserved?: boolean;
};

export function hasRelevantStudentEvidence(assessment: { status: string; evidenceSummary: string; opportunity?: string; applicationObserved?: boolean | null }) {
  if (!/^(?:1_beginning|2_developing|3_(?:approaching|proficient)|4_(?:proficient|advanced)|5_advanced)$/.test(assessment.status)) {
    return false;
  }
  if (assessment.opportunity && assessment.opportunity !== "unknown") {
    return assessment.opportunity === "attempted" && assessment.applicationObserved !== false;
  }
  return !/not(?: yet)? demonstrated|not(?: yet)? evidenced|no (?:drafted text|actual application|actual demonstration|fair opportunity)|rather than applied|only (?:recalled|recited|stated)/i.test(
    assessment.evidenceSummary
  );
}

export function calibrateDemoSnapshotAssessments(
  assessments: DemoSnapshotAssessment[],
  learnerContributions: number
) {
  return assessments.map((assessment) => {
    if (assessment.opportunity === "not_offered") {
      return { ...assessment, status: "not_evidenced" as const, confidence: "low" as const, evidenceSummary: "The student has not yet had a suitable chance to show this skill in the work shared here." };
    }
    if (assessment.opportunity === "offered_not_attempted") {
      return { ...assessment, status: "0_no_submission" as const, confidence: "low" as const, evidenceSummary: "A relevant task was offered, but the student did not attempt this skill in the work shared here." };
    }
    if (assessment.applicationObserved === false &&
      (assessment.applicationRequirement === "source_use" || assessment.learningOutcome.toLowerCase().replace(/[^a-z]/g, "") === "professionalism")) {
      return { ...assessment, status: "not_evidenced" as const, confidence: "low" as const, evidenceSummary: "The student has not yet applied this skill in the work shared here. A plan or recalled rule is not the same as use." };
    }
    const outcome = assessment.learningOutcome
      .toLowerCase()
      .replace(/[^a-z]/g, "");
    const summary = assessment.evidenceSummary.toLowerCase();
    const sourceUseNotApplied = !assessment.opportunity && assessment.applicationRequirement === "source_use" &&
      /(?:not (?:yet )?(?:gathered|located|found|used|evaluated)(?: or (?:gathered|located|found|used|evaluated))? (?:any |actual |real )?(?:sources?|evidence|data)|(?:sources?|evidence|data) (?:have|has|had) not (?:been )?(?:gathered|located|found|used|evaluated)|(?:no|without) (?:actual |real |specific )?(?:sources?|evidence|data) (?:was|were|has been|is) (?:gathered|located|used|evaluated|cited)|no actual evidence use|still lacks actual evidence use|only (?:plans?|proposes?|names?) (?:data|sources?|evidence))/i.test(summary);
    if (sourceUseNotApplied) {
      return { ...assessment, status: "not_evidenced" as const, confidence: "low" as const };
    }
    const professionalismNotApplied =
      !assessment.opportunity && outcome === "professionalism" &&
      /no drafted text|not yet evidenced in practice|rather than applied|no actual (?:application|demonstration)|only (?:recalled|recited|stated)/.test(
        summary
      );
    if (professionalismNotApplied) {
      return {
        ...assessment,
        status: "not_evidenced" as const,
        confidence: "low" as const,
      };
    }
    if (
      (learnerContributions < 2 ||
        (assessment.evidenceReferences && new Set(assessment.evidenceReferences.map((reference) => `${reference.type}:${reference.id}`)).size < 2)) &&
      (assessment.status === "3_proficient" ||
        assessment.status === "4_advanced" ||
        assessment.status === "4_proficient" ||
        assessment.status === "5_advanced")
    ) {
      return {
        ...assessment,
        status: "2_developing" as const,
        confidence: "low" as const,
      };
    }
    return assessment;
  });
}
