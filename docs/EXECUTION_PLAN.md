# MEMORI execution plan

## Current authoritative release — 2026-09-05

**P0 COMPLETE. MVP COMPLETE.** All required product phases A–G pass. Source tests: 977/977; final named security scenario run: 39/39; source accessibility: 26/26; six browser gates, typecheck, lint, format, production smoke, and deterministic comparison of ten artifacts pass. The final audit-canary additions were verified in the 39-scenario run after the full suite. Browser coverage and scoped security limits are recorded in `release-evidence/p0-final/verification.json`.

Accepted checkpoints: D1 `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; joint UI `5ae36134b91735832b9d343e80e6c049b0c55388`; F benchmark/security `3cefc330a9963ccac45901c590e1d9261dc310b5`. This containing G commit completes the release record. Production source and artifact hashes still match the accepted browser/build evidence. The pure retrieval report correctly leaves transport/log scenarios NOT_MEASURED; the owning composite uses separately executed security assertions, with zero observed scenario violations, without claiming a leaked-byte measurement or exhaustive security coverage.

The runtime heartbeat is PAUSED, the sampler stopped with exit 0, and large local models are unloaded. User browser review is next, followed by GitHub push only after confirmation. No push has occurred. Notes are durable in the project and output files; private-vault synchronization awaits the destination and is not claimed. Optional P1 features remain backlog. All status sections below are historical and are superseded by this release decision.

## Current authoritative final F/G checkpoint — 2026-09-05

D1 remains accepted at `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; current UI checkpoint is `5ae3613` pending full-hash resolution. C2, D2, E, Policy, Context, and Activity are accepted in the final joint UI checkpoint. C2 is 25 cells + 36 synthetic cases with cleanup and Axe 0; D2 is 25 + 8; E is five viewports plus two desktop/mobile lineage journeys. Source 977/977, a11y 26/26, typecheck, lint, format, built smoke, and the ten-artifact deterministic double build all pass. Final UI evidence is in `release-evidence/ui-final/`.

F is accepted from the scoped security-scenario report and composite benchmark result; its named scenario count is zero, not a byte-level leakage measurement. The transport/log benchmark floor remains NOT_MEASURED. G validation is PASS; only final record/checkpoint and monitor closure remain. Root owns staging/commit; no push or private-vault sync is claimed.

## Historical superseded status — 2026-09-05T20:24Z

D2 is shipping-gate PASS (25 + 8, cleanup and canonical evidence). E is PASS for the recorded viewport/supersession journeys and counts. C2 must rerun the 36-case regression after the epoch/pagehide/owner-clear fixes; previous 25+34 is superseded. Resolve the transparent handoff modal (`--surface` token), finish Muse CSS correction, then complete corrected full suite, five-file format check, three benchmark security floors, and G release hardening. D1 accepted; P0 remains incomplete.

## D1 checkpoint update — 2026-09-05

D1 backup V2 + V1 compatibility backend is accepted for the local checkpoint after 7/7 daemon integration, 97/97 root verification, full typecheck, coherent build, and real HTTP restore/fresh-credential evidence; root commit/hash is pending. Next gates are C2 full 25-real + 34-synthetic completion, D2 landed-controller verification, E Terra fallback test, then F/G. P0 remains incomplete.

## Current superseding checkpoint — 2026-09-05

Use Astra orchestration, one PrimeAgent SSD local at a time, Gemini Flash Low supplementary, Terra bounded fixes, and Luna runtime/notes. D1 needs fresh independent review and checkpoint; C2 needs the corrected fault matrix and full browser gate; D2 controller integration, partial E browser evidence, F benchmark evidence, and G release hardening remain. P0 is not complete; HEAD `8d93db14f86970c0ba4a21573f338a4f429b565f` has no new commit.

## Active resumed status — 2026-09-05

This checkpoint accepts the bounded owner Handoff approval-preview API/schema/clients. C1 backend is `c41588c`, F1 harness is `f9d09a7`. Root focused preview verification passed 57/57, backend TypeScript and browser-only bundling passed, and native Terra independently accepted the core security boundary. Handoff UI remains incomplete; no UI files are part of this preview checkpoint.

C1 owner Handoff reads, durable create/revise/approve/status, atomic version history, and pre-publication capacity admission were accepted at `c41588cfa0fc90279188188f2214fe64fd7c0d63`. Parent checkpoint is `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0); Context UI and Activity UI remain accepted. P0/MVP are not complete.

Native GPT-5.6 Terra independently accepted the corrected capacity guard: primary capacity 9/9, independent padded-history 1/1, C0 security 15/15, writer/fault 10/10, and typecheck PASS. It now charges physical archive bytes and rejects before any publication changes. Root final verification after the correction passed 858/858 unique working-tree tests, 26/26 a11y, typecheck, lint, format, build, built smoke, and existing Review/Policy/Context/Activity browser gates. The total includes separate unstaged F1 harness tests; it is not a clean C1-only checkout count. See the latest entries in RELEASE_EVIDENCE.md and AGENT_LEDGER.md for attribution and limitations.

Current routing is GPT-6 Astra orchestration and GPT-5.6 Terra implementation/review fallback. Actual agy `gemini-3.8-flash-high` primary work hit individual quota; its completed edits remain attributed, and new Gemini work is paused until availability returns. No local model or new Sol/Luna/GLM dispatches. The C2 approval-preview contract is now frozen after actual Gemini planning and Terra review; C2 UI, D Recovery, E remaining Review journeys, F final benchmark evidence, and G release hardening remain required. Protected `docs/benchmark-results.json` remains unchanged and unstaged; F1 harness/artifact-policy changes are accepted in this separate checkpoint; full F/G evidence remains pending. No push or private-vault sync has occurred.

Objective: complete genuinely required remaining P0 work, preserve local-first owner authority, and stop only with accurate evidence or a documented permitted stopping condition.

Starting revision: c691cf724d6be6c24cb54347baa22d90613dcdfe; accepted A0 revision: 8568929; F0 fixture checkpoint c938a60; A1 accepted at 0be566d; B1 accepted at a5cb6d2; C0 accepted in this checkpoint; branch main.

| Task        | Phase     | Objective                                                             | Worker          | Reviewer    | Owned files                                                                    | Dependencies        | Status                                 |
| ----------- | --------- | --------------------------------------------------------------------- | --------------- | ----------- | ------------------------------------------------------------------------------ | ------------------- | -------------------------------------- |
| INIT-SEC    | Initial   | Highest security/architecture risks                                   | Sol             | Astra       | read only                                                                      | none                | read-only reports complete             |
| INIT-PLAN   | Initial   | Dependency and release gate plan (GLM 5.3 fallback)                   | Sol             | Astra       | read only                                                                      | none                | read-only reports complete             |
| INIT-IMPL   | Initial   | Smallest Context implementation boundary                              | Terra           | Sol         | read only                                                                      | none                | read-only reports complete             |
| INIT-UI     | Initial   | UI/client/test gaps (GLM 5.2 fallback)                                | Terra           | Sol         | read only                                                                      | none                | read-only reports complete             |
| INIT-ACCEPT | Initial   | Bounded acceptance audit (Qwen fallback via unavailable GLM 5.2)      | Terra           | Sol         | read only                                                                      | none                | read-only reports complete             |
| INIT-PRIV   | Initial   | Privacy/threat/recovery requirements                                  | Luna            | Sol         | read only                                                                      | none                | read-only reports complete             |
| INIT-MAP    | Initial   | Screens/routes/tests map (Turbo fallback)                             | Luna            | Astra       | read only                                                                      | none                | read-only reports complete             |
| A0          | Context   | Full payload hash and selected-assistant exact owner preview contract | Terra           | Sol / Astra | context/schema/daemon/Node+browser clients; focused tests                      | initial assignments | PASS at 8568929                        |
| A1          | Context   | Exact owner Context Passport UI                                       | Terra           | Sol / Luna  | apps/web, browser tests/gate                                                   | A0                  | PASS: root verify and Sol final review |
| B           | Activity  | Receipts and activity owner UI                                        | Terra           | Sol         | apps/web + Activity browser evidence                                           | A                   | PASS: B1 accepted                      |
| C           | Handoff   | Authoring, approval, history UI                                       | Terra / GLM 5.2 | Sol         | C0: existing loader/protocol/worker + independent test; later files per packet | B                   | PARTIAL: C0 PASS; candidate C1 blocked |
| D           | Recovery  | Portable, backup, restore, transaction UI                             | Terra           | Sol         | TBD                                                                            | initial audit       | pending                                |
| E           | Review    | Implement evidence-backed missing review journeys                     | Terra           | Sol         | TBD                                                                            | initial audit       | pending                                |
| F           | Benchmark | Intentional evidence update and deterministic fixture policy          | Terra           | Sol         | scripts/benchmark.ts, fixtures; Astra owns package.json                        | initial audit       | pending                                |
| G           | Release   | Full P0 verification and corrections                                  | Terra / Luna    | Sol / Astra | bounded per packet                                                             | A–F                 | pending                                |

Acceptance: focused tests, actual diff inspection, independent review, regression verification, accurate durable docs, exact staged files and local checkpoint per accepted slice. No push.

Historical checkpoint accepts C0 strict owner Handoff storage reads on B1 source base a5cb6d295f6e481a91f625ce0e54bd26890806de. Root verify686/686, independent15/15, accessibility26/26, all browser/built gates and ten identical artifacts passed. Next executable task is C1 contract review and bounded owner lifecycle/API/client work, after the requested usage pause. Full C and P0/MVP remain incomplete. No push.

## Current B0e contract and writer task

# B0e frozen operational-event contract

## Decision and compatibility boundary

Use the existing `audit/events.jsonl`; add no log, endpoint, backfill, status-read append, preview append, or recovery engine. The six accepted snapshot kinds remain unchanged. Add a seventh Activity v2-only kind, `operational_event`, for newly observed durable transitions. Valid transition rows are omitted from Activity v1/default and `kind=audit_event` results; v1 audit-event detail by a transition ID is `not_found`. A malformed physical transition row still fails every Activity read closed because validation precedes projection filtering.

The single physical event count continues to bind both original `audit_event` and new `operational_event` projections. The v2 cursor uses one captured `events.jsonl` prefix and one combined digest; it does not add a source count. The digest binds every validated physical entry in that captured prefix, including identical transition observations that later collapse to one public row.

## Private durable union

Add an exported `OwnerOperationalTransitionV1` branch to `BackupAuditEventV1` in `packages/audit/src/receipts.ts`. Every branch has exact keys:

- export: `{event:"owner_operational_transition",transitionId,operationKind:"portable_export",operationId,state:"published",at,planHash,outputHash}`
- import: `{event:"owner_operational_transition",transitionId,operationKind:"portable_import",operationId,state:"committed"|"cleanup_pending",at,transactionId,planHash}`
- backup: `{event:"owner_operational_transition",transitionId,operationKind:"backup_artifact",operationId,state:"published",at,artifactId,fileHash,sourceRevision,byteLength}` with `operationId===artifactId`
- restore: `{event:"owner_operational_transition",transitionId,operationKind:"isolated_restore",operationId,state:"complete"|"cleanup_pending",at,planHash,restorePlanHash,fileHash,sourceRevision}` with `operationId===planHash`

`transitionId`, every `operationId`, activity/artifact ID, and every hash is lowercase 64-hex. `transactionId` is exactly `ptx_[0-9a-f]{32}`. `at` is canonical ISO and means first observation time. Revisions are nonnegative safe integers within the owning limit; byte length is positive and no greater than the owning 64 MiB cap. Unknown fields and all paths, filenames, location/destination bindings, tokens, request hashes, content/title, record identities, request bodies, and error text are forbidden.

The audit validator recomputes:

`transitionId = sha256(canonicalJson({domain:"memori/operational-transition/1",operationKind,operationId,state}))`.

The immutable payload for duplicate comparison is the entire validated branch **excluding `at`**. If the transition ID and immutable payload match, retain the first row and its first `at`; a later observation time is not a conflict. The same transition ID with any different immutable field is conflicting evidence and must never append another row.

Reader semantics permit identical physical duplicates because best-effort writers cannot promise cross-process exactly-once. After validating the complete physical event source, group transition rows by `transitionId`: identical immutable payloads collapse to the first physical row for public projection, preserving its `at` as `observedAt` and its physical ordinal for tie ordering. Original event rows are never semantically deduplicated and retain every physical ordinal. A repeated transition ID with a different immutable payload fails the whole physical source for v1 and v2, even though valid transition rows are omitted from v1.

## Public v2 union

Add `operational_event` to `OwnerOperationalActivityKind`. Its closed branches mirror the private union after projection with these changes only: `event` is removed, `id=transitionId`, private `at` becomes public `observedAt`, and `transitionId` is not duplicated. Do not call the field `timestamp`; `observedAt` explicitly distinguishes observation from operation completion. Exact branches are:

- `{kind:"operational_event",id,observedAt,operationKind:"portable_export",operationId,state:"published",planHash,outputHash}`
- `{kind:"operational_event",id,observedAt,operationKind:"portable_import",operationId,state:"committed"|"cleanup_pending",transactionId,planHash}`
- `{kind:"operational_event",id,observedAt,operationKind:"backup_artifact",operationId,state:"published",artifactId,fileHash,sourceRevision,byteLength}` with `operationId===artifactId`
- `{kind:"operational_event",id,observedAt,operationKind:"isolated_restore",operationId,state:"complete"|"cleanup_pending",planHash,restorePlanHash,fileHash,sourceRevision}` with `operationId===planHash`

Schema, Node, and browser validators enforce all branch fields, 64-hex owning identities, the visible backup/restore equality relationships, canonical `observedAt`, selectors, list/detail requested identity, source coverage, pair `(kind,id)` uniqueness, UTF-8/response caps, and no unknown fields. Public clients do not cryptographically recompute portable owning IDs. The server has already validated the private import linkage before projection; export linkage depends on omitted private filename/location hashes and is proven at writer construction. Browser code remains synchronous and Node-free. Adding WebCrypto recomputation would make parsing async without establishing trust in the rest of a response from a malicious daemon, so it is neither necessary nor approved.

Operational events are dated by `observedAt` for v2 filtering/sorting, after existing retained operation times under the established global comparator. They never supply a completion timestamp for undated backup/restore evidence.

## Owning identity helpers

IDs are not permissive generic resource IDs:

- `portableExportActivityId({filename,locationHash,outputHash,planHash})` lives in `apps/daemon/src/portable-transaction.ts` and reuses the existing `memori-portable-export-activity-id/1` derivation. Snapshot construction calls it.
- `portableImportActivityId(transactionId)` lives there and reuses `memori-portable-import-activity-id/1`. Snapshot construction calls it.
- `backupArtifactActivityId({filename,fileHash})` lives in `packages/vault/src/backup-storage.ts`; it computes the existing filename hash internally and reuses `memori-backup-activity-id/1`. Snapshot construction calls it.
- isolated restore needs no new helper: the accepted snapshot ID is exactly validated `prepared.planHash`.

Each helper validates its existing owning input contract and performs no I/O. Authority imports these helpers and never copies a private hash domain.

The portable import derivation itself is shared below daemon ownership so the private audit validator can prove `operationId===portableImportActivityId(transactionId)` without copying the domain. Add `portableImportOperationIdentity(transactionId)` to the existing Node-only `packages/schema/src/hashing.ts`, using its `canonicalHash` and the strict `ptx_[0-9a-f]{32}` check. The schema barrel already exports this module. `packages/audit/src/receipts.ts` imports the distinctly named helper. The daemon's exported `portableImportActivityId` delegates to it, preserving its public module surface and snapshot parity. Browser code continues importing `@memori/schema/src/wire.ts` directly and never imports the Node-side hashing module.

This shared placement follows the existing dependency direction (`audit -> schema`, `daemon -> schema/audit`) and introduces no audit-to-daemon or schema-to-daemon edge. Export and backup identity helpers stay in their owning modules because their private inputs are available only at writer construction; restore remains direct `planHash` equality.

## Portable startup recovery proof

Do not add `planHash` or any proof field to public `PortableRecoveryResult`; the existing HTTP/API envelope and object spreads remain exact. Refactor the existing recovery implementation behind a narrow internal export:

```ts
interface PortableRecoveryObservation {
  result: PortableRecoveryResult;
  transition?: Readonly<{ transactionId: string; planHash: string }>;
}
recoverPortableImportTransactionsWithObservation(root, nowIso): PortableRecoveryObservation;
```

The existing `recoverPortableImportTransactions(root,nowIso)` calls the same core and returns only `.result`. The internal transition is present only when the already parsed `journal.pending` is rolled forward and the returned transaction ID matches that intent; it copies `transactionId` and `planHash` from that validated intent. It performs no optional second read. Historical completed rows, `committed:true` without `recovered:true`, cleanup-only scans, and `recovered:false` produce no transition.

Authority startup and explicit recovery use the internal envelope, immediately preserve the unchanged public result, update normal recovery state, and then make a best-effort observation. Missing proof emits nothing. Proof/event failure cannot block, change, or reject recovery.

## Reader before writer

1. **Private/public readers first:** `packages/audit/src/receipts.ts`; `packages/schema/src/wire.ts` and `validate.ts`; `packages/api-client/src/contract.ts`, `client.ts`, and `browser-owner.ts`. Add strict private validation, public union/validators, v2 selector/detail support, v1 omission behavior, and shared physical event-count coherence. No writer exists in this lane.
2. **Authority projection:** `apps/daemon/src/authority.ts` and the existing HTTP kind allowlists only. Read and strictly validate the entire bounded physical event source once. V1 maps original events and omits valid transitions. V2 maps both families, exposing `observedAt`. Detail reads the event source only, returns v2 for `operational_event`, and returns v1 `not_found` when the same transition ID is requested as `audit_event`.
3. **Owning proof helpers:** `apps/daemon/src/portable-transaction.ts` and `packages/vault/src/backup-storage.ts`, plus their existing tests. Add only pure ID helpers and the internal portable recovery observation envelope; retain all public result types.
4. **Writers last:** `apps/daemon/src/authority.ts`. Enable observation calls only after lanes 1–3 pass.

On cursor continuation, strictly validate and perform transition-conflict analysis over the complete current bounded event source before slicing to the captured physical count. An identical duplicate appended after capture is valid but excluded by the captured prefix, so the old cursor remains stable. A conflicting duplicate or malformed row appended after capture makes the whole source unavailable/invalid-cursor; it is never hidden merely because it lies beyond the captured count. For a duplicate already inside the captured prefix, the physical row remains digest-bound even though semantic projection emits only the first transition.

## Writer protocol

After durable success/status proof, Authority constructs and validates a candidate, reads and strictly validates the existing event log, finds `transitionId`, compares immutable payload excluding `at`, and either preserves the first observation, suppresses a matching duplicate, suppresses conflicting evidence, or appends once. Every read/validation/append failure is caught inside the helper and cannot change the committed operation result. Same-instance serialization provides best-effort duplicate suppression; cross-process exactly-once and lossless audit persistence are not claimed.

Observe export after publication returns; import after commit and Authority state refresh; explicit/startup portable recovery only with the internal transition proof; backup after publication returns; restore commit after success or strict error-path proof of `complete|cleanup_pending`; restore recovery after recovery plus strict status proof of those states. A later cleanup transition may emit `complete` after `cleanup_pending`. Never observe preview, admission failure, status/list/detail/snapshot reads, unknown/not-pending recovery, pre-intent rollback, or historical rows.

## Required proof

- Exact valid and hostile matrices for all private/public branches, including transition hash mismatch, non-64-hex operation IDs, invalid calendar times, relationship errors, forbidden fields, and secret/path canaries.
- Reader-before-writer test: manually seeded valid transition is accepted as v2 `operational_event`, omitted from v1/default/audit-event filter, and v1 audit detail is `not_found`; malformed transition fails both list versions closed.
- V2 list/detail parity, requested kind/ID binding, `observedAt` sorting/date filtering, pair collisions, one physical event captured count, cursor append stability/rollover/tamper/restart, and response/UTF-8 caps in Node and browser clients.
- Pure helper parity with every existing snapshot ID; invalid inputs rejected without I/O.
- Public portable recovery result has the exact old keys before and after internal proof support; no proof leaks through Authority, HTTP, Node, browser, JSON spread, or status.
- Real export/import/backup/restore successes and cleanup-pending-to-complete transitions; failed/pre-intent/unknown paths emit none.
- Startup recovered pending import emits one event using validated intent proof; clean startup and historical completed journal emit none. Event read/append failure leaves recovery success unchanged.
- Identical retry/restart with a different observation clock preserves the first `at` and appends nothing; changed immutable payload under the same ID appends nothing and leaks no detail.
- Existing audit no-follow/private-owner/8 MiB/10,000-row/partial-tail guarantees and all B0d/v1 regressions remain green.

This contract accepts only bounded observed-event infrastructure. It does not claim historical completeness, cross-process exact-once, lossless audit writes, Recovery UI, Activity UI, or whole Phase B completion.

## Reviewed integration clarifications

The full physical event source uses its existing semantic contract: legacy rows go through the accepted allowlist-project-and-validate `projectEvent`, which omits private/unknown raw metadata; new `owner_operational_transition` rows use exact-key private validation. Unknown legacy event names and malformed allowlisted fields fail closed. Cursor digest binds the complete raw legacy physical prefix, including ignored metadata, and all validated exact transition rows. Full validation still precedes every filter, captured slice and detail selection. Root full regression initially exposed four legacy failures from an overstrict raw-event validator; native Sol confirmed this compatibility correction.

Writer queue preserves synchronous startup recovery. A caught private queue reads, semantically validates the full current physical source, deduplicates/conflict-checks, then appends. Async durable actions await their own caught observation; Activity reads await already scheduled observations without scheduling new ones. Synchronous startup recovery enqueues only immutable proof and immediately returns the unchanged public result. A crash before a queued observation persists remains an explicit best-effort gap. No sync audit API or server startup await is introduced.

## Next product slice

B1 Activity UI: fresh Terra implements only apps/web/index.html, main.ts and styles.css after B0e acceptance. Independent native Sol reviewed Luna’s source map and UI state plan. A separate built-browser gate proves filters, list/detail, pagination, lock/lifecycle purge, hostile metadata, exact route counters and five viewports by five actual appearance modes. C Handoff readiness mapping completed on fresh Luna, with a separate Sol architecture opinion and source-verified root corrections; D Recovery, E remaining Review, F benchmark and G final hardening remain pending.

- Historical B1 continuity record (2026-09-05): this earlier note predates the completed native Sol browser gate and root verification. The current accepted B1 record follows immediately below.

### B1 final acceptance and next slice (2026-09-05)

The completed native Sol Activity evidence is now the current B1 browser record: 25 cells across 5 viewports × 5 actual modes, Axe 0, unknown routes 0, 23 deep cases, 63 list GETs, 10 detail GETs, zero writes, zero unknown Activity routes, zero unavailable-vault requests, real-daemon owner-read before/after receipt/audit/activity deltas 0, 11 screenshots, cleanup complete. Synthetic fixtures cover UI behavior only and are not real-backend operation integration. Terra’s source corrections are complete through typecheck/web build: initial UI, five security corrections, four pagination/busy/coverage corrections, wrapped mobile nav with visible 44px targets, and terminal cursor refusal.

Recent invocation ledger (UTC start; exact run metadata is in the projectless Worker-run-evidence output): Terra `07:17:01` implementation (`index.html`, `main.ts`, `styles.css`, typecheck/build PASS); Terra `07:26:08` UI corrections (`main.ts`, typecheck/build/raw Prettier/diff PASS); Sol `07:35:20` review (CHANGES_REQUIRED on four issues, subsequently corrected); Luna `07:35:52` edited seven continuity docs; Terra `07:37:13` pagination correction (`main.ts`, formatting/typecheck/build/diff PASS); Terra `07:47:45` mobile nav (`styles.css`, build/targeted checks/diff PASS); AGY Gemini 3.8 Flash High `07:50:12` Handoff static review (accepted bounded race cases; rejected two incorrect claims); Terra `08:05:27` terminal guard (`main.ts`, formatting/typecheck/build/diff PASS); Qwen `07:19:05` fixture audit rejected for invalid fixture kinds, identities, and relationships, then unloaded. Earlier Sol browser launch at `07:21:21` exited before page creation and is rejected as evidence. GLM 5.3 quota fallback remains Sol.

**B1 is accepted.** Root recorded verify exit 0 and second-build equality for all 10 artifacts. C0 storage/read is planned only, and C/D/E/F/G remain pending. The accepted B1 commit hash does not yet exist; exact staging/local commit awaits root final review.

## C0 final durable checkpoint — accepted storage/read slice (2026-09-05)

C0 strict owner storage/read is complete and active at the repository checkpoint. Current/history reuse the existing worker and descriptor boundary; strict `.json` candidates fail closed, assistant v1 remains exact, and history is never selected by the assistant. Owner snapshots are deeply immutable. Independent parent validation covers mode/result discriminants, arrays/order/deduplication, schema and caps, cwd identity, and private five-field metadata (`dev`, `ino`, `size`, `mtimeNs`, `ctimeNs`) within nonnegative 64-bit bounds. The existing 8 MiB raw-source cap and 8 MiB + 64 KiB worker-output cap remain unchanged and may conservatively return unavailable for large valid sources.

History supports arbitrary retained baselines only with contiguous retained versions; identical same-version precommit artifacts are excluded as no-ops, while conflicts, newer versions, gaps, and orphans fail closed. Missing legacy history is a bounded double-observed trusted empty condition and never creates directories. Reads perform no refresh, receipt/event writes, or other writes; no full-history, cross-process atomicity, or undetectable-ABA claim follows.

Exact C1 resume: review the Luna owner-Handoff map and its unapproved route/replay-DTO proposals first, then define a bounded owner writer plus Authority projections, followed by HTTP/schema/API-client/browser-client work and independent review. C1 lifecycle/API/client+UI is next; D recovery/backup, E review gaps, F benchmark policy, and G hardening remain required. P0/MVP are NOT COMPLETE.

Final checkpoint usage reading: 86% of the weekly account window used, 14% remaining. No hard limit or reset redemption. The current bounded C0 slice is verified; preserve the exact next C1 packet and take the requested clean usage pause. Earlier83% readings above remain historical.

## C1 candidate implementation and capacity blocker (2026-09-05)

### Status and verified candidate boundary

- Revision: Uncommitted candidates on accepted HEAD `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0 only). P0/MVP NOT COMPLETE.
- Implementation scope:
  - C1A: Legacy writer (Terra fallback after GLM 5.2 timeout, Luna writer faults 6 pass, root ancestor binding integration).
  - C1B: Strict owner read API, schema, Node & browser clients (GLM 5.2 Authority edits corrected for 429 quota, GLM 5.3 client work, native Luna cursor compact encoding fix).
  - C1C: Durable owner create, revise, approve, status mutations, and strict HTTP/clients (Gemini 3.8 Flash-high primary mutations, schema, clients, HTTP, security tests, backup compat).
- Root full verification (`work/resume-c1-verify-frozen.log`):
  - Exit 0: 848/848 unique tests, 26/26 a11y, typecheck, lint, format, production build, smoke (web/daemon/cli/api/mcp/backuprestore/worker).
  - Browser gates: Review 5, Policy 5, Context 25, Activity 25 passed (axe 0, unknown routes 0). Context 8 expected assistant receipts; Activity zero owner read receipt/audit/activity deltas.
  - No C2 Handoff UI gate exists yet.
  - These PASSes represent a PRE-CAPACITY-FIX candidate, NOT final C1 acceptance.

### BLOCKER: capacity review and remediation plan

- An independent native GPT-5.6 Terra read-only capacity review confirmed:
  - Writer at 1024 current files can publish a 1025th file.
  - New, replacement, or history raw 8 MiB or worker 8 MiB + 64 KiB output growth can make previously readable owner storage unavailable.
- Active capacity task: `resume-agy-handoff-capacity` assigned to Gemini 3.8 Flash-high.
- Capacity requirement: The writer MUST reject BEFORE any filesystem change, preserving exact no-op, no autoprune, and no CAS claim.
- Mandatory gate: Terra independent review/tests + root verification after freeze required before any checkpoint. No fake accepted hash or new commit.

### Storage and backup compatibility

- Current handoffs live at root `handoffs/*.json`; history at root `history/handoffs/*.vN.json` (do NOT use invented `handoffs/current` or `handoffs/history`).
- Durable mutation outcome registry: `audit/handoff-mutations.jsonl`, bounded and inspected as excluded registry alongside memory/assistant outcomes; not included in backup 1.
- Backup compatibility passed 27/27 including ownerCreateHandoff then createBackup. Full Handoff backup inclusion and restore remain Phase D.

### Next execution sequence

1. Complete capacity fix rejection logic before writer fs changes.
2. Independent Terra capacity review and test verification.
3. Root freeze verification (exit 0).
4. C2 authoritative owner approval preview: read-only exact current version/hash + target policy/ref gates metadata (client estimate insufficient).
5. C2 Handoff UI wizard, history, diff, and lifecycle gates (inheriting SignalPatchbay, 5 actual modes: light, dark, high contrast, reduced transparency, reduced motion; no `allowedMemoryTypes` requirement).
6. Phase D (Recovery/backup), Phase E (Review history gaps), Phase F (benchmark canonical evidence), Phase G (full release hardening).

## F1 harness checkpoint — 2026-09-05

Accept the benchmark harness and artifact policy only. Actual Gemini primary implementation, historical Luna independent tests, and native Terra final review passed; focused harness 3/3 and root full working-tree verification 858/858 (before C2 edits). Default `pnpm benchmark` writes ignored `.tmp/benchmark-results.json`; only explicit `benchmark:update-evidence` changes canonical evidence, and that command has not run. The fixture contains 247 pre-deletion candidates, 244 live records and 61 queries; 9 measured retrieval floors are zero with positive controls. Transport/auth/audit gates remain explicitly NOT_MEASURED, and synthetic tombstone-helper evidence is not real-vault E2E. Protected original canonical SHA remains unchanged and unstaged. Full F and G are pending.
