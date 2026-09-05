import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { describe, it, assert } from "@memori/testkit";
import {
  BackupStorageError,
  createLocalBackup,
  inspectLocalBackup,
  loadVaultBackup,
  openOrCreateVault,
  parseBackupFileAny,
  publishBackupFileExclusive,
  recordBody,
  serializeBackupFileAny,
  vaultPaths,
  type BackupBundle,
} from "@memori/vault";
import {
  contentHashOf,
  type AccessReceiptV1,
  type AssistantPolicyV1,
  type MemoryRecordV1,
  type OwnerHandoffCreateRequest,
} from "@memori/schema";
import {
  MAX_AUDIT_LOG_FILE_BYTES,
  type BackupAuditEventV1,
  type Tombstone,
} from "@memori/audit";
import { Authority, AuthorityError } from "../apps/daemon/src/authority.ts";
import type { Caller } from "../apps/daemon/src/auth.ts";
import type {
  SearchRequest,
  SearchResult,
} from "../apps/daemon/src/response.ts";
import { isoNow, makeMemory, makePolicy } from "./helpers.ts";

const VAULT_ID = "vault_backup_storage";
const OWNER: Caller = { role: "owner" };

interface Fixture {
  base: string;
  root: string;
  manifest: ReturnType<typeof openOrCreateVault>;
  records: MemoryRecordV1[];
  policies: AssistantPolicyV1[];
  tombstones: Tombstone[];
  receipts: AccessReceiptV1[];
  events: BackupAuditEventV1[];
}

function record(id: string, status: MemoryRecordV1["status"] = "active") {
  const value = makeMemory({
    vaultId: VAULT_ID,
    status,
    title: `Backup storage ${id}`,
    canonicalText: `strict backup storage ${id}`,
  });
  value.id = id;
  value.contentHash = contentHashOf(value);
  return value;
}

function policy(assistantId: string): AssistantPolicyV1 {
  return makePolicy({
    assistantId,
    policyId: `policy_${assistantId}`,
    displayName: `Backup ${assistantId}`,
  });
}

function tombstone(id: string, targetId: string): Tombstone {
  return {
    schemaVersion: 1,
    id,
    targetId,
    kind: "memory",
    reason: "owner requested backup fixture deletion",
    deletedAt: isoNow(),
  };
}

function receipt(id: string): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp: isoNow(),
    assistantId: "assistant_alpha",
    operation: "preview",
    declaredPurpose: "review",
    policyId: "policy_assistant_alpha",
    policyVersion: 1,
    vaultRevision: "7",
    returnedMemoryIds: ["mem_active"],
    returnedVersions: [1],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "a".repeat(64),
    estimatedTokens: 7,
    durationMs: 1,
  };
}

function allEvents(): BackupAuditEventV1[] {
  return [
    {
      event: "quarantine",
      reason: "invalid_record",
      at: isoNow(),
      kind: "memory_record",
    },
    {
      event: "propose",
      at: isoNow(),
      assistantId: "assistant_alpha",
      proposalId: "proposal_alpha",
      operation: "create",
      status: "pending",
      duplicates: 0,
      conflicts: 0,
      durationMs: 1,
    },
    {
      event: "durable_upsert",
      at: isoNow(),
      memoryId: "mem_active",
      version: 1,
      contentHash: "b".repeat(64),
    },
    {
      event: "delete_memory",
      at: isoNow(),
      memoryId: "mem_deleted",
      tombstoned: true,
      alreadyTombstoned: false,
      removedCanonical: true,
      indexPurged: true,
      cleanupPending: false,
    },
    {
      event: "create_policy",
      at: isoNow(),
      assistantId: "assistant_alpha",
    },
    { event: "index_rebuild", at: isoNow(), entries: 2 },
  ];
}

function writeJsonl(file: string, rows: readonly unknown[]): void {
  fs.writeFileSync(
    file,
    rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
    "utf8",
  );
}

// The loader canonicalizes parsed rows to sorted keys, so parsed objects must
// be compared semantically rather than through insertion-order JSON bytes.
function canonical(value: unknown): string {
  if (value === null) return "null";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  if (typeof value !== "object") throw new Error("test value is not JSON");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(",")}}`;
}

function writeRecord(root: string, value: MemoryRecordV1): void {
  fs.writeFileSync(
    path.join(vaultPaths(root).memories, `${value.id}.md`),
    `---\nid: ${value.id}\n---\n${recordBody(value)}\n`,
    "utf8",
  );
}

function fixture(prefix = "memori-backup-storage-"): Fixture {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = path.join(base, "vault with spaces Ω");
  const manifest = openOrCreateVault(root, VAULT_ID);
  manifest.indexRevision = 7;
  manifest.updatedAt = isoNow();
  fs.writeFileSync(
    path.join(root, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );
  const records = [
    record("mem_active"),
    record("mem_superseded", "superseded"),
    record("mem_deleted"),
  ];
  for (const value of records) writeRecord(root, value);
  const policies = [policy("assistant_zed"), policy("assistant_alpha")];
  for (const value of policies)
    fs.writeFileSync(
      path.join(
        vaultPaths(root).assistants,
        `${value.assistantId}.policy.json`,
      ),
      JSON.stringify(value, null, 2),
      "utf8",
    );
  const tombstones = [
    tombstone("tomb_first", "mem_deleted"),
    tombstone("tomb_repeat", "mem_deleted"),
  ];
  const receipts = [receipt("receipt_first"), receipt("receipt_second")];
  const events = allEvents();
  writeJsonl(path.join(vaultPaths(root).audit, "tombstones.jsonl"), tombstones);
  writeJsonl(path.join(vaultPaths(root).audit, "receipts.jsonl"), receipts);
  writeJsonl(path.join(vaultPaths(root).audit, "events.jsonl"), events);
  return {
    base,
    root,
    manifest,
    records,
    policies,
    tombstones,
    receipts,
    events,
  };
}

function expectStorageError(
  operation: () => unknown,
  code?: string,
): BackupStorageError {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof BackupStorageError))
    throw new Error("expected BackupStorageError");
  if (code !== undefined) assert.eq(caught.code, code);
  assert.ok(!caught.message.includes(VAULT_ID));
  assert.ok(!caught.message.includes("SECRET_BACKUP_STORAGE"));
  return caught;
}

function cleanup(f: Fixture): void {
  fs.rmSync(f.base, { recursive: true, force: true });
}

function bundleForPublication(): BackupBundle {
  const f = fixture("memori-backup-publication-source-");
  try {
    return loadVaultBackup(f.root);
  } finally {
    cleanup(f);
  }
}

function backupHash(bundle: BackupBundle): string {
  return createHash("sha256")
    .update(serializeBackupFileAny(bundle))
    .digest("hex");
}

describe(
  "strict live-vault backup loading",
  () => {
    it("loads deterministic complete authority without mutating the source", () => {
      const f = fixture();
      try {
        const before = fs.readFileSync(
          path.join(vaultPaths(f.root).audit, "tombstones.jsonl"),
        );
        const first = loadVaultBackup(f.root);
        const second = loadVaultBackup(f.root);
        assert.eq(first, second);
        assert.eq(
          first.records.map((value) => value.id),
          ["mem_active", "mem_superseded"],
        );
        assert.eq(
          first.policies.map((value) => value.assistantId),
          ["assistant_alpha", "assistant_zed"],
        );
        assert.eq(
          first.tombstones.map((value) => value.id),
          ["tomb_first", "tomb_repeat"],
        );
        assert.eq(
          first.audit.receipts.map((value) => value.id),
          f.receipts.map((value) => value.id),
        );
        assert.eq(
          first.audit.events.map((value) => value.event),
          f.events.map((value) => value.event),
        );
        assert.eq(
          Buffer.from(serializeBackupFileAny(first)).toString("hex"),
          Buffer.from(serializeBackupFileAny(second)).toString("hex"),
        );
        assert.eq(backupHash(first), backupHash(second));
        assert.eq(
          fs
            .readFileSync(
              path.join(vaultPaths(f.root).audit, "tombstones.jsonl"),
            )
            .toString("hex"),
          before.toString("hex"),
        );
        assert.eq(fs.readdirSync(vaultPaths(f.root).quarantine), []);
      } finally {
        cleanup(f);
      }
    });

    it("allows each audit log to be independently absent", () => {
      const f = fixture();
      try {
        for (const name of [
          "tombstones.jsonl",
          "receipts.jsonl",
          "events.jsonl",
        ])
          fs.unlinkSync(path.join(vaultPaths(f.root).audit, name));
        const loaded = loadVaultBackup(f.root);
        assert.eq(loaded.tombstones, []);
        assert.eq(loaded.audit, { receipts: [], events: [] });
      } finally {
        cleanup(f);
      }
    });

    it("rejects malformed, wrongly bound, and unknown included authority", () => {
      const cases: Array<(f: Fixture) => void> = [
        (f) => {
          const value = f.records[0]!;
          value.canonicalText = "SECRET_BACKUP_STORAGE";
          writeRecord(f.root, value);
        },
        (f) =>
          fs.renameSync(
            path.join(vaultPaths(f.root).memories, "mem_active.md"),
            path.join(vaultPaths(f.root).memories, "alias.md"),
          ),
        (f) =>
          fs.writeFileSync(
            path.join(vaultPaths(f.root).assistants, "unknown.txt"),
            "SECRET_BACKUP_STORAGE",
          ),
        (f) =>
          fs.writeFileSync(
            path.join(vaultPaths(f.root).audit, "unknown.jsonl"),
            "{}\n",
          ),
      ];
      for (const mutate of cases) {
        const f = fixture();
        try {
          mutate(f);
          expectStorageError(() => loadVaultBackup(f.root));
          assert.eq(fs.readdirSync(vaultPaths(f.root).quarantine), []);
        } finally {
          cleanup(f);
        }
      }
    });

    it("validates tombstoned residual records before suppressing them", () => {
      const f = fixture();
      try {
        const deleted = f.records.find((value) => value.id === "mem_deleted")!;
        deleted.canonicalText = "SECRET_BACKUP_STORAGE";
        writeRecord(f.root, deleted);
        expectStorageError(() => loadVaultBackup(f.root), "invalid_records");
        assert.ok(
          fs.existsSync(
            path.join(vaultPaths(f.root).memories, "mem_deleted.md"),
          ),
        );
        assert.eq(fs.readdirSync(vaultPaths(f.root).quarantine), []);
      } finally {
        cleanup(f);
      }
    });

    it("rejects duplicate log identities, future receipts, unsupported events, and partial tails", () => {
      const mutations: Array<(f: Fixture) => void> = [
        (f) =>
          writeJsonl(path.join(vaultPaths(f.root).audit, "tombstones.jsonl"), [
            f.tombstones[0],
            f.tombstones[0],
          ]),
        (f) =>
          writeJsonl(path.join(vaultPaths(f.root).audit, "receipts.jsonl"), [
            f.receipts[0],
            f.receipts[0],
          ]),
        (f) =>
          writeJsonl(path.join(vaultPaths(f.root).audit, "receipts.jsonl"), [
            { ...f.receipts[0], vaultRevision: "8" },
          ]),
        (f) =>
          writeJsonl(path.join(vaultPaths(f.root).audit, "events.jsonl"), [
            { event: "forged_unknown", secret: "SECRET_BACKUP_STORAGE" },
          ]),
        (f) =>
          fs.writeFileSync(
            path.join(vaultPaths(f.root).audit, "events.jsonl"),
            JSON.stringify(f.events[0]),
            "utf8",
          ),
      ];
      for (const mutate of mutations) {
        const f = fixture();
        try {
          mutate(f);
          expectStorageError(() => loadVaultBackup(f.root));
        } finally {
          cleanup(f);
        }
      }
    });

    it("rejects symlinked included files and required directories without following", () => {
      const f = fixture();
      try {
        const sentinel = path.join(f.base, "SECRET_BACKUP_STORAGE_SENTINEL");
        fs.writeFileSync(sentinel, "UNCHANGED", "utf8");
        const manifestPath = path.join(f.root, "manifest.json");
        fs.unlinkSync(manifestPath);
        fs.symlinkSync(sentinel, manifestPath);
        expectStorageError(() => loadVaultBackup(f.root));
        assert.eq(fs.readFileSync(sentinel, "utf8"), "UNCHANGED");
      } finally {
        cleanup(f);
      }
      const second = fixture();
      try {
        const memories = vaultPaths(second.root).memories;
        fs.rmSync(memories, { recursive: true });
        fs.symlinkSync(second.base, memories, "dir");
        expectStorageError(() => loadVaultBackup(second.root));
      } finally {
        cleanup(second);
      }
    });

    it("rejects excluded metadata misplaced inside the strict audit authority", () => {
      const f = fixture();
      try {
        const sentinel = path.join(f.base, "SECRET_BACKUP_STORAGE_OUTCOME");
        fs.writeFileSync(sentinel, "UNCHANGED", "utf8");
        fs.symlinkSync(
          sentinel,
          path.join(
            vaultPaths(f.root).audit,
            ".portable-export-outcomes.jsonl",
          ),
        );
        expectStorageError(() => loadVaultBackup(f.root), "invalid_audit");
        assert.eq(fs.readFileSync(sentinel, "utf8"), "UNCHANGED");
      } finally {
        cleanup(f);
      }
    });

    it("detects a same-inode manifest mutation at final revalidation", () => {
      const f = fixture();
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      const manifestPath = path.join(f.root, "manifest.json");
      let manifestStats = 0;
      try {
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          if (String(candidate) === manifestPath && ++manifestStats === 3)
            fs.appendFileSync(manifestPath, " ");
          return originalLstat(candidate, options as never);
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        expectStorageError(() => loadVaultBackup(f.root), "storage_changed");
        assert.ok(manifestStats >= 3);
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        cleanup(f);
      }
    });

    it("loads modern owner audit events from disk strictly", () => {
      const modern: BackupAuditEventV1[] = [
        {
          event: "owner_memory_mutation",
          mutationId: "mut_create_1",
          operation: "create",
          memoryId: "mem_active",
          version: 1,
          contentHash: "c".repeat(64),
          at: isoNow(),
        },
        {
          event: "owner_memory_mutation",
          mutationId: "mut_expire_1",
          operation: "expire",
          targetMemoryId: "mem_superseded",
          memoryId: "mem_superseded",
          version: 2,
          contentHash: "d".repeat(64),
          at: isoNow(),
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_alpha",
          decision: "merge",
          operation: "update",
          status: "merged",
          decisionNotePresent: false,
          memoryId: "mem_active",
          version: 3,
          contentHash: "e".repeat(64),
          duplicateIds: ["mem_deleted"],
        },
        {
          event: "owner_assistant_mutation",
          mutationId: "amut_rotate_1",
          operation: "rotate_credential",
          assistantId: "assistant_alpha",
          at: isoNow(),
        },
      ];
      const f = fixture();
      try {
        writeJsonl(path.join(vaultPaths(f.root).audit, "events.jsonl"), modern);
        const loaded = loadVaultBackup(f.root);
        assert.eq(canonical(loaded.audit.events), canonical(modern));
        assert.eq(
          Buffer.from(serializeBackupFileAny(loaded)).toString("hex"),
          Buffer.from(serializeBackupFileAny(loadVaultBackup(f.root))).toString(
            "hex",
          ),
        );
      } finally {
        cleanup(f);
      }

      const malformed: Record<string, unknown>[] = [
        {
          event: "owner_memory_mutation",
          mutationId: "mut_bad",
          operation: "create",
          targetMemoryId: "mem_active",
          memoryId: "mem_active",
          version: 1,
          contentHash: "c".repeat(64),
          at: isoNow(),
        },
        {
          event: "proposal_decision",
          at: isoNow(),
          proposalId: "proposal_bad",
          decision: "approve",
          operation: "create",
          status: "approved",
          decisionNotePresent: false,
          version: 1,
        },
        {
          event: "owner_assistant_mutation",
          mutationId: "amut_bad",
          operation: "rotate",
          assistantId: "assistant_alpha",
          at: isoNow(),
        },
      ];
      for (const row of malformed) {
        const f2 = fixture();
        try {
          writeJsonl(path.join(vaultPaths(f2.root).audit, "events.jsonl"), [
            row,
          ]);
          expectStorageError(() => loadVaultBackup(f2.root), "invalid_events");
        } finally {
          cleanup(f2);
        }
      }
    });

    it("backs up a vault with any combination of excluded runtime mutation registries", () => {
      const registryRows = (): Record<string, unknown>[] => [
        {
          mutationId: "mut_registry_probe",
          requestHash: "f".repeat(64),
          operation: "create",
          status: "committed",
          memoryId: "mem_active",
          version: 1,
          appliedAt: isoNow(),
          tokenPath: "SECRET_BACKUP_REGISTRY_TOKENPATH",
          credentialRotated: true,
          handoffId: "SECRET_HANDOFF_ID_PROBE",
        },
      ];
      for (const names of [
        ["mutations.jsonl"],
        ["assistant-mutations.jsonl"],
        ["handoff-mutations.jsonl"],
        ["mutations.jsonl", "assistant-mutations.jsonl"],
        [
          "mutations.jsonl",
          "assistant-mutations.jsonl",
          "handoff-mutations.jsonl",
        ],
      ] as const) {
        const f = fixture();
        try {
          for (const name of names)
            writeJsonl(
              path.join(vaultPaths(f.root).audit, name),
              registryRows(),
            );
          assert.eq(
            fs.readdirSync(vaultPaths(f.root).audit).sort(),
            [
              "events.jsonl",
              "receipts.jsonl",
              "tombstones.jsonl",
              ...names,
            ].sort(),
          );
          const loaded = loadVaultBackup(f.root);
          const without = loadVaultBackup(f.root);
          assert.eq(loaded, without);
          assert.eq(
            loaded.audit.events.map((value) => value.event),
            f.events.map((value) => value.event),
          );
          const bytes = Buffer.from(serializeBackupFileAny(loaded)).toString(
            "utf8",
          );
          assert.ok(!bytes.includes("SECRET_BACKUP_REGISTRY_TOKENPATH"));
          assert.ok(!bytes.includes("mut_registry_probe"));
          assert.ok(!bytes.includes("credentialRotated"));
          assert.ok(!bytes.includes("SECRET_HANDOFF_ID_PROBE"));
          const publication = createLocalBackup(f.root, "registries.mbak");
          assert.eq(publication.vaultId, VAULT_ID);
        } finally {
          cleanup(f);
        }
      }
    });

    it("rejects an excluded registry owned by another user", () => {
      if (process.platform === "win32" || process.getuid === undefined) return;
      const f = fixture();
      const target = path.join(vaultPaths(f.root).audit, "mutations.jsonl");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        lstatSync: typeof fs.lstatSync;
      };
      const originalLstat = mutableFs.lstatSync;
      try {
        fs.writeFileSync(target, "{}\n", "utf8");
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          const stats = originalLstat(candidate, options as never);
          if (String(candidate) !== target) return stats;
          return new Proxy(stats, {
            get(value, property, receiver) {
              if (property === "uid") return BigInt(process.getuid!() + 1);
              return Reflect.get(value, property, receiver);
            },
          });
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        expectStorageError(() => loadVaultBackup(f.root), "invalid_storage");
      } finally {
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        cleanup(f);
      }
    });

    it("charges excluded registry sizes to the aggregate source budget", () => {
      const f = fixture();
      try {
        for (let index = 0; index < 1_600; index += 1) {
          const value = makeMemory({
            vaultId: VAULT_ID,
            title: `Aggregate budget ${index}`,
            canonicalText: "x".repeat(31_000),
          });
          value.id = `mem_aggregate_${String(index).padStart(3, "0")}`;
          value.contentHash = contentHashOf(value);
          writeRecord(f.root, value);
        }
        for (const name of [
          "mutations.jsonl",
          "assistant-mutations.jsonl",
          "handoff-mutations.jsonl",
        ] as const) {
          const target = path.join(vaultPaths(f.root).audit, name);
          fs.writeFileSync(target, "", "utf8");
          fs.truncateSync(target, MAX_AUDIT_LOG_FILE_BYTES);
        }
        expectStorageError(() => loadVaultBackup(f.root), "source_limit");
      } finally {
        cleanup(f);
      }
    });

    it("rejects tampered excluded runtime mutation registries without following", () => {
      const sentinelValue = "REGISTRY_SENTINEL_UNCHANGED";
      const cases: Array<(f: Fixture) => void> = [
        (f) => {
          const sentinel = path.join(f.base, "registry-sentinel");
          fs.writeFileSync(sentinel, sentinelValue, "utf8");
          fs.symlinkSync(
            sentinel,
            path.join(vaultPaths(f.root).audit, "mutations.jsonl"),
          );
        },
        (f) => {
          const sentinel = path.join(f.base, "registry-sentinel");
          fs.writeFileSync(sentinel, sentinelValue, "utf8");
          fs.symlinkSync(
            sentinel,
            path.join(vaultPaths(f.root).audit, "handoff-mutations.jsonl"),
          );
        },
        (f) =>
          fs.mkdirSync(
            path.join(vaultPaths(f.root).audit, "assistant-mutations.jsonl"),
          ),
        (f) =>
          fs.mkdirSync(
            path.join(vaultPaths(f.root).audit, "handoff-mutations.jsonl"),
          ),
        (f) => {
          const target = path.join(vaultPaths(f.root).audit, "mutations.jsonl");
          fs.writeFileSync(target, "{}\n", "utf8");
          fs.truncateSync(target, MAX_AUDIT_LOG_FILE_BYTES + 1);
        },
        (f) => {
          const target = path.join(
            vaultPaths(f.root).audit,
            "handoff-mutations.jsonl",
          );
          fs.writeFileSync(target, "{}\n", "utf8");
          fs.truncateSync(target, MAX_AUDIT_LOG_FILE_BYTES + 1);
        },
        (f) => {
          const target = path.join(
            vaultPaths(f.root).audit,
            "assistant-mutations.jsonl",
          );
          fs.writeFileSync(target, "{}\n", "utf8");
          fs.linkSync(target, path.join(f.base, "hardlink-partner"));
        },
        (f) => {
          const target = path.join(
            vaultPaths(f.root).audit,
            "handoff-mutations.jsonl",
          );
          fs.writeFileSync(target, "{}\n", "utf8");
          fs.linkSync(target, path.join(f.base, "hardlink-partner-handoff"));
        },
        (f) =>
          fs.writeFileSync(
            path.join(vaultPaths(f.root).audit, "mutations.jsonl.link"),
            "{}\n",
            "utf8",
          ),
        (f) =>
          fs.writeFileSync(
            path.join(vaultPaths(f.root).audit, "handoff-mutations.jsonl.link"),
            "{}\n",
            "utf8",
          ),
        (f) => {
          for (const name of [
            "mutations.jsonl",
            "assistant-mutations.jsonl",
            "handoff-mutations.jsonl",
          ] as const)
            fs.writeFileSync(
              path.join(vaultPaths(f.root).audit, name),
              "{}\n",
              "utf8",
            );
          fs.writeFileSync(
            path.join(vaultPaths(f.root).audit, "extra-unknown.jsonl"),
            "{}\n",
            "utf8",
          );
        },
      ];
      for (const mutate of cases) {
        const f = fixture();
        try {
          mutate(f);
          expectStorageError(() => loadVaultBackup(f.root));
          const sentinel = path.join(f.base, "registry-sentinel");
          if (fs.existsSync(sentinel))
            assert.eq(fs.readFileSync(sentinel, "utf8"), sentinelValue);
        } finally {
          cleanup(f);
        }
      }
    });

    it("rejects a replaced registry or changed audit inventory at revalidation", () => {
      const registryPath = (f: Fixture, name = "mutations.jsonl"): string =>
        path.join(vaultPaths(f.root).audit, name);
      const mutate = (
        f: Fixture,
        onSecondStat: (target: string) => void,
        target = registryPath(f),
      ): void => {
        const mutableFs = createRequire(import.meta.url)("node:fs") as {
          lstatSync: typeof fs.lstatSync;
        };
        const originalLstat = mutableFs.lstatSync;
        let stats = 0;
        mutableFs.lstatSync = ((
          candidate: fs.PathLike,
          options?: fs.StatOptions,
        ) => {
          if (String(candidate) === target && ++stats === 2)
            onSecondStat(target);
          return originalLstat(candidate, options as never);
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        try {
          expectStorageError(() => loadVaultBackup(f.root), "storage_changed");
          assert.ok(stats >= 2);
        } finally {
          mutableFs.lstatSync = originalLstat;
          syncBuiltinESMExports();
        }
      };

      const replaced = fixture();
      try {
        fs.writeFileSync(registryPath(replaced), "{}\n", "utf8");
        mutate(replaced, (target) => fs.appendFileSync(target, " "));
      } finally {
        cleanup(replaced);
      }

      const replacedHandoff = fixture();
      try {
        const handoffTarget = registryPath(
          replacedHandoff,
          "handoff-mutations.jsonl",
        );
        fs.writeFileSync(handoffTarget, "{}\n", "utf8");
        mutate(
          replacedHandoff,
          (target) => fs.appendFileSync(target, " "),
          handoffTarget,
        );
      } finally {
        cleanup(replacedHandoff);
      }

      const inventory = fixture();
      try {
        fs.writeFileSync(registryPath(inventory), "{}\n", "utf8");
        mutate(inventory, () =>
          fs.writeFileSync(
            path.join(vaultPaths(inventory.root).audit, "late-arrival.jsonl"),
            "{}\n",
            "utf8",
          ),
        );
      } finally {
        cleanup(inventory);
      }
    });
  },
  ["integration", "security"],
);

describe(
  "private backup directory initialization",
  () => {
    it("never follows or chmods a pre-existing backups symlink", () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-init-link-"),
      );
      const root = path.join(base, "vault");
      const outside = path.join(base, "outside");
      fs.mkdirSync(root);
      fs.mkdirSync(outside);
      if (process.platform !== "win32") fs.chmodSync(outside, 0o755);
      fs.writeFileSync(path.join(outside, "sentinel"), "OUTSIDE_UNCHANGED");
      fs.symlinkSync(outside, path.join(root, "backups"), "dir");
      const beforeMode = fs.statSync(outside).mode & 0o7777;
      try {
        assert.throws(() => {
          openOrCreateVault(root, VAULT_ID);
        });
        assert.ok(!fs.existsSync(path.join(root, "manifest.json")));
        assert.eq(fs.statSync(outside).mode & 0o7777, beforeMode);
        assert.eq(
          fs.readFileSync(path.join(outside, "sentinel"), "utf8"),
          "OUTSIDE_UNCHANGED",
        );
        assert.ok(fs.lstatSync(path.join(root, "backups")).isSymbolicLink());
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });

    it("migrates an exact owner legacy backup directory through its descriptor", () => {
      const f = fixture("memori-backup-legacy-mode-");
      try {
        if (process.platform !== "win32") {
          fs.chmodSync(vaultPaths(f.root).backups, 0o755);
          openOrCreateVault(f.root, "ignored_existing_identity");
          assert.eq(
            fs.statSync(vaultPaths(f.root).backups).mode & 0o7777,
            0o700,
          );
          fs.chmodSync(vaultPaths(f.root).backups, 0o755);
          const publication = createLocalBackup(f.root, "legacy.mbak");
          assert.eq(publication.filename, "legacy.mbak");
          assert.eq(
            fs.statSync(vaultPaths(f.root).backups).mode & 0o7777,
            0o700,
          );
        }
      } finally {
        cleanup(f);
      }
    });
  },
  ["integration", "security"],
);

describe(
  "private exclusive backup publication",
  () => {
    it("publishes canonical bytes once with a private mode and no temp residue", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori backup output "),
      );
      try {
        if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
        const filename = "résumé 記憶.mbak";
        const result = publishBackupFileExclusive(directory, filename, bundle);
        const target = path.join(directory, filename);
        const bytes = fs.readFileSync(target);
        assert.eq(parseBackupFileAny(bytes), bundle);
        assert.eq(
          bytes.toString("hex"),
          Buffer.from(serializeBackupFileAny(bundle)).toString("hex"),
        );
        assert.eq(result, {
          filename,
          vaultId: VAULT_ID,
          sourceRevision: 7,
          byteLength: bytes.length,
          fileHash: backupHash(bundle),
        });
        const stats = fs.statSync(target);
        if (process.platform !== "win32") assert.eq(stats.mode & 0o7777, 0o600);
        assert.eq(stats.nlink, 1);
        assert.eq(fs.readdirSync(directory), [filename]);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("rejects unsafe leaves, insecure parents, and every existing target", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-exclusive-"),
      );
      try {
        if (process.platform !== "win32") {
          fs.chmodSync(directory, 0o755);
          expectStorageError(
            () => publishBackupFileExclusive(directory, "private.mbak", bundle),
            "invalid_parent",
          );
          fs.chmodSync(directory, 0o700);
        }
        for (const filename of [
          "../escape.mbak",
          "/absolute.mbak",
          "nested/file.mbak",
          "nested\\file.mbak",
          "CON.mbak",
          ".mbak",
          "trail .mbak",
          "bad\n.mbak",
          "not-backup.mem",
        ])
          expectStorageError(() =>
            publishBackupFileExclusive(directory, filename, bundle),
          );

        fs.writeFileSync(path.join(directory, "existing.mbak"), "UNCHANGED");
        expectStorageError(
          () => publishBackupFileExclusive(directory, "existing.mbak", bundle),
          "target_exists",
        );
        assert.eq(
          fs.readFileSync(path.join(directory, "existing.mbak"), "utf8"),
          "UNCHANGED",
        );
        const sentinel = path.join(directory, "sentinel");
        fs.writeFileSync(sentinel, "EXTERNAL_UNCHANGED");
        fs.symlinkSync(sentinel, path.join(directory, "linked.mbak"));
        expectStorageError(
          () => publishBackupFileExclusive(directory, "linked.mbak", bundle),
          "target_exists",
        );
        assert.eq(fs.readFileSync(sentinel, "utf8"), "EXTERNAL_UNCHANGED");
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("completes partial writes and cleans exact owned state after write faults", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-write-fault-"),
      );
      if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        writeSync: typeof fs.writeSync;
      };
      const originalWrite = mutableFs.writeSync;
      try {
        mutableFs.writeSync = ((
          descriptor: number,
          buffer: Uint8Array,
          offset?: number,
          length?: number,
          position?: number | null,
        ) =>
          originalWrite(
            descriptor,
            buffer,
            offset ?? 0,
            Math.max(1, Math.floor((length ?? buffer.byteLength) / 3)),
            position ?? null,
          )) as typeof fs.writeSync;
        syncBuiltinESMExports();
        publishBackupFileExclusive(directory, "partial.mbak", bundle);
        assert.eq(
          parseBackupFileAny(
            fs.readFileSync(path.join(directory, "partial.mbak")),
          ).manifest.vaultId,
          VAULT_ID,
        );

        mutableFs.writeSync = (() => 0) as typeof fs.writeSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => publishBackupFileExclusive(directory, "zero.mbak", bundle),
          "write_failed",
        );
        assert.ok(!fs.existsSync(path.join(directory, "zero.mbak")));
        assert.ok(
          !fs.readdirSync(directory).some((name) => name.endsWith(".tmp")),
        );
      } finally {
        mutableFs.writeSync = originalWrite;
        syncBuiltinESMExports();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("rolls back the exact linked target after a post-link failure", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-post-link-"),
      );
      if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        fsyncSync: typeof fs.fsyncSync;
      };
      const originalFsync = mutableFs.fsyncSync;
      const target = path.join(directory, "rollback.mbak");
      let injected = false;
      try {
        mutableFs.fsyncSync = ((descriptor: number): void => {
          if (!injected && fs.existsSync(target)) {
            injected = true;
            throw new Error("SECRET_BACKUP_STORAGE_FSYNC");
          }
          originalFsync(descriptor);
        }) as typeof fs.fsyncSync;
        syncBuiltinESMExports();
        expectStorageError(() =>
          publishBackupFileExclusive(directory, "rollback.mbak", bundle),
        );
        assert.ok(injected);
        assert.ok(!fs.existsSync(target));
        assert.ok(
          !fs.readdirSync(directory).some((name) => name.endsWith(".tmp")),
        );
      } finally {
        mutableFs.fsyncSync = originalFsync;
        syncBuiltinESMExports();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("detects temp mutation and preserves a replacement target outside rollback authority", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-replacement-"),
      );
      if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        linkSync: typeof fs.linkSync;
        unlinkSync: typeof fs.unlinkSync;
      };
      const originalLink = mutableFs.linkSync;
      const originalUnlink = mutableFs.unlinkSync;
      try {
        let mutated = false;
        mutableFs.linkSync = ((
          existingPath: fs.PathLike,
          newPath: fs.PathLike,
        ) => {
          const bytes = fs.readFileSync(existingPath);
          bytes[bytes.length - 1] = bytes[bytes.length - 1] === 0 ? 1 : 0;
          fs.writeFileSync(existingPath, bytes);
          mutated = true;
          originalLink(existingPath, newPath);
        }) as typeof fs.linkSync;
        syncBuiltinESMExports();
        expectStorageError(() =>
          publishBackupFileExclusive(directory, "mutated.mbak", bundle),
        );
        assert.ok(mutated);
        assert.ok(!fs.existsSync(path.join(directory, "mutated.mbak")));
        assert.ok(
          !fs.readdirSync(directory).some((name) => name.endsWith(".tmp")),
        );

        mutableFs.linkSync = originalLink;
        const target = path.join(directory, "replacement.mbak");
        const replacement = "EXTERNAL_REPLACEMENT_MUST_SURVIVE";
        let replaced = false;
        mutableFs.unlinkSync = ((candidate: fs.PathLike): void => {
          if (
            !replaced &&
            String(candidate).endsWith(".tmp") &&
            fs.existsSync(target)
          ) {
            replaced = true;
            originalUnlink(target);
            fs.writeFileSync(target, replacement, "utf8");
          }
          originalUnlink(candidate);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectStorageError(() =>
          publishBackupFileExclusive(directory, "replacement.mbak", bundle),
        );
        assert.ok(replaced);
        assert.eq(fs.readFileSync(target, "utf8"), replacement);
        assert.ok(
          !fs.readdirSync(directory).some((name) => name.endsWith(".tmp")),
        );
      } finally {
        mutableFs.linkSync = originalLink;
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("treats final parent close as part of publication and rolls back", () => {
      const bundle = bundleForPublication();
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-backup-close-fault-"),
      );
      if (process.platform !== "win32") fs.chmodSync(directory, 0o700);
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
        closeSync: typeof fs.closeSync;
      };
      const originalOpen = mutableFs.openSync;
      const originalClose = mutableFs.closeSync;
      let parentDescriptor = -1;
      let injected = false;
      try {
        mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
          const descriptor = originalOpen(...args);
          if (
            String(args[0]) === directory &&
            typeof args[1] === "number" &&
            (args[1] & fs.constants.O_DIRECTORY) !== 0
          )
            parentDescriptor = descriptor;
          return descriptor;
        }) as typeof fs.openSync;
        mutableFs.closeSync = ((descriptor: number): void => {
          if (!injected && descriptor === parentDescriptor) {
            injected = true;
            throw new Error("SECRET_BACKUP_STORAGE_CLOSE");
          }
          originalClose(descriptor);
        }) as typeof fs.closeSync;
        syncBuiltinESMExports();
        expectStorageError(
          () => publishBackupFileExclusive(directory, "close.mbak", bundle),
          "close_failed",
        );
        assert.ok(injected);
        assert.ok(!fs.existsSync(path.join(directory, "close.mbak")));
        assert.ok(
          !fs.readdirSync(directory).some((name) => name.endsWith(".tmp")),
        );
      } finally {
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });

    it("keeps the original root and backup inode bound across load and publication", () => {
      const f = fixture("memori-backup-root-swap-");
      const displaced = path.join(f.base, "displaced-vault");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
        closeSync: typeof fs.closeSync;
      };
      const originalOpen = mutableFs.openSync;
      const originalClose = mutableFs.closeSync;
      let rootOpenCount = 0;
      let loaderRootDescriptor = -1;
      let swapped = false;
      try {
        mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
          const descriptor = originalOpen(...args);
          if (
            String(args[0]) === f.root &&
            typeof args[1] === "number" &&
            (args[1] & fs.constants.O_DIRECTORY) !== 0
          ) {
            rootOpenCount++;
            if (rootOpenCount === 3) loaderRootDescriptor = descriptor;
          }
          return descriptor;
        }) as typeof fs.openSync;
        mutableFs.closeSync = ((descriptor: number): void => {
          if (!swapped && descriptor === loaderRootDescriptor) {
            swapped = true;
            fs.renameSync(f.root, displaced);
            fs.mkdirSync(f.root);
            fs.mkdirSync(vaultPaths(f.root).backups, { mode: 0o700 });
            if (process.platform !== "win32")
              fs.chmodSync(vaultPaths(f.root).backups, 0o700);
          }
          originalClose(descriptor);
        }) as typeof fs.closeSync;
        syncBuiltinESMExports();
        expectStorageError(() =>
          createLocalBackup(f.root, "must-not-publish.mbak"),
        );
        assert.ok(swapped);
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.root).backups, "must-not-publish.mbak"),
          ),
        );
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(displaced).backups, "must-not-publish.mbak"),
          ),
        );
        assert.eq(
          JSON.parse(
            fs.readFileSync(path.join(displaced, "manifest.json"), "utf8"),
          ).vaultId,
          VAULT_ID,
        );
      } finally {
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
        fs.rmSync(f.base, { recursive: true, force: true });
      }
    });

    it("makes every long-held guard close part of publication success", () => {
      for (const guard of ["root", "backups"] as const) {
        for (const timing of ["before", "after"] as const) {
          const f = fixture(`memori-backup-${guard}-${timing}-close-`);
          const mutableFs = createRequire(import.meta.url)("node:fs") as {
            openSync: typeof fs.openSync;
            closeSync: typeof fs.closeSync;
          };
          const originalOpen = mutableFs.openSync;
          const originalClose = mutableFs.closeSync;
          const guardedPath =
            guard === "root" ? f.root : vaultPaths(f.root).backups;
          let guardedOpenCount = 0;
          let guardedDescriptor = -1;
          let injected = false;
          const filename = `${guard}-${timing}.mbak`;
          const sentinel = path.join(vaultPaths(f.root).backups, "sentinel");
          fs.writeFileSync(sentinel, "UNRELATED_UNCHANGED", "utf8");
          try {
            mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
              const descriptor = originalOpen(...args);
              if (
                String(args[0]) === guardedPath &&
                typeof args[1] === "number" &&
                (args[1] & fs.constants.O_DIRECTORY) !== 0
              ) {
                guardedOpenCount++;
                if (guardedOpenCount === 2) guardedDescriptor = descriptor;
              }
              return descriptor;
            }) as typeof fs.openSync;
            mutableFs.closeSync = ((descriptor: number): void => {
              if (!injected && descriptor === guardedDescriptor) {
                injected = true;
                if (timing === "after") originalClose(descriptor);
                throw new Error("SECRET_BACKUP_STORAGE_GUARD_CLOSE");
              }
              originalClose(descriptor);
            }) as typeof fs.closeSync;
            syncBuiltinESMExports();
            expectStorageError(
              () => createLocalBackup(f.root, filename),
              "close_failed",
            );
            assert.ok(injected);
            assert.ok(
              !fs.existsSync(path.join(vaultPaths(f.root).backups, filename)),
            );
            assert.ok(
              !fs
                .readdirSync(vaultPaths(f.root).backups)
                .some((name) => name.endsWith(".tmp")),
            );
            assert.eq(fs.readFileSync(sentinel, "utf8"), "UNRELATED_UNCHANGED");
            assert.throws(() => {
              fs.fstatSync(guardedDescriptor);
            });
          } finally {
            mutableFs.openSync = originalOpen;
            mutableFs.closeSync = originalClose;
            syncBuiltinESMExports();
            fs.rmSync(f.base, { recursive: true, force: true });
          }
        }
      }
    });
  },
  ["integration", "security"],
);

describe(
  "authority backup admission barrier",
  () => {
    it("allows only the owner and returns a content-free local publication receipt", async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-authority-backup-"),
      );
      const root = path.join(base, "live vault with spaces");
      try {
        const authority = new Authority({
          root,
          vaultId: VAULT_ID,
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        fs.rmdirSync(vaultPaths(root).backups);
        assert.eq(authority.backupStatus(OWNER, "not-created.mbak"), {
          status: "unknown",
        });
        assert.ok(!fs.existsSync(vaultPaths(root).backups));
        assert.eq(inspectLocalBackup(root, "not-created.mbak"), undefined);
        const value = record("mem_authority");
        await authority.createDurableRecord(value);
        await assert.rejects(async () => {
          await authority.createBackup(
            {
              role: "assistant",
              assistantId: "assistant_alpha",
              policy: policy("assistant_alpha"),
            },
            "denied.mbak",
          );
        });
        const result = await authority.createBackup(OWNER, "owner backup.mbak");
        assert.eq(result.filename, "owner backup.mbak");
        assert.eq(result.vaultId, VAULT_ID);
        assert.eq(authority.backupStatus(OWNER, "owner backup.mbak"), {
          status: "published",
          publication: result,
        });
        assert.ok(!JSON.stringify(result).includes(root));
        assert.eq(
          parseBackupFileAny(
            fs.readFileSync(
              path.join(vaultPaths(root).backups, "owner backup.mbak"),
            ),
          ).manifest.vaultId,
          VAULT_ID,
        );
        const mode = fs.statSync(vaultPaths(root).backups).mode & 0o7777;
        if (process.platform !== "win32") assert.eq(mode, 0o700);
      } catch (error) {
        if (error instanceof AuthorityError)
          assert.ok(!error.message.includes(root));
        throw error;
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });

    it("closes new admission and drains an already active read through its receipt", async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-authority-backup-drain-"),
      );
      const root = path.join(base, "live vault");
      try {
        const authority = new Authority({
          root,
          vaultId: VAULT_ID,
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        await authority.createDurableRecord(record("mem_barrier"));
        type MutableAuthority = {
          performSearch(
            caller: Caller,
            request: SearchRequest,
          ): Promise<SearchResult>;
        };
        const mutable = authority as unknown as MutableAuthority;
        const originalSearch = mutable.performSearch.bind(authority);
        let releaseRead: (() => void) | undefined;
        let markEntered: (() => void) | undefined;
        const entered = new Promise<void>((resolve) => {
          markEntered = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseRead = resolve;
        });
        mutable.performSearch = async (caller, request) => {
          markEntered!();
          await gate;
          return originalSearch(caller, request);
        };
        const activeRead = authority.search(OWNER, {
          query: "barrier",
          purpose: "review",
        });
        await entered;
        let backupSettled = false;
        const backup = authority
          .createBackup(OWNER, "drained.mbak")
          .finally(() => {
            backupSettled = true;
          });
        await assert.rejects(async () => {
          await authority.search(OWNER, {
            query: "blocked",
            purpose: "review",
          });
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.ok(!backupSettled);
        releaseRead!();
        await activeRead;
        await backup;
        const restored = parseBackupFileAny(
          fs.readFileSync(path.join(vaultPaths(root).backups, "drained.mbak")),
        );
        assert.eq(restored.audit.receipts.length, 1);
        await authority.search(OWNER, {
          query: "reopened",
          purpose: "review",
        });
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });

    it("backs up cleanly after ownerCreateHandoff writes handoff-mutations.jsonl without claiming full handoff backup", async () => {
      const base = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-authority-handoff-backup-"),
      );
      const root = path.join(base, "live vault handoff");
      try {
        const authority = new Authority({
          root,
          vaultId: VAULT_ID,
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const value = record("mem_authority_handoff");
        await authority.createDurableRecord(value);

        const createReq: OwnerHandoffCreateRequest = {
          mutationId: "mut_handoff_integration_1",
          draft: {
            projectId: "project_alpha",
            title: "Handoff Integration Plan",
            goal: "Verify backup storage compatibility after handoff mutation",
            currentState: "Draft created",
            completed: ["Draft created"],
            decisions: [],
            openTasks: [{ text: "Verify backup loading", status: "todo" }],
            blockers: [],
            constraints: ["Strict audit boundary"],
            failedApproaches: [],
            relevantFiles: [],
            nextRecommendedAction: "Load vault backup",
            memoryIds: [],
            tokenBudget: 500,
          },
        };
        const mutationResult = await authority.ownerCreateHandoff(
          OWNER,
          createReq,
        );
        assert.eq(mutationResult.status, "committed");

        const handoffLog = path.join(
          vaultPaths(root).audit,
          "handoff-mutations.jsonl",
        );
        assert.ok(fs.existsSync(handoffLog));

        // Prior to the fix, loadVaultBackup failed here with invalid_audit.
        // With the fix, loadVaultBackup successfully loads the vault.
        const loaded = loadVaultBackup(root);
        assert.eq(loaded.manifest.vaultId, VAULT_ID);
        assert.ok(loaded.records.some((r) => r.id === "mem_authority_handoff"));

        // The V2 bundle preserves the current capsule but excludes its mutation registry.
        const serialized = Buffer.from(serializeBackupFileAny(loaded)).toString(
          "utf8",
        );
        assert.ok(!serialized.includes("mut_handoff_integration_1"));
        assert.ok(serialized.includes("Handoff Integration Plan"));

        // Authority-level backup publication also succeeds
        const publication = await authority.createBackup(
          OWNER,
          "handoff-compatible.mbak",
        );
        assert.eq(publication.filename, "handoff-compatible.mbak");
        assert.eq(publication.vaultId, VAULT_ID);

        const inspected = inspectLocalBackup(root, "handoff-compatible.mbak");
        if (inspected === undefined)
          throw new Error("published backup inspection missing");
        assert.eq(inspected.fileHash, publication.fileHash);
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
