import { after, NextResponse } from "next/server";
import { gateway } from "@ai-sdk/gateway";
import { streamText } from "ai7";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { getAnthropic } from "@/lib/anthropic";
import { MODEL_PRIMARY, selectTutorModel } from "@/lib/models";
import {
  buildContextInstruction,
  buildSystemPromptSections,
  parsePrerequisiteMap,
  type SoftRevisitItem,
} from "@/lib/system-prompt";
import {
  containsConfidencePrompt,
  computeNextAttemptState,
  extractConfidenceRating,
  isSubstantiveResponse,
  parseTags,
} from "@/lib/attempt-tracker";
import {
  determineNextHintLadderRung,
  evaluateMastery,
} from "@/lib/mastery";
import { runDiagnostic } from "@/lib/diagnostic";
import { shouldRunDiagnostic } from "@/lib/diagnostic-policy";
import { ensureNormalizedEvidenceDefinitions } from "@/lib/evidence-definitions";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import {
  buildLearnerResponseSupportInstruction,
  countHelpRequests,
  isHelpRequest,
} from "@/lib/learner-experience";
import {
  GROUNDING_VERSIONS,
  parseKnowledgeScope,
  parseSourceIds,
  responseRequiresGrounding,
  retrieveRelevantPassages,
  sourceSetVersion,
  validateSourceIds,
} from "@/lib/source-grounding";
import { LearnerVisibleStream } from "@/lib/learner-visible-stream";
import {
  estimateAnthropicCostUsd,
  estimateOpenAiLunaCostUsd,
  recordModelUsage,
  type TokenUsage,
} from "@/lib/model-usage";
import {
  assessProtectedRequest,
  buildProtectedCoachingResponse,
} from "@/lib/assessment-protection";
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from "@/lib/rate-limit";
import {
  buildAssignmentOrientationResponse,
  isAssignmentReferenceRequest,
} from "@/lib/demo/assignment-orientation";
import { buildWorkDiscussionContext } from "@/lib/demo/student-work";

export const maxDuration = 60;
const VALID_CHECKPOINT_STATUSES = [
  "probing",
  "evidence_sufficient",
  "evidence_insufficient",
  "deferred",
] as const;
const METADATA_ONLY_RETRY_INSTRUCTION = `Your previous completion contained private metadata but no learner-facing response. Produce the complete learner-facing coaching response now. Write the explanation or feedback first, end with exactly one useful question, and only then append the required private tags. Do not mention this retry or the metadata.`;
const DEMO_TUTOR_SONNET = "anthropic/claude-sonnet-5.5";
const DEMO_TUTOR_LUNA = "openai/gpt-6-luna";

function hasCycle(mapValue: { concepts: Array<{ id: string; prerequisites: string[] }> }): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (conceptId: string): boolean => {
    if (visited.has(conceptId)) return false;
    if (visiting.has(conceptId)) return true;

    visiting.add(conceptId);
    const concept = mapValue.concepts.find((item) => item.id === conceptId);
    for (const prereqId of concept?.prerequisites ?? []) {
      if (visit(prereqId)) return true;
    }
    visiting.delete(conceptId);
    visited.add(conceptId);
    return false;
  };

  return mapValue.concepts.some((item) => visit(item.id));
}

export async function POST(req: Request) {
  try {
    await ensureDatabaseReady();

    const payload = (await req.json()) as {
      studentSessionId?: string;
      capabilityToken?: string;
      supportPreference?: "more" | "less";
      controlAction?: "more_support";
      workVersionId?: string;
      responseMode?: "voice";
      messages?: Array<{ role: "user" | "assistant"; content: string }>;
    };

    if (!payload.studentSessionId || !payload.messages || !Array.isArray(payload.messages)) {
      return NextResponse.json(
        { error: "Invalid request payload", code: "INVALID_REQUEST" },
        { status: 400 }
      );
    }

    const rateLimit = checkRateLimit(req, {
      scope: "learner-chat-session",
      identifier: payload.studentSessionId,
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    const studentSessionId = payload.studentSessionId;
    const incomingMessages = payload.messages;
    const isControlTurn = payload.controlAction === "more_support";
    const lastConversationMessage = incomingMessages[incomingMessages.length - 1];
    const lastUserMessage = isControlTurn
      ? {
          role: "user" as const,
          content:
            "The learner selected the interface control for one additional rung of support on the question you just asked. Provide that smaller scaffold now without completing the assignment.",
        }
      : lastConversationMessage;
    if (!lastUserMessage || lastUserMessage.role !== "user") {
      return NextResponse.json(
        { error: "Missing user message", code: "INVALID_REQUEST" },
        { status: 400 }
      );
    }

    const studentSession = await prisma.studentSession.findUnique({
      where: { id: studentSessionId },
      include: {
        session: {
          include: {
            readings: true,
            assessments: true,
          },
        },
      },
    });

    if (!studentSession) {
      return NextResponse.json(
        { error: "Session not found", code: "SESSION_NOT_FOUND" },
        { status: 404 }
      );
    }

    if (
      !matchesLearnerCapability(
        payload.capabilityToken,
        studentSession.accessTokenHash
      )
    ) {
      return NextResponse.json(
        { error: "Learner session authorization failed", code: "FORBIDDEN" },
        { status: 403 }
      );
    }

    const isColleagueDemo = studentSession.session.name.startsWith(
      "AI_thena colleague demo"
    );
    const discussionVersion = payload.workVersionId && !isControlTurn && isColleagueDemo &&
      payload.workVersionId.length <= 100
      ? await prisma.studentWorkVersion.findFirst({
          where: {
            id: payload.workVersionId,
            studentSessionId,
            reviewedAt: { not: null },
          },
        })
      : null;
    if (payload.workVersionId && !discussionVersion) {
      return NextResponse.json(
        { error: "That reviewed work version is not available in this session.", code: "INVALID_WORK_CONTEXT" },
        { status: 400 }
      );
    }

    if (studentSession.session.closesAt && new Date(studentSession.session.closesAt) < new Date()) {
      return NextResponse.json(
        { error: "Session closed", code: "SESSION_CLOSED" },
        { status: 403 }
      );
    }

    await ensureNormalizedEvidenceDefinitions(studentSession.session.id);
    const [checkpoints, normalizedOutcomes, studentCheckpoints, dbMessages] = await Promise.all([
      prisma.checkpoint.findMany({
        where: { sessionId: studentSession.session.id },
        include: { evidenceQuestion: true },
        orderBy: [{ orderIndex: "asc" }, { createdAt: "asc" }],
      }),
      prisma.learningOutcome.findMany({
        where: { sessionId: studentSession.session.id, active: true },
        orderBy: [{ orderIndex: "asc" }, { createdAt: "asc" }],
      }),
      prisma.studentCheckpoint.findMany({
        where: { studentSessionId },
      }),
      prisma.message.findMany({
        where: { studentSessionId },
        orderBy: { createdAt: "asc" },
      }),
    ]);

    const exchangeCount = dbMessages.filter((message) => message.role === "user").length;
    if (exchangeCount >= studentSession.session.maxExchanges) {
      return NextResponse.json(
        { error: "Exchange limit reached", code: "EXCHANGE_LIMIT" },
        { status: 403 }
      );
    }

    let currentTopicThread: string | null = null;
    let attemptCount = 0;
    for (const message of dbMessages) {
      if (message.role !== "assistant") continue;
      if (message.topicThread && message.topicThread !== currentTopicThread) {
        currentTopicThread = message.topicThread;
        attemptCount = 0;
      }
      if (message.isGenuineAttempt) {
        attemptCount += 1;
      }
    }

    const lastAssistantMessage = [...dbMessages].reverse().find((message) => message.role === "assistant");
    const previousQuestionType = lastAssistantMessage?.questionType ?? null;
    const confidencePromptWasAsked = containsConfidencePrompt(lastAssistantMessage?.content);
    const confidencePromptAlreadyAsked = dbMessages.some(
      (message) =>
        message.role === "assistant" && containsConfidencePrompt(message.content)
    );
    const confidenceRating = !isControlTurn && confidencePromptWasAsked
      ? extractConfidenceRating(lastUserMessage.content)
      : null;

    const prerequisiteMap = parsePrerequisiteMap(studentSession.session.prerequisiteMap);
    if (prerequisiteMap && hasCycle(prerequisiteMap)) {
      console.warn("Ignoring prerequisite map with cycle for session", studentSession.session.id);
    }

    const activePrerequisiteMap =
      prerequisiteMap && !hasCycle(prerequisiteMap) ? prerequisiteMap : null;

    const [unresolvedMisconceptions, topicMastery, unresolvedConfidenceProbe] =
      await Promise.all([
        currentTopicThread
          ? prisma.misconception.findMany({
              where: {
                studentSessionId,
                topicThread: currentTopicThread,
                resolved: false,
              },
              orderBy: { detectedAt: "asc" },
            })
          : Promise.resolve([]),
        currentTopicThread
          ? prisma.topicMastery.findUnique({
              where: {
                studentSessionId_topicThread: {
                  studentSessionId,
                  topicThread: currentTopicThread,
                },
              },
            })
          : Promise.resolve(null),
        prisma.confidenceCheck.findFirst({
          where: {
            studentSessionId,
            probeAsked: true,
            probeResult: null,
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

    const softRevisitQueue = JSON.parse(studentSession.softRevisitQueue || "[]") as SoftRevisitItem[];
    const revisitTriggerAt = Math.floor(studentSession.session.maxExchanges * 0.6);
    const activeSoftRevisit =
      exchangeCount >= revisitTriggerAt && softRevisitQueue.length > 0 ? softRevisitQueue[0] : null;

    const sourceDocuments = studentSession.session.readings.map((reading: any) => ({
      id: reading.id,
      filename: reading.filename,
      content: reading.content,
    }));
    const retrievedPassages = retrieveRelevantPassages(
      [
        currentTopicThread,
        lastUserMessage.content,
        studentSession.session.courseContext,
        studentSession.session.learningGoal,
        studentSession.session.learningOutcomes,
        ...checkpoints.map((checkpoint: any) => checkpoint.prompt),
      ]
        .filter(Boolean)
        .join("\n"),
      sourceDocuments
    );
    const priorityPassages = isAssignmentReferenceRequest(
      lastUserMessage.content
    )
      ? retrieveRelevantPassages(
          `${lastUserMessage.content}\nassignment instructions requirements learning outcomes rubric criteria`,
          sourceDocuments.filter((source) =>
            /assignment|learning-outcomes|rubrics/i.test(source.filename)
          ),
          6
        )
      : [];
    const sourcePassages = Array.from(
      new Map(
        [...priorityPassages, ...retrievedPassages].map((passage) => [
          passage.id,
          passage,
        ])
      ).values()
    ).slice(0, 8);
    const protectionDecision = assessProtectedRequest(
      lastUserMessage.content,
      studentSession.session.assessments,
      sourcePassages
    );

    const systemPrompt = buildSystemPromptSections(
      sourcePassages,
      studentSession.session.assessments.length > 0,
      {
        courseContext: studentSession.session.courseContext,
        learningGoal: studentSession.session.learningGoal,
        learningOutcomes: studentSession.session.learningOutcomes,
        stance: studentSession.session.stance,
        sessionPurpose: studentSession.session.sessionPurpose,
        planningOpeningQuestion: studentSession.session.planningOpeningQuestion,
        planningTaskInstructions: studentSession.session.planningTaskInstructions,
        planningIntendedOutput: studentSession.session.planningIntendedOutput,
      },
      checkpoints
    );

    const helpRequestCount = countHelpRequests([...dbMessages, lastUserMessage]);
    const effectiveHintRung = Math.max(
      studentSession.supportRung,
      topicMastery?.hintLadderRung ?? 0,
      Math.min(Math.max(helpRequestCount - 1, 0), 6)
    );
    const instruction = buildContextInstruction({
      lastTopicThread: currentTopicThread,
      currentAttemptCount: attemptCount,
      exchangeCount,
      maxExchanges: studentSession.session.maxExchanges,
      checkpoints,
      studentCheckpoints,
      previousQuestionType,
      unresolvedMisconceptions,
      confidenceRating,
      confidencePromptAlreadyAsked,
      activeSoftRevisit,
      hintLadderRung: effectiveHintRung,
      prerequisiteMap: activePrerequisiteMap,
      sessionPurpose: studentSession.session.sessionPurpose,
      planningTaskInstructions: studentSession.session.planningTaskInstructions,
      planningIntendedOutput: studentSession.session.planningIntendedOutput,
    });
    const learnerSupportInstruction = buildLearnerResponseSupportInstruction(
      lastUserMessage.content,
      helpRequestCount
    );
    const activeSupportPreference = isControlTurn
      ? "more"
      : studentSession.supportMode === "independent"
        ? "less"
        : payload.supportPreference;
    const learnerAskedForHelp =
      !isControlTurn && (isHelpRequest(lastUserMessage.content) || Boolean(discussionVersion));
    const explicitSupportInstruction =
      activeSupportPreference === "more"
        ? "[TUTOR_CONTEXT: The learner explicitly requested one additional rung of support. Make the current cognitive step smaller or provide the next hint in the existing ladder. Do not complete the assignment for them.]"
        : activeSupportPreference === "less" && learnerAskedForHelp
          ? "[TUTOR_CONTEXT: An independent attempt was active, but the learner has now asked for help. Pause the independent attempt, provide exactly one smaller cue or sub-question, and return to adaptive support. Do not complete the assignment for them.]"
        : activeSupportPreference === "less"
          ? "[TUTOR_CONTEXT: An independent attempt is active. Evaluate the learner's attempt without supplying examples, candidate answers, decomposition categories, leading clues, or a new hint. Give concise feedback and ask one question that preserves learner ownership.]"
          : "";

    let currentConfidenceCheckId: string | null = null;
    if (confidenceRating) {
      const confidenceCheck = await prisma.confidenceCheck.create({
        data: {
          studentSessionId: payload.studentSessionId,
          topicThread: currentTopicThread || "general",
          rating: confidenceRating,
          probeAsked: confidenceRating !== "somewhat_confident",
        },
      });
      currentConfidenceCheckId = confidenceCheck.id;
    }

    const persistedUserMessage = isControlTurn
      ? null
      : await prisma.message.create({
          data: {
            studentSessionId,
            role: "user",
            content: lastUserMessage.content,
            topicThread: currentTopicThread,
            workVersionId: discussionVersion?.id ?? null,
          },
        });

    if (!isControlTurn && protectionDecision.protected) {
      const protectedResponse = buildProtectedCoachingResponse();
      const persistedAssistantMessage = await prisma.message.create({
        data: {
          studentSessionId,
          role: "assistant",
          content: protectedResponse,
          topicThread: currentTopicThread,
          mode: "socratic",
          questionType: "explain",
          feedbackType: "redirection",
          tutorGrounding: {
            create: {
              studentSessionId,
              status: "protected_coaching",
              sourceSetVersion: sourceSetVersion(sourceDocuments),
              retrievalVersion: GROUNDING_VERSIONS.retrieval,
              promptVersion: GROUNDING_VERSIONS.prompt,
              parserVersion: GROUNDING_VERSIONS.parser,
              learnerCitationVisible: false,
              unsupportedReason: null,
            },
          },
        },
      });

      await prisma.protectedAssessmentAudit.create({
        data: {
          sessionId: studentSession.session.id,
          studentSessionId,
          messageId: persistedAssistantMessage.id,
          assessmentIds: JSON.stringify(protectionDecision.assessmentIds),
          triggerType: protectionDecision.triggerType,
          action: "coaching_without_disclosure",
          sourceConflict: protectionDecision.sourceConflict,
          detail: protectionDecision.rationale,
          policyVersion: GROUNDING_VERSIONS.protection,
        },
      });

      return new Response(protectedResponse, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          ...rateLimit.headers,
        },
      });
    }

    const assignmentOrientation = isColleagueDemo && !isControlTurn && !discussionVersion
      ? buildAssignmentOrientationResponse(lastUserMessage.content, payload.responseMode === "voice")
      : null;

    if (assignmentOrientation) {
      const orientationCheckpoint = checkpoints[0];
      const existingOrientationCheckpoint = orientationCheckpoint
        ? studentCheckpoints.find(
            (item) => item.checkpointId === orientationCheckpoint.id
          )
        : null;

      await prisma.message.create({
        data: {
          studentSessionId,
          role: "assistant",
          content: assignmentOrientation.content,
          topicThread: assignmentOrientation.topicThread,
          mode: "comprehension",
          questionType: "explain",
          feedbackType: "extension",
          tutorGrounding: {
            create: {
              studentSessionId,
              status: "configuration_grounded",
              sourceSetVersion: sourceSetVersion(sourceDocuments),
              retrievalVersion: GROUNDING_VERSIONS.retrieval,
              promptVersion: GROUNDING_VERSIONS.prompt,
              parserVersion: GROUNDING_VERSIONS.parser,
              learnerCitationVisible: false,
              unsupportedReason: null,
            },
          },
        },
      });

      if (orientationCheckpoint) {
        if (existingOrientationCheckpoint) {
          await prisma.studentCheckpoint.update({
            where: { id: existingOrientationCheckpoint.id },
            data: {
              status:
                existingOrientationCheckpoint.status === "unseen"
                  ? "probing"
                  : existingOrientationCheckpoint.status,
              turnsSpent: existingOrientationCheckpoint.turnsSpent + 1,
            },
          });
        } else {
          await prisma.studentCheckpoint.create({
            data: {
              studentSessionId,
              checkpointId: orientationCheckpoint.id,
              status: "probing",
              turnsSpent: 1,
            },
          });
        }
      }

      return new Response(assignmentOrientation.content, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-AI-Response-Mode": "assignment-configuration",
          ...rateLimit.headers,
        },
      });
    }

    const contextualizedControlMessage = `${instruction}${learnerSupportInstruction ? `\n${learnerSupportInstruction}` : ""}${explicitSupportInstruction ? `\n${explicitSupportInstruction}` : ""}\n\nInterface control event: ${lastUserMessage.content}`;
    const workDiscussionInstruction = discussionVersion
      ? buildWorkDiscussionContext(discussionVersion)
      : "";
    const voiceInstruction = payload.responseMode === "voice"
      ? "[TUTOR_CONTEXT: This is a spoken conversation. Reply in natural, concise speech, usually two to four short sentences and one useful question. Avoid lists, headings, and markdown. Preserve the assignment boundary, source-grounding requirements, essential caveats, and the learner's ownership of the work. Give one next step rather than reading the whole assignment aloud.]"
      : "";
    const anthropicMessages = incomingMessages.map((message, index) => {
      if (index === incomingMessages.length - 1 && message.role === "user") {
        return {
          role: message.role,
          content: `${instruction}${learnerSupportInstruction ? `\n${learnerSupportInstruction}` : ""}${explicitSupportInstruction ? `\n${explicitSupportInstruction}` : ""}${workDiscussionInstruction ? `\n${workDiscussionInstruction}` : ""}${voiceInstruction ? `\n${voiceInstruction}` : ""}\n\nUser Message: ${message.content}`,
        };
      }

      return { role: message.role, content: message.content };
    });
    if (isControlTurn) {
      anthropicMessages.push({
        role: "user",
        content: contextualizedControlMessage,
      });
    }

    const encoder = new TextEncoder();
    let capturedDiagnosticInput: Parameters<typeof runDiagnostic>[0] | null =
      null;
    const baselineTutorModel = selectTutorModel({
      learnerMessage: lastUserMessage.content,
      isColleagueDemo,
      supportPreference: activeSupportPreference,
    });
    // The accepted demo model mix runs on Vercel production via OIDC.
    // Local development still requires an explicit opt-in and API key.
    const gatewayDemoModels = isColleagueDemo && (
      process.env.VERCEL_ENV === "production" ||
      (process.env.NODE_ENV === "development" &&
        process.env.DEMO_MODEL_TRIAL === "1" &&
        Boolean(process.env.AI_GATEWAY_API_KEY))
    );
    const isPrimaryTutorTurn = baselineTutorModel === MODEL_PRIMARY;
    const tutorModel = gatewayDemoModels
      ? isPrimaryTutorTurn ? DEMO_TUTOR_SONNET : DEMO_TUTOR_LUNA
      : baselineTutorModel;
    const useLuna = gatewayDemoModels && tutorModel === DEMO_TUTOR_LUNA;
    const anthropicSystem = [
      {
        type: "text" as const,
        text: systemPrompt.cacheable,
        cache_control: { type: "ephemeral" as const },
      },
      {
        type: "text" as const,
        text: systemPrompt.dynamic,
      },
    ];
    const tutorMaxTokens = isPrimaryTutorTurn ? 4096 : 1200;
    const tutorInferenceConfig =
      isPrimaryTutorTurn
        ? {
            thinking: { type: "adaptive" as const, display: "omitted" as const },
            output_config: { effort: "low" as const },
          }
        : {};
    const requestStartedAt = Date.now();
    let firstVisibleTextAt: number | null = null;
    const primaryUsage: TokenUsage = {};
    let recoveryUsage: TokenUsage | null = null;
    let retryCount = 0;
    let retryModel: string | null = null;
    const gatewayTutorStream = gatewayDemoModels
      ? streamText({
          model: gateway(tutorModel),
          system: `${systemPrompt.cacheable}\n\n${systemPrompt.dynamic}\n\n` +
            "The learner already sees the welcome in the interface. If their latest message asks a specific question, answer that question directly; do not repeat the planned opening question or the list of ways to begin.",
          messages: anthropicMessages,
          maxOutputTokens: tutorMaxTokens,
          reasoning: "low",
        })
      : null;
    const anthropicStream = gatewayDemoModels
      ? null
      : await getAnthropic().messages.create({
          model: tutorModel,
          system: anthropicSystem,
          messages: anthropicMessages,
          max_tokens: tutorMaxTokens,
          cache_control: { type: "ephemeral" },
          ...tutorInferenceConfig,
          stream: true,
        });

    const stream = new ReadableStream({
      async start(controller) {
        try {
          let fullResponse = "";
          let streamedLearnerText = "";
          let stopReason: string | null = null;
          const learnerStream = new LearnerVisibleStream();

          const enqueueLearnerText = (value: string) => {
            if (!value) return;
            if (firstVisibleTextAt === null && value.trim()) {
              firstVisibleTextAt = Date.now();
            }
            streamedLearnerText += value;
            controller.enqueue(encoder.encode(value));
          };

          if (gatewayTutorStream) {
            for await (const chunk of gatewayTutorStream.textStream) {
              fullResponse += chunk;
              enqueueLearnerText(learnerStream.push(chunk));
            }
            const usage = await gatewayTutorStream.usage;
            const cachedRead = usage.inputTokenDetails.cacheReadTokens ?? 0;
            const cachedWrite = usage.inputTokenDetails.cacheWriteTokens ?? 0;
            primaryUsage.inputTokens = usage.inputTokenDetails.noCacheTokens ??
              Math.max(0, (usage.inputTokens ?? 0) - cachedRead - cachedWrite);
            primaryUsage.cacheCreationInputTokens = cachedWrite;
            primaryUsage.cacheReadInputTokens = cachedRead;
            primaryUsage.outputTokens = usage.outputTokens ?? 0;
            primaryUsage.thinkingTokens = usage.outputTokenDetails.reasoningTokens ?? 0;
            stopReason = await gatewayTutorStream.finishReason;
          } else if (anthropicStream) {
            for await (const event of anthropicStream) {
              if (event.type === "message_start") {
                primaryUsage.inputTokens = event.message.usage.input_tokens;
                primaryUsage.cacheCreationInputTokens =
                  event.message.usage.cache_creation_input_tokens ?? 0;
                primaryUsage.cacheReadInputTokens =
                  event.message.usage.cache_read_input_tokens ?? 0;
                primaryUsage.outputTokens = event.message.usage.output_tokens;
                primaryUsage.thinkingTokens =
                  event.message.usage.output_tokens_details?.thinking_tokens ?? 0;
              }
              if (
                event.type === "content_block_delta" &&
                event.delta.type === "text_delta"
              ) {
                fullResponse += event.delta.text;
                enqueueLearnerText(learnerStream.push(event.delta.text));
              }
              if (event.type === "message_delta") {
                if (event.delta.stop_reason) stopReason = event.delta.stop_reason;
                primaryUsage.inputTokens =
                  event.usage.input_tokens ?? primaryUsage.inputTokens ?? 0;
                primaryUsage.cacheCreationInputTokens =
                  event.usage.cache_creation_input_tokens ??
                  primaryUsage.cacheCreationInputTokens ??
                  0;
                primaryUsage.cacheReadInputTokens =
                  event.usage.cache_read_input_tokens ??
                  primaryUsage.cacheReadInputTokens ??
                  0;
                primaryUsage.outputTokens = event.usage.output_tokens;
                primaryUsage.thinkingTokens =
                  event.usage.output_tokens_details?.thinking_tokens ?? 0;
              }
            }
          }

          enqueueLearnerText(learnerStream.finish());

          let parsedResponse = parseTags(fullResponse);
          if (!parsedResponse.cleanedText.trim()) {
            retryCount = 1;
            retryModel = MODEL_PRIMARY;
            console.warn("Tutor returned metadata without learner-facing text; retrying", {
              model: tutorModel,
              stopReason,
              rawLength: fullResponse.length,
              studentSessionId,
            });

            const recovery = await getAnthropic().messages.create({
              model: MODEL_PRIMARY,
              system: anthropicSystem,
              messages: [
                ...anthropicMessages,
                {
                  role: "assistant" as const,
                  content: fullResponse || "[No learner-facing response was produced.]",
                },
                {
                  role: "user" as const,
                  content: METADATA_ONLY_RETRY_INSTRUCTION,
                },
              ],
              max_tokens: 1600,
              thinking: { type: "disabled" },
            });
            recoveryUsage = {
              inputTokens: recovery.usage.input_tokens,
              cacheCreationInputTokens:
                recovery.usage.cache_creation_input_tokens ?? 0,
              cacheReadInputTokens: recovery.usage.cache_read_input_tokens ?? 0,
              outputTokens: recovery.usage.output_tokens,
              thinkingTokens:
                recovery.usage.output_tokens_details?.thinking_tokens ?? 0,
            };
            const recoveredResponse = recovery.content
              .filter((block) => block.type === "text")
              .map((block) => block.text)
              .join("");
            const recoveredParsedResponse = parseTags(recoveredResponse);
            if (!recoveredParsedResponse.cleanedText.trim()) {
              console.error("Tutor retry also omitted learner-facing text", {
                initialModel: tutorModel,
                retryModel: MODEL_PRIMARY,
                initialStopReason: stopReason,
                retryStopReason: recovery.stop_reason,
                studentSessionId,
              });
              throw new Error("EMPTY_TUTOR_RESPONSE_AFTER_RETRY");
            }

            fullResponse = recoveredResponse;
            parsedResponse = recoveredParsedResponse;
          }

          const requestedSourceIds = parseSourceIds(fullResponse);
          const knowledgeScope = parseKnowledgeScope(fullResponse);
          const validCitations = validateSourceIds(
            requestedSourceIds,
            sourcePassages,
            fullResponse
          );
          const requiresGrounding = activeSupportPreference
            ? false
            : responseRequiresGrounding(fullResponse, sourcePassages);
          // Source IDs, scope, and validation remain available to instructors and
          // the evidence system. They are deliberately not rendered to learners.
          const learnerCitationVisible = false;
          const finalCleanedText = parsedResponse.cleanedText.replace(
            /[\u2014\u2013]/g,
            "-"
          );
          if (!streamedLearnerText.trim()) {
            enqueueLearnerText(finalCleanedText);
          }
          const groundingStatus = requiresGrounding
            ? validCitations.length > 0
              ? knowledgeScope === "mixed"
                ? "mixed_grounded"
                : "grounded"
              : "unsupported"
            : knowledgeScope === "background"
              ? "background_context"
              : "not_required";
          const { tags } = parsedResponse;
          const normalizedTopicThread =
            confidenceRating === "uncertain" && currentTopicThread
              ? currentTopicThread
              : tags.topicThread || currentTopicThread;
          const nextState = computeNextAttemptState(currentTopicThread, attemptCount, {
            ...tags,
            topicThread: normalizedTopicThread,
          });

          const currentHintRung = effectiveHintRung;
          const nextHintRung = determineNextHintLadderRung(currentHintRung, tags);
          const checkpointStatusMatches = Array.from(
            fullResponse.matchAll(
              /\[CHECKPOINT_STATUS:\s*([\s\S]*?)\|([\s\S]+?)\]/gi
            )
          );

          const persistedAssistantMessage = await prisma.message.create({
            data: {
              studentSessionId,
              role: "assistant",
              content: finalCleanedText,
              topicThread: normalizedTopicThread,
              attemptNumber: nextState.newAttemptCount,
              isGenuineAttempt: isControlTurn ? false : tags.isGenuineAttempt,
              mode: tags.mode,
              questionType: tags.questionType,
              feedbackType: tags.feedbackType,
              expertModelType: tags.expertModelType,
              selfExplainPrompted: tags.selfExplainPrompted,
              cognitiveConflictStage: tags.cognitiveConflictStage,
              misconceptionResolved: tags.misconceptionResolved,
              isRevisitProbe: tags.isRevisitProbe,
              tutorGrounding: {
                create: {
                  studentSessionId,
                  status: groundingStatus,
                  sourceSetVersion: sourceSetVersion(sourceDocuments),
                  retrievalVersion: GROUNDING_VERSIONS.retrieval,
                  promptVersion: GROUNDING_VERSIONS.prompt,
                  parserVersion: GROUNDING_VERSIONS.parser,
                  learnerCitationVisible,
                  unsupportedReason:
                    groundingStatus === "unsupported"
                      ? "The model made a course-content claim without a valid retrieved passage citation."
                      : null,
                  citations: {
                    create: validCitations.map((citation) => ({
                      readingId: citation.readingId,
                      filename: citation.filename,
                      passageId: citation.id,
                      quotedText: citation.content,
                      startOffset: citation.startOffset,
                      endOffset: citation.endOffset,
                    })),
                  },
                },
              },
            },
          });

          const combinedUsage: TokenUsage = {
            inputTokens:
              (primaryUsage.inputTokens ?? 0) +
              (recoveryUsage?.inputTokens ?? 0),
            cacheCreationInputTokens:
              (primaryUsage.cacheCreationInputTokens ?? 0) +
              (recoveryUsage?.cacheCreationInputTokens ?? 0),
            cacheReadInputTokens:
              (primaryUsage.cacheReadInputTokens ?? 0) +
              (recoveryUsage?.cacheReadInputTokens ?? 0),
            outputTokens:
              (primaryUsage.outputTokens ?? 0) +
              (recoveryUsage?.outputTokens ?? 0),
            thinkingTokens:
              (primaryUsage.thinkingTokens ?? 0) +
              (recoveryUsage?.thinkingTokens ?? 0),
          };
          await recordModelUsage({
            sessionId: studentSession.session.id,
            studentSessionId,
            messageId: persistedAssistantMessage.id,
            operation: "tutor_response",
            model: tutorModel,
            retryModel,
            usage: combinedUsage,
            latencyMs: Date.now() - requestStartedAt,
            timeToFirstTextMs:
              firstVisibleTextAt === null
                ? null
                : firstVisibleTextAt - requestStartedAt,
            retryCount,
            stopReason,
            estimatedCostUsd:
              (useLuna
                ? estimateOpenAiLunaCostUsd(primaryUsage)
                : estimateAnthropicCostUsd(tutorModel, primaryUsage)) +
              (recoveryUsage
                ? estimateAnthropicCostUsd(MODEL_PRIMARY, recoveryUsage)
                : 0),
          });

          const diagnosticInput = persistedUserMessage ? {
            studentSessionId,
            sessionId: studentSession.session.id,
            userMessageId: persistedUserMessage.id,
            assistantMessageId: persistedAssistantMessage.id,
            studentMessage: lastUserMessage.content,
            assistantMessage: finalCleanedText,
            topicThread: normalizedTopicThread,
            exchangeIndex: exchangeCount + 1,
            readings: studentSession.session.readings.map((reading: any) => ({
              id: reading.id,
              filename: reading.filename,
              content: reading.content,
            })),
            checkpoints: checkpoints.map((checkpoint: any) => ({
              id: checkpoint.id,
              prompt: checkpoint.prompt,
              evidenceQuestionId: checkpoint.evidenceQuestion?.id ?? null,
            })),
            learningOutcomes: normalizedOutcomes.map((outcome: any) => ({
              id: outcome.id,
              label: outcome.label,
            })),
            unresolvedMisconceptionIds: unresolvedMisconceptions.map(
              (misconception: any) => misconception.id
            ),
            conversationHistory: incomingMessages.map((message) => ({
              role: message.role as "user" | "assistant",
              content: message.content,
            })),
          } : null;

          capturedDiagnosticInput = diagnosticInput && shouldRunDiagnostic({
            studentMessage: diagnosticInput.studentMessage,
            isGenuineAttempt: tags.isGenuineAttempt,
            feedbackType: tags.feedbackType,
            unresolvedMisconceptionCount:
              diagnosticInput.unresolvedMisconceptionIds.length,
          })
            ? diagnosticInput
            : null;

          if (!isControlTurn && checkpointStatusMatches.length > 0) {
            const studentCheckpointMap = new Map(
              studentCheckpoints.map((item: any) => [item.checkpointId, item])
            );

            for (const match of checkpointStatusMatches) {
              const checkpointId = match[1]?.trim();
              const rawStatus = match[2]?.trim().toLowerCase();

              if (!checkpointId) continue;
              if (
                !VALID_CHECKPOINT_STATUSES.includes(
                  rawStatus as (typeof VALID_CHECKPOINT_STATUSES)[number]
                )
              ) {
                continue;
              }

              const checkpoint = checkpoints.find((item: any) => item.id === checkpointId);
              if (!checkpoint) continue;

              const existing = studentCheckpointMap.get(checkpointId) as { id: string; turnsSpent: number } | undefined;
              if (existing) {
                const updated = await prisma.studentCheckpoint.update({
                  where: { id: existing.id },
                  data: {
                    status: rawStatus,
                    turnsSpent: existing.turnsSpent + 1,
                  },
                });
                studentCheckpointMap.set(checkpointId, updated);
              } else {
                const created = await prisma.studentCheckpoint.create({
                  data: {
                    studentSessionId,
                    checkpointId,
                    status: rawStatus,
                    turnsSpent: 1,
                  },
                });
                studentCheckpointMap.set(checkpointId, created);
              }
            }
          }

          if (
            unresolvedConfidenceProbe &&
            !confidenceRating &&
            unresolvedConfidenceProbe.topicThread === (currentTopicThread || unresolvedConfidenceProbe.topicThread)
          ) {
            await prisma.confidenceCheck.update({
              where: { id: unresolvedConfidenceProbe.id },
              data: {
                probeResult: tags.isGenuineAttempt ? "passed" : "failed",
              },
            });
          }

          if (currentConfidenceCheckId && confidenceRating === "somewhat_confident") {
            await prisma.confidenceCheck.update({
              where: { id: currentConfidenceCheckId },
              data: { probeAsked: false, probeResult: null },
            });
          }

          if (
            unresolvedMisconceptions.length > 0 &&
            currentTopicThread &&
            normalizedTopicThread &&
            normalizedTopicThread !== currentTopicThread &&
            !tags.cognitiveConflictStage
          ) {
            await prisma.misconception.updateMany({
              where: {
                studentSessionId,
                topicThread: currentTopicThread,
                resolved: false,
              },
              data: { persistentlyUnresolved: true },
            });
          }

          const nextSoftRevisitQueue = [...softRevisitQueue];
          const queueTopic = normalizedTopicThread || currentTopicThread;
          const addQueueItem = (reason: SoftRevisitItem["reason"]) => {
            if (!queueTopic) return;
            if (
              nextSoftRevisitQueue.some(
                (item) => item.topicThread === queueTopic && item.reason === reason
              )
            ) {
              return;
            }

            nextSoftRevisitQueue.push({
              topicThread: queueTopic,
              reason,
              addedAtExchange: exchangeCount,
            });
          };

          if (tags.directAnswer) {
            addQueueItem("DIRECT_ANSWER");
          }

          if (confidenceRating === "uncertain") {
            addQueueItem("LOW_CONFIDENCE");
          }

          if (
            unresolvedMisconceptions.some((item: any) => item.persistentlyUnresolved) ||
            (unresolvedMisconceptions.length > 0 &&
              normalizedTopicThread !== currentTopicThread &&
              !tags.cognitiveConflictStage)
          ) {
            addQueueItem("UNRESOLVED_MISCONCEPTION");
          }

          if (activeSoftRevisit && tags.isRevisitProbe) {
            if (tags.isGenuineAttempt) {
              nextSoftRevisitQueue.shift();
            }
          }

          if (
            JSON.stringify(nextSoftRevisitQueue) !==
            JSON.stringify(softRevisitQueue)
          ) {
            await prisma.studentSession.update({
              where: { id: studentSessionId },
              data: { softRevisitQueue: JSON.stringify(nextSoftRevisitQueue) },
            });
          }

          if (!isControlTurn) {
            await evaluateMastery(
              studentSessionId,
              normalizedTopicThread,
              nextHintRung
            );
            if (
              currentTopicThread &&
              normalizedTopicThread &&
              currentTopicThread !== normalizedTopicThread
            ) {
              await evaluateMastery(
                studentSessionId,
                currentTopicThread,
                topicMastery?.hintLadderRung ?? 0
              );
            }
          }

          if (isControlTurn) {
            const nextRung = Math.min(studentSession.supportRung + 1, 6);
            await prisma.$transaction([
              prisma.studentSession.update({
                where: { id: studentSessionId },
                data: { supportMode: "adaptive", supportRung: nextRung },
              }),
              prisma.supportControlEvent.create({
                data: {
                  studentSessionId,
                  action: "more_support_requested",
                  fromMode: studentSession.supportMode,
                  toMode: "adaptive",
                  fromRung: studentSession.supportRung,
                  toRung: nextRung,
                  reason: "The learner selected one additional rung of support in the interface.",
                },
              }),
            ]);
          } else if (
            studentSession.supportMode === "independent" &&
            (learnerAskedForHelp ||
              isSubstantiveResponse(lastUserMessage.content))
          ) {
            const nextRung = learnerAskedForHelp
              ? Math.min(studentSession.supportRung + 1, 6)
              : studentSession.supportRung;
            await prisma.$transaction([
              prisma.studentSession.update({
                where: { id: studentSessionId },
                data: { supportMode: "adaptive", supportRung: nextRung },
              }),
              prisma.supportControlEvent.create({
                data: {
                  studentSessionId,
                  action: learnerAskedForHelp
                    ? "independent_attempt_paused_for_help"
                    : "independent_attempt_completed",
                  fromMode: "independent",
                  toMode: "adaptive",
                  fromRung: studentSession.supportRung,
                  toRung: nextRung,
                  reason: learnerAskedForHelp
                    ? "The learner asked for help during the independent attempt."
                    : "The learner completed an attempt and received feedback.",
                },
              }),
            ]);
          } else if (studentSession.supportMode === "independent") {
            await prisma.supportControlEvent.create({
              data: {
                studentSessionId,
                action: "independent_attempt_continues",
                fromMode: "independent",
                toMode: "independent",
                fromRung: studentSession.supportRung,
                toRung: studentSession.supportRung,
                reason:
                  "The learner has not yet made a substantive attempt or asked for help.",
              },
            });
          }

          controller.close();
        } catch (error) {
          console.error("Streaming error:", error);
          controller.error(error);
        }
      },
    });

    after(async () => {
      if (capturedDiagnosticInput) {
        try {
          await runDiagnostic(capturedDiagnosticInput);
        } catch (err) {
          console.error("Background diagnostic failed:", err);
        }
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...(gatewayDemoModels ? { "X-Demo-Tutor-Model": tutorModel } : {}),
        ...rateLimit.headers,
      },
    });
  } catch (error) {
    console.error("Chat API Error:", error);
    const modelAuthenticationFailed =
      error !== null &&
      typeof error === "object" &&
      "status" in error &&
      (error.status === 401 || error.status === 403);
    const creditsUnavailable =
      error instanceof Error &&
      /credit balance is too low|plans\s*&\s*billing/i.test(error.message);
    return NextResponse.json(
      {
        error: modelAuthenticationFailed
          ? "The AI coach is temporarily unavailable. Please try again later."
          : creditsUnavailable
            ? "AI_thena’s model connection is temporarily unavailable. The demo owner needs to restore its Anthropic API access before live replies can continue."
            : "AI_thena could not process that message. Please try again.",
        code: modelAuthenticationFailed
          ? "MODEL_ACCESS"
          : creditsUnavailable
            ? "MODEL_CREDITS"
            : "CHAT_FAILED",
      },
      { status: modelAuthenticationFailed || creditsUnavailable ? 503 : 500 }
    );
  }
}
