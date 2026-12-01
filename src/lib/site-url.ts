const fallbackLocalSiteUrl = "http://localhost:3000";

function normalizeSiteUrl(value: string) {
  return value.trim().replace(/\/+$/, "");
}

export function getSiteUrl(origin?: string | null) {
  const explicitUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_BASE_URL;

  if (explicitUrl?.trim()) {
    return normalizeSiteUrl(explicitUrl);
  }

  if (origin?.trim()) {
    return normalizeSiteUrl(origin);
  }

  return fallbackLocalSiteUrl;
}

export function safeInternalPath(value: unknown) {
  const path = typeof value === "string" ? value.trim() : "";

  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") ||
    Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    return "";
  }

  const internalOrigin = "https://ise-sign.invalid";
  try {
    if (new URL(path, internalOrigin).origin !== internalOrigin) return "";
  } catch {
    return "";
  }

  return path;
}

export function getPasswordRecoveryRedirect(origin?: string | null) {
  const site = new URL(getSiteUrl(origin));
  if (!["http:", "https:"].includes(site.protocol) || site.username || site.password) {
    throw new Error("Invalid password recovery site URL.");
  }
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  if (origin && localHosts.has(site.hostname)) {
    const requestOrigin = new URL(origin);
    if (localHosts.has(requestOrigin.hostname) && ["http:", "https:"].includes(requestOrigin.protocol) &&
      !requestOrigin.username && !requestOrigin.password) {
      return new URL("/auth/callback?next=/update-password", requestOrigin.origin).toString();
    }
  }
  return new URL("/auth/callback?next=/update-password", site).toString();
}
