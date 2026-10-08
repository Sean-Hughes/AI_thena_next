export const MODEL_USAGE_PRICING_VERSION = "anthropic-openai-2026-10-08";

export type TokenUsage = {
  inputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
};

const ANTHROPIC_PRICING_PER_MILLION = {
  sonnet: { input: 2, cacheWrite: 2.5, cacheRead: 0.2, output: 10 },
  haiku: { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 },
  haiku55: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
} as const;

function modelFamily(model: string) {
  const id = model.toLowerCase();
  if (id.includes("haiku-5-5") || id.includes("haiku-5.5")) return "haiku55";
  return id.includes("haiku") ? "haiku" : "sonnet";
}

export function estimateAnthropicCostUsd(model: string, usage: TokenUsage) {
  const price = ANTHROPIC_PRICING_PER_MILLION[modelFamily(model)];
  return (
    ((usage.inputTokens ?? 0) * price.input +
      (usage.cacheCreationInputTokens ?? 0) * price.cacheWrite +
      (usage.cacheReadInputTokens ?? 0) * price.cacheRead +
      (usage.outputTokens ?? 0) * price.output) /
    1_000_000
  );
}

/** Standard, short-context GPT-6 Luna rates for demo tutoring. */
export function estimateOpenAiLunaCostUsd(usage: TokenUsage) {
  return (
    ((usage.inputTokens ?? 0) * 0.1 +
      (usage.cacheCreationInputTokens ?? 0) * 0.125 +
      (usage.cacheReadInputTokens ?? 0) * 0.01 +
      (usage.outputTokens ?? 0) * 0.5) /
    1_000_000
  );
}

export function summarizeModelUsage(events: Array<{
  model: string;
  retryModel: string | null;
  inputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  latencyMs: number;
  timeToFirstTextMs: number | null;
  retryCount: number;
  estimatedCostUsd: number;
}>) {
  const total = (key: keyof (typeof events)[number]) =>
    events.reduce((sum, event) => sum + Number(event[key] ?? 0), 0);
  const firstTextEvents = events.filter((event) => event.timeToFirstTextMs != null);
  const models = Array.from(
    new Set(events.flatMap((event) => [event.model, event.retryModel].filter(Boolean)))
  ) as string[];

  return {
    requestCount: events.length,
    inputTokens: total("inputTokens"),
    cacheCreationInputTokens: total("cacheCreationInputTokens"),
    cacheReadInputTokens: total("cacheReadInputTokens"),
    outputTokens: total("outputTokens"),
    thinkingTokens: total("thinkingTokens"),
    retries: total("retryCount"),
    averageLatencyMs: events.length ? Math.round(total("latencyMs") / events.length) : 0,
    averageTimeToFirstTextMs: firstTextEvents.length
      ? Math.round(
          firstTextEvents.reduce((sum, event) => sum + (event.timeToFirstTextMs ?? 0), 0) /
            firstTextEvents.length
        )
      : null,
    estimatedCostUsd: events.reduce((sum, event) => sum + event.estimatedCostUsd, 0),
    models,
    pricingVersion: MODEL_USAGE_PRICING_VERSION,
  };
}
