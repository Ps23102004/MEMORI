
// Zero-dep test runner. Locates the repo from its own path (cwd-independent).
// Discovers **/*.test.ts under tests/, imports each (which self-registers specs
// into the shared testkit module), then runs all specs.
//   node --experimental-strip-types scripts/run-tests.mjs
//   node --experimental-strip-types scripts/run-tests.mjs <unit|integration|security|e2e|a11y>
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";

import { fileURLToPath } from "node:url";
const __self = fileURLToPath(import.meta.url); // .../scripts/run-tests.mjs
const root = join(dirname(__self), ".."); // repo root regardless of cwd
const testsDir = join(root, "tests");
const filterArg = process.argv[2];
const validTags = ["unit", "integration", "security", "e2e", "a11y"];
const filter = filterArg && validTags.includes(filterArg) ? filterArg : undefined;

function collectTests(dir, out = []) {
   for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) collectTests(p, out);
      else if (entry.endsWith(".test.ts")) out.push(p);
    }
   return out;
}

const testFiles = existsSync(testsDir) ? collectTests(testsDir).sort() : [];
if (testFiles.length === 0) {
   console.log("no test files found under tests/ (passing trivially)");
   process.exit(0);
}

const testkitUrl = pathToFileURL(join(
    root, "packages/testkit/src/index.ts",
)).href;
const { runAll } = await import(testkitUrl);
for (const f of testFiles) {
   await import(pathToFileURL(f).href);
}

process.exit(await runAll(filter));
