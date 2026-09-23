export function selectSkillPriority<T extends { id?: string; status: string; evidenceReferences?: readonly unknown[] }>(outcomes: readonly T[], currentStageOutcomeIds: readonly string[] = []) {
  const stageOutcomes = outcomes.filter((outcome) => outcome.id && currentStageOutcomeIds.includes(outcome.id));
  const candidates = stageOutcomes.length ? stageOutcomes : outcomes;
  const attemptedWithoutDemonstration = candidates.find((outcome) =>
    outcome.status === "Not enough evidence yet" && Boolean(outcome.evidenceReferences?.length)
  );
  const scored = candidates.flatMap((outcome, index) => {
    const match = outcome.status.match(/\b([1-4])\b/);
    return match ? [{ outcome, index, band: Number(match[1]) }] : [];
  });
  scored.sort((left, right) => left.band - right.band || left.index - right.index);

  const focus = attemptedWithoutDemonstration ?? scored[0]?.outcome ?? candidates[0] ?? null;
  const observed = outcomes.flatMap((outcome, index) => {
    const match = outcome.status.match(/\b([3-4])\b/);
    return match ? [{ outcome, band: Number(match[1]), index }] : [];
  }).sort((left, right) => right.band - left.band || right.index - left.index);
  const strongest = observed.length > 1 || (observed.length === 1 && observed[0].outcome !== focus)
    ? (observed.find((item) => item.band === observed[0].band && item.outcome !== focus) ?? observed[0]).outcome
    : null;
  return { focus, strongest };
}
