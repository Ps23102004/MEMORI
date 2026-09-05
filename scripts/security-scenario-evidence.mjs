import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const hashFile = (rel) => {
  const p = join(repoRoot, rel);
  if (!existsSync(p)) throw new Error("required source missing");
  return sha256(readFileSync(p));
};

const REQUIRED = [
  "rejects direct HTTP import traversal and symlink candidates without changing the vault",
  "uses the selected assistant composition without a receipt and matches assistant delivery",
  "initializes, lists the exact strict tools, and completes every supported call",
];

function main() {
  const flags = process.argv.slice(2);
  const updateEvidence = flags.includes("--update-evidence");
  if (flags.length > 1 || flags.some((f) => f !== "--update-evidence")) {
    process.stderr.write(
      "Invalid arguments. Only --update-evidence is supported.\n",
    );
    process.exit(1);
  }

  const childCode = `
await import("./tests/daemon-http.test.ts");
await import("./tests/owner-context-preview.test.ts");
await import("./tests/mcp-bridge.test.ts");
const { runAll } = await import("./packages/testkit/src/index.ts");
process.exit(await runAll("security"));
`;

  const res = spawnSync(
    process.execPath,
    [
      "--conditions=source",
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      childCode,
    ],
    {
      cwd: repoRoot,
      maxBuffer: 8 * 1024 * 1024,
      timeout: 300000,
      encoding: "utf8",
    },
  );

  if (res.error || res.status !== 0) {
    process.stderr.write("Security scenario test run failed or timed out.\n");
    process.exit(1);
  }

  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  const okMatches = [...stdout.matchAll(/^ {2}ok {3}(.+)$/gm)].map((m) =>
    m[1].trim(),
  );
  const failMatches = [...stdout.matchAll(/^ {2}FAIL {1}(.+) — /gm)].map((m) =>
    m[1].trim(),
  );
  const summaryMatch = stdout.match(/\[ran (\d+)\/(\d+) in filter=security\]/);

  if (!summaryMatch || failMatches.length > 0) {
    process.stderr.write(
      "Security scenario test suite execution was unsuccessful or unparsed.\n",
    );
    process.exit(1);
  }

  const passedCount = Number(summaryMatch[1]);
  const totalCount = Number(summaryMatch[2]);
  if (
    totalCount === 0 ||
    passedCount !== totalCount ||
    okMatches.length !== totalCount
  ) {
    process.stderr.write(
      "Zero security scenarios ran or pass count mismatched total.\n",
    );
    process.exit(1);
  }

  const counts = new Map();
  for (const name of okMatches) counts.set(name, (counts.get(name) ?? 0) + 1);

  for (const req of REQUIRED) {
    if (counts.get(req) !== 1) {
      process.stderr.write(
        "Required security scenario missing, duplicated, or failed.\n",
      );
      process.exit(1);
    }
  }

  const report = {
    schema: "memori-security-scenario-evidence/1",
    kind: "scoped_assertion_scenarios",
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    sourceHashes: {
      "scripts/security-scenario-evidence.mjs": hashFile(
        "scripts/security-scenario-evidence.mjs",
      ),
      "tests/daemon-http.test.ts": hashFile("tests/daemon-http.test.ts"),
      "tests/owner-context-preview.test.ts": hashFile(
        "tests/owner-context-preview.test.ts",
      ),
      "tests/mcp-bridge.test.ts": hashFile("tests/mcp-bridge.test.ts"),
      "packages/testkit/src/index.ts": hashFile(
        "packages/testkit/src/index.ts",
      ),
      "apps/daemon/src/http.ts": hashFile("apps/daemon/src/http.ts"),
      "apps/daemon/src/authority.ts": hashFile("apps/daemon/src/authority.ts"),
    },
    executionHashes: {
      stdoutSha256: sha256(stdout),
      stderrSha256: sha256(stderr),
    },
    aggregate: {
      selected: totalCount,
      executed: totalCount,
      passed: passedCount,
      failed: 0,
    },
    floor: REQUIRED.map((name, index) => ({
      id: [
        "import_path_traversal_prevention",
        "identity_spoofing_prevention",
        "raw_memory_token_log_prevention",
      ][index],
      scenario: name,
      ...(index === 2 ? { companionAuditScenario: REQUIRED[1] } : {}),
      scenariosExecuted: index === 2 ? 2 : 1,
      violatingScenariosObserved: 0,
      interpretation:
        "zero means no assertion violations observed in these named attack/log-canary scenarios; does NOT mean a measured leaked-byte count or exhaustive production security",
      pureRetrievalBenchmark: "NOT_MEASURED",
    })),
  };

  const tmpDir = join(repoRoot, ".tmp");
  mkdirSync(tmpDir, { recursive: true });
  const tmpReport = join(tmpDir, "security-scenario-evidence.json");
  const serialized = JSON.stringify(report, null, 2);
  writeFileSync(tmpReport, serialized, "utf8");

  let finalReportPath = tmpReport;
  if (updateEvidence) {
    const relDir = join(repoRoot, "release-evidence", "security-scenarios");
    mkdirSync(relDir, { recursive: true });
    finalReportPath = join(relDir, "report.json");
    writeFileSync(finalReportPath, serialized, "utf8");
  }

  process.stdout.write(
    JSON.stringify({
      status: "PASS",
      caseCount: REQUIRED.length,
      reportPath: finalReportPath,
    }) + "\n",
  );
}
try {
  main();
} catch {
  process.stderr.write("Security scenario evidence failed.\n");
  process.exitCode = 1;
}
