/**
 * Pure helpers, request hashing, and durable log validation for owner handoff mutations (C1C).
 */
import {
  canonicalHash,
  canonicalStringify,
  validateOwnerHandoffMutationRecord,
  type OwnerHandoffMutationRecord,
  type OwnerHandoffOperation,
} from "@memori/schema";
import { jsonlLog } from "@memori/audit";
import { AuthorityError } from "./authority.ts";

const MUTATION_ID_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const RESERVED_NAMES = new Set([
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

/**
 * Strict request-side handoff mutation id shape (safe resource grammar <= 128 chars).
 */
export function isValidOwnerHandoffMutationId(id: string): boolean {
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > 128 ||
    !MUTATION_ID_REGEX.test(id)
  ) {
    return false;
  }
  const lower = id.toLowerCase();
  return (
    !RESERVED_NAMES.has(lower) &&
    !/^(?:com|lpt)[1-9]$/.test(lower) &&
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
}

/**
 * Deterministic handoff ID derived from vaultId and mutationId under the explicit domain.
 * Format: "handoff-" + first 40 hex chars of canonical SHA-256.
 */
export function ownerHandoffDeterministicId(
  vaultId: string,
  mutationId: string,
): string {
  const hash = canonicalHash({
    domain: "memori-owner-handoff-create/1",
    vaultId,
    mutationId,
  });
  return `handoff-${hash.slice(0, 40)}`;
}

/**
 * Domain-separated request hash binding vaultId, operation, path, and full validated request.
 */
export function ownerHandoffRequestHash(params: {
  vaultId: string;
  operation: OwnerHandoffOperation;
  path: string;
  request: unknown;
}): string {
  return canonicalHash({
    domain: "memori-owner-handoff-mutation-request/1",
    vaultId: params.vaultId,
    operation: params.operation,
    path: params.path,
    request: params.request,
  });
}

/**
 * Read the full bounded durable log for owner handoff mutations.
 *
 * Rules:
 * - Loading missing log is trusted empty ([]).
 * - Read error, malformed lines, or corrupt log throws 503 mutation_unavailable.
 * - Strict unique: exact canonical duplicates are allowed (idempotent duplicate rows).
 * - Conflicting duplicate mutationIds throw 503 mutation_unavailable.
 */
export async function readOwnerHandoffMutationsLog(
  root: string,
): Promise<OwnerHandoffMutationRecord[]> {
  let rawRows: Record<string, unknown>[];
  try {
    rawRows = await jsonlLog<Record<string, unknown>>(
      root,
      "audit",
      "handoff-mutations.jsonl",
    ).readAll();
  } catch {
    throw new AuthorityError(
      "mutation_unavailable",
      "durable mutation outcomes are unavailable",
    );
  }

  const validatedRows: OwnerHandoffMutationRecord[] = [];
  for (const raw of rawRows) {
    try {
      const record = validateOwnerHandoffMutationRecord(raw);
      validatedRows.push(record);
    } catch {
      throw new AuthorityError(
        "mutation_unavailable",
        "durable mutation outcomes are unavailable",
      );
    }
  }

  const unique = new Map<string, OwnerHandoffMutationRecord>();
  for (const row of validatedRows) {
    const prior = unique.get(row.mutationId);
    if (prior !== undefined) {
      if (canonicalStringify(prior) !== canonicalStringify(row)) {
        throw new AuthorityError(
          "mutation_unavailable",
          "durable mutation outcomes are unavailable",
        );
      }
      // Exact canonical duplicate allowed: do nothing
    } else {
      unique.set(row.mutationId, row);
    }
  }

  return [...unique.values()];
}

/**
 * Find a durable mutation record by mutationId from the full bounded log.
 */
export async function findOwnerHandoffMutationRecord(
  root: string,
  mutationId: string,
): Promise<OwnerHandoffMutationRecord | undefined> {
  const rows = await readOwnerHandoffMutationsLog(root);
  return rows.find((r) => r.mutationId === mutationId);
}

/**
 * Append a committed outcome to the handoff mutations log.
 * Fails closed with committed_bookkeeping_failed if append fails or if the fault hook is triggered.
 */
export async function appendOwnerHandoffMutationRecord(
  root: string,
  record: OwnerHandoffMutationRecord,
  hookFail?: boolean,
): Promise<void> {
  validateOwnerHandoffMutationRecord(record);
  try {
    if (hookFail) {
      throw new Error("simulated handoff mutation outcome append failure");
    }
    await jsonlLog<Record<string, unknown>>(
      root,
      "audit",
      "handoff-mutations.jsonl",
    ).append(record as unknown as Record<string, unknown>);
  } catch {
    throw new AuthorityError(
      "committed_bookkeeping_failed",
      "handoff mutation was committed; reread before retrying",
    );
  }
}
