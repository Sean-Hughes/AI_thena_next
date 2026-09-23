export interface DiagnosticDecisionInput {
  studentMessage: string;
  isGenuineAttempt?: boolean | null;
  feedbackType?: string | null;
  unresolvedMisconceptionCount: number;
}

/**
 * Diagnostics are useful when the learner has produced evidence to interpret.
 * Orientation, navigation, and simple information requests do not justify an
 * additional model call. Existing misconceptions remain diagnostic priorities.
 */
export function shouldRunDiagnostic(input: DiagnosticDecisionInput): boolean {
  if (input.unresolvedMisconceptionCount > 0) return true;
  if (input.isGenuineAttempt || input.feedbackType) return true;

  const message = input.studentMessage.trim().toLowerCase();
  if (!message) return false;

  const lowEvidenceRequest =
    /^(hi|hello|hey|thanks|thank you)\b/.test(message) ||
    /\b(assignment instructions?|full instructions?|what (?:do|should) i (?:need to )?do|where (?:is|are)|how (?:do|can) i (?:open|view|find)|go back|start over)\b/.test(
      message
    ) ||
    /^(what (?:does|is|are)|define|explain)\b[^.]{0,100}\??$/.test(message);

  if (lowEvidenceRequest) return false;

  const reasoningSignal =
    /\b(i think|i believe|because|therefore|so that|which means|my reasoning|my example|my argument|micro|meso|macro|agent|interaction|system)\b/.test(
      message
    );

  return reasoningSignal && message.length >= 45;
}
