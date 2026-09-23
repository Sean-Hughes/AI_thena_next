import { NextResponse } from "next/server";
import { requireSessionAccess } from "@/lib/instructor-auth";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params;
  const access = await requireSessionAccess(sessionId, "viewer");
  if (!access.ok) return access.response;

  return NextResponse.json(
    { error: "PDF export is not available." },
    {
      status: 410,
      headers: { "Cache-Control": "private, no-store" },
    }
  );
}
