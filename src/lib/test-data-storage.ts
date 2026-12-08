import type { SupabaseClient } from "@supabase/supabase-js";

type Stage = "configuration" | "scope" | "closed" | "path" | "inventory" | "storage" | "verify" | "database" | "unexpected";
const messages: Record<Stage, string> = {
  configuration: "Cleanup could not open a deletion scope. Check migration 024 and the server-side service-role configuration.",
  scope: "Cleanup authorization or project selection could not be verified.",
  closed: "Closed projects retain their archived evidence and cannot be cleaned up here.",
  path: "A selected document has an unsupported bucket or path. Review the document configuration before retrying.",
  inventory: "The Storage inventory could not be checked. Project records were retained.",
  storage: "Storage cleanup is incomplete. Project records were retained for retry.",
  verify: "Storage deletion could not be verified. Project records were retained for retry.",
  database: "Storage absence was verified, but database cleanup failed. Retry cleanup for the same approved projects.",
  unexpected: "Cleanup did not complete. Check server diagnostics before retrying."
};

export class TestCleanupError extends Error {
  constructor(readonly stage: Stage, readonly remaining?: number, readonly removed?: number,
    readonly missing?: number, readonly storageFailures: number[] = []) {
    super(messages[stage]);
  }

  get userMessage() {
    return this.remaining === undefined ? this.message :
      `${this.message} Verified removed: ${this.removed}. Already absent: ${this.missing}. Remaining: ${this.remaining}.`;
  }
}

type StorageObject = { path: string; present: boolean };

export async function cleanTestProjects(client: SupabaseClient, actorId: string, ids: string[]) {
  const { error: stageError } = await client.rpc("stage_test_project_cleanup", { p_actor: actorId, p_project_ids: ids });
  if (stageError) {
    throw new TestCleanupError(stageError.code === "PT409" ? "closed" : stageError.code === "PT422" ? "path" :
      stageError.code === "42501" ? "scope" : "configuration");
  }

  const snapshot = async (stage: "inventory" | "verify") => {
    const objects: StorageObject[] = [];
    const pageSize = 250;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.rpc("test_project_cleanup_objects", { p_project_ids: ids })
        .order("path").range(offset, offset + pageSize - 1);
      if (error || !Array.isArray(data)) throw new TestCleanupError(stage);
      objects.push(...data as StorageObject[]);
      if (data.length < pageSize) return objects;
    }
  };
  const before = await snapshot("inventory");
  const present = before.filter(object => object.present).map(object => object.path);
  const missing = before.length - present.length;
  const storage = client.storage.from("project-documents");
  const failures: number[] = [];
  for (let offset = 0; offset < present.length; offset += 50) {
    try {
      const { error } = await storage.remove(present.slice(offset, offset + 50));
      if (error) {
        const status = "status" in error ? Number(error.status) : 0;
        failures.push(Number.isInteger(status) && status >= 400 && status <= 599 ? status : 0);
      }
    } catch {
      failures.push(0);
    }
  }

  // The Storage response can be partial or ambiguous. Verify the exact physical
  // keys through the Storage API's authoritative object catalog before finishing.
  const after = present.length ? await snapshot("verify") : before;
  const remaining = after.filter(object => object.present).length;
  const removed = Math.max(0, present.length - remaining);
  if (remaining || failures.length) throw new TestCleanupError("storage", remaining, removed, missing, failures);
  const { data, error } = await client.rpc("finish_test_project_cleanup", { p_actor: actorId, p_project_ids: ids });
  if (error) throw new TestCleanupError("database", 0, removed, missing);
  return { deleted: Number(data?.deletedCount ?? 0), removed, missing };
}
