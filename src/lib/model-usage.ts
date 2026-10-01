import { prisma } from "./db";
import {
  estimateAnthropicCostUsd,
  estimateOpenAiLunaCostUsd,
  MODEL_USAGE_PRICING_VERSION,
  type TokenUsage,
} from "./model-usage-math";

export {
  estimateAnthropicCostUsd,
  estimateOpenAiLunaCostUsd,
  MODEL_USAGE_PRICING_VERSION,
  summarizeModelUsage,
  type TokenUsage,
} from "./model-usage-math";

export async function recordModelUsage(input: {
  sessionId: string;
  studentSessionId?: string | null;
  messageId?: string | null;
  operation: string;
  model: string;
  retryModel?: string | null;
  usage: TokenUsage;
  latencyMs: number;
  timeToFirstTextMs?: number | null;
  retryCount?: number;
  stopReason?: string | null;
  estimatedCostUsd?: number;
}) {
  try {
    await prisma.modelUsageEvent.create({
      data: {
        sessionId: input.sessionId,
        studentSessionId: input.studentSessionId ?? null,
        messageId: input.messageId ?? null,
        operation: input.operation,
        model: input.model,
        retryModel: input.retryModel ?? null,
        inputTokens: input.usage.inputTokens ?? 0,
        cacheCreationInputTokens: input.usage.cacheCreationInputTokens ?? 0,
        cacheReadInputTokens: input.usage.cacheReadInputTokens ?? 0,
        outputTokens: input.usage.outputTokens ?? 0,
        thinkingTokens: input.usage.thinkingTokens ?? 0,
        latencyMs: input.latencyMs,
        timeToFirstTextMs: input.timeToFirstTextMs ?? null,
        retryCount: input.retryCount ?? 0,
        stopReason: input.stopReason ?? null,
        estimatedCostUsd:
          input.estimatedCostUsd ?? (input.model === "openai/gpt-6-luna"
            ? estimateOpenAiLunaCostUsd(input.usage)
            : estimateAnthropicCostUsd(input.model, input.usage)),
        pricingVersion: MODEL_USAGE_PRICING_VERSION,
      },
    });
  } catch (error) {
    console.error("Failed to record model usage:", error);
  }
}
