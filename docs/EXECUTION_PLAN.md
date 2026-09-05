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

Current accepted source: B0d operational Activity API/client slice on parent cb536da, independentSol41/41 and rootfullverify638/638/a11y26/allbrowsergates/tenartifact doublebuild PASS. Actual route details supersede the initial worker labels in the task table. No push; protected benchmark/quarantine preserved.

## Exact next task packet — B0e staged observed-event support

The first next executable action is a bounded implementation-boundary pass by fresh Codex CLI gpt-5.6-terra, independently reviewed by native gpt-5.6-sol. GLM5.3 next architecture review failed provider429 quota; nativeSol is the explicit review fallback. Root owns docs/config and final acceptance. Terra first freezes exact private/public event DTOs, safe owning-ID helper signatures and file ownership from existing source. Then implement strictreader/schema/client support and tests before enabling any success/recovery writer. Do not overlap the backendwriter lane with reader/client code until those contracts freeze.

# B0e observed operational events — next packet

## Source-backed gap

The durable operation evidence exists, but successful portable export/import, backup, and isolated restore boundaries do not currently append primary `events.jsonl` rows. Authority already owns every public mutation boundary and imports `eventLog`; `eventLog` is the existing bounded fifth audit log (10,000 entries, 8 MiB) and currently validates only generic JSON objects. Its strict supported event union and `validateBackupAuditEvent` live in `packages/audit/src/receipts.ts`; Activity projection validates that union in `apps/daemon/src/authority.ts`.

The exact success boundaries are:

- portable export: `Authority.commitPortableExport`, only after `commitPortableExportFile` returns and before returning the result (`authority.ts` portable seam). `recordPortableExportAttempt` occurs before publication and is not a success event.
- portable import: `Authority.commitPortableImport`, after `commitPreparedPortableImport` returns and manifest/cleanup state is refreshed. A returned `cleanupPending` is a committed transition, not a failed import.
- portable recovery: `Authority.performPortableRecovery`, after `recoverPortableImportTransactions` returns and Authority updates recovery/cleanup flags. Status methods and snapshot reads are excluded.
- backup: `Authority.createBackup`, after `createLocalBackup` returns an immutable `BackupPublicationV1`. `backupStatus` is excluded.
- isolated restore commit: `Authority.commitIsolatedRestore`, after `commitPreparedIsolatedRestore` succeeds, or after its error path proves a non-unknown committed status with `inspectIsolatedRestoreStatus` and returns that outcome.
- isolated restore recovery: `Authority.recoverIsolatedRestoreDestination`, after `recoverIsolatedRestore` plus strict status inspection returns a proven transition. `unknown`, `not_pending`, preview/registry recording, and `isolatedRestoreStatus` are excluded.

No production change is needed in `portable-transaction.ts`, `backup-storage.ts`, or `backup-restore.ts`; those modules remain durable operation owners. Authority is the event adapter because it has the authenticated operation, result, clock, and vault audit log.

## Event contract

Extend `BackupAuditEventV1` and `validateBackupAuditEvent` with one exact discriminated family, `event:"owner_operational_transition"`. Required common fields are:

`{event, transitionId, operationKind, operationId, state, at}`

`transitionId` is lowercase SHA-256 over canonical JSON `{domain:"memori/operational-transition/1",operationKind,operationId,state}`. It is stable across identical retry/recovery observations. `operationId` is the accepted owning snapshot activity ID when Authority can derive it from the returned/prepared durable binding; otherwise use the owning durable transaction/plan/publication ID and expose the identical derivation through one owning helper. Do not use a path, filename, destination leaf, or array ordinal. Exact branches add only content-free owning fields:

- `portable_export`: state `published`; `planHash,outputHash`.
- `portable_import`: state `committed | cleanup_pending`; `transactionId,planHash` when the recovered durable result proves both. A recovery result that cannot bind one transaction emits nothing.
- `backup_artifact`: state `published`; `artifactId,fileHash,sourceRevision,byteLength`.
- `isolated_restore`: state `complete | cleanup_pending`; `planHash,restorePlanHash,fileHash,sourceRevision` from the loaded prepared authority.

Hashes are exact lowercase 64-hex; IDs use existing safe identifier contracts; revisions/lengths are bounded owning integers; `at` is canonical ISO. Each branch has exact keys and closed state relationships. No request hash, raw filename/path, location/destination binding, token, content/title, policy body, record IDs, or error text is permitted.

An operation may produce more than one truthful transition over time, such as `cleanup_pending` followed by `complete`; each state has a distinct deterministic transition ID. Identical re-observation of the same transition must not append again.

## Activity compatibility projection

Do not project `owner_operational_transition` as the existing `audit_event` kind. Activity v1 has an exact closed event union, default v1 requests must remain byte/schema compatible, and audit-event detail is a v1 envelope. Adding the row there would make old strict clients reject a previously valid default response.

Add one v2-only operational Activity kind, recommended name `operational_event`. It is projected from the same `events.jsonl` physical source and uses public `id=transitionId`. Its exact row union mirrors the content-free transition branches above, including `kind:"operational_event"`, `operationKind`, `operationId`, `state`, `timestamp` (the event's first observation `at`), and the exact branch-specific hashes/counts. It never exposes the storage event discriminator or private authority fields. List/detail identity remains `(kind,id)`.

Default Activity v1 list continues to return only the original accepted event types. A v1 `kind=audit_event` request also excludes transition rows. An audit-event detail lookup for a transition ID returns `not_found`. V2 selection (`includeOperational=true` or `kind=operational_event`) may return transition projections, and operational-event detail uses the existing detail route with the v2 detail envelope. No new endpoint and no new log are introduced.

The strict physical event reader must recognize and validate both the original event union and the new transition union before either projection filters rows. A malformed transition anywhere in the bounded source fails the requested list closed; v1 must not silently skip malformed new rows. After full validation, the v1 projector omits valid transitions and the v2 projector maps them to `operational_event`.

This additive seventh operational kind does not conflict with the accepted six snapshot kinds: those six remain direct projections of owning snapshots, while `operational_event` is future observed evidence under ADR-005. The Activity v2 cursor still stores one captured physical `events.jsonl` count and one combined digest. Both `audit_event` and `operational_event` projections derive from that same captured prefix; do not add a ninth source count or double-count the log.

## Best-effort append and dedupe

Add one private Authority helper called only after durable success is proven. It validates/builds the exact event, reads the existing strict event log, and:

1. skips append when the same `transitionId` and canonical payload already exists;
2. treats the same `transitionId` with different payload as unavailable evidence and skips append;
3. otherwise appends once.

All read/validation/append failures are caught after the operation has committed. They never turn a successful commit or recovery into a retryable error and never alter its returned status. The helper must not recursively call status/recovery or another operation. Concurrent duplicate suppression is best effort because the current append log has no authoritative-key uniqueness; serialized Authority mutation/barrier paths prevent duplicates within one instance. Cross-process exact-once is outside this packet and must not be claimed.

Do not append from preview, list/detail/snapshot, status, failed admission, rollback before durable intent, `unknown`/`not_pending` recovery, or historical startup scanning. There is no backfill and no sixth log.

## Original decision questions (resolved in ADR007 and below)

1. **Startup portable recovery:** `recoverPortableTransactionsForStartup` uses the same success function but has no owner request. Recommended: emit only when recovery returns `recovered:true` with a transaction ID; omit “already clean/completed” observations. This records a real transition without backfill.
2. **Event time:** use the operation boundary clock for newly observed transition events. Do not present it as the artifact's retained commit time. Activity should label/project it as event observation time. For retry dedupe, canonical equality must ignore a newly generated `at` after matching deterministic `transitionId`, or reuse the durable retained time when available. Recommended: dedupe by transition ID first and preserve the first event time.
3. **Portable export identity helper:** the accepted activity ID hashes filename/location/output/plan bindings inside `portable-transaction.ts`. Recommended: export a narrow pure ID helper and reuse it in snapshot and Authority event creation, avoiding duplicate hash-domain code. If that production ownership expansion is rejected, use planHash as event `operationId` and do not claim parity with snapshot IDs.

## Ownership and tests

Smallest production ownership:

- `packages/audit/src/receipts.ts`: exact event union and validator branches.
- `apps/daemon/src/authority.ts`: deterministic transition construction, best-effort dedupe/append, and calls at the six boundaries.
- optionally `apps/daemon/src/portable-transaction.ts` only for a shared pure activity-ID helper approved by root.
- before enabling any writer, `packages/schema/src/wire.ts`, `packages/schema/src/validate.ts`, `packages/api-client/src/client.ts`, `packages/api-client/src/browser-owner.ts`, and `packages/api-client/src/contract.ts` must add the exact `operational_event` v2 union, selector/detail overload, coverage relationship, and strict parser branches. This compatibility work freezes before Authority begins appending the new event.

Focused author tests belong in a new `tests/operational-events.test.ts`, with existing `tests/audit-log.test.ts`, portable transaction, backup storage/restore, daemon HTTP, and owner Activity tests as regression suites. Independent security tests should remain separate.

Required meaningful cases:

- one real successful export, committed import, backup, restore complete, and cleanup-pending result each append one exact content-free event after durable proof;
- failed preview/commit, status/snapshot/detail/list reads, unknown recovery, and pre-intent rollback append none;
- repeated explicit recovery, identical retry, and restart observation do not duplicate the same transition ID;
- cleanup-pending then complete emits two ordered distinct transitions;
- injected event read/append failure leaves the committed result unchanged and does not invite operation retry; later identical observation may append the missing event once;
- malformed/conflicting existing transition evidence cannot leak a path/canary and cannot change committed operation results;
- validator rejects unknown keys, wrong per-kind state/fields, invalid hash/date/ID/count, secrets/paths, and a transition ID not matching its canonical tuple;
- Activity projects the new audit event through existing event rows without fabricating an operational snapshot row or changing v1 receipt behavior;
- default/v1 lists omit a valid transition, v1 audit-event filters omit it, and v1 audit-event detail by transition ID is `not_found`; old Node/browser clients continue accepting those responses;
- v2 operational-event list/detail return the exact same transition projection, reject wrong kind/ID and branch fields, and preserve one-attempt/no-echo behavior;
- a malformed transition fails both v1 and v2 list reads closed even though valid transitions are omitted from v1 projection;
- a mixed cursor with original audit events and operational events uses one captured physical event count, ignores later appends only under existing prefix rules, and never duplicates the source count;
- event reads/appends respect existing 8 MiB, 10,000-row, no-follow, private-owner, partial-tail, and response caps.

Acceptance is bounded observed-event coverage. It does not promise historical completeness, cross-process exact-once append, lossless best-effort audit writes, Recovery UI, or Activity UI completion.

Root resolution: choose v2-only operational_event per ADR007, firstobservationtime preserved on dedupe, startup records only actual recovered transactions, narrow shared pure owning-ID helper where necessary (never duplicate privatepath hash derivation in clients). Source investigation must pin exact helper signatures and returned proof fields before implementation; absence of proof means no invented observation. No new log/route/cursorstore, no historicalbackfill, no statusread events, no weaker strictreaders. Existing defaultv1responses remain exact. All strictbackup/schema/Node/browser readers precede writerenablement. Once B0e passes, B1UI still needs fullbrowsergates; this task is not wholePhaseB/P0 completion.
