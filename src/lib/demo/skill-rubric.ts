export const DEMO_SKILL_RUBRIC = [
  {
    score: 0,
    key: "0_no_submission",
    label: "No submission",
    description: "No relevant work was submitted for this skill.",
  },
  {
    score: 1,
    key: "1_beginning",
    label: "Beginning",
    description: "The skill is missing, mostly inaccurate, or not yet applied to the task.",
  },
  {
    score: 2,
    key: "2_developing",
    label: "Developing",
    description: "The skill is partly or inconsistently applied, with important gaps still visible.",
  },
  {
    score: 3,
    key: "3_proficient",
    label: "Proficient",
    description: "The skill is applied accurately and effectively to the relevant problem or goal.",
  },
  {
    score: 4,
    key: "4_advanced",
    label: "Advanced",
    description: "The skill is applied with well-justified judgment, depth, and adaptation to the context.",
  },
] as const;

export const DEMO_CANONICAL_SKILL_STATUSES = [
  "not_evidenced",
  ...DEMO_SKILL_RUBRIC.map((level) => level.key),
] as const;

// Existing prototype runs used a six-band scale. Keep them readable while all
// new judgments use the simpler 0-4 rubric.
export const DEMO_LEGACY_SKILL_STATUSES = [
  "3_approaching",
  "4_proficient",
  "5_advanced",
] as const;

export const DEMO_ALL_SKILL_STATUSES = [
  ...DEMO_CANONICAL_SKILL_STATUSES,
  ...DEMO_LEGACY_SKILL_STATUSES,
] as const;

export function demoSkillScore(status: string | null | undefined) {
  if (!status || status === "not_evidenced") return null;
  if (status === "0_no_submission") return 0;
  if (status === "1_beginning") return 1;
  if (status === "2_developing" || status === "3_approaching") return 2;
  if (status === "3_proficient" || status === "4_proficient") return 3;
  if (status === "4_advanced" || status === "5_advanced") return 4;
  return null;
}

export function demoSkillLevel(status: string | null | undefined) {
  const score = demoSkillScore(status);
  return score === null
    ? null
    : DEMO_SKILL_RUBRIC.find((level) => level.score === score) ?? null;
}

export function demoSkillStatusText(status: string | null | undefined, provisional = true) {
  const level = demoSkillLevel(status);
  if (!level) return "Not enough evidence yet";
  if (level.score === 0) return "No relevant submission";
  return `${provisional ? "Provisional " : ""}${level.score}/4 · ${level.label}`;
}

