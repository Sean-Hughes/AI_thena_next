import { generateText, Output } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { prisma } from "./db";
import { MODEL_PRIMARY } from "./models";
import {
  buildStructuredTeachingBrief,
  TEACHING_BRIEF_PROMPT_VERSION,
  TEACHING_BRIEF_SCHEMA_VERSION,
} from "./teaching-brief";
import { ensureNormalizedEvidenceDefinitions } from "./evidence-definitions";
import { refreshFacilitationRecommendations } from "./facilitation";
import { redactInternalIdentifiers } from "./report-presentation";
import { recordModelUsage } from "./model-usage";
import {
  VALID_OUTCOME_CONFIDENCE,
  VALID_OUTCOME_STATUSES,
  validateCompleteOutcomeAssessments,
} from "./outcome-assessment";

const instructorReportOutputSchema = z.object({
  brief: z.string().min(1),
  assessments: z.array(
    z.object({
      studentSessionId: z.string().min(1),
      learningOutcome: z.string().min(1),
      status: z.enum(VALID_OUTCOME_STATUSES),
      confidence: z.enum(VALID_OUTCOME_CONFIDENCE),
      evidenceSummary: z.string().min(1),
    })
  ),
});

const LO_ASSESSMENT_RULES = `
LEARNING OUTCOME EVIDENCE
- Review each student's observed engagement against each outcome formatively.
- Return exactly one assessment object for every student and every configured learning outcome in the structured assessments array.
- Use the supplied student session id and the configured learning outcome text exactly.

For each learning outcome assessment:
- status must be exactly one of: not_evidenced, 0_no_submission, 1_beginning, 2_developing, 3_approaching, 4_proficient, 5_advanced
- confidence must be one of: low, medium, high
- evidence summary should be 2-4 short sentences with exchange references, brief quotes under 20 words, and question-type cues where possible

RUBRIC RATING RULES:
Use this exact rubric to determine the status value:
not_evidenced - No fair opportunity: The conversation did not ask the learner to demonstrate this outcome, or only the AI coach mentioned it. Do not infer inability from absence.
0_no_submission - No submission: No evidence of engagement.
1_beginning - Beginning: Does not apply the skill or concept when prompted, or does so mostly/entirely inaccurately.
2_developing - Developing: Recalls or uses the skill/concept only somewhat accurately, or fails to address relevant problems/goals.
3_approaching - Approaching: Applies the skill plausibly but incompletely, inconsistently, or without sufficient justification.
4_proficient - Proficient: Accurately and effectively applies the skill to the relevant problem and explains the important choices.
5_advanced - Advanced: Demonstrates deep, flexible judgment by justifying the approach, testing alternatives, addressing limitations, or transferring the skill to a changed context.

CRITICAL RATING RULES
- Judge only learner-authored contributions. AI explanations, suggestions, questions, and examples are context, not evidence that the learner can perform the outcome.
- A learner's request for clarification or expression of uncertainty is not a successful demonstration of the outcome. It may establish a useful question or evidence need, but the rating must come from the learner's subsequent attempt.
- Use not_evidenced when there was no fair, relevant opportunity. Use 0_no_submission only when a fair prompt was presented and the learner did not attempt it.
- Do not lower a rating because a topic was absent from an unrelated exchange.
- Require at least two substantive learner contributions relevant to the outcome before rating 4_proficient or 5_advanced.
- A reduced-support attempt in the same task is evidence of immediate performance under reduced support, not transfer or durable independence.
- Require a meaningfully changed context or later recurrence before using transfer, generalized, independent, mastered, or durable language.
- Require a reduced-support changed-context opportunity before rating 5_advanced.
- Evaluate text grounding and reasoning quality, not polish or vocabulary.
- If unresolved high-severity misconceptions remain on a topic related to the learning outcome, the maximum rating is 2_developing.
- These assessments are formative and instructor-facing, not summative records.`;

interface ReportPurposeFraming {
  overallFrame: string;
  heatmapTitle: string;
  heatmapInstruction: string;
  strengthsSectionTitle: string;
  gapsSectionTitle: string;
  nextStepsInstruction: string;
  perStudentInstruction: string;
}

function getReportPurposeFraming(purpose: string): ReportPurposeFraming {
  const framings: Record<string, ReportPurposeFraming> = {
    pre_class: {
      overallFrame: "This was a PRE-CLASS session. Help the instructor review evidence of readiness for the upcoming class. Frame everything around readiness to apply, not depth of mastery.",
      heatmapTitle: "READINESS EVIDENCE MAP",
      heatmapInstruction: `Classify observed READINESS EVIDENCE on each major topic as GREEN (evidence suggests ready to apply in class), YELLOW (evidence suggests basics with gaps that may surface during application), or RED (evidence suggests significant misunderstandings that could block productive class work).
After the ratings, write ONE sentence: "Overall, the evidence suggests the class is [ready/mostly ready/not yet ready] for [topic]."
IMPORTANT: Format as a structured list, one topic per line:
- **Topic name**: [GREEN] Brief explanation
- **Topic name**: [YELLOW] Brief explanation
- **Topic name**: [RED] Brief explanation`,
      strengthsSectionTitle: "WHAT THE EVIDENCE SUGGESTS STUDENTS CAN BUILD ON",
      gapsSectionTitle: "WHERE THE EVIDENCE SUGGESTS FOLLOW-UP",
      nextStepsInstruction: `For each gap, suggest what the instructor should do BEFORE or AT THE START of the upcoming class. Frame as "Before class, consider..." or "At the start of class, try..." Prioritize: what will most block productive class time if unaddressed?`,
      perStudentInstruction: "For each student: 2-3 sentences covering readiness level, key gaps to watch for during class, and one strength to build on. Flag students who may need extra support during class activities.",
    },
    during_class_prep: {
      overallFrame: "This was a DURING-CLASS PREP session (activation phase). Help the instructor understand what prior knowledge students activated and where retrieval gaps exist - so they can adapt the class session that is about to begin.",
      heatmapTitle: "ACTIVATION EVIDENCE MAP",
      heatmapInstruction: `Classify observed ACTIVATION EVIDENCE on each major topic as GREEN (strong retrieval, ready for application), YELLOW (partial retrieval, may need brief review before applying), or RED (failed to retrieve or retrieved incorrectly).
Write ONE sentence summarizing what the class is primed for.
IMPORTANT: Format as a structured list, one topic per line:
- **Topic name**: [GREEN] Brief explanation
- **Topic name**: [YELLOW] Brief explanation
- **Topic name**: [RED] Brief explanation`,
      strengthsSectionTitle: "WHAT YOUR STUDENTS RECALLED WELL",
      gapsSectionTitle: "WHERE RETRIEVAL WAS WEAK",
      nextStepsInstruction: "For each weak area, suggest a quick in-class move the instructor can use in the NEXT FEW MINUTES. Keep suggestions actionable within the current class period: 'Before starting the activity, briefly clarify...' or 'During the debrief, revisit...'",
      perStudentInstruction: "For each student: 1-2 sentences on what they activated successfully and what the instructor should watch for during the upcoming activity. Keep very brief - the instructor is about to start teaching.",
    },
    during_class_reflection: {
      overallFrame: "This was a DURING-CLASS REFLECTION session (consolidation phase). Help the instructor understand what students consolidated from the class session and what remains fragile before they leave.",
      heatmapTitle: "CONSOLIDATION EVIDENCE MAP",
      heatmapInstruction: `Classify observed CONSOLIDATION EVIDENCE on each major topic as GREEN (student can self-explain accurately), YELLOW (partial consolidation - remembers but cannot fully explain), or RED (did not consolidate or consolidated incorrectly).
Write ONE sentence on overall consolidation.
IMPORTANT: Format as a structured list, one topic per line:
- **Topic name**: [GREEN] Brief explanation
- **Topic name**: [YELLOW] Brief explanation
- **Topic name**: [RED] Brief explanation`,
      strengthsSectionTitle: "WHAT YOUR STUDENTS CONSOLIDATED",
      gapsSectionTitle: "WHAT REMAINS FRAGILE",
      nextStepsInstruction: "For each fragile area, suggest what the instructor should do BEFORE THE NEXT CLASS to reinforce it. Frame as 'For homework, ask students to...' or 'In the next session, start by...' Leverage spacing - suggest revisiting fragile topics after a delay.",
      perStudentInstruction: "For each student: 2-3 sentences on what they consolidated, their key takeaway, and what the instructor should follow up on. Note gaps between student confidence and actual understanding.",
    },
    assignment_support: {
      overallFrame: "This is an ONGOING ASSIGNMENT-SUPPORT conversation. Help the instructor understand the learner's current position, the most important evidence available, the main unresolved difficulty, and whether human intervention is needed now. Do not frame same-context work as transfer, mastery, or durable independence.",
      heatmapTitle: "ASSIGNMENT EVIDENCE MAP",
      heatmapInstruction: `Classify the available evidence for each major outcome as GREEN (a strong learner-authored performance is visible in this conversation), YELLOW (some relevant performance is visible but remains incomplete or supported), or GREY (no fair opportunity or no learner-authored application yet).
Write one sentence identifying the most important unresolved evidence need.
IMPORTANT: Format as a structured list, one outcome per line:
- **Outcome name**: [GREEN] Brief explanation
- **Outcome name**: [YELLOW] Brief explanation
- **Outcome name**: [GREY] Brief explanation`,
      strengthsSectionTitle: "WHAT THE LEARNER HAS SHOWN",
      gapsSectionTitle: "WHAT REMAINS UNRESOLVED",
      nextStepsInstruction: "Recommend the smallest useful next evidence opportunity. State explicitly when the AI can continue without instructor intervention. Recommend a human check-in only when the learner appears persistently stuck, disengaged, or unable to progress after proportionate support.",
      perStudentInstruction: "For each learner: state the current assignment position, the strongest learner-authored evidence, the main unresolved difficulty, and whether instructor intervention is needed now. Do not claim mastery, independence, confidence calibration, or transfer unless the supplied records directly establish it.",
    },
    after_class: {
      overallFrame: "This was an AFTER-CLASS session focused on far transfer and application depth. Help the instructor assess whether students can apply concepts flexibly in novel contexts, not just recall them.",
      heatmapTitle: "TRANSFER EVIDENCE MAP",
      heatmapInstruction: `Classify observed TRANSFER EVIDENCE on each major topic as GREEN (can apply flexibly to novel contexts), YELLOW (can apply to familiar contexts but struggles with novel ones), or RED (cannot transfer beyond the original reading context).
Write ONE sentence on overall depth.
IMPORTANT: Format as a structured list, one topic per line:
- **Topic name**: [GREEN] Brief explanation
- **Topic name**: [YELLOW] Brief explanation
- **Topic name**: [RED] Brief explanation`,
      strengthsSectionTitle: "WHERE YOUR STUDENTS SHOWED DEPTH",
      gapsSectionTitle: "WHERE TRANSFER BROKE DOWN",
      nextStepsInstruction: "For each transfer gap, suggest how the instructor can build toward transfer in future sessions or assignments. Frame as 'In a future session, try...' or 'For the next assignment, consider...' Note which learning outcomes have sufficient evidence for assessment.",
      perStudentInstruction: "For each student: 2-3 sentences on transfer capability, strongest application examples, and areas where understanding remains surface-level. Include LO evidence quality - which outcomes have strong evidence and which need more opportunities?",
    },
  };

  return framings[purpose] ?? framings.pre_class;
}

function buildReportSystemPrompt(sessionPurpose: string): string {
  const framing = getReportPurposeFraming(sessionPurpose);

  return `You generate instructor teaching briefs from AI_thena learning sessions. ${framing.overallFrame} Write in professional, direct prose. Use these section headers exactly:

SESSION SNAPSHOT
- Session name, number of students, total exchanges, session purpose. One sentence framing how the session went overall - momentum, not just numbers.

HOW TO READ THIS BRIEF
- In four short bullets distinguish observed evidence, AI inference, confidence, and instructor review.
- State what the brief does not establish, how to inspect linked evidence, and why it is not an automated grade.

SUGGESTED TEACHING MOVES
- For each gap identified in the session, suggest one concrete, specific teaching move. ${framing.nextStepsInstruction}
- Connect each suggestion to the evidence. Do not give generic advice - tie it to what actually happened.
- Never use em dashes or en dashes in the teaching brief. Use the ordinary hyphen character (-) or rewrite the sentence.

${framing.heatmapTitle}
${framing.heatmapInstruction}

${framing.strengthsSectionTitle}
- 2-3 bullet points on topics or concepts where most students demonstrated solid understanding. Include brief representative evidence. Keep this section SHORT - the instructor needs to know what can be built on.

${framing.gapsSectionTitle}
- For each area of concern, describe the specific pattern, how many students showed it, and whether it was resolved in-session or remains open.
- Distinguish between "resolved in session - reinforce briefly" vs. "unresolved - needs direct attention."
- Include one representative student quote (first name only) per pattern.

PER-STUDENT NOTES
${framing.perStudentInstruction}
Include confidence calibration notes where relevant (e.g., "reported high confidence but had unresolved misconception on X").
${LO_ASSESSMENT_RULES}

INSTRUCTOR REVIEW STATUS
- Summarize how many consequential signals are provisional, approved, revised, rejected, or superseded.
- Never present an unreviewed signal as an instructor-confirmed finding.
- Never include student session IDs, database IDs, or other internal identifiers in the prose. Internal IDs may appear only in the structured assessments field.

AI AND FORMATIVE-USE DISCLAIMER
- State that the narrative is AI-generated from observed dialogue, is incomplete by design, and requires instructor review.
- State explicitly that the brief is not a grade, diagnosis, prediction, or complete account of learner capability.

EVIDENCE DISCIPLINE
- Separate observation, inference, and recommendation in every consequential claim.
- Tie recommendations to supplied evidence records and review states; do not invent evidence or generic advice.
- Distinguish resolved from unresolved signals and use representative quotes sparingly.

FACILITATION AUTHORITY
- Observer, Guide, and Conductor modes are selected by deterministic rules before this narrative is generated.
- Do not invent, change, or escalate a facilitation mode. Explain only the supplied recommendation and its evidence.
- The instructor decides whether to accept, modify, reject, or use any recommendation.

Under 900 words total for the main brief. Keep outcome assessments in the structured assessments field, separate from the prose.

IMPORTANT: Use the section headers exactly as written above. The heatmap section must be titled "${framing.heatmapTitle}". Format heatmap entries as: - **Topic**: [GREEN/YELLOW/RED] explanation`;
}

function normalizeLearningOutcomes(rawValue: string | null | undefined): string[] {
  if (!rawValue) return [];

  return rawValue
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function generateInstructorReport(sessionId: string) {
  await ensureNormalizedEvidenceDefinitions(sessionId);

  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      studentSessions: {
        include: {
          messages: true,
          misconceptions: true,
          confidenceChecks: true,
          topicMastery: true,
          studentCheckpoints: true,
          supportControlEvents: { orderBy: { createdAt: "asc" } },
        },
      },
      readings: true,
      assessments: true,
      evidenceSignals: {
        include: {
          citations: true,
          qualifications: true,
          reviews: true,
          studentSession: { select: { studentName: true } },
        },
      },
    },
  });

  if (!session) throw new Error("Session not found");

  const learningOutcomes = normalizeLearningOutcomes(session.learningOutcomes);

  let transcriptData = `SESSION: ${session.name}\nSESSION PURPOSE: ${session.sessionPurpose ?? "pre_class"}\n\n`;
  let totalExchanges = 0;
  let totalDirectAnswers = 0;
  let totalMisconceptions = 0;

  if (learningOutcomes.length > 0) {
    transcriptData += "LEARNING OUTCOMES:\n";
    learningOutcomes.forEach((learningOutcome, index) => {
      transcriptData += `${index + 1}. ${learningOutcome}\n`;
    });
    transcriptData += "\n";
  }

  if (session.evidenceSignals.length > 0) {
    transcriptData += "CONSEQUENTIAL EVIDENCE SIGNALS (status is authoritative):\n";
    for (const signal of session.evidenceSignals) {
      transcriptData += `- Signal ${signal.id} | ${signal.status} | ${signal.confidenceLevel} confidence | ${signal.claim}\n`;
      transcriptData += `  Confidence rationale: ${signal.confidenceRationale}\n`;
      transcriptData += `  Opportunity coverage: ${signal.opportunitySummary}\n`;
      if (signal.missingEvidence) {
        transcriptData += `  Missing evidence: ${signal.missingEvidence}\n`;
      }
      if (signal.contradictoryEvidence) {
        transcriptData += `  Contradictory evidence: ${signal.contradictoryEvidence}\n`;
      }
      for (const citation of signal.citations.slice(0, 3)) {
        transcriptData += `  Evidence (${citation.citationType}): "${citation.quotedText.slice(0, 240)}"\n`;
      }
    }
    transcriptData += "\n";
  }

  for (const student of session.studentSessions) {
    const exchanges = Math.floor(student.messages.length / 2);
    totalExchanges += exchanges;
    transcriptData += `--- STUDENT: ${student.studentName} (Session ID: ${student.id}, Exchanges: ${exchanges}) ---\n`;

    if (student.supportControlEvents.length > 0) {
      transcriptData += "Support conditions:\n";
      student.supportControlEvents.forEach((event) => {
        transcriptData += `- ${event.action}: ${event.fromMode} to ${event.toMode}. ${event.reason || "No additional reason recorded."}\n`;
      });
      transcriptData +=
        "A completed reduced-support attempt in this same assignment is not, by itself, transfer or durable independence.\n";
    }

    if (student.reflectionSubmittedAt) {
      transcriptData += "Learner reflection (learner-authored; do not treat as verified evidence):\n";
      if (student.reflectionChangedThinking) transcriptData += `- Changed thinking: ${student.reflectionChangedThinking}\n`;
      if (student.reflectionSupportedClaim) transcriptData += `- Claim now supported: ${student.reflectionSupportedClaim}\n`;
      if (student.reflectionRemainingUncertainty) transcriptData += `- Remaining uncertainty: ${student.reflectionRemainingUncertainty}\n`;
      if (student.reflectionNextStep) transcriptData += `- Next step: ${student.reflectionNextStep}\n`;
      if (student.summaryAnnotation) transcriptData += `- Summary annotation: ${student.summaryAnnotation}\n`;
      if (student.summaryContested) transcriptData += "- The learner marked the AI-generated summary as inaccurate or incomplete.\n";
    }

    if (student.confidenceChecks.length > 0) {
      transcriptData += `Confidence ratings: ${student.confidenceChecks
        .map(
          (check) =>
            `[${check.topicThread}: ${check.rating}, probeAsked=${check.probeAsked}, probeResult=${check.probeResult || "pending"}]`
        )
        .join(", ")}\n`;
    }

    if (student.misconceptions.length > 0) {
      transcriptData += "Misconceptions:\n";
      student.misconceptions.forEach((misconception) => {
        transcriptData += `- Topic: ${misconception.topicThread} | Gap: ${misconception.description} | Severity: ${misconception.severity} | Quote: "${misconception.studentMessage}" | Resolved: ${misconception.resolved} | Persistently unresolved: ${misconception.persistentlyUnresolved}\n`;
        totalMisconceptions += 1;
      });
    }

    const directAnswers = student.messages.filter(
      (message) =>
        message.role === "assistant" &&
        message.mode === "socratic" &&
        (message.attemptNumber ?? 0) >= 3
    );
    if (directAnswers.length > 0) {
      totalDirectAnswers += directAnswers.length;
      transcriptData += `Direct answers given: ${directAnswers.length}\n`;
    }

    const questionTypeCounts = student.messages
      .filter((message) => message.role === "assistant" && message.questionType)
      .reduce<Record<string, number>>((acc, message) => {
        acc[message.questionType!] = (acc[message.questionType!] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);
    const feedbackCounts = student.messages
      .filter((message) => message.role === "assistant" && message.feedbackType)
      .reduce<Record<string, number>>((acc, message) => {
        acc[message.feedbackType!] = (acc[message.feedbackType!] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);

    transcriptData += `Topics engaged: ${Array.from(
      new Set(student.messages.map((message) => message.topicThread).filter(Boolean))
    ).join(", ")}\n`;
    transcriptData += `Question types used: ${JSON.stringify(questionTypeCounts)}\n`;
    transcriptData += `Feedback breakdown: ${JSON.stringify(feedbackCounts)}\n`;

    if (student.topicMastery.length > 0) {
      transcriptData += "Topic evidence:\n";
      student.topicMastery.forEach((mastery) => {
        transcriptData += `- ${mastery.topicThread}: ${mastery.status} (criteria: ${mastery.criteriamet}, rung: ${mastery.hintLadderRung})\n`;
      });
    }

    if (student.studentCheckpoints.length > 0) {
      transcriptData += "Checkpoint coverage:\n";
      student.studentCheckpoints.forEach((checkpoint) => {
        transcriptData += `- ${checkpoint.checkpointId}: ${checkpoint.status} (turnsSpent: ${checkpoint.turnsSpent})\n`;
      });
    }

    transcriptData += "Transcript excerpt log:\n";
    student.messages.forEach((message, index) => {
      const exchangeNumber =
        message.role === "assistant" ? Math.ceil((index + 1) / 2) : Math.ceil((index + 1) / 2);
      transcriptData += `[Exchange ${exchangeNumber}] ${message.role.toUpperCase()}: ${message.content}\n`;
    });

    transcriptData += "\n";
  }

  const prompt = `Analyze the following session data. Return the instructor teaching brief in the structured brief field and the complete student-by-outcome assessment matrix in the structured assessments field.\n\n${transcriptData}`;

  const reportStartedAt = Date.now();
  const generation = await generateText({
    model: anthropic(MODEL_PRIMARY),
    system: buildReportSystemPrompt(session.sessionPurpose ?? "pre_class"),
    prompt,
    output: Output.object({
      schema: instructorReportOutputSchema,
      name: "instructorTeachingBrief",
      description:
        "A concise instructor brief plus one complete formative assessment for every learner and configured outcome.",
    }),
    maxOutputTokens: 4096,
    providerOptions: {
      anthropic: {
        thinking: { type: "adaptive", display: "omitted" },
        effort: "low",
      },
    },
  });
  const { usage, finishReason } = generation;
  const generated = generation.output;
  const cleanReportText = redactInternalIdentifiers(generated.brief).replace(
    /[\u2014\u2013]/g,
    "-"
  );

  const statsObject = {
    exchanges: totalExchanges,
    misconceptions: totalMisconceptions,
    directAnswers: totalDirectAnswers,
    studentsCount: session.studentSessions.length,
    learnerContributions: session.studentSessions.reduce(
      (total, student) =>
        total + student.messages.filter((message) => message.role === "user").length,
      0
    ),
    messageCount: session.studentSessions.reduce(
      (total, student) => total + student.messages.length,
      0
    ),
  };
  const stats = JSON.stringify(statsObject);

  if (learningOutcomes.length > 0) {
    const studentSessionMap = new Map(
      session.studentSessions.map((student) => [student.id, student] as const)
    );
    const assessments = validateCompleteOutcomeAssessments({
      assessments: generated.assessments,
      studentSessionIds: session.studentSessions.map((student) => student.id),
      learningOutcomes,
    });

    await prisma.$transaction(async (transaction) => {
      await transaction.lOAssessment.deleteMany({
        where: { studentSession: { sessionId } },
      });

      for (const assessment of assessments) {
        const student = studentSessionMap.get(assessment.studentSessionId);
        if (!student) {
          throw new Error("Validated outcome assessment referred to an unknown learner session.");
        }
        const processMetrics = {
          hintRungs: Math.max(
            0,
            ...student.topicMastery.map((item) => item.hintLadderRung)
          ),
          misconceptionCount: student.misconceptions.length,
          misconceptionsResolved: student.misconceptions.filter(
            (item) => item.resolved
          ).length,
          checkpointsAddressed: student.studentCheckpoints.filter(
            (item) => item.status !== "unseen"
          ).length,
        };

        await transaction.lOAssessment.create({
          data: {
            studentSessionId: student.id,
            learningOutcome: assessment.learningOutcome,
            status: assessment.status,
            confidence: assessment.confidence,
            evidenceSummary: assessment.evidenceSummary.replace(
              /[\u2014\u2013]/g,
              "-"
            ),
            processMetrics: JSON.stringify(processMetrics),
          },
        });
      }
    });
  }

  await refreshFacilitationRecommendations(sessionId);
  const generatedAt = new Date();
  const structuredBrief = await buildStructuredTeachingBrief(sessionId, {
    generatedAt,
    modelId: MODEL_PRIMARY,
    stats: statsObject,
  });

  const report = await prisma.report.create({
    data: {
      sessionId,
      content: cleanReportText,
      structuredContent: JSON.stringify(structuredBrief),
      stats,
      schemaVersion: TEACHING_BRIEF_SCHEMA_VERSION,
      promptVersion: TEACHING_BRIEF_PROMPT_VERSION,
      modelProvider: "anthropic",
      modelId: MODEL_PRIMARY,
      reviewStateSummary: structuredBrief.instructorReview.state,
      generatedAt,
    },
  });

  await recordModelUsage({
    sessionId,
    studentSessionId:
      session.studentSessions.length === 1 ? session.studentSessions[0].id : null,
    operation: "instructor_report",
    model: MODEL_PRIMARY,
    usage: {
      inputTokens: usage.inputTokens ?? 0,
      cacheCreationInputTokens: usage.inputTokenDetails.cacheWriteTokens ?? 0,
      cacheReadInputTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      thinkingTokens: usage.outputTokenDetails.reasoningTokens ?? 0,
    },
    latencyMs: Date.now() - reportStartedAt,
    stopReason: finishReason,
  });

  return report;
}
