import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createDemoRunShareToken,
  matchesDemoRunShareToken,
  readDemoRunShareToken,
} from "../src/lib/demo/run-share.ts";

test("a saved demo run gets a stable signed link that reveals only its run id", () => {
  process.env.DEMO_SHARE_SECRET = "test-only-demo-sharing-secret";
  const runId = "run_123";
  const token = createDemoRunShareToken(runId);

  assert.equal(createDemoRunShareToken(runId), token);
  assert.equal(readDemoRunShareToken(token), runId);
  assert.equal(matchesDemoRunShareToken(token, runId), true);
  assert.equal(matchesDemoRunShareToken(token, "run_456"), false);
});

test("a changed or malformed demo share token is rejected", () => {
  process.env.DEMO_SHARE_SECRET = "test-only-demo-sharing-secret";
  const token = createDemoRunShareToken("run_123");

  assert.equal(readDemoRunShareToken(`${token}x`), null);
  assert.equal(readDemoRunShareToken("run_456.invalid"), null);
  assert.equal(readDemoRunShareToken("not-a-token"), null);
});

test("a shared run can be explored in both views but cannot change the learner's work", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const evidenceRoute = readFileSync(
    new URL("../src/app/api/demo/evidence/route.ts", import.meta.url),
    "utf8"
  );
  const workspace = readFileSync(
    new URL("../src/app/demo/workspace/workspace-client.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /Read-only sample/);
  assert.match(component, /\/api\/demo\/shared\//);
  assert.match(component, /shareToken/);
  assert.match(component, /READ ONLY/);
  assert.match(workspace, /Create colleague link/);
  assert.match(component, /activeView="instructor"/);
  assert.match(evidenceRoute, /matchesDemoRunShareToken/);
  assert.match(evidenceRoute, /else if \(!sharedReadOnly\)[\s\S]*ensureDemoInstructorSnapshot/);
  assert.match(evidenceRoute, /!sharedReadOnly &&[\s\S]*ensureFinalProductReview/);
});
