import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { loadDemoRun } from "@/lib/demo/run-record";
import { createLearnerCapability } from "@/lib/learner-capability";
import { createDemoRunShareToken } from "@/lib/demo/run-share";
import {
  isDemoWorkspaceAuthorized,
  isDemoWorkspaceSameOrigin,
} from "@/lib/demo/workspace-auth";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  if (!isDemoWorkspaceAuthorized(request)) {
    return NextResponse.json({ error: "Open the demo workspace first." }, { status: 401 });
  }
  try {
    await ensureDatabaseReady();
    const run = await loadDemoRun((await context.params).id);
    if (!run) return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
    return NextResponse.json({ run }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to inspect demo run:", error);
    return NextResponse.json({ error: "Demo run could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  if (!isDemoWorkspaceAuthorized(request) || !isDemoWorkspaceSameOrigin(request)) {
    return NextResponse.json({ error: "Open the demo workspace first." }, { status: 401 });
  }
  try {
    await ensureDatabaseReady();
    const id = (await context.params).id;
    const run = await loadDemoRun(id);
    if (!run) return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
    const payload = (await request.json()) as {
      action?: "label" | "pin" | "resume" | "share";
      label?: string;
      pinned?: boolean;
      takeOver?: boolean;
    };
    if (payload.action === "label") {
      const label = payload.label?.trim().slice(0, 80) ?? "";
      if (label.length < 2) return NextResponse.json({ error: "Give the run a short label." }, { status: 400 });
      await prisma.studentSession.update({ where: { id }, data: { demoLabel: label } });
      return NextResponse.json({ label });
    }
    if (payload.action === "pin") {
      const pinned = payload.pinned === true;
      await prisma.studentSession.update({ where: { id }, data: { demoPinned: pinned } });
      return NextResponse.json({ pinned });
    }
    if (payload.action === "resume") {
      if (!run.ownerRun && payload.takeOver !== true) {
        return NextResponse.json({ error: "Taking over a previous run requires explicit confirmation." }, { status: 403 });
      }
      const capability = createLearnerCapability();
      await prisma.studentSession.update({
        where: { id },
        data: { accessTokenHash: capability.tokenHash, demoOwnerRun: true },
      });
      return NextResponse.json({ run, capabilityToken: capability.token }, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (payload.action === "share") {
      const token = createDemoRunShareToken(id);
      const origin = new URL(request.url).origin;
      return NextResponse.json({
        url: `${origin}/demo?view=learner&share=${encodeURIComponent(token)}`,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Unknown workspace action." }, { status: 400 });
  } catch (error) {
    console.error("Failed to update demo run:", error);
    return NextResponse.json({ error: "The demo run could not be updated." }, { status: 500 });
  }
}
