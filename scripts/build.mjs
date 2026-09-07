import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { build, formatMessages } from "esbuild";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const requestedTarget = process.argv[2] ?? "all";
const validTargets = new Set(["all", "daemon", "mcp", "cli", "web"]);

if (process.argv.length > 3 || !validTargets.has(requestedTarget)) {
  process.stderr.write(
    "build failed: expected all, daemon, mcp, cli, or web\n",
  );
  process.exit(2);
}

const packages = {
  daemon: {
    directory: join(repositoryRoot, "apps", "daemon", "dist"),
    entries: [
      ["apps/daemon/src/index.ts", "index.js"],
      ["apps/daemon/src/server.ts", "server.js"],
      [
        "packages/vault/src/handoff-loader-worker.ts",
        "handoff-loader-worker.js",
      ],
      [
        "apps/daemon/src/proposal-loader-worker.ts",
        "proposal-loader-worker.js",
      ],
      [
        "apps/daemon/src/related-record-loader-worker.ts",
        "related-record-loader-worker.js",
      ],
    ],
  },
  mcp: {
    directory: join(repositoryRoot, "apps", "mcp", "dist"),
    entries: [["apps/mcp/src/index.ts", "index.js"]],
  },
  cli: {
    directory: join(repositoryRoot, "apps", "cli", "dist"),
    entries: [["apps/cli/src/index.ts", "index.js", "node"]],
  },
  web: {
    directory: join(repositoryRoot, "apps", "web", "dist"),
    entries: [
      ["apps/web/index.html", "index.html", "static"],
      ["apps/web/src/main.ts", "assets/index.js", "browser"],
      ["apps/web/src/styles.css", "assets/index.css", "css"],
      ["apps/web/assets/astronaut.glb", "assets/astronaut.glb", "static"],
      ["apps/web/assets/favicon.svg", "assets/favicon.svg", "static"],
      ["THIRD_PARTY_ASSETS.md", "THIRD_PARTY_ASSETS.md", "static"],
    ],
  },
};

const selectedNames =
  requestedTarget === "all"
    ? ["daemon", "mcp", "cli", "web"]
    : [requestedTarget];

function repositoryPath(value) {
  return relative(repositoryRoot, value).split(sep).join("/");
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function compile(source, output, kind) {
  const sourcePath = join(repositoryRoot, source);
  const outputPath = join(output.directory, output.name);
  if (kind === "static") {
    return { path: outputPath, contents: readFileSync(sourcePath) };
  }
  const result = await build({
    absWorkingDir: repositoryRoot,
    entryPoints: [sourcePath],
    outfile: outputPath,
    bundle: true,
    platform: kind === "node" ? "node" : "browser",
    format: kind === "node" ? "esm" : undefined,
    target: kind === "node" ? "node22" : "es2022",
    charset: "utf8",
    legalComments: "none",
    minify: false,
    sourcemap: false,
    treeShaking: true,
    write: false,
    logLevel: "silent",
    conditions: kind === "node" ? ["source", "node"] : ["source", "browser"],
    external:
      source === "apps/cli/src/index.ts"
        ? ["@memori/daemon"]
        : source.startsWith("apps/daemon/")
          ? // The MCP SDK ships its own CJS dependency tree that cannot be
            // inlined into an ESM bundle; resolve it at runtime instead.
            ["@modelcontextprotocol/sdk"]
          : [],
    banner:
      kind !== "node" || source === "apps/cli/src/index.ts"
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
    for (const [source, outputName, kind = "node"] of packageBuild.entries) {
      compiled.push(
        await compile(
          source,
          {
            directory: packageBuild.directory,
            name: outputName,
          },
          kind,
        ),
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
    mkdirSync(dirname(artifact.path), { recursive: true, mode: 0o755 });
    const executable =
      artifact.path.endsWith(".js") && !artifact.path.includes("/web/");
    writeFileSync(artifact.path, artifact.contents, {
      mode: executable ? 0o755 : 0o644,
    });
    chmodSync(artifact.path, executable ? 0o755 : 0o644);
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
