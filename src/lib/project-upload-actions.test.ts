import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProjectUploadAuthorization, type ProjectUploadFile } from "./project-upload-authorization";

const mocked = vi.hoisted(() => {
  const state = {
    userId: "00000000-0000-4000-8000-000000000001",
    active: true,
    role: "staff",
    existingProject: false,
    registeredVersion: false,
    lookupError: false
  };
  const remove = vi.fn(async () => ({ data: [], error: null }));
  const download = vi.fn();
  const insert = vi.fn();
  const deleteProject = vi.fn();
  const adminFrom = vi.fn((table: string) => {
    const query = {
      select: () => query, eq: () => query, in: () => query,
      maybeSingle: async () => ({
        data: table === "projects" && state.existingProject ? { id: "existing" } : null,
        error: state.lookupError ? { message: "Database lookup failed" } : null
      }),
      limit: async () => ({ data: state.registeredVersion ? [{ id: "registered" }] : [], error: null }),
      delete: deleteProject
    };
    return query;
  });
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: state.userId, email: "runtime@example.invalid" } }, error: null }) },
    from: () => {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: { id: state.userId, role: state.role, is_active: state.active }, error: null }),
        insert
      };
      return query;
    }
  };
  return { state, remove, download, insert, deleteProject, adminFrom, supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => mocked.supabase }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({ from: mocked.adminFrom, storage: { from: () => ({ remove: mocked.remove, download: mocked.download }) } })
}));
vi.mock("@/lib/student-directory", () => ({ getAuthenticatedRequesterIdentity: async () => ({
  authUserId: mocked.state.userId, role: "staff", requesterType: "staff", email: "runtime@example.invalid"
}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`Redirect: ${path}`); } }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

import { approvalDecisionAction, cleanupPreparedProjectUploadAction, finalizeProjectUploadAction, markAssignmentOpenedAction } from "../app/actions/projects";

const userId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const documentId = "00000000-0000-4000-8000-000000000003";
const secret = "test-only-upload-signing-secret";
const file: ProjectUploadFile = {
  clientFileId: "one", documentId, storagePath: `${projectId}/${documentId}/v1-authorized.pdf`,
  name: "proposal.pdf", size: 42, type: "application/pdf"
};
function authorization() {
  return createProjectUploadAuthorization({ userId, projectId, files: [file] }, secret);
}
function cleanup(changes = {}) {
  return cleanupPreparedProjectUploadAction({ projectId, storagePaths: [file.storagePath], uploadAuthorization: authorization(), ...changes });
}
function finalize(changes = {}) {
  return finalizeProjectUploadAction({
    projectId, uploadAuthorization: authorization(), title: "Authorized project", advisorId: documentId,
    academicProgram: "ISE", travelRequirement: "non_immigration", projectTypeCategory: "CSR Trip",
    startDate: "2099-10-01", endDate: "2099-10-02", intent: "draft", files: [file], ...changes
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", secret);
  Object.assign(mocked.state, { userId, active: true, role: "staff", existingProject: false, registeredVersion: false, lookupError: false });
});
afterEach(() => vi.unstubAllEnvs());

describe("upload Server Action authorization", () => {
  it("denies stale approval assignments to a user demoted to student before any writes", async () => {
    mocked.state.role = "student";
    const data = new FormData();
    data.set("decision", "approved");
    await expect(approvalDecisionAction(projectId, data)).rejects.toThrow("not authorized");
    await expect(markAssignmentOpenedAction(projectId)).rejects.toThrow("not authorized");
    expect(mocked.insert).not.toHaveBeenCalled();
    expect(mocked.download).not.toHaveBeenCalled();
  });
  it("removes only an authorized incomplete upload for its original user", async () => {
    expect(await cleanup()).toEqual({ ok: true });
    expect(mocked.remove).toHaveBeenCalledWith([file.storagePath]);
  });
  it("denies cross-user cleanup even when the storage path is known", async () => {
    mocked.state.userId = documentId;
    expect((await cleanup()).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("denies a different file sharing the same project prefix", async () => {
    expect((await cleanup({ storagePaths: [`${projectId}/${documentId}/v1-other.pdf`] })).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("denies a missing or forged upload authorization", async () => {
    expect((await cleanup({ uploadAuthorization: "" })).ok).toBe(false);
    expect((await cleanup({ uploadAuthorization: "forged.signature" })).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("never removes an upload once the project has been saved", async () => {
    mocked.state.existingProject = true;
    expect((await cleanup()).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("never removes a registered document version", async () => {
    mocked.state.registeredVersion = true;
    expect((await cleanup()).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("fails closed when the database cannot establish whether the project is saved", async () => {
    mocked.state.lookupError = true;
    expect((await cleanup()).ok).toBe(false);
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("rejects a different user before service-role file downloads or inserts", async () => {
    mocked.state.userId = documentId;
    expect((await finalize()).ok).toBe(false);
    expect(mocked.download).not.toHaveBeenCalled();
    expect(mocked.insert).not.toHaveBeenCalled();
  });
  it("rejects substituted file metadata before accessing storage", async () => {
    expect((await finalize({ files: [{ ...file, storagePath: `${projectId}/${documentId}/v1-substituted.pdf` }] })).ok).toBe(false);
    expect(mocked.download).not.toHaveBeenCalled();
  });
  it("does not delete an existing project when finalize is replayed", async () => {
    mocked.state.existingProject = true;
    expect((await finalize()).ok).toBe(false);
    expect(mocked.download).not.toHaveBeenCalled();
    expect(mocked.deleteProject).not.toHaveBeenCalled();
    expect(mocked.remove).not.toHaveBeenCalled();
  });
  it("rejects an inactive requester before touching storage", async () => {
    mocked.state.active = false;
    await expect(cleanup()).rejects.toThrow("Redirect:");
    expect(mocked.remove).not.toHaveBeenCalled();
  });
});
