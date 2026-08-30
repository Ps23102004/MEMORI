// Zero-dep test runner. Locates the repo from its own path (cwd-independent).
// Discovers **/*.test.ts only under the repository tests tree, imports each
// (which self-registers specs into the shared testkit module), then runs specs.
//   node --experimental-strip-types scripts/run-tests.mjs
//   node --experimental-strip-types scripts/run-tests.mjs <unit|integration|security|e2e|a11y>
//   node --experimental-strip-types scripts/run-tests.mjs --list
import { readdirSync, existsSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { fileURLToPath } from "node:url";
const __self = fileURLToPath(import.meta.url); // .../scripts/run-tests.mjs
const root = join(dirname(__self), ".."); // repo root regardless of cwd
const testsDir = join(root, "tests");
const args = process.argv.slice(2);
const validTags = new Set(["unit", "integration", "security", "e2e", "a11y"]);

function usage() {
  return "usage: run-tests.mjs [unit|integration|security|e2e|a11y|--list]";
}

if (
  args.length > 1 ||
  (args.length === 1 &&
    args[0] !== "--list" &&
    args[0] !== "--help" &&
    !validTags.has(args[0]))
) {
  process.stderr.write(
    `error: unknown test filter ${JSON.stringify(args.join(" "))}\n${usage()}\n`,
  );
  process.exit(2);
}
if (args[0] === "--help") {
  process.stdout.write(`${usage()}\n`);
  process.exit(0);
}
const listOnly = args[0] === "--list";
const filter =
  args[0] !== undefined && validTags.has(args[0]) ? args[0] : undefined;

// A runner must never crawl dependency trees: node_modules (symlinked) may
// contain its own *.test.ts files, and type-stripping cannot load .ts from
// node_modules. Skip vendored/package trees at every recursion level.
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  "playwright-report",
  "test-results",
  ".cache",
  ".next",
  ".nuxt",
  ".parcel-cache",
  ".turbo",
  ".vite",
  ".yarn",
  ".pnpm-store",
  ".pytest_cache",
  "__pycache__",
]);
function collectTests(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (entry.isSymbolicLink() || SKIP_DIRS.has(entry.name)) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) collectTests(p, out);
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

const testFiles = existsSync(testsDir) ? collectTests(testsDir).sort() : [];
if (testFiles.length === 0) {
  process.stderr.write(
    "error: no test files discovered under repository tests/\n",
  );
  process.exit(1);
}
if (listOnly) {
  process.stdout.write(`[discovered ${testFiles.length} test files]\n`);
  for (const file of testFiles) {
    const repoPath = relative(root, file).split(sep).join("/");
    process.stdout.write(`${repoPath}\n`);
  }
  process.exit(0);
}

const testkitUrl = pathToFileURL(
  join(root, "packages/testkit/src/index.ts"),
).href;
const { runAll } = await import(testkitUrl);
for (const f of testFiles) {
  await import(pathToFileURL(f).href);
}

// The testkit reports its selected total in one deterministic summary line. It
// intentionally owns registration, so capture only that total without exposing
// its private registry. This lets the runner reject a misleading 0/0 success.
let selectedTotal;
const originalWrite = process.stdout.write;
process.stdout.write = function guardedWrite(chunk, ...writeArgs) {
  const match = String(chunk).match(/\[ran \d+\/(\d+) in filter=/);
  if (match?.[1] !== undefined) selectedTotal = Number(match[1]);
  return originalWrite.call(process.stdout, chunk, ...writeArgs);
};

let result;
try {
  result = await runAll(filter);
} finally {
  process.stdout.write = originalWrite;
}

if (selectedTotal === 0) {
  process.stderr.write(
    `error: 0 tests selected for filter=${filter ?? "all"}\n`,
  );
  process.exit(1);
}
if (selectedTotal === undefined) {
  process.stderr.write(
    "error: test runner did not report a selected-test count\n",
  );
  process.exit(1);
}
process.exit(result);
