import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { checkLoopback } from '../bind-loopback.mjs';

const root = process.cwd();
const preview = new URL(process.env.PREVIEW_ORIGIN);
assert.equal(preview.href, preview.origin + '/', 'Use the owner-only Cloud HTTP Preview origin');
assert(/^https:\/\/[a-f0-9]{32}--3000--preview\.chatgpt\.site$/.test(preview.origin),
  'Use the owner-only Cloud HTTP Preview URL for port 3000');
assert(!readdirSync(root).some(file => /^\.env($|\.)/.test(file) && file !== '.env.example'));
const env = { PATH: process.env.PATH, DOCKER_CONTEXT: 'default', SUPABASE_TELEMETRY_DISABLED: '1', NEXT_TELEMETRY_DISABLED: '1' };
const api = 'http://127.0.0.1:57321';
const args = [root + '/node_modules/supabase/dist/supabase.js', 'status', '-o', 'json'];
try {
  await checkLoopback();
} catch {
  execFileSync(process.execPath, ['scripts/uat/stack.mjs', 'up', '--cloud-preview'], { env, stdio: 'inherit' });
  await checkLoopback();
}
await (await import('./fix-auth.mjs')).configurePreviewAuth();
for (const endpoint of ['/auth/v1/health', '/storage/v1/status']) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(api + endpoint, { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (response?.ok) break;
    assert(attempt < 29, `Synthetic backend is unavailable at ${endpoint}`);
    await delay(1000);
  }
}
const status = JSON.parse(execFileSync(process.execPath, args, { cwd: root + '/.uat/stack', env, stdio: ['ignore', 'pipe', 'pipe'] }));
assert.equal(new URL(status.API_URL).origin.replace('localhost', '127.0.0.1'), api);
assert(status.ANON_KEY && status.SERVICE_ROLE_KEY);
const admin = createClient(api, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const runtime = '.uat/preview';
mkdirSync(runtime, { recursive: true, mode: 0o700 });
const passwordFile = runtime + '/password.txt';
try {
  writeFileSync(passwordFile, 'ISE-preview-Aa1-' + randomBytes(18).toString('hex') + '\n',
    { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const password = readFileSync(passwordFile, 'utf8').trim();
const accounts = [
  ['admin-preview@example.invalid', 'admin', 'Preview Admin'],
  ['approver-preview@example.invalid', 'approver', 'Preview Approver']
];
const list = await admin.auth.admin.listUsers();
if (list.error) throw new Error(list.error.message);
for (const [email, role, display_name] of accounts) {
  const existing = list.data.users.find(user => user.email === email);
  const attributes = { password, email_confirm: true, user_metadata: { display_name } };
  const { data, error } = existing
    ? await admin.auth.admin.updateUserById(existing.id, attributes)
    : await admin.auth.admin.createUser({ ...attributes, email });
  if (error) throw new Error(error.message);
  const profile = await admin.from('profiles').update({ role, is_active: true }).eq('id', data.user.id).select('id').single();
  if (profile.error) throw new Error(profile.error.message);
}

const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', '3070'], {
  stdio: ['ignore', 'ignore', 'ignore'],
  env: { ...env, NODE_OPTIONS: '--require=' + root + '/scripts/uat/preview/local-fetch.cjs',
    NEXT_PUBLIC_SUPABASE_URL: preview.origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY, NEXT_PUBLIC_SITE_URL: preview.origin,
    APP_BASE_URL: preview.origin, ISE_DEV_ORIGINS: preview.hostname, ENABLE_TEST_DATA_TOOLS: 'false' }
});
const relay = spawn(process.execPath, ['scripts/uat/preview/relay.mjs'], { stdio: 'inherit', env: { PREVIEW_ORIGIN: preview.origin } });
const children = [app, relay];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
for (const child of children) {
  child.once('error', () => stop(1));
  child.once('exit', () => stop(1));
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
for (let attempt = 0; !stopping; attempt++) {
  const response = await fetch('http://127.0.0.1:3000/login', { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (response?.ok && response.headers.get('x-ise-preview') === '1') {
    console.log(`Owner-only preview: ${preview.origin}/login`);
    console.log(`Synthetic Admin and Approver password: ${passwordFile}`);
    break;
  }
  if (attempt >= 19) {
    console.error('The Cloud preview did not become ready on port 3000.');
    stop(1);
    break;
  }
  await delay(500);
}
