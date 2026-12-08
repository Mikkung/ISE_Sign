import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { SupabaseClient, User } from "@supabase/supabase-js";

const requestCookie = "ise-recovery-request";
const sessionCookie = "ise-recovery-session";
const recoverySessionSeconds = 900;
type RecoveryRequest = { email: string; verifier: string | null; expires: number };
type RecoverySession = { userId: string; sessionId: string; expires: number };

export function recoveryOtpSettings() {
  const length = Number(process.env.SUPABASE_AUTH_EMAIL_OTP_LENGTH?.trim() || 6);
  const expiry = Number(process.env.SUPABASE_AUTH_EMAIL_OTP_EXPIRY?.trim() || 3600);
  if (!Number.isInteger(length) || length < 6 || length > 10 ||
      !Number.isInteger(expiry) || expiry < 1 || expiry > 86_400) return null;
  return { length, expiry };
}

export function recoveryConfigured() {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && recoveryOtpSettings());
}

function signature(name: string, body: string) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createHmac("sha256", key).update(`ise:password-recovery:v1:${name}\0`).update(body).digest() : null;
}

async function read<T extends { expires: number }>(name: string): Promise<T | null> {
  const raw = (await cookies()).get(name)?.value;
  if (!raw || raw.length > 2048) return null;
  const [body, tag, extra] = raw.split(".");
  if (!body || !tag || extra !== undefined) return null;
  const expected = signature(name, body);
  const supplied = Buffer.from(tag, "base64url");
  if (!expected || supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const value: T = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return Number.isFinite(value.expires) && Date.now() < value.expires ? value : null;
  } catch {
    return null;
  }
}

async function write(name: string, value: object, maxAge: number) {
  const body = Buffer.from(JSON.stringify({ ...value, expires: Date.now() + maxAge * 1000 })).toString("base64url");
  const tag = signature(name, body);
  if (!tag) return false;
  const site = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_BASE_URL || "http://localhost:3000";
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(site);
  (await cookies()).set(name, `${body}.${tag.toString("base64url")}`, {
    httpOnly: true, secure: !loopback || Boolean(process.env.VERCEL), sameSite: "lax", path: "/", maxAge
  });
  return true;
}

async function verifierDigest() {
  // Supabase SSR stores the PKCE verifier, including its recovery intent, under this SDK key.
  const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!endpoint) return null;
  const name = `sb-${new URL(endpoint).hostname.split(".")[0]}-auth-token-code-verifier`;
  const verifier = (await cookies()).get(name)?.value;
  return verifier ? createHash("sha256").update(verifier).digest("base64url") : null;
}

export async function rememberRecoveryRequest(email: string) {
  const settings = recoveryOtpSettings();
  return settings ? write(requestCookie, { email, verifier: await verifierDigest() }, settings.expiry) : false;
}

export function getRecoveryRequest() {
  return read<RecoveryRequest>(requestCookie);
}

export async function getLegacyRecoveryRequest() {
  const request = await getRecoveryRequest();
  return request?.verifier && request.verifier === await verifierDigest() ? request : null;
}

export async function clearRecoveryState() {
  const store = await cookies();
  store.delete(requestCookie);
  store.delete(sessionCookie);
}

async function verifiedAccount(supabase: SupabaseClient, accessToken: string): Promise<{ user: User; sessionId: string } | null> {
  // Read claims only after GoTrue validates this same access token and session.
  const { data: { user }, error } = await supabase.auth.getUser(accessToken);
  if (!user || error) return null;
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
    return payload.sub === user.id && typeof payload.session_id === "string" && payload.session_id
      ? { user, sessionId: payload.session_id } : null;
  } catch {
    return null;
  }
}

async function eligible(supabase: SupabaseClient, userId: string) {
  const { data: profile, error } = await supabase.from("profiles").select("role, is_active").eq("id", userId).maybeSingle();
  return !error && profile && profile.is_active !== false && ["staff", "approver", "admin"].includes(profile.role);
}

export async function grantRecoverySession(supabase: SupabaseClient, accessToken: string, email: string) {
  const account = await verifiedAccount(supabase, accessToken);
  if (!account || account.user.email?.toLowerCase() !== email || !await eligible(supabase, account.user.id)) return false;
  if (!await write(sessionCookie, { userId: account.user.id, sessionId: account.sessionId }, recoverySessionSeconds)) return false;
  (await cookies()).delete(requestCookie);
  return true;
}

export async function hasRecoverySession(supabase: SupabaseClient) {
  const grant = await read<RecoverySession>(sessionCookie);
  if (!grant) return false;
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session) return false;
  const account = await verifiedAccount(supabase, session.access_token);
  return Boolean(account && account.user.id === grant.userId && account.sessionId === grant.sessionId &&
    await eligible(supabase, account.user.id));
}
