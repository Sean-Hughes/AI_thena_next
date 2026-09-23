import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { isDemoWorkspaceAuthorized, isDemoWorkspaceSameOrigin } from "@/lib/demo/workspace-auth";
import { VALID_OUTCOME_STATUSES } from "@/lib/outcome-assessment";

const requestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("final_skill"), assessmentId: z.string().min(1), decision: z.enum(["approved", "revised", "rejected"]), decidedStatus: z.enum(VALID_OUTCOME_STATUSES).optional(), note: z.string().max(1200).optional() }),
  z.object({ kind: z.literal("check_in"), studentSessionId: z.string().min(1), action: z.enum(["planned", "completed", "not_needed"]), note: z.string().max(1200).optional() }),
]);

export async function POST(request: Request) {
  if (!isDemoWorkspaceAuthorized(request) || !isDemoWorkspaceSameOrigin(request)) {
    return NextResponse.json({ error: "Open the owner workspace to record an instructor decision." }, { status: 403 });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please check the decision details." }, { status: 400 });
  await ensureDatabaseReady();
  const payload = parsed.data;
  if (payload.kind === "final_skill") {
    const assessment = await prisma.finalSkillAssessment.findUnique({ where: { id: payload.assessmentId }, include: { studentSession: { include: { session: true } } } });
    if (!assessment || !assessment.studentSession.session.name.startsWith("AI_thena colleague demo ·")) {
      return NextResponse.json({ error: "Skill review not found." }, { status: 404 });
    }
    if (payload.decision === "revised" && !payload.decidedStatus) {
      return NextResponse.json({ error: "Choose the revised skill level." }, { status: 400 });
    }
    const updated = await prisma.finalSkillAssessment.update({
      where: { id: assessment.id },
      data: { decision: payload.decision, decidedStatus: payload.decision === "revised" ? payload.decidedStatus : payload.decision === "approved" ? assessment.proposedStatus : null, decisionNote: payload.note?.trim() || null, decidedAt: new Date() },
    });
    return NextResponse.json({ assessment: updated });
  }
  const student = await prisma.studentSession.findUnique({ where: { id: payload.studentSessionId }, include: { session: true } });
  if (!student || !student.session.name.startsWith("AI_thena colleague demo ·")) {
    return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
  }
  const checkIn = await prisma.instructorCheckIn.create({ data: { studentSessionId: student.id, action: payload.action, note: payload.note?.trim() || null } });
  return NextResponse.json({ checkIn });
}
