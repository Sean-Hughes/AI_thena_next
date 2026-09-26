import { gateway } from "@ai-sdk/gateway";
import { experimental_generateSpeech as generateSpeech } from "ai7";
import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const COACH_VOICE = "Erinome";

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
      // A normal voice turn may use two sentence-sized speech requests.
      limit: 40,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    const result = await generateSpeech({
      model: gateway.speechModel("google/gemini-3.8-flash-tts"),
      text: text.trim(),
      voice: COACH_VOICE,
      outputFormat: "wav",
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(45_000),
    });
    return new Response(new Uint8Array(result.audio.uint8Array), {
      headers: {
        ...rateLimit.headers,
        "Content-Type": result.audio.mediaType,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Coach speech generation failed", error);
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 403) {
      return NextResponse.json({ error: "Voice replies are temporarily unavailable. You can continue by typing." }, { status: 503 });
    }
    return NextResponse.json({ error: "Voice replies are temporarily unavailable. Continue by typing or try again." }, { status: 502 });
  }
}
