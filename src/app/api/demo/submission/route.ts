import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { ensureFinalProductReview } from "@/lib/demo/final-product-review";
import { matchesLearnerCapability } from "@/lib/learner-capability";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const maxDuration = 60;

const requestSchema = z.object({
  action: z.enum(["list", "submit", "assess"]),
  studentSessionId: z.string().min(1),
  capabilityToken: z.string().min(1),
  content: z.string().max(15000).optional(),
  reflection: z.string().max(1200).optional(),
  sourceWorkId: z.string().optional(),
  submissionId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "The submission request is incomplete." }, { status: 400 });
    const payload = parsed.data;
    await ensureDatabaseReady();
    const student = await prisma.studentSession.findUnique({
      where: { id: payload.studentSessionId },
      include: { session: { select: { name: true } } },
    });
    if (!student || !student.session.name.startsWith("AI_thena colleague demo ·")) {
      return NextResponse.json({ error: "Demo run not found." }, { status: 404 });
    }
    if (!matchesLearnerCapability(payload.capabilityToken, student.accessTokenHash)) {
      return NextResponse.json({ error: "Student session authorization failed." }, { status: 403 });
    }
    if (payload.action === "list") {
      const submissions = await prisma.studentSubmission.findMany({
        where: { studentSessionId: student.id },
        orderBy: { versionNumber: "desc" },
        select: { id: true, versionNumber: true, submittedAt: true, content: true, reflection: true },
      });
      return NextResponse.json({ submissions }, { headers: { "Cache-Control": "no-store" } });
    }

    const rateLimit = checkRateLimit(request, {
      scope: "assignment-demo-final-submission",
      identifier: student.id,
      limit: 8,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);

    let submission = payload.submissionId
      ? await prisma.studentSubmission.findFirst({ where: { id: payload.submissionId, studentSessionId: student.id } })
      : null;
    if (payload.action === "assess" && !submission) {
      return NextResponse.json({ error: "That submission was not found." }, { status: 404 });
    }
    if (payload.action === "submit") {
      const content = (payload.content ?? "").replace(/\r\n/g, "\n").trim();
      const reflection = (payload.reflection ?? "").trim();
      if (content.length < 200 || content.length > 15000 || reflection.length < 20) {
        return NextResponse.json({ error: "Share at least 200 characters of final work and briefly explain what you changed and why." }, { status: 400 });
      }
      if (payload.sourceWorkId) {
        const source = await prisma.studentWorkVersion.findFirst({ where: { id: payload.sourceWorkId, studentSessionId: student.id } });
        if (!source) return NextResponse.json({ error: "The source draft was not found." }, { status: 400 });
      }
      const latest = await prisma.studentSubmission.findFirst({
        where: { studentSessionId: student.id }, orderBy: { versionNumber: "desc" },
      });
      submission = latest?.content === content && latest.reflection === reflection
        ? latest
        : await prisma.studentSubmission.create({
            data: { studentSessionId: student.id, versionNumber: (latest?.versionNumber ?? 0) + 1, content, reflection, sourceWorkId: payload.sourceWorkId ?? null },
          });
    }
    if (!submission) return NextResponse.json({ error: "The submission was not saved." }, { status: 500 });

    try {
      await ensureFinalProductReview(submission);
      return NextResponse.json({ submission: { id: submission.id, versionNumber: submission.versionNumber, submittedAt: submission.submittedAt }, assessmentState: "ready" }, { headers: rateLimit.headers });
    } catch (reviewError) {
      console.error("Final product review could not be completed:", reviewError);
      return NextResponse.json({ submission: { id: submission.id, versionNumber: submission.versionNumber, submittedAt: submission.submittedAt }, assessmentState: "pending", error: "Your final work is saved, but the provisional skill review needs another attempt." }, { status: 502, headers: rateLimit.headers });
    }
  } catch (error) {
    console.error("Final submission failed:", error);
    return NextResponse.json({ error: "Your final work could not be saved. Please try again." }, { status: 500 });
  }
}
