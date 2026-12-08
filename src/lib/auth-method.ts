import { createHmac, timingSafeEqual } from "node:crypto";
import type { UserRole } from "./types";

export const studentSessionCookie = "ise-student-session";
export const studentRequestCookie = "ise-student-otp-request";

export function isPasswordRole(role: unknown): role is Exclude<UserRole, "student"> {
  return role === "staff" || role === "approver" || role === "admin";
}

// Call only for an access token returned by, or explicitly verified with, Supabase Auth.
export function verifiedAuthClaims(accessToken: string, userId: string) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
    if (payload.sub !== userId || typeof payload.session_id !== "string" || !payload.session_id ||
        !Array.isArray(payload.amr)) return null;
    return {
      sessionId: payload.session_id as string,
      methods: payload.amr.map((item: { method?: string }) => item?.method) as string[]
    };
  } catch {
    return null;
  }
}

function proof(purpose: string, fields: string[]) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createHmac("sha256", key).update(JSON.stringify(["ise-auth-method", purpose, ...fields])).digest("base64url") : null;
}

function matches(expected: string | null, supplied?: string) {
  if (!expected || !supplied) return false;
  const value = Buffer.from(supplied);
  const reference = Buffer.from(expected);
  return value.length === reference.length && timingSafeEqual(value, reference);
}

export function studentSessionProof(accessToken: string, userId: string) {
  const claims = verifiedAuthClaims(accessToken, userId);
  return claims?.methods.includes("otp") ? proof("student-session", [userId, claims.sessionId]) : null;
}

export function allowsAuthMethod(role: UserRole, accessToken: string, userId: string, studentProof?: string) {
  if (role === "student") return matches(studentSessionProof(accessToken, userId), studentProof);
  return isPasswordRole(role) && Boolean(verifiedAuthClaims(accessToken, userId)?.methods.includes("password"));
}

export function studentRequestProof(email: string, expires: number) {
  const value = proof("student-request", [email, String(expires)]);
  return value && `${expires}.${value}`;
}

export function hasStudentRequestProof(email: string, value?: string) {
  const expires = Number(value?.split(".")[0]);
  return Number.isSafeInteger(expires) && expires > Date.now() && matches(studentRequestProof(email, expires), value);
}

export function authProofCookieOptions(maxAge: number) {
  const site = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_BASE_URL || "http://localhost:3000";
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(site);
  return { httpOnly: true, secure: !loopback || Boolean(process.env.VERCEL), sameSite: "lax" as const, path: "/", maxAge };
}
