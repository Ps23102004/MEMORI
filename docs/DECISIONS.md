# MEMORI engineering decisions

## Current authoritative release — 2026-09-05

**P0 COMPLETE. MVP COMPLETE.** All required product phases A–G pass. Source tests: 977/977; final named security scenario run: 39/39; source accessibility: 26/26; six browser gates, typecheck, lint, format, production smoke, and deterministic comparison of ten artifacts pass. The final audit-canary additions were verified in the 39-scenario run after the full suite. Browser coverage and scoped security limits are recorded in `release-evidence/p0-final/verification.json`.

Accepted checkpoints: D1 `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; joint UI `5ae36134b91735832b9d343e80e6c049b0c55388`; F benchmark/security `3cefc330a9963ccac45901c590e1d9261dc310b5`. This containing G commit completes the release record. Production source and artifact hashes still match the accepted browser/build evidence. The pure retrieval report correctly leaves transport/log scenarios NOT_MEASURED; the owning composite uses separately executed security assertions, with zero observed scenario violations, without claiming a leaked-byte measurement or exhaustive security coverage.

The runtime heartbeat is PAUSED, the sampler stopped with exit 0, and large local models are unloaded. User browser review is next, followed by GitHub push only after confirmation. No push has occurred. Notes are durable in the project and output files; private-vault synchronization awaits the destination and is not claimed. Optional P1 features remain backlog. All status sections below are historical and are superseded by this release decision.

## Current authoritative final F/G checkpoint — 2026-09-05

D1 remains accepted at `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; current UI checkpoint is `5ae3613` pending full-hash resolution. The final joint UI checkpoint accepts C2, D2, and E in their recorded scopes: C2 covers 25 cells plus 36 synthetic cases with cleanup complete and Axe 0; D2 covers 25 cells plus 8 synthetic cases; E covers five viewports and two desktop/mobile lineage journeys with comparison reads 11 and the recorded route/read/mutation/status/CSRF evidence. Policy, Context, and Activity gates also passed. Shared main/styles integration is accepted.

Final evidence is under `release-evidence/ui-final/`. Source tests are 977/977 (`work/g-full-tests-final.log`), a11y is 26/26, typecheck/lint/format pass, built smoke passes, and the deterministic ten-artifact double-build comparison passes. Visual adjudication is PASS: the surface token correction is verified, review scroll focus ends at 1440px (`856/1116`) and 390px (`880/1140`, client 260), with no clipping defect.

F is accepted by `release-evidence/security-scenarios/report.json` and owning composite `release-evidence/benchmark-final/result.json`: named violating scenarios observed are 0 across the executed scenario groups. That zero counts named assertions only; it is not a leaked-byte count or exhaustive production-log claim. The pure benchmark transport/log floor remains NOT_MEASURED. G validation is PASS, with final record/checkpoint and monitor closure still pending. Historical superseded statuses remain preserved; no private-vault sync claim is made.

## Historical superseded status — 2026-09-05T20:24Z

D1 remains accepted at `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`. D2 full shipping run passes 25 cells + 8 synthetic cases with cleanup verified; canonical evidence is `docs/release-evidence/recovery-ui/browser-gate.json` and log `work/local-d2-browser-eight.log`. E passes five viewports plus two desktop/mobile supersession journeys, zero Axe violations, and the recorded comparison/list/detail/history/create/mutation/status/CSRF counts in `work/local-e-browser-lineage-final.log`; lineage evidence is separately under `docs/screenshots/web-f1c/browser-gate.json`.

C2’s earlier 25+34 PASS is superseded: Gemini High found a post-list `resolveOutcome` epoch race; root’s small guard passed follow-up review, but the added pagehide/owner-clear regression (36 total) has not run. Do not mark C2 complete. Local Muse CSS correction is active; Luna found a transparent handoff modal from undefined `--surface` token and root is awaiting corrected proof. Terra fixed two stale global-dialog assertions; a corrected full suite is running. Last full result remains 974/976; lint/typecheck pass, format check has five outstanding files. Benchmark has three unmeasured security floors; F/G remain. No reset or vault sync.

## D1 checkpoint update — 2026-09-05

D1 is accepted for the local checkpoint, backend only: `work/local-d1-daemon-integration.log` is 7/7 PASS, root verification is 97/97 exit 0, full typecheck and coherent build pass. Coverage includes real HTTP restore with fresh credentials. The initial AGY V1 review was FAIL, but adjudication re-evaluated the exact guards and withdrew both findings; preserve that history, alongside Ornith’s limited-scope PASS. Commit hash remains pending root.

C2 has 34/34 synthetic PASS with explicit coverage `false` across zero viewports; the full 25-real + 34-synthetic gate is active and not passed. D2 controller is now landed with typecheck/build PASS; Muse view/CSS landed. Initial Gemini Low gate was rejected for wrong routes/false axe PASS; Flash High remains under review. Local Muse comparison helper was rejected as invalid async and not run; Terra fallback is active.

## Current superseding checkpoint — 2026-09-05

HEAD remains `8d93db14f86970c0ba4a21573f338a4f429b565f`; no commit or push. Routing is Astra orchestration, PrimeAgent SSD locals one at a time, agy Gemini 3.8 Flash Low supplementary, Terra small fixes, and Luna runtime/notes. Older no-local/quota-paused statements are historical.

D1 backup V2 plus V1 compatibility is candidate-only: 97/97 focused, coherent build/typecheck PASS, Gemini repaired the 4/4 V1 baseline with fifth restart/source-absent and populated-history/tombstone coverage; fresh independent review remains pending. Ornith security fragments are limited-scope PASS, not full security PASS. C2 traversed 25 real cells then fault-matrix failure; Terra hidden-lock repair is in focused rerun. D2 client 41 focused PASS; Muse recovery view and E hooks landed, controller/browser evidence remain incomplete. F/G remain; P0 incomplete.

## Active resumed status — 2026-09-05

This checkpoint accepts the bounded owner Handoff approval-preview API/schema/clients. C1 backend is `c41588c`, F1 harness is `f9d09a7`. Root focused preview verification passed 57/57, backend TypeScript and browser-only bundling passed, and native Terra independently accepted the core security boundary. Handoff UI remains incomplete; no UI files are part of this preview checkpoint.

C1 owner Handoff reads, durable create/revise/approve/status, atomic version history, and pre-publication capacity admission were accepted at `c41588cfa0fc90279188188f2214fe64fd7c0d63`. Parent checkpoint is `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0); Context UI and Activity UI remain accepted. P0/MVP are not complete.

Native GPT-5.6 Terra independently accepted the corrected capacity guard: primary capacity 9/9, independent padded-history 1/1, C0 security 15/15, writer/fault 10/10, and typecheck PASS. It now charges physical archive bytes and rejects before any publication changes. Root final verification after the correction passed 858/858 unique working-tree tests, 26/26 a11y, typecheck, lint, format, build, built smoke, and existing Review/Policy/Context/Activity browser gates. The total includes separate unstaged F1 harness tests; it is not a clean C1-only checkout count. See the latest entries in RELEASE_EVIDENCE.md and AGENT_LEDGER.md for attribution and limitations.

Current routing is GPT-6 Astra orchestration and GPT-5.6 Terra implementation/review fallback. Actual agy `gemini-3.8-flash-high` primary work hit individual quota; its completed edits remain attributed, and new Gemini work is paused until availability returns. No local model or new Sol/Luna/GLM dispatches. The C2 approval-preview contract is now frozen after actual Gemini planning and Terra review; C2 UI, D Recovery, E remaining Review journeys, F final benchmark evidence, and G release hardening remain required. Protected `docs/benchmark-results.json` remains unchanged and unstaged; F1 harness/artifact-policy changes are accepted in this separate checkpoint; full F/G evidence remains pending. No push or private-vault sync has occurred.

## ADR-001 — Explicit worker fallbacks (2026-09-05T01:40:11.708211+00:00)

- Problem: the requested GLM 5.3, GLM 5.2, Qwen 3.8 27B and GLM 5 Turbo identifiers are absent from the callable collaboration model roster.
- Options considered: supported fallback workers; pretending unsupported models ran; orchestrator implementation.
- Evidence: collaboration.spawn_agent exposes gpt-5.6-sol, gpt-5.6-terra, gpt-5.6-luna (plus Astra and GPT-5.5), with four total concurrent slots.
- Models consulted: none yet; initial assignments follow.
- Decision: use the user-specified fallback matrix; retain seven distinct focused initial assignments across available workers. Current user routing supersedes the older cloud-only/Qwen-skipped historical instruction in ORCHESTRATION_STATE.
- Why chosen: explicit user-authorized fallbacks preserve real implementation and independent review.
- Rejected alternatives: fake invocations; unsupported model IDs; Astra becoming primary implementer.
- Security/privacy consequences: no production boundary change; synthetic fixtures only.
- Reversibility: route future tasks to requested workers if callable.
- Tests/evidence required: actual agent IDs, outputs, test evidence and review verdicts in AGENT_LEDGER.
- Status: adopted for initial native dispatch; scope corrected by ADR-003 below.

## ADR-002 — Correct Context integrity before UI (2026-09-05T01:45:22.728690+00:00)

- Problem: Exact Context/stable hash remains PARTIAL; current hash covers refs and policy/vault versions, not delivered text. Browser has no selected-assistant exact preview route.
- Current implementation/evidence: packages/context/src/passport.ts computePassportHash and composePassport; Authority.composeFreshParts and ownerSimulateAssistantKnowledge; content-free simulator and hardened assistant preview already exist.
- Options considered: reuse owner /v1/preview; widen simulator; dedicated owner exact preview using existing compiler.
- Models consulted: Terra INIT-IMPL/UI/ACCEPT (implementation opinion), Sol INIT-SEC/PLAN (independent security opinion), Luna INIT-PRIV/MAP (route/privacy research).
- Decision: implement A0 first: hash full canonical stable delivered semantics and add dedicated selected-assistant owner context-preview, reusing composeFreshParts. Keep content-free simulator contract. Resolve volatile time metadata explicitly before accepting parity. Then implement A1 composer.
- Why chosen: smallest additive owner disclosure contract and necessary integrity correction; avoids duplicating policy/retrieval and receipt side effects.
- Rejected alternatives: reference-only hash with UI; browser-side hashing/ranking/policy; broad compiler rewrite; widening simulator to expose content.
- Security/privacy consequences: authenticated owner explicitly requests exact approved context under selected assistant policy; owner preview appends no receipt; assistant access retains receipts. Strict CSRF and unknown-field rejection; four MCP tools unchanged.
- Reversibility: additive route is reversible; hash change is observable and needs regression/compatibility evidence. Existing receipts are historical records, not rewritten.
- Regression risks: consumer hash expectations, volatile generatedAt/ageDays, byte/token caps, hidden-item noninterference, browser response parsing.
- Tests/evidence required: full content/input hash sensitivity; deterministic equivalent-snapshot output; owner/assistant/MCP parity; receipt distinction; denial/spoof/CSRF; whole-item limits; strict clients.
- Status: A0 accepted at8568929; A1 accepted after final root verify and Sol review.

### ADR-002 security resolution

Sol A0-ARCH independently approved removing volatile Generated/generatedAt/ageDays from delivered passport semantics; server time remains internal for ranking/expiry. Hashing volatile delivered data would defeat recomposition parity, while excluding it from hashing would leave delivered semantics unauthenticated. Terra is authorized to adjust the existing MCP timestamp-normalization test to assert true parity. The hash uses a versioned canonical projection.

## ADR-003 — Explicit external worker routes and model visibility

- Date: 2026-09-05 UTC.
- Problem: native-only discovery incorrectly implied GLM and Qwen were unavailable, and generic subagent labels hid actual models.
- Options considered: native fallbacks alone; user's installed GLM and Prime wrappers plus native Codex workers.
- Evidence: Luna read-only discovery verified installed glm→Claude Code→z.ai and prime-agent→explicit lmstudio local model configuration. User explicitly requested these routes.
- Models consulted: Luna for safe CLI/config discovery; Astra integrates and checks returned metadata.
- Decision: use `glm` with exact GLM IDs; use Prime with explicit local provider/model; retain native Sol/Terra/Luna and Astra. Prefix new native names with model ID and maintain user-facing roster for old names/external runs. Do not silently fall back or claim successful work from timeout/preamble responses.
- Why chosen: honors actual installed routes and makes model use verifiable.
- Rejected alternatives: treating native roster omission as CLI unavailability; renaming external work as native subagents; inferring identity from model self-report.
- Security/privacy consequences: supplied synthetic repository excerpts only for these CLI tasks; no built-in/MCP tools, no credential prints, no global settings changes/downloads. Root controls integration of proposed patches.
- Reversibility: invocation-scoped flags only; no installed configuration mutation.
- Tests/evidence required: timestamp/runner/requested ID, CLI reported model metadata when present, accepted result, independent patch tests/review. Keep incomplete attempts in ledger.
- Status: routing verified; result acceptance tracked per invocation.

## ADR-004 — Incremental Activity contract over existing audit authorities

- Date: 2026-09-05 UTC.
- Problem: PhaseB requires receipts, project/policy-version filters, primary events, mutation outcomes and backup/portable/restore/recovery history. Only receipts currently have a complete strict list source. Generic events cannot be serialized safely; operational journals lack complete timestamped historical streams.
- Options: receipt-only UI treated as complete; one large cross-transaction rewrite; explicit prerequisites over existing authorities followed by operational extensions and UI.
- Evidence: Terra B0 implementation and operational audit maps; Sol architecture/addendum and explicit sequencing approval; actual existing source definitions, not earlier GLM taxonomy guesses.
- Models consulted: Terra implementation opinion; Sol independent security architecture; GLM5.3/Turbo initial planning inputs were narrowed after factual corrections.
- Decision: B0a additive strict owner list/detail/filter over validated receipts and nine allowlisted current primary event kinds. Preserve legacy receipt API. B0b adds durable operational events/projections and backup validation compatibility; B0c adds mutation-outcome/recovery sources; B1 implements complete UI after contracts. B0a alone is PARTIAL for PhaseB.
- Cursor: version, normalized filter hash, receipt/event snapshot counts, combined validated-prefix digest, last sort tuple and HMAC; per-Authority random key,≤512UTF8bytes. Revalidate captured prefixes; permit later appends but reject replacement/truncation/reordering/compaction/filter mismatch/tampering. Restart invalidates old cursors with fixed invalid_cursor; never silently restart pagination. Later sources can version internal opaque cursor format without replacing API.
- Privacy: explicit DTO construction only; recognized main events validate required fields then ignore unprojected extras; unknown/malformed rows fail entire read with sanitized error. No query text, memory bodies, credentials, private paths or raw request bodies. Historical project/policy filters use persisted fields only. Owner reads append nothing and selected assistant state never controls owner authentication.
- Rejected: declaring receipt-only scope complete; new audit engine; raw generic event spreads; inferring historical values from current objects; writing preview events to fake coverage; seven-source verbose cursor vector that exceeds fixed encoded bound.
- Operational constraint: B0b must atomically expand all readers/projections and backup event validation before first emission of a new discriminator. Append operational events only at existing durable boundaries, never fabricate older history or filesystem timestamps. No audits for read-only previews; completeness starts at the migration checkpoint for newly durable events.

## ADR-005: Bounded operational evidence and transaction-safe observation

- Status: accepted with explicit limits after independent Sol source review and GLM 5.3 source investigation. Not an implementation PASS.
- Existing facts: mutation outcomes, portable import/export journals and prepared restore registries are bounded. Backup artifacts and restore outcomes have no authoritative completion timestamp. Existing validated status readers belong to their storage modules. Some older compacted import outcomes retain only IDs. These sources cannot prove complete operational history.
- Decision: first add exact, bounded, content-free snapshot projections in the owning modules; compose them into owner Activity with per-source coverage such as recent outcomes, current artifacts, bounded events or unavailable. Missing times remain absent and are visibly labeled. Never parse hidden journals in Activity, infer historical fields from current policy, fabricate backfill, or claim lossless/compliance auditing.
- Future observations use the existing primary event log, after every strict reader and backup validator understands the new shape. Do not add a sixth audit leaf or a separate operations engine. Append only after a proven commit/recovery result; failure to record a presentational event must not turn committed work into a retryable failure. Preview and status reads append nothing. A real observation time, if added, must be distinguished from authoritative completion time. Event gaps caused by crash, retention or capacity remain disclosed.
- Identity: memory/assistant outcome keys use mutation ID. Portable imports use transaction ID, not plan hash alone. Distinct current, un-compacted transactions may share a plan hash; existing checkpoint compaction intentionally coalesces a repeated plan hash to its newest retained outcome, and checkpoint validation preserves that invariant. Restore keys bind plan hash and proven transition so committed and cleanup-complete are distinct while repeated observation collapses. Artifact/export keys digest the owning module's durable hash/identity tuple; private location components never cross the API. Reject conflicting duplicates; do not manufacture epochs for states the source cannot distinguish.
- Required prerequisite fix: record the assistant mutation outcome immediately after canonical/token/policy publication, before a best-effort primary event append. Replay of the same rotation mutation must not rotate again or return token material. This removes an audit-failure retry hazard; the existing swallowed outcome-write failure remains a documented crash-persistence limit.
- Authorization: bodyless authenticated owner GET uses existing bearer/Host/Origin rules; no new CSRF ceremony. Mutations retain their existing CSRF requirements. Strict exact DTOs and fixed response bounds remain mandatory.
- Rejected GLM suggestions: a sixth excluded operations.jsonl, generic hidden-journal parsing, separate duplicate Activity API, GET CSRF by analogy, and the incorrect claim that owner mutation-status endpoints do not exist.
- Sequence: strict owning-module projections and hostile/retention tests; composed bounded Activity source coverage; assistant outcome ordering/replay regression; exact future primary event schemas before any writer/recovery changes; complete B1 UI with clear coverage and real-browser evidence. Phase B remains incomplete until those required slices pass.
- Reversibility: additive API; invocation-local cursors. Operational writers are a separate reviewed checkpoint because they affect durable state.
- Evidence required: authorization, exact parsing/filters, bounded responses, prefix snapshots, restart invalidation, hostile projection canaries, no read mutations, backward compatibility; independent Sol review and actual tests. FullPhaseB waits for B0b/B0c/B1 and browser evidence.
- Status: Sol approves B0a for implementation; new heavy work held pending Luna RAM preflight. No B0 code written yet.

### ADR-005 follow-up: mutation replay retention prerequisite

Sol's first duplicate-row recommendation assumed IDs remained cached. Astra challenged eviction; Sol's follow-up confirmed that terminal maps evict after 512 entries without consulting durable outcomes on cache misses. An old retry can therefore execute again, and startup loads all rows before a later eviction cliff. This is a preexisting replay gap, not evidence that every duplicate is hostile corruption.

Before exposing mutation snapshots, the owning Authority module must share strict bounded durable parsing with a serialized cache-miss lookup. Matching request binding replays; a different binding conflicts. Exact identical legacy duplicates may be semantically deduplicated; differing request or outcome data for one ID fails closed. No dormant pending-to-terminal state machine is invented. requestHash remains private. Outcome disk-write/crash gaps remain explicitly outside complete-history claims.

Independently, GLM 5.2 owns the narrow assistant publication-order correction: record the outcome after successful effects and before a best-effort primary event append. Sol will separately verify failed-event credential rotation replay across restart. The ordering correction does not by itself fix eviction or make best-effort outcome writes lossless.

### B0b acceptance boundary

Accept the independent70/70 snapshot gate and60/60 assistant ordering gate with root604/604 and built smoke. Keep snapshot coverage explicit and finite; restored leaf identity validation uses the actual initial strict read identity, and absence checks re-probe both possible missing ancestors. Test path alias/mock mistakes belong in test instrumentation; production keeps normal filesystem imports. No UI completion or full atomic filesystem snapshot claim follows from this internal-reader checkpoint.

## ADR-006 — compatible operational Activity composition (planned, not shipped)

Sol's source-backed design establishes that existing Activity /1 requires timestamps and strict clients reject additive unknown shapes. Preserve existing /1 list/detail behavior and legacy receipts unchanged. An explicit includeOperational=true or an operational kind opts into /2; explicit false combined with an operational kind is invalid. The six added kinds are portable_export, portable_import, backup_artifact, isolated_restore, owner_memory_mutation, owner_assistant_mutation. Reuse accepted owning snapshots; no generic hidden-file parsing, recovery, or status calls per Activity row.

Keep retained source-specific times only. Sort dated rows by the applicable committedAt, admittedAt, preparedAt, or appliedAt (existing receipt/event timestamp unchanged), then fixed kind rank and source order; place undated rows afterwards. Date-filtered responses exclude undated rows. Never invent a backup/restore/compacted-import time. Use kind+id composite identity and exact same row projection on detail. Existing receipt-only detail enrichment stays unchanged. Filters retain source meaning; an inapplicable filter does not infer missing project, policy or assistant associations.

Return exact coverage with each source's real current/recent/bounded semantics and historicalComplete:false. An unconfigured restore capability is explicitly unavailable and contributes no restore rows; a configured reader failure fails the whole requested operational response closed. Pass the already bound runtime restore capability as a trusted internal Activity argument, never a browser path or root-derived fallback. Existing owner bearer/Host/Origin gates apply; bodyless GET adds no CSRF ceremony.

Version /2 cursor while retaining /1 support. Bind normalized filters, per-source captured counts and ONE combined projection-prefix digest in the existing bounded HMAC cursor; eight separate hex digests would exceed the512-byte encoded cursor budget. Append-only sources may continue only while the captured exact prefix/window can be reconstructed; suffix rollover or changed captured data invalidates. Current backup artifact inventory and restore-state changes invalidate the operational cursor, including additions; no silent page-one fallback. Keep response512KiB, limit1..100, exact DTO validation in both clients and whole-row pagination. Subsequent implementation must prove actual cursor size and no partial evidence leakage.

This ADR is a next-slice contract, not Activity API/UI acceptance. Future observed-operation events under ADR-005 remain a separate requirement; reads never append those events. B0c durable mutation replay/reader acceptance precedes this wiring.

### B0c acceptance and residual boundary

Accept strict current-writer outcome matrices, canonical timestamp roundtrip and exact owner snapshot types. Synchronous Authority.open establishes a caught readiness promise; every owner memory/assistant mutation/status boundary waits before trusting replay caches. A cache miss consults bounded durable authority before effects. One shared semantic duplicate validator serves startup, cache misses and snapshot, rejecting unrelated conflicting IDs as well as the requested ID. Identical legacy rows retain first occurrence order. Cache size512 no longer defines durable replay lifetime; snapshot shows newest32 durable outcomes per source and excludes cache-only outcomes.

Sol91/91 and root613/613 plus complete current browser/regression/build evidence justify this bounded acceptance. The failure hook for assistant outcome append models an existing best-effort append gap; it does not provide lossless crash persistence or guaranteed retention of non-durable outcomes beyond cache lifetime. These limitations remain explicit. New operational Activity API/UI is not yet shipped.

### ADR-006 correction contract and source-window limits

Root preserves explicit v2 selection: mutationOperation is a separate closed mutation filter, allowed only with includeOperational=true or an operational kind; the legacy operation filter remains receipt-only. Public id remains the owning snapshot id, with pair(kind,id) used internally. Coverage becomes an exact nested /2 contract with full bounded receipt/event captured counts, real 32-entry operational limits, backup directory present/absent and configured restore available/unavailable distinctions.

Independent Sol source review confirms that counts refer to full physical receipt/event prefixes but only exposed retained windows for portable/mutation snapshots. Candidate prefixes must be selected before filtering/sorting. An append is ignorable only while all captured rows remain reconstructable in owning order; a full32 window rollover, import pending/commit/cleanup replacement or compaction/coalescing invalidates. Current backup/restore changes invalidate. Stable continuation after discarded evidence would require a new owning as-of API, which is rejected as unnecessary scope. No global Activity cursor store is introduced. Required tests cover >100 source rows, stable appends, rollover and mixed-source invalidation, exact encoded512-byte bound, source failures and no read effects. Initial generic-bag draft is not accepted.

Independent Sol follow-up narrows current-source invalidation to changed projected inventory/status and trusted configured restore binding. Accepted owning APIs validate file identity within each read but expose no cross-read inode proof. Byte-identical same-name replacement is observationally equivalent; no physical replacement invalidation is claimed. A stronger opaque-proof API is unnecessary for this slice. Authority may bind the already trusted configured parent dev/ino internally, without exposing or parsing hidden storage identities.

## ADR-007 — future operational observations preserve Activity v1

- Date: 2026-09-05. Status: accepted architecture for the next B0e packet; no writer implementation or release PASS.
- Problem: adding new operational-transition audit projections to default Activityv1 would break existing exact v1 validators, and returning v2 for a legacy audit_event detail would contradict its public return type.
- Existing implementation: the bounded events.jsonl source, six trusted operation boundaries, strict original event projections, opt-in Activityv2 routes and per-Authority captured physical event count already exist. No new engine is needed.
- Options: change default v1, add a detail selector/new route, or expose a distinct v2-only operational_event projection from the same event source. Choose the distinct additive v2 kind; valid future transitions remain absent from v1 list/audit_event detail. Both versions validate the full physical event source; malformed transition evidence fails closed rather than being skipped as unknown history. Legacy event IDs retain physical ordinals.
- Evidence/models: Astra identified the strict-client/detail-return mismatch; native GPT5.6Sol independently checked source and recommended the additive kind. GLM5.3 supplied-context review was actually invoked but failed provider429 usagequota; explicit fallback is Sol, and no GLM opinion is claimed.
- Identity/time: operational_event public id equals deterministic transitionId. Capture and digest the same physical event prefix for both legacy and operational projections; no ninth physical source/cursorstore/log/route. Observation time denotes first observation, not an invented artifact completion time. Retry dedupe preserves the first time and compares meaningful immutable fields separately; a repeated observation must not be treated as conflicting only because the current clock changed.
- Writer gate: exact audit/backup/event projection/schema/Node/browser/contract support and tests must freeze before any commit/recovery writer is enabled. Append only after proven durable success or actual recovery; previews/status/lists write nothing. Existing best-effort audit/crash/retention limits remain. Startup recovery emits only a real recovered transaction, never historical scanning/backfill.
- Rejected: silent v1 field stripping/version changes, new audit leaves, global cursor state and physical inode claims unavailable from owning snapshots.
- Tests/reversibility: compare old default v1 rows/envelopes/detail IDs before/after valid observed events, strict malformed-source rejection in both versions, new v2-kind list/detail parity, cursor physical-prefix stability, first-time dedupe, proven cleanup transitions, private-data/no-retry/no-sideeffect failures. Additive new-source projection and separately gated writers are reversible without replacing durable engines. This does not claim downgrade compatibility for old daemon binaries opening newly written event types.

## ADR-008 — Strict observed events with legacy projection compatibility

- Date: 2026-09-05. Status: implemented and accepted after root verify 671/671, independent security 33/33 and identical two-build artifacts.
- Problem: successful durable operations need content-free observations, but existing Activity v1 must remain compatible and readers must not claim complete history.
- Options: reuse existing `events.jsonl` with v2-only observations; widen v1; introduce another event log. The latter two were rejected because they break strict old clients or duplicate audit authority.
- Models consulted: fresh GPT-5.6 Terra contract and clients, separate GPT-5.6 Sol helper/projection implementations, native GPT-5.6 Sol independent architecture/security review, Luna source mapping, Astra integration. GLM5.3 review failed its provider quota; Sol is the explicit fallback.
- Decision: exact private `owner_operational_transition` union and public v2 `operational_event`, with `observedAt` distinct from operation completion. Reuse one physical event prefix/count; semantically duplicate transitions preserve first row/time/ordinal, but every physical row remains cursor-digest-bound. Conflicts anywhere in the current source fail reads before captured slicing.
- Compatibility evidence: root full regression initially failed four legacy tests because exact private validation was applied to older raw metadata. Preserve the existing legacy allowlist projection and validation; strict exact keys apply to new transitions. Private raw legacy bytes remain digest-bound and omitted from public rows. Corrected root regression passed657/657; independent focused27/27 includes added private-metadata cursor tamper proof.
- Owning identity: helpers preserve existing snapshot IDs. A shared Node-side schema `portableImportOperationIdentity` binds private import operation ID to transaction ID; daemon helper and audit validator share it. Public validators check format, visible relationships and requested identity without recomputing hashes. Export identity can only be derived by the writer/helper because filename/location inputs are deliberately omitted. No parser-side parity claim is made there.
- Security/privacy: exact branches exclude paths, filenames, bindings, tokens, request hashes, bodies, record IDs and error text. Browser source revision maxima are aligned to the existing2147483647 owning bound for both event and snapshot branches. Legacy private metadata never becomes public.
- Writer sequencing: a private caught queue reads/validates/deduplicates before append. Async operations await their own observation after durable state refresh. Synchronous startup recovery enqueues immutable validated-intent proof and returns the unchanged public result. Reads await already scheduled work and never create events. Queue jobs do not acquire operation/read barriers. A crash before observation persistence is an explicit best-effort gap; no lossless or cross-process exactly-once claim.
- Reversibility: additive v2 projection and observation adapter can be removed while retaining old rows; no new log/route/recovery engine or historical backfill.
- Acceptance evidence: real writer success/no-op/failure/cleanup/startup/retry tests; independent security 33/33; root verify 671/671 and accessibility 26/26; all existing browser gates; ten identical artifacts across two builds. See release-evidence/operational-events/.
- B1 continuity record (2026-09-05): B0e source base is `867946487b176e6a5fc5c02aaab4921c62e8a3b8`; B1 Activity UI is accepted in this checkpoint after root verify 671/671, accessibility 26/26, native Sol browser evidence, and identical 10-artifact double-build evidence. The accepted B1 commit hash is not yet created and is not invented.

### B1 final evidence ledger — accepted (2026-09-05)

The later native Sol Activity run supersedes the earlier sandbox-blocked attempt for browser evidence: 25 cells (5 viewports × 5 actual modes), Axe 0, unknown routes 0, 23 deep cases, 63 list GETs, 10 detail GETs, zero writes, zero unknown Activity routes, zero unavailable-vault requests, zero receipt/audit/activity deltas in the real-daemon before/after owner-read proof, 11 screenshots, and cleanup complete. The deep run is fixture-intercepted UI evidence; it is not real-backend operation integration. Terra’s frozen source work comprises the initial UI, five security corrections, four pagination/busy/coverage corrections, visible 44px wrapped mobile navigation, and the persistent terminal-cursor refusal guard. B1 is accepted with these boundaries.

| UTC start | model / task                                                 | files or scope                                                           | checks / review disposition                                                                                              |
| --------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 07:17:01  | GPT-5.6 Terra — `terra-cli-activity-ui-implementation`       | `apps/web/index.html`, `apps/web/src/main.ts`, `apps/web/src/styles.css` | typecheck and web build PASS; implementation ready for review                                                            |
| 07:21:21  | GPT-5.6 Sol — `sol-cli-activity-browser-gate`                | `scripts/web-activity-e2e.mjs`, build/gate outputs                       | first attempt exit 1 before page creation; rejected as browser evidence because CLI sandbox denied Chromium              |
| 07:26:08  | GPT-5.6 Terra — `terra-cli-activity-ui-correction`           | `apps/web/src/main.ts`                                                   | typecheck, web build, raw Prettier comparison, diff check PASS; four requested corrections applied                       |
| 07:35:20  | GPT-5.6 Sol — `sol-cli-activity-ui-final-review`             | Activity UI source                                                       | initial CHANGES_REQUIRED: cached pagination, detail purge, list busy state, backup byte-limit disclosure                 |
| 07:35:52  | GPT-5.6 Luna — `luna-cli-activity-continuity`                | seven repo docs / continuity handoff                                     | edited seven owned docs; continuity/evidence disposition                                                                 |
| 07:37:13  | GPT-5.6 Terra — `terra-cli-activity-pagination-correction`   | `apps/web/src/main.ts`                                                   | raw Prettier, web typecheck/build, diff check PASS; terminal continuation refusal retained                               |
| 07:47:45  | GPT-5.6 Terra — `terra-cli-activity-mobile-navigation`       | `apps/web/src/styles.css`                                                | web build, targeted mobile checks, diff check PASS; no browser PASS claimed in that run                                  |
| 07:50:12  | Gemini 3.8 Flash High via AGY — `agy-handoff-history-review` | supplied Handoff history context                                         | static review PASS/disposition; archive/current race cases accepted, two incorrect history/legacy-bypass claims rejected |
| 08:05:27  | GPT-5.6 Terra — `terra-cli-activity-terminal-cursor`         | `apps/web/src/main.ts`                                                   | raw Prettier, web typecheck/build, diff check PASS; terminal failures require explicit refresh                           |
| 07:19:05  | local Qwen 3.8 27B — `prime-activity-fixture-audit`          | synthetic Activity fixtures only                                         | fixture audit returned; no real-backend operation proof; local Qwen unloaded after rejected fixture-audit disposition    |

Additional completed recent records remain attributed in `AGENT_LEDGER.md`: Luna source/runtime and Handoff maps, AGY Activity static acceptance, and Sol Handoff contract reviews. GLM 5.3 quota failure remains a failed invocation with Sol as the explicit fallback; no GLM opinion is claimed. Luna recorded three RAM samples, root/kernel checks, latest root pressure 1 with swap 1890.25 MiB, and `models[]` empty. No private vault synchronization or history completeness is claimed. C0 Handoff storage/read is a plan only; C/D/E/F/G remain required.

**B1 is accepted in this documentation checkpoint.** Root verification exited 0 and the deterministic double-build proof matched all 10 artifacts. The accepted B1 commit hash is not yet created; exact staging/local commit remains pending root final review. C0 storage/read is prepared only; C–G remain pending.

## C0 final checkpoint — strict owner Handoff storage/read accepted (2026-09-05)

C0 storage/read is now ACTIVE and ACCEPTED by the root full verification and double-build checkpoint, preserving accepted A+B and historical truth. This is not full C, P0, or MVP acceptance. Owner current/history reads reuse the existing worker and descriptor boundary through strict `.json` candidate handling; assistant v1 behavior and no-history selection remain unchanged. Snapshots are deeply immutable. Parent validation independently checks mode, arrays, order, deduplication, schema, caps, discriminants, cwd identity, and private `dev`/`ino`/`size`/`mtimeNs`/`ctimeNs` stamps within nonnegative 64-bit bounds. The unchanged 8 MiB raw-source cap and 8 MiB + 64 KiB worker-output cap can make large valid sources unavailable.

History accepts arbitrary retained baselines only when retained versions are contiguous; identical same-version precommit archives are no-ops, while conflicting/newer/gapped/orphan history is unavailable. Legacy history absence is a bounded, twice-observed trusted empty result and never causes `mkdir`. No full-history, cross-process atomicity, or undetectable-ABA claim is made. No HTTP, client, writer, UI, backup, refresh, receipt, event, or read-write change belongs to C0. Full C Handoff authoring/history/approval is PARTIAL; C1 lifecycle/API/client+UI, D recovery/backup, E review gaps, F benchmark policy, and G hardening remain required.

## ADR-C0-001 — Strict owner Handoff reads using the existing boundary

- Date: 2026-09-05.
- Problem: owner management needs invalid-versus-empty current/history reads while assistant peer-omission behavior remains compatible.
- Options: reuse the existing worker with strict owner modes; change assistant behavior globally; introduce a second loader.
- Evidence: existing descriptor/UTF-8/schema/hash/cap primitives, independent Sol findings, root686/686 and15/15 focused evidence, built-v2 checks and matching builds.
- Models consulted: Terra implementation; Sol architecture/security/tests; Luna source/compatibility maps; AGY earlier static Handoff review; GLM5.2 final bounded patch.
- Decision: exact owner-v2 modes, strict canonical candidates, private full metadata comparison, bounded trusted absence, immutable results and retained-baseline continuity. Assistantv1 unchanged.
- Why: closes owner invalid-storage ambiguity using established protections with no new read side effects or loader.
- Rejected: silent owner omission, unbounded inventory, value-only/dev-ino-only coherence, noncanonical/impossible metadata, cap inflation, full-history or atomicity claims.
- Security/privacy: owner storage data stays local; no routes, receipts, events or writes added. Handoff backup coverage remains D work.
- Reversibility: isolated owner modes can be revised without changing assistantv1; later routes have not shipped in this slice.
- Tests/evidence: docs/release-evidence/handoff-owner-reads/; source and test hashes match the successful root run.
- Status: C0 accepted; full Handoff/P0/MVP incomplete.

## ADR-C1-001 — Durable owner Handoff lifecycle, mutation outcomes, and pre-writer capacity boundary (candidate)

- Date: 2026-09-05.
- Status: CANDIDATE — implementation complete and verified pre-capacity-fix (848/848 tests passing); NOT final C1 acceptance. Active capacity remediation blocker (`resume-agy-handoff-capacity`).
- Problem: Owner Handoff lifecycle requires authoring (create, revise, approve) and status inquiry with durable mutation outcomes, strict HTTP endpoints, and Node/browser clients. However, independent native GPT-5.6 Terra capacity review proved that a writer at 1024 current files can publish a 1025th file, and raw 8 MiB or worker 8 MiB + 64 KiB output growth can render previously readable owner storage unavailable.
- Implementation boundary:
  - C1A: Legacy writer with Terra fallback and Luna 6-test fault suite; root ancestor binding integration.
  - C1B: Strict owner read API, schemas, and Node/browser clients.
  - C1C: Durable owner create, revise, approve, and status mutations with strict HTTP routes and client methods.
  - Primary mutation/schema/HTTP/security tests and backup compatibility implemented by actual Gemini 3.8 Flash-high via agy file tools.
- Capacity decision:
  - The writer MUST fail closed and reject BEFORE any filesystem modification if capacity bounds would be breached (file count >= 1024 or size limits).
  - Must preserve exact no-op, no autoprune, and no CAS claim.
  - Independent Terra read-only review and test coverage + root verification after freeze are mandatory before any checkpoint.
  - No fake accepted commit or hash.
- Storage and mutation locations:
  - Current handoffs live at root `handoffs/*.json`.
  - History lives at root `history/handoffs/*.vN.json` (do NOT use invented `handoffs/current` or `handoffs/history`).
  - Durable mutation outcome registry: `audit/handoff-mutations.jsonl`, bounded and excluded from backup 1.
- Verification evidence: Root full `pnpm verify` exited 0 (`work/resume-c1-verify-frozen.log`): 848/848 unique tests, 26/26 a11y, Review 5 / Policy 5 / Context 25 / Activity 25 browser gates clean (Axe 0, unknown 0), Context 8 expected assistant receipts, Activity 0 deltas.
- Next steps: Complete capacity fix, Terra review, root freeze verification, then C2 owner approval preview (read-only exact current version/hash + target policy/ref gates metadata) and Handoff UI wizard/history/diff/lifecycle gates.

## ADR-C2-PREVIEW — authoritative advisory approval preview (2026-09-05)

Problem: the required target-assistant preview needs the real approval policy boundary. Options: client policy estimate or a read-only shared server evaluator. Actual agy Gemini proposed the route and DTO; native Terra identified missing policy-version evidence, duplicated policy checks, and incorrect snapshot/browser transport assumptions. Decision: exact bounded owner GET with version/hash/revision/time and policy ID/version, one deterministic eligibility reason and reference counts; reuse existing approval, filterByPolicy and selectHandoff. It makes no approval token or writes and does not authorize a later mutation. The actual approve operation rechecks under serialization. This avoids policy drift and exposes no referenced memory text. Reversible additive API; requires exact schema/client/HTTP validation, no-write proof, policy/expiry/ref denial parity and stale-preview recheck. Status: contract accepted, implementation pending.

## F1 harness checkpoint — 2026-09-05

Accept the benchmark harness and artifact policy only. Actual Gemini primary implementation, historical Luna independent tests, and native Terra final review passed; focused harness 3/3 and root full working-tree verification 858/858 (before C2 edits). Default `pnpm benchmark` writes ignored `.tmp/benchmark-results.json`; only explicit `benchmark:update-evidence` changes canonical evidence, and that command has not run. The fixture contains 247 pre-deletion candidates, 244 live records and 61 queries; 9 measured retrieval floors are zero with positive controls. Transport/auth/audit gates remain explicitly NOT_MEASURED, and synthetic tombstone-helper evidence is not real-vault E2E. Protected original canonical SHA remains unchanged and unstaged. Full F and G are pending.

## ADR-C2-PREVIEW amendment — canonical observable metadata

Independent Terra review proved policy budgets already cap at 20,000, so preview rejects larger fabricated policy metadata and echoes the actual effective policy cap. Split reference counts into deleted versus strictly missing so the public reason is provable; validate first-failure precedence and conservative schema-union bounds. Validate vault IDs with the same canonical resource grammar. Alternatives were a combined unavailable reason or permissive metadata; split counts preserve useful owner denial information without memory text. Root accepted and verified these reversible pre-publication contract refinements.
