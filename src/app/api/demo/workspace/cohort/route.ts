import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { SYSTEMS_SOCIETY_DEMO } from "@/lib/demo/complex-systems-demo";
import { isDemoWorkspaceAuthorized } from "@/lib/demo/workspace-auth";
import { demoSkillScore } from "@/lib/demo/skill-rubric";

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
          submissions: {
            orderBy: { submittedAt: "desc" },
            take: 1,
            select: {
              id: true,
              submittedAt: true,
              assessments: {
                select: {
                  learningOutcome: true,
                  proposedStatus: true,
                  decision: true,
                  decidedStatus: true,
                },
              },
            },
          },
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
        const rawProcessScore = assessment ? demoSkillScore(assessment.status) : null;
        const finalAssessment = student.submissions[0]?.assessments.find((item) => item.learningOutcome === outcome.label);
        const finalStatus = finalAssessment?.decision === "revised" && finalAssessment.decidedStatus
          ? finalAssessment.decidedStatus
          : finalAssessment?.decision === "rejected"
            ? null
            : finalAssessment?.proposedStatus ?? null;
        return {
          label: outcome.label,
          processStatus: assessment?.status ?? "not_evidenced",
          processScore: rawProcessScore && rawProcessScore > 0 ? rawProcessScore : null,
          finalStatus,
          finalScore: demoSkillScore(finalStatus),
        };
      });
      const currentCheckpoint = [...student.studentCheckpoints]
        .filter((item) => item.status !== "unseen")
        .sort((left, right) => right.checkpoint.orderIndex - left.checkpoint.orderIndex)[0]
        ?? student.studentCheckpoints[0];
      const checkpointIndex = currentCheckpoint?.checkpoint.orderIndex ?? 0;
      let cumulative = 0;
      const stage = SYSTEMS_SOCIETY_DEMO.instructorEvidence.milestones.find((milestone) => {
        const inStage = checkpointIndex >= cumulative && checkpointIndex < cumulative + milestone.checkpoints.length;
        cumulative += milestone.checkpoints.length;
        return inStage;
      });
      const currentOutcome = skills.find((skill) => stage?.outcomeIds.some((id) => SYSTEMS_SOCIETY_DEMO.outcomes.find((outcome) => outcome.id === id)?.label === skill.label) && (skill.processScore === null || skill.processScore <= 2));
      const repeatedLow = student.loAssessments.some((assessment) => {
        const sameSkill = student.loAssessments.filter((item) => item.learningOutcome === assessment.learningOutcome).slice(0, 2);
        return sameSkill.length === 2 && sameSkill.every((item) => {
          const value = demoSkillScore(item.status);
          return value !== null && value > 0 && value <= 2;
        });
      });
      const serious = student.misconceptions.some((item) => item.severity === "high" || item.persistentlyUnresolved);
      const latestSubmission = student.submissions[0];
      const finalReviewReady = latestSubmission?.assessments.length === SYSTEMS_SOCIETY_DEMO.outcomes.length;
      const attention = serious || (repeatedLow && student.messages.length >= 3)
        ? "check_in"
        : (latestSubmission && !finalReviewReady) || currentOutcome || student.messages.length === 0 || (student.workVersions.length > 0 && skills.every((skill) => skill.processScore === null))
          ? "monitor"
          : "continue";
      const recommendedAction = latestSubmission
        ? finalReviewReady
          ? "Review the final skill scores and their evidence before deciding on feedback or a check-in."
          : "The final version is saved, but its skill review is not ready. Refresh the evidence before drawing a conclusion."
        : attention === "check_in"
        ? "Ask what is blocking the student, then use one concrete question before offering another hint."
        : currentOutcome
          ? `Look for the student's next attempt to apply ${currentOutcome.label} before deciding whether to check in.`
          : "Review the next piece of work before deciding whether to intervene.";
      return {
        id: student.id,
        label: student.demoLabel || student.studentName,
        fixture: student.demoIsFixture,
        stage: latestSubmission ? "Final version shared" : stage?.title ?? "Stage not established",
        attention,
        recommendedAction,
        messages: student.messages.length,
        drafts: student.workVersions.length,
        hasFinal: student.submissions.length > 0,
        finalReviewReady,
        skills,
        lastCheckIn: student.instructorCheckIns[0] ? { action: student.instructorCheckIns[0].action, at: student.instructorCheckIns[0].createdAt } : null,
      };
    });
    const skills = SYSTEMS_SOCIETY_DEMO.outcomes.map((outcome) => {
      const entries = rows.map((row) => row.skills.find((skill) => skill.label === outcome.label)!);
      const processAssessable = entries.filter((item) => item.processScore !== null);
      const finalAssessable = entries.filter((item) => item.finalScore !== null);
      return {
        label: outcome.label,
        processAssessable: processAssessable.length,
        processAtOrAbove3: processAssessable.filter((item) => item.processScore! >= 3).length,
        finalAssessable: finalAssessable.length,
        finalAtOrAbove3: finalAssessable.filter((item) => item.finalScore! >= 3).length,
        notYetObserved: entries.filter((item) => item.processScore === null && item.finalScore === null).length,
      };
    });
    return NextResponse.json({ assignment: SYSTEMS_SOCIETY_DEMO.title, total, shown: rows.length, truncated: total > rows.length, includeExamples, counts: { checkIn: rows.filter((item) => item.attention === "check_in").length, monitor: rows.filter((item) => item.attention === "monitor").length, continue: rows.filter((item) => item.attention === "continue").length, finalShared: rows.filter((item) => item.hasFinal).length }, skills, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to prepare demo cohort view:", error);
    return NextResponse.json({ error: "The cohort view could not be prepared." }, { status: 500 });
  }
}
