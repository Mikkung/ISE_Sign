import { existsSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anon || !key) throw new Error("Supabase read-only inspection requires local server credentials.");
const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const headers = { apikey: key, Authorization: `Bearer ${key}` };
async function get(path, authHeaders = headers) {
  const response = await fetch(`${url}${path}`, { headers: authHeaders, signal: AbortSignal.timeout(20000) });
  return { status: response.status, body: await response.json() };
}
const report = { checkedAt: new Date().toISOString(), readOnly: true };
try {
  const health = await get("/auth/v1/health", { apikey: anon });
  report.auth = { status: health.status, version: health.body.version };
  const settings = await get("/auth/v1/settings", { apikey: anon });
  report.publicAuthSettings = {
    status: settings.status, emailEnabled: settings.body.external?.email,
    providerType: "Not exposed by the public Auth settings API; requires Management access or Dashboard."
  };
  const schema = await get("/rest/v1/");
  report.schemaStatus = schema.status;
  const expectedColumns = {
    projects: ["requester_id", "advisor_id", "opening_deadline", "closure_deadline", "travel_requirement"],
    project_document_versions: ["sha256_hash", "active"],
    workflow_steps: ["step_order", "assignee_role"],
    project_closures: ["project_id", "summary_document_version_id"]
  };
  report.columns = Object.fromEntries(Object.entries(expectedColumns).map(([table, columns]) => [
    table, Object.fromEntries(columns.map((column) => [column, Object.hasOwn(schema.body.definitions?.[table]?.properties ?? {}, column)]))
  ]));
  report.rpcPaths = Object.fromEntries([
    "save_student_project_workflow", "cancel_project", "admin_delete_test_projects", "close_project",
    "project_opening_deadline", "project_closure_deadline", "can_manage_project_deadlines"
  ].map((name) => [name, Object.hasOwn(schema.body.paths ?? {}, `/rpc/${name}`)]));
  report.proposedIntakeSchema = {
    projectColumns: Object.fromEntries(["intake_model", "initial_review_status", "case_claimed_at", "workflow_activated_at"]
      .map((column) => [column, Object.hasOwn(schema.body.definitions?.projects?.properties ?? {}, column)])),
    rpcPaths: Object.fromEntries(["intake_project_transition", "save_intake_workflow", "activate_intake_workflow",
      "reserve_project_upload", "claim_project_upload", "complete_project_upload", "register_project_document_version"]
      .map((name) => [name, Object.hasOwn(schema.body.paths ?? {}, `/rpc/${name}`)]))
  };
  const bucket = await client.storage.getBucket("project-documents");
  report.documentsBucket = {
    exists: Boolean(bucket.data), private: bucket.data ? bucket.data.public === false : null,
    fileSizeLimit: bucket.data?.file_size_limit, errorCode: bucket.error?.code ?? null
  };
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_BASE_URL;
  const site = configuredSite ? new URL(configuredSite) : null;
  report.localConfiguration = {
    canonicalSiteConfigured: Boolean(site),
    canonicalSiteIsLoopback: site ? ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname) : null,
    canonicalSiteMatchesPort3001: site ? site.port === "3001" : null,
    applicationNotificationSmtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD),
    authSmtpConfigurationKnown: false
  };
  const email = process.argv.find((value) => value.startsWith("--email="))?.slice(8).trim().toLowerCase();
  if (email) {
    const profile = await client.from("profiles").select("id, role, is_active").eq("email", email).maybeSingle();
    const account = profile.data ? await client.auth.admin.getUserById(profile.data.id) : null;
    report.recovery = {
      profileFound: Boolean(profile.data), role: profile.data?.role, active: profile.data?.is_active,
      authUserFound: Boolean(account?.data.user), requestedAt: account?.data.user?.recovery_sent_at,
      profileErrorCode: profile.error?.code ?? null, authErrorCode: account?.error?.code ?? null,
      deliveryConfirmed: false
    };
  }
  report.managementInspection = "Migration history, deployed function bodies, RLS definitions, SMTP and delivery logs are not exposed by these APIs.";
} catch (error) {
  report.error = { name: error.name, causeCode: error.cause?.code };
  process.exitCode = 1;
}
const output = JSON.stringify(report, null, 2);
const destination = process.argv.find((value) => value.startsWith("--output="))?.slice(9);
if (destination) writeFileSync(destination, `${output}\n`);
console.log(output);
