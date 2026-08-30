import { describe, it, assert } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { inspect } from "node:util";

import {
  AuthError,
  MAX_CREDENTIAL_BYTES,
  TOKEN_ENTROPY_BYTES,
  assertTokenMode0600,
  generateToken,
  loadCredentialTable,
  readTokenFile,
  tokensDir,
  writeTokenFile,
  type AuthErrorCode,
} from "@memori/daemon";
import { makePolicy } from "./helpers.ts";

function expectAuthError(
  code: AuthErrorCode,
  fn: () => unknown,
  forbidden: string[] = [],
): AuthError {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof AuthError))
      throw new Error("expected typed AuthError");
    assert.eq(error.code, code);
    for (const value of forbidden) {
      if (value !== "")
        assert.ok(
          !error.message.includes(value),
          "authentication error leaked input",
        );
    }
    return error;
  }
  throw new Error(`expected AuthError ${code}`);
}

function makeRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createRawCredential(
  root: string,
  name: string,
  data: string | Buffer,
  mode = 0o600,
): string {
  const dir = tokensDir(root);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, data, { mode });
  if (process.platform !== "win32") fs.chmodSync(file, mode);
  return file;
}

describe(
  "daemon auth: credential filesystem and digest boundary",
  () => {
    it("generates non-repeating 256-bit opaque credentials", () => {
      assert.eq(TOKEN_ENTROPY_BYTES, 32);
      const tokens = new Set<string>();
      for (let index = 0; index < 128; index++) {
        const token = generateToken();
        assert.ok(
          /^[0-9a-f]{64}$/.test(token),
          "32 bytes are encoded as 64 hex characters",
        );
        tokens.add(token);
      }
      assert.eq(
        tokens.size,
        128,
        "generated credentials do not repeat in the sample",
      );
    });

    it("accepts only bounded safe identity names and writes exact atomic files", () => {
      const root = makeRoot("memori-auth-names-");
      try {
        const ownerToken = generateToken();
        const assistantToken = generateToken();
        const boundedToken = generateToken();
        const ownerPath = writeTokenFile(root, "owner", ownerToken);
        writeTokenFile(root, "assistant_01", assistantToken);
        writeTokenFile(root, "a".repeat(64), boundedToken);

        assert.eq(path.basename(ownerPath), "owner");
        assert.eq(readTokenFile(ownerPath), ownerToken);
        assertTokenMode0600(ownerPath);
        if (process.platform !== "win32")
          assert.eq(fs.lstatSync(ownerPath).mode & 0o777, 0o600);
        assert.eq(fs.readdirSync(tokensDir(root)).sort(), [
          "a".repeat(64),
          "assistant_01",
          "owner",
        ]);

        const rejected = [
          "",
          " ",
          "\t",
          "line\nbreak",
          ".",
          "..",
          "../owner",
          "a/b",
          "a\\b",
          "assistant.name",
          "é",
          "-leading",
          "trailing-",
          "_leading",
          "trailing_",
          "tmp",
          "tmp-file",
          "tmp123",
          "tempfile",
          "temp_identity",
          "identity-tmp",
          "identity_temp",
          "mytemp",
          "CON",
          "nul",
          "root",
          "admin",
          "system",
          "Owner",
          "a".repeat(65),
        ];
        const messages = new Set<string>();
        for (const name of rejected) {
          const forbiddenName =
            name.length >= 3 && !/^\s+$/.test(name) ? [name] : [];
          const error = expectAuthError(
            "bad_token_name",
            () => writeTokenFile(root, name, generateToken()),
            [root, ...forbiddenName],
          );
          messages.add(error.message);
        }
        assert.eq(messages.size, 1, "invalid names share one sanitized error");

        expectAuthError(
          "invalid_token",
          () => writeTokenFile(root, "owner", "x".repeat(31)),
          [root, ownerToken],
        );
        expectAuthError(
          "invalid_token",
          () => writeTokenFile(root, "owner", `${"x".repeat(32)}\n`),
          [root, ownerToken],
        );
        assert.eq(
          readTokenFile(ownerPath),
          ownerToken,
          "invalid writes never replace the credential",
        );
        assert.ok(
          fs
            .readdirSync(tokensDir(root))
            .every((name) => !name.includes(".tmp")),
          "exclusive temporary files are removed",
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
      assert.ok(!fs.existsSync(root), "exact temporary root is removed");
    });

    it("refuses symlink directories and symlink credential targets without following them", () => {
      const root = makeRoot("memori-auth-links-");
      const outside = makeRoot("memori-auth-outside-");
      try {
        const sentinel = path.join(outside, "sentinel");
        const original = generateToken();
        fs.writeFileSync(sentinel, original, { mode: 0o600 });
        if (process.platform !== "win32") fs.chmodSync(sentinel, 0o600);

        fs.symlinkSync(outside, tokensDir(root));
        expectAuthError(
          "unsafe_tokens_dir",
          () => writeTokenFile(root, "owner", generateToken()),
          [root, outside, original],
        );
        assert.eq(fs.readFileSync(sentinel, "utf8"), original);
        assert.eq(loadCredentialTable(root, new Map()).size, 0);

        fs.unlinkSync(tokensDir(root));
        fs.mkdirSync(tokensDir(root), { mode: 0o700 });
        const linkedTarget = path.join(tokensDir(root), "owner");
        fs.symlinkSync(sentinel, linkedTarget);
        expectAuthError(
          "token_file_symlink",
          () => writeTokenFile(root, "owner", generateToken()),
          [root, outside, original],
        );
        expectAuthError(
          "token_file_symlink",
          () => readTokenFile(linkedTarget),
          [root],
        );
        assert.eq(fs.readFileSync(sentinel, "utf8"), original);
        assert.eq(fs.readdirSync(tokensDir(root)), ["owner"]);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
      }
    });

    it("requires an exact owner-private 0700 token directory on POSIX", () => {
      const root = makeRoot("memori-auth-dir-mode-");
      try {
        const token = generateToken();
        createRawCredential(root, "owner", token);
        if (process.platform === "win32") {
          assert.eq(loadCredentialTable(root, new Map()).resolve(token), {
            role: "owner",
          });
          return;
        }

        for (const mode of [0o755, 0o750, 0o705, 0o770, 0o707]) {
          fs.chmodSync(tokensDir(root), mode);
          const table = loadCredentialTable(root, new Map());
          assert.eq(
            table.size,
            0,
            `directory mode 0${mode.toString(8)} fails closed`,
          );
          assert.eq(table.resolve(token), null);
        }

        fs.chmodSync(tokensDir(root), 0o700);
        const secured = loadCredentialTable(root, new Map());
        assert.eq(secured.size, 1);
        assert.eq(secured.resolve(token), { role: "owner" });
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("closes the temp descriptor before exact cleanup after a post-open failure", () => {
      const root = makeRoot("memori-auth-write-failure-");
      const mutableFs = createRequire(import.meta.url)("node:fs") as {
        openSync: typeof fs.openSync;
        closeSync: typeof fs.closeSync;
        renameSync: typeof fs.renameSync;
        unlinkSync: typeof fs.unlinkSync;
      };
      const originalOpen = mutableFs.openSync;
      const originalClose = mutableFs.closeSync;
      const originalRename = mutableFs.renameSync;
      const originalUnlink = mutableFs.unlinkSync;
      let tempFd: number | undefined;
      const openedAuthFds: number[] = [];
      const closedAuthFds: number[] = [];
      const events: string[] = [];
      const injectedDetail = "injected-rename-detail";

      try {
        mutableFs.openSync = ((
          ...args: Parameters<typeof fs.openSync>
        ): number => {
          const fd = originalOpen(...args);
          const file = String(args[0]);
          if (
            file === tokensDir(root) ||
            path.basename(file).startsWith(".credential-")
          )
            openedAuthFds.push(fd);
          if (path.basename(file).startsWith(".credential-")) tempFd = fd;
          return fd;
        }) as typeof fs.openSync;
        mutableFs.closeSync = ((fd: number): void => {
          originalClose(fd);
          if (openedAuthFds.includes(fd)) closedAuthFds.push(fd);
          if (fd === tempFd) events.push("close");
        }) as typeof fs.closeSync;
        mutableFs.renameSync = ((
          oldPath: fs.PathLike,
          newPath: fs.PathLike,
        ): void => {
          if (path.basename(String(oldPath)).startsWith(".credential-"))
            throw new Error(injectedDetail);
          originalRename(oldPath, newPath);
        }) as typeof fs.renameSync;
        mutableFs.unlinkSync = ((file: fs.PathLike): void => {
          if (path.basename(String(file)).startsWith(".credential-"))
            events.push("unlink");
          originalUnlink(file);
        }) as typeof fs.unlinkSync;
        syncBuiltinESMExports();

        const token = generateToken();
        expectAuthError(
          "token_write_failed",
          () => writeTokenFile(root, "owner", token),
          [root, token, injectedDetail],
        );
        assert.ok(
          tempFd !== undefined,
          "failure is injected only after temp open",
        );
        assert.eq(
          events,
          ["close", "unlink"],
          "descriptor closes exactly once before unlink",
        );
        assert.eq(
          [...closedAuthFds].sort((left, right) => left - right),
          [...openedAuthFds].sort((left, right) => left - right),
          "every credential file and directory descriptor closes exactly once",
        );
        assert.ok(!fs.existsSync(path.join(tokensDir(root), "owner")));
        assert.eq(
          fs.readdirSync(tokensDir(root)),
          [],
          "no target or temp artifact remains",
        );
      } finally {
        mutableFs.openSync = originalOpen;
        mutableFs.closeSync = originalClose;
        mutableFs.renameSync = originalRename;
        mutableFs.unlinkSync = originalUnlink;
        syncBuiltinESMExports();
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("loads owner and policy-backed assistants without storing mutable raw identities", () => {
      const root = makeRoot("memori-auth-identities-");
      try {
        const ownerToken = generateToken();
        const assistantToken = generateToken();
        const orphanToken = generateToken();
        writeTokenFile(root, "owner", ownerToken);
        writeTokenFile(root, "assistant_alpha", assistantToken);
        writeTokenFile(root, "assistant_orphan", orphanToken);

        const policy = makePolicy({ assistantId: "assistant_alpha" });
        const table = loadCredentialTable(
          root,
          new Map([[policy.assistantId, policy]]),
        );
        assert.eq(table.size, 2);
        assert.eq(table.resolve(ownerToken), { role: "owner" });
        const first = table.resolve(assistantToken);
        assert.ok(first?.role === "assistant");
        if (first?.role !== "assistant")
          throw new Error("assistant credential did not resolve");
        assert.eq(first.assistantId, "assistant_alpha");
        assert.eq(
          table.resolve(orphanToken),
          null,
          "assistant without policy grants nothing",
        );

        (first as { assistantId: string }).assistantId = "owner";
        first.policy.assistantId = "mutated";
        const second = table.resolve(assistantToken);
        assert.ok(second?.role === "assistant");
        if (second?.role !== "assistant")
          throw new Error("assistant credential did not resolve");
        assert.eq(
          second.assistantId,
          "assistant_alpha",
          "returned callers cannot mutate the mapping",
        );
        assert.eq(second.policy.assistantId, "assistant_alpha");

        for (const missing of [
          undefined,
          null,
          "",
          "short",
          `${"x".repeat(32)}\n`,
        ])
          assert.eq(table.resolve(missing), null);
        assert.eq(
          table.resolve(generateToken()),
          null,
          "unknown valid credential grants nothing",
        );

        const visible = `${JSON.stringify(table)} ${inspect(table, { showHidden: true })}`;
        for (const token of [ownerToken, assistantToken, orphanToken])
          assert.ok(
            !visible.includes(token),
            "credential table introspection exposes no raw token",
          );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("denies a valid assistant when an orphan identity duplicates its token", () => {
      const root = makeRoot("memori-auth-assistant-orphan-collision-");
      try {
        const shared = generateToken();
        writeTokenFile(root, "assistant_valid", shared);
        writeTokenFile(root, "assistant_orphan", shared);
        const policy = makePolicy({ assistantId: "assistant_valid" });
        const table = loadCredentialTable(
          root,
          new Map([[policy.assistantId, policy]]),
        );
        assert.eq(table.size, 0);
        assert.eq(table.resolve(shared), null);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("denies the owner when an orphan identity duplicates its token", () => {
      const root = makeRoot("memori-auth-owner-orphan-collision-");
      try {
        const shared = generateToken();
        writeTokenFile(root, "owner", shared);
        writeTokenFile(root, "assistant_orphan", shared);
        const table = loadCredentialTable(root, new Map());
        assert.eq(table.size, 0);
        assert.eq(table.resolve(shared), null);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects a policy Map key whose policy assistantId does not match", () => {
      const root = makeRoot("memori-auth-policy-mismatch-");
      try {
        const token = generateToken();
        writeTokenFile(root, "assistant_expected", token);
        const mismatched = makePolicy({ assistantId: "assistant_other" });
        const table = loadCredentialTable(
          root,
          new Map([["assistant_expected", mismatched]]),
        );
        assert.eq(table.size, 0);
        assert.eq(table.resolve(token), null);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("skips corrupt, unsafe-mode, symlink, and non-regular entries fail-closed", () => {
      const root = makeRoot("memori-auth-corrupt-");
      try {
        const validText = generateToken();
        const shortPath = createRawCredential(root, "assistant_short", "short");
        const controlPath = createRawCredential(
          root,
          "assistant_control",
          `${"c".repeat(32)}\n`,
        );
        const largePath = createRawCredential(
          root,
          "assistant_large",
          "l".repeat(MAX_CREDENTIAL_BYTES + 1),
        );
        const utf8Path = createRawCredential(
          root,
          "assistant_utf8",
          Buffer.concat([Buffer.from("u".repeat(32)), Buffer.from([0xff])]),
        );
        const insecurePath = createRawCredential(
          root,
          "assistant_insecure",
          validText,
          0o644,
        );
        const directoryPath = path.join(tokensDir(root), "assistant_directory");
        fs.mkdirSync(directoryPath, { mode: 0o700 });
        const outsidePath = path.join(root, "outside-credential");
        fs.writeFileSync(outsidePath, validText, { mode: 0o600 });
        if (process.platform !== "win32") fs.chmodSync(outsidePath, 0o600);
        const symlinkPath = path.join(tokensDir(root), "assistant_symlink");
        fs.symlinkSync(outsidePath, symlinkPath);

        const ids = [
          "assistant_short",
          "assistant_control",
          "assistant_large",
          "assistant_utf8",
          "assistant_insecure",
          "assistant_directory",
          "assistant_symlink",
        ];
        const policies = new Map(
          ids.map((assistantId) => [assistantId, makePolicy({ assistantId })]),
        );
        const table = loadCredentialTable(root, policies);
        assert.eq(table.size, 0);
        assert.eq(table.resolve(validText), null);

        expectAuthError("invalid_token", () => readTokenFile(shortPath), [
          root,
        ]);
        expectAuthError("invalid_token", () => readTokenFile(controlPath), [
          root,
        ]);
        expectAuthError(
          "token_file_too_large",
          () => readTokenFile(largePath),
          [root],
        );
        expectAuthError("invalid_token", () => readTokenFile(utf8Path), [root]);
        if (process.platform !== "win32")
          expectAuthError(
            "insecure_token_mode",
            () => readTokenFile(insecurePath),
            [root],
          );
        expectAuthError(
          "token_file_not_regular",
          () => readTokenFile(directoryPath),
          [root],
        );
        expectAuthError(
          "token_file_symlink",
          () => readTokenFile(symlinkPath),
          [root],
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("denies duplicate-token collisions and uses digest-wide timing-safe comparison", () => {
      const root = makeRoot("memori-auth-collision-");
      try {
        const shared = generateToken();
        writeTokenFile(root, "owner", shared);
        writeTokenFile(root, "assistant_collision", shared);
        const policy = makePolicy({ assistantId: "assistant_collision" });
        const table = loadCredentialTable(
          root,
          new Map([[policy.assistantId, policy]]),
        );
        assert.eq(
          table.size,
          0,
          "collided identities are excluded from grants",
        );
        assert.eq(
          table.resolve(shared),
          null,
          "a collided credential grants neither identity",
        );

        const source = fs.readFileSync(
          new URL("../apps/daemon/src/auth.ts", import.meta.url),
          "utf8",
        );
        assert.ok(
          source.includes("timingSafeEqual(candidateDigest, entry.digest)"),
        );
        assert.ok(source.includes("for (const entry of digests)"));
        assert.ok(!source.includes("new Map<string, Caller>"));
        assert.ok(!source.includes("map.get(t)"));
        assert.ok(
          source.includes("32 random bytes provide 256 bits of entropy"),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rotation takes effect only in a newly loaded credential table", () => {
      const root = makeRoot("memori-auth-rotation-");
      try {
        const assistantId = "assistant_rotate";
        const oldToken = generateToken();
        const newToken = generateToken();
        const policy = makePolicy({ assistantId });
        const policies = new Map([[assistantId, policy]]);

        writeTokenFile(root, assistantId, oldToken);
        const before = loadCredentialTable(root, policies);
        assert.eq(before.resolve(oldToken)?.role, "assistant");

        writeTokenFile(root, assistantId, newToken);
        const after = loadCredentialTable(root, policies);
        assert.eq(
          after.resolve(oldToken),
          null,
          "reloaded table invalidates rotated credential",
        );
        const caller = after.resolve(newToken);
        assert.ok(caller?.role === "assistant");
        if (caller?.role !== "assistant")
          throw new Error("rotated credential did not resolve");
        assert.eq(caller.assistantId, assistantId);
        assert.eq(fs.readdirSync(tokensDir(root)), [assistantId]);
        assertTokenMode0600(path.join(tokensDir(root), assistantId));
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["unit", "security"],
);
