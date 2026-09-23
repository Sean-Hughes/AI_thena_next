/**
 * Centralized Anthropic model configuration.
 *
 * All model strings in the app are defined here. Override any of them with
 * environment variables (for example in Vercel) so you can update models
 * without a code change or redeployment.
 *
 * Env vars (all optional - defaults are set below):
 *   ANTHROPIC_MODEL_PRIMARY   - main tutoring / reasoning model (Sonnet)
 *   ANTHROPIC_MODEL_FAST      - lightweight / diagnostic model (Haiku)
 */

/**
 * Primary model: used for tutoring, report generation, and session summaries.
 * Needs strong reasoning and instruction-following.
 */
export const MODEL_PRIMARY =
  process.env.ANTHROPIC_MODEL_PRIMARY ?? "claude-sonnet-5";

/**
 * Fast model: used for diagnostics, checkpoint linting, question suggestions,
 * misconception clustering, and prerequisite-map suggestions.
 *
 * `claude-3-5-haiku-latest` has been retired by Anthropic and now returns 404s.
 * Use the current Haiku 4.5 alias by default so fast-path features keep working
 * in both local dev and Vercel unless an explicit override is set.
 */
export const MODEL_FAST =
  process.env.ANTHROPIC_MODEL_FAST ?? "claude-haiku-4-5-20251001";

export function selectTutorModel(input: {
  learnerMessage: string;
  isColleagueDemo: boolean;
  supportPreference?: "more" | "less";
}): string {
  if (!input.isColleagueDemo) return MODEL_PRIMARY;
  if (input.supportPreference) return MODEL_FAST;

  const message = input.learnerMessage.trim().toLowerCase();
  const reasoningSignal =
    /\b(i think|i guess|i believe|because|therefore|which means|my reasoning|my argument|my example|agent|attribute|interaction|feedback|micro|meso|macro|emergen|system level|outcome)\b/.test(
      message
    );
  const evaluationRequest =
    /\b(evaluate|critique|assess|score|rubric|compare|counterargument|alternative decomposition|review my|draft|outline)\b/.test(
      message
    );
  const substantialWork =
    message.length > 280 ||
    evaluationRequest ||
    (reasoningSignal && message.length > 160);

  return substantialWork ? MODEL_PRIMARY : MODEL_FAST;
}
