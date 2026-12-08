import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmailProvider, getSmtpConfigurationStatus, smtpFailureDiagnostic } from "./email";
import { GET, POST } from "../app/api/reminders/run/route";

const smtp = vi.hoisted(() => ({ sendMail: vi.fn(), createTransport: vi.fn(), adminClient: vi.fn() }));
vi.mock("nodemailer", () => ({ ...smtp, default: smtp }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: smtp.adminClient
}));

const message = { to: "recipient@example.invalid", subject: "Test", html: "<p>Test</p>", text: "Test" };

beforeEach(() => {
  vi.clearAllMocks();
  smtp.adminClient.mockImplementation(() => { throw new Error("Unexpected database access"); });
  smtp.createTransport.mockReturnValue({ sendMail: smtp.sendMail });
  smtp.sendMail.mockResolvedValue({});
  vi.stubEnv("SMTP_HOST", "smtp.gmail.com");
  vi.stubEnv("SMTP_PORT", "587");
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_USER", "sender@example.invalid");
  vi.stubEnv("SMTP_PASSWORD", "synthetic-credential");
  vi.stubEnv("EMAIL_FROM", "ISE <sender@example.invalid>");
  vi.stubEnv("SCHEDULER_SECRET", "synthetic-scheduler-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("application SMTP options", () => {
  it.each([
    ["465", "true", true, false, "implicit_tls"],
    ["465", undefined, true, false, "implicit_tls"],
    ["587", "false", false, true, "starttls_required"]
  ] as const)("validates Gmail port %s and sets bounded Nodemailer timeouts", async (port, flag, secure, requireTLS, tlsMode) => {
    vi.stubEnv("SMTP_PORT", port);
    vi.stubEnv("SMTP_SECURE", flag);
    expect(getSmtpConfigurationStatus()).toEqual({ status: "configured", gmail: true, port: Number(port), tlsMode });
    await expect(createEmailProvider().send(message)).resolves.toEqual({ sent: true, provider: "smtp" });
    expect(smtp.createTransport).toHaveBeenCalledExactlyOnceWith({
      host: "smtp.gmail.com", port: Number(port), secure, requireTLS,
      dnsTimeout: 5000, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
      auth: { user: "sender@example.invalid", pass: "synthetic-credential" }
    });
    expect(smtp.sendMail).toHaveBeenCalledExactlyOnceWith({ from: "ISE <sender@example.invalid>", ...message });
  });

  it.each([
    ["SMTP_SECURE", "true", "tls_port_mismatch"],
    ["SMTP_PORT", "465", "tls_port_mismatch"],
    ["SMTP_PORT", "0", "invalid_port"],
    ["SMTP_PORT", "25", "unsupported_gmail_port"],
    ["SMTP_SECURE", "yes", "invalid_secure_flag"],
    ["EMAIL_FROM", "", "missing_fields"]
  ] as const)("skips sending on invalid %s=%s", async (key, value, reason) => {
    vi.stubEnv(key, value);
    expect(getSmtpConfigurationStatus()).toEqual({ status: "invalid", reason });
    await expect(createEmailProvider().send(message)).resolves.toMatchObject({ sent: false });
    expect(smtp.createTransport).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("Application SMTP configuration invalid", { reason });
  });

  it("supports intentionally disabled application mail", async () => {
    for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM"]) vi.stubEnv(name, "");
    expect(getSmtpConfigurationStatus()).toEqual({ status: "disabled" });
    await expect(createEmailProvider().send(message)).resolves.toMatchObject({ sent: false });
    expect(smtp.createTransport).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("keeps only allowlisted error fields, including for an SMTP rejection", () => {
    expect(smtpFailureDiagnostic({ code: "EAUTH", responseCode: 535, message: "secret", response: "private address" }))
      .toEqual({ code: "EAUTH", responseCode: 535 });
    expect(JSON.stringify(smtpFailureDiagnostic({ code: "secret", responseCode: "secret" })))
      .toBe('{"code":"UNKNOWN"}');
  });
});

describe("effective configuration check", () => {
  it("requires the scheduler bearer credential", async () => {
    for (const token of [undefined, "synthetic-scheduler-key", "Bearer incorrect"]) {
      const headers = token ? { authorization: token } : undefined;
      const response = await GET(new Request("https://ise.example.invalid/api/reminders/run", { headers }));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("reports the active runtime mode without database access, mail, or secret values", async () => {
    const response = await GET(new Request("https://ise.example.invalid/api/reminders/run", {
      headers: { authorization: "Bearer synthetic-scheduler-key" }
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "configured", gmail: true, port: 587, tlsMode: "starttls_required" });
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });
});

it("records a sanitized SMTP failure while the reminder run keeps its in-app notification", async () => {
  const insert = vi.fn();
  const assignment = {
    id: "assignment", approver_id: "approver", assigned_at: new Date().toISOString(),
    status: "waiting", reminder_count: 0, approver: { id: "approver", email: message.to },
    step: { id: "step", status: "in_progress", project: { id: "project" } }
  };
  smtp.sendMail.mockRejectedValue({ code: "EAUTH", responseCode: 535, message: "private provider text" });
  smtp.adminClient.mockReturnValue({
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, is: () => query,
        maybeSingle: async () => ({ data: table === "notification_logs" ? { id: "log" } : null }),
        in: async () => ({ data: table === "workflow_assignments" ? [assignment] : [] }),
        insert: (value: unknown) => { insert(value); return query; },
        upsert: async () => ({}),
        update: () => query
      };
      return query;
    }
  });
  const response = await POST(new Request("https://ise.example.invalid/api/reminders/run", {
    method: "POST",
    headers: { authorization: "Bearer synthetic-scheduler-key" }
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ processed: 2, emailSent: 0, emailFailed: 1 });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ channel: "in_app", status: "sent" }));
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    channel: "email", status: "failed", error: "SMTP delivery was not confirmed (EAUTH / 535)."
  }));
  expect(JSON.stringify(insert.mock.calls)).not.toContain("private provider text");
});
