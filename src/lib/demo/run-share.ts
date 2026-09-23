import { createHmac, timingSafeEqual } from "node:crypto";

function shareSecret() {
  return (process.env.DEMO_SHARE_SECRET || process.env.DEMO_WORKSPACE_PASSCODE || "").trim();
}

function signature(studentSessionId: string) {
  const secret = shareSecret();
  if (secret.length < 12) return "";
  return createHmac("sha256", secret)
    .update(`assignment-demo-read-only-share-v1:${studentSessionId}`)
    .digest("base64url");
}

export function createDemoRunShareToken(studentSessionId: string) {
  const signed = signature(studentSessionId);
  if (!signed) throw new Error("Demo sharing is not configured.");
  return `${studentSessionId}.${signed}`;
}

export function readDemoRunShareToken(token: string | null | undefined) {
  if (!token) return null;
  const separator = token.lastIndexOf(".");
  if (separator < 1) return null;
  const studentSessionId = token.slice(0, separator);
  const supplied = token.slice(separator + 1);
  const expected = signature(studentSessionId);
  if (!expected || supplied.length !== expected.length) return null;
  try {
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
      ? studentSessionId
      : null;
  } catch {
    return null;
  }
}

export function matchesDemoRunShareToken(token: string | null | undefined, studentSessionId: string) {
  return readDemoRunShareToken(token) === studentSessionId;
}
