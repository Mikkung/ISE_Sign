import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const staged = process.argv.includes("--staged");
const trackedOnly = process.argv.includes("--tracked");
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const git = (args, encoding = "utf8") => execFileSync("git", args, { encoding, maxBuffer: 80 * 1024 * 1024 });
const args = staged ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
  : trackedOnly ? ["ls-files", "-z"] : ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];
const paths = [...new Set(git(args).split("\0").filter(Boolean))];
const protectedValues = Object.entries(process.env).filter(([key, value]) =>
  /(?:KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL)$/.test(key) && value && value.length >= 12
);
const rules = [
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
  ["supabase-secret", /sb_secret_[A-Za-z0-9_-]{20,}/g],
  ["github-token", /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g],
  ["aws-access-key", /AKIA[0-9A-Z]{16}/g],
  ["jwt", /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g]
];
const findings = [];
let inspected = 0;
for (const path of paths) {
  if (!staged && !existsSync(path)) continue;
  const bytes = staged ? git(["show", `:${path}`], undefined) : readFileSync(path);
  const text = bytes.toString("utf8");
  inspected++;
  const add = (kind, offset) => findings.push({ path, kind, line: text.slice(0, offset).split("\n").length });
  if (/(^|\/)\.env(?:\.|$)/.test(path) && path !== ".env.example") add("environment-file", 0);
  for (const [key, value] of protectedValues) {
    const offset = text.indexOf(value);
    if (offset >= 0) add(`configured-value:${key}`, offset);
  }
  for (const [kind, pattern] of rules) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) add(kind, match.index);
  }
}
console.log(JSON.stringify({ mode: staged ? "staged" : trackedOnly ? "tracked-worktree" : "release-worktree", inspected, findings }, null, 2));
if (findings.length) process.exitCode = 1;
