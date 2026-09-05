# MEMORI Orchestration State

## Current authoritative release — 2026-09-05

**P0 COMPLETE. MVP COMPLETE.** All required product phases A–G pass. Source tests: 977/977; final named security scenario run: 39/39; source accessibility: 26/26; six browser gates, typecheck, lint, format, production smoke, and deterministic comparison of ten artifacts pass. The final audit-canary additions were verified in the 39-scenario run after the full suite. Browser coverage and scoped security limits are recorded in `release-evidence/p0-final/verification.json`.

Accepted checkpoints: D1 `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; joint UI `5ae36134b91735832b9d343e80e6c049b0c55388`; F benchmark/security `3cefc330a9963ccac45901c590e1d9261dc310b5`. This containing G commit completes the release record. Production source and artifact hashes still match the accepted browser/build evidence. The pure retrieval report correctly leaves transport/log scenarios NOT_MEASURED; the owning composite uses separately executed security assertions, with zero observed scenario violations, without claiming a leaked-byte measurement or exhaustive security coverage.

The runtime heartbeat is PAUSED, the sampler stopped with exit 0, and large local models are unloaded. User browser review is next, followed by GitHub push only after confirmation. No push has occurred. Notes are durable in the project and output files; private-vault synchronization awaits the destination and is not claimed. Optional P1 features remain backlog. All status sections below are historical and are superseded by this release decision.

## Current authoritative final F/G checkpoint — 2026-09-05

Astra orchestrates; PrimeAgent SSD locals run serially; most work is local with Gemini supplementary; Terra handles bounded fixes; Luna owns runtime and continuity notes. D1 remains accepted at `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`. C2, D2, E, Policy, Context, and Activity are accepted in the final joint UI checkpoint: C2 25 + 36 with cleanup/Axe 0, D2 25 + 8, E five viewports plus two lineage journeys. Source 977/977, a11y 26/26, typecheck/lint/format, built smoke, and ten-artifact double-build evidence pass. Final visual adjudication is PASS.

F is accepted by the scoped security report and composite benchmark result; named violating scenarios observed is 0, while the pure transport/log floor remains NOT_MEASURED. G validation is PASS; final record/checkpoint and monitor closure remain. Historical superseded states remain below. No private-vault sync or push is claimed; root owns staging and commit.

## Historical superseded status — 2026-09-05T20:24Z

D1 accepted. D2 25+8 shipping PASS and E full viewport/supersession PASS are current. C2 is deliberately unaccepted because Gemini High found a post-list `resolveOutcome` race; root’s guard passed follow-up, but the new 36-case pagehide/owner-clear regression is unrun. Muse CSS correction and Luna’s transparent handoff-modal finding (`--surface` undefined) remain active. Terra stale-dialog fixes landed; corrected suite runs. Last full tests 974/976, lint/typecheck pass, five format files outstanding; benchmark/F/G remain. No reset, vault sync, commit, or push.

## D1 checkpoint update — 2026-09-05

D1 backup V2 + V1 compatibility backend is accepted for the local checkpoint after 7/7 daemon integration, 97/97 root verification, full typecheck/coherent build, and real HTTP restore/fresh credentials; root commit hash is pending. Initial AGY V1 FAIL was withdrawn by adjudication, with history preserved; Ornith remains limited-scope PASS. C2 34 synthetic PASS plus 25-real traversal is active but not full PASS. D2 controller/view/CSS landed; Gemini Low was rejected, Flash High is under review, Muse helper rejected/not run, Terra E fallback active. F/G and P0 remain incomplete.

## Current superseding orchestration checkpoint — 2026-09-05

Astra orchestrates; PrimeAgent SSD locals run serially; Gemini Flash Low is supplementary; Terra handles small fixes; Luna owns runtime/notes. HEAD `8d93db14f86970c0ba4a21573f338a4f429b565f` has no commit/push. D1 is candidate-only despite 97/97 and coherent build/typecheck PASS; fresh review pending. C2 has 25 real cells but no full PASS after synthetic fault failure. D2 client is 41 focused PASS; Muse recovery view and E hooks landed, controller/browser evidence remain incomplete. F/G pending; P0 incomplete; protected artifacts unchanged and no vault sync.

## Active resumed status — 2026-09-05

This checkpoint accepts the bounded owner Handoff approval-preview API/schema/clients. C1 backend is `c41588c`, F1 harness is `f9d09a7`. Root focused preview verification passed 57/57, backend TypeScript and browser-only bundling passed, and native Terra independently accepted the core security boundary. Handoff UI remains incomplete; no UI files are part of this preview checkpoint.

C1 owner Handoff reads, durable create/revise/approve/status, atomic version history, and pre-publication capacity admission were accepted at `c41588cfa0fc90279188188f2214fe64fd7c0d63`. Parent checkpoint is `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0); Context UI and Activity UI remain accepted. P0/MVP are not complete.

Native GPT-5.6 Terra independently accepted the corrected capacity guard: primary capacity 9/9, independent padded-history 1/1, C0 security 15/15, writer/fault 10/10, and typecheck PASS. It now charges physical archive bytes and rejects before any publication changes. Root final verification after the correction passed 858/858 unique working-tree tests, 26/26 a11y, typecheck, lint, format, build, built smoke, and existing Review/Policy/Context/Activity browser gates. The total includes separate unstaged F1 harness tests; it is not a clean C1-only checkout count. See the latest entries in RELEASE_EVIDENCE.md and AGENT_LEDGER.md for attribution and limitations.

Current routing is GPT-6 Astra orchestration and GPT-5.6 Terra implementation/review fallback. Actual agy `gemini-3.8-flash-high` primary work hit individual quota; its completed edits remain attributed, and new Gemini work is paused until availability returns. No local model or new Sol/Luna/GLM dispatches. The C2 approval-preview contract is now frozen after actual Gemini planning and Terra review; C2 UI, D Recovery, E remaining Review journeys, F final benchmark evidence, and G release hardening remain required. Protected `docs/benchmark-results.json` remains unchanged and unstaged; F1 harness/artifact-policy changes are accepted in this separate checkpoint; full F/G evidence remains pending. No push or private-vault sync has occurred.

## Historical completion mission — accepted C0 owner Handoff storage reads

Mission baseline `c691cf724d6be6c24cb54347baa22d90613dcdfe`; source base `a5cb6d295f6e481a91f625ce0e54bd26890806de` on `main` already accepts B1 Activity UI. This checkpoint accepts C0 storage reads only. A/B and F0 remain accepted; full Handoff phase C and P0/MVP remain incomplete.

Root `pnpm verify` exited 0: **686/686 unique tests**, separate **26/26 accessibility**, typecheck/lint/format/build, production web/daemon/CLI/API/MCP/backup-restore/worker smoke, Review 5, Policy 5, Context 25 and Activity 25. Browser Axe and unexpected routes were zero; Context produced eight intended assistant receipts. Activity deep evidence has 23 cases, 63 list GETs, 10 detail GETs, zero writes/unavailable-vault requests, and zero direct real-daemon owner-read receipt/audit/activity deltas. Deep Activity UI fixtures are synthetic. Cleanup completed. Independent Sol passed 15/15 security groups and built default-v1/owner-current-v2/owner-history-v2 checks. All ten artifact paths/sizes/SHA values matched across two root builds. Evidence: `docs/release-evidence/handoff-owner-reads/`; 21 changed synthetic screenshots hashed, desktop Context output inspected.

C0 reuses the existing worker/descriptor boundary, preserves assistant v1 and keeps history out of assistant selection. Strict owner reads distinguish trusted empty from unavailable, deeply freeze success snapshots, verify canonical candidates/schema/hash/UTF-8 and private file metadata, bind ancestors, and compare current observations around history. History claims continuity only from its earliest retained baseline. Legacy missing history is verified without creating directories. Reads create no receipts, events, recovery work or other writes. The 8 MiB raw-source cap and **8 MiB + 64 KiB worker-output cap** remain unchanged; metadata overhead can cause conservative unavailability. No full-history, cross-process atomicity or undetectable-ABA guarantee is claimed.

Actual Terra workers performed substantial implementation. The final metadata run ended with a provider capacity error after edits and is not a worker PASS. Root integrated Sol's final size guard and formatted the three production files; actual GLM 5.2 fallback returned a matching static patch afterward, with no tests or filesystem access. Sol independently tested; Luna edited continuity records, with root correcting active headings and cap wording. Root observed normal pressure 1, swap 1882.25 MiB and empty Ollama models at 09:17 UTC. No unrelated services/caches changed; private vault destination unknown, no synchronization claimed.

**P0 NOT COMPLETE. MVP NOT COMPLETE.** Next is C1 owner lifecycle/API/client contract review and implementation, then Handoff UI; D Recovery/backup, E Review gaps, F benchmark policy and G hardening remain required. Final account reading 86% used/14% remaining is not a hard limit; no reset was redeemed. Follow the requested §27 procedure: finish this bounded verified checkpoint, preserve the exact C1 packet and pause new phases. Protected benchmark SHA `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` remains unstaged; quarantine untouched; no push.

The sections below preserve earlier checkpoint history and do not supersede this active status.

## Historical B1 Activity checkpoint

Mission baseline `c691cf724d6be6c24cb54347baa22d90613dcdfe`; B1 source base `867946487b176e6a5fc5c02aaab4921c62e8a3b8`, branch `main`. This checkpoint accepts B1 Activity UI on top of accepted B0e. The B1 accepted commit hash has not been created and is not inferred.

Root `pnpm verify` work/activity-ui-verify.log exited 0 with 671/671 unique tests and 26/26 accessibility; typecheck, lint, format, build, production smoke, Review5, Policy5, Context25, and Activity25 all passed. Axe and unknown routes were 0. Activity recorded 23 deep case IDs, 63 list GETs, 10 detail GETs, zero writes, zero unknown routes, zero unavailable-vault requests, and cleanup. Real-daemon direct owner-read receipt/audit/activity deltas were 0; synthetic deep fixtures do not prove backend operation integration. Native Sol independent review passed. A second root build exited 0 with all 10 artifact paths/sizes/SHA values equal. Evidence is in `docs/release-evidence/activity-ui/` plus the projectless work logs.

B0e uses the existing event log. New exact private transitions project only as Activity v2 `operational_event`, with `observedAt`. Default v1 omits valid new transitions and preserves legacy private-metadata projection. Full source validation precedes filtering and cursor slicing; all physical rows remain digest-bound. Identical transition observations preserve the first public row/time; conflicts fail reads closed. Owning ID helpers retain existing IDs, with shared private import identity recomputation and strict Node/browser bounds.

Export, import, backup, restore and proven pending recovery observe only durable success. The caught read-before-append queue preserves operation results when audit I/O fails. Synchronous startup recovery freezes its proof and preserves the exact public result; reads await previously scheduled observations but create none. No historical backfill, lossless audit persistence, cross-process exactly-once, full-history or cross-page inode identity is claimed. A crash before queued startup observation can lose that observation.

Substantial implementation came from fresh Terra/Sol workers and native Sol review. Root’s scoped integration fixes covered review-queue selectors, mobile navigation assertions, and the permitted static Policy hash; all verified. Luna promoted the seven owned evidence documents. Five AGY Gemini 3.8 Flash High reviews were static only; no backend identity echo/runtime PASS is attributed. Qwen’s fixture audit was rejected for invalid fixture kinds, identities, and relationships. GLM5.3 quota failure has explicit Sol fallback. Root observed pressure 1, swap 1890.25 MiB, and `models[]` empty; this is not Luna direct sysctl output.

**P0/MVP NOT COMPLETE.** Next: C Handoff authoring/history/approval, D Recovery UI, E Review gaps, F benchmark policy, and G release hardening. C0 storage/read is prepared but not implemented; C–G remain pending. Private vault target is unknown and unsynchronized. Exact staging/local commit awaits root final review; no push.

## Historical checkpoint evidence

The sections below preserve earlier acceptance and route history; their old 'current' headings and counts do not supersede the active mission status above.

## Current revision

- Branch: `main`
- P0-3A base checkpoint: `cea851b`
- P0-3B base checkpoint: `f2e64dc`
- P0-3C0 base checkpoint: `33c142d`
- P0-3C1 base checkpoint: `2a4830b`
- P0-3C2 checkpoint: `93aeb22`
- P0-4A checkpoint: `bf6144e`
- P0-4B checkpoint: `49c4f91`
- P0-4C checkpoint: `3af2aab`
- P0-4D checkpoint: `7be311d`
- P0-WEB-F1 checkpoint: `cf2dfb4`
- P0-WEB-F2A checkpoint: `38738f0`
- P0-WEB-F2B checkpoint base: `38738f0`
- P0-RETRIEVAL checkpoint: `6480f6a`
- Clean-verification correction checkpoint: `0884b17`
- P0-WEB-F3 decision-lifecycle checkpoint: `43a1874`
- P0-CRUD-F1A owner memory read checkpoint: `43a1874`
- P0-CRUD-F1B owner memory mutations and history checkpoint: `43a1874`
- P0-CRUD-F1C owner memory library, quick capture, and owner CRUD UI checkpoint: `43a1874`
- P0-CRUD-F1C browser evidence correction checkpoint: this commit
- P0-POLICY-UI-A owner assistant profile backend checkpoint: `eacfdbe`
- P0-POLICY-UI-B Assistant Profiles/Policy Editor UI checkpoint: this commit
- Baseline audit date: 2026-08-30

## Working tree

- This state records the P0-POLICY-UI-B Assistant Profiles/Policy Editor UI
  (locked-state navigation, content-free list/detail, deny-all creation,
  versioned Policy Editor, two-step enable/disable, expiry, token-only
  rotation, token-path-only configuration view, connection-test
  classifications, owner-only simulator, `outcome_unknown` status-route
  recovery, Lock purge, exact route counters, five-viewport axe-clean built
  gate, durable screenshots), the F1C browser evidence correction, and the
  shipped P0-POLICY-UI-A owner assistant profile backend and client slice on
  top of the P0-CRUD-F1C owner Memory Library, Quick Capture, and owner CRUD
  UI slice, the P0-CRUD-F1B versioned owner memory mutations and
  history slice, the P0-CRUD-F1A owner memory library read slice, the
  P0-WEB-F3 proposal decision lifecycle, the independently re-verified
  P0-RETRIEVAL checkpoint `6480f6a`, and its correction checkpoint `0884b17`.
- The untracked legacy `apps/mcp/src/bridge.ts` was moved byte-identically into
  the ignored `quarantine/` directory after full inspection; it is preserved,
  unreferenced by tracked code, syntactically invalid, and excluded from every
  gate. `docs/benchmark-results.json` carries an unstaged regenerated local
  benchmark output; the committed copy remains the recorded evidence.
- No reset, clean, branch switch, push, or destructive operation performed.

## Model-routing override

- By explicit user direction, every current and future lane uses cloud
  GPT/Codex only. Qwen 3.8 27B is explicitly skipped; no local model was used
  after design-direction selection. Historical test/product references to Qwen
  descriptor generation describe supported configuration output, not inference
  or authorization to invoke a local model.

## Current phase

Phase 5A recovery is checkpointed and independently reviewed. The Phase 0 audit
then identified canonical persistence validation as the earliest failed
dependency. P0-1 passed two independent C2 reviews. P0-2-C2 implements the next
bounded deletion slice and passed two independent reviews. P0-3A-C1 implements the
portable `0.2` object contract and passed two fresh independent reviews; no
later Phase 0 feature is claimed complete.
P0-3C0-C2 adds only the corrected strict vault-state/export-plan/export-commit/import-preview
prerequisite and passed two fresh independent reviews.
P0-3C1 adds bounded owner-approved same-vault transactional import,
deterministic tombstone-first recovery, startup recovery, and read/mutation
barriers and passed two fresh independent reviews.
P0-3C2 adds the separately bounded owner-only wire, configured-root loopback
HTTP, API-client, CLI, status, and recovery seam. It does not add an assistant
MCP tool; the official MCP surface remains exactly four tools. Both independent
reviews returned PASS after every correction.
P0-4A adds the exact receipt/supported-event audit prerequisite and bounded
deterministic `memori-backup/1` object/fixed-byte codec. P0-4B adds strict
non-mutating live-vault loading, private backup-directory migration, an
Authority-wide in-process snapshot barrier, and exclusive `.mbak` publication.
Both independent
P0-4B reviewers returned PASS after source/destination binding, symlink, and
descriptor-close corrections.
P0-4C adds absent-destination isolated restore, canonical self-hashed intent,
tombstone-first publication, rebuilt projection, strict backup-byte round-trip,
startup/read barriers, and durable roll-forward cleanup. It exposes no public
route. Both independent reviewers returned PASS after correcting startup,
terminal ownership, canonical representation, hierarchy durability, COMMIT
crash windows, and exact pending/final inode authority.
P0-4D exposes six owner-only leaf/hash routes, strict API-client and CLI
workflows, a restart-safe private 32-plan no-eviction registry, and a fresh
restored-daemon built lifecycle. Old source credentials are rejected and fresh
credentials retrieve restored memory through CLI, API client, and the unchanged
four-tool MCP. P0-WEB-F1 preserves the credential-free browser health client and
adds inline memory-only owner Unlock/Lock/status plus internal verify transport
proof. It exposes no product workflow or owner mutation. Both independent cloud
reviews (release and security) returned PASS with no findings.
P0-WEB-F2A adds exact persisted-proposal validation, bounded owner-only list and
detail GETs, strict Node and browser-owner clients, and descriptor-bound proposal
and related-record workers. It adds no decision mutation, CLI command, or MCP
tool. Final independent cloud reviewers
`f2a_release_rereview` and `f2a_security_rereview` both returned PASS; the
security focused run passed 73/73.
P0-WEB-F2B renders those exact GETs as a responsive read-only Review Inbox. The
queue remains content-free; full proposal text appears only after explicit
selection; related records remain metadata-only; and every authority-loss path
purges proposal state and prevents late-result repopulation. A maintained
Playwright/axe gate covers five viewports, exact routes, hostile text, focus,
Lock, real authentication rejection, and zero violations. Final independent
cloud release and security reviewers both returned PASS with no P0-P2 findings.
P0-4D independent review initially found only a noncanonical macOS temp fixture;
production correctly failed closed, the fixture was fixed, and the fresh review
returned PASS.
`P0-RETRIEVAL` at `6480f6a` ships the real disposable SQLite FTS5 projection
with strict schema/tokenizer/metadata validation, private descriptor-bound
paths, no WAL/SHM creation, parameter-bound deterministic queries, tombstone
exclusion, corrupt/old-schema/weakened-schema rebuild, compare-and-swap
publication with worker-race safety, lazy search rebuild plus eager deletion
purge, and the Node 22.16.0 evidenced runtime floor with a live FTS5 probe. It
was independently re-verified from a clean detached worktree; that verification
found only an acceptance-matrix formatting drift, which this correction
checkpoint fixes together with durably quarantining the invalid untracked
legacy bridge helper that blocked the dirty tree's typecheck.
`P0-WEB-F3` then shipped the proposal decision lifecycle: the four owner
decisions over all five proposal operations in one serialized authority
transaction (canonical effect before decided-proposal persistence, idempotent
identical replay, definitive conflict refusal, tombstone-first deletion reuse,
merge link symmetry without content rewrites), one exact CSRF-protected owner
route, strict Node and browser clients, and Review Inbox decision controls.
`P0-CRUD-F1A` adds the first owner Memory Library read slice: canonical
owner-memory wire DTOs, owner-only list/FTS-search/detail Authority reads and
exact HTTP routes, and strict Node API-client support with focused tests. It
adds no owner memory mutation, Quick Capture, browser memory client, UI,
CLI command, or MCP tool.
`P0-CRUD-F1B` and `P0-CRUD-F1C` then shipped the versioned owner memory
mutations/history backend and the owner Memory Library, Quick Capture, and
owner CRUD UI.
`P0-POLICY-UI-A` ships the owner-only Assistant Profile policy backend and
clients: canonical wire DTOs and fail-closed validators, owner profile
list/detail/create, the versioned update/enable/disable/set_expiry/
rotate_credential mutation family with `mutationId` + `expectedPolicyVersion`
and a restart-survivable `audit/assistant-mutations.jsonl` outcome registry,
generic plus Qwen daemon configuration generation, a real official-MCP-SDK
child connection probe with content-free classification, an owner-only
knowledge simulator with preview parity and no receipts, strict Node and
browser-owner client methods, and a rewritten `assistant setup` CLI command.
It adds no visual Assistant Profiles or Policy Editor UI; the assistant MCP
surface stays exactly four tools.

## Active task

`P0-POLICY-UI-A` — complete at this checkpoint. The owner-only Assistant
Profile policy backend and clients are fully implemented and verified: owner
profile list/detail/create; versioned update/enable/disable/set_expiry/
rotate_credential mutations with `mutationId` + `expectedPolicyVersion`
optimistic concurrency, identical-replay idempotency, definitive conflicts,
`outcome_unknown` reporting on ambiguous dispatch, and the restart-survivable
`audit/assistant-mutations.jsonl` outcome registry; token-only credential
rotation without a policy-version bump; fail-closed proposing for disabled or
expired assistants across all four MCP operations; eight owner-only HTTP
routes with the config route as the only token-file-path surface; the real
official-MCP-SDK child connection probe with nine content-free classifications
and a deadline-clamped timeout; the owner-only knowledge simulator with
preview parity and no audit receipts; strict Node and browser-owner client
methods with per-endpoint byte caps; and the `assistant setup` CLI command
emitting the canonical daemon configuration. Verified with typecheck 0,
490/490 unit/integration/security tests (unit 233, integration 277, security
327), 26/26 a11y, deterministic double build, the built-artifact E2E, and the
full `pnpm verify` chain. The visual Assistant Profiles/Policy Editor UI
(`P0-POLICY-UI-B`) is deliberately NOT IMPLEMENTED and is the exact next
action.

## Task board

| Task ID              | Goal                                                                              | Model                                                          | Role             | Owned files                                                                                                                                                   | Status | Reviewer                                                        | Verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-ARCH-REVIEW       | Review architecture and security boundaries                                       | GPT 5.6 Sol                                                    | reviewer         | none                                                                                                                                                          | PASS   | Codex Sol 5.6                                                   | verdict CHANGES_REQUIRED recorded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P0-REPO-REVIEW       | Map dirty tree and dependency order                                               | GPT 5.6 Sol (fallback for unavailable Kimi K3)                 | planner/reviewer | none                                                                                                                                                          | PASS   | Codex Sol 5.6                                                   | dependency order returned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P0-VERIFY-REVIEW     | Review scripts, tests, benchmark, and PASS gates                                  | GPT 5.5 (fallback for unavailable GLM 5.3)                     | reviewer         | none                                                                                                                                                          | PASS   | Codex Sol 5.6                                                   | release verdict rejected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| P0-MCP-RESEARCH      | Inspect installed MCP SDK 1.30.0 APIs                                             | GPT 5.6 Luna (fallback for unavailable Omni Gemini 3.6 Flash)  | researcher       | none                                                                                                                                                          | PASS   | Codex Sol 5.6                                                   | installed sources/types inspected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P0-SECURITY-RESEARCH | Review localhost, credential, MCP, and import threats                             | GPT 5.6 Luna                                                   | researcher       | none                                                                                                                                                          | PASS   | Codex Sol 5.6                                                   | severity-ordered risks/tests returned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P0-1                 | Add the canonical record/policy persistence gate                                  | GPT 5.6 Terra                                                  | implementer      | schema, policy, daemon recovery/write, vault projection, focused tests, truth-state docs                                                                      | PASS   | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3       | complete-record hash; strict plain-data record/policy validators; compact/rendered record and policy byte caps; daemon-recomputed HTTP record hash; canonical scope/project-sharing gates; bounded recovery; collision-safe quarantine; strict manifest/vault/filename/hash projection gates; final dual-review PASS; typecheck/lint/format PASS; unit 63/63; integration 57/57; security 77/77 with empty isolated temp root; full 113/113; built E2E PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P0-2                 | Make deletion tombstone-first, resumable, and authoritative on current live paths | GPT 5.6 Terra                                                  | implementer      | strict bounded audit, safe projection replacement, serialized mutation/rebuild, daemon/vault deletion, HTTP/MCP tests, truth-state docs                       | PASS   | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3       | dual independent C2 PASS; strict tombstone authority; bounded fatal-UTF8 recoverable journals; private descriptor-checked audit storage; symlink-safe projection replacement; in-process record/handoff/delete/rebuild serialization; deterministic stale-rebuild prevention; zombie-write rejection; one durable tombstone; cleanup resume; complete tombstone-set rebuild; handoff suppression; truthful owner HTTP result; typecheck/lint/format PASS; unit 69/69; integration 66/66; security 92/92 with empty isolated temp root; full 128/128; built E2E and verify PASS                                                                                                                                                                                                                                                                                                                                                                          |
| P0-3A                | Establish the canonical portable-memory object bundle contract                    | GPT 5.6 Terra                                                  | implementer      | portable-memory package, focused tests, portable/truth-state docs                                                                                             | PASS   | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3       | dual independent C1 PASS; strict `0.2` exact validation; frozen limits; malformed-key rejection; fresh ordinal-key normalization; canonical JSON/final-LF JSONL and exact checksums; export/direct/merge running aggregate UTF-8 limits; active records plus memory tombstones; cross-vault rejection; kind-isolated local-precedence tombstone merge; memory tombstones always win; stable deep idempotence; typecheck/lint/format PASS; unit 81/81; integration 67/67; security 106/106 with empty isolated root; full 140/140; verify and built E2E PASS                                                                                                                                                                                                                                                                                                                                                                                             |
| P0-3B-C2             | Correct descriptor-close integrity in the portable regular-file boundary          | GPT 5.6 Terra                                                  | implementer      | portable-memory source, focused file test, portable/truth-state docs                                                                                          | PASS   | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3       | dual independent C2 PASS after explicit trusted/cooperative-directory correction; exact 32-byte header/three-section order; isolated bytes and bounded integer I/O; strict no-follow descriptor reads; checked close with bounded retry and primary-error preservation for file/temp/parent/verifier fds; same-parent exact owned-output rollback after final parent-close failure; finite linearization residual; race/fault tests; unit 87/87; integration 75/75; security 120/120 isolated-clean; full 154/154; verify and built E2E PASS                                                                                                                                                                                                                                                                                                                                                                                                            |
| P0-3C0-C2            | Close optional-tombstone leaf/directory replacement and clarify cache authority   | GPT 5.6 Terra                                                  | implementer      | daemon portable transaction helper, focused test, portable/truth-state docs                                                                                   | PASS   | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3       | dual independent C2 PASS; exact own-data input boundary; mandatory canonical directories and nonzero no-follow/directory flags; optional tombstone absence revalidated against the exact opened audit directory; 64 MiB raw budget; raw-order authority; inode-bound location; review-covered plan hash; max-16/2 MiB cache of metadata plus normalized owner ext with no internally added paths or review/full memory bundle; no import commit/recovery/public route; typecheck/lint/format PASS; unit 102/102; integration 90/90; security 136/136 isolated-clean; full 170/170; exactly 18 discovered tests                                                                                                                                                                                                                                                                                                                                          |
| P0-3C1               | Add bounded owner-approved same-vault transactional import and recovery           | GPT 5.6 Terra                                                  | implementer      | daemon Authority/portable transaction/server integration, focused transaction test, portable/truth-state docs                                                 | PASS   | GPT 5.6 Sol plus GPT 5.5                                        | dual independent PASS after adversarial recovery review; exact 0700/0600 private stages; bounded canonical journal; independently rederived plan/action authority; exact final-state count/output/projection preflight; tombstone-first deterministic publication; startup recovery and read/mutation barriers; partial-tail and ambiguous-artifact preservation; opaque bounded checkpoint continuity; public routes absent; typecheck/lint/scoped authoritative format/diff PASS; unit 102/102; integration 108/108; security 159/159 isolated-clean; full 193/193; exactly 18 discovered tests                                                                                                                                                                                                                                                                                                                                                       |
| P0-3C2               | Expose bounded configured-root owner portable workflows                           | GPT 5.6 Terra                                                  | implementer      | shared wire, daemon HTTP/authority/server, API client, CLI, focused integration/security tests, portable/truth-state docs                                     | PASS   | GPT 5.6 Sol plus GPT 5.5                                        | dual independent PASS after adversarial status, configured-root identity, exact-validator, deadline, shutdown-drain, retention, mode-bit, and formatting corrections; exact leaf-only owner routes; paired canonical 0700 UID-owned no-follow/directory/inode-bound roots; 4 KiB requests; 512 KiB content-free sampled plans; out-of-band owner approval; one-shot ambiguous commit/recovery semantics; 32-entry restart-safe import/export status bindings; exact four-tool assistant MCP unchanged; typecheck/lint/format/diff PASS; unit 102/102; integration 117/117; security 168/168 isolated-clean; full 202/202; verify/built E2E/double-build PASS; a11y truthful 0/0 exit 1                                                                                                                                                                                                                                                                  |
| P0-4A                | Establish deterministic canonical-authority backup object and fixed bytes         | GPT 5.6 Terra                                                  | implementer      | schema/audit validators, vault backup contract/codec, focused tests, recovery/truth-state docs                                                                | PASS   | GPT 5.6 Sol plus GPT 5.5                                        | dual independent PASS after aggregate, allocation, manifest-checksum, tombstone-history, receipt-authority, event-state, framing, and exact-LF-row corrections; `memori-backup/1`; exact 48-byte `MEMBKUP\n` framing; allocation-bounded row/component/whole-file caps; typecheck/lint/format/diff PASS; unit 114/114; integration 117/117; security 180/180; full 214/214; verify/built E2E/double-build PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P0-4B                | Add strict local live-vault backup loading and exclusive publication              | GPT 5.6 Terra                                                  | implementer      | vault backup storage/manifest, Authority barrier, focused storage/fault tests, backup/recovery/truth-state docs                                               | PASS   | GPT 5.6 Sol plus GPT 5.5                                        | dual independent PASS after audit-exclusion, backup-directory symlink, legacy-mode migration, source/destination substitution, temp ownership, and guard-close corrections; bounded non-mutating complete authority load; exact 0700/0600 descriptor-bound exclusive `.mbak`; root/backups identity held across load/publication; owner-only foundation method; typecheck/lint/format/diff PASS; unit 114/114; integration 137/137; security 200/200; full 234/234                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P0-4C                | Add absent-destination isolated restore and durable recovery                      | GPT 5.6 Terra                                                  | implementer      | vault restore transaction, shared record/projection rendering, Authority startup, focused restore/fault tests, truth-state docs                               | PASS   | GPT 5.6 Sol plus GPT 5.5                                        | dual independent PASS after startup, terminal-marker, writer-byte, no-intent ownership, final-rmdir, parent-swap, directory-fsync, resumable-COMMIT, exact pending-pair, and read-only tree-preflight corrections; canonical self-hashed intent; tombstone-first no-replace publication; strict backup-byte round-trip; source-loss and terminal recovery; unknown state preserved; explicit cooperative-parent residual; typecheck/lint/format/diff PASS; unit 114/114; integration 156/156; security 219/219; full 253/253; 21 tests; verify/built E2E/double-build PASS                                                                                                                                                                                                                                                                                                                                                                              |
| P0-4D                | Expose bounded owner backup/restore and prove fresh restored runtime              | GPT 5.6 Terra plus Codex Sol 5.6 integration                   | implementer      | vault registry, Authority, wire/HTTP/server, API client, CLI, E2E/smoke, focused tests, truth-state docs                                                      | PASS   | GPT 5.6 Sol                                                     | independent PASS after canonical macOS fixture correction; six owner leaf/hash routes; configured private restore root; content-free durable 32-plan no-eviction registry; strict API client; explicit plaintext-approval CLI; old-token rejection; fresh-credential CLI/API-client/official-MCP retrieval; exact four MCP tools; typecheck/lint/format/diff PASS; unit 114/114; integration 164/164; security 227/227; full 261/261; 21 tests; verify/built E2E/double-build PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P0-WEB-F0            | Ship truthful read-only browser health foundation                                 | Codex root plus delegated implementation and impeccable review | implementer      | browser API client, Meter Bridge web source, build/server/gates, health/a11y tests, screenshots, design/truth-state docs                                      | PASS   | Independent impeccable finish and adversarial reviewers         | final finish PASS after contrast, first-viewport ledger, failure-copy, and mobile-route corrections; adversarial correction covers every accepted `ok`/vault combination, Fetch-opaque redirect classification, and unique formatter counts; exact credential-free loopback GET /health only; exact-Origin real-browser proof; no owner authority or mutation; 1440/1280/390/360 evidence; typecheck/lint/142-unique-file format/diff PASS; unit 126/126; integration 176/176; security 239/239; full 282/282; a11y 9/9; 23 tests; deterministic eight-artifact verify/built E2E PASS                                                                                                                                                                                                                                                                                                                                                                   |
| P0-WEB-F1            | Add bounded memory-only browser owner-session transport                           | Cloud GPT/Codex only; Qwen 3.8 27B explicitly skipped          | implementer      | daemon CSRF cookie boundary, browser owner client, inline Unlock/Lock/status UI, focused tests/screenshots, durable docs                                      | PASS   | Independent cloud release and security reviewers                | both reviews PASS with no findings; exact same-textual-host loopback admission; fresh CSRF before serialized verify POST; hard/lifecycle/SW locks; no owner product action; shipped IPv6 uses localhost over an `::1` listener; one-shot real Chrome evidence; unit 138/138; integration 189/189; security 252/252; full 301/301; a11y 15/15; 24 test files; final verify and identical two-build eight-artifact manifest PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P0-WEB-F2A           | Add strict read-only owner proposal list/detail contracts                         | Cloud GPT/Codex only; no local model; Qwen 3.8 27B skipped     | implementer      | proposal schema/wire, daemon strict workers and HTTP, Node/browser-owner clients, focused tests/build/docs                                                    | PASS   | `f2a_release_rereview` and `f2a_security_rereview`              | both final independent reviews PASS; security focused run 73/73; exact owner-only GETs; 256-KiB proposal and 512-KiB endpoint caps; descriptor-bound proposal/related-record workers; no UI/decision/MCP expansion; unit 142/142; integration 199/199; security 265/265; full 314/314; a11y 15/15; 24 tests; 150-file format; verify/built E2E and identical ten-artifact builds PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P0-WEB-F2B           | Render the strict owner reads as a responsive read-only Review Inbox              | Cloud GPT/Codex only; no local model; Qwen 3.8 27B skipped     | implementer      | web source/design brief/product brief, static/a11y tests, Playwright/axe gate, setup/build scripts, screenshots, durable docs                                 | PASS   | `f2a_release_rereview` and `f2a_security_rereview`              | both final independent reviews PASS with no P0-P2 findings; content-free queue; explicit detail; text-only hostile data; synchronous authority-loss purge; late-result suppression; safe focus; five viewports; 15 axe scans with zero violations; 19 exact review routes; no decision or MCP expansion; unit 142/142; integration 199/199; security 265/265; full 324/324; a11y 25/25; 24 tests; 152-file format; verify/built E2E and identical ten-artifact builds PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P0-RETRIEVAL         | Ship the real disposable SQLite FTS5 lexical projection                           | Cloud GPT/Codex implementation; local solo verification        | implementer      | packages/index, daemon authority, focused tests, truth-state docs                                                                                             | PASS   | Independent local clean-worktree verification (this checkpoint) | clean-checkout 142/142 unit, 215/215 integration, 281/281 security, 340/340 full, 25/25 a11y, benchmark floors zero, deterministic double build, built E2E including live FTS search/delete/rebuild proof; one acceptance-matrix format drift corrected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P0-VERIFY-CORRECTION | Independently verify 6480f6a clean and correct reproducibility                    | Local solo agent                                               | implementer      | docs/BUILD_STATE, docs/ORCHESTRATION_STATE, docs/ACCEPTANCE_MATRIX, .gitignore, quarantine policy                                                             | PASS   | This checkpoint                                                 | clean-worktree verification recorded; matrix reformatted; invalid untracked legacy bridge quarantined byte-identically under ignored quarantine/; benchmark artifact policy decision recorded; Node engine evidence documented; full verify PASS in corrected tree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P0-WEB-F3            | Ship the proposal decision lifecycle (approve, edit, reject, merge)               | Local solo agent                                               | implementer      | schema wire, daemon authority/HTTP, Node/browser clients, web decision UI, focused tests, e2e gate, durable docs                                              | PASS   | This checkpoint                                                 | serialized owner decision transaction over all five operations with idempotent replay, definitive conflicts, tombstone-reusing delete approvals, merge link symmetry; one exact CSRF owner route; strict clients with no blind retry; two-step UI confirmation, inert hostile editing, purge on lock; unit 145/145, integration 237/237, security 287/287, full 362/362, a11y 25/25, 26 tests, 155-file format, verify and deterministic double build PASS, real-Chromium decision flow viewports=5 axe 0/0 routes=23                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P0-CRUD-F1A          | Ship the owner memory library read slice                                          | Local solo agent                                               | implementer      | schema wire, daemon authority/HTTP, Node API client, focused tests, durable docs                                                                              | PASS   | This checkpoint                                                 | canonical owner-memory wire DTOs; owner-only all-or-nothing list/FTS-search/detail Authority reads; exact `POST /v1/owner/memories` and `GET /v1/owner/memories/:id` routes with 4-KiB cap, browser CSRF ceremony, and no route shadowing; strict Node client parsers with content-free list invariants, canonical-record revalidation, and id-mismatch rejection; tombstone absence across list/search/detail; sanitized corrupted-leaf closure; typecheck/lint/format/diff PASS; unit 158/158; integration 248/248; security 298/298; full 386/386; a11y 25/25; 27 tests; verify and deterministic double build PASS; no owner mutation, UI, browser client, CLI, or MCP expansion                                                                                                                                                                                                                                                                    |
| P0-CRUD-F1B          | Ship versioned owner memory mutations and history                                 | Local solo agent                                               | implementer      | schema wire/validate, daemon authority/HTTP, Node/Browser API clients, focused tests, durable docs                                                            | PASS   | This checkpoint                                                 | canonical wire DTOs and fail-closed validators; create/update/supersede/expire/delete Authority operations; version conflict 409 and sensitivity downgrade 400 rejection; version archiving in `history/memories/${id}.v${version}.json`; fail-closed 503 history reader; restart-safe durable mutation outcome registry `audit/mutations.jsonl`; outcome recovery on timeout; exact owner HTTP routes with CSRF; Node client and BrowserOwnerSession transport; typecheck/lint/format/diff PASS; unit 195/195; integration 256/256; security 306/306; full 431/431; a11y 25/25; 28 tests; verify and deterministic double build PASS; no UI or MCP expansion                                                                                                                                                                                                                                                                                           |
| P0-POLICY-UI-A       | Ship the owner assistant profile policy backend and clients                       | Local solo agent                                               | implementer      | schema wire/validate, daemon authority/HTTP/assistant-config/assistant-connection, Node/browser clients, CLI setup, build script, focused tests, durable docs | PASS   | This checkpoint                                                 | canonical wire DTOs and fail-closed validators; owner-only list/detail/create; versioned mutations with mutationId + expectedPolicyVersion, replay idempotency, definitive conflicts, outcome_unknown, restart-survivable `audit/assistant-mutations.jsonl`; token-only rotation without version bump; fail-closed propose for disabled/expired assistants across all four MCP operations; eight owner-only HTTP routes, config route the only token-file-path surface; real official-MCP-SDK child connection probe, nine content-free classifications, deadline-clamped timeout killing the child; owner-only simulator with preview parity and no receipts; strict Node/browser clients with byte caps; CLI setup emits canonical daemon config; typecheck/lint/format PASS; unit 233/233; integration 277/277; security 327/327; full 490/490; a11y 26/26; 31 tests; verify, built E2E, and deterministic double build PASS; no UI or MCP expansion |

| P5A-1 | Recover coherent shared wire contract and consumers | GPT 5.6 Terra | implementer | schema wire types, API contract, daemon response/authority, CLI/MCP adapters, two tests | PASS | GPT 5.6 Sol plus GPT 5.6 Sol fallback for unavailable Kimi K3 | typecheck 0; unit 35/35; integration 21/21; security 9/9; full 49/49 |
| P5A-2 | Repair TypeScript and test infrastructure | GPT 5.6 Terra (fallback for unavailable Qwen3.8 27B and GLM 5.2) | implementer | `tsconfig.check.json`, test runner, filtered-run cleanup test tag | PASS | GPT 5.5 fallback for unavailable GLM 5.3 | effective 17 aliases; exact 10-file discovery; typecheck 0; unit 35/35; integration 21/21; security 10/10 with empty isolated temp root; full 49/49; empty E2E/a11y exit 1; invalid filter exit 2 |
| P5A-3 | Harden the API client | GPT 5.6 Terra (fallback for unavailable GLM 5.2 and Kimi K3) | implementer | API-client source/tests and only necessary production caller adaptations | PASS | GPT 5.5 fallback for unavailable GLM 5.3 | initial CHANGES_REQUIRED on redirect escape; C1 PASS with redirect target 0 requests; typecheck 0; unit 37/37; integration 31/31; security 22/22 with empty isolated temp root; full 61/61 |
| P5A-4A | Harden daemon credentials and immutable caller resolution | GPT 5.6 Terra; unavailable GLM 5.2 hardening role recorded | implementer | daemon auth and bounded auth tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | initial Sol CHANGES_REQUIRED; C1 dual-review PASS; unit 49/49; security 34/34 with empty isolated temp root; full 73/73 |
| P5A-4B | Harden daemon HTTP lifecycle and browser boundary | GPT 5.6 Terra; unavailable GLM 5.2 hardening role recorded | implementer | daemon HTTP/server and bounded HTTP tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | initial dual-review CHANGES_REQUIRED on path traversal and owner-token-path inconsistency; C1 dual-review PASS; unit 49/49; integration 45/45; security 48/48 with empty isolated temp root; full 87/87 |
| P5A-5 | Replace production MCP transport with the official SDK and exact safe surface | GPT 5.6 Terra fallback for unavailable Kimi Coder | implementer | MCP source/package and official SDK process tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | initial dual-review CHANGES_REQUIRED on post-dispatch identity check/fail-open role inference; C1 dual-review PASS; separate daemon+MCP subprocesses; unit 49/49; integration 43/43; security 46/46 with empty isolated temp root; full 85/85 |
| P5A-6 | Complete CLI and generic/Qwen configuration | GPT 5.6 Terra fallback for unavailable GLM 5.2/Kimi K3 | implementer | CLI source/package and CLI/config process tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable Kimi K3 | strict pre-dispatch parser; generated descriptor official-SDK smoke PASS; unit 49/49; integration 43/43; security 54/54 with empty isolated temp root; full 86/86 |
| P5A-7 | Complete multi-assistant daemon/MCP integration and handoff security matrix | GPT 5.6 Terra fallback for unavailable Kimi Coder/GLM 5.2 | implementer | handoff schema/core, daemon authorization and persisted loader, daemon/MCP integration tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | C1 fixed target/policy/expiry/projection/audit defects; C2-C4 fixed raw-file, UTF-8, symlink, filename/ID, duplicate, ancestor-race, resource-cap, protocol-order, and partial-write defects; final dual-review PASS; unit 50/50; integration 50/50; security 60/60 with empty isolated temp root; full 93/93 |
| P5A-5D | Complete authorized active-handoff context preview through daemon and official MCP | GPT 5.6 Terra fallback for unavailable Kimi Coder | implementer | canonical preview wire, shared selector, daemon/MCP adapters, Context Passport, API/HTTP/daemon/MCP tests | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | initial Sol CHANGES_REQUIRED on consumed status, default-project metadata, and post-render truncation; C1 dual-review PASS with canonical deliverability, consistent effective project, and whole-item 40,000-byte UTF-8 admission; unit 52/52; integration 50/50; security 60/60 with empty isolated temp root; full 95/95 |
| P5A-8 | Produce deterministic runnable artifacts and truthful release gates/docs | GPT 5.6 Terra fallback for unavailable Qwen3.8 27B | implementer | build/format/smoke scripts, runtime package metadata, CLI artifact resolution, boundary/state docs | PASS | GPT 5.6 Sol plus GPT 5.5 fallback for unavailable GLM 5.3 | dual independent review PASS; pinned esbuild/Prettier; five executable artifacts with consecutive identical hashes; explicit unique 119-file format scope; built daemon/CLI/official-MCP/handoff-worker E2E; unit 52/52; integration 50/50; security 60/60; full 95/95; frozen offline install and full verify PASS |

## Active blockers

- `Kimi K3`, `GLM 5.3`, and `Omni Gemini 3.6 Flash` are not callable model labels in this harness. Their completed tasks used explicit recorded fallbacks; no response was simulated.
- P5A-1 restored a clean typecheck and the current nonempty unit/integration/security/full suites.
- P5A-2 made all 17 aliases effective, made discovery deterministic and symlink-safe, made invalid/empty selections fail, and proved security-only cleanup under an isolated temporary root.
- Root build and format gates are meaningful. The built artifact smoke and
  maintained Playwright/axe Review Inbox gate are nonempty; accessibility remains
  partial because later product routes and human assistive-technology testing do
  not yet exist.
- P5A-3 now enforces exact loopback bases, secure token-file-only production construction, cancellation/timeouts, bounded fatal UTF-8 response decoding, sanitized errors, and redirect refusal with no body resend.
- P5A-4A now uses 256-bit credentials, exact POSIX 0700/0600 storage, digest-only fixed-length constant-time resolution, duplicate-secret denial, fresh caller copies, and tested reload-based rotation.
- P5A-4B now enforces exact loopback/Host/Origin handling, owner-only bounded single-use CSRF, shared path-safe filesystem identifiers, bounded fatal-UTF-8 input, response caps, sanitized status mapping, canonical-only owner startup/rotation, and bounded idempotent shutdown with clean-marker/listener/port-release evidence.
- P5A-5 now uses official SDK lifecycle/framing/cancellation, exactly four strict tools, token-file-only production configuration, bounded I/O, protocol-clean stdout, pre-dispatch daemon-owned identity proof, and separate daemon/MCP subprocess evidence. P5A-5D connects `includeActiveHandoff: true` through the same reviewed selector as explicit handoff reads while preserving strict schemas, cancellation, one direct preview receipt, and unauthorized noninterference.
- P5A-6 now provides the required strict command surface, sanitized diagnostics, owner setup/rebuild/verify routing, read-only generic/Qwen descriptor generation, and an official-SDK smoke launch without token-content emission.
- P5A-7 now enforces exact target/project/purpose/policy/status/expiry/integrity/budget gates, policy-filters every referenced record, returns truthfully rehashed projections, keeps selector and denial evidence owner-only, and proves assistant noninterference through the official MCP process. Persisted handoffs use a bounded inode-anchored loader worker because Node lacks descriptor-relative `openat`; invalid entries remain in place for repeated rejection, directory/byte/output/time limits fail the complete handoff set closed, and platforms without usable `O_NOFOLLOW`/`O_DIRECTORY` expose no persisted handoffs.
- P5A-5D now uses one effective requested/default project across selection, record filtering, ranking, passport metadata, and receipts; preserves canonical approved/consumed deliverability; and enforces the Context Passport hard limit by admitting only complete UTF-8-bounded memory/handoff items so Markdown and structured evidence cannot drift.
- P5A-8 now pins esbuild and Prettier, emits five executable ignored artifacts with deterministic manifests, points runtime package metadata at `dist`, isolates source-test package resolution with an explicit condition, and proves a real built daemon/CLI/official-MCP/handoff-worker lifecycle. It does not claim cross-platform reproducible builds, a signed installer, or web/accessibility readiness.
- P0-2-C2 makes tombstone authority and audit recovery strict and bounded, uses symlink-safe projection replacement, serializes in-process record/handoff/delete/rebuild publication, prevents stale rebuild publication, rejects zombie writes, keeps deletion immediately authoritative, resumes cleanup without duplicate tombstones, and reports truthful owner HTTP state. Two independent C2 reviews passed; multi-daemon writers, journal rotation, future export/import, backup, cache, vector, and durable FTS surfaces remain unclaimed.
- P0-3A-C1 replaces the old object seam with a strict bounded `0.2` contract and
  deterministic tombstone-first merge. It passed two fresh independent reviews
  and deliberately does not claim a `.mem` file/archive, streaming extraction,
  transactional vault import, secret detection, encryption, backup/restore,
  unknown resource-kind preservation, or official conformance.
- P0-3B-C2 adds dual-reviewed close-integrity hardening to the internal regular-file container. It is not an archive and
  performs no extraction or vault mutation. Node's
  lack of descriptor-relative `openat`/`linkat` leaves malicious same-user
  ancestor swaps explicitly unclaimed, so the pathname API requires a trusted,
  cooperatively controlled directory.
- P0-3C0-C2 adds a corrected strict read-only vault snapshot and owner-only planning/export
  prerequisite. Export commit rechecks the exact issued plan and current state
  under the in-process memory mutation queue before calling the reviewed
  exclusive regular-file writer. Secret review is explicit owner
  confirmation only; it is not automatic scanning and makes no secret-free claim.
  C1 requires exact own-data Authority inputs, both canonical directories,
  a running raw-byte ceiling, raw-order tombstone authority, stable external
  directory identity, review-covered plan hashes, and a bounded cache of authority
  metadata plus normalized owner-supplied export extension data. That extension
  can contain arbitrary reviewed strings; the cache adds no source/destination
  paths and retains no review/full memory bundle. C2 also linearizes an absent
  tombstone leaf only after exact opened-audit-directory revalidation.
  Cross-process writers and same-user ancestor containment remain unclaimed.
- P0-3C1 adds owner-approved same-vault import commit, exact private staging,
  strict bounded journal authority, independent recovery action rederivation,
  exact final-state/count/output/projection preflight, deterministic
  tombstone-first roll-forward, startup recovery, and read/mutation barriers.
  Exact 0700/0600 modes, 512-action, 256-KiB-row, 8-MiB/128-row journal,
  64-MiB output/projection, and 10,000-record limits fail closed. Partial tails
  and ambiguous unrecorded artifacts are preserved; cleanup is authorized only
  by captured inode or completed journal state. The bounded checkpoint is opaque
  recovery continuity, not complete semantic audit history. No public
  HTTP/wire/API-client/CLI/MCP/web route, cross-vault rewrite, archive/extraction,
  streaming parser, encryption, automatic secret scan, backup/restore, official
  conformance, or multi-daemon coordination is claimed.
- P0-3C2 exposes only safe `.mem` leaf names over six owner-authenticated POST
  routes. Paired inbox/outbox roots are startup configuration, must pre-exist as
  distinct canonical real 0700 directories owned by the current UID, cannot
  overlap each other or the vault, and are device/inode-bound through nonzero
  no-follow directory descriptors at startup and use. Request bodies are capped
  at 4 KiB; preview responses omit review bundles, paths, extension data, and
  memory text, sample at most 512 actions/16 structured conflicts, and cap at
  512 KiB. Approval is an out-of-band owner attestation, not secret scanning.
  Commit/recovery make one attempt and report post-dispatch uncertainty as
  `outcome_unknown`; strict status/recovery resolve durable journal/output state
  after restart through bounded 32-entry exact import and export outcome bindings.
  The API client and CLI accept no directory path. Assistant MCP
  remains exactly search, context preview, propose, and handoff read.
- P0-4C restores only one exact canonical backup into an absent safe leaf under
  an existing owner-private parent. Its self-hashed intent binds filesystem
  identities and the complete rederived plan; intent is the roll-forward point
  of no return. It publishes tombstones first, rebuilds the lexical projection,
  strictly reproduces the source backup bytes before COMMIT, resumes exact
  pending hard-link states, recovers before normal Authority open, and preserves
  unknown state. It writes no credentials. P0-4D adds owner-only workflows and
  fresh-runtime proof. Merge, overwrite, cross-vault rewrite, encryption, secret scanning, multi-daemon
  coordination, and malicious same-UID pathname containment remain unclaimed.
  The tested cooperative-parent residual can leave only an empty transaction
  directory under a displaced parent when replacement occurs after `mkdir` but
  before open.

## Current verification

- `pnpm typecheck`, `pnpm lint`, `pnpm format:check` (162 maintained files),
  and `git diff --check` — PASS.
- `pnpm test` — PASS, 525/525 full (unit 268/268, integration 277/277,
  security 327/327, a11y 26/26) across 32 discovered `*.test.ts` files.
- `pnpm verify` — PASS end to end including built smoke and both
  five-viewport Playwright/axe gates: the review/memory gate with a real
  edit-and-approve decision flow and built Memory Library CRUD journey
  (`viewports=5 axeSeriousCritical=0 axeAll=0 reviewRoutes=23
memoryListReads=18 memoryDetailReads=14 memoryHistoryReads=1
memoryCreates=2 memoryMutations=5 memoryMutationStatusReads=1
memoryCsrfCeremonies=25`) and the new Assistant Profiles policy journey gate
  (`viewports=5 journey=1024x768 axeSeriousCritical=0 assistantListReads=9
assistantDetailReads=11 assistantCreates=1 assistantMutations=8
assistantMutationStatusReads=1 assistantConfigReads=1
assistantConnectionTests=3 assistantSimulations=1
assistantCsrfCeremonies=13`), both with `unexpected=0`.
- `pnpm test:e2e:built` — PASS with the daemon bundle externalizing the MCP
  SDK so the built server spawns real official-SDK MCP children.
- Two consecutive production builds emitted the identical ten-artifact
  manifest recorded in `docs/BUILD_STATE.md` and `docs/ACCEPTANCE_MATRIX.md`.

## Exact next action

Implement `P0-CONTEXT-UI`: the visual Context Passport UI over the existing
context-passport backend surface, under the same rules that governed
P0-POLICY-UI-B — content-free list rows, explicit-selection detail
disclosure, structured versioned editing with preserved-draft conflicts,
two-step destructive confirmations, owner-only surfaces, strict text DOM,
Lock purge, exact per-viewport route counters in the built browser gate, and
zero axe serious/critical violations. No raw token content may be displayed
anywhere, and the assistant MCP surface stays exactly four tools. Keep the
benchmark artifact-policy correction and release hardening visible.

- B1 continuity record (2026-09-05): resume from B0e source base `867946487b176e6a5fc5c02aaab4921c62e8a3b8`; B1 Activity UI source, native Sol browser gate, root verify, and double-build evidence are accepted. The earlier sandbox-blocked attempt is historical. P0/MVP and C/D/E/F/G remain incomplete.

### Current B1 orchestration state (2026-09-05)

Native Sol’s final Activity browser evidence is PASS: 25 cells (5 viewports × 5 actual modes), Axe 0, unknown routes 0, 23 deep cases, 63 list GETs, 10 detail GETs, 0 writes, 0 unknown Activity routes, 0 unavailable-vault requests, direct real-daemon owner-read receipt/audit/activity deltas 0, 11 screenshots, cleanup complete. Synthetic intercepted fixtures are explicitly not real-backend operation integration. Terra’s frozen source/correction set is complete through typecheck/web build: initial UI, five security corrections, four pagination/busy/coverage corrections, mobile visible 44px wrapped nav, and terminal cursor refusal. AGY’s fifth selected model was Gemini 3.8 Flash High for static review; two incorrect claims were rejected. Qwen fixture audit was rejected as backend proof and local Qwen was unloaded afterward. Luna’s latest runtime record is pressure 1, swap 1890.25 MiB, `models[]` empty. GLM 5.3 quota fallback remains Sol.

**B1 is accepted.** Root recorded exit-0 `pnpm verify` and deterministic equality across all 10 artifacts. Exact staging/local commit remains pending root final review. C0 Handoff storage/read is planned but not implemented; C/D/E/F/G and P0/MVP remain incomplete.

## Historical C0 orchestration state — final durable checkpoint (2026-09-05)

C0 strict owner storage/read is ACTIVE and ACCEPTED at the root checkpoint. It uses existing worker/descriptor boundaries with strict owner current/history modes and independently validated parent envelopes. Assistant v1 remains compatible and never selects history. Success snapshots are deeply immutable; private `dev`/`ino`/`size`/`mtimeNs`/`ctimeNs` stamps are independently validated within nonnegative 64-bit bounds. Canonical candidates, ID/version, schema/hash/UTF-8, no-follow/inode, parent identity, and source limits are enforced. The unchanged 8 MiB raw-source cap and 8 MiB + 64 KiB worker-output cap can make large valid sources unavailable.

History permits arbitrary retained baselines only with contiguous retained versions, treats identical same-version precommit artifacts as no-ops, and rejects gaps, newer/conflicting archives, orphans, malformed candidates, and binding changes. Legacy history absence is a bounded trusted empty result after double observation; no read creates directories. No full-history, cross-process atomicity, or undetectable-ABA guarantee is made, and reads do not refresh or write receipts/events.

No owner HTTP/API/client/UI/writer/backup work is included. Full C Handoff authoring/history/approval is PARTIAL; C1 lifecycle/API/client+UI, D recovery/backup, E review gaps, F benchmark policy, and G hardening remain pending. P0/MVP are NOT COMPLETE.

### Historical C0 resume note

Review the Luna owner-Handoff map first, including its unapproved route/replay-DTO proposals; then take a bounded owner writer/Authority projection packet through HTTP/API-client/browser-client and independent review. Root will create canonical evidence JSON and perform exact staging/local commit after document review; no commit hash is invented. Benchmark hash `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` remains protected and unstaged; quarantine is untouched. Account use is 83% / 17% remaining, not a hard limit and with no reset redeemed. Per the user’s §27 instruction, pause new phase assignments after this bounded accepted checkpoint; do not claim blocked or mission complete.

## Current C1 candidate orchestration state and capacity review gate (2026-09-05)

### Status and verified candidate boundary

- Accepted revision: `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0 only). All C1/F1 candidate edits remain uncommitted. P0/MVP are NOT COMPLETE.
- Root full verification (`work/resume-c1-verify-frozen.log`):
  - Exit 0: **848/848 unique tests**, **26/26 accessibility tests**.
  - Typecheck, lint, format, production build, and production smoke (web, daemon, CLI, API client, official MCP, backup/restore, worker) all pass.
  - Browser gates: Review 5, Policy 5, Context 25, Activity 25 all pass with axe 0 and unknown routes 0. Context produced 8 expected assistant receipts; Activity produced 0 owner-read receipt/audit/activity deltas.
  - No C2 Handoff UI gate exists yet.
  - Initial test run failed 846/847 before legacy corruption fixture reordering, then backup new test typing fix; final run passed 848/848 actual.
  - **These PASSes are a PRE-CAPACITY-FIX candidate, NOT final C1 acceptance.**

### Worker roles and attribution

- **Orchestrator**: GPT-6 Astra.
- **Main workers**: Actual Gemini 3.8 Flash (High) via agy file tools and supplied source. Implemented primary mutations, schemas, clients, HTTP routes, security tests, and backup compatibility. Denied RunCommand/ListDir attempts returned empty results and are not counted as worker PASS.
- **Worker fallbacks & assists**:
  - GLM 5.2 read Authority reached 429 quota after edits; GLM 5.3 read clients timed out after edits.
  - Native Luna fixed cursor compact encoding and test defects. Independent 6-test writer fault suite passed.
  - Legacy writer used actual Terra fallback after GLM 5.2 timeout; root integrated ancestor binding.
- **Root integration & corrections**:
  - Rejected initial review false claims alleging `current.nextRecommendedAction` and `policy.enabled` were absent against actual source and `selectHandoff`.
  - Corrected own `maxTokenBudget` packet error to the owning `tokenBudget` and test fixtures/typing without weakening production checks.

### BLOCKER: Capacity review and active remediation

- Independent native GPT-5.6 Terra read-only capacity review confirmed:
  - Writer at 1024 current files can publish 1025.
  - New, replacement, or history raw 8 MiB or worker 8 MiB + 64 KiB output growth can make previously readable owner storage unavailable.
- Active capacity task: `resume-agy-handoff-capacity` assigned to Gemini 3.8 Flash-high.
- Invariant: Writer MUST fail closed and reject BEFORE any writer filesystem modification. Preserves exact no-op, no autoprune, and no CAS claim.
- Mandatory gate: Terra independent review/tests + root verify after freeze required before any checkpoint. No fake accepted hash or commit claim.

### Storage, backup, and benchmark coordinates

- Current handoffs live at root `handoffs/*.json`; history at root `history/handoffs/*.vN.json` (do NOT use invented `handoffs/current` or `handoffs/history`).
- Durable mutation outcome registry: `audit/handoff-mutations.jsonl`, bounded and excluded from backup 1.
- Backup compatibility passed 27/27 including actual ownerCreateHandoff then createBackup. Full Handoff backup inclusion/restore D remains pending.
- F1 harness: Gemini primary + Luna 3 acceptance tests: 247 pre-deletion, 244 live, 61 queries, digest `ee31cc5fe6fa0c76a4594f2b0ee0dce4eed897831c41b2c5f2aeb768c040eaa8`, 9 measured retrieval floors zero, controls/probes true. Default ignored `.tmp/benchmark-results.json`; explicit `benchmark:update-evidence` only intentional (not run). Protected existing dirty `docs/benchmark-results.json` SHA `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` unchanged unstaged. Synthetic tombstones + production `isTombstoned` not real vault E2E; transport/auth/audit floors unmeasured; whole F/G pending.

### Current routing, resources, and next action

- Current routing: GPT-6 Astra orchestrator, agy Gemini 3.8 Flash main workers, Terra backup (capacity review). No local model, no new Sol/Luna/GLM.
- Account status: Changed externally from 99% used (2 resets) to 2% used / 98% remaining (1 reset). Root never invoked `consume_usage_reset`; do not redeem additional reset. Current availability allows continuing; no old near-quota pause claim active.
- Root RAM sample 2026-09-05T14:34:47Z: pressure 1 / swap 1610.25 MiB of 3072 (root measurement, not Luna). No services/cache/global changes/push/private vault sync. Vault destination unknown.
- Next execution after capacity accepted checkpoint:
  1. C2 authoritative owner approval preview (read-only exact current version/hash + target policy/ref gates metadata; client estimate insufficient).
  2. Handoff UI wizard/history/diff/lifecycle gates (inheriting SignalPatchbay, 5 actual modes: light, dark, high contrast, reduced transparency, reduced motion; no `allowedMemoryTypes` requirement).
  3. Phases D (Recovery/backup), E (Review history gaps), F (canonical evidence), and G (full release). No post-P0 scope until P0 PASS.

## F1 harness checkpoint — 2026-09-05

Accept the benchmark harness and artifact policy only. Actual Gemini primary implementation, historical Luna independent tests, and native Terra final review passed; focused harness 3/3 and root full working-tree verification 858/858 (before C2 edits). Default `pnpm benchmark` writes ignored `.tmp/benchmark-results.json`; only explicit `benchmark:update-evidence` changes canonical evidence, and that command has not run. The fixture contains 247 pre-deletion candidates, 244 live records and 61 queries; 9 measured retrieval floors are zero with positive controls. Transport/auth/audit gates remain explicitly NOT_MEASURED, and synthetic tombstone-helper evidence is not real-vault E2E. Protected original canonical SHA remains unchanged and unstaged. Full F and G are pending.
