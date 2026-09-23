import assert from "node:assert/strict";
import test from "node:test";
import { selectSkillPriority } from "../src/lib/demo/instructor-skill-selection.ts";

test("prioritizes a demonstrated gap over an outcome without a fair opportunity", () => {
  const skills = [
    { name: "Skill A", status: "Not enough evidence yet" },
    { name: "Skill B", status: "4 proficient" },
    { name: "Skill C", status: "2 developing" },
  ];
  const result = selectSkillPriority(skills);
  assert.equal(result.focus?.name, "Skill C");
  assert.equal(result.strongest?.name, "Skill B");
});

test("attempted but not yet demonstrated skill becomes the next learning opportunity", () => {
  const result = selectSkillPriority([
    { name: "Source use", status: "Not enough evidence yet", evidenceReferences: [{ id: "attempt-1" }] },
    { name: "Analysis", status: "4 proficient", evidenceReferences: [{ id: "attempt-2" }] },
    { name: "Unattempted", status: "Not enough evidence yet", evidenceReferences: [] },
  ]);
  assert.equal(result.focus?.name, "Source use");
  assert.equal(result.strongest?.name, "Analysis");
});

test("a draft-only or chat-only record without scored skill work asks for an opportunity instead of inventing progress", () => {
  const result = selectSkillPriority([
    { name: "Skill A", status: "Not enough evidence yet" },
    { name: "Skill B", status: "Not enough evidence yet" },
  ]);
  assert.equal(result.focus?.name, "Skill A");
  assert.equal(result.strongest, null);
});

test("priority is stable across ties and a single observed skill is not presented as a separate strength and weakness", () => {
  const result = selectSkillPriority([
    { name: "Skill A", status: "3 approaching" },
    { name: "Skill B", status: "3 approaching" },
  ]);
  assert.equal(result.focus?.name, "Skill A");
  assert.equal(result.strongest?.name, "Skill B");
  const one = selectSkillPriority([{ name: "Skill A", status: "3 approaching" }]);
  assert.equal(one.strongest, null);
});

test("the current assignment stage takes priority over an unrelated low score", () => {
  const result = selectSkillPriority([
    { id: "evidence-based", name: "Evidence", status: "1 beginning" },
    { id: "system-analysis", name: "Analysis", status: "3 approaching" },
    { id: "emergent-properties", name: "Emergence", status: "Not enough evidence yet" },
  ], ["system-analysis"]);
  assert.equal(result.focus?.name, "Analysis");
});

test("a strong current-stage skill is not displaced by a weaker skill in the strengths summary", () => {
  const result = selectSkillPriority([
    { id: "system-analysis", name: "Analysis", status: "4 proficient" },
    { id: "emergent-properties", name: "Emergence", status: "3 approaching" },
  ], ["system-analysis"]);
  assert.equal(result.focus?.name, "Analysis");
  assert.equal(result.strongest?.name, "Analysis");
});
