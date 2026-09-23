import { NextResponse } from "next/server";
import {
  clearDemoWorkspaceCookie,
  isDemoWorkspaceAuthorized,
  isDemoWorkspaceConfigured,
  isDemoWorkspaceSameOrigin,
  matchesDemoWorkspacePasscode,
  setDemoWorkspaceCookie,
} from "@/lib/demo/workspace-auth";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export async function GET(request: Request) {
  return NextResponse.json({
    configured: isDemoWorkspaceConfigured(),
    authorized: isDemoWorkspaceAuthorized(request),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isDemoWorkspaceSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!isDemoWorkspaceConfigured()) {
    return NextResponse.json(
      { error: "The demo workspace has not been configured." },
      { status: 503 }
    );
  }
  const rateLimit = checkRateLimit(request, {
    scope: "assignment-demo-workspace-login",
    limit: 8,
    windowMs: 10 * 60 * 1000,
  });
  if (!rateLimit.allowed) return rateLimitExceededResponse(rateLimit);
  const payload = (await request.json().catch(() => ({}))) as { passcode?: string };
  if (!matchesDemoWorkspacePasscode(payload.passcode ?? "")) {
    return NextResponse.json({ error: "That passcode is not correct." }, { status: 403 });
  }
  const response = NextResponse.json({ authorized: true }, {
    headers: { "Cache-Control": "no-store" },
  });
  setDemoWorkspaceCookie(response);
  return response;
}

export async function DELETE(request: Request) {
  if (!isDemoWorkspaceSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const response = NextResponse.json({ authorized: false });
  clearDemoWorkspaceCookie(response);
  return response;
}
