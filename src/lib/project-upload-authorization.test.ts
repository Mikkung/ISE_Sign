import { describe, expect, it } from "vitest";
import {
  authorizedCleanupPaths, createProjectUploadAuthorization, matchesAuthorizedProjectFiles,
  verifyProjectUploadAuthorization, type ProjectUploadFile
} from "./project-upload-authorization";

const userId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const documentId = "00000000-0000-4000-8000-000000000003";
const secret = "test-only-upload-signing-secret";
const file: ProjectUploadFile = {
  clientFileId: "file:1", documentId, storagePath: `${projectId}/${documentId}/v1-authorized-proposal.pdf`,
  name: "proposal.pdf", size: 1234, type: "application/pdf"
};
const now = 1_800_000_000_000;
const create = () => createProjectUploadAuthorization({ userId, projectId, files: [file] }, secret, now);
const verify = (token: string, changes: Partial<{ userId: string; projectId: string }> = {}) =>
  verifyProjectUploadAuthorization({ token, userId, projectId, ...changes }, secret, now);

describe("project upload authorization", () => {
  it("authorizes exactly the requesting user and server-created project", () => {
    expect(verify(create())?.files).toEqual([file]);
    expect(verify(create(), { userId: documentId })).toBeNull();
    expect(verify(create(), { projectId: userId })).toBeNull();
  });
  it("rejects forged payloads, signatures, malformed tokens and rotated keys", () => {
    const [payload, signed] = create().split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), userId: documentId })).toString("base64url");
    expect(verify(`${forged}.${signed}`)).toBeNull();
    expect(verify(`${payload}.${"A".repeat(43)}`)).toBeNull();
    expect(verify("invalid")).toBeNull();
    expect(verify("x".repeat(32_001))).toBeNull();
    expect(verifyProjectUploadAuthorization({ token: create(), userId, projectId }, "different-key", now)).toBeNull();
  });
  it("expires pending upload authorization after two hours", () => {
    expect(verifyProjectUploadAuthorization({ token: create(), userId, projectId }, secret, now + 7_199_999)).not.toBeNull();
    expect(verifyProjectUploadAuthorization({ token: create(), userId, projectId }, secret, now + 7_200_000)).toBeNull();
    expect(verifyProjectUploadAuthorization({ token: create(), userId, projectId, allowExpiredCleanup: true }, secret, now + 7_200_000)).not.toBeNull();
  });
  it("does not authorize changed content metadata or additional files", () => {
    const manifest = verify(create())!;
    expect(matchesAuthorizedProjectFiles(manifest, [file])).toBe(true);
    for (const changed of [
      { ...file, size: 999 }, { ...file, type: "image/png" }, { ...file, name: "other.pdf" },
      { ...file, documentId: userId }, { ...file, clientFileId: "other" }, { ...file, storagePath: `${projectId}/arbitrary.pdf` }
    ]) expect(matchesAuthorizedProjectFiles(manifest, [changed])).toBe(false);
    expect(matchesAuthorizedProjectFiles(manifest, [file, file])).toBe(false);
    expect(matchesAuthorizedProjectFiles(manifest, [])).toBe(false);
  });
  it("does not treat an arbitrary project prefix as cleanup authorization", () => {
    const manifest = verify(create())!;
    expect(authorizedCleanupPaths(manifest, [file.storagePath])).toEqual([file.storagePath]);
    expect(authorizedCleanupPaths(manifest, [`${projectId}/${documentId}/v1-another-file.pdf`])).toBeNull();
    expect(authorizedCleanupPaths(manifest, [`${userId}/${documentId}/v1-other-project.pdf`])).toBeNull();
    expect(authorizedCleanupPaths(manifest, [file.storagePath, `${projectId}/../other.pdf`])).toBeNull();
  });
  it("rejects signed paths outside the authorized project and duplicate paths", () => {
    expect(verify(createProjectUploadAuthorization({ userId, projectId, files: [{ ...file, storagePath: "other-project/file.pdf" }] }, secret, now))).toBeNull();
    expect(verify(createProjectUploadAuthorization({ userId, projectId, files: [file, file] }, secret, now))).toBeNull();
  });
});
