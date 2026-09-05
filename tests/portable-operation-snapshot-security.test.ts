import { assert, describe, it } from "@memori/testkit";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Authority } from "@memori/daemon";
import {
  PORTABLE_IMPORT_JOURNAL_SCHEMA,
  PortableTransactionError,
  commitPortableExportFile,
  commitPreparedPortableImport,
  preparePortableExport,
  preparePortableImport,
  readPortableOperationSnapshot,
  recordPortableExportAttempt,
} from "../apps/daemon/src/portable-transaction.ts";

const HEX = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-snapshot-sec-"));
  const root = path.join(base, "vault");
  const transfer = path.join(base, "transfer");
  fs.mkdirSync(transfer);
  const authority = new Authority({
    root,
    vaultId: "vault_snapshot_security",
    createIfMissing: true,
    now: () => "2026-02-01T00:00:00.000Z",
  });
  authority.open();
  return {
    base,
    root,
    transfer,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function checkpoint(
  outcomes: Array<{ transactionId: string; planHash: string }>,
) {
  const anchor = outcomes.at(-1)!;
  return {
    actionCount: 0,
    actionDigest: HEX("action"),
    committedAt: "2026-02-01T00:00:03.000Z",
    destinationHash: HEX("destination"),
    intentHash: HEX("intent"),
    outputHash: HEX("output"),
    planHash: anchor.planHash,
    priorJournalHash: HEX("journal"),
    recentOutcomes: outcomes,
    schema: PORTABLE_IMPORT_JOURNAL_SCHEMA,
    sourceHash: HEX("source"),
    transactionId: anchor.transactionId,
    type: "checkpoint",
  };
}

function writeJournal(root: string, row: unknown, raw?: string): string {
  const directory = path.join(root, ".transactions");
  fs.mkdirSync(directory, { mode: 0o700 });
  const journal = path.join(directory, "journal.jsonl");
  fs.writeFileSync(journal, raw ?? `${canonical(row)}\n`, { mode: 0o600 });
  return journal;
}

function rejectedSnapshot(root: string): PortableTransactionError {
  try {
    readPortableOperationSnapshot(root);
  } catch (error) {
    assert.ok(error instanceof PortableTransactionError);
    return error as PortableTransactionError;
  }
  throw new Error("expected portable snapshot rejection");
}

function rejectedSnapshotCommit(fn: () => void): PortableTransactionError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof PortableTransactionError);
    return error as PortableTransactionError;
  }
  throw new Error("expected portable commit rejection");
}

describe(
  "portable operation snapshot security",
  () => {
    it("binds opaque export IDs to private inputs and keeps a failed publication recorded", () => {
      const f = fixture();
      try {
        const first = preparePortableExport({
          root: f.root,
          directory: f.transfer,
          filename: "first.mem",
          preparedAt: "2026-02-01T00:00:00.000Z",
        });
        const second = preparePortableExport({
          root: f.root,
          directory: f.transfer,
          filename: "second.mem",
          preparedAt: "2026-02-01T00:00:00.000Z",
        });
        assert.eq(first.plan.outputHash, second.plan.outputHash);
        recordPortableExportAttempt(f.root, first);
        recordPortableExportAttempt(f.root, second);
        fs.writeFileSync(path.join(f.transfer, "first.mem"), "occupied");
        assert.throws(() => {
          commitPortableExportFile(first);
        });

        const snapshot = readPortableOperationSnapshot(f.root);
        assert.eq(snapshot.exports.length, 2);
        assert.ok(snapshot.exports[0]!.id !== snapshot.exports[1]!.id);
        assert.eq(snapshot.exports[0]!.state, "recorded_attempt");
        assert.eq(Object.keys(snapshot.exports[0]!), [
          "kind",
          "id",
          "state",
          "planHash",
          "outputHash",
          "preparedAt",
        ]);
        const serialized = JSON.stringify(snapshot);
        for (const secret of [
          f.root,
          f.transfer,
          "first.mem",
          "locationHash",
          "filenameHash",
        ])
          assert.ok(!serialized.includes(secret));
        assert.ok(Object.isFrozen(snapshot.exports[0]));
        assert.throws(() => {
          (snapshot.exports as unknown[]).push({});
        });
      } finally {
        f.cleanup();
      }
    });

    it("projects an actual committed import with canonical opaque identity and no private plan fields", () => {
      const f = fixture();
      try {
        const exported = preparePortableExport({
          root: f.root,
          directory: f.transfer,
          filename: "actual.mem",
          preparedAt: "2026-02-01T00:00:00.000Z",
        });
        commitPortableExportFile(exported);
        const prepared = preparePortableImport({
          root: f.root,
          directory: f.transfer,
          filename: "actual.mem",
          preparedAt: "2026-02-01T00:00:01.000Z",
        });
        const result = commitPreparedPortableImport({
          root: f.root,
          prepared,
          admittedAt: "2026-02-01T00:00:02.000Z",
        });
        const before = fs.readFileSync(
          path.join(f.root, ".transactions", "journal.jsonl"),
        );
        const entry = readPortableOperationSnapshot(f.root).imports[0]!;
        const after = fs.readFileSync(
          path.join(f.root, ".transactions", "journal.jsonl"),
        );
        assert.eq(after.toString("hex"), before.toString("hex"));
        assert.eq(entry.transactionId, result.transactionId);
        assert.eq(
          entry.id,
          HEX(
            canonical({
              domain: "memori-portable-import-activity-id/1",
              transactionId: result.transactionId,
            }),
          ),
        );
        assert.eq(entry.state, "committed");
        assert.eq(Object.keys(entry), [
          "kind",
          "id",
          "transactionId",
          "planHash",
          "state",
          "preparedAt",
          "admittedAt",
          "committedAt",
        ]);
        assert.ok(!JSON.stringify(entry).includes("sourceHash"));
        assert.ok(Object.isFrozen(entry));
      } finally {
        f.cleanup();
      }
    });

    it("retains the newest 32 compacted outcomes in durable order with no fabricated times", () => {
      const f = fixture();
      try {
        const outcomes = Array.from({ length: 32 }, (_, index) => ({
          transactionId: `ptx_${index.toString(16).padStart(32, "0")}`,
          planHash: HEX(`plan-${index}`),
        }));
        writeJournal(f.root, checkpoint(outcomes));
        const imports = readPortableOperationSnapshot(f.root).imports;
        assert.eq(imports.length, 32);
        assert.eq(imports[0]!.transactionId, outcomes[0]!.transactionId);
        assert.eq(imports[31]!.transactionId, outcomes[31]!.transactionId);
        assert.ok(imports[0]!.id !== imports[1]!.id);
        for (const entry of imports) {
          assert.eq(entry.state, "compacted_outcome");
          assert.eq(Object.keys(entry), [
            "kind",
            "id",
            "transactionId",
            "planHash",
            "state",
          ]);
        }
      } finally {
        f.cleanup();
      }
    });

    it("rejects duplicate checkpoint plan identities but keeps valid un-compacted same-plan transactions distinct", () => {
      const f = fixture();
      try {
        const planHash = HEX("shared-plan");
        writeJournal(
          f.root,
          checkpoint([
            { transactionId: `ptx_${"a".repeat(32)}`, planHash },
            { transactionId: `ptx_${"b".repeat(32)}`, planHash },
          ]),
        );
        assert.eq(rejectedSnapshot(f.root).code, "invalid_journal");

        fs.rmSync(path.join(f.root, ".transactions"), {
          recursive: true,
          force: true,
        });
        const exported = preparePortableExport({
          root: f.root,
          directory: f.transfer,
          filename: "same-plan.mem",
          preparedAt: "2026-02-01T00:00:00.000Z",
        });
        commitPortableExportFile(exported);
        for (let index = 0; index < 2; index++) {
          const prepared = preparePortableImport({
            root: f.root,
            directory: f.transfer,
            filename: "same-plan.mem",
            preparedAt: `2026-02-01T00:00:0${index + 1}.000Z`,
          });
          commitPreparedPortableImport({
            root: f.root,
            prepared,
            admittedAt: `2026-02-01T00:00:0${index + 3}.000Z`,
          });
        }
        const journal = path.join(f.root, ".transactions", "journal.jsonl");
        const rows = fs
          .readFileSync(journal, "utf8")
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        assert.eq(
          rows.map((row) => row.type),
          ["checkpoint", "intent", "commit"],
        );
        rows[1]!.planHash = rows[0]!.planHash;
        rows[2]!.intentHash = HEX(canonical(rows[1]));
        fs.writeFileSync(
          journal,
          `${rows.map((row) => canonical(row)).join("\n")}\n`,
          { mode: 0o600 },
        );
        const imports = readPortableOperationSnapshot(f.root).imports;
        assert.eq(imports.length, 2);
        assert.ok(imports[0]!.id !== imports[1]!.id);
        assert.eq(imports[0]!.planHash, imports[1]!.planHash);
      } finally {
        f.cleanup();
      }
    });

    it("projects actual pending and cleanup-pending stages without mutating them", () => {
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        renameSync: typeof fs.renameSync;
        rmdirSync: typeof fs.rmdirSync;
      };
      const originalRename = mutableFs.renameSync;
      const originalRmdir = mutableFs.rmdirSync;
      for (const state of ["pending", "cleanup_pending"] as const) {
        const f = fixture();
        try {
          const exported = preparePortableExport({
            root: f.root,
            directory: f.transfer,
            filename: `${state}.mem`,
            preparedAt: "2026-02-01T00:00:00.000Z",
          });
          commitPortableExportFile(exported);
          const prepared = preparePortableImport({
            root: f.root,
            directory: f.transfer,
            filename: `${state}.mem`,
            preparedAt: "2026-02-01T00:00:01.000Z",
          });
          let injected = false;
          if (state === "pending") {
            mutableFs.renameSync = ((
              oldPath: fs.PathLike,
              newPath: fs.PathLike,
            ) => {
              if (
                !injected &&
                String(newPath) === path.join(f.root, "manifest.json")
              ) {
                injected = true;
                throw new Error("SECRET_PENDING_MARKER");
              }
              return originalRename(oldPath, newPath);
            }) as typeof fs.renameSync;
          } else {
            mutableFs.rmdirSync = ((target: fs.PathLike) => {
              if (!injected && /[/\\]ptx_[0-9a-f]{32}$/.test(String(target))) {
                injected = true;
                throw new Error("SECRET_CLEANUP_MARKER");
              }
              return originalRmdir(target);
            }) as typeof fs.rmdirSync;
          }
          syncBuiltinESMExports();
          if (state === "pending") {
            const error = rejectedSnapshotCommit(() =>
              commitPreparedPortableImport({
                root: f.root,
                prepared,
                admittedAt: "2026-02-01T00:00:02.000Z",
              }),
            );
            assert.eq(error.code, "recovery_pending");
          } else {
            const result = commitPreparedPortableImport({
              root: f.root,
              prepared,
              admittedAt: "2026-02-01T00:00:02.000Z",
            });
            assert.ok(result.cleanupPending);
          }
          assert.ok(injected);
          const transactions = path.join(f.root, ".transactions");
          const before = fs.readdirSync(transactions).sort();
          const entry = readPortableOperationSnapshot(f.root).imports[0]!;
          const after = fs.readdirSync(transactions).sort();
          assert.eq(entry.state, state);
          assert.eq(after, before);
          assert.ok(Object.isFrozen(entry));
        } finally {
          mutableFs.renameSync = originalRename;
          mutableFs.rmdirSync = originalRmdir;
          syncBuiltinESMExports();
          f.cleanup();
        }
      }
    });

    it("fails closed with sanitized errors for noncanonical, conflicting, oversized, and unsafe journals", () => {
      const scenarios: Array<[string, (root: string) => void]> = [
        [
          "noncanonical",
          (root) => {
            const row = checkpoint([
              { transactionId: `ptx_${"1".repeat(32)}`, planHash: HEX("one") },
            ]);
            writeJournal(root, row, ` ${JSON.stringify(row)}\n`);
          },
        ],
        [
          "conflicting",
          (root) => {
            const transactionId = `ptx_${"2".repeat(32)}`;
            writeJournal(
              root,
              checkpoint([
                { transactionId, planHash: HEX("left") },
                { transactionId, planHash: HEX("right") },
              ]),
            );
          },
        ],
        [
          "oversized",
          (root) => {
            writeJournal(root, {}, `${"x".repeat(256 * 1024 + 1)}\n`);
          },
        ],
        [
          "unsafe-mode",
          (root) => {
            const journal = writeJournal(
              root,
              checkpoint([
                {
                  transactionId: `ptx_${"3".repeat(32)}`,
                  planHash: HEX("three"),
                },
              ]),
            );
            fs.chmodSync(journal, 0o644);
          },
        ],
      ];
      for (const [name, arrange] of scenarios) {
        const f = fixture();
        try {
          arrange(f.root);
          const error = rejectedSnapshot(f.root);
          assert.ok(
            error.code === "invalid_journal" ||
              error.code === "invalid_storage" ||
              error.code === "transaction_io" ||
              error.code === "recovery_pending",
            `${name}: unexpected error code ${error.code}`,
          );
          assert.ok(!error.message.includes(f.root), `${name}: leaked root`);
          assert.ok(!error.message.includes("left"), `${name}: leaked left`);
          assert.ok(!error.message.includes("right"), `${name}: leaked right`);
        } finally {
          f.cleanup();
        }
      }
    });
  },
  ["integration", "security"],
);
