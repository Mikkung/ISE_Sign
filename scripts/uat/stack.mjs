import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { bindLoopback, checkLoopback, network, project } from "./bind-loopback.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workdir = join(root, ".uat", "stack");
const supabaseDir = join(workdir, "supabase");
const api = "http://127.0.0.1:57321";
const origin = "http://127.0.0.1:3070";
const cliFile = join(root, "node_modules/supabase/dist/supabase.js");
const exclude = "realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor";
// Never inherit access tokens, external Supabase settings, Docker contexts, or SMTP.
const allowedEnv = new Set(["path", "home", "userprofile", "systemroot", "windir", "comspec", "pathext", "appdata", "localappdata",
  "temp", "tmp", "tmpdir", "lang", "playwright_browsers_path", "ise_browser_channel", "ise_browser_executable"]);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowedEnv.has(key.toLowerCase())));
Object.assign(env, { DOCKER_CONTEXT: "default", SUPABASE_TELEMETRY_DISABLED: "1", NEXT_TELEMETRY_DISABLED: "1" });

function capture(command, args, options) {
  try {
    return execFileSync(command, args, { cwd: workdir, env, encoding: "utf8", windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024, ...options });
  } catch {
    // CLI status/start can emit credentials; don't echo raw failures.
    throw Error(`Local ${command === process.execPath ? `Supabase ${args[1]}` : command} failed. Check Docker and the .uat stack.`);
  }
}
const cli = (...args) => capture(process.execPath, [cliFile, ...args]);

function prepare() {
  mkdirSync(join(supabaseDir, "migrations"), { recursive: true });
  for (const file of ["config.toml", "otp.html"]) copyFileSync(join(root, "scripts/uat/supabase", file), join(supabaseDir, file));
  copyFileSync(join(root, "supabase/templates/recovery.html"), join(supabaseDir, "recovery.html"));
  for (const file of readdirSync(join(root, "supabase/migrations")).filter((name) => /^\d+_.*\.sql$/.test(name))) {
    copyFileSync(join(root, "supabase/migrations", file), join(supabaseDir, "migrations", file));
  }
}

async function localStatus() {
  await checkLoopback();
  const status = JSON.parse(cli("status", "-o", "json"));
  const loopback = (value, port) => {
    const url = new URL(value);
    assert(["127.0.0.1", "localhost"].includes(url.hostname) && url.port === port, "Not the isolated UAT address");
  };
  loopback(status.API_URL, "57321");
  loopback(status.DB_URL, "57322");
  assert(status.ANON_KEY && status.SERVICE_ROLE_KEY, "Local API keys are unavailable");
  return status;
}

async function loginReady(child) {
  for (let i = 0; i < 90; i++) {
    if (child.iseLaunchFailed || child.exitCode !== null || child.signalCode !== null) throw Error("UAT Next server exited");
    if (child.iseReady) {
      const response = await fetch(`${origin}/login`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
      if (response?.ok) return;
    }
    await delay(500);
  }
  throw Error("UAT Next server did not become ready");
}

async function app(runTest) {
  const config = await localStatus();
  const appEnv = { ...env };
  // Next loads .env files from the app directory. Override every value without
  // passing any of them to the process. Do not edit an existing checkout's file.
  for (const file of readdirSync(root).filter((name) => /^\.env(?:$|\.)/.test(name))) {
    for (const key of Object.keys(parseEnv(readFileSync(join(root, file), "utf8")))) appEnv[key] = "";
  }
  Object.assign(appEnv, { NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: config.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: config.SERVICE_ROLE_KEY, NEXT_PUBLIC_SITE_URL: origin, APP_BASE_URL: origin,
    SMTP_HOST: "", SMTP_USER: "", SMTP_PASSWORD: "", EMAIL_FROM: "", ENABLE_TEST_DATA_TOOLS: "false" });
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack",
    "--hostname", "127.0.0.1", "--port", "3070"], { cwd: root, env: appEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (chunk) => { if (chunk.toString().includes("Ready in")) child.iseReady = true; });
  // Suppress raw framework action/URL logs, which can contain synthetic tokens.
  child.stderr.resume();
  const done = new Promise((resolve) => child.once("close", resolve));
  child.once("error", () => { child.iseLaunchFailed = true; });
  const stop = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") {
      try { execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true }); }
      catch { child.kill(); }
    } else child.kill();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await loginReady(child);
    console.log(`Isolated UAT app: ${origin}/login`);
    if (!runTest) await done;
    else {
      // The browser runs in-process and cannot accidentally use a different
      // running dev server. Its admin client always targets the verified loopback.
      const { runWorkflow } = await import("./browser.mjs");
      await runWorkflow({ api, origin, key: config.SERVICE_ROLE_KEY });
    }
  } finally {
    stop();
    await done;
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

async function main() {
  assert.equal(resolve(process.cwd()), resolve(root), "Run UAT from the repository root");
  switch (process.argv[2]) {
    case "up": {
      const preview = process.argv[3] === "--cloud-preview";
      prepare();
      if (preview) for (const template of ["otp.html", "recovery.html"]) chmodSync(join(supabaseDir, template), 0o644);
      try { capture("docker", ["network", "inspect", network]); }
      catch { capture("docker", ["network", "create", "--driver", "bridge", "--opt", "com.docker.network.bridge.host_binding_ipv4=127.0.0.1", network]); }
      console.log("Starting isolated Supabase (first start may pull Docker images)...");
      try {
        cli("start", "--network-id", network, "-x", exclude, ...(preview ? ["--ignore-health-check"] : []));
        await bindLoopback();
        await localStatus();
        capture("docker", ["exec", "-i", `supabase_db_${project}`, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
          { input: readFileSync(join(root, "scripts/uat/local-fixture-grants.sql")), stdio: ["pipe", "pipe", "pipe"] });
      } catch (error) {
        try { cli("stop"); } catch { console.error(`Could not stop ${project}; inspect its Docker containers before continuing.`); }
        throw error;
      }
      console.log("Local Supabase ready; Mailpit: http://127.0.0.1:57324");
      break;
    }
    case "dev": await app(false); break;
    case "test": await app(true); break;
    case "down": cli("stop"); console.log("Local UAT stack stopped (synthetic volume retained)."); break;
    default: throw Error("Use up, dev, test or down");
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
