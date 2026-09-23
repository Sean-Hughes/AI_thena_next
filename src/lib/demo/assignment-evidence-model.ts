export type AssignmentProgressStatus =
  | "not_reached"
  | "in_progress"
  | "needs_revision"
  | "evidence_available";

export type AssignmentEvidenceCheckpoint = {
  id: string;
  prompt: string;
  processLevel: string;
  expectations: readonly string[];
  misconceptionSeeds: readonly string[];
};

export type AssignmentEvidenceMilestone = {
  id: string;
  title: string;
  description: string;
  successIndicator: string;
  outcomeIds: readonly string[];
  checkpoints: readonly AssignmentEvidenceCheckpoint[];
};

export type AssignmentEvidenceSource = {
  id: string;
  label: string;
  description: string;
  availableInDemo: boolean;
};

export type AssignmentEvidenceModel = {
  schemaVersion: "1.0";
  deliverable: {
    label: string;
    description: string;
  };
  evidenceSources: readonly AssignmentEvidenceSource[];
  milestones: readonly AssignmentEvidenceMilestone[];
};

export type CheckpointProgressInput = {
  status: string;
  turnsSpent: number;
  evidenceNotes: string | null;
  updatedAt?: string | null;
};

export type MilestoneProgress = AssignmentEvidenceMilestone & {
  status: AssignmentProgressStatus;
  evidenceNote: string | null;
  turnsSpent: number;
  lastUpdatedAt: string | null;
};

export function assignmentProgressLabel(status: AssignmentProgressStatus) {
  switch (status) {
    case "evidence_available":
      return "Evidence available";
    case "needs_revision":
      return "Needs more evidence";
    case "in_progress":
      return "Evidence emerging";
    default:
      return "Not yet observed";
  }
}

export function deriveMilestoneProgress(
  model: AssignmentEvidenceModel,
  checkpointStates: readonly CheckpointProgressInput[]
): MilestoneProgress[] {
  let checkpointCursor = 0;

  return model.milestones.map((milestone) => {
    const states = checkpointStates.slice(
      checkpointCursor,
      checkpointCursor + milestone.checkpoints.length
    );
    checkpointCursor += milestone.checkpoints.length;

    const reached = states.filter((state) => state.status !== "unseen");
    const allSufficient =
      states.length > 0 &&
      states.every((state) => state.status === "evidence_sufficient");
    const needsRevision = states.some(
      (state) => state.status === "evidence_insufficient"
    );

    const status: AssignmentProgressStatus = allSufficient
      ? "evidence_available"
      : needsRevision
        ? "needs_revision"
        : reached.length
          ? "in_progress"
          : "not_reached";

    return {
      ...milestone,
      status,
      evidenceNote:
        states.find((state) => state.evidenceNotes)?.evidenceNotes ?? null,
      turnsSpent: states.reduce((sum, state) => sum + state.turnsSpent, 0),
      lastUpdatedAt:
        states
          .map((state) => state.updatedAt)
          .filter((value): value is string => Boolean(value))
          .sort()
          .at(-1) ?? null,
    };
  });
}

export function flattenEvidenceCheckpoints(model: AssignmentEvidenceModel) {
  return model.milestones.flatMap((milestone) => milestone.checkpoints);
}
