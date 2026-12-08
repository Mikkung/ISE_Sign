import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

const { chromium } = existsSync(".uat/tools/node_modules/playwright/package.json")
  ? createRequire(new URL("../.uat/tools/package.json", import.meta.url))("playwright")
  : createRequire(join(tmpdir(), "ise-browser-check", "package.json"))("playwright");
const baseUrl = process.env.PASSWORD_CHECK_URL ?? "http://127.0.0.1:3001";
const browser = await chromium.launch(browserLaunchOptions());
try {
  const page = await browser.newPage();
  let postCount = 0;
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  // Intercept every recovery POST: this test must never send email.
  await page.route((url) => url.origin === new URL(baseUrl).origin && url.pathname === "/forgot-password", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    postCount++;
    await hold;
    await route.fulfill({ status: 200, contentType: "text/x-component", body: `0:${JSON.stringify({ a: "$undefined" })}\n` });
  });
  await page.goto(`${baseUrl}/forgot-password`);
  await page.locator('[name="email"]').fill("ui-check@example.invalid");
  await page.getByRole("button", { name: "Send recovery code", exact: true }).click();
  const pending = page.getByRole("button", { name: "Requesting recovery code…", exact: true });
  await pending.waitFor();
  assert.equal(await pending.isDisabled(), true);
  await page.locator('[name="email"]').press("Enter");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(postCount, 1);
  release();
  await page.getByRole("button", { name: "Send recovery code", exact: true }).waitFor();

  for (const error of ["unavailable", "rate_limited", "invalid_email", "unknown", "__proto__"]) {
    await page.goto(`${baseUrl}/forgot-password?resetError=${error}`);
    await page.locator('p[role="alert"]').waitFor();
    assert.equal(await page.getByText("If an eligible account exists", { exact: false }).count(), 0);
  }
  await page.goto(`${baseUrl}/forgot-password?resetSent=1`);
  await page.getByText("If an eligible account exists", { exact: false }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  console.log("Recovery UI pending state, duplicate prevention, error/success states, and mobile layout: passed. All email POSTs intercepted.");
} catch (error) {
  console.error("Recovery UI verification failed", { message: error.message });
  process.exitCode = 1;
} finally {
  await browser.close();
}
