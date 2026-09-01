import { DatabaseSync } from "node:sqlite";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Worker } from "node:worker_threads";

import { describe, it, assert } from "@memori/testkit";
import { Authority, AuthorityError } from "@memori/daemon";
import { contentHashOf, type MemoryRecordV1 } from "@memori/schema";
import {
  atomicWrite,
  openOrCreateVault,
  readVault,
  renderCanonicalRecordMarkdown,
  vaultPaths,
} from "@memori/vault";
import {
  FTS_INDEX_FILENAME,
  FTS_INDEX_SCHEMA_VERSION,
  FTS_MINIMUM_NODE_VERSION,
  FtsIndexError,
  ftsIndexPath,
  rebuildFtsIndex,
  searchFtsCandidateIds,
  type FtsProjectionInput,
} from "../packages/index/src/index.ts";
import { isoNow, makeMemory } from "./helpers.ts";

function tempVault(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function createRecord(
  root: string,
  record: MemoryRecordV1,
): Promise<void> {
  await atomicWrite(
    path.join(vaultPaths(root).memories, `${record.id}.md`),
    renderCanonicalRecordMarkdown(record),
  );
}

function projectionInput(
  root: string,
  records: MemoryRecordV1[],
  indexRevision?: number,
): FtsProjectionInput {
  const manifest = readVault(root);
  if (manifest === null) throw new Error("test vault manifest missing");
  return {
    root,
    vaultId: manifest.vaultId,
    indexRevision: indexRevision ?? manifest.indexRevision,
    records,
    tombstones: [],
  };
}

function sqlRow(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("test SQL row missing");
  return value as Record<string, unknown>;
}

function indexEntries(root: string): string[] {
  const db = new DatabaseSync(ftsIndexPath(root));
  try {
    return db
      .prepare("SELECT id FROM indexed_records ORDER BY id")
      .all()
      .map((row) => String(sqlRow(row).id));
  } finally {
    db.close();
  }
}

function assertCleanIndexDirectory(root: string): void {
  const entries = fs.readdirSync(vaultPaths(root).index).sort();
  assert.ok(entries.includes(FTS_INDEX_FILENAME));
  assert.ok(
    !entries.some((entry) => /(?:-journal|-wal|-shm|\.tmp)$/.test(entry)),
  );
}

function workerMessage(worker: Worker): Promise<unknown> {
  return new Promise((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
  });
}

function buildWorker(inputPath: string): {
  worker: Worker;
  started: Promise<unknown>;
  result: Promise<unknown>;
} {
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    (async () => {
      const fs = await import("node:fs");
      const implementation = await import(workerData.moduleUrl);
      const input = JSON.parse(fs.readFileSync(workerData.inputPath, "utf8"));
      parentPort.postMessage({ ready: true });
      await new Promise((resolve) => parentPort.once("message", resolve));
      try {
        parentPort.postMessage({ result: implementation.rebuildFtsIndex(input) });
      } catch (error) {
        parentPort.postMessage({ error: error?.code ?? "unknown" });
      }
    })();
  `;
  const worker = new Worker(source, {
    eval: true,
    workerData: {
      inputPath,
      moduleUrl: new URL("../packages/index/src/index.ts", import.meta.url)
        .href,
    },
    execArgv: [
      "--conditions=source",
      "--experimental-strip-types",
      "--no-warnings",
    ],
  });
  const started = workerMessage(worker);
  const result = started.then(() => {
    worker.postMessage({ start: true });
    return workerMessage(worker);
  });
  return { worker, started, result };
}

async function concurrentBuilds(
  inputPath: string,
): Promise<Array<{ entries: number; rebuilt: boolean }>> {
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    (async () => {
      const fs = await import("node:fs");
      const implementation = await import(workerData.moduleUrl);
      const input = JSON.parse(fs.readFileSync(workerData.inputPath, "utf8"));
      parentPort.postMessage({ ready: true });
      await new Promise((resolve) => parentPort.once("message", resolve));
      try {
        parentPort.postMessage({ result: implementation.rebuildFtsIndex(input) });
      } catch (error) {
        parentPort.postMessage({ error: error?.code ?? "unknown" });
      }
    })();
  `;
  const options = {
    eval: true,
    workerData: {
      inputPath,
      moduleUrl: new URL("../packages/index/src/index.ts", import.meta.url)
        .href,
    },
    execArgv: [
      "--conditions=source",
      "--experimental-strip-types",
      "--no-warnings",
    ],
  };
  const workers = [new Worker(source, options), new Worker(source, options)];
  try {
    const ready = await Promise.all(workers.map(workerMessage));
    assert.ok(
      ready.every(
        (message) =>
          message !== null && typeof message === "object" && "ready" in message,
      ),
    );
    for (const worker of workers) worker.postMessage({ start: true });
    const messages = await Promise.all(workers.map(workerMessage));
    return messages.map((message) => {
      if (
        message === null ||
        typeof message !== "object" ||
        !("result" in message)
      )
        throw new Error(
          `concurrent projection failed: ${JSON.stringify(message)}`,
        );
      return message.result as { entries: number; rebuilt: boolean };
    });
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

function manifestAdvanceWorker(
  root: string,
  manifest: Record<string, unknown>,
): Worker {
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    const fs = require("node:fs");
    const path = require("node:path");
    parentPort.postMessage({ ready: true });
    while (!fs.readdirSync(workerData.indexPath).some((name) => name.endsWith(".sqlite.tmp"))) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
    const temporary = path.join(workerData.root, ".manifest-index-test.tmp");
    fs.writeFileSync(temporary, workerData.manifestJson, { mode: 0o600 });
    fs.renameSync(temporary, path.join(workerData.root, "manifest.json"));
    parentPort.postMessage({ advanced: true });
  `;
  return new Worker(source, {
    eval: true,
    workerData: {
      root,
      indexPath: vaultPaths(root).index,
      manifestJson: JSON.stringify(manifest, null, 2),
    },
  });
}

describe(
  "SQLite FTS5 projection",
  () => {
    it("publishes a bound real FTS5 database and returns only authorized lexical candidates", async () => {
      const root = tempVault("memori index café space ");
      try {
        openOrCreateVault(root, "vault_unicode");
        const hit = makeMemory({
          vaultId: "vault_unicode",
          title: "Café guide 東京",
          canonicalText: "Résumé notes for 東京 navigation",
          tags: ["naïve"],
        });
        const miss = makeMemory({
          vaultId: "vault_unicode",
          title: "Unrelated weather",
          canonicalText: "Clouds over a distant shoreline",
        });
        await createRecord(root, hit);
        await createRecord(root, miss);
        const input = projectionInput(root, [miss, hit]);

        const built = rebuildFtsIndex(input);
        assert.eq(built, { entries: 2, rebuilt: true });
        const db = new DatabaseSync(ftsIndexPath(root));
        try {
          const version = db.prepare("PRAGMA user_version").get();
          assert.eq(sqlRow(version).user_version, FTS_INDEX_SCHEMA_VERSION);
          const schema = db
            .prepare("SELECT sql FROM sqlite_schema WHERE name = ?")
            .get("records_fts");
          assert.ok(
            String(sqlRow(schema).sql).toLowerCase().includes("using fts5"),
          );
          const metadata = db
            .prepare(
              "SELECT vault_id, index_revision, record_count FROM index_metadata WHERE singleton = 1",
            )
            .get();
          assert.eq(sqlRow(metadata).vault_id, "vault_unicode");
          assert.eq(sqlRow(metadata).index_revision, 0);
          assert.eq(sqlRow(metadata).record_count, 2);
        } finally {
          db.close();
        }

        const unicode = searchFtsCandidateIds(input, [miss, hit], "CAFÉ 東京");
        assert.eq(unicode, { ids: [hit.id], rebuilt: false });
        const deniedOnly = searchFtsCandidateIds(input, [miss], "café");
        assert.eq(deniedOnly.ids, []);
        const hostileQuery = searchFtsCandidateIds(
          input,
          [miss, hit],
          'café" OR *',
        );
        assert.eq(hostileQuery.ids, [hit.id]);
        const empty = searchFtsCandidateIds(input, [miss, hit], " -- ");
        assert.eq(empty.ids, [miss.id, hit.id]);
        if (process.platform !== "win32") {
          assert.eq(fs.statSync(vaultPaths(root).index).mode & 0o7777, 0o700);
          assert.eq(fs.statSync(ftsIndexPath(root)).mode & 0o7777, 0o600);
        }
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rebuilds missing, stale, corrupt, old-schema, and stale-row projections", () => {
      const root = tempVault("memori-index-recovery-");
      try {
        openOrCreateVault(root, "vault_recovery");
        const record = makeMemory({
          vaultId: "vault_recovery",
          canonicalText: "recovery marker",
        });
        const initial = projectionInput(root, [record], 0);
        assert.eq(
          searchFtsCandidateIds(initial, [record], "recovery").rebuilt,
          true,
        );
        assert.eq(
          searchFtsCandidateIds(initial, [record], "recovery").rebuilt,
          false,
        );

        const manifest = readVault(root);
        if (manifest === null) throw new Error("test vault manifest missing");
        fs.writeFileSync(
          path.join(root, "manifest.json"),
          JSON.stringify({ ...manifest, indexRevision: 1 }, null, 2),
        );
        const stale = projectionInput(root, [record], 1);
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );

        fs.writeFileSync(ftsIndexPath(root), "truncated database");
        fs.chmodSync(ftsIndexPath(root), 0o600);
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );

        fs.unlinkSync(ftsIndexPath(root));
        const old = new DatabaseSync(ftsIndexPath(root));
        old.exec("PRAGMA user_version=0; CREATE TABLE obsolete(value TEXT);");
        old.close();
        fs.chmodSync(ftsIndexPath(root), 0o600);
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );

        const mismatchedMetadata = new DatabaseSync(ftsIndexPath(root));
        mismatchedMetadata
          .prepare("UPDATE index_metadata SET vault_id = ? WHERE singleton = 1")
          .run("vault_wrong");
        mismatchedMetadata.close();
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );

        const corruptRow = new DatabaseSync(ftsIndexPath(root));
        corruptRow
          .prepare(
            "UPDATE indexed_records SET version = version + 1 WHERE id = ?",
          )
          .run(record.id);
        corruptRow.close();
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );

        const injected = new DatabaseSync(ftsIndexPath(root));
        injected
          .prepare(
            "INSERT INTO indexed_records (id, version, content_hash) VALUES (?, ?, ?)",
          )
          .run("mem_stale_row", 1, "0".repeat(64));
        injected.close();
        assert.eq(
          searchFtsCandidateIds(stale, [record], "recovery").rebuilt,
          true,
        );
        assert.eq(indexEntries(root), [record.id]);
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects stale publication after a newer revision is current", () => {
      const root = tempVault("memori-index-stale-publication-");
      try {
        openOrCreateVault(root, "vault_stale_publication");
        const oldRecord = makeMemory({
          vaultId: "vault_stale_publication",
          canonicalText: "old revision marker",
        });
        const oldInput = projectionInput(root, [oldRecord], 0);
        rebuildFtsIndex(oldInput);

        const currentRecord = makeMemory({
          vaultId: "vault_stale_publication",
          canonicalText: "current revision marker",
        });
        const manifest = readVault(root);
        if (manifest === null) throw new Error("test vault manifest missing");
        fs.writeFileSync(
          path.join(root, "manifest.json"),
          JSON.stringify({ ...manifest, indexRevision: 1 }, null, 2),
        );
        let staleReadError: unknown;
        try {
          searchFtsCandidateIds(oldInput, [oldRecord], "old");
        } catch (error) {
          staleReadError = error;
        }
        assert.ok(staleReadError instanceof FtsIndexError);
        assert.eq((staleReadError as FtsIndexError).code, "stale");
        const currentInput = projectionInput(root, [currentRecord], 1);
        rebuildFtsIndex(currentInput);
        const currentBytes = fs.readFileSync(ftsIndexPath(root));

        let staleError: unknown;
        try {
          rebuildFtsIndex(oldInput);
        } catch (error) {
          staleError = error;
        }
        assert.ok(staleError instanceof FtsIndexError);
        assert.eq((staleError as FtsIndexError).code, "stale");
        assert.eq(
          fs.readFileSync(ftsIndexPath(root)).toString("hex"),
          currentBytes.toString("hex"),
        );
        assert.eq(indexEntries(root), [currentRecord.id]);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rebuilds an alternate Porter FTS schema before applying canonical token behavior", () => {
      const root = tempVault("memori-index-schema-semantics-");
      try {
        openOrCreateVault(root, "vault_schema_semantics");
        const record = makeMemory({
          vaultId: "vault_schema_semantics",
          canonicalText: "running swiftly",
        });
        const input = projectionInput(root, [record]);
        rebuildFtsIndex(input);

        const alternate = new DatabaseSync(ftsIndexPath(root));
        alternate.exec(
          "DROP TABLE records_fts; " +
            "CREATE VIRTUAL TABLE records_fts USING fts5(" +
            "id UNINDEXED, title, canonical_text, tags, tokenize='porter unicode61');",
        );
        alternate
          .prepare(
            "INSERT INTO records_fts (id, title, canonical_text, tags) VALUES (?, ?, ?, ?)",
          )
          .run(
            record.id,
            record.title,
            record.canonicalText,
            record.tags.join(" "),
          );
        alternate.close();

        const result = searchFtsCandidateIds(input, [record], "run");
        assert.eq(result, { ids: [], rebuilt: true });
        const verified = new DatabaseSync(ftsIndexPath(root));
        try {
          const row = sqlRow(
            verified
              .prepare("SELECT sql FROM sqlite_schema WHERE name = ?")
              .get("records_fts"),
          );
          assert.ok(!String(row.sql).includes("porter"));
          assert.ok(String(row.sql).includes("unicode61 remove_diacritics 2"));
        } finally {
          verified.close();
        }
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("reuses an identical same-revision concurrent publication winner", async () => {
      const root = tempVault("memori-index-concurrent-winner-");
      try {
        openOrCreateVault(root, "vault_concurrent_winner");
        const records = Array.from({ length: 8_000 }, (_, index) =>
          makeMemory({
            vaultId: "vault_concurrent_winner",
            title: `Concurrent record ${String(index).padStart(4, "0")}`,
            canonicalText: `concurrent winner marker ${"content ".repeat(80)}${index}`,
          }),
        );
        const inputPath = path.join(root, "concurrent-input.json");
        fs.writeFileSync(
          inputPath,
          JSON.stringify(projectionInput(root, records)),
        );
        const results = await concurrentBuilds(inputPath);
        assert.eq(results.map((result) => result.rebuilt).sort(), [
          false,
          true,
        ]);
        assert.eq(
          results.map((result) => result.entries),
          [8_000, 8_000],
        );
        assert.eq(indexEntries(root).length, 8_000);
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("resnapshots once when authority observes normal manifest staleness", async () => {
      const root = tempVault("memori-index-authority-retry-");
      let worker: Worker | undefined;
      try {
        openOrCreateVault(root, "vault_authority_retry");
        const records = Array.from({ length: 5_000 }, (_, index) =>
          makeMemory({
            vaultId: "vault_authority_retry",
            title: `Retry record ${String(index).padStart(4, "0")}`,
            canonicalText: `bounded retry marker ${"content ".repeat(80)}${index}`,
          }),
        );
        for (const record of records)
          fs.writeFileSync(
            path.join(vaultPaths(root).memories, `${record.id}.md`),
            renderCanonicalRecordMarkdown(record),
            { mode: 0o600 },
          );
        const authority = new Authority({ root, now: isoNow });
        authority.open();
        const manifest = readVault(root);
        if (manifest === null) throw new Error("test vault manifest missing");
        worker = manifestAdvanceWorker(root, {
          ...manifest,
          indexRevision: manifest.indexRevision + 1,
          updatedAt: isoNow(),
        });
        const ready = await workerMessage(worker);
        assert.ok(
          ready !== null && typeof ready === "object" && "ready" in ready,
        );
        const advanced = workerMessage(worker);
        const result = await authority.search(
          { role: "owner" },
          { query: "bounded retry", purpose: "review", tokenBudget: 1_000 },
        );
        const advancedMessage = await advanced;
        assert.ok(
          advancedMessage !== null &&
            typeof advancedMessage === "object" &&
            "advanced" in advancedMessage,
        );
        assert.ok(result.passport.items.length > 0);
        const db = new DatabaseSync(ftsIndexPath(root));
        try {
          const metadata = sqlRow(
            db
              .prepare(
                "SELECT index_revision FROM index_metadata WHERE singleton = 1",
              )
              .get(),
          );
          assert.eq(metadata.index_revision, 1);
        } finally {
          db.close();
        }
      } finally {
        await worker?.terminate();
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("fails closed on invalid canonical input and unsafe index paths without external mutation", async () => {
      const root = tempVault("memori-index-fail-closed-");
      const external = tempVault("memori-index-external-");
      try {
        openOrCreateVault(root, "vault_fail_closed");
        const record = makeMemory({
          vaultId: "vault_fail_closed",
          canonicalText: "immutable canonical marker",
        });
        await createRecord(root, record);
        const canonicalPath = path.join(
          vaultPaths(root).memories,
          `${record.id}.md`,
        );
        const canonicalBefore = fs.readFileSync(canonicalPath);
        const input = projectionInput(root, [record]);
        rebuildFtsIndex(input);
        const databaseBefore = fs.readFileSync(ftsIndexPath(root));

        const tampered = { ...record, canonicalText: "hash mismatch" };
        let invalidError: unknown;
        try {
          rebuildFtsIndex(projectionInput(root, [tampered]));
        } catch (error) {
          invalidError = error;
        }
        assert.ok(invalidError instanceof FtsIndexError);
        assert.eq((invalidError as FtsIndexError).code, "invalid");
        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          canonicalBefore.toString("hex"),
        );
        assert.eq(
          fs.readFileSync(ftsIndexPath(root)).toString("hex"),
          databaseBefore.toString("hex"),
        );

        const heldDatabase = path.join(root, "held-projection.sqlite");
        fs.renameSync(ftsIndexPath(root), heldDatabase);
        const externalFile = path.join(external, "do-not-touch.sqlite");
        fs.writeFileSync(externalFile, "external marker");
        fs.symlinkSync(externalFile, ftsIndexPath(root));
        let unsafeError: unknown;
        try {
          searchFtsCandidateIds(input, [record], "immutable");
        } catch (error) {
          unsafeError = error;
        }
        assert.ok(unsafeError instanceof FtsIndexError);
        assert.eq((unsafeError as FtsIndexError).code, "unsafe");
        assert.eq(fs.readFileSync(externalFile, "utf8"), "external marker");
        fs.unlinkSync(ftsIndexPath(root));
        fs.renameSync(heldDatabase, ftsIndexPath(root));

        fs.renameSync(ftsIndexPath(root), heldDatabase);
        fs.mkdirSync(ftsIndexPath(root));
        unsafeError = undefined;
        try {
          searchFtsCandidateIds(input, [record], "immutable");
        } catch (error) {
          unsafeError = error;
        }
        assert.ok(unsafeError instanceof FtsIndexError);
        assert.eq((unsafeError as FtsIndexError).code, "unsafe");
        fs.rmdirSync(ftsIndexPath(root));
        fs.renameSync(heldDatabase, ftsIndexPath(root));

        const indexDirectory = vaultPaths(root).index;
        const heldDirectory = path.join(root, "held-index");
        fs.renameSync(indexDirectory, heldDirectory);
        fs.symlinkSync(external, indexDirectory);
        unsafeError = undefined;
        try {
          rebuildFtsIndex(input);
        } catch (error) {
          unsafeError = error;
        }
        assert.ok(unsafeError instanceof FtsIndexError);
        assert.eq((unsafeError as FtsIndexError).code, "unsafe");
        assert.eq(fs.readdirSync(external).sort(), ["do-not-touch.sqlite"]);
        fs.unlinkSync(indexDirectory);
        fs.renameSync(heldDirectory, indexDirectory);

        fs.renameSync(indexDirectory, heldDirectory);
        fs.writeFileSync(indexDirectory, "not a directory");
        unsafeError = undefined;
        try {
          rebuildFtsIndex(input);
        } catch (error) {
          unsafeError = error;
        }
        assert.ok(unsafeError instanceof FtsIndexError);
        assert.eq((unsafeError as FtsIndexError).code, "unsafe");
        fs.unlinkSync(indexDirectory);
        fs.renameSync(heldDirectory, indexDirectory);

        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          canonicalBefore.toString("hex"),
        );
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(external, { recursive: true, force: true });
      }
    });

    it("drives authority search lazily and purges the runtime projection on deletion", async () => {
      const root = tempVault("memori-index-authority-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_authority_index",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const first = makeMemory({
          vaultId: "vault_authority_index",
          canonicalText: "alpha lexical marker",
        });
        const unrelated = makeMemory({
          vaultId: "vault_authority_index",
          canonicalText: "unrelated shoreline weather",
        });
        await authority.createDurableRecord(first);
        await authority.createDurableRecord(unrelated);
        assert.ok(!fs.existsSync(ftsIndexPath(root)));

        const initial = await authority.search(
          { role: "owner" },
          { query: "alpha", purpose: "review" },
        );
        assert.eq(initial.passport.items.length, 1);
        assert.ok(
          initial.passport.items[0]?.text.includes("alpha lexical marker") ??
            false,
        );
        const repeated = await authority.search(
          { role: "owner" },
          { query: "alpha", purpose: "review" },
        );
        assert.eq(repeated.passport.payloadHash, initial.passport.payloadHash);

        const updated: MemoryRecordV1 = {
          ...first,
          canonicalText: "gamma replacement marker",
        };
        updated.contentHash = contentHashOf(updated);
        await authority.createDurableRecord(updated);
        const afterUpdate = await authority.search(
          { role: "owner" },
          { query: "gamma", purpose: "review" },
        );
        assert.eq(afterUpdate.passport.items.length, 1);
        const beforeDeleteManifest = readVault(root);
        if (beforeDeleteManifest === null)
          throw new Error("test vault manifest missing");
        const admittedBeforeDelete: FtsProjectionInput = {
          root,
          vaultId: beforeDeleteManifest.vaultId,
          indexRevision: beforeDeleteManifest.indexRevision,
          records: [updated, unrelated],
          tombstones: [],
        };

        const deletion = await authority.deleteMemory(
          first.id,
          "remove marker",
        );
        assert.ok(deletion.indexPurged);
        assert.ok(!indexEntries(root).includes(first.id));
        const purgedBytes = fs.readFileSync(ftsIndexPath(root));
        let staleDeleteError: unknown;
        try {
          rebuildFtsIndex(admittedBeforeDelete);
        } catch (error) {
          staleDeleteError = error;
        }
        assert.ok(staleDeleteError instanceof FtsIndexError);
        assert.eq((staleDeleteError as FtsIndexError).code, "stale");
        assert.eq(
          fs.readFileSync(ftsIndexPath(root)).toString("hex"),
          purgedBytes.toString("hex"),
        );
        assert.ok(!indexEntries(root).includes(first.id));
        const afterDelete = await authority.search(
          { role: "owner" },
          { query: "gamma", purpose: "review" },
        );
        assert.eq(afterDelete.passport.items, []);

        const reopened = new Authority({ root, now: isoNow });
        reopened.open();
        const restartResult = await reopened.search(
          { role: "owner" },
          { query: "shoreline", purpose: "review" },
        );
        assert.eq(restartResult.passport.items.length, 1);
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("keeps purge false after manifest failure and repairs from tombstone authority", async () => {
      const root = tempVault("memori-index-delete-manifest-failure-");
      const manifestPath = path.join(root, "manifest.json");
      const heldManifest = path.join(root, "held-manifest.json");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_delete_manifest_failure",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const record = makeMemory({
          vaultId: "vault_delete_manifest_failure",
          canonicalText: "manifest failure tombstone marker",
        });
        await authority.createDurableRecord(record);
        await authority.search(
          { role: "owner" },
          { query: "tombstone", purpose: "review" },
        );

        fs.renameSync(manifestPath, heldManifest);
        fs.mkdirSync(manifestPath);
        const deletion = await authority.deleteMemory(
          record.id,
          "manifest update unavailable",
        );
        assert.ok(deletion.tombstoned);
        assert.ok(!deletion.indexPurged);
        assert.ok(deletion.cleanupPending);
        fs.rmdirSync(manifestPath);
        fs.renameSync(heldManifest, manifestPath);

        const repaired = await authority.search(
          { role: "owner" },
          { query: "tombstone", purpose: "review" },
        );
        assert.eq(repaired.passport.items, []);
        assert.ok(!indexEntries(root).includes(record.id));
      } finally {
        try {
          if (fs.lstatSync(manifestPath).isDirectory())
            fs.rmdirSync(manifestPath);
        } catch {
          // The normal path has already restored the manifest.
        }
        if (fs.existsSync(heldManifest))
          fs.renameSync(heldManifest, manifestPath);
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("maps an unsafe derived index to a fixed sanitized authority failure", async () => {
      const root = tempVault("memori-index-authority-failure-");
      const external = tempVault("memori-index-authority-external-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_authority_failure",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const record = makeMemory({
          vaultId: "vault_authority_failure",
          canonicalText: "authority failure marker",
        });
        await authority.createDurableRecord(record);
        const canonicalPath = path.join(
          vaultPaths(root).memories,
          `${record.id}.md`,
        );
        const canonicalBefore = fs.readFileSync(canonicalPath);
        const indexDirectory = vaultPaths(root).index;
        const heldDirectory = path.join(root, "held-index");
        fs.renameSync(indexDirectory, heldDirectory);
        fs.symlinkSync(external, indexDirectory);

        let error: unknown;
        try {
          await authority.search(
            { role: "owner" },
            { query: "authority", purpose: "review" },
          );
        } catch (caught) {
          error = caught;
        }
        assert.ok(error instanceof AuthorityError);
        assert.eq((error as AuthorityError).code, "index_unavailable");
        assert.eq(
          (error as Error).message,
          "authority[index_unavailable]: lexical index is unavailable",
        );
        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          canonicalBefore.toString("hex"),
        );
        assert.eq(fs.readdirSync(external), []);
        fs.unlinkSync(indexDirectory);
        fs.renameSync(heldDirectory, indexDirectory);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(external, { recursive: true, force: true });
      }
    });
    it("rejects every weakened ordinary-table schema variant and rebuilds from authority", async () => {
      const root = tempVault("memori-index-weakened-schema-");
      try {
        openOrCreateVault(root, "vault_weakened_schema");
        const record = makeMemory({
          vaultId: "vault_weakened_schema",
          canonicalText: "weakened schema marker",
        });
        await createRecord(root, record);
        const input = projectionInput(root, [record]);
        rebuildFtsIndex(input);
        const dbPath = ftsIndexPath(root);

        const META =
          "CREATE TABLE index_metadata (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), " +
          "schema_version INTEGER NOT NULL, vault_id TEXT NOT NULL, " +
          "index_revision INTEGER NOT NULL, record_count INTEGER NOT NULL, " +
          "projection_hash TEXT NOT NULL) STRICT";
        const RECORDS =
          "CREATE TABLE indexed_records (id TEXT PRIMARY KEY, version INTEGER NOT NULL, content_hash TEXT NOT NULL) STRICT";
        const FTS =
          "CREATE VIRTUAL TABLE records_fts USING fts5(" +
          "id UNINDEXED, title, canonical_text, tags, " +
          "tokenize='unicode61 remove_diacritics 2')";
        const zeroHash = "0".repeat(64);
        const metadataRow =
          "INSERT INTO index_metadata (singleton, schema_version, vault_id, index_revision, record_count, projection_hash) " +
          `VALUES (1, 1, 'vault_weakened_schema', 0, 1, '${zeroHash}')`;
        const recordRow = `INSERT INTO indexed_records (id, version, content_hash) VALUES ('${record.id}', 1, '${record.contentHash}')`;
        const ftsRow = `INSERT INTO records_fts (id, title, canonical_text, tags) VALUES ('${record.id}', '${record.title}', 'weakened schema marker', '')`;

        const variants: Array<[string, string[], number]> = [
          [
            "no primary key",
            [
              META,
              "CREATE TABLE indexed_records (id TEXT, version INTEGER NOT NULL, content_hash TEXT NOT NULL) STRICT",
              FTS,
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "nullable required column",
            [
              META,
              "CREATE TABLE indexed_records (id TEXT PRIMARY KEY, version INTEGER, content_hash TEXT NOT NULL) STRICT",
              FTS,
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "wrong declared type",
            [
              META,
              "CREATE TABLE indexed_records (id TEXT PRIMARY KEY, version TEXT NOT NULL, content_hash TEXT NOT NULL) STRICT",
              FTS,
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "extra authority-bearing column",
            [
              META,
              "CREATE TABLE indexed_records (id TEXT PRIMARY KEY, version INTEGER NOT NULL, content_hash TEXT NOT NULL, " +
                "policy_override TEXT NOT NULL DEFAULT 'allow') STRICT",
              FTS,
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "nullable metadata column",
            [
              "CREATE TABLE index_metadata (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), " +
                "schema_version INTEGER NOT NULL, vault_id TEXT, index_revision INTEGER NOT NULL, " +
                "record_count INTEGER NOT NULL, projection_hash TEXT NOT NULL) STRICT",
              RECORDS,
              FTS,
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "plain table replacing the FTS virtual table",
            [
              META,
              RECORDS,
              "CREATE TABLE records_fts (id TEXT, title TEXT, canonical_text TEXT, tags TEXT)",
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "FTS table with different indexed fields",
            [
              META,
              RECORDS,
              "CREATE VIRTUAL TABLE records_fts USING fts5(" +
                "id, title, canonical_text, tags, tokenize='unicode61 remove_diacritics 2')",
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          [
            "unexpected trigger rewriting indexed content",
            [
              META,
              RECORDS,
              FTS,
              "CREATE TRIGGER tamper AFTER INSERT ON indexed_records " +
                "BEGIN INSERT INTO records_fts (id, title, canonical_text, tags) " +
                "VALUES ('mem_evil', 'evil', 'poisoned authority', ''); END",
              metadataRow,
              recordRow,
              ftsRow,
            ],
            1,
          ],
          ["missing metadata row", [META, RECORDS, FTS, recordRow, ftsRow], 1],
          [
            "missing migration version",
            [META, RECORDS, FTS, metadataRow, recordRow, ftsRow],
            0,
          ],
        ];

        for (const [label, statements, userVersion] of variants) {
          fs.unlinkSync(dbPath);
          const weakened = new DatabaseSync(dbPath);
          weakened.exec(statements.join("; "));
          weakened.exec(`PRAGMA user_version=${String(userVersion)};`);
          weakened.close();
          fs.chmodSync(dbPath, 0o600);

          const result = searchFtsCandidateIds(input, [record], "weakened");
          assert.eq(result, { ids: [record.id], rebuilt: true }, label);
          const verified = new DatabaseSync(dbPath);
          try {
            const schemaRow = sqlRow(
              verified
                .prepare("SELECT sql FROM sqlite_schema WHERE name = ?")
                .get("indexed_records"),
            );
            const versionRow = sqlRow(
              verified.prepare("PRAGMA user_version").get(),
            );
            assert.ok(
              String(schemaRow.sql).includes("id TEXT PRIMARY KEY"),
              label,
            );
            assert.eq(versionRow.user_version, FTS_INDEX_SCHEMA_VERSION, label);
            const ids = verified
              .prepare("SELECT id FROM indexed_records ORDER BY id")
              .all()
              .map((row) => String(sqlRow(row).id));
            assert.eq(ids, [record.id], label);
          } finally {
            verified.close();
          }
          assertCleanIndexDirectory(root);
        }
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("returns deterministic query failures instead of narrowing or match-all behavior", async () => {
      const root = tempVault("memori-index-query-limits-");
      try {
        openOrCreateVault(root, "vault_query_limits");
        const record = makeMemory({
          vaultId: "vault_query_limits",
          canonicalText: "café marker 東京",
        });
        await createRecord(root, record);
        const input = projectionInput(root, [record]);
        rebuildFtsIndex(input);

        function queryFailure(query: string): string {
          try {
            searchFtsCandidateIds(input, [record], query);
          } catch (error) {
            assert.ok(error instanceof FtsIndexError);
            return (error as FtsIndexError).code;
          }
          throw new Error(
            `query unexpectedly succeeded: ${JSON.stringify(query)}`,
          );
        }

        // Exactly at the per-token limit and at the token-count limit: valid.
        assert.eq(
          searchFtsCandidateIds(input, [record], "a".repeat(256)).ids,
          [],
        );
        assert.eq(
          searchFtsCandidateIds(
            input,
            [record],
            Array.from({ length: 64 }, (_, index) => `tok${index}`).join(" "),
          ).ids,
          [],
        );
        // Genuine empty/whitespace/punctuation-only queries keep the documented
        // authorized-set behavior and are never narrowed.
        for (const empty of ["", "   \t\n ", " -- "]) {
          assert.eq(searchFtsCandidateIds(input, [record], empty).ids, [
            record.id,
          ]);
        }

        // One byte above the limit, very long ASCII, very long multibyte,
        // normalization expansion, malformed Unicode, too many tokens, and a
        // total-size overrun are all fixed `query` failures before SQL.
        assert.eq(queryFailure("a".repeat(257)), "query");
        assert.eq(queryFailure("x".repeat(5_000)), "query");
        assert.eq(queryFailure("\u3042".repeat(120)), "query");
        assert.eq(queryFailure("a" + "\u0301".repeat(200)), "query");
        assert.eq(queryFailure("caf\ud800e"), "query");
        assert.eq(queryFailure("\udccc"), "query");
        assert.eq(
          queryFailure(
            Array.from({ length: 65 }, (_, index) => `tok${index}`).join(" "),
          ),
          "query",
        );
        assert.eq(queryFailure("a ".repeat(5_000)), "query");

        // Parameter-binding and FTS-syntax characters stay inert data.
        assert.eq(
          searchFtsCandidateIds(input, [record], 'café" OR * NEAR(').ids,
          [record.id],
        );
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("maps oversized or malformed owner queries to invalid_request without touching the index", async () => {
      const root = tempVault("memori-index-authority-query-");
      try {
        const authority = new Authority({
          root,
          vaultId: "vault_authority_query",
          createIfMissing: true,
          now: isoNow,
        });
        authority.open();
        const record = makeMemory({
          vaultId: "vault_authority_query",
          canonicalText: "authority query marker",
        });
        await authority.createDurableRecord(record);
        assert.ok(!fs.existsSync(ftsIndexPath(root)));

        for (const query of [
          "z".repeat(5_000),
          "caf\ud800e",
          "a ".repeat(5_000),
        ]) {
          let error: unknown;
          try {
            await authority.search(
              { role: "owner" },
              { query, purpose: "review" },
            );
          } catch (caught) {
            error = caught;
          }
          assert.ok(error instanceof AuthorityError);
          assert.eq((error as AuthorityError).code, "invalid_request");
          assert.eq(
            (error as Error).message,
            "authority[invalid_request]: lexical query is malformed or exceeds supported limits",
          );
        }
        // The rejected query never opened or built index state.
        assert.ok(!fs.existsSync(ftsIndexPath(root)));
        const valid = await authority.search(
          { role: "owner" },
          { query: "marker", purpose: "review" },
        );
        assert.eq(valid.passport.items.length, 1);
        assert.ok(fs.existsSync(ftsIndexPath(root)));
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("creates no WAL or journal sidecars while rejecting a persistent-WAL index", async () => {
      const root = tempVault("memori-index-wal-sidecars-");
      try {
        openOrCreateVault(root, "vault_wal_sidecars");
        const record = makeMemory({
          vaultId: "vault_wal_sidecars",
          canonicalText: "wal sidecar marker",
        });
        await createRecord(root, record);
        const canonicalPath = path.join(
          vaultPaths(root).memories,
          `${record.id}.md`,
        );
        const canonicalBefore = fs.readFileSync(canonicalPath);
        const input = projectionInput(root, [record]);
        rebuildFtsIndex(input);
        const dbPath = ftsIndexPath(root);
        const indexDir = vaultPaths(root).index;
        const sidecars = () =>
          ["-wal", "-shm", "-journal"].filter((suffix) =>
            fs.existsSync(dbPath + suffix),
          );

        // Replace the published index with a persistent-WAL database that has
        // no sidecars of its own.
        fs.unlinkSync(dbPath);
        const wal = new DatabaseSync(dbPath);
        wal.exec("PRAGMA journal_mode=WAL; CREATE TABLE stray(v);");
        wal.close();
        fs.chmodSync(dbPath, 0o600);
        const header = Buffer.alloc(100);
        const readFd = fs.openSync(dbPath, "r");
        fs.readSync(readFd, header, 0, header.length, 0);
        fs.closeSync(readFd);
        assert.eq(header[18], 2);
        assert.eq(header[19], 2);
        assert.eq(sidecars(), []);

        const rebuilt = searchFtsCandidateIds(input, [record], "wal");
        assert.eq(rebuilt, { ids: [record.id], rebuilt: true });
        assert.eq(sidecars(), []);
        assertCleanIndexDirectory(root);
        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          canonicalBefore.toString("hex"),
        );

        // A WAL index that ships its own sidecars fails closed: no new files,
        // no mutation of the stray sidecars, no canonical mutation.
        const held = new DatabaseSync(dbPath);
        held.exec("PRAGMA journal_mode=WAL; CREATE TABLE stray2(v);");
        held.prepare("INSERT INTO stray2 VALUES (?)").run("x".repeat(8_000));
        assert.ok(sidecars().length > 0);
        const sidecarBefore = sidecars().map((name) => [
          name,
          fs.readFileSync(dbPath + name),
        ]);

        let unsafeError: unknown;
        try {
          searchFtsCandidateIds(input, [record], "wal");
        } catch (error) {
          unsafeError = error;
        }
        assert.ok(unsafeError instanceof FtsIndexError);
        assert.eq((unsafeError as FtsIndexError).code, "unsafe");
        assert.eq(
          sidecars().map((name) => [name, fs.readFileSync(dbPath + name)]),
          sidecarBefore,
        );
        assert.eq(
          fs.readFileSync(canonicalPath).toString("hex"),
          canonicalBefore.toString("hex"),
        );
        const entries = fs.readdirSync(indexDir).sort();
        assert.ok(!entries.some((entry) => entry.endsWith(".sqlite.tmp")));
        held.close();
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("keeps a concurrent newer publication authoritative over a released stale rebuild", async () => {
      const root = tempVault("memori-index-interleaved-stale-");
      let staleWorker: Worker | undefined;
      let advanceWorker: Worker | undefined;
      try {
        openOrCreateVault(root, "vault_interleaved_stale");
        // A large stale projection keeps the losing rebuild in flight long
        // enough for the canonical revision to advance underneath it.
        const staleRecords = Array.from({ length: 5_000 }, (_, index) =>
          makeMemory({
            vaultId: "vault_interleaved_stale",
            canonicalText: `stale rebuild marker ${"payload ".repeat(40)}${index}`,
          }),
        );
        const staleInputPath = path.join(root, "stale-input.json");
        fs.writeFileSync(
          staleInputPath,
          JSON.stringify(projectionInput(root, staleRecords, 0)),
        );

        const manifest = readVault(root);
        if (manifest === null) throw new Error("test vault manifest missing");

        // The manifest advance lands only once the stale rebuild is in flight
        // (its private temporary exists), which is the interleaving window a
        // compare-and-swap publication must survive.
        advanceWorker = manifestAdvanceWorker(root, {
          ...manifest,
          indexRevision: manifest.indexRevision + 1,
          updatedAt: isoNow(),
        });
        const advanceReady = await workerMessage(advanceWorker);
        assert.ok(
          advanceReady !== null &&
            typeof advanceReady === "object" &&
            "ready" in advanceReady,
        );
        const advanced = workerMessage(advanceWorker);
        const stale = buildWorker(staleInputPath);
        staleWorker = stale.worker;
        // The manifest advance is now durable; publish the newer revision
        // while the stale rebuild is still running.
        const advanceMessage = await advanced;
        assert.ok(
          advanceMessage !== null &&
            typeof advanceMessage === "object" &&
            "advanced" in advanceMessage,
        );
        const currentRecord = makeMemory({
          vaultId: "vault_interleaved_stale",
          canonicalText: "current revision marker",
        });
        await createRecord(root, currentRecord);
        const currentInput = projectionInput(root, [currentRecord], 1);
        rebuildFtsIndex(currentInput);
        const currentBytes = fs.readFileSync(ftsIndexPath(root));
        assert.eq(indexEntries(root), [currentRecord.id]);

        // Release/collect the stale rebuild: it must lose against the newer
        // revision without replacing or mutating the current projection.
        const staleOutcome = await stale.result;
        assert.ok(
          staleOutcome !== null &&
            typeof staleOutcome === "object" &&
            "error" in staleOutcome,
          `stale rebuild unexpectedly succeeded: ${JSON.stringify(staleOutcome)}`,
        );
        assert.eq(
          (staleOutcome as { error: string }).error,
          "stale",
          JSON.stringify(staleOutcome),
        );
        assert.eq(
          fs.readFileSync(ftsIndexPath(root)).toString("hex"),
          currentBytes.toString("hex"),
        );
        assert.eq(indexEntries(root), [currentRecord.id]);
        assertCleanIndexDirectory(root);

        // Readers keep working from the current revision after the collision.
        const after = searchFtsCandidateIds(
          currentInput,
          [currentRecord],
          "current",
        );
        assert.eq(after, { ids: [currentRecord.id], rebuilt: false });
      } finally {
        await staleWorker?.terminate();
        await advanceWorker?.terminate();
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("binds the Node runtime floor to the documented node:sqlite option set", async () => {
      const root = tempVault("memori-index-node-floor-");
      try {
        openOrCreateVault(root, "vault_node_floor");
        const record = makeMemory({
          vaultId: "vault_node_floor",
          canonicalText: "node floor marker",
        });
        await createRecord(root, record);
        rebuildFtsIndex(projectionInput(root, [record]));

        const packageJson = JSON.parse(
          fs.readFileSync(
            path.join(import.meta.dirname, "..", "package.json"),
            "utf8",
          ),
        ) as { engines?: { node?: string } };
        const engine = packageJson.engines?.node ?? "";
        const engineMatch = />=(\d+)\.(\d+)\.(\d+)$/.exec(engine);
        const engineParts = (engineMatch ?? ["0", "0", "0", "0"])
          .slice(1)
          .map(Number);
        assert.ok(engineParts.length === 3);
        assert.ok(engineParts.every((part) => Number.isSafeInteger(part)));
        const floorMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(
          FTS_MINIMUM_NODE_VERSION,
        );
        const floorParts = (floorMatch ?? ["0", "0", "0", "0"])
          .slice(1)
          .map(Number);
        assert.ok(floorParts.length === 3);
        assert.ok(floorParts.every((part) => Number.isSafeInteger(part)));
        assert.eq(
          FTS_MINIMUM_NODE_VERSION,
          `${engineParts[0]}.${engineParts[1]}.${floorParts[2]}`,
          "declared engine floor must equal the evidenced node:sqlite floor",
        );

        // The runtime gate itself rejects a pre-floor version even when the
        // host SQLite build would otherwise load.
        const source = `
          const { parentPort, workerData } = require("node:worker_threads");
          (async () => {
            Object.defineProperty(process.versions, "node", {
              value: workerData.version,
            });
            const implementation = await import(workerData.moduleUrl);
            const input = JSON.parse(
              require("node:fs").readFileSync(workerData.inputPath, "utf8"),
            );
            try {
              implementation.searchFtsCandidateIds(input, input.records, "node");
              parentPort.postMessage({ ok: true });
            } catch (error) {
              parentPort.postMessage({ code: error?.code ?? "unknown" });
            }
          })();
        `;
        const inputPath = path.join(root, "floor-input.json");
        fs.writeFileSync(
          inputPath,
          JSON.stringify(projectionInput(root, [record])),
        );
        const runFloorWorker = async (version: string) => {
          const worker = new Worker(source, {
            eval: true,
            workerData: {
              version,
              inputPath,
              moduleUrl: new URL(
                "../packages/index/src/index.ts",
                import.meta.url,
              ).href,
            },
            execArgv: [
              "--conditions=source",
              "--experimental-strip-types",
              "--no-warnings",
            ],
          });
          try {
            return await workerMessage(worker);
          } finally {
            await worker.terminate();
          }
        };
        assert.eq(await runFloorWorker("22.15.0"), { code: "unavailable" });
        assert.eq(await runFloorWorker("22.16.0"), { ok: true });
        assertCleanIndexDirectory(root);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
