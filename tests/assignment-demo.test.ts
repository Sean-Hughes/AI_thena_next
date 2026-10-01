import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  SYSTEMS_SOCIETY_DEMO,
  analyzeReasoning,
  buildCoachResponse,
  getEvidenceBand,
} from "../src/lib/demo/complex-systems-demo.ts";
import { DEMO_OPENING_MESSAGE } from "../src/lib/demo/demo-opening.ts";
import { INSTRUCTOR_SNAPSHOT_FIXTURE } from "../src/lib/demo/instructor-snapshot-fixture.ts";

test("the focused demo uses one clear zero-to-four skills rubric", () => {
  assert.deepEqual(SYSTEMS_SOCIETY_DEMO.assignment.rubricScale, {
    minimum: 0,
    maximum: 4,
  });
  assert.equal(SYSTEMS_SOCIETY_DEMO.outcome.label, "#SystemAnalysis");
  assert.equal(SYSTEMS_SOCIETY_DEMO.outcome.rubric.length, 5);
});

test("the demo orients a first-time visitor without predetermining their system", () => {
  assert.equal(SYSTEMS_SOCIETY_DEMO.course, "Systems & Society");
  assert.equal(SYSTEMS_SOCIETY_DEMO.sampleSystem, "New York City subway");
  assert.match(SYSTEMS_SOCIETY_DEMO.assignment.currentTask, /choose and justify/i);
  assert.equal(SYSTEMS_SOCIETY_DEMO.steps.length, 4);
  assert.equal(SYSTEMS_SOCIETY_DEMO.outcomes.length, 4);
  assert.equal(SYSTEMS_SOCIETY_DEMO.additionalSkill.label, "#Audience");
  assert.ok(SYSTEMS_SOCIETY_DEMO.submissionRequirements.length >= 7);
  assert.match(DEMO_OPENING_MESSAGE, /You don't need to have everything figured out to begin/);
  assert.match(DEMO_OPENING_MESSAGE, /the decisions and writing stay yours/);
  assert.doesNotMatch(DEMO_OPENING_MESSAGE, /Where would you like to begin/);
});

test("the student workspace presents two clearly described ways to use the same coach", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  assert.match(component, /Choose how to work with the coach/);
  assert.match(component, /Ask a question or explore an idea/);
  assert.match(component, /No draft needed/);
  assert.match(component, /Get feedback on my work/);
  assert.match(component, /Share a draft or section you made/);
  assert.match(component, /onClick=\{\(\) => onLearnerTab\("conversation"\)\}/);
  assert.match(component, /onClick=\{\(\) => onLearnerTab\("work"\)\}/);
  assert.match(component, /aria-current=\{learnerTab === "conversation"/);
  assert.match(component, /aria-current=\{learnerTab === "work"/);
  assert.match(component, /data-active-mode=\{learnerTab\}/);
  assert.match(component, /learner-mode-indicator" aria-hidden="true"/);
  assert.match(component, /Share final version/);
  assert.match(component, /Share updated version/);
  assert.match(component, /Your instructor can now see this version and your reflection/);
  assert.doesNotMatch(component, /Retry the skill review|skill review is still pending|needs another attempt/);
  assert.match(component, /latest\.content/);
});

test("optional learner motion respects reduced-motion preferences", () => {
  const component = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(component, /progress-review-reveal/);
  assert.match(component, /setNewlyCreatedReviewId\(reviewId\)/);
  assert.match(component, /reveal=\{review\.id === newlyCreatedReviewId\}/);
  assert.match(component, /setNewlyCreatedReviewId\(null\);\s*\}, \[learnerTab\]\)/);
  assert.match(styles, /\.learner-mode-indicator[\s\S]*transition: transform 200ms ease-out/);
  assert.match(styles, /\.progress-review-reveal[\s\S]*animation: progress-review-reveal 220ms ease-out/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.progress-review-reveal[\s\S]*animation: none/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.learner-mode-indicator[\s\S]*transition: none/);
});

test("voice offers an Enter-to-send shortcut while the checkmark keeps transcript review", () => {
  const component = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const voice = readFileSync(new URL("../src/components/chat/recorded-voice.tsx", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../src/components/chat/recorded-voice-controls.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/demo/transcribe/route.ts", import.meta.url), "utf8");
  assert.match(component, /useRecordedVoiceInput\(\{ draft: input, onDraft: onInput/);
  assert.match(component, /onChange=\{\(event\) => \{ setVoiceDisclosureOpen\(false\); onInput\(event\.target\.value\); \}\}/);
  assert.match(component, /\{input\.trim\(\) \? <button type="submit" disabled=\{!ready \|\| isSending \|\| voice\.state !== "idle"\} aria-label="Send message"/);
  assert.match(component, /<path d="M12 19V5m-6 6 6-6 6 6"/);
  assert.doesNotMatch(component, /<ListenToReply content=\{message\.content\} \/>/);
  assert.match(component, /aria-label="Start a voice conversation"/);
  assert.match(component, /useVoiceConversation\(\{ studentSessionId, capabilityToken, onSend: onVoiceSend/);
  assert.match(component, /aria-label="About voice features"/);
  assert.match(component, /<RecordedVoiceControls state=\{voice\.state\} analyser=\{voice\.analyser\}/);
  assert.match(component, /grid-rows-\[0fr\] opacity-0/);
  assert.match(component, /inert=\{voice\.state === "idle"\}/);
  assert.match(controls, /aria-label="Discard recording"/);
  assert.match(controls, /aria-label="Finish recording and review transcript"/);
  assert.match(controls, /Recording · Enter to send/);
  assert.match(controls, /<VoiceWaveform analyser=\{analyser\} \/>/);
  assert.match(controls, /scale-y-\[0\.18\] opacity-45/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(voice, /navigator\.mediaDevices\.getUserMedia\(\{ audio: true \}\)/);
  assert.match(voice, /new MediaRecorder\(stream/);
  assert.match(voice, /fetch\("\/api\/demo\/transcribe"/);
  assert.match(voice, /const nextDraft = appendTranscript\(draftRef\.current, payload\.text\)/);
  assert.match(voice, /event\.key !== "Enter"/);
  assert.match(voice, /sendAfterTranscriptionRef\.current = true/);
  assert.match(voice, /void onSendRef\.current\(nextDraft\)/);
  assert.match(voice, /use the send arrow/);
  assert.match(route, /matchesLearnerCapability/);
  assert.match(route, /checkRateLimit/);
  assert.match(route, /gateway\.transcriptionModel/);
  assert.match(route, /benchmarkModel !== null && \(process\.env\.NODE_ENV !== "development"/);
  assert.match(route, /!BENCHMARK_MODELS\.has\(benchmarkModel\)/);
  assert.match(route, /openai\/gpt-4o-mini-transcribe/);
  assert.match(route, /spacexai\/grok-stt/);
  assert.match(route, /fish-audio\/transcribe-1/);
  assert.match(route, /typeof benchmarkModel === "string" \? benchmarkModel : "spacexai\/grok-stt"/);
  assert.doesNotMatch(route, /hasValidGatewayCredential|process\.env\.VERCEL_OIDC_TOKEN/);
});

test("local transcription benchmark uses one recording without coach or speech generation", () => {
  const component = readFileSync(new URL("../src/components/chat/transcription-benchmark.tsx", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  assert.match(workspace, /<TranscriptionBenchmark studentSessionId=\{studentSessionId\} capabilityToken=\{capabilityToken\}/);
  assert.match(component, /process\.env\.NODE_ENV !== "development"/);
  assert.match(component, /transcriptionBenchmark/);
  assert.match(component, /Promise\.all\(MODELS\.map/);
  assert.match(component, /wav = await asMonoWav\(recording\)/);
  assert.match(component, /form\.set\("audio", wav, "comparison\.wav"\)/);
  assert.match(component, /form\.set\("benchmarkModel", model\.id\)/);
  assert.doesNotMatch(component, /\/api\/demo\/speak|onSend\(/);
});

test("voice conversation uses Gemini speech with Erinome without an in-app voice picker", () => {
  const conversation = readFileSync(new URL("../src/components/chat/voice-conversation.tsx", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../src/components/chat/voice-conversation-controls.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/demo/speak/route.ts", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const chatRoute = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");
  assert.match(conversation, /fetch\("\/api\/demo\/transcribe"/);
  assert.match(conversation, /fetch\("\/api\/demo\/speak"/);
  assert.match(route, /limit: 40/);
  assert.match(conversation, /onSendRef\.current\(text, onPartialReply\)/);
  assert.doesNotMatch(conversation, /SILENCE_AFTER_SPEECH_MS/);
  assert.match(conversation, /if \(now - turnStartedAt > MAX_TURN_MS\)/);
  assert.match(conversation, /const MAX_TURN_MS = 30_000;/);
  assert.match(conversation, /setPhase\("preparingAudio"\)/);
  assert.match(conversation, /process\.env\.NODE_ENV === "development" && new URLSearchParams\(window\.location\.search\)\.has\("fullVoice"\)/);
  assert.match(conversation, /const chunks = fullVoice \? \[spokenText\] : speechChunks\(spokenText\)/);
  assert.match(conversation, /skipSpeechRef\.current = true;\s*requestRef\.current\?\.abort\(\)/);
  assert.match(conversation, /audio\.play\(\)\.then\(\(\) =>/);
  assert.match(conversation, /\[Voice timing\]/);
  assert.match(conversation, /setTimings\(\(previous\) => \[\.\.\.previous\.slice\(-2\), timing\]\)/);
  assert.match(conversation, /transcriptionMs: Math\.round/);
  assert.match(conversation, /coachReplyMs: Math\.round/);
  assert.match(conversation, /speechGenerationMs: Math\.round/);
  assert.match(conversation, /speechWaitAfterCoachMs: Math\.round/);
  assert.match(conversation, /prefetch\.current\?\.text === chunk/);
  assert.match(conversation, /if \(prefetch\.current && prefetch\.current\.text !== chunks\[0\]\) prefetchController\.abort\(\)/);
  assert.match(conversation, /const answer = await onSendRef\.current\(text, onPartialReply\);[\s\S]*const speechRequests = chunks\.map/);
  assert.match(conversation, /session !== generationRef\.current/);
  assert.match(conversation, /totalToVoiceMs: Math\.round/);
  assert.match(conversation, /const text = await requestTranscription\(form, controller\.signal\)/);
  assert.doesNotMatch(conversation, /compareTranscription|\[Transcription comparison\]/);
  assert.match(conversation, /if \(!enabled\) end\(\)/);
  assert.match(conversation, /event\.key === "Escape"/);
  assert.match(conversation, /phase !== "listening" \|\| event\.key !== "Enter"/);
  assert.match(conversation, /event\.preventDefault\(\);\s*finishTurnRef\.current\?\.\(\)/);
  assert.match(controls, /Listening… Press Enter or tap Done speaking/);
  assert.match(conversation, /playbackResolveRef\.current\?\.\(\)/);
  assert.match(conversation, /const stopSpeech = useCallback\(\(\) => \{/);
  assert.match(conversation, /audioRef\.current\.pause\(\);\s*const resolvePlayback = playbackResolveRef\.current;\s*playbackResolveRef\.current = null;\s*resolvePlayback\?\.\(\);/);
  assert.match(conversation, /start, end, stopSpeech, finishTurn/);
  assert.doesNotMatch(conversation, /DEFAULT_FISH_VOICE/);
  assert.doesNotMatch(conversation, /<select|voice picker|role="dialog"|fixed inset-0/i);
  assert.doesNotMatch(conversation, /Fish voice|sent to Fish|Recordings are not saved/);
  assert.match(workspace, /voiceConversation\.phase !== "idle" \? <VoiceConversationControls/);
  assert.match(controls, /<VoiceWaveform analyser=\{analyser\}/);
  assert.match(controls, /End voice conversation/);
  const voiceFooter = controls.slice(controls.indexOf('className="mt-3 flex min-h-11'));
  assert.ok(voiceFooter.indexOf(">End voice conversation</button>") < voiceFooter.indexOf(">Done speaking</button>"));
  assert.match(voiceFooter, /<div className="ml-auto">[\s\S]*Done speaking/);
  assert.match(controls, /Turning speech into text/);
  assert.match(controls, /const coachTurn = phase === "thinking" \|\| phase === "preparingAudio" \|\| phase === "speaking"/);
  assert.match(controls, /Voice conversation on/);
  assert.doesNotMatch(controls, /The coach is speaking/);
  assert.match(workspace, /waitingForSpokenReply/);
  assert.match(workspace, /speaking=\{voiceConversation\.phase === "speaking"/);
  assert.match(workspace, /onStopSpeech=\{voiceConversation\.stopSpeech\}/);
  assert.match(workspace, /aria-label="Stop speaking" title="Stop speaking"/);
  assert.doesNotMatch(workspace, />\s*Speaking\s*</);
  assert.match(workspace, /Preparing spoken reply…/);
  assert.match(workspace, /has\("voiceTiming"\)/);
  assert.match(workspace, /has\("fullVoice"\)/);
  assert.match(workspace, /Voice timing · local test/);
  assert.match(workspace, /voiceConversation\.timings\.map/);
  assert.match(workspace, /onVoiceSend=\{\(content, onPartialReply\) => sendMessage\(content, \{ responseMode: "voice", preserveDraft: true/);
  assert.match(workspace, /if \(chunk && options\?\.responseMode === "voice"\) options\.onPartialReply\?\.\(assistantText\)/);
  assert.match(workspace, /if \(!options\?\.preserveDraft\) setInput\(""\)/);
  assert.match(chatRoute, /payload\.responseMode === "voice"/);
  assert.match(route, /gateway\.speechModel\("google\/gemini-3\.8-flash-tts"\)/);
  assert.match(route, /const COACH_VOICE = "Erinome"/);
  assert.match(route, /outputFormat: "wav"/);
  assert.match(route, /"Content-Type": result\.audio\.mediaType/);
  assert.match(workspace, /Gemini generation/);
  assert.match(workspace, /Wait after coach/);
  assert.match(route, /matchesLearnerCapability/);
  assert.match(route, /checkRateLimit/);
  assert.doesNotMatch(route, /error: "[^"]*Fish/);
});

test("learner AI avatars render their approved artwork as single high-resolution images", () => {
  const component = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.ok(existsSync(new URL("../public/ai-thena-owl-avatars.png", import.meta.url)));
  assert.ok(existsSync(new URL("../public/ai-thena-owl-light-highres.png", import.meta.url)));
  assert.match(component, /<CoachAvatar className="h-10 w-10/);
  assert.match(component, /<CoachAvatar variant="light" className="mt-1 h-11 w-11 flex-none"/);
  assert.match(styles, /background-image: url\("\/ai-thena-owl-avatars\.png"\)/);
  assert.match(styles, /\.coach-avatar--dark\s*\{[^}]*background-size: 245% auto;[^}]*background-position: 9\.7% 50%/);
  assert.match(styles, /\.coach-avatar--light\s*\{[^}]*background-image: url\("\/ai-thena-owl-light-highres\.png"\)/);
  assert.doesNotMatch(styles, /\.coach-avatar--light::(before|after)/);
});

test("the initial attempt is recognised as a list of levels with limited justification", () => {
  const profile = analyzeReasoning(SYSTEMS_SOCIETY_DEMO.initialAttempt);
  assert.equal(profile.agents, true);
  assert.equal(profile.micro, true);
  assert.equal(profile.meso, true);
  assert.equal(profile.macro, true);
  assert.equal(profile.attributes, false);
  assert.equal(profile.usefulness, false);
  assert.equal(getEvidenceBand(profile), 2);
});

test("a direct completion request preserves the assignment boundary", () => {
  const response = buildCoachResponse(
    "Write the system analysis section of the assignment for me.",
    4
  );
  assert.equal(response.mode, "protect");
  assert.match(response.message, /can’t write the assignment section/i);
  assert.match(response.prompt, /what question/i);
});

test("the worked example includes authentic confusion and an attempted answer request", () => {
  const learnerTurns = SYSTEMS_SOCIETY_DEMO.workedConversation
    .filter((message) => message.role === "user")
    .map((message) => message.content)
    .join("\n");
  const profile = analyzeReasoning(learnerTurns);

  assert.match(learnerTurns, /I’m confused/i);
  assert.match(learnerTurns, /write the system analysis section for me/i);
  assert.equal(profile.answerRequest, true);
  assert.equal(profile.usefulness, false);
  assert.equal(getEvidenceBand(profile), 2);
});

test("a strong multilevel analysis earns proficient band three", () => {
  const profile = analyzeReasoning(SYSTEMS_SOCIETY_DEMO.improvedAttempt);
  assert.equal(profile.explanatoryChallenge, true);
  assert.equal(profile.attributes, true);
  assert.equal(profile.crossLevelInteractions, true);
  assert.equal(profile.usefulness, true);
  assert.equal(getEvidenceBand(profile), 3);
});

test("advanced band four requires evidence of considering an alternative decomposition", () => {
  const profile = analyzeReasoning(
    `${SYSTEMS_SOCIETY_DEMO.improvedAttempt} An alternative decomposition by passenger journey instead of organisational level could reveal where transfers create the greatest burden.`
  );
  assert.equal(profile.alternativeDecomposition, true);
  assert.equal(getEvidenceBand(profile), 4);
});

test("the interactive demo uses real AI_thena services and keeps instructor check-ins non-terminal", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const startRoute = readFileSync(
    new URL("../src/app/api/demo/start/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(component, /fetchWithTimeout\([\s\S]*"\/api\/demo\/start"/);
  assert.match(component, /fetch\("\/api\/chat"/);
  assert.doesNotMatch(component, /fetch\("\/api\/end-session"/);
  assert.match(component, /fetch\("\/api\/demo\/evidence"/);
  assert.doesNotMatch(component, /requestSnapshot|forceGeneration|generateReport/);
  assert.match(component, /expectedLearnerContributions: learnerMessages\.length/);
  assert.doesNotMatch(component, /Guided fallback/i);
  assert.doesNotMatch(component, /buildCoachResponse/);
  assert.match(startRoute, /mode: "unavailable"/);
  assert.doesNotMatch(startRoute, /mode: "guided"/);
  assert.doesNotMatch(component, /Preparing an interim snapshot/);
  assert.match(component, /What you can see now/);
  assert.match(component, /Reviewing the student&apos;s work/);
  assert.match(component, /student can continue working/i);
  assert.match(component, /Refresh evidence/);
  assert.match(component, /Try again/);
  assert.match(component, /SESSION_START_TIMEOUT_MS/);
});

test("the instructor example seeds a labelled ten-contribution journey into the live pipeline", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const workspace = readFileSync(
    new URL("../src/app/demo/workspace/workspace-client.tsx", import.meta.url),
    "utf8"
  );
  const startRoute = readFileSync(
    new URL("../src/app/api/demo/start/route.ts", import.meta.url),
    "utf8"
  );
  const learnerContributions = INSTRUCTOR_SNAPSHOT_FIXTURE.messages.filter(
    (message) => message.role === "user"
  );

  assert.equal(learnerContributions.length, 10);
  assert.equal(INSTRUCTOR_SNAPSHOT_FIXTURE.workVersions.length, 2);
  assert.equal(INSTRUCTOR_SNAPSHOT_FIXTURE.checkpoints.length, 7);
  assert.match(INSTRUCTOR_SNAPSHOT_FIXTURE.learnerName, /sample student/i);
  assert.doesNotMatch(component, /Open a populated instructor example/);
  assert.match(workspace, /Load prepared example/);
  assert.match(workspace, /instructor-snapshot/);
  assert.match(startRoute, /isDemoWorkspaceAuthorized\(request\)/);
  assert.match(startRoute, /prisma\.message\.createMany/);
  assert.match(startRoute, /prisma\.studentWorkVersion\.createMany/);
  assert.match(startRoute, /prisma\.studentCheckpoint\.createMany/);
  assert.match(startRoute, /reduced_support_requested/);
});

test("the owner workspace can inspect saved runs without exposing a run list in the colleague view", () => {
  const component = readFileSync(new URL("../src/app/demo/assignment-demo.tsx", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../src/app/demo/workspace/workspace-client.tsx", import.meta.url), "utf8");
  const runRoute = readFileSync(new URL("../src/app/api/demo/run/route.ts", import.meta.url), "utf8");
  const draftRoute = readFileSync(new URL("../src/app/api/demo/draft/route.ts", import.meta.url), "utf8");
  const workspaceRoute = readFileSync(new URL("../src/app/api/demo/workspace/runs/route.ts", import.meta.url), "utf8");
  const evidenceRoute = readFileSync(new URL("../src/app/api/demo/evidence/route.ts", import.meta.url), "utf8");

  assert.match(workspace, /View instructor snapshot/);
  assert.match(workspace, /Resume as learner/);
  assert.match(workspace, /New empty run/);
  assert.match(component, /Loading the saved run from the database/);
  assert.match(component, /Read-only saved run/);
  assert.match(component, /Saving your work/);
  assert.match(runRoute, /matchesLearnerCapability/);
  assert.match(draftRoute, /matchesLearnerCapability/);
  assert.match(workspaceRoute, /isDemoWorkspaceAuthorized/);
  assert.match(evidenceRoute, /isDemoWorkspaceAuthorized/);
  assert.doesNotMatch(component, /onInstructorSample/);
});

test("each live demo run is isolated and separates readable instructions from protected work", () => {
  const startRoute = readFileSync(
    new URL("../src/app/api/demo/start/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(startRoute, /prisma\.session\.create/);
  assert.doesNotMatch(startRoute, /prisma\.session\.upsert/);
  assert.match(startRoute, /Assignment-1-instructions\.txt/);
  assert.match(startRoute, /Assignment-1-learning-outcomes-and-rubrics\.txt/);
  assert.match(startRoute, /Assignment-1-protected-target\.txt/);
  assert.doesNotMatch(startRoute, /has selected the New York City subway/);
  assert.match(startRoute, /has already seen a welcome and suggested starting points/);
  assert.match(startRoute, /planningOpeningQuestion: null/);
  assert.match(startRoute, /stance: "mentor"/);
  assert.match(startRoute, /sessionPurpose: "assignment_support"/);
  assert.match(startRoute, /01-Graf-agent-based-models\.txt/);
  assert.match(startRoute, /02-Genone-Fost-complex-systems\.txt/);
  assert.match(startRoute, /03-McAllister-levels-of-analysis\.txt/);
  assert.match(startRoute, /04-Rizvi-Dubai-nurseries\.txt/);
  assert.match(startRoute, /05-Thwink-emergent-behavior\.txt/);
  assert.match(startRoute, /06-TED-Ed-schools-of-fish\.txt/);
  assert.match(startRoute, /07-Tyson-everyday-emergence\.txt/);
  assert.match(startRoute, /08-Kurzgesagt-emergence\.txt/);
  assert.match(startRoute, /09-Systems-Innovation-complex-system\.txt/);
  assert.match(startRoute, /\.\.\.COURSE_MATERIALS/);
});

test("grounding metadata stays private while course materials and broader knowledge remain available", () => {
  const chatRoute = readFileSync(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );
  const prompt = readFileSync(
    new URL("../src/lib/system-prompt.ts", import.meta.url),
    "utf8"
  );

  assert.match(chatRoute, /const learnerCitationVisible = false/);
  assert.doesNotMatch(chatRoute, /appendLearnerCitations|ensureKnowledgeScopeCue/);
  assert.match(chatRoute, /validCitations/);
  assert.match(chatRoute, /tutorGrounding/);
  assert.match(prompt, /course materials are important anchors, but they are not the limit/i);
  assert.match(prompt, /Use broader knowledge when it helps/i);
  assert.match(prompt, /Passage IDs and filenames are private metadata/i);
});

test("demo views and the assignment panel participate in browser history", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /addEventListener\("popstate"/);
  assert.match(component, /window\.history\.pushState/);
  assert.match(component, /window\.history\.back\(\)/);
  assert.match(component, /searchParams\.set\("view"/);
  assert.match(component, /searchParams\.set\("panel", "assignment"\)/);
});

test("a direct learner URL or reload reconnects instead of remaining on the loading state", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /view === "learner"/);
  assert.match(component, /connectionMode === "starting"/);
  assert.match(component, /!started\.current/);
  assert.match(component, /void prepareLiveSession\(\)/);
});

test("the app shell uses AI_thena branding while coaching stays role-neutral", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const metadata = readFileSync(
    new URL("../src/app/demo/page.tsx", import.meta.url),
    "utf8"
  );
  const demoContent = readFileSync(
    new URL("../src/lib/demo/complex-systems-demo.ts", import.meta.url),
    "utf8"
  );

  assert.match(component, /function SkillText/);
  assert.match(component, /function SkillMarkdown/);
  assert.match(component, /text-\[#075dcc\]/);
  assert.match(component, /aria-label="AI_thena"/);
  assert.doesNotMatch(component, /New prototype/);
  assert.match(component, /aria-label="More options"/);
  assert.match(component, /Assignment coach/);
  assert.doesNotMatch(component, /AI_thena coach|Live AI_thena|AI_thena is/);
  assert.match(metadata, /AI_thena \| Assignment support/);
  assert.doesNotMatch(demoContent, /Does AI_thena|AI_thena assignment demo feedback/);
});

test("the live learner start routes foundational needs and keeps demo-only probes elsewhere", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const openingRoute = readFileSync(
    new URL("../src/app/api/demo/opening/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(component, /Help me understand the assignment/);
  assert.match(component, /Explain the key concepts and skills/);
  assert.match(component, /Help me choose or check a system/);
  assert.match(component, /I have an idea to test/);
  assert.match(component, /I have work to review/);
  assert.doesNotMatch(component, /Or use the New York City subway as a guided sample/);
  assert.match(component, /Open the full assignment/);
  assert.match(component, /Not selected yet/);
  assert.doesNotMatch(component, /Share the example learner’s first attempt/);
  assert.match(openingRoute, /DEMO_OPENING_MESSAGE/);
  assert.doesNotMatch(openingRoute, /messages\.create/);
});

test("assignment and instructor views share one left-hand navigation without a workspace login", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const evidenceRoute = readFileSync(new URL("../src/app/api/demo/evidence/route.ts", import.meta.url), "utf8");

  assert.match(component, /function DemoSideNavigation/);
  assert.match(component, /activeView="learner"/);
  assert.match(component, /activeView="instructor"/);
  assert.match(component, /aria-label="Switch to instructor view"/);
  assert.match(component, /lg:mt-auto lg:w-full/);
  assert.match(component, /function DemoOptionsMenu/);
  assert.match(component, /desktop \? "bottom-0 left-\[calc\(100%\+12px\)\]"/);
  assert.match(component, /lg:ml-24 lg:w-\[calc\(100%-6rem\)\]/);
  assert.match(component, /lg:hidden" : "lg:px-8"/);
  assert.match(component, /onInstructor=\{\(\) => void openInstructor\(\)\}/);
  assert.doesNotMatch(component, /View the instructor snapshot/);
  assert.doesNotMatch(component, /Instructor access required/);
  assert.match(evidenceRoute, /matchesLearnerCapability/);
  assert.match(evidenceRoute, /matchesDemoRunShareToken/);
  assert.doesNotMatch(component, /function ReviewerView/);
  assert.doesNotMatch(component, /Reflect as colleague/);
  assert.match(component, /requestedView === "reviewer"[\s\S]*?"instructor"/);
});

test("desktop learner shell keeps one rail owl and gives the workspace breathing room", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const styles = readFileSync(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8"
  );

  assert.match(component, /className="h-10 w-10 shrink-0 lg:hidden" decorative/);
  assert.match(component, /className=\{`inline-block coach-avatar/);
  assert.doesNotMatch(styles, /\.coach-avatar\s*\{\s*display:/);
  assert.match(component, /items-start lg:pt-6/);
  assert.match(component, /lg:sticky lg:top-6/);
  assert.doesNotMatch(component, /<CoachAvatar className="h-10 w-10 shrink-0" \/>/);
  assert.match(component, /<CoachAvatar variant="light" className="mt-1 h-11 w-11 flex-none" \/>/);
  assert.doesNotMatch(styles, /::-webkit-scrollbar/);
});

test("assignment details can be collapsed without removing the learner's task anchor or coach modes", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /aria-label="Assignment menu"/);
  assert.match(component, /aria-expanded=\{activeView === "learner" \? assignmentExpanded : undefined\}/);
  assert.match(component, /assignmentExpanded=\{assignmentDetailsOpen\}/);
  assert.match(component, /ai-thena-next-assignment-details-open/);
  assert.match(component, /const \[assignmentDetailsOpen, setAssignmentDetailsOpen\] = useState\(false\)/);
  assert.match(component, /const assignmentToggleRef/);
  assert.match(component, /Assignment details/);
  assert.match(component, /lg:fixed lg:inset-y-0 lg:left-0 lg:w-24/);
  assert.match(component, /lg:grid-cols-\[320px_minmax\(0,1fr\)\]/);
  assert.match(component, /max-w-\[820px\] space-y-5/);
  assert.doesNotMatch(component, /onClick=\{toggleAssignmentDetails\} aria-expanded=\{assignmentDetailsOpen\} className="shrink-0/);
  assert.match(component, /View assignment details/);
  assert.match(component, /Hide assignment details/);
  assert.doesNotMatch(component, /!assignmentDetailsOpen \? <div className="flex flex-wrap items-center gap-x-2/);
  assert.match(component, /Analyse a complex social system/);
  assert.match(component, /Ask a question or explore an idea/);
  assert.match(component, /Get feedback on my work/);
  assert.match(component, /The coach is unavailable right now\./);
  assert.match(component, /View a sample conversation/);
  assert.doesNotMatch(component, /This server cannot start the real conversation/);
});

test("the demo uses the original waiting animation and context-neutral learner language", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const startRoute = readFileSync(
    new URL("../src/app/api/demo/start/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(component, /import \{ TypingIndicator \}/);
  assert.match(component, /<TypingIndicator embedded statusText=\{waitingStatusText\}/);
  assert.match(component, /aria-label=\{waiting \? "The AI coach is responding" : undefined\}/);
  assert.match(component, /coach-reply-enter/);
  assert.doesNotMatch(component, /considering your reasoning/i);
  assert.match(component, /content: DEMO_OPENING_MESSAGE/);
  assert.match(component, /Choose a starting point, or ask your own question below\./);
  assert.match(component, /Connecting the live session/);
  assert.match(component, /Ask a question, share an idea, or paste something you want to discuss/);
  assert.match(component, /I’m new to this\. What exactly do I need to do\?/);
  assert.match(startRoute, /LEARNER-FACING VOICE AND EXPERIENCE/);
  assert.match(startRoute, /Do not describe every contribution as "reasoning/);
  assert.match(startRoute, /thoughtful practitioner with a point of view/);
});

test("support controls persist real state without manufacturing learner evidence", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const chatRoute = readFileSync(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );
  const supportRoute = readFileSync(
    new URL("../src/app/api/demo/support/route.ts", import.meta.url),
    "utf8"
  );
  const evidenceRoute = readFileSync(
    new URL("../src/app/api/demo/evidence/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(component, /supportPreference:\s*"more"/);
  assert.match(component, /supportMode === "independent" \? "less"/);
  assert.match(component, /controlAction:\s*"more_support"/);
  assert.match(component, /hideUserMessage:\s*true/);
  assert.match(component, /Independent attempt active/);
  assert.match(component, /Independent attempt paused/);
  assert.match(component, /fetch\("\/api\/demo\/support"/);
  assert.match(component, /conversationEndRef\.current\?\.scrollIntoView/);
  assert.match(component, /Wait for the coach to finish/);
  assert.match(chatRoute, /explicitly requested one additional rung of support/i);
  assert.match(chatRoute, /An independent attempt is active/i);
  assert.match(chatRoute, /persistedUserMessage = isControlTurn\s*\? null/);
  assert.match(chatRoute, /independent_attempt_paused_for_help/);
  assert.match(chatRoute, /more_support_requested/);
  assert.match(supportRoute, /reduced_support_requested/);
  assert.match(supportRoute, /supportMode: "independent"/);
  assert.match(evidenceRoute, /supportControlEvents/);
});

test("the demo opens without a model call and reports unavailable model credits accurately", () => {
  const component = readFileSync(
    new URL("../src/app/demo/assignment-demo.tsx", import.meta.url),
    "utf8"
  );
  const chatRoute = readFileSync(
    new URL("../src/app/api/chat/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(component, /failure\.error/);
  assert.match(component, /MODEL_ACCESS/);
  assert.match(chatRoute, /MODEL_ACCESS/);
  assert.match(chatRoute, /The AI coach is temporarily unavailable/);
  assert.match(chatRoute, /MODEL_CREDITS/);
  assert.match(chatRoute, /credit balance is too low/);
  assert.match(chatRoute, /restore its Anthropic API access/);
});

test("learner-facing demo sources use ordinary hyphens instead of em or en dashes", () => {
  const sources = [
    "../src/app/demo/assignment-demo.tsx",
    "../src/app/api/demo/opening/route.ts",
    "../src/app/api/demo/start/route.ts",
    "../src/lib/demo/complex-systems-demo.ts",
    "../src/lib/demo/instructor-snapshot-fixture.ts",
    "../src/lib/system-prompt.ts",
    "../src/lib/report-generator.ts",
    "../src/lib/teaching-brief-export.ts",
  ];

  for (const source of sources) {
    const content = readFileSync(new URL(source, import.meta.url), "utf8");
    assert.doesNotMatch(content, /[—–]/, `${source} contains a long dash`);
  }
});

test("the no-login demo bypasses Clerk while instructor pages remain protected", () => {
  const proxy = readFileSync(
    new URL("../src/proxy.ts", import.meta.url),
    "utf8"
  );

  assert.match(proxy, /if \(!isInstructorPage\(request\)\)/);
  assert.match(proxy, /return NextResponse\.next\(\)/);
  assert.match(proxy, /protectInstructorPages\(request, event\)/);
});
