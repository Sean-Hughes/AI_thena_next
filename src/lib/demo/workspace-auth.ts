import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

export const DEMO_WORKSPACE_COOKIE = "assignment_demo_workspace";

function passcode() {
  return process.env.DEMO_WORKSPACE_PASSCODE?.trim() ?? "";
}

export function isDemoWorkspaceConfigured() {
  return passcode().length >= 12;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function workspaceCookieValue() {
  return createHmac("sha256", passcode())
    .update("assignment-demo-workspace-v1")
    .digest("hex");
}

function equals(a: string, b: string) {
  return timingSafeEqual(digest(a), digest(b));
}

export function matchesDemoWorkspacePasscode(candidate: string) {
  return isDemoWorkspaceConfigured() && equals(candidate, passcode());
}

export function isDemoWorkspaceAuthorized(request: Request) {
  if (!isDemoWorkspaceConfigured()) return false;
  const cookie = request.headers.get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${DEMO_WORKSPACE_COOKIE}=`));
  const value = cookie?.slice(DEMO_WORKSPACE_COOKIE.length + 1) ?? "";
  return Boolean(value) && equals(value, workspaceCookieValue());
}

export function setDemoWorkspaceCookie(response: NextResponse) {
  response.cookies.set(DEMO_WORKSPACE_COOKIE, workspaceCookieValue(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function clearDemoWorkspaceCookie(response: NextResponse) {
  response.cookies.set(DEMO_WORKSPACE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}

export function isDemoWorkspaceSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const url = new URL(request.url);
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}
