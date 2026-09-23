import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { loadDemoRun } from "@/lib/demo/run-record";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      studentSessionId?: string;
      capabilityToken?: string;
      selectedSystem?: string;
    };
    if (!payload.studentSessionId || !payload.capabilityToken) {
      return NextResponse.json({ error: "A saved run is required." }, { status: 400 });
    }
    await ensureDatabaseReady();
    const student = await prisma.studentSession.findUnique({
      where: { id: payload.studentSessionId },
      select: { accessTokenHash: true },
    });
    if (!matchesLearnerCapability(payload.capabilityToken, student?.accessTokenHash)) {
      return NextResponse.json({ error: "This run can no longer be resumed from this browser." }, { status: 403 });
    }
    if (payload.selectedSystem !== undefined) {
      await prisma.studentSession.update({
        where: { id: payload.studentSessionId },
        data: { demoSelectedSystem: payload.selectedSystem.slice(0, 180) || null },
      });
    }
    const run = await loadDemoRun(payload.studentSessionId);
    if (!run) return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
    return NextResponse.json({ run }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to load demo run:", error);
    return NextResponse.json({ error: "The saved run could not be loaded." }, { status: 500 });
  }
}
