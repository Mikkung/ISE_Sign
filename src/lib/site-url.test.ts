import { describe, expect, it, vi } from "vitest";
import { getPasswordRecoveryRedirect, getSiteUrl, safeInternalPath } from "./site-url";

describe("site URL helpers", () => {
  it("prefers NEXT_PUBLIC_SITE_URL and removes trailing slash", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://ise-sign.vercel.app/");
    vi.stubEnv("APP_BASE_URL", "http://localhost:3000");

    expect(getSiteUrl("http://localhost:3001")).toBe("https://ise-sign.vercel.app");

    vi.unstubAllEnvs();
  });

  it("falls back to local origin when no explicit site URL is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("APP_BASE_URL", "");

    expect(getSiteUrl("http://localhost:3001/")).toBe("http://localhost:3001");

    vi.unstubAllEnvs();
  });

  it("allows only internal next paths", () => {
    expect(safeInternalPath("/update-password")).toBe("/update-password");
    expect(safeInternalPath("https://evil.example")).toBe("");
    expect(safeInternalPath("//evil.example")).toBe("");
  });

  it.each(["/\\evil.example", "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/dashboard\u0000", "//evil.example"])(
    "rejects browser-normalized external redirects and control characters: %j", (path) => {
      expect(safeInternalPath(path)).toBe("");
    }
  );

  it("preserves internal query parameters without changing the origin", () => {
    expect(safeInternalPath("/projects?status=draft&title=My%20Project")).toBe("/projects?status=draft&title=My%20Project");
  });

  it("uses the current local origin for password recovery, including its port", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
    expect(getPasswordRecoveryRedirect("http://127.0.0.1:3001")).toBe("http://127.0.0.1:3001/auth/callback?next=/update-password");
    vi.unstubAllEnvs();
  });

  it("never overrides a configured production recovery URL with a request origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://ise-sign.example");
    expect(getPasswordRecoveryRedirect("https://other.example")).toBe("https://ise-sign.example/auth/callback?next=/update-password");
    vi.unstubAllEnvs();
  });

  it("does not accept an external origin as a replacement for a configured local site", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
    expect(getPasswordRecoveryRedirect("https://other.example")).toBe("http://localhost:3000/auth/callback?next=/update-password");
    vi.unstubAllEnvs();
  });
});
