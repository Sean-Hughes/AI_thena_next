import { gateway } from "@ai-sdk/gateway";
import { experimental_generateSpeech as generateSpeech } from "ai7";
import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const COACH_VOICE = "e3cd384158934cc9a01029cd7d278634";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { studentSessionId, capabilityToken, text } = body;
    if (typeof studentSessionId !== "string" || typeof capabilityToken !== "string" ||
      typeof text !== "string" || !text.trim() || text.length > 4000) {
      return NextResponse.json({ error: "A valid learner session and text are required." }, { status: 400 });
    }

    await ensureDatabaseReady();
    const student = await prisma.studentSession.findUnique({
      where: { id: studentSessionId },
      include: { session: { select: { name: true } } },
    });
    if (!student || !student.session.name.startsWith("AI_thena colleague demo ·")) {
      return NextResponse.json({ error: "Demo session not found." }, { status: 404 });
    }
    if (!matchesLearnerCapability(capabilityToken, student.accessTokenHash)) {
      return NextResponse.json({ error: "Learner session authorization failed." }, { status: 403 });
    }

    const rateLimit = checkRateLimit(request, {
      scope: "assignment-demo-speech",
      identifier: student.id,
      limit: 20,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    const result = await generateSpeech({
      model: gateway.speechModel("fish-audio/s2.1-pro"),
      text: text.trim(),
      voice: COACH_VOICE,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(45_000),
    });
    return new Response(new Uint8Array(result.audio.uint8Array), {
      headers: {
        ...rateLimit.headers,
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Fish speech generation failed", error);
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 403) {
      return NextResponse.json({ error: "Fish voice requires paid Vercel AI Gateway credits. Voice conversation has stopped; text chat still works." }, { status: 503 });
    }
    return NextResponse.json({ error: "The Fish voice is temporarily unavailable. Continue by typing or try again." }, { status: 502 });
  }
}
