import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const guard = pathToFileURL(resolve("scripts/runtime-test-safety.mjs")).href;
function check(flag: boolean, host: string) {
  return execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { assertWriteTestAuthorization } from ${JSON.stringify(guard)};
    if (${flag}) process.argv.push("--allow-test-writes");
    assertWriteTestAuthorization();
  `], { env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "https://isolated.example.invalid", ISE_WRITE_TEST_HOST: host }, stdio: "pipe" });
}
describe("live verification write safety", () => {
  it.each([[false, ""], [true, ""], [false, "isolated.example.invalid"], [true, "other.example.invalid"]] as const)(
    "blocks execution without both explicit opt-ins: %s %s", (flag, host) => {
      expect(() => check(flag, host)).toThrow();
    }
  );
  it("allows only an explicitly selected matching test host", () => {
    expect(() => check(true, "isolated.example.invalid")).not.toThrow();
  });
});
