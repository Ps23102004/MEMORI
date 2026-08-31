import { createRequire, syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, assert } from "@memori/testkit";
import {
  MEM_FILE_MAGIC,
  MEM_FILE_SAFETY,
  SAFETY,
  MemFileError,
  exportBundle,
  mergeBundleInto,
  parseMemFileBytes,
  readMemFile,
  serializeMemFile,
  writeMemFileExclusive,
  type MemBundle,
} from "@memori/portable-memory";
import type { MemoryRecordV1 } from "@memori/schema";
import type { Tombstone } from "@memori/audit";
import { isoNow, makeMemory } from "./helpers.ts";

const VAULT_ID = "vault_portable_file";
const HEADER_BYTES = 32;

function memory(overrides: Partial<MemoryRecordV1> = {}): MemoryRecordV1 {
  return makeMemory({ vaultId: VAULT_ID, ...overrides });
}

function tombstone(targetId: string, id = `tomb_${targetId}`): Tombstone {
  return {
    schemaVersion: 1,
    id,
    targetId,
    kind: "memory",
    reason: "user-requested",
    deletedAt: isoNow(),
  };
}

function bundle(
  records: MemoryRecordV1[] = [],
  tombstones: Tombstone[] = [],
  ext: Record<string, unknown> = {},
): MemBundle {
  return exportBundle({
    vaultId: VAULT_ID,
    records,
    tombstones,
    exportedAt: isoNow(),
    ext,
  });
}

function expectMemError(operation: () => unknown, code?: string): MemFileError {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof MemFileError))
    throw new Error("expected MemFileError");
  if (code !== undefined) assert.eq(caught.code, code);
  return caught;
}

function byteParts(value: Uint8Array): {
  header: Buffer;
  manifest: Buffer;
  records: Buffer;
  tombstones: Buffer;
} {
  const bytes = Buffer.from(value);
  const manifestLength = bytes.readUInt32BE(16);
  const recordsLength = bytes.readUInt32BE(20);
  const tombstonesLength = bytes.readUInt32BE(24);
  let offset = HEADER_BYTES;
  const manifest = bytes.subarray(offset, offset + manifestLength);
  offset += manifestLength;
  const records = bytes.subarray(offset, offset + recordsLength);
  offset += recordsLength;
  const tombstones = bytes.subarray(offset, offset + tombstonesLength);
  return {
    header: bytes.subarray(0, HEADER_BYTES),
    manifest,
    records,
    tombstones,
  };
}

function rawFile(
  manifest: Buffer,
  records: Buffer,
  tombstones: Buffer,
): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MEM_FILE_MAGIC, 0, "ascii");
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(0, 10);
  header.writeUInt32BE(HEADER_BYTES, 12);
  header.writeUInt32BE(manifest.byteLength, 16);
  header.writeUInt32BE(records.byteLength, 20);
  header.writeUInt32BE(tombstones.byteLength, 24);
  header.writeUInt32BE(0, 28);
  return Buffer.concat([header, manifest, records, tombstones]);
}

function root(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe(
  "portable regular-file bytes",
  () => {
    it("serializes equivalent inputs to identical fixed-header bytes", () => {
      const poolMarker = "MEMORI_POOLED_BUFFER_MARKER_DO_NOT_EXPOSE";
      Buffer.allocUnsafe(poolMarker.length).write(poolMarker, "ascii");
      const alpha = memory({ canonicalText: "alpha file row" });
      const beta = memory({ canonicalText: "beta file row" });
      const reversedAlpha = Object.fromEntries(
        Object.entries(alpha).reverse(),
      ) as unknown as MemoryRecordV1;
      const first = bundle([reversedAlpha, beta], [], {
        z: 1,
        nested: { z: true, a: false },
        a: 2,
      });
      const second = bundle([beta, alpha], [], {
        a: 2,
        nested: { a: false, z: true },
        z: 1,
      });
      const isolatedBytes = serializeMemFile(first);
      assert.eq(isolatedBytes.byteOffset, 0);
      assert.eq(isolatedBytes.buffer.byteLength, isolatedBytes.byteLength);
      assert.ok(
        !Buffer.from(isolatedBytes.buffer).includes(Buffer.from(poolMarker)),
      );
      const firstBytes = Buffer.from(isolatedBytes);
      const secondBytes = Buffer.from(serializeMemFile(second));
      assert.eq(firstBytes.toString("hex"), secondBytes.toString("hex"));
      assert.eq(
        createHash("sha256").update(firstBytes).digest("hex"),
        createHash("sha256").update(secondBytes).digest("hex"),
      );
      assert.eq(firstBytes.subarray(0, 8).toString("ascii"), MEM_FILE_MAGIC);
      assert.eq(firstBytes.readUInt16BE(8), 1);
      assert.eq(firstBytes.readUInt16BE(10), 0);
      assert.eq(firstBytes.readUInt32BE(12), HEADER_BYTES);
      assert.eq(firstBytes.readUInt32BE(28), 0);
      const limit = MEM_FILE_SAFETY.maxFileBytes;
      assert.eq(
        Reflect.set(
          MEM_FILE_SAFETY as unknown as Record<string, unknown>,
          "maxFileBytes",
          1,
        ),
        false,
      );
      assert.eq(MEM_FILE_SAFETY.maxFileBytes, limit);
    });

    it("round-trips canonical LF sections and preserves active/tombstone filtering", () => {
      const keep = memory({ canonicalText: "kept through file" });
      const deleted = memory({ canonicalText: "removed through file" });
      const deletion = tombstone(deleted.id, "tomb_file_deleted");
      const filtered = memory({ status: "superseded" });
      const source = bundle([deleted, filtered, keep], [deletion]);
      const bytes = serializeMemFile(source);
      const parts = byteParts(bytes);
      assert.eq(parts.manifest.at(-1), 0x0a);
      assert.eq(parts.records.at(-1), 0x0a);
      assert.eq(parts.tombstones.at(-1), 0x0a);
      assert.ok(!parts.records.includes(Buffer.from(deleted.canonicalText)));
      assert.ok(!parts.records.includes(Buffer.from(filtered.canonicalText)));
      assert.eq(parseMemFileBytes(bytes), source);

      const emptyParts = byteParts(serializeMemFile(bundle()));
      assert.eq(emptyParts.records.byteLength, 0);
      assert.eq(emptyParts.tombstones.byteLength, 0);
      assert.eq(emptyParts.manifest.at(-1), 0x0a);
    });

    it("feeds validated files into idempotent tombstone-first merge", () => {
      const stale = memory({ canonicalText: "stale local copy" });
      const incoming = bundle([], [tombstone(stale.id, "tomb_file_merge")]);
      const parsed = parseMemFileBytes(serializeMemFile(incoming));
      const first = mergeBundleInto([stale], [], parsed);
      assert.eq(first.merged, []);
      const second = mergeBundleInto(first.merged, first.tombstones, parsed);
      assert.eq(second, first);
      assert.ok(second !== first);
    });

    it("rejects manifest, record, and tombstone tampering through object validation", () => {
      const item = memory({ canonicalText: "tamper sentinel text" });
      const deleted = memory({ canonicalText: "deleted sentinel" });
      const source = bundle(
        [item],
        [tombstone(deleted.id, "tomb_file_tamper")],
      );
      const parts = byteParts(serializeMemFile(source));
      const probes: Buffer[] = [];

      const manifest = Buffer.from(parts.manifest);
      const vaultOffset = manifest.indexOf(Buffer.from(VAULT_ID));
      assert.ok(vaultOffset >= 0);
      manifest[vaultOffset] = manifest[vaultOffset] === 0x76 ? 0x77 : 0x76;
      probes.push(rawFile(manifest, parts.records, parts.tombstones));

      const records = Buffer.from(parts.records);
      const recordOffset = records.indexOf(Buffer.from("tamper sentinel text"));
      assert.ok(recordOffset >= 0);
      records[recordOffset] = records[recordOffset] === 0x74 ? 0x75 : 0x74;
      probes.push(rawFile(parts.manifest, records, parts.tombstones));

      const tombstones = Buffer.from(parts.tombstones);
      const reasonOffset = tombstones.indexOf(Buffer.from("user-requested"));
      assert.ok(reasonOffset >= 0);
      tombstones[reasonOffset] = 0x76;
      probes.push(rawFile(parts.manifest, parts.records, tombstones));

      for (const probe of probes)
        expectMemError(() => parseMemFileBytes(probe));
    });

    it("rejects every alternate header, order, BOM, CRLF, truncation, and trailing form", () => {
      const item = memory({ canonicalText: "framing record" });
      const deleted = memory({ canonicalText: "framing tombstone target" });
      const canonical = Buffer.from(
        serializeMemFile(
          bundle([item], [tombstone(deleted.id, "tomb_file_framing")]),
        ),
      );
      const parts = byteParts(canonical);
      const probes: Buffer[] = [];
      for (const [offset, width, value] of [
        [8, 2, 2],
        [10, 2, 1],
        [12, 4, 33],
        [28, 4, 1],
      ] as const) {
        const changed = Buffer.from(canonical);
        if (width === 2) changed.writeUInt16BE(value, offset);
        else changed.writeUInt32BE(value, offset);
        probes.push(changed);
      }
      const magic = Buffer.from(canonical);
      magic[0] = 0;
      probes.push(magic);
      probes.push(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), canonical]));
      probes.push(canonical.subarray(0, canonical.byteLength - 1));
      probes.push(
        Buffer.concat([canonical, Buffer.from("SECTION ../evil 0\n")]),
      );
      probes.push(rawFile(parts.manifest, parts.tombstones, parts.records));

      const crlfManifest = Buffer.from(parts.manifest);
      crlfManifest[crlfManifest.byteLength - 1] = 0x0d;
      probes.push(rawFile(crlfManifest, parts.records, parts.tombstones));

      const parsedManifest = JSON.parse(
        parts.manifest.subarray(0, -1).toString("utf8"),
      ) as Record<string, unknown>;
      const reversedManifest = Buffer.from(
        `${JSON.stringify(Object.fromEntries(Object.entries(parsedManifest).reverse()))}\n`,
      );
      probes.push(rawFile(reversedManifest, parts.records, parts.tombstones));
      const escapedManifest = Buffer.from(
        parts.manifest
          .toString("utf8")
          .replace("internal/non-official", "internal\\/non-official"),
      );
      probes.push(rawFile(escapedManifest, parts.records, parts.tombstones));

      const oversizedLength = Buffer.from(canonical);
      oversizedLength.writeUInt32BE(0xffffffff, 16);
      probes.push(oversizedLength);

      for (const probe of probes)
        expectMemError(() => parseMemFileBytes(probe));
    });

    it("bounds exact byte input, manifests, rows, counts, and fatal UTF-8", () => {
      expectMemError(() => parseMemFileBytes({}));
      expectMemError(() => parseMemFileBytes(new Uint16Array(4)));
      class DerivedBytes extends Uint8Array {}
      expectMemError(() => parseMemFileBytes(new DerivedBytes(32)));

      const callerBytes = Buffer.from(serializeMemFile(bundle()));
      const originalReadUInt16BE = Buffer.prototype.readUInt16BE;
      let callerMutated = false;
      try {
        Buffer.prototype.readUInt16BE = function (offset: number): number {
          const result = originalReadUInt16BE.call(this, offset);
          if (!callerMutated) {
            callerMutated = true;
            callerBytes[HEADER_BYTES] = 0xff;
          }
          return result;
        };
        assert.eq(parseMemFileBytes(callerBytes).vaultId, VAULT_ID);
        assert.ok(callerMutated);
      } finally {
        Buffer.prototype.readUInt16BE = originalReadUInt16BE;
      }

      const oversized = new Uint8Array(MEM_FILE_SAFETY.maxFileBytes + 1);
      expectMemError(() => parseMemFileBytes(oversized), "file_too_large");

      const empty = byteParts(serializeMemFile(bundle()));
      const largeManifest = Buffer.alloc(
        MEM_FILE_SAFETY.maxManifestBytes + 1,
        0x20,
      );
      expectMemError(() =>
        parseMemFileBytes(
          rawFile(largeManifest, Buffer.alloc(0), Buffer.alloc(0)),
        ),
      );
      const largeRow = Buffer.alloc(
        MEM_FILE_SAFETY.maxRecordRowBytes + 2,
        0x78,
      );
      largeRow[largeRow.byteLength - 1] = 0x0a;
      expectMemError(() =>
        parseMemFileBytes(rawFile(empty.manifest, largeRow, Buffer.alloc(0))),
      );
      expectMemError(() =>
        parseMemFileBytes(
          rawFile(empty.manifest, Buffer.from([0xff, 0x0a]), Buffer.alloc(0)),
        ),
      );
      const floodedRows = Buffer.from("{}\n".repeat(SAFETY.maxRecords + 1));
      expectMemError(
        () =>
          parseMemFileBytes(
            rawFile(empty.manifest, floodedRows, Buffer.alloc(0)),
          ),
        "invalid_records",
      );
      const floodedTombstones = Buffer.from(
        "{}\n".repeat(SAFETY.maxTombstones + 1),
      );
      expectMemError(
        () =>
          parseMemFileBytes(
            rawFile(empty.manifest, Buffer.alloc(0), floodedTombstones),
          ),
        "invalid_tombstones",
      );
    });
  },
  ["unit", "security"],
);

describe(
  "portable regular-file filesystem boundary",
  () => {
    it("writes private bytes and reads a path-with-spaces and Unicode leaf", () => {
      const testRoot = root("memori portable file ");
      try {
        const filename = "résumé 記憶.mem";
        const source = bundle([
          memory({ canonicalText: "filesystem round trip" }),
        ]);
        writeMemFileExclusive(testRoot, filename, source);
        assert.eq(readMemFile(testRoot, filename), source);
        const mode = fs.statSync(path.join(testRoot, filename)).mode & 0o777;
        if (process.platform !== "win32") assert.eq(mode, 0o600);
        assert.eq(
          fs.readFileSync(path.join(testRoot, filename)).toString("hex"),
          Buffer.from(serializeMemFile(source)).toString("hex"),
        );
      } finally {
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("rejects absolute, traversal, separator, control, reserved, and unsafe leaf names", () => {
      const testRoot = root("memori-file-paths-");
      try {
        const source = bundle();
        for (const filename of [
          "../escape.mem",
          "/absolute.mem",
          "nested/name.mem",
          "nested\\name.mem",
          "C:relative.mem",
          'quote".mem',
          "less<than.mem",
          "greater>than.mem",
          "pipe|name.mem",
          "question?.mem",
          "star*.mem",
          ".",
          "..",
          ".mem",
          "CON.mem",
          "aux.txt.mem",
          "trail .mem",
          "bad\n.mem",
          "bad\0.mem",
          "not-portable.txt",
        ]) {
          const error = expectMemError(() =>
            writeMemFileExclusive(testRoot, filename, source),
          );
          assert.ok(!error.message.includes(filename));
        }
        expectMemError(
          () => writeMemFileExclusive(`${testRoot}\ud800`, "valid.mem", source),
          "invalid_path",
        );
        assert.eq(fs.readdirSync(testRoot), []);
      } finally {
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("rejects symlink parents and symlink/nonregular input without following", () => {
      const testRoot = root("memori-file-types-");
      const realParent = path.join(testRoot, "real parent");
      const linkedParent = path.join(testRoot, "linked parent");
      fs.mkdirSync(realParent);
      fs.symlinkSync(realParent, linkedParent, "dir");
      const external = path.join(testRoot, "external sentinel");
      fs.writeFileSync(external, "OUTSIDE_UNCHANGED");
      fs.symlinkSync(external, path.join(realParent, "linked.mem"));
      fs.mkdirSync(path.join(realParent, "directory.mem"));
      try {
        expectMemError(() =>
          writeMemFileExclusive(linkedParent, "new.mem", bundle()),
        );
        expectMemError(() => readMemFile(realParent, "linked.mem"));
        expectMemError(() => readMemFile(realParent, "directory.mem"));
        expectMemError(() =>
          writeMemFileExclusive(realParent, "directory.mem", bundle()),
        );
        assert.eq(fs.readFileSync(external, "utf8"), "OUTSIDE_UNCHANGED");
      } finally {
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("publishes exclusively and never replaces regular or symlink targets", () => {
      const testRoot = root("memori-file-exclusive-");
      const external = path.join(testRoot, "outside");
      fs.writeFileSync(external, "EXTERNAL_SENTINEL");
      try {
        const source = bundle();
        writeMemFileExclusive(testRoot, "existing.mem", source);
        const original = fs.readFileSync(path.join(testRoot, "existing.mem"));
        expectMemError(
          () => writeMemFileExclusive(testRoot, "existing.mem", source),
          "target_exists",
        );
        assert.eq(
          fs.readFileSync(path.join(testRoot, "existing.mem")).toString("hex"),
          original.toString("hex"),
        );

        fs.symlinkSync(external, path.join(testRoot, "linked.mem"));
        expectMemError(
          () => writeMemFileExclusive(testRoot, "linked.mem", source),
          "target_exists",
        );
        assert.eq(fs.readFileSync(external, "utf8"), "EXTERNAL_SENTINEL");
      } finally {
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("completes partial writes and removes exact temp state after zero writes", () => {
      const testRoot = root("memori-file-write-fault-");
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
        ): number =>
          originalWrite(
            descriptor,
            buffer,
            offset ?? 0,
            Math.max(1, Math.floor((length ?? buffer.byteLength) / 3)),
            position ?? null,
          )) as typeof fs.writeSync;
        syncBuiltinESMExports();
        writeMemFileExclusive(testRoot, "partial.mem", bundle());
        assert.eq(readMemFile(testRoot, "partial.mem").vaultId, VAULT_ID);
        assert.ok(
          !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
        );

        mutableFs.writeSync = (() => 0) as typeof fs.writeSync;
        syncBuiltinESMExports();
        expectMemError(
          () => writeMemFileExclusive(testRoot, "zero.mem", bundle()),
          "write_failed",
        );
        assert.ok(!fs.existsSync(path.join(testRoot, "zero.mem")));
        assert.ok(
          !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
        );

        const runInvalidWriteCount = (
          filename: string,
          reportedCount: (actual: number) => number,
        ): void => {
          mutableFs.writeSync = ((
            descriptor: number,
            buffer: Uint8Array,
            offset?: number,
            length?: number,
            position?: number | null,
          ): number => {
            const actual = originalWrite(
              descriptor,
              buffer,
              offset ?? 0,
              length ?? buffer.byteLength,
              position ?? null,
            );
            return reportedCount(actual);
          }) as typeof fs.writeSync;
          syncBuiltinESMExports();
          expectMemError(
            () => writeMemFileExclusive(testRoot, filename, bundle()),
            "write_failed",
          );
          mutableFs.writeSync = originalWrite;
          syncBuiltinESMExports();
          assert.ok(!fs.existsSync(path.join(testRoot, filename)));
          assert.ok(
            !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
          );
        };
        runInvalidWriteCount("overreported.mem", (actual) => actual + 1);
        runInvalidWriteCount("fractional.mem", (actual) => actual - 0.5);
      } finally {
        mutableFs.writeSync = originalWrite;
        syncBuiltinESMExports();
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("rolls back the exact linked target on post-publication failures", () => {
      const testRoot = root("memori-file-publish-fault-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        unlinkSync: typeof fs.unlinkSync;
        fsyncSync: typeof fs.fsyncSync;
        lstatSync: typeof fs.lstatSync;
      };
      const originalUnlink = mutableFs.unlinkSync;
      const originalFsync = mutableFs.fsyncSync;
      const originalLstat = mutableFs.lstatSync;
      const source = bundle();
      try {
        const runFailure = (
          filename: string,
          install: (target: string) => void,
        ): void => {
          const target = path.join(testRoot, filename);
          install(target);
          syncBuiltinESMExports();
          expectMemError(() =>
            writeMemFileExclusive(testRoot, filename, source),
          );
          mutableFs.unlinkSync = originalUnlink;
          mutableFs.fsyncSync = originalFsync;
          mutableFs.lstatSync = originalLstat;
          syncBuiltinESMExports();
          assert.ok(!fs.existsSync(target));
          assert.ok(
            !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
          );
        };

        runFailure("unlink-failure.mem", (target) => {
          let injected = false;
          mutableFs.unlinkSync = ((candidate: fs.PathLike): void => {
            if (
              !injected &&
              String(candidate).endsWith(".tmp") &&
              fs.existsSync(target)
            ) {
              injected = true;
              throw new Error("injected temp unlink failure");
            }
            originalUnlink(candidate);
          }) as typeof fs.unlinkSync;
        });

        runFailure("fsync-failure.mem", (target) => {
          let injected = false;
          mutableFs.fsyncSync = ((descriptor: number): void => {
            if (!injected && fs.existsSync(target)) {
              injected = true;
              throw new Error("injected directory fsync failure");
            }
            originalFsync(descriptor);
          }) as typeof fs.fsyncSync;
        });

        runFailure("verify-failure.mem", (target) => {
          let injected = false;
          mutableFs.lstatSync = ((
            candidate: fs.PathLike,
            options?: unknown,
          ) => {
            if (
              !injected &&
              String(candidate) === target &&
              fs.existsSync(target)
            ) {
              injected = true;
              throw new Error("injected post-link verification failure");
            }
            return originalLstat(candidate, options as never);
          }) as typeof fs.lstatSync;
        });

        const replacedTarget = path.join(testRoot, "replaced-target.mem");
        const replacement = Buffer.from("EXTERNAL_REPLACEMENT_MUST_SURVIVE");
        let replaced = false;
        mutableFs.unlinkSync = ((candidate: fs.PathLike): void => {
          if (
            !replaced &&
            String(candidate).endsWith(".tmp") &&
            fs.existsSync(replacedTarget)
          ) {
            replaced = true;
            originalUnlink(replacedTarget);
            fs.writeFileSync(replacedTarget, replacement);
          }
          originalUnlink(candidate);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();
        expectMemError(() =>
          writeMemFileExclusive(testRoot, "replaced-target.mem", source),
        );
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
        assert.ok(replaced, "target replacement hook did not run");
        assert.eq(fs.readFileSync(replacedTarget), replacement);
        assert.ok(
          !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
          "replacement failure left an owned temp",
        );

        const preLinkTarget = path.join(testRoot, "pre-link-mutation.mem");
        let preLinkMutated = false;
        mutableFs.lstatSync = ((candidate: fs.PathLike, options?: unknown) => {
          if (
            !preLinkMutated &&
            String(candidate).endsWith(".tmp") &&
            !fs.existsSync(preLinkTarget)
          ) {
            const before = originalLstat(candidate, options as never);
            const bytes = fs.readFileSync(candidate);
            const mutationIndex = Math.min(40, bytes.byteLength - 1);
            bytes[mutationIndex] = (bytes[mutationIndex] ?? 0) ^ 1;
            fs.writeFileSync(candidate, bytes);
            const after = originalLstat(candidate, options as never);
            assert.ok(after.dev === before.dev);
            assert.ok(after.ino === before.ino);
            assert.ok(after.size === before.size);
            preLinkMutated = true;
          }
          return originalLstat(candidate, options as never);
        }) as typeof fs.lstatSync;
        syncBuiltinESMExports();
        const preLinkError = expectMemError(() =>
          writeMemFileExclusive(testRoot, "pre-link-mutation.mem", source),
        );
        assert.eq(preLinkError.code, "temp_changed");
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        assert.ok(
          preLinkMutated,
          `pre-link mutation hook did not run (${preLinkError.code})`,
        );
        assert.ok(
          !fs.existsSync(preLinkTarget),
          "pre-link mutation published a target",
        );
        assert.ok(
          !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
          "pre-link mutation left an owned temp",
        );

        const postLinkTarget = path.join(testRoot, "post-link-mutation.mem");
        let postLinkMutated = false;
        let sameInode = false;
        mutableFs.fsyncSync = ((descriptor: number): void => {
          if (!postLinkMutated && fs.existsSync(postLinkTarget)) {
            const before = fs.lstatSync(postLinkTarget, { bigint: true });
            const bytes = fs.readFileSync(postLinkTarget);
            const mutationIndex = Math.min(41, bytes.byteLength - 1);
            bytes[mutationIndex] = (bytes[mutationIndex] ?? 0) ^ 1;
            fs.writeFileSync(postLinkTarget, bytes);
            const after = fs.lstatSync(postLinkTarget, { bigint: true });
            sameInode =
              before.dev === after.dev &&
              before.ino === after.ino &&
              before.size === after.size;
            postLinkMutated = true;
          }
          originalFsync(descriptor);
        }) as typeof fs.fsyncSync;
        syncBuiltinESMExports();
        expectMemError(() =>
          writeMemFileExclusive(testRoot, "post-link-mutation.mem", source),
        );
        mutableFs.fsyncSync = originalFsync;
        syncBuiltinESMExports();
        assert.ok(postLinkMutated, "post-link mutation hook did not run");
        assert.ok(sameInode, "post-link mutation replaced the inode");
        assert.ok(
          !fs.existsSync(postLinkTarget),
          "post-link mutation left a corrupt target",
        );
        assert.ok(
          !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
          "post-link mutation left an owned temp",
        );
      } finally {
        mutableFs.unlinkSync = originalUnlink;
        mutableFs.fsyncSync = originalFsync;
        mutableFs.lstatSync = originalLstat;
        syncBuiltinESMExports();
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("fails closed and retries every owned descriptor close", () => {
      const testRoot = root("memori-file-close-fault-");
      const sentinelPath = path.join(testRoot, "external-sentinel");
      const sentinel = Buffer.from("CLOSE_FAILURE_SENTINEL");
      fs.writeFileSync(sentinelPath, sentinel);
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        closeSync: typeof fs.closeSync;
        readSync: typeof fs.readSync;
      };
      const originalClose = mutableFs.closeSync;
      const originalRead = mutableFs.readSync;
      const assertDescriptorClosed = (descriptor: number): void => {
        let live = true;
        try {
          fs.fstatSync(descriptor);
        } catch {
          live = false;
        }
        assert.ok(!live, "faulted descriptor remained live");
      };
      const installOneCloseFault = (
        predicate: (descriptor: number) => boolean,
      ): (() => number) => {
        let captured: number | undefined;
        mutableFs.closeSync = ((descriptor: number): void => {
          if (captured === undefined && predicate(descriptor)) {
            captured = descriptor;
            throw new Error("injected close failure before close");
          }
          originalClose(descriptor);
        }) as typeof fs.closeSync;
        syncBuiltinESMExports();
        return () => {
          if (captured === undefined)
            throw new Error("close failure hook did not run");
          return captured;
        };
      };
      const restoreClose = (): void => {
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
      };
      try {
        for (const kind of ["temp", "verifier", "parent"] as const) {
          const filename = `${kind}-close.mem`;
          const target = path.join(testRoot, filename);
          const captured = installOneCloseFault((descriptor) => {
            const stats = fs.fstatSync(descriptor);
            if (kind === "parent")
              return stats.isDirectory() && fs.existsSync(target);
            if (!stats.isFile()) return false;
            return kind === "temp"
              ? !fs.existsSync(target)
              : fs.existsSync(target);
          });
          expectMemError(
            () => writeMemFileExclusive(testRoot, filename, bundle()),
            "close_failed",
          );
          restoreClose();
          assertDescriptorClosed(captured());
          assert.ok(!fs.existsSync(target), `${kind} close published output`);
          assert.ok(
            !fs.readdirSync(testRoot).some((name) => name.endsWith(".tmp")),
            `${kind} close left a temporary file`,
          );
          assert.eq(fs.readFileSync(sentinelPath), sentinel);
        }

        const readFilename = "read-close.mem";
        const readTarget = path.join(testRoot, readFilename);
        const readSource = bundle();
        writeMemFileExclusive(testRoot, readFilename, readSource);
        for (const kind of ["file", "parent"] as const) {
          const captured = installOneCloseFault((descriptor) => {
            const stats = fs.fstatSync(descriptor);
            return kind === "file" ? stats.isFile() : stats.isDirectory();
          });
          expectMemError(
            () => readMemFile(testRoot, readFilename),
            "close_failed",
          );
          restoreClose();
          assertDescriptorClosed(captured());
          assert.eq(
            fs.readFileSync(readTarget),
            Buffer.from(serializeMemFile(readSource)),
          );
          assert.eq(readMemFile(testRoot, readFilename), readSource);
          assert.eq(fs.readFileSync(sentinelPath), sentinel);
        }

        const primaryErrorDescriptor = installOneCloseFault((descriptor) =>
          fs.fstatSync(descriptor).isFile(),
        );
        mutableFs.readSync = (() => 0) as typeof fs.readSync;
        syncBuiltinESMExports();
        expectMemError(
          () => readMemFile(testRoot, readFilename),
          "file_changed",
        );
        mutableFs.readSync = originalRead;
        restoreClose();
        assertDescriptorClosed(primaryErrorDescriptor());
        assert.eq(readMemFile(testRoot, readFilename), readSource);
      } finally {
        mutableFs.readSync = originalRead;
        restoreClose();
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });

    it("detects same-size read mutation and closes both descriptors", () => {
      const testRoot = root("memori-file-read-race-");
      const filename = "race.mem";
      const target = path.join(testRoot, filename);
      writeMemFileExclusive(testRoot, filename, bundle());
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        readSync: typeof fs.readSync;
        closeSync: typeof fs.closeSync;
      };
      const originalRead = mutableFs.readSync;
      const originalClose = mutableFs.closeSync;
      let mutated = false;
      let closes = 0;
      try {
        mutableFs.closeSync = ((descriptor: number): void => {
          closes++;
          originalClose(descriptor);
        }) as typeof fs.closeSync;
        mutableFs.readSync = ((
          descriptor: number,
          buffer: Uint8Array,
          offset: number,
          length: number,
          position: number | null,
        ): number => {
          const count = originalRead(
            descriptor,
            buffer,
            offset,
            length,
            position,
          );
          if (!mutated) {
            mutated = true;
            const replacement = fs.readFileSync(target);
            const last = replacement.byteLength - 1;
            replacement[last] = (replacement[last] as number) ^ 1;
            fs.writeFileSync(target, replacement);
          }
          return count;
        }) as typeof fs.readSync;
        syncBuiltinESMExports();
        expectMemError(() => readMemFile(testRoot, filename), "file_changed");
        assert.ok(mutated);
        assert.ok(closes >= 2);

        mutableFs.readSync = originalRead;
        syncBuiltinESMExports();
        const countFilename = "invalid-read-count.mem";
        writeMemFileExclusive(testRoot, countFilename, bundle());
        const runInvalidReadCount = (
          reportedCount: (actual: number) => number,
        ): void => {
          mutableFs.readSync = ((
            descriptor: number,
            buffer: Uint8Array,
            offset: number,
            length: number,
            position: number | null,
          ): number => {
            const actual = originalRead(
              descriptor,
              buffer,
              offset,
              length,
              position,
            );
            return reportedCount(actual);
          }) as typeof fs.readSync;
          syncBuiltinESMExports();
          expectMemError(
            () => readMemFile(testRoot, countFilename),
            "file_changed",
          );
          mutableFs.readSync = originalRead;
          syncBuiltinESMExports();
        };
        runInvalidReadCount((actual) => actual + 1);
        runInvalidReadCount((actual) => actual - 0.5);
      } finally {
        mutableFs.readSync = originalRead;
        mutableFs.closeSync = originalClose;
        syncBuiltinESMExports();
        fs.rmSync(testRoot, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
