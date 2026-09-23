import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

const DEMO_SESSION_NAME_PREFIX = "AI_thena colleague demo ·";

export async function POST(request: Request) {
  try {
    await ensureDatabaseReady();
    const payload = (await request.json()) as {
      studentSessionId?: string;
      capabilityToken?: string;
      action?: "reduce";
    };

    if (!payload.studentSessionId || payload.action !== "reduce") {
      return NextResponse.json(
        { error: "Invalid support-control request", code: "INVALID_REQUEST" },
        { status: 400 }
      );
    }

    const rateLimit = checkRateLimit(request, {
      scope: "assignment-demo-support-control",
      identifier: payload.studentSessionId,
      limit: 20,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    const learner = await prisma.studentSession.findUnique({
      where: { id: payload.studentSessionId },
      include: { session: { select: { name: true } } },
    });
    if (
      !learner ||
      !learner.session.name.startsWith(DEMO_SESSION_NAME_PREFIX)
    ) {
      return NextResponse.json(
        { error: "Demo session not found", code: "SESSION_NOT_FOUND" },
        { status: 404, headers: rateLimit.headers }
      );
    }
    if (!matchesLearnerCapability(payload.capabilityToken, learner.accessTokenHash)) {
      return NextResponse.json(
        { error: "Learner session authorization failed", code: "FORBIDDEN" },
        { status: 403, headers: rateLimit.headers }
      );
    }

    const nextRung =
      learner.supportMode === "independent"
        ? learner.supportRung
        : Math.max(learner.supportRung - 1, 0);
    if (learner.supportMode !== "independent") {
      await prisma.$transaction([
        prisma.studentSession.update({
          where: { id: learner.id },
          data: { supportMode: "independent", supportRung: nextRung },
        }),
        prisma.supportControlEvent.create({
          data: {
            studentSessionId: learner.id,
            action: "reduced_support_requested",
            fromMode: learner.supportMode,
            toMode: "independent",
            fromRung: learner.supportRung,
            toRung: nextRung,
            reason: "The learner selected an independent attempt in the interface.",
          },
        }),
      ]);
    }

    return NextResponse.json(
      {
        supportMode: "independent",
        supportRung: nextRung,
        notice:
          "Independent attempt active. The coach will wait for your attempt before offering hints.",
      },
      { status: 200, headers: rateLimit.headers }
    );
  } catch (error) {
    console.error("Demo support-control error:", error);
    return NextResponse.json(
      { error: "The support level could not be changed", code: "SUPPORT_CONTROL_FAILED" },
      { status: 500 }
    );
  }
}
