import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { checkLoopback } from "./uat/bind-loopback.mjs";
import { assertWriteTestAuthorization } from "./runtime-test-safety.mjs";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
assertWriteTestAuthorization();
const baseUrl = process.env.PASSWORD_CHECK_URL ?? "http://127.0.0.1:3001";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
assert(["http://127.0.0.1:57321", "http://localhost:57321"].includes(new URL(url).origin));
assert(["127.0.0.1", "localhost"].includes(new URL(baseUrl).hostname));
await checkLoopback();
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, options);
const { chromium } = existsSync(".uat/tools/node_modules/playwright/package.json")
  ? createRequire(new URL("../.uat/tools/package.json", import.meta.url))("playwright")
  : createRequire(join(tmpdir(), "ise-browser-check", "package.json"))("playwright");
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

  browser = await chromium.launch(browserLaunchOptions());
  const context = await browser.newContext();
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", () => browserErrors.push("pageerror"));
  await context.route("**/*", (route) => new URL(route.request().url()).origin === new URL(baseUrl).origin
    ? route.continue() : route.abort());

  stage = "native recovery email and code";
  await page.goto(`${baseUrl}/forgot-password`);
  await page.locator('[name="email"]').fill(email);
  await page.getByRole("button", { name: "Send recovery code", exact: true }).click();
  await page.locator('[name="token"]').waitFor();
  const mailbox = "http://127.0.0.1:57324/api/v1";
  let token;
  for (let attempt = 0; attempt < 30 && !token; attempt++) {
    const inbox = await fetch(`${mailbox}/messages`).then((response) => response.json());
    const message = inbox.messages.find((entry) => entry.To.some((recipient) => recipient.Address === email));
    if (message) {
      const { HTML } = await fetch(`${mailbox}/message/${message.ID}`).then((response) => response.json());
      assert(!/href=|<img|https?:\/\//i.test(HTML), "Recovery message must be link-free");
      token = HTML.match(/<strong>(\d{6,10})<\/strong>/)?.[1];
    }
    if (!token) await delay(200);
  }
  assert(token, "Recovery code missing from the isolated inbox");
  await page.locator('[name="token"]').fill(token);
  await page.getByRole("button", { name: "Verify recovery code", exact: true }).click();
  stage = "password form";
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
  console.log("Live disposable recovery session, reused-password message, mismatch validation, password update, logout, old-password rejection, and new-password login: passed. Expected 422/400 Auth logs concern only this disposable account. Email delivered only to isolated Mailpit.");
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
