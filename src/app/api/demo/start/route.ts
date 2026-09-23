import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { createLearnerCapability } from "@/lib/learner-capability";
import { isDemoWorkspaceAuthorized } from "@/lib/demo/workspace-auth";
import { DEMO_SESSION_NAME_PREFIX } from "@/lib/demo/run-record";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { SYSTEMS_SOCIETY_DEMO } from "@/lib/demo/complex-systems-demo";
import { flattenEvidenceCheckpoints } from "@/lib/demo/assignment-evidence-model";
import { INSTRUCTOR_SNAPSHOT_FIXTURE } from "@/lib/demo/instructor-snapshot-fixture";


const COURSE_MATERIALS = [
  {
    filename: "01-Graf-agent-based-models.txt",
    content: `
Graf, C. (2021). Overcoming complexity with agent-based models.
Source: https://towardsdatascience.com/overcoming-complexity-with-agent-based-models-5c4cca37cc61
Assigned focus: The section titled "The basic ingredients for an agent based model."

Course-use notes: Agent-based models represent a system through agents, their attributes or changing states, the rules that shape their behavior, the environment in which they act, and their interactions. Use this source when helping a learner distinguish an agent from an attribute or reason about how local actions can produce a system-level pattern. Do not attribute claims about unassigned sections to this reading.
`,
  },
  {
    filename: "02-Genone-Fost-complex-systems.txt",
    content: `
Genone, J., and Fost, J. (2017). What are complex systems?
Source: https://course-resources-uae.minervaproject.com/uploaded_files/production/00008741-3645/what-are-complex-systems---w--header-.pdf

Course-use notes: Complex systems contain interacting and interdependent parts whose feedback, adaptation, and often nonlinear relationships can produce behavior that is difficult to predict from the parts alone. A merely complicated system can have many parts while remaining comparatively decomposable and predictable. Use this distinction to test whether a proposed system is genuinely complex, not merely large or intricate.
`,
  },
  {
    filename: "03-McAllister-levels-of-analysis.txt",
    content: `
McAllister, K. (2018). Levels of Analysis for Evaluating Complex Systems.
Source: https://course-resources-uae.minervaproject.com/uploaded_files/production/00008742-2376/levels-of-analysis-for-evaluating-complex-systems--w--header-.pdf

Course-use notes: A social system can be investigated at biological, individual, social or group, and cultural or societal levels. The appropriate level depends on the explanatory question. Strong analysis may connect mechanisms across more than one level rather than treating levels as a list. Use this source to help the learner decide what belongs at each level and why that level matters.
`,
  },
  {
    filename: "04-Rizvi-Dubai-nurseries.txt",
    content: `
Rizvi, A. (2024, January 4). Nurseries over nannies: Early-learning enrolment on the rise in Dubai. The National.
Source: https://www.thenationalnews.com/uae/2024/01/04/nurseries-over-nannies-early-learning-enrolment-on-the-rise-in-dubai/

Course-use notes: The report describes increased nursery enrolment in Dubai and discusses reasons operating at different levels, including family costs and choices, parents' preferences for trained supervision, children's opportunities for learning and social development, and wider changes in provision and demand. Use it as a practice case for separating individual, family or group, and societal explanations while considering interactions among them.
`,
  },
  {
    filename: "05-Thwink-emergent-behavior.txt",
    content: `
Emergent Behavior. Thwink.org.
Source: https://www.thwink.org/sustain/glossary/EmergentBehavior.htm

Course-use notes: Emergent behavior is a higher-level pattern produced by interactions among agents in a multi-agent system. It is not simply a property possessed by one agent or a total obtained by adding individual properties. Use this source to test whether the learner has named a defensible emergent property and linked it to plausible interactions.
`,
  },
  {
    filename: "06-TED-Ed-schools-of-fish.txt",
    content: `
TED-Ed. (2016). How do schools of fish swim in harmony?
Source: https://www.youtube.com/watch?v=dkP8NUwB2io

Course-use notes: Coordinated movement at the level of a school can arise from individual fish responding locally to nearby fish and environmental cues. The school does not require one fish to hold a complete plan for the collective pattern. Use the example to practise identifying agents, interactions, levels, and a group-level emergent behavior.
`,
  },
  {
    filename: "07-Tyson-everyday-emergence.txt",
    content: `
Tyson, P. (2007). Everyday examples of emergence. NOVA ScienceNOW.
Source: http://www.pbs.org/wgbh/nova/sciencenow/3410/03-ever-nf.html

Course-use notes: The examples illustrate how relatively simple interactions among components can yield organized higher-level patterns that are not properties of isolated components. Use the cases for analogies and concept checks, while asking the learner to specify the agents, local interactions, resulting pattern, and level at which the pattern exists.
`,
  },
  {
    filename: "08-Kurzgesagt-emergence.txt",
    content: `
Kurzgesagt. (2017). Emergence - How Stupid Things Become Smart Together.
Source: https://www.youtube.com/watch?v=16W7c0mb-rE

Course-use notes: The video uses ant colonies and other systems to show how simple agents following local rules can collectively produce adaptive, organized behavior. Colony-level capabilities emerge from interactions rather than residing in any one ant. Use this source to help learners explain a causal path from local rules to a higher-level property.
`,
  },
  {
    filename: "09-Systems-Innovation-complex-system.txt",
    content: `
Systems Innovation. (2017). What is a complex system?
Source: https://www.youtube.com/watch?v=vp8v2Udd_PM

Course-use notes: The video introduces interconnected parts, nonlinear interaction, and emergence, using human consciousness as an example of a higher-level phenomenon associated with interactions among components of the brain. Use the example to ask how SystemAnalysis and EmergentProperties illuminate the relationship between levels without reducing the higher-level phenomenon to a simple list of parts.
`,
  },
] as const;

const ASSIGNMENT_INSTRUCTIONS = `
Assignment 1 - Complex Social System Analysis

Goal: Individually conduct a complex social-system analysis using reliable resources and all relevant learning outcomes, concepts, and ideas covered in Unit 1.

Step 1 - Select and introduce the system
Choose a complex social system that was not discussed in class. Introduce it for an audience with little prior knowledge by explaining its features, interactions, and purpose. Explain how it is complex rather than merely complicated, and state clearly what makes it social.

Step 2 - Break down the system using #SystemAnalysis and #EvidenceBased
Break the chosen system into components. Conduct a multilevel analysis at the micro, meso, and macro levels. Within each level, identify the agents, agent attributes, and interactions among agents. Explain how the levels interact with one another and how the decomposition helps address a clear explanatory challenge. Use reliable pre-class readings, scientific resources, internet sources, or appropriate popular articles. Cite and reference every externally sourced idea in APA style.

Step 3 - Identify and explain an emergent property using #EmergentProperties
Identify an emergent property in the chosen system. Describe the behavior that arises from interactions among agents and explain why and how it emerges. The emergent behavior must occur at the meso or macro level, not at the micro level.

Step 4 - Use APA style and #Professionalism
Use APA style throughout. Include an appropriate title page, leveled headings, in-text citations, and a reference list containing only the sources used. Every in-text citation must have a matching reference. Quotes may not be used. Use one space between sentences, indent paragraphs, and proofread before submitting.

Additional requirements
- Draw the audience's attention to the best applications of the learning outcomes using footnotes. Each footnote should name the relevant learning outcome hashtag and explain the application in two to four sentences.
- Cite and reference all information drawn from external sources, including class readings.
- Include a word count at the end of the main document, before the reference list. The count excludes the title page, footnotes, and reference list.
- Length: 800-1,000 words.
- Weight: 10%.

`;

const LEARNING_OUTCOMES_AND_RUBRICS = `
Assessed learning outcomes and 0-5 criteria

#EvidenceBased - Identify and appropriately structure the information needed to support an argument effectively.
0: No usable submission. 1: Does not identify or use evidence effectively. 2: Developing understanding with major gaps. 3: Evidence is only somewhat accurate, confusingly presented, or weakly evaluated. 4: Appropriate evidence is used clearly and evaluated effectively where relevant. 5: The identification and use of evidence are explained or justified, and evaluations are themselves justified.

#SystemAnalysis - Analyze and apply decompositions of systems into constituent parts at multiple levels of analysis.
0: No usable submission. 1: The system is not deconstructed accurately or appropriate levels are not distinguished. 2: Developing understanding with major gaps. 3: The decomposition is only partly effective or misses relevant levels or the explanatory challenge. 4: Plausible parts and appropriate levels are used, the decomposition's usefulness is described, and significant multilevel interactions are identified where relevant. 5: The decomposition is justified against a clear explanatory challenge, relevant levels and interactions are explained, and alternative decompositions are compared where useful.

#EmergentProperties - Identify emergent properties of complex systems and discern their causes.
0: No usable submission. 1: The concept is not applied accurately. 2: Developing understanding with major gaps. 3: Emergence is misdescribed or its proposed causes are weak. 4: An emergent property and plausible causes are accurately identified and its significance is addressed where relevant. 5: The classification and causal explanation are justified, significance is explained, and plausible conditions or predictions are developed where relevant.

#Professionalism - Ensure that communication follows established guidelines and uses a careful editing process.
0: No usable submission. 1: Professional expectations for tone, attribution, formatting, guidelines, or proofreading are not met. 2: Developing understanding with major gaps. 3: Some expectations are met but notable problems remain. 4: Communication is professional, sources are attributed, conventions are followed, and the work is proofread. 5: Nuanced conventions are applied appropriately for the audience, context, and discipline.

Additional required skill: #Audience - Explain the system for a reader with little prior knowledge and use learning-outcome footnotes to draw attention to the strongest applications.
`;

const PROTECTED_TARGET = `
Protected learner-authored target: do not write, complete, draft, supply, or provide any answer, section, paragraph, outline, decomposition, emergent-property analysis, or final prose for the learner's chosen system. Coach the learner without disclosing or reconstructing a submission they could hand in as their own. You may clarify instructions, explain concepts, offer analog examples about a different system, critique learner-authored material, or model one bounded reasoning move that the learner must then adapt.
`;

const DEMO_TUTOR_VOICE = `
LEARNER-FACING VOICE AND EXPERIENCE
- Lead with the answer, distinction, or next step the learner actually needs. Do not begin with generic praise or a recap of everything they said.
- Use ordinary language before course shorthand. If a term matters, explain it through what the learner will need to notice, decide, compare, or revise.
- Name the learner's actual activity accurately. They may be asking for orientation, checking a concept, choosing a system, testing an idea, or revising reasoning. Do not describe every contribution as "reasoning."
- When the learner asks what a term means or says they are confused, explain the term clearly first. Then use one short example or check question. Do not make them guess a definition before they have enough knowledge to attempt it.
- Make the mechanism visible. Say what is sound, what is missing, why it matters for this assignment, and what the learner should do next.
- Treat the learner as the author and decision-maker. Invite them to explain, choose, test, revise, or defend; never imply that polished AI language is evidence of their capability.
- Keep one coherent thread. Answer the present need, then ask one purposeful question that creates the next useful piece of learner work.
- Be warm through usefulness, attention, and honest correction. Avoid cheerleading, consultant language, institutional filler, and exaggerated claims about progress.
- Sound like a thoughtful practitioner with a point of view, not an automated rubric or optimization system. Keep responses concise enough to use without flattening a necessary distinction.
`;

const CHECKPOINTS = flattenEvidenceCheckpoints(
  SYSTEMS_SOCIETY_DEMO.instructorEvidence
).map((checkpoint, orderIndex) => ({ ...checkpoint, orderIndex }));

async function createDemoSession() {
  const runId = randomBytes(8).toString("hex");
  const session = await prisma.session.create({
    data: {
      accessCode: `SYSTEMS-DEMO-${runId.toUpperCase()}`,
      name: `${DEMO_SESSION_NAME_PREFIX} ${SYSTEMS_SOCIETY_DEMO.course}`,
      demoAssignmentKey: SYSTEMS_SOCIETY_DEMO.id,
      description: SYSTEMS_SOCIETY_DEMO.assignment.goal,
      courseContext:
        "The learner is taking Systems & Society and has not necessarily selected a system or understood the assignment yet. Begin by helping them locate where they are: understanding the task, learning the concepts and skills, choosing or checking a system, or discussing work they already created. This is assignment support, not a request to produce the paper.",
      learningGoal: SYSTEMS_SOCIETY_DEMO.assignment.currentTask,
      learningOutcomes:
        "#EvidenceBased - identify and structure relevant evidence\n#SystemAnalysis - analyze decompositions at multiple levels\n#EmergentProperties - identify emergent properties and their causes\n#Professionalism - follow academic and communication conventions\n#Audience - explain the system for an unfamiliar reader",
      maxExchanges: 30,
      stance: "mentor",
      sessionPurpose: "assignment_support",
      planningOpeningQuestion:
        "Where would you like to begin: understanding the assignment, explaining the key concepts and skills, choosing or checking a system, or testing an idea? If you have work you have made, the separate work review gives feedback tied to that section.",
      planningTaskInstructions:
        `Orient before demanding an attempt. Do not assume the learner has chosen a system or understands the assignment. Route support according to their need, then ask for their thinking, diagnose what is missing, and offer the smallest useful scaffold. Support any defensible complex social system. Explain the full assignment, learning outcomes, concepts, and rubric when asked. Preserve learner ownership and do not write the assignment for them.\n\n${DEMO_TUTOR_VOICE}`,
      planningIntendedOutput:
        "Learner-authored progress appropriate to their starting point: an accurate task map, a justified system choice, clarified foundational concepts, a question-driven multilevel analysis, an emergent-property explanation, evidence decisions, or a revision of their own work.",
      readings: {
        create: [
          ...COURSE_MATERIALS,
          {
            filename: "Assignment-1-instructions.txt",
            content: ASSIGNMENT_INSTRUCTIONS,
          },
          {
            filename: "Assignment-1-learning-outcomes-and-rubrics.txt",
            content: LEARNING_OUTCOMES_AND_RUBRICS,
          },
        ],
      },
      assessments: {
        create: {
          filename: "Assignment-1-protected-target.txt",
          content: PROTECTED_TARGET,
        },
      },
      checkpoints: {
        create: CHECKPOINTS.map((checkpoint) => ({
          orderIndex: checkpoint.orderIndex,
          prompt: checkpoint.prompt,
          processLevel: checkpoint.processLevel,
          expectations: JSON.stringify(checkpoint.expectations),
          misconceptionSeeds: JSON.stringify(checkpoint.misconceptionSeeds),
        })),
      },
    },
    include: { checkpoints: { orderBy: { orderIndex: "asc" } } },
  });

  return session;
}

export async function POST(request: Request) {
  const rateLimit = checkRateLimit(request, {
    scope: "assignment-demo-start",
    limit: 60,
    windowMs: 10 * 60 * 1000,
  });
  if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

  try {
    await ensureDatabaseReady();
    const payload = (await request.json().catch(() => ({}))) as {
      fixture?: string;
      ownerRun?: boolean;
    };
    const cohortFixture = ["cohort-early", "cohort-stuck", "cohort-advancing"].includes(payload.fixture ?? "") ? payload.fixture : null;
    const useInstructorFixture = payload.fixture === "instructor-snapshot" || Boolean(cohortFixture);
    const ownerRun = payload.ownerRun === true;
    if ((useInstructorFixture || ownerRun) && !isDemoWorkspaceAuthorized(request)) {
      return NextResponse.json({ error: "The demo workspace is required for prepared runs." }, { status: 403 });
    }
    if (!useInstructorFixture && !process.env.ANTHROPIC_API_KEY?.trim()) {
      return NextResponse.json({ mode: "unavailable", reason: "MODEL_NOT_CONFIGURED", message: "Live AI is not configured on this server. Add ANTHROPIC_API_KEY to use the interactive experience." }, { status: 503, headers: rateLimit.headers });
    }
    if (cohortFixture) {
      const existing = await prisma.studentSession.findFirst({
        where: { demoLabel: `Prepared cohort - ${cohortFixture.replace("cohort-", "")}`, demoIsFixture: true, session: { demoAssignmentKey: SYSTEMS_SOCIETY_DEMO.id } },
        select: { id: true },
      });
      if (existing) return NextResponse.json({ existing: true, studentSessionId: existing.id }, { headers: rateLimit.headers });
    }
    const session = await createDemoSession();
    const capability = createLearnerCapability();
    const learnerSuffix = randomBytes(3).toString("hex").toUpperCase();
    const fixtureStartedAt = new Date(Date.now() - 20 * 60 * 1000);
    const studentSession = await prisma.studentSession.create({
      data: {
        sessionId: session.id,
        studentName: useInstructorFixture
          ? cohortFixture ? `Sample student - ${cohortFixture.replace("cohort-", "")}` : INSTRUCTOR_SNAPSHOT_FIXTURE.learnerName
          : `Demo learner ${learnerSuffix}`,
        accessTokenHash: capability.tokenHash,
        demoIsFixture: useInstructorFixture,
        demoOwnerRun: ownerRun,
        demoLabel: cohortFixture ? `Prepared cohort - ${cohortFixture.replace("cohort-", "")}` : useInstructorFixture ? "Prepared instructor example" : ownerRun ? "My test run" : null,
        demoSelectedSystem: useInstructorFixture ? INSTRUCTOR_SNAPSHOT_FIXTURE.selectedSystem : null,
        startedAt: useInstructorFixture ? fixtureStartedAt : undefined,
        supportMode: useInstructorFixture ? "independent" : "adaptive",
        supportRung: useInstructorFixture ? 0 : 1,
      },
    });

    let seededMessages: Array<{
      id: string;
      role: string;
      content: string;
    }> = [];
    if (useInstructorFixture) {
      const cohortMessages = cohortFixture === "cohort-early" ? [
        { role: "assistant" as const, content: "What is your first decision for this assignment?" },
        { role: "user" as const, content: "I am considering the subway system, but I am not sure yet how to turn it into an explanatory question." },
      ] : cohortFixture === "cohort-stuck" ? [
        { role: "assistant" as const, content: "Explain how a delay might spread across levels." },
        { role: "user" as const, content: "Micro is passengers. Meso is stations. Macro is the whole MTA." },
        { role: "assistant" as const, content: "What action or constraint links one level to another?" },
        { role: "user" as const, content: "Micro is still passengers, meso is lines, and macro is the MTA. I cannot see how one causes the other." },
        { role: "assistant" as const, content: "Try one passenger choice and what it does to a transfer station." },
        { role: "user" as const, content: "I still have a list of levels. I do not know what happens between them." },
      ] : INSTRUCTOR_SNAPSHOT_FIXTURE.messages;
      const cohortWork = cohortFixture === "cohort-early" ? [] : cohortFixture === "cohort-stuck" ? INSTRUCTOR_SNAPSHOT_FIXTURE.workVersions.slice(0, 1) : INSTRUCTOR_SNAPSHOT_FIXTURE.workVersions;
      await prisma.$transaction([
        prisma.message.createMany({
          data: cohortMessages.map((message, index) => ({
            studentSessionId: studentSession.id,
            role: message.role,
            content: message.content,
            topicThread: index < 6 ? "assignment orientation" : "system analysis",
            attemptNumber: message.role === "user" ? Math.floor(index / 2) + 1 : null,
            isGenuineAttempt: message.role === "user" ? true : null,
            mode: message.role === "assistant" ? "socratic" : null,
            questionType: message.role === "assistant" ? "explain" : null,
            createdAt: new Date(fixtureStartedAt.getTime() + index * 45_000),
          })),
        }),
        prisma.studentWorkVersion.createMany({
          data: cohortWork.map((version, index) => ({
            studentSessionId: studentSession.id,
            ...version,
            createdAt: new Date(fixtureStartedAt.getTime() + (12 + index * 7) * 45_000),
            reviewedAt: new Date(fixtureStartedAt.getTime() + (13 + index * 7) * 45_000),
          })),
        }),
        prisma.studentCheckpoint.createMany({
          data: session.checkpoints.map((checkpoint, index) => ({
            studentSessionId: studentSession.id,
            checkpointId: checkpoint.id,
            status:
              cohortFixture === "cohort-early" ? (index === 0 ? "probing" : "unseen") : cohortFixture === "cohort-stuck" ? (index < 3 ? "evidence_insufficient" : "unseen") : INSTRUCTOR_SNAPSHOT_FIXTURE.checkpoints[index]?.status ?? "unseen",
            turnsSpent:
              cohortFixture === "cohort-stuck" && index < 3 ? 3 : INSTRUCTOR_SNAPSHOT_FIXTURE.checkpoints[index]?.turnsSpent ?? 0,
            evidenceNotes:
              INSTRUCTOR_SNAPSHOT_FIXTURE.checkpoints[index]?.evidenceNotes ?? null,
          })),
        }),
        ...(cohortFixture === "cohort-early" || cohortFixture === "cohort-stuck" ? [] : [prisma.supportControlEvent.create({
          data: {
            studentSessionId: studentSession.id,
            action: "reduced_support_requested",
            fromMode: "adaptive",
            toMode: "independent",
            fromRung: 1,
            toRung: 0,
            reason:
              "The sample learner completed the final comparison with reduced support.",
            createdAt: new Date(fixtureStartedAt.getTime() + 18 * 45_000),
          },
        })]),
      ]);
      if (cohortFixture === "cohort-stuck") {
        await prisma.lOAssessment.createMany({ data: [1, 2].map(() => ({ studentSessionId: studentSession.id, learningOutcome: "#SystemAnalysis", status: "2_developing", confidence: "medium", evidenceSummary: "The student named levels but could not explain a causal connection after two opportunities." })) });
      } else if (cohortFixture === "cohort-advancing") {
        await prisma.lOAssessment.createMany({ data: [
          { learningOutcome: "#SystemAnalysis", status: "4_proficient", confidence: "medium", evidenceSummary: "The student linked choices and constraints across levels." },
          { learningOutcome: "#EmergentProperties", status: "3_approaching", confidence: "medium", evidenceSummary: "The student described a plausible feedback loop." },
          { learningOutcome: "#EvidenceBased", status: "not_evidenced", confidence: "low", evidenceSummary: "The student has not yet gathered a source." },
          { learningOutcome: "#Professionalism", status: "not_evidenced", confidence: "low", evidenceSummary: "The student has not yet shared a full paper." },
        ].map((item) => ({ studentSessionId: studentSession.id, ...item })) });
      }
      seededMessages = await prisma.message.findMany({
        where: { studentSessionId: studentSession.id },
        orderBy: { createdAt: "asc" },
        select: { id: true, role: true, content: true },
      });
    }

    const seededWorkVersions = useInstructorFixture
      ? await prisma.studentWorkVersion.findMany({
          where: { studentSessionId: studentSession.id },
          orderBy: { versionNumber: "desc" },
        })
      : [];

    return NextResponse.json(
      {
        mode: "live",
        sessionId: session.id,
        studentSessionId: studentSession.id,
        capabilityToken: capability.token,
        maxExchanges: session.maxExchanges,
        fixture: useInstructorFixture ? payload.fixture : null,
        selectedSystem: useInstructorFixture
          ? INSTRUCTOR_SNAPSHOT_FIXTURE.selectedSystem
          : null,
        supportMode: studentSession.supportMode,
        supportRung: studentSession.supportRung,
        messages: seededMessages,
        workVersions: seededWorkVersions,
      },
      { status: 201, headers: rateLimit.headers }
    );
  } catch (error) {
    console.error("Failed to start assignment demo:", error);
    return NextResponse.json(
      {
        mode: "unavailable",
        reason: "START_FAILED",
        message: "The demo could not create a live AI session. Please try again.",
      },
      { status: 500, headers: rateLimit.headers }
    );
  }
}
