import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { SYSTEMS_SOCIETY_DEMO } from "@/lib/demo/complex-systems-demo";
import { isDemoWorkspaceAuthorized } from "@/lib/demo/workspace-auth";

function score(status: string) {
  const match = status.match(/^([0-5])_/);
  return match ? Number(match[1]) : null;
}

export async function GET(request: Request) {
  if (!isDemoWorkspaceAuthorized(request)) return NextResponse.json({ error: "Open the owner workspace first." }, { status: 401 });
  try {
    await ensureDatabaseReady();
    const includeExamples = new URL(request.url).searchParams.get("examples") === "1";
    const where = {
      session: { demoAssignmentKey: SYSTEMS_SOCIETY_DEMO.id },
      ...(!includeExamples ? { demoIsFixture: false } : {}),
    };
    const [total, students] = await Promise.all([
      prisma.studentSession.count({ where }),
      prisma.studentSession.findMany({
        where,
        orderBy: { startedAt: "desc" },
        take: 200,
        include: {
          messages: { where: { role: "user" }, select: { id: true }, take: 200 },
          workVersions: { select: { id: true }, take: 200 },
          submissions: { orderBy: { submittedAt: "desc" }, take: 1, select: { id: true, submittedAt: true } },
          loAssessments: { orderBy: { createdAt: "desc" } },
          misconceptions: { where: { resolved: false }, select: { severity: true, persistentlyUnresolved: true } },
          studentCheckpoints: { include: { checkpoint: true }, orderBy: { checkpoint: { orderIndex: "asc" } } },
          instructorCheckIns: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      }),
    ]);
    const rows = students.map((student) => {
      const latestSkills = new Map<string, typeof student.loAssessments[number]>();
      for (const assessment of student.loAssessments) {
        if (!latestSkills.has(assessment.learningOutcome)) latestSkills.set(assessment.learningOutcome, assessment);
      }
      const skills = SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => {
        const assessment = latestSkills.get(outcome.label);
        return { label: outcome.label, status: assessment?.status ?? "not_evidenced", score: assessment ? score(assessment.status) : null };
      });
      const currentCheckpoint = student.studentCheckpoints.find((item) => item.status === "evidence_insufficient")
        ?? student.studentCheckpoints.find((item) => item.status === "in_progress")
        ?? student.studentCheckpoints.find((item) => item.status === "unseen")
        ?? student.studentCheckpoints.at(-1);
      const checkpointIndex = currentCheckpoint?.checkpoint.orderIndex ?? 0;
      let cumulative = 0;
      const stage = SYSTEMS_SOCIETY_DEMO.instructorEvidence.milestones.find((milestone) => {
        const inStage = checkpointIndex >= cumulative && checkpointIndex < cumulative + milestone.checkpoints.length;
        cumulative += milestone.checkpoints.length;
        return inStage;
      });
      const currentOutcome = skills.find((skill) => stage?.outcomeIds.some((id) => SYSTEMS_SOCIETY_DEMO.outcomes.find((outcome) => outcome.id === id)?.label === skill.label) && (skill.score === null || skill.score <= 2));
      const repeatedLow = student.loAssessments.some((assessment) => {
        const sameSkill = student.loAssessments.filter((item) => item.learningOutcome === assessment.learningOutcome).slice(0, 2);
        return sameSkill.length === 2 && sameSkill.every((item) => (score(item.status) ?? 5) <= 2);
      });
      const serious = student.misconceptions.some((item) => item.severity === "high" || item.persistentlyUnresolved);
      const attention = serious || (repeatedLow && student.messages.length >= 3)
        ? "check_in"
        : currentOutcome || student.messages.length === 0 || (student.workVersions.length > 0 && skills.every((skill) => skill.score === null))
          ? "monitor"
          : "continue";
      const recommendedAction = attention === "check_in"
        ? "Ask what is blocking the student, then use one concrete question before offering another hint."
        : currentOutcome
          ? `Look for the student's next attempt to apply ${currentOutcome.label} before deciding whether to check in.`
          : "Review the next piece of work before deciding whether to intervene.";
      return {
        id: student.id,
        label: student.demoLabel || student.studentName,
        fixture: student.demoIsFixture,
        stage: stage?.title ?? "Stage not established",
        attention,
        recommendedAction,
        messages: student.messages.length,
        drafts: student.workVersions.length,
        hasFinal: student.submissions.length > 0,
        skills,
        lastCheckIn: student.instructorCheckIns[0] ? { action: student.instructorCheckIns[0].action, at: student.instructorCheckIns[0].createdAt } : null,
      };
    });
    const skills = SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => {
      const entries = rows.map((row) => row.skills.find((skill) => skill.label === outcome.label)!);
      const assessable = entries.filter((item) => item.score !== null);
      return { label: outcome.label, assessable: assessable.length, notYetObserved: entries.length - assessable.length, atOrAbove3: assessable.filter((item) => item.score! >= 3).length };
    });
    return NextResponse.json({ assignment: SYSTEMS_SOCIETY_DEMO.title, total, shown: rows.length, truncated: total > rows.length, includeExamples, counts: { checkIn: rows.filter((item) => item.attention === "check_in").length, monitor: rows.filter((item) => item.attention === "monitor").length, continue: rows.filter((item) => item.attention === "continue").length, finalShared: rows.filter((item) => item.hasFinal).length }, skills, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to prepare demo cohort view:", error);
    return NextResponse.json({ error: "The cohort view could not be prepared." }, { status: 500 });
  }
}
