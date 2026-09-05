import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

import { eventLog, receiptLog } from "@memori/audit";
import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import { readLocalBackupSnapshot } from "@memori/vault";
import {
  commitPortableExportFile,
  commitPreparedPortableImport,
  preparePortableExport,
  preparePortableImport,
  recoverPortableImportTransactions,
} from "../apps/daemon/src/portable-transaction.ts";

const OWNER = { id: "owner_operational_security", role: "owner" as const };
const ORIGIN = "http://127.0.0.1:4173";

function treeBytes(root: string): string {
  const walk = (directory: string): unknown[] =>
    fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => {
        const child = path.join(directory, entry.name);
        return entry.isDirectory()
          ? [entry.name, walk(child)]
          : [entry.name, fs.readFileSync(child).toString("base64")];
      });
  return JSON.stringify(walk(root));
}

function request(
  daemon: DaemonServer,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(pathname, daemon.url),
      { method: "GET", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function code(body: string): string {
  return (JSON.parse(body) as { error: { code: string } }).error.code;
}

async function fixture(configureRestore = false): Promise<{
  base: string;
  root: string;
  restoreParent: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  cleanup(): Promise<void>;
}> {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "memori-op-security-")),
  );
  const root = path.join(base, "vault");
  const restoreParent = path.join(base, "restores");
  fs.mkdirSync(restoreParent, { mode: 0o700 });
  const authority = new Authority({ root, createIfMissing: true });
  authority.open();
  await authority.createBackup(OWNER, "activity.mbak");
  const ownerToken = generateToken();
  writeTokenFile(root, "owner", ownerToken);
  const assistant = await authority.createPolicy({
    assistantId: "assistant_operational",
    displayName: "Operational security assistant",
    sensitivityCeiling: "private",
  });
  const daemon = await createDaemonServer(authority, {
    host: "127.0.0.1",
    port: 0,
    allowedOrigins: [ORIGIN],
    ...(configureRestore ? { restoreParentDirectory: restoreParent } : {}),
  });
  return {
    base,
    root,
    restoreParent,
    authority,
    daemon,
    ownerToken,
    assistantToken: assistant.token,
    cleanup: async () => {
      await daemon.stop();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

describe("owner operational Activity security", () => {
  it("keeps real pending, committed, and compacted imports identical on list and detail", async () => {
    const mutableFs = createRequire(import.meta.url)("node:fs") as {
      renameSync: typeof fs.renameSync;
    };
    const originalRename = mutableFs.renameSync;
    for (const expected of [
      "pending",
      "committed",
      "compacted_outcome",
    ] as const) {
      const f = await fixture();
      try {
        const transfer = path.join(f.base, "transfer");
        fs.mkdirSync(transfer);
        const exported = preparePortableExport({
          root: f.root,
          directory: transfer,
          filename: "activity.mem",
          preparedAt: "2026-01-01T00:00:00.000Z",
        });
        commitPortableExportFile(exported);
        const prepared = preparePortableImport({
          root: f.root,
          directory: transfer,
          filename: "activity.mem",
          preparedAt: "2026-01-01T00:00:01.000Z",
        });
        let injected = false;
        if (expected === "pending") {
          mutableFs.renameSync = ((
            oldPath: fs.PathLike,
            newPath: fs.PathLike,
          ) => {
            if (
              !injected &&
              String(newPath) === path.join(f.root, "manifest.json")
            ) {
              injected = true;
              throw new Error("pending injection");
            }
            return originalRename(oldPath, newPath);
          }) as typeof fs.renameSync;
          syncBuiltinESMExports();
        }
        try {
          commitPreparedPortableImport({
            root: f.root,
            prepared,
            admittedAt: "2026-01-01T00:00:02.000Z",
          });
        } catch {
          if (expected !== "pending")
            throw new Error("unexpected import failure");
        } finally {
          mutableFs.renameSync = originalRename;
          syncBuiltinESMExports();
        }
        if (expected === "pending") assert.ok(injected);
        if (expected === "compacted_outcome")
          recoverPortableImportTransactions(f.root, "2026-01-01T00:00:03.000Z");
        const page = await f.authority.ownerOperationalActivityList({
          kind: "portable_import",
        });
        const row = page.activities[0]!;
        assert.eq((row as { state: string }).state, expected);
        const detail = await f.authority.ownerOperationalActivityDetail(
          "portable_import",
          row.id,
        );
        assert.eq(detail.activity, row);
        if (expected === "pending") {
          const captured = await f.authority.ownerOperationalActivityList({
            includeOperational: true,
            limit: 1,
          });
          assert.ok(captured.nextCursor !== undefined);
          recoverPortableImportTransactions(f.root, "2026-01-01T00:00:03.000Z");
          let cursorError: unknown;
          try {
            await f.authority.ownerOperationalActivityList({
              includeOperational: true,
              limit: 1,
              cursor: captured.nextCursor,
            });
          } catch (error) {
            cursorError = error;
          }
          assert.eq((cursorError as { code?: string }).code, "invalid_cursor");
        }
      } finally {
        mutableFs.renameSync = originalRename;
        syncBuiltinESMExports();
        await f.cleanup();
      }
    }
  });

  it("uses only the configured restore capability and keeps GET reads inert", async () => {
    const f = await fixture(true);
    try {
      const restoreStats = fs.lstatSync(f.restoreParent, { bigint: true });
      const prepared = await f.authority.previewIsolatedRestore(
        OWNER,
        {
          backupFilename: "activity.mbak",
          destinationParent: f.restoreParent,
          destinationName: "restored_activity",
        },
        {
          path: f.restoreParent,
          dev: restoreStats.dev,
          ino: restoreStats.ino,
        },
      );
      const before = treeBytes(f.base);
      const response = await request(
        f.daemon,
        "/v1/owner/activity?includeOperational=true",
        { authorization: `Bearer ${f.ownerToken}` },
      );
      assert.eq(response.status, 200, response.body);
      const body = JSON.parse(response.body) as {
        coverage: { isolatedRestore: Record<string, unknown> };
      };
      assert.eq(body.coverage.isolatedRestore, {
        scope: "current_prepared_registry",
        registry: "present",
        planLimit: 32,
        statuses: "current_configured_destination_proof",
      });
      assert.ok(!response.body.includes(f.restoreParent));
      const page = JSON.parse(response.body) as {
        activities: Array<{ kind: string; id: string }>;
      };
      const restore = page.activities.find(
        (row) => row.kind === "isolated_restore",
      );
      assert.ok(restore !== undefined);
      const detail = await request(
        f.daemon,
        `/v1/owner/activity/isolated_restore/${restore!.id}`,
        { authorization: `Bearer ${f.ownerToken}` },
      );
      assert.eq(detail.status, 200);
      assert.ok(detail.body.includes(prepared.planHash));
      assert.eq(treeBytes(f.base), before);

      const legacy = await request(
        f.daemon,
        "/v1/owner/activity?kind=receipt&limit=1",
        { authorization: `Bearer ${f.ownerToken}` },
      );
      assert.eq(legacy.status, 200);
      assert.eq(
        (JSON.parse(legacy.body) as { schema: string }).schema,
        "memori-owner-activity-list/1",
      );

      for (const query of [
        "includeOperational=TRUE",
        "includeOperational=true&includeOperational=true",
        "includeOperational=true&restoreParentDirectory=/tmp/attacker",
        "includeOperational=true&unknown=canary",
        "mutationOperation=create",
        "includeOperational=false&kind=backup_artifact",
      ]) {
        const rejected = await request(
          f.daemon,
          `/v1/owner/activity?${query}`,
          { authorization: `Bearer ${f.ownerToken}`, origin: ORIGIN },
        );
        assert.eq(rejected.status, 400, query);
        assert.eq(code(rejected.body), "invalid_request", query);
      }
    } finally {
      await f.cleanup();
    }
  });

  it("enforces owner, Host, and Origin gates on v2 list and detail", async () => {
    const f = await fixture();
    try {
      const backup = readLocalBackupSnapshot(f.root).artifacts[0]!;
      const target = `/v1/owner/activity/backup_artifact/${backup.id}`;
      const unauthenticated = await request(
        f.daemon,
        "/v1/owner/activity?includeOperational=true",
      );
      assert.eq(unauthenticated.status, 401, unauthenticated.body);
      assert.eq(
        (
          await request(f.daemon, target, {
            authorization: `Bearer ${f.assistantToken}`,
          })
        ).status,
        403,
      );
      assert.eq(
        (
          await request(f.daemon, target, {
            authorization: `Bearer ${f.ownerToken}`,
            origin: "https://attacker.invalid",
          })
        ).status,
        403,
      );
      assert.eq(
        (
          await request(f.daemon, target, {
            authorization: `Bearer ${f.ownerToken}`,
            host: "attacker.invalid",
          })
        ).status,
        403,
      );
      const accepted = await request(f.daemon, target, {
        authorization: `Bearer ${f.ownerToken}`,
        origin: ORIGIN,
      });
      assert.eq(accepted.status, 200);
      const detail = JSON.parse(accepted.body) as {
        activity: { kind: string; id: string };
      };
      assert.eq(detail.activity, { ...backup });
    } finally {
      await f.cleanup();
    }
  });

  it("isolates operational detail from unrelated broken sources while list fails closed", async () => {
    const f = await fixture();
    try {
      const backup = readLocalBackupSnapshot(f.root).artifacts[0]!;
      await eventLog(f.root).append({
        event: "hostile_unknown_event",
        at: "2026-01-01T00:00:00.000Z",
        path: "/SECRET_ACTIVITY_CANARY",
      });
      const before = treeBytes(f.base);
      const detail = await f.authority.ownerOperationalActivityDetail(
        "backup_artifact",
        backup.id,
      );
      assert.eq(detail.activity, backup);
      let caught: unknown;
      try {
        await f.authority.ownerOperationalActivityList({
          includeOperational: true,
        });
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof Error);
      assert.eq(
        (caught as Error & { code?: string }).code,
        "activity_unavailable",
      );
      const caughtError = caught as Error;
      assert.ok(!caughtError.message.includes("SECRET_ACTIVITY_CANARY"));
      assert.ok(!caughtError.message.includes(f.base));
      assert.eq(treeBytes(f.base), before);
      assert.eq(receiptLog(f.root).count(), 0);
    } finally {
      await f.cleanup();
    }
  });
});
