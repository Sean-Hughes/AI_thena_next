import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { DEMO_SESSION_NAME_PREFIX } from "@/lib/demo/run-record";
import {
  MAX_STUDENT_WORK_CHARACTERS,
  MAX_STUDENT_WORK_QUESTION_CHARACTERS,
} from "@/lib/demo/student-work";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

const requestSchema = z.object({
  studentSessionId: z.string().min(1),
  capabilityToken: z.string().min(1),
  content: z.string().max(MAX_STUDENT_WORK_CHARACTERS),
  question: z.string().max(MAX_STUDENT_WORK_QUESTION_CHARACTERS),
});

export async function POST(request: Request) {
  try {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "The draft is too long to save." }, { status: 400 });
    }
    const payload = parsed.data;
    const rateLimit = checkRateLimit(request, {
      scope: "assignment-demo-draft-save",
      identifier: payload.studentSessionId,
      limit: 100,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    await ensureDatabaseReady();
    const student = await prisma.studentSession.findUnique({
      where: { id: payload.studentSessionId },
      include: { session: { select: { name: true } } },
    });
    if (!student?.session.name.startsWith(DEMO_SESSION_NAME_PREFIX)) {
      return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
    }
    if (!matchesLearnerCapability(payload.capabilityToken, student.accessTokenHash)) {
      return NextResponse.json({ error: "This run can no longer be edited from this browser." }, { status: 403 });
    }

    if (student.demoDraftContent === payload.content && student.demoDraftQuestion === payload.question) {
      return NextResponse.json({ savedAt: student.demoDraftSavedAt });
    }
    const savedAt = new Date();
    await prisma.studentSession.update({
      where: { id: student.id },
      data: {
        demoDraftContent: payload.content,
        demoDraftQuestion: payload.question,
        demoDraftSavedAt: savedAt,
      },
    });
    return NextResponse.json({ savedAt });
  } catch (error) {
    console.error("Failed to save demo draft:", error);
    return NextResponse.json({ error: "Your draft could not be saved right now." }, { status: 500 });
  }
}
