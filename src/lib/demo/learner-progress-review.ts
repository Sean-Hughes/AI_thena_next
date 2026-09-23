export type ProgressReviewMessage = {
  role: string;
  content: string;
};

export type ProgressReviewExchange = {
  exchange: number;
  coachContext: string | null;
  studentContribution: string;
};

export type LearnerProgressReview = {
  kind: "work_to_review" | "not_enough_work";
  whatIsWorking: string | null;
  needsAttention: string | null;
  nextMove: string;
  criterion: string | null;
  evidenceExchange: number | null;
  evidenceExcerpt: string | null;
  supportContext: string | null;
  learnerContributions: number;
  generatedAt: string;
};

/**
 * Only filter out messages that clearly contain no new assignment work. When
 * uncertain, let the learner request a review and let the model assess the
 * evidence instead of imposing a word-count or turn-count gate.
 */
export function hasPotentialReviewableWork(value: string): boolean {
  const clean = value.trim().replace(/\s+/g, " ").replace(/[.!?…]+$/g, "").trim();
  if (!clean) return false;
  if (/\b(?:i think|my idea|my draft|my analysis|my example|because)\b/i.test(clean)) {
    return true;
  }

  const noWorkPatterns = [
    /^(?:yes|yeah|yep|no|nope|maybe|sure|ok|okay|all right|right|thanks?|thank you|hi|hello|i see|got it|understood|that makes sense|go on|please continue)$/i,
    /^(?:i (?:do not|don't|dont) know|i(?:'m| am) stuck|i(?:'m| am) not sure)$/i,
    /^(?:help|help me|can you help me|could you help me|please help me)$/i,
    /^(?:what do you mean|can you repeat that|could you repeat that|please repeat that)$/i,
    /^(?:what (?:is|are|does) .+ mean|can you (?:explain|clarify) .+|could you (?:explain|clarify) .+|please (?:explain|clarify) .+)$/i,
  ];

  return !noWorkPatterns.some((pattern) => pattern.test(clean));
}

function compactText(value: string, maximum: number) {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= maximum
    ? clean
    : `${clean.slice(0, maximum).trim()}...`;
}

function conciseText(value: string | null, maximum: number) {
  const clean = value?.replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if (clean.length <= maximum) return clean;
  const completeSentence = clean.slice(0, maximum).match(/^.*?[.!?](?=\s|$)/)?.[0];
  return completeSentence && completeSentence.length >= 60
    ? completeSentence.trim()
    : compactText(clean, maximum);
}

export function buildProgressReviewExchanges(
  messages: readonly ProgressReviewMessage[]
): ProgressReviewExchange[] {
  let coachContext: string | null = null;
  const exchanges: ProgressReviewExchange[] = [];

  for (const message of messages) {
    if (message.role === "assistant") {
      coachContext = compactText(message.content, 360);
    } else if (message.role === "user") {
      exchanges.push({
        exchange: exchanges.length + 1,
        coachContext,
        studentContribution: compactText(message.content, 1400),
      });
    }
  }

  return exchanges;
}

export function normalizeProgressReview(input: {
  review: {
    kind: "work_to_review" | "not_enough_work";
    whatIsWorking: string | null;
    needsAttention: string | null;
    nextMove: string;
    criterion: string | null;
    evidenceExchange: number | null;
    supportContext: string | null;
  };
  exchanges: readonly ProgressReviewExchange[];
  criterionLabels: readonly string[];
  generatedAt?: string;
}): LearnerProgressReview {
  const { review, exchanges, criterionLabels } = input;
  const evidence = exchanges.find(
    (exchange) => exchange.exchange === review.evidenceExchange
  );
  const criterion = criterionLabels.find(
    (label) => label.toLowerCase() === review.criterion?.toLowerCase()
  );
  return {
    kind: review.kind,
    whatIsWorking:
      review.kind === "work_to_review"
        ? conciseText(review.whatIsWorking, 330)
        : null,
    needsAttention:
      review.kind === "work_to_review"
        ? conciseText(review.needsAttention, 330)
        : null,
    nextMove:
      conciseText(review.nextMove, 280) ||
      "Share a first attempt so I can give you useful feedback.",
    criterion: review.kind === "work_to_review" ? criterion ?? null : null,
    evidenceExchange:
      review.kind === "work_to_review" ? evidence?.exchange ?? null : null,
    evidenceExcerpt: review.kind === "work_to_review" && evidence
      ? compactText(evidence.studentContribution, 180)
      : null,
    supportContext: conciseText(review.supportContext, 240),
    learnerContributions: exchanges.length,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
  };
}
