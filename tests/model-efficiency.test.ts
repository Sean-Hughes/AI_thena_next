import assert from "node:assert/strict";
import test from "node:test";

import { shouldRunDiagnostic } from "../src/lib/diagnostic-policy.ts";
import {
  buildAssignmentOrientationResponse,
  classifyAssignmentOrientationRequest,
} from "../src/lib/demo/assignment-orientation.ts";
import { buildSystemPromptSections } from "../src/lib/system-prompt.ts";
import {
  MODEL_FAST,
  MODEL_PRIMARY,
  selectTutorModel,
} from "../src/lib/models.ts";
import { LearnerVisibleStream } from "../src/lib/learner-visible-stream.ts";

test("stable tutor context is separated from turn-specific source passages", () => {
  const sections = buildSystemPromptSections(
    [
      {
        id: "passage-1",
        readingId: "reading-1",
        filename: "reading.txt",
        content: "A turn-specific source passage.",
        startOffset: 0,
        endOffset: 31,
        score: 1,
      },
    ],
    false,
    { courseContext: "A stable course context." }
  );

  assert.match(sections.cacheable, /stable course context/i);
  assert.doesNotMatch(sections.cacheable, /turn-specific source passage/i);
  assert.match(sections.dynamic, /turn-specific source passage/i);
});

test("assignment-support prompt treats the welcome as complete and does not replay a planned menu", () => {
  const sections = buildSystemPromptSections([], false, {
    sessionPurpose: "assignment_support",
    planningOpeningQuestion: "Where would you like to begin: assignment, concepts, or a system?",
  });
  assert.match(sections.cacheable, /ASSIGNMENT-SUPPORT OPENING/);
  assert.match(sections.cacheable, /Treat their first message as their choice/);
  assert.doesNotMatch(sections.cacheable, /Use this exact prior-knowledge question/);
  assert.doesNotMatch(sections.cacheable, /Where would you like to begin:/);
});

test("diagnostics skip low-evidence requests and run for learner reasoning", () => {
  assert.equal(
    shouldRunDiagnostic({
      studentMessage: "Can you show me the full assignment instructions?",
      unresolvedMisconceptionCount: 0,
    }),
    false
  );
  assert.equal(
    shouldRunDiagnostic({
      studentMessage: "What does system analysis mean?",
      unresolvedMisconceptionCount: 0,
    }),
    false
  );
  assert.equal(
    shouldRunDiagnostic({
      studentMessage:
        "I think passengers are micro-level agents because their individual decisions influence crowding across the system.",
      unresolvedMisconceptionCount: 0,
    }),
    true
  );
  assert.equal(
    shouldRunDiagnostic({
      studentMessage: "I am still not sure.",
      unresolvedMisconceptionCount: 1,
    }),
    true
  );
});

test("stable assignment questions receive exact configuration-backed guidance", () => {
  assert.equal(
    classifyAssignmentOrientationRequest(
      "I'm new to this. What exactly do I need to do?"
    ),
    "overview"
  );
  assert.equal(
    classifyAssignmentOrientationRequest(
      "What skills and concepts will be assessed?"
    ),
    "skills"
  );
  assert.equal(
    classifyAssignmentOrientationRequest("What are the APA requirements?"),
    "requirements"
  );
  assert.equal(
    classifyAssignmentOrientationRequest(
      "I need one step more support. Give me a smaller hint, but do not complete the assignment for me."
    ),
    null
  );
  assert.equal(classifyAssignmentOrientationRequest("Cool, let's start by thinking about what emergent properties are."), null);

  const overview = buildAssignmentOrientationResponse(
    "I'm new to this. What exactly do I need to do?"
  );
  assert.match(overview?.content ?? "", /build a reasoned analysis/i);
  assert.match(overview?.content ?? "", /#SystemAnalysis/);
  assert.match(overview?.content ?? "", /800-1,000 words/);
  const spokenOverview = buildAssignmentOrientationResponse("What do I need to do for the assignment?", true);
  assert.match(spokenOverview?.content ?? "", /reasoned analysis of a complex social system/);
  assert.doesNotMatch(spokenOverview?.content ?? "", /\*\*|#SystemAnalysis|800-1,000/);
  assert.ok((spokenOverview?.content.length ?? 0) < (overview?.content.length ?? 0));

  assert.equal(
    classifyAssignmentOrientationRequest(
      "Here is my analysis of the assignment. Please evaluate my reasoning against the rubric: " +
        "I think the system is complex because interactions among agents produce feedback and adaptation. ".repeat(
          4
        )
    ),
    null
  );
});

test("the chat route streams live text and avoids a redundant cache warm-up call", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(route, /max_tokens:\s*0/);
  assert.doesNotMatch(route, /Tutor prompt cache warm-up failed/);
  assert.match(route, /systemPrompt\.cacheable/);
  assert.match(route, /learnerStream\.push\(event\.delta\.text\)/);
  assert.doesNotMatch(route, /buildUnsupportedSourceResponse/);
});

test("metadata-only tutor completions are regenerated and never shown as a lost thread", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );
  const prompt = await readFile(
    new URL("../src/lib/system-prompt.ts", import.meta.url),
    "utf8"
  );

  assert.match(route, /METADATA_ONLY_RETRY_INSTRUCTION/);
  assert.match(route, /if \(!parsedResponse\.cleanedText\.trim\(\)\)/);
  assert.match(route, /model: MODEL_PRIMARY/);
  assert.match(route, /isPrimaryTutorTurn \? 4096 : 1200/);
  assert.match(route, /type: "adaptive"/);
  assert.match(route, /display: "omitted"/);
  assert.match(route, /effort: "low"/);
  assert.match(route, /thinking: \{ type: "disabled"/);
  assert.match(route, /max_tokens: 1600/);
  assert.match(route, /recordModelUsage/);
  assert.match(route, /EMPTY_TUTOR_RESPONSE_AFTER_RETRY/);
  assert.doesNotMatch(route, /I lost the thread before I could give you a useful response/);
  assert.match(prompt, /A response containing only tags is invalid/);
  assert.match(prompt, /learner-facing response must come first/i);
});

test("the Sonnet 5.5 and Haiku 5.5 demo mix runs in production or opted-in local development", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(route, /process\.env\.VERCEL_ENV === "production"/);
  assert.match(route, /process\.env\.NODE_ENV === "development"/);
  assert.match(route, /process\.env\.DEMO_MODEL_TRIAL === "1"/);
  assert.match(route, /gatewayDemoModels = isColleagueDemo/);
  assert.match(route, /anthropic\/claude-sonnet-5\.5/);
  assert.match(route, /anthropic\/claude-haiku-5\.5/);
  assert.doesNotMatch(route, /openai\/gpt-6-luna/);
  assert.match(route, /gateway\(tutorModel\)/);
  assert.match(route, /learnerStream\.push\(chunk\)/);
});

test("the instructor snapshot keeps private usage telemetry separate from learner coaching", async () => {
  const { readFile } = await import("node:fs/promises");
  const evidenceRoute = await readFile(
    new URL("../src/app/api/demo/evidence/route.ts", import.meta.url),
    "utf8"
  );
  const demo = await readFile(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(evidenceRoute, /summarizeModelUsage/);
  assert.match(demo, /Demo diagnostics: usage and estimated API cost/);
  assert.match(demo, /separate from the student progress summary/);
  assert.doesNotMatch(demo.slice(0, demo.indexOf("function InstructorBriefingView")), /Estimated cost<\/dt>/);
});

test("simple demo questions use the fast model while reasoning uses the primary model", () => {
  assert.equal(
    selectTutorModel({
      learnerMessage: "What does complex social system mean?",
      isColleagueDemo: true,
    }),
    MODEL_FAST
  );
  assert.equal(
    selectTutorModel({
      learnerMessage:
        "I think this is complex because feedback among agents produces outcomes that no one person controls. " +
        "At the micro level, individual choices alter the interactions that groups experience at the meso level, " +
        "and those patterns can influence system-level rules. Please evaluate this reasoning against the rubric.",
      isColleagueDemo: true,
    }),
    MODEL_PRIMARY
  );
  assert.equal(
    selectTutorModel({
      learnerMessage:
        "I guess it produces outcomes that cannot be explained by any one person's actions.",
      isColleagueDemo: true,
    }),
    MODEL_FAST
  );
  assert.equal(
    selectTutorModel({
      learnerMessage: "What does complex social system mean?",
      isColleagueDemo: false,
    }),
    MODEL_PRIMARY
  );
});

test("learner streaming hides split metadata tags and preserves visible spacing", () => {
  const stream = new LearnerVisibleStream();
  const chunks = [
    "A complex social system has interacting people whose actions affect one another. ",
    "The overall pattern can change as those interactions change.\n[KNOWLEDGE_",
    "SCOPE: background]\n[SOURCE_IDS: none]",
  ];
  const visible = chunks.map((chunk) => stream.push(chunk)).join("") + stream.finish();

  assert.match(visible, /people whose actions affect one another/);
  assert.match(visible, /interactions change\./);
  assert.doesNotMatch(visible, /KNOWLEDGE_SCOPE|SOURCE_IDS/);
});

test("learner streaming removes inline internal tags without losing later coaching text", () => {
  const stream = new LearnerVisibleStream();
  const chunks = [
    "The team-wide pattern can emerge through repeated interactions. [FEEDBACK_",
    "TYPE: extension]\n[CHECKPOINT_STATUS: cmupptzt0002qvwbze5j4opgx|probing]",
    "\nI'm pushing on this because the pattern matters.\n\nWhat supports your example?",
  ];
  const visible = chunks.map((chunk) => stream.push(chunk)).join("") + stream.finish();

  assert.match(visible, /repeated interactions\./);
  assert.match(visible, /I'm pushing on this because the pattern matters/);
  assert.match(visible, /What supports your example\?/);
  assert.doesNotMatch(visible, /FEEDBACK_TYPE|CHECKPOINT_STATUS|cmupptzt/);
});

test("learner streaming hides inline source IDs and incomplete private tags", () => {
  const stream = new LearnerVisibleStream();
  const visible = [
    "The parts influence one another. [SOURCE_",
    "IDS: 67e54ac87394b11ce473] Which example would help? [KNOWLEDGE_",
  ].map((chunk) => stream.push(chunk)).join("") + stream.finish();

  assert.match(visible, /The parts influence one another\./);
  assert.match(visible, /Which example would help\?/);
  assert.doesNotMatch(visible, /SOURCE_|67e54ac|KNOWLEDGE_/);
});

test("learner streaming hides case-varied private tags but preserves ordinary bracket labels", () => {
  const stream = new LearnerVisibleStream();
  const visible = [
    "[Example: a basketball team] can change over time. [source_",
    "ids: 67e54ac87394b11ce473] What happens next?",
  ].map((chunk) => stream.push(chunk)).join("") + stream.finish();

  assert.match(visible, /\[Example: a basketball team\]/);
  assert.match(visible, /What happens next\?/);
  assert.doesNotMatch(visible, /source_ids|67e54ac/i);
});

test("learner streaming gives replacement hyphens readable spacing", () => {
  const stream = new LearnerVisibleStream();
  const visible = stream.push(
    "A complex system can produce outcomes—such as uneven access—that no single actor controls. " +
      "This sentence is deliberately long enough to pass the stream guard."
  );
  const complete = visible + stream.finish();

  assert.equal(complete.includes("outcomes - such as uneven access - that"), true);
  assert.equal(/[\u2014\u2013]/.test(complete), false);
});
