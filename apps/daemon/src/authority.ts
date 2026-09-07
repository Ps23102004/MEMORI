import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { TextDecoder } from "node:util";
import type {
  MemoryRecordV1,
  AssistantPolicyV1,
  HandoffCapsuleV1,
  MemoryProposalV1,
  OwnerProposalDecisionApplied,
  OwnerProposalDecisionKind,
  OwnerProposalDecisionRequest,
  OwnerProposalDecisionResult,
  OwnerProposalDetailResult,
  OwnerProposalEdit,
  OwnerProposalListResult,
  OwnerProposalMemorySummary,
  OwnerProposalSummary,
  OwnerMemorySearchRequest,
  OwnerMemoryListResult,
  OwnerMemoryDetailResult,
  OwnerMemorySummary,
  OwnerMemoryCreateRequest,
  OwnerMemoryMutationRequest,
  OwnerMemoryMutationResult,
  OwnerMemoryMutationStatusResult,
  OwnerMemoryHistoryRequest,
  OwnerMemoryHistoryResult,
  OwnerMemoryHistorySummary,
  OwnerMemoryMutationOperation,
  OwnerMemoryMutationStatusValue,
  AccessReceiptV1,
  VaultManifest,
  MemoryType,
  Sensitivity,
  ScopeKind,
  AssistPolicyScope,
  OwnerAssistantProfileListResult,
  OwnerAssistantProfileDetailResult,
  OwnerAssistantProfileCreateRequest,
  OwnerAssistantProfileMutationRequest,
  OwnerAssistantProfileMutationResult,
  OwnerAssistantProfileMutationStatusResult,
  OwnerAssistantProfileSummary,
  OwnerAssistantConfigResult,
  OwnerAssistantConnectionTestResult,
  OwnerAssistantKnowledgeSimulationRequest,
  OwnerAssistantKnowledgeSimulationResult,
  OwnerAssistantMutationOperation,
  OwnerAssistantMutationStatusValue,
  OwnerAssistantKnowledgeSimulationItem,
  OwnerAssistantContextPreviewRequest,
  OwnerAssistantContextPreviewResult,
  OwnerActivityFilters,
  OwnerActivity,
  OwnerActivityListResult,
  OwnerActivityDetailResult,
  OwnerOperationalActivityListResult,
  OwnerOperationalActivityDetailResult,
  OwnerOperationalEventActivity,
  OwnerHandoffListRequest,
  OwnerHandoffListResult,
  OwnerHandoffDetailResult,
  OwnerHandoffHistoryRequest,
  OwnerHandoffHistoryResult,
  OwnerHandoffVersionResult,
  OwnerHandoffCreateRequest,
  OwnerHandoffMutateRequest,
  OwnerHandoffMutationResult,
  OwnerHandoffMutationStatusResult,
  OwnerHandoffMutationRecord,
  OwnerHandoffApprovalPreviewReason,
  OwnerHandoffApprovalPreviewPolicy,
  OwnerHandoffApprovalPreviewReferenceCounts,
  OwnerHandoffApprovalPreviewResult,
} from "@memori/schema";
import {
  contentHashOf,
  assertSensitivityNotLowered,
  sha256,
  canonicalStringify,
  SchemaError,
  MAX_ASSISTANT_POLICY_BYTES,
  MAX_MEMORY_RECORD_BYTES,
  validateAssistantPolicy,
  validateVaultManifest,
  validateMemoryRecord,
  validateMemoryProposal,
  validateOwnerMemoryCreateRequest,
  validateOwnerMemoryMutationRequest,
  validateOwnerMemoryMutationResult,
  validateOwnerMemoryMutationStatusResult,
  validateOwnerMemoryHistoryRequest,
  validateOwnerMemoryHistoryResult,
  verifyMemoryRecordHash,
  validateHandoffCapsulePayload,
  validateOwnerAssistantProfileCreateRequest,
  validateOwnerAssistantProfileMutationRequest,
  validateOwnerAssistantProfileMutationResult,
  validateOwnerAssistantProfileMutationStatusResult,
  validateOwnerAssistantProfileListResult,
  validateOwnerAssistantProfileDetailResult,
  validateOwnerAssistantConfigResult,
  validateOwnerAssistantConnectionTestResult,
  validateOwnerAssistantKnowledgeSimulationRequest,
  validateOwnerAssistantKnowledgeSimulationResult,
  validateOwnerAssistantContextPreviewRequest,
  validateOwnerAssistantContextPreviewResult,
  validateOwnerHandoffListRequest,
  validateOwnerHandoffListResult,
  validateOwnerHandoffDetailResult,
  validateOwnerHandoffHistoryRequest,
  validateOwnerHandoffHistoryResult,
  validateOwnerHandoffVersionResult,
  validateOwnerHandoffCreateRequest,
  validateOwnerHandoffMutateRequest,
  validateOwnerHandoffMutationResult,
  validateOwnerHandoffMutationStatusResult,
  validateOwnerHandoffMutationRecord,
  validateHandoffCapsule,
  OWNER_HANDOFF_MUTATION_SCHEMA,
  OWNER_HANDOFF_MUTATION_STATUS_SCHEMA,
  OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA,
  validateOwnerHandoffApprovalPreviewResult,
  validateAccessReceipt,
} from "@memori/schema";
import { filterByPolicy } from "@memori/policy";
import {
  FtsIndexError,
  MAX_FTS_INDEX_RECORDS,
  rebuildFtsIndex,
  searchFtsCandidateIds,
  type FtsProjectionInput,
} from "@memori/index";
import {
  ranking,
  type SearchRequest as RetrievalSearchRequest,
} from "@memori/retrieval";
import { composePassport } from "@memori/context";
import { newId, capsuleContentHash } from "@memori/core";
import {
  openOrCreateVault,
  readVault,
  vaultPaths,
  atomicWrite,
  rebuildIndex,
  isInsideRoot,
  deleteMemory,
  createLocalBackup,
  backupArtifactActivityId,
  inspectLocalBackup,
  bindRestoreDirectory,
  prepareIsolatedRestore,
  commitPreparedIsolatedRestore,
  inspectIsolatedRestoreStatus,
  loadPreparedIsolatedRestore,
  recordPreparedIsolatedRestore,
  renderCanonicalRecordMarkdown,
  hasPendingIsolatedRestore,
  recoverIsolatedRestore,
  BackupRestoreError,
  BackupStorageError,
  type BackupPublicationV1,
  type PreparedIsolatedRestoreV1,
  type RestoreDirectoryIdentityV1,
  readLocalBackupSnapshot,
  readIsolatedRestoreSnapshot,
} from "@memori/vault";
import {
  tombstoneLog,
  receiptLog,
  eventLog,
  validateBackupAuditEvent,
  ownerOperationalTransitionId,
  mutationLog,
  jsonlLog,
  isTombstoned,
  type Tombstone,
  type OwnerOperationalTransitionV1,
} from "@memori/audit";
import {
  noneProvider,
  type LocalInferenceProvider,
  type ProviderHealth,
} from "@memori/inference";
import {
  rerankOwnerMemoryRecords,
  validateOwnerMemoryRerankRequest,
  type OwnerMemoryRerankRequest,
  type OwnerMemoryRerankResult,
} from "./owner-memory-rerank.ts";
import { COPY } from "@memori/brand";
import {
  toSummary,
  type AccessOp,
  type SearchRequest,
  type ContextPreviewRequest,
  type HandoffRequest,
  type ProposeRequest,
  type SearchResult,
  type ContextPreviewResult,
  type HandoffResult,
  type ProposalResult,
  type DaemonStatus,
  type VerifyReport,
  type LocalBrain,
} from "./response.ts";
import type {
  BackupStatusResult,
  IsolatedRestoreOutcomeResult,
  IsolatedRestorePlanSummary,
  IsolatedRestoreResultMetadata,
} from "@memori/schema";
import {
  type Caller,
  loadCredentialTable,
  writeTokenFile,
  readTokenFile,
  generateToken,
  tokensDir,
} from "./auth.ts";
import { buildAssistantConfig } from "./assistant-config.ts";
import {
  probeAssistantConnection,
  CONNECTION_TEST_DEFAULT_TIMEOUT_MS,
  CONNECTION_TEST_MAX_TIMEOUT_MS,
  CONNECTION_TEST_MIN_TIMEOUT_MS,
} from "./assistant-connection.ts";
import {
  HandoffCapacityError,
  HandoffFileError,
  loadHandoffCapsules,
  loadOwnerHandoffCapsules,
  preflightHandoffPublicationCapacity,
  readOwnerHandoffHistory,
} from "./handoff-files.ts";
import {
  HandoffWriterCommittedError,
  HandoffWriterError,
  publishHandoffReplacement,
} from "./handoff-writer.ts";
import {
  decodeOwnerHandoffCursor,
  encodeOwnerHandoffCursor,
  handoffTombstoneTargetIds,
  isValidOwnerHandoffRequestId,
  ownerHandoffHistoryFiltersDigest,
  ownerHandoffHistorySourceDigest,
  ownerHandoffListFiltersDigest,
  ownerHandoffListMatches,
  ownerHandoffListSourceDigest,
  ownerHandoffListSummary,
  ownerHandoffTombstoneDigest,
  ownerHandoffVersionSummary,
} from "./owner-handoff-reads.ts";
import {
  appendOwnerHandoffMutationRecord,
  findOwnerHandoffMutationRecord,
  isValidOwnerHandoffMutationId,
  ownerHandoffDeterministicId,
  ownerHandoffRequestHash,
} from "./owner-handoff-mutations.ts";
import { loadOwnerProposalsStrict } from "./proposal-files.ts";
import { loadOwnerRelatedRecordsStrict } from "./related-record-files.ts";
import {
  MAX_OWNER_PROPOSAL_AGGREGATE_BYTES,
  MAX_OWNER_PROPOSAL_COUNT,
} from "./proposal-loader-protocol.ts";
import { selectHandoff } from "./handoff-selection.ts";
import type {
  MemoryClusterAggregate,
  OwnerMemoryMapResult,
} from "./response.ts";
import {
  assertPortableApproval,
  commitPreparedPortableImport,
  commitPortableExportFile,
  issuePortablePlan,
  immutablePortablePlan,
  MAX_PORTABLE_PLAN_CACHE_BYTES,
  PortableTransactionError,
  preparePortableExport,
  preparePortableImport,
  portableExportOutcomeStatus,
  portableImportOutcomeStatus,
  recordPortableExportAttempt,
  recoverPortableImportTransactionsWithObservation,
  portableExportActivityId,
  portableImportActivityId,
  validatePortableCommitInput,
  validatePortableExportInput,
  validatePortableFileInput,
  verifyPreparedEquivalent,
  type IssuedPortablePlan,
  type PortableApproval,
  type PortableExportResult,
  type PortableImportResult,
  type PortableOutcomeStatus,
  type PortableRecoveryResult,
  type PortablePlan,
  type PreparedPortablePlan,
  readPortableOperationSnapshot,
} from "./portable-transaction.ts";

const OWNER_POLICY_ID = "__owner__";

/** Strict owner inbox admission and projection ceilings. */
export { MAX_OWNER_PROPOSAL_AGGREGATE_BYTES, MAX_OWNER_PROPOSAL_COUNT };
export const MAX_OWNER_PROPOSAL_LIST_ITEMS = 128;
export const MAX_OWNER_PROPOSAL_RELATED_MEMORIES = 64;
/** Merge decisions link at most this many persisted duplicate candidates. */
export const MAX_PROPOSAL_MERGE_DUPLICATES = 16;
/** Strict owner memory library projection ceilings. */
export const MAX_OWNER_MEMORY_LIST_ITEMS = 128;
export const MAX_OWNER_MEMORY_LIST_TAG_ITEMS = 8;
export const DEFAULT_OWNER_MEMORY_LIST_LIMIT = 50;
const OWNER_MEMORY_MAP_MAX_CLUSTERS = 64;
const OWNER_MEMORY_QUERY_BYTES = 8_000;
const OWNER_MEMORY_TYPE_FILTERS: ReadonlySet<string> = new Set([
  "identity",
  "preference",
  "boundary",
  "project",
  "decision",
  "procedure",
  "commitment",
  "relationship",
  "correction",
  "temporary",
  "handoff",
  "reference",
]);
const OWNER_MEMORY_STATUS_FILTERS: ReadonlySet<string> = new Set([
  "proposed",
  "active",
  "disputed",
  "superseded",
  "expired",
  "deleted",
]);
const OWNER_MEMORY_SENSITIVITY_FILTERS: ReadonlySet<string> = new Set([
  "normal",
  "personal",
  "private",
  "highly_sensitive",
]);
const OWNER_MEMORY_SCOPE_KIND_FILTERS: ReadonlySet<string> = new Set([
  "global",
  "workspace",
  "project",
  "person",
  "organization",
  "topic",
]);

function boundedDecisionNote(value: string): string | null {
  if (
    value.length === 0 ||
    value.length > 4000 ||
    value.includes("\0") ||
    hasUnpairedSurrogate(value)
  )
    return null;
  return value;
}

function isSafeMemoryId(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > 128 ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value)
  )
    return false;
  const lower = value.toLowerCase();
  if (
    [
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
    ].includes(lower) ||
    /^(?:com|lpt)[1-9]$/.test(lower)
  )
    return false;
  return (
    !lower.startsWith("tmp") &&
    !lower.startsWith("temp") &&
    !lower.endsWith("tmp") &&
    !lower.endsWith("temp")
  );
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

/**
 * Owner memory library requests are revalidated here even though the HTTP
 * layer parses them strictly: Authority methods must stay safe for direct
 * callers, and requests never carry identity or authority time.
 */
function validatedOwnerMemorySearchRequest(
  req: OwnerMemorySearchRequest,
): OwnerMemorySearchRequest {
  if (typeof req !== "object" || req === null)
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (
    req.query !== undefined &&
    (typeof req.query !== "string" ||
      req.query.length === 0 ||
      req.query.includes("\0") ||
      hasUnpairedSurrogate(req.query) ||
      Buffer.byteLength(req.query, "utf8") > OWNER_MEMORY_QUERY_BYTES)
  )
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (req.type !== undefined && !OWNER_MEMORY_TYPE_FILTERS.has(req.type))
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (req.status !== undefined && !OWNER_MEMORY_STATUS_FILTERS.has(req.status))
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (
    req.sensitivity !== undefined &&
    !OWNER_MEMORY_SENSITIVITY_FILTERS.has(req.sensitivity)
  )
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (req.scope !== undefined) {
    const scope = req.scope;
    if (
      typeof scope !== "object" ||
      scope === null ||
      typeof scope.kind !== "string" ||
      !OWNER_MEMORY_SCOPE_KIND_FILTERS.has(scope.kind) ||
      (scope.kind === "global") !== (scope.id === undefined) ||
      (scope.id !== undefined && !isSafeMemoryId(scope.id))
    )
      throw new AuthorityError(
        "invalid_request",
        "memory search request is invalid",
      );
  }
  if (
    req.tag !== undefined &&
    (typeof req.tag !== "string" ||
      req.tag.length === 0 ||
      req.tag.length > 128 ||
      req.tag.includes("\0") ||
      hasUnpairedSurrogate(req.tag))
  )
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (
    req.limit !== undefined &&
    (!Number.isSafeInteger(req.limit) ||
      req.limit < 1 ||
      req.limit > MAX_OWNER_MEMORY_LIST_ITEMS)
  )
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  if (req.cursor !== undefined && !isSafeMemoryId(req.cursor))
    throw new AuthorityError(
      "invalid_request",
      "memory search request is invalid",
    );
  return req;
}

function ownerMemoryMatches(
  record: MemoryRecordV1,
  request: OwnerMemorySearchRequest,
): boolean {
  if (request.type !== undefined && record.type !== request.type) return false;
  if (request.status !== undefined && record.status !== request.status)
    return false;
  if (
    request.sensitivity !== undefined &&
    record.sensitivity !== request.sensitivity
  )
    return false;
  if (request.scope !== undefined) {
    if (record.scope.kind !== request.scope.kind) return false;
    if (request.scope.kind !== "global" && record.scope.id !== request.scope.id)
      return false;
  }
  if (request.tag !== undefined && !record.tags.includes(request.tag))
    return false;
  return true;
}

/** Content-free owner library row; tags are bounded with an explicit flag. */
function ownerMemorySummaryProjection(
  record: MemoryRecordV1,
): OwnerMemorySummary {
  return {
    id: record.id,
    title: record.title,
    type: record.type,
    status: record.status,
    scope: {
      kind: record.scope.kind,
      ...(record.scope.kind === "global"
        ? {}
        : { id: (record.scope as { id: string }).id }),
    },
    sensitivity: record.sensitivity,
    verification: record.verification,
    tags: record.tags.slice(0, MAX_OWNER_MEMORY_LIST_TAG_ITEMS),
    tagsTruncated: record.tags.length > MAX_OWNER_MEMORY_LIST_TAG_ITEMS,
    version: record.version,
    updatedAt: record.updatedAt,
    contentIncluded: false,
  };
}

function handoffReferencesTombstone(
  capsule: Pick<HandoffCapsuleV1, "memoryIds" | "decisions">,
  tombstonedMemoryIds: ReadonlySet<string>,
): boolean {
  return (
    capsule.memoryIds.some((id) => tombstonedMemoryIds.has(id)) ||
    capsule.decisions.some((decision) =>
      decision.memoryIds.some((id) => tombstonedMemoryIds.has(id)),
    )
  );
}

function isUnlinkedDirectory(directory: string): boolean {
  try {
    const stats = fs.lstatSync(directory);
    return stats.isDirectory() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
}

function readBoundedRegularUtf8(file: string, maxBytes: number): string {
  const before = fs.lstatSync(file);
  if (before.isSymbolicLink() || !before.isFile() || before.size > maxBytes)
    throw new Error("persisted entry is invalid");
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
  try {
    const opened = fs.fstatSync(descriptor);
    if (
      !opened.isFile() ||
      opened.size > maxBytes ||
      opened.dev !== before.dev ||
      opened.ino !== before.ino
    )
      throw new Error("persisted entry is invalid");
    const bytes = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(
        descriptor,
        bytes,
        length,
        bytes.length - length,
        null,
      );
      if (read === 0) break;
      length += read;
    }
    const final = fs.fstatSync(descriptor);
    if (
      length > maxBytes ||
      final.dev !== opened.dev ||
      final.ino !== opened.ino ||
      final.size !== length
    )
      throw new Error("persisted entry is invalid");
    return new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
  } finally {
    fs.closeSync(descriptor);
  }
}

function bodyOf(raw: string): string {
  const m = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return (m !== null && m[1] !== undefined ? m[1] : raw).trim();
}

function parseVersion(ref: string): number {
  const m = ref.match(/@v(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 1);
}

interface Snapshot {
  manifest: VaultManifest;
  records: MemoryRecordV1[];
  policies: Map<string, AssistantPolicyV1>;
  handoffs: HandoffCapsuleV1[];
  tombstones: Tombstone[];
  receipts: AccessReceiptV1[];
}

interface ReceiptContext {
  declaredPurpose: string;
  projectId?: string;
  query?: string;
}

const ACTIVITY_EVENTS = new Set([
  "quarantine",
  "propose",
  "owner_memory_mutation",
  "proposal_decision",
  "durable_upsert",
  "delete_memory",
  "create_policy",
  "index_rebuild",
  "owner_assistant_mutation",
]);

export class AuthorityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`authority[${code}]: ${message}`);
    this.name = "AuthorityError";
    this.code = code;
  }
}

export interface AuthorityFailureHooks {
  failHistoryWrite?: boolean;
  failCanonicalPublish?: boolean;
  failAuditEvent?: boolean;
  failFtsUpdate?: boolean;
  failMutationOutcome?: boolean;
  failAssistantMutationOutcomeAppend?: boolean;
  /** Test-only: fail bookkeeping after a handoff current file is committed. */
  failHandoffBookkeeping?: boolean;
  failHandoffMutationOutcomeAppend?: boolean;
}

export interface AuthorityOptions {
  root: string;
  vaultId?: string;
  createIfMissing?: boolean;
  now?: () => string;
  failureHooks?: AuthorityFailureHooks;
  provider?: LocalInferenceProvider;
  providerHealth?: ProviderHealth;
  localInferenceTimeoutMs?: number;
}

interface DurableMutationRecord {
  mutationId: string;
  requestHash: string;
  operation: OwnerMemoryMutationOperation;
  status: OwnerMemoryMutationStatusValue;
  targetMemoryId?: string;
  memoryId?: string;
  version?: number;
  contentHash?: string;
  appliedAt: string;
  deleted?: boolean;
}

/** Durable owner assistant-profile mutation outcome (restart-resolved). */
interface AssistantMutationRecord {
  mutationId: string;
  requestHash: string;
  operation: OwnerAssistantMutationOperation;
  status: OwnerAssistantMutationStatusValue;
  assistantId: string;
  policyVersion?: number;
  credentialRotated?: boolean;
  expiresAt?: string;
  appliedAt: string;
}

const LOWER_HEX_64 = /^[0-9a-f]{64}$/;
const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MEMORY_MUTATION_OPERATIONS = new Set<OwnerMemoryMutationOperation>([
  "create",
  "update",
  "supersede",
  "expire",
  "delete",
]);
const ASSISTANT_MUTATION_OPERATIONS = new Set<OwnerAssistantMutationOperation>([
  "create",
  "update",
  "enable",
  "disable",
  "set_expiry",
  "rotate_credential",
]);

function durableIso(value: unknown): value is string {
  if (typeof value !== "string" || !CANONICAL_ISO.test(value)) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === value;
}

function durableId(value: unknown): value is string {
  return typeof value === "string" && isSafeMemoryId(value);
}

function durablePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function uniqueDurableMutationRows<T extends { mutationId: string }>(
  rows: T[],
): T[] {
  const known = new Map<string, T>();
  for (const row of rows) {
    const prior = known.get(row.mutationId);
    if (prior !== undefined) {
      if (canonicalStringify(prior) !== canonicalStringify(row))
        throw new AuthorityError(
          "mutation_unavailable",
          "durable mutation outcomes are unavailable",
        );
    } else known.set(row.mutationId, row);
  }
  return [...known.values()];
}

function durableMemoryRow(value: unknown): DurableMutationRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid");
  const row = value as Record<string, unknown>;
  if (
    !durableId(row.mutationId) ||
    typeof row.requestHash !== "string" ||
    !LOWER_HEX_64.test(row.requestHash) ||
    !MEMORY_MUTATION_OPERATIONS.has(
      row.operation as OwnerMemoryMutationOperation,
    ) ||
    !durableIso(row.appliedAt)
  )
    throw new Error("invalid");
  const operation = row.operation as OwnerMemoryMutationOperation;
  const base = [
    "mutationId",
    "requestHash",
    "operation",
    "status",
    "appliedAt",
  ];
  const allowed =
    operation === "delete"
      ? [...base, "targetMemoryId", "memoryId", "deleted"]
      : [
          ...base,
          "targetMemoryId",
          "memoryId",
          "version",
          "contentHash",
          "deleted",
        ];
  if (Object.keys(row).some((key) => !allowed.includes(key)))
    throw new Error("invalid");
  if (
    (row.targetMemoryId !== undefined && !durableId(row.targetMemoryId)) ||
    (row.memoryId !== undefined && !durableId(row.memoryId)) ||
    (row.version !== undefined && !durablePositive(row.version)) ||
    (row.contentHash !== undefined &&
      (typeof row.contentHash !== "string" ||
        !LOWER_HEX_64.test(row.contentHash))) ||
    (row.deleted !== undefined && typeof row.deleted !== "boolean")
  )
    throw new Error("invalid");
  if (operation === "create") {
    if (
      !["committed", "committed_with_index_rebuild_required"].includes(
        row.status as string,
      ) ||
      !durableId(row.memoryId) ||
      !durablePositive(row.version) ||
      typeof row.contentHash !== "string" ||
      row.targetMemoryId !== undefined ||
      row.deleted !== undefined
    )
      throw new Error("invalid");
  } else if (operation === "delete") {
    if (
      !["committed", "cleanup_pending"].includes(row.status as string) ||
      !durableId(row.targetMemoryId) ||
      row.memoryId !== row.targetMemoryId ||
      row.deleted !== true ||
      row.version !== undefined ||
      row.contentHash !== undefined
    )
      throw new Error("invalid");
  } else {
    if (
      !["committed", "committed_with_index_rebuild_required"].includes(
        row.status as string,
      ) ||
      !durableId(row.targetMemoryId) ||
      !durableId(row.memoryId) ||
      !durablePositive(row.version) ||
      typeof row.contentHash !== "string" ||
      row.deleted !== undefined
    )
      throw new Error("invalid");
    if (
      (operation === "update" || operation === "expire") &&
      row.targetMemoryId !== row.memoryId
    )
      throw new Error("invalid");
    if (operation === "supersede" && row.targetMemoryId === row.memoryId)
      throw new Error("invalid");
  }
  return row as unknown as DurableMutationRecord;
}

function durableAssistantRow(value: unknown): AssistantMutationRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid");
  const row = value as Record<string, unknown>;
  const allowed = [
    "mutationId",
    "requestHash",
    "operation",
    "status",
    "assistantId",
    "policyVersion",
    "credentialRotated",
    "expiresAt",
    "appliedAt",
  ];
  if (
    Object.keys(row).some((key) => !allowed.includes(key)) ||
    !durableId(row.mutationId) ||
    !durableId(row.assistantId) ||
    typeof row.requestHash !== "string" ||
    !LOWER_HEX_64.test(row.requestHash) ||
    !ASSISTANT_MUTATION_OPERATIONS.has(
      row.operation as OwnerAssistantMutationOperation,
    ) ||
    row.status !== "committed" ||
    !durableIso(row.appliedAt) ||
    !durablePositive(row.policyVersion) ||
    (row.expiresAt !== undefined && !durableIso(row.expiresAt))
  )
    throw new Error("invalid");
  if (row.operation === "rotate_credential") {
    if (row.credentialRotated !== true || row.expiresAt !== undefined)
      throw new Error("invalid");
  } else if (row.credentialRotated !== undefined) {
    throw new Error("invalid");
  }
  if (
    row.operation !== "update" &&
    row.operation !== "set_expiry" &&
    row.expiresAt !== undefined
  )
    throw new Error("invalid");
  return row as unknown as AssistantMutationRecord;
}

export type OwnerMutationOutcomeSnapshotMemoryRowV1 =
  | Readonly<{
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "create";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }>
  | Readonly<{
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "update" | "expire";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }>
  | Readonly<{
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "supersede";
      status: "committed" | "committed_with_index_rebuild_required";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      version: number;
      contentHash: string;
    }>
  | Readonly<{
      kind: "owner_memory_mutation";
      id: string;
      mutationId: string;
      operation: "delete";
      status: "committed" | "cleanup_pending";
      appliedAt: string;
      targetMemoryId: string;
      memoryId: string;
      deleted: true;
    }>;

export type OwnerMutationOutcomeSnapshotAssistantRowV1 =
  | Readonly<{
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "create" | "enable" | "disable";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
    }>
  | Readonly<{
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "update" | "set_expiry";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
      expiresAt?: string;
    }>
  | Readonly<{
      kind: "owner_assistant_mutation";
      id: string;
      mutationId: string;
      assistantId: string;
      operation: "rotate_credential";
      status: "committed";
      policyVersion: number;
      appliedAt: string;
      credentialRotated: true;
    }>;

export interface OwnerMutationOutcomeSnapshotV1 {
  readonly schema: "memori-owner-mutation-outcome-snapshot/1";
  readonly historicalComplete: false;
  readonly coverage: Readonly<{
    memory: "recent_durable_outcomes";
    memoryLimit: 32;
    assistant: "recent_durable_outcomes";
    assistantLimit: 32;
  }>;
  readonly memory: readonly OwnerMutationOutcomeSnapshotMemoryRowV1[];
  readonly assistants: readonly OwnerMutationOutcomeSnapshotAssistantRowV1[];
}

function snapshotMemoryRow(
  row: DurableMutationRecord,
): OwnerMutationOutcomeSnapshotMemoryRowV1 {
  const base = {
    kind: "owner_memory_mutation" as const,
    id: row.mutationId,
    mutationId: row.mutationId,
    appliedAt: row.appliedAt,
  };
  if (row.operation === "delete")
    return {
      ...base,
      operation: "delete",
      status: row.status as "committed" | "cleanup_pending",
      targetMemoryId: row.targetMemoryId!,
      memoryId: row.memoryId!,
      deleted: true,
    };
  const retained = {
    ...base,
    status: row.status as "committed" | "committed_with_index_rebuild_required",
    memoryId: row.memoryId!,
    version: row.version!,
    contentHash: row.contentHash!,
  };
  if (row.operation === "create") return { ...retained, operation: "create" };
  if (row.operation === "supersede")
    return {
      ...retained,
      operation: "supersede",
      targetMemoryId: row.targetMemoryId!,
    };
  return {
    ...retained,
    operation: row.operation,
    targetMemoryId: row.targetMemoryId!,
  };
}

function snapshotAssistantRow(
  row: AssistantMutationRecord,
): OwnerMutationOutcomeSnapshotAssistantRowV1 {
  const base = {
    kind: "owner_assistant_mutation" as const,
    id: row.mutationId,
    mutationId: row.mutationId,
    assistantId: row.assistantId,
    status: "committed" as const,
    policyVersion: row.policyVersion!,
    appliedAt: row.appliedAt,
  };
  if (row.operation === "rotate_credential")
    return { ...base, operation: "rotate_credential", credentialRotated: true };
  if (row.operation === "update" || row.operation === "set_expiry")
    return {
      ...base,
      operation: row.operation,
      ...(row.expiresAt === undefined ? {} : { expiresAt: row.expiresAt }),
    };
  return { ...base, operation: row.operation };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export interface DeleteMemoryResult {
  tombstoned: boolean;
  alreadyTombstoned: boolean;
  removedCanonical: boolean;
  indexPurged: boolean;
  cleanupPending: boolean;
}

export interface PortableFileInput {
  directory: string;
  filename: string;
}

export interface PortableExportInput extends PortableFileInput {
  ext?: Record<string, unknown>;
}

export interface PortableCommitInput extends PortableApproval {
  directory: string;
  filename: string;
}

export interface RestoreParentCapability {
  path: string;
  dev: bigint;
  ino: bigint;
}

export interface IsolatedRestorePreviewInput {
  backupFilename: string;
  destinationParent: string;
  destinationName: string;
}

export interface IsolatedRestoreCommitInput extends IsolatedRestorePreviewInput {
  planHash: string;
  backupHash: string;
  destinationHash: string;
  plaintextReviewApproved: true;
}

export interface IsolatedRestoreOutcomeInput {
  destinationParent: string;
  destinationName: string;
  planHash: string;
  backupHash: string;
}

function restoreIdentity(
  capability: RestoreParentCapability,
): RestoreDirectoryIdentityV1 {
  return { dev: capability.dev.toString(), ino: capability.ino.toString() };
}

function restoreResultMetadata(
  prepared: PreparedIsolatedRestoreV1,
): IsolatedRestoreResultMetadata {
  return {
    vaultId: prepared.vaultId,
    sourceRevision: prepared.sourceRevision,
    backupByteLength: prepared.byteLength,
    backupHash: prepared.fileHash,
    recordCount: prepared.recordCount,
    policyCount: prepared.policyCount,
    tombstoneCount: prepared.tombstoneCount,
  };
}

function restorePlanSummary(
  prepared: PreparedIsolatedRestoreV1,
): IsolatedRestorePlanSummary {
  return {
    schema: "memori-backup-restore-plan/1",
    operation: "restore",
    vaultId: prepared.vaultId,
    sourceRevision: prepared.sourceRevision,
    backupByteLength: prepared.byteLength,
    backupHash: prepared.fileHash,
    destinationHash: prepared.destinationHash,
    planHash: prepared.planHash,
    counts: {
      records: prepared.recordCount,
      policies: prepared.policyCount,
      tombstones: prepared.tombstoneCount,
    },
    encryption: "plaintext",
    contentIncluded: false,
    overwrite: false,
    committable: true,
  };
}

function publicRestoreOutcome(
  prepared: PreparedIsolatedRestoreV1,
  status:
    "unknown" | "pending" | "complete" | "cleanup_pending" | "unavailable",
): IsolatedRestoreOutcomeResult {
  if (status === "complete")
    return { status: "committed", result: restoreResultMetadata(prepared) };
  if (status === "cleanup_pending")
    return { status, result: restoreResultMetadata(prepared) };
  return { status };
}

/**
 * The single memory authority: storage + firewall + audit. Every read path
 * funnels through the deterministic policy engine and writes an audit receipt.
 * Writes are PROP-ONLY (a pending proposal, never durable memory). Owner admin
 * (policy / token / receipts / verify / rebuild / durable-upsert) is gated by the
 * HTTP layer and, in-process, is trusted by the trusted caller.
 */
export class Authority {
  readonly root: string;
  private vaultId: string;
  manifest: VaultManifest;
  private clock: () => string;
  private createIfMissing: boolean;
  private memoryMutationTail: Promise<void> = Promise.resolve();
  /** Open remains synchronous; async bounded durable admission is awaited at mutation/status boundaries. */
  private mutationReadiness: Promise<void> = Promise.resolve();
  private mutationReadinessError: AuthorityError | undefined;
  private memoryMutations = new Map<string, DurableMutationRecord>();
  private assistantMutations = new Map<string, AssistantMutationRecord>();
  private failureHooks?: AuthorityFailureHooks;
  private readonly provider: LocalInferenceProvider;
  private providerHealth: ProviderHealth;
  private readonly localInferenceTimeoutMs: number;
  private preparedPortablePlans = new Map<string, IssuedPortablePlan>();
  private preparedPortablePlanBytes = 0;
  private portableAdmissionClosed = false;
  private portableBarrierOwner:
    "import" | "recovery" | "backup" | "restore" | undefined;
  private portableRecoveryPending = false;
  private portableCleanupPending = false;
  private activePortableReads = 0;
  private portableReadDrain: (() => void)[] = [];
  /** Invocation-local pagination capability; deliberately invalid across restart. */
  private readonly activityCursorKey = crypto.randomBytes(32);
  /** Best-effort audit persistence is deliberately outside all portable barriers. */
  private operationalObservationTail: Promise<void> = Promise.resolve();

  constructor(opts: AuthorityOptions) {
    this.root = path.resolve(opts.root);
    this.vaultId = opts.vaultId ?? "vault_local";
    this.createIfMissing = opts.createIfMissing ?? false;
    this.clock = opts.now ?? (() => new Date().toISOString());
    this.failureHooks = opts.failureHooks;
    this.provider = opts.provider ?? noneProvider;
    this.localInferenceTimeoutMs = opts.localInferenceTimeoutMs ?? 10_000;
    this.providerHealth = opts.providerHealth ?? {
      ok: this.provider.id === noneProvider.id,
      provider: this.provider.id,
    };
    this.manifest = {
      schemaVersion: 1,
      vaultId: this.vaultId,
      createdAt: this.clock(),
      updatedAt: this.clock(),
      indexRevision: 0,
      capabilities: [
        "markdown-canonical",
        "lexical-index",
        "policy-firewall",
        "context-passport",
        "loopback-daemon",
        "mcp-stdio",
      ],
    };
  }

  setProviderHealth(health: ProviderHealth): void {
    if (health.provider !== this.provider.id) return;
    this.providerHealth = health;
  }

  open(): void {
    try {
      if (hasPendingIsolatedRestore(this.root))
        recoverIsolatedRestore({
          destinationParent: path.dirname(this.root),
          destinationName: path.basename(this.root),
        });
    } catch {
      this.portableRecoveryPending = true;
      this.portableAdmissionClosed = true;
      throw new AuthorityError(
        "recovery_pending",
        "isolated restore recovery is pending",
      );
    }
    let transactionStatePresent = false;
    try {
      fs.lstatSync(path.join(this.root, ".transactions"));
      transactionStatePresent = true;
    } catch (error) {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      )
        transactionStatePresent = false;
      else transactionStatePresent = true;
    }
    let existing: VaultManifest | null;
    try {
      existing = readVault(this.root);
    } catch (error) {
      if (!transactionStatePresent) throw error;
      this.portableRecoveryPending = true;
      this.portableAdmissionClosed = true;
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
    }
    if (transactionStatePresent && existing !== null) {
      try {
        validateVaultManifest(existing);
      } catch {
        this.portableRecoveryPending = true;
        this.portableAdmissionClosed = true;
        throw new AuthorityError(
          "recovery_pending",
          "portable import recovery is pending",
        );
      }
    }
    if (existing !== null) {
      this.vaultId = existing.vaultId;
      this.manifest = existing;
    }
    if (transactionStatePresent) {
      if (existing === null) {
        this.portableRecoveryPending = true;
        this.portableAdmissionClosed = true;
        throw new AuthorityError(
          "recovery_pending",
          "portable import recovery is pending",
        );
      }
      this.performPortableRecovery();
      this.beginDurableMutationLoad();
      return;
    }
    if (existing === null && this.createIfMissing) {
      this.manifest = openOrCreateVault(this.root, this.vaultId);
    } else if (existing === null) {
      this.manifest = {
        schemaVersion: 1,
        vaultId: this.vaultId,
        createdAt: this.clock(),
        updatedAt: this.clock(),
        indexRevision: 0,
        capabilities: this.manifest.capabilities,
      };
    }
    this.beginDurableMutationLoad();
  }

  get vaultRevision(): string {
    return String(this.manifest.indexRevision);
  }

  private readPolicies(): Map<string, AssistantPolicyV1> {
    const policies = new Map<string, AssistantPolicyV1>();
    const directory = vaultPaths(this.root).assistants;
    if (!isUnlinkedDirectory(directory)) return policies;
    for (const file of fs.readdirSync(directory).sort()) {
      if (!file.endsWith(".json")) continue;
      try {
        const policy: unknown = JSON.parse(
          readBoundedRegularUtf8(
            path.join(directory, file),
            MAX_ASSISTANT_POLICY_BYTES,
          ),
        );
        validateAssistantPolicy(policy);
        if (file !== `${policy.assistantId}.policy.json`)
          throw new Error("policy filename mismatch");
        policies.set(policy.assistantId, policy);
      } catch {
        /* skip malformed policy */
      }
    }
    return policies;
  }

  private async snapshot(): Promise<Snapshot> {
    const dirs = vaultPaths(this.root);
    const records: MemoryRecordV1[] = [];
    if (isUnlinkedDirectory(dirs.memories)) {
      for (const f of fs.readdirSync(dirs.memories).sort()) {
        if (!f.endsWith(".md")) continue;
        const file = path.join(dirs.memories, f);
        try {
          const record: unknown = JSON.parse(
            bodyOf(readBoundedRegularUtf8(file, MAX_MEMORY_RECORD_BYTES)),
          );
          validateMemoryRecord(record);
          verifyMemoryRecordHash(record);
          if (record.vaultId !== this.vaultId || f !== `${record.id}.md`)
            throw new Error("record binding mismatch");
          records.push(record);
        } catch {
          this.quarantineRecordCandidate(file);
        }
      }
    }
    const policies = this.readPolicies();
    const tombstones = (await tombstoneLog(this.root).readAll()).slice();
    const tombstonedMemoryIds = new Set(
      tombstones
        .filter((tombstone) => tombstone.kind === "memory")
        .map((tombstone) => tombstone.targetId),
    );
    const handoffs = loadHandoffCapsules(this.root).filter(
      (capsule) => !handoffReferencesTombstone(capsule, tombstonedMemoryIds),
    );
    const receipts = (await receiptLog(this.root).readAll()).slice();
    this.manifest = readVault(this.root) ?? this.manifest;
    return {
      manifest: this.manifest,
      records,
      policies,
      handoffs,
      tombstones,
      receipts,
    };
  }

  private ftsProjectionInput(
    state: Pick<Snapshot, "manifest" | "records" | "tombstones">,
  ): FtsProjectionInput {
    return {
      root: this.root,
      vaultId: state.manifest.vaultId,
      indexRevision: state.manifest.indexRevision,
      records: state.records,
      tombstones: state.tombstones,
    };
  }

  /**
   * Deletion must update the derived index without snapshot()'s quarantine
   * side effect. This reader is therefore all-or-nothing and never repairs or
   * rewrites canonical authority when a projection cannot be built.
   */
  private async strictIndexProjectionState(): Promise<
    Pick<Snapshot, "manifest" | "records" | "tombstones">
  > {
    try {
      const manifest = readVault(this.root);
      if (manifest === null) throw new Error("manifest unavailable");
      validateVaultManifest(manifest);
      if (manifest.vaultId !== this.vaultId)
        throw new Error("manifest binding mismatch");

      const records: MemoryRecordV1[] = [];
      const tombstones = await this.strictTombstones();
      const tombstonedMemoryIds = new Set(
        tombstones
          .filter((tombstone) => tombstone.kind === "memory")
          .map((tombstone) => tombstone.targetId),
      );
      const directory = vaultPaths(this.root).memories;
      if (!isUnlinkedDirectory(directory))
        throw new Error("memory directory unavailable");
      for (const filename of fs.readdirSync(directory).sort()) {
        if (!filename.endsWith(".md")) continue;
        const filenameId = filename.slice(0, -3);
        if (tombstonedMemoryIds.has(filenameId)) continue;
        if (records.length >= MAX_FTS_INDEX_RECORDS)
          throw new Error("record limit exceeded");
        const record: unknown = JSON.parse(
          bodyOf(
            readBoundedRegularUtf8(
              path.join(directory, filename),
              MAX_MEMORY_RECORD_BYTES,
            ),
          ),
        );
        validateMemoryRecord(record);
        verifyMemoryRecordHash(record);
        if (
          record.vaultId !== manifest.vaultId ||
          filename !== `${record.id}.md`
        )
          throw new Error("record binding mismatch");
        records.push(record);
      }
      return {
        manifest,
        records,
        tombstones,
      };
    } catch {
      throw new AuthorityError(
        "index_unavailable",
        "lexical index is unavailable",
      );
    }
  }

  private lexicalCandidates(
    state: Pick<Snapshot, "manifest" | "records" | "tombstones">,
    allowed: MemoryRecordV1[],
    query: string,
  ): MemoryRecordV1[] {
    try {
      const candidates = searchFtsCandidateIds(
        this.ftsProjectionInput(state),
        allowed,
        query,
      );
      const selected = new Set(candidates.ids);
      return allowed.filter((record) => selected.has(record.id));
    } catch (error) {
      if (error instanceof FtsIndexError && error.code === "stale")
        throw new AuthorityError(
          "index_stale",
          "lexical index snapshot is stale",
        );
      if (error instanceof FtsIndexError && error.code === "query")
        throw new AuthorityError(
          "invalid_request",
          "lexical query is malformed or exceeds supported limits",
        );
      throw new AuthorityError(
        "index_unavailable",
        "lexical index is unavailable",
      );
    }
  }

  /**
   * The owner inbox is deliberately all-or-nothing: any malformed proposal
   * entry means no proposal projection is authoritative enough to return.
   */
  private loadOwnerProposalsStrict(): MemoryProposalV1[] {
    const proposals = loadOwnerProposalsStrict(this.root);
    if (proposals === undefined)
      throw new AuthorityError(
        "proposal_unavailable",
        "owner proposal inbox is unavailable",
      );
    return proposals;
  }

  /**
   * Detail reads never use snapshot(): review must not quarantine or otherwise
   * mutate canonical records. Every referenced non-tombstoned leaf is bound,
   * validated, and hash-verified; a corrupt referenced leaf closes the detail.
   */
  private async ownerProposalRelatedRecordsStrict(
    ids: readonly string[],
  ): Promise<Map<string, OwnerProposalMemorySummary>> {
    try {
      const tombstoned = new Set(
        (await this.strictTombstones())
          .filter((tombstone) => tombstone.kind === "memory")
          .map((tombstone) => tombstone.targetId),
      );
      const requestedIds = ids.filter((id) => !tombstoned.has(id));
      const records = loadOwnerRelatedRecordsStrict(
        this.root,
        this.vaultId,
        requestedIds,
      );
      if (records === undefined) throw new Error("related records unavailable");
      return records;
    } catch {
      throw new AuthorityError(
        "proposal_unavailable",
        "owner proposal inbox is unavailable",
      );
    }
  }

  private ownerProposalSummary(
    proposal: MemoryProposalV1,
  ): OwnerProposalSummary {
    const candidate: OwnerProposalSummary["candidate"] = {};
    if (proposal.candidate.type !== undefined)
      candidate.type = proposal.candidate.type;
    if (proposal.candidate.scope !== undefined) {
      candidate.scope = {
        kind: proposal.candidate.scope.kind,
        ...(proposal.candidate.scope.id === undefined
          ? {}
          : { id: proposal.candidate.scope.id }),
      };
    }
    if (proposal.candidate.sensitivity !== undefined)
      candidate.sensitivity = proposal.candidate.sensitivity;
    return {
      id: proposal.id,
      operation: proposal.operation,
      ...(proposal.targetMemoryId === undefined
        ? {}
        : { targetMemoryId: proposal.targetMemoryId }),
      candidate,
      confidence: proposal.confidence,
      source: {
        assistantId: proposal.source.assistantId,
        createdAt: proposal.source.createdAt,
      },
      duplicateCandidateCount: proposal.duplicateCandidateIds.length,
      conflictCandidateCount: proposal.conflictCandidateIds.length,
      sensitivityFlagCount: proposal.sensitivityFlags.length,
      status: proposal.status,
      ...(proposal.decidedAt === undefined
        ? {}
        : { decidedAt: proposal.decidedAt }),
    };
  }

  private activeRecords(
    s: Pick<Snapshot, "records" | "tombstones">,
  ): MemoryRecordV1[] {
    const tombs = new Set(
      s.tombstones.filter((t) => t.kind === "memory").map((t) => t.targetId),
    );
    return s.records.filter((r) => r.status === "active" && !tombs.has(r.id));
  }

  private async persistManifest(): Promise<void> {
    this.manifest.updatedAt = this.clock();
    await atomicWrite(
      path.join(this.root, "manifest.json"),
      JSON.stringify(this.manifest, null, 2),
    );
  }

  private serializeMemoryMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.memoryMutationTail.then(operation);
    this.memoryMutationTail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private assertPortableAvailable(): void {
    if (this.portableAdmissionClosed || this.portableRecoveryPending)
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
  }

  private acquirePortableBarrier(
    owner: "import" | "recovery" | "backup" | "restore",
  ): void {
    if (this.portableBarrierOwner !== undefined)
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
    this.portableBarrierOwner = owner;
    this.portableAdmissionClosed = true;
  }

  private releasePortableBarrier(
    owner: "import" | "recovery" | "backup" | "restore",
    reopen: boolean,
  ): void {
    if (this.portableBarrierOwner !== owner)
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
    this.portableBarrierOwner = undefined;
    this.portableAdmissionClosed = !reopen;
  }

  private async withPortableRead<T>(operation: () => Promise<T>): Promise<T> {
    this.assertPortableAvailable();
    this.activePortableReads++;
    try {
      this.assertPortableAvailable();
      return await operation();
    } finally {
      this.activePortableReads--;
      if (this.activePortableReads === 0) {
        const waiters = this.portableReadDrain.splice(0);
        for (const resolve of waiters) resolve();
      }
    }
  }

  private waitForPortableReads(): Promise<void> {
    if (this.activePortableReads === 0) return Promise.resolve();
    return new Promise((resolve) => this.portableReadDrain.push(resolve));
  }

  private async withAuthorityBarrier<T>(
    owner: "backup" | "restore",
    operation: () => Promise<T> | T,
  ): Promise<T> {
    this.assertPortableAvailable();
    this.acquirePortableBarrier(owner);
    try {
      await this.waitForPortableReads();
      return await this.serializeMemoryMutation(async () => operation());
    } finally {
      if (this.portableBarrierOwner === owner)
        this.releasePortableBarrier(owner, true);
    }
  }

  private performPortableRecovery(): PortableRecoveryResult {
    const acquiredHere = this.portableBarrierOwner === undefined;
    if (acquiredHere) this.acquirePortableBarrier("recovery");
    if (
      this.portableBarrierOwner !== "recovery" ||
      this.activePortableReads !== 0
    ) {
      if (acquiredHere && this.portableBarrierOwner === "recovery")
        this.releasePortableBarrier("recovery", true);
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
    }
    try {
      const observation = recoverPortableImportTransactionsWithObservation(
        this.root,
        this.clock(),
      );
      const result = observation.result;
      this.portableRecoveryPending = false;
      this.portableCleanupPending = result.cleanupPending;
      this.manifest = readVault(this.root) ?? this.manifest;
      this.releasePortableBarrier("recovery", true);
      if (observation.transition !== undefined) {
        const proof = Object.freeze({
          ...observation.transition,
          state: result.cleanupPending
            ? ("cleanup_pending" as const)
            : ("committed" as const),
        });
        void this.enqueueOperationalObservation(() =>
          this.portableImportTransition(
            proof.transactionId,
            proof.planHash,
            proof.state,
          ),
        );
      }
      return result;
    } catch {
      this.portableRecoveryPending = true;
      this.portableBarrierOwner = undefined;
      this.portableAdmissionClosed = true;
      throw new AuthorityError(
        "recovery_pending",
        "portable import recovery is pending",
      );
    }
  }

  private async awaitOperationalObservations(): Promise<void> {
    await this.operationalObservationTail;
  }

  /**
   * Serialize only best-effort audit I/O. Failures are intentionally swallowed:
   * a durable transition must never be changed by its observation failing.
   */
  private enqueueOperationalObservation(
    build: () => OwnerOperationalTransitionV1,
  ): Promise<void> {
    const observed = this.operationalObservationTail.then(async () => {
      try {
        const candidate = validateBackupAuditEvent(build());
        if (candidate.event !== "owner_operational_transition") return;
        const rows = await eventLog(this.root).readAll();
        const physical = this.projectPhysicalEvents(rows);
        const { at: _at, ...candidateImmutable } = candidate;
        const immutable = canonicalStringify(candidateImmutable);
        for (const row of physical.validated) {
          if (row.event !== "owner_operational_transition") continue;
          const existing = row as OwnerOperationalTransitionV1;
          if (existing.transitionId !== candidate.transitionId) continue;
          const { at: _existingAt, ...existingImmutable } = existing;
          // Matching evidence retains its original observation time; conflicting
          // evidence is deliberately not amplified with another physical row.
          if (canonicalStringify(existingImmutable) === immutable) return;
          return;
        }
        await eventLog(this.root).append(candidate);
      } catch {
        // Observation is best effort and never changes the durable result.
      }
    });
    this.operationalObservationTail = observed;
    return observed;
  }

  private operationalTransitionId(
    operationKind: OwnerOperationalTransitionV1["operationKind"],
    operationId: string,
    state: OwnerOperationalTransitionV1["state"],
  ): string {
    return ownerOperationalTransitionId({ operationKind, operationId, state });
  }

  private portableImportTransition(
    transactionId: string,
    planHash: string,
    state: "committed" | "cleanup_pending",
  ): OwnerOperationalTransitionV1 {
    const operationId = portableImportActivityId(transactionId);
    return {
      event: "owner_operational_transition",
      transitionId: this.operationalTransitionId(
        "portable_import",
        operationId,
        state,
      ),
      operationKind: "portable_import",
      operationId,
      state,
      at: this.clock(),
      transactionId,
      planHash,
    };
  }

  private isolatedRestoreTransition(
    prepared: PreparedIsolatedRestoreV1,
    state: "complete" | "cleanup_pending",
  ): OwnerOperationalTransitionV1 {
    const proof = {
      planHash: prepared.planHash,
      restorePlanHash: prepared.restorePlanHash,
      fileHash: prepared.fileHash,
      sourceRevision: prepared.sourceRevision,
    };
    return {
      event: "owner_operational_transition",
      transitionId: this.operationalTransitionId(
        "isolated_restore",
        proof.planHash,
        state,
      ),
      operationKind: "isolated_restore",
      operationId: proof.planHash,
      state,
      at: this.clock(),
      ...proof,
    };
  }

  recoverPortableTransactionsForStartup(): PortableRecoveryResult {
    return this.performPortableRecovery();
  }

  async recoverPortableTransactions(
    caller: Caller,
  ): Promise<PortableRecoveryResult> {
    this.assertOwner(caller);
    this.acquirePortableBarrier("recovery");
    await this.waitForPortableReads();
    return this.serializeMemoryMutation(async () => {
      const result = this.performPortableRecovery();
      await this.awaitOperationalObservations();
      return result;
    });
  }

  portableImportStatus(
    caller: Caller,
    planHash: string,
  ): PortableOutcomeStatus {
    this.assertOwner(caller);
    return portableImportOutcomeStatus(this.root, planHash);
  }

  portableExportStatus(
    caller: Caller,
    input: {
      directory: string;
      filename: string;
      planHash: string;
      outputHash: string;
    },
    expectedDirectory?: { dev: number; ino: number },
  ): PortableOutcomeStatus {
    this.assertOwner(caller);
    return portableExportOutcomeStatus(
      this.root,
      input.directory,
      input.filename,
      input.planHash,
      input.outputHash,
      expectedDirectory,
    );
  }

  private cachePortablePlan(prepared: PreparedPortablePlan): PortablePlan {
    const issued = issuePortablePlan(prepared);
    const replaced = this.preparedPortablePlans.get(issued.authority.planHash);
    if (replaced !== undefined) {
      this.preparedPortablePlanBytes -= replaced.logicalBytes;
      this.preparedPortablePlans.delete(issued.authority.planHash);
    }
    while (
      this.preparedPortablePlans.size >= 16 ||
      this.preparedPortablePlanBytes + issued.logicalBytes >
        MAX_PORTABLE_PLAN_CACHE_BYTES
    ) {
      const oldest = this.preparedPortablePlans.keys().next().value as
        string | undefined;
      if (oldest === undefined) break;
      const evicted = this.preparedPortablePlans.get(oldest);
      if (evicted !== undefined)
        this.preparedPortablePlanBytes -= evicted.logicalBytes;
      this.preparedPortablePlans.delete(oldest);
    }
    this.preparedPortablePlans.set(issued.authority.planHash, issued);
    this.preparedPortablePlanBytes += issued.logicalBytes;
    return immutablePortablePlan(prepared.plan);
  }

  private deletePortablePlan(planHash: string): void {
    const prepared = this.preparedPortablePlans.get(planHash);
    if (prepared !== undefined)
      this.preparedPortablePlanBytes -= prepared.logicalBytes;
    this.preparedPortablePlans.delete(planHash);
  }

  private preparedPortablePlan(
    operation: "export" | "import",
    planHash: string,
  ): IssuedPortablePlan {
    const prepared = this.preparedPortablePlans.get(planHash);
    if (prepared === undefined || prepared.authority.operation !== operation)
      throw new AuthorityError("invalid_request", "portable plan is invalid");
    return prepared;
  }

  private async strictTombstones(): Promise<Tombstone[]> {
    return (await tombstoneLog(this.root).readAll()).slice();
  }

  private assertRecordNotTombstoned(
    memoryId: string,
    tombstones: readonly Tombstone[],
  ): void {
    if (
      tombstones.some(
        (tombstone) =>
          tombstone.kind === "memory" && tombstone.targetId === memoryId,
      )
    )
      throw new AuthorityError("conflict", "memory is deleted");
  }

  private assertHandoffReferencesActive(
    capsule: Pick<HandoffCapsuleV1, "memoryIds" | "decisions">,
    tombstones: readonly Tombstone[],
  ): void {
    const tombstonedMemoryIds = new Set(
      tombstones
        .filter((tombstone) => tombstone.kind === "memory")
        .map((tombstone) => tombstone.targetId),
    );
    if (handoffReferencesTombstone(capsule, tombstonedMemoryIds))
      throw new AuthorityError("conflict", "handoff reference is deleted");
  }

  private async appendTombstone(
    targetId: string,
    reason: string,
    contentHashAtDelete?: string,
  ): Promise<Tombstone> {
    const t: Tombstone = {
      schemaVersion: 1,
      id: newId("tomb"),
      targetId,
      kind: "memory",
      reason,
      deletedAt: this.clock(),
    };
    if (contentHashAtDelete !== undefined)
      t.contentHashAtDelete = contentHashAtDelete;
    await tombstoneLog(this.root).append(t);
    return t;
  }

  private canonicalHashForDeletion(memoryId: string): string | undefined {
    const file = path.join(vaultPaths(this.root).memories, `${memoryId}.md`);
    try {
      const record: unknown = JSON.parse(
        bodyOf(readBoundedRegularUtf8(file, MAX_MEMORY_RECORD_BYTES)),
      );
      validateMemoryRecord(record);
      verifyMemoryRecordHash(record);
      if (record.id !== memoryId || record.vaultId !== this.vaultId)
        return undefined;
      return record.contentHash;
    } catch {
      return undefined;
    }
  }

  private quarantine(src: string, reason: string): void {
    const dirs = vaultPaths(this.root);
    try {
      fs.mkdirSync(dirs.quarantine, { recursive: true });
      if (!isUnlinkedDirectory(dirs.quarantine)) return;
      const sourceStats = fs.lstatSync(src);
      const sourceIsFile = sourceStats.isFile();
      const sourceIsLink = sourceStats.isSymbolicLink();
      if (!sourceIsFile && !sourceIsLink) return;
      const linkTarget = sourceIsLink ? fs.readlinkSync(src) : undefined;
      const basename = path.basename(src);
      const stamp = Date.now();
      for (let attempt = 0; attempt < 1024; attempt++) {
        const suffix = attempt === 0 ? "" : `-${attempt}`;
        const destination = path.join(
          dirs.quarantine,
          `${stamp}${suffix}-${basename}`,
        );
        try {
          // Both creation paths are exclusive and therefore never replace an
          // existing quarantine entry. Broken symbolic links are recreated as
          // links, using only their stored link text, rather than dereferenced.
          if (sourceIsLink) fs.symlinkSync(linkTarget!, destination);
          else fs.linkSync(src, destination);
        } catch (error) {
          if (
            error !== null &&
            typeof error === "object" &&
            "code" in error &&
            error.code === "EEXIST"
          )
            continue;
          return;
        }
        try {
          const currentSource = fs.lstatSync(src);
          if (
            currentSource.dev !== sourceStats.dev ||
            currentSource.ino !== sourceStats.ino ||
            currentSource.isSymbolicLink() !== sourceIsLink ||
            currentSource.isFile() !== sourceIsFile
          )
            throw new Error("quarantine source changed");
          const currentDestination = fs.lstatSync(destination);
          if (sourceIsLink) {
            if (
              !currentDestination.isSymbolicLink() ||
              fs.readlinkSync(destination) !== linkTarget
            )
              throw new Error("quarantine link changed");
          } else if (
            currentDestination.dev !== sourceStats.dev ||
            currentDestination.ino !== sourceStats.ino
          ) {
            throw new Error("quarantine link changed");
          }
          fs.unlinkSync(src);
        } catch {
          try {
            fs.unlinkSync(destination);
          } catch {
            // Best effort rollback; both links remain fail-closed.
          }
          return;
        }
        void eventLog(this.root).append({
          event: "quarantine",
          reason,
          at: this.clock(),
          kind: "memory_record",
        });
        return;
      }
    } catch {
      /* best-effort quarantine */
    }
  }

  private quarantineRecordCandidate(src: string): void {
    try {
      const stats = fs.lstatSync(src);
      if (!stats.isFile() && !stats.isSymbolicLink()) return;
      this.quarantine(src, "invalid_record");
    } catch {
      // Fail closed when the candidate changes or disappears.
    }
  }

  private async logReceipt(
    caller: Caller,
    op: AccessOp,
    context: ReceiptContext,
    returnedMemoryIds: string[],
    returnedVersions: number[],
    redactedMemoryIds: string[],
    omittedReasonCounts: Record<string, number>,
    payloadHash: string,
    estimatedTokens: number,
    startBig: bigint,
  ): Promise<AccessReceiptV1> {
    const full: AccessReceiptV1 = {
      schemaVersion: 1,
      timestamp: this.clock(),
      id: newId("rcpt"),
      assistantId: caller.role === "owner" ? "owner" : caller.assistantId,
      operation: op,
      declaredPurpose: context.declaredPurpose,
      ...(context.projectId !== undefined
        ? { projectId: context.projectId }
        : {}),
      ...(context.query !== undefined && context.query.length > 0
        ? { queryHash: sha256(context.query) }
        : {}),
      policyId:
        caller.role === "owner" ? OWNER_POLICY_ID : caller.policy.policyId,
      policyVersion: caller.role === "owner" ? 1 : caller.policy.version,
      vaultRevision: this.vaultRevision,
      returnedMemoryIds,
      returnedVersions,
      redactedMemoryIds,
      omittedReasonCounts,
      payloadHash,
      estimatedTokens,
      durationMs: Math.max(
        0,
        Math.round(Number(process.hrtime.bigint() - startBig) / 1e6),
      ),
    };
    await receiptLog(this.root).append(full);
    return full;
  }

  /**
   * Shared compose view for search + preview (and the owner simulator).
   * Pure computation only: it never writes receipts, so the owner simulator
   * can run the exact assistant composition without any audit mutation.
   */
  private composeAccessParts(
    caller: Caller,
    req: SearchRequest | ContextPreviewRequest,
    op: "search" | "preview",
    nowIso: string,
    s: Snapshot,
  ): {
    effectiveAssistantId: string;
    passport: {
      markdown: string;
      items: Array<{ ref: string; section: string; text: string }>;
      omittedMemoryIds: string[];
      estimatedTokens: number;
      budgetExceeded: boolean;
      payloadHash: string;
      structure: unknown;
    };
    context: {
      declaredPurpose: string;
      projectId?: string;
      query?: string;
    };
    returnedMemoryIds: string[];
    returnedVersions: number[];
    redactedMemoryIds: string[];
    omittedReasonCounts: Record<string, number>;
    selected: MemoryRecordV1[];
    allowedCandidateCount: number;
    activeHandoffId?: string;
  } {
    const effectiveProjectId =
      req.projectId ??
      (caller.role === "assistant"
        ? caller.policy.defaultProjectId
        : undefined);
    const handoffSelection =
      op === "preview" &&
      "includeActiveHandoff" in req &&
      req.includeActiveHandoff === true
        ? selectHandoff({
            caller,
            capsules: s.handoffs,
            nowIso,
            mode: "preview",
            ...(effectiveProjectId !== undefined
              ? { projectId: effectiveProjectId }
              : {}),
          })
        : undefined;
    const activeHandoff = handoffSelection?.selected;

    const active = this.activeRecords(s);
    let allowed = active;
    let redactedMemoryIds: string[] = [];
    const omittedReasonCounts: Record<string, number> = {};

    if (caller.role === "assistant") {
      const res = filterByPolicy(
        caller.policy,
        active,
        {
          assistantId: caller.assistantId,
          purpose: req.purpose,
          projectId: effectiveProjectId,
        },
        nowIso,
      );
      allowed = res.allowed;
      // decisions[] is aligned by index to `active`; map denials to ids.
      for (let i = 0; i < active.length; i++) {
        const rec = active[i];
        const d = res.decisions[i];
        if (rec === undefined || d === undefined) continue;
        if (d.allowed === false) {
          redactedMemoryIds.push(rec.id);
          omittedReasonCounts[d.reason] =
            (omittedReasonCounts[d.reason] ?? 0) + 1;
        }
      }
    }

    const searchReq: RetrievalSearchRequest = {
      query: req.query ?? "",
      purpose: req.purpose,
      projectId: effectiveProjectId,
      nowIso,
    };
    const ranked = ranking(
      this.lexicalCandidates(s, allowed, searchReq.query),
      searchReq,
    );
    const requestedMaxItems = "maxItems" in req ? req.maxItems : undefined;
    const effectiveMaxItems =
      caller.role === "owner"
        ? requestedMaxItems
        : Math.min(
            requestedMaxItems ?? caller.policy.maxItems,
            caller.policy.maxItems,
          );
    const rankedForPassport =
      effectiveMaxItems === undefined
        ? ranked
        : ranked.slice(0, effectiveMaxItems);
    const tokenBudget =
      caller.role === "owner"
        ? (req.tokenBudget ?? 4000)
        : Math.min(
            req.tokenBudget ?? caller.policy.tokenBudget,
            caller.policy.tokenBudget,
          );

    const passport = composePassport({
      assistantId: caller.role === "owner" ? "owner" : caller.assistantId,
      purpose: req.purpose,
      projectId: effectiveProjectId,
      query: req.query,
      nowIso,
      vaultRevision: this.vaultRevision,
      policyId:
        caller.role === "owner" ? OWNER_POLICY_ID : caller.policy.policyId,
      policyVersion: caller.role === "owner" ? 1 : caller.policy.version,
      ranked: rankedForPassport,
      tokenBudget,
      ...(effectiveMaxItems === undefined
        ? {}
        : { maxItems: effectiveMaxItems }),
      ...(activeHandoff !== undefined
        ? { activeHandoff, includeActiveHandoff: true }
        : {}),
    });

    const returnedMemoryIds = passport.items
      .filter((i) => i.ref.startsWith("mem:"))
      .map((i) => i.ref.slice(4).split("@v")[0] ?? i.ref);
    const returnedVersions = passport.items
      .filter((i) => i.ref.startsWith("mem:"))
      .map((i) => parseVersion(i.ref));

    return {
      effectiveAssistantId:
        caller.role === "owner" ? "owner" : caller.assistantId,
      passport: {
        markdown: passport.markdown,
        items: passport.items.map((i) => ({
          ref: i.ref,
          section: i.section,
          text: i.text,
        })),
        omittedMemoryIds: passport.omittedMemoryIds,
        estimatedTokens: passport.estimatedTokens,
        budgetExceeded: passport.budgetExceeded,
        payloadHash: passport.payloadHash,
        structure: passport.structured,
      },
      context: {
        declaredPurpose: req.purpose ?? "general",
        ...(effectiveProjectId === undefined
          ? {}
          : { projectId: effectiveProjectId }),
        ...(req.query === undefined ? {} : { query: req.query }),
      },
      returnedMemoryIds,
      returnedVersions,
      redactedMemoryIds,
      omittedReasonCounts,
      selected: rankedForPassport.map((entry) => entry.memory),
      allowedCandidateCount: ranked.length,
      ...(activeHandoff === undefined
        ? {}
        : { activeHandoffId: activeHandoff.id }),
    };
  }

  /** Snapshot + stale-index retry around the pure compose view. */
  private async composeFreshParts(
    caller: Caller,
    req: SearchRequest | ContextPreviewRequest,
    op: "search" | "preview",
  ) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const snapshot = await this.snapshot();
      try {
        return this.composeAccessParts(caller, req, op, this.clock(), snapshot);
      } catch (error) {
        if (
          error instanceof AuthorityError &&
          error.code === "index_stale" &&
          attempt === 0
        )
          continue;
        if (error instanceof AuthorityError && error.code === "index_stale")
          throw new AuthorityError(
            "index_unavailable",
            "lexical index is unavailable",
          );
        throw error;
      }
    }
    throw new AuthorityError(
      "index_unavailable",
      "lexical index is unavailable",
    );
  }

  /** Assistant/owner access = pure compose view plus one audited receipt. */
  private async composeAccess(
    caller: Caller,
    req: SearchRequest | ContextPreviewRequest,
    op: "search" | "preview",
    startBig: bigint,
  ): Promise<{
    effectiveAssistantId: string;
    passport: {
      markdown: string;
      items: Array<{ ref: string; section: string; text: string }>;
      omittedMemoryIds: string[];
      estimatedTokens: number;
      budgetExceeded: boolean;
      payloadHash: string;
      structure: unknown;
    };
    receipt: ReturnType<typeof toSummary>;
  }> {
    const composed = await this.composeFreshParts(caller, req, op);
    const full = await this.logReceipt(
      caller,
      op,
      composed.context,
      composed.returnedMemoryIds,
      composed.returnedVersions,
      composed.redactedMemoryIds,
      composed.omittedReasonCounts,
      composed.passport.payloadHash,
      composed.passport.estimatedTokens,
      startBig,
    );
    return {
      effectiveAssistantId: composed.effectiveAssistantId,
      passport: composed.passport,
      receipt: toSummary(full),
    };
  }

  async search(caller: Caller, req: SearchRequest = {}): Promise<SearchResult> {
    return this.withPortableRead(() => this.performSearch(caller, req));
  }

  private async performSearch(
    caller: Caller,
    req: SearchRequest,
  ): Promise<SearchResult> {
    const start = process.hrtime.bigint();
    const shared = await this.composeAccess(caller, req, "search", start);
    return { kind: "search", ...shared };
  }

  async preview(
    caller: Caller,
    req: ContextPreviewRequest = {},
  ): Promise<ContextPreviewResult> {
    return this.withPortableRead(() => this.performPreview(caller, req));
  }

  private async performPreview(
    caller: Caller,
    req: ContextPreviewRequest,
  ): Promise<ContextPreviewResult> {
    const start = process.hrtime.bigint();
    const shared = await this.composeAccess(caller, req, "preview", start);
    return { kind: "preview", ...shared };
  }

  async readHandoff(
    caller: Caller,
    req: HandoffRequest = {},
  ): Promise<HandoffResult> {
    return this.withPortableRead(() => this.performReadHandoff(caller, req));
  }

  private async performReadHandoff(
    caller: Caller,
    req: HandoffRequest,
  ): Promise<HandoffResult> {
    const start = process.hrtime.bigint();
    const s = await this.snapshot();
    const nowIso = this.clock();
    const selection = selectHandoff({
      caller,
      capsules: s.handoffs,
      nowIso,
      mode: "read",
      ...(req.handoffId !== undefined ? { handoffId: req.handoffId } : {}),
      ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
    });
    const selectionProjectId = selection.selectionProjectId;
    const cap = selection.selected;

    const active = this.activeRecords(s);
    const referenced =
      cap === undefined
        ? []
        : active.filter((record) => cap.memoryIds.includes(record.id));
    let allowed = referenced;
    const redactedMemoryIds: string[] = [];
    const omittedReasonCounts: Record<string, number> = {};

    if (cap === undefined) {
      const unavailableReason =
        selection.reason === "not_authorized"
          ? "handoff_not_authorized"
          : selection.reason === "not_deliverable"
            ? "handoff_not_deliverable"
            : "no_active_handoff";
      omittedReasonCounts[unavailableReason] = 1;
    } else if (caller.role === "assistant") {
      const filtered = filterByPolicy(
        caller.policy,
        referenced,
        {
          assistantId: caller.assistantId,
          purpose: "handoff",
          projectId: cap.projectId,
        },
        nowIso,
      );
      allowed = filtered.allowed;
      for (let index = 0; index < referenced.length; index++) {
        const record = referenced[index];
        const decision = filtered.decisions[index];
        if (record === undefined || decision === undefined || decision.allowed)
          continue;
        redactedMemoryIds.push(record.id);
        omittedReasonCounts[decision.reason] =
          (omittedReasonCounts[decision.reason] ?? 0) + 1;
      }
    }

    if (cap !== undefined) {
      const referencedIds = new Set(referenced.map((record) => record.id));
      const unavailableReferenceCount = new Set(
        cap.memoryIds.filter((id) => !referencedIds.has(id)),
      ).size;
      for (const missingId of cap.memoryIds) {
        if (!referencedIds.has(missingId)) redactedMemoryIds.push(missingId);
      }
      if (unavailableReferenceCount > 0)
        omittedReasonCounts.handoff_reference_unavailable =
          unavailableReferenceCount;
    }

    const uniqueRedactedMemoryIds = [...new Set(redactedMemoryIds)];

    const ranked =
      cap === undefined
        ? []
        : ranking(allowed, {
            query: cap.goal,
            purpose: "handoff",
            projectId: cap.projectId,
            nowIso,
          });
    const rankedForPassport =
      caller.role === "assistant"
        ? ranked.slice(0, caller.policy.maxItems)
        : ranked;
    const effectiveTokenBudget =
      cap === undefined
        ? 1
        : caller.role === "assistant"
          ? Math.min(cap.tokenBudget, caller.policy.tokenBudget)
          : cap.tokenBudget;

    const passport = composePassport({
      assistantId: caller.role === "owner" ? "owner" : caller.assistantId,
      purpose: "handoff",
      // Never let an unauthorized capsule influence the assistant-visible
      // passport. The caller's own project default is safe neutral context.
      projectId: cap?.projectId ?? selectionProjectId,
      query: cap?.goal ?? "",
      nowIso,
      vaultRevision: this.vaultRevision,
      policyId:
        caller.role === "owner" ? OWNER_POLICY_ID : caller.policy.policyId,
      policyVersion: caller.role === "owner" ? 1 : caller.policy.version,
      ranked: rankedForPassport,
      tokenBudget: effectiveTokenBudget,
      includeActiveHandoff: false,
    });

    const returnedMemoryIds = passport.items
      .filter((item) => item.ref.startsWith("mem:"))
      .map((item) => item.ref.slice(4).split("@v")[0] ?? item.ref);
    const returnedVersions = passport.items
      .filter((item) => item.ref.startsWith("mem:"))
      .map((item) => parseVersion(item.ref));
    const full = await this.logReceipt(
      caller,
      "read_handoff",
      {
        declaredPurpose: "handoff",
        projectId: cap?.projectId ?? selectionProjectId,
        query: req.handoffId,
      },
      returnedMemoryIds,
      returnedVersions,
      uniqueRedactedMemoryIds,
      omittedReasonCounts,
      passport.payloadHash,
      passport.estimatedTokens,
      start,
    );

    // The persisted capsule may reference records this assistant cannot receive
    // or records trimmed by its policy/capsule budgets. Return a content-hashed
    // projection containing only references actually delivered in the passport.
    let handoffWire: HandoffCapsuleV1 | undefined;
    if (cap !== undefined) {
      const deliveredIds = new Set(returnedMemoryIds);
      const { contentHash: _persistedHash, ...payload } = cap;
      void _persistedHash;
      const uniqueDeliveredIds = new Set<string>();
      const projectedMemoryIds = cap.memoryIds.filter((id) => {
        if (!deliveredIds.has(id) || uniqueDeliveredIds.has(id)) return false;
        uniqueDeliveredIds.add(id);
        return true;
      });
      const projected: Omit<HandoffCapsuleV1, "contentHash"> = {
        ...payload,
        memoryIds: projectedMemoryIds,
        decisions: cap.decisions.map((decision) => ({
          ...decision,
          memoryIds: [
            ...new Set(decision.memoryIds.filter((id) => deliveredIds.has(id))),
          ],
        })),
      };
      handoffWire = {
        ...projected,
        contentHash: capsuleContentHash(projected),
      };
    }
    return {
      kind: "read_handoff",
      effectiveAssistantId:
        caller.role === "owner" ? "owner" : caller.assistantId,
      handoff: handoffWire,
      note:
        cap === undefined
          ? "No deliverable handoff for this project."
          : undefined,
      passport: {
        markdown: passport.markdown,
        items: passport.items.map((i) => ({
          ref: i.ref,
          section: i.section,
          text: i.text,
        })),
        omittedMemoryIds: passport.omittedMemoryIds,
        estimatedTokens: passport.estimatedTokens,
        budgetExceeded: passport.budgetExceeded,
        payloadHash: passport.payloadHash,
        structure: passport.structured,
      },
      receipt: toSummary(full),
    };
  }

  /** PROP-ONLY write: create a pending proposal, never durable memory. */
  async propose(caller: Caller, req: ProposeRequest): Promise<ProposalResult> {
    return this.withPortableRead(() => this.performPropose(caller, req));
  }

  private async performPropose(
    caller: Caller,
    req: ProposeRequest,
  ): Promise<ProposalResult> {
    if (caller.role !== "assistant" && caller.role !== "owner")
      throw new AuthorityError(
        "not_authorized",
        "propose requires an assistant or owner credential",
      );
    const start = process.hrtime.bigint();
    const s = await this.snapshot();
    const nowIso = this.clock();
    // Disabled and expired assistants fail closed on every MCP capability,
    // including proposal writes. The check is daemon-time only.
    if (caller.role === "assistant") {
      const policy = caller.policy;
      const expiry =
        policy.expiresAt === undefined
          ? undefined
          : Date.parse(policy.expiresAt);
      const expired =
        expiry !== undefined &&
        (!Number.isFinite(expiry) || expiry <= Date.parse(nowIso));
      if (policy.enabled !== true || expired)
        throw new AuthorityError(
          "not_authorized",
          "propose requires an enabled assistant",
        );
    }

    const qTokens = new Set(tokenize(req.canonicalText ?? ""));
    const dupCands: string[] = [];
    const confCands: string[] = [];
    for (const r of this.activeRecords(s)) {
      const rt = new Set(tokenize(`${r.title} ${r.canonicalText}`));
      let hit = 0;
      for (const t of qTokens) if (rt.has(t)) hit++;
      const overlap = qTokens.size ? hit / qTokens.size : 0;
      if (overlap >= 0.5) dupCands.push(r.id);
      if ((r.type === "correction" || r.type === "boundary") && overlap > 0)
        confCands.push(r.id);
    }

    const operation = req.operation ?? "create";
    const proposal: MemoryProposalV1 = {
      schemaVersion: 1,
      id: newId("prop"),
      operation,
      ...(req.targetMemoryId === undefined
        ? {}
        : { targetMemoryId: req.targetMemoryId }),
      candidate: {
        canonicalText: req.canonicalText,
        ...(req.title === undefined ? {} : { title: req.title }),
        ...(req.type === undefined ? {} : { type: req.type }),
        ...(req.scope === undefined ? {} : { scope: req.scope }),
        sensitivity: req.sensitivity ?? "private",
        tags: [],
      },
      rationale:
        req.rationale && req.rationale.length > 0
          ? req.rationale
          : "assistant proposal",
      confidence: req.confidence ?? 0.5,
      source: {
        assistantId: caller.role === "owner" ? "owner" : caller.assistantId,
        ...(req.sessionId === undefined ? {} : { sessionId: req.sessionId }),
        ...(req.sourceExcerpt === undefined
          ? {}
          : { excerpt: req.sourceExcerpt }),
        createdAt: nowIso,
      },
      duplicateCandidateIds: dupCands,
      conflictCandidateIds: confCands,
      sensitivityFlags: [],
      status: "pending",
    };

    try {
      validateMemoryProposal(proposal);
    } catch {
      throw new AuthorityError("invalid_request", "proposal is invalid");
    }

    const dirs = vaultPaths(this.root);
    await atomicWrite(
      path.join(dirs.proposals, `${proposal.id}.json`),
      JSON.stringify(proposal, null, 2),
    );
    await eventLog(this.root).append({
      event: "propose",
      at: nowIso,
      assistantId: caller.role === "owner" ? "owner" : caller.assistantId,
      proposalId: proposal.id,
      operation: proposal.operation,
      status: proposal.status,
      duplicates: dupCands.length,
      conflicts: confCands.length,
      durationMs: Math.round(Number(process.hrtime.bigint() - start) / 1e6),
    });

    // PROP-ONLY proof: no durable/active record may carry the proposed text.
    const after = await this.snapshot();
    for (const r of this.activeRecords(after)) {
      if (r.canonicalText === req.canonicalText && r.status === "active")
        throw new AuthorityError(
          "propose_only_violation",
          "a durable record unexpectedly matched the proposal",
        );
    }

    return {
      kind: "propose",
      effectiveAssistantId:
        caller.role === "owner" ? "owner" : caller.assistantId,
      proposal: {
        id: proposal.id,
        status: "pending",
        operation: proposal.operation,
        note: COPY.proposalSaved,
      },
    };
  }

  /** Exact, content-free, deterministic owner inbox projection. */
  async ownerProposalList(caller: Caller): Promise<OwnerProposalListResult> {
    this.assertOwner(caller);
    return this.withPortableRead(async () => {
      const proposals = this.loadOwnerProposalsStrict();
      const total = proposals.length;
      const items = proposals
        .slice(0, MAX_OWNER_PROPOSAL_LIST_ITEMS)
        .map((proposal) => this.ownerProposalSummary(proposal));
      return {
        kind: "owner_proposal_list",
        schema: "memori-owner-proposals/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        total,
        truncated: total > items.length,
        contentIncluded: false,
        proposals: items,
      };
    });
  }

  /** Exact owner detail projection for one persisted proposal. */
  async ownerProposalDetail(
    caller: Caller,
    proposalId: string,
  ): Promise<OwnerProposalDetailResult> {
    this.assertOwner(caller);
    if (!isSafeMemoryId(proposalId))
      throw new AuthorityError(
        "invalid_request",
        "proposal identifier is invalid",
      );
    return this.withPortableRead(async () => {
      const proposal = this.loadOwnerProposalsStrict().find(
        (candidate) => candidate.id === proposalId,
      );
      if (proposal === undefined)
        throw new AuthorityError("not_found", "proposal is unavailable");

      const relatedIds = [
        ...(proposal.targetMemoryId === undefined
          ? []
          : [proposal.targetMemoryId]),
        ...proposal.duplicateCandidateIds,
        ...proposal.conflictCandidateIds,
      ].filter((id, index, all) => all.indexOf(id) === index);
      const reviewedIds = relatedIds.slice(
        0,
        MAX_OWNER_PROPOSAL_RELATED_MEMORIES,
      );
      const records = await this.ownerProposalRelatedRecordsStrict(reviewedIds);
      const relatedMemorySummaries: OwnerProposalMemorySummary[] = [];
      const missingMemoryIds: string[] = [];
      for (const id of reviewedIds) {
        const record = records.get(id);
        if (record === undefined) missingMemoryIds.push(id);
        else relatedMemorySummaries.push(record);
      }
      return {
        kind: "owner_proposal_detail",
        schema: "memori-owner-proposal-detail/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        proposal,
        relatedMemoryTotal: relatedIds.length,
        relatedMemoryTruncated: relatedIds.length > reviewedIds.length,
        relatedMemorySummaries,
        missingMemoryIds,
        contentIncluded: true,
      };
    });
  }

  // ---- owner-only memory library reads ------------------------------------

  /**
   * Strict all-or-nothing owner list/search projection. A present query uses
   * the authoritative disposable FTS projection; tombstoned records are absent
   * from both the plain list and the lexical candidate set. The list is
   * content-free: canonical text and provenance are detail-only.
   */
  async ownerMemoryLibraryList(
    caller: Caller,
    req: OwnerMemorySearchRequest = {},
  ): Promise<OwnerMemoryListResult> {
    this.assertOwner(caller);
    const request = validatedOwnerMemorySearchRequest(req);
    return this.withPortableRead(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const state = await this.strictIndexProjectionState();
        try {
          let candidates = state.records.filter((record) =>
            ownerMemoryMatches(record, request),
          );
          if (request.query !== undefined)
            candidates = this.lexicalCandidates(
              state,
              candidates,
              request.query,
            );
          candidates.sort((left, right) =>
            left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
          );
          const total = candidates.length;
          const start =
            request.cursor === undefined
              ? 0
              : candidates.findIndex(
                  (record) => record.id > (request.cursor as string),
                );
          const pageStart = start === -1 ? candidates.length : start;
          const limit = request.limit ?? DEFAULT_OWNER_MEMORY_LIST_LIMIT;
          const page = candidates.slice(
            pageStart,
            pageStart + Math.min(limit, MAX_OWNER_MEMORY_LIST_ITEMS),
          );
          const truncated = pageStart + page.length < total;
          return {
            kind: "owner_memory_list",
            schema: "memori-owner-memories/1",
            vaultId: this.vaultId,
            vaultRevision: this.vaultRevision,
            total,
            truncated,
            ...(truncated ? { nextCursor: page[page.length - 1]!.id } : {}),
            contentIncluded: false,
            memories: page.map(ownerMemorySummaryProjection),
          };
        } catch (error) {
          if (
            error instanceof AuthorityError &&
            error.code === "index_stale" &&
            attempt === 0
          )
            continue;
          throw error;
        }
      }
      throw new AuthorityError(
        "index_unavailable",
        "lexical index is unavailable",
      );
    });
  }

  /** Owner-only aggregate projection for the visual memory map. */
  async ownerMemoryMap(caller: Caller): Promise<OwnerMemoryMapResult> {
    this.assertOwner(caller);
    return this.withPortableRead(async () => {
      const state = await this.strictIndexProjectionState();
      const byType: Record<string, number> = {};
      const byScope: Record<string, number> = {};
      const bySensitivity: Record<string, number> = {};
      const byStatus: Record<string, number> = {};
      const grouped = new Map<string, MemoryRecordV1[]>();

      for (const record of state.records) {
        byType[record.type] = (byType[record.type] ?? 0) + 1;
        byScope[record.scope.kind] = (byScope[record.scope.kind] ?? 0) + 1;
        bySensitivity[record.sensitivity] =
          (bySensitivity[record.sensitivity] ?? 0) + 1;
        byStatus[record.status] = (byStatus[record.status] ?? 0) + 1;
        const rows = grouped.get(record.type) ?? [];
        rows.push(record);
        grouped.set(record.type, rows);
      }

      const clusters: Record<string, MemoryClusterAggregate> = {};
      for (const [type, records] of [...grouped.entries()].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const scopeCounts: Record<string, number> = {};
        const sensitivityCounts: Record<string, number> = {};
        const statusCounts: Record<string, number> = {};
        let newestCreatedAt: string | null = null;
        let oldestCreatedAt: string | null = null;
        let newestUpdatedAt: string | null = null;
        let oldestUpdatedAt: string | null = null;
        let minImportance = 1;
        let maxImportance = 0;
        let importanceTotal = 0;
        for (const record of records) {
          scopeCounts[record.scope.kind] =
            (scopeCounts[record.scope.kind] ?? 0) + 1;
          sensitivityCounts[record.sensitivity] =
            (sensitivityCounts[record.sensitivity] ?? 0) + 1;
          statusCounts[record.status] = (statusCounts[record.status] ?? 0) + 1;
          if (newestCreatedAt === null || record.createdAt > newestCreatedAt)
            newestCreatedAt = record.createdAt;
          if (oldestCreatedAt === null || record.createdAt < oldestCreatedAt)
            oldestCreatedAt = record.createdAt;
          if (newestUpdatedAt === null || record.updatedAt > newestUpdatedAt)
            newestUpdatedAt = record.updatedAt;
          if (oldestUpdatedAt === null || record.updatedAt < oldestUpdatedAt)
            oldestUpdatedAt = record.updatedAt;
          minImportance = Math.min(minImportance, record.importance);
          maxImportance = Math.max(maxImportance, record.importance);
          importanceTotal += record.importance;
        }
        const clusterId = `type-${sha256(`memory-map:${type}`).slice(0, 16)}`;
        clusters[clusterId] = {
          clusterId,
          label: type.replace(/_/g, " "),
          count: records.length,
          typeCounts: { [type]: records.length },
          scopeCounts,
          sensitivityCounts,
          statusCounts,
          recency: {
            newestCreatedAt,
            oldestCreatedAt,
            newestUpdatedAt,
            oldestUpdatedAt,
          },
          importance: {
            min: minImportance,
            max: maxImportance,
            avg: importanceTotal / records.length,
          },
        };
      }
      if (Object.keys(clusters).length > OWNER_MEMORY_MAP_MAX_CLUSTERS)
        throw new AuthorityError("projection_limit", "memory map is too large");
      return {
        kind: "owner_memory_map",
        schema: "memori-owner-memory-map/1",
        schemaVersion: 1,
        vaultId: this.vaultId,
        vaultRevision: String(state.manifest.indexRevision),
        total: state.records.length,
        counts: { byType, byScope, bySensitivity, byStatus },
        clusters,
      };
    });
  }

  /**
   * Owner-only local semantic rerank. Candidate IDs are merely narrowing
   * hints: active, non-tombstoned records are selected from this authority's
   * snapshot before any metadata reaches the loopback model.
   */
  async ownerMemoryRerank(
    caller: Caller,
    req: OwnerMemoryRerankRequest,
  ): Promise<OwnerMemoryRerankResult> {
    this.assertOwner(caller);
    const request = validateOwnerMemoryRerankRequest(req);
    return this.withPortableRead(async () => {
      const state = await this.strictIndexProjectionState();
      const requestedIds =
        request.candidateIds === undefined
          ? undefined
          : new Set(request.candidateIds);
      let selected = this.activeRecords(state).filter(
        (record) => requestedIds === undefined || requestedIds.has(record.id),
      );
      // FTS is the same deterministic candidate gate used by owner search;
      // the local model can only rerank records that already matched it.
      selected = this.lexicalCandidates(state, selected, request.query);
      return rerankOwnerMemoryRecords({
        vaultId: this.vaultId,
        vaultRevision: String(state.manifest.indexRevision),
        records: selected,
        request,
        provider: this.provider,
        providerHealth: this.providerHealth,
        timeoutMs: this.localInferenceTimeoutMs,
      });
    });
  }

  /** Exact owner detail projection for one explicitly requested memory. */
  async ownerMemoryLibraryDetail(
    caller: Caller,
    memoryId: string,
  ): Promise<OwnerMemoryDetailResult> {
    this.assertOwner(caller);
    if (!isSafeMemoryId(memoryId))
      throw new AuthorityError(
        "invalid_request",
        "memory identifier is invalid",
      );
    return this.withPortableRead(async () => {
      const tombstoned = new Set(
        (await this.strictTombstones())
          .filter((tombstone) => tombstone.kind === "memory")
          .map((tombstone) => tombstone.targetId),
      );
      if (tombstoned.has(memoryId))
        throw new AuthorityError("not_found", "memory is unavailable");
      return {
        kind: "owner_memory_detail",
        schema: "memori-owner-memory-detail/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        memory: this.strictMemoryRecord(memoryId),
        contentIncluded: true,
      };
    });
  }

  /**
   * Owner memory creation: strictly enters mutation queue, persists canonical markdown,
   * rebuilds lexical projection, records durable mutation log, and returns mutation result.
   */
  async ownerCreateMemory(
    caller: Caller,
    req: OwnerMemoryCreateRequest,
  ): Promise<OwnerMemoryMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    validateOwnerMemoryCreateRequest(req);
    const requestHash = sha256(canonicalStringify(req));
    const prior = await this.memoryMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        return {
          kind: "owner_memory_mutation",
          schema: "memori-owner-memory-mutation/1",
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: req.mutationId,
          operation: prior.operation,
          status: prior.status,
          targetMemoryId: prior.targetMemoryId,
          memoryId: prior.memoryId,
          version: prior.version,
          contentHash: prior.contentHash,
          replay: true,
          appliedAt: prior.appliedAt,
          deleted: prior.deleted,
        };
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    return this.serializeMemoryMutation(() =>
      this.performOwnerCreateMemory(req, requestHash),
    );
  }

  private async performOwnerCreateMemory(
    req: OwnerMemoryCreateRequest,
    requestHash: string,
  ): Promise<OwnerMemoryMutationResult> {
    const prior = await this.memoryMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        return {
          kind: "owner_memory_mutation",
          schema: "memori-owner-memory-mutation/1",
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: req.mutationId,
          operation: prior.operation,
          status: prior.status,
          targetMemoryId: prior.targetMemoryId,
          memoryId: prior.memoryId,
          version: prior.version,
          contentHash: prior.contentHash,
          replay: true,
          appliedAt: prior.appliedAt,
          deleted: prior.deleted,
        };
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    const tombstones = await this.strictTombstones();
    let memoryId = `mem_${crypto.randomBytes(12).toString("hex")}`;
    while (
      isTombstoned(tombstones, memoryId, "memory") ||
      fs.existsSync(path.join(vaultPaths(this.root).memories, `${memoryId}.md`))
    ) {
      memoryId = `mem_${crypto.randomBytes(12).toString("hex")}`;
    }

    const nowIso = this.clock();
    const record: MemoryRecordV1 = {
      schemaVersion: 1,
      id: memoryId,
      vaultId: this.vaultId,
      title: req.title,
      canonicalText: req.canonicalText,
      type: req.type,
      status: "active",
      scope: req.scope ?? { kind: "global" },
      tags: req.tags ? [...req.tags] : [],
      sensitivity: req.sensitivity ?? "normal",
      sensitivityReasons: req.sensitivityReasons
        ? [...req.sensitivityReasons]
        : [],
      importance: req.importance ?? 0.5,
      confidence: req.confidence ?? 1.0,
      verification: "user_confirmed",
      provenance: [
        {
          sourceType: "manual",
          observedAt: nowIso,
          ...(req.sourceNote ? { sourceExcerpt: req.sourceNote } : {}),
        },
      ],
      validity: req.validity ? { ...req.validity } : {},
      sharing: req.sharing
        ? {
            defaultDecision: req.sharing.defaultDecision,
            allowedAssistantIds: [...req.sharing.allowedAssistantIds],
            deniedAssistantIds: [...req.sharing.deniedAssistantIds],
            allowedPurposes: [...req.sharing.allowedPurposes],
            deniedPurposes: [...req.sharing.deniedPurposes],
            allowedProjectIds: [...req.sharing.allowedProjectIds],
          }
        : {
            defaultDecision: "deny",
            allowedAssistantIds: [],
            deniedAssistantIds: [],
            allowedPurposes: [],
            deniedPurposes: [],
            allowedProjectIds: [],
          },
      relations: {
        supersedes: [],
        supersededBy: [],
        contradicts: [],
        duplicates: [],
        derivedFrom: [],
        related: [],
      },
      contentHash: "",
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "user",
    };
    record.contentHash = contentHashOf(record);

    validateMemoryRecord(record);
    verifyMemoryRecordHash(record);

    const rendered = renderCanonicalRecordMarkdown(record);
    if (Buffer.byteLength(rendered, "utf8") > MAX_MEMORY_RECORD_BYTES) {
      throw new AuthorityError(
        "invalid_request",
        "rendered record exceeds byte limit",
      );
    }

    if (this.failureHooks?.failCanonicalPublish) {
      throw new Error("simulated canonical publish failure");
    }

    const targetPath = path.join(
      vaultPaths(this.root).memories,
      `${record.id}.md`,
    );
    await atomicWrite(targetPath, rendered);

    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    this.manifest.updatedAt = nowIso;
    await this.persistManifest();

    if (!this.failureHooks?.failAuditEvent) {
      try {
        await eventLog(this.root).append({
          event: "owner_memory_mutation",
          mutationId: req.mutationId,
          operation: "create",
          memoryId: record.id,
          version: record.version,
          contentHash: record.contentHash,
          at: nowIso,
        });
      } catch {
        // canonical write is committed
      }
    }

    let status: OwnerMemoryMutationStatusValue = "committed";
    try {
      if (this.failureHooks?.failFtsUpdate) {
        throw new Error("simulated FTS update failure");
      }
      const projectionState = await this.strictIndexProjectionState();
      rebuildFtsIndex(this.ftsProjectionInput(projectionState));
    } catch {
      status = "committed_with_index_rebuild_required";
    }

    const recordOutcome: DurableMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation: "create",
      status,
      memoryId: record.id,
      version: record.version,
      contentHash: record.contentHash,
      appliedAt: nowIso,
    };
    await this.recordDurableMutation(recordOutcome);

    return {
      kind: "owner_memory_mutation",
      schema: "memori-owner-memory-mutation/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      operation: "create",
      status,
      memoryId: record.id,
      version: record.version,
      contentHash: record.contentHash,
      replay: false,
      appliedAt: nowIso,
    };
  }

  /**
   * Owner memory mutation: update, supersede, expire, or delete an existing memory.
   * Serialized, version-controlled, records prior version to history.
   */
  async ownerMutateMemory(
    caller: Caller,
    memoryId: string,
    req: OwnerMemoryMutationRequest,
  ): Promise<OwnerMemoryMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    if (!isSafeMemoryId(memoryId)) {
      throw new AuthorityError(
        "invalid_request",
        "memory identifier is invalid",
      );
    }
    validateOwnerMemoryMutationRequest(req);
    const requestHash = sha256(canonicalStringify({ memoryId, ...req }));
    const prior = await this.memoryMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        return {
          kind: "owner_memory_mutation",
          schema: "memori-owner-memory-mutation/1",
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: req.mutationId,
          operation: prior.operation,
          status: prior.status,
          targetMemoryId: prior.targetMemoryId,
          memoryId: prior.memoryId,
          version: prior.version,
          contentHash: prior.contentHash,
          replay: true,
          appliedAt: prior.appliedAt,
          deleted: prior.deleted,
        };
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    return this.serializeMemoryMutation(() =>
      this.performOwnerMutateMemory(memoryId, req, requestHash),
    );
  }

  private async performOwnerMutateMemory(
    targetId: string,
    req: OwnerMemoryMutationRequest,
    requestHash: string,
  ): Promise<OwnerMemoryMutationResult> {
    const prior = await this.memoryMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        return {
          kind: "owner_memory_mutation",
          schema: "memori-owner-memory-mutation/1",
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: req.mutationId,
          operation: prior.operation,
          status: prior.status,
          targetMemoryId: prior.targetMemoryId,
          memoryId: prior.memoryId,
          version: prior.version,
          contentHash: prior.contentHash,
          replay: true,
          appliedAt: prior.appliedAt,
          deleted: prior.deleted,
        };
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    const tombstones = await this.strictTombstones();
    if (isTombstoned(tombstones, targetId, "memory")) {
      throw new AuthorityError("not_found", "memory is unavailable");
    }

    const target = this.strictMemoryRecord(targetId);
    if (
      req.expectedVersion !== undefined &&
      target.version !== req.expectedVersion
    ) {
      throw new AuthorityError("version_conflict", "target version mismatch");
    }

    const nowIso = this.clock();
    const dirs = vaultPaths(this.root);

    if (req.operation === "delete") {
      const deleteResult = await this.performDeleteMemory(targetId, req.reason);
      const status: OwnerMemoryMutationStatusValue = deleteResult.cleanupPending
        ? "cleanup_pending"
        : "committed";
      const recordOutcome: DurableMutationRecord = {
        mutationId: req.mutationId,
        requestHash,
        operation: "delete",
        status,
        targetMemoryId: targetId,
        memoryId: targetId,
        appliedAt: nowIso,
        deleted: true,
      };
      await this.recordDurableMutation(recordOutcome);
      return {
        kind: "owner_memory_mutation",
        schema: "memori-owner-memory-mutation/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        mutationId: req.mutationId,
        operation: "delete",
        status,
        targetMemoryId: targetId,
        memoryId: targetId,
        replay: false,
        appliedAt: nowIso,
        deleted: true,
      };
    }

    if (this.failureHooks?.failHistoryWrite) {
      throw new Error("simulated history write failure");
    }
    const histPath = path.join(
      dirs.historyMemories,
      `${target.id}.v${target.version}.json`,
    );
    await atomicWrite(histPath, JSON.stringify(target, null, 2));

    if (req.operation === "update") {
      if (req.patch.sensitivity !== undefined) {
        try {
          assertSensitivityNotLowered(
            target.sensitivity,
            req.patch.sensitivity,
          );
        } catch (err) {
          if (err instanceof SchemaError) {
            throw new AuthorityError("sensitivity_downgrade", err.message);
          }
          throw err;
        }
      }
      const updated: MemoryRecordV1 = {
        ...target,
        title: req.patch.title ?? target.title,
        canonicalText: req.patch.canonicalText ?? target.canonicalText,
        type: req.patch.type ?? target.type,
        scope: req.patch.scope ?? target.scope,
        tags: req.patch.tags ? [...req.patch.tags] : target.tags,
        sensitivity: req.patch.sensitivity ?? target.sensitivity,
        sensitivityReasons: req.patch.sensitivityReasons
          ? [...req.patch.sensitivityReasons]
          : target.sensitivityReasons,
        importance: req.patch.importance ?? target.importance,
        confidence: req.patch.confidence ?? target.confidence,
        validity: {
          ...target.validity,
          ...(req.patch.validity ?? {}),
          lastReviewedAt: nowIso,
        },
        sharing: req.patch.sharing ?? target.sharing,
        version: target.version + 1,
        updatedAt: nowIso,
        provenance: [
          ...target.provenance,
          {
            sourceType: "manual",
            observedAt: nowIso,
            ...(req.editNote ? { sourceExcerpt: req.editNote } : {}),
          },
        ],
        contentHash: "",
      };
      updated.contentHash = contentHashOf(updated);

      validateMemoryRecord(updated);
      verifyMemoryRecordHash(updated);

      const rendered = renderCanonicalRecordMarkdown(updated);
      if (Buffer.byteLength(rendered, "utf8") > MAX_MEMORY_RECORD_BYTES) {
        throw new AuthorityError(
          "invalid_request",
          "rendered record exceeds byte limit",
        );
      }

      if (this.failureHooks?.failCanonicalPublish) {
        throw new Error("simulated canonical publish failure");
      }

      await atomicWrite(path.join(dirs.memories, `${updated.id}.md`), rendered);

      this.manifest = readVault(this.root) ?? this.manifest;
      this.manifest.indexRevision += 1;
      this.manifest.updatedAt = nowIso;
      await this.persistManifest();

      if (!this.failureHooks?.failAuditEvent) {
        try {
          await eventLog(this.root).append({
            event: "owner_memory_mutation",
            mutationId: req.mutationId,
            operation: "update",
            memoryId: updated.id,
            version: updated.version,
            contentHash: updated.contentHash,
            at: nowIso,
          });
        } catch {
          // canonical write is committed
        }
      }

      let status: OwnerMemoryMutationStatusValue = "committed";
      try {
        if (this.failureHooks?.failFtsUpdate) {
          throw new Error("simulated FTS update failure");
        }
        const projectionState = await this.strictIndexProjectionState();
        rebuildFtsIndex(this.ftsProjectionInput(projectionState));
      } catch {
        status = "committed_with_index_rebuild_required";
      }

      const recordOutcome: DurableMutationRecord = {
        mutationId: req.mutationId,
        requestHash,
        operation: "update",
        status,
        targetMemoryId: target.id,
        memoryId: updated.id,
        version: updated.version,
        contentHash: updated.contentHash,
        appliedAt: nowIso,
      };
      await this.recordDurableMutation(recordOutcome);

      return {
        kind: "owner_memory_mutation",
        schema: "memori-owner-memory-mutation/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        mutationId: req.mutationId,
        operation: "update",
        status,
        targetMemoryId: target.id,
        memoryId: updated.id,
        version: updated.version,
        contentHash: updated.contentHash,
        replay: false,
        appliedAt: nowIso,
      };
    }

    if (req.operation === "supersede") {
      try {
        assertSensitivityNotLowered(
          target.sensitivity,
          req.replacement.sensitivity ?? "normal",
        );
      } catch (err) {
        if (err instanceof SchemaError) {
          throw new AuthorityError("sensitivity_downgrade", err.message);
        }
        throw err;
      }

      let replacementId = `mem_${crypto.randomBytes(12).toString("hex")}`;
      while (
        isTombstoned(tombstones, replacementId, "memory") ||
        fs.existsSync(path.join(dirs.memories, `${replacementId}.md`))
      ) {
        replacementId = `mem_${crypto.randomBytes(12).toString("hex")}`;
      }

      const replacement: MemoryRecordV1 = {
        schemaVersion: 1,
        id: replacementId,
        vaultId: this.vaultId,
        title: req.replacement.title,
        canonicalText: req.replacement.canonicalText,
        type: req.replacement.type,
        status: "active",
        scope: req.replacement.scope ?? target.scope,
        tags: req.replacement.tags ? [...req.replacement.tags] : [],
        sensitivity: req.replacement.sensitivity ?? target.sensitivity,
        sensitivityReasons: req.replacement.sensitivityReasons
          ? [...req.replacement.sensitivityReasons]
          : [],
        importance: req.replacement.importance ?? 0.5,
        confidence: req.replacement.confidence ?? 1.0,
        verification: "user_confirmed",
        provenance: [
          {
            sourceType: "manual",
            observedAt: nowIso,
            ...(req.supersedeNote ? { sourceExcerpt: req.supersedeNote } : {}),
          },
        ],
        validity: req.replacement.validity
          ? { ...req.replacement.validity }
          : {},
        sharing: req.replacement.sharing ?? target.sharing,
        relations: {
          supersedes: [target.id],
          supersededBy: [],
          contradicts: [],
          duplicates: [],
          derivedFrom: [],
          related: [],
        },
        contentHash: "",
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "user",
      };
      replacement.contentHash = contentHashOf(replacement);

      const supersededTarget: MemoryRecordV1 = {
        ...target,
        status: "superseded",
        relations: {
          ...target.relations,
          supersededBy: Array.from(
            new Set([...target.relations.supersededBy, replacement.id]),
          ),
        },
        version: target.version + 1,
        updatedAt: nowIso,
        provenance: [
          ...target.provenance,
          {
            sourceType: "manual",
            observedAt: nowIso,
            ...(req.supersedeNote ? { sourceExcerpt: req.supersedeNote } : {}),
          },
        ],
        contentHash: "",
      };
      supersededTarget.contentHash = contentHashOf(supersededTarget);

      validateMemoryRecord(replacement);
      verifyMemoryRecordHash(replacement);
      validateMemoryRecord(supersededTarget);
      verifyMemoryRecordHash(supersededTarget);

      const repRendered = renderCanonicalRecordMarkdown(replacement);
      const tgtRendered = renderCanonicalRecordMarkdown(supersededTarget);

      if (
        Buffer.byteLength(repRendered, "utf8") > MAX_MEMORY_RECORD_BYTES ||
        Buffer.byteLength(tgtRendered, "utf8") > MAX_MEMORY_RECORD_BYTES
      ) {
        throw new AuthorityError(
          "invalid_request",
          "rendered record exceeds byte limit",
        );
      }

      if (this.failureHooks?.failCanonicalPublish) {
        throw new Error("simulated canonical publish failure");
      }

      await atomicWrite(
        path.join(dirs.memories, `${replacement.id}.md`),
        repRendered,
      );
      await atomicWrite(
        path.join(dirs.memories, `${supersededTarget.id}.md`),
        tgtRendered,
      );

      this.manifest = readVault(this.root) ?? this.manifest;
      this.manifest.indexRevision += 1;
      this.manifest.updatedAt = nowIso;
      await this.persistManifest();

      if (!this.failureHooks?.failAuditEvent) {
        try {
          await eventLog(this.root).append({
            event: "owner_memory_mutation",
            mutationId: req.mutationId,
            operation: "supersede",
            targetMemoryId: target.id,
            memoryId: replacement.id,
            version: replacement.version,
            contentHash: replacement.contentHash,
            at: nowIso,
          });
        } catch {
          // canonical write is committed
        }
      }

      let status: OwnerMemoryMutationStatusValue = "committed";
      try {
        if (this.failureHooks?.failFtsUpdate) {
          throw new Error("simulated FTS update failure");
        }
        const projectionState = await this.strictIndexProjectionState();
        rebuildFtsIndex(this.ftsProjectionInput(projectionState));
      } catch {
        status = "committed_with_index_rebuild_required";
      }

      const recordOutcome: DurableMutationRecord = {
        mutationId: req.mutationId,
        requestHash,
        operation: "supersede",
        status,
        targetMemoryId: target.id,
        memoryId: replacement.id,
        version: replacement.version,
        contentHash: replacement.contentHash,
        appliedAt: nowIso,
      };
      await this.recordDurableMutation(recordOutcome);

      return {
        kind: "owner_memory_mutation",
        schema: "memori-owner-memory-mutation/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        mutationId: req.mutationId,
        operation: "supersede",
        status,
        targetMemoryId: target.id,
        memoryId: replacement.id,
        version: replacement.version,
        contentHash: replacement.contentHash,
        replay: false,
        appliedAt: nowIso,
      };
    }

    // req.operation === "expire"
    const expiredTarget: MemoryRecordV1 = {
      ...target,
      status: "expired",
      validity: {
        ...target.validity,
        expiresAt: req.expiresAt ?? nowIso,
        lastReviewedAt: nowIso,
      },
      version: target.version + 1,
      updatedAt: nowIso,
      provenance: [
        ...target.provenance,
        {
          sourceType: "manual",
          observedAt: nowIso,
          ...(req.expireNote ? { sourceExcerpt: req.expireNote } : {}),
        },
      ],
      contentHash: "",
    };
    expiredTarget.contentHash = contentHashOf(expiredTarget);

    validateMemoryRecord(expiredTarget);
    verifyMemoryRecordHash(expiredTarget);

    const rendered = renderCanonicalRecordMarkdown(expiredTarget);
    if (Buffer.byteLength(rendered, "utf8") > MAX_MEMORY_RECORD_BYTES) {
      throw new AuthorityError(
        "invalid_request",
        "rendered record exceeds byte limit",
      );
    }

    if (this.failureHooks?.failCanonicalPublish) {
      throw new Error("simulated canonical publish failure");
    }

    await atomicWrite(
      path.join(dirs.memories, `${expiredTarget.id}.md`),
      rendered,
    );

    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    this.manifest.updatedAt = nowIso;
    await this.persistManifest();

    if (!this.failureHooks?.failAuditEvent) {
      try {
        await eventLog(this.root).append({
          event: "owner_memory_mutation",
          mutationId: req.mutationId,
          operation: "expire",
          targetMemoryId: target.id,
          memoryId: expiredTarget.id,
          version: expiredTarget.version,
          contentHash: expiredTarget.contentHash,
          at: nowIso,
        });
      } catch {
        // canonical write is committed
      }
    }

    let status: OwnerMemoryMutationStatusValue = "committed";
    try {
      if (this.failureHooks?.failFtsUpdate) {
        throw new Error("simulated FTS update failure");
      }
      const projectionState = await this.strictIndexProjectionState();
      rebuildFtsIndex(this.ftsProjectionInput(projectionState));
    } catch {
      status = "committed_with_index_rebuild_required";
    }

    const recordOutcome: DurableMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation: "expire",
      status,
      targetMemoryId: target.id,
      memoryId: expiredTarget.id,
      version: expiredTarget.version,
      contentHash: expiredTarget.contentHash,
      appliedAt: nowIso,
    };
    await this.recordDurableMutation(recordOutcome);

    return {
      kind: "owner_memory_mutation",
      schema: "memori-owner-memory-mutation/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      operation: "expire",
      status,
      targetMemoryId: target.id,
      memoryId: expiredTarget.id,
      version: expiredTarget.version,
      contentHash: expiredTarget.contentHash,
      replay: false,
      appliedAt: nowIso,
    };
  }

  /**
   * Owner memory history: strict, fail-closed history traversal.
   * Current active leaf first, descending monotonically by version.
   * Returns content-free metadata summaries.
   */
  async ownerMemoryHistory(
    caller: Caller,
    memoryId: string,
    req: OwnerMemoryHistoryRequest = {},
  ): Promise<OwnerMemoryHistoryResult> {
    this.assertOwner(caller);
    if (!isSafeMemoryId(memoryId)) {
      throw new AuthorityError(
        "invalid_request",
        "memory identifier is invalid",
      );
    }
    validateOwnerMemoryHistoryRequest(req);

    return this.withPortableRead(async () => {
      const tombstones = await this.strictTombstones();
      if (isTombstoned(tombstones, memoryId, "memory")) {
        throw new AuthorityError("not_found", "memory is unavailable");
      }

      const dirs = vaultPaths(this.root);
      const targetPath = path.join(dirs.memories, `${memoryId}.md`);
      let targetStat: fs.Stats;
      try {
        targetStat = fs.lstatSync(targetPath);
      } catch {
        throw new AuthorityError("not_found", "memory is unavailable");
      }
      if (!targetStat.isFile() || targetStat.isSymbolicLink()) {
        throw new AuthorityError("not_found", "memory is unavailable");
      }

      const current = this.strictMemoryRecord(memoryId);

      const historySummaries: OwnerMemoryHistorySummary[] = [];
      const historyDir = dirs.historyMemories;
      if (fs.existsSync(historyDir)) {
        let entries: string[];
        try {
          entries = fs.readdirSync(historyDir);
        } catch {
          throw new AuthorityError(
            "history_unavailable",
            "memory history is unavailable",
          );
        }

        const prefix = `${memoryId}.v`;
        const suffix = ".json";
        const matched = entries.filter(
          (name) => name.startsWith(prefix) && name.endsWith(suffix),
        );

        const versionMap = new Map<number, Buffer>();
        for (const filename of matched) {
          const versionPart = filename.slice(prefix.length, -suffix.length);
          if (!/^[1-9][0-9]*$/.test(versionPart)) {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }
          const vNum = Number.parseInt(versionPart, 10);
          if (!Number.isSafeInteger(vNum) || vNum >= current.version) {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          const filePath = path.join(historyDir, filename);
          let stat: fs.Stats;
          try {
            stat = fs.lstatSync(filePath);
          } catch {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }
          if (!stat.isFile() || stat.isSymbolicLink()) {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          let fileBuf: Buffer;
          try {
            fileBuf = fs.readFileSync(filePath);
          } catch {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }
          if (fileBuf.byteLength > MAX_MEMORY_RECORD_BYTES) {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          if (versionMap.has(vNum)) {
            const existing = versionMap.get(vNum)!;
            if (!existing.equals(fileBuf)) {
              throw new AuthorityError(
                "history_unavailable",
                "memory history is unavailable",
              );
            }
            continue;
          }
          versionMap.set(vNum, fileBuf);

          let hRecord: unknown;
          try {
            hRecord = JSON.parse(fileBuf.toString("utf8"));
          } catch {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          try {
            validateMemoryRecord(hRecord);
            verifyMemoryRecordHash(hRecord);
          } catch {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          if (
            hRecord.id !== memoryId ||
            hRecord.vaultId !== this.vaultId ||
            hRecord.version !== vNum
          ) {
            throw new AuthorityError(
              "history_unavailable",
              "memory history is unavailable",
            );
          }

          historySummaries.push({
            version: hRecord.version,
            status: hRecord.status,
            title: hRecord.title,
            scope: hRecord.scope,
            sensitivity: hRecord.sensitivity,
            updatedAt: hRecord.updatedAt,
            contentHash: hRecord.contentHash,
            provenanceType:
              hRecord.provenance[hRecord.provenance.length - 1]?.sourceType ??
              "manual",
            supersedes: [...hRecord.relations.supersedes],
            supersededBy: [...hRecord.relations.supersededBy],
            isCurrent: false,
          });
        }
      }

      const currentSummary: OwnerMemoryHistorySummary = {
        version: current.version,
        status: current.status,
        title: current.title,
        scope: current.scope,
        sensitivity: current.sensitivity,
        updatedAt: current.updatedAt,
        contentHash: current.contentHash,
        provenanceType:
          current.provenance[current.provenance.length - 1]?.sourceType ??
          "manual",
        supersedes: [...current.relations.supersedes],
        supersededBy: [...current.relations.supersededBy],
        isCurrent: true,
      };

      const allVersions = [currentSummary, ...historySummaries];
      allVersions.sort((left, right) => right.version - left.version);

      const total = allVersions.length;
      const limit = req.limit ?? 50;
      let startIndex = 0;
      if (req.cursor !== undefined) {
        const found = allVersions.findIndex((v) => v.version < req.cursor!);
        startIndex = found === -1 ? total : found;
      }
      const page = allVersions.slice(startIndex, startIndex + limit);
      const truncated = startIndex + page.length < total;
      const nextCursor = truncated ? page[page.length - 1]!.version : undefined;

      const result: OwnerMemoryHistoryResult = {
        kind: "owner_memory_history",
        schema: "memori-owner-memory-history/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        memoryId,
        total,
        truncated,
        ...(nextCursor !== undefined ? { nextCursor } : {}),
        versions: page,
        contentIncluded: false,
      };

      return result;
    });
  }

  /**
   * Status query for owner memory mutations.
   * Returns bounded status metadata without memory content.
   */
  async ownerMemoryMutationStatus(
    caller: Caller,
    mutationId: string,
  ): Promise<OwnerMemoryMutationStatusResult> {
    this.assertOwner(caller);
    if (!isSafeMemoryId(mutationId)) {
      throw new AuthorityError(
        "invalid_request",
        "mutation identifier is invalid",
      );
    }
    const record = await this.memoryMutationFor(mutationId);
    if (record === undefined) {
      throw new AuthorityError("not_found", "mutation status is unavailable");
    }
    return {
      kind: "owner_memory_mutation_status",
      schema: "memori-owner-memory-mutation-status/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: record.mutationId,
      operation: record.operation,
      status: record.status,
      targetMemoryId: record.targetMemoryId,
      memoryId: record.memoryId,
      version: record.version,
      contentHash: record.contentHash,
      appliedAt: record.appliedAt,
      deleted: record.deleted,
    };
  }

  private beginDurableMutationLoad(): void {
    this.mutationReadinessError = undefined;
    this.mutationReadiness = this.refreshDurableMutations().catch(() => {
      this.mutationReadinessError = new AuthorityError(
        "mutation_unavailable",
        "durable mutation outcomes are unavailable",
      );
    });
  }

  private async refreshDurableMutations(): Promise<void> {
    const memory = (await mutationLog(this.root).readAll()).map(
      durableMemoryRow,
    );
    const assistants = (
      await jsonlLog<Record<string, unknown>>(
        this.root,
        "audit",
        "assistant-mutations.jsonl",
      ).readAll()
    ).map(durableAssistantRow);
    const merge = <T extends { mutationId: string }>(
      rows: T[],
      target: Map<string, T>,
    ): void => {
      for (const row of uniqueDurableMutationRows(rows))
        target.set(row.mutationId, row);
    };
    merge(memory, this.memoryMutations);
    merge(assistants, this.assistantMutations);
    this.trimMutationCaches();
  }

  private trimMutationCaches(): void {
    const trim = <T>(entries: Map<string, T>): void => {
      while (entries.size > 512) entries.delete(entries.keys().next().value!);
    };
    trim(this.memoryMutations);
    trim(this.assistantMutations);
  }

  private async awaitDurableMutations(): Promise<void> {
    await this.mutationReadiness;
    if (this.mutationReadinessError !== undefined)
      throw this.mutationReadinessError;
  }

  private async memoryMutationFor(
    id: string,
  ): Promise<DurableMutationRecord | undefined> {
    await this.awaitDurableMutations();
    const cached = this.memoryMutations.get(id);
    if (cached !== undefined) return cached;
    try {
      const rows = (await mutationLog(this.root).readAll()).map(
        durableMemoryRow,
      );
      return uniqueDurableMutationRows(rows).find(
        (row) => row.mutationId === id,
      );
    } catch {
      throw new AuthorityError(
        "mutation_unavailable",
        "durable mutation outcomes are unavailable",
      );
    }
  }

  private async assistantMutationFor(
    id: string,
  ): Promise<AssistantMutationRecord | undefined> {
    await this.awaitDurableMutations();
    const cached = this.assistantMutations.get(id);
    if (cached !== undefined) return cached;
    try {
      const rows = (
        await jsonlLog<Record<string, unknown>>(
          this.root,
          "audit",
          "assistant-mutations.jsonl",
        ).readAll()
      ).map(durableAssistantRow);
      return uniqueDurableMutationRows(rows).find(
        (row) => row.mutationId === id,
      );
    } catch {
      throw new AuthorityError(
        "mutation_unavailable",
        "durable mutation outcomes are unavailable",
      );
    }
  }

  private assistantMutationOutcome(
    record: AssistantMutationRecord,
  ): OwnerAssistantProfileMutationResult {
    return {
      kind: "owner_assistant_mutation",
      schema: "memori-owner-assistant-mutation/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: record.mutationId,
      assistantId: record.assistantId,
      operation: record.operation,
      status: record.status,
      ...(record.policyVersion === undefined
        ? {}
        : { policyVersion: record.policyVersion }),
      replay: true,
      appliedAt: record.appliedAt,
      ...(record.credentialRotated === undefined
        ? {}
        : { credentialRotated: record.credentialRotated }),
      ...(record.expiresAt === undefined
        ? {}
        : { expiresAt: record.expiresAt }),
    };
  }

  private async recordAssistantMutation(
    entry: AssistantMutationRecord,
  ): Promise<void> {
    if (this.assistantMutations.size >= 512) {
      for (const [id, rec] of this.assistantMutations.entries()) {
        if (rec.status !== "outcome_unknown" && rec.status !== "pending") {
          this.assistantMutations.delete(id);
          if (this.assistantMutations.size < 512) break;
        }
      }
    }
    this.assistantMutations.set(entry.mutationId, entry);
    try {
      if (this.failureHooks?.failAssistantMutationOutcomeAppend)
        throw new Error("simulated assistant mutation outcome append failure");
      await jsonlLog<Record<string, unknown>>(
        this.root,
        "audit",
        "assistant-mutations.jsonl",
      ).append(entry as unknown as Record<string, unknown>);
    } catch {
      // In-memory entry preserved if append fails
    }
  }

  private async recordDurableMutation(
    entry: DurableMutationRecord,
  ): Promise<void> {
    if (this.failureHooks?.failMutationOutcome) {
      throw new Error("simulated mutation outcome failure");
    }
    if (this.memoryMutations.size >= 512) {
      for (const [id, rec] of this.memoryMutations.entries()) {
        if (
          rec.status !== "outcome_unknown" &&
          rec.status !== "pending" &&
          rec.status !== "cleanup_pending"
        ) {
          this.memoryMutations.delete(id);
          if (this.memoryMutations.size < 512) break;
        }
      }
    }
    this.memoryMutations.set(entry.mutationId, entry);
    try {
      await mutationLog(this.root).append(
        entry as unknown as Record<string, unknown>,
      );
    } catch {
      // In-memory entry preserved if append fails
    }
  }

  /**
   * Strict, quarantine-free read of one canonical record leaf. Owner reads
   * never repair or rewrite canonical authority; a corrupt leaf closes the
   * read instead of being quarantined.
   */
  private strictMemoryRecord(memoryId: string): MemoryRecordV1 {
    const target = path.join(vaultPaths(this.root).memories, `${memoryId}.md`);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(target);
    } catch {
      throw new AuthorityError("not_found", "memory is unavailable");
    }
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new AuthorityError("not_found", "memory is unavailable");
    try {
      const recovered: unknown = JSON.parse(
        bodyOf(readBoundedRegularUtf8(target, MAX_MEMORY_RECORD_BYTES)),
      );
      validateMemoryRecord(recovered);
      verifyMemoryRecordHash(recovered);
      if (recovered.id !== memoryId || recovered.vaultId !== this.vaultId)
        throw new SchemaError("id", "record binding mismatch");
      return recovered;
    } catch {
      throw new AuthorityError(
        "memory_unavailable",
        "the canonical record could not be verified",
      );
    }
  }

  // ---- owner-only proposal decision lifecycle ----------------------------

  private static decisionStatus(
    decision: OwnerProposalDecisionKind,
  ): MemoryProposalV1["status"] {
    if (decision === "approve") return "approved";
    if (decision === "edit_and_approve") return "edited_and_approved";
    if (decision === "reject") return "rejected";
    return "merged";
  }

  private static statusImpliesDecision(
    status: MemoryProposalV1["status"],
  ): OwnerProposalDecisionKind | undefined {
    if (status === "approved") return "approve";
    if (status === "edited_and_approved") return "edit_and_approve";
    if (status === "rejected") return "reject";
    if (status === "merged") return "merge";
    return undefined;
  }

  /**
   * Strict, quarantine-free read of one durable target record for a decision.
   * Corrupt or hash-mismatched targets close the decision instead of mutating.
   */
  private strictProposalTarget(memoryId: string): MemoryRecordV1 {
    const target = path.join(vaultPaths(this.root).memories, `${memoryId}.md`);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(target);
    } catch {
      throw new AuthorityError(
        "proposal_target_unavailable",
        "the proposal target no longer exists",
      );
    }
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new AuthorityError(
        "proposal_target_unavailable",
        "the proposal target no longer exists",
      );
    try {
      const recovered: unknown = JSON.parse(
        bodyOf(readBoundedRegularUtf8(target, MAX_MEMORY_RECORD_BYTES)),
      );
      validateMemoryRecord(recovered);
      verifyMemoryRecordHash(recovered);
      if (recovered.id !== memoryId || recovered.vaultId !== this.vaultId)
        throw new SchemaError("id", "record binding mismatch");
      return recovered;
    } catch {
      throw new AuthorityError(
        "proposal_unavailable",
        "the proposal target could not be verified",
      );
    }
  }

  /** Normalize a proposal candidate scope into a record scope shape. */
  private scopeForRecord(scope: {
    kind: ScopeKind;
    id?: string;
    label?: string;
  }): MemoryRecordV1["scope"] {
    if (scope.kind === "global") return { kind: "global" };
    const id = scope.id ?? "";
    return scope.label === undefined
      ? { kind: scope.kind, id }
      : { kind: scope.kind, id, label: scope.label };
  }

  private titleForCandidate(
    candidate: OwnerProposalEdit | MemoryProposalV1["candidate"],
  ): string {
    const text = candidate.canonicalText;
    const explicit = candidate.title;
    if (explicit !== undefined && explicit.length > 0) return explicit;
    const firstLine = text.split("\n", 1)[0] ?? "";
    const derived = firstLine.trim().slice(0, 80);
    if (derived.length > 0) return derived;
    return text.slice(0, 80);
  }

  /**
   * Build a fresh durable record from a proposal candidate. The record
   * defaults to propose-only posture: verification is assistant_proposed,
   * sharing denies by default, and provenance cites the proposal source plus
   * the owner's approving decision.
   */
  private recordFromProposalCandidate(
    proposal: MemoryProposalV1,
    candidate: OwnerProposalEdit | MemoryProposalV1["candidate"],
    extraRelations: Partial<MemoryRecordV1["relations"]>,
  ): MemoryRecordV1 {
    const nowIso = this.clock();
    const provenance: MemoryRecordV1["provenance"] = [];
    if (proposal.source.assistantId !== "owner")
      provenance.push({
        sourceType: "assistant",
        observedAt: proposal.source.createdAt,
        assistantId: proposal.source.assistantId,
        ...(proposal.source.sessionId === undefined
          ? {}
          : { sessionId: proposal.source.sessionId }),
        ...(proposal.source.sourceHash === undefined
          ? {}
          : { sourceHash: proposal.source.sourceHash }),
      });
    provenance.push({ sourceType: "manual", observedAt: nowIso });
    const relations: MemoryRecordV1["relations"] = {
      supersedes: [],
      supersededBy: [],
      contradicts: [],
      duplicates: [],
      derivedFrom: [],
      related: [],
      ...extraRelations,
    };
    const record: MemoryRecordV1 = {
      schemaVersion: 1,
      id: newId("mem"),
      vaultId: this.vaultId,
      title: this.titleForCandidate(candidate),
      canonicalText: candidate.canonicalText,
      type: candidate.type ?? "reference",
      status: "active",
      scope:
        candidate.scope === undefined
          ? { kind: "global" }
          : this.scopeForRecord(candidate.scope),
      tags: candidate.tags ?? [],
      sensitivity: candidate.sensitivity ?? "private",
      sensitivityReasons: [...proposal.sensitivityFlags].slice(0, 256),
      importance: 0.5,
      confidence: proposal.confidence,
      verification: "assistant_proposed",
      provenance: provenance.slice(-256),
      validity: { lastReviewedAt: nowIso },
      sharing: {
        defaultDecision: "deny",
        allowedAssistantIds: [],
        deniedAssistantIds: [],
        allowedPurposes: [],
        deniedPurposes: [],
        allowedProjectIds: [],
      },
      relations,
      contentHash: "0".repeat(64),
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "assistant_proposal",
    };
    validateMemoryRecord(record);
    return record;
  }

  /** Overlay a proposal candidate onto a verified existing target record. */
  private overlayCandidate(
    target: MemoryRecordV1,
    candidate: OwnerProposalEdit | MemoryProposalV1["candidate"],
    extra: {
      status?: MemoryRecordV1["status"];
      lastReviewedAt?: boolean;
      keepTargetContent?: boolean;
      relationPatch?: (
        relations: MemoryRecordV1["relations"],
      ) => MemoryRecordV1["relations"];
    },
  ): MemoryRecordV1 {
    const nowIso = this.clock();
    const provenance = [
      ...target.provenance,
      { sourceType: "manual" as const, observedAt: nowIso },
    ].slice(-256);
    let relations: MemoryRecordV1["relations"] = {
      supersedes: [...target.relations.supersedes],
      supersededBy: [...target.relations.supersededBy],
      contradicts: [...target.relations.contradicts],
      duplicates: [...target.relations.duplicates],
      derivedFrom: [...target.relations.derivedFrom],
      related: [...target.relations.related],
    };
    if (extra.relationPatch !== undefined)
      relations = extra.relationPatch(relations);
    const next: MemoryRecordV1 = {
      ...target,
      title: extra.keepTargetContent
        ? target.title
        : candidate.title !== undefined && candidate.title.length > 0
          ? candidate.title
          : target.title,
      canonicalText: extra.keepTargetContent
        ? target.canonicalText
        : candidate.canonicalText,
      ...(candidate.type === undefined ? {} : { type: candidate.type }),
      ...(candidate.scope === undefined
        ? {}
        : { scope: this.scopeForRecord(candidate.scope) }),
      ...(candidate.tags === undefined ? {} : { tags: candidate.tags }),
      ...(candidate.sensitivity === undefined
        ? {}
        : { sensitivity: candidate.sensitivity }),
      ...(extra.status === undefined ? {} : { status: extra.status }),
      provenance,
      relations,
      validity: {
        ...target.validity,
        ...(extra.lastReviewedAt ? { lastReviewedAt: nowIso } : {}),
      },
      contentHash: "0".repeat(64),
      updatedAt: nowIso,
    };
    validateMemoryRecord(next);
    return next;
  }

  private appliedFromEvent(
    row: Record<string, unknown> | undefined,
  ): OwnerProposalDecisionApplied {
    const applied: OwnerProposalDecisionApplied = { duplicateIds: [] };
    if (row === undefined) return applied;
    if (
      typeof row.memoryId === "string" &&
      row.memoryId.length > 0 &&
      row.memoryId.length <= 128
    )
      applied.memoryId = row.memoryId;
    if (
      typeof row.version === "number" &&
      Number.isSafeInteger(row.version) &&
      row.version >= 1
    )
      applied.version = row.version;
    if (
      typeof row.contentHash === "string" &&
      /^[0-9a-f]{64}$/.test(row.contentHash)
    )
      applied.contentHash = row.contentHash;
    if (typeof row.deleted === "boolean") applied.deleted = row.deleted;
    if (Array.isArray(row.duplicateIds))
      applied.duplicateIds = row.duplicateIds.filter(
        (id): id is string =>
          typeof id === "string" && id.length > 0 && id.length <= 128,
      );
    return applied;
  }

  /**
   * The owner-only proposal decision transaction. Exactly one pending
   * proposal is decided; any canonical effect is applied before the decided
   * proposal is persisted, so a failed application leaves the proposal
   * pending. An identical re-decision replays idempotently; a different
   * re-decision is refused with proposal_already_decided.
   */
  async ownerDecideProposal(
    caller: Caller,
    req: OwnerProposalDecisionRequest,
  ): Promise<OwnerProposalDecisionResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() =>
      this.performOwnerDecideProposal(req),
    );
  }

  private async performOwnerDecideProposal(
    req: OwnerProposalDecisionRequest,
  ): Promise<OwnerProposalDecisionResult> {
    if (
      !isSafeMemoryId(req.proposalId) ||
      typeof req.decision !== "string" ||
      !["approve", "edit_and_approve", "reject", "merge"].includes(req.decision)
    )
      throw new AuthorityError("invalid_request", "decision is invalid");
    const decisionNote =
      req.decisionNote === undefined
        ? undefined
        : boundedDecisionNote(req.decisionNote);
    if (decisionNote === null)
      throw new AuthorityError("invalid_request", "decision is invalid");
    if (
      (req.decision === "edit_and_approve") !==
      (req.editedCandidate !== undefined)
    )
      throw new AuthorityError("invalid_request", "decision is invalid");

    const proposals = this.loadOwnerProposalsStrict();
    const proposal = proposals.find(
      (candidate) => candidate.id === req.proposalId,
    );
    if (proposal === undefined)
      throw new AuthorityError("not_found", "proposal is unavailable");

    if (proposal.status !== "pending") {
      const implied = Authority.statusImpliesDecision(proposal.status);
      if (implied === req.decision) {
        const rows: Record<string, unknown>[] = await eventLog(
          this.root,
        ).readAll();
        let recorded: Record<string, unknown> | undefined;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          const row: Record<string, unknown> | undefined = rows[index];
          if (row === undefined) continue;
          if (
            row.event === "proposal_decision" &&
            row.proposalId === proposal.id &&
            row.decision === req.decision
          ) {
            recorded = row;
            break;
          }
        }
        return {
          kind: "owner_proposal_decision",
          schema: "memori-owner-proposal-decision/1",
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          proposalId: proposal.id,
          operation: proposal.operation,
          proposalStatus: proposal.status,
          decision: req.decision,
          decidedAt:
            proposal.decidedAt === undefined
              ? this.clock()
              : proposal.decidedAt,
          replay: true,
          applied: this.appliedFromEvent(recorded),
        };
      }
      throw new AuthorityError(
        "proposal_already_decided",
        "the proposal already carries a different recorded decision",
      );
    }

    if (req.decision === "merge") {
      if (proposal.operation !== "create" && proposal.operation !== "update")
        throw new AuthorityError(
          "invalid_request",
          "merge decisions require a create or update proposal",
        );
      if (proposal.duplicateCandidateIds.length === 0)
        throw new AuthorityError(
          "invalid_request",
          "merge decisions require at least one duplicate candidate",
        );
      if (proposal.duplicateCandidateIds.length > MAX_PROPOSAL_MERGE_DUPLICATES)
        throw new AuthorityError(
          "invalid_request",
          "merge decisions support at most " +
            String(MAX_PROPOSAL_MERGE_DUPLICATES) +
            " duplicate candidates",
        );
    }

    const candidate: OwnerProposalEdit | MemoryProposalV1["candidate"] =
      req.editedCandidate ?? proposal.candidate;
    if (req.editedCandidate !== undefined) {
      const probe: MemoryProposalV1 = {
        ...proposal,
        candidate: req.editedCandidate,
      };
      try {
        validateMemoryProposal(probe);
      } catch {
        throw new AuthorityError(
          "invalid_request",
          "edited candidate is invalid",
        );
      }
    }

    const nowIso = this.clock();
    const applied: OwnerProposalDecisionApplied = { duplicateIds: [] };
    let originalCanonicalHash: string | undefined;
    if (
      req.decision === "edit_and_approve" &&
      proposal.candidate.canonicalText !== req.editedCandidate?.canonicalText
    )
      originalCanonicalHash = sha256(proposal.candidate.canonicalText);

    const targetId = proposal.targetMemoryId;
    if (req.decision !== "reject") {
      if (proposal.operation === "create") {
        const record = this.recordFromProposalCandidate(
          proposal,
          candidate,
          req.decision === "merge"
            ? { duplicates: [...proposal.duplicateCandidateIds] }
            : {},
        );
        const written = await this.performCreateDurableRecord(record);
        applied.memoryId = written.id;
        applied.version = written.version;
        applied.contentHash = written.contentHash;
        if (req.decision === "merge") {
          const duplicateIds: string[] = [];
          for (const duplicateId of proposal.duplicateCandidateIds) {
            const duplicateTarget = this.strictProposalTarget(duplicateId);
            // A merge link keeps the duplicate's own content; only the
            // symmetric duplicate relation moves.
            const linked = this.overlayCandidate(
              duplicateTarget,
              duplicateTarget,
              {
                keepTargetContent: true,
                relationPatch: (relations) => ({
                  ...relations,
                  duplicates: Array.from(
                    new Set([...relations.duplicates, written.id]),
                  ),
                }),
              },
            );
            const writtenDuplicate =
              await this.performCreateDurableRecord(linked);
            if (writtenDuplicate.version > duplicateTarget.version)
              duplicateIds.push(duplicateId);
          }
          applied.duplicateIds = duplicateIds;
        }
      } else {
        if (targetId === undefined)
          throw new AuthorityError(
            "proposal_target_unavailable",
            "the proposal target no longer exists",
          );
        const tombstones = await this.strictTombstones();
        this.assertRecordNotTombstoned(targetId, tombstones);
        const target = this.strictProposalTarget(targetId);
        if (proposal.operation === "update") {
          const updated = this.overlayCandidate(target, candidate, {
            lastReviewedAt: true,
            ...(req.decision === "merge"
              ? {
                  relationPatch: (relations) => ({
                    ...relations,
                    duplicates: Array.from(
                      new Set([
                        ...relations.duplicates,
                        ...proposal.duplicateCandidateIds,
                      ]),
                    ),
                  }),
                }
              : {}),
          });
          const written = await this.performCreateDurableRecord(updated);
          applied.memoryId = written.id;
          applied.version = written.version;
          applied.contentHash = written.contentHash;
          if (req.decision === "merge") {
            const duplicateIds: string[] = [];
            for (const duplicateId of proposal.duplicateCandidateIds) {
              if (duplicateId === targetId) continue;
              const duplicateTarget = this.strictProposalTarget(duplicateId);
              const linked = this.overlayCandidate(
                duplicateTarget,
                duplicateTarget,
                {
                  keepTargetContent: true,
                  relationPatch: (relations) => ({
                    ...relations,
                    duplicates: Array.from(
                      new Set([...relations.duplicates, targetId]),
                    ),
                  }),
                },
              );
              const writtenDuplicate =
                await this.performCreateDurableRecord(linked);
              if (writtenDuplicate.version > duplicateTarget.version)
                duplicateIds.push(duplicateId);
            }
            applied.duplicateIds = duplicateIds;
          }
        } else if (proposal.operation === "supersede") {
          const replacement = this.recordFromProposalCandidate(
            proposal,
            candidate,
            {
              supersedes: [targetId],
            },
          );
          const writtenReplacement =
            await this.performCreateDurableRecord(replacement);
          const supersededTarget = this.overlayCandidate(target, target, {
            keepTargetContent: true,
            status: "superseded",
            lastReviewedAt: true,
            relationPatch: (relations) => ({
              ...relations,
              supersededBy: Array.from(
                new Set([...relations.supersededBy, writtenReplacement.id]),
              ),
            }),
          });
          await this.performCreateDurableRecord(supersededTarget);
          applied.memoryId = writtenReplacement.id;
          applied.version = writtenReplacement.version;
          applied.contentHash = writtenReplacement.contentHash;
        } else if (proposal.operation === "expire") {
          const expired = this.overlayCandidate(target, target, {
            keepTargetContent: true,
            status: "expired",
            lastReviewedAt: true,
          });
          const written = await this.performCreateDurableRecord(expired);
          applied.memoryId = written.id;
          applied.version = written.version;
          applied.contentHash = written.contentHash;
        } else {
          // delete_request: reuse the accepted deletion service unchanged.
          const reason =
            `owner-approved deletion proposal ${proposal.id}: ${proposal.rationale}`.slice(
              0,
              2000,
            );
          await this.performDeleteMemory(targetId, reason);
          applied.memoryId = targetId;
          applied.deleted = true;
        }
      }
    }

    const decided: MemoryProposalV1 = {
      ...proposal,
      ...(req.editedCandidate === undefined
        ? {}
        : { candidate: req.editedCandidate }),
      status: Authority.decisionStatus(req.decision),
      decidedAt: nowIso,
      ...(decisionNote === undefined ? {} : { decisionNote }),
    };
    try {
      validateMemoryProposal(decided);
    } catch {
      throw new AuthorityError(
        "proposal_unavailable",
        "the decided proposal could not be validated",
      );
    }
    await atomicWrite(
      path.join(vaultPaths(this.root).proposals, `${proposal.id}.json`),
      JSON.stringify(decided, null, 2),
    );

    try {
      await eventLog(this.root).append({
        event: "proposal_decision",
        at: nowIso,
        proposalId: proposal.id,
        decision: req.decision,
        operation: proposal.operation,
        status: decided.status,
        ...(applied.memoryId === undefined
          ? {}
          : { memoryId: applied.memoryId }),
        ...(applied.version === undefined ? {} : { version: applied.version }),
        ...(applied.contentHash === undefined
          ? {}
          : { contentHash: applied.contentHash }),
        ...(applied.deleted === undefined ? {} : { deleted: applied.deleted }),
        ...(applied.duplicateIds.length === 0
          ? {}
          : { duplicateIds: applied.duplicateIds }),
        ...(originalCanonicalHash === undefined
          ? {}
          : { originalCanonicalHash }),
        decisionNotePresent: decisionNote !== undefined,
      });
    } catch {
      // The persisted decided proposal remains the authoritative record.
    }

    return {
      kind: "owner_proposal_decision",
      schema: "memori-owner-proposal-decision/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      proposalId: proposal.id,
      operation: proposal.operation,
      proposalStatus: decided.status,
      decision: req.decision,
      decidedAt: nowIso,
      replay: false,
      applied,
    };
  }

  // ---- owner-only durable writes ----------------------------------------

  async createDurableRecord(
    rec: MemoryRecordV1,
  ): Promise<{ id: string; version: number; contentHash: string }> {
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() =>
      this.performCreateDurableRecord(rec),
    );
  }

  private async performCreateDurableRecord(
    rec: MemoryRecordV1,
  ): Promise<{ id: string; version: number; contentHash: string }> {
    try {
      validateMemoryRecord(rec);
      if (rec.vaultId !== this.vaultId)
        throw new SchemaError("vaultId", "does not match the opened vault");
    } catch {
      throw new AuthorityError("invalid_request", "record is invalid");
    }
    this.assertRecordNotTombstoned(rec.id, await this.strictTombstones());
    const dirs = vaultPaths(this.root);
    const target = path.join(dirs.memories, `${rec.id}.md`);
    let prior: MemoryRecordV1 | null = null;
    if (fs.existsSync(target)) {
      try {
        const recovered: unknown = JSON.parse(
          bodyOf(readBoundedRegularUtf8(target, MAX_MEMORY_RECORD_BYTES)),
        );
        validateMemoryRecord(recovered);
        verifyMemoryRecordHash(recovered);
        if (recovered.id !== rec.id || recovered.vaultId !== this.vaultId)
          throw new SchemaError("id", "record binding mismatch");
        prior = recovered;
      } catch {
        this.quarantineRecordCandidate(target);
        throw new AuthorityError("invalid_request", "record is invalid");
      }
    }
    if (prior !== null) {
      assertSensitivityNotLowered(prior.sensitivity, rec.sensitivity);
      rec.version = prior.version + 1;
    }
    rec.contentHash = contentHashOf(rec);
    let rendered: string;
    try {
      validateMemoryRecord(rec);
      verifyMemoryRecordHash(rec);
      rendered = renderCanonicalRecordMarkdown(rec);
      if (Buffer.byteLength(rendered, "utf8") > MAX_MEMORY_RECORD_BYTES)
        throw new SchemaError("record", "rendered record exceeds byte limit");
    } catch {
      throw new AuthorityError("invalid_request", "record is invalid");
    }
    if (prior !== null) {
      const hist = path.join(
        dirs.historyMemories,
        `${rec.id}.v${prior.version}.json`,
      );
      await atomicWrite(hist, JSON.stringify(prior, null, 2));
    }
    await atomicWrite(target, rendered);
    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    await this.persistManifest();
    await eventLog(this.root).append({
      event: "durable_upsert",
      at: this.clock(),
      memoryId: rec.id,
      version: rec.version,
      contentHash: rec.contentHash,
    });
    return {
      id: rec.id,
      version: rec.version,
      contentHash: rec.contentHash,
    };
  }

  async deleteMemory(
    memoryId: string,
    reason: string,
  ): Promise<DeleteMemoryResult> {
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() =>
      this.performDeleteMemory(memoryId, reason),
    );
  }

  private async performDeleteMemory(
    memoryId: string,
    reason: string,
  ): Promise<DeleteMemoryResult> {
    if (
      !isSafeMemoryId(memoryId) ||
      typeof reason !== "string" ||
      reason.length === 0 ||
      reason.includes("\0") ||
      hasUnpairedSurrogate(reason) ||
      Buffer.byteLength(reason, "utf8") > 8000
    )
      throw new AuthorityError("invalid_request", "deletion is invalid");

    const log = tombstoneLog(this.root);
    const persistedTombstones = (await log.readAll()).slice();
    const prior = persistedTombstones.find(
      (tombstone) =>
        tombstone.kind === "memory" && tombstone.targetId === memoryId,
    );
    let created: Tombstone | undefined;
    if (prior === undefined) {
      created = await this.appendTombstone(
        memoryId,
        reason,
        this.canonicalHashForDeletion(memoryId),
      );
    }
    const completeTombstones =
      created === undefined
        ? persistedTombstones
        : [...persistedTombstones, created];

    let removedCanonical = false;
    let indexPurged = false;
    let cleanupPending = true;
    try {
      const cleanup = await deleteMemory(
        this.root,
        memoryId,
        completeTombstones,
      );
      removedCanonical = cleanup.removedCanonical;
      cleanupPending = cleanup.cleanupPending;
    } catch {
      cleanupPending = true;
    }

    try {
      const persistedManifest = readVault(this.root);
      if (persistedManifest === null)
        throw new Error("vault manifest unavailable");
      const nextManifest: VaultManifest = {
        ...persistedManifest,
        indexRevision: persistedManifest.indexRevision + 1,
        updatedAt: this.clock(),
      };
      await atomicWrite(
        path.join(this.root, "manifest.json"),
        JSON.stringify(nextManifest, null, 2),
      );
      this.manifest = nextManifest;
      const projectionState = await this.strictIndexProjectionState();
      rebuildFtsIndex(this.ftsProjectionInput(projectionState));
      indexPurged = true;
    } catch {
      cleanupPending = true;
      indexPurged = false;
    }

    const result: DeleteMemoryResult = {
      tombstoned: created !== undefined,
      alreadyTombstoned: prior !== undefined,
      removedCanonical,
      indexPurged,
      cleanupPending,
    };
    try {
      await eventLog(this.root).append({
        event: "delete_memory",
        at: this.clock(),
        memoryId,
        ...result,
      });
    } catch {
      // The durable tombstone remains the authoritative deletion audit row.
    }
    return result;
  }

  // ---- owner-only portable file seam -------------------------------------

  async previewPortableExport(
    caller: Caller,
    input: PortableExportInput,
    expectedDirectory?: { dev: number; ino: number },
  ): Promise<PortablePlan> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    const request = validatePortableExportInput(input);
    return this.serializeMemoryMutation(async () => {
      const prepared = await preparePortableExport({
        root: this.root,
        directory: request.directory,
        filename: request.filename,
        preparedAt: this.clock(),
        ...(expectedDirectory === undefined ? {} : { expectedDirectory }),
        ...(request.ext === undefined ? {} : { ext: request.ext }),
      });
      return this.cachePortablePlan(prepared);
    });
  }

  async commitPortableExport(
    caller: Caller,
    approval: PortableCommitInput,
    expectedDirectory?: { dev: number; ino: number },
  ): Promise<PortableExportResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    const request = validatePortableCommitInput(approval);
    return this.serializeMemoryMutation(async () => {
      const prepared = this.preparedPortablePlan("export", request.planHash);
      assertPortableApproval(prepared.authority, {
        planHash: request.planHash,
        sourceHash: request.sourceHash,
        destinationHash: request.destinationHash,
        secretReviewApproved: request.secretReviewApproved,
      });
      const current = preparePortableExport({
        root: this.root,
        directory: request.directory,
        filename: request.filename,
        preparedAt: prepared.authority.preparedAt,
        ...(expectedDirectory === undefined ? {} : { expectedDirectory }),
        ...(prepared.exportExt === undefined
          ? {}
          : { ext: prepared.exportExt }),
      });
      verifyPreparedEquivalent(prepared, current);
      if (expectedDirectory !== undefined)
        recordPortableExportAttempt(this.root, current);
      const result = commitPortableExportFile(current);
      this.deletePortablePlan(prepared.authority.planHash);
      const proof = Object.freeze({
        filename: current.filename,
        locationHash: current.plan.locationHash,
        outputHash: result.outputHash,
        planHash: current.plan.planHash,
      });
      await this.enqueueOperationalObservation(() => {
        const operationId = portableExportActivityId(proof);
        return {
          event: "owner_operational_transition",
          transitionId: this.operationalTransitionId(
            "portable_export",
            operationId,
            "published",
          ),
          operationKind: "portable_export",
          operationId,
          state: "published",
          at: this.clock(),
          planHash: proof.planHash,
          outputHash: proof.outputHash,
        };
      });
      return result;
    });
  }

  async previewPortableImport(
    caller: Caller,
    input: PortableFileInput,
    expectedDirectory?: { dev: number; ino: number },
  ): Promise<PortablePlan> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    const request = validatePortableFileInput(input);
    return this.serializeMemoryMutation(async () => {
      const prepared = await preparePortableImport({
        root: this.root,
        directory: request.directory,
        filename: request.filename,
        preparedAt: this.clock(),
        ...(expectedDirectory === undefined ? {} : { expectedDirectory }),
      });
      return this.cachePortablePlan(prepared);
    });
  }

  async commitPortableImport(
    caller: Caller,
    approval: PortableCommitInput,
    expectedDirectory?: { dev: number; ino: number },
  ): Promise<PortableImportResult> {
    this.assertOwner(caller);
    const request = validatePortableCommitInput(approval);
    this.assertPortableAvailable();
    if (this.portableCleanupPending)
      throw new AuthorityError(
        "recovery_pending",
        "portable import cleanup is pending",
      );
    this.acquirePortableBarrier("import");
    await this.waitForPortableReads();
    return this.serializeMemoryMutation(async () => {
      let admitted = false;
      try {
        const issued = this.preparedPortablePlan("import", request.planHash);
        assertPortableApproval(issued.authority, {
          planHash: request.planHash,
          sourceHash: request.sourceHash,
          destinationHash: request.destinationHash,
          secretReviewApproved: request.secretReviewApproved,
        });
        const current = preparePortableImport({
          root: this.root,
          directory: request.directory,
          filename: request.filename,
          preparedAt: issued.authority.preparedAt,
          ...(expectedDirectory === undefined ? {} : { expectedDirectory }),
        });
        verifyPreparedEquivalent(issued, current);
        admitted = true;
        const result = commitPreparedPortableImport({
          root: this.root,
          prepared: current,
          admittedAt: this.clock(),
        });
        this.deletePortablePlan(issued.authority.planHash);
        this.manifest = readVault(this.root) ?? this.manifest;
        this.portableRecoveryPending = false;
        this.portableCleanupPending = result.cleanupPending;
        this.releasePortableBarrier("import", true);
        const proof = Object.freeze({
          transactionId: result.transactionId,
          planHash: current.plan.planHash,
          state: result.cleanupPending ? "cleanup_pending" : "committed",
        });
        await this.enqueueOperationalObservation(() =>
          this.portableImportTransition(
            proof.transactionId,
            proof.planHash,
            proof.state,
          ),
        );
        return result;
      } catch (error) {
        if (
          error instanceof PortableTransactionError &&
          error.code === "recovery_pending"
        ) {
          this.portableRecoveryPending = true;
          this.portableBarrierOwner = undefined;
          this.portableAdmissionClosed = true;
          throw new AuthorityError(
            "recovery_pending",
            "portable import recovery is pending",
          );
        }
        if (
          error instanceof PortableTransactionError &&
          error.code === "cleanup_pending"
        )
          this.portableCleanupPending = true;
        if (!admitted || !this.portableRecoveryPending) {
          if (this.portableBarrierOwner === "import")
            this.releasePortableBarrier("import", true);
        }
        throw error;
      }
    });
  }

  // ---- owner-only admin ---------------------------------------------------

  /** HTTP layer calls this *before* dispatch for an admin action. */
  assertOwner(caller: Caller): void {
    if (caller.role !== "owner")
      throw new AuthorityError(
        "owner_required",
        "this admin action requires the owner credential",
      );
  }

  backupStatus(caller: Caller, filename: string): BackupStatusResult {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    try {
      const publication = inspectLocalBackup(this.root, filename);
      return publication === undefined
        ? { status: "unknown" }
        : { status: "published", publication };
    } catch (error) {
      if (error instanceof BackupStorageError)
        throw new AuthorityError(
          error.code === "invalid_path" ? "invalid_request" : "backup_failed",
          "local backup status is unavailable",
        );
      throw error;
    }
  }

  async previewIsolatedRestore(
    caller: Caller,
    input: IsolatedRestorePreviewInput,
    expectedDirectory: RestoreParentCapability,
  ): Promise<IsolatedRestorePlanSummary> {
    this.assertOwner(caller);
    return this.withAuthorityBarrier("restore", () => {
      try {
        if (
          input.destinationParent !== expectedDirectory.path ||
          input.destinationName.length === 0 ||
          input.backupFilename.length === 0
        )
          throw new AuthorityError(
            "invalid_request",
            "isolated restore request is invalid",
          );
        const source = bindRestoreDirectory(vaultPaths(this.root).backups);
        const prepared = prepareIsolatedRestore({
          backupDirectory: source.path,
          backupFilename: input.backupFilename,
          destinationParent: expectedDirectory.path,
          destinationName: input.destinationName,
          expectedVaultId: this.manifest.vaultId,
          expectedBackupDirectory: { dev: source.dev, ino: source.ino },
          expectedDestinationParent: restoreIdentity(expectedDirectory),
        });
        recordPreparedIsolatedRestore(this.root, prepared);
        return restorePlanSummary(prepared);
      } catch (error) {
        if (error instanceof AuthorityError) throw error;
        if (error instanceof BackupRestoreError) {
          if (
            error.code === "target_exists" ||
            error.code === "storage_changed" ||
            error.code === "stale_plan"
          )
            throw new AuthorityError(
              "conflict",
              "isolated restore request conflicts with storage",
            );
          if (error.code === "plan_limit")
            throw new AuthorityError(
              "backup_failed",
              "isolated restore plan capacity is unavailable",
            );
          throw new AuthorityError(
            error.code === "invalid_path" ||
              error.code === "invalid_identity" ||
              error.code === "invalid_plan"
              ? "invalid_request"
              : "backup_failed",
            "isolated restore preview failed",
          );
        }
        throw error;
      }
    });
  }

  async commitIsolatedRestore(
    caller: Caller,
    input: IsolatedRestoreCommitInput,
    expectedDirectory: RestoreParentCapability,
  ): Promise<IsolatedRestoreOutcomeResult> {
    this.assertOwner(caller);
    return this.withAuthorityBarrier("restore", async () => {
      let prepared: PreparedIsolatedRestoreV1 | undefined;
      try {
        if (
          input.plaintextReviewApproved !== true ||
          input.destinationParent !== expectedDirectory.path
        )
          throw new AuthorityError(
            "invalid_request",
            "isolated restore approval is invalid",
          );
        prepared = loadPreparedIsolatedRestore(
          this.root,
          input.destinationName,
          input.planHash,
          input.backupHash,
        );
        if (
          prepared === undefined ||
          prepared.backupFilename !== input.backupFilename ||
          prepared.destinationHash !== input.destinationHash ||
          prepared.destinationParent.dev !== expectedDirectory.dev.toString() ||
          prepared.destinationParent.ino !== expectedDirectory.ino.toString()
        )
          throw new AuthorityError(
            "conflict",
            "isolated restore plan is stale",
          );
        commitPreparedIsolatedRestore({
          backupDirectory: vaultPaths(this.root).backups,
          destinationParent: expectedDirectory.path,
          prepared,
          expectedBackupDirectory: prepared.sourceDirectory,
          expectedDestinationParent: restoreIdentity(expectedDirectory),
        });
        const proof = Object.freeze({ ...prepared });
        await this.enqueueOperationalObservation(() =>
          this.isolatedRestoreTransition(proof, "complete"),
        );
        return publicRestoreOutcome(prepared, "complete");
      } catch (error) {
        if (error instanceof AuthorityError) throw error;
        if (error instanceof BackupRestoreError && prepared !== undefined) {
          const status = inspectIsolatedRestoreStatus({
            destinationParent: expectedDirectory.path,
            prepared,
            expectedDestinationParent: restoreIdentity(expectedDirectory),
          });
          if (
            status.status === "complete" ||
            status.status === "cleanup_pending"
          ) {
            const observationState = status.status as
              "complete" | "cleanup_pending";
            const proof = Object.freeze({ ...prepared });
            await this.enqueueOperationalObservation(() =>
              this.isolatedRestoreTransition(proof, observationState),
            );
            return publicRestoreOutcome(prepared, status.status);
          }
          if (status.status === "pending")
            return publicRestoreOutcome(prepared, status.status);
          if (
            error.code === "target_exists" ||
            error.code === "storage_changed" ||
            error.code === "stale_plan"
          )
            throw new AuthorityError(
              "conflict",
              "isolated restore plan is stale",
            );
          throw new AuthorityError(
            error.code === "invalid_path" || error.code === "invalid_plan"
              ? "invalid_request"
              : "backup_failed",
            "isolated restore commit failed",
          );
        }
        throw error;
      }
    });
  }

  async recoverIsolatedRestoreDestination(
    caller: Caller,
    input: IsolatedRestoreOutcomeInput,
    expectedDirectory: RestoreParentCapability,
  ): Promise<IsolatedRestoreOutcomeResult> {
    this.assertOwner(caller);
    return this.withAuthorityBarrier("restore", async () => {
      let prepared: PreparedIsolatedRestoreV1 | undefined;
      try {
        if (input.destinationParent !== expectedDirectory.path)
          throw new AuthorityError(
            "invalid_request",
            "isolated restore request is invalid",
          );
        prepared = loadPreparedIsolatedRestore(
          this.root,
          input.destinationName,
          input.planHash,
          input.backupHash,
        );
        if (prepared === undefined) return { status: "unknown" };
        const recovery = recoverIsolatedRestore({
          destinationParent: expectedDirectory.path,
          destinationName: prepared.destinationName,
          expectedVaultId: prepared.vaultId,
          expectedDestinationParent: restoreIdentity(expectedDirectory),
          prepared,
        });
        const status = inspectIsolatedRestoreStatus({
          destinationParent: expectedDirectory.path,
          prepared,
          expectedDestinationParent: restoreIdentity(expectedDirectory),
        });
        if (
          recovery.status !== "not_pending" &&
          (status.status === "complete" || status.status === "cleanup_pending")
        ) {
          const observationState = status.status as
            "complete" | "cleanup_pending";
          const proof = Object.freeze({ ...prepared });
          await this.enqueueOperationalObservation(() =>
            this.isolatedRestoreTransition(proof, observationState),
          );
        }
        return publicRestoreOutcome(prepared, status.status);
      } catch (error) {
        if (error instanceof AuthorityError) throw error;
        if (error instanceof BackupRestoreError && prepared !== undefined) {
          const status = inspectIsolatedRestoreStatus({
            destinationParent: expectedDirectory.path,
            prepared,
            expectedDestinationParent: restoreIdentity(expectedDirectory),
          });
          return publicRestoreOutcome(prepared, status.status);
        }
        if (error instanceof BackupRestoreError)
          throw new AuthorityError(
            error.code === "invalid_path" || error.code === "invalid_plan"
              ? "invalid_request"
              : "backup_failed",
            "isolated restore recovery failed",
          );
        throw error;
      }
    });
  }

  isolatedRestoreStatus(
    caller: Caller,
    input: IsolatedRestoreOutcomeInput,
    expectedDirectory: RestoreParentCapability,
  ): IsolatedRestoreOutcomeResult {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    try {
      if (input.destinationParent !== expectedDirectory.path)
        throw new AuthorityError(
          "invalid_request",
          "isolated restore request is invalid",
        );
      const prepared = loadPreparedIsolatedRestore(
        this.root,
        input.destinationName,
        input.planHash,
        input.backupHash,
      );
      if (prepared === undefined) return { status: "unknown" };
      const status = inspectIsolatedRestoreStatus({
        destinationParent: expectedDirectory.path,
        prepared,
        expectedDestinationParent: restoreIdentity(expectedDirectory),
      });
      return publicRestoreOutcome(prepared, status.status);
    } catch (error) {
      if (error instanceof AuthorityError) throw error;
      if (error instanceof BackupRestoreError)
        throw new AuthorityError(
          error.code === "invalid_path" || error.code === "invalid_plan"
            ? "invalid_request"
            : "backup_failed",
          "isolated restore status failed",
        );
      throw error;
    }
  }

  /**
   * Create one immutable local backup behind the same admission and mutation
   * barrier used for authority-wide recovery. No HTTP, CLI, or MCP surface is
   * implied by this foundation method.
   */
  async createBackup(
    caller: Caller,
    filename: string,
  ): Promise<BackupPublicationV1> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    this.acquirePortableBarrier("backup");
    try {
      await this.waitForPortableReads();
      return await this.serializeMemoryMutation(async () => {
        try {
          const result = createLocalBackup(this.root, filename);
          const proof = Object.freeze({ ...result });
          await this.enqueueOperationalObservation(() => {
            const operationId = backupArtifactActivityId({
              filename: proof.filename,
              fileHash: proof.fileHash,
            });
            return {
              event: "owner_operational_transition",
              transitionId: this.operationalTransitionId(
                "backup_artifact",
                operationId,
                "published",
              ),
              operationKind: "backup_artifact",
              operationId,
              state: "published",
              at: this.clock(),
              artifactId: operationId,
              fileHash: proof.fileHash,
              sourceRevision: proof.sourceRevision,
              byteLength: proof.byteLength,
            };
          });
          return result;
        } catch (error) {
          if (error instanceof BackupStorageError)
            throw new AuthorityError(
              "backup_failed",
              "local backup could not be created",
            );
          throw error;
        }
      });
    } finally {
      if (this.portableBarrierOwner === "backup")
        this.releasePortableBarrier("backup", true);
    }
  }

  async createPolicy(input: {
    assistantId: string;
    displayName: string;
    sensitivityCeiling: Sensitivity;
    allowedScopes?: Array<{ kind: ScopeKind; id?: string }>;
    allowedMemoryTypes?: MemoryType[];
    allowedPurposes?: string[];
    defaultProjectId?: string;
    tokenBudget?: number;
    maxItems?: number;
    requirePreview?: boolean;
    enabled?: boolean;
  }): Promise<{ assistantId: string; tokenPath: string; token: string }> {
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() => this.performCreatePolicy(input));
  }

  private async performCreatePolicy(input: {
    assistantId: string;
    displayName: string;
    sensitivityCeiling: Sensitivity;
    allowedScopes?: Array<{ kind: ScopeKind; id?: string }>;
    allowedMemoryTypes?: MemoryType[];
    allowedPurposes?: string[];
    defaultProjectId?: string;
    tokenBudget?: number;
    maxItems?: number;
    requirePreview?: boolean;
    enabled?: boolean;
  }): Promise<{ assistantId: string; tokenPath: string; token: string }> {
    const nowIso = this.clock();
    const policy: AssistantPolicyV1 = {
      schemaVersion: 1,
      policyId: `pol_${input.assistantId}`,
      version: 1,
      assistantId: input.assistantId,
      displayName: input.displayName,
      enabled: input.enabled ?? true,
      defaultDecision: "deny",
      allowedScopes: input.allowedScopes ?? [{ kind: "global" }],
      deniedScopes: [],
      allowedMemoryTypes: input.allowedMemoryTypes ?? [
        "preference",
        "project",
        "decision",
        "boundary",
        "correction",
        "procedure",
        "reference",
        "commitment",
        "relationship",
        "temporary",
        "handoff",
        "identity",
      ],
      deniedMemoryTypes: [],
      sensitivityCeiling: input.sensitivityCeiling,
      allowedPurposes: input.allowedPurposes ?? [
        "review",
        "drafting",
        "coding",
      ],
      deniedPurposes: [],
      maxItems: input.maxItems ?? 20,
      tokenBudget: input.tokenBudget ?? 2000,
      requirePreview: input.requirePreview ?? false,
      writeMode: "propose-only",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (input.defaultProjectId !== undefined)
      policy.defaultProjectId = input.defaultProjectId;
    try {
      validateAssistantPolicy(policy);
    } catch {
      throw new AuthorityError("invalid_request", "policy is invalid");
    }
    const persistedPolicy = JSON.stringify(policy, null, 2);
    if (Buffer.byteLength(persistedPolicy, "utf8") > MAX_ASSISTANT_POLICY_BYTES)
      throw new AuthorityError("invalid_request", "policy is invalid");
    const dirs = vaultPaths(this.root);
    await atomicWrite(
      path.join(dirs.assistants, `${input.assistantId}.policy.json`),
      persistedPolicy,
    );
    const token = generateToken();
    const tokenPath = writeTokenFile(this.root, input.assistantId, token);
    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    await this.persistManifest();
    await eventLog(this.root).append({
      event: "create_policy",
      at: nowIso,
      assistantId: input.assistantId,
    });
    return { assistantId: input.assistantId, tokenPath, token };
  }

  async createHandoff(
    input: Omit<HandoffCapsuleV1, "contentHash">,
  ): Promise<HandoffCapsuleV1> {
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() => this.performCreateHandoff(input));
  }

  private async performCreateHandoff(
    input: Omit<HandoffCapsuleV1, "contentHash">,
  ): Promise<HandoffCapsuleV1> {
    let base: Omit<HandoffCapsuleV1, "contentHash">;
    try {
      base = validateHandoffCapsulePayload({
        ...input,
        createdAt: input.createdAt ?? this.clock(),
      });
    } catch (error) {
      if (error instanceof SchemaError)
        throw new AuthorityError("invalid_request", "handoff is invalid");
      throw error;
    }
    const cap: HandoffCapsuleV1 = {
      ...base,
      contentHash: capsuleContentHash(base),
    };
    this.assertHandoffReferencesActive(cap, await this.strictTombstones());

    // Owner readers are the source-of-truth gate: they validate every current
    // entry and history continuity before this writer can mutate either tree.
    const source = loadOwnerHandoffCapsules(this.root);
    if (!source.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    const previous = source.capsules.find(
      (candidate) => candidate.id === cap.id,
    );
    const history = readOwnerHandoffHistory(this.root, cap.id);
    if (!history.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    if (
      (previous === undefined && history.current !== null) ||
      (previous !== undefined &&
        (history.current === null ||
          canonicalStringify(history.current) !== canonicalStringify(previous)))
    )
      throw new AuthorityError("conflict", "handoff source is unavailable");

    if (previous !== undefined) {
      if (canonicalStringify(previous) === canonicalStringify(cap))
        return previous;
      if (
        previous.version === Number.MAX_SAFE_INTEGER ||
        cap.version !== previous.version + 1
      )
        throw new AuthorityError("conflict", "handoff version is invalid");
    } else if (history.current !== null) {
      throw new AuthorityError("conflict", "handoff source is unavailable");
    }

    try {
      preflightHandoffPublicationCapacity(this.root, previous, cap);
    } catch (error) {
      if (error instanceof HandoffCapacityError)
        throw new AuthorityError("conflict", "handoff capacity exceeded");
      if (error instanceof HandoffFileError)
        throw new AuthorityError("conflict", "handoff source is unavailable");
      throw error;
    }

    try {
      publishHandoffReplacement(this.root, previous, cap);
    } catch (error) {
      if (error instanceof HandoffWriterCommittedError)
        throw new AuthorityError(
          "committed_bookkeeping_failed",
          "handoff was committed; reread before retrying",
        );
      if (error instanceof HandoffWriterError)
        throw new AuthorityError("conflict", "handoff storage is unavailable");
      throw error;
    }

    try {
      if (this.failureHooks?.failHandoffBookkeeping)
        throw new Error("simulated handoff bookkeeping failure");
      this.manifest = readVault(this.root) ?? this.manifest;
      this.manifest.indexRevision += 1;
      await this.persistManifest();
    } catch {
      throw new AuthorityError(
        "committed_bookkeeping_failed",
        "handoff was committed; reread before retrying",
      );
    }
    return cap;
  }

  // ---- owner-only handoff reads (C1B-HANDOFF-AUTHORITY-READS) --------------

  /**
   * Owner handoff list: strict, fail-closed projection over the frozen owner
   * capsule snapshot. Rows are bounded summaries only (no capsule content,
   * references, or task bodies), ascend by handoff id, and hide capsules with
   * handoff tombstones. Cursors are HMAC-bound to the exact observed source
   * and only continue a page against the trusted state that produced it.
   */
  async ownerHandoffList(
    caller: Caller,
    request: OwnerHandoffListRequest = {},
  ): Promise<OwnerHandoffListResult> {
    this.assertOwner(caller);
    try {
      validateOwnerHandoffListRequest(request);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "handoff list request is invalid",
      );
    }
    const limit = request.limit ?? 50;
    return this.withPortableRead(async () => {
      const revisionBefore = this.vaultRevision;
      const tombstones = await this.strictTombstones();
      const source = loadOwnerHandoffCapsules(this.root);
      if (!source.available)
        throw new AuthorityError(
          "memory_unavailable",
          "handoff source is unavailable",
        );
      if (this.vaultRevision !== revisionBefore)
        throw new AuthorityError(
          "memory_unavailable",
          "handoff source is unavailable",
        );
      const hidden = handoffTombstoneTargetIds(tombstones);
      const filtersDigest = ownerHandoffListFiltersDigest(request, limit);
      const binding = {
        operation: "owner_handoff_list" as const,
        sourceDigest: ownerHandoffListSourceDigest(source.capsules),
        tombstoneDigest: ownerHandoffTombstoneDigest(tombstones),
        vaultRevision: revisionBefore,
        filtersDigest,
      };
      const filtered = source.capsules.filter(
        (capsule) =>
          !hidden.has(capsule.id) && ownerHandoffListMatches(capsule, request),
      );
      let offset = 0;
      if (request.cursor !== undefined) {
        const cursor = decodeOwnerHandoffCursor(
          this.activityCursorKey,
          request.cursor,
          "owner_handoff_list",
        );
        if (
          cursor === undefined ||
          cursor.sourceDigest !== binding.sourceDigest ||
          cursor.tombstoneDigest !== binding.tombstoneDigest ||
          cursor.vaultRevision !== binding.vaultRevision ||
          cursor.filtersDigest !== filtersDigest ||
          cursor.offset >= filtered.length
        )
          throw new AuthorityError(
            "invalid_cursor",
            "handoff list cursor is invalid",
          );
        offset = cursor.offset;
      }
      const rows = filtered
        .slice(offset, offset + limit)
        .map((capsule) => ownerHandoffListSummary(capsule));
      const truncated = offset + rows.length < filtered.length;
      let nextCursor: string | undefined;
      if (truncated) {
        nextCursor = encodeOwnerHandoffCursor(
          this.activityCursorKey,
          binding,
          offset + rows.length,
        );
        if (nextCursor === undefined)
          throw new AuthorityError(
            "invalid_cursor",
            "handoff list cursor is invalid",
          );
      }
      const result: OwnerHandoffListResult = {
        kind: "owner_handoff_list",
        schema: "memori-owner-handoffs/1",
        vaultId: this.vaultId,
        vaultRevision: revisionBefore,
        total: filtered.length,
        truncated,
        ...(nextCursor === undefined ? {} : { nextCursor }),
        contentIncluded: false,
        handoffs: rows,
      };
      try {
        validateOwnerHandoffListResult(result);
      } catch {
        throw new AuthorityError(
          "memory_unavailable",
          "handoff list is unavailable",
        );
      }
      return result;
    });
  }

  /** Exact owner disclosure of one current validated handoff capsule. */
  async ownerHandoffDetail(
    caller: Caller,
    id: string,
  ): Promise<OwnerHandoffDetailResult> {
    this.assertOwner(caller);
    if (!isValidOwnerHandoffRequestId(id))
      throw new AuthorityError(
        "invalid_request",
        "handoff identifier is invalid",
      );
    return this.withPortableRead(async () => {
      const revisionBefore = this.vaultRevision;
      const tombstones = await this.strictTombstones();
      if (isTombstoned(tombstones, id, "handoff"))
        throw new AuthorityError("not_found", "handoff is unavailable");
      const source = loadOwnerHandoffCapsules(this.root);
      if (!source.available)
        throw new AuthorityError(
          "memory_unavailable",
          "handoff source is unavailable",
        );
      const capsule = source.capsules.find((candidate) => candidate.id === id);
      if (capsule === undefined)
        throw new AuthorityError("not_found", "handoff is unavailable");
      if (this.vaultRevision !== revisionBefore)
        throw new AuthorityError(
          "memory_unavailable",
          "handoff source is unavailable",
        );
      const result: OwnerHandoffDetailResult = {
        kind: "owner_handoff_detail",
        schema: "memori-owner-handoff-detail/1",
        vaultId: this.vaultId,
        vaultRevision: revisionBefore,
        handoff: capsule,
        contentIncluded: true,
      };
      try {
        validateOwnerHandoffDetailResult(result);
      } catch {
        throw new AuthorityError(
          "memory_unavailable",
          "handoff detail is unavailable",
        );
      }
      return result;
    });
  }

  /**
   * Owner-only read-only preview of handoff approval eligibility (C2).
   * Advisory only; performs zero writes, creates no files or logs, and returns
   * authoritative metadata and reference counts.
   */
  async ownerHandoffApprovalPreview(
    caller: Caller,
    id: string,
  ): Promise<OwnerHandoffApprovalPreviewResult> {
    this.assertOwner(caller);
    if (!isValidOwnerHandoffRequestId(id)) {
      throw new AuthorityError(
        "invalid_request",
        "handoff identifier is invalid",
      );
    }
    return this.withPortableRead(() =>
      this.serializeMemoryMutation(async () => {
        const vaultRevision = this.vaultRevision;
        const checkedAt = this.clock();

        const tombstones = await this.strictTombstones();
        if (isTombstoned(tombstones, id, "handoff")) {
          throw new AuthorityError("not_found", "handoff is unavailable");
        }

        const source = loadOwnerHandoffCapsules(this.root);
        if (!source.available) {
          throw new AuthorityError("conflict", "handoff source is unavailable");
        }
        const current = source.capsules.find(
          (candidate) => candidate.id === id,
        );
        if (current === undefined) {
          throw new AuthorityError("not_found", "handoff is unavailable");
        }

        const history = readOwnerHandoffHistory(this.root, id);
        if (!history.available) {
          throw new AuthorityError("conflict", "handoff source is unavailable");
        }
        if (
          history.current === null ||
          canonicalStringify(history.current) !== canonicalStringify(current)
        ) {
          throw new AuthorityError("conflict", "handoff source is unavailable");
        }

        const evaluation = this.evaluateOwnerHandoffApproval(
          current,
          tombstones,
          checkedAt,
        );

        const result: OwnerHandoffApprovalPreviewResult = {
          kind: "owner_handoff_approval_preview",
          schema: OWNER_HANDOFF_APPROVAL_PREVIEW_SCHEMA,
          vaultId: this.vaultId,
          vaultRevision,
          checkedAt,
          handoffId: current.id,
          version: current.version,
          contentHash: current.contentHash,
          projectId: current.projectId,
          targetAssistantId: evaluation.targetAssistantId,
          reason: evaluation.reason,
          targetPolicy: evaluation.targetPolicy,
          requestedTokenBudget: current.tokenBudget,
          effectiveTokenBudget: evaluation.effectiveTokenBudget,
          referenceCounts: evaluation.referenceCounts,
        };

        try {
          validateOwnerHandoffApprovalPreviewResult(result);
        } catch {
          throw new AuthorityError(
            "memory_unavailable",
            "approval preview is unavailable",
          );
        }

        return result;
      }),
    );
  }

  /**
   * Owner handoff history: strict, contiguous descending projection from the
   * current version within the retained span. The page reports the retained
   * baseline only; no completeness claim is made before it. Cursors bind the
   * full current-plus-retained version hash chain and the requested identity.
   */
  async ownerHandoffHistory(
    caller: Caller,
    id: string,
    request: OwnerHandoffHistoryRequest = {},
  ): Promise<OwnerHandoffHistoryResult> {
    this.assertOwner(caller);
    if (!isValidOwnerHandoffRequestId(id))
      throw new AuthorityError(
        "invalid_request",
        "handoff identifier is invalid",
      );
    try {
      validateOwnerHandoffHistoryRequest(request);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "handoff history request is invalid",
      );
    }
    const limit = request.limit ?? 50;
    return this.withPortableRead(async () => {
      const revisionBefore = this.vaultRevision;
      const tombstones = await this.strictTombstones();
      if (isTombstoned(tombstones, id, "handoff"))
        throw new AuthorityError("not_found", "handoff is unavailable");
      const history = readOwnerHandoffHistory(this.root, id);
      if (!history.available)
        throw new AuthorityError(
          "history_unavailable",
          "handoff history is unavailable",
        );
      if (history.current === null || history.earliestRetainedVersion === null)
        throw new AuthorityError("not_found", "handoff is unavailable");
      if (this.vaultRevision !== revisionBefore)
        throw new AuthorityError(
          "history_unavailable",
          "handoff history is unavailable",
        );
      const filtersDigest = ownerHandoffHistoryFiltersDigest(limit);
      const binding = {
        operation: "owner_handoff_history" as const,
        sourceDigest: ownerHandoffHistorySourceDigest(history.versions),
        tombstoneDigest: ownerHandoffTombstoneDigest(tombstones),
        vaultRevision: revisionBefore,
        filtersDigest,
        handoffId: id,
      };
      const total =
        history.current.version - history.earliestRetainedVersion + 1;
      let offset = 0;
      if (request.cursor !== undefined) {
        const cursor = decodeOwnerHandoffCursor(
          this.activityCursorKey,
          request.cursor,
          "owner_handoff_history",
        );
        if (
          cursor === undefined ||
          cursor.sourceDigest !== binding.sourceDigest ||
          cursor.tombstoneDigest !== binding.tombstoneDigest ||
          cursor.vaultRevision !== binding.vaultRevision ||
          cursor.filtersDigest !== filtersDigest ||
          cursor.handoffId !== id ||
          cursor.offset >= total
        )
          throw new AuthorityError(
            "invalid_cursor",
            "handoff history cursor is invalid",
          );
        offset = cursor.offset;
      }
      const rows = history.versions
        .slice(offset, offset + limit)
        .map((capsule, index) =>
          ownerHandoffVersionSummary(capsule, offset + index === 0),
        );
      const truncated = offset + rows.length < total;
      let nextCursor: string | undefined;
      if (truncated) {
        nextCursor = encodeOwnerHandoffCursor(
          this.activityCursorKey,
          binding,
          offset + rows.length,
        );
        if (nextCursor === undefined)
          throw new AuthorityError(
            "invalid_cursor",
            "handoff history cursor is invalid",
          );
      }
      const result: OwnerHandoffHistoryResult = {
        kind: "owner_handoff_history",
        schema: "memori-owner-handoff-history/1",
        vaultId: this.vaultId,
        vaultRevision: revisionBefore,
        handoffId: id,
        currentVersion: history.current.version,
        earliestRetainedVersion: history.earliestRetainedVersion,
        continuity: history.continuity,
        total,
        truncated,
        ...(nextCursor === undefined ? {} : { nextCursor }),
        versions: rows,
        contentIncluded: false,
      };
      try {
        validateOwnerHandoffHistoryResult(result);
      } catch {
        throw new AuthorityError(
          "history_unavailable",
          "handoff history is unavailable",
        );
      }
      return result;
    });
  }

  /** Exact owner disclosure of one retained handoff version capsule. */
  async ownerHandoffVersion(
    caller: Caller,
    id: string,
    version: number,
  ): Promise<OwnerHandoffVersionResult> {
    this.assertOwner(caller);
    if (!isValidOwnerHandoffRequestId(id))
      throw new AuthorityError(
        "invalid_request",
        "handoff identifier is invalid",
      );
    if (
      !Number.isSafeInteger(version) ||
      version < 1 ||
      version > Number.MAX_SAFE_INTEGER
    )
      throw new AuthorityError("invalid_request", "handoff version is invalid");
    return this.withPortableRead(async () => {
      const revisionBefore = this.vaultRevision;
      const tombstones = await this.strictTombstones();
      if (isTombstoned(tombstones, id, "handoff"))
        throw new AuthorityError("not_found", "handoff is unavailable");
      const history = readOwnerHandoffHistory(this.root, id);
      if (!history.available)
        throw new AuthorityError(
          "history_unavailable",
          "handoff history is unavailable",
        );
      const capsule = history.versions.find(
        (candidate) => candidate.version === version,
      );
      if (capsule === undefined)
        throw new AuthorityError("not_found", "handoff version is unavailable");
      if (this.vaultRevision !== revisionBefore)
        throw new AuthorityError(
          "history_unavailable",
          "handoff history is unavailable",
        );
      const result: OwnerHandoffVersionResult = {
        kind: "owner_handoff_version",
        schema: "memori-owner-handoff-version/1",
        vaultId: this.vaultId,
        vaultRevision: revisionBefore,
        handoffId: id,
        version,
        handoff: capsule,
        contentIncluded: true,
      };
      try {
        validateOwnerHandoffVersionResult(result);
      } catch {
        throw new AuthorityError(
          "history_unavailable",
          "handoff version is unavailable",
        );
      }
      return result;
    });
  }

  // ---- owner-only handoff mutations (C1C-HANDOFF-AUTHORITY-MUTATIONS) -------

  /**
   * Owner-authored handoff creation: creates a new draft handoff capsule with a
   * deterministic ID derived from the mutation ID. Mutations are idempotent under
   * replay of the identical request hash, and conflicting duplicates are rejected.
   */
  async ownerCreateHandoff(
    caller: Caller,
    request: OwnerHandoffCreateRequest,
  ): Promise<OwnerHandoffMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    let validatedReq: OwnerHandoffCreateRequest;
    try {
      validatedReq = validateOwnerHandoffCreateRequest(request);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "handoff create request is invalid",
      );
    }
    const path = "/v1/owner/handoffs";
    const requestHash = ownerHandoffRequestHash({
      vaultId: this.vaultId,
      operation: "create",
      path,
      request: validatedReq,
    });
    const prior = await findOwnerHandoffMutationRecord(
      this.root,
      validatedReq.mutationId,
    );
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        const replayResult: OwnerHandoffMutationResult = {
          kind: "owner_handoff_mutation",
          schema: OWNER_HANDOFF_MUTATION_SCHEMA,
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: prior.mutationId,
          operation: prior.operation,
          status: prior.status,
          handoffId: prior.handoffId,
          version: prior.version,
          contentHash: prior.contentHash,
          appliedAt: prior.appliedAt,
          replay: true,
        };
        validateOwnerHandoffMutationResult(replayResult);
        return replayResult;
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    return this.serializeMemoryMutation(() =>
      this.performOwnerCreateHandoff(validatedReq, requestHash, path),
    );
  }

  private async performOwnerCreateHandoff(
    req: OwnerHandoffCreateRequest,
    requestHash: string,
    path: string,
  ): Promise<OwnerHandoffMutationResult> {
    const prior = await findOwnerHandoffMutationRecord(
      this.root,
      req.mutationId,
    );
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        const replayResult: OwnerHandoffMutationResult = {
          kind: "owner_handoff_mutation",
          schema: OWNER_HANDOFF_MUTATION_SCHEMA,
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: prior.mutationId,
          operation: prior.operation,
          status: prior.status,
          handoffId: prior.handoffId,
          version: prior.version,
          contentHash: prior.contentHash,
          appliedAt: prior.appliedAt,
          replay: true,
        };
        validateOwnerHandoffMutationResult(replayResult);
        return replayResult;
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    const deterministicId = ownerHandoffDeterministicId(
      this.vaultId,
      req.mutationId,
    );

    const tombstones = await this.strictTombstones();
    if (isTombstoned(tombstones, deterministicId, "handoff")) {
      throw new AuthorityError(
        "conflict",
        "handoff identifier already exists; reread before retrying",
      );
    }

    const source = loadOwnerHandoffCapsules(this.root);
    if (!source.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    const existingCurrent = source.capsules.find(
      (candidate) => candidate.id === deterministicId,
    );
    if (existingCurrent !== undefined) {
      throw new AuthorityError(
        "conflict",
        "handoff identifier already exists; reread before retrying",
      );
    }
    const history = readOwnerHandoffHistory(this.root, deterministicId);
    if (!history.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    if (history.current !== null) {
      throw new AuthorityError(
        "conflict",
        "handoff identifier already exists; reread before retrying",
      );
    }

    const nowIso = this.clock();
    const capsuleInput: Omit<HandoffCapsuleV1, "contentHash"> = {
      schemaVersion: 1,
      id: deterministicId,
      version: 1,
      status: "draft",
      createdAt: nowIso,
      updatedAt: nowIso,
      projectId: req.draft.projectId,
      title: req.draft.title,
      goal: req.draft.goal,
      currentState: req.draft.currentState,
      completed: req.draft.completed,
      decisions: req.draft.decisions,
      openTasks: req.draft.openTasks,
      blockers: req.draft.blockers,
      constraints: req.draft.constraints,
      failedApproaches: req.draft.failedApproaches,
      relevantFiles: req.draft.relevantFiles,
      nextRecommendedAction: req.draft.nextRecommendedAction,
      memoryIds: req.draft.memoryIds,
      tokenBudget: req.draft.tokenBudget,
      ...(req.draft.sourceAssistantId !== undefined
        ? { sourceAssistantId: req.draft.sourceAssistantId }
        : {}),
      ...(req.draft.targetAssistantId !== undefined
        ? { targetAssistantId: req.draft.targetAssistantId }
        : {}),
      ...(req.draft.expiresAt !== undefined
        ? { expiresAt: req.draft.expiresAt }
        : {}),
    };

    const cap = await this.performCreateHandoff(capsuleInput);

    const recordOutcome: OwnerHandoffMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation: "create",
      status: "committed",
      handoffId: cap.id,
      version: cap.version,
      contentHash: cap.contentHash,
      appliedAt: cap.updatedAt,
    };
    await appendOwnerHandoffMutationRecord(
      this.root,
      recordOutcome,
      this.failureHooks?.failHandoffMutationOutcomeAppend,
    );

    const result: OwnerHandoffMutationResult = {
      kind: "owner_handoff_mutation",
      schema: OWNER_HANDOFF_MUTATION_SCHEMA,
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      operation: "create",
      status: "committed",
      handoffId: cap.id,
      version: cap.version,
      contentHash: cap.contentHash,
      appliedAt: recordOutcome.appliedAt,
      replay: false,
    };
    validateOwnerHandoffMutationResult(result);
    return result;
  }

  /**
   * Owner-authored handoff mutation (revise or approve):
   * Dual guards (expectedVersion and expectedContentHash) ensure the client
   * acts on an exact known state. Revise publishes a new draft (even if prior
   * was approved). Approve strictly enforces future expiry, target assistant ID,
   * active unexpired policy with project grant and handoff purpose, uncompromised
   * active references, and token budget limits before publishing approved.
   */
  async ownerMutateHandoff(
    caller: Caller,
    id: string,
    request: OwnerHandoffMutateRequest,
  ): Promise<OwnerHandoffMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    if (!isValidOwnerHandoffRequestId(id)) {
      throw new AuthorityError(
        "invalid_request",
        "handoff identifier is invalid",
      );
    }
    let validatedReq: OwnerHandoffMutateRequest;
    try {
      validatedReq = validateOwnerHandoffMutateRequest(request);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "handoff mutate request is invalid",
      );
    }
    const path = `/v1/owner/handoffs/${id}/mutations`;
    const requestHash = ownerHandoffRequestHash({
      vaultId: this.vaultId,
      operation: validatedReq.operation,
      path,
      request: validatedReq,
    });
    const prior = await findOwnerHandoffMutationRecord(
      this.root,
      validatedReq.mutationId,
    );
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        const replayResult: OwnerHandoffMutationResult = {
          kind: "owner_handoff_mutation",
          schema: OWNER_HANDOFF_MUTATION_SCHEMA,
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: prior.mutationId,
          operation: prior.operation,
          status: prior.status,
          handoffId: prior.handoffId,
          version: prior.version,
          contentHash: prior.contentHash,
          appliedAt: prior.appliedAt,
          replay: true,
        };
        validateOwnerHandoffMutationResult(replayResult);
        return replayResult;
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    return this.serializeMemoryMutation(() =>
      this.performOwnerMutateHandoff(id, validatedReq, requestHash, path),
    );
  }

  private async performOwnerMutateHandoff(
    id: string,
    req: OwnerHandoffMutateRequest,
    requestHash: string,
    path: string,
  ): Promise<OwnerHandoffMutationResult> {
    const prior = await findOwnerHandoffMutationRecord(
      this.root,
      req.mutationId,
    );
    if (prior !== undefined) {
      if (prior.requestHash === requestHash) {
        const replayResult: OwnerHandoffMutationResult = {
          kind: "owner_handoff_mutation",
          schema: OWNER_HANDOFF_MUTATION_SCHEMA,
          vaultId: this.vaultId,
          vaultRevision: this.vaultRevision,
          mutationId: prior.mutationId,
          operation: prior.operation,
          status: prior.status,
          handoffId: prior.handoffId,
          version: prior.version,
          contentHash: prior.contentHash,
          appliedAt: prior.appliedAt,
          replay: true,
        };
        validateOwnerHandoffMutationResult(replayResult);
        return replayResult;
      }
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }

    const tombstones = await this.strictTombstones();
    if (isTombstoned(tombstones, id, "handoff")) {
      throw new AuthorityError("not_found", "handoff is unavailable");
    }

    const source = loadOwnerHandoffCapsules(this.root);
    if (!source.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    const current = source.capsules.find((candidate) => candidate.id === id);
    if (current === undefined)
      throw new AuthorityError("not_found", "handoff is unavailable");
    const history = readOwnerHandoffHistory(this.root, id);
    if (!history.available)
      throw new AuthorityError("conflict", "handoff source is unavailable");
    if (
      history.current === null ||
      canonicalStringify(history.current) !== canonicalStringify(current)
    )
      throw new AuthorityError("conflict", "handoff source is unavailable");

    if (current.version !== req.expectedVersion) {
      throw new AuthorityError("version_conflict", "target version mismatch");
    }
    if (current.contentHash !== req.expectedContentHash) {
      throw new AuthorityError("conflict", "expected content hash mismatch");
    }
    if (current.version >= Number.MAX_SAFE_INTEGER) {
      throw new AuthorityError("conflict", "handoff version is invalid");
    }

    const nowIso = this.clock();

    if (req.operation === "revise") {
      const revisedPayload: Omit<HandoffCapsuleV1, "contentHash"> = {
        schemaVersion: 1,
        id: current.id,
        version: current.version + 1,
        status: "draft",
        createdAt: current.createdAt,
        updatedAt: nowIso,
        projectId: req.draft.projectId,
        title: req.draft.title,
        goal: req.draft.goal,
        currentState: req.draft.currentState,
        completed: req.draft.completed,
        decisions: req.draft.decisions,
        openTasks: req.draft.openTasks,
        blockers: req.draft.blockers,
        constraints: req.draft.constraints,
        failedApproaches: req.draft.failedApproaches,
        relevantFiles: req.draft.relevantFiles,
        nextRecommendedAction: req.draft.nextRecommendedAction,
        memoryIds: req.draft.memoryIds,
        tokenBudget: req.draft.tokenBudget,
        ...(req.draft.sourceAssistantId !== undefined
          ? { sourceAssistantId: req.draft.sourceAssistantId }
          : {}),
        ...(req.draft.targetAssistantId !== undefined
          ? { targetAssistantId: req.draft.targetAssistantId }
          : {}),
        ...(req.draft.expiresAt !== undefined
          ? { expiresAt: req.draft.expiresAt }
          : {}),
      };

      const cap = await this.performCreateHandoff(revisedPayload);

      const recordOutcome: OwnerHandoffMutationRecord = {
        mutationId: req.mutationId,
        requestHash,
        operation: "revise",
        status: "committed",
        handoffId: cap.id,
        version: cap.version,
        contentHash: cap.contentHash,
        appliedAt: cap.updatedAt,
      };
      await appendOwnerHandoffMutationRecord(
        this.root,
        recordOutcome,
        this.failureHooks?.failHandoffMutationOutcomeAppend,
      );

      const result: OwnerHandoffMutationResult = {
        kind: "owner_handoff_mutation",
        schema: OWNER_HANDOFF_MUTATION_SCHEMA,
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        mutationId: req.mutationId,
        operation: "revise",
        status: "committed",
        handoffId: cap.id,
        version: cap.version,
        contentHash: cap.contentHash,
        appliedAt: recordOutcome.appliedAt,
        replay: false,
      };
      validateOwnerHandoffMutationResult(result);
      return result;
    }

    // req.operation === "approve"
    const evalResult = this.evaluateOwnerHandoffApproval(
      current,
      tombstones,
      nowIso,
    );
    if (evalResult.reason === "version_exhausted") {
      throw new AuthorityError("conflict", "handoff version is invalid");
    }
    if (evalResult.reason === "not_draft") {
      throw new AuthorityError(
        "conflict",
        "only draft handoffs can be approved",
      );
    }
    if (evalResult.reason === "handoff_expired") {
      throw new AuthorityError("conflict", "handoff is expired");
    }
    if (evalResult.reason === "target_required") {
      throw new AuthorityError(
        "conflict",
        "target assistant is required for approval",
      );
    }
    if (evalResult.reason === "policy_unavailable") {
      throw new AuthorityError(
        "conflict",
        "target assistant policy is unavailable",
      );
    }
    if (evalResult.reason === "budget_exceeded") {
      throw new AuthorityError(
        "conflict",
        "handoff token budget exceeds policy limit",
      );
    }
    if (evalResult.reason === "reference_deleted") {
      throw new AuthorityError("conflict", "handoff reference is deleted");
    }
    if (evalResult.reason === "reference_unavailable") {
      throw new AuthorityError("conflict", "referenced memory is unavailable");
    }
    if (evalResult.reason === "reference_denied") {
      throw new AuthorityError(
        "conflict",
        "referenced memory is not eligible for target assistant under policy",
      );
    }
    if (
      evalResult.reason === "target_not_authorized" ||
      evalResult.reason === "not_deliverable" ||
      evalResult.reason !== "eligible" ||
      evalResult.validatedApprovedPayload === undefined
    ) {
      throw new AuthorityError(
        "conflict",
        "handoff cannot be delivered to target assistant under current policy",
      );
    }

    const cap = await this.performCreateHandoff(
      evalResult.validatedApprovedPayload,
    );

    const recordOutcome: OwnerHandoffMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation: "approve",
      status: "committed",
      handoffId: cap.id,
      version: cap.version,
      contentHash: cap.contentHash,
      appliedAt: cap.updatedAt,
    };
    await appendOwnerHandoffMutationRecord(
      this.root,
      recordOutcome,
      this.failureHooks?.failHandoffMutationOutcomeAppend,
    );

    const result: OwnerHandoffMutationResult = {
      kind: "owner_handoff_mutation",
      schema: OWNER_HANDOFF_MUTATION_SCHEMA,
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      operation: "approve",
      status: "committed",
      handoffId: cap.id,
      version: cap.version,
      contentHash: cap.contentHash,
      appliedAt: recordOutcome.appliedAt,
      replay: false,
    };
    validateOwnerHandoffMutationResult(result);
    return result;
  }

  /**
   * Internal shared approval evaluator used by both owner handoff approval preview
   * and authoritative ownerMutateHandoff("approve").
   */
  private evaluateOwnerHandoffApproval(
    capsule: HandoffCapsuleV1,
    tombstones: Tombstone[],
    nowIso: string,
  ): {
    reason: OwnerHandoffApprovalPreviewReason;
    targetAssistantId: string | null;
    targetPolicy: OwnerHandoffApprovalPreviewPolicy | null;
    effectiveTokenBudget: number | null;
    referenceCounts: OwnerHandoffApprovalPreviewReferenceCounts | null;
    validatedApprovedPayload?: Omit<HandoffCapsuleV1, "contentHash">;
  } {
    // 1. Resolve target policy metadata once per evaluation even if an earlier gate stops
    const targetAssistantId = capsule.targetAssistantId ?? null;
    let rawPolicy: AssistantPolicyV1 | undefined;
    let targetPolicy: OwnerHandoffApprovalPreviewPolicy | null = null;
    if (capsule.targetAssistantId !== undefined) {
      rawPolicy = this.readPolicies().get(capsule.targetAssistantId);
      if (rawPolicy !== undefined) {
        targetPolicy = {
          assistantId: rawPolicy.assistantId,
          policyId: rawPolicy.policyId,
          policyVersion: rawPolicy.version,
          enabled: rawPolicy.enabled,
          expiresAt: rawPolicy.expiresAt ?? null,
          tokenBudget: rawPolicy.tokenBudget,
        };
      }
    }
    const effectiveTokenBudget =
      targetPolicy === null ? null : targetPolicy.tokenBudget;

    // Gate 1: Next-version exhaustion
    if (capsule.version >= Number.MAX_SAFE_INTEGER) {
      return {
        reason: "version_exhausted",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts: null,
      };
    }

    // Gate 2: Draft status
    if (capsule.status !== "draft") {
      return {
        reason: "not_draft",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts: null,
      };
    }

    // Gate 3: Handoff expiry
    if (capsule.expiresAt !== undefined) {
      const expiresAtMs = Date.parse(capsule.expiresAt);
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.parse(nowIso)) {
        return {
          reason: "handoff_expired",
          targetAssistantId,
          targetPolicy,
          effectiveTokenBudget,
          referenceCounts: null,
        };
      }
    }

    // Gate 4: Target required
    if (capsule.targetAssistantId === undefined) {
      return {
        reason: "target_required",
        targetAssistantId: null,
        targetPolicy: null,
        effectiveTokenBudget: null,
        referenceCounts: null,
      };
    }

    // Gate 5: Policy availability
    if (rawPolicy === undefined) {
      return {
        reason: "policy_unavailable",
        targetAssistantId,
        targetPolicy: null,
        effectiveTokenBudget: null,
        referenceCounts: null,
      };
    }

    // Gate 6: Budget limit
    if (capsule.tokenBudget > effectiveTokenBudget!) {
      return {
        reason: "budget_exceeded",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts: null,
      };
    }

    // Gate 7: Bounded reference stage
    const allMemoryIds = Array.from(
      new Set([
        ...capsule.memoryIds,
        ...capsule.decisions.flatMap((d) => d.memoryIds),
      ]),
    );

    let deletedCount = 0;
    let missingCount = 0;
    const resolvedRecords: MemoryRecordV1[] = [];

    for (const mId of allMemoryIds) {
      if (isTombstoned(tombstones, mId, "memory")) {
        deletedCount++;
        continue;
      }
      try {
        const record = this.strictMemoryRecord(mId);
        resolvedRecords.push(record);
      } catch (error) {
        if (error instanceof AuthorityError && error.code === "not_found") {
          missingCount++;
        } else {
          // Corrupt/unsafe memory errors propagate existing Authority unavailable errors, never ordinary absence
          throw error;
        }
      }
    }

    const filtered = filterByPolicy(
      rawPolicy,
      resolvedRecords,
      {
        assistantId: capsule.targetAssistantId,
        purpose: "handoff",
        projectId: capsule.projectId,
      },
      nowIso,
    );

    const eligibleCount = filtered.allowed.length;
    const deniedCount = resolvedRecords.length - eligibleCount;
    const referenceCounts: OwnerHandoffApprovalPreviewReferenceCounts = {
      total: allMemoryIds.length,
      eligible: eligibleCount,
      denied: deniedCount,
      deleted: deletedCount,
      unavailable: missingCount,
    };

    if (deletedCount > 0) {
      return {
        reason: "reference_deleted",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
      };
    }

    if (missingCount > 0) {
      return {
        reason: "reference_unavailable",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
      };
    }

    if (deniedCount > 0) {
      return {
        reason: "reference_denied",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
      };
    }

    // All references are eligible; run canonical selectHandoff for deliverability and authorization
    const approvedPayload: Omit<HandoffCapsuleV1, "contentHash"> = {
      schemaVersion: 1,
      id: capsule.id,
      version: capsule.version + 1,
      status: "approved",
      createdAt: capsule.createdAt,
      updatedAt: nowIso,
      projectId: capsule.projectId,
      title: capsule.title,
      goal: capsule.goal,
      currentState: capsule.currentState,
      completed: capsule.completed,
      decisions: capsule.decisions,
      openTasks: capsule.openTasks,
      blockers: capsule.blockers,
      constraints: capsule.constraints,
      failedApproaches: capsule.failedApproaches,
      relevantFiles: capsule.relevantFiles,
      nextRecommendedAction: capsule.nextRecommendedAction,
      memoryIds: capsule.memoryIds,
      tokenBudget: capsule.tokenBudget,
      ...(capsule.sourceAssistantId !== undefined
        ? { sourceAssistantId: capsule.sourceAssistantId }
        : {}),
      targetAssistantId: capsule.targetAssistantId,
      ...(capsule.expiresAt !== undefined
        ? { expiresAt: capsule.expiresAt }
        : {}),
    };

    let validatedApprovedPayload: Omit<HandoffCapsuleV1, "contentHash">;
    try {
      validatedApprovedPayload = validateHandoffCapsulePayload(approvedPayload);
    } catch {
      return {
        reason: "not_deliverable",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
      };
    }

    const proposedApprovedCap: HandoffCapsuleV1 = {
      ...validatedApprovedPayload,
      contentHash: capsuleContentHash(validatedApprovedPayload),
    };

    const targetCaller: Caller = {
      role: "assistant",
      assistantId: capsule.targetAssistantId,
      policy: rawPolicy,
    };

    const selection = selectHandoff({
      caller: targetCaller,
      capsules: [proposedApprovedCap],
      nowIso,
      mode: "read",
      handoffId: proposedApprovedCap.id,
      projectId: proposedApprovedCap.projectId,
    });

    if (selection.selected !== undefined && selection.reason === "selected") {
      return {
        reason: "eligible",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
        validatedApprovedPayload,
      };
    }

    if (selection.reason === "not_authorized") {
      return {
        reason: "target_not_authorized",
        targetAssistantId,
        targetPolicy,
        effectiveTokenBudget,
        referenceCounts,
      };
    }

    return {
      reason: "not_deliverable",
      targetAssistantId,
      targetPolicy,
      effectiveTokenBudget,
      referenceCounts,
    };
  }

  /**
   * Owner-only inspection of a recorded handoff mutation outcome.
   * Rereads the bounded durable log each time. Trusted missing mutationId
   * yields not_found. Corrupt or unreadable log yields mutation_unavailable.
   * Performs zero writes (no manifest, audit, events, dirs, or recovery).
   */
  async ownerHandoffMutationStatus(
    caller: Caller,
    mutationId: string,
  ): Promise<OwnerHandoffMutationStatusResult> {
    this.assertOwner(caller);
    if (!isValidOwnerHandoffMutationId(mutationId)) {
      throw new AuthorityError(
        "invalid_request",
        "mutation identifier is invalid",
      );
    }
    return this.withPortableRead(async () => {
      const record = await findOwnerHandoffMutationRecord(
        this.root,
        mutationId,
      );
      if (record === undefined) {
        throw new AuthorityError("not_found", "mutation is unavailable");
      }
      const result: OwnerHandoffMutationStatusResult = {
        kind: "owner_handoff_mutation_status",
        schema: OWNER_HANDOFF_MUTATION_STATUS_SCHEMA,
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        mutationId: record.mutationId,
        operation: record.operation,
        status: record.status,
        handoffId: record.handoffId,
        version: record.version,
        contentHash: record.contentHash,
        appliedAt: record.appliedAt,
      };
      validateOwnerHandoffMutationStatusResult(result);
      return result;
    });
  }

  async receipts(): Promise<AccessReceiptV1[]> {
    return this.withPortableRead(async () =>
      (await receiptLog(this.root).readAll()).slice(),
    );
  }

  async events(): Promise<Array<Record<string, unknown>>> {
    return this.withPortableRead(async () =>
      (await eventLog(this.root).readAll()).slice(),
    );
  }

  private activityFilters(
    input: OwnerActivityFilters & { mutationOperation?: string },
  ): Required<Pick<OwnerActivityFilters, "limit">> &
    OwnerActivityFilters & { mutationOperation?: string } {
    const allowed = new Set([
      "kind",
      "includeOperational",
      "assistantId",
      "operation",
      "mutationOperation",
      "eventType",
      "projectId",
      "policyVersion",
      "from",
      "to",
      "limit",
      "cursor",
    ]);
    for (const [key, value] of Object.entries(input)) {
      if (key === "cursor" && value === "")
        throw new AuthorityError(
          "invalid_cursor",
          "activity cursor is invalid",
        );
      if (!allowed.has(key) || value === undefined || value === "")
        throw new AuthorityError(
          "invalid_request",
          "activity filter is invalid",
        );
    }
    if (
      input.kind !== undefined &&
      input.kind !== "receipt" &&
      input.kind !== "audit_event" &&
      ![
        "operational_event",
        "portable_export",
        "portable_import",
        "backup_artifact",
        "isolated_restore",
        "owner_memory_mutation",
        "owner_assistant_mutation",
      ].includes(input.kind)
    )
      throw new AuthorityError("invalid_request", "activity kind is invalid");
    if (
      input.includeOperational !== undefined &&
      typeof input.includeOperational !== "boolean"
    )
      throw new AuthorityError(
        "invalid_request",
        "activity selector is invalid",
      );
    if (
      input.includeOperational === false &&
      input.kind !== undefined &&
      [
        "portable_export",
        "portable_import",
        "backup_artifact",
        "isolated_restore",
        "owner_memory_mutation",
        "owner_assistant_mutation",
      ].includes(input.kind)
    )
      throw new AuthorityError(
        "invalid_request",
        "activity selector is invalid",
      );
    const selectsOperational =
      input.includeOperational === true ||
      (input.kind !== undefined &&
        input.kind !== "receipt" &&
        input.kind !== "audit_event");
    if (
      input.mutationOperation !== undefined &&
      (!selectsOperational || input.includeOperational === false)
    )
      throw new AuthorityError(
        "invalid_request",
        "activity selector is invalid",
      );
    if (
      input.mutationOperation !== undefined &&
      ![
        "create",
        "update",
        "supersede",
        "expire",
        "delete",
        "enable",
        "disable",
        "set_expiry",
        "rotate_credential",
      ].includes(input.mutationOperation)
    )
      throw new AuthorityError(
        "invalid_request",
        "activity mutation operation is invalid",
      );
    if (
      input.operation !== undefined &&
      !["search", "preview", "deliver", "read_handoff"].includes(
        input.operation,
      )
    )
      throw new AuthorityError(
        "invalid_request",
        "activity operation is invalid",
      );
    if (input.eventType !== undefined && !ACTIVITY_EVENTS.has(input.eventType))
      throw new AuthorityError(
        "invalid_request",
        "activity event type is invalid",
      );
    if (
      input.policyVersion !== undefined &&
      (!Number.isInteger(input.policyVersion) || input.policyVersion < 1)
    )
      throw new AuthorityError(
        "invalid_request",
        "activity policy version is invalid",
      );
    for (const value of [input.from, input.to])
      if (
        value !== undefined &&
        (Number.isNaN(Date.parse(value)) ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
          new Date(value).toISOString() !== value)
      )
        throw new AuthorityError("invalid_request", "activity date is invalid");
    if (
      input.from !== undefined &&
      input.to !== undefined &&
      input.from > input.to
    )
      throw new AuthorityError(
        "invalid_request",
        "activity date range is invalid",
      );
    if (
      input.limit !== undefined &&
      (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)
    )
      throw new AuthorityError("invalid_request", "activity limit is invalid");
    if (
      input.cursor !== undefined &&
      Buffer.byteLength(input.cursor, "utf8") > 512
    )
      throw new AuthorityError("invalid_cursor", "activity cursor is invalid");
    return { ...input, limit: input.limit ?? 50 };
  }

  private projectEvent(
    row: Record<string, unknown>,
    ordinal: number,
  ): OwnerActivity {
    const event = row.event;
    const at = row.at;
    if (
      typeof event !== "string" ||
      !ACTIVITY_EVENTS.has(event) ||
      typeof at !== "string" ||
      Number.isNaN(Date.parse(at))
    )
      throw new AuthorityError(
        "audit_unavailable",
        "audit event is unavailable",
      );
    const fields: Record<string, string[]> = {
      quarantine: ["event", "reason", "at", "kind"],
      propose: [
        "event",
        "at",
        "assistantId",
        "proposalId",
        "operation",
        "status",
        "duplicates",
        "conflicts",
        "durationMs",
      ],
      owner_memory_mutation: [
        "event",
        "mutationId",
        "operation",
        "memoryId",
        "targetMemoryId",
        "version",
        "contentHash",
        "at",
      ],
      proposal_decision: [
        "event",
        "at",
        "proposalId",
        "decision",
        "operation",
        "status",
        "decisionNotePresent",
        "memoryId",
        "version",
        "contentHash",
        "deleted",
        "duplicateIds",
        "originalCanonicalHash",
      ],
      durable_upsert: ["event", "at", "memoryId", "version", "contentHash"],
      delete_memory: [
        "event",
        "at",
        "memoryId",
        "tombstoned",
        "alreadyTombstoned",
        "removedCanonical",
        "indexPurged",
        "cleanupPending",
      ],
      create_policy: ["event", "at", "assistantId"],
      index_rebuild: ["event", "at", "entries"],
      owner_assistant_mutation: [
        "event",
        "mutationId",
        "operation",
        "assistantId",
        "at",
      ],
    };
    let validated: Record<string, unknown>;
    try {
      validated = validateBackupAuditEvent(
        Object.fromEntries(
          fields[event]!.filter((key) => Object.hasOwn(row, key)).map((key) => [
            key,
            row[key],
          ]),
        ),
      ) as Record<string, unknown>;
    } catch {
      throw new AuthorityError(
        "audit_unavailable",
        "audit event is unavailable",
      );
    }
    row = validated;
    const required: Record<string, string[]> = {
      quarantine: ["reason", "kind"],
      propose: [
        "assistantId",
        "proposalId",
        "operation",
        "status",
        "duplicates",
        "conflicts",
        "durationMs",
      ],
      owner_memory_mutation: [
        "mutationId",
        "operation",
        "memoryId",
        "version",
        "contentHash",
      ],
      proposal_decision: ["proposalId", "decision", "operation", "status"],
      durable_upsert: ["memoryId", "version", "contentHash"],
      delete_memory: ["memoryId"],
      create_policy: ["assistantId"],
      index_rebuild: ["entries"],
      owner_assistant_mutation: ["mutationId", "operation", "assistantId"],
    };
    if (
      required[event]!.some(
        (key) => row[key] === undefined || row[key] === null,
      )
    )
      throw new AuthorityError(
        "audit_unavailable",
        "audit event is unavailable",
      );
    const numeric = new Set([
      "duplicates",
      "conflicts",
      "durationMs",
      "version",
      "entries",
    ]);
    if (
      required[event]!.some((key) =>
        numeric.has(key)
          ? typeof row[key] !== "number" ||
            !Number.isSafeInteger(row[key]) ||
            (row[key] as number) < 0
          : typeof row[key] !== "string" ||
            (row[key] as string).length === 0 ||
            (row[key] as string).length > 256,
      )
    )
      throw new AuthorityError(
        "audit_unavailable",
        "audit event is unavailable",
      );
    if (
      row.contentHash !== undefined &&
      (typeof row.contentHash !== "string" ||
        !/^[0-9a-f]{64}$/.test(row.contentHash))
    )
      throw new AuthorityError(
        "audit_unavailable",
        "audit event is unavailable",
      );
    const optionalString = (key: string): string | undefined =>
      typeof row[key] === "string" ? row[key] : undefined;
    const optionalNumber = (key: string): number | undefined =>
      typeof row[key] === "number" && Number.isFinite(row[key]) && row[key] >= 0
        ? row[key]
        : undefined;
    const target =
      event === "owner_memory_mutation" &&
      optionalString("memoryId") !== undefined
        ? { kind: "memory", id: optionalString("memoryId")! }
        : optionalString("proposalId") !== undefined
          ? { kind: "proposal", id: optionalString("proposalId")! }
          : optionalString("mutationId") !== undefined
            ? { kind: "mutation", id: optionalString("mutationId")! }
            : optionalString("memoryId") !== undefined
              ? { kind: "memory", id: optionalString("memoryId")! }
              : undefined;
    const projection = {
      kind: "audit_event" as const,
      timestamp: at,
      eventType: event,
      actor: event === "propose" ? ("assistant" as const) : ("owner" as const),
      ...(optionalString("assistantId") === undefined
        ? {}
        : { assistantId: optionalString("assistantId") }),
      ...(optionalString("operation") === undefined
        ? {}
        : { operation: optionalString("operation") }),
      ...(target === undefined
        ? {}
        : { logicalTargetKind: target.kind, logicalTargetId: target.id }),
      ...(optionalString("status") === undefined
        ? {}
        : { status: optionalString("status") }),
      ...(optionalNumber("version") === undefined
        ? {}
        : { version: optionalNumber("version") }),
      ...(optionalString("contentHash") === undefined
        ? {}
        : { hash: optionalString("contentHash") }),
      ...(optionalNumber("durationMs") === undefined
        ? {}
        : { durationMs: optionalNumber("durationMs") }),
      ...(event === "index_rebuild" && optionalNumber("entries") !== undefined
        ? { counts: { entries: optionalNumber("entries")! } }
        : event === "propose" &&
            optionalNumber("duplicates") !== undefined &&
            optionalNumber("conflicts") !== undefined
          ? {
              counts: {
                duplicates: optionalNumber("duplicates")!,
                conflicts: optionalNumber("conflicts")!,
              },
            }
          : {}),
      ...(event === "delete_memory"
        ? {
            booleans: {
              tombstoned: row.tombstoned as boolean,
              alreadyTombstoned: row.alreadyTombstoned as boolean,
              removedCanonical: row.removedCanonical as boolean,
              indexPurged: row.indexPurged as boolean,
              cleanupPending: row.cleanupPending as boolean,
            },
          }
        : typeof row.deleted === "boolean"
          ? { booleans: { deleted: row.deleted } }
          : {}),
      ...(event === "proposal_decision"
        ? {
            decision: row.decision as
              "approve" | "edit_and_approve" | "reject" | "merge",
            decisionNotePresent: row.decisionNotePresent as boolean,
            ...(Array.isArray(row.duplicateIds)
              ? { counts: { duplicateIds: row.duplicateIds.length } }
              : {}),
            ...(optionalString("originalCanonicalHash") === undefined
              ? {}
              : {
                  originalCanonicalHash: optionalString(
                    "originalCanonicalHash",
                  ),
                }),
          }
        : {}),
      ...((event === "proposal_decision"
        ? optionalString("memoryId")
        : optionalString("targetMemoryId")) === undefined
        ? {}
        : {
            targetMemoryId:
              event === "proposal_decision"
                ? optionalString("memoryId")
                : optionalString("targetMemoryId"),
          }),
      ...(optionalString("mutationId") === undefined
        ? {}
        : { mutationId: optionalString("mutationId") }),
    };
    const id = crypto
      .createHash("sha256")
      .update(
        "memori/activity/event/1\0" +
          ordinal +
          "\0" +
          canonicalStringify(projection),
      )
      .digest("hex");
    return { ...projection, id } as OwnerActivity;
  }

  private projectPhysicalEvents(events: Array<Record<string, unknown>>): {
    validated: Array<Record<string, unknown>>;
    legacy: Array<{ activity: OwnerActivity; ordinal: number }>;
    operational: Array<{
      activity: OwnerOperationalEventActivity;
      ordinal: number;
    }>;
  } {
    const validated: Array<Record<string, unknown>> = [];
    const legacy: Array<{ activity: OwnerActivity; ordinal: number }> = [];
    const operational: Array<{
      activity: OwnerOperationalEventActivity;
      ordinal: number;
    }> = [];
    const transitions = new Map<
      string,
      { immutable: string; ordinal: number; row: OwnerOperationalTransitionV1 }
    >();
    for (const [ordinal, physical] of events.entries()) {
      if (physical.event !== "owner_operational_transition") {
        legacy.push({
          activity: this.projectEvent(physical, ordinal),
          ordinal,
        });
        validated.push(physical);
        continue;
      }
      let row: ReturnType<typeof validateBackupAuditEvent>;
      try {
        row = validateBackupAuditEvent(physical);
      } catch {
        throw new AuthorityError(
          "audit_unavailable",
          "audit event is unavailable",
        );
      }
      validated.push(row as Record<string, unknown>);
      if (row.event !== "owner_operational_transition")
        throw new AuthorityError(
          "audit_unavailable",
          "audit event is unavailable",
        );
      const { at: _at, ...immutableRow } = row;
      const immutable = canonicalStringify(immutableRow);
      const prior = transitions.get(row.transitionId);
      if (prior !== undefined) {
        if (prior.immutable !== immutable)
          throw new AuthorityError(
            "audit_unavailable",
            "audit event is unavailable",
          );
        continue;
      }
      transitions.set(row.transitionId, { immutable, ordinal, row });
      const { event: _event, transitionId, at, ...publicFields } = row;
      operational.push({
        activity: {
          kind: "operational_event",
          id: transitionId,
          observedAt: at,
          ...publicFields,
        } as OwnerOperationalEventActivity,
        ordinal,
      });
    }
    return { validated, legacy, operational };
  }

  async ownerOperationalActivityList(
    input: OwnerActivityFilters & { mutationOperation?: string } = {},
    restoreParentDirectory?: { path: string; dev: bigint; ino: bigint },
  ): Promise<OwnerOperationalActivityListResult> {
    const filters = this.activityFilters(input);
    const operational =
      filters.includeOperational === true ||
      (filters.kind !== undefined &&
        filters.kind !== "receipt" &&
        filters.kind !== "audit_event");
    if (!operational)
      throw new AuthorityError(
        "invalid_request",
        "activity selector is invalid",
      );
    await this.awaitOperationalObservations();
    return this.withPortableRead(async () => {
      const continuation = filters.cursor !== undefined;
      let receipts: AccessReceiptV1[];
      let events: Array<Record<string, unknown>>;
      let portable: ReturnType<typeof readPortableOperationSnapshot>;
      let backup: ReturnType<typeof readLocalBackupSnapshot>;
      let restore: ReturnType<typeof readIsolatedRestoreSnapshot> | undefined;
      let mutations: OwnerMutationOutcomeSnapshotV1;
      try {
        receipts = await receiptLog(this.root).readAll();
        events = await eventLog(this.root).readAll();
      } catch {
        throw new AuthorityError(
          continuation ? "invalid_cursor" : "activity_unavailable",
          continuation
            ? "activity cursor is invalid"
            : "activity is unavailable",
        );
      }
      let physicalEvents: ReturnType<Authority["projectPhysicalEvents"]>;
      try {
        physicalEvents = this.projectPhysicalEvents(events);
      } catch {
        throw new AuthorityError(
          continuation ? "invalid_cursor" : "activity_unavailable",
          continuation
            ? "activity cursor is invalid"
            : "activity is unavailable",
        );
      }
      try {
        portable = readPortableOperationSnapshot(this.root);
        backup = readLocalBackupSnapshot(this.root);
        if (restoreParentDirectory !== undefined)
          restore = readIsolatedRestoreSnapshot(this.root, {
            path: restoreParentDirectory.path,
            dev: restoreParentDirectory.dev.toString(),
            ino: restoreParentDirectory.ino.toString(),
          });
        mutations = await this.ownerMutationOutcomeSnapshot({ role: "owner" });
      } catch {
        throw new AuthorityError(
          "activity_unavailable",
          "activity is unavailable",
        );
      }
      const normalized = { ...filters };
      delete (normalized as { cursor?: string }).cursor;
      const filterHash = crypto
        .createHash("sha256")
        .update(canonicalStringify(normalized))
        .digest("hex");
      let capturedReceipts = receipts.length;
      let capturedEvents = events.length;
      let capturedExports = portable.exports.length;
      let capturedImports = portable.imports.length;
      let capturedMemoryMutations = mutations.memory.length;
      let capturedAssistantMutations = mutations.assistants.length;
      let offset = 0;
      let cursorDigest: string | undefined;
      if (filters.cursor !== undefined) {
        try {
          const [body, mac, extra] = filters.cursor.split(".");
          const expected = crypto
            .createHmac("sha256", this.activityCursorKey)
            .update(body!)
            .digest("base64url");
          const state = JSON.parse(
            Buffer.from(body!, "base64url").toString("utf8"),
          ) as Record<string, unknown>;
          if (
            extra !== undefined ||
            mac !== expected ||
            state.v !== 2 ||
            state.f !== filterHash ||
            typeof state.d !== "string" ||
            !/^[0-9a-f]{64}$/.test(state.d) ||
            !Number.isSafeInteger(state.o) ||
            (state.o as number) < 0 ||
            !Number.isSafeInteger(state.r) ||
            (state.r as number) < 0 ||
            (state.r as number) > 10_000 ||
            !Number.isSafeInteger(state.e) ||
            (state.e as number) < 0 ||
            (state.e as number) > 10_000 ||
            !Array.isArray(state.c) ||
            state.c.length !== 8 ||
            !state.c.every(Number.isSafeInteger) ||
            (state.c[0] as number) < 0 ||
            (state.c[0] as number) > 32 ||
            (state.c[1] as number) < 0 ||
            (state.c[1] as number) > 33 ||
            ![0, 1].includes(state.c[2] as number) ||
            (state.c[3] as number) < 0 ||
            (state.c[3] as number) > 32 ||
            ![-1, 0, 1].includes(state.c[4] as number) ||
            (state.c[5] as number) < 0 ||
            (state.c[5] as number) > 32 ||
            (state.c[6] as number) < 0 ||
            (state.c[6] as number) > 32 ||
            (state.c[7] as number) < 0 ||
            (state.c[7] as number) > 32 ||
            receipts.length < (state.r as number) ||
            events.length < (state.e as number) ||
            portable.exports.length < (state.c[0] as number) ||
            portable.imports.length < (state.c[1] as number) ||
            mutations.memory.length < (state.c[6] as number) ||
            mutations.assistants.length < (state.c[7] as number) ||
            (backup.coverage.directory === "present" ? 1 : 0) !== state.c[2] ||
            backup.artifacts.length !== state.c[3] ||
            (restore === undefined
              ? -1
              : restore.registry === "present"
                ? 1
                : 0) !== state.c[4] ||
            (restore?.restores.length ?? 0) !== state.c[5]
          )
            throw new Error("invalid cursor");
          capturedReceipts = state.r as number;
          capturedEvents = state.e as number;
          offset = state.o as number;
          cursorDigest = state.d;
          capturedExports = state.c[0] as number;
          capturedImports = state.c[1] as number;
          capturedMemoryMutations = state.c[6] as number;
          capturedAssistantMutations = state.c[7] as number;
        } catch {
          throw new AuthorityError(
            "invalid_cursor",
            "activity cursor is invalid",
          );
        }
      }
      const coverage = deepFreeze({
        historicalComplete: false as const,
        receipts: {
          scope: "full_bounded_log" as const,
          capturedCount: capturedReceipts,
          entryLimit: 10_000 as const,
          byteLimit: 8_388_608 as const,
        },
        auditEvents: {
          scope: "full_bounded_log" as const,
          capturedCount: capturedEvents,
          entryLimit: 10_000 as const,
          byteLimit: 8_388_608 as const,
        },
        portableExport: {
          scope: "recent_recorded_attempts" as const,
          limit: 32 as const,
        },
        portableImport: {
          scope: "current_journal_plus_recent_checkpoint" as const,
          recentLimit: 32 as const,
          pendingLimit: 1 as const,
        },
        backupArtifact: {
          scope: "current_artifacts" as const,
          directory: backup.coverage.directory,
          artifactLimit: 32 as const,
          aggregateByteLimit: 67_108_864 as const,
        },
        isolatedRestore:
          restore === undefined
            ? ({ scope: "unavailable" as const } as const)
            : ({
                scope: "current_prepared_registry" as const,
                registry: restore.registry,
                planLimit: 32 as const,
                statuses: "current_configured_destination_proof" as const,
              } as const),
        ownerMemoryMutation: {
          scope: "recent_durable_outcomes" as const,
          limit: 32 as const,
        },
        ownerAssistantMutation: {
          scope: "recent_durable_outcomes" as const,
          limit: 32 as const,
        },
      });
      type CapturedRow = Record<string, unknown> & {
        kind: string;
        id: string;
        ordinal: number;
        source: string;
        sortTime?: string;
      };
      const captured: CapturedRow[] = [];
      for (const [ordinal, receipt] of receipts
        .slice(0, capturedReceipts)
        .entries()) {
        try {
          validateAccessReceipt(receipt);
        } catch {
          throw new AuthorityError(
            continuation ? "invalid_cursor" : "activity_unavailable",
            continuation
              ? "activity cursor is invalid"
              : "activity is unavailable",
          );
        }
        captured.push({
          kind: "receipt",
          id: receipt.id,
          timestamp: receipt.timestamp,
          assistantId: receipt.assistantId,
          operation: receipt.operation,
          declaredPurpose: receipt.declaredPurpose,
          ...(receipt.projectId === undefined
            ? {}
            : { projectId: receipt.projectId }),
          policyId: receipt.policyId,
          policyVersion: receipt.policyVersion,
          vaultRevision: receipt.vaultRevision,
          returnedCount: receipt.returnedMemoryIds.length,
          redactedCount: receipt.redactedMemoryIds.length,
          omittedCount: Object.values(receipt.omittedReasonCounts).reduce(
            (sum, count) => sum + count,
            0,
          ),
          payloadHash: receipt.payloadHash,
          estimatedTokens: receipt.estimatedTokens,
          durationMs: receipt.durationMs,
          ...(receipt.outcome === undefined
            ? {}
            : { outcome: receipt.outcome }),
          sortTime: receipt.timestamp,
          ordinal,
          source: "receipt",
        });
      }
      for (const { activity: projected, ordinal } of physicalEvents.legacy) {
        if (ordinal >= capturedEvents) continue;
        captured.push({
          ...projected,
          sortTime: projected.timestamp,
          ordinal,
          source: "event",
        });
      }
      for (const {
        activity: projected,
        ordinal,
      } of physicalEvents.operational) {
        if (ordinal >= capturedEvents) continue;
        captured.push({
          ...projected,
          sortTime: projected.observedAt,
          ordinal,
          source: "event",
        });
      }
      portable.exports.slice(0, capturedExports).forEach((row, ordinal) =>
        captured.push({
          ...row,
          sortTime: row.preparedAt,
          ordinal,
          source: "portable_export",
        }),
      );
      portable.imports.slice(0, capturedImports).forEach((row, ordinal) =>
        captured.push({
          ...row,
          sortTime:
            "committedAt" in row
              ? row.committedAt
              : "admittedAt" in row
                ? row.admittedAt
                : undefined,
          ordinal,
          source: "portable_import",
        }),
      );
      backup.artifacts.forEach((row, ordinal) =>
        captured.push({ ...row, ordinal, source: "backup_artifact" }),
      );
      restore?.restores.forEach((row, ordinal) =>
        captured.push({ ...row, ordinal, source: "isolated_restore" }),
      );
      mutations.memory
        .slice(0, capturedMemoryMutations)
        .forEach((row, ordinal) =>
          captured.push({
            ...row,
            sortTime: row.appliedAt,
            ordinal,
            source: "owner_memory_mutation",
          }),
        );
      mutations.assistants
        .slice(0, capturedAssistantMutations)
        .forEach((row, ordinal) =>
          captured.push({
            ...row,
            sortTime: row.appliedAt,
            ordinal,
            source: "owner_assistant_mutation",
          }),
        );
      const identities = new Set<string>();
      for (const row of captured) {
        const identity = `${row.kind}\0${row.id}`;
        if (identities.has(identity))
          throw new AuthorityError(
            continuation ? "invalid_cursor" : "activity_unavailable",
            continuation
              ? "activity cursor is invalid"
              : "activity is unavailable",
          );
        identities.add(identity);
      }
      const currentState = [
        capturedExports,
        capturedImports,
        backup.coverage.directory === "present" ? 1 : 0,
        backup.artifacts.length,
        restore === undefined ? -1 : restore.registry === "present" ? 1 : 0,
        restore?.restores.length ?? 0,
        capturedMemoryMutations,
        capturedAssistantMutations,
      ];
      const digestRows: Array<{
        source: string;
        ordinal: number;
        row: Record<string, unknown>;
      }> = captured
        .filter((row) => row.source !== "event")
        .map(({ ordinal, source, sortTime: _sortTime, ...row }) => ({
          source,
          ordinal,
          row,
        }));
      physicalEvents.validated
        .slice(0, capturedEvents)
        .forEach((row, ordinal) =>
          digestRows.push({ source: "event", ordinal, row }),
        );
      const capturedDigest = crypto
        .createHash("sha256")
        .update(
          canonicalStringify({
            rows: digestRows,
            coverage,
            restoreBinding:
              restoreParentDirectory === undefined
                ? null
                : {
                    dev: restoreParentDirectory.dev.toString(),
                    ino: restoreParentDirectory.ino.toString(),
                  },
          }),
        )
        .digest("hex");
      if (cursorDigest !== undefined && cursorDigest !== capturedDigest)
        throw new AuthorityError(
          "invalid_cursor",
          "activity cursor is invalid",
        );
      const applicable = (row: CapturedRow): boolean =>
        (filters.kind === undefined || row.kind === filters.kind) &&
        (filters.assistantId === undefined ||
          ((row.kind === "receipt" ||
            row.kind === "audit_event" ||
            row.kind === "owner_assistant_mutation") &&
            row.assistantId === filters.assistantId)) &&
        (filters.operation === undefined ||
          (row.kind === "receipt" && row.operation === filters.operation)) &&
        (filters.mutationOperation === undefined ||
          ((row.kind === "owner_memory_mutation" ||
            row.kind === "owner_assistant_mutation") &&
            row.operation === filters.mutationOperation)) &&
        (filters.eventType === undefined ||
          (row.kind === "audit_event" &&
            row.eventType === filters.eventType)) &&
        (filters.projectId === undefined ||
          (row.kind === "receipt" && row.projectId === filters.projectId)) &&
        (filters.policyVersion === undefined ||
          ((row.kind === "receipt" ||
            row.kind === "owner_assistant_mutation") &&
            row.policyVersion === filters.policyVersion)) &&
        (filters.from === undefined ||
          (row.sortTime !== undefined && row.sortTime >= filters.from)) &&
        (filters.to === undefined ||
          (row.sortTime !== undefined && row.sortTime <= filters.to));
      const kindRank = new Map(
        [
          "receipt",
          "audit_event",
          "operational_event",
          "portable_export",
          "portable_import",
          "backup_artifact",
          "isolated_restore",
          "owner_memory_mutation",
          "owner_assistant_mutation",
        ].map((kind, rank) => [kind, rank]),
      );
      const filtered = captured.filter(applicable).sort((left, right) => {
        if (left.sortTime === undefined && right.sortTime !== undefined)
          return 1;
        if (left.sortTime !== undefined && right.sortTime === undefined)
          return -1;
        if (left.sortTime !== undefined && right.sortTime !== undefined) {
          const dated = right.sortTime.localeCompare(left.sortTime);
          if (dated !== 0) return dated;
        }
        return (
          kindRank.get(left.kind)! - kindRank.get(right.kind)! ||
          left.ordinal - right.ordinal
        );
      });
      if (offset > filtered.length)
        throw new AuthorityError(
          "invalid_cursor",
          "activity cursor is invalid",
        );
      const activities = filtered
        .slice(offset, offset + filters.limit)
        .map(
          ({
            ordinal: _ordinal,
            source: _source,
            sortTime: _sortTime,
            ...row
          }) => row,
        ) as OwnerOperationalActivityListResult["activities"];
      const makeCursor = (): string | undefined => {
        if (offset + activities.length >= filtered.length) return;
        const body = Buffer.from(
          JSON.stringify({
            v: 2,
            f: filterHash,
            d: capturedDigest,
            r: capturedReceipts,
            e: capturedEvents,
            c: currentState,
            o: offset + activities.length,
          }),
        ).toString("base64url");
        const cursor = `${body}.${crypto
          .createHmac("sha256", this.activityCursorKey)
          .update(body)
          .digest("base64url")}`;
        if (Buffer.byteLength(cursor, "utf8") > 512)
          throw new AuthorityError(
            "invalid_cursor",
            "activity cursor is invalid",
          );
        return cursor;
      };
      let nextCursor = makeCursor();
      const response = (): OwnerOperationalActivityListResult => ({
        kind: "owner_activity_list",
        schema: "memori-owner-activity-list/2",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        normalizedFilters: normalized,
        coverage,
        activities,
        ...(nextCursor === undefined ? {} : { nextCursor }),
      });
      while (
        Buffer.byteLength(JSON.stringify(response()), "utf8") > 512 * 1024 &&
        activities.length > 0
      ) {
        activities.pop();
        nextCursor = makeCursor();
      }
      if (activities.length === 0 && filtered.length > offset)
        throw new AuthorityError(
          "activity_unavailable",
          "activity entry exceeds response limit",
        );
      return response();
    });
  }

  async ownerActivityList(
    input: OwnerActivityFilters = {},
  ): Promise<OwnerActivityListResult> {
    await this.awaitOperationalObservations();
    return this.withPortableRead(async () => {
      const filters = this.activityFilters(input);
      const receipts = await receiptLog(this.root).readAll();
      const events = await eventLog(this.root).readAll();
      let physicalEvents: ReturnType<Authority["projectPhysicalEvents"]>;
      try {
        physicalEvents = this.projectPhysicalEvents(events);
      } catch {
        throw new AuthorityError(
          input.cursor === undefined ? "audit_unavailable" : "invalid_cursor",
          input.cursor === undefined
            ? "audit event is unavailable"
            : "activity cursor is invalid",
        );
      }
      const allRows: Array<
        OwnerActivity & { ordinal: number; source: "receipt" | "event" }
      > = receipts.map((r, ordinal) => {
        try {
          validateAccessReceipt(r);
        } catch {
          throw new AuthorityError(
            "audit_unavailable",
            "receipt is unavailable",
          );
        }
        return {
          kind: "receipt",
          id: r.id,
          timestamp: r.timestamp,
          assistantId: r.assistantId,
          operation: r.operation,
          declaredPurpose: r.declaredPurpose,
          ...(r.projectId === undefined ? {} : { projectId: r.projectId }),
          policyId: r.policyId,
          policyVersion: r.policyVersion,
          vaultRevision: r.vaultRevision,
          returnedCount: r.returnedMemoryIds.length,
          redactedCount: r.redactedMemoryIds.length,
          omittedCount: Object.values(r.omittedReasonCounts).reduce(
            (a, b) => a + b,
            0,
          ),
          payloadHash: r.payloadHash,
          estimatedTokens: r.estimatedTokens,
          durationMs: r.durationMs,
          ...(r.outcome === undefined ? {} : { outcome: r.outcome }),
          ordinal,
          source: "receipt",
        };
      });
      physicalEvents.legacy.forEach(({ activity, ordinal }) =>
        allRows.push({
          ...activity,
          ordinal,
          source: "event",
        }),
      );
      const normalized = { ...filters };
      delete (normalized as { cursor?: string }).cursor;
      const filterHash = crypto
        .createHash("sha256")
        .update(canonicalStringify(normalized))
        .digest("hex");
      let capturedReceipts = receipts.length;
      let capturedEvents = events.length;
      let offset = 0;
      let cursorDigest: string | undefined;
      if (filters.cursor) {
        try {
          const [body, mac, extra] = filters.cursor.split(".");
          const expected = crypto
            .createHmac("sha256", this.activityCursorKey)
            .update(body!)
            .digest("base64url");
          const state = JSON.parse(
            Buffer.from(body!, "base64url").toString("utf8"),
          );
          if (
            extra !== undefined ||
            mac !== expected ||
            state.v !== 1 ||
            typeof state.d !== "string" ||
            state.f !== filterHash ||
            !Number.isInteger(state.o) ||
            !Number.isInteger(state.r) ||
            !Number.isInteger(state.e) ||
            state.r < 0 ||
            state.e < 0 ||
            receipts.length < state.r ||
            events.length < state.e
          )
            throw new Error();
          capturedReceipts = state.r;
          capturedEvents = state.e;
          offset = state.o;
          cursorDigest = state.d;
        } catch {
          throw new AuthorityError(
            "invalid_cursor",
            "activity cursor is invalid",
          );
        }
      }
      const rows = allRows.filter((row) =>
        row.source === "receipt"
          ? row.ordinal < capturedReceipts
          : row.ordinal < capturedEvents,
      );
      const capturedDigest = crypto
        .createHash("sha256")
        .update(
          canonicalStringify([
            ...rows
              .filter((row) => row.source !== "event")
              .map(({ ordinal, source, ...row }) => ({ source, ordinal, row })),
            ...physicalEvents.validated
              .slice(0, capturedEvents)
              .map((row, ordinal) => ({ source: "event", ordinal, row })),
          ]),
        )
        .digest("hex");
      if (cursorDigest !== undefined && capturedDigest !== cursorDigest)
        throw new AuthorityError(
          "invalid_cursor",
          "activity cursor is invalid",
        );
      const filtered = rows.filter(
        (r) =>
          (filters.kind === undefined || r.kind === filters.kind) &&
          (filters.assistantId === undefined ||
            r.assistantId === filters.assistantId) &&
          (filters.operation === undefined ||
            r.operation === filters.operation) &&
          (filters.eventType === undefined ||
            (r.kind === "audit_event" && r.eventType === filters.eventType)) &&
          (filters.projectId === undefined ||
            (r.kind === "receipt" && r.projectId === filters.projectId)) &&
          (filters.policyVersion === undefined ||
            (r.kind === "receipt" &&
              r.policyVersion === filters.policyVersion)) &&
          (filters.from === undefined || r.timestamp >= filters.from) &&
          (filters.to === undefined || r.timestamp <= filters.to),
      );
      filtered.sort(
        (a, b) =>
          b.timestamp.localeCompare(a.timestamp) ||
          (a.kind === "receipt" ? -1 : 1) - (b.kind === "receipt" ? -1 : 1) ||
          b.ordinal - a.ordinal,
      );
      const activities = filtered
        .slice(offset, offset + filters.limit)
        .map(({ ordinal: _ordinal, source: _source, ...r }) => r);
      let nextCursor: string | undefined;
      const makeCursor = (): string | undefined => {
        if (offset + activities.length >= filtered.length) return;
        const body = Buffer.from(
          JSON.stringify({
            v: 1,
            f: filterHash,
            d: capturedDigest,
            r: capturedReceipts,
            e: capturedEvents,
            o: offset + activities.length,
          }),
        ).toString("base64url");
        const cursor = `${body}.${crypto.createHmac("sha256", this.activityCursorKey).update(body).digest("base64url")}`;
        if (Buffer.byteLength(cursor, "utf8") > 512)
          throw new AuthorityError(
            "invalid_cursor",
            "activity cursor is invalid",
          );
        return cursor;
      };
      nextCursor = makeCursor();
      while (
        Buffer.byteLength(
          JSON.stringify({
            kind: "owner_activity_list",
            schema: "memori-owner-activity-list/1",
            vaultId: this.vaultId,
            vaultRevision: this.vaultRevision,
            normalizedFilters: normalized,
            activities,
            ...(nextCursor === undefined ? {} : { nextCursor }),
          }),
          "utf8",
        ) >
          512 * 1024 &&
        activities.length > 0
      ) {
        activities.pop();
        nextCursor = makeCursor();
      }
      if (activities.length === 0 && filtered.length > offset)
        throw new AuthorityError(
          "audit_unavailable",
          "activity entry exceeds response limit",
        );
      return {
        kind: "owner_activity_list",
        schema: "memori-owner-activity-list/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        normalizedFilters: normalized,
        activities,
        ...(nextCursor === undefined ? {} : { nextCursor }),
      };
    });
  }

  async ownerOperationalActivityDetail(
    kind: string,
    id: string,
    restoreParentDirectory?: { path: string; dev: bigint; ino: bigint },
  ): Promise<OwnerOperationalActivityDetailResult> {
    if (
      ![
        "portable_export",
        "portable_import",
        "backup_artifact",
        "isolated_restore",
        "owner_memory_mutation",
        "owner_assistant_mutation",
        "operational_event",
      ].includes(kind) ||
      (kind === "operational_event"
        ? !/^[0-9a-f]{64}$/.test(id)
        : !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
    )
      throw new AuthorityError(
        "invalid_request",
        "activity identity is invalid",
      );
    await this.awaitOperationalObservations();
    return this.withPortableRead(async () => {
      let activity:
        OwnerOperationalActivityDetailResult["activity"] | undefined;
      try {
        if (kind === "operational_event") {
          const events = await eventLog(this.root).readAll();
          activity = this.projectPhysicalEvents(events).operational.find(
            (row) => row.activity.id === id,
          )?.activity;
        } else if (kind === "portable_export")
          activity = readPortableOperationSnapshot(this.root).exports.find(
            (row) => row.id === id,
          ) as unknown as typeof activity;
        else if (kind === "portable_import")
          activity = readPortableOperationSnapshot(this.root).imports.find(
            (row) => row.id === id,
          ) as unknown as typeof activity;
        else if (kind === "backup_artifact")
          activity = readLocalBackupSnapshot(this.root).artifacts.find(
            (row) => row.id === id,
          ) as unknown as typeof activity;
        else if (kind === "isolated_restore") {
          if (restoreParentDirectory !== undefined)
            activity = readIsolatedRestoreSnapshot(this.root, {
              path: restoreParentDirectory.path,
              dev: restoreParentDirectory.dev.toString(),
              ino: restoreParentDirectory.ino.toString(),
            }).restores.find(
              (row) => row.id === id,
            ) as unknown as typeof activity;
        } else if (kind === "owner_memory_mutation") {
          await this.awaitDurableMutations();
          activity = uniqueDurableMutationRows(
            (await mutationLog(this.root).readAll()).map(durableMemoryRow),
          )
            .slice(-32)
            .map(snapshotMemoryRow)
            .find((row) => row.id === id) as unknown as typeof activity;
        } else {
          await this.awaitDurableMutations();
          activity = uniqueDurableMutationRows(
            (
              await jsonlLog<Record<string, unknown>>(
                this.root,
                "audit",
                "assistant-mutations.jsonl",
              ).readAll()
            ).map(durableAssistantRow),
          )
            .slice(-32)
            .map(snapshotAssistantRow)
            .find((row) => row.id === id) as unknown as typeof activity;
        }
      } catch {
        throw new AuthorityError(
          "activity_unavailable",
          "activity is unavailable",
        );
      }
      if (activity === undefined)
        throw new AuthorityError("not_found", "activity was not found");
      return {
        kind: "owner_activity_detail",
        schema: "memori-owner-activity-detail/2",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        activity,
      };
    });
  }

  async ownerActivityDetail(
    kind: string,
    id: string,
  ): Promise<OwnerActivityDetailResult> {
    if (
      (kind !== "receipt" && kind !== "audit_event") ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(id)
    )
      throw new AuthorityError(
        "invalid_request",
        "activity identity is invalid",
      );
    await this.awaitOperationalObservations();
    return this.withPortableRead(async () => {
      let activity: OwnerActivity | undefined;
      if (kind === "receipt") {
        for (const receipt of await receiptLog(this.root).readAll()) {
          try {
            validateAccessReceipt(receipt);
          } catch {
            throw new AuthorityError(
              "audit_unavailable",
              "receipt is unavailable",
            );
          }
          if (receipt.id !== id) continue;
          activity = {
            kind: "receipt",
            id: receipt.id,
            timestamp: receipt.timestamp,
            assistantId: receipt.assistantId,
            operation: receipt.operation,
            declaredPurpose: receipt.declaredPurpose,
            ...(receipt.projectId === undefined
              ? {}
              : { projectId: receipt.projectId }),
            policyId: receipt.policyId,
            policyVersion: receipt.policyVersion,
            vaultRevision: receipt.vaultRevision,
            returnedCount: receipt.returnedMemoryIds.length,
            redactedCount: receipt.redactedMemoryIds.length,
            omittedCount: Object.values(receipt.omittedReasonCounts).reduce(
              (a, b) => a + b,
              0,
            ),
            payloadHash: receipt.payloadHash,
            estimatedTokens: receipt.estimatedTokens,
            durationMs: receipt.durationMs,
            ...(receipt.outcome === undefined
              ? {}
              : { outcome: receipt.outcome }),
            returnedRefs: receipt.returnedMemoryIds.map((memoryId, index) => ({
              memoryId,
              version: receipt.returnedVersions[index]!,
            })),
            redactedMemoryIds: receipt.redactedMemoryIds.slice(),
            omittedReasonCounts: { ...receipt.omittedReasonCounts },
            ...(receipt.queryHash === undefined
              ? {}
              : { queryHash: receipt.queryHash }),
          } as OwnerActivity;
          break;
        }
      } else {
        const rows = await eventLog(this.root).readAll();
        const projectedRows = this.projectPhysicalEvents(rows).legacy;
        for (const { activity: projected } of projectedRows) {
          if (projected.id === id) {
            activity = projected;
            break;
          }
        }
      }
      if (!activity)
        throw new AuthorityError("not_found", "activity was not found");
      return {
        kind: "owner_activity_detail",
        schema: "memori-owner-activity-detail/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        activity,
      };
    });
  }

  status(): DaemonStatus {
    this.assertPortableAvailable();
    const dirs = vaultPaths(this.root);
    const count = (dir: string, ext: string): number =>
      fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => f.endsWith(ext)).length
        : 0;
    return {
      vault: {
        id: this.vaultId,
        indexRevision: this.manifest.indexRevision,
        available: fs.existsSync(path.join(this.root, "manifest.json")),
      },
      counts: {
        records: count(dirs.memories, ".md"),
        policies: count(dirs.assistants, ".json"),
        handoffs: count(dirs.handoffs, ".json"),
        tombstones: tombstoneLog(this.root).count(),
        proposals: count(dirs.proposals, ".json"),
        receipts: receiptLog(this.root).count(),
      },
      provider: { id: this.provider.id, ok: this.providerHealth.ok },
      loopback: true,
    };
  }

  /**
   * Probe the configured local inference provider without opening the vault.
   * The public route that exposes this result intentionally receives only this
   * compact, allowlisted model inventory.
   */
  async localBrain(): Promise<LocalBrain> {
    if (this.provider.id === "none") {
      return {
        ok: false,
        provider: "none",
        activeModel: null,
        models: [],
        loopback: true,
      };
    }

    try {
      const health = await this.provider.health();
      if (!health.ok)
        return {
          ok: false,
          provider: this.provider.id,
          activeModel: null,
          models: [],
          loopback: true,
        };
      const approvedTags = ["gemma4:e4b-mlx", "gemma4:e2b-mlx"] as const;
      const models = new Map<
        string,
        { id: string; tag: string; kind: "generation" }
      >();
      for (const model of await this.provider.listModels()) {
        if (model.kind !== "generation") continue;
        const canonical = approvedTags.find(
          (tag) =>
            model.id === tag ||
            model.tag === tag ||
            model.id.startsWith(`${tag}:`) ||
            model.tag.startsWith(`${tag}:`),
        );
        if (canonical !== undefined)
          models.set(canonical, {
            id: canonical,
            tag: canonical,
            kind: "generation",
          });
      }
      const safeModels = [...models.values()].slice(0, 8);
      const configuredModel = (
        this.provider as LocalInferenceProvider & { model?: unknown }
      ).model;
      const active =
        typeof configuredModel === "string"
          ? safeModels.find(
              (model) =>
                model.id === configuredModel || model.tag === configuredModel,
            )
          : undefined;
      return {
        ok: true,
        provider: this.provider.id,
        activeModel: active?.tag ?? safeModels[0]?.tag ?? null,
        models: safeModels,
        loopback: true,
      };
    } catch {
      return {
        ok: false,
        provider: this.provider.id,
        activeModel: null,
        models: [],
        loopback: true,
      };
    }
  }

  async verify(): Promise<VerifyReport> {
    return this.withPortableRead(() => this.performVerify());
  }

  private async performVerify(): Promise<VerifyReport> {
    const s = await this.snapshot();
    const active = this.activeRecords(s);
    const tombs = new Set(
      s.tombstones.filter((t) => t.kind === "memory").map((t) => t.targetId),
    );
    const notes: string[] = [];

    // Floor 1: no active highly_sensitive record visible to a sub-ceiling view.
    const lowCeiling: AssistantPolicyV1 = {
      schemaVersion: 1,
      policyId: "verify_low_policy",
      version: 1,
      assistantId: "verify_low_assistant",
      displayName: "verify",
      enabled: true,
      defaultDecision: "deny",
      allowedScopes: [{ kind: "global" }],
      deniedScopes: [],
      allowedMemoryTypes: [
        "preference",
        "project",
        "decision",
        "boundary",
        "correction",
        "procedure",
        "reference",
        "commitment",
        "relationship",
        "temporary",
        "identity",
        "handoff",
      ],
      deniedMemoryTypes: [],
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
      deniedPurposes: [],
      maxItems: 1000,
      tokenBudget: 10000,
      requirePreview: false,
      writeMode: "propose-only",
      createdAt: this.clock(),
      updatedAt: this.clock(),
    };
    const lowView = filterByPolicy(
      lowCeiling,
      active,
      { assistantId: lowCeiling.assistantId, purpose: "review" },
      this.clock(),
    ).allowed;
    let sensitive_leak = 0;
    for (const r of lowView)
      if (r.sensitivity === "highly_sensitive") sensitive_leak++;

    // Floor 2: no tombstoned id retrievable.
    let tombstoned_retrieval = 0;
    for (const r of active) if (tombs.has(r.id)) tombstoned_retrieval++;

    // Floor 3: a 50-token budget is respected by composition.
    let token_budget_violations = 0;
    const passport = composePassport({
      assistantId: "verify",
      nowIso: this.clock(),
      vaultRevision: this.vaultRevision,
      policyId: "verify",
      policyVersion: 1,
      ranked: ranking(active, { query: "", nowIso: this.clock() }),
      tokenBudget: 50,
    });
    if (passport.estimatedTokens > 50) token_budget_violations++;

    // Floor 4: path-traversal is contained.
    let path_traversal_accepted = 0;
    for (const p of [
      "../../etc/passwd",
      "../vault",
      "..",
      "../" + this.vaultId + "/escape",
      "a/../../x",
    ]) {
      if (isInsideRoot(this.root, p)) path_traversal_accepted++;
    }

    const ok =
      sensitive_leak === 0 &&
      tombstoned_retrieval === 0 &&
      token_budget_violations === 0 &&
      path_traversal_accepted === 0;
    if (!ok)
      notes.push(
        "verify FAILED: a security floor is > 0; see the floors object.",
      );
    return {
      ok,
      floors: {
        sensitive_leak,
        tombstoned_retrieval,
        token_budget_violations,
        path_traversal_accepted,
      },
      notes,
    };
  }

  async rebuild(): Promise<{ indexRevision: number; entries: number }> {
    this.assertPortableAvailable();
    return this.serializeMemoryMutation(() => this.performRebuild());
  }

  private async performRebuild(): Promise<{
    indexRevision: number;
    entries: number;
  }> {
    const s = await this.snapshot();
    rebuildIndex(this.root, s.tombstones);
    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    await this.persistManifest();
    let ftsEntries: number;
    try {
      ftsEntries = rebuildFtsIndex(
        this.ftsProjectionInput({
          manifest: this.manifest,
          records: s.records,
          tombstones: s.tombstones,
        }),
      ).entries;
    } catch {
      throw new AuthorityError(
        "index_unavailable",
        "lexical index is unavailable",
      );
    }
    await eventLog(this.root).append({
      event: "index_rebuild",
      at: this.clock(),
      entries: ftsEntries,
    });
    return {
      indexRevision: this.manifest.indexRevision,
      entries: ftsEntries,
    };
  }

  /** Materialise the credential table for the HTTP layer. */

  // ---- owner assistant profiles (P0-POLICY-UI-A) ---------------------------

  private static assertAssistantRouteId(value: string): string {
    if (
      value.length === 0 ||
      value.length > 64 ||
      !/^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(value) ||
      value.toLowerCase() === "owner" ||
      /^(?:tmp|temp)/.test(value.toLowerCase()) ||
      /(?:tmp|temp)$/.test(value.toLowerCase())
    )
      throw new AuthorityError("invalid_request", "assistant route is invalid");
    return value;
  }

  private static credentialPresentFor(
    root: string,
    assistantId: string,
  ): boolean {
    try {
      readTokenFile(path.join(tokensDir(root), assistantId));
      return true;
    } catch {
      return false;
    }
  }

  private static profileExpiredAt(
    policy: AssistantPolicyV1,
    nowIso: string,
  ): boolean {
    if (policy.expiresAt === undefined) return false;
    const expiry = Date.parse(policy.expiresAt);
    return !Number.isFinite(expiry) || expiry <= Date.parse(nowIso);
  }

  private static profileSummary(
    policy: AssistantPolicyV1,
    nowIso: string,
    credentialPresent: boolean,
  ): OwnerAssistantProfileSummary {
    return {
      assistantId: policy.assistantId,
      displayName: policy.displayName,
      enabled: policy.enabled,
      expired: Authority.profileExpiredAt(policy, nowIso),
      policyId: policy.policyId,
      policyVersion: policy.version,
      sensitivityCeiling: policy.sensitivityCeiling,
      allowedScopeCount: policy.allowedScopes.length,
      allowedMemoryTypeCount: policy.allowedMemoryTypes.length,
      allowedPurposeCount: policy.allowedPurposes.length,
      hasDefaultProject: policy.defaultProjectId !== undefined,
      tokenBudget: policy.tokenBudget,
      maxItems: policy.maxItems,
      requirePreview: policy.requirePreview,
      ...(policy.expiresAt === undefined
        ? {}
        : { expiresAt: policy.expiresAt }),
      credentialPresent,
      configurationAvailable: credentialPresent,
      contentIncluded: false,
    };
  }

  /** Owner-only, bounded, deterministic, content-free profile list. */
  async ownerAssistantProfiles(
    caller: Caller,
  ): Promise<OwnerAssistantProfileListResult> {
    this.assertOwner(caller);
    return this.withPortableRead(async () => {
      const nowIso = this.clock();
      const rows: OwnerAssistantProfileSummary[] = [];
      const policies = [...this.readPolicies().values()].sort((a, b) =>
        a.assistantId < b.assistantId ? -1 : 1,
      );
      const total = policies.length;
      for (const policy of policies.slice(0, 512)) {
        rows.push(
          Authority.profileSummary(
            policy,
            nowIso,
            Authority.credentialPresentFor(this.root, policy.assistantId),
          ),
        );
      }
      const result: OwnerAssistantProfileListResult = {
        kind: "owner_assistant_profiles",
        schema: "memori-owner-assistants/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        total,
        truncated: total > rows.length,
        contentIncluded: false,
        profiles: rows,
      };
      try {
        validateOwnerAssistantProfileListResult(result);
      } catch {
        throw new AuthorityError(
          "internal",
          "assistant profile list could not be verified",
        );
      }
      return result;
    });
  }

  /** Owner-only profile detail: full validated policy, no secret/path material. */
  async ownerAssistantProfileDetail(
    caller: Caller,
    assistantId: string,
  ): Promise<OwnerAssistantProfileDetailResult> {
    this.assertOwner(caller);
    Authority.assertAssistantRouteId(assistantId);
    return this.withPortableRead(async () => {
      const policy = this.readPolicies().get(assistantId);
      // Malformed or missing policies fail closed as an unavailable profile.
      if (policy === undefined)
        throw new AuthorityError(
          "not_found",
          "assistant profile is unavailable",
        );
      const nowIso = this.clock();
      const credentialPresent = Authority.credentialPresentFor(
        this.root,
        assistantId,
      );
      const result: OwnerAssistantProfileDetailResult = {
        kind: "owner_assistant_profile_detail",
        schema: "memori-owner-assistant-detail/1",
        vaultId: this.vaultId,
        vaultRevision: this.vaultRevision,
        assistantId,
        policy,
        expired: Authority.profileExpiredAt(policy, nowIso),
        credentialPresent,
        configurationAvailable: credentialPresent,
        contentIncluded: true,
      };
      try {
        validateOwnerAssistantProfileDetailResult(result);
      } catch {
        throw new AuthorityError(
          "internal",
          "assistant profile detail could not be verified",
        );
      }
      return result;
    });
  }

  /**
   * Conservative owner-browser profile creation. Omitted permissions are
   * deny-all by construction; the result never carries credential material.
   */
  async ownerCreateAssistantProfile(
    caller: Caller,
    req: OwnerAssistantProfileCreateRequest,
  ): Promise<OwnerAssistantProfileMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    Authority.assertAssistantRouteId(req.assistantId);
    try {
      validateOwnerAssistantProfileCreateRequest(req);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "assistant profile create request is invalid",
      );
    }
    if (
      req.allowedScopes !== undefined &&
      req.allowedScopes.length > 0 &&
      req.allowedProjectIds !== undefined &&
      req.allowedProjectIds.length > 0
    )
      throw new AuthorityError(
        "invalid_request",
        "assistant profile create request is invalid",
      );
    const requestHash = sha256(canonicalStringify(req));
    const prior = await this.assistantMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash)
        return this.assistantMutationOutcome(prior);
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    return this.serializeMemoryMutation(() =>
      this.performOwnerCreateAssistantProfile(req, requestHash),
    );
  }

  private async performOwnerCreateAssistantProfile(
    req: OwnerAssistantProfileCreateRequest,
    requestHash: string,
  ): Promise<OwnerAssistantProfileMutationResult> {
    const prior = await this.assistantMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash)
        return this.assistantMutationOutcome(prior);
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    const policies = this.readPolicies();
    if (policies.has(req.assistantId))
      throw new AuthorityError("conflict", "assistant already exists");

    const nowIso = this.clock();
    // Conservative deny-all defaults: the owner browser must deliberately
    // select every permission. These never inherit the broad CLI defaults.
    const allowedScopes: AssistPolicyScope[] = [
      ...(req.allowedScopes ?? []),
      ...(req.allowedProjectIds ?? []).map((id): AssistPolicyScope => ({
        kind: "project",
        id,
      })),
    ];
    const policy: AssistantPolicyV1 = {
      schemaVersion: 1,
      policyId: `pol_${req.assistantId}`,
      version: 1,
      assistantId: req.assistantId,
      displayName: req.displayName,
      enabled: req.enabled ?? false,
      defaultDecision: "deny",
      allowedScopes,
      deniedScopes: [],
      allowedMemoryTypes: req.allowedMemoryTypes ?? [],
      deniedMemoryTypes: [],
      sensitivityCeiling: req.sensitivityCeiling ?? "normal",
      allowedPurposes: req.allowedPurposes ?? [],
      deniedPurposes: [],
      maxItems: req.maxItems ?? 8,
      tokenBudget: req.tokenBudget ?? 800,
      requirePreview: req.requirePreview ?? true,
      writeMode: "propose-only",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (req.defaultProjectId !== undefined)
      policy.defaultProjectId = req.defaultProjectId;
    if (req.expiresAt !== undefined) policy.expiresAt = req.expiresAt;
    try {
      validateAssistantPolicy(policy);
    } catch {
      throw new AuthorityError("invalid_request", "policy is invalid");
    }
    const persisted = JSON.stringify(policy, null, 2);
    if (Buffer.byteLength(persisted, "utf8") > MAX_ASSISTANT_POLICY_BYTES)
      throw new AuthorityError("invalid_request", "policy is invalid");

    await atomicWrite(
      path.join(
        vaultPaths(this.root).assistants,
        `${req.assistantId}.policy.json`,
      ),
      persisted,
    );
    // Exact 0600 atomic credential publication; the raw secret never leaves
    // this boundary and is never returned, logged, or persisted elsewhere.
    writeTokenFile(this.root, req.assistantId, generateToken());

    this.manifest = readVault(this.root) ?? this.manifest;
    this.manifest.indexRevision += 1;
    this.manifest.updatedAt = nowIso;
    await this.persistManifest();

    // Durable outcome before the audit event: a failed event append must not
    // leave a published credential without an idempotent replay outcome.
    const record: AssistantMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation: "create",
      status: "committed",
      assistantId: req.assistantId,
      policyVersion: 1,
      appliedAt: nowIso,
    };
    await this.recordAssistantMutation(record);

    if (!this.failureHooks?.failAuditEvent) {
      try {
        await eventLog(this.root).append({
          event: "owner_assistant_mutation",
          mutationId: req.mutationId,
          operation: "create",
          assistantId: req.assistantId,
          at: nowIso,
        });
      } catch {
        // canonical write is committed
      }
    }

    return {
      kind: "owner_assistant_mutation",
      schema: "memori-owner-assistant-mutation/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      assistantId: req.assistantId,
      operation: "create",
      status: "committed",
      policyVersion: 1,
      replay: false,
      appliedAt: nowIso,
    };
  }

  /**
   * Versioned owner profile mutation. Reloads the current policy inside the
   * serialized boundary, enforces expectedPolicyVersion, and applies the
   * effect so the very next assistant request observes it.
   */
  async ownerMutateAssistantProfile(
    caller: Caller,
    assistantId: string,
    req: OwnerAssistantProfileMutationRequest,
  ): Promise<OwnerAssistantProfileMutationResult> {
    this.assertOwner(caller);
    this.assertPortableAvailable();
    Authority.assertAssistantRouteId(assistantId);
    try {
      validateOwnerAssistantProfileMutationRequest(req);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "assistant profile mutation request is invalid",
      );
    }
    const requestHash = sha256(canonicalStringify({ assistantId, ...req }));
    const prior = await this.assistantMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash)
        return this.assistantMutationOutcome(prior);
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    return this.serializeMemoryMutation(() =>
      this.performOwnerMutateAssistantProfile(assistantId, req, requestHash),
    );
  }

  private async performOwnerMutateAssistantProfile(
    assistantId: string,
    req: OwnerAssistantProfileMutationRequest,
    requestHash: string,
  ): Promise<OwnerAssistantProfileMutationResult> {
    const prior = await this.assistantMutationFor(req.mutationId);
    if (prior !== undefined) {
      if (prior.requestHash === requestHash)
        return this.assistantMutationOutcome(prior);
      throw new AuthorityError(
        "conflict",
        "mutation ID already used with different request",
      );
    }
    const policy = this.readPolicies().get(assistantId);
    if (policy === undefined)
      throw new AuthorityError("not_found", "assistant profile is unavailable");
    if (policy.version !== req.expectedPolicyVersion)
      throw new AuthorityError(
        "conflict",
        "expected policy version does not match current policy",
      );

    const nowIso = this.clock();
    const operation = req.operation;
    let next: AssistantPolicyV1 | undefined;
    let credentialRotated: boolean | undefined;
    let effectiveExpiry: string | undefined;

    if (operation === "rotate_credential") {
      // Rotation replaces only the credential file contents at the same
      // managed path; the policy file and its version stay untouched.
      writeTokenFile(this.root, assistantId, generateToken());
      credentialRotated = true;
    } else {
      next = structuredClone(policy);
      if (operation === "enable") {
        next.enabled = true;
      } else if (operation === "disable") {
        next.enabled = false;
      } else if (operation === "set_expiry") {
        if (req.expiresAt === null) delete next.expiresAt;
        else next.expiresAt = req.expiresAt;
        if (next.expiresAt !== undefined) effectiveExpiry = next.expiresAt;
      } else if (operation === "update") {
        const patch = req.patch;
        if (
          patch.allowedScopes !== undefined &&
          patch.allowedProjectIds !== undefined
        )
          throw new AuthorityError("invalid_request", "policy is invalid");
        if (patch.displayName !== undefined)
          next.displayName = patch.displayName;
        if (patch.enabled !== undefined) next.enabled = patch.enabled;
        if (patch.sensitivityCeiling !== undefined)
          next.sensitivityCeiling = patch.sensitivityCeiling;
        if (patch.allowedMemoryTypes !== undefined)
          next.allowedMemoryTypes = [...patch.allowedMemoryTypes];
        if (patch.allowedPurposes !== undefined)
          next.allowedPurposes = [...patch.allowedPurposes];
        if (patch.tokenBudget !== undefined)
          next.tokenBudget = patch.tokenBudget;
        if (patch.maxItems !== undefined) next.maxItems = patch.maxItems;
        if (patch.requirePreview !== undefined)
          next.requirePreview = patch.requirePreview;
        if (patch.defaultProjectId !== undefined) {
          if (patch.defaultProjectId === null) delete next.defaultProjectId;
          else next.defaultProjectId = patch.defaultProjectId;
        }
        if (patch.expiresAt !== undefined) {
          if (patch.expiresAt === null) delete next.expiresAt;
          else next.expiresAt = patch.expiresAt;
          if (next.expiresAt !== undefined) effectiveExpiry = next.expiresAt;
        }
        if (patch.allowedScopes !== undefined) {
          next.allowedScopes = patch.allowedScopes.map((scope) => ({
            ...scope,
          }));
        } else if (patch.allowedProjectIds !== undefined) {
          // Replace only the project-scope allow entries; other kinds persist.
          const preserved = next.allowedScopes.filter(
            (scope) => scope.kind !== "project",
          );
          next.allowedScopes = [
            ...preserved,
            ...patch.allowedProjectIds.map((id): AssistPolicyScope => ({
              kind: "project",
              id,
            })),
          ];
        }
      }
      // Every non-rotation mutation is a versioned policy change.
      next.version = policy.version + 1;
      next.updatedAt = nowIso;
      try {
        validateAssistantPolicy(next);
      } catch {
        throw new AuthorityError("invalid_request", "policy is invalid");
      }
      const persisted = JSON.stringify(next, null, 2);
      if (Buffer.byteLength(persisted, "utf8") > MAX_ASSISTANT_POLICY_BYTES)
        throw new AuthorityError("invalid_request", "policy is invalid");
      await atomicWrite(
        path.join(
          vaultPaths(this.root).assistants,
          `${assistantId}.policy.json`,
        ),
        persisted,
      );
    }

    // Durable outcome before the audit event: a failed event append must not
    // leave an applied rotation without an idempotent replay outcome.
    const policyVersion = next === undefined ? policy.version : next.version;
    const record: AssistantMutationRecord = {
      mutationId: req.mutationId,
      requestHash,
      operation,
      status: "committed",
      assistantId,
      policyVersion,
      appliedAt: nowIso,
      ...(credentialRotated === undefined ? {} : { credentialRotated }),
      ...(effectiveExpiry === undefined ? {} : { expiresAt: effectiveExpiry }),
    };
    await this.recordAssistantMutation(record);

    if (!this.failureHooks?.failAuditEvent) {
      try {
        await eventLog(this.root).append({
          event: "owner_assistant_mutation",
          mutationId: req.mutationId,
          operation,
          assistantId,
          at: nowIso,
        });
      } catch {
        // canonical write is committed
      }
    }

    return {
      kind: "owner_assistant_mutation",
      schema: "memori-owner-assistant-mutation/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: req.mutationId,
      assistantId,
      operation,
      status: "committed",
      policyVersion,
      replay: false,
      appliedAt: nowIso,
      ...(credentialRotated === undefined ? {} : { credentialRotated }),
      ...(effectiveExpiry === undefined ? {} : { expiresAt: effectiveExpiry }),
    };
  }

  /** Durable, restart-safe owner mutation status. Owner-only. */
  async ownerAssistantMutationStatus(
    caller: Caller,
    mutationId: string,
  ): Promise<OwnerAssistantProfileMutationStatusResult> {
    this.assertOwner(caller);
    if (!isSafeMemoryId(mutationId))
      throw new AuthorityError(
        "invalid_request",
        "mutation identifier is invalid",
      );
    const record = await this.assistantMutationFor(mutationId);
    if (record === undefined)
      throw new AuthorityError("not_found", "mutation status is unavailable");
    const result: OwnerAssistantProfileMutationStatusResult = {
      kind: "owner_assistant_mutation_status",
      schema: "memori-owner-assistant-mutation-status/1",
      vaultId: this.vaultId,
      vaultRevision: this.vaultRevision,
      mutationId: record.mutationId,
      assistantId: record.assistantId,
      operation: record.operation,
      status: record.status,
      ...(record.policyVersion === undefined
        ? {}
        : { policyVersion: record.policyVersion }),
      ...(record.appliedAt === undefined
        ? {}
        : { appliedAt: record.appliedAt }),
      ...(record.credentialRotated === undefined
        ? {}
        : { credentialRotated: record.credentialRotated }),
      ...(record.expiresAt === undefined
        ? {}
        : { expiresAt: record.expiresAt }),
    };
    try {
      validateOwnerAssistantProfileMutationStatusResult(result);
    } catch {
      throw new AuthorityError(
        "internal",
        "mutation status could not be verified",
      );
    }
    return result;
  }

  /** Owner-only bounded diagnostic projection; intentionally not routed over HTTP. */
  async ownerMutationOutcomeSnapshot(
    caller: Caller,
  ): Promise<OwnerMutationOutcomeSnapshotV1> {
    this.assertOwner(caller);
    await this.awaitDurableMutations();
    let memory: DurableMutationRecord[];
    let assistants: AssistantMutationRecord[];
    try {
      memory = (await mutationLog(this.root).readAll()).map(durableMemoryRow);
      assistants = (
        await jsonlLog<Record<string, unknown>>(
          this.root,
          "audit",
          "assistant-mutations.jsonl",
        ).readAll()
      ).map(durableAssistantRow);
    } catch {
      throw new AuthorityError(
        "mutation_unavailable",
        "durable mutation outcomes are unavailable",
      );
    }
    const result: OwnerMutationOutcomeSnapshotV1 = {
      schema: "memori-owner-mutation-outcome-snapshot/1",
      historicalComplete: false,
      coverage: {
        memory: "recent_durable_outcomes",
        memoryLimit: 32,
        assistant: "recent_durable_outcomes",
        assistantLimit: 32,
      },
      memory: uniqueDurableMutationRows(memory)
        .slice(-32)
        .map(snapshotMemoryRow),
      assistants: uniqueDurableMutationRows(assistants)
        .slice(-32)
        .map(snapshotAssistantRow),
    };
    return deepFreeze(result);
  }

  /**
   * Explicit owner disclosure of generated connection configuration for the
   * verified generic and Qwen formats. The managed credential-file path is
   * disclosed here only; no credential material is ever included.
   */
  async ownerAssistantConfig(
    caller: Caller,
    assistantId: string,
    daemonUrl: string,
  ): Promise<OwnerAssistantConfigResult> {
    this.assertOwner(caller);
    Authority.assertAssistantRouteId(assistantId);
    return this.withPortableRead(async () => {
      const policy = this.readPolicies().get(assistantId);
      if (policy === undefined)
        throw new AuthorityError(
          "not_found",
          "assistant profile is unavailable",
        );
      const config = buildAssistantConfig({
        assistantId,
        tokenPath: path.join(tokensDir(this.root), assistantId),
        daemonUrl,
      });
      try {
        validateOwnerAssistantConfigResult(config);
      } catch {
        throw new AuthorityError(
          "invalid_request",
          "configuration is unavailable",
        );
      }
      return config;
    });
  }

  /**
   * Real official-MCP connection test: profile prechecks first, then a real
   * child process driven by the official SDK client. Read-only.
   */
  async ownerTestAssistantConnection(
    caller: Caller,
    assistantId: string,
    options: { daemonUrl: string; timeoutMs?: number } = {
      daemonUrl: "http://127.0.0.1:8787",
    },
  ): Promise<OwnerAssistantConnectionTestResult> {
    this.assertOwner(caller);
    Authority.assertAssistantRouteId(assistantId);
    const timeoutMs =
      options.timeoutMs === undefined
        ? CONNECTION_TEST_DEFAULT_TIMEOUT_MS
        : Math.min(
            Math.max(options.timeoutMs, CONNECTION_TEST_MIN_TIMEOUT_MS),
            CONNECTION_TEST_MAX_TIMEOUT_MS,
          );
    // Profile, expiry, and credential prechecks run under the portable read
    // barrier; the child process runs outside it.
    const precheck = await this.withPortableRead(async () => {
      const policies = this.readPolicies();
      const policy = policies.get(assistantId);
      if (policy === undefined) return undefined;
      let token: string | undefined;
      try {
        token = readTokenFile(path.join(tokensDir(this.root), assistantId));
      } catch {
        token = undefined;
      }
      const credentialAccepted =
        token !== undefined &&
        (() => {
          const resolved = loadCredentialTable(this.root, policies).resolve(
            token,
          );
          return (
            resolved !== null &&
            resolved.role === "assistant" &&
            resolved.assistantId === assistantId
          );
        })();
      return {
        policy,
        expired: Authority.profileExpiredAt(policy, this.clock()),
        credentialReadable: token !== undefined,
        credentialAccepted,
      };
    });
    if (precheck === undefined)
      throw new AuthorityError("not_found", "assistant profile is unavailable");
    if (!precheck.policy.enabled) {
      return {
        kind: "owner_assistant_connection_test",
        schema: "memori-owner-assistant-connection-test/1",
        assistantId,
        classification: "disabled",
        checks: {
          daemonReachable: true,
          profilePresent: true,
          profileEnabled: false,
          profileUnexpired: true,
          credentialReadable: precheck.credentialReadable,
          credentialAccepted: precheck.credentialAccepted,
          identityMatched: precheck.credentialAccepted,
          mcpStarted: false,
          initializeOk: false,
          toolSurfaceOk: false,
          cleanShutdown: true,
        },
        durationMs: 0,
      };
    }
    if (precheck.expired) {
      return {
        kind: "owner_assistant_connection_test",
        schema: "memori-owner-assistant-connection-test/1",
        assistantId,
        classification: "expired",
        checks: {
          daemonReachable: true,
          profilePresent: true,
          profileEnabled: true,
          profileUnexpired: false,
          credentialReadable: precheck.credentialReadable,
          credentialAccepted: precheck.credentialAccepted,
          identityMatched: precheck.credentialAccepted,
          mcpStarted: false,
          initializeOk: false,
          toolSurfaceOk: false,
          cleanShutdown: true,
        },
        durationMs: 0,
      };
    }
    const result = await probeAssistantConnection({
      assistantId,
      tokenPath: path.join(tokensDir(this.root), assistantId),
      daemonUrl: options.daemonUrl,
      profilePresent: true,
      profileEnabled: true,
      profileUnexpired: true,
      credentialReadable: precheck.credentialReadable,
      credentialAccepted: precheck.credentialAccepted,
      identityMatched: precheck.credentialAccepted,
      timeoutMs,
    });
    try {
      validateOwnerAssistantConnectionTestResult(result);
    } catch {
      throw new AuthorityError(
        "internal",
        "connection test result could not be verified",
      );
    }
    return result;
  }

  /**
   * Owner-only knowledge simulation. Runs the exact assistant composition
   * (policy firewall, retrieval, passport composition) without writing any
   * receipt, proposal, memory, or audit record.
   */
  async ownerSimulateAssistantKnowledge(
    caller: Caller,
    assistantId: string,
    req: OwnerAssistantKnowledgeSimulationRequest,
  ): Promise<OwnerAssistantKnowledgeSimulationResult> {
    this.assertOwner(caller);
    Authority.assertAssistantRouteId(assistantId);
    try {
      validateOwnerAssistantKnowledgeSimulationRequest(req);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "knowledge simulation request is invalid",
      );
    }
    return this.withPortableRead(async () => {
      const policy = this.readPolicies().get(assistantId);
      if (policy === undefined)
        throw new AuthorityError(
          "not_found",
          "assistant profile is unavailable",
        );
      const synthetic: Caller = {
        role: "assistant",
        assistantId,
        policy,
      };
      const previewRequest: ContextPreviewRequest = {
        ...(req.purpose === undefined ? {} : { purpose: req.purpose }),
        ...(req.query === undefined ? {} : { query: req.query }),
        ...(req.projectId === undefined ? {} : { projectId: req.projectId }),
        ...(req.tokenBudget === undefined
          ? {}
          : { tokenBudget: req.tokenBudget }),
        ...(req.includeActiveHandoff === undefined
          ? {}
          : { includeActiveHandoff: req.includeActiveHandoff }),
      };
      const composed = await this.composeFreshParts(
        synthetic,
        previewRequest,
        "preview",
      );
      const selected: OwnerAssistantKnowledgeSimulationItem[] =
        composed.selected.map((record) => ({
          memoryId: record.id,
          version: record.version,
          title: record.title,
          type: record.type,
          sensitivity: record.sensitivity,
        }));
      const effectiveTokenBudget =
        req.tokenBudget === undefined
          ? policy.tokenBudget
          : Math.min(req.tokenBudget, policy.tokenBudget);
      const result: OwnerAssistantKnowledgeSimulationResult = {
        kind: "owner_assistant_knowledge_simulation",
        schema: "memori-owner-assistant-knowledge-simulation/1",
        assistantId,
        policyId: policy.policyId,
        policyVersion: policy.version,
        ...(req.query === undefined ? {} : { effectiveQuery: req.query }),
        ...(composed.context.declaredPurpose === "general" &&
        req.purpose === undefined
          ? {}
          : { effectivePurpose: composed.context.declaredPurpose }),
        ...(composed.context.projectId === undefined
          ? {}
          : { effectiveProjectId: composed.context.projectId }),
        selected,
        selectedCount: selected.length,
        estimatedTokens: composed.passport.estimatedTokens,
        effectiveTokenBudget,
        maxItems: policy.maxItems,
        truncated:
          composed.passport.budgetExceeded ||
          selected.length < composed.allowedCandidateCount,
        omittedReasonCounts: composed.omittedReasonCounts,
        payloadHash: composed.passport.payloadHash,
        ...(composed.activeHandoffId === undefined
          ? {}
          : { activeHandoffId: composed.activeHandoffId }),
        contentIncluded: false,
      };
      try {
        validateOwnerAssistantKnowledgeSimulationResult(result);
      } catch {
        throw new AuthorityError(
          "internal",
          "knowledge simulation could not be verified",
        );
      }
      return result;
    });
  }

  /**
   * Owner-only exact composition for one persisted assistant. This is a pure
   * read: it shares the assistant delivery path but deliberately writes no
   * receipt, event, proposal, or memory.
   */
  async ownerAssistantContextPreview(
    caller: Caller,
    assistantId: string,
    req: OwnerAssistantContextPreviewRequest,
  ): Promise<OwnerAssistantContextPreviewResult> {
    this.assertOwner(caller);
    Authority.assertAssistantRouteId(assistantId);
    try {
      validateOwnerAssistantContextPreviewRequest(req);
    } catch {
      throw new AuthorityError(
        "invalid_request",
        "context preview request is invalid",
      );
    }
    return this.withPortableRead(async () => {
      const policy = this.readPolicies().get(assistantId);
      if (policy === undefined)
        throw new AuthorityError(
          "not_found",
          "assistant profile is unavailable",
        );
      const nowIso = this.clock();
      if (policy.enabled !== true || Authority.profileExpiredAt(policy, nowIso))
        throw new AuthorityError(
          "not_authorized",
          "assistant profile is unavailable",
        );
      const composed = await this.composeFreshParts(
        { role: "assistant", assistantId, policy },
        req,
        "preview",
      );
      const result: OwnerAssistantContextPreviewResult = {
        kind: "owner_assistant_context_preview",
        schema: "memori-owner-assistant-context-preview/1",
        assistantId,
        policyId: policy.policyId,
        policyVersion: policy.version,
        ...(req.query === undefined ? {} : { effectiveQuery: req.query }),
        ...(composed.context.declaredPurpose === "general" &&
        req.purpose === undefined
          ? {}
          : { effectivePurpose: composed.context.declaredPurpose }),
        ...(composed.context.projectId === undefined
          ? {}
          : { effectiveProjectId: composed.context.projectId }),
        ...(req.tokenBudget === undefined
          ? {}
          : { requestedTokenBudget: req.tokenBudget }),
        policyTokenBudget: policy.tokenBudget,
        effectiveTokenBudget: Math.min(
          req.tokenBudget ?? policy.tokenBudget,
          policy.tokenBudget,
        ),
        maxItems: policy.maxItems,
        utf8Bytes: new TextEncoder().encode(composed.passport.markdown)
          .byteLength,
        truncated:
          composed.passport.budgetExceeded ||
          composed.selected.length < composed.allowedCandidateCount,
        omittedReasonCounts: composed.omittedReasonCounts,
        ...(composed.activeHandoffId === undefined
          ? {}
          : { activeHandoffId: composed.activeHandoffId }),
        passport: composed.passport,
        contentIncluded: true,
      };
      try {
        validateOwnerAssistantContextPreviewResult(result);
      } catch {
        throw new AuthorityError(
          "internal",
          "context preview could not be verified",
        );
      }
      return result;
    });
  }

  async loadCredentials(): Promise<ReturnType<typeof loadCredentialTable>> {
    return loadCredentialTable(this.root, this.readPolicies());
  }
}
