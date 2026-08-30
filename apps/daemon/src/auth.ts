import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { TextDecoder } from "node:util";
import type { AssistantPolicyV1 } from "@memori/schema";

export type Caller =
  | { role: "owner" }
  | { role: "assistant"; assistantId: string; policy: AssistantPolicyV1 };

export type AuthErrorCode =
  | "bad_token_name"
  | "invalid_token"
  | "token_file_unavailable"
  | "token_file_symlink"
  | "token_file_not_regular"
  | "token_file_too_large"
  | "insecure_token_mode"
  | "unsafe_tokens_dir"
  | "token_write_failed";

const OWNER_NAME = "owner";
export const TOKEN_ENTROPY_BYTES = 32;
export const MIN_CREDENTIAL_LENGTH = 32;
export const MAX_CREDENTIAL_BYTES = 1024;
export const MAX_CREDENTIAL_NAME_LENGTH = 64;
const TOKEN_FILE_MODE = 0o600;
const TOKEN_DIRECTORY_MODE = 0o700;
const SHA256_BYTES = 32;
const POSIX_MODES = process.platform !== "win32";

const RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "root",
  "admin",
  "administrator",
  "system",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(`auth[${code}]: ${message}`);
    this.name = "AuthError";
    this.code = code;
  }
}

function fail(code: AuthErrorCode, message: string): never {
  throw new AuthError(code, message);
}

export function tokensDir(root: string): string {
  return path.join(root, "tokens");
}

/** Opaque bearer credential: 32 random bytes provide 256 bits of entropy. */
export function generateToken(): string {
  return randomBytes(TOKEN_ENTROPY_BYTES).toString("hex");
}

function isSafeCredentialName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_CREDENTIAL_NAME_LENGTH)
    return false;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(name)) return false;

  const lower = name.toLowerCase();
  if (lower === OWNER_NAME && name !== OWNER_NAME) return false;
  if (RESERVED_NAMES.has(lower)) return false;
  if (lower.startsWith("tmp") || lower.startsWith("temp")) return false;
  if (lower.endsWith("tmp") || lower.endsWith("temp")) return false;
  return true;
}

function assertCredentialName(name: string): void {
  if (!isSafeCredentialName(name))
    fail("bad_token_name", "credential identity name is invalid");
}

function isValidCredentialText(token: string): boolean {
  return (
    token.length >= MIN_CREDENTIAL_LENGTH &&
    token.length <= MAX_CREDENTIAL_BYTES &&
    /^[\x21-\x7e]+$/.test(token)
  );
}

function assertCredentialText(token: string): void {
  if (!isValidCredentialText(token))
    fail("invalid_token", "credential content is invalid");
}

function sameFile(left: fs.Stats, right: fs.Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

interface OpenDirectory {
  readonly path: string;
  readonly fd: number;
  readonly stats: fs.Stats;
}

function openTokensDirectory(root: string, create: boolean): OpenDirectory {
  const dir = tokensDir(root);
  if (create) {
    try {
      fs.mkdirSync(dir, { mode: TOKEN_DIRECTORY_MODE });
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        (error as NodeJS.ErrnoException).code === "EEXIST"
      ))
        return fail("unsafe_tokens_dir", "credential directory is unavailable");
    }
  }

  let initial: fs.Stats;
  try {
    initial = fs.lstatSync(dir);
  } catch {
    return fail("unsafe_tokens_dir", "credential directory is unavailable");
  }
  if (initial.isSymbolicLink() || !initial.isDirectory())
    return fail("unsafe_tokens_dir", "credential directory is unsafe");

  let fd: number;
  try {
    fd = fs.openSync(
      dir,
      fs.constants.O_RDONLY |
        (fs.constants.O_DIRECTORY ?? 0) |
        (fs.constants.O_NOFOLLOW ?? 0),
    );
  } catch {
    return fail("unsafe_tokens_dir", "credential directory is unavailable");
  }

  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isDirectory() || !sameFile(initial, opened))
      return fail(
        "unsafe_tokens_dir",
        "credential directory changed during validation",
      );
    if (create && POSIX_MODES) {
      fs.fchmodSync(fd, TOKEN_DIRECTORY_MODE);
    } else if (POSIX_MODES) {
      if ((opened.mode & 0o7777) !== TOKEN_DIRECTORY_MODE)
        return fail(
          "unsafe_tokens_dir",
          "credential directory permissions are insecure",
        );
    }
    return { path: dir, fd, stats: fs.fstatSync(fd) };
  } catch (error) {
    try {
      fs.closeSync(fd);
    } catch {
      /* descriptor already unavailable */
    }
    if (error instanceof AuthError) throw error;
    return fail("unsafe_tokens_dir", "credential directory is unavailable");
  }
}

function assertDirectoryUnchanged(directory: OpenDirectory): void {
  let current: fs.Stats;
  try {
    current = fs.lstatSync(directory.path);
  } catch {
    return fail(
      "unsafe_tokens_dir",
      "credential directory changed during validation",
    );
  }
  if (
    current.isSymbolicLink() ||
    !current.isDirectory() ||
    !sameFile(directory.stats, current)
  )
    return fail(
      "unsafe_tokens_dir",
      "credential directory changed during validation",
    );
}

function closeQuietly(fd: number | undefined): void {
  if (fd === undefined) return;
  try {
    fs.closeSync(fd);
  } catch {
    /* preserve the sanitized primary result */
  }
}

function unlinkExact(filePath: string, expected: fs.Stats | undefined): void {
  if (expected === undefined) return;
  try {
    const current = fs.lstatSync(filePath);
    if (!current.isSymbolicLink() && sameFile(expected, current))
      fs.unlinkSync(filePath);
  } catch {
    // Best-effort cleanup only; never expose a local path or raw OS error.
  }
}

function assertReplaceableTarget(target: string): void {
  let existing: fs.Stats;
  try {
    existing = fs.lstatSync(target);
  } catch (error) {
    if (isMissing(error)) return;
    return fail(
      "token_write_failed",
      "credential file cannot be replaced safely",
    );
  }
  if (existing.isSymbolicLink())
    return fail("token_file_symlink", "credential file must not be a symlink");
  if (!existing.isFile())
    return fail("token_file_not_regular", "credential file must be regular");
}

function writeAll(fd: number, data: Buffer): void {
  let offset = 0;
  while (offset < data.length) {
    const count = fs.writeSync(fd, data, offset, data.length - offset);
    if (count <= 0)
      return fail("token_write_failed", "credential file could not be written");
    offset += count;
  }
}

/**
 * Atomically write an owner-only credential file. The temporary file is
 * exclusively created inside a verified non-symlink directory, remains open
 * through rename verification, and is removed by exact inode on failure.
 */
export function writeTokenFile(
  root: string,
  name: string,
  token: string,
): string {
  assertCredentialName(name);
  assertCredentialText(token);

  let directory: OpenDirectory | undefined;
  let fileFd: number | undefined;
  let written: fs.Stats | undefined;
  let temp = "";
  let tempLive = false;
  let targetLive = false;
  let succeeded = false;
  const target = path.join(tokensDir(root), name);

  try {
    directory = openTokensDirectory(root, true);
    assertDirectoryUnchanged(directory);
    assertReplaceableTarget(target);

    temp = path.join(
      directory.path,
      `.credential-${randomBytes(16).toString("hex")}.tmp`,
    );
    fileFd = fs.openSync(
      temp,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        (fs.constants.O_NOFOLLOW ?? 0),
      TOKEN_FILE_MODE,
    );
    tempLive = true;
    written = fs.fstatSync(fileFd);
    writeAll(fileFd, Buffer.from(token, "ascii"));
    if (POSIX_MODES) fs.fchmodSync(fileFd, TOKEN_FILE_MODE);
    fs.fsyncSync(fileFd);
    written = fs.fstatSync(fileFd);
    if (
      !written.isFile() ||
      (POSIX_MODES && (written.mode & 0o7777) !== TOKEN_FILE_MODE)
    )
      return fail("token_write_failed", "credential file could not be secured");

    assertDirectoryUnchanged(directory);
    assertReplaceableTarget(target);
    fs.renameSync(temp, target);
    tempLive = false;
    targetLive = true;

    const committed = fs.lstatSync(target);
    if (
      committed.isSymbolicLink() ||
      !committed.isFile() ||
      !sameFile(written, committed) ||
      (POSIX_MODES && (committed.mode & 0o7777) !== TOKEN_FILE_MODE)
    )
      return fail(
        "token_write_failed",
        "credential file commit validation failed",
      );
    assertDirectoryUnchanged(directory);
    try {
      fs.fsyncSync(directory.fd);
    } catch {
      /* platform-dependent */
    }
    succeeded = true;
    return target;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return fail("token_write_failed", "credential file could not be written");
  } finally {
    // Preserve the final inode while the descriptor is valid, then close the
    // descriptor before removing the exact failed artifact.
    if (!succeeded) {
      if (fileFd !== undefined) {
        try {
          written = fs.fstatSync(fileFd);
        } catch {
          /* best effort */
        }
      }
    }
    closeQuietly(fileFd);
    if (!succeeded) {
      if (tempLive) unlinkExact(temp, written);
      else if (targetLive) unlinkExact(target, written);
    }
    closeQuietly(directory?.fd);
  }
}

/** Read one bounded, regular, non-symlink, exact-mode credential file. */
export function readTokenFile(filePath: string): string {
  let initial: fs.Stats;
  try {
    initial = fs.lstatSync(filePath);
  } catch {
    return fail("token_file_unavailable", "credential file is unavailable");
  }
  if (initial.isSymbolicLink())
    return fail("token_file_symlink", "credential file must not be a symlink");
  if (!initial.isFile())
    return fail("token_file_not_regular", "credential file must be regular");
  if (initial.size > MAX_CREDENTIAL_BYTES)
    return fail(
      "token_file_too_large",
      "credential file exceeds the size limit",
    );
  if (POSIX_MODES && (initial.mode & 0o7777) !== TOKEN_FILE_MODE)
    return fail(
      "insecure_token_mode",
      "credential file permissions are insecure",
    );

  let fd: number | undefined;
  try {
    fd = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFile(initial, opened))
      return fail(
        "token_file_not_regular",
        "credential file changed during validation",
      );
    if (opened.size > MAX_CREDENTIAL_BYTES)
      return fail(
        "token_file_too_large",
        "credential file exceeds the size limit",
      );
    if (POSIX_MODES && (opened.mode & 0o7777) !== TOKEN_FILE_MODE)
      return fail(
        "insecure_token_mode",
        "credential file permissions are insecure",
      );

    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(
        Math.min(256, MAX_CREDENTIAL_BYTES + 1 - total),
      );
      const count = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_CREDENTIAL_BYTES)
        return fail(
          "token_file_too_large",
          "credential file exceeds the size limit",
        );
      chunks.push(chunk.subarray(0, count));
    }

    let token: string;
    try {
      token = new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks),
      );
    } catch {
      return fail("invalid_token", "credential encoding is invalid");
    }
    assertCredentialText(token);
    return token;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return fail("token_file_unavailable", "credential file is unavailable");
  } finally {
    closeQuietly(fd);
  }
}

export interface CredentialTable {
  resolve(token: string | null | undefined): Caller | null;
  readonly size: number;
}

type StoredCaller =
  | { readonly role: "owner" }
  | {
      readonly role: "assistant";
      readonly assistantId: string;
      readonly policy: AssistantPolicyV1;
    };

interface DigestEntry {
  readonly digest: Buffer;
  caller: StoredCaller | null;
}

function digestCredential(token: string): Buffer {
  return createHash("sha256").update(token, "ascii").digest();
}

function copyCaller(caller: StoredCaller): Caller {
  if (caller.role === "owner") return { role: "owner" };
  return {
    role: "assistant",
    assistantId: caller.assistantId,
    policy: structuredClone(caller.policy),
  };
}

function emptyCredentialTable(): CredentialTable {
  return {
    resolve: () => null,
    size: 0,
  };
}

/**
 * Load credentials into digest-only entries. Resolution hashes a valid
 * presented credential once, compares it against every stored SHA-256 digest
 * with timingSafeEqual, and returns a fresh caller object. Duplicate secrets
 * across identities mark that digest as collided and grant no identity.
 */
export function loadCredentialTable(
  root: string,
  policies: Map<string, AssistantPolicyV1>,
): CredentialTable {
  let directory: OpenDirectory;
  try {
    directory = openTokensDirectory(root, false);
  } catch {
    return emptyCredentialTable();
  }

  const digests: DigestEntry[] = [];
  try {
    assertDirectoryUnchanged(directory);
    const names = fs.readdirSync(directory.path).sort();
    for (const name of names) {
      assertDirectoryUnchanged(directory);
      if (!isSafeCredentialName(name)) continue;

      let token: string;
      try {
        token = readTokenFile(path.join(directory.path, name));
      } catch {
        continue;
      }

      let caller: StoredCaller | null;
      if (name === OWNER_NAME) {
        caller = { role: "owner" };
      } else {
        const policy = policies.get(name);
        caller =
          policy === undefined || policy.assistantId !== name
            ? null
            : {
                role: "assistant",
                assistantId: name,
                policy: structuredClone(policy),
              };
      }

      const digest = digestCredential(token);
      let duplicate: DigestEntry | undefined;
      for (const entry of digests) {
        if (timingSafeEqual(digest, entry.digest)) duplicate = entry;
      }
      if (duplicate === undefined) digests.push({ digest, caller });
      else duplicate.caller = null;
    }
    assertDirectoryUnchanged(directory);
  } catch {
    return emptyCredentialTable();
  } finally {
    closeQuietly(directory.fd);
  }

  const size = digests.reduce(
    (count, entry) => count + (entry.caller === null ? 0 : 1),
    0,
  );
  return {
    resolve(token) {
      if (typeof token !== "string" || !isValidCredentialText(token))
        return null;
      const candidateDigest = digestCredential(token);
      if (candidateDigest.length !== SHA256_BYTES) return null;

      let matched: StoredCaller | null = null;
      let ambiguous = false;
      for (const entry of digests) {
        const equal = timingSafeEqual(candidateDigest, entry.digest);
        if (!equal) continue;
        if (entry.caller === null || matched !== null) ambiguous = true;
        else matched = entry.caller;
      }
      return matched === null || ambiguous ? null : copyCaller(matched);
    },
    size,
  };
}

/** Enforce exact 0600 mode without following a symlink (POSIX only). */
export function assertTokenMode0600(filePath: string): void {
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(filePath);
  } catch {
    return fail("token_file_unavailable", "credential file is unavailable");
  }
  if (stats.isSymbolicLink())
    return fail("token_file_symlink", "credential file must not be a symlink");
  if (!stats.isFile())
    return fail("token_file_not_regular", "credential file must be regular");
  if (POSIX_MODES && (stats.mode & 0o7777) !== TOKEN_FILE_MODE)
    return fail(
      "insecure_token_mode",
      "credential file permissions are insecure",
    );
}
