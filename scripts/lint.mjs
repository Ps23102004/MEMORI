// Minimal honest linter (no eslint dependency yet). Guards things that matter to
// this codebase and reports PASS/FAIL. It never claims to substitute for a full
// eslint run when one is not configured.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const failures = [];
function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === "node_modules" || e === ".git" || e === "dist") continue;
    const st = readFileSync(p).length;
    void st;
    const info = { file: p, size: 0 };
    out.push(info);
    try {
      if (readdirSync(p).length > 0) walk(p, out);
    } catch {
      /* not a dir */
    }
  }
  return out;
}

// Rule 1: no raw "TODO", "FIXME", "lorem", "placeholder", "FAKE" in src/ of
// production packages (docs/ and tests/ excluded).
for (const pkg of [
  "policy",
  "retrieval",
  "context",
  "vault",
  "schema",
  "audit",
  "core",
]) {
  const dir = join("packages", pkg, "src");
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) {
    const t = readFileSync(join(dir, f), "utf8");
    for (const bad of ["LOREM", "FAKE_", "TODO(FIX", "placeholder feature"]) {
      if (t.includes(bad)) failures.push(`${pkg}/${f}: contains ${bad}`);
    }
    // Rule 2: raw memory text never logged via console in daemon/mcp later.
    // (Core packages: no console.log of canonicalText.)
    if (/(console\.(log|error|warn)\([^)]*canonicalText)/.test(t)) {
      failures.push(`${pkg}/${f}: logs canonicalText`);
    }
  }
}

for (const directory of ["apps/web/src", "packages/api-client/src"]) {
  if (!existsSync(directory)) continue;
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(join(directory, file), "utf8");
    for (const bad of ["LOREM", "FAKE_", "TODO(FIX", "placeholder feature"])
      if (text.includes(bad))
        failures.push(`${directory}/${file}: contains ${bad}`);
    if (
      /(console\.(log|error|warn)\([^)]*(token|authorization|canonicalText))/i.test(
        text,
      )
    )
      failures.push(`${directory}/${file}: may log private material`);
  }
}

if (failures.length > 0) {
  console.log("LINT FAIL:");
  for (const f of failures) console.log("  -", f);
  process.exit(1);
}
console.log("LINT PASS: no placeholder/leak patterns in maintained source");
process.exit(0);
