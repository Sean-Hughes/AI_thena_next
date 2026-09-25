import { gateway } from "@ai-sdk/gateway";
import { transcribe } from "ai7";
import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_AUDIO_TYPES = new Set(["audio/webm", "audio/mp4", "audio/mpeg", "audio/wav", "audio/ogg"]);

function hasValidGatewayCredential() {
  if (process.env.AI_GATEWAY_API_KEY?.trim()) return true;
  const token = process.env.VERCEL_OIDC_TOKEN?.trim();
  if (!token) return false;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as { exp?: number };
    return typeof payload.exp === "number" && payload.exp * 1000 > Date.now() + 30_000;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const audio = form.get("audio");
    const studentSessionId = form.get("studentSessionId");
    const capabilityToken = form.get("capabilityToken");
    if (typeof studentSessionId !== "string" || typeof capabilityToken !== "string" ||
      !(audio instanceof File) || !audio.size || audio.size > MAX_AUDIO_BYTES ||
      !ALLOWED_AUDIO_TYPES.has(audio.type.split(";")[0])) {
      return NextResponse.json({ error: "A valid recording and learner session are required (maximum 10 MB)." }, { status: 400 });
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
      scope: "assignment-demo-transcription",
      identifier: student.id,
      limit: 20,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);
    if (!hasValidGatewayCredential()) {
      return NextResponse.json({ error: "Voice transcription is temporarily unavailable. You can still type your message." }, { status: 503, headers: rateLimit.headers });
    }

    const result = await transcribe({
      model: gateway.transcriptionModel("google/gemini-3.5-transcribe"),
      audio: new Uint8Array(await audio.arrayBuffer()),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(35_000),
    });
    return NextResponse.json({ text: result.text }, { headers: rateLimit.headers });
  } catch (error) {
    console.error("Voice transcription failed", error);
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 403) {
      return NextResponse.json({ error: "Voice transcription is not enabled for this workspace yet. You can still type your message." }, { status: 503 });
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return NextResponse.json({ error: "Transcription took too long. Please try again or type your message." }, { status: 504 });
    }
    return NextResponse.json({ error: "Transcription could not be completed. Please try again or type your message." }, { status: 502 });
  }
}
