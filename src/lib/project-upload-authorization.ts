import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const projectUploadFileSchema = z.object({
  clientFileId: z.string().min(1).max(240),
  documentId: z.string().uuid(),
  storagePath: z.string().min(1).max(700),
  name: z.string().min(1).max(255),
  size: z.number().int().positive().max(52_428_800),
  type: z.string().min(1).max(180)
});

const authorizationSchema = z.object({
  purpose: z.literal("project-upload-v1"),
  userId: z.string().uuid(),
  projectId: z.string().uuid(),
  expiresAt: z.number().int().positive(),
  files: z.array(projectUploadFileSchema).max(12)
});

export type ProjectUploadFile = z.infer<typeof projectUploadFileSchema>;
export type ProjectUploadAuthorization = z.infer<typeof authorizationSchema>;
const lifetimeMs = 2 * 60 * 60 * 1000;

function signature(payload: string, secret: string) {
  if (!secret) throw new Error("Server upload authorization is unavailable.");
  return createHmac("sha256", secret).update("ise:project-upload:v1\0").update(payload).digest();
}

export function createProjectUploadAuthorization(input: {
  userId: string; projectId: string; files: ProjectUploadFile[];
}, secret: string, now = Date.now()): string {
  const data = authorizationSchema.parse({ ...input, purpose: "project-upload-v1", expiresAt: now + lifetimeMs });
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function verifyProjectUploadAuthorization(input: {
  token: string; userId: string; projectId: string; allowExpiredCleanup?: boolean;
}, secret: string, now = Date.now()): ProjectUploadAuthorization | null {
  if (!secret || input.token.length > 32_000) return null;
  const parts = input.token.split(".");
  if (parts.length !== 2 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) return null;
  const [payload, signed] = parts;
  const supplied = Buffer.from(signed, "base64url");
  const expected = signature(payload, secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const parsed = authorizationSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (!parsed.success) return null;
    const manifest = parsed.data;
    if (manifest.userId !== input.userId || manifest.projectId !== input.projectId) return null;
    if (manifest.expiresAt <= now && !input.allowExpiredCleanup) return null;
    if (manifest.files.some((file) => !file.storagePath.startsWith(`${manifest.projectId}/${file.documentId}/v1-`))) return null;
    if (new Set(manifest.files.map((file) => file.storagePath)).size !== manifest.files.length) return null;
    return manifest;
  } catch {
    return null;
  }
}

export function matchesAuthorizedProjectFiles(manifest: ProjectUploadAuthorization, files: ProjectUploadFile[]): boolean {
  if (manifest.files.length !== files.length) return false;
  return manifest.files.every((expected, index) => {
    const supplied = files[index];
    return supplied && expected.clientFileId === supplied.clientFileId && expected.documentId === supplied.documentId &&
      expected.storagePath === supplied.storagePath && expected.name === supplied.name &&
      expected.size === supplied.size && expected.type === supplied.type;
  });
}

export function authorizedCleanupPaths(manifest: ProjectUploadAuthorization, paths: string[]): string[] | null {
  const allowed = new Set(manifest.files.map((file) => file.storagePath));
  return paths.every((path) => allowed.has(path)) ? [...new Set(paths)] : null;
}
