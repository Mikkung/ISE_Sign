import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { assertWriteTestAuthorization } from "./runtime-test-safety.mjs";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

process.loadEnvFile(".env.local");
assertWriteTestAuthorization();
const baseUrl = process.env.PASSWORD_CHECK_URL ?? "http://127.0.0.1:3001";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, options);
const cookies = new Map();
const recovery = createServerClient(url, key, {
  cookies: {
    getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
    setAll: (values) => values.forEach(({ name, value }) => cookies.set(name, value))
  }
});
const { chromium } = createRequire(join(tmpdir(), "ise-browser-check", "package.json"))("playwright");
let userId;
let browser;
let stage = "setup";
const checked = ({ data, error }) => {
  if (error) throw error;
  return data;
};

try {
  const email = `ise-recovery-check-${randomUUID()}@example.invalid`;
  const oldPassword = `${randomUUID()}-aA1!`;
  const newPassword = `${randomUUID()}-aA1!`;
  userId = checked(await admin.auth.admin.createUser({
    email, password: oldPassword, email_confirm: true,
    user_metadata: { display_name: "Temporary password recovery check" }
  })).user.id;
  checked(await admin.from("profiles").update({ role: "staff", is_active: true }).eq("id", userId));

  stage = "temporary recovery session";
  // Generate and consume only a disposable account's recovery token; no email is sent.
  const link = checked(await admin.auth.admin.generateLink({ type: "recovery", email }));
  const recovered = checked(await recovery.auth.verifyOtp({ type: "recovery", token_hash: link.properties.hashed_token }));
  assert.equal(recovered.user.id, userId);
  assert.ok(recovered.session);

  browser = await chromium.launch(browserLaunchOptions());
  const context = await browser.newContext();
  await context.addCookies(Array.from(cookies, ([name, value]) => ({ name, value, url: baseUrl })));
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", () => browserErrors.push("pageerror"));
  await page.route("**/forgot-password", (route) => route.request().method() === "POST" ? route.abort() : route.continue());

  stage = "password form";
  await page.goto(`${baseUrl}/update-password`);
  await page.getByRole("heading", { name: "Set a new password", exact: true }).waitFor();
  await page.locator('[name="password"]').fill(oldPassword);
  await page.locator('[name="confirmPassword"]').fill(oldPassword);
  await page.getByRole("button", { name: "Update Password", exact: true }).click();
  await page.getByText("Choose a new password that is different from your current password.", { exact: true }).waitFor();
  await page.locator('[name="password"]').fill(newPassword);
  await page.locator('[name="confirmPassword"]').fill(`${newPassword}mismatch`);
  await page.getByRole("button", { name: "Update Password", exact: true }).click();
  await page.getByText("Passwords do not match.", { exact: true }).waitFor();

  stage = "password update server action";
  await page.locator('[name="password"]').fill(newPassword);
  await page.locator('[name="confirmPassword"]').fill(newPassword);
  await page.getByRole("button", { name: "Update Password", exact: true }).click();
  await page.waitForURL((value) => value.pathname === "/login" && value.searchParams.get("passwordUpdated") === "1");
  await page.goto(`${baseUrl}/projects`);
  await page.waitForURL((value) => value.pathname === "/login");

  stage = "verify changed credential";
  const fresh = createClient(url, key, options);
  assert.ok((await fresh.auth.signInWithPassword({ email, password: oldPassword })).error);
  checked(await fresh.auth.signInWithPassword({ email, password: newPassword }));
  checked(await fresh.auth.signOut());
  assert.equal(browserErrors.length, 0);
  console.log("Live disposable recovery session, reused-password message, mismatch validation, password update, logout, old-password rejection, and new-password login: passed. Expected 422/400 Auth logs concern only this disposable account. No email sent.");
} catch (error) {
  console.error("Password recovery runtime verification failed", { stage, code: error.code, name: error.name });
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (userId) {
    const result = await admin.auth.admin.deleteUser(userId);
    if (result.error) {
      console.error("Temporary recovery account cleanup failed", { code: result.error.code });
      process.exitCode = 1;
    } else {
      const profile = checked(await admin.from("profiles").select("id").eq("id", userId).maybeSingle());
      assert.equal(profile, null);
      console.log("Temporary recovery account and profile removed.");
    }
  }
}
