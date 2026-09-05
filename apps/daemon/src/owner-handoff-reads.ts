/**
 * Pure projections and cursor helpers for the owner-only handoff reads.
 *
 * Nothing here touches the filesystem: the strict frozen readers in
 * `handoff-files.ts` stay the only source of capsule bytes and the Authority
 * supplies its per-process cursor key. Cursors are HMAC-bound to the exact
 * observed source identities, the relevant tombstone snapshot, the vault
 * revision, the normalized request filters, and the emitted row offset, so a
 * page can only be continued against the trusted state that produced it.
 */
import * as crypto from "node:crypto";

import type { Tombstone } from "@memori/audit";
import type {
  HandoffCapsuleV1,
  OwnerHandoffListRequest,
  OwnerHandoffSummary,
  OwnerHandoffVersionSummary,
} from "@memori/schema";
import { canonicalHash, canonicalStringify } from "@memori/schema";

/** Mirrors the strict reader's id rules so invalid ids never reach a path. */
const REQUEST_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const REQUEST_RESERVED_IDS = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "clock$",
  "owner",
  "root",
  "admin",
  "administrator",
  "system",
]);

const CURSOR_ASCII = /^[\x21-\x7e]+$/;
const BASE64URL_BODY = /^[A-Za-z0-9_-]+$/;
const BASE64URL_MAC_32 = /^[A-Za-z0-9_-]{43}$/;
const CANONICAL_DECIMAL = /^(?:0|[1-9][0-9]{0,17})$/;
const CURSOR_VERSION = 2;
const MAX_CURSOR_BYTES = 512;

export type OwnerHandoffCursorOperation =
  "owner_handoff_list" | "owner_handoff_history";

function compactDigest(value: string): string {
  return Buffer.from(value, "hex").toString("base64url");
}

function expandDigest(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value))
    return undefined;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === 32 ? bytes.toString("hex") : undefined;
}

function compactOperation(operation: OwnerHandoffCursorOperation): "l" | "h" {
  return operation === "owner_handoff_list" ? "l" : "h";
}

/** Trusted state a cursor was minted against. */
export interface OwnerHandoffCursorBinding {
  operation: OwnerHandoffCursorOperation;
  sourceDigest: string;
  tombstoneDigest: string;
  vaultRevision: string;
  filtersDigest: string;
  handoffId?: string;
}

export interface OwnerHandoffCursor extends OwnerHandoffCursorBinding {
  offset: number;
}

/** Strict request-side handoff id shape, checked before any path is built. */
export function isValidOwnerHandoffRequestId(id: string): boolean {
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > 128 ||
    !REQUEST_ID.test(id)
  )
    return false;
  const lower = id.toLowerCase();
  return (
    !REQUEST_RESERVED_IDS.has(lower) &&
    !/^(?:com|lpt)[1-9]$/.test(lower) &&
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

/** Tombstoned handoff target ids; capsules with these ids are hidden. */
export function handoffTombstoneTargetIds(
  tombstones: readonly Tombstone[],
): Set<string> {
  const targets = new Set<string>();
  for (const tombstone of tombstones)
    if (tombstone.kind === "handoff") targets.add(tombstone.targetId);
  return targets;
}

/** Digest over the full observed ordered current capsule identities. */
export function ownerHandoffListSourceDigest(
  capsules: readonly HandoffCapsuleV1[],
): string {
  return canonicalHash(
    capsules.map((capsule) => ({
      id: capsule.id,
      version: capsule.version,
      contentHash: capsule.contentHash,
    })),
  );
}

/** Digest over the current plus every retained version of one handoff. */
export function ownerHandoffHistorySourceDigest(
  versions: readonly HandoffCapsuleV1[],
): string {
  return canonicalHash(
    versions.map((capsule) => ({
      id: capsule.id,
      version: capsule.version,
      contentHash: capsule.contentHash,
    })),
  );
}

/** Digest over the relevant full tombstone snapshot (handoff kind rows). */
export function ownerHandoffTombstoneDigest(
  tombstones: readonly Tombstone[],
): string {
  return canonicalHash(tombstones.filter((row) => row.kind === "handoff"));
}

/** Digest binding the normalized list filters, including the effective limit. */
export function ownerHandoffListFiltersDigest(
  request: OwnerHandoffListRequest,
  limit: number,
): string {
  return canonicalHash({
    ...(request.query === undefined ? {} : { query: request.query }),
    ...(request.status === undefined ? {} : { status: request.status }),
    ...(request.projectId === undefined
      ? {}
      : { projectId: request.projectId }),
    limit,
  });
}

/** Digest binding the normalized history filters, including the limit. */
export function ownerHandoffHistoryFiltersDigest(limit: number): string {
  return canonicalHash({ limit });
}

/**
 * Exact list filters. `query` is a case-sensitive substring of the capsule
 * title only — never capsule content, references, or task bodies — and
 * `status`/`projectId` compare exactly.
 */
export function ownerHandoffListMatches(
  capsule: HandoffCapsuleV1,
  request: OwnerHandoffListRequest,
): boolean {
  if (request.status !== undefined && capsule.status !== request.status)
    return false;
  if (
    request.projectId !== undefined &&
    capsule.projectId !== request.projectId
  )
    return false;
  if (request.query !== undefined && !capsule.title.includes(request.query))
    return false;
  return true;
}

/** Bounded list row; canonical capsule content stays detail-only. */
export function ownerHandoffListSummary(
  capsule: HandoffCapsuleV1,
): OwnerHandoffSummary {
  return {
    id: capsule.id,
    version: capsule.version,
    projectId: capsule.projectId,
    title: capsule.title,
    status: capsule.status,
    tokenBudget: capsule.tokenBudget,
    createdAt: capsule.createdAt,
    updatedAt: capsule.updatedAt,
    contentHash: capsule.contentHash,
    ...(capsule.targetAssistantId === undefined
      ? {}
      : { targetAssistantId: capsule.targetAssistantId }),
    ...(capsule.expiresAt === undefined
      ? {}
      : { expiresAt: capsule.expiresAt }),
  };
}

/** Content-free history row; only the current version is marked. */
export function ownerHandoffVersionSummary(
  capsule: HandoffCapsuleV1,
  isCurrent: boolean,
): OwnerHandoffVersionSummary {
  return {
    version: capsule.version,
    status: capsule.status,
    title: capsule.title,
    updatedAt: capsule.updatedAt,
    contentHash: capsule.contentHash,
    isCurrent,
  };
}

/** Mint the exact `canonical-base64url.body.mac` cursor, or nothing if oversized. */
export function encodeOwnerHandoffCursor(
  key: Buffer,
  binding: OwnerHandoffCursorBinding,
  offset: number,
): string | undefined {
  const body = Buffer.from(
    canonicalStringify({
      v: CURSOR_VERSION,
      o: compactOperation(binding.operation),
      d: compactDigest(binding.sourceDigest),
      t: compactDigest(binding.tombstoneDigest),
      r: binding.vaultRevision,
      f: compactDigest(binding.filtersDigest),
      ...(binding.handoffId === undefined ? {} : { i: binding.handoffId }),
      c: offset,
    }),
    "utf8",
  ).toString("base64url");
  const token = `${body}.${crypto
    .createHmac("sha256", key)
    .update(body)
    .digest("base64url")}`;
  return token.length > MAX_CURSOR_BYTES ? undefined : token;
}

/**
 * Verify and decode a cursor for one operation. The token must be bounded
 * printable ASCII with exactly one dot, carry a constant-time-verified
 * authenticator, and re-encode to the exact canonical body it was minted
 * with; anything else is rejected without touching trusted state.
 */
export function decodeOwnerHandoffCursor(
  key: Buffer,
  token: string,
  operation: OwnerHandoffCursorOperation,
): OwnerHandoffCursor | undefined {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_CURSOR_BYTES ||
    !CURSOR_ASCII.test(token)
  )
    return undefined;
  const separator = token.indexOf(".");
  if (separator <= 0 || token.indexOf(".", separator + 1) !== -1)
    return undefined;
  const body = token.slice(0, separator);
  const mac = token.slice(separator + 1);
  if (!BASE64URL_BODY.test(body) || !BASE64URL_MAC_32.test(mac))
    return undefined;
  const expected = crypto
    .createHmac("sha256", key)
    .update(body)
    .digest("base64url");
  const given = Buffer.from(mac, "ascii");
  const computed = Buffer.from(expected, "ascii");
  if (
    given.length !== computed.length ||
    !crypto.timingSafeEqual(given, computed)
  )
    return undefined;
  let text: string;
  let parsed: unknown;
  try {
    text = Buffer.from(body, "base64url").toString("utf8");
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    return undefined;
  const state = parsed as Record<string, unknown>;
  const fields = new Set(Object.keys(state));
  const history = operation === "owner_handoff_history";
  if (
    fields.size !== (history ? 8 : 7) ||
    !fields.has("v") ||
    !fields.has("o") ||
    !fields.has("d") ||
    !fields.has("t") ||
    !fields.has("r") ||
    !fields.has("f") ||
    !fields.has("c") ||
    (history ? !fields.has("i") : fields.has("i"))
  )
    return undefined;
  const cursorVersion = state.v;
  const cursorOperation = state.o;
  const sourceDigest = expandDigest(state.d);
  const tombstoneDigest = expandDigest(state.t);
  const vaultRevision = state.r;
  const filtersDigest = expandDigest(state.f);
  const handoffId = state.i;
  const cursorOffset = state.c;
  if (
    cursorVersion !== CURSOR_VERSION ||
    cursorOperation !== compactOperation(operation) ||
    sourceDigest === undefined ||
    tombstoneDigest === undefined ||
    filtersDigest === undefined ||
    typeof vaultRevision !== "string" ||
    !CANONICAL_DECIMAL.test(vaultRevision) ||
    typeof cursorOffset !== "number" ||
    !Number.isSafeInteger(cursorOffset) ||
    cursorOffset < 1
  )
    return undefined;
  let validatedHandoffId: string | undefined;
  if (history) {
    if (
      typeof handoffId !== "string" ||
      !isValidOwnerHandoffRequestId(handoffId)
    )
      return undefined;
    validatedHandoffId = handoffId;
  }
  const cursor: OwnerHandoffCursor = {
    operation,
    sourceDigest,
    tombstoneDigest,
    vaultRevision,
    filtersDigest,
    ...(validatedHandoffId === undefined
      ? {}
      : { handoffId: validatedHandoffId }),
    offset: cursorOffset,
  };
  const rebuilt = canonicalStringify({
    v: CURSOR_VERSION,
    o: compactOperation(cursor.operation),
    d: compactDigest(cursor.sourceDigest),
    t: compactDigest(cursor.tombstoneDigest),
    r: cursor.vaultRevision,
    f: compactDigest(cursor.filtersDigest),
    ...(cursor.handoffId === undefined ? {} : { i: cursor.handoffId }),
    c: cursor.offset,
  });
  return rebuilt === text ? cursor : undefined;
}
