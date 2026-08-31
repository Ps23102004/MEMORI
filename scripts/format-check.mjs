import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import * as prettier from "prettier";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const write = process.argv[2] === "--write";
if (process.argv.length > (write ? 3 : 2)) {
  process.stderr.write("format failed: only --write is supported\n");
  process.exit(2);
}

const selectedDirectories = [
  "apps/cli/src",
  "apps/daemon/src",
  "apps/mcp/src",
  "apps/web",
  "packages",
  "scripts",
  "tests",
  "docs",
];
const selectedFiles = [
  ".prettierrc.json",
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "tsconfig.check.json",
  "apps/cli/package.json",
  "apps/daemon/package.json",
  "apps/mcp/package.json",
  "apps/web/package.json",
  "apps/web/tsconfig.json",
];
const supportedExtensions = new Set([
  ".ts",
  ".mjs",
  ".json",
  ".md",
  ".yaml",
  ".yml",
  ".css",
  ".html",
]);
const skippedDirectories = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
]);

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function collect(directory, files) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
    (left, right) => compareOrdinal(left.name, right.name),
  )) {
    if (entry.isSymbolicLink() || skippedDirectories.has(entry.name)) continue;
    const pathname = join(directory, entry.name);
    if (entry.isDirectory()) collect(pathname, files);
    else if (entry.isFile() && supportedExtensions.has(extname(entry.name)))
      files.push(pathname);
  }
}

const selectedPaths = selectedFiles.map((file) => join(repositoryRoot, file));
for (const directory of selectedDirectories)
  collect(join(repositoryRoot, directory), selectedPaths);
const files = [...new Set(selectedPaths)];
files.sort(compareOrdinal);

const changed = [];
for (const file of files) {
  const input = readFileSync(file, "utf8");
  const output = await prettier.format(input, { filepath: file });
  if (output === input) continue;
  changed.push(relative(repositoryRoot, file).split(sep).join("/"));
  if (write) writeFileSync(file, output, "utf8");
}

if (!write && changed.length > 0) {
  process.stderr.write("format check failed:\n");
  for (const file of changed) process.stderr.write(`  ${file}\n`);
  process.exit(1);
}
process.stdout.write(
  `format ${write ? "write" : "check"} passed: ${files.length} files\n`,
);
