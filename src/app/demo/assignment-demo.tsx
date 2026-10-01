"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import ReactMarkdown from "react-markdown";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import { useVoiceConversation } from "@/components/chat/voice-conversation";
import { useRecordedVoiceInput } from "@/components/chat/recorded-voice";
import { RecordedVoiceControls } from "@/components/chat/recorded-voice-controls";
import { VoiceConversationControls } from "@/components/chat/voice-conversation-controls";
import { TranscriptionBenchmark } from "@/components/chat/transcription-benchmark";
import { isSubstantiveResponse } from "@/lib/attempt-tracker";
import { isHelpRequest } from "@/lib/learner-experience";
import {
  SYSTEMS_SOCIETY_DEMO,
  analyzeReasoning,
  getEvidenceBand,
  type DemoView,
  type ReasoningProfile,
} from "@/lib/demo/complex-systems-demo";
import {
  assignmentProgressLabel,
  deriveMilestoneProgress,
  type AssignmentProgressStatus,
  type MilestoneProgress,
} from "@/lib/demo/assignment-evidence-model";
import { DEMO_OPENING_MESSAGE } from "@/lib/demo/demo-opening";
import { DEMO_STATE_KEY } from "@/lib/demo/browser-state";
import { hasRelevantStudentEvidence } from "@/lib/demo/snapshot-calibration";
import { selectSkillPriority } from "@/lib/demo/instructor-skill-selection";
import {
  DEMO_CANONICAL_SKILL_STATUSES,
  DEMO_SKILL_RUBRIC,
  demoSkillScore,
  demoSkillStatusText,
} from "@/lib/demo/skill-rubric";
import { hasPotentialReviewableWork, type LearnerProgressReview } from "@/lib/demo/learner-progress-review";
import {
  cleanStudentWork,
  hasStudentWorkChanged,
  isReviewableStudentWork,
  MAX_STUDENT_WORK_CHARACTERS,
  MAX_STUDENT_WORK_QUESTION_CHARACTERS,
  type StudentWorkVersionView,
} from "@/lib/demo/student-work";

type DemoMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

type ConnectionMode = "starting" | "live" | "unavailable" | "worked";
type SupportPreference = "more" | "less";
type SupportMode = "adaptive" | "independent";
type LearnerTab = "conversation" | "work";
type StoredProgressReview = LearnerProgressReview & {
  id: string;
  clientRevision: string;
  anchorAfterMessageId: string;
};

const SKILL_TOKEN_PATTERN = /(#[A-Za-z][A-Za-z0-9_-]*)/g;
const CHAT_RESPONSE_TIMEOUT_MS = 30_000;
const SESSION_START_TIMEOUT_MS = 20_000;

type RestoredDemoRun = {
  studentSessionId: string;
  messages: DemoMessage[];
  workVersions: StudentWorkVersionView[];
  progressReviews: StoredProgressReview[];
  supportMode: SupportMode;
  supportRung: number;
  transferStart: number | null;
  selectedSystem: string | null;
  isFixture: boolean;
  draft: { content: string; question: string };
  submissions?: Array<{ id: string; versionNumber: number; submittedAt: string; content: string; reflection: string }>;
};

class DemoChatRequestError extends Error {
  constructor(message: string, readonly fatal = false) {
    super(message);
  }
}

async function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("CHAT_RESPONSE_TIMEOUT")),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function neutralDemoText(value: string) {
  return value.replace(/AI[_-]thena(?:[’']s)?/gi, "the AI coach");
}

function SkillText({ children }: { children: string }) {
  const value = neutralDemoText(children);
  return (
    <>
      {value.split(SKILL_TOKEN_PATTERN).map((part, index) =>
        part.startsWith("#") ? (
          <span key={`${part}-${index}`} className="font-semibold text-[#075dcc]">
            {part}
          </span>
        ) : (
          part
        )
      )}
    </>
  );
}

function skillLinkedMarkdown(value: string) {
  return neutralDemoText(value).replace(SKILL_TOKEN_PATTERN, "[$1](#skill-$1)");
}

function SkillMarkdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      components={{
        p: ({ children: paragraph }) => <p className="mb-3 last:mb-0">{paragraph}</p>,
        strong: ({ children: strong }) => <strong className="font-bold">{strong}</strong>,
        a: ({ href, children: link }) =>
          href?.startsWith("#skill-") ? (
            <span className="font-semibold text-[#075dcc]">{link}</span>
          ) : (
            <a href={href} className="text-[#075dcc] underline" target="_blank" rel="noreferrer">
              {link}
            </a>
          ),
      }}
    >
      {skillLinkedMarkdown(children)}
    </ReactMarkdown>
  );
}

type EvidenceSnapshot = {
  source: "live_ai_thena";
  isPreparedExample?: boolean;
  studentSessionId: string;
  generatedAt: string;
  learner: {
    name: string;
    startedAt: string;
    endedAt: string | null;
    summary: string | null;
  };
  support: {
    mode: SupportMode;
    rung: number;
    events: Array<{
      id: string;
      action: string;
      fromMode: string;
      toMode: string;
      fromRung: number;
      toRung: number;
      reason: string | null;
      createdAt: string;
    }>;
  };
  messages: Array<DemoMessage & {
    workVersionId: string | null;
    createdAt: string;
    topicThread: string | null;
    attemptNumber: number | null;
    isGenuineAttempt: boolean | null;
    mode: string | null;
    questionType: string | null;
    feedbackType: string | null;
    engagementFlag: string | null;
  }>;
  workVersionCount: number;
  workVersions: StudentWorkVersionView[];
  submissions: Array<{
    id: string;
    versionNumber: number;
    content: string;
    reflection: string;
    submittedAt: string;
    assessments: Array<{
      id: string;
      learningOutcome: string;
      proposedStatus: string;
      rationale: string;
      evidenceQuote: string | null;
      limitation: string;
      decision: string;
      decidedStatus: string | null;
      decisionNote: string | null;
    }>;
  }>;
  instructorCheckIns: Array<{ id: string; action: string; note: string | null; createdAt: string }>;
  outcomeHistory: Array<{ learningOutcome: string; status: string; confidence: string; createdAt: string }>;
  progressReviews: Array<{
    id: string;
    anchorMessageId: string | null;
    kind: string;
    criterion: string | null;
    nextMove: string;
    createdAt: string;
  }>;
  skillInterpretations: Array<{
    learningOutcome: string;
    evidenceReferences: Array<{ type: "exchange" | "draft"; id: string }>;
    supportCondition: string;
    nextOpportunity: string;
  }>;
  checkpoints: Array<{
    id: string;
    orderIndex: number;
    prompt: string;
    processLevel: string;
    status: string;
    turnsSpent: number;
    evidenceNotes: string | null;
    updatedAt: string | null;
  }>;
  misconceptions: Array<{
    id: string;
    description: string;
    studentMessage: string;
    resolved: boolean;
    severity: string;
    persistentlyUnresolved: boolean;
  }>;
  diagnostics: Array<{
    id: string;
    turnIndex: number;
    engagementFlag: string;
  }>;
  evidenceSignals: Array<{
    id: string;
    signalType: string;
    claim: string;
    status: string;
    confidenceLevel: string;
    confidenceRationale: string;
    limitations: string;
    missingEvidence: string;
    contradictoryEvidence: string;
    opportunitySummary: string;
    learningOutcomes: string[];
    citations: Array<{ citationType: string; quotedText: string }>;
  }>;
  loAssessments: Array<{
    learningOutcome: string;
    status: string;
    confidence: string;
    evidenceSummary: string | null;
    opportunity: string;
    applicationObserved: boolean | null;
  }>;
  teachingBrief: {
    formativeUse?: { statement?: string; gradingBoundary?: string };
    evidenceMap?: {
      items?: Array<{
        id: string;
        label: string;
        classificationLabel: string;
        confidence: { level: string; rationale: string };
        missingEvidence: string[];
        evidenceReferences: Array<{ quotedText: string }>;
      }>;
    };
    suggestedTeachingMoves?: Array<{
      id: string;
      whatToAddress: string;
      whyItMatters: string;
      confidence: string;
    }>;
  } | null;
  analysis: {
    status: "current" | "stale" | "incomplete" | "failed" | "unavailable";
    message: string;
    currentLearnerContributions: number;
    analyzedLearnerContributions: number | null;
    expectedOutcomeCount: number;
    interpretedOutcomeCount: number;
  };
  integrity: {
    complete: boolean;
    expectedLearnerContributions: number;
    persistedLearnerContributions: number;
    message: string;
  };
  usage: {
    requestCount: number;
    inputTokens: number;
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
    outputTokens: number;
    thinkingTokens: number;
    retries: number;
    averageLatencyMs: number;
    averageTimeToFirstTextMs: number | null;
    estimatedCostUsd: number;
    models: string[];
    pricingVersion: string;
  };
  reportError: string | null;
  limitations: string[];
};

const PROFILE_ITEMS: Array<{
  key: keyof ReasoningProfile;
  label: string;
  description: string;
}> = [
  {
    key: "explanatoryChallenge",
    label: "Clear question",
    description: "The decomposition has a specific explanatory purpose.",
  },
  {
    key: "agents",
    label: "Relevant agents",
    description: "The student identifies decision-making actors.",
  },
  {
    key: "attributes",
    label: "Relevant attributes",
    description: "Differences between agents are connected to the question.",
  },
  {
    key: "micro",
    label: "Micro level",
    description: "Individual actors and decisions are represented.",
  },
  {
    key: "meso",
    label: "Meso level",
    description: "Groups, stations, lines, or operating teams are represented.",
  },
  {
    key: "macro",
    label: "Macro level",
    description: "The wider network, institution, or rules are represented.",
  },
  {
    key: "crossLevelInteractions",
    label: "Connections across levels",
    description: "The response explains how one level affects another.",
  },
  {
    key: "usefulness",
    label: "Justified decomposition",
    description: "The student explains why this map helps answer the question.",
  },
];

const LEARNER_NEXT_STEPS: Partial<Record<keyof ReasoningProfile, string>> = {
  explanatoryChallenge:
    "Ask the student to state the question their decomposition is meant to answer, then explain how that question determines what belongs in the analysis.",
  agents:
    "Ask the student to identify the people who make consequential decisions in this system and explain why those actors matter to the question.",
  attributes:
    "Ask the student which differences between agents - such as destination, role, information, or mobility needs - could change their decisions.",
  micro:
    "Ask the student to identify the individual actors and decisions that belong at the micro level.",
  meso:
    "Ask the student to identify the relevant groups, stations, lines, or operating teams at the meso level.",
  macro:
    "Ask the student to identify the network, institutional rules, or city-wide conditions that belong at the macro level.",
  crossLevelInteractions:
    "Ask the student to trace one decision from the micro level into a station or line-level effect, then explain how a network-level rule shapes it in return.",
  usefulness:
    "Ask the student what this decomposition reveals that a simple list of subway components - or a different decomposition - would miss.",
};

function messageId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function initialMessages(): DemoMessage[] {
  return [];
}

export function AssignmentDemo() {
  const [view, setView] = useState<DemoView>("intro");
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [messages, setMessages] = useState<DemoMessage[]>(initialMessages);
  const [input, setInput] = useState("");
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>("starting");
  const [studentSessionId, setStudentSessionId] = useState<string | null>(null);
  const [capabilityToken, setCapabilityToken] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [supportLevel, setSupportLevel] = useState(1);
  const [supportMode, setSupportMode] = useState<SupportMode>("adaptive");
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  const [transferStart, setTransferStart] = useState<number | null>(null);
  const [selectedSystem, setSelectedSystem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [evidenceSnapshot, setEvidenceSnapshot] = useState<EvidenceSnapshot | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [isSampleRun, setIsSampleRun] = useState(false);
  const [progressReviews, setProgressReviews] = useState<StoredProgressReview[]>([]);
  const [progressReviewLoading, setProgressReviewLoading] = useState(false);
  const [pendingReviewAnchorId, setPendingReviewAnchorId] = useState<string | null>(null);
  const [progressReviewError, setProgressReviewError] = useState<string | null>(null);
  const [progressReviewNotice, setProgressReviewNotice] = useState<string | null>(null);
  const [newlyCreatedReviewId, setNewlyCreatedReviewId] = useState<string | null>(null);
  const [learnerTab, setLearnerTab] = useState<LearnerTab>("conversation");
  const [workDraft, setWorkDraft] = useState("");
  const [workQuestion, setWorkQuestion] = useState("");
  const [workVersions, setWorkVersions] = useState<StudentWorkVersionView[]>([]);
  const [workLoading, setWorkLoading] = useState(false);
  const [workReviewing, setWorkReviewing] = useState(false);
  const [workError, setWorkError] = useState<string | null>(null);
  const [discussionWorkVersionId, setDiscussionWorkVersionId] = useState<string | null>(null);
  const [rehydrated, setRehydrated] = useState(false);
  const [restoringRun, setRestoringRun] = useState(false);
  const [inspectRunId, setInspectRunId] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [sharedSubmissions, setSharedSubmissions] = useState<NonNullable<RestoredDemoRun["submissions"]>>([]);
  const [draftSaveStatus, setDraftSaveStatus] = useState<"saved" | "saving" | "error">("saved");
  const started = useRef(false);
  const sessionAttempt = useRef(0);
  const evidenceRequestInFlight = useRef(false);
  const draftSavedRef = useRef<string | null>(null);
  const draftCurrentRef = useRef("");
  const draftSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const syncFromBrowserHistory = () => {
      const url = new URL(window.location.href);
      const requestedView = url.searchParams.get("view");
      const nextView: DemoView =
        requestedView === "learner" || requestedView === "instructor"
          ? requestedView
          : requestedView === "reviewer"
            ? "instructor"
          : "intro";
      if (requestedView === "reviewer") {
        url.searchParams.set("view", "instructor");
        window.history.replaceState({ demoView: "instructor" }, "", url);
      }
      setView(nextView);
      setAssignmentOpen(url.searchParams.get("panel") === "assignment");
      setInspectRunId(url.searchParams.get("inspect"));
      setShareToken(url.searchParams.get("share"));
    };

    syncFromBrowserHistory();
    try {
      const currentUrl = new URL(window.location.href);
      const inspecting = currentUrl.searchParams.has("inspect");
      const sharing = currentUrl.searchParams.has("share");
      if (inspecting || sharing) {
        started.current = true;
        setRestoringRun(true);
      }
      const stored = inspecting || sharing ? null : window.sessionStorage.getItem(DEMO_STATE_KEY);
      if (stored) {
        const restored = JSON.parse(stored) as {
          messages?: DemoMessage[];
          studentSessionId?: string;
          capabilityToken?: string;
          supportLevel?: number;
          supportMode?: SupportMode;
          transferStart?: number | null;
          selectedSystem?: string | null;
          progressReview?: Omit<StoredProgressReview, "id" | "anchorAfterMessageId"> | null;
          progressReviews?: StoredProgressReview[];
          learnerTab?: LearnerTab;
          workDraft?: string;
          workQuestion?: string;
          discussionWorkVersionId?: string | null;
          isSampleRun?: boolean;
        };
        if (restored.studentSessionId && restored.capabilityToken) {
          const restoredMessages = restored.messages?.filter((message) => message.content) ?? initialMessages();
          const legacyReview = restored.progressReview;
          const legacyMessageCount = Number(legacyReview?.clientRevision?.split(":")[1]);
          const legacyAnchor = restoredMessages[legacyMessageCount - 1]?.id ?? restoredMessages.at(-1)?.id;
          const restoredReviews = restored.progressReviews ?? (
            legacyReview && legacyAnchor
              ? [{ ...legacyReview, id: messageId(), anchorAfterMessageId: legacyAnchor }]
              : []
          );
          setMessages(restoredMessages);
          setStudentSessionId(restored.studentSessionId);
          setCapabilityToken(restored.capabilityToken);
          setSupportLevel(restored.supportLevel ?? 1);
          setSupportMode(restored.supportMode ?? "adaptive");
          setTransferStart(restored.transferStart ?? null);
          setSelectedSystem(restored.selectedSystem ?? null);
          setProgressReviews(restoredReviews);
          setLearnerTab(restored.learnerTab === "work" ? "work" : "conversation");
          setWorkDraft(restored.workDraft ?? "");
          setWorkQuestion(restored.workQuestion ?? "");
          setDiscussionWorkVersionId(restored.discussionWorkVersionId ?? null);
          setIsSampleRun(Boolean(restored.isSampleRun));
          setRestoringRun(true);
          started.current = true;
        }
      }
    } catch {
      window.sessionStorage.removeItem(DEMO_STATE_KEY);
    }
    setRehydrated(true);
    window.addEventListener("popstate", syncFromBrowserHistory);
    return () => window.removeEventListener("popstate", syncFromBrowserHistory);
  }, []);

  useEffect(() => {
    if (
      !rehydrated ||
      restoringRun ||
      inspectRunId ||
      connectionMode !== "live" ||
      !studentSessionId ||
      !capabilityToken
    ) {
      return;
    }
    window.sessionStorage.setItem(
      DEMO_STATE_KEY,
      JSON.stringify({
        messages: messages.filter((message) => message.content),
        studentSessionId,
        capabilityToken,
        supportLevel,
        supportMode,
        transferStart,
        selectedSystem,
        progressReviews,
        learnerTab,
        workDraft,
        workQuestion,
        discussionWorkVersionId,
        isSampleRun,
      })
    );
  }, [
    rehydrated,
    restoringRun,
    inspectRunId,
    connectionMode,
    messages,
    studentSessionId,
    capabilityToken,
    supportLevel,
    supportMode,
    transferStart,
    selectedSystem,
    progressReviews,
    learnerTab,
    workDraft,
    workQuestion,
    discussionWorkVersionId,
    isSampleRun,
  ]);

  useEffect(() => {
    if (!rehydrated || !restoringRun || inspectRunId || shareToken || !studentSessionId || !capabilityToken) return;
    const controller = new AbortController();
    void fetch("/api/demo/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ studentSessionId, capabilityToken }),
    })
      .then(async (response) => {
        const data = (await response.json()) as { run?: RestoredDemoRun; error?: string };
        if (!response.ok || !data.run) throw new Error(data.error || "Your saved run could not be restored.");
        return data.run;
      })
      .then((run) => {
        if (controller.signal.aborted) return;
        setMessages(run.messages.length ? run.messages : [
          { id: messageId(), role: "assistant", content: DEMO_OPENING_MESSAGE },
        ]);
        setWorkVersions(run.workVersions);
        setProgressReviews(run.progressReviews);
        setSupportMode(run.supportMode);
        setSupportLevel(run.supportRung);
        setTransferStart(run.transferStart);
        setSelectedSystem(run.selectedSystem);
        setIsSampleRun(run.isFixture);
        setWorkDraft(run.draft.content);
        setWorkQuestion(run.draft.question);
        draftSavedRef.current = JSON.stringify([run.draft.content, run.draft.question]);
        setDraftSaveStatus("saved");
        setConnectionMode("live");
        setRestoringRun(false);
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Your saved run could not be restored.");
        setConnectionMode("unavailable");
        setRestoringRun(false);
      });
    return () => controller.abort();
  }, [rehydrated, restoringRun, inspectRunId, shareToken, studentSessionId, capabilityToken]);

  useEffect(() => {
    if (!rehydrated || !shareToken) return;
    const controller = new AbortController();
    void fetch(`/api/demo/shared/${encodeURIComponent(shareToken)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json()) as { run?: RestoredDemoRun; error?: string };
        if (!response.ok || !data.run) throw new Error(data.error || "This shared run could not be opened.");
        return data.run;
      })
      .then((run) => {
        if (controller.signal.aborted) return;
        setStudentSessionId(run.studentSessionId);
        setCapabilityToken(null);
        setMessages(run.messages);
        setWorkVersions(run.workVersions);
        setProgressReviews(run.progressReviews);
        setSupportMode(run.supportMode);
        setSupportLevel(run.supportRung);
        setTransferStart(run.transferStart);
        setSelectedSystem(run.selectedSystem);
        setIsSampleRun(run.isFixture);
        setWorkDraft(run.draft.content || run.workVersions[0]?.content || "");
        setWorkQuestion(run.draft.question || run.workVersions[0]?.focusQuestion || "");
        setSharedSubmissions(run.submissions ?? []);
        setConnectionMode("live");
        setRestoringRun(false);
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return;
        setEvidenceError(loadError instanceof Error ? loadError.message : "This shared run could not be opened.");
        setConnectionMode("unavailable");
        setRestoringRun(false);
      });
    return () => controller.abort();
  }, [rehydrated, shareToken]);

  useEffect(() => {
    if (!rehydrated || !inspectRunId || shareToken) return;
    const controller = new AbortController();
    void fetch(`/api/demo/workspace/runs/${encodeURIComponent(inspectRunId)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json()) as { run?: RestoredDemoRun; error?: string };
        if (!response.ok || !data.run) throw new Error(data.error || "This run could not be inspected.");
        return data.run;
      })
      .then((run) => {
        if (controller.signal.aborted) return;
        setStudentSessionId(run.studentSessionId);
        setCapabilityToken(null);
        setMessages(run.messages);
        setWorkVersions(run.workVersions);
        setProgressReviews(run.progressReviews);
        setSupportMode(run.supportMode);
        setSupportLevel(run.supportRung);
        setTransferStart(run.transferStart);
        setSelectedSystem(run.selectedSystem);
        setIsSampleRun(run.isFixture);
        setWorkDraft(run.draft.content);
        setWorkQuestion(run.draft.question);
        setConnectionMode("live");
        setRestoringRun(false);
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return;
        setEvidenceError(loadError instanceof Error ? loadError.message : "This run could not be inspected.");
        setRestoringRun(false);
      });
    return () => controller.abort();
  }, [rehydrated, inspectRunId, shareToken]);

  useEffect(() => {
    if (connectionMode !== "live" || !studentSessionId || !capabilityToken || restoringRun) return;
    const controller = new AbortController();
    setWorkLoading(true);
    void fetch("/api/demo/work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ action: "list", studentSessionId, capabilityToken }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Saved draft versions could not be loaded.");
        return response.json() as Promise<{ versions: StudentWorkVersionView[] }>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setWorkVersions(data.versions);
        setWorkDraft((current) => current || (draftSavedRef.current === null ? data.versions[0]?.content : "") || "");
        setWorkQuestion((current) => current || (draftSavedRef.current === null ? data.versions[0]?.focusQuestion : "") || "");
        setDiscussionWorkVersionId((current) =>
          current && !data.versions.some((version) => version.id === current) ? null : current
        );
      })
      .catch((loadError) => {
        if (!controller.signal.aborted) {
          setWorkError(loadError instanceof Error ? loadError.message : "Saved drafts could not be loaded.");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setWorkLoading(false); });
    return () => controller.abort();
  }, [connectionMode, studentSessionId, capabilityToken, restoringRun]);

  useEffect(() => {
    draftCurrentRef.current = JSON.stringify([workDraft, workQuestion]);
  }, [workDraft, workQuestion]);
  useEffect(() => {
    if (connectionMode !== "live" || restoringRun || inspectRunId || !studentSessionId || !capabilityToken) return;
    const draftKey = JSON.stringify([workDraft, workQuestion]);
    if (draftKey === draftSavedRef.current) return;
    setDraftSaveStatus("saving");
    const timer = setTimeout(() => {
      draftSaveQueueRef.current = draftSaveQueueRef.current.catch(() => undefined).then(async () => {
        const response = await fetch("/api/demo/draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studentSessionId, capabilityToken, content: workDraft, question: workQuestion }),
        });
        const data = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(data.error || "Your work could not be saved.");
        draftSavedRef.current = draftKey;
        if (draftCurrentRef.current === draftKey) setDraftSaveStatus("saved");
      }).catch(() => {
        if (draftCurrentRef.current === draftKey) setDraftSaveStatus("error");
      });
    }, 850);
    return () => clearTimeout(timer);
  }, [connectionMode, restoringRun, inspectRunId, studentSessionId, capabilityToken, workDraft, workQuestion]);

  function navigateToView(nextView: DemoView) {
    const url = new URL(window.location.href);
    if (nextView === "intro") url.searchParams.delete("view");
    else url.searchParams.set("view", nextView);
    url.searchParams.delete("panel");
    window.history.pushState({ demoView: nextView }, "", url);
    setView(nextView);
    setAssignmentOpen(false);
    window.scrollTo(0, 0);
  }

  function openAssignment() {
    const url = new URL(window.location.href);
    url.searchParams.set("panel", "assignment");
    window.history.pushState(
      { demoView: view, assignmentOpen: true },
      "",
      url
    );
    setAssignmentOpen(true);
  }

  function closeAssignment() {
    if (window.history.state?.assignmentOpen) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("panel");
    window.history.replaceState({ demoView: view }, "", url);
    setAssignmentOpen(false);
  }

  const learnerMessages = useMemo(
    () => messages.filter((message) => message.role === "user"),
    [messages]
  );
  const progressReviewRevision = `${learnerMessages.length}:${messages.filter((message) => message.content).length}:${supportMode}:${supportLevel}`;
  const progressReview = progressReviews.at(-1) ?? null;
  const messagesSinceReview = progressReview
    ? learnerMessages.slice(progressReview.learnerContributions)
    : [];
  const hasNewReviewableWork = messagesSinceReview.some((message) =>
    hasPotentialReviewableWork(message.content)
  );
  const progressReviewCurrent = Boolean(progressReview && !hasNewReviewableWork);

  useEffect(() => {
    setNewlyCreatedReviewId(null);
  }, [learnerTab]);

  useEffect(() => {
    setEvidenceSnapshot((current) => {
      if (
        !current ||
        (current.analysis.currentLearnerContributions === learnerMessages.length &&
          current.workVersionCount === workVersions.length)
      ) {
        return current;
      }
      return null;
    });
  }, [learnerMessages.length, workVersions.length]);
  const firstProfile = useMemo(
    () => analyzeReasoning(learnerMessages[0]?.content ?? ""),
    [learnerMessages]
  );
  const currentProfile = useMemo(
    () => analyzeReasoning(learnerMessages.map((message) => message.content).join("\n")),
    [learnerMessages]
  );
  const transferProfile = useMemo(() => {
    if (transferStart === null) return null;
    return analyzeReasoning(
      learnerMessages
        .slice(transferStart)
        .map((message) => message.content)
        .join("\n")
    );
  }, [learnerMessages, transferStart]);

  async function prepareLiveSession() {
    if (started.current) return;
    started.current = true;
    const attempt = ++sessionAttempt.current;
    setMessages([
      { id: messageId(), role: "assistant", content: DEMO_OPENING_MESSAGE },
    ]);
    setConnectionMode("starting");
    setError(null);
    try {
      const response = await fetchWithTimeout(
        "/api/demo/start",
        { method: "POST" },
        SESSION_START_TIMEOUT_MS
      );
      const data = await response.json();
      if (attempt !== sessionAttempt.current) return;
      if (data.mode === "live" && data.studentSessionId && data.capabilityToken) {
        setStudentSessionId(data.studentSessionId);
        setCapabilityToken(data.capabilityToken);
        draftSavedRef.current = JSON.stringify(["", ""]);
        setConnectionMode("live");
      } else {
        setConnectionMode("unavailable");
        setError(
          data.message ||
            "Live AI is unavailable on this server. You can still inspect the pre-recorded example."
        );
      }
    } catch (sessionError) {
      if (attempt !== sessionAttempt.current) return;
      setConnectionMode("unavailable");
      setError(
        sessionError instanceof DOMException && sessionError.name === "AbortError"
          ? "The live connection took too long to respond. Please try connecting again."
          : sessionError instanceof Error
            ? sessionError.message
            : "Live AI is unavailable on this server."
      );
    }
  }

  useEffect(() => {
    if (
      view === "learner" &&
      connectionMode === "starting" &&
      rehydrated &&
      !started.current
    ) {
      void prepareLiveSession();
    }
  }, [view, connectionMode, rehydrated]);

  function retryLiveSession() {
    started.current = false;
    setStudentSessionId(null);
    setCapabilityToken(null);
    void prepareLiveSession();
  }

  function startLearnerExperience() {
    window.sessionStorage.removeItem(DEMO_STATE_KEY);
    draftSavedRef.current = null;
    started.current = false;
    setMessages(initialMessages());
    setInput("");
    setConnectionMode("starting");
    setStudentSessionId(null);
    setCapabilityToken(null);
    setIsSending(false);
    setSupportLevel(1);
    setSupportMode("adaptive");
    setSupportNotice(null);
    setTransferStart(null);
    setSelectedSystem(null);
    setError(null);
    setEvidenceSnapshot(null);
    setProgressReviews([]);
    setPendingReviewAnchorId(null);
    setProgressReviewError(null);
    setProgressReviewNotice(null);
    setLearnerTab("conversation");
    setWorkDraft("");
    setWorkQuestion("");
    setWorkVersions([]);
    setWorkError(null);
    setDiscussionWorkVersionId(null);
    setIsSampleRun(false);
    setEvidenceError(null);
    navigateToView("learner");
    void prepareLiveSession();
  }

  function loadWorkedExample() {
    started.current = false;
    setStudentSessionId(null);
    setCapabilityToken(null);
    setInput("");
    setMessages(
      SYSTEMS_SOCIETY_DEMO.workedConversation.map((message) => ({
        id: messageId(),
        role: message.role,
        content: message.content,
      }))
    );
    setConnectionMode("worked");
    setSupportLevel(3);
    setSupportMode("adaptive");
    setTransferStart(null);
    setSelectedSystem(SYSTEMS_SOCIETY_DEMO.sampleSystem);
    setError(null);
    setEvidenceSnapshot(null);
    setProgressReviews([]);
    setPendingReviewAnchorId(null);
    setProgressReviewError(null);
    setProgressReviewNotice(null);
    setLearnerTab("conversation");
    setWorkDraft("");
    setWorkQuestion("");
    setWorkVersions([]);
    setWorkError(null);
    setDiscussionWorkVersionId(null);
    setIsSampleRun(false);
    setEvidenceError(null);
    navigateToView("learner");
  }

  async function sendMessage(
    content: string,
    options?: {
      supportPreference?: SupportPreference;
      notice?: string;
      controlAction?: "more_support";
      hideUserMessage?: boolean;
      workVersionId?: string;
      responseMode?: "voice";
      preserveDraft?: boolean;
      onPartialReply?: (partial: string) => void;
    }
  ) {
    const clean = content.trim();
    if ((!clean && !options?.controlAction) || isSending || connectionMode !== "live") return;

    const nextMessages = options?.hideUserMessage
      ? messages
      : [
          ...messages,
          { id: messageId(), role: "user" as const, content: clean },
        ];
    setMessages(nextMessages);
    if (!options?.preserveDraft) setInput("");
    setIsSending(true);
    setProgressReviewNotice(null);
    if (options?.notice) setSupportNotice(options.notice);
    setError(null);

    const assistantId = messageId();
    let assistantText = "";
    setMessages((current) => [
      ...current,
      { id: assistantId, role: "assistant", content: "" },
    ]);

    if (studentSessionId && capabilityToken) {
      const requestController = new AbortController();
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: requestController.signal,
          body: JSON.stringify({
            studentSessionId,
            capabilityToken,
            supportPreference:
              options?.supportPreference ??
              (supportMode === "independent" ? "less" : undefined),
            controlAction: options?.controlAction,
            workVersionId: options?.workVersionId,
            responseMode: options?.responseMode,
            messages: nextMessages.map(({ role, content: messageContent }) => ({
              role,
              content: messageContent,
            })),
          }),
        });

        if (!response.ok) {
          const failure = await response.json().catch(() => ({}));
          throw new DemoChatRequestError(
            failure.error?.replace(/AI_thena(?:’s)?/g, "The AI coach") ||
              "The AI coach could not respond. Please try again.",
            failure.code === "MODEL_ACCESS" ||
              failure.code === "MODEL_CREDITS" ||
              failure.code === "MODEL_NOT_CONFIGURED"
          );
        }
        if (!response.body) {
          throw new DemoChatRequestError(
            "The AI coach returned no response. Please try again."
          );
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let done = false;
        let receivedText = false;
        while (!done) {
          const result = await readWithTimeout(reader, CHAT_RESPONSE_TIMEOUT_MS);
          done = result.done;
          if (result.value) {
            const chunk = decoder.decode(result.value, { stream: !done });
            assistantText += chunk;
            if (chunk) receivedText = true;
            if (chunk && options?.responseMode === "voice") options.onPartialReply?.(assistantText);
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + chunk }
                  : message
              )
            );
          }
        }
        if (!receivedText) {
          throw new DemoChatRequestError(
            "The AI coach returned an empty response. Please try again."
          );
        }
        if (!assistantText.trim()) throw new DemoChatRequestError("The AI coach returned an empty response. Please try again.");
        if (options?.workVersionId) setDiscussionWorkVersionId(null);
        if (options?.controlAction === "more_support") {
          setSupportMode("adaptive");
          setSupportLevel((level) => Math.min(level + 1, 6));
          setSupportNotice(
            "The coach added one smaller step. Adaptive support is now active."
          );
        } else if (supportMode === "independent") {
          if (options?.workVersionId || isHelpRequest(clean)) {
            setSupportMode("adaptive");
            setSupportLevel((level) => Math.min(level + 1, 6));
            setSupportNotice(
              "Independent attempt paused. Because you asked for help, the coach added one smaller step."
            );
          } else if (isSubstantiveResponse(clean)) {
            setSupportMode("adaptive");
            setSupportNotice(
              "Independent attempt complete. The coach has responded to your attempt, and adaptive support is active again."
            );
          } else {
            setSupportNotice(
              "Independent attempt is still active. Make a first attempt, or choose more support."
            );
          }
        }
      } catch (chatError) {
        requestController.abort();
        if (options?.controlAction === "more_support") {
          setSupportNotice(
            "The support level did not change. Please try again."
          );
        }
        const fatal =
          chatError instanceof DemoChatRequestError && chatError.fatal;
        if (fatal) setConnectionMode("unavailable");
        setMessages((current) =>
          current.filter((message) => message.id !== assistantId)
        );
        setError(
          chatError instanceof Error && chatError.message === "CHAT_RESPONSE_TIMEOUT"
            ? "The reply took too long. Your session is still available - please try again."
            : chatError instanceof Error
            ? chatError.message
            : "The live AI response failed. No simulated response has been substituted."
        );
        return null;
      } finally {
        setIsSending(false);
      }
      return assistantText;
    }
  }

  async function beginReducedSupportCheck() {
    if (
      isSending ||
      connectionMode !== "live" ||
      !studentSessionId ||
      !capabilityToken
    ) return;

    setIsSending(true);
    setSupportNotice("Switching to an independent attempt...");
    setError(null);
    try {
      const response = await fetch("/api/demo/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentSessionId,
          capabilityToken,
          action: "reduce",
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "The support level could not be changed.");
      }
      if (transferStart === null) setTransferStart(learnerMessages.length);
      setSupportMode("independent");
      setSupportLevel(data.supportRung);
      setSupportNotice(data.notice);
    } catch (supportError) {
      setSupportNotice(null);
      setError(
        supportError instanceof Error
          ? supportError.message
          : "The support level could not be changed."
      );
    } finally {
      setIsSending(false);
    }
  }

  function requestMoreSupport() {
    void sendMessage(
      "",
      {
        supportPreference: "more",
        controlAction: "more_support",
        hideUserMessage: true,
        notice: "The coach is adding one smaller step...",
      }
    );
  }

  function chooseSystem(system: string) {
    const clean = system.trim();
    if (!clean) return;
    setSelectedSystem(clean);
    if (studentSessionId && capabilityToken) {
      void fetch("/api/demo/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentSessionId, capabilityToken, selectedSystem: clean }),
      });
    }
    void sendMessage(
      `I’m considering ${clean}. Would it work as a complex social system for this assignment?`
    );
  }

  async function requestProgressReview() {
    if (
      connectionMode !== "live" ||
      !studentSessionId ||
      !capabilityToken ||
      learnerMessages.length === 0 ||
      isSending ||
      progressReviewLoading
    ) return;

    if (progressReviewCurrent && progressReview) {
      setProgressReviewNotice(messagesSinceReview.length > 0
        ? "Your last review is still the useful one. Share a new attempt or revision when you are ready for an update."
        : null);
      document.getElementById(`learner-progress-review-${progressReview.id}`)?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      return;
    }

    const anchorAfterMessageId = messages.filter((message) => message.content).at(-1)?.id;
    if (!anchorAfterMessageId) return;
    setPendingReviewAnchorId(anchorAfterMessageId);
    setProgressReviewLoading(true);
    setProgressReviewError(null);
    setProgressReviewNotice(null);
    try {
      const response = await fetch("/api/demo/progress-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentSessionId,
          capabilityToken,
          expectedLearnerContributions: learnerMessages.length,
        }),
      });
      const data = (await response.json()) as LearnerProgressReview & {
        id?: string;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || "The coach could not review your progress.");
      }
      const reviewId = data.id ?? messageId();
      setNewlyCreatedReviewId(reviewId);
      setProgressReviews((current) => [...current, {
        ...data,
        id: reviewId,
        clientRevision: progressReviewRevision,
        anchorAfterMessageId,
      }]);
    } catch (reviewError) {
      setProgressReviewError(
        reviewError instanceof Error
          ? reviewError.message
          : "The coach could not review your progress."
      );
    } finally {
      setPendingReviewAnchorId(null);
      setProgressReviewLoading(false);
    }
  }

  async function reviewStudentWork(versionId?: string, revisionReason?: string) {
    if (
      connectionMode !== "live" ||
      !studentSessionId ||
      !capabilityToken ||
      workReviewing
    ) return;
    if (!versionId && !isReviewableStudentWork(workDraft)) {
      setWorkError(`Paste at least 50 characters of your own work, up to ${MAX_STUDENT_WORK_CHARACTERS} characters.`);
      return;
    }
    if (workQuestion.trim().length > MAX_STUDENT_WORK_QUESTION_CHARACTERS) {
      setWorkError("Please shorten your feedback question.");
      return;
    }

    setWorkReviewing(true);
    setWorkError(null);
    try {
      const response = await fetch("/api/demo/work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          studentSessionId,
          capabilityToken,
          ...(versionId
            ? { versionId }
            : { content: cleanStudentWork(workDraft), focusQuestion: workQuestion.trim(), revisionReason: revisionReason?.trim() }),
        }),
      });
      const data = (await response.json()) as {
        version?: StudentWorkVersionView;
        error?: string;
      };
      if (data.version) {
        const version = data.version;
        setWorkVersions((current) => [
          version,
          ...current.filter((item) => item.id !== version.id),
        ].sort((left, right) => right.versionNumber - left.versionNumber));
        setWorkQuestion(version.focusQuestion);
        setEvidenceSnapshot(null);
      }
      if (!response.ok) {
        throw new Error(data.error || "The coach could not review this draft.");
      }
    } catch (reviewError) {
      setWorkError(
        reviewError instanceof Error
          ? reviewError.message
          : "The coach could not review this draft. Please try again."
      );
    } finally {
      setWorkReviewing(false);
    }
  }

  function discussWorkFeedback(version: StudentWorkVersionView) {
    setDiscussionWorkVersionId(version.id);
    setInput(`Can we talk through the feedback on my work (version ${version.versionNumber})? I want to decide what to change and why, without having the section rewritten for me.`);
    setLearnerTab("conversation");
  }

  const refreshInstructorSnapshot = useCallback(async () => {
    if (
      connectionMode !== "live" ||
      !studentSessionId ||
      (!capabilityToken && !inspectRunId && !shareToken) ||
      evidenceRequestInFlight.current
    ) {
      return;
    }

    evidenceRequestInFlight.current = true;
    setEvidenceLoading(true);
    setEvidenceError(null);
    try {
      const response = await fetch("/api/demo/evidence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentSessionId,
          capabilityToken,
          shareToken,
          expectedLearnerContributions: learnerMessages.length,
        }),
      });
      const snapshot = (await response.json()) as EvidenceSnapshot & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(
          snapshot.error || "The AI coach could not load the evidence."
        );
      }
      setEvidenceSnapshot(snapshot);
    } catch (snapshotError) {
      setEvidenceError(
        snapshotError instanceof Error
          ? snapshotError.message
          : "The AI coach could not prepare the instructor view."
      );
    } finally {
      evidenceRequestInFlight.current = false;
      setEvidenceLoading(false);
    }
  }, [
    capabilityToken,
    inspectRunId,
    shareToken,
    connectionMode,
    learnerMessages.length,
    studentSessionId,
  ]);

  useEffect(() => {
    if (
      rehydrated &&
      view === "instructor" &&
      connectionMode === "live" &&
      studentSessionId &&
      (capabilityToken || inspectRunId || shareToken) &&
      !evidenceSnapshot &&
      !evidenceError
    ) {
      void refreshInstructorSnapshot();
    }
  }, [
    capabilityToken,
    inspectRunId,
    shareToken,
    connectionMode,
    evidenceError,
    evidenceSnapshot,
    learnerMessages.length,
    workVersions.length,
    refreshInstructorSnapshot,
    rehydrated,
    studentSessionId,
    view,
  ]);

  function openInstructor() {
    if (view !== "instructor") navigateToView("instructor");
    void refreshInstructorSnapshot();
  }

  function resetDemo() {
    window.sessionStorage.removeItem(DEMO_STATE_KEY);
    draftSavedRef.current = null;
    started.current = false;
    sessionAttempt.current += 1;
    navigateToView("intro");
    setMessages(initialMessages());
    setInput("");
    setConnectionMode("starting");
    setStudentSessionId(null);
    setCapabilityToken(null);
    setIsSending(false);
    setSupportLevel(1);
    setSupportMode("adaptive");
    setSupportNotice(null);
    setTransferStart(null);
    setSelectedSystem(null);
    setError(null);
    setEvidenceSnapshot(null);
    setProgressReviews([]);
    setPendingReviewAnchorId(null);
    setProgressReviewLoading(false);
    setProgressReviewError(null);
    setProgressReviewNotice(null);
    setLearnerTab("conversation");
    setWorkDraft("");
    setWorkQuestion("");
    setWorkVersions([]);
    setWorkLoading(false);
    setWorkReviewing(false);
    setWorkError(null);
    setDiscussionWorkVersionId(null);
    setIsSampleRun(false);
    setEvidenceLoading(false);
    setEvidenceError(null);
    setAssignmentOpen(false);
  }

  const hasDesktopRail = view === "instructor" ||
    (view === "learner" && !restoringRun && !((inspectRunId || shareToken) && evidenceError && connectionMode !== "live"));

  return (
    <main className="min-h-screen bg-[#f5f3ee] text-[#242421]">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_top_left,rgba(20,112,119,0.09),transparent_36%),radial-gradient(circle_at_85%_16%,rgba(197,148,77,0.12),transparent_30%)]" />
      <div className={`relative min-h-screen w-full pb-12 ${hasDesktopRail ? "lg:ml-24 lg:w-[calc(100%-6rem)]" : "mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10"}`}>
        <header className={`flex h-16 items-center justify-between border-b border-[#dce4e2] bg-white/65 ${view !== "intro" ? `px-4 sm:px-6 ${hasDesktopRail ? "lg:hidden" : "lg:px-8"}` : ""}`}>
          <span className="font-serif text-[25px] tracking-[-0.035em] text-[#173e43]" aria-label="AI_thena">AI<span className="text-[#5e9f9e]">_</span>thena</span>
          {view !== "intro" ? (
            <DemoOptionsMenu inspectRunId={inspectRunId} shareToken={shareToken} onReset={resetDemo} />
          ) : null}
        </header>

        {view === "intro" ? (
          <IntroView
            onStart={startLearnerExperience}
            onAssignment={openAssignment}
          />
        ) : (
          <>
            {view === "instructor" ? <DemoSideNavigation
              activeView="instructor"
              onAssignment={() => navigateToView("learner")}
              onInstructor={() => void openInstructor()}
              inspectRunId={inspectRunId}
              shareToken={shareToken}
              onReset={resetDemo}
            /> : null}
            {inspectRunId ? <p className="mx-auto max-w-[1160px] py-5 text-xs font-semibold text-[#155f64]">Read-only saved run · The colleague demo remains separate</p> : null}
            {shareToken ? <p className="mx-auto mb-6 max-w-[1260px] rounded-xl bg-[#edf6f4] px-4 py-3 text-xs font-semibold text-[#315c55]">Read-only sample · You can explore the learner and instructor views, but changes are disabled.</p> : null}
            {restoringRun ? <p className="mx-auto max-w-[1160px] rounded-2xl bg-white p-8 text-sm text-[#62625c]" role="status">Loading the saved run from the database...</p> : null}
            {!restoringRun && inspectRunId && workDraft ? (
              <details className="mx-auto mb-5 max-w-[1160px] rounded-2xl bg-white px-6 py-4 ring-1 ring-black/7">
                <summary className="cursor-pointer text-xs font-bold text-[#155f64]">Saved work in progress (not yet shared for feedback)</summary>
                <p className="mt-3 text-xs leading-5 text-[#777770]">This text is available for the owner to recover, but it is not used to assess the student until they choose to share it for feedback.</p>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#4c534f]">{workDraft}</p>
              </details>
            ) : null}
            {!restoringRun && (inspectRunId || shareToken) && evidenceError && connectionMode !== "live" ? (
              <section className="mx-auto max-w-3xl rounded-2xl bg-white p-8 ring-1 ring-black/7">
                <h2 className="font-serif text-2xl">{shareToken ? "This shared run could not be opened" : "This saved run could not be opened"}</h2>
                <p className="mt-3 text-sm text-[#62625c]">{evidenceError}</p>
                <a href={shareToken ? "/demo" : "/demo/workspace"} className="mt-5 inline-block text-sm font-semibold text-[#155f64] underline">{shareToken ? "Open a fresh demo" : "Return to the demo workspace"}</a>
              </section>
            ) : null}
            {!restoringRun && !((inspectRunId || shareToken) && evidenceError && connectionMode !== "live") && view === "learner" ? (
              <LearnerView
                studentSessionId={studentSessionId}
                capabilityToken={capabilityToken}
                messages={messages}
                input={input}
                connectionMode={connectionMode}
                isSending={isSending}
                error={error}
                learnerMessageCount={learnerMessages.length}
                supportMode={supportMode}
                supportNotice={supportNotice}
                progressReviews={progressReviews}
                progressReviewCurrent={progressReviewCurrent}
                newlyCreatedReviewId={newlyCreatedReviewId}
                progressReviewLoading={progressReviewLoading}
                pendingReviewAnchorId={pendingReviewAnchorId}
                progressReviewError={progressReviewError}
                progressReviewNotice={progressReviewNotice}
                selectedSystem={selectedSystem}
                learnerTab={learnerTab}
                workDraft={workDraft}
                workQuestion={workQuestion}
                workVersions={workVersions}
                workLoading={workLoading}
                workReviewing={workReviewing}
                workError={workError}
                draftSaveStatus={draftSaveStatus}
                isSampleRun={isSampleRun}
                readOnly={Boolean(shareToken)}
                sharedSubmissions={sharedSubmissions}
                discussionWorkVersion={workVersions.find((version) => version.id === discussionWorkVersionId) ?? null}
                onLearnerTab={setLearnerTab}
                onWorkDraft={setWorkDraft}
                onWorkQuestion={setWorkQuestion}
                onReviewWork={(versionId, revisionReason) => void reviewStudentWork(versionId, revisionReason)}
                onFinalSubmission={() => setEvidenceSnapshot(null)}
                onDiscussWork={discussWorkFeedback}
                onDismissWorkDiscussion={() => setDiscussionWorkVersionId(null)}
                onInput={setInput}
                onSend={(content) => sendMessage(content, discussionWorkVersionId ? { workVersionId: discussionWorkVersionId } : undefined)}
                onVoiceSend={(content, onPartialReply) => sendMessage(content, { responseMode: "voice", preserveDraft: true, workVersionId: discussionWorkVersionId ?? undefined, onPartialReply })}
                onMoreSupport={requestMoreSupport}
                onReducedSupport={beginReducedSupportCheck}
                onProgressReview={() => void requestProgressReview()}
                onSelectSystem={chooseSystem}
                onAssignment={openAssignment}
                onWorked={loadWorkedExample}
                onRetry={retryLiveSession}
                onInstructor={() => void openInstructor()}
                inspectRunId={inspectRunId}
                shareToken={shareToken}
                onReset={resetDemo}
              />
            ) : !restoringRun && !((inspectRunId || shareToken) && evidenceError && connectionMode !== "live") ? (
              <div className="px-4 sm:px-6 lg:px-8">
              <p className="mx-auto mb-6 max-w-[1160px] pt-6 text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">Instructor workspace</p>
              <InstructorView
                messages={messages}
                firstProfile={firstProfile}
                currentProfile={currentProfile}
                transferProfile={transferProfile}
                connectionMode={connectionMode}
                supportLevel={supportLevel}
                supportMode={supportMode}
                selectedSystem={selectedSystem}
                workVersions={workVersions}
                workLoading={workLoading}
                evidenceSnapshot={evidenceSnapshot}
                evidenceLoading={evidenceLoading}
                evidenceError={evidenceError}
                onWorked={loadWorkedExample}
                onLearner={() => inspectRunId ? window.location.assign("/demo/workspace") : navigateToView("learner")}
                onRefresh={() => void refreshInstructorSnapshot()}
                onAssignment={openAssignment}
                returnToWorkspace={Boolean(inspectRunId)}
              />
              </div>
            ) : null}
          </>
        )}
      </div>
      {assignmentOpen ? <AssignmentBrief onClose={closeAssignment} /> : null}
    </main>
  );
}

function IntroView({
  onStart,
  onAssignment,
}: {
  onStart: () => void;
  onAssignment: () => void;
}) {
  return (
    <div className="mx-auto max-w-[1180px] pb-20 pt-12 sm:pt-16 lg:pt-20">
      <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)] lg:gap-20">
        <section>
          <p className="mb-6 inline-flex rounded-full bg-[#146e73]/10 px-3 py-1.5 text-xs font-bold text-[#146e73]">
            Interactive assignment-support demo
          </p>
          <h1 className="max-w-[820px] font-serif text-[clamp(2.75rem,5.4vw,5.25rem)] leading-[0.98] tracking-[-0.045em] text-[#252521]">
            See how AI could support a learner with an assignment - without doing it for them.
          </h1>
          <p className="mt-7 max-w-2xl text-[18px] leading-8 text-[#62625c]">
            Imagine you are a learner taking <strong className="font-semibold text-[#252521]">Systems &amp; Society</strong>. You are completing your first assignment: choose a complex social system from the real world and analyse it.
          </p>
          <p className="mt-4 max-w-2xl text-[18px] leading-8 text-[#62625c]">
            Begin wherever a learner genuinely might: make sense of the instructions, understand the concepts and skills, choose or check a system, or discuss an idea already in progress. You can choose any suitable system - or use the New York City subway as an optional sample.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={onStart}
              className="inline-flex min-h-14 items-center justify-center rounded-full bg-[#155f64] px-7 text-sm font-bold text-white shadow-[0_18px_45px_rgba(21,95,100,0.22)] transition hover:-translate-y-0.5 hover:bg-[#104f53]"
            >
              Begin as the learner
              <span aria-hidden className="ml-3 text-lg">→</span>
            </button>
          </div>
          <button type="button" onClick={onAssignment} className="mt-4 text-xs font-semibold text-[#5e6763] underline decoration-black/20 underline-offset-4 hover:text-[#155f64]">
            Review the assignment instructions first
          </button>
          <p className="mt-4 text-xs text-[#777770]">About 10 minutes · type freely · no account or preparation</p>
          <p className="mt-4 max-w-2xl text-xs leading-5 text-[#777770]">This demo shows one assignment-stage journey. The larger product is intended to connect preparation before class, activity during class, and assignment work afterward; those other stages are not simulated here.</p>
        </section>

        <aside className="overflow-hidden rounded-[28px] bg-[#242a29] text-white shadow-[0_32px_80px_rgba(40,40,35,0.18)]">
          <div className="border-b border-white/10 p-7 sm:p-8">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9ed2cf]">The scenario</p>
            <h2 className="mt-3 font-serif text-3xl leading-tight tracking-[-0.025em]">Your first Systems &amp; Society assignment</h2>
          </div>
          <dl className="grid grid-cols-2 gap-px bg-white/10">
            <ScenarioItem number="01" label="Course" value="Systems & Society" />
            <ScenarioItem number="02" label="Assignment" value="Analyse a complex social system" />
            <ScenarioItem number="03" label="System" value="The student chooses" />
            <ScenarioItem number="04" label="Assessed skills" value="Four learning outcomes + #Audience" />
          </dl>
          <div className="bg-[#1d2221] p-7 sm:p-8">
            <p className="flex gap-3 text-sm leading-6 text-white/76">
              <span aria-hidden className="mt-0.5 text-[#d6ad68]">✦</span>
              <span>
                The AI coach will ask you to think first, provide only the support you need, and help you improve your reasoning. It will not write the assignment.
              </span>
            </p>
            <p className="mt-5 border-t border-white/10 pt-5 text-sm leading-6 text-white/60">
              Afterwards, you can see what an instructor could learn from the conversation and any work the student shared. The student can then keep working.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function AssignmentBrief({ onClose }: { onClose: () => void }) {
  const [activeOutcomeId, setActiveOutcomeId] = useState<string>(
    SYSTEMS_SOCIETY_DEMO.outcomes[0].id
  );
  const activeOutcome =
    SYSTEMS_SOCIETY_DEMO.outcomes.find(
      (outcome) => outcome.id === activeOutcomeId
    ) ?? SYSTEMS_SOCIETY_DEMO.outcomes[0];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6">
      <button
        type="button"
        aria-label="Close assignment instructions"
        onClick={onClose}
        className="absolute inset-0 bg-[#18201f]/60 backdrop-blur-sm"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="assignment-brief-title"
        className="relative z-10 max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-t-[28px] bg-[#fbfaf7] shadow-2xl sm:rounded-[28px]"
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-6 border-b border-black/8 bg-[#fbfaf7]/95 px-6 py-5 backdrop-blur sm:px-9">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.13em] text-[#155f64]">Full assignment · source of truth</p>
            <h2 id="assignment-brief-title" className="mt-2 font-serif text-3xl tracking-[-0.025em]">Assignment 1 · Complex social-system analysis</h2>
          </div>
          <button type="button" onClick={onClose} className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-[#eeece6] text-xl text-[#55554f] hover:bg-[#e4e1d8]" aria-label="Close">×</button>
        </header>

        <div className="grid gap-8 px-6 py-7 sm:px-9 sm:py-9 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
          <div>
            <div className="rounded-2xl bg-[#e9f3f1] p-5 text-sm leading-6 text-[#3f504d]">
              <strong className="block text-[#155f64]">Goal</strong>
              Individually select a real-world complex social system that was not discussed in class, analyse it using reliable resources and the Unit 1 concepts, explain an emergent property, and present the work as a carefully edited APA paper.
            </div>

            <section className="mt-7">
              <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#81745f]">What you need to do</p>
              <div className="mt-4 space-y-3">
                {SYSTEMS_SOCIETY_DEMO.steps.map((step) => (
                  <article key={step.number} className="grid grid-cols-[34px_1fr] gap-4 rounded-2xl border border-black/7 bg-white/70 p-4">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#155f64] text-xs font-bold text-white">{step.number}</span>
                    <div>
                      <h3 className="text-sm font-bold text-[#2d2e2a]">{step.title}</h3>
                      <p className="mt-1 text-sm leading-6 text-[#66665f]"><SkillText>{step.summary}</SkillText></p>
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section className="mt-7 border-t border-black/8 pt-7">
              <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#81745f]">Assessed skills · select one to see its 0-4 rubric</p>
              <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Learning outcome rubrics">
                {SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => (
                  <button
                    key={outcome.id}
                    type="button"
                    role="tab"
                    aria-selected={activeOutcome.id === outcome.id}
                    onClick={() => setActiveOutcomeId(outcome.id)}
                    className={`rounded-full px-4 py-2 text-xs font-bold text-[#075dcc] transition ${activeOutcome.id === outcome.id ? "bg-[#e7f0ff] ring-1 ring-[#075dcc]/25" : "bg-[#efede7] hover:bg-[#e5e2da]"}`}
                  >
                    <SkillText>{outcome.label}</SkillText>
                  </button>
                ))}
              </div>
              <div className="mt-4 rounded-2xl bg-[#242a29] p-5 text-white" role="tabpanel">
                <h3 className="inline-flex rounded-md bg-[#edf4ff] px-2 py-1 text-sm font-bold"><SkillText>{activeOutcome.label}</SkillText></h3>
                <p className="mt-2 text-sm leading-6 text-white/72">{activeOutcome.short}</p>
                <ol className="mt-5 space-y-3 border-t border-white/10 pt-5">
                  {activeOutcome.rubric.map((descriptor, band) => (
                    <li key={`${activeOutcome.id}-${band}`} className="grid grid-cols-[26px_1fr] gap-3 text-xs leading-5 text-white/68">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 font-bold text-white">{band}</span>
                      <span>{descriptor}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="mt-4 rounded-2xl border border-[#155f64]/14 bg-[#edf6f4] p-4 text-sm leading-6 text-[#4c5f5c]">
                <strong className="text-[#155f64]">Also required: <SkillText>{SYSTEMS_SOCIETY_DEMO.additionalSkill.label}</SkillText></strong>
                <span className="mt-1 block">{SYSTEMS_SOCIETY_DEMO.additionalSkill.short}</span>
              </div>
            </section>

            <section className="mt-7 border-t border-black/8 pt-7">
              <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#81745f]">APA resources named in the assignment</p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {SYSTEMS_SOCIETY_DEMO.apaResources.map((resource) => (
                  <li key={resource.url}>
                    <a href={resource.url} target="_blank" rel="noreferrer" className="flex h-full items-center justify-between gap-3 rounded-xl border border-black/8 bg-white/70 px-4 py-3 text-xs font-bold text-[#155f64] transition hover:border-[#155f64]/30 hover:bg-white">
                      {resource.label}<span aria-hidden>↗</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <aside className="self-start rounded-[22px] bg-[#f0eee8] p-6 lg:sticky lg:top-28">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#81745f]">Submission checklist</p>
            <ul className="mt-5 space-y-3">
              {SYSTEMS_SOCIETY_DEMO.submissionRequirements.map((requirement) => (
                <li key={requirement} className="flex gap-3 text-xs leading-5 text-[#5f6059]">
                  <span aria-hidden className="mt-0.5 text-[#155f64]">✓</span>
                  <span><SkillText>{requirement}</SkillText></span>
                </li>
              ))}
            </ul>
            <div className="mt-6 border-t border-black/8 pt-5">
              <p className="text-xs font-bold text-[#2d2e2a]">How the AI coach may help</p>
              <p className="mt-2 text-xs leading-5 text-[#696963]">It can clarify instructions, explain concepts with other examples, help test a system choice, question reasoning, or critique learner-authored work. It will not produce a submission-ready section.</p>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}

function ScenarioItem({ number, label, value }: { number: string; label: string; value: string }) {
  return (
    <div className="min-h-32 bg-[#242a29] p-6">
      <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/38">{number} · {label}</dt>
      <dd className="mt-3 text-sm font-semibold leading-5 text-white/90"><SkillText>{value}</SkillText></dd>
    </div>
  );
}

function DemoOptionsMenu({
  inspectRunId,
  shareToken,
  onReset,
  desktop = false,
}: {
  inspectRunId: string | null;
  shareToken: string | null;
  onReset: () => void;
  desktop?: boolean;
}) {
  return (
    <details className={`group relative z-50 ${desktop ? "w-full" : ""}`}>
      <summary
        aria-label="More options"
        title="More options"
        className={`flex min-h-10 cursor-pointer list-none items-center justify-center gap-2 rounded-xl text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden ${desktop ? "w-full flex-col text-white hover:bg-white/15 focus-visible:outline-white" : "rounded-full px-3 text-[#425f61] hover:bg-[#eaf3f2] focus-visible:outline-[#155f64]"}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
        <span>More</span>
      </summary>
      <div className={`absolute min-w-48 rounded-xl border border-[#dce4e2] bg-white p-1.5 text-[#25484b] shadow-lg ${desktop ? "bottom-0 left-[calc(100%+12px)]" : "right-0 top-12"}`}>
        {inspectRunId ? (
          <a href="/demo/workspace" className="block rounded-lg px-3 py-2 text-sm hover:bg-[#eef6f5]">Back to workspace</a>
        ) : shareToken ? (
          <a href="/demo" className="block rounded-lg px-3 py-2 text-sm hover:bg-[#eef6f5]">Open a fresh demo</a>
        ) : (
          <button type="button" onClick={onReset} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-[#eef6f5]">Start over</button>
        )}
      </div>
    </details>
  );
}

function DemoSideNavigation({
  activeView,
  assignmentExpanded,
  assignmentButtonRef,
  onAssignment,
  onInstructor,
  inspectRunId,
  shareToken,
  onReset,
}: {
  activeView: "learner" | "instructor";
  assignmentExpanded?: boolean;
  assignmentButtonRef?: RefObject<HTMLButtonElement | null>;
  onAssignment: () => void;
  onInstructor: () => void;
  inspectRunId: string | null;
  shareToken: string | null;
  onReset: () => void;
}) {
  return <nav aria-label="Assignment menu" className="relative z-30 flex min-h-14 items-center gap-3 bg-[#155f64] px-4 text-white lg:fixed lg:inset-y-0 lg:left-0 lg:w-24 lg:flex-col lg:gap-2 lg:border-r lg:border-white/15 lg:px-2 lg:py-5">
    <CoachAvatar className="h-10 w-10 shrink-0 lg:hidden" decorative />
    <div className="hidden w-full flex-col items-center gap-1.5 lg:flex">
      <CoachAvatar className="h-10 w-10" decorative />
      <span className="whitespace-nowrap font-serif text-[14px] tracking-[-0.025em] text-white" aria-label="AI_thena">AI<span className="text-[#b7e0dd]">_</span>thena</span>
    </div>
    <span aria-hidden="true" className="hidden h-px w-10 bg-white/25 lg:my-4 lg:block" />
    <button
      ref={assignmentButtonRef}
      type="button"
      onClick={onAssignment}
      aria-expanded={activeView === "learner" ? assignmentExpanded : undefined}
      aria-current={activeView === "learner" ? "page" : undefined}
      aria-label={activeView === "learner" ? assignmentExpanded ? "Hide assignment details" : "View assignment details" : "Return to assignment"}
      className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:min-h-14 lg:w-20 lg:flex-col lg:gap-1 lg:px-0 lg:py-1 ${activeView === "learner" && assignmentExpanded ? "bg-white text-[#155f64]" : activeView === "learner" ? "bg-white/15 text-white hover:bg-white/25" : "text-white hover:bg-white/15"}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5Zm0 12A2.5 2.5 0 0 1 6.5 15H20"/><path d="M8 7h8"/></svg>
      <span className="lg:max-w-16 lg:text-center lg:text-[10px] lg:leading-3">Assignment details</span>
    </button>
    <div className="ml-auto lg:ml-0 lg:mt-auto lg:w-full">
      <button
        type="button"
        onClick={onInstructor}
        aria-current={activeView === "instructor" ? "page" : undefined}
        aria-label="Switch to instructor view"
        title="Switch to instructor view"
        className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:min-h-14 lg:w-20 lg:flex-col lg:gap-1 lg:px-0 lg:py-1 ${activeView === "instructor" ? "bg-white text-[#155f64]" : "text-white hover:bg-white/15"}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0"><circle cx="9" cy="8" r="3"/><path d="M3.5 19v-2a5.5 5.5 0 0 1 11 0v2H3.5Z"/><path d="M16 5.4a3 3 0 0 1 0 5.2M17 13a5 5 0 0 1 3.5 4.8V19"/></svg>
        <span className="lg:max-w-16 lg:text-center lg:text-[10px] lg:leading-3">Instructor view</span>
      </button>
      <div className="mt-4 hidden border-t border-white/20 pt-3 lg:block">
        <DemoOptionsMenu inspectRunId={inspectRunId} shareToken={shareToken} onReset={onReset} desktop />
      </div>
    </div>
  </nav>;
}

function LearnerView({
  studentSessionId,
  capabilityToken,
  messages,
  input,
  connectionMode,
  isSending,
  error,
  learnerMessageCount,
  supportMode,
  supportNotice,
  progressReviews,
  progressReviewCurrent,
  newlyCreatedReviewId,
  progressReviewLoading,
  pendingReviewAnchorId,
  progressReviewError,
  progressReviewNotice,
  selectedSystem,
  learnerTab,
  workDraft,
  workQuestion,
  workVersions,
  workLoading,
  workReviewing,
  workError,
  draftSaveStatus,
  isSampleRun,
  readOnly,
  sharedSubmissions,
  discussionWorkVersion,
  onLearnerTab,
  onWorkDraft,
  onWorkQuestion,
  onReviewWork,
  onFinalSubmission,
  onDiscussWork,
  onDismissWorkDiscussion,
  onInput,
  onSend,
  onVoiceSend,
  onMoreSupport,
  onReducedSupport,
  onProgressReview,
  onSelectSystem,
  onAssignment,
  onWorked,
  onRetry,
  onInstructor,
  inspectRunId,
  shareToken,
  onReset,
}: {
  studentSessionId: string | null;
  capabilityToken: string | null;
  messages: DemoMessage[];
  input: string;
  connectionMode: ConnectionMode;
  isSending: boolean;
  error: string | null;
  learnerMessageCount: number;
  supportMode: SupportMode;
  supportNotice: string | null;
  progressReviews: StoredProgressReview[];
  progressReviewCurrent: boolean;
  newlyCreatedReviewId: string | null;
  progressReviewLoading: boolean;
  pendingReviewAnchorId: string | null;
  progressReviewError: string | null;
  progressReviewNotice: string | null;
  selectedSystem: string | null;
  learnerTab: LearnerTab;
  workDraft: string;
  workQuestion: string;
  workVersions: StudentWorkVersionView[];
  workLoading: boolean;
  workReviewing: boolean;
  workError: string | null;
  draftSaveStatus: "saved" | "saving" | "error";
  isSampleRun: boolean;
  readOnly: boolean;
  sharedSubmissions: NonNullable<RestoredDemoRun["submissions"]>;
  discussionWorkVersion: StudentWorkVersionView | null;
  onLearnerTab: (tab: LearnerTab) => void;
  onWorkDraft: (value: string) => void;
  onWorkQuestion: (value: string) => void;
  onReviewWork: (versionId?: string, revisionReason?: string) => void;
  onFinalSubmission: () => void;
  onDiscussWork: (version: StudentWorkVersionView) => void;
  onDismissWorkDiscussion: () => void;
  onInput: (value: string) => void;
  onSend: (value: string) => Promise<string | null | undefined>;
  onVoiceSend: (value: string, onPartialReply: (partial: string) => void) => Promise<string | null | undefined>;
  onMoreSupport: () => void;
  onReducedSupport: () => void;
  onProgressReview: () => void;
  onSelectSystem: (system: string) => void;
  onAssignment: () => void;
  onWorked: () => void;
  onRetry: () => void;
  onInstructor: () => void;
  inspectRunId: string | null;
  shareToken: string | null;
  onReset: () => void;
}) {
  const ready = connectionMode === "live" && !readOnly;
  const voiceConversation = useVoiceConversation({ studentSessionId, capabilityToken, onSend: onVoiceSend, enabled: ready && learnerTab === "conversation" });
  const voice = useRecordedVoiceInput({ draft: input, onDraft: onInput, onSend, enabled: ready && !isSending && !voiceConversation.active, studentSessionId, capabilityToken });
  const conversationEndRef = useRef<HTMLDivElement>(null);
  const conversationHasRenderedRef = useRef(false);
  const latestProgressReview = progressReviews.at(-1) ?? null;
  const [systemDraft, setSystemDraft] = useState("");
  const [editingSystem, setEditingSystem] = useState(false);
  const [assignmentDetailsOpen, setAssignmentDetailsOpen] = useState(false);
  const [voiceDisclosureOpen, setVoiceDisclosureOpen] = useState(false);
  const [showVoiceTiming, setShowVoiceTiming] = useState(false);
  const [showFullVoice, setShowFullVoice] = useState(false);
  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      const params = new URLSearchParams(window.location.search);
      setShowVoiceTiming(params.has("voiceTiming"));
      setShowFullVoice(params.has("fullVoice"));
    }
  }, []);
  const assignmentToggleRef = useRef<HTMLButtonElement>(null);
  const latestWork = workVersions[0];
  const workHasChanged = latestWork && hasStudentWorkChanged(workDraft, latestWork.content);
  const currentFocus = discussionWorkVersion
    ? `Discussing feedback on version ${discussionWorkVersion.versionNumber}`
    : learnerTab === "work"
      ? latestWork ? "Working on a shared section" : "Preparing work to share"
      : supportMode === "independent"
        ? "Trying a step with less support"
        : learnerMessageCount === 0
          ? "Choose where to begin"
          : selectedSystem
            ? `Exploring ${selectedSystem}`
            : "Working through the assignment";
  const nextMove = discussionWorkVersion
    ? "Ask about the feedback or test your own revision plan."
    : learnerTab === "work"
      ? !latestWork
        ? "Share a section you have made when you want feedback."
        : workHasChanged
          ? "Review your revision when you are ready."
          : latestWork.reviewedAt
            ? "Make one change to your work, then review it again."
            : "Retry feedback or continue revising your saved section."
      : supportMode === "independent"
        ? "Make your own attempt before requesting another hint."
        : learnerMessageCount === 0
          ? "Ask a question, test an idea, or share work for feedback."
          : "Respond to the coach's question or review work you have made.";
  const awaitingFirstText =
    isSending &&
    messages[messages.length - 1]?.role === "assistant" &&
    !messages[messages.length - 1]?.content;
  const waitingForSpokenReply =
    (voiceConversation.phase === "thinking" || voiceConversation.phase === "preparingAudio") &&
    messages[messages.length - 1]?.role === "assistant";

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ai-thena-next-assignment-details-open");
      if (saved !== null) setAssignmentDetailsOpen(saved === "true");
      else setAssignmentDetailsOpen(false);
    } catch {
      // The assignment can still be opened from the navigation rail.
    }
  }, []);

  useEffect(() => {
    if (!assignmentDetailsOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setAssignmentDetailsOpen(false);
      assignmentToggleRef.current?.focus();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [assignmentDetailsOpen]);

  function toggleAssignmentDetails() {
    setAssignmentDetailsOpen((open) => {
      try {
        window.localStorage.setItem("ai-thena-next-assignment-details-open", String(!open));
      } catch {
        // The control still works for this visit without browser storage.
      }
      return !open;
    });
  }

  useEffect(() => {
    if (learnerTab !== "conversation") return;
    if (!conversationHasRenderedRef.current) {
      conversationHasRenderedRef.current = true;
      return;
    }
    conversationEndRef.current?.scrollIntoView({
      behavior: isSending ? "smooth" : "auto",
      block: "nearest",
    });
  }, [messages, isSending, learnerTab]);

  useEffect(() => {
    if (learnerTab === "conversation" && voiceConversation.phase === "speaking") {
      conversationEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [learnerTab, voiceConversation.phase]);

  useEffect(() => {
    if (!latestProgressReview || learnerTab !== "conversation") return;
    document.getElementById(`learner-progress-review-${latestProgressReview.id}`)?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [latestProgressReview, learnerTab]);

  function submitSystem() {
    const clean = systemDraft.trim();
    if (!clean) return;
    onSelectSystem(clean);
    setSystemDraft("");
    setEditingSystem(false);
  }

  return (
    <div className={`grid min-w-0 items-start lg:pt-6 ${assignmentDetailsOpen ? "lg:grid-cols-[320px_minmax(0,1fr)]" : "lg:grid-cols-[minmax(0,1fr)]"}`}>
      <DemoSideNavigation
        activeView="learner"
        assignmentExpanded={assignmentDetailsOpen}
        assignmentButtonRef={assignmentToggleRef}
        onAssignment={toggleAssignmentDetails}
        onInstructor={onInstructor}
        inspectRunId={inspectRunId}
        shareToken={shareToken}
        onReset={onReset}
      />
      {assignmentDetailsOpen ? <button type="button" className="fixed inset-0 z-30 bg-[#172e32]/35 lg:hidden" onClick={toggleAssignmentDetails} aria-label="Close assignment details" /> : null}
      {assignmentDetailsOpen ? <aside id="learner-assignment-details" className="fixed inset-y-4 left-4 right-4 z-40 overflow-y-auto rounded-[20px] bg-[#f7fbfc] shadow-2xl ring-1 ring-[#dce9eb] lg:sticky lg:top-6 lg:col-start-1 lg:max-h-[calc(100vh-1.5rem)] lg:rounded-none lg:rounded-r-[20px] lg:border-r lg:border-[#dce9eb] lg:shadow-none lg:ring-0">
        <div className="p-6">
        <button type="button" onClick={toggleAssignmentDetails} className="float-right rounded-full border border-[#cddfe2] px-3 py-1.5 text-xs font-semibold text-[#155f64] lg:hidden">Close</button>
        <span className="inline-flex rounded-full bg-[#d9ecea] px-3 py-1.5 text-[11px] font-bold text-[#155f64]">You are the learner</span>
        <p className="mt-4 text-[10px] font-bold uppercase tracking-[0.13em] text-[#8b8b84]">Assignment companion</p>
        <h2 className="mt-2 font-serif text-[27px] leading-tight tracking-[-0.025em]">Analyse a complex social system</h2>
        <p className="mt-2 text-xs font-semibold text-[#777770]">{SYSTEMS_SOCIETY_DEMO.course} · Assignment 1</p>

        <div className="mt-5 rounded-2xl bg-white/80 p-4 ring-1 ring-[#cfe4e7]">
          <p className="text-[10px] font-bold uppercase tracking-[0.11em] text-[#89847a]">You are working on</p>
          <p className="mt-1 text-sm font-bold text-[#2d2e2a]">{currentFocus}</p>
          <p className="mt-3 text-xs leading-5 text-[#62645d]"><strong className="text-[#39413e]">A useful next step:</strong> {nextMove}</p>
          <div className="mt-4 border-t border-black/7 pt-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.11em] text-[#89847a]">Your system</p>
            <p className={`mt-1 text-sm font-bold ${selectedSystem ? "text-[#2d2e2a]" : "text-[#777770]"}`}>{selectedSystem || "Not selected yet"}</p>
            {ready ? (
              <button type="button" onClick={() => setEditingSystem((value) => !value)} className="mt-2 text-xs font-bold text-[#155f64] underline decoration-[#155f64]/25 underline-offset-4">
                {selectedSystem ? "Change or check it" : "Add or check a system"}
              </button>
            ) : null}
            {editingSystem ? (
              <form onSubmit={(event) => { event.preventDefault(); submitSystem(); }} className="mt-3 flex gap-2">
                <input value={systemDraft} onChange={(event) => setSystemDraft(event.target.value)} placeholder="e.g. a hospital" className="min-w-0 flex-1 rounded-lg border border-black/12 bg-white px-3 py-2 text-xs outline-none focus:border-[#155f64]/45" />
                <button type="submit" disabled={!systemDraft.trim()} className="rounded-lg bg-[#155f64] px-3 py-2 text-xs font-bold text-white disabled:opacity-40">Discuss</button>
              </form>
            ) : null}
          </div>
        </div>

        <p className="mt-5 text-sm leading-6 text-[#5d5d57]">Choose and justify a complex social system, analyse its levels and interactions, explain an emergent property, and support the reasoning with evidence.</p>
        <button type="button" onClick={onAssignment} className="mt-5 flex w-full items-center justify-between rounded-xl bg-[#155f64] px-4 py-3.5 text-left text-xs font-bold text-white shadow-[0_10px_24px_rgba(21,95,100,0.16)] transition hover:bg-[#104f53]">
          Open the full assignment <span aria-hidden>↗</span>
        </button>
        </div>

        <details className="group border-t border-black/7 px-6 py-4">
          <summary className="cursor-pointer list-none text-sm font-bold text-[#155f64]">Skills and success criteria <span className="float-right transition group-open:rotate-45">+</span></summary>
          <div className="mt-4 space-y-4 border-t border-black/7 pt-4">
            {SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => (
              <div key={outcome.id}>
                <p className="text-xs font-bold"><SkillText>{outcome.label}</SkillText></p>
                <p className="mt-1 text-xs leading-5 text-[#6d6d66]">{outcome.short}</p>
              </div>
            ))}
            <div>
              <p className="text-xs font-bold"><SkillText>{SYSTEMS_SOCIETY_DEMO.additionalSkill.label}</SkillText> · required</p>
              <p className="mt-1 text-xs leading-5 text-[#6d6d66]">{SYSTEMS_SOCIETY_DEMO.additionalSkill.short}</p>
            </div>
          </div>
        </details>
        <details className="group border-t border-black/7 px-6 py-4">
          <summary className="cursor-pointer list-none text-sm font-bold text-[#155f64]">Concepts you may need <span className="float-right transition group-open:rotate-45">+</span></summary>
          <div className="mt-4 space-y-4 border-t border-black/7 pt-4">
            {SYSTEMS_SOCIETY_DEMO.vocabulary.map((item) => (
              <div key={item.term}>
                <p className="text-xs font-bold"><SkillText>{item.term}</SkillText></p>
                <p className="mt-1 text-xs leading-5 text-[#6d6d66]">{item.definition}</p>
              </div>
            ))}
          </div>
        </details>
        <details className="group border-t border-black/7 px-6 py-4">
          <summary className="cursor-pointer list-none text-sm font-bold text-[#155f64]">Submission requirements <span className="float-right transition group-open:rotate-45">+</span></summary>
          <ul className="mt-4 space-y-2 border-t border-black/7 pt-4">
            {SYSTEMS_SOCIETY_DEMO.assignment.constraints.map((constraint) => (
              <li key={constraint} className="flex gap-2 text-xs leading-5 text-[#6d6d66]"><span aria-hidden className="text-[#155f64]">✓</span>{constraint}</li>
            ))}
          </ul>
        </details>
      </aside> : null}

      <section className="mx-auto my-4 flex min-h-[720px] w-[calc(100%-2rem)] max-w-[1240px] min-w-0 flex-col overflow-hidden rounded-[22px] bg-white shadow-[0_18px_50px_rgba(40,75,82,0.07)] ring-1 ring-[#dce9eb] lg:my-0 lg:w-[calc(100%-3rem)]">
        <header className="flex items-center justify-between border-b border-black/7 px-5 py-4 sm:px-7">
          <div><h2 className="text-sm font-bold">Assignment coach</h2><p className="text-xs text-[#777770]">Helps you think without writing for you</p></div>
          {readOnly ? (
            <span className="rounded-full bg-[#edf6f4] px-3 py-2 text-[10px] font-bold tracking-[0.12em] text-[#155f64]">READ ONLY</span>
          ) : connectionMode !== "unavailable" ? (
            <ModeBadge mode={connectionMode} />
          ) : null}
        </header>

        <nav aria-label="Choose how to work with the coach" className="border-b border-black/7 bg-[#fbfaf7] px-5 py-4 sm:px-7">
          <p className="mb-2 text-xs font-semibold text-[#5d6664]">Choose how to work</p>
          <div className="learner-mode-options relative grid auto-rows-fr gap-3 sm:grid-cols-2" data-active-mode={learnerTab}>
            <button
              type="button"
              onClick={() => onLearnerTab("conversation")}
              aria-current={learnerTab === "conversation" ? "page" : undefined}
              className={`rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] ${learnerTab === "conversation" ? "border-[#155f64] bg-[#eaf4f2] shadow-[inset_0_0_0_1px_#155f64]" : "border-[#deded9] bg-white hover:border-[#155f64] hover:bg-[#f5faf9]"}`}
            >
              <span className="flex items-start justify-between gap-2 text-sm font-bold text-[#252a29]">
                <span>Ask a question or explore an idea</span>
                {learnerTab === "conversation" ? <span className="shrink-0 rounded-full bg-[#155f64] px-2 py-0.5 text-[10px] font-semibold text-white">Current</span> : null}
              </span>
              <span className="mt-1 block text-xs leading-5 text-[#59645f]">Understand the task, test an idea, or talk through a problem. No draft needed.</span>
            </button>
            <button
              type="button"
              onClick={() => onLearnerTab("work")}
              aria-current={learnerTab === "work" ? "page" : undefined}
              className={`rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] ${learnerTab === "work" ? "border-[#155f64] bg-[#eaf4f2] shadow-[inset_0_0_0_1px_#155f64]" : "border-[#deded9] bg-white hover:border-[#155f64] hover:bg-[#f5faf9]"}`}
            >
              <span className="flex items-start justify-between gap-2 text-sm font-bold text-[#252a29]">
                <span>Get feedback on my work</span>
                {learnerTab === "work" ? <span className="shrink-0 rounded-full bg-[#155f64] px-2 py-0.5 text-[10px] font-semibold text-white">Current</span> : workVersions.length ? <span className="shrink-0 rounded-full bg-[#eaf4f2] px-2 py-0.5 text-[10px] font-semibold text-[#155f64]">{workVersions.length} saved</span> : null}
              </span>
              <span className="mt-1 block text-xs leading-5 text-[#59645f]">Share a draft or section you made. See what is working and choose what to improve.</span>
            </button>
            <span className="learner-mode-indicator" aria-hidden="true" />
          </div>
        </nav>

        {isSampleRun ? <p className="border-b border-[#155f64]/10 bg-[#edf6f4] px-5 py-3 text-xs leading-5 text-[#345b57] sm:px-7">{readOnly ? "Sample journey: explore what the student asked, shared, revised, and submitted. This copy is read-only." : "Sample journey: earlier student messages, shared work, and work feedback are illustrative. New questions use the live coach. The instructor outcome review is generated from the sample evidence."}</p> : null}

        {learnerTab === "work" ? (
          <StudentWorkView
            studentSessionId={studentSessionId}
            capabilityToken={capabilityToken}
            ready={ready}
            mode={connectionMode}
            draft={workDraft}
            question={workQuestion}
            versions={workVersions}
            loading={workLoading}
            reviewing={workReviewing}
            error={workError}
            draftSaveStatus={draftSaveStatus}
            onDraft={onWorkDraft}
            onQuestion={onWorkQuestion}
            onReview={onReviewWork}
            onFinalSubmission={onFinalSubmission}
            onDiscuss={onDiscussWork}
            readOnly={readOnly}
            sharedSubmissions={sharedSubmissions}
          />
        ) : (
        <>
        <div className="demo-contour-surface flex-1 overflow-y-auto px-4 py-5 sm:px-7">
          <div className="mx-auto max-w-[820px] space-y-5">
          {connectionMode === "starting" ? (
            <div className="flex items-center gap-3 rounded-2xl bg-[#edf5f4] px-4 py-3 text-sm text-[#345c5d]" role="status">
              <span className="block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#155f64]/20 border-t-[#155f64]" />
              <p><strong>Connecting the live session.</strong> You can read the opening while this finishes.</p>
            </div>
          ) : null}
          {connectionMode === "unavailable" ? (
            <div role="alert" className="rounded-2xl border border-[#dfd8cc] bg-[#fffdfa] px-4 py-4 shadow-sm sm:px-5">
              <h3 className="text-sm font-bold text-[#35413e]">The coach is unavailable right now.</h3>
              <p className="mt-1 text-sm leading-6 text-[#5e6662]">You can explore a pre-recorded example and come back to your own conversation later.</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
                <button type="button" onClick={onWorked} className="rounded-full bg-[#155f64] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#104f53] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">View a sample conversation</button>
                <button type="button" onClick={onRetry} className="text-xs font-semibold text-[#155f64] underline decoration-[#155f64]/35 underline-offset-4 hover:decoration-[#155f64]">Try again</button>
              </div>
            </div>
          ) : null}
          {messages.map((message, index) => (
            <Fragment key={message.id}>
              <ConversationMessage message={message} waiting={index === messages.length - 1 && message.role === "assistant" && (awaitingFirstText || waitingForSpokenReply)} waitingStatusText={waitingForSpokenReply ? voiceConversation.phase === "preparingAudio" ? "Preparing spoken reply…" : "The coach is thinking…" : undefined} animateReply={index === messages.length - 1 && (isSending || voiceConversation.phase === "speaking")} speaking={voiceConversation.phase === "speaking" && index === messages.length - 1 && message.role === "assistant"} onStopSpeech={voiceConversation.stopSpeech} />
              {progressReviews.filter((review) => review.anchorAfterMessageId === message.id).map((review) => (
                <LearnerProgressReviewCard
                  key={review.id}
                  id={`learner-progress-review-${review.id}`}
                  review={review}
                  isEarlierReview={review.id !== latestProgressReview?.id || !progressReviewCurrent}
                  reveal={review.id === newlyCreatedReviewId}
                />
              ))}
              {progressReviewLoading && pendingReviewAnchorId === message.id ? (
                <div className="ml-11 flex items-center gap-3 text-xs text-[#5d6a67]" role="status">
                  <span className="block h-4 w-4 animate-spin rounded-full border-2 border-[#155f64]/20 border-t-[#155f64]" />
                  Reviewing what you have shared so far...
                </div>
              ) : null}
            </Fragment>
          ))}
          {learnerMessageCount === 0 && ready ? (
            <div className="ml-12 max-w-2xl pt-1">
              <p className="mb-3 text-sm font-medium text-[#526560]">Choose a starting point, or ask your own question below.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <QuickPrompt label="Help me understand the assignment" onClick={() => onSend("I’m new to this. What exactly do I need to do?")} />
                <QuickPrompt label="Explain the key concepts and skills" onClick={() => onSend("I’m not sure I understand the main concepts yet. Can we start there?")} />
                <QuickPrompt label="Help me choose or check a system" onClick={() => onSend("I haven’t chosen a system yet. Can you help me work out what would count?")} />
                <QuickPrompt label="I have an idea to test" onClick={() => onSend("I have an idea for this assignment. Can you help me test whether it makes sense?")} />
                <QuickPrompt label="I have work to review" onClick={() => onLearnerTab("work")} />
              </div>
            </div>
          ) : null}
          <div ref={conversationEndRef} aria-hidden />
          </div>
        </div>

        <div className="border-t border-black/7 bg-white p-4 sm:p-6">
          <div className="mx-auto max-w-[820px]">
          {discussionWorkVersion ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#edf6f4] px-4 py-3 text-xs leading-5 text-[#245b5a]" role="status">
              <span>Discussing feedback on work version {discussionWorkVersion.versionNumber}. Your next message will give the coach that version and its feedback as context. Edit the question before sending.</span>
              <button type="button" onClick={onDismissWorkDiscussion} className="font-bold underline underline-offset-2">Remove context</button>
            </div>
          ) : null}
          {error && connectionMode !== "unavailable" ? <p className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">{error}</p> : null}
          {progressReviewError ? <p className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900" role="alert">{progressReviewError}</p> : null}
          {progressReviewNotice ? <p className="mb-3 rounded-xl bg-[#f1f8f7] px-4 py-3 text-xs leading-5 text-[#155f64]" role="status">{progressReviewNotice}</p> : null}
          {ready && learnerTab === "conversation" ? <TranscriptionBenchmark studentSessionId={studentSessionId} capabilityToken={capabilityToken} /> : null}
          <form onSubmit={(event) => { event.preventDefault(); if (voiceConversation.active) return; setVoiceDisclosureOpen(false); void onSend(input); }} className="rounded-2xl border border-black/12 bg-[#fbfaf7] p-2 transition focus-within:border-[#155f64]/45 focus-within:ring-4 focus-within:ring-[#155f64]/8">
            {voiceConversation.phase !== "idle" ? <VoiceConversationControls phase={voiceConversation.phase} analyser={voiceConversation.analyser} noSignal={voiceConversation.noSignal} error={voiceConversation.error} onFinishTurn={voiceConversation.finishTurn} onRetry={() => void voiceConversation.start()} onEnd={voiceConversation.end} /> : <>
            {voice.state === "idle" || input.trim() ? <textarea
              value={input}
              onChange={(event) => { setVoiceDisclosureOpen(false); onInput(event.target.value); }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void onSend(input);
                }
              }}
              rows={3}
              disabled={!ready || isSending || voice.state !== "idle"}
              placeholder={voice.state !== "idle" ? "" : connectionMode === "worked" ? "This is a pre-recorded example. Start a live run to interact." : ready ? "Ask a question, share an idea, or paste something you want to discuss…" : connectionMode === "unavailable" ? "Live AI is unavailable" : "Preparing the conversation…"}
              className="w-full resize-none bg-transparent px-3 py-2 text-[15px] leading-6 outline-none placeholder:text-[#9a9a93] disabled:opacity-50"
            /> : null}
            <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${voice.state === "idle" ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`} aria-hidden={voice.state === "idle"} inert={voice.state === "idle"}>
              <div className="min-h-0 overflow-hidden">
                <RecordedVoiceControls state={voice.state} analyser={voice.analyser} noSignal={voice.noSignal} onCancel={voice.cancel} onFinish={voice.finish} />
              </div>
            </div>
            <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${voice.state === "idle" ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`} aria-hidden={voice.state !== "idle"} inert={voice.state !== "idle"}>
              <div className="min-h-0 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/6 px-2 pt-2">
                  <p role={voice.notice && ready ? "status" : undefined} className="text-[11px] leading-5 text-[#85857e]">{voice.notice && ready ? voice.notice : "Enter to send · Shift + Enter for a new line"}</p>
                  <div className="relative flex items-center gap-1.5">
                {voice.supported && ready ? <>
                  <button type="button" onClick={() => setVoiceDisclosureOpen((open) => !open)} disabled={isSending} aria-label="About voice features" aria-expanded={voiceDisclosureOpen} aria-controls="voice-input-information" title="About voice features" className="flex h-9 w-9 items-center justify-center rounded-full text-[#667b78] transition hover:bg-[#edf5f3] hover:text-[#155f64] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] disabled:opacity-45"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4"><circle cx="12" cy="12" r="9" /><path strokeLinecap="round" d="M12 11v5m0-8h.01" /></svg></button>
                  <button type="button" onClick={() => { setVoiceDisclosureOpen(false); void voice.start(); }} disabled={isSending} aria-label="Record a voice message" title="Record a voice message" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#155f64] transition hover:bg-[#edf5f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] disabled:opacity-45"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5m-4 0h8" /></svg></button>
                  {studentSessionId && capabilityToken ? <button type="button" onClick={() => { setVoiceDisclosureOpen(false); void voiceConversation.start(); }} disabled={isSending} aria-label="Start a voice conversation" title="Start a voice conversation" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#155f64] transition hover:bg-[#edf5f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] disabled:opacity-45"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M3 10v4m3-7v10m3-13v16m3-11v6m3-9v12m3-14v20m3-11v2" /></svg></button> : null}
                  {voiceDisclosureOpen ? <div id="voice-input-information" role="group" aria-label="About voice features" className="absolute bottom-full right-0 z-20 mb-3 w-[min(22rem,calc(100vw-3rem))] rounded-2xl border border-[#d6e5e1] bg-white p-4 text-left shadow-[0_12px_34px_rgba(19,55,52,0.14)]">
                    <p className="text-sm font-semibold text-[#263d3a]">Using voice</p>
                    <p className="mt-1 text-xs leading-5 text-[#526560]">The microphone records one message. Press Enter while recording to transcribe and send it, or select the checkmark to review the transcript first. The speech-wave button starts a conversation and plays the coach’s replies aloud. Audio is processed to turn speech into text or play a reply; AI_thena does not save recordings.</p>
                    <div className="mt-3 flex justify-end"><button type="button" onClick={() => setVoiceDisclosureOpen(false)} className="rounded-full bg-[#155f64] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#104f53]">Got it</button></div>
                  </div> : null}
                </> : null}
                {input.trim() ? <button type="submit" disabled={!ready || isSending || voice.state !== "idle"} aria-label="Send message" title="Send message" className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#155f64] text-white transition hover:bg-[#104f53] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64] disabled:cursor-not-allowed disabled:opacity-35"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button> : null}
                  </div>
                </div>
              </div>
            </div></>}
          </form>
          {showVoiceTiming ? <section aria-label="Local voice timing" className="mt-3 rounded-xl border border-[#cbdedb] bg-[#f5faf8] p-4 text-xs text-[#263d3a]">
            <p className="font-semibold">Voice timing · local test</p>
            <p className="mt-1 text-[#526560]">From when you finish speaking to when playback starts. Times exclude recording length. Gemini 3.8 Flash TTS · Erinome. {showFullVoice ? "Full-reply comparison mode is on." : "The first sentence may be prepared while the coach finishes its reply; playback waits for the full reply. Coach and Gemini times can overlap, so the columns may not add up."}</p>
            {voiceConversation.timings.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[780px] text-left">
              <thead><tr className="border-b border-[#d6e5e1] text-[#526560]"><th className="pb-2 pr-2">Turn</th><th className="pb-2 pr-2">Mode</th><th className="pb-2 pr-2">Grok transcript</th><th className="pb-2 pr-2">Coach reply</th><th className="pb-2 pr-2">Gemini generation</th><th className="pb-2 pr-2">Wait after coach</th><th className="pb-2 pr-2">Gap</th><th className="pb-2">Total to voice</th></tr></thead>
              <tbody>{voiceConversation.timings.map((timing, index) => <tr key={index} className="border-b border-[#e5eeeb] last:border-0"><td className="py-2 pr-2">{index + 1}</td><td className="py-2 pr-2">{timing.audioMode}</td><td className="py-2 pr-2">{(timing.transcriptionMs / 1000).toFixed(2)}s</td><td className="py-2 pr-2">{(timing.coachReplyMs / 1000).toFixed(2)}s</td><td className="py-2 pr-2">{(timing.speechGenerationMs / 1000).toFixed(2)}s</td><td className="py-2 pr-2">{(timing.speechWaitAfterCoachMs / 1000).toFixed(2)}s</td><td className="py-2 pr-2">{(timing.speechGapMs / 1000).toFixed(2)}s</td><td className="py-2 font-semibold">{(timing.totalToVoiceMs / 1000).toFixed(2)}s</td></tr>)}</tbody>
            </table></div> : <p className="mt-2 text-[#526560]">Start a voice conversation and complete a spoken turn to see timings here.</p>}
          </section> : null}
          {latestWork?.reviewedAt ? <button type="button" onClick={() => onLearnerTab("work")} className="mt-3 text-xs font-semibold text-[#155f64] underline decoration-[#155f64]/25 underline-offset-4">Return to work version {latestWork.versionNumber}</button> : null}
          {learnerMessageCount > 0 ? (
            <div className="mt-4">
              {supportNotice ? <p className="mb-3 text-[11px] font-semibold text-[#5e6763]" role="status">{supportNotice}</p> : null}
              <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
                {connectionMode === "live" && !readOnly ? (
                  <button type="button" onClick={onProgressReview} disabled={isSending || progressReviewLoading} className="rounded-full bg-[#252a29] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#3a403f] disabled:cursor-wait disabled:opacity-55">
                    {progressReviewLoading ? "Reviewing your progress..." : progressReviewCurrent ? "See my progress review" : latestProgressReview ? "Update my progress review" : "Review my progress"}
                  </button>
                ) : <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#85857e]">Pre-recorded conversation</span>}
                {connectionMode === "live" && !readOnly ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button type="button" onClick={onMoreSupport} disabled={isSending || progressReviewLoading} className="text-xs font-semibold text-[#155f64] hover:underline disabled:cursor-wait disabled:no-underline disabled:opacity-55">{isSending ? "Wait for the coach to finish" : "I need a little more support"}</button>
                    <button type="button" onClick={onReducedSupport} disabled={isSending || supportMode === "independent" || progressReviewLoading} className="text-xs font-semibold text-[#155f64] hover:underline disabled:cursor-wait disabled:no-underline disabled:opacity-55">{supportMode === "independent" ? "Independent attempt active" : "Try with less support"}</button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
          </div>
        </div>
        </>
        )}
      </section>
    </div>
  );
}

function StudentWorkView({
  studentSessionId,
  capabilityToken,
  ready,
  mode,
  draft,
  question,
  versions,
  loading,
  reviewing,
  error,
  draftSaveStatus,
  onDraft,
  onQuestion,
  onReview,
  onFinalSubmission,
  onDiscuss,
  readOnly,
  sharedSubmissions,
}: {
  studentSessionId: string | null;
  capabilityToken: string | null;
  ready: boolean;
  mode: ConnectionMode;
  draft: string;
  question: string;
  versions: StudentWorkVersionView[];
  loading: boolean;
  reviewing: boolean;
  error: string | null;
  draftSaveStatus: "saved" | "saving" | "error";
  onDraft: (value: string) => void;
  onQuestion: (value: string) => void;
  onReview: (versionId?: string, revisionReason?: string) => void;
  onFinalSubmission: () => void;
  onDiscuss: (version: StudentWorkVersionView) => void;
  readOnly: boolean;
  sharedSubmissions: NonNullable<RestoredDemoRun["submissions"]>;
}) {
  const [revisionReason, setRevisionReason] = useState("");
  const latest = versions[0];
  useEffect(() => { setRevisionReason(""); }, [latest?.id]);
  const sameTextAsLatest = Boolean(latest && !hasStudentWorkChanged(draft, latest.content));
  const retryVersionId = sameTextAsLatest && latest && !latest.reviewedAt
    ? latest.id
    : undefined;
  const alreadyReviewed = sameTextAsLatest && Boolean(latest?.reviewedAt);
  const revisionNeedsReason = Boolean(latest && !sameTextAsLatest && !retryVersionId);
  const canReview = ready && !loading && !reviewing && !alreadyReviewed &&
    (!revisionNeedsReason || revisionReason.trim().length >= 15) &&
    (Boolean(retryVersionId) || isReviewableStudentWork(draft));

  return (
    <div className="demo-contour-surface flex-1 space-y-6 px-5 py-6 sm:px-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#155f64]">Your work in progress</p>
          <h3 className="mt-2 font-serif text-[30px] leading-tight">My work</h3>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[#666a65]">Share a section you have made. The coach will identify one useful next step, and you decide what to change.</p>
        </div>
        {latest ? <span className="rounded-full bg-[#f0eee8] px-3 py-1.5 text-[11px] font-semibold text-[#646961]">Latest reviewed: Draft {latest.versionNumber}</span> : null}
      </div>

      {mode !== "live" ? (
        <p className="rounded-xl bg-[#f0eee8] px-4 py-3 text-xs leading-5 text-[#666a65]" role="status">
          {mode === "worked"
            ? "This is a pre-recorded conversation. Start a live run to share your own work."
            : mode === "starting"
              ? "Connect the live session before sharing your work."
              : "The live coach is unavailable, so drafts cannot be reviewed right now."}
        </p>
      ) : null}
      {loading ? <p className="text-xs text-[#666a65]" role="status">Loading your saved versions...</p> : null}
      {error ? <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900" role="alert">{error}</p> : null}

      <div className="rounded-2xl border border-black/10 bg-white p-5">
        <label htmlFor="demo-work-draft" className="text-xs font-bold text-[#39413e]">Your draft or section</label>
        <textarea
          id="demo-work-draft"
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          disabled={!ready || reviewing}
          rows={10}
          maxLength={MAX_STUDENT_WORK_CHARACTERS}
          placeholder="Paste a section you want to improve. It does not need to be polished."
          className="mt-3 w-full resize-y rounded-xl border border-black/10 bg-[#fbfaf7] px-4 py-3 text-sm leading-6 outline-none focus:border-[#155f64]/50 disabled:opacity-60"
        />
        <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[#777770]">
          <span role="status">{mode === "live" ? draftSaveStatus === "saving" ? "Saving your work..." : draftSaveStatus === "error" ? "Could not save your latest changes. Keep this tab open and try editing again." : "Work in progress saved" : ""}</span>
          <span>{draft.length.toLocaleString()} / {MAX_STUDENT_WORK_CHARACTERS.toLocaleString()} characters</span>
        </div>
        <label htmlFor="demo-work-question" className="mt-4 block text-xs font-bold text-[#39413e]">What would you like feedback on? <span className="font-normal text-[#777770]">Optional</span></label>
        <input
          id="demo-work-question"
          value={question}
          onChange={(event) => onQuestion(event.target.value)}
          disabled={!ready || reviewing}
          maxLength={MAX_STUDENT_WORK_QUESTION_CHARACTERS}
          placeholder="For example: Am I explaining the connection, or only listing parts?"
          className="mt-2 w-full rounded-xl border border-black/10 bg-[#fbfaf7] px-4 py-3 text-sm outline-none focus:border-[#155f64]/50 disabled:opacity-60"
        />
        {revisionNeedsReason ? (
          <div className="mt-4">
            <label htmlFor="demo-revision-reason" className="block text-xs font-bold text-[#39413e]">What did you change, and why?</label>
            <input id="demo-revision-reason" value={revisionReason} onChange={(event) => setRevisionReason(event.target.value)} maxLength={600} placeholder="Name one decision you made in revising this section." className="mt-2 w-full rounded-xl border border-black/10 bg-[#fbfaf7] px-4 py-3 text-sm outline-none focus:border-[#155f64]/50" />
            <p className="mt-2 text-[11px] text-[#777770]">A brief explanation helps your instructor see your reasoning, not just the changed text.</p>
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onReview(retryVersionId, revisionReason)}
            disabled={!canReview}
            className="rounded-full bg-[#252a29] px-5 py-3 text-xs font-bold text-white hover:bg-[#3a403f] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {reviewing ? "Reviewing your work..." : retryVersionId ? "Retry feedback on this version" : latest ? "Review my revision" : "Review my work"}
          </button>
          <p className="text-[11px] leading-5 text-[#777770]">
            {alreadyReviewed
              ? "Feedback on this version appears below. Change your work before requesting another review. To ask about the same text, talk through the feedback."
              : "Requesting feedback saves this version. Your instructor can see the text and AI feedback. This is not a submission or grade."}
          </p>
        </div>
      </div>

      {reviewing ? (
        <div className="flex items-center gap-3 text-xs text-[#53615d]" role="status">
          <span className="block h-4 w-4 animate-spin rounded-full border-2 border-[#155f64]/20 border-t-[#155f64]" />
          Checking the draft against your question and the assignment criteria...
        </div>
      ) : null}
      {latest ? <StudentWorkFeedback version={latest} readOnly={readOnly} onDiscuss={() => onDiscuss(latest)} onRevise={() => document.getElementById("demo-work-draft")?.focus()} /> : null}
      {versions.length > 1 ? (
        <details className="rounded-2xl border border-black/8 bg-white px-5 py-4">
          <summary className="cursor-pointer text-xs font-bold text-[#155f64]">Earlier draft versions ({versions.length - 1})</summary>
          <div className="mt-4 space-y-4 border-t border-black/7 pt-4">
            {versions.slice(1).map((version) => (
              <details key={version.id} className="rounded-xl bg-[#f5f3ee] p-4">
                <summary className="cursor-pointer text-xs font-bold text-[#3e4643]">Draft {version.versionNumber} · {new Date(version.createdAt).toLocaleString()}</summary>
                <p className="mt-3 whitespace-pre-wrap text-xs leading-6 text-[#4c534f]">{version.content}</p>
                {version.revisionReason ? <p className="mt-3 text-xs leading-5 text-[#53615d]"><strong>Why I revised it:</strong> {version.revisionReason}</p> : null}
                {version.feedbackStrength ? <p className="mt-3 border-t border-black/8 pt-3 text-xs leading-5 text-[#53615d]"><strong>Feedback at the time:</strong> {version.feedbackStrength} {version.feedbackGap} {version.feedbackNextMove}</p> : null}
              </details>
            ))}
          </div>
        </details>
      ) : null}
      <FinalSubmissionView ready={ready} readOnly={readOnly} initialSubmissions={sharedSubmissions} studentSessionId={studentSessionId} capabilityToken={capabilityToken} suggestedContent={draft} latestWorkId={latest?.id ?? null} onSubmitted={onFinalSubmission} />
      <p className="text-[11px] leading-5 text-[#85857e]">Your text remains yours. Avoid pasting private personal information.</p>
    </div>
  );
}

function StudentWorkFeedback({ version, readOnly, onDiscuss, onRevise }: { version: StudentWorkVersionView; readOnly: boolean; onDiscuss: () => void; onRevise: () => void }) {
  if (!version.reviewedAt) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
        <h4 className="text-sm font-bold text-amber-950">Draft {version.versionNumber} was saved, but feedback is not ready</h4>
        <p className="mt-2 text-xs leading-5 text-amber-900">Your text is still here. Retry the review when the coach is available.</p>
      </section>
    );
  }
  return (
    <section aria-label={`Feedback on draft ${version.versionNumber}`} className="rounded-2xl border border-[#155f64]/20 bg-[#f1f8f7] p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#155f64]">Feedback on draft {version.versionNumber}</p>
      <h4 className="mt-2 font-serif text-2xl">One change to work on next</h4>
      <p className="mt-2 text-xs text-[#66736e]">Based on this draft section, not the whole assignment. This is feedback, not a grade.</p>
      <div className="mt-5 space-y-4 border-t border-[#155f64]/15 pt-4 text-sm leading-6 text-[#34413d]">
        <div><p className="text-xs font-bold text-[#155f64]">What is working</p><p className="mt-1"><SkillText>{version.feedbackStrength ?? ""}</SkillText></p></div>
        <div><p className="text-xs font-bold text-[#155f64]">What needs attention</p><p className="mt-1"><SkillText>{version.feedbackGap ?? ""}</SkillText></p></div>
        <div><p className="text-xs font-bold text-[#155f64]">Your next move</p><p className="mt-1"><SkillText>{version.feedbackNextMove ?? ""}</SkillText></p></div>
      </div>
      <details className="mt-5 border-t border-[#155f64]/15 pt-4">
        <summary className="cursor-pointer text-xs font-bold text-[#155f64]">What this feedback is based on</summary>
        {version.feedbackEvidenceQuote ? <blockquote className="mt-3 border-l-2 border-[#155f64] pl-3 text-xs leading-5 text-[#52615b]">“{version.feedbackEvidenceQuote}”</blockquote> : null}
        {version.feedbackCriterion ? <p className="mt-2 text-xs text-[#52615b]">Relevant skill: <SkillText>{version.feedbackCriterion}</SkillText></p> : null}
      </details>
      {!readOnly ? <div className="mt-5 border-t border-[#155f64]/15 pt-4">
        <p className="text-xs font-bold text-[#155f64]">What will you change, and why?</p>
        <p className="mt-1 text-xs leading-5 text-[#52615b]">Decide for yourself. You can revise now or talk through the feedback first.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={onRevise} className="rounded-full bg-[#155f64] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#104f53]">Revise my work</button>
          <button type="button" onClick={onDiscuss} className="rounded-full border border-[#155f64]/25 bg-white px-4 py-2.5 text-xs font-bold text-[#155f64] hover:bg-[#e5f1ef]">Talk through this feedback</button>
        </div>
      </div> : null}
    </section>
  );
}

function FinalSubmissionView({ ready, readOnly, initialSubmissions, studentSessionId, capabilityToken, suggestedContent, latestWorkId, onSubmitted }: {
  ready: boolean;
  readOnly: boolean;
  initialSubmissions: NonNullable<RestoredDemoRun["submissions"]>;
  studentSessionId: string | null;
  capabilityToken: string | null;
  suggestedContent: string;
  latestWorkId: string | null;
  onSubmitted: () => void;
}) {
  const [content, setContent] = useState("");
  const [reflection, setReflection] = useState("");
  const [restoredSessionId, setRestoredSessionId] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<Array<{ id: string; versionNumber: number; submittedAt: string; content?: string; reflection: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!readOnly) return;
    setSubmissions(initialSubmissions);
    setContent(initialSubmissions[0]?.content ?? "");
    setReflection(initialSubmissions[0]?.reflection ?? "");
  }, [initialSubmissions, readOnly]);

  useEffect(() => {
    if (!studentSessionId) return;
    try {
      const saved = window.localStorage.getItem(`ai-thena-next-final-draft:${studentSessionId}`);
      const parsed = saved ? JSON.parse(saved) as { content?: string; reflection?: string } : null;
      setContent(parsed?.content ?? "");
      setReflection(parsed?.reflection ?? "");
    } catch {
      setContent("");
      setReflection("");
    }
    setRestoredSessionId(studentSessionId);
  }, [studentSessionId]);

  useEffect(() => {
    if (!studentSessionId || restoredSessionId !== studentSessionId) return;
    try {
      window.localStorage.setItem(`ai-thena-next-final-draft:${studentSessionId}`, JSON.stringify({ content, reflection }));
    } catch { /* The submit action still saves the final version on the server. */ }
  }, [studentSessionId, restoredSessionId, content, reflection]);

  useEffect(() => {
    if (readOnly || !ready || !studentSessionId || !capabilityToken) return;
    let active = true;
    void fetch("/api/demo/submission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "list", studentSessionId, capabilityToken }),
    }).then((response) => response.json()).then((data) => {
      if (active && Array.isArray(data.submissions)) {
        setSubmissions(data.submissions);
        const latest = data.submissions[0] as { content?: string; reflection?: string } | undefined;
        if (latest) {
          setContent((current) => current.trim() ? current : latest.content ?? "");
          setReflection((current) => current.trim() ? current : latest.reflection ?? "");
        }
      }
    }).catch(() => { if (active) setError("Saved submissions could not be loaded."); });
    return () => { active = false; };
  }, [ready, readOnly, studentSessionId, capabilityToken]);

  async function submit() {
    if (!studentSessionId || !capabilityToken || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/demo/submission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit", studentSessionId, capabilityToken, content, reflection, sourceWorkId: latestWorkId }),
      });
      const data = await response.json() as { submission?: { id: string; versionNumber: number; submittedAt: string }; assessmentState?: string; error?: string };
      if (data.submission) {
        setSubmissions((current) => [{ ...data.submission!, reflection }, ...current.filter((item) => item.id !== data.submission!.id)]);
        onSubmitted();
        setNotice(`Final version ${data.submission.versionNumber} shared. Your instructor can now see this version and your reflection.`);
      }
      if (!response.ok && !data.submission) setError(data.error ?? "The final version could not be shared.");
    } catch {
      setError("The submission could not be sent. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-2xl border border-[#155f64]/20 bg-white p-5 sm:p-6">
      <summary className="cursor-pointer text-sm font-bold text-[#155f64]">{submissions.length ? "Final version shared" : "Ready to share a final version?"}</summary>
      <p className="mt-4 max-w-2xl text-xs leading-5 text-[#626d68]">{readOnly ? "This is the final version the student shared with the instructor, together with their reflection." : "Share the version you want your instructor to review. Your instructor will see this work, your reflection, and the learning process you chose to show here."}</p>
      {submissions.length > 0 ? <p className="mt-3 rounded-xl bg-[#edf6f4] p-3 text-xs leading-5 text-[#315c55]">Version {submissions[0].versionNumber} is available to your instructor. You can keep working and share an updated version without replacing the earlier one.</p> : null}
      {!readOnly ? <button type="button" onClick={() => setContent(suggestedContent)} className="mt-4 text-xs font-bold text-[#155f64] underline underline-offset-4">Use my current work as a starting point</button> : null}
      <label htmlFor="demo-final-content" className="mt-5 block text-xs font-bold">Final work to share</label>
      <textarea id="demo-final-content" value={content} onChange={(event) => setContent(event.target.value)} rows={10} maxLength={15000} disabled={!ready || busy} className="mt-2 w-full resize-y rounded-xl border border-black/10 bg-[#fbfaf7] px-4 py-3 text-sm leading-6 outline-none focus:border-[#155f64]/50" placeholder="Paste the version you want your instructor to consider." />
      <label htmlFor="demo-final-reflection" className="mt-4 block text-xs font-bold">What changed as you worked, and why?</label>
      <textarea id="demo-final-reflection" value={reflection} onChange={(event) => setReflection(event.target.value)} rows={3} maxLength={1200} disabled={!ready || busy} className="mt-2 w-full resize-y rounded-xl border border-black/10 bg-[#fbfaf7] px-4 py-3 text-sm leading-6 outline-none focus:border-[#155f64]/50" placeholder="Briefly explain a decision, revision, or uncertainty that matters." />
      {!readOnly ? <><p className="mt-2 text-[11px] text-[#626d68]">{submissions.length ? "Changes remain private in this browser until you share an updated version." : "This text remains private in this browser until you share it."}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void submit()} disabled={!ready || busy || content.trim().length < 200 || reflection.trim().length < 20} className="rounded-full bg-[#242a29] px-5 py-3 text-xs font-bold text-white disabled:opacity-40">{busy ? "Sharing..." : submissions.length ? "Share updated version" : "Share final version"}</button>
      </div></> : null}
      {notice ? <p role="status" className="mt-3 text-xs leading-5 text-[#155f64]">{notice}</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs leading-5 text-amber-800">{error}</p> : null}
    </details>
  );
}

function ModeBadge({ mode }: { mode: ConnectionMode }) {
  const labels: Record<ConnectionMode, string> = {
    starting: "Connecting…",
    live: "Live AI",
    unavailable: "Live AI unavailable",
    worked: "Pre-recorded example",
  };
  return (
    <span className={`rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] ${mode === "live" ? "bg-emerald-50 text-emerald-700" : "bg-[#f0eee8] text-[#6c6c65]"}`}>
      {labels[mode]}
    </span>
  );
}

function LearnerProgressReviewCard({
  id,
  review,
  isEarlierReview,
  reveal,
}: {
  id: string;
  review: LearnerProgressReview;
  isEarlierReview: boolean;
  reveal: boolean;
}) {
  const hasWork = review.kind === "work_to_review";

  return (
    <section
      id={id}
      aria-label="Your progress review"
      className={`ml-11 max-w-[82%] rounded-2xl border border-[#155f64]/20 bg-[#f1f8f7] px-5 py-5 text-sm leading-6 text-[#303b38] shadow-sm ${reveal ? "progress-review-reveal" : ""}`}
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#155f64]">Your progress review</p>
      <h3 className="mt-1 font-serif text-[22px] leading-tight">
        {hasWork ? "What to build on next" : "A first attempt will help"}
      </h3>
      <p className="mt-2 text-xs text-[#61706c]">
        {isEarlierReview
          ? "This review is from earlier in the conversation. Ask for an update to include your new work."
          : "Based on the work you shared when you asked for this review. This is feedback, not a grade."}
      </p>

      {hasWork ? (
        <div className="mt-4 space-y-3">
          {review.whatIsWorking ? (
            <div>
              <p className="text-xs font-bold text-[#155f64]">What is working</p>
              <p className="mt-1"><SkillText>{review.whatIsWorking}</SkillText></p>
            </div>
          ) : null}
          {review.needsAttention ? (
            <div>
              <p className="text-xs font-bold text-[#155f64]">What needs attention</p>
              <p className="mt-1"><SkillText>{review.needsAttention}</SkillText></p>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="mt-4">I cannot yet judge your work from what you have shared. You do not need a polished answer to begin.</p>
      )}
      <div className="mt-4 border-t border-[#155f64]/15 pt-3">
        <p className="text-xs font-bold text-[#155f64]">Your next move</p>
        <p className="mt-1"><SkillText>{review.nextMove}</SkillText></p>
      </div>

      {hasWork && (review.criterion || review.evidenceExcerpt || review.supportContext) ? (
        <details className="mt-4 border-t border-[#155f64]/15 pt-3">
          <summary className="cursor-pointer text-xs font-bold text-[#155f64]">What this feedback is based on</summary>
          <div className="mt-3 space-y-2 text-xs leading-5 text-[#53615d]">
            {review.criterion ? <p>Relevant skill: <SkillText>{review.criterion}</SkillText></p> : null}
            {review.evidenceExcerpt ? <p>Your contribution: “{review.evidenceExcerpt}”</p> : null}
            {review.supportContext ? <p>{review.supportContext}</p> : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function CoachAvatar({ className, decorative = false, variant = "dark" }: {
  className: string;
  decorative?: boolean;
  variant?: "dark" | "light";
}) {
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "AI coach"}
      aria-hidden={decorative ? true : undefined}
      className={`inline-block coach-avatar coach-avatar--${variant} ${className}`}
    />
  );
}

function ConversationMessage({ message, waiting = false, waitingStatusText, animateReply = false, speaking = false, onStopSpeech }: { message: DemoMessage; waiting?: boolean; waitingStatusText?: string; animateReply?: boolean; speaking?: boolean; onStopSpeech?: () => void }) {
  const user = message.role === "user";
  if (!user && !message.content && !waiting) return null;
  return (
    <div className={`flex gap-3 ${user ? "justify-end" : "justify-start"}`} role={waiting ? "status" : undefined} aria-label={waiting ? "The AI coach is responding" : undefined}>
      {!user ? <CoachAvatar variant="light" className="mt-1 h-11 w-11 flex-none" /> : null}
      <div className={`relative max-w-[82%] rounded-2xl px-5 py-4 text-[15px] leading-7 ${waiting ? "flex min-h-[52px] min-w-[96px] items-center" : ""} ${user ? "rounded-br-sm bg-[#13677b] text-white shadow-[0_8px_22px_rgba(19,103,123,0.14)]" : "rounded-bl-sm bg-white text-[#343530] shadow-sm ring-1 ring-[#d6e5e7]"}`}>
        {waiting ? <>
          <TypingIndicator embedded statusText={waitingStatusText} />
          <span aria-hidden="true" className="pointer-events-none absolute -left-3 top-[23px] h-2 w-2 rounded-full border border-[var(--rule)] bg-white" />
          <span aria-hidden="true" className="pointer-events-none absolute -left-[21px] top-[30px] h-1 w-1 rounded-full border border-[var(--rule)] bg-white" />
        </> : <div className={animateReply && !user ? "coach-reply-enter" : undefined}><SkillMarkdown>{message.content}</SkillMarkdown></div>}
        {speaking ? <div className="mt-2 flex justify-end">
          <button type="button" onClick={onStopSpeech} aria-label="Stop speaking" title="Stop speaking" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#edf5f3] text-[#155f64] transition hover:bg-[#dceeea] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
          </button>
        </div> : null}
      </div>
      {user ? <span className="mt-1 flex h-8 w-8 flex-none items-center justify-center rounded-full bg-[#e9e2d5] text-xs font-bold text-[#6d5734]">You</span> : null}
    </div>
  );
}

function QuickPrompt({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="min-h-12 rounded-xl border border-[#155f64]/18 bg-white px-4 py-3 text-left text-xs font-semibold leading-5 text-[#155f64] shadow-sm transition hover:-translate-y-0.5 hover:border-[#155f64]/35 hover:bg-[#f7fbfa]"><SkillText>{label}</SkillText></button>;
}

type InstructorOutcomeBrief = {
  id: string;
  label: string;
  status: string;
  confidence: string | null;
  interpretation: string;
  evidenceQuote: string | null;
  supportCondition: string;
  missingEvidence: string;
  nextLevel: string;
  evidenceReferences?: Array<{ type: "exchange" | "draft"; id: string; label: string; excerpt: string }>;
};

type InstructorBriefing = {
  modeLabel: string;
  generatedAt: string | null;
  learner: string;
  assignment: string;
  course: string;
  selectedFocus: string;
  deliverable: string;
  evidenceWindow: string;
  availableEvidence: string;
  scopeValue: string;
  scopeDetail: string;
  learnerStory: string;
  attention: {
    level: "continue" | "monitor" | "check_in";
    label: string;
    summary: string;
    threshold: string;
  };
  nextStep: {
    title: string;
    explanation: string;
    lookFor: string;
  };
  status: {
    progress: string;
    understanding: string;
    barrier: string;
    independence: string;
    suggestionUse: string;
    priority: string;
  };
  milestones: MilestoneProgress[];
  outcomes: InstructorOutcomeBrief[];
  skillFocus?: InstructorOutcomeBrief;
  skillStrength?: InstructorOutcomeBrief;
  supportReviewCount?: number;
  trajectory: {
    available: boolean;
    source: "conversation" | "draft";
    change: string;
    initial: string;
    current: string;
    independence: string;
  };
  learnerAction: {
    title: string;
    explanation: string;
  };
  instructorAction: {
    title: string;
    explanation: string;
  };
  successIndicator: string;
  evidenceSources: Array<{
    label: string;
    description: string;
    available: boolean;
  }>;
  limitations: string[];
  integrity: EvidenceSnapshot["integrity"] | null;
};

function criterionAsAction(value: string) {
  const criterion = value
    .replace(/^the (?:learner|student)\s+/i, "")
    .replace(/^can\s+/i, "")
    .replace(/[.]$/, "");
  const baseVerbs: Record<string, string> = {
    adapts: "adapt",
    connects: "connect",
    explains: "explain",
    identifies: "identify",
    justifies: "justify",
    states: "state",
  };
  const action = criterion.replace(
    /(^|\band\s+)(adapts|connects|explains|identifies|justifies|states)\b/gi,
    (_match, prefix: string, verb: string) =>
      `${prefix}${baseVerbs[verb.toLowerCase()]}`
  );
  return action.charAt(0).toLowerCase() + action.slice(1);
}

function instructorLanguage(value: string) {
  return value
    .replace(/\bLearner-authored\b/g, "The student's own")
    .replace(/\blearner-authored\b/g, "the student's own")
    .replace(/\bLearner\b/g, "Student")
    .replace(/\blearner\b/g, "student");
}

function shortenEvidence(value: string | null | undefined, length = 310) {
  if (!value) return "The student has not shared any relevant work yet.";
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length).trim()}...` : clean;
}

function outcomeKey(value: string) {
  return value.split("-")[0].replace(/[^a-z]/gi, "").toLowerCase();
}

function displayOutcomeStatus(value: string | null | undefined) {
  return demoSkillStatusText(value);
}

function selectActiveMilestone(milestones: MilestoneProgress[]) {
  const revision = [...milestones]
    .reverse()
    .find((milestone) => milestone.status === "needs_revision");
  if (revision) return revision;

  const inProgress = [...milestones]
    .reverse()
    .find((milestone) => milestone.status === "in_progress");
  if (inProgress) return inProgress;

  const mostRecentlyAddressed = milestones
    .map((milestone, index) => ({ milestone, index }))
    .filter(({ milestone }) => milestone.lastUpdatedAt)
    .sort((left, right) => {
      const timeDifference =
        new Date(right.milestone.lastUpdatedAt!).getTime() -
        new Date(left.milestone.lastUpdatedAt!).getTime();
      return timeDifference || right.index - left.index;
    })[0]?.milestone;
  if (mostRecentlyAddressed) return mostRecentlyAddressed;

  const lastObservedIndex = milestones.reduce(
    (latest, milestone, index) =>
      milestone.status === "not_reached" ? latest : index,
    -1
  );
  return milestones[lastObservedIndex + 1] ?? milestones.at(-1)!;
}

function instructorAttentionForSnapshot(
  snapshot: EvidenceSnapshot,
  activeMilestone: MilestoneProgress,
  focus: InstructorOutcomeBrief
): InstructorBriefing["attention"] {
  const unresolved = snapshot.misconceptions.filter((item) => !item.resolved);
  const serious = unresolved.some(
    (item) => item.persistentlyUnresolved || item.severity === "high"
  );
  const pausedForHelp = snapshot.support.events.some(
    (event) => event.action === "independent_attempt_paused_for_help"
  );
  const focusHistory = snapshot.outcomeHistory.filter((item) => outcomeKey(item.learningOutcome) === outcomeKey(focus.label));
  const repeatedLow = focusHistory.length >= 2 && focusHistory.slice(0, 2).every((item) => /\b[1-2](?:\b|_)/.test(item.status));

  if (serious || (repeatedLow && snapshot.messages.filter((message) => message.role === "user").length >= 3)) {
    return {
      level: "check_in",
      label: "Check in with this student",
      summary:
        "The student may be stuck on the current skill after more than one opportunity to try it.",
      threshold:
        "Start with one question to find out what is blocking them before offering another explanation or example.",
    };
  }

  if (focus.status === "Not enough evidence yet" && !focus.evidenceReferences?.length) {
    return {
      level: "monitor",
      label: "Too early to tell",
      summary: "The student has started, but has not yet had a useful chance to show this skill. See what they do next before deciding whether to check in.",
      threshold: "Check in if they cannot begin a relevant attempt or ask for help after the next prompt.",
    };
  }

  if (
    pausedForHelp ||
    unresolved.length > 0 ||
    /\b[1-2](?:\b|_)/.test(focus.status) ||
    focus.status === "Not enough evidence yet" ||
    (activeMilestone.status === "needs_revision" &&
      activeMilestone.turnsSpent >= 3)
  ) {
    return {
      level: "monitor",
      label: "Keep an eye on this",
      summary:
        "The student is working through an important gap. Let the next attempt play out, then see whether they move forward.",
      threshold:
        "Check in if the student repeats the same difficulty or asks for more help after the next attempt.",
    };
  }

  if (snapshot.workVersionCount > 0 && !snapshot.messages.some((message) => message.role === "user")) {
    return {
      level: "monitor",
      label: "Wait for the next piece of work",
      summary: "The student has shared a section. This alone does not establish whether a check-in is needed.",
      threshold: "Compare the next revision and ask what changed and why if the same difficulty remains.",
    };
  }

  return {
    level: "continue",
    label: "Let the student keep working",
    summary:
      "The current work shows a useful step forward. Check the next attempt before deciding whether to step in.",
    threshold:
      "Check in if the student cannot begin, repeats the same reasoning, or asks for more help after this attempt.",
  };
}

function suggestionUseSummary(messages: EvidenceSnapshot["messages"]) {
  const common = new Set([
    "about", "after", "again", "because", "could", "from", "have", "into",
    "should", "their", "there", "these", "think", "this", "what", "when",
    "which", "with", "would", "your",
  ]);
  const tokens = (value: string) =>
    new Set(
      value
        .toLowerCase()
        .match(/[a-z]{5,}/g)
        ?.filter((token) => !common.has(token)) ?? []
    );
  let followUps = 0;
  let possibleCloseReuse = 0;

  for (let index = 1; index < messages.length; index += 1) {
    const learner = messages[index];
    const coach = messages[index - 1];
    if (learner.role !== "user" || coach.role !== "assistant") continue;
    const learnerTokens = tokens(learner.content);
    const coachTokens = tokens(coach.content);
    if (learnerTokens.size < 4 || coachTokens.size < 4) continue;
    followUps += 1;
    const overlap = [...learnerTokens].filter((token) => coachTokens.has(token)).length;
    if (overlap / learnerTokens.size >= 0.55) possibleCloseReuse += 1;
  }

  if (followUps === 0) {
    return "There is not enough follow-up work yet to see how the student used the AI coach's suggestions.";
  }
  if (possibleCloseReuse > 0) {
    return `${possibleCloseReuse} of ${followUps} follow-up responses may reuse the AI coach's wording closely. Read those exchanges before treating the work as independent.`;
  }
  return `The student does not appear to have copied the AI coach's wording closely in ${followUps} follow-up responses. That is useful, but it does not yet show that they can do the work independently.`;
}

function supportConditionForSnapshot(snapshot: EvidenceSnapshot) {
  if (snapshot.workVersionCount > 0 && !snapshot.messages.some((message) => message.role === "user")) {
    return "The student shared a draft for AI feedback. This demo cannot tell how the original draft was produced or whether a later revision was made without support.";
  }
  const completed = snapshot.support.events.some(
    (event) => event.action === "independent_attempt_completed"
  );
  const paused = snapshot.support.events.some(
    (event) => event.action === "independent_attempt_paused_for_help"
  );

  if (snapshot.support.mode === "independent") {
    return "The student is now working with less support. There is not enough evidence yet to judge how well they can do this independently.";
  }
  if (completed) {
    return "The student completed one attempt with less support. That is useful, but one attempt does not show that they can do this independently and consistently.";
  }
  if (paused) {
    return "The student began an attempt with less support and then asked for help. Read the resulting work as supported, not independent.";
  }
  return snapshot.workVersionCount > 0
    ? "The conversation involved coaching. The demo cannot tell how the shared draft was produced or whether the student can apply the skill independently."
    : "The work shown here was produced with coaching. The student has not yet shown that they can apply the skill independently.";
}

function workedMilestones(
  profile: ReasoningProfile,
  transferProfile: ReasoningProfile | null
): MilestoneProgress[] {
  const statusById: Record<string, AssignmentProgressStatus> = {
    "orient-and-select": "in_progress",
    "frame-analysis": profile.explanatoryChallenge
      ? "evidence_available"
      : "in_progress",
    "multilevel-analysis":
      profile.agents &&
      profile.attributes &&
      profile.micro &&
      profile.meso &&
      profile.macro &&
      profile.crossLevelInteractions
        ? profile.usefulness
          ? "evidence_available"
          : "needs_revision"
        : "in_progress",
    "emergent-property": "not_reached",
    "evidence-and-requirements": "in_progress",
    "independent-application":
      transferProfile && transferProfile.observedCount >= 5
        ? "evidence_available"
        : "not_reached",
  };

  return SYSTEMS_SOCIETY_DEMO.instructorEvidence.milestones.map(
    (milestone) => ({
      ...milestone,
      status: statusById[milestone.id] ?? "not_reached",
      evidenceNote:
        milestone.id === "multilevel-analysis"
          ? "The student identified relevant actors, attributes, and a plausible cross-level effect, but has not yet justified the decomposition."
          : null,
      turnsSpent: 0,
      lastUpdatedAt: null,
    })
  );
}

function buildWorkedBriefing({
  messages,
  currentProfile,
  transferProfile,
}: {
  messages: DemoMessage[];
  currentProfile: ReasoningProfile;
  transferProfile: ReasoningProfile | null;
}): InstructorBriefing {
  const learnerMessages = messages.filter((message) => message.role === "user");
  const band = getEvidenceBand(currentProfile);
  const milestones = workedMilestones(currentProfile, transferProfile);
  const activeMilestone = selectActiveMilestone(milestones);
  const missingItem = PROFILE_ITEMS.find(
    (item) => !currentProfile[item.key]
  );
  const observedItems = PROFILE_ITEMS.filter(
    (item) => currentProfile[item.key]
  ).map((item) => item.label.toLowerCase());
  const systemOutcome = SYSTEMS_SOCIETY_DEMO.outcomes.find(
    (outcome) => outcome.id === "system-analysis"
  )!;
  const supportCondition = transferProfile
    ? "A reduced-support response is available, but one attempt does not establish durable independence."
    : "The student's later reasoning followed several prompts. They have not yet shown that they can reapply it independently.";

  const outcomes = SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => {
    if (outcome.id !== "system-analysis") {
      return {
        id: outcome.id,
        label: outcome.label,
        status: "Not enough evidence yet",
        confidence: null,
        interpretation:
          "The student has not yet had a chance to show this outcome in their own work.",
        evidenceQuote: null,
        supportCondition,
        missingEvidence:
          "The student has not yet produced relevant work for this outcome.",
        nextLevel: `Ask the student to complete a task that shows the ${outcome.label} criteria in their own work.`,
      };
    }

    return {
      id: outcome.id,
      label: outcome.label,
      status: `Provisional ${band}/${SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum}`,
      confidence: "moderate",
      interpretation:
        "The student established an explanatory question, identified relevant actors and attributes, and proposed a plausible cross-level interaction. They have not yet explained why this decomposition is stronger than another plausible option.",
      evidenceQuote: learnerMessages.at(-1)?.content ?? null,
      supportCondition,
      missingEvidence:
        "The student has not yet explained why this decomposition is more useful than a simple inventory or another plausible decomposition.",
      nextLevel: `To demonstrate ${Math.min(band + 1, SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum)}/${SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum}: ${systemOutcome.rubric[Math.min(band + 1, systemOutcome.rubric.length - 1)]}`,
    };
  });

  const nextAction = missingItem
    ? LEARNER_NEXT_STEPS[missingItem.key] ?? missingItem.description
    : SYSTEMS_SOCIETY_DEMO.reducedSupportPrompt;

  return {
    modeLabel: "Pre-recorded example - instructor view",
    generatedAt: null,
    learner: "Illustrative student",
    assignment: SYSTEMS_SOCIETY_DEMO.title,
    course: SYSTEMS_SOCIETY_DEMO.course,
    selectedFocus: `${SYSTEMS_SOCIETY_DEMO.sampleSystem} - developing a question-driven multilevel analysis`,
    deliverable: SYSTEMS_SOCIETY_DEMO.instructorEvidence.deliverable.description,
    evidenceWindow: `${learnerMessages.length} student responses in one AI-supported conversation`,
    availableEvidence: "Conversation evidence only - no draft, final submission, or external performance is available.",
    scopeValue: `${systemOutcome.label} ${band}/${SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum}`,
    scopeDetail: "One provisional outcome judgment, not an overall assignment grade",
    learnerStory: `The student is currently working on ${activeMilestone.title.toLowerCase()}. They have begun to connect parts, levels, and interactions to an explanatory question, but have not fully explained why this approach is the most useful. ${supportCondition}`,
    attention: {
      level: "continue",
      label: "No check-in needed right now",
      summary:
        "The student is making progress. Let them try the next step before stepping in.",
      threshold:
        "Check in if the student cannot begin or repeats the same difficulty after the next attempt.",
    },
    nextStep: {
      title: "Let the student make the next attempt",
      explanation: nextAction,
      lookFor: activeMilestone.successIndicator,
    },
    status: {
      progress: `${activeMilestone.title}: ${assignmentProgressLabel(activeMilestone.status)}.`,
      understanding: observedItems.length
        ? `The student has shown ${observedItems.slice(0, 4).join(", ")}${observedItems.length > 4 ? ", and related elements" : ""}.`
        : "The student has not yet shared enough reasoning to draw a useful conclusion.",
      barrier: missingItem
        ? `Not yet shown - ${missingItem.label.toLowerCase()}: ${missingItem.description}`
        : "No immediate gap is visible in the work shown so far.",
      independence: supportCondition,
      suggestionUse:
        "The student revised their work after coaching. This does not yet show whether they can make the same improvement independently.",
      priority: nextAction,
    },
    milestones,
    outcomes,
    trajectory: {
      available: learnerMessages.length >= 2,
      source: "conversation",
      change:
        learnerMessages.length >= 2
          ? "The later contribution is more specific and connected than the first. Because it followed coaching, treat this as development within support, not proof of independent learning."
          : "A second substantive student response is needed before change over time can be considered.",
      initial: shortenEvidence(learnerMessages[0]?.content),
      current: shortenEvidence(learnerMessages.at(-1)?.content),
      independence: supportCondition,
    },
    learnerAction: {
      title: missingItem
        ? `Strengthen ${missingItem.label.toLowerCase()}`
        : "Reapply the reasoning with less support",
      explanation: nextAction,
    },
    instructorAction: {
      title: "Create a changed-context opportunity",
      explanation:
        "Ask the student to adapt the decomposition to a different question without reusing the earlier prompts. Compare how they reason, not only the final prose.",
    },
    successIndicator: activeMilestone.successIndicator,
    evidenceSources:
      SYSTEMS_SOCIETY_DEMO.instructorEvidence.evidenceSources.map((source) => ({
        label: source.label,
        description: source.description,
        available: source.availableInDemo,
      })),
    limitations: [
      "This is formative evidence from one illustrative AI-supported conversation, not an automated grade.",
      "Later contributions followed coaching, so improvement cannot be attributed to the AI or treated as independent performance.",
      "The student's draft, source use, final submission, and performance outside the conversation are not available.",
      "Qualified instructor judgment is required before making a consequential assessment decision.",
    ],
    integrity: null,
  };
}

function buildLiveBriefing(
  snapshot: EvidenceSnapshot,
  selectedSystem: string | null
): InstructorBriefing {
  const learnerMessages = snapshot.messages.filter(
    (message) => message.role === "user"
  );
  const model = SYSTEMS_SOCIETY_DEMO.instructorEvidence;
  const draftOnly = learnerMessages.length === 0 && snapshot.workVersionCount > 0;
  const latestDraft = snapshot.workVersions[0];
  const milestones = deriveMilestoneProgress(model, snapshot.checkpoints);
  const activeMilestone = selectActiveMilestone(milestones);
  const supportCondition = supportConditionForSnapshot(snapshot);
  const hasAssessableEvidence = (
    assessment: EvidenceSnapshot["loAssessments"][number]
  ) => {
    return (
      snapshot.integrity.complete &&
      snapshot.analysis.status === "current" &&
      hasRelevantStudentEvidence({
        status: assessment.status,
        evidenceSummary: assessment.evidenceSummary ?? "",
        opportunity: assessment.opportunity,
        applicationObserved: assessment.applicationObserved,
      })
    );
  };
  const assessmentByOutcome = new Map<
    string,
    EvidenceSnapshot["loAssessments"][number]
  >();
  for (const assessment of snapshot.loAssessments) {
    const key = outcomeKey(assessment.learningOutcome);
    if (!assessmentByOutcome.has(key)) {
      assessmentByOutcome.set(key, assessment);
    }
  }
  const evidenceAvailableCount = SYSTEMS_SOCIETY_DEMO.outcomes.filter(
    (outcome) => {
      const assessment = assessmentByOutcome.get(outcomeKey(outcome.label));
      return assessment ? hasAssessableEvidence(assessment) : false;
    }
  ).length;

  const outcomes = SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => {
    const assessment = assessmentByOutcome.get(outcomeKey(outcome.label));
    const interpretation = snapshot.skillInterpretations.find(
      (item) => outcomeKey(item.learningOutcome) === outcomeKey(outcome.label)
    );
    const noDemonstratedWork = !assessment ||
      !hasRelevantStudentEvidence({
        status: assessment.status,
        evidenceSummary: assessment.evidenceSummary ?? "",
        opportunity: assessment.opportunity,
        applicationObserved: assessment.applicationObserved,
      });
    const signal = snapshot.evidenceSignals.find((item) =>
      item.learningOutcomes?.some(
        (label) => outcomeKey(label) === outcomeKey(outcome.label)
      )
    );
    const band = demoSkillScore(assessment?.status);
    const nextBand = band === null
      ? null
      : Math.min(band + 1, SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum);

    return {
      id: outcome.id,
      label: outcome.label,
      status: noDemonstratedWork
        ? "Not enough evidence yet"
        : displayOutcomeStatus(assessment?.status),
      confidence:
        assessment && !noDemonstratedWork ? assessment.confidence : null,
      interpretation:
        instructorLanguage(assessment?.evidenceSummary ||
          "The student has not yet produced enough relevant work to interpret this outcome.",
        ),
      evidenceQuote: null,
      evidenceReferences: interpretation?.evidenceReferences.flatMap((reference) => {
        const source = reference.type === "draft"
          ? snapshot.workVersions.find((version) => version.id === reference.id)
          : snapshot.messages.find((message) => message.id === reference.id && message.role === "user");
        return source ? [{
          ...reference,
          label: reference.type === "draft"
            ? `Student draft ${"versionNumber" in source ? source.versionNumber : ""}`
            : `Student message ${learnerMessages.findIndex((message) => message.id === reference.id) + 1}`,
          excerpt: source.content,
        }] : [];
      }) ?? [],
      supportCondition: interpretation?.supportCondition || supportCondition,
      missingEvidence: snapshot.workVersionCount > 0
        ? "This ongoing assignment does not yet show whether the student can use this skill consistently in another context."
        : instructorLanguage(signal?.missingEvidence ||
          (assessment
            ? "The evidence is limited to this conversation."
            : "The student has not yet produced relevant work or reasoning.")),
      nextLevel: interpretation?.nextOpportunity || (
        nextBand === null
          ? `Ask the student to complete a task that shows the ${outcome.label} criteria in their own work.`
          : `To demonstrate ${nextBand}/${SYSTEMS_SOCIETY_DEMO.assignment.rubricScale.maximum}: ${outcome.rubric[nextBand]}`),
    };
  });

  const skillPriority = selectSkillPriority(outcomes, activeMilestone.outcomeIds);
  const skillFocus = skillPriority.focus ?? outcomes[0];
  const skillStrength = skillPriority.strongest ?? undefined;
  const latestSubmission = snapshot.submissions[0];
  const finalReviewReady = Boolean(
    latestSubmission && latestSubmission.assessments.length === SYSTEMS_SOCIETY_DEMO.outcomes.length
  );
  const skillEvidence = `${skillFocus.label}: ${skillFocus.interpretation}`;
  const criterionAction = criterionAsAction(activeMilestone.successIndicator);
  const learnerAction = `The next prompt will ask the student to ${criterionAction} without another example or model answer. The student should explain their choices, not just give a final answer.`;
  const instructorAction = `If a check-in is needed, ask the student to ${criterionAction}. Start with one question and add a hint only if they cannot begin.`;
  const trajectoryAvailable = learnerMessages.length >= 2 || snapshot.workVersions.length >= 2;
  const hasDraftRevision = snapshot.workVersions.length >= 2;
  const processAttention = instructorAttentionForSnapshot(snapshot, activeMilestone, skillFocus);
  const attention = latestSubmission
    ? {
        level: "continue" as const,
        label: finalReviewReady ? "Review the final skill evidence" : "Final version received",
        summary: finalReviewReady
          ? "The final version and proposed skill levels are ready for instructor review."
          : "The final version is saved. Its proposed skill levels are still being prepared.",
        threshold: "Check in with the student only if the submitted work or reflection raises a specific question that cannot be resolved from the evidence shown here.",
      }
    : processAttention;
  const latestStudentMessage = learnerMessages.at(-1);
  const latestActivityIsDraft = latestDraft && (!latestStudentMessage ||
    new Date(latestDraft.createdAt).getTime() > new Date(latestStudentMessage.createdAt).getTime());
  const currentFocus = latestSubmission
    ? "Final version shared"
    : latestActivityIsDraft
    ? `${latestDraft.versionNumber > 1 ? "Revising" : "Reviewing"} shared draft ${latestDraft.versionNumber}`
    : latestStudentMessage?.workVersionId
      ? `Discussing shared draft ${snapshot.workVersions.find((version) => version.id === latestStudentMessage.workVersionId)?.versionNumber ?? ""}`.trim()
      : selectedSystem
        ? `${selectedSystem} - ${activeMilestone.title.toLowerCase()}`
        : activeMilestone.title;

  return {
    modeLabel: "Current progress update",
    generatedAt: snapshot.generatedAt,
    learner: instructorLanguage(snapshot.learner.name),
    assignment: SYSTEMS_SOCIETY_DEMO.title,
    course: SYSTEMS_SOCIETY_DEMO.course,
    selectedFocus: currentFocus,
    deliverable: model.deliverable.description,
    evidenceWindow: `${learnerMessages.length} student message${learnerMessages.length === 1 ? "" : "s"}${snapshot.workVersionCount ? ` and ${snapshot.workVersionCount} shared draft version${snapshot.workVersionCount === 1 ? "" : "s"}` : ""}`,
    availableEvidence: latestSubmission
      ? "This page uses the student-AI conversation and shared drafts to interpret the learning process. The final version is reviewed separately against the same skill rubric."
      : snapshot.workVersionCount
      ? "This summary uses the student-AI conversation and the draft sections the student shared here. No final version has been shared yet."
      : "This summary uses the student-AI conversation. It does not include drafts or work completed elsewhere unless the student shares them.",
    scopeValue: snapshot.integrity.complete
      ? `${evidenceAvailableCount} of ${SYSTEMS_SOCIETY_DEMO.outcomes.length} outcomes have relevant work`
      : "Ratings withheld",
    scopeDetail: snapshot.integrity.complete
      ? `${SYSTEMS_SOCIETY_DEMO.outcomes.length - evidenceAvailableCount} ${SYSTEMS_SOCIETY_DEMO.outcomes.length - evidenceAvailableCount === 1 ? "needs" : "need"} more evidence. This is not a grade for the full assignment.`
      : "The student conversation and evidence record do not match",
    learnerStory: latestSubmission
      ? `${currentFocus}. The process evidence shows ${skillEvidence} ${finalReviewReady ? "The final version has also been reviewed against the same skills." : "The final-product skill review is still being prepared."}`
      : `${currentFocus}. ${skillEvidence} ${supportCondition}`,
    attention,
    nextStep: {
      title: latestSubmission
        ? finalReviewReady ? "Review the proposed skill levels" : "Review the submitted work"
        : attention.level === "check_in"
          ? "Ask one focused question now"
          : "Let the student try the next step",
      explanation: latestSubmission
        ? finalReviewReady
          ? "Check each proposed level against the quoted student evidence. Confirm, revise, or reject the AI suggestion before using it in feedback."
          : "The student's final version and reflection are available now. The proposed skill levels will appear when the review finishes."
        : `${skillFocus.nextLevel} Then check what they can explain or do in their own words before offering another hint.`,
      lookFor: latestSubmission
        ? "Look for alignment between the submitted work, the skill criteria, and the student's account of their decisions."
        : skillFocus.nextLevel,
    },
    status: {
      progress: `Based on ${learnerMessages.length} student message${learnerMessages.length === 1 ? "" : "s"} and ${snapshot.workVersionCount} shared draft${snapshot.workVersionCount === 1 ? "" : "s"}.`,
      understanding: skillEvidence,
      barrier: skillFocus.nextLevel,
      independence: supportCondition,
      suggestionUse: suggestionUseSummary(snapshot.messages),
      priority: latestSubmission
        ? "Review the final version against the skill rubric before deciding whether the student needs feedback or another attempt."
        : `Next, check whether the student can ${criterionAction}.`,
    },
    milestones,
    outcomes,
    skillFocus,
    skillStrength,
    supportReviewCount: snapshot.progressReviews.length,
    trajectory: {
      available: trajectoryAvailable,
      source: hasDraftRevision ? "draft" : "conversation",
      change: hasDraftRevision
        ? `The student revised the work after feedback.${latestDraft?.revisionReason ? ` Their stated focus was: ${latestDraft.revisionReason}` : ""}${skillStrength ? ` The latest evidence shows stronger application of ${skillStrength.label}: ${skillStrength.interpretation}` : ""} This development occurred with support, so it does not by itself establish independent performance.`
        : trajectoryAvailable
        ? `The student's later responses are more developed than the first. Because the AI coach helped during the conversation, this does not yet show that the student can do the same work independently.`
        : "A second substantive student response is needed before change over time can be considered.",
      initial: hasDraftRevision
        ? shortenEvidence(snapshot.workVersions.at(-1)?.content)
        : shortenEvidence(learnerMessages[0]?.content),
      current: hasDraftRevision
        ? shortenEvidence(snapshot.workVersions[0]?.content)
        : shortenEvidence(learnerMessages.at(-1)?.content),
      independence: supportCondition,
    },
    learnerAction: {
      title: latestSubmission ? "Wait for instructor feedback or share an updated version" : draftOnly ? "Revise the shared draft" : activeMilestone.title,
      explanation: latestSubmission
        ? "The final version is saved. The student can continue revising and share a new version without replacing the earlier submission."
        : draftOnly
        ? "Make one reasoned revision to the shared section and explain the choice."
        : learnerAction,
    },
    instructorAction: {
      title: latestSubmission ? "Review the final skill evidence" : draftOnly ? "Check the student's next revision" : `Check ${activeMilestone.title.toLowerCase()}`,
      explanation: latestSubmission
        ? "Compare the final version with the skill criteria and the student's process evidence. Confirm any consequential judgment yourself."
        : draftOnly
        ? "Compare the student's next version with the shared draft and ask what they changed and why before offering another hint."
        : instructorAction,
    },
    successIndicator: draftOnly
      ? "The student revises the work and can explain the reason for the change."
      : activeMilestone.successIndicator,
    evidenceSources: model.evidenceSources.map((source) => ({
      label: source.label,
      description: source.id === "learner-work-product" && latestSubmission
        ? "Draft sections and the final version the student shared here."
        : source.id === "learner-work-product" && snapshot.workVersionCount > 0
        ? "Draft sections the student shared here for feedback. No final version has been shared yet."
        : source.description,
      available: source.id === "learner-work-product"
        ? snapshot.workVersionCount > 0 || Boolean(latestSubmission)
        : source.availableInDemo,
    })),
    limitations: snapshot.limitations,
    integrity: snapshot.integrity,
  };
}

function BriefingInsight({
  label,
  text,
  tone,
}: {
  label: string;
  text: string;
  tone: "teal" | "gold" | "grey";
}) {
  const accent =
    tone === "teal"
      ? "bg-[#155f64]"
      : tone === "gold"
        ? "bg-[#c2944b]"
        : "bg-[#8b8b84]";
  return (
    <article className="rounded-[20px] bg-white p-5 ring-1 ring-black/6">
      <span className={`mb-4 block h-1 w-9 rounded-full ${accent}`} />
      <p className="text-[10px] font-bold uppercase tracking-[0.11em] text-[#777770]">
        {label}
      </p>
      <p className="mt-2 text-sm leading-6 text-[#3f403b]">
        <SkillText>{text}</SkillText>
      </p>
    </article>
  );
}

function OutcomeEvidenceCard({ outcome }: { outcome: InstructorOutcomeBrief }) {
  const assessed = outcome.status !== "Not enough evidence yet";
  const evidenceClarity =
    outcome.confidence === "high"
      ? "strong evidence"
      : outcome.confidence === "medium"
        ? "moderate evidence"
        : outcome.confidence === "low"
          ? "limited evidence"
          : null;
  return (
    <details
      className={`rounded-[22px] p-5 ring-1 ${
        assessed
          ? "bg-[#edf6f4] ring-[#155f64]/15"
          : "bg-[#f3f1eb] ring-black/5"
      }`}
    >
      <summary className="cursor-pointer list-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold">
              <SkillText>{outcome.label}</SkillText>
            </p>
            <p className="mt-1 text-xs font-bold text-[#4f5652]">
              {outcome.status}
              {evidenceClarity ? ` - ${evidenceClarity}` : ""}
            </p>
          </div>
          <span className="text-[11px] font-bold text-[#155f64]">See why +</span>
        </div>
        <p className="mt-3 text-sm leading-6 text-[#4f504b]">
          <SkillText>{outcome.interpretation}</SkillText>
        </p>
      </summary>
      <div className="mt-4 border-t border-black/7 pt-4">
        {outcome.evidenceReferences?.length ? (
          <div className="mb-4">
            <p className="mb-2 text-xs font-bold text-[#4b4d48]">Student work behind this interpretation</p>
            <div className="space-y-2">
              {outcome.evidenceReferences.map((reference) => (
                <details key={`${reference.type}-${reference.id}`} className="rounded-xl bg-white/80 px-3 py-2 text-xs leading-5">
                  <summary className="cursor-pointer font-semibold text-[#155f64]">{reference.label}</summary>
                  <p className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap text-[#4f504b]">{reference.excerpt}</p>
                </details>
              ))}
            </div>
          </div>
        ) : null}
        {outcome.evidenceQuote ? (
          <blockquote className="border-l-2 border-[#155f64] pl-4 text-xs leading-5 text-[#5f625d]">
            “{outcome.evidenceQuote}”
          </blockquote>
        ) : null}
        {assessed ? (
          <dl className="space-y-3 text-xs leading-5">
            <div>
              <dt className="font-bold text-[#4b4d48]">Support the student received</dt>
              <dd className="mt-1 text-[#707069]">{outcome.supportCondition}</dd>
            </div>
            <div>
              <dt className="font-bold text-[#4b4d48]">What this snapshot cannot show</dt>
              <dd className="mt-1 text-[#707069]"><SkillText>{outcome.missingEvidence}</SkillText></dd>
            </div>
            <div>
              <dt className="font-bold text-[#4b4d48]">What to look for next</dt>
              <dd className="mt-1 text-[#707069]"><SkillText>{outcome.nextLevel}</SkillText></dd>
            </div>
          </dl>
        ) : (
          <p className="text-xs leading-5 text-[#707069]">
            <strong>What to look for next:</strong> <SkillText>{outcome.nextLevel}</SkillText>
          </p>
        )}
      </div>
    </details>
  );
}

function SkillRubricGuide() {
  return (
    <details className="mt-5 rounded-2xl border border-black/8 bg-[#faf9f6] p-4">
      <summary className="cursor-pointer text-xs font-bold text-[#155f64]">How the 0-4 skill scale works</summary>
      <p className="mt-3 max-w-3xl text-xs leading-5 text-[#626d68]">Each score describes how well the student applied one skill in the evidence being reviewed. “Not enough evidence yet” is kept separate from the scale and is not treated as a low score.</p>
      <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {DEMO_SKILL_RUBRIC.map((level) => (
          <li key={level.score} className="rounded-xl bg-white p-3 text-xs leading-5 ring-1 ring-black/6">
            <p className="font-bold"><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded bg-[#155f64] text-[10px] text-white">{level.score}</span>{level.label}</p>
            <p className="mt-2 text-[#66665f]">{level.description}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function InstructorAssessmentAndActions({ studentSessionId, submissions, processAssessments, outcomeHistory, instructorCheckIns, canDecide, onRefresh }: {
  studentSessionId: string;
  submissions: EvidenceSnapshot["submissions"];
  processAssessments: EvidenceSnapshot["loAssessments"];
  outcomeHistory: EvidenceSnapshot["outcomeHistory"];
  instructorCheckIns: EvidenceSnapshot["instructorCheckIns"];
  canDecide: boolean;
  onRefresh?: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [revisedStatuses, setRevisedStatuses] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const latest = submissions[0];
  const historicalChanges = new Set(outcomeHistory.map((item) => item.learningOutcome)).size < outcomeHistory.length;

  async function decide(body: Record<string, string>, busyKey: string) {
    setBusyId(busyKey);
    setError(null);
    try {
      const response = await fetch("/api/demo/instructor-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "The decision could not be saved.");
      onRefresh?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The decision could not be saved.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-[26px] bg-white p-6 ring-1 ring-black/6 sm:p-8">
      <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">Skills in the learning process and final work</p>
      <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">How the student is applying the skills</h2>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-[#66665f]">Use both views. The learning process shows how the student reasoned, revised, and used support. The final version shows what the submitted work demonstrates. A strong product does not, by itself, prove independent performance.</p>
      <SkillRubricGuide />
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-[#f4f7f5] p-5">
          <h3 className="text-sm font-bold">Learning process</h3>
          <p className="mt-2 text-xs leading-5 text-[#626d68]">What the student showed in conversation, drafts, revisions, and less-supported attempts.</p>
          <ul className="mt-4 space-y-2 text-xs leading-5">
            {processAssessments.map((assessment) => <li key={assessment.learningOutcome} className="flex justify-between gap-3 border-t border-black/7 pt-2"><SkillText>{assessment.learningOutcome}</SkillText><span>{displayOutcomeStatus(assessment.status)}</span></li>)}
          </ul>
          {historicalChanges ? <details className="mt-4 text-xs"><summary className="cursor-pointer font-bold text-[#155f64]">See earlier skill interpretations</summary><ul className="mt-2 space-y-1">{outcomeHistory.map((item, index) => <li key={`${item.learningOutcome}-${item.createdAt}-${index}`}><SkillText>{item.learningOutcome}</SkillText>: {displayOutcomeStatus(item.status)} · {new Date(item.createdAt).toLocaleString()}</li>)}</ul></details> : null}
        </div>
        <div className="rounded-2xl bg-[#f5f3ee] p-5">
          <h3 className="text-sm font-bold">Submitted work</h3>
          {latest ? <>
            <p className="mt-2 text-xs leading-5 text-[#626d68]">Final version {latest.versionNumber} shared {new Date(latest.submittedAt).toLocaleString()}.</p>
            {latest.assessments.length ? <ul className="mt-4 space-y-2 text-xs leading-5">{latest.assessments.map((assessment) => <li key={assessment.id} className="flex justify-between gap-3 border-t border-black/7 pt-2"><SkillText>{assessment.learningOutcome}</SkillText><span>{displayOutcomeStatus(assessment.proposedStatus)}</span></li>)}</ul> : <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">The final version is available, but its skill-by-skill review is still being prepared. Refresh the evidence to try again.</p>}
            <p className="mt-4 text-xs leading-5"><strong>Student&apos;s reflection:</strong> {latest.reflection}</p>
            <details className="mt-4 text-xs"><summary className="cursor-pointer font-bold text-[#155f64]">Read the submitted version</summary><p className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap leading-6">{latest.content}</p></details>
          </> : <p className="mt-2 text-xs leading-5 text-[#626d68]">No final version has been shared. Process evidence should not be presented as a score for the finished assignment.</p>}
        </div>
      </div>
      {latest?.assessments.length ? <details className="mt-5 rounded-2xl border border-black/8 p-5"><summary className="cursor-pointer text-sm font-bold text-[#155f64]">Review the evidence for each final-work score</summary>
        <p className="mt-3 text-xs leading-5 text-[#626d68]">Each proposed score is tied to the submitted text. Check the explanation and quoted evidence before confirming or changing it. The system does not calculate an overall grade.</p>
        <div className="mt-4 space-y-3">{latest.assessments.map((assessment) => <article key={assessment.id} className="rounded-xl bg-[#f8f7f3] p-4 text-xs leading-5">
          <div className="flex flex-wrap justify-between gap-2"><strong><SkillText>{assessment.learningOutcome}</SkillText></strong><span>{displayOutcomeStatus(assessment.proposedStatus)} · {assessment.decision === "pending" ? "Needs instructor review" : assessment.decision === "approved" ? "Approved by instructor" : assessment.decision === "revised" ? `Instructor revised to ${displayOutcomeStatus(assessment.decidedStatus)}` : "Rejected by instructor"}</span></div>
          <p className="mt-2">{assessment.rationale}</p>
          {assessment.evidenceQuote ? <blockquote className="mt-2 border-l-2 border-[#155f64] pl-3">“{assessment.evidenceQuote}”</blockquote> : null}
          <p className="mt-2 text-[#66665f]"><strong>Limit:</strong> {assessment.limitation}</p>
          {assessment.decisionNote ? <p className="mt-2"><strong>Instructor note:</strong> {assessment.decisionNote}</p> : null}
          {canDecide ? <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/8 pt-3">
            <button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "final_skill", assessmentId: assessment.id, decision: "approved", note: decisionNote }, assessment.id)} className="rounded-full bg-[#155f64] px-3 py-2 font-bold text-white disabled:opacity-40">Approve</button>
            <select aria-label={`Revised level for ${assessment.learningOutcome}`} value={revisedStatuses[assessment.id] ?? assessment.proposedStatus} onChange={(event) => setRevisedStatuses((current) => ({ ...current, [assessment.id]: event.target.value }))} className="rounded-lg border border-black/15 bg-white p-2">{DEMO_CANONICAL_SKILL_STATUSES.map((status) => <option key={status} value={status}>{displayOutcomeStatus(status)}</option>)}</select>
            <button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "final_skill", assessmentId: assessment.id, decision: "revised", decidedStatus: revisedStatuses[assessment.id] ?? assessment.proposedStatus, note: decisionNote }, assessment.id)} className="rounded-full border border-[#155f64]/30 px-3 py-2 font-bold text-[#155f64] disabled:opacity-40">Revise level</button>
            <button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "final_skill", assessmentId: assessment.id, decision: "rejected", note: decisionNote }, assessment.id)} className="px-2 py-2 font-bold text-[#685c50] disabled:opacity-40">Reject</button>
          </div> : null}
        </article>)}</div>
        {canDecide ? <label className="mt-4 block text-xs font-bold">Note for your decision (optional)<input value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} maxLength={1200} className="mt-2 w-full rounded-lg border border-black/15 p-2 font-normal" /></label> : null}
      </details> : null}
      {canDecide ? <div className="mt-5 rounded-2xl bg-[#edf6f4] p-5 text-xs leading-5"><h3 className="font-bold">Does this student need a check-in?</h3><p className="mt-1 text-[#5a6964]">Use the evidence and suggested next step above, then record your judgment.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "check_in", studentSessionId, action: "planned", note: decisionNote }, "checkin")} className="rounded-full bg-[#155f64] px-3 py-2 font-bold text-white">Plan a check-in</button><button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "check_in", studentSessionId, action: "completed", note: decisionNote }, "checkin")} className="rounded-full border border-[#155f64]/30 px-3 py-2 font-bold text-[#155f64]">Mark check-in complete</button><button type="button" disabled={Boolean(busyId)} onClick={() => void decide({ kind: "check_in", studentSessionId, action: "not_needed", note: decisionNote }, "checkin")} className="px-2 py-2 font-bold text-[#155f64]">No check-in needed</button></div>{instructorCheckIns[0] ? <p className="mt-3 text-[#5a6964]">Last decision: {instructorCheckIns[0].action.replaceAll("_", " ")} · {new Date(instructorCheckIns[0].createdAt).toLocaleString()}</p> : null}</div> : null}
      {error ? <p role="alert" className="mt-4 text-xs text-amber-800">{error}</p> : null}
    </section>
  );
}

function InstructorBriefingView({
  briefing,
  messages,
  workVersions = [],
  submissions = [],
  processAssessments = [],
  outcomeHistory = [],
  instructorCheckIns = [],
  studentSessionId,
  progressReviews = [],
  workVersionCount = 0,
  usage,
  isRefreshing = false,
  onLearner,
  onRefresh,
  onAssignment,
  returnToWorkspace = false,
}: {
  briefing: InstructorBriefing;
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; workVersionId?: string | null }>;
  workVersions?: StudentWorkVersionView[];
  submissions?: EvidenceSnapshot["submissions"];
  processAssessments?: EvidenceSnapshot["loAssessments"];
  outcomeHistory?: EvidenceSnapshot["outcomeHistory"];
  instructorCheckIns?: EvidenceSnapshot["instructorCheckIns"];
  studentSessionId?: string;
  progressReviews?: EvidenceSnapshot["progressReviews"];
  workVersionCount?: number;
  usage?: EvidenceSnapshot["usage"];
  isRefreshing?: boolean;
  onLearner: () => void;
  onRefresh?: () => void;
  onAssignment: () => void;
  returnToWorkspace?: boolean;
}) {
  return (
    <div className="mx-auto max-w-[1160px] space-y-7">
      <section className="rounded-[28px] bg-[#242a29] p-7 text-white shadow-[0_30px_80px_rgba(39,42,37,0.16)] sm:p-10">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-[#a9d9d5]">
              {briefing.modeLabel}
            </span>
            {briefing.learner.startsWith("Sample student") ? <p className="mt-3 text-xs leading-5 text-white/65">Illustrative student messages, draft versions, and draft feedback. The outcome review below was generated from this example.</p> : null}
            <h1 className="mt-5 font-serif text-[clamp(2.25rem,4vw,4rem)] leading-[1.02] tracking-[-0.035em]">
              {briefing.attention.label}
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-white/65">
              {briefing.attention.summary}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onLearner}
                className="rounded-full bg-white px-4 py-2.5 text-xs font-bold text-[#242a29] hover:bg-[#edf6f4]"
              >
                {returnToWorkspace ? "Back to demo workspace" : "Return to the student conversation"}
              </button>
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={isRefreshing}
                  className="rounded-full border border-white/20 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/8"
                >
                  {isRefreshing ? "Checking evidence..." : "Refresh evidence"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onAssignment}
                className="px-2 py-2.5 text-xs font-bold text-[#a9d9d5] underline decoration-white/20 underline-offset-4 hover:text-white"
              >
                Compare with the assignment and rubric
              </button>
            </div>
          </div>
          <div className="max-w-md rounded-2xl bg-white/8 p-5 ring-1 ring-white/10">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">
              Recommended next step
            </p>
            <p className="mt-2 font-serif text-2xl leading-8">
              <SkillText>{briefing.nextStep.title}</SkillText>
            </p>
            <p className="mt-3 text-xs leading-5 text-white/68">
              <SkillText>{briefing.nextStep.explanation}</SkillText>
            </p>
            <p className="mt-4 border-t border-white/10 pt-4 text-[11px] leading-5 text-white/48">
              {briefing.attention.threshold}
            </p>
          </div>
        </div>
        <dl className="mt-8 grid gap-3 border-t border-white/10 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Student", briefing.learner],
            ["Course and assignment", `${briefing.course} - ${briefing.assignment}`],
            ["Working on now", briefing.selectedFocus],
            ["Based on", briefing.evidenceWindow],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-black/10 px-4 py-3">
              <dt className="text-[9px] font-bold uppercase tracking-[0.12em] text-white/40">
                {label}
              </dt>
              <dd className="mt-1 text-xs font-semibold leading-5 text-white/80">
                <SkillText>{value}</SkillText>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-[10px] leading-4 text-white/38">
          Learning outcomes: <SkillText>{briefing.scopeValue}</SkillText>. {briefing.scopeDetail}
        </p>
      </section>

      {briefing.integrity && !briefing.integrity.complete ? (
        <section className="rounded-[22px] border border-amber-300 bg-amber-50 p-6 text-amber-950">
          <p className="text-xs font-bold uppercase tracking-[0.11em]">Summary not ready</p>
          <h2 className="mt-2 font-serif text-2xl tracking-[-0.02em]">Wait before using the outcome ratings</h2>
          <p className="mt-3 max-w-3xl text-sm leading-6">{briefing.integrity.message}</p>
          {onRefresh ? <button type="button" onClick={onRefresh} className="mt-4 text-xs font-bold text-amber-950 underline underline-offset-4">Try refreshing the evidence</button> : null}
        </section>
      ) : null}

      <section className="rounded-[26px] bg-white p-6 shadow-[0_22px_65px_rgba(40,42,36,0.07)] ring-1 ring-black/6 sm:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">At a glance</p>
            <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">What you need to know</h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-[#777770]">Start here. Open a section below if you need the evidence behind this summary.</p>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <BriefingInsight label="Where they are" text={`Current focus: ${briefing.selectedFocus}. ${briefing.status.progress}`} tone="teal" />
          <BriefingInsight label="What they have shown" text={briefing.skillStrength ? `${briefing.skillStrength.label}: ${briefing.skillStrength.interpretation}` : briefing.skillFocus?.status === "Not enough evidence yet" ? "The student has begun, but there is not yet enough relevant work to judge skill application." : briefing.status.understanding} tone="teal" />
          <BriefingInsight label="What still needs checking" text={briefing.skillFocus ? `${briefing.skillFocus.label}: ${briefing.skillFocus.nextLevel}` : briefing.status.independence} tone="gold" />
        </div>
        <p className="mt-5 rounded-2xl bg-[#edf6f4] px-5 py-4 text-sm leading-6 text-[#344641]"><strong>For the instructor:</strong> <SkillText>{briefing.nextStep.explanation}</SkillText> {submissions.length ? "Use your judgment before turning this into feedback or a score." : briefing.attention.level === "check_in" ? "A check-in may help now." : "Let the student attempt this first; check in if the difficulty persists."}</p>
        <details className="mt-4 rounded-2xl bg-[#f5f3ee] p-5 ring-1 ring-black/5">
          <summary className="cursor-pointer text-xs font-bold text-[#155f64]">How much support did the student use?</summary>
          <p className="mt-3 text-sm leading-6 text-[#50514c]"><SkillText>{briefing.status.independence}</SkillText></p>
          <p className="mt-2 text-sm leading-6 text-[#50514c]"><SkillText>{briefing.status.suggestionUse}</SkillText></p>
          {briefing.supportReviewCount ? <p className="mt-2 text-sm leading-6 text-[#50514c]">The student requested {briefing.supportReviewCount} AI progress review{briefing.supportReviewCount === 1 ? "" : "s"}. These reviews are support they received, not evidence that they can perform a skill.</p> : null}
          {progressReviews.length ? (
            <details className="mt-4 rounded-xl bg-white p-4 text-xs leading-5">
              <summary className="cursor-pointer font-semibold text-[#155f64]">See the AI reviews the student received</summary>
              <ol className="mt-3 space-y-2">
                {progressReviews.map((review) => <li key={review.id} className="border-t border-black/8 pt-2"><strong>{review.criterion ?? "Assignment progress"}:</strong> {review.nextMove}</li>)}
              </ol>
            </details>
          ) : null}
        </details>
      </section>

      {studentSessionId ? (
        <InstructorAssessmentAndActions
          studentSessionId={studentSessionId}
          submissions={submissions}
          processAssessments={processAssessments}
          outcomeHistory={outcomeHistory}
          instructorCheckIns={instructorCheckIns}
          canDecide={returnToWorkspace}
          onRefresh={onRefresh}
        />
      ) : null}

      {workVersionCount > 0 ? (
        <details className="rounded-[24px] bg-white p-6 ring-1 ring-black/6 sm:p-8">
          <summary className="cursor-pointer text-sm font-bold text-[#155f64]">See the student&apos;s shared drafts ({workVersionCount})</summary>
          <p className="mt-4 text-xs leading-5 text-[#66665f]">These are sections the student shared for feedback while working. They are separate from the final version.</p>
          <div className="mt-5 space-y-4">
            {workVersions.map((version) => (
              <article key={version.id} className="rounded-2xl bg-[#f5f3ee] p-5 ring-1 ring-black/5">
                <h3 className="text-sm font-bold">Draft {version.versionNumber}{version === workVersions[0] ? " - latest" : ""}</h3>
                {version.revisionReason ? <p className="mt-2 text-xs text-[#616660]"><strong>What the student changed or wanted to test:</strong> {version.revisionReason}</p> : version.focusQuestion ? <p className="mt-2 text-xs text-[#616660]"><strong>Student&apos;s question:</strong> {version.focusQuestion}</p> : null}
                <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-[#3f4743]">{version.content}</p>
                {version.feedbackStrength ? (
                  <details className="mt-4 border-t border-black/8 pt-3">
                    <summary className="cursor-pointer text-xs font-bold text-[#155f64]">Feedback the student received</summary>
                    <p className="mt-2 text-xs leading-5 text-[#606860]">{version.feedbackStrength} {version.feedbackGap} {version.feedbackNextMove}</p>
                  </details>
                ) : null}
              </article>
            ))}
          </div>
        </details>
      ) : null}

      <details className="rounded-[26px] bg-white p-6 shadow-[0_22px_65px_rgba(40,42,36,0.07)] ring-1 ring-black/6 sm:p-8">
        <summary className="cursor-pointer list-none">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">
              Assignment stages
            </p>
            <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">
              What the student has worked on
            </h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-[#777770]">
            These stages show where relevant evidence is available. They are not a completion checklist: a later stage may contain evidence while an earlier one still needs attention.
          </p>
        </div>
        </summary>
        <ol className="mt-6 grid gap-3 lg:grid-cols-2">
          {briefing.milestones.map((milestone, index) => {
            const status = assignmentProgressLabel(milestone.status);
            const statusClass =
              milestone.status === "evidence_available"
                ? "bg-[#155f64] text-white"
                : milestone.status === "needs_revision"
                  ? "bg-amber-100 text-amber-900"
                  : milestone.status === "in_progress"
                    ? "bg-[#dcebea] text-[#155f64]"
                    : "bg-black/6 text-[#777770]";
            return (
              <li key={milestone.id} className="rounded-2xl bg-[#f7f5f0] p-5 ring-1 ring-black/5">
                <div className="flex items-start gap-4">
                  <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-white text-xs font-bold text-[#155f64] ring-1 ring-black/6">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="text-sm font-bold leading-5">
                        <SkillText>{milestone.title}</SkillText>
                      </h3>
                      <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${statusClass}`}>
                        {status}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-5 text-[#686861]">
                      <SkillText>{milestone.description}</SkillText>
                    </p>
                    {milestone.evidenceNote ? (
                      <p className="mt-3 rounded-xl bg-white px-3 py-2 text-xs leading-5 text-[#5f625d]">
                        <SkillText>{instructorLanguage(milestone.evidenceNote)}</SkillText>
                      </p>
                    ) : null}
                    <p className="mt-3 text-[11px] leading-5 text-[#7a7a73]">
                      <strong>What would show this clearly:</strong>{" "}
                      <SkillText>{milestone.successIndicator}</SkillText>
                    </p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </details>

      <details className="rounded-[26px] bg-white/72 p-6 ring-1 ring-black/6 sm:p-8">
        <summary className="cursor-pointer list-none">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#155f64]">
              Process evidence
            </p>
            <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">
              Evidence behind the process scores
            </h2>
          </div>
          <p className="max-w-sm text-xs leading-5 text-[#777770]">
            Open a skill to see the student work, support conditions, limits, and what to look for next.
          </p>
        </div>
        </summary>
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          {briefing.outcomes.map((outcome) => (
            <OutcomeEvidenceCard key={outcome.id} outcome={outcome} />
          ))}
        </div>
        <p className="mt-5 rounded-xl bg-[#f5f3ee] px-4 py-3 text-xs leading-5 text-[#686861]">
          <strong>Also required:</strong> <SkillText>{SYSTEMS_SOCIETY_DEMO.additionalSkill.label}</SkillText> shapes how the student explains the system for a reader. It is not scored separately here because the assignment does not include a rubric for it.
        </p>
      </details>

      <details className="rounded-[26px] bg-white p-6 ring-1 ring-black/6 sm:p-8">
        <summary className="cursor-pointer list-none">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#7c633a]">
            Change over time
          </p>
          <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">
            How the student&apos;s work changed
          </h2>
        </div>
        </summary>
        <p className="mt-5 rounded-2xl bg-[#f5f3ee] p-5 text-sm leading-6 text-[#50514c] ring-1 ring-black/5"><SkillText>{briefing.trajectory.change}</SkillText></p>
        {briefing.trajectory.available ? (
          <details className="mt-4 rounded-2xl border border-black/8 p-5">
            <summary className="cursor-pointer text-xs font-bold text-[#155f64]">Compare the student&apos;s first and latest responses</summary>
            <div className="mt-5 grid gap-4 lg:grid-cols-3">
              {[
                [briefing.trajectory.source === "draft" ? "First shared draft" : "First response", briefing.trajectory.initial],
                [briefing.trajectory.source === "draft" ? "Latest shared draft" : "Latest response", briefing.trajectory.current],
                ["Work with less support", briefing.trajectory.independence],
              ].map(([label, value]) => (
                <article key={label} className="rounded-2xl bg-[#f5f3ee] p-5 ring-1 ring-black/5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.11em] text-[#777770]">{label}</p>
                  <p className="mt-3 text-sm leading-6 text-[#50514c]"><SkillText>{value}</SkillText></p>
                </article>
              ))}
            </div>
            {briefing.trajectory.source === "draft" && messages.filter((message) => message.role === "user").length >= 2 ? (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <p className="rounded-xl bg-[#f5f3ee] p-4 text-xs leading-5"><strong>First conversation attempt:</strong> <SkillText>{shortenEvidence(messages.find((message) => message.role === "user")?.content, 240)}</SkillText></p>
                <p className="rounded-xl bg-[#f5f3ee] p-4 text-xs leading-5"><strong>Latest conversation attempt:</strong> <SkillText>{shortenEvidence([...messages].reverse().find((message) => message.role === "user")?.content, 240)}</SkillText></p>
              </div>
            ) : null}
          </details>
        ) : null}
      </details>

      <details className="rounded-[24px] bg-white/72 p-6 ring-1 ring-black/6 sm:p-8">
        <summary className="cursor-pointer list-none">
          <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#155f64]">
            Evidence included
          </p>
          <h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">
            What is this summary based on?
          </h2>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-[#66665f]">
            {briefing.availableEvidence}
          </p>
        </summary>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {briefing.evidenceSources.map((source) => (
            <article key={source.label} className="rounded-2xl bg-white p-5 ring-1 ring-black/6">
              <p className={`text-[10px] font-bold uppercase tracking-[0.1em] ${source.available ? "text-[#155f64]" : "text-[#8a6d3b]"}`}>
                {source.available ? "Available" : "Not available"}
              </p>
              <h3 className="mt-2 text-sm font-bold">{source.label}</h3>
              <p className="mt-2 text-xs leading-5 text-[#707069]">{source.description}</p>
            </article>
          ))}
        </div>
      </details>

      {usage ? (
        <details className="rounded-[22px] bg-white/70 p-6 ring-1 ring-black/6">
          <summary className="cursor-pointer text-sm font-bold">
            Demo diagnostics: usage and estimated API cost
          </summary>
          <p className="mt-4 max-w-3xl text-xs leading-5 text-[#6d6d66]">
            This operational information is separate from the student progress summary. Cost is an estimate based on recorded token use and the pricing version shown below.
          </p>
          <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl bg-white p-4 ring-1 ring-black/6">
              <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#777770]">Estimated cost</dt>
              <dd className="mt-2 text-xl font-bold text-[#155f64]">${usage.estimatedCostUsd.toFixed(4)}</dd>
            </div>
            <div className="rounded-2xl bg-white p-4 ring-1 ring-black/6">
              <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#777770]">Model requests</dt>
              <dd className="mt-2 text-xl font-bold">{usage.requestCount}</dd>
              <p className="mt-1 text-[11px] leading-4 text-[#777770]">{usage.models.join(", ") || "No model use recorded"}</p>
            </div>
            <div className="rounded-2xl bg-white p-4 ring-1 ring-black/6">
              <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#777770]">Average response time</dt>
              <dd className="mt-2 text-xl font-bold">{(usage.averageLatencyMs / 1000).toFixed(1)}s</dd>
              <p className="mt-1 text-[11px] leading-4 text-[#777770]">First text: {usage.averageTimeToFirstTextMs == null ? "not recorded" : `${(usage.averageTimeToFirstTextMs / 1000).toFixed(1)}s`}</p>
            </div>
            <div className="rounded-2xl bg-white p-4 ring-1 ring-black/6">
              <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#777770]">Automatic retries</dt>
              <dd className="mt-2 text-xl font-bold">{usage.retries}</dd>
            </div>
          </dl>
          <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
            {[
              ["Input", usage.inputTokens],
              ["Cache creation", usage.cacheCreationInputTokens],
              ["Cache read", usage.cacheReadInputTokens],
              ["Output", usage.outputTokens],
              ["Reasoning within output", usage.thinkingTokens],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[#f4f2ed] px-4 py-3">
                <dt className="text-[#777770]">{label} tokens</dt>
                <dd className="mt-1 font-bold">{Number(value).toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-[10px] text-[#888880]">Pricing reference: {usage.pricingVersion}</p>
        </details>
      ) : null}

      <details className="rounded-[22px] bg-white/70 p-6 ring-1 ring-black/6">
        <summary className="cursor-pointer text-sm font-bold">
          See the conversation behind this summary
        </summary>
        <div className="mt-5 space-y-4 border-t border-black/7 pt-5">
          {messages.map((message) => (
            <blockquote
              key={message.id}
              className={`border-l-2 pl-4 text-sm leading-6 ${
                message.role === "user"
                  ? "border-[#155f64]"
                  : "border-[#c59a55] text-[#686861]"
              }`}
            >
              <strong className="mr-2 text-xs uppercase tracking-[0.08em]">
                {message.role === "user" ? "Student" : "AI coach"}
              </strong>
              {message.workVersionId ? <span className="mr-2 text-xs text-[#777770]">(discussing shared draft {workVersions.find((version) => version.id === message.workVersionId)?.versionNumber ?? ""})</span> : null}
              <SkillText>{message.content.replace(/\*\*/g, "")}</SkillText>
            </blockquote>
          ))}
        </div>
      </details>

      <details className="rounded-[22px] border border-dashed border-black/15 p-6">
        <summary className="cursor-pointer text-sm font-bold">Keep in mind</summary>
        <ul className="mt-4 grid gap-2 border-t border-black/7 pt-4 text-xs leading-5 text-[#696961] sm:grid-cols-2">
          {briefing.limitations.map((limitation) => (
            <li key={limitation}>- {limitation}</li>
          ))}
        </ul>
      </details>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[22px] bg-[#242a29] px-6 py-5 text-white">
        <p className="max-w-2xl text-xs leading-5 text-white/58">
          This summary supports your professional judgment. It is not a grade and does not trigger an automatic intervention.
        </p>
        <button type="button" onClick={onLearner} className="rounded-full bg-white px-5 py-3 text-xs font-bold text-[#242a29] hover:bg-[#edf6f4]">{returnToWorkspace ? "Back to demo workspace" : "Return to the student conversation"} →</button>
      </div>
    </div>
  );
}

function InstructorView({
  messages,
  firstProfile,
  currentProfile,
  transferProfile,
  connectionMode,
  supportLevel,
  supportMode,
  selectedSystem,
  workVersions,
  workLoading,
  evidenceSnapshot,
  evidenceLoading,
  evidenceError,
  onWorked,
  onLearner,
  onRefresh,
  onAssignment,
  returnToWorkspace = false,
}: {
  messages: DemoMessage[];
  firstProfile: ReasoningProfile;
  currentProfile: ReasoningProfile;
  transferProfile: ReasoningProfile | null;
  connectionMode: ConnectionMode;
  supportLevel: number;
  supportMode: SupportMode;
  selectedSystem: string | null;
  workVersions: StudentWorkVersionView[];
  workLoading: boolean;
  evidenceSnapshot: EvidenceSnapshot | null;
  evidenceLoading: boolean;
  evidenceError: string | null;
  onWorked: () => void;
  onLearner: () => void;
  onRefresh: () => void;
  onAssignment: () => void;
  returnToWorkspace?: boolean;
}) {
  const userMessages = messages.filter((message) => message.role === "user");
  const band = userMessages.length ? getEvidenceBand(currentProfile) : null;
  const growth = currentProfile.observedCount - firstProfile.observedCount;
  const transferEvidence = Boolean(transferProfile && transferProfile.observedCount >= 5);
  const missing = PROFILE_ITEMS.filter((item) => !currentProfile[item.key]);

  if (connectionMode === "live" && (userMessages.length > 0 || workVersions.length > 0 || evidenceLoading || Boolean(evidenceSnapshot?.submissions.length))) {
    if (!evidenceSnapshot && (evidenceLoading || !evidenceError)) {
      return (
        <InstructorLoading
          learnerContributionCount={userMessages.length}
          workVersionCount={workVersions.length}
          assignmentPosition={userMessages.length === 0 && workVersions.length > 0
            ? "Assignment stage not yet established"
            : deterministicAssignmentPosition(currentProfile, selectedSystem)}
          currentFocus={
            userMessages.length === 0 && workVersions.length > 0
              ? "Reviewing a shared draft section"
              : selectedSystem
              ? `Analyzing ${selectedSystem}`
              : "Understanding the task and selecting a system"
          }
          supportCondition={
            supportMode === "independent"
              ? "Reduced support is active for the next learner attempt."
              : `Adaptive support is active at level ${supportLevel} of 6.`
          }
        />
      );
    }
    if (evidenceError || !evidenceSnapshot) {
      return (
        <section className="mx-auto max-w-3xl rounded-[28px] bg-white p-10 text-center shadow-[0_30px_90px_rgba(40,42,36,0.10)] ring-1 ring-black/6">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-lg text-amber-700">!</span>
          <h2 className="mt-5 font-serif text-4xl tracking-[-0.03em]">The progress summary could not be prepared.</h2>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-[#696961]">{evidenceError || "The review did not return a result."}</p>
          <button type="button" onClick={onLearner} className="mt-7 rounded-full bg-[#155f64] px-5 py-3 text-sm font-bold text-white">{returnToWorkspace ? "Back to demo workspace" : "Return to the student conversation"}</button>
        </section>
      );
    }
    if (
      !evidenceSnapshot.integrity.complete ||
      evidenceSnapshot.analysis.status !== "current"
    ) {
      const explanation = !evidenceSnapshot.integrity.complete
        ? evidenceSnapshot.integrity.message
        : evidenceSnapshot.analysis.message;
      return (
        <section className="mx-auto max-w-4xl rounded-[28px] bg-white p-8 shadow-[0_30px_90px_rgba(40,42,36,0.10)] ring-1 ring-black/6 sm:p-10">
          <span className="inline-flex rounded-full bg-amber-50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-amber-800">
            Progress summary not ready
          </span>
          <h2 className="mt-5 font-serif text-4xl tracking-[-0.03em]">
            The conversation is available, but this summary is not up to date.
          </h2>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-[#696961]">
            {explanation} The panel will not draw conclusions until it can review the complete, current conversation.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button type="button" onClick={onRefresh} className="rounded-full bg-[#155f64] px-5 py-3 text-sm font-bold text-white">
              Try preparing the summary again
            </button>
            <button type="button" onClick={onLearner} className="rounded-full border border-black/10 px-5 py-3 text-sm font-semibold">
              {returnToWorkspace ? "Back to demo workspace" : "Return to the student conversation"}
            </button>
          </div>
          <details className="mt-8 rounded-[18px] bg-[#f4f2ec] p-5">
            <summary className="cursor-pointer text-sm font-bold text-[#155f64]">
              See the student conversation
            </summary>
            <div className="mt-5 space-y-4 border-t border-black/7 pt-5">
              {evidenceSnapshot.messages.map((message) => (
                <blockquote key={message.id} className={`border-l-2 pl-4 text-sm leading-6 ${message.role === "user" ? "border-[#155f64]" : "border-[#c59a55] text-[#686861]"}`}>
                  <strong className="mr-2 text-xs uppercase tracking-[0.08em]">{message.role === "user" ? "Student" : "AI coach"}</strong>
                  <SkillText>{message.content}</SkillText>
                </blockquote>
              ))}
            </div>
          </details>
        </section>
      );
    }
    return (
      <>
      {evidenceSnapshot.isPreparedExample ? <p className="mx-auto mb-5 max-w-[1160px] rounded-xl border border-[#cdbb86] bg-[#fbf5e8] px-5 py-3 text-xs leading-5 text-[#65512d]">Prepared example for testing this interface. Its skill interpretations are illustrative, not a live AI assessment of a real student.</p> : null}
      <InstructorBriefingView
        briefing={buildLiveBriefing(evidenceSnapshot, selectedSystem)}
        messages={evidenceSnapshot.messages}
        workVersions={evidenceSnapshot.workVersions}
        submissions={evidenceSnapshot.submissions}
        processAssessments={evidenceSnapshot.loAssessments}
        outcomeHistory={evidenceSnapshot.outcomeHistory}
        instructorCheckIns={evidenceSnapshot.instructorCheckIns}
        studentSessionId={evidenceSnapshot.studentSessionId}
        progressReviews={evidenceSnapshot.progressReviews}
        workVersionCount={evidenceSnapshot.workVersionCount}
        usage={evidenceSnapshot.usage}
        isRefreshing={evidenceLoading}
        onLearner={onLearner}
        onRefresh={onRefresh}
        onAssignment={onAssignment}
        returnToWorkspace={returnToWorkspace}
      />
      </>
    );
  }

  if (!userMessages.length && workLoading && connectionMode === "live") {
    return <p className="mx-auto max-w-3xl rounded-2xl bg-white p-8 text-sm text-[#5f6560]" role="status">Checking for work the student has shared...</p>;
  }

  if (!userMessages.length) {
    return (
      <section className="mx-auto max-w-3xl rounded-[28px] bg-white p-10 text-center shadow-[0_30px_90px_rgba(40,42,36,0.10)] ring-1 ring-black/6">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#efece4] text-lg">◎</span>
        <h2 className="mt-5 font-serif text-4xl tracking-[-0.03em]">There is no student work to review yet.</h2>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-[#696961]">There is nothing to interpret until the student has had a chance to respond.</p>
        <div className="mt-7 flex justify-center gap-3"><button type="button" onClick={onLearner} className="rounded-full bg-[#155f64] px-5 py-3 text-sm font-bold text-white">Return to the student experience</button><button type="button" onClick={onWorked} className="rounded-full border border-black/10 px-5 py-3 text-sm font-semibold">Load a worked example</button></div>
      </section>
    );
  }

  if (connectionMode === "worked") {
    return (
      <InstructorBriefingView
        briefing={buildWorkedBriefing({
          messages,
          currentProfile,
          transferProfile,
        })}
        messages={messages}
        onLearner={onLearner}
        onAssignment={onAssignment}
        returnToWorkspace={returnToWorkspace}
      />
    );
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-7">
      <section className="rounded-[28px] bg-[#242a29] p-7 text-white shadow-[0_30px_80px_rgba(39,42,37,0.16)] sm:p-10">
        <div className="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-[#a9d9d5]">Pre-recorded example · instructor view</span>
            <h1 className="mt-5 max-w-3xl font-serif text-[clamp(2.25rem,4vw,4rem)] leading-[1.02] tracking-[-0.035em]">What does the conversation reveal about the student&apos;s thinking?</h1>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-white/62">This example uses a pre-recorded conversation, not work from a live AI session. It is a progress summary for instructor review, not a grade or a claim that the student has mastered the outcomes.</p>
            <button type="button" onClick={onAssignment} className="mt-5 text-xs font-bold text-[#a9d9d5] underline decoration-white/20 underline-offset-4 hover:text-white">Review the relevant assignment instructions</button>
          </div>
          <div className="flex-none rounded-2xl bg-white/8 p-5 text-right ring-1 ring-white/10">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">Provisional rubric match</p>
            <p className="mt-2 font-serif text-5xl">{band}<span className="text-xl text-white/40">/4</span></p>
            <p className="mt-2 inline-flex rounded-md bg-[#edf4ff] px-2 py-1 text-xs"><SkillText>#SystemAnalysis</SkillText></p>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <EvidenceSummary label="Observed" tone="teal" text={`${currentProfile.observedCount} of 8 target reasoning elements are visible across ${userMessages.length} student response${userMessages.length === 1 ? "" : "s"}.`} />
        <EvidenceSummary label="What this suggests" tone="gold" text={growth > 0 ? `The student's later contributions contain ${growth} more target element${growth === 1 ? "" : "s"} than the first attempt, after receiving support.` : "The conversation shows where the decomposition remains incomplete. Improvement is not yet visible."} />
        <EvidenceSummary label="Not established" tone="grey" text={transferEvidence ? "One reduced-support response is promising, but it does not establish durable or general transfer." : "Independent application, durable transfer, and AI-caused improvement have not been established."} />
      </section>

      <section className="rounded-[26px] bg-white p-6 shadow-[0_22px_65px_rgba(40,42,36,0.07)] ring-1 ring-black/6 sm:p-8">
        <div className="flex flex-col gap-4 border-b border-black/7 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#155f64]">Student reasoning</p><h2 className="mt-2 font-serif text-3xl tracking-[-0.025em]">What appeared in the student&apos;s reasoning</h2></div>
          <p className="max-w-sm text-xs leading-5 text-[#777770]">Seeing an element once does not show how well the student understands it. Use these indicators to locate the relevant parts of the conversation before making a judgment.</p>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {PROFILE_ITEMS.map((item) => {
            const present = Boolean(currentProfile[item.key]);
            return (
              <div key={item.key} className={`rounded-2xl p-4 ring-1 ${present ? "bg-[#edf6f4] ring-[#155f64]/15" : "bg-[#f4f2ed] ring-black/5"}`}>
                <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold">{item.label}</p><span aria-label={present ? "Observed" : "Not yet observed"} className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${present ? "bg-[#155f64] text-white" : "bg-black/7 text-[#777770]"}`}>{present ? "✓" : "-"}</span></div>
                <p className="mt-2 text-xs leading-5 text-[#6d6d66]">{item.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <RecommendationCard
          kicker="Next move for the learner"
          title={missing.length ? `Strengthen: ${missing[0].label.toLowerCase()}` : "Test the reasoning with a changed question"}
          text={missing.length ? LEARNER_NEXT_STEPS[missing[0].key] ?? missing[0].description : SYSTEMS_SOCIETY_DEMO.reducedSupportPrompt}
          action="Return to the student view"
          onAction={onLearner}
        />
        <RecommendationCard
          kicker="Next move for the instructor"
          title={transferEvidence ? "Repeat later with less support" : "Create an independent opportunity"}
          text={transferEvidence ? "Use another system or explanatory question after a delay. Compare the reasoning process, not only the final prose." : "Ask the student to adapt the decomposition to a different subway question without reusing the earlier prompts. Review what persists and what disappears."}
        />
      </section>

      <details className="rounded-[22px] bg-white/70 p-6 ring-1 ring-black/6">
        <summary className="cursor-pointer text-sm font-bold">Inspect the conversation used as evidence</summary>
        <div className="mt-5 space-y-4 border-t border-black/7 pt-5">
          {messages.filter((message) => message.content).map((message) => (
            <blockquote key={message.id} className={`border-l-2 pl-4 text-sm leading-6 ${message.role === "user" ? "border-[#155f64]" : "border-[#c59a55] text-[#686861]"}`}>
              <strong className="mr-2 text-xs uppercase tracking-[0.08em]">{message.role === "user" ? "Student" : "AI coach"}</strong><SkillText>{message.content.replace(/\*\*/g, "")}</SkillText>
            </blockquote>
          ))}
          <p className="pt-2 text-[11px] text-[#85857e]">Experience mode: {connectionMode}. Support state: {supportMode}. Support rung reached: {supportLevel}/6.</p>
        </div>
      </details>
    </div>
  );
}

function deterministicAssignmentPosition(
  profile: ReasoningProfile,
  selectedSystem: string | null
) {
  if (!selectedSystem) return "Understand the task and select a system";
  if (!profile.explanatoryChallenge) return "Frame the explanatory question";
  if (
    !profile.agents ||
    !profile.micro ||
    !profile.meso ||
    !profile.macro ||
    !profile.crossLevelInteractions
  ) {
    return "Develop the multilevel system analysis";
  }
  if (!profile.usefulness || !profile.alternativeDecomposition) {
    return "Justify and refine the decomposition";
  }
  return "Support and present the analysis";
}

function InstructorLoading({
  learnerContributionCount,
  workVersionCount,
  assignmentPosition,
  currentFocus,
  supportCondition,
}: {
  learnerContributionCount: number;
  workVersionCount: number;
  assignmentPosition: string;
  currentFocus: string;
  supportCondition: string;
}) {
  return (
    <div className="mx-auto max-w-[1160px] space-y-5">
      <section className="rounded-[28px] bg-[#242a29] p-7 text-white shadow-[0_30px_80px_rgba(39,42,37,0.16)] sm:p-10">
        <div className="flex flex-col gap-7 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-[#a9d9d5]">
              Reviewing the student&apos;s work
            </span>
            <h1 className="mt-5 font-serif text-[clamp(2.25rem,4vw,3.7rem)] leading-[1.02] tracking-[-0.035em]">
              What you can see now
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-white/65">
              The work shared and support conditions are available now. The learning outcome review is still being prepared.
            </p>
          </div>
          <div className="flex items-center gap-4 rounded-2xl bg-white/8 px-5 py-4 ring-1 ring-white/10">
            <span className="block h-8 w-8 animate-spin rounded-full border-2 border-[#a9d9d5]/25 border-t-[#a9d9d5]" />
            <div>
              <p className="text-xs font-bold text-white/85">Reviewing the learning outcomes</p>
              <p className="mt-1 text-[11px] text-white/48">The student can continue working.</p>
            </div>
          </div>
        </div>
        <dl className="mt-8 grid gap-3 border-t border-white/10 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Assignment position", assignmentPosition],
            ["Current focus", currentFocus],
            ["Student work shared", `${learnerContributionCount} response${learnerContributionCount === 1 ? "" : "s"}, ${workVersionCount} draft version${workVersionCount === 1 ? "" : "s"}`],
            ["Level of support", supportCondition],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-black/10 px-4 py-3">
              <dt className="text-[9px] font-bold uppercase tracking-[0.12em] text-white/40">{label}</dt>
              <dd className="mt-1 text-xs font-semibold leading-5 text-white/80"><SkillText>{value}</SkillText></dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="rounded-[22px] bg-white p-6 ring-1 ring-black/6">
        <p className="text-xs font-bold uppercase tracking-[0.11em] text-[#155f64]">Still to come</p>
        <p className="mt-2 text-sm leading-6 text-[#66665f]">
          The provisional outcome ratings, a short explanation for each rating, and what to look for next will appear here when the review is complete.
        </p>
      </section>
    </div>
  );
}

function EvidenceSummary({ label, text, tone }: { label: string; text: string; tone: "teal" | "gold" | "grey" }) {
  const accent = tone === "teal" ? "bg-[#155f64]" : tone === "gold" ? "bg-[#c2944b]" : "bg-[#8b8b84]";
  return <article className="rounded-[22px] bg-white/72 p-6 ring-1 ring-black/6"><span className={`mb-5 block h-1 w-10 rounded-full ${accent}`} /><p className="text-xs font-bold uppercase tracking-[0.1em] text-[#777770]">{label}</p><p className="mt-3 text-sm leading-6 text-[#3f403b]"><SkillText>{text}</SkillText></p></article>;
}

function RecommendationCard({ kicker, title, text, action, onAction }: { kicker: string; title: string; text: string; action?: string; onAction?: () => void }) {
  return <article className="rounded-[24px] bg-[#ece8de] p-7"><p className="text-xs font-bold uppercase tracking-[0.11em] text-[#7c633a]">{kicker}</p><h3 className="mt-3 font-serif text-2xl tracking-[-0.02em]"><SkillText>{title}</SkillText></h3><p className="mt-3 text-sm leading-6 text-[#606059]"><SkillText>{text}</SkillText></p>{action && onAction ? <button type="button" onClick={onAction} className="mt-6 text-xs font-bold text-[#155f64] hover:underline">{action} →</button> : null}</article>;
}
