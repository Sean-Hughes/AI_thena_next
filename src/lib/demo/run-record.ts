import { prisma } from "@/lib/db";
import { INSTRUCTOR_SNAPSHOT_FIXTURE } from "@/lib/demo/instructor-snapshot-fixture";

export const DEMO_SESSION_NAME_PREFIX = "AI_thena colleague demo ·";

export async function loadDemoRun(studentSessionId: string) {
  const student = await prisma.studentSession.findUnique({
    where: { id: studentSessionId },
    include: {
      session: { select: { name: true } },
      messages: { orderBy: { createdAt: "asc" } },
      workVersions: { orderBy: { versionNumber: "desc" } },
      progressReviews: { orderBy: { createdAt: "asc" } },
      supportControlEvents: { orderBy: { createdAt: "asc" } },
      submissions: { orderBy: { versionNumber: "desc" } },
    },
  });
  if (!student?.session.name.startsWith(DEMO_SESSION_NAME_PREFIX)) return null;

  const isFixture = student.demoIsFixture ||
    student.studentName === INSTRUCTOR_SNAPSHOT_FIXTURE.learnerName;
  const reducedSupportEvent = student.supportControlEvents.find(
    (event) => event.action === "reduced_support_requested"
  );
  const transferStart = reducedSupportEvent
    ? student.messages.filter((message) =>
        message.role === "user" && message.createdAt < reducedSupportEvent.createdAt
      ).length
    : null;

  return {
    studentSessionId: student.id,
    learnerName: student.studentName,
    label: student.demoLabel || student.studentName,
    isFixture,
    ownerRun: student.demoOwnerRun,
    pinned: student.demoPinned,
    selectedSystem: student.demoSelectedSystem || (isFixture ? INSTRUCTOR_SNAPSHOT_FIXTURE.selectedSystem : null),
    supportMode: student.supportMode,
    supportRung: student.supportRung,
    transferStart,
    startedAt: student.startedAt,
    draft: {
      content: student.demoDraftContent,
      question: student.demoDraftQuestion,
      savedAt: student.demoDraftSavedAt,
    },
    messages: student.messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      workVersionId: message.workVersionId,
    })),
    workVersions: student.workVersions,
    progressReviews: student.progressReviews.map((review) => ({
      id: review.id,
      anchorAfterMessageId: student.messages.find((message) =>
        message.role === "assistant" &&
        message.createdAt >= (student.messages.find((item) => item.id === review.anchorMessageId)?.createdAt ?? review.createdAt) &&
        message.createdAt <= review.createdAt
      )?.id ?? review.anchorMessageId,
      clientRevision: `${review.learnerContributions}:0:${student.supportMode}:${student.supportRung}`,
      kind: review.kind,
      whatIsWorking: review.whatIsWorking,
      needsAttention: review.needsAttention,
      nextMove: review.nextMove,
      criterion: review.criterion,
      evidenceExchange: review.evidenceExchange,
      evidenceExcerpt: review.evidenceExcerpt,
      supportContext: review.supportContext,
      learnerContributions: review.learnerContributions,
      generatedAt: review.createdAt,
    })),
    submissions: student.submissions,
  };
}
