import { describe, it, assert } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";

import {
  MAX_AUDIT_LOG_ENTRIES,
  MAX_AUDIT_LOG_FILE_BYTES,
  MAX_AUDIT_LOG_LINE_BYTES,
  eventLog,
  receiptLog,
  requireAuditNoFollowFlag,
  tombstoneLog,
  validateTombstone,
  type Tombstone,
} from "@memori/audit";
import type { AccessReceiptV1 } from "@memori/schema";

function makeRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function tombstone(
  id: string,
  targetId: string,
  overrides: Partial<Tombstone> = {},
): Tombstone {
  return {
    schemaVersion: 1,
    id,
    targetId,
    kind: "memory",
    reason: "owner requested deletion",
    deletedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function receipt(id: string): AccessReceiptV1 {
  return {
    schemaVersion: 1,
    id,
    timestamp: "2026-01-01T00:00:00.000Z",
    assistantId: "assistant_audit",
    operation: "preview",
    declaredPurpose: "audit test",
    policyId: "policy_assistant_audit",
    policyVersion: 1,
    vaultRevision: "1",
    returnedMemoryIds: [],
    returnedVersions: [],
    redactedMemoryIds: [],
    omittedReasonCounts: {},
    payloadHash: "a".repeat(64),
    estimatedTokens: 0,
    durationMs: 0,
  };
}

function writeAuditFile(root: string, filename: string, bytes: Buffer): string {
  const directory = path.join(root, "audit");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, filename);
  fs.writeFileSync(file, bytes, { mode: 0o600 });
  return file;
}

describe(
  "bounded authoritative audit logs",
  () => {
    it("strictly validates tombstones and keeps the first target row authoritative", async () => {
      const valid = tombstone("tomb_valid", "mem_valid", {
        contentHashAtDelete: "a".repeat(64),
      });
      assert.eq(validateTombstone(valid), valid);
      const invalid: unknown[] = [
        null,
        { ...valid, schemaVersion: 2 },
        { ...valid, id: "../tomb" },
        { ...valid, targetId: "temp_target" },
        { ...valid, kind: "record" },
        { ...valid, reason: "" },
        { ...valid, reason: "unpaired\ud800" },
        { ...valid, deletedAt: "2026-01-01" },
        { ...valid, deletedAt: "2026-01-01T00:00:00.000+00:00" },
        { ...valid, contentHashAtDelete: "A".repeat(64) },
        { ...valid, contentHashAtDelete: "a".repeat(63) },
        { ...valid, unexpected: true },
      ];
      for (const value of invalid)
        assert.throws(() => {
          void validateTombstone(value);
        });

      const root = makeRoot("memori-audit-tombstone-");
      try {
        const log = tombstoneLog(root);
        const first = tombstone("tomb_first", "mem_repeat", {
          reason: "\u0001".repeat(8_000),
        });
        await log.append(first);
        const before = fs.readFileSync(log.path);
        await log.append(tombstone("tomb_later", "mem_repeat"));
        assert.eq(
          fs.readFileSync(log.path).toString("hex"),
          before.toString("hex"),
        );
        assert.eq(await log.readAll(), [first]);

        await assert.rejects(() =>
          log.append(tombstone("tomb_first", "mem_other")),
        );
        assert.eq(await log.readAll(), [first]);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects oversized, flooded, invalid UTF-8, blank, and duplicate committed rows", async () => {
      const roots = [
        makeRoot("memori-audit-space-"),
        makeRoot("memori-audit-size-"),
        makeRoot("memori-audit-flood-"),
        makeRoot("memori-audit-utf8-"),
        makeRoot("memori-audit-blank-"),
        makeRoot("memori-audit-duplicate-"),
        makeRoot("memori-audit-total-cap-"),
      ];
      try {
        writeAuditFile(
          roots[0]!,
          "events.jsonl",
          Buffer.alloc(MAX_AUDIT_LOG_FILE_BYTES, 0x20),
        );
        await assert.rejects(async () => {
          await eventLog(roots[0]!).readAll();
        });

        const oversize = writeAuditFile(
          roots[1]!,
          "events.jsonl",
          Buffer.alloc(0),
        );
        fs.truncateSync(oversize, MAX_AUDIT_LOG_FILE_BYTES + 1);
        await assert.rejects(async () => {
          await eventLog(roots[1]!).readAll();
        });

        const flood = `${Array.from(
          { length: MAX_AUDIT_LOG_ENTRIES + 1 },
          (_, index) => JSON.stringify({ index }),
        ).join("\n")}\n`;
        writeAuditFile(roots[2]!, "events.jsonl", Buffer.from(flood));
        await assert.rejects(async () => {
          await eventLog(roots[2]!).readAll();
        });

        writeAuditFile(roots[3]!, "events.jsonl", Buffer.from([0xff, 0x0a]));
        await assert.rejects(async () => {
          await eventLog(roots[3]!).readAll();
        });
        fs.writeFileSync(eventLog(roots[3]!).path, "{\n", { mode: 0o600 });
        await assert.rejects(async () => {
          await eventLog(roots[3]!).readAll();
        });

        writeAuditFile(
          roots[4]!,
          "events.jsonl",
          Buffer.from('{"valid":true}\n   \n'),
        );
        await assert.rejects(async () => {
          await eventLog(roots[4]!).readAll();
        });

        const duplicate = [
          tombstone("tomb_duplicate", "mem_first"),
          tombstone("tomb_duplicate", "mem_second"),
        ];
        writeAuditFile(
          roots[5]!,
          "tombstones.jsonl",
          Buffer.from(
            `${duplicate.map((row) => JSON.stringify(row)).join("\n")}\n`,
          ),
        );
        await assert.rejects(async () => {
          await tombstoneLog(roots[5]!).readAll();
        });

        const nearCapParts: Buffer[] = [];
        let remaining = MAX_AUDIT_LOG_FILE_BYTES - 1;
        while (remaining > 0) {
          let lineBytes = Math.min(MAX_AUDIT_LOG_LINE_BYTES + 1, remaining);
          const remainder = remaining - lineBytes;
          if (remainder > 0 && remainder < 9) lineBytes -= 9 - remainder;
          const payloadLength = lineBytes - 9;
          nearCapParts.push(
            Buffer.from(`{"p":"${"x".repeat(payloadLength)}"}\n`),
          );
          remaining -= lineBytes;
        }
        const nearCap = Buffer.concat(nearCapParts);
        assert.eq(nearCap.length, MAX_AUDIT_LOG_FILE_BYTES - 1);
        const capFile = writeAuditFile(roots[6]!, "events.jsonl", nearCap);
        const capLog = eventLog(roots[6]!);
        assert.eq((await capLog.readAll()).length, nearCapParts.length);
        await assert.rejects(() => capLog.append({ exceeds: true }));
        assert.eq(fs.statSync(capFile).size, MAX_AUDIT_LOG_FILE_BYTES - 1);
      } finally {
        for (const root of roots)
          fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects duplicate receipt identifiers on read and append", async () => {
      const readRoot = makeRoot("memori-audit-receipt-read-");
      const appendRoot = makeRoot("memori-audit-receipt-append-");
      try {
        const duplicate = receipt("receipt_duplicate");
        writeAuditFile(
          readRoot,
          "receipts.jsonl",
          Buffer.from(
            `${JSON.stringify(duplicate)}\n${JSON.stringify(duplicate)}\n`,
          ),
        );
        await assert.rejects(async () => {
          await receiptLog(readRoot).readAll();
        });

        const log = receiptLog(appendRoot);
        await log.append(duplicate);
        const before = fs.readFileSync(log.path);
        await assert.rejects(() => log.append(duplicate));
        assert.eq(
          fs.readFileSync(log.path).toString("hex"),
          before.toString("hex"),
        );
      } finally {
        fs.rmSync(readRoot, { recursive: true, force: true });
        fs.rmSync(appendRoot, { recursive: true, force: true });
      }
    });

    it("ignores and truncates an uncommitted tail and rolls back a partial write", async () => {
      const root = makeRoot("memori-audit-recovery-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        writeSync: typeof fs.writeSync;
      };
      const originalWrite = mutableFs.writeSync;
      try {
        const log = eventLog(root);
        await log.append({ sequence: 1 });
        fs.appendFileSync(log.path, '{"poison":"UNCOMMITTED_TAIL"');
        assert.eq(await log.readAll(), [{ sequence: 1 }]);
        await log.append({ sequence: 2 });
        assert.eq(await log.readAll(), [{ sequence: 1 }, { sequence: 2 }]);
        assert.ok(
          !fs.readFileSync(log.path, "utf8").includes("UNCOMMITTED_TAIL"),
        );

        const beforeFailure = fs.readFileSync(log.path);
        let injected = false;
        mutableFs.writeSync = ((
          descriptor: number,
          buffer: Uint8Array,
          offset?: number,
          length?: number,
          position?: number | null,
        ): number => {
          if (
            !injected &&
            Buffer.isBuffer(buffer) &&
            buffer.includes(Buffer.from("INJECTED_PARTIAL_WRITE"))
          ) {
            injected = true;
            originalWrite(
              descriptor,
              buffer,
              offset ?? 0,
              Math.min(5, length ?? buffer.byteLength),
              position ?? null,
            );
            throw new Error("injected partial audit write");
          }
          return originalWrite(
            descriptor,
            buffer,
            offset ?? 0,
            length ?? buffer.byteLength,
            position ?? null,
          );
        }) as typeof fs.writeSync;
        syncBuiltinESMExports();
        await assert.rejects(() =>
          log.append({ marker: "INJECTED_PARTIAL_WRITE" }),
        );
        assert.ok(injected);
        assert.eq(
          fs.readFileSync(log.path).toString("hex"),
          beforeFailure.toString("hex"),
        );
        assert.eq(await log.readAll(), [{ sequence: 1 }, { sequence: 2 }]);

        mutableFs.writeSync = originalWrite;
        syncBuiltinESMExports();
        await log.append({ marker: "INJECTED_PARTIAL_WRITE" });
        assert.eq((await log.readAll()).length, 3);
      } finally {
        mutableFs.writeSync = originalWrite;
        syncBuiltinESMExports();
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("tightens modes and fails closed without no-follow or across an absent-file symlink race", async () => {
      assert.throws(() => {
        void requireAuditNoFollowFlag(undefined);
      });
      assert.throws(() => {
        void requireAuditNoFollowFlag(0);
      });

      const modeRoot = makeRoot("memori-audit-mode-");
      const raceRoot = makeRoot("memori-audit-race-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
      };
      const originalOpen = mutableFs.openSync;
      try {
        const modeDirectory = path.join(modeRoot, "audit");
        fs.mkdirSync(modeDirectory, { mode: 0o755 });
        const modeLog = eventLog(modeRoot);
        fs.writeFileSync(modeLog.path, '{"legacy":true}\n', { mode: 0o644 });
        if (process.platform !== "win32") {
          fs.chmodSync(modeDirectory, 0o1755);
          fs.chmodSync(modeLog.path, 0o1644);
        }
        assert.eq(await modeLog.readAll(), [{ legacy: true }]);
        if (process.platform !== "win32") {
          assert.eq(fs.statSync(modeDirectory).mode & 0o7777, 0o700);
          assert.eq(fs.statSync(modeLog.path).mode & 0o7777, 0o600);
        }

        const racedLog = eventLog(raceRoot);
        const sentinel = path.join(raceRoot, "external-sentinel");
        fs.writeFileSync(sentinel, "unchanged", { mode: 0o600 });
        let injected = false;
        mutableFs.openSync = ((
          ...args: Parameters<typeof fs.openSync>
        ): number => {
          const flags = typeof args[1] === "number" ? args[1] : 0;
          if (
            !injected &&
            String(args[0]) === racedLog.path &&
            (flags & fs.constants.O_EXCL) !== 0
          ) {
            injected = true;
            fs.symlinkSync(sentinel, racedLog.path);
          }
          return originalOpen(...args);
        }) as typeof fs.openSync;
        syncBuiltinESMExports();
        await assert.rejects(() => racedLog.append({ unsafe: true }));
        assert.ok(injected);
        assert.eq(fs.readFileSync(sentinel, "utf8"), "unchanged");
        assert.ok(fs.lstatSync(racedLog.path).isSymbolicLink());
      } finally {
        mutableFs.openSync = originalOpen;
        syncBuiltinESMExports();
        fs.rmSync(modeRoot, { recursive: true, force: true });
        fs.rmSync(raceRoot, { recursive: true, force: true });
      }
    });
  },
  ["unit", "security"],
);
