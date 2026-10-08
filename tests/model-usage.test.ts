import assert from "node:assert/strict";
import test from "node:test";

import {
  estimateAnthropicCostUsd,
  estimateOpenAiLunaCostUsd,
  summarizeModelUsage,
} from "../src/lib/model-usage-math.ts";

test("Anthropic cost estimates use actual tokens and do not double-charge reasoning", () => {
  const cost = estimateAnthropicCostUsd("claude-sonnet-5", {
    inputTokens: 1_000_000,
    cacheCreationInputTokens: 1_000_000,
    cacheReadInputTokens: 1_000_000,
    outputTokens: 1_000_000,
    thinkingTokens: 500_000,
  });

  assert.equal(cost, 14.7);
});

test("Luna demo tutoring uses OpenAI rates without double-charging reasoning", () => {
  const cost = estimateOpenAiLunaCostUsd({
    inputTokens: 1_000_000,
    cacheCreationInputTokens: 1_000_000,
    cacheReadInputTokens: 1_000_000,
    outputTokens: 1_000_000,
    thinkingTokens: 500_000,
  });

  assert.equal(cost, 0.735);
});

test("Haiku 5.5 uses its lower short-context rates without double-charging reasoning", () => {
  const usage = {
    inputTokens: 1_000_000,
    cacheCreationInputTokens: 1_000_000,
    cacheReadInputTokens: 1_000_000,
    outputTokens: 1_000_000,
    thinkingTokens: 500_000,
  };

  assert.equal(estimateAnthropicCostUsd("claude-haiku-5-5", usage), 0.735);
  assert.equal(estimateAnthropicCostUsd("anthropic/claude-haiku-5.5", usage), 0.735);
  assert.equal(estimateAnthropicCostUsd("claude-haiku-4-5-20251001", usage), 7.35);
});

test("usage summaries aggregate cost, latency, retries, and model mix", () => {
  const summary = summarizeModelUsage([
    {
      model: "claude-haiku-4-5-20251001",
      retryModel: null,
      inputTokens: 100,
      cacheCreationInputTokens: 10,
      cacheReadInputTokens: 20,
      outputTokens: 50,
      thinkingTokens: 0,
      latencyMs: 1000,
      timeToFirstTextMs: 300,
      retryCount: 0,
      estimatedCostUsd: 0.001,
    },
    {
      model: "claude-sonnet-5",
      retryModel: "claude-sonnet-5",
      inputTokens: 200,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 50,
      outputTokens: 100,
      thinkingTokens: 25,
      latencyMs: 3000,
      timeToFirstTextMs: 700,
      retryCount: 1,
      estimatedCostUsd: 0.004,
    },
  ]);

  assert.equal(summary.inputTokens, 300);
  assert.equal(summary.thinkingTokens, 25);
  assert.equal(summary.retries, 1);
  assert.equal(summary.averageLatencyMs, 2000);
  assert.equal(summary.averageTimeToFirstTextMs, 500);
  assert.equal(summary.estimatedCostUsd, 0.005);
  assert.deepEqual(summary.models, [
    "claude-haiku-4-5-20251001",
    "claude-sonnet-5",
  ]);
});
