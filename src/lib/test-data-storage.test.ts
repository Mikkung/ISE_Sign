import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanTestProjects } from "./test-data-storage";

function cleanupFixture(initial: Array<{ path: string; present: boolean }>) {
  const state = initial.map(object => ({ ...object }));
  const finish = vi.fn(() => ({ data: { deletedCount: 1 }, error: null }));
  const remove = vi.fn(async (paths: string[]) => {
    for (const object of state) if (paths.includes(object.path)) object.present = false;
    return { error: null as null | { status: number; message: string } };
  });
  const rpc = vi.fn((name: string) => {
    if (name === "finish_test_project_cleanup") return finish();
    if (name === "stage_test_project_cleanup") return { error: null };
    return { order: () => ({ range: (first: number, last: number) => ({ data: state.slice(first, last + 1).map(object => ({ ...object })), error: null }) }) };
  });
  const client = { rpc, storage: { from: () => ({ remove }) } } as unknown as SupabaseClient;
  return { state, finish, remove, client };
}

describe("test project storage cleanup", () => {
  it("removes only known present keys and counts already absent keys", async () => {
    const { client, finish, remove } = cleanupFixture([{ path: "expected", present: true }, { path: "missing", present: false }]);
    expect(await cleanTestProjects(client, "admin", ["test"])).toEqual({ deleted: 1, removed: 1, missing: 1 });
    expect(remove).toHaveBeenCalledWith(["expected"]);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("keeps records after a partial response and retries only the remaining key", async () => {
    const { client, finish, state, remove } = cleanupFixture([{ path: "first", present: true }, { path: "second", present: true }]);
    remove.mockImplementationOnce(async () => {
      state[0].present = false;
      return { error: { status: 500, message: "internal path and credentials" } };
    });
    await expect(cleanTestProjects(client, "admin", ["test"])).rejects.toMatchObject({
      stage: "storage", remaining: 1, removed: 1, storageFailures: [500]
    });
    expect(finish).not.toHaveBeenCalled();
    expect(await cleanTestProjects(client, "admin", ["test"])).toEqual({ deleted: 1, removed: 1, missing: 1 });
    expect(remove).toHaveBeenLastCalledWith(["second"]);
  });

  it("does not trust a successful Storage response if an object remains", async () => {
    const { client, finish, remove } = cleanupFixture([{ path: "still present", present: true }]);
    remove.mockResolvedValueOnce({ error: null });
    await expect(cleanTestProjects(client, "admin", ["test"])).rejects.toMatchObject({ stage: "storage", remaining: 1 });
    expect(finish).not.toHaveBeenCalled();
  });
});
