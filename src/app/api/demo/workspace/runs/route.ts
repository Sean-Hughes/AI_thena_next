import { NextResponse } from "next/server";
import { ensureDatabaseReady, prisma } from "@/lib/db";
import { DEMO_SESSION_NAME_PREFIX } from "@/lib/demo/run-record";
import { INSTRUCTOR_SNAPSHOT_FIXTURE } from "@/lib/demo/instructor-snapshot-fixture";
import { isDemoWorkspaceAuthorized } from "@/lib/demo/workspace-auth";

export async function GET(request: Request) {
  if (!isDemoWorkspaceAuthorized(request)) {
    return NextResponse.json({ error: "Open the demo workspace first." }, { status: 401 });
  }
  try {
    await ensureDatabaseReady();
    const url = new URL(request.url);
    const search = (url.searchParams.get("search") ?? "").trim().slice(0, 80);
    const page = Math.min(100, Math.max(0, Number.parseInt(url.searchParams.get("page") ?? "0", 10) || 0));
    const mine = url.searchParams.get("mine") === "1";
    const where = {
      session: { name: { startsWith: DEMO_SESSION_NAME_PREFIX } },
      ...(mine ? { demoOwnerRun: true } : {}),
      ...(search ? {
        OR: [
          { id: { contains: search } },
          { studentName: { contains: search } },
          { demoLabel: { contains: search } },
          { demoSelectedSystem: { contains: search } },
          { messages: { some: { role: "user", content: { contains: search } } } },
        ],
      } : {}),
    };
    const [total, students] = await Promise.all([
      prisma.studentSession.count({ where }),
      prisma.studentSession.findMany({
        where,
        orderBy: [{ demoPinned: "desc" }, { startedAt: "desc" }],
        skip: page * 50,
        take: 50,
        include: {
          _count: {
            select: {
              messages: { where: { role: "user" } },
              workVersions: true,
            },
          },
          messages: { where: { role: "user" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true, createdAt: true } },
          workVersions: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
        },
      }),
    ]);
    const runs = students.map((student) => ({
      id: student.id,
      label: student.demoLabel || student.studentName,
      learnerName: student.studentName,
      selectedSystem: student.demoSelectedSystem,
      latestContribution: student.messages[0]?.content.slice(0, 180) ?? null,
      isFixture: student.demoIsFixture || student.studentName === INSTRUCTOR_SNAPSHOT_FIXTURE.learnerName,
      ownerRun: student.demoOwnerRun,
      pinned: student.demoPinned,
      startedAt: student.startedAt,
      lastActivityAt: [
        student.startedAt,
        student.demoDraftSavedAt,
        student.messages[0]?.createdAt,
        student.workVersions[0]?.createdAt,
      ].filter((date): date is Date => Boolean(date)).reduce((latest, date) =>
        date > latest ? date : latest, student.startedAt),
      contributionCount: student._count.messages,
      workVersionCount: student._count.workVersions,
      hasUnsavedReviewDraft: Boolean(student.demoDraftContent),
    }));
    return NextResponse.json({ runs, total, page, hasMore: (page + 1) * 50 < total }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Failed to list demo runs:", error);
    return NextResponse.json({ error: "Demo runs could not be loaded." }, { status: 500 });
  }
}
