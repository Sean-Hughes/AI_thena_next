import { NextResponse } from "next/server";
import { ensureDatabaseReady } from "@/lib/db";
import { loadDemoRun } from "@/lib/demo/run-record";
import { readDemoRunShareToken } from "@/lib/demo/run-share";

type Context = { params: Promise<{ token: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const token = (await context.params).token;
    const studentSessionId = readDemoRunShareToken(token);
    if (!studentSessionId) {
      return NextResponse.json({ error: "This shared demo link is not valid." }, { status: 404 });
    }
    await ensureDatabaseReady();
    const run = await loadDemoRun(studentSessionId);
    if (!run) return NextResponse.json({ error: "This shared demo run is no longer available." }, { status: 404 });
    return NextResponse.json({ run }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Failed to load shared demo run:", error);
    return NextResponse.json({ error: "The shared demo run could not be loaded." }, { status: 500 });
  }
}
