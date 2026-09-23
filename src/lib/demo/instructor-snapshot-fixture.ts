export const INSTRUCTOR_SNAPSHOT_FIXTURE = {
  learnerName: "Sample student - instructor view",
  selectedSystem: "New York City subway",
  messages: [
    {
      role: "assistant" as const,
      content:
        "Start by putting the assignment into your own words. What do you need to produce, and what are the main constraints?",
    },
    {
      role: "user" as const,
      content:
        "I need to choose a complex social system, explain it for someone unfamiliar with it, analyse it at micro, meso, and macro levels, and explain an emergent property. I also need reliable evidence, APA citations, learning-outcome footnotes, and 800 to 1,000 words.",
    },
    {
      role: "assistant" as const,
      content:
        "What system are you considering, and what makes it social and complex rather than merely complicated?",
    },
    {
      role: "user" as const,
      content:
        "I am considering the New York City subway. It is social because passengers, operators, dispatchers, and the transit authority make decisions that affect one another. It is complex because feedback, changing demand, and local responses can create network effects that are hard to predict from a list of parts.",
    },
    {
      role: "assistant" as const,
      content:
        "Give the analysis a purpose. What specific question should your decomposition help answer?",
    },
    {
      role: "user" as const,
      content:
        "I want to explain why a disruption on one subway line can affect passengers using other lines, even when those passengers never travel through the original station.",
    },
    {
      role: "assistant" as const,
      content:
        "Make a first decomposition. Which agents, groups, organisations, and wider rules matter at each level?",
    },
    {
      role: "user" as const,
      content:
        "At the micro level there are passengers, drivers, and dispatchers. At the meso level there are stations, lines, and control teams. At the macro level there is the MTA network, operating rules, city travel demand, and funding decisions.",
    },
    {
      role: "assistant" as const,
      content:
        "That is a useful inventory, but analysis needs connections. Trace one disruption across at least two levels.",
    },
    {
      role: "user" as const,
      content:
        "A delayed train changes dispatcher decisions and passenger route choices. Many passengers may move to the same transfer station, increasing dwell time and crowding. That can delay a second line, while network rules about train spacing constrain what local staff can do in response.",
    },
    {
      role: "assistant" as const,
      content:
        "What higher-level pattern might be emergent here, and why is it more than the sum of individual actions?",
    },
    {
      role: "user" as const,
      content:
        "Network-wide crowding could be emergent because it develops through interacting passenger choices, dispatch decisions, train spacing, and station capacity. No single passenger, driver, or dispatcher creates the overall pattern.",
    },
    {
      role: "assistant" as const,
      content:
        "Push that causal explanation further. What feedback could amplify or reduce the crowding?",
    },
    {
      role: "user" as const,
      content:
        "Crowding can slow boarding, which delays trains and causes more passengers to accumulate. That is a reinforcing feedback loop. Extra service, clearer information, or passengers choosing other routes could reduce the loop, so the pattern depends on both local interaction and network conditions.",
    },
    {
      role: "assistant" as const,
      content:
        "What evidence would let you test this explanation rather than merely describe a plausible story?",
    },
    {
      role: "user" as const,
      content:
        "I would look for MTA service-performance and crowding data around specific disruptions, plus transport research on passenger rerouting and dwell time. I would compare sources, check how crowding was measured, and connect each source to a particular causal link. I have not gathered or evaluated the sources yet.",
    },
    {
      role: "assistant" as const,
      content:
        "Which professional and audience requirements will you need to demonstrate in the actual paper?",
    },
    {
      role: "user" as const,
      content:
        "I need APA in-text citations and a matching reference list, headings, no quotations, a word count, and footnotes explaining my strongest learning-outcome applications. I also need to define subway roles and terms for a reader who does not know the system. I have not drafted a section that demonstrates those conventions yet.",
    },
    {
      role: "assistant" as const,
      content:
        "Try one final step with reduced support. Explain why this multilevel decomposition is more useful for your question than organising the subway only by borough or physical component.",
    },
    {
      role: "user" as const,
      content:
        "A borough or component map would show where things are, but not how decisions and constraints carry a disruption through the system. The multilevel decomposition is more useful because it links individual choices, station and line coordination, and network rules to the causal question. I would still use geography where location affects transfer options, but not as the main decomposition.",
    },
  ],
  workVersions: [
    {
      versionNumber: 1,
      content:
        "A disruption on one subway line affects the whole network. At the micro level, passengers make choices. At the meso level, stations and lines respond. At the macro level, MTA rules matter. The system is complex because many things happen at once.",
      focusQuestion: "Am I explaining interactions or only listing levels?",
      feedbackStrength: "You have identified people and structures at three levels that could matter to your question.",
      feedbackGap: "The section lists levels but does not yet trace how a disruption crosses between them.",
      feedbackNextMove: "Follow one delay from passenger rerouting to transfer-station crowding and then to another line.",
      feedbackEvidenceQuote: "At the micro level, passengers make choices.",
      feedbackCriterion: "#SystemAnalysis",
    },
    {
      versionNumber: 2,
      content:
        "A delay on one subway line changes passenger route choices. If many riders converge on a transfer station, boarding slows, increasing dwell time and delaying another line. Dispatchers adjust service within network rules, while more passengers respond to the second delay. These interactions can produce network-wide crowding even where the first disruption did not occur. To test the explanation, I would compare station crowding and line delays before and after disruptions; I still need to locate reliable data.",
      focusQuestion: "Does the revision now explain a cross-level interaction?",
      feedbackStrength: "You now trace a plausible chain from route choices through station crowding to delays on another line.",
      feedbackGap: "The claim about network-wide crowding remains a hypothesis until you find and evaluate relevant data.",
      feedbackNextMove: "Identify one reliable source for station crowding and explain what pattern would support or challenge your claim.",
      feedbackEvidenceQuote: "If many riders converge on a transfer station, boarding slows, increasing dwell time and delaying another line.",
      feedbackCriterion: "#SystemAnalysis",
    },
  ],
  checkpoints: [
    {
      status: "evidence_sufficient",
      turnsSpent: 1,
      evidenceNotes: "The student accurately restated the deliverable and major constraints.",
    },
    {
      status: "evidence_sufficient",
      turnsSpent: 1,
      evidenceNotes: "The student selected and justified a defensible complex social system.",
    },
    {
      status: "evidence_sufficient",
      turnsSpent: 1,
      evidenceNotes: "The student framed a specific explanatory question.",
    },
    {
      status: "evidence_sufficient",
      turnsSpent: 3,
      evidenceNotes: "The student connected agents, levels, feedback, and an alternative decomposition.",
    },
    {
      status: "evidence_sufficient",
      turnsSpent: 2,
      evidenceNotes: "The student identified an emergent pattern and explained a reinforcing feedback loop.",
    },
    {
      status: "probing",
      turnsSpent: 2,
      evidenceNotes: "Evidence and professional requirements are planned but not yet demonstrated in an artifact.",
    },
    {
      status: "probing",
      turnsSpent: 1,
      evidenceNotes: "One reduced-support comparison is available; persistence has not yet been tested.",
    },
  ],
} as const;
