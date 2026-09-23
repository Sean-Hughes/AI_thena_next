import assert from "node:assert/strict";
import test from "node:test";
import { resolveEvidenceQuote } from "../src/lib/demo/evidence-quote.ts";

const source = "The system’s levels interact in both directions. Crowding affects boarding time, and boarding time affects train spacing.";

test("accepts harmless smart-quote and whitespace changes", () => {
  assert.equal(
    resolveEvidenceQuote(source, "The system's levels interact in both directions."),
    "The system’s levels interact in both directions."
  );
});

test("recovers the exact submitted sentence from a close model rendering", () => {
  assert.equal(
    resolveEvidenceQuote(source, "Crowding affects boarding time and boarding time affects train spacing."),
    "Crowding affects boarding time, and boarding time affects train spacing."
  );
});

test("rejects a quote that is not supported by the submission", () => {
  assert.equal(resolveEvidenceQuote(source, "The student compared three peer-reviewed sources."), null);
});
