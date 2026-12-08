export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: "smtp" | "development-log";
  warning?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

const smtpTimeouts = {
  dnsTimeout: 5_000,
  connectionTimeout: 5_000,
  greetingTimeout: 5_000,
  socketTimeout: 10_000
};

type SmtpConfig =
  | { status: "disabled" }
  | { status: "invalid"; reason: "missing_fields" | "invalid_port" | "invalid_secure_flag" | "tls_port_mismatch" | "unsupported_gmail_port" }
  | { status: "configured"; host: string; port: number; secure: boolean; requireTLS: boolean; user: string; password: string; from: string };

function readSmtpConfig(): SmtpConfig {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.EMAIL_FROM?.trim();
  if (!host && !user && !password && !from) return { status: "disabled" };
  if (!host || !user || !password?.trim() || !from) return { status: "invalid", reason: "missing_fields" };

  const portValue = process.env.SMTP_PORT?.trim() ?? "587";
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || port < 1 || port > 65_535) {
    return { status: "invalid", reason: "invalid_port" };
  }

  const secureFlag = process.env.SMTP_SECURE?.trim().toLowerCase();
  if (secureFlag !== undefined && secureFlag !== "true" && secureFlag !== "false") {
    return { status: "invalid", reason: "invalid_secure_flag" };
  }

  const secure = secureFlag === undefined ? port === 465 : secureFlag === "true";
  if ((port === 587 && secure) || (port === 465 && !secure)) {
    return { status: "invalid", reason: "tls_port_mismatch" };
  }
  if (host.toLowerCase() === "smtp.gmail.com" && port !== 465 && port !== 587) {
    return { status: "invalid", reason: "unsupported_gmail_port" };
  }

  return { status: "configured", host, port, secure, requireTLS: port === 587, user, password, from };
}

export function getSmtpConfigurationStatus() {
  const config = readSmtpConfig();
  if (config.status !== "configured") return config;
  return {
    status: config.status,
    gmail: config.host.toLowerCase() === "smtp.gmail.com",
    port: config.port,
    tlsMode: config.secure ? "implicit_tls" : config.requireTLS ? "starttls_required" : "starttls_if_available"
  };
}

export function smtpFailureDiagnostic(error: unknown) {
  const knownCodes = ["EAUTH", "ECONNECTION", "EDNS", "EENVELOPE", "EMESSAGE", "ESOCKET", "ETIMEDOUT", "ETLS"];
  const details = typeof error === "object" && error ? error as { code?: unknown; responseCode?: unknown } : {};
  return {
    code: typeof details.code === "string" && knownCodes.includes(details.code) ? details.code : "UNKNOWN",
    responseCode: typeof details.responseCode === "number" && Number.isInteger(details.responseCode) &&
      details.responseCode >= 400 && details.responseCode < 600 ? details.responseCode : undefined
  };
}

class DevelopmentEmailProvider implements EmailProvider {
  constructor(private readonly warning: string) {}

  async send(): Promise<EmailSendResult> {
    return { sent: false, provider: "development-log", warning: this.warning };
  }
}

class SmtpEmailProvider implements EmailProvider {
  constructor(private readonly config: Extract<SmtpConfig, { status: "configured" }>) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const nodemailer = await import("nodemailer");
    const { host, port, secure, requireTLS, user, password, from } = this.config;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      requireTLS,
      ...smtpTimeouts,
      auth: { user, pass: password }
    });

    await transporter.sendMail({ from, ...message });
    return { sent: true, provider: "smtp" };
  }
}

export function createEmailProvider(): EmailProvider {
  const config = readSmtpConfig();
  if (config.status === "configured") return new SmtpEmailProvider(config);
  if (config.status === "invalid") {
    console.warn("Application SMTP configuration invalid", { reason: config.reason });
    return new DevelopmentEmailProvider(`Application SMTP configuration is invalid (${config.reason}).`);
  }
  return new DevelopmentEmailProvider("Application SMTP is disabled; email was recorded in notification_logs only.");
}
