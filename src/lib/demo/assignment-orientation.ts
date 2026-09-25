import { SYSTEMS_SOCIETY_DEMO } from "./complex-systems-demo.ts";

export type AssignmentOrientationKind =
  | "overview"
  | "skills"
  | "requirements";

export interface AssignmentOrientationResponse {
  kind: AssignmentOrientationKind;
  topicThread: string;
  content: string;
}

function hasLearnerWork(value: string): boolean {
  return (
    value.length > 320 ||
    /\b(my (?:attempt|draft|analysis|outline|argument)|here(?:'s| is) what i|i think .* because|please (?:evaluate|critique|review))\b/i.test(
      value
    )
  );
}

export function isAssignmentReferenceRequest(value: string): boolean {
  return /\b(assignment|instructions?|requirements?|rubric|learning outcomes?|skills?|word count|apa|footnotes?|references?)\b/i.test(
    value
  );
}

export function classifyAssignmentOrientationRequest(
  value: string
): AssignmentOrientationKind | null {
  const message = value.trim();
  if (!message || hasLearnerWork(message)) return null;
  if (
    /\b(more support|less support|smaller hint|simpler sub-step|independently before offering|reduce your support|additional rung)\b/i.test(
      message
    )
  ) {
    return null;
  }

  if (
    /\b(submission requirements?|format(?:ting)?|word count|apa|citations?|references?|footnotes?|length|constraints?)\b/i.test(
      message
    )
  ) {
    return "requirements";
  }

  if (
    /\b(skills?|learning outcomes?|rubric|criteria|concepts?|what .* assessed|how .* graded)\b/i.test(
      message
    )
  ) {
    return "skills";
  }

  if (
    /\b(assignment|instructions?|what (?:exactly )?do i (?:need to )?do|where (?:do|should) i (?:begin|start)|help me understand (?:it|the task))\b/i.test(
      message
    )
  ) {
    return "overview";
  }

  return null;
}

export function buildAssignmentOrientationResponse(
  value: string,
  voice = false
): AssignmentOrientationResponse | null {
  const kind = classifyAssignmentOrientationRequest(value);
  if (!kind) return null;

  if (voice) {
    if (kind === "requirements") return {
      kind,
      topicThread: "assignment requirements",
      content: "The paper is 800 to 1,000 words, uses APA citations and references, includes learning-outcome footnotes and a word count, and uses no quotations. The assignment panel has the full checklist. Which requirement would you like to clarify first?",
    };
    if (kind === "skills") return {
      kind,
      topicThread: "assignment skills and concepts",
      content: "You’ll practice analyzing a system, using evidence, explaining what emerges from its interactions, and communicating clearly to a reader who is new to it. We can work through one skill at a time. Which feels least clear right now?",
    };
    return {
      kind,
      topicThread: "assignment orientation",
      content: "You’re building a reasoned analysis of a complex social system, not just describing one. You’ll choose a system, examine how its parts interact, and explain a behavior that emerges from those interactions, using evidence. Would you rather begin by choosing a system or clarifying the concepts?",
    };
  }

  if (kind === "requirements") {
    return {
      kind,
      topicThread: "assignment requirements",
      content: `Keep these submission requirements in view:

${SYSTEMS_SOCIETY_DEMO.submissionRequirements
  .map((requirement) => `- ${requirement}`)
  .join("\n")}

These requirements shape both the analysis and how you present it. They are not simply a final formatting check.

**Which requirement would you like to clarify first?**`,
    };
  }

  if (kind === "skills") {
    const outcomes = SYSTEMS_SOCIETY_DEMO.outcomes
      .map((outcome) => `- ${outcome.label}: ${outcome.short}`)
      .join("\n");
    const concepts = SYSTEMS_SOCIETY_DEMO.vocabulary
      .map((item) => item.term)
      .join(", ");
    return {
      kind,
      topicThread: "assignment skills and concepts",
      content: `The assignment assesses four learning outcomes and one additional communication skill:

${outcomes}
- ${SYSTEMS_SOCIETY_DEMO.additionalSkill.label}: ${SYSTEMS_SOCIETY_DEMO.additionalSkill.short}

The concepts you are most likely to need are: ${concepts}.

You do not need to master all of them before beginning. We can clarify one, test it against an example, and then apply it to your own system.

**Which skill or concept feels least clear right now?**`,
    };
  }

  return {
    kind,
    topicThread: "assignment orientation",
    content: `This assignment asks you to build a reasoned analysis, not simply describe a system.

${SYSTEMS_SOCIETY_DEMO.steps
  .map((step) => `${step.number}. **${step.title}:** ${step.summary}`)
  .join("\n")}

Your work will be assessed through #SystemAnalysis, #EvidenceBased, #EmergentProperties, and #Professionalism. You also need to write for an unfamiliar #Audience. The final paper is 800-1,000 words, uses APA citations, includes learning-outcome footnotes and a word count, and contains no quotations.

You do not need to solve every part at once. A sensible first move is to clarify the concepts or test whether a possible system is genuinely complex and social.

**Would you rather begin with the concepts or with choosing a system?**`,
  };
}
