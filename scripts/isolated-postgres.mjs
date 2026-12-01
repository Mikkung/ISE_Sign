/**
 * Disposable PostgreSQL 17, never an existing database. No dotenv or app imports.
 *
 * Install tooling OUTSIDE the repository, in an owned TEMP directory:
 *   npm install --prefix <TEMP-tooling-dir> --no-audit --no-fund \
 *     embedded-postgres@17.12.0-beta.19 pg@8.16.3
 *   node scripts/isolated-postgres.mjs --tooling-root=<TEMP-tooling-dir> --self-test
 * Optional: --runtime=docker (postgres:17), --runtime=auto (Docker then native),
 * --require-through=20 (fail unless every migration 001-020 exists).
 * Native is the default; this never launches Docker Desktop or installs tooling.
 *
 * API: await withIsolatedPostgres(async db => {
 *   const admin = await db.connect();
 *   const alice = await db.connect({ role: 'authenticated', userId: '<uuid>' });
 *   const bob = await db.connect({ role: 'authenticated', userId: '<uuid>' });
 *   // Each connect() is a NEW backend, suitable for real concurrent transactions.
 * }, { toolingRoot: '<TEMP-tooling-dir>', requireThrough: 20 });
 * startIsolatedPostgres() also exists, but its caller MUST finally await close().
 * beforeMigration({ number, name, client, connect, info }) can seed pre-upgrade
 * fixtures on the owned cluster. It cannot replace or skip a migration.
 * Do not process.exit() inside a callback; SIGINT/SIGTERM handlers close the DB.
 *
 * Infrastructure scaffold, NOT substitute public tables or an Auth/Storage API:
 * - auth.users includes trigger-required id/email/raw_user_meta_data and common
 *   fixture columns. auth.uid/role/email support both JWT GUC representations.
 * - anon/authenticated are NOLOGIN, NOBYPASSRLS; service_role BYPASSRLS;
 *   supabase_auth_admin owns auth.users; supabase_storage_admin owns Storage.
 * - storage.buckets/objects have UUIDs, FK, unique keys, RLS and filename helpers.
 *   Bucket public/size/MIME fields support migrations 002 and 006.
 * - Public default API grants model Supabase's pre-provisioned public schema.
 *   ALL public objects, policies, triggers and RPCs come from unchanged migrations.
 * Sources (SQL-only compatibility surface; not all upstream infrastructure):
 * https://github.com/supabase/postgres/blob/develop/migrations/db/init-scripts/00000000000001-auth-schema.sql
 * https://github.com/supabase/storage/blob/master/migrations/tenant/0002-storage-schema.sql
 * Native binaries: https://github.com/leinelissen/embedded-postgres
 * We spawn those binaries ourselves: upstream's Windows subprocesses do not all
 * specify windowsHide, and pg_ctl gives us graceful, data-directory-scoped stop.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsRoot = join(repoRoot, 'supabase', 'migrations');
const apiRoles = ['anon', 'authenticated', 'service_role'];
const allowedOptions = new Set(['toolingRoot', 'runtime', 'requireThrough', 'onEvent', 'beforeMigration']);

const scaffold = `
create role anon nologin noinherit nobypassrls;
create role authenticated nologin noinherit nobypassrls;
create role service_role nologin noinherit bypassrls;
create role supabase_auth_admin nologin noinherit createrole;
create role supabase_storage_admin nologin noinherit createrole;
create schema auth authorization supabase_auth_admin;
create schema storage authorization supabase_storage_admin;
create table auth.users (
  id uuid primary key, instance_id uuid, aud varchar(255), role varchar(255),
  email varchar(255) unique, encrypted_password varchar(255),
  email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz,
  last_sign_in_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb,
  is_super_admin boolean, is_anonymous boolean not null default false,
  created_at timestamptz, updated_at timestamptz, deleted_at timestamptz
);
alter table auth.users owner to supabase_auth_admin;
alter table auth.users enable row level security;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')
$$;
create function auth.email() returns text language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.email', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email'), '')
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant all on auth.users to service_role;
create table storage.buckets (
  id text primary key, name text not null unique, owner uuid,
  public boolean not null default false, file_size_limit bigint,
  allowed_mime_types text[], owner_id text,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id), name text, owner uuid,
  metadata jsonb, user_metadata jsonb, version text, owner_id text,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  last_accessed_at timestamptz default now(), unique (bucket_id, name)
);
alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1)-1]
$$;
create function storage.filename(name text) returns text language sql immutable as $$
  select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]
$$;
create function storage.extension(name text) returns text language sql immutable as $$
  select reverse(split_part(reverse(storage.filename(name)), '.', 1))
$$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role;
grant execute on all functions in schema storage to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

function inside(parent, target) {
  const part = relative(parent, target);
  return part !== '' && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

export function assertLoopbackConfig(config) {
  assert(config && typeof config === 'object' && !Array.isArray(config), 'Explicit local configuration required');
  assert(!('connectionString' in config) && !('url' in config), 'Database URLs are forbidden');
  assert(['127.0.0.1', '::1'].includes(config.host), 'Only numeric loopback hosts are allowed');
  assert(Number.isInteger(config.port) && config.port > 0 && config.port <= 65535, 'Explicit local port required');
  assert(/^ise_isolated_[a-f0-9]{24}$/.test(config.database), 'Only runner-created disposable databases are allowed');
  assert.equal(config.ssl, false, 'Local runner never uses remote TLS settings');
}

function childEnv() {
  // Do not forward database/app credentials or PG/DOCKER overrides to tools.
  const names = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'COMSPEC',
    'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG'];
  return Object.fromEntries(names.filter(name => process.env[name]).map(name => [name, process.env[name]]));
}

async function command(executable, args, { cwd, timeout = 30000 } = {}) {
  return await new Promise((resolveCommand, reject) => {
    const child = spawn(executable, args, { cwd, env: childEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const capture = chunk => { output = (output + chunk.toString()).slice(-32768); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) resolveCommand(output.trim());
      else reject(new Error(`${basename(executable)} ${args[0]} failed${timedOut ? ' (timeout)' : ` (${code})`}: ${output.trim()}`));
    });
  });
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  return port;
}

async function loadTooling(toolingRoot, runtime) {
  assert(toolingRoot, 'Supply toolingRoot or --tooling-root=<TEMP-tooling-dir>; no automatic installs');
  const root = await realpath(resolve(toolingRoot));
  const temp = await realpath(tmpdir());
  assert(inside(temp, root) && !inside(repoRoot, root), 'Tooling must be in TEMP outside the repository');
  const require = createRequire(join(root, 'package.json'));
  assert(inside(root, await realpath(require.resolve('pg'))), 'pg must belong to the TEMP tooling directory');
  const { Client } = require('pg');
  if (runtime === 'docker') return { Client };
  const embeddedEntry = require.resolve('embedded-postgres');
  const embeddedRequire = createRequire(embeddedEntry);
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const binaries = await import(pathToFileURL(embeddedRequire.resolve(`@embedded-postgres/${platform}-${process.arch}`)).href);
  for (const name of ['postgres', 'initdb', 'pg_ctl']) {
    assert(inside(root, await realpath(binaries[name])), 'Native binaries must belong to the TEMP tooling directory');
  }
  const version = await command(binaries.postgres, ['--version']);
  assert(/PostgreSQL\) 17\./.test(version), `PostgreSQL 17 required, got ${version}`);
  return { Client, binaries };
}

/** No externally supplied hosts, ports, passwords, database names or URLs. */
export async function startIsolatedPostgres(options = {}) {
  for (const key of Object.keys(options)) assert(allowedOptions.has(key), `Unsupported option ${key}; existing database targets are forbidden`);
  const runtime = options.runtime ?? 'native';
  assert(['native', 'docker', 'auto'].includes(runtime), 'runtime must be native, docker or auto');
  const requireThrough = options.requireThrough ?? 17;
  assert(Number.isInteger(requireThrough) && requireThrough >= 17, 'requireThrough must be at least 17');
  assert(options.beforeMigration === undefined || typeof options.beforeMigration === 'function', 'beforeMigration must be a function');
  const { Client, binaries } = await loadTooling(options.toolingRoot ?? process.env.ISE_ISOLATED_PG_TOOLING_ROOT, runtime);
  const temp = await realpath(tmpdir());
  assert(!inside(repoRoot, temp) && temp !== repoRoot, 'TEMP must be outside the repository');
  const root = await mkdtemp(join(temp, 'ise-isolated-pg-'));
  const token = randomBytes(12).toString('hex');
  const database = `ise_isolated_${token}`;
  const password = randomBytes(32).toString('hex');
  const actorPassword = randomBytes(32).toString('hex');
  const data = join(root, 'data');
  const clients = new Set();
  const migrations = [];
  const info = { runnerPid: process.pid, runtime, tempRoot: root, database, host: '127.0.0.1', port: await freePort() };
  const marker = join(root, 'ownership.json');
  await writeFile(marker, JSON.stringify({ token, root, runnerPid: process.pid }), { flag: 'wx', mode: 0o600 });
  const emit = (event, detail = {}) => {
    const entry = { event, ...info, ...detail };
    console.log(JSON.stringify(entry));
    options.onEvent?.(entry);
  };
  let native;
  let nativeError;
  let nativeLog = '';
  let dockerOwned = false;
  let closing;
  let stopping = false;
  let initializing = true;
  let interrupted = false;
  let signalHandler;
  const dockerHost = process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
  const dockerArgs = ['--config', join(root, 'docker-config'), '--host', dockerHost];
  const dockerName = `ise-isolated-pg-${token}`;

  async function checkOwnership(target = root) {
    assert(target === root || inside(root, target), 'Cleanup target escaped owned directory');
    assert(!(await lstat(root)).isSymbolicLink(), 'Owned root must not be replaced with a symlink');
    const actualRoot = await realpath(root);
    assert.equal(actualRoot, root, 'Owned TEMP directory changed');
    assert(inside(temp, actualRoot) && !inside(repoRoot, actualRoot), 'Cleanup must stay in TEMP outside the repository');
    const saved = JSON.parse(await readFile(marker, 'utf8'));
    assert(saved.token === token && saved.root === root, 'Ownership marker mismatch');
    if (target !== root) assert(inside(root, await realpath(target)), 'Resolved cleanup target escaped owned directory');
  }

  async function connect({ role = 'postgres', userId = null, claims = {} } = {}) {
    assert(!stopping, 'Runner is closing');
    assert(role === 'postgres' || apiRoles.includes(role) || role === 'supabase_auth_admin', 'Unsupported test role');
    assert(userId === null || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(userId), 'userId must be a UUID');
    assert(claims && typeof claims === 'object' && !Array.isArray(claims), 'claims must be an object');
    const privileged = role === 'postgres' || role === 'supabase_auth_admin';
    const config = {
      host: info.host, port: info.port, database, user: privileged ? 'postgres' : 'authenticator',
      password: privileged ? password : actorPassword, ssl: false,
      application_name: `ise-isolated-${token}`, connectionTimeoutMillis: 2000,
      statement_timeout: 15000, lock_timeout: 10000, idle_in_transaction_session_timeout: 20000,
      options: '-c search_path=public',
    };
    assertLoopbackConfig(config);
    const client = new Client(config);
    clients.add(client);
    client.on('error', () => {}); // An idle disconnect is surfaced by the next query.
    client.once('end', () => clients.delete(client));
    try {
      await client.connect();
      const actual = (await client.query(`select current_database() as name, host(inet_server_addr()) as host`)).rows[0];
      assert.equal(actual.name, database);
      // Container servers see their bridge address, but the published client target is loopback only.
      if (info.runtime === 'native') assert(['127.0.0.1', '::1'].includes(actual.host), 'Server is not loopback');
      if (role !== 'postgres') await client.query(`set role ${role}`);
      const jwt = { ...claims, sub: userId ?? '', role: role === 'postgres' ? '' : role };
      await client.query(`select set_config('request.jwt.claim.sub', $1, false),
        set_config('request.jwt.claim.role', $2, false),
        set_config('request.jwt.claim.email', $3, false),
        set_config('request.jwt.claims', $4, false)`, [jwt.sub, jwt.role, jwt.email ?? '', JSON.stringify(jwt)]);
      return client;
    } catch (error) {
      await client.end().catch(() => {});
      clients.delete(client);
      throw error;
    }
  }

  async function close() {
    if (closing) return await closing;
    stopping = true;
    closing = (async () => {
      const clientResults = await Promise.allSettled([...clients].map(client => client.end()));
      await checkOwnership();
      if (native && native.exitCode === null && native.signalCode === null) {
        await checkOwnership(data);
        const postmaster = (await readFile(join(data, 'postmaster.pid'), 'utf8')).split(/\r?\n/);
        assert.equal(Number(postmaster[0]), native.pid, 'Refusing to stop a different PostgreSQL PID');
        assert.equal(resolve(postmaster[1]), resolve(data), 'Postmaster data directory mismatch');
        await command(binaries.pg_ctl, ['-D', data, '-m', 'fast', '-w', '-t', '20', 'stop'], { cwd: root });
        if (native.exitCode === null && native.signalCode === null) {
          await Promise.race([once(native, 'exit'), delay(5000).then(() => { throw new Error('Owned PostgreSQL did not exit; retaining TEMP files'); })]);
        }
      }
      if (dockerOwned) {
        const inspected = JSON.parse(await command('docker', [...dockerArgs, 'inspect', dockerName]));
        assert.equal(inspected[0].Id, info.containerId, 'Refusing to stop a replaced container');
        assert.equal(inspected[0].Config.Labels['ise.isolated.owner'], token, 'Container ownership mismatch');
        await command('docker', [...dockerArgs, 'stop', '--time', '20', info.containerId]);
        await command('docker', [...dockerArgs, 'rm', '--volumes', info.containerId]);
        dockerOwned = false;
      }
      await checkOwnership();
      await rm(root, { recursive: true, force: false, maxRetries: 5, retryDelay: 200 });
      process.removeListener('SIGINT', signalHandler);
      process.removeListener('SIGTERM', signalHandler);
      emit('stopped', { removedTempRoot: true });
      const clientFailures = clientResults.filter(result => result.status === 'rejected');
      if (clientFailures.length) throw new AggregateError(clientFailures.map(result => result.reason), 'Client disconnect failed; server and TEMP directory were cleaned up');
    })();
    return await closing;
  }

  signalHandler = () => {
    interrupted = true;
    // An in-flight initdb must finish before its data directory can be removed.
    if (initializing) return;
    close().then(() => { process.exitCode = 130; }, error => {
      console.error(`Cleanup failed; owned resources retained: ${root}: ${error.message}`);
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', signalHandler);
  process.once('SIGTERM', signalHandler);

  try {
    let useDocker = runtime === 'docker';
    await mkdir(join(root, 'docker-config'));
    if (runtime !== 'native') {
      try {
        await command('docker', [...dockerArgs, 'info', '--format', '{{.ServerVersion}}'], { timeout: 10000 });
        useDocker = true;
      } catch (error) {
        if (runtime === 'docker') throw error;
        emit('docker-unavailable', { detail: error.message });
      }
    }
    if (useDocker) {
      info.runtime = 'docker';
      // Create first, retain ownership even if start fails; no volumes or host mounts.
      info.containerId = await command('docker', [...dockerArgs, 'create', '--name', dockerName,
        '--label', `ise.isolated.owner=${token}`, '--publish', `127.0.0.1:${info.port}:5432`,
        '--env', 'POSTGRES_USER=postgres', '--env', `POSTGRES_PASSWORD=${password}`,
        '--env', 'POSTGRES_DB=postgres', 'postgres:17'], { timeout: 180000 });
      dockerOwned = true;
      await command('docker', [...dockerArgs, 'start', info.containerId]);
      emit('started');
    } else {
      info.runtime = 'native';
      const passwordFile = join(root, 'initdb-password');
      await writeFile(passwordFile, `${password}\n`, { flag: 'wx', mode: 0o600 });
      try {
        await command(binaries.initdb, ['-D', data, '-U', 'postgres', '--auth=scram-sha-256',
          `--pwfile=${passwordFile}`, '--encoding=UTF8', '--locale=C'], { cwd: root, timeout: 60000 });
      } finally {
        await checkOwnership(passwordFile);
        await rm(passwordFile);
      }
      native = spawn(binaries.postgres, ['-D', data, '-h', '127.0.0.1', '-p', String(info.port),
        '-c', 'unix_socket_directories=', '-c', 'max_connections=30'],
      { cwd: root, env: childEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      native.on('error', error => { nativeError = error; });
      const capture = chunk => { nativeLog = (nativeLog + chunk.toString()).slice(-32768); };
      native.stdout.on('data', capture);
      native.stderr.on('data', capture);
      info.postgresPid = native.pid;
      emit('started');
    }

    // This bootstrap connection is also fully explicit; PG* environment is ignored.
    let bootstrap;
    let lastError;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (nativeError || (native && native.exitCode !== null)) throw nativeError ?? new Error(`PostgreSQL exited: ${nativeLog}`);
      const client = new Client({ host: info.host, port: info.port, database: 'postgres',
        user: 'postgres', password, ssl: false, connectionTimeoutMillis: 1000,
        options: '-c search_path=public', application_name: `ise-bootstrap-${token}` });
      try {
        await client.connect();
        bootstrap = client;
        break;
      } catch (error) {
        lastError = error;
        await client.end().catch(() => {});
        await delay(200);
      }
    }
    assert(bootstrap, `Owned PostgreSQL did not become ready: ${lastError?.message}; ${nativeLog}`);
    try {
      const version = (await bootstrap.query('show server_version_num')).rows[0].server_version_num;
      assert(Number(version) >= 170000 && Number(version) < 180000, 'PostgreSQL 17 required');
      await bootstrap.query(`create database ${database}`);
    } finally { await bootstrap.end(); }
    const admin = await connect();
    try {
      await admin.query(scaffold);
      await admin.query(`create role authenticator login noinherit password '${actorPassword}';
        grant anon, authenticated, service_role to authenticator`);
      const files = (await readdir(migrationsRoot)).filter(name => /^\d{3}_.+\.sql$/.test(name)).sort();
      assert(files.length >= requireThrough, `Need migrations 001-${String(requireThrough).padStart(3, '0')}; found ${files.length}`);
      for (const [index, name] of files.entries()) {
        assert.equal(Number(name.slice(0, 3)), index + 1, `Duplicate or missing migration before ${name}`);
      }
      for (const name of files) {
        assert(!interrupted, 'Interrupted during startup');
        await options.beforeMigration?.({ number: Number(name.slice(0, 3)), name, client: admin, connect, info: Object.freeze({ ...info }) });
        const bytes = await readFile(join(migrationsRoot, name));
        // No replacement, preprocessing, public bootstrap tables or selective replay.
        try { await admin.query(bytes.toString('utf8')); }
        catch (error) { throw new Error(`Unmodified migration ${name} failed: ${error.message}`, { cause: error }); }
        const migration = { name, sha256: createHash('sha256').update(bytes).digest('hex') };
        migrations.push(migration);
        emit('migration-applied', migration);
      }
    } finally { await admin.end(); }
    assert(!interrupted, 'Interrupted during startup');
    initializing = false;
    emit('ready', { migrationCount: migrations.length });
    return { info: Object.freeze({ ...info }), migrations: Object.freeze(migrations), connect, close };
  } catch (error) {
    try { await close(); }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], `Runner failed; cleanup also failed. Inspect owned resources at ${root}`); }
    throw error;
  }
}

export async function withIsolatedPostgres(callback, options = {}) {
  assert.equal(typeof callback, 'function', 'A test callback is required');
  const db = await startIsolatedPostgres(options);
  try { return await callback(db); }
  finally { await db.close(); }
}

/** Infrastructure smoke checks only. Intake business scenarios belong to main. */
export async function verifyIsolatedPostgres(db) {
  const admin = await db.connect();
  const userId = randomUUID();
  const otherId = randomUUID();
  let checks = 0;
  const equal = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
  try {
    for (const host of ['db.example.com', 'localhost', '0.0.0.0', '127.0.0.1.example.com']) {
      assert.throws(() => assertLoopbackConfig({ ...db.info, host, ssl: false }));
      checks++;
    }
    assert.throws(() => assertLoopbackConfig({ ...db.info, ssl: false, connectionString: 'postgres://127.0.0.1/production' }));
    checks++;
    const roles = (await admin.query(`select rolname, rolsuper, rolbypassrls from pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'supabase_auth_admin') order by rolname`)).rows;
    equal(roles.map(row => [row.rolname, row.rolsuper, row.rolbypassrls]), [
      ['anon', false, false], ['authenticated', false, false],
      ['service_role', false, true], ['supabase_auth_admin', false, false],
    ]);
    await admin.query(`insert into auth.users (id, email, raw_user_meta_data, created_at)
      values ($1, $2, '{"display_name":"Isolated fixture"}', now())`, [userId, `isolated-${userId}@example.invalid`]);
    equal((await admin.query('select role, display_name from public.profiles where id = $1', [userId])).rows,
      [{ role: 'student', display_name: 'Isolated fixture' }]);
    equal((await admin.query(`select id from storage.buckets order by id`)).rows.map(row => row.id),
      ['project-documents', 'user-signatures']);
    equal((await admin.query(`select storage.foldername('a/b.pdf') as folder,
      storage.filename('a/b.pdf') as file, storage.extension('a/b.pdf') as ext`)).rows[0],
    { folder: ['a'], file: 'b.pdf', ext: 'pdf' });
    await admin.query(`create schema isolated_harness;
      grant usage on schema isolated_harness to anon, authenticated, service_role;
      create table isolated_harness.rows (id int primary key, owner_id uuid not null, value int not null default 0);
      alter table isolated_harness.rows enable row level security;
      grant select, update on isolated_harness.rows to anon, authenticated, service_role;
      create policy owner_only on isolated_harness.rows to authenticated
        using (owner_id = auth.uid()) with check (owner_id = auth.uid())`);
    await admin.query('insert into isolated_harness.rows values (1, $1, 0), (2, $2, 0)', [userId, otherId]);
    const a = await db.connect({ role: 'authenticated', userId });
    const b = await db.connect({ role: 'authenticated', userId });
    const other = await db.connect({ role: 'authenticated', userId: otherId });
    const anon = await db.connect({ role: 'anon' });
    const service = await db.connect({ role: 'service_role' });
    const authAdmin = await db.connect({ role: 'supabase_auth_admin' });
    try {
      equal((await a.query('select auth.uid() as id, auth.role() as role, current_user as db_role')).rows[0],
        { id: userId, role: 'authenticated', db_role: 'authenticated' });
      equal((await anon.query('select auth.uid() as id, auth.role() as role')).rows[0], { id: null, role: 'anon' });
      equal((await a.query('select id from isolated_harness.rows order by id')).rows, [{ id: 1 }]);
      equal((await other.query('select id from isolated_harness.rows order by id')).rows, [{ id: 2 }]);
      equal((await anon.query('select id from isolated_harness.rows')).rows, []);
      equal((await service.query('select id from isolated_harness.rows order by id')).rows, [{ id: 1 }, { id: 2 }]);
      equal((await authAdmin.query('select id from auth.users where id = $1', [userId])).rows, [{ id: userId }]);
      await assert.rejects(() => a.query('set role postgres'), error => error.code === '42501');
      checks++;
      await a.query('reset role');
      equal((await a.query('select current_user as role')).rows[0].role, 'authenticator');
      await a.query('set role authenticated');
      // Exercise modern PostgREST claims, not only legacy individual GUCs.
      await other.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)`);
      equal((await other.query('select auth.uid() as id, auth.role() as role')).rows[0], { id: otherId, role: 'authenticated' });
      const pidA = (await a.query('select pg_backend_pid() as pid')).rows[0].pid;
      const pidB = (await b.query('select pg_backend_pid() as pid')).rows[0].pid;
      assert.notEqual(pidA, pidB); checks++;
      await a.query('begin');
      await b.query('begin');
      try {
        await a.query('update isolated_harness.rows set value = value + 1 where id = 1');
        const pending = b.query('update isolated_harness.rows set value = value + 1 where id = 1 returning value');
        // Observe a real database lock wait, not a timing-only concurrency assertion.
        pending.catch(() => {});
        let blocked = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          blocked = (await admin.query('select $1::int = any(pg_blocking_pids($2::int)) as blocked', [pidA, pidB])).rows[0].blocked;
          if (blocked) break;
          await delay(20);
        }
        assert(blocked, 'Second independent backend must block on the first transaction'); checks++;
        await a.query('commit');
        equal((await pending).rows[0].value, 2);
        await b.query('commit');
        equal((await admin.query('select value from isolated_harness.rows where id = 1')).rows[0].value, 2);
        console.log(JSON.stringify({ event: 'concurrency-verified', backendPids: [pidA, pidB], lockWaitObserved: true }));
      } finally {
        await a.query('rollback');
        await b.query('rollback');
      }
    } finally {
      await Promise.all([a, b, other, anon, service, authAdmin].map(client => client.end()));
    }
    console.log(JSON.stringify({ event: 'self-test-passed', checks, migrationCount: db.migrations.length }));
    return { checks, migrationCount: db.migrations.length };
  } finally { await admin.end(); }
}

async function main() {
  const options = {};
  let selfTest = false;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--self-test') selfTest = true;
    else if (arg.startsWith('--tooling-root=')) options.toolingRoot = arg.slice('--tooling-root='.length);
    else if (arg.startsWith('--runtime=')) options.runtime = arg.slice('--runtime='.length);
    else if (arg.startsWith('--require-through=')) options.requireThrough = Number(arg.slice('--require-through='.length));
    else throw new Error(`Unknown argument ${arg}; database URLs are never accepted`);
  }
  await withIsolatedPostgres(async db => {
    if (selfTest) await verifyIsolatedPostgres(db);
  }, options);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
