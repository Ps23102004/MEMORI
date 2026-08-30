import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { build, formatMessages } from "esbuild";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const requestedTarget = process.argv[2] ?? "all";
const validTargets = new Set(["all", "daemon", "mcp", "cli"]);

if (process.argv.length > 3 || !validTargets.has(requestedTarget)) {
  process.stderr.write("build failed: expected all, daemon, mcp, or cli\n");
  process.exit(2);
}

const packages = {
  daemon: {
    directory: join(repositoryRoot, "apps", "daemon", "dist"),
    entries: [
      ["apps/daemon/src/index.ts", "index.js"],
      ["apps/daemon/src/server.ts", "server.js"],
      ["apps/daemon/src/handoff-loader-worker.ts", "handoff-loader-worker.js"],
    ],
  },
  mcp: {
    directory: join(repositoryRoot, "apps", "mcp", "dist"),
    entries: [["apps/mcp/src/index.ts", "index.js"]],
  },
  cli: {
    directory: join(repositoryRoot, "apps", "cli", "dist"),
    entries: [["apps/cli/src/index.ts", "index.js"]],
  },
};

const selectedNames =
  requestedTarget === "all" ? ["daemon", "mcp", "cli"] : [requestedTarget];

function repositoryPath(value) {
  return relative(repositoryRoot, value).split(sep).join("/");
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function compile(source, output) {
  const sourcePath = join(repositoryRoot, source);
  const outputPath = join(output.directory, output.name);
  const result = await build({
    absWorkingDir: repositoryRoot,
    entryPoints: [sourcePath],
    outfile: outputPath,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    charset: "utf8",
    legalComments: "none",
    minify: false,
    sourcemap: false,
    treeShaking: true,
    write: false,
    logLevel: "silent",
    external: source === "apps/cli/src/index.ts" ? ["@memori/daemon"] : [],
    banner:
      source === "apps/cli/src/index.ts"
        ? undefined
        : { js: "#!/usr/bin/env node" },
  });
  const generated = result.outputFiles?.[0];
  if (generated === undefined || result.outputFiles?.length !== 1)
    throw new Error("build output is invalid");
  return { path: outputPath, contents: generated.contents };
}

try {
  const compiled = [];
  for (const name of selectedNames) {
    const packageBuild = packages[name];
    for (const [source, outputName] of packageBuild.entries) {
      compiled.push(
        await compile(source, {
          directory: packageBuild.directory,
          name: outputName,
        }),
      );
    }
  }

  for (const name of selectedNames) {
    rmSync(packages[name].directory, { recursive: true, force: true });
    mkdirSync(packages[name].directory, { recursive: true, mode: 0o755 });
  }

  const forbiddenPath = Buffer.from(repositoryRoot, "utf8");
  for (const artifact of compiled.sort((left, right) =>
    compareOrdinal(repositoryPath(left.path), repositoryPath(right.path)),
  )) {
    if (artifact.contents.indexOf(forbiddenPath) >= 0)
      throw new Error("build output contains a local source path");
    writeFileSync(artifact.path, artifact.contents, { mode: 0o755 });
    chmodSync(artifact.path, 0o755);
    const digest = createHash("sha256").update(artifact.contents).digest("hex");
    process.stdout.write(
      `artifact ${repositoryPath(artifact.path)} bytes=${artifact.contents.byteLength} ` +
        `sha256=${digest}\n`,
    );
  }
} catch (error) {
  if (error && typeof error === "object" && "errors" in error) {
    const messages = await formatMessages(error.errors, {
      kind: "error",
      color: false,
    });
    for (const message of messages)
      process.stderr.write(message.replaceAll(`${repositoryRoot}${sep}`, ""));
  } else {
    process.stderr.write("build failed\n");
  }
  process.exit(1);
}
