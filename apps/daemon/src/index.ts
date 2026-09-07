// Public daemon surface. No side effects on import; the entry is server.ts.
export * from "./response.ts";
export {
  Authority,
  AuthorityError,
  type DeleteMemoryResult,
  type AuthorityOptions,
  type PortableFileInput,
  type PortableExportInput,
  type PortableCommitInput,
} from "./authority.ts";
export {
  PORTABLE_PLAN_SCHEMA,
  MAX_PORTABLE_PLAN_ACTIONS,
  MAX_PORTABLE_PLAN_CACHE_BYTES,
  MAX_PORTABLE_CONFLICT_SAMPLES,
  PortableTransactionError,
  type PortableAction,
  type PortablePlan,
  type PortableApproval,
  type PortableExportResult,
} from "./portable-transaction.ts";
export {
  createDaemonServer,
  type DaemonServer,
  type CreateDaemonOptions,
  isLoopbackHost,
  isLoopbackOrigin,
} from "./http.ts";
export {
  AuthError,
  loadCredentialTable,
  readTokenFile,
  writeTokenFile,
  generateToken,
  assertTokenMode0600,
  tokensDir,
  MAX_CREDENTIAL_BYTES,
  MAX_CREDENTIAL_NAME_LENGTH,
  MIN_CREDENTIAL_LENGTH,
  TOKEN_ENTROPY_BYTES,
  type AuthErrorCode,
  type Caller,
  type CredentialTable,
} from "./auth.ts";
export { runDaemon, readDaemonEnv, type DaemonEnv } from "./server.ts";
export {
  rerankOwnerMemoryRecords,
  validateOwnerMemoryRerankRequest,
  type OwnerMemoryRerankRequest,
  type OwnerMemoryRerankResult,
} from "./owner-memory-rerank.ts";
export {
  probeAssistantConnection,
  EXPECTED_ASSISTANT_TOOL_NAMES,
  CONNECTION_TEST_MIN_TIMEOUT_MS,
  CONNECTION_TEST_MAX_TIMEOUT_MS,
  CONNECTION_TEST_DEFAULT_TIMEOUT_MS,
  type AssistantConnectionProbeInput,
} from "./assistant-connection.ts";
export {
  buildAssistantConfig,
  normalizeLoopbackDaemonUrl,
  mcpEntryArgs,
  type AssistantConfigInput,
} from "./assistant-config.ts";
