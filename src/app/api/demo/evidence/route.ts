import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { isDemoWorkspaceAuthorized, isDemoWorkspaceSameOrigin } from "@/lib/demo/workspace-auth";
import {
  DEMO_SNAPSHOT_OUTCOMES,
  DEMO_SNAPSHOT_PROMPT_VERSION,
  ensureDemoInstructorSnapshot,
  parseDemoSkillInterpretations,
} from "@/lib/demo/instructor-snapshot-generator";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { summarizeModelUsage } from "@/lib/model-usage";
import { ensureFinalProductReview } from "@/lib/demo/final-product-review";
import { matchesDemoRunShareToken } from "@/lib/demo/run-share";
import {
  deriveInstructorAnalysisState,
  parseReportStats,
} from "@/lib/outcome-assessment";

const DEMO_SESSION_NAME_PREFIX = "AI_thena colleague demo ·";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    await ensureDatabaseReady();
    const payload = (await request.json()) as {
      studentSessionId?: string;
      capabilityToken?: string;
      expectedLearnerContributions?: number;
      shareToken?: string;
    };
    if (!payload.studentSessionId) {
      return NextResponse.json(
        { error: "Missing studentSessionId", code: "INVALID_REQUEST" },
        { status: 400 }
      );
    }

    const rateLimit = checkRateLimit(request, {
      scope: "assignment-demo-evidence-session",
      identifier: payload.studentSessionId,
      limit: 6,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    const authorization = await prisma.studentSession.findUnique({
      where: { id: payload.studentSessionId },
      include: { session: { select: { id: true, name: true } } },
    });
    if (
      !authorization ||
      !authorization.session.name.startsWith(DEMO_SESSION_NAME_PREFIX)
    ) {
      return NextResponse.json(
        { error: "Demo session not found", code: "SESSION_NOT_FOUND" },
        { status: 404, headers: rateLimit.headers }
      );
    }
    const sharedReadOnly = matchesDemoRunShareToken(payload.shareToken, payload.studentSessionId);
    if (
      !(isDemoWorkspaceAuthorized(request) && isDemoWorkspaceSameOrigin(request)) &&
      !sharedReadOnly &&
      !matchesLearnerCapability(
        payload.capabilityToken,
        authorization.accessTokenHash
      )
    ) {
      return NextResponse.json(
        { error: "Learner session authorization failed", code: "FORBIDDEN" },
        { status: 403, headers: rateLimit.headers }
      );
    }

    const persistedLearnerContributions = await prisma.message.count({
      where: { studentSessionId: payload.studentSessionId, role: "user" },
    });
    const workVersionCount = await prisma.studentWorkVersion.count({
      where: { studentSessionId: payload.studentSessionId },
    });
    const expectedLearnerContributions = Math.max(
      0,
      payload.expectedLearnerContributions ?? persistedLearnerContributions
    );
    const evidenceComplete =
      expectedLearnerContributions === persistedLearnerContributions;

    let reportError: string | null = null;
    let snapshotGenerated = false;
    if (!evidenceComplete) {
      reportError =
        "Outcome ratings were not generated because the learner conversation and evidence record do not match.";
    } else if (!sharedReadOnly) {
      try {
        const result = await ensureDemoInstructorSnapshot({
          sessionId: authorization.sessionId,
          studentSessionId: payload.studentSessionId,
        });
        snapshotGenerated = result.generated;
      } catch (error) {
        console.error("Failed to generate demo instructor report:", error);
        reportError =
          "The conversation is available, but the learning outcome review could not be completed.";
      }
    }

    // A final-product review is separate from the process snapshot, but an
    // instructor refresh should repair a pending review without asking the
    // student to operate an internal assessment workflow.
    const latestSubmission = await prisma.studentSubmission.findFirst({
      where: { studentSessionId: payload.studentSessionId },
      orderBy: { versionNumber: "desc" },
      include: { assessments: { select: { id: true } } },
    });
    if (
      !sharedReadOnly &&
      latestSubmission &&
      latestSubmission.assessments.length < DEMO_SNAPSHOT_OUTCOMES.length &&
      process.env.ANTHROPIC_API_KEY?.trim()
    ) {
      try {
        await ensureFinalProductReview(latestSubmission);
      } catch (error) {
        console.error("Pending final-product review could not be completed:", error);
      }
    }

    const student = await prisma.studentSession.findUniqueOrThrow({
      where: { id: payload.studentSessionId },
      include: {
        messages: { orderBy: { createdAt: "asc" } },
        workVersions: { orderBy: { versionNumber: "desc" } },
        submissions: { orderBy: { versionNumber: "desc" }, include: { assessments: true } },
        instructorCheckIns: { orderBy: { createdAt: "desc" } },
        progressReviews: { orderBy: { createdAt: "asc" } },
        supportControlEvents: { orderBy: { createdAt: "asc" } },
        modelUsageEvents: { orderBy: { createdAt: "asc" } },
        misconceptions: { orderBy: { detectedAt: "asc" } },
        diagnosticLogs: { orderBy: { createdAt: "asc" } },
        loAssessments: { orderBy: { createdAt: "desc" } },
        studentCheckpoints: {
          include: { checkpoint: true },
          orderBy: { checkpoint: { orderIndex: "asc" } },
        },
        evidenceSignals: {
          include: {
            citations: true,
            qualifications: true,
            learningOutcomeLinks: { include: { learningOutcome: true } },
            evidenceQuestionLinks: { include: { evidenceQuestion: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        session: {
          include: {
            checkpoints: { orderBy: { orderIndex: "asc" } },
            reports: {
              where: { promptVersion: DEMO_SNAPSHOT_PROMPT_VERSION },
              orderBy: { generatedAt: "desc" },
              take: 1,
            },
          },
        },
      },
    });

    const checkpointState = new Map(
      student.studentCheckpoints.map((item) => [item.checkpointId, item])
    );
    const latestReport = student.session.reports[0];
    const latestReportStats = parseReportStats(latestReport?.stats);
    const analyzedLearnerContributions =
      latestReportStats?.learnerContributions ?? null;
    const latestAssessments = Array.from(new Map(
      [...student.loAssessments].reverse().map((assessment) => [
        assessment.learningOutcome.toLowerCase().replace(/[^a-z0-9]+/g, ""), assessment,
      ])
    ).values());
    const interpretedOutcomeCount = new Set(
      latestAssessments.map((assessment) =>
        assessment.learningOutcome.toLowerCase().replace(/[^a-z0-9]+/g, "")
      )
    ).size;
    const expectedOutcomeCount = DEMO_SNAPSHOT_OUTCOMES.length;
    const derivedAnalysis = deriveInstructorAnalysisState({
      generationFailed: Boolean(reportError),
      reportExists: Boolean(latestReport),
      currentLearnerContributions: persistedLearnerContributions,
      analyzedLearnerContributions,
      expectedOutcomeCount,
      interpretedOutcomeCount,
    });
    const reportUsesCurrentEvidencePolicy =
      latestReport?.promptVersion === DEMO_SNAPSHOT_PROMPT_VERSION;
    const analysis =
      derivedAnalysis.status === "current" && !reportUsesCurrentEvidencePolicy
        ? {
            status: "stale" as const,
            message:
              "The progress summary was prepared using an earlier version of the review criteria.",
          }
        : derivedAnalysis;
    return NextResponse.json(
      {
        source: "live_ai_thena",
        isPreparedExample: student.demoIsFixture,
        studentSessionId: student.id,
        generatedAt: (latestReport?.generatedAt ?? new Date()).toISOString(),
        learner: {
          name: student.studentName,
          startedAt: student.startedAt,
          endedAt: student.endedAt,
          summary: student.sessionSummary,
        },
        support: {
          mode: student.supportMode,
          rung: student.supportRung,
          events: student.supportControlEvents.map((event) => ({
            id: event.id,
            action: event.action,
            fromMode: event.fromMode,
            toMode: event.toMode,
            fromRung: event.fromRung,
            toRung: event.toRung,
            reason: event.reason,
            createdAt: event.createdAt,
          })),
        },
        messages: student.messages.map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          workVersionId: message.workVersionId,
          topicThread: message.topicThread,
          attemptNumber: message.attemptNumber,
          isGenuineAttempt: message.isGenuineAttempt,
          mode: message.mode,
          questionType: message.questionType,
          feedbackType: message.feedbackType,
          expertModelType: message.expertModelType,
          selfExplainPrompted: message.selfExplainPrompted,
          cognitiveConflictStage: message.cognitiveConflictStage,
          isRevisitProbe: message.isRevisitProbe,
          engagementFlag: message.engagementFlag,
          engagementNote: message.engagementNote,
          createdAt: message.createdAt,
        })),
        workVersionCount,
        submissions: student.submissions.map((submission) => ({
          id: submission.id,
          versionNumber: submission.versionNumber,
          content: submission.content,
          reflection: submission.reflection,
          sourceWorkId: submission.sourceWorkId,
          submittedAt: submission.submittedAt,
          assessments: submission.assessments.map((assessment) => ({
            id: assessment.id,
            learningOutcome: assessment.learningOutcome,
            proposedStatus: assessment.proposedStatus,
            rationale: assessment.rationale,
            evidenceQuote: assessment.evidenceQuote,
            limitation: assessment.limitation,
            decision: assessment.decision,
            decidedStatus: assessment.decidedStatus,
            decisionNote: assessment.decisionNote,
            decidedAt: assessment.decidedAt,
          })),
        })),
        instructorCheckIns: student.instructorCheckIns.map((checkIn) => ({
          id: checkIn.id, action: checkIn.action, note: checkIn.note, createdAt: checkIn.createdAt,
        })),
        workVersions: student.workVersions.map((version) => ({
          id: version.id,
          versionNumber: version.versionNumber,
          content: version.content,
          focusQuestion: version.focusQuestion,
          revisionReason: version.revisionReason,
          createdAt: version.createdAt,
          feedbackStrength: version.feedbackStrength,
          feedbackGap: version.feedbackGap,
          feedbackNextMove: version.feedbackNextMove,
          feedbackEvidenceQuote: version.feedbackEvidenceQuote,
          feedbackCriterion: version.feedbackCriterion,
          reviewedAt: version.reviewedAt,
        })),
        progressReviews: student.progressReviews.map((review) => ({
          id: review.id,
          anchorMessageId: review.anchorMessageId,
          kind: review.kind,
          criterion: review.criterion,
          nextMove: review.nextMove,
          createdAt: review.createdAt,
        })),
        skillInterpretations: analysis.status === "current"
          ? parseDemoSkillInterpretations(latestReport?.structuredContent)
          : [],
        checkpoints: student.session.checkpoints.map((checkpoint) => {
          const state = checkpointState.get(checkpoint.id);
          return {
            id: checkpoint.id,
            orderIndex: checkpoint.orderIndex,
            prompt: checkpoint.prompt,
            processLevel: checkpoint.processLevel,
            status: state?.status ?? "unseen",
            turnsSpent: state?.turnsSpent ?? 0,
            evidenceNotes: state?.evidenceNotes ?? null,
            updatedAt: state?.updatedAt ?? null,
          };
        }),
        misconceptions: student.misconceptions.map((item) => ({
          id: item.id,
          topicThread: item.topicThread,
          description: item.description,
          studentMessage: item.studentMessage,
          severity: item.severity,
          confidence: item.confidence,
          resolved: item.resolved,
          persistentlyUnresolved: item.persistentlyUnresolved,
        })),
        diagnostics: student.diagnosticLogs.map((item) => ({
          id: item.id,
          turnIndex: item.turnIndex,
          engagementFlag: item.engagementFlag,
          misconceptionsDetected: item.misconceptionsDetected,
          misconceptionsResolved: item.misconceptionsResolved,
        })),
        evidenceSignals: student.evidenceSignals.map((signal) => ({
          id: signal.id,
          signalType: signal.signalType,
          claim: signal.claim,
          status: signal.status,
          confidenceLevel: signal.confidenceLevel,
          confidenceRationale: signal.confidenceRationale,
          limitations: signal.limitations,
          missingEvidence: signal.missingEvidence,
          contradictoryEvidence: signal.contradictoryEvidence,
          opportunitySummary: signal.opportunitySummary,
          learningOutcomes: signal.learningOutcomeLinks.map(
            (link) => link.learningOutcome.label
          ),
          evidenceQuestions: signal.evidenceQuestionLinks.map(
            (link) => link.evidenceQuestion.prompt
          ),
          citations: signal.citations.map((citation) => ({
            citationType: citation.citationType,
            quotedText: citation.quotedText,
            sourceFilename: citation.sourceFilename,
            relevanceRationale: citation.relevanceRationale,
          })),
          qualifications: signal.qualifications.map((qualification) => ({
            kind: qualification.kind,
            summary: qualification.summary,
          })),
        })),
        loAssessments: latestAssessments.map((assessment) => ({
          learningOutcome: assessment.learningOutcome,
          status: assessment.status,
          confidence: assessment.confidence,
          evidenceSummary: assessment.evidenceSummary,
          opportunity: assessment.opportunity,
          applicationObserved: assessment.applicationObserved,
          processMetrics: assessment.processMetrics,
        })),
        outcomeHistory: student.loAssessments.map((assessment) => ({
          learningOutcome: assessment.learningOutcome,
          status: assessment.status,
          confidence: assessment.confidence,
          opportunity: assessment.opportunity,
          createdAt: assessment.createdAt,
        })),
        teachingBrief: null,
        analysis: {
          ...analysis,
          generated: snapshotGenerated,
          currentLearnerContributions: persistedLearnerContributions,
          currentWorkVersionCount: workVersionCount,
          analyzedLearnerContributions,
          expectedOutcomeCount,
          interpretedOutcomeCount,
        },
        integrity: {
          complete: evidenceComplete,
          expectedLearnerContributions,
          persistedLearnerContributions,
          message: evidenceComplete
            ? "The evidence record matches the learner conversation available in this demo run."
            : `The student conversation contains ${expectedLearnerContributions} contributions, but this summary can access only ${persistedLearnerContributions}. The outcome ratings will appear when the complete conversation is available.`,
        },
        usage: summarizeModelUsage(student.modelUsageEvents),
        reportError,
        limitations: [
          "This is a progress snapshot from an ongoing AI-supported conversation, not a grade.",
          "A stronger response after coaching does not show that the AI caused the improvement.",
          "A draft shared for feedback is work in progress, not a final submission or proof of independent performance.",
          "To judge independent learning, ask the student to apply the skill again later with less or no support.",
          "Use your professional judgment before intervening or making an assessment decision.",
        ],
      },
      { status: 200, headers: rateLimit.headers }
    );
  } catch (error) {
    console.error("Failed to load assignment demo evidence:", error);
    return NextResponse.json(
      { error: "Failed to load demo evidence", code: "EVIDENCE_FAILED" },
      { status: 500 }
    );
  }
}
