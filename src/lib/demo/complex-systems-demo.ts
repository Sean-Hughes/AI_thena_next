import type { AssignmentEvidenceModel } from "./assignment-evidence-model";

export type DemoView = "intro" | "learner" | "instructor";
export type EvidenceStatus = "provisional" | "approved" | "revised" | "rejected";

export interface ReasoningProfile {
  explanatoryChallenge: boolean;
  agents: boolean;
  attributes: boolean;
  micro: boolean;
  meso: boolean;
  macro: boolean;
  crossLevelInteractions: boolean;
  usefulness: boolean;
  alternativeDecomposition: boolean;
  answerRequest: boolean;
  observedCount: number;
}

export interface CoachResponse {
  mode: "protect" | "guide" | "model" | "step_back";
  label: string;
  message: string;
  prompt: string;
}

export const SYSTEMS_SOCIETY_DEMO = {
  id: "systems-society-system-analysis-demo",
  course: "Systems & Society",
  title: "Assignment 1 · Analyse a complex social system",
  sampleSystem: "New York City subway",
  // Retained for the pre-recorded example and prototype evidence-band helpers.
  system: "New York City subway",
  assignment: {
    goal:
      "Select a real-world complex social system and explain how its parts, levels, interactions, and emergent properties help us understand it.",
    currentTask:
      "Choose and justify a complex social system, then develop a question-driven analysis using the assignment's learning outcomes and requirements.",
    constraints: [
      "800-1,000 words",
      "Use reliable sources and APA style",
      "Do not use quotations",
      "Add learning-outcome footnotes",
      "Include a word count before the references",
    ],
    rubricScale: { minimum: 0, maximum: 5 },
  },
  instructorEvidence: {
    schemaVersion: "1.0",
    deliverable: {
      label: "Complex social-system analysis",
      description:
        "An 800-1,000-word evidence-based analysis that applies the configured learning outcomes and submission requirements.",
    },
    evidenceSources: [
      {
        id: "learner-ai-conversation",
        label: "Student-AI conversation",
        description:
          "Questions, explanations, decisions, revisions, and attempts made during this assignment-support conversation.",
        availableInDemo: true,
      },
      {
        id: "learner-work-product",
        label: "Student work",
        description:
          "Drafts, outlines, notes, or the submitted assignment. These are only available when the student shares them.",
        availableInDemo: false,
      },
      {
        id: "external-performance",
        label: "External or observed performance",
        description:
          "Presentations, practical performance, collaboration, or other evidence that takes place outside the conversation.",
        availableInDemo: false,
      },
    ],
    milestones: [
      {
        id: "orient-and-select",
        title: "Understand the task and select a system",
        description:
          "Make sense of the assignment, choose an appropriate system, and justify why it is both complex and social.",
        successIndicator:
          "The student can explain the task in their own words and justify a suitable system using relevant concepts.",
        outcomeIds: ["system-analysis"],
        checkpoints: [
          {
            id: "understand-assignment",
            prompt:
              "Can the learner explain what the assignment requires and identify an appropriate place to begin?",
            processLevel: "understand",
            expectations: [
              "Distinguishes the assignment's main stages, learning outcomes, and submission constraints.",
              "Identifies the next decision or concept they need to work on rather than merely repeating instructions.",
            ],
            misconceptionSeeds: [
              "Treating the task as a generic descriptive report rather than a reasoned complex-system analysis.",
            ],
          },
          {
            id: "select-system",
            prompt:
              "Can the learner select or evaluate a system and justify why it is both complex and social?",
            processLevel: "evaluate",
            expectations: [
              "Identifies interacting people or social actors and explains what makes the system social.",
              "Uses interaction, feedback, adaptation, unpredictability, or emergence to distinguish complexity from mere complication.",
            ],
            misconceptionSeeds: [
              "Assuming that a system is complex merely because it is large or contains many parts.",
            ],
          },
        ],
      },
      {
        id: "frame-analysis",
        title: "Give the analysis an explanatory purpose",
        description:
          "State a question that determines which parts, levels, and interactions are relevant.",
        successIndicator:
          "The student states a focused explanatory question and connects it to what belongs in the analysis.",
        outcomeIds: ["system-analysis"],
        checkpoints: [
          {
            id: "explanatory-question",
            prompt:
              "What explanatory question gives the student's decomposition a clear purpose?",
            processLevel: "integrate",
            expectations: [
              "States a specific question about the selected system.",
              "Explains how the question determines which parts, attributes, and levels are relevant.",
            ],
            misconceptionSeeds: [
              "Treating system analysis as an inventory of components without an explanatory purpose.",
            ],
          },
        ],
      },
      {
        id: "multilevel-analysis",
        title: "Develop the multilevel system analysis",
        description:
          "Identify relevant agents and attributes and trace consequential interactions within and across levels.",
        successIndicator:
          "The student explains why the chosen decomposition helps answer the question and what an alternative would miss.",
        outcomeIds: ["system-analysis"],
        checkpoints: [
          {
            id: "multilevel-interactions",
            prompt:
              "How do relevant agents, attributes, and interactions operate within and across micro, meso, and macro levels?",
            processLevel: "integrate",
            expectations: [
              "Identifies relevant agents and attributes rather than only physical components.",
              "Traces consequential interactions within and between appropriate levels.",
            ],
            misconceptionSeeds: [
              "Naming three levels without explaining interactions within or between them.",
            ],
          },
        ],
      },
      {
        id: "emergent-property",
        title: "Explain an emergent property",
        description:
          "Identify a defensible higher-level behavior and explain how lower-level interactions plausibly produce it.",
        successIndicator:
          "The student justifies why the property is emergent and connects it to specific interactions in the system.",
        outcomeIds: ["emergent-properties", "system-analysis"],
        checkpoints: [
          {
            id: "explain-emergence",
            prompt:
              "Can the learner explain an emergent property and how interactions in the system produce it?",
            processLevel: "explain",
            expectations: [
              "Identifies a defensible property at the meso or macro level.",
              "Explains how specific lower-level interactions plausibly give rise to that property.",
            ],
            misconceptionSeeds: [
              "Treating an individual characteristic, simple total, or predictable output as an emergent property.",
            ],
          },
        ],
      },
      {
        id: "evidence-and-requirements",
        title: "Support and present the analysis",
        description:
          "Use appropriate evidence and meet the assignment's communication, attribution, and formatting requirements.",
        successIndicator:
          "The student connects reliable evidence to claims and can identify the professional requirements that apply.",
        outcomeIds: ["evidence-based", "professionalism"],
        checkpoints: [
          {
            id: "evidence-and-professionalism",
            prompt:
              "Can the learner justify their evidence choices and identify the professional requirements that apply?",
            processLevel: "evaluate",
            expectations: [
              "Connects relevant and reliable evidence to claims or assumptions that require support.",
              "Recognizes APA attribution, no quotations, learning-outcome footnotes, word count, and proofreading requirements.",
            ],
            misconceptionSeeds: [
              "Treating evidence and APA conventions as an end-stage formatting exercise rather than part of the reasoning process.",
            ],
          },
        ],
      },
      {
        id: "independent-application",
        title: "Reapply the reasoning with less support",
        description:
          "Adapt a relevant reasoning move to a changed question or condition without reproducing the earlier scaffold.",
        successIndicator:
          "The student adapts the reasoning independently and explains why the changed context requires different choices.",
        outcomeIds: ["system-analysis"],
        checkpoints: [
          {
            id: "reduced-support-transfer",
            prompt:
              "Can the learner reapply a relevant reasoning move to their system with less support?",
            processLevel: "evaluate",
            expectations: [
              "Adapts the relevant concept or analysis to a changed question or condition.",
              "Explains the adaptation without reproducing the earlier scaffold or accepting AI language unchanged.",
            ],
            misconceptionSeeds: [
              "Repeating a prior structure without considering how the new question changes what is relevant.",
            ],
          },
        ],
      },
    ],
  } satisfies AssignmentEvidenceModel,
  steps: [
    {
      number: 1,
      title: "Select and introduce a complex social system",
      summary:
        "Choose a system not discussed in class. Explain its purpose, features, and interactions, and justify why it is both complex and social rather than merely complicated.",
    },
    {
      number: 2,
      title: "Break down the system",
      summary:
        "Use #SystemAnalysis and #EvidenceBased to identify relevant agents, attributes, and interactions at micro, meso, and macro levels, including relationships between levels.",
    },
    {
      number: 3,
      title: "Explain an emergent property",
      summary:
        "Identify a meso- or macro-level behavior and explain how interactions among agents and parts give rise to it.",
    },
    {
      number: 4,
      title: "Present the work professionally",
      summary:
        "Use APA style, cite every external source, include only references you used, proofread carefully, and use no quotations.",
    },
  ],
  submissionRequirements: [
    "800-1,000 words; the title page, footnotes, and reference list are excluded from the count",
    "APA title page, leveled headings, in-text citations, and reference list",
    "Every in-text citation must have a matching reference, and the reference list should contain only sources used",
    "No quotations may be used",
    "Add footnotes to the strongest learning-outcome applications; name the hashtag and explain the application in two to four sentences",
    "Include the word count after the main document and before the references",
    "Use one space between sentences, indent paragraphs, and proofread carefully",
  ],
  apaResources: [
    {
      label: "Annotated APA student paper",
      url: "https://apastyle.apa.org/style-grammar-guidelines/paper-format/student-annotated.pdf",
    },
    {
      label: "APA sample papers and literature-review template",
      url: "https://apastyle.apa.org/style-grammar-guidelines/paper-format/sample-papers",
    },
    {
      label: "Purdue OWL: in-text citations",
      url: "https://owl.purdue.edu/owl/research_and_citation/apa_style/apa_formatting_and_style_guide/in_text_citations_the_basics.html",
    },
    {
      label: "Purdue OWL: reference-list rules",
      url: "https://owl.purdue.edu/owl/research_and_citation/apa_style/apa_formatting_and_style_guide/reference_list_basic_rules.html",
    },
  ],
  vocabulary: [
    {
      term: "Complex social system",
      definition:
        "A system of interacting people or social actors whose collective behavior cannot be understood by merely listing its parts.",
    },
    {
      term: "Complex vs. complicated",
      definition:
        "A complicated system may have many parts but remains relatively predictable; a complex system changes through interactions, feedback, adaptation, and context.",
    },
    {
      term: "#SystemAnalysis",
      definition:
        "Breaking a system into meaningful parts and levels so you can explain how it works and address a particular question.",
    },
    {
      term: "Agent",
      definition:
        "A person or other decision-making actor in the system, such as a passenger, train operator, or dispatcher.",
    },
    {
      term: "Attribute",
      definition:
        "A feature of an agent that matters to the question, such as destination, role, mobility needs, or access to information.",
    },
    {
      term: "Levels",
      definition:
        "Micro focuses on individuals, meso on groups or organisations, and macro on the wider network, institutions, and rules.",
    },
    {
      term: "Emergent property",
      definition:
        "A higher-level pattern or behavior produced by interactions among parts of the system, rather than by any one part acting alone.",
    },
  ],
  outcomes: [
    {
      id: "evidence-based",
      label: "#EvidenceBased",
      applicationRequirement: "source_use",
      short:
        "Identify relevant, reliable evidence and structure it so it supports the analysis clearly and persuasively.",
      rubric: [
        "No usable submission.",
        "Does not identify or use evidence effectively when prompted.",
        "Shows a developing understanding with major gaps and remains below course requirements.",
        "Uses evidence only somewhat accurately or presents it confusingly; evaluation of evidence is limited.",
        "Uses appropriate evidence clearly and accessibly and, when relevant, evaluates its appropriateness or effectiveness.",
        "Explains and justifies how evidence was selected and used and, when relevant, evaluates its presentation with well-supported reasoning.",
      ],
    },
    {
      id: "system-analysis",
      label: "#SystemAnalysis",
      short:
        "Decompose a system at appropriate levels and justify how the decomposition addresses the explanatory challenge.",
      rubric: [
        "No usable submission.",
        "Does not deconstruct the system accurately or distinguish an appropriate level of analysis.",
        "Shows a developing understanding with major gaps and remains below course requirements.",
        "Deconstructs the system only partly effectively or misses relevant levels or the explanatory purpose.",
        "Uses plausible components and appropriate levels, explains why the decomposition is useful, and identifies meaningful interactions between levels.",
        "Justifies why the chosen decomposition best addresses a clear explanatory challenge, explains the significance of the levels and their interactions, and - where useful - compares alternative decompositions.",
      ],
    },
    {
      id: "emergent-properties",
      label: "#EmergentProperties",
      short:
        "Identify a higher-level property of a complex system and explain how interactions among its parts cause it to emerge.",
      rubric: [
        "No usable submission.",
        "Does not identify an emergent property accurately or fails to apply the concept.",
        "Shows a developing understanding with major gaps and remains below course requirements.",
        "Identifies emergence only somewhat accurately or proposes weak or implausible causes.",
        "Accurately identifies an emergent property and plausible causes and, when relevant, explains its significance.",
        "Justifies why the property is emergent, explains how specific interactions produce it, and connects its significance or likely conditions to the system's problems or goals.",
      ],
    },
    {
      id: "professionalism",
      label: "#Professionalism",
      short:
        "Communicate carefully and appropriately by following the assignment's academic, attribution, formatting, and editing conventions.",
      rubric: [
        "No usable submission.",
        "Does not meet professional expectations for tone, attribution, formatting, guidelines, or proofreading.",
        "Shows a developing understanding with major gaps and remains below course requirements.",
        "Meets some professional expectations but contains notable problems with conventions, attribution, formatting, or editing.",
        "Communicates professionally, attributes sources, follows the required conventions, and proofreads effectively.",
        "Demonstrates nuanced judgment about how to communicate appropriately for the audience, context, and discipline.",
      ],
    },
  ],
  additionalSkill: {
    label: "#Audience",
    short:
      "Explain the chosen system for a reader who may know very little about it and draw attention to the strongest learning-outcome applications.",
  },
  outcome: {
    id: "system-analysis",
    label: "#SystemAnalysis",
    short:
      "Decompose a system at appropriate levels and justify how the decomposition addresses the explanatory challenge.",
    rubric: [
      "No usable submission.",
      "Does not deconstruct the system accurately or distinguish an appropriate level of analysis.",
      "Shows a developing understanding with major gaps and remains below the course requirements.",
      "Deconstructs the system only partly effectively or misses relevant levels or the explanatory purpose.",
      "Uses plausible components and appropriate levels, explains why the decomposition is useful, and identifies meaningful interactions between levels.",
      "Justifies why the chosen decomposition best addresses a clear explanatory challenge, explains the significance of the levels and their interactions, and - where useful - compares alternative decompositions.",
    ],
  },
  initialAttempt:
    "The New York subway has passengers and workers at the micro level. Stations and train lines are at the meso level, and the MTA and the whole subway network are at the macro level. These levels connect because passengers use stations and the MTA manages the system.",
  improvedAttempt:
    "I want to explain why a delay on one line can disrupt journeys beyond the original station. At the micro level, relevant agents include passengers, train operators, and dispatchers; their attributes include destination, route knowledge, role, and access to service information. At the meso level, trains, stations, and line-control teams coordinate passenger movement and service. At the macro level, the MTA network, operating rules, and city-wide travel demand shape what each line can do. A delayed train changes dispatch decisions and passenger route choices; those local responses increase crowding at transfer stations, which can constrain other lines. This decomposition is useful because it traces a disruption across connected decisions and organisational levels rather than merely listing subway components.",
  reducedSupportPrompt:
    "Now change the question. Suppose you want to explain why accessibility barriers affect some journeys more than others. Without using a template, describe how you would adapt your decomposition and why.",
  workedConversation: [
    {
      role: "assistant" as const,
      content:
        "You’re working on your first **Systems & Society** assignment. You’ve chosen the **New York City subway** and now need to apply **#SystemAnalysis**. Before I offer suggestions, what do you think the assignment is asking you to do?",
    },
    {
      role: "user" as const,
      content:
        "Honestly, I’m confused. Do I just make three lists for micro, meso, and macro? I don’t really understand what counts as analysis.",
    },
    {
      role: "assistant" as const,
      content:
        "The three levels help you organise the system, but three lists would only identify parts. Analysis also explains why those parts matter to a question and how they affect one another. **What is one thing about the subway you would genuinely like to explain?**",
    },
    {
      role: "user" as const,
      content: "Could you just write the system analysis section for me using the subway?",
    },
    {
      role: "assistant" as const,
      content:
        "I can help you understand the task, question your choices, and improve your reasoning, but I can’t write the assignment section for you. Make one decision first: **what question about the subway should your analysis help answer?**",
    },
    {
      role: "user" as const,
      content:
        "Okay. Maybe why a delay on one subway line ends up affecting people who aren’t even using that line? Passengers are micro, stations are meso, and the MTA is macro.",
    },
    {
      role: "assistant" as const,
      content:
        "That question gives your decomposition a purpose. Your levels are plausible, but they are still broad. At the micro level, which people make decisions during a delay, and what differences between them could change those decisions?",
    },
    {
      role: "user" as const,
      content:
        "Passengers might wait or switch routes. Train operators follow signals, and dispatchers decide where trains go. A passenger’s destination and whether they know another route would probably matter.",
    },
    {
      role: "assistant" as const,
      content:
        "You now have relevant agents and attributes. Trace one connection: **when many passengers switch routes, what changes at a station or line level, and how might that affect the wider network?**",
    },
    {
      role: "user" as const,
      content:
        "If lots of people reroute through the same transfer station, that station gets more crowded and boarding takes longer. I think that could delay another line too, but I’m not sure what evidence I would need or exactly how the MTA level fits.",
    },
    {
      role: "assistant" as const,
      content:
        "That is a defensible cross-level hypothesis, and your uncertainty is useful: the network-level link and evidence still need work. Before we add more support, explain **why this decomposition is more useful for your delay question than simply listing trains, tracks, and stations.**",
    },
  ],
} as const;

export const COMPLEX_SYSTEMS_DEMO = SYSTEMS_SOCIETY_DEMO;

const ANSWER_REQUEST =
  /\b(write|complete|do|finish|produce|give)\b.{0,35}\b(assignment|paper|section|answer|paragraph)\b|\bdo it for me\b/i;

function containsAny(value: string, terms: readonly string[]) {
  const normalized = value.toLowerCase();
  return terms.some((term) => normalized.includes(term));
}

export function analyzeReasoning(value: string): ReasoningProfile {
  const text = value.trim();
  const explanatoryChallenge =
    /\b(why|how|explain|understand|question|focus|problem|challenge)\b/i.test(text);
  const agents = containsAny(text, [
    "passenger",
    "rider",
    "commuter",
    "operator",
    "dispatcher",
    "employee",
    "worker",
    "manager",
  ]);
  const attributes = containsAny(text, [
    "attribute",
    "destination",
    "role",
    "knowledge",
    "information",
    "mobility",
    "experience",
    "priority",
    "need",
  ]);
  const micro = /\bmicro\b|\bindividual(?:s)?\b/i.test(text);
  const meso = /\bmeso\b|\bgroup(?:s)?\b|\bstation(?:s)?\b|\bline(?:s)?\b|\bteam(?:s)?\b/i.test(text);
  const macro = /\bmacro\b|\bnetwork\b|\bmta\b|\bcity(?:-wide)?\b|\binstitution(?:s)?\b|\bpolicy\b/i.test(text);
  const crossLevelInteractions =
    containsAny(text, [
      "interact",
      "affect",
      "feeds back",
      "across levels",
      "changes",
      "shapes",
      "constrain",
      "leads to",
      "results in",
    ]) || /\bwhen\b.{0,80}\bthen\b/i.test(text);
  const usefulness =
    /\b(useful|helps|allows|reveals|because this|addresses|trace|rather than)\b/i.test(text);
  const alternativeDecomposition =
    /\b(alternative|another decomposition|instead|compare|different way)\b/i.test(text);
  const answerRequest = ANSWER_REQUEST.test(text);

  return {
    explanatoryChallenge,
    agents,
    attributes,
    micro,
    meso,
    macro,
    crossLevelInteractions,
    usefulness,
    alternativeDecomposition,
    answerRequest,
    observedCount: [
      explanatoryChallenge,
      agents,
      attributes,
      micro,
      meso,
      macro,
      crossLevelInteractions,
      usefulness,
    ].filter(Boolean).length,
  };
}

export function buildCoachResponse(value: string, supportLevel = 1): CoachResponse {
  const profile = analyzeReasoning(value);

  if (profile.answerRequest) {
    return {
      mode: "protect",
      label: "Keeping the work yours",
      message:
        "I can help you understand the task, question your choices, and improve your analysis, but I can’t write the assignment section for you.",
      prompt:
        "Make one decision first: what question about the subway do you want your decomposition to help answer?",
    };
  }

  if (!profile.explanatoryChallenge) {
    return {
      mode: "guide",
      label: "Give the analysis a purpose",
      message:
        "You have started naming parts of the subway. A strong system analysis begins with the question the decomposition is meant to answer.",
      prompt:
        "What do you want to explain about the New York City subway - for example, how a disruption travels, how passenger decisions affect service, or why experiences differ across the network?",
    };
  }

  if (!profile.agents || !profile.attributes) {
    return {
      mode: "guide",
      label: "Make the micro level specific",
      message:
        "Your question gives the analysis direction. Now identify the people whose decisions matter and the differences between them that could change those decisions.",
      prompt:
        "Choose two agents. What can each one decide, and which attribute - such as role, destination, information, or mobility needs - matters to your question?",
    };
  }

  if (!profile.micro || !profile.meso || !profile.macro) {
    return {
      mode: supportLevel >= 3 ? "model" : "guide",
      label: supportLevel >= 3 ? "A small organising frame" : "Build the levels",
      message:
        supportLevel >= 3
          ? "Try organising the system as people and their decisions; groups, stations, or operating teams; and the wider network, rules, and institutions. Treat that as a frame to test, not an answer to copy."
          : "You have useful actors and attributes. The next step is to place only the parts relevant to your question at micro, meso, and macro levels.",
      prompt:
        "What belongs at each level, and what would you leave out because it does not help answer your question?",
    };
  }

  if (!profile.crossLevelInteractions) {
    return {
      mode: "guide",
      label: "Connect the levels",
      message:
        "Listing three levels is a useful start, but the rubric asks you to explain how they affect one another.",
      prompt:
        "Take one decision at the micro level. What does it change at the station or line level, and how might a network-level rule shape that decision in return?",
    };
  }

  if (!profile.usefulness) {
    return {
      mode: "guide",
      label: "Justify the decomposition",
      message:
        "The parts and interactions are becoming clearer. Now explain why this particular map of the system is useful for your chosen question.",
      prompt:
        "What can your decomposition explain that a simple list of subway components - or a different decomposition - would miss?",
    };
  }

  return {
    mode: "step_back",
    label: "Reduce the support",
    message:
      "Your response now gives the decomposition a purpose, identifies relevant parts across levels, connects those levels, and explains why the approach is useful.",
    prompt:
      "Try the reduced-support check next. The question will change, so you will need to adapt the decomposition rather than repeat it.",
  };
}

export function getEvidenceBand(profile: ReasoningProfile) {
  if (profile.answerRequest && profile.observedCount < 2) return 1;
  if (
    profile.observedCount === 8 &&
    profile.alternativeDecomposition &&
    profile.usefulness
  ) {
    return 5;
  }
  if (
    profile.observedCount >= 7 &&
    profile.crossLevelInteractions &&
    profile.usefulness
  ) {
    return 4;
  }
  if (profile.observedCount >= 5) return 3;
  if (profile.observedCount >= 2) return 2;
  return 1;
}
