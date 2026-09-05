/**
 * Pure strict response parsers for owner portable, backup, and isolated-restore
 * endpoints in browser contexts.
 *
 * Enforces byte limits, Unicode sanity, exact key sets, and response bindings
 * without Node dependencies (no Buffer, no fs).
 */

import type {
  BackupPublicationResult,
  BackupStatusResult,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestoreResultMetadata,
  PortableActionSummary,
  PortableExportResult,
  PortableImportResult,
  PortableOutcomeStatus,
  PortablePlanSummary,
  PortableRecoveryResult,
} from "@memori/schema/src/wire.ts";

export const PORTABLE_PLAN_RESPONSE_BYTES = 512 * 1024;
export const PORTABLE_MUTATION_RESPONSE_BYTES = 64 * 1024;
export const BACKUP_PUBLICATION_RESPONSE_BYTES = 64 * 1024;
export const RESTORE_PLAN_RESPONSE_BYTES = 64 * 1024;
export const RESTORE_OUTCOME_RESPONSE_BYTES = 64 * 1024;

const PORTABLE_RESERVED_IDS = new Set([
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function exactRecord(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  const allowed = new Set([...required, ...optional]);
  const actualKeys = Object.keys(value);
  if (
    actualKeys.some((key) => !allowed.has(key)) ||
    required.some((key) => !Object.hasOwn(value, key))
  )
    return undefined;
  return value;
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function boundedUtf8(
  value: unknown,
  maximum: number,
  allowEmpty = false,
): string | undefined {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value) ||
    new TextEncoder().encode(value).byteLength > maximum
  )
    return undefined;
  return value;
}

export function responsePortableId(value: unknown): string | undefined {
  const id = boundedUtf8(value, 128);
  if (id === undefined) return undefined;
  const lower = id.toLowerCase();
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(id) ||
    PORTABLE_RESERVED_IDS.has(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower) ||
    lower.startsWith("tmp") ||
    lower.startsWith("temp") ||
    lower.endsWith("tmp") ||
    lower.endsWith("temp")
  )
    return undefined;
  return id;
}

export function responseDigest(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    return undefined;
  }
  return value;
}

export function responseInteger(
  value: unknown,
  maximum = 10_000,
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > maximum
  ) {
    return undefined;
  }
  return value;
}

export function responsePortableConflict(value: unknown): string | undefined {
  const conflict = boundedUtf8(value, 256);
  if (conflict === undefined) return undefined;
  if (
    conflict === "action_limit" ||
    conflict === "stage_limit" ||
    conflict === "projection_limit" ||
    conflict === "output_limit"
  )
    return conflict;
  const separator = conflict.indexOf(":");
  if (separator < 1) return undefined;
  const kind = conflict.slice(0, separator);
  if (
    kind !== "tombstone_id" &&
    kind !== "non_active" &&
    kind !== "equal_version" &&
    kind !== "sensitivity"
  )
    return undefined;
  if (responsePortableId(conflict.slice(separator + 1)) === undefined) {
    return undefined;
  }
  return conflict;
}

export function portableAction(
  value: unknown,
): PortableActionSummary | undefined {
  const base = exactRecord(
    value,
    ["kind", "id"],
    ["targetId", "preHash", "postHash", "preVersion", "postVersion"],
  );
  if (base === undefined) return undefined;
  const kind = base.kind;
  const id = responsePortableId(base.id);
  if (id === undefined) return undefined;
  if (kind === "add") {
    if (!exactRecord(value, ["kind", "id", "postHash", "postVersion"]))
      return undefined;
    const postVersion = responseInteger(
      base.postVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (postVersion === undefined || postVersion < 1) return undefined;
    const postHash = responseDigest(base.postHash);
    if (postHash === undefined) return undefined;
    return {
      kind,
      id,
      postHash,
      postVersion,
    };
  }
  if (kind === "update") {
    if (
      !exactRecord(value, [
        "kind",
        "id",
        "preHash",
        "postHash",
        "preVersion",
        "postVersion",
      ])
    )
      return undefined;
    const preVersion = responseInteger(
      base.preVersion,
      Number.MAX_SAFE_INTEGER,
    );
    const postVersion = responseInteger(
      base.postVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (
      preVersion === undefined ||
      postVersion === undefined ||
      preVersion < 1 ||
      postVersion <= preVersion
    )
      return undefined;
    const preHash = responseDigest(base.preHash);
    const postHash = responseDigest(base.postHash);
    if (preHash === undefined || postHash === undefined) return undefined;
    return {
      kind,
      id,
      preHash,
      postHash,
      preVersion,
      postVersion,
    };
  }
  if (kind === "delete") {
    if (!exactRecord(value, ["kind", "id", "preHash", "preVersion"]))
      return undefined;
    const preVersion = responseInteger(
      base.preVersion,
      Number.MAX_SAFE_INTEGER,
    );
    if (preVersion === undefined || preVersion < 1) return undefined;
    const preHash = responseDigest(base.preHash);
    if (preHash === undefined) return undefined;
    return {
      kind,
      id,
      preHash,
      preVersion,
    };
  }
  if (kind === "tombstone_add") {
    if (!exactRecord(value, ["kind", "id", "targetId", "postHash"]))
      return undefined;
    const targetId = responsePortableId(base.targetId);
    const postHash = responseDigest(base.postHash);
    if (targetId === undefined || postHash === undefined) return undefined;
    return {
      kind,
      id,
      targetId,
      postHash,
    };
  }
  return undefined;
}

export function parsePortablePlanSummary(
  value: unknown,
  expectedOperation: "export" | "import",
): PortablePlanSummary | undefined {
  const row = exactRecord(value, [
    "schema",
    "operation",
    "vaultId",
    "preparedAt",
    "sourceHash",
    "destinationHash",
    "actionDigest",
    "outputHash",
    "counts",
    "actions",
    "conflicts",
    "committable",
    "secretReviewRequired",
    "planHash",
    "reviewContentIncluded",
  ]);
  if (
    row === undefined ||
    row.schema !== "memori-portable-plan/1" ||
    row.operation !== expectedOperation ||
    row.secretReviewRequired !== true ||
    row.reviewContentIncluded !== false ||
    typeof row.committable !== "boolean"
  )
    return undefined;
  const counts = exactRecord(row.counts, [
    "records",
    "tombstones",
    "actions",
    "conflicts",
  ]);
  if (counts === undefined) return undefined;
  if (!Array.isArray(row.actions) || row.actions.length > 512) return undefined;
  if (!Array.isArray(row.conflicts) || row.conflicts.length > 16)
    return undefined;
  const conflicts: string[] = [];
  for (const c of row.conflicts) {
    const parsed = responsePortableConflict(c);
    if (parsed === undefined) return undefined;
    conflicts.push(parsed);
  }
  const actions: PortableActionSummary[] = [];
  for (const a of row.actions) {
    const parsed = portableAction(a);
    if (parsed === undefined) return undefined;
    actions.push(parsed);
  }
  const preparedAt = boundedUtf8(row.preparedAt, 32);
  if (preparedAt === undefined) return undefined;
  const preparedMilliseconds = Date.parse(preparedAt);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(preparedAt) ||
    !Number.isFinite(preparedMilliseconds) ||
    new Date(preparedMilliseconds).toISOString() !== preparedAt
  )
    return undefined;
  const actionCount = responseInteger(counts.actions, 20_000);
  const conflictCount = responseInteger(counts.conflicts, 20_003);
  const records = responseInteger(counts.records);
  const tombstones = responseInteger(counts.tombstones);
  if (
    actionCount === undefined ||
    conflictCount === undefined ||
    records === undefined ||
    tombstones === undefined
  )
    return undefined;
  if (
    actions.length !== Math.min(actionCount, 512) ||
    (conflictCount === 0 && conflicts.length !== 0) ||
    (conflictCount > 0 &&
      (conflicts.length === 0 ||
        conflicts.length > Math.min(conflictCount, 16))) ||
    (row.committable && (actionCount > 512 || conflictCount !== 0))
  )
    return undefined;
  const vaultId = responsePortableId(row.vaultId);
  const sourceHash = responseDigest(row.sourceHash);
  const destinationHash = responseDigest(row.destinationHash);
  const actionDigest = responseDigest(row.actionDigest);
  const outputHash = responseDigest(row.outputHash);
  const planHash = responseDigest(row.planHash);
  if (
    vaultId === undefined ||
    sourceHash === undefined ||
    destinationHash === undefined ||
    actionDigest === undefined ||
    outputHash === undefined ||
    planHash === undefined
  )
    return undefined;
  const normalized: PortablePlanSummary = {
    schema: "memori-portable-plan/1",
    operation: expectedOperation,
    vaultId,
    preparedAt,
    sourceHash,
    destinationHash,
    actionDigest,
    outputHash,
    counts: {
      records,
      tombstones,
      actions: actionCount,
      conflicts: conflictCount,
    },
    actions,
    conflicts,
    committable: row.committable as boolean,
    secretReviewRequired: true,
    planHash,
    reviewContentIncluded: false,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(normalized);
  } catch {
    return undefined;
  }
  if (new TextEncoder().encode(serialized).byteLength > 512 * 1024)
    return undefined;
  return normalized;
}

export function parsePortableExportResult(
  value: unknown,
): PortableExportResult | undefined {
  const row = exactRecord(value, [
    "outputHash",
    "recordCount",
    "tombstoneCount",
  ]);
  if (row === undefined) return undefined;
  const outputHash = responseDigest(row.outputHash);
  const recordCount = responseInteger(row.recordCount);
  const tombstoneCount = responseInteger(row.tombstoneCount);
  if (
    outputHash === undefined ||
    recordCount === undefined ||
    tombstoneCount === undefined
  )
    return undefined;
  return { outputHash, recordCount, tombstoneCount };
}

export function parsePortableImportResult(
  value: unknown,
): PortableImportResult | undefined {
  const row = exactRecord(value, [
    "transactionId",
    "actionsApplied",
    "recordsAdded",
    "recordsUpdated",
    "recordsDeleted",
    "tombstonesAdded",
    "indexRevision",
    "cleanupPending",
  ]);
  if (
    row === undefined ||
    typeof row.transactionId !== "string" ||
    !/^ptx_[0-9a-f]{32}$/.test(row.transactionId) ||
    typeof row.cleanupPending !== "boolean"
  )
    return undefined;
  const actionsApplied = responseInteger(row.actionsApplied, 512);
  const recordsAdded = responseInteger(row.recordsAdded, 512);
  const recordsUpdated = responseInteger(row.recordsUpdated, 512);
  const recordsDeleted = responseInteger(row.recordsDeleted, 512);
  const tombstonesAdded = responseInteger(row.tombstonesAdded, 512);
  const indexRevision = responseInteger(
    row.indexRevision,
    Number.MAX_SAFE_INTEGER,
  );
  if (
    actionsApplied === undefined ||
    recordsAdded === undefined ||
    recordsUpdated === undefined ||
    recordsDeleted === undefined ||
    tombstonesAdded === undefined ||
    indexRevision === undefined ||
    actionsApplied !==
      recordsAdded + recordsUpdated + recordsDeleted + tombstonesAdded
  )
    return undefined;
  return {
    transactionId: row.transactionId,
    actionsApplied,
    recordsAdded,
    recordsUpdated,
    recordsDeleted,
    tombstonesAdded,
    indexRevision,
    cleanupPending: row.cleanupPending,
  };
}

export function parsePortableRecoveryResult(
  value: unknown,
): PortableRecoveryResult | undefined {
  const row = exactRecord(
    value,
    ["recovered", "committed", "cleanupPending"],
    ["transactionId"],
  );
  if (
    row === undefined ||
    typeof row.recovered !== "boolean" ||
    typeof row.committed !== "boolean" ||
    typeof row.cleanupPending !== "boolean"
  )
    return undefined;
  let transactionId: string | undefined;
  if (Object.hasOwn(row, "transactionId")) {
    if (
      typeof row.transactionId !== "string" ||
      !/^ptx_[0-9a-f]{32}$/.test(row.transactionId)
    )
      return undefined;
    transactionId = row.transactionId;
  }
  if (
    (row.recovered && (!row.committed || transactionId === undefined)) ||
    (!row.recovered && transactionId !== undefined)
  )
    return undefined;
  return {
    recovered: row.recovered,
    committed: row.committed,
    cleanupPending: row.cleanupPending,
    ...(transactionId === undefined ? {} : { transactionId }),
  };
}

export function parsePortableOutcomeStatus(
  value: unknown,
): PortableOutcomeStatus | undefined {
  const row = exactRecord(value, ["status"]);
  if (
    row === undefined ||
    (row.status !== "unknown" &&
      row.status !== "pending" &&
      row.status !== "committed" &&
      row.status !== "cleanup_pending")
  )
    return undefined;
  return { status: row.status };
}

export function responseBackupFilename(value: unknown): string | undefined {
  const filename = boundedUtf8(value, 255);
  if (
    filename === undefined ||
    !filename.endsWith(".mbak") ||
    filename === ".mbak" ||
    filename.includes("/") ||
    filename.includes("\\") ||
    /[\x00-\x1f\x7f:<>"|?*]/.test(filename) ||
    /[. ]\.mbak$/.test(filename) ||
    /[\ud800-\udfff]/u.test(filename)
  )
    return undefined;
  const stem = filename.slice(0, -5);
  const deviceStem = stem.split(".")[0]?.toLowerCase() ?? "";
  if (
    stem === "." ||
    stem === ".." ||
    ["con", "prn", "aux", "nul", "clock$"].includes(deviceStem) ||
    /^(?:com|lpt)[1-9]$/.test(deviceStem)
  )
    return undefined;
  return filename;
}

export function parseBackupPublicationResult(
  value: unknown,
  expectedFilename?: string,
): BackupPublicationResult | undefined {
  const row = exactRecord(value, [
    "filename",
    "vaultId",
    "sourceRevision",
    "byteLength",
    "fileHash",
  ]);
  if (row === undefined) return undefined;
  const filename = responseBackupFilename(row.filename);
  if (filename === undefined) return undefined;
  if (expectedFilename !== undefined && filename !== expectedFilename)
    return undefined;
  const vaultId = responsePortableId(row.vaultId);
  const sourceRevision = responseInteger(
    row.sourceRevision,
    Number.MAX_SAFE_INTEGER,
  );
  const byteLength = responseInteger(row.byteLength, 64 * 1024 * 1024);
  const fileHash = responseDigest(row.fileHash);
  if (
    vaultId === undefined ||
    sourceRevision === undefined ||
    byteLength === undefined ||
    byteLength < 1 ||
    fileHash === undefined
  )
    return undefined;
  return {
    filename,
    vaultId,
    sourceRevision,
    byteLength,
    fileHash,
  };
}

export function parseBackupStatusResult(
  value: unknown,
  expectedFilename?: string,
): BackupStatusResult | undefined {
  const row = exactRecord(value, ["status"], ["publication"]);
  if (row === undefined) return undefined;
  if (row.status === "unknown") {
    if (!exactRecord(value, ["status"])) return undefined;
    return { status: "unknown" };
  }
  if (row.status !== "published") return undefined;
  if (!exactRecord(value, ["status", "publication"])) return undefined;
  const publication = parseBackupPublicationResult(
    row.publication,
    expectedFilename,
  );
  if (publication === undefined) return undefined;
  return {
    status: "published",
    publication,
  };
}

export function parseIsolatedRestorePlanSummary(
  value: unknown,
): IsolatedRestorePlanSummary | undefined {
  const row = exactRecord(value, [
    "schema",
    "operation",
    "vaultId",
    "sourceRevision",
    "backupByteLength",
    "backupHash",
    "destinationHash",
    "planHash",
    "counts",
    "encryption",
    "contentIncluded",
    "overwrite",
    "committable",
  ]);
  if (
    row === undefined ||
    row.schema !== "memori-backup-restore-plan/1" ||
    row.operation !== "restore" ||
    row.encryption !== "plaintext" ||
    row.contentIncluded !== false ||
    row.overwrite !== false ||
    row.committable !== true
  )
    return undefined;
  const backupByteLength = responseInteger(
    row.backupByteLength,
    64 * 1024 * 1024,
  );
  if (backupByteLength === undefined || backupByteLength < 1) return undefined;
  const vaultId = responsePortableId(row.vaultId);
  const sourceRevision = responseInteger(
    row.sourceRevision,
    Number.MAX_SAFE_INTEGER,
  );
  const backupHash = responseDigest(row.backupHash);
  const destinationHash = responseDigest(row.destinationHash);
  const planHash = responseDigest(row.planHash);
  if (
    vaultId === undefined ||
    sourceRevision === undefined ||
    backupHash === undefined ||
    destinationHash === undefined ||
    planHash === undefined
  )
    return undefined;
  const countsRow = exactRecord(row.counts, [
    "records",
    "policies",
    "tombstones",
  ]);
  if (countsRow === undefined) return undefined;
  const records = responseInteger(countsRow.records);
  const policies = responseInteger(countsRow.policies, 1024);
  const tombstones = responseInteger(countsRow.tombstones);
  if (
    records === undefined ||
    policies === undefined ||
    tombstones === undefined
  )
    return undefined;
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId,
    sourceRevision,
    backupByteLength,
    backupHash,
    destinationHash,
    planHash,
    counts: {
      records,
      policies,
      tombstones,
    },
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  };
}

export function parseIsolatedRestoreResultMetadata(
  value: unknown,
  expectedBackupHash?: string,
): IsolatedRestoreResultMetadata | undefined {
  const row = exactRecord(value, [
    "vaultId",
    "sourceRevision",
    "backupByteLength",
    "backupHash",
    "recordCount",
    "policyCount",
    "tombstoneCount",
  ]);
  if (row === undefined) return undefined;
  const backupByteLength = responseInteger(
    row.backupByteLength,
    64 * 1024 * 1024,
  );
  if (backupByteLength === undefined || backupByteLength < 1) return undefined;
  const vaultId = responsePortableId(row.vaultId);
  const sourceRevision = responseInteger(
    row.sourceRevision,
    Number.MAX_SAFE_INTEGER,
  );
  const backupHash = responseDigest(row.backupHash);
  const recordCount = responseInteger(row.recordCount);
  const policyCount = responseInteger(row.policyCount, 1024);
  const tombstoneCount = responseInteger(row.tombstoneCount);
  if (
    vaultId === undefined ||
    sourceRevision === undefined ||
    backupHash === undefined ||
    recordCount === undefined ||
    policyCount === undefined ||
    tombstoneCount === undefined
  )
    return undefined;
  if (expectedBackupHash !== undefined && backupHash !== expectedBackupHash)
    return undefined;
  return {
    vaultId,
    sourceRevision,
    backupByteLength,
    backupHash,
    recordCount,
    policyCount,
    tombstoneCount,
  };
}

export function parseIsolatedRestoreOutcomeResult(
  value: unknown,
  expectedBackupHash?: string,
): IsolatedRestoreOutcomeResult | undefined {
  const row = exactRecord(value, ["status"], ["result"]);
  if (row === undefined) return undefined;
  if (
    row.status === "unknown" ||
    row.status === "pending" ||
    row.status === "unavailable"
  ) {
    if (!exactRecord(value, ["status"])) return undefined;
    return { status: row.status };
  }
  if (row.status !== "committed" && row.status !== "cleanup_pending")
    return undefined;
  if (!exactRecord(value, ["status", "result"])) return undefined;
  const result = parseIsolatedRestoreResultMetadata(
    row.result,
    expectedBackupHash,
  );
  if (result === undefined) return undefined;
  return {
    status: row.status,
    result,
  };
}
