# MEMORI execution plan

Objective: complete genuinely required remaining P0 work, preserve local-first owner authority, and stop only with accurate evidence or a documented permitted stopping condition.

Starting revision: c691cf724d6be6c24cb54347baa22d90613dcdfe; accepted A0 revision: 8568929; F0 fixture checkpoint c938a60; A1 accepted in this checkpoint; branch main.

| Task        | Phase     | Objective                                                             | Worker       | Reviewer    | Owned files                                               | Dependencies        | Status                                 |
| ----------- | --------- | --------------------------------------------------------------------- | ------------ | ----------- | --------------------------------------------------------- | ------------------- | -------------------------------------- |
| INIT-SEC    | Initial   | Highest security/architecture risks                                   | Sol          | Astra       | read only                                                 | none                | read-only reports complete             |
| INIT-PLAN   | Initial   | Dependency and release gate plan (GLM 5.3 fallback)                   | Sol          | Astra       | read only                                                 | none                | read-only reports complete             |
| INIT-IMPL   | Initial   | Smallest Context implementation boundary                              | Terra        | Sol         | read only                                                 | none                | read-only reports complete             |
| INIT-UI     | Initial   | UI/client/test gaps (GLM 5.2 fallback)                                | Terra        | Sol         | read only                                                 | none                | read-only reports complete             |
| INIT-ACCEPT | Initial   | Bounded acceptance audit (Qwen fallback via unavailable GLM 5.2)      | Terra        | Sol         | read only                                                 | none                | read-only reports complete             |
| INIT-PRIV   | Initial   | Privacy/threat/recovery requirements                                  | Luna         | Sol         | read only                                                 | none                | read-only reports complete             |
| INIT-MAP    | Initial   | Screens/routes/tests map (Turbo fallback)                             | Luna         | Astra       | read only                                                 | none                | read-only reports complete             |
| A0          | Context   | Full payload hash and selected-assistant exact owner preview contract | Terra        | Sol / Astra | context/schema/daemon/Node+browser clients; focused tests | initial assignments | PASS at 8568929                        |
| A1          | Context   | Exact owner Context Passport UI                                       | Terra        | Sol / Luna  | apps/web, browser tests/gate                              | A0                  | PASS: root verify and Sol final review |
| B           | Activity  | Receipts and activity owner UI                                        | Terra        | Sol         | TBD                                                       | A                   | pending                                |
| C           | Handoff   | Authoring, approval, history UI                                       | Terra        | Sol         | TBD                                                       | A                   | pending                                |
| D           | Recovery  | Portable, backup, restore, transaction UI                             | Terra        | Sol         | TBD                                                       | initial audit       | pending                                |
| E           | Review    | Implement evidence-backed missing review journeys                     | Terra        | Sol         | TBD                                                       | initial audit       | pending                                |
| F           | Benchmark | Intentional evidence update and deterministic fixture policy          | Terra        | Sol         | scripts/benchmark.ts, fixtures; Astra owns package.json   | initial audit       | pending                                |
| G           | Release   | Full P0 verification and corrections                                  | Terra / Luna | Sol / Astra | bounded per packet                                        | A–F                 | pending                                |

Acceptance: focused tests, actual diff inspection, independent review, regression verification, accurate durable docs, exact staged files and local checkpoint per accepted slice. No push.

Current executable work: accepted B0a Activity/backend and backup compatibility checkpoint, then B0b portable operational snapshot reader. Task-table worker labels are initial assignments; consult AGENT_LEDGER for actual external routes and revised ownership. Direct `agy` successfully completed a review using the selected `gemini-3.8-flash-high` route; the earlier Gemini failures were specific to OmniRoute. Backend model identity was not independently echoed by AGY.

## Exact next task packet

### Task ID

B0b-PORTABLE-OPERATION-SNAPSHOT

### Assigned model and role

GPT-5.6 Terra implementation; GPT-5.6 Sol independent security review. GLM5.3 operational source investigation and independent Sol/ Terra source opinions informed ADR-005. Root owns integration, seven orchestration docs and local checkpoint.

### Objective and dependencies

Implement the first strict owning-module portable-operation snapshot prerequisite under ADR-005. B0a and modern backup compatibility have independent PASS and root full verify570/570; source checkpoint precedes these edits. This reader is not the Activity UI or full Phase B.

### Repository and owned files

Work in /Users/parthsingh/Developer/MEMORI, main. Verify actual checkpoint HEAD before edits. Own only apps/daemon/src/portable-transaction.ts and a new tests/portable-operation-snapshot.test.ts. Read existing directly relevant portable transaction tests/helpers as needed. No schema/API/HTTP/Authority/UI/root-config changes yet. No real vault, model/global config, protected benchmark, quarantine, reset or commit actions.

### Exact contract

Export readPortableOperationSnapshot(root: string): PortableOperationSnapshotV1, with exported owning-module TypeScript types. Return a fresh deeply frozen exact object with schema memori-portable-operation-snapshot/1, historicalComplete:false, coverage {exports:recent_recorded_attempts,exportLimit:32,imports:current_journal_plus_recent_checkpoint,importRecentLimit:32,importPendingLimit:1}, exports and imports arrays. No caller-controlled limits.

Export items have exactly kind:portable_export, id (lowerhex64), state:recorded_attempt, planHash, outputHash and preparedAt. ID is SHA256 of canonical encoding {domain:memori-portable-export-activity-id/1,locationHash,filenameHash,planHash,outputHash}. Private location/filename hashes stay inside identity computation and never cross the return boundary. Stored rows precede publication, so even a matching live artifact does not change this snapshot state to committed. Preserve oldest-to-newest durable append order; maximum32.

Import items share kind:portable_import, id, transactionId and planHash. ID is SHA256 of canonical {domain:memori-portable-import-activity-id/1,transactionId}. Pending adds state:pending, preparedAt, admittedAt. Proven current intent+commit adds state:committed or cleanup_pending plus preparedAt, admittedAt, committedAt, using existing stage proof for cleanup state. Compacted outcomes add only state:compacted_outcome; omit all times consistently, including the checkpoint anchor, rather than implying times for generic retained outcomes.

Expand checkpoint recentOutcomes in durable order, then subsequent rows; current pending last. Dedupe identical overlapping transaction IDs, keeping the richer current projection without moving first-seen order. The same transaction ID with conflicting plan hash fails; different transaction IDs sharing a plan hash remain legal. Keep the most recent32 completed evidence items after semantic dedupe plus at most one pending; total maximum33. Require uniqueness of opaque export IDs and import transaction IDs, rejecting conflicting evidence.

### Storage/security behavior

Reuse portableExportOutcomeState and parseImportJournal inside their owning module, plus existing transactionStagePresent. No generic hidden journal parser elsewhere, new log, event writer, recovery or cleanup. Any malformed/noncanonical/conflicting/unavailable authority throws existing sanitized PortableTransactionError with no partial arrays or raw input/path echo. No directory, leaf, locationHash, filenameHash, action/conflict body, source/destination hashes or request content in result. Read leaves source bytes/stage inventory unchanged. Clone/freeze all nested containers/items.

### Acceptance and commands

Meaningful synthetic tests: pre-publication or failed-publication export remains recorded_attempt; stable opaque ID and differing private bindings; no secret fields/path leakage; pending/current committed/cleanup state; compacted outcomes no fabricated timestamps; same plan with different transaction IDs; overlap dedupe and conflicting same-ID rejection; retention32+1; malformed/noncanonical/over-limit fail-closed; immutable/fresh result and read-only byte/inventory proof. Use existing deterministic fixture clocks and finally cleanup.

Run typecheck and focused portable transaction plus new reader tests with numeric runAll exit, then independent Sol diff/test review. Raw-format exact owned files with prettier.format(input,{filepath}) defaults; do not use global format or CLI-config resolution. Root runs appropriate regression after PASS; no worker commits.

### Required return

Actual implementation, exact files, numeric test counts/exits, independent-review readiness and residual limits. No API/UI/whole-Phase-B PASS claim. Preserve existing working state on context limit and return exact remaining correction packet.
