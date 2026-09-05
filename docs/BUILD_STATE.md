# Build State

## Current authoritative release — 2026-09-05

**P0 COMPLETE. MVP COMPLETE.** All required product phases A–G pass. Source tests: 977/977; final named security scenario run: 39/39; source accessibility: 26/26; six browser gates, typecheck, lint, format, production smoke, and deterministic comparison of ten artifacts pass. The final audit-canary additions were verified in the 39-scenario run after the full suite. Browser coverage and scoped security limits are recorded in `release-evidence/p0-final/verification.json`.

Accepted checkpoints: D1 `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; joint UI `5ae36134b91735832b9d343e80e6c049b0c55388`; F benchmark/security `3cefc330a9963ccac45901c590e1d9261dc310b5`. This containing G commit completes the release record. Production source and artifact hashes still match the accepted browser/build evidence. The pure retrieval report correctly leaves transport/log scenarios NOT_MEASURED; the owning composite uses separately executed security assertions, with zero observed scenario violations, without claiming a leaked-byte measurement or exhaustive security coverage.

The runtime heartbeat is PAUSED, the sampler stopped with exit 0, and large local models are unloaded. User browser review is next, followed by GitHub push only after confirmation. No push has occurred. Notes are durable in the project and output files; private-vault synchronization awaits the destination and is not claimed. Optional P1 features remain backlog. All status sections below are historical and are superseded by this release decision.

## Current authoritative final F/G checkpoint — 2026-09-05

Final build state: C2, D2, E, Policy, Context, and Activity UI gates pass in the joint checkpoint. C2 is 25 cells + 36 synthetic cases with cleanup and Axe 0; D2 is 25 + 8; E covers five viewports and two lineage journeys. Source 977/977, a11y 26/26, typecheck, lint, format, built smoke, and deterministic ten-artifact double-build comparison pass. Durable evidence is under `release-evidence/ui-final/`; visual review is adjudicated PASS.

F is accepted by the scoped security-scenario report and composite benchmark result; named violating scenarios observed is 0, not a byte-level leakage count. The pure transport/log floor remains NOT_MEASURED. G validation passes; final record/checkpoint and monitor closure remain. Root owns staging/commit; no runtime mutation or private-vault sync is implied.

## Historical superseded status — 2026-09-05T20:24Z

D2 full shipping run passes 25 real cells + 8 synthetic cases with cleanup. E viewport/supersession run passes with zero Axe and recorded route/read/mutation/CSRF counts. C2’s earlier evidence is superseded by the epoch race; 36-case pagehide/owner-clear regression remains pending. Muse CSS correction and transparent handoff modal proof remain active. Terra’s stale-dialog fixes landed; corrected full suite is running. Last full tests 974/976; lint/typecheck pass; format check has five files outstanding. No build or commit is claimed here.

## D1 checkpoint update — 2026-09-05

D1 backend is accepted for the local checkpoint: 7/7 daemon integration, 97/97 root verification, full typecheck, coherent build, and real HTTP restore with fresh credentials pass. Root commit/hash is pending. D2 controller plus Muse view/CSS now typecheck/build; C2 full gate remains active, and E Terra fallback plus F/G remain.

## Current superseding build state — 2026-09-05

D1 focused verification is 97/97 PASS; coherent compatibility build and expanded typecheck PASS. Gemini V1 repair covers the baseline plus restart/source-absent and populated-history/tombstone cases, but independent review and checkpoint are pending. D2 client is 41 focused PASS; Muse recovery view and E hooks/component landed, controller remains unlanded. C2 fault matrix failed after 25 real cells; Terra repaired hidden-lock status and rerun is active. P0 remains incomplete.

## Active resumed status — 2026-09-05

This checkpoint accepts the bounded owner Handoff approval-preview API/schema/clients. C1 backend is `c41588c`, F1 harness is `f9d09a7`. Root focused preview verification passed 57/57, backend TypeScript and browser-only bundling passed, and native Terra independently accepted the core security boundary. Handoff UI remains incomplete; no UI files are part of this preview checkpoint.

C1 owner Handoff reads, durable create/revise/approve/status, atomic version history, and pre-publication capacity admission were accepted at `c41588cfa0fc90279188188f2214fe64fd7c0d63`. Parent checkpoint is `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0); Context UI and Activity UI remain accepted. P0/MVP are not complete.

Native GPT-5.6 Terra independently accepted the corrected capacity guard: primary capacity 9/9, independent padded-history 1/1, C0 security 15/15, writer/fault 10/10, and typecheck PASS. It now charges physical archive bytes and rejects before any publication changes. Root final verification after the correction passed 858/858 unique working-tree tests, 26/26 a11y, typecheck, lint, format, build, built smoke, and existing Review/Policy/Context/Activity browser gates. The total includes separate unstaged F1 harness tests; it is not a clean C1-only checkout count. See the latest entries in RELEASE_EVIDENCE.md and AGENT_LEDGER.md for attribution and limitations.

Current routing is GPT-6 Astra orchestration and GPT-5.6 Terra implementation/review fallback. Actual agy `gemini-3.8-flash-high` primary work hit individual quota; its completed edits remain attributed, and new Gemini work is paused until availability returns. No local model or new Sol/Luna/GLM dispatches. The C2 approval-preview contract is now frozen after actual Gemini planning and Terra review; C2 UI, D Recovery, E remaining Review journeys, F final benchmark evidence, and G release hardening remain required. Protected `docs/benchmark-results.json` remains unchanged and unstaged; F1 harness/artifact-policy changes are accepted in this separate checkpoint; full F/G evidence remains pending. No push or private-vault sync has occurred.

## Historical C0 owner Handoff storage reads checkpoint

Mission baseline `c691cf724d6be6c24cb54347baa22d90613dcdfe`; source base `a5cb6d295f6e481a91f625ce0e54bd26890806de` on `main` already accepts B1 Activity UI. This checkpoint accepts C0 storage reads only. A/B and F0 remain accepted; full Handoff phase C and P0/MVP remain incomplete.

Root `pnpm verify` exited 0: **686/686 unique tests**, separate **26/26 accessibility**, typecheck/lint/format/build, production web/daemon/CLI/API/MCP/backup-restore/worker smoke, Review 5, Policy 5, Context 25 and Activity 25. Browser Axe and unexpected routes were zero; Context produced eight intended assistant receipts. Activity deep evidence has 23 cases, 63 list GETs, 10 detail GETs, zero writes/unavailable-vault requests, and zero direct real-daemon owner-read receipt/audit/activity deltas. Deep Activity UI fixtures are synthetic. Cleanup completed. Independent Sol passed 15/15 security groups and built default-v1/owner-current-v2/owner-history-v2 checks. All ten artifact paths/sizes/SHA values matched across two root builds. Evidence: `docs/release-evidence/handoff-owner-reads/`; 21 changed synthetic screenshots hashed, desktop Context output inspected.

C0 reuses the existing worker/descriptor boundary, preserves assistant v1 and keeps history out of assistant selection. Strict owner reads distinguish trusted empty from unavailable, deeply freeze success snapshots, verify canonical candidates/schema/hash/UTF-8 and private file metadata, bind ancestors, and compare current observations around history. History claims continuity only from its earliest retained baseline. Legacy missing history is verified without creating directories. Reads create no receipts, events, recovery work or other writes. The 8 MiB raw-source cap and **8 MiB + 64 KiB worker-output cap** remain unchanged; metadata overhead can cause conservative unavailability. No full-history, cross-process atomicity or undetectable-ABA guarantee is claimed.

Actual Terra workers performed substantial implementation. The final metadata run ended with a provider capacity error after edits and is not a worker PASS. Root integrated Sol's final size guard and formatted the three production files; actual GLM 5.2 fallback returned a matching static patch afterward, with no tests or filesystem access. Sol independently tested; Luna edited continuity records, with root correcting active headings and cap wording. Root observed normal pressure 1, swap 1882.25 MiB and empty Ollama models at 09:17 UTC. No unrelated services/caches changed; private vault destination unknown, no synchronization claimed.

**P0 NOT COMPLETE. MVP NOT COMPLETE.** Next is C1 owner lifecycle/API/client contract review and implementation, then Handoff UI; D Recovery/backup, E Review gaps, F benchmark policy and G hardening remain required. Final account reading 86% used/14% remaining is not a hard limit; no reset was redeemed. Follow the requested §27 procedure: finish this bounded verified checkpoint, preserve the exact C1 packet and pause new phases. Protected benchmark SHA `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` remains unstaged; quarantine untouched; no push.

The sections below preserve earlier checkpoint history and do not supersede this active status.

## Historical B1 Activity checkpoint

Mission baseline `c691cf724d6be6c24cb54347baa22d90613dcdfe`; B1 source base `867946487b176e6a5fc5c02aaab4921c62e8a3b8`, branch `main`. This checkpoint accepts B1 Activity UI on top of accepted B0e. A0/A1 Context, F0 fixtures, legacy Activity, operational snapshots, strict mutation replay, and observed operational events remain accepted. The B1 accepted commit hash has not been created; no hash is inferred.

Root `pnpm verify` work/activity-ui-verify.log exited 0: **671/671 unique tests**, **26/26 accessibility tests**, typecheck, maintained-source pattern lint, formatting, production smoke and all browser gates. Review 5 viewports, Policy 5, Context 25 cells, and Activity 25 cells (5 viewports × 5 actual modes) passed; Axe 0 and unknown routes 0. Activity deep evidence covers 23 case IDs, 63 list GETs, 10 detail GETs, zero writes, zero unknown Activity routes, zero unavailable-vault requests, and cleanup. Direct real-daemon owner-read deltas for receipts/audit/activity were 0. The deep browser cases use synthetic fixtures and do not claim real-backend operation integration. Native Sol independent review passed. The second root `pnpm build` exited 0 and all 10 artifact paths, sizes, and SHA-256 values matched. Evidence: `docs/release-evidence/activity-ui/` and the projectless work logs.

B0e uses the existing event log. New exact private transitions project only as Activity v2 `operational_event`, with `observedAt`. Default v1 omits valid new transitions and preserves legacy private-metadata projection. Full source validation precedes filtering and cursor slicing; all physical rows remain digest-bound. Identical transition observations preserve the first public row/time; conflicts fail reads closed. Owning ID helpers retain existing IDs, with shared private import identity recomputation and strict Node/browser bounds.

Export, import, backup, restore and proven pending recovery observe only durable success. The caught read-before-append queue preserves operation results when audit I/O fails. Synchronous startup recovery freezes its proof and preserves the exact public result; reads await previously scheduled observations but create none. No historical backfill, lossless audit persistence, cross-process exactly-once, full-history or cross-page inode identity is claimed. A crash before queued startup observation can lose that observation.

Substantial implementation came from actual fresh Terra and Sol CLI workers, with independent native/fresh Sol tests. Root made only scoped test-integration fixes for review-queue selectors, mobile navigation assertions, and the permitted static Policy assistant-profile hash; all were verified. Luna promoted the seven owned continuity/evidence documents in this checkpoint. Five selected AGY Gemini 3.8 Flash High reviews were static reviews only; no backend identity echo or runtime PASS is attributed to them. The Qwen fixture audit was rejected for invalid fixture kinds, identities, and relationships, not merely as backend proof. Latest GLM5.3 review hit provider quota, with explicit Sol fallback. Latest root pressure was 1 with swap 1890.25 MiB and `models[]` empty; this is a root observation, not Luna direct sysctl output.

**P0/MVP NOT COMPLETE.** Next: C Handoff authoring/history/approval, D Recovery UI, E remaining Review history/refresh, F benchmark harness/artifact policy, and G final hardening. C0 storage/read is prepared as a contract/plan, not implemented. The protected benchmark SHA remains `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` and stays unstaged. Private vault target is unknown; no sync is claimed. Exact staging/local commit is pending root final review; no push.

## Historical checkpoint evidence

The sections below preserve earlier acceptance and route history; their old 'current' headings and counts do not supersede the active mission status above.

## Current phase

Phase 5A recovery is checkpointed at `80331ce`. The renewed Phase 0 audit found
that malformed persisted records and policies could cross the canonical boundary,
record hashing omitted authorization-relevant fields, and the policy engine did
not fail closed for every malformed value or missing purpose. `P0-1` implements
that first dependency and has **DUAL INDEPENDENT C2 REVIEW PASS**. `P0-2-C2`
implements the next bounded deletion-propagation correction and also has
**DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3A-C1` now implements the bounded canonical
portable-memory `0.2` object contract and has **DUAL INDEPENDENT C1 REVIEW PASS**.
`P0-3B-C2` implements the bounded internal regular-file container corrections and
has **DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3C0-C2` implements the strict owner-only
vault-state/export-plan/export-commit and import-preview foundation and has
**DUAL INDEPENDENT C2 REVIEW PASS**. `P0-3C1` implements bounded owner-approved
same-vault transactional import, deterministic roll-forward recovery, startup
recovery, and import/read/mutation barriers and has **DUAL INDEPENDENT REVIEW
PASS**. `P0-3C2` adds the bounded configured-root owner-only wire, loopback HTTP,
API-client, CLI, status, and recovery integration and has **DUAL INDEPENDENT
REVIEW PASS**. It does not add a portable assistant MCP tool or complete
cross-vault rewrite, restore, durable indexing, Review Inbox, or web work.
`P0-4A` implements the exact access-receipt/supported-event audit prerequisite
and deterministic bounded backup object/fixed-byte codec and has **DUAL
INDEPENDENT REVIEW PASS**. `P0-4B` implements strict live-vault loading,
descriptor-bound private backup-directory migration, an Authority-wide
in-process snapshot barrier, and exclusive `.mbak` publication and has **DUAL
INDEPENDENT REVIEW PASS**. `P0-4C` implements absent-destination isolated restore,
durable roll-forward recovery, strict byte-identical verification, and startup
fail-closed integration and has **DUAL INDEPENDENT REVIEW PASS**. Public owner
backup/restore routes and workflows are implemented by `P0-4D`, together with a
durable prepared-plan registry and a fresh built restored-daemon proof. The
independent review is **PASS** after correcting the macOS canonical-root test
fixture; no material production blocker remained.
`P0-WEB-F1` keeps the credential-free exact-loopback `GET /health` foundation
and adds only inline owner Unlock/Lock plus bounded owner status. The bearer is
memory-only, cleared from the field on submit, held inside one private session,
and dropped on Lock, authentication rejection, address change, idle close,
`pagehide`, BFCache restoration, or service-worker controller change. Internal
verify is transport proof only: it obtains fresh CSRF immediately before each
serialized POST and never retries an ambiguous mutation. Product workflows,
memory/review screens, and owner mutations remain unavailable. Both independent
cloud reviews (release and security) returned **PASS** with no findings.
`P0-WEB-F2A` adds the strict read-only owner Review Inbox prerequisite: exact
persisted-proposal validation, bounded owner-only list/detail wire and HTTP
routes, strict Node and browser-owner clients, and descriptor-bound proposal and
related-record workers. It adds no Review Inbox UI, proposal decision mutation,
CLI command, or assistant MCP tool. Both final independent cloud reviews
(`f2a_release_rereview` and `f2a_security_rereview`) returned **PASS**; the
security review's focused run passed 73/73.
`P0-WEB-F2B` renders those exact reads as a responsive read-only Review Inbox.
The queue contains content-free summaries, full proposal content loads only on
explicit selection, related records stay metadata-only, and every authority-loss
path synchronously purges proposal objects and DOM while stale-result guards
prevent repopulation. It adds no proposal decision route or mutation control. A
maintained Playwright/axe gate covers five viewports and final independent cloud
release and security reviews both returned **PASS** with no P0-P2 findings.
`P0-RETRIEVAL` at `6480f6a` replaced the thin in-memory re-export with the real
disposable SQLite FTS5 projection, worker-race, deletion-proof, and
schema-rebuild safety, and it has now been independently re-verified from a
clean temporary Git worktree. That clean verification exposed two
reproducibility defects that this correction checkpoint fixes: the committed
`docs/ACCEPTANCE_MATRIX.md` row drifted from the authoritative formatter, and a
never-tracked, syntactically invalid `apps/mcp/src/bridge.ts` legacy helper was
blocking typecheck and crashing the shared formatter in any tree that contained
it. The committed product itself never depended on that file: the clean
checkout built, tested, searched, deleted, rebuilt, and shut down correctly
without it.
`P0-WEB-F3` then shipped the proposal decision lifecycle end to end: the four
owner decisions (approve, edit-and-approve, reject, merge) over all five
proposal operations, one exact owner HTTP route with browser CSRF, strict Node
and browser clients, and Review Inbox decision controls with two-step
confirmation, hostile-text-inert editing, outcome-unknown refusal to retry, and
full purge on lock.
`P0-CRUD-F1A` then added the first owner Memory Library read slice: canonical
owner-memory wire DTOs, owner-only list/FTS-search/detail Authority reads and
HTTP routes, and strict Node API-client support with focused unit and
integration/security tests. It adds no owner memory mutation, Quick Capture,
browser memory client, Memory Library UI, CLI command, or MCP tool.
`P0-CRUD-F1B` then shipped versioned owner memory mutations and history: the five
owner memory mutation operations (create, update, supersede, expire, delete) and
the content-free descending version history reader. It introduces canonical wire
DTOs and fail-closed validators in `@memori/schema`, Authority write operations
with atomic markdown persistence (`memories/${id}.md`), version archiving
(`history/memories/${id}.v${version}.json`), version conflict (409) and
sensitivity downgrade (400) prevention, audited tombstone-first deletion,
fail-closed history reading (503 without quarantine on corrupt leaves), a durable
mutation outcome registry backed by `audit/mutations.jsonl` that survives daemon
restarts and enables outcome recovery on client timeout, exact owner-authenticated
loopback HTTP routes (`POST /v1/owner/memories/create`, `POST /v1/owner/memories/:id/mutation`,
`GET /v1/owner/memories/:id/history`, `GET /v1/owner/memory-mutations/:mutationId`),
strict Node client methods, and browser-owner session transport with fresh CSRF
tokens and no blind retries.
`P0-CRUD-F1C` then shipped the real owner Memory Library, FTS search UI, Memory
Detail/History UI, Quick Capture, and browser controls for the owner mutation backend:

- Browser-owner transport extensions for memory reads: `session.memoryList()` and
  `session.memoryDetail()` with CSRF token management, exact byte caps (512 KiB),
  and fail-closed response validation.
- Memory Library UI in `apps/web/index.html` and `apps/web/src/styles.css`:
  - FTS search input with 250ms debouncing, live status announcements, and clear button.
  - Multi-facet filtering by type, status, and sensitivity.
  - Content-free memory queue with accessible buttons showing title, type badge, status badge,
    sensitivity badge, and formatted dates.
  - Explicit-selection Memory Detail panel with canonical text rendered in
    `<pre class="memory-canonical-text">` and metadata grid using pure text DOM APIs (`textContent`).
  - Metadata-only Version History timeline showing descending version archive history without
    body leakage.
- Quick Capture modal and Owner CRUD mutation modals (Edit, Supersede, Expire, Delete):
  - Accessible modal dialogs with `role="dialog"`, `aria-modal="true"`, heading associations,
    Escape key dismissal, backdrop click dismissal, and visible close buttons.
  - Quick Capture with random hex `mutationId` generation, validation, and status recovery.
  - Edit modal with field population and 409 version conflict warnings.
  - Supersede modal for atomically retiring a memory with a replacement candidate.
  - Expire and Delete confirmation dialogs with explicit audit-backed confirmations.
- Strict security & privacy guarantees:
  - No JS-readable persistence of bearer or memory content: `localStorage`,
    `sessionStorage`, `indexedDB`, Cache API, and `document.cookie` never hold tokens,
    CSRF values, or memory text. The daemon sets an `HttpOnly`, `SameSite=Strict`,
    `Path=/v1/` CSRF-binding cookie that scripts cannot read; browser prefs use only
    the documented `memori.appearance.v1` localStorage key.
  - Strict text DOM APIs: zero `innerHTML`, `outerHTML`, or `document.write`.
  - Independent stale guards (`libraryEpoch`) and `AbortController` cancellation for all asynchronous operations.
  - Full memory purge on authority loss: lock, authentication rejection, and session close synchronously
    clear in-memory state and DOM.

`P0-POLICY-UI-A` then shipped the owner-only Assistant Profile policy backend
and every client that consumes it, with no visual Assistant Profiles or Policy
Editor UI: canonical wire DTOs and fail-closed validators in `@memori/schema`;
daemon Authority services for owner profile list/detail/create, the four
versioned policy mutations (update, enable/disable, set_expiry,
rotate_credential) with `mutationId` + `expectedPolicyVersion` optimistic
concurrency and a restart-survivable `audit/assistant-mutations.jsonl` outcome
registry; token-only credential rotation without a policy-version bump;
fail-closed proposing for disabled or expired assistants across all four MCP
operations; eight exact owner HTTP routes where the config route is the only
surface returning the token-file path; a real official-MCP-SDK child
connection probe with a classified content-free result whose timeout is
clamped inside the HTTP request deadline; an owner-only knowledge simulator
with preview parity and no audit receipts; strict Node and browser
owner-session client methods with bounded response caps; and a rewritten
`assistant setup` CLI command that emits the canonical daemon configuration
with explicit broad defaults. Verification: typecheck 0 errors, unit 233/233,
integration 277/277, security 327/327, full 490/490, a11y 26/26,
deterministic double build, and the full `pnpm verify` chain including the
five-viewport Playwright/axe gate and the built-artifact E2E. The visual
Assistant Profiles/Policy Editor UI is deliberately **NOT IMPLEMENTED** and is
the exact next action (`P0-POLICY-UI-B`).

## Current revision and working tree

- Branch: `main`
- P0-2 base checkpoint: `aef244b`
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
- P0-POLICY-UI-A owner assistant profile backend checkpoint: this commit
- This document now records the independently verified P0-RETRIEVAL state, the
  clean-worktree verification of `6480f6a`, the correction checkpoint's gates,
  the P0-CRUD-F1A owner memory read slice, the P0-CRUD-F1B versioned owner memory
  mutations and history slice, and the completed P0-CRUD-F1C owner Memory Library,
  Quick Capture, and owner CRUD UI vertical slice, and the P0-POLICY-UI-A owner
  assistant profile backend and client slice; earlier sections retain their
  historical review evidence.
  Generated `dist` artifacts and the `quarantine/` directory remain ignored.

## P0-CRUD-F1C owner Memory Library, Quick Capture, and owner CRUD UI (current)

### Scope shipped

- Canonical owner-only mutation wire DTOs and strict validators in `@memori/schema`:
  `OwnerMemoryCreateRequest` (title, canonicalText, type, tags, scope, sensitivity,
  sharing, metadata, validity, idempotency mutationId),
  `OwnerMemoryMutationRequest` union:
  - `update`: target memoryId, expectedVersion, bounded non-empty patch (title,
    canonicalText, type, tags, scope, sensitivity, sharing, metadata, validity),
    mutationId. Sensitivity downgrade is rejected.
  - `supersede`: target memoryId, expectedVersion, replacement candidate
    specification, supersedeNote, mutationId. Symmetric links established.
  - `expire`: target memoryId, expectedVersion, expiresAt timestamp, expireNote,
    mutationId. Sets status to expired while preserving canonical content.
  - `delete`: target memoryId, expectedVersion, audit reason, mutationId. Enters
    audited deletion service: durable tombstone written, active markdown deleted,
    FTS projection pruned, historical versions preserved.
  - `OwnerMemoryMutationResult` and `OwnerMemoryMutationStatusResult` reporting
    status (`committed`, `committed_with_index_rebuild_required`, `conflict`,
    `rejected`, `cleanup_pending`, `outcome_unknown`), memoryId, version,
    contentHash, and replay boolean.
  - `OwnerMemoryHistoryRequest` and `OwnerMemoryHistoryResult` reporting strictly
    descending version summaries (`total`, `truncated`, `nextCursor`, `versions`
    array with `isCurrent` boolean and content-free fields, `contentIncluded: false`).
- Authority engine operations in `apps/daemon/src/authority.ts`:
  - `ownerCreateMemory`: atomic `.md` with frontmatter, hash verification, version 1,
    event logging, FTS projection insertion, manifest index revision bump.
  - `ownerMutateMemory`: version conflict prevention (409), sensitivity downgrade
    prevention (400), version archiving to `history/memories/${id}.v${version}.json`,
    FTS fallback to `committed_with_index_rebuild_required` on projection failure.
  - `ownerMemoryHistory`: strictly descending order, fail-closed (503 `history_unavailable`)
    without quarantine upon any corrupted or tampered historical leaf.
  - Durable mutation outcome registry: in-memory replay cache backed by append-only
    `audit/mutations.jsonl`, reloaded on authority open across daemon restarts.
- Daemon HTTP routes in `apps/daemon/src/http.ts`:
  - `POST /v1/owner/memories/create` and `POST /v1/owner/memories/:id/mutation`
    dispatched through `outcomeSensitiveDispatch` for crash and timeout outcome recovery.
  - `GET /v1/owner/memories/:id/history` admitting validated `limit` and `cursor` query
    parameters while enforcing query-free invariant across all other routes.
  - `GET /v1/owner/memory-mutations/:mutationId` for outcome query.
  - All routes owner-authenticated; assistant tokens rejected with 403 `owner_required`.
- API client implementations:
  - `LoopbackDaemonClient` in `@memori/api-client`: `ownerCreateMemory`,
    `ownerMutateMemory`, `ownerMemoryHistory`, `ownerMemoryMutationStatus`.
  - Browser transport `BrowserOwnerSession`: pure browser implementation with CSRF
    token fetching, no blind retries, session-lifetime gating, and response parsing.
- Verification: 431/431 tests passing, 25/25 a11y tests passing, 0 typecheck errors,
  0 lint errors, 158 formatted files, deterministic builds.

## P0-POLICY-UI-B Assistant Profiles and Policy Editor UI (current)

### Scope shipped

The owner web app now renders the accepted P0-POLICY-UI-A backend as a full
Assistant Profiles surface (all changes in `apps/web/src/main.ts`,
`apps/web/index.html`, `apps/web/src/styles.css`; no daemon, schema, or MCP
change):

- Assistant navigation entry beside Memory Library/Review Inbox, locked-state
  aware; auto-load after unlock; a content-free summary list (display name,
  id, enabled/disabled/expired badges, policy version) with selection
  preserved across reloads and focus restored to the selected row on Back.
- Content-free detail view with a fully structured policy snapshot
  (scope allow-list with identifiers, memory types, purposes, sensitivity
  ceiling, token budget, max items, preview requirement, expiry or "never"),
  authoritative `propose-only writes` disclosure, and no raw JSON editing.
- Conservative deny-all creation dialog (display name, positive token budget,
  non-global scopes require identifiers), producing v1 disabled profiles.
- Structured Policy Editor committing versioned `update` mutations; definitive
  conflicts surface exact copy ("Conflict: The policy changed concurrently …")
  with the draft preserved and a Refresh path; every mutation posts
  `mutationId` + `expectedPolicyVersion` through the browser CSRF ceremony.
- Two-step enable/disable confirmation modals with explicit fail-closed
  consequence copy; credential expiry set/clear with local-time input;
  token-only rotation (no policy-version bump); all through `role="dialog"`
  modals with Escape/backdrop dismiss and opener focus restore.
- Configuration view — the only token-file-path disclosure — showing
  copyable Generic and Qwen descriptor JSON (never token content); a
  connection test dialog that auto-runs once per open and renders only
  pass/fail classifications ("Connection test passed", "Connection test did
  not pass: profile expired", …) with no invented status lights or
  animations; an owner-only content-free simulator (structured policy inputs,
  seeded vault content, titles and `payloadHash` evidence, never body text).
- `outcome_unknown` resolution strictly through
  `GET /v1/owner/assistant-mutations/:id` (one status read, no retry), with
  refresh/reselect recovery; assistant objects and dialog drafts purged on
  Lock; mobile single-pane behavior matching the Memory Library; the
  `--signal-deep` token fixing `.badge-assistant-enabled` WCAG AA contrast in
  light and dark schemes; owner/health disabled buttons rendered with solid
  `--signal-strong` instead of opacity.

### Product defects the gate exposed and fixed

- The browser-owner parser rejected policy `createdAt`/`updatedAt` fields, so
  every real assistant list response failed as malformed; the parser now
  accepts the exact canonical optionals.
- `renderAssistantDetail` could leave a stale "Loading…" panel after a failed
  load; failure paths now render truthful error states.
- Post-mutation reloads reset the selection, stranding the operator on the
  list; `loadAssistantList(keepAssistantId)` now preserves selection across
  all nine reload call sites.
- `discardAssistantDetail` left focus stranded; it restores row focus.
- A version conflict left no in-UI recovery path; a Refresh button now
  reloads the profile list.

### Verification

- `pnpm typecheck` 0 errors; `pnpm lint` PASS; `pnpm format` PASS;
  `pnpm test` 525/525 (unit 268/268, integration 277/277, security 327/327
  across 32 discovered `*.test.ts` files, including the new 34-contract
  `tests/web-policy-ui.test.ts` assistant UI suite and the new
  gate-existence contract); `pnpm test:a11y` 26/26; production build PASS.
- New built browser gate `scripts/web-policy-e2e.mjs` (wired as
  `test:e2e:web-policy:built` inside `test:e2e:built`) PASS:
  `viewports=5 journey=1024x768 axeSeriousCritical=0` with exact journey
  counters `assistantListReads=9 assistantDetailReads=11 assistantCreates=1
assistantMutations=8 assistantMutationStatusReads=1 assistantConfigReads=1
assistantConnectionTests=3 assistantSimulations=1
assistantCsrfCeremonies=13` and `unexpected=0` asserted per viewport; the
  non-journey viewports assert exactly one detail read (auto-load) and zero
  assistant mutations. The gate drives create → policy v2 → deterministic
  server-side conflict → v3 → enable (v4) → configuration → connection test
  (success, then expiry-driven `profile expired`) → simulator (one
  preview-parity match, canonical text absent from the page) → expiry
  set/clear → rotation → disable → a held `outcome_unknown` mutation (route
  held ~11s, resolved via the status route) → cookie/storage/token-leak
  checks → axe scans → Lock purge, and asserts the daemon CSRF cookie stays
  `HttpOnly`/`SameSite=Strict`/`Path=/v1/…` with no JS-readable bearer or
  assistant state and no "online" wording anywhere.
- Eleven durable screenshots in `docs/screenshots/web-policy/`: desktop
  create, list, detail, policy editor, configuration, connection test,
  simulator form, simulator result; mobile list and detail; dark and
  high-contrast library.
- Web artifacts after this checkpoint: html 64,659 `53073ede…`, js 267,908
  `8d3743f7…`, css 45,171 `7fec8211…`; daemon/CLI/MCP bundles unchanged and
  deterministic. Two consecutive builds emitted the identical ten-artifact
  manifest: cli 168,999 `54ae5b57`; handoff worker 20,089 `101e8f80`; daemon
  index 1,458,704 `242faa59`; proposal worker 18,315 `ea7ccf9b`; related
  worker 23,019 `bf0e3f43` (correcting a `bf0e8f43` transcription typo in the
  previous checkpoint's prose; the built bytes are unchanged); server
  1,457,416 `5e1cadab`; mcp 1,408,577 `5b730697`; web html 64,659 `53073ede`;
  web js 267,908 `8d3743f7`; web css 45,171 `7fec8211`.

## P0-CRUD-F1C browser evidence correction

### Confirmed gaps corrected

The shipped F1C browser evidence was audited against the built artifacts and
found overstated. Correction shipped without rewriting the Memory Library:

- The built Playwright/axe gate never drove a complete Memory Library CRUD
  journey; it now runs a 30+-step built journey at 1024x768 with exact
  per-viewport owner-memory route counters (`memoryListReads`,
  `memoryDetailReads`, `memoryHistoryReads`, `memoryCreates`,
  `memoryMutations`, `memoryMutationStatusReads`, `memoryCsrfCeremonies`,
  `unexpected`) asserted in addition to the 23 review routes.
- The viewport matrix used 768x1024; it now uses the required 1024x768.
- The gate asserted no cookie attributes; it now reads the real browser cookie
  jar and requires the daemon CSRF cookie to be `HttpOnly`, `SameSite=Strict`,
  and `Path=/v1/...`, and asserts clean `localStorage`/`sessionStorage`/
  IndexedDB/Cache API/URL with respect to bearer, CSRF, and memory content.
  Docs claiming "zero cookies"/"zero persistence" were corrected: the daemon
  intentionally sets an `HttpOnly`, `SameSite=Strict`, `Path=/v1/` CSRF-binding
  cookie that scripts cannot read; the truthful boundary is no JS-readable
  bearer/memory state.
- No durable Memory Library screenshots existed; the gate now writes ten
  curated PNGs to `docs/screenshots/web-f1c/` (desktop journey, mobile, dark,
  and high-contrast).

### Runtime defects the journey exposed and fixed

- Quick Capture and filter vocabularies used non-canonical enum values
  (`fact`/`goal`/`context`/`constraint`/`reflection` types, `internal`/
  `public`/`confidential` sensitivities, `user`/`assistant`/`vault` scopes)
  that the daemon's strict wire schemas reject with 400 `invalid_request`;
  the selects now offer the canonical 12 types, 4 sensitivities, and
  6 scope kinds, with a required scope-identifier field for non-global scopes.
- The browser client's memory summary/detail verification parser accepted an
  invented enum (`unverified`/`user_verified`/`system_verified`) while the
  daemon emits the canonical `VerificationState`
  (`user_confirmed`/`assistant_proposed`/`imported`/`inferred`), so every
  real memory list response was rejected as malformed. The parser and types
  now match the shared wire contract.
- Post-mutation detail reloads silently bailed because `loadMemoryList` reset
  the selection before refetching, leaving the detail panel stuck in
  "Loading…". List reloads now carry the intended selection id, and
  Edit/Expire restore focus to their opener buttons.
- Locking now synchronously purges Quick Capture and Edit dialog drafts and
  status text (previously only the list/detail DOM was cleared).
- The `.badge-type` cobalt text on the mineral field background measured
  4.24:1; it now uses `--signal-strong` (5.85:1 on field) passing WCAG 2.1 AA
  in light and dark schemes.

### Verification

- `pnpm typecheck` 0 errors; `pnpm lint` PASS; `pnpm format` 162 files;
  unit 233/233; integration 277/277; security 327/327 (full 490/490 across 31
  discovered `*.test.ts` files); a11y 26/26; production build PASS.
- `pnpm test:e2e:built` PASS reporting
  `viewports=5 axeSeriousCritical=0 axeAll=0 reviewRoutes=23
memoryListReads=18 memoryDetailReads=14 memoryHistoryReads=1
memoryCreates=2 memoryMutations=5 memoryMutationStatusReads=1
memoryCsrfCeremonies=25` with `unexpected === 0` asserted per viewport.
- Daemon/CLI/MCP bundle hashes are unchanged from the `eacfdbe` manifest; the
  three web artifacts changed (css 41,575 `f464ce51`, js 211,873 `eabeedbf`,
  html 37,892 `4673fc03`), consistent with a web-only correction.

## P0-POLICY-UI-A owner assistant profile backend

### Scope shipped

- Canonical wire DTOs and strict validators in `@memori/schema`:
  `OwnerAssistantProfileSummary`, `OwnerAssistantProfileDetail`,
  `OwnerAssistantProfileCreateRequest`, `OwnerAssistantProfileMutationRequest`
  (`update`, `enable`, `disable`, `set_expiry`, `rotate_credential`),
  `OwnerAssistantProfileMutationResult`, `OwnerAssistantMutationStatusResult`,
  `OwnerAssistantConfigResult`, `OwnerAssistantConnectionTestResult`, and
  `OwnerAssistantKnowledgeSimulationRequest`/`Item`/`Result` under bounded
  `MAX_OWNER_ASSISTANT_*` caps. Validators reject unknown keys, undefined
  optionals, unsafe IDs, caller/role fields, raw tokens, and client-supplied
  `nowIso` values.
- Authority engine services in `apps/daemon/src`:
  - `assistant-config.ts`: deterministic generic and Qwen stdio descriptor
    generation, loopback daemon URL normalization, MCP entry arguments, and a
    validated private token-file path.
  - `assistant-connection.ts`: a real official-MCP-SDK `StdioClientTransport`
    child probe that verifies exactly the four tools and returns one of the
    nine classified content-free outcomes (`success`, `daemon_unreachable`,
    `credential_invalid`, `identity_mismatch`, `disabled`, `expired`,
    `mcp_start_failed`, `protocol_failed`, `timeout`); the probe timeout is
    clamped to fit inside the HTTP request deadline and a timeout kills the
    child process.
  - `authority.ts`: owner profile list/detail/create; the versioned mutation
    family with `mutationId` + `expectedPolicyVersion` optimistic concurrency,
    identical-replay idempotency, definitive conflict refusal, and
    `outcome_unknown` reporting on ambiguous dispatch; a durable
    restart-survivable outcome registry backed by append-only
    `audit/assistant-mutations.jsonl` that loads even on a fresh vault with no
    memory-mutation journal; credential rotation limited to the token file
    with no policy-version bump; fail-closed proposal authorization for
    disabled or expired assistants across search, preview, propose, and
    handoff read; the owner-only knowledge simulator returning preview-parity
    `payloadHash` evidence without writing access receipts; and the owner-only
    connection test.
- Daemon HTTP routes in `apps/daemon/src/http.ts` (all owner-authenticated;
  assistant tokens rejected with 403 `owner_required`; assistant POST bodies
  capped at 4 KiB):
  - `GET /v1/owner/assistants` — content-free summaries.
  - `POST /v1/owner/assistants/create` — owner-browser creation defaults to a
    conservative deny-all policy while the CLI keeps its own explicit broad
    defaults.
  - `POST /v1/owner/assistants/:id/mutation` — dispatched through
    `outcomeSensitiveDispatch` (504 `outcome_unknown` on deadline).
  - `GET /v1/owner/assistants/:id` — bounded detail.
  - `GET /v1/owner/assistant-mutations/:mutationId` — durable outcome query.
  - `GET /v1/owner/assistants/:id/config` — generic plus Qwen daemon
    configuration; the only surface returning the token-file path, never
    token content.
  - `POST /v1/owner/assistants/:id/connection-test` — real official-SDK child
    probe; `timeoutMs` is clamped to the remaining request deadline.
  - `POST /v1/owner/assistants/:id/simulate` — owner-only knowledge
    simulation with preview parity.
- API client implementations: `LoopbackDaemonClient` and
  `BrowserOwnerSession` each expose the full eight-method family with strict
  response revalidation, per-endpoint byte caps (512-KiB list and simulation,
  256-KiB detail, 64-KiB mutation/status/config/connection-test), identity
  cross-checks, CSRF lifecycle in the browser transport, and no blind
  retries.
- CLI: `assistant setup` now creates the profile with explicit broad defaults
  and emits the canonical daemon `OwnerAssistantConfigResult` (`kind`,
  `schema`, `assistantId`, `tokenFile`, `qwen`) instead of the previous local
  `tokenPath`/`qwenCode` shape.
- Build: `scripts/build.mjs` externalizes `@modelcontextprotocol/sdk` from the
  daemon bundle entries so the built server can spawn real official-SDK MCP
  children; the built-artifact smoke proves the daemon/CLI/MCP lifecycle.

### Verification

- `tests/owner-assistant-profile-wire.test.ts` passes 36 canonical wire
  cases. `tests/owner-assistant-profile.test.ts` covers the full mutation
  matrix with fail-closed propose across all four MCP operations after
  disable/enable/set_expiry/rotate_credential, identical-replay idempotency
  and version conflicts, restart-survivable mutation status, owner-only
  denial for assistant tokens, no-secret response guarantees, daemon config
  contents, a real official-SDK child connection test, and simulator preview
  parity without audit receipts.
- `pnpm typecheck` 0 errors; `pnpm test` 490/490 (unit 233/233, integration
  277/277, security 327/327); `pnpm test:a11y` 26/26; deterministic double
  build PASS; full `pnpm verify` PASS including the five-viewport
  Playwright/axe gate (`viewports=5 axeSeriousCritical=0 axeAll=0
reviewRoutes=23`) and `pnpm test:e2e:built`.
- Ten-artifact deterministic manifest (two consecutive builds):
  cli 168,999 `54ae5b57`; handoff worker 20,089 `101e8f80`; daemon index
  1,458,704 `242faa59`; proposal worker 18,315 `ea7ccf9b`; related worker
  23,019 `bf0e8f43`; server 1,457,416 `5e1cadab`; mcp 1,408,577 `5b730697`;
  web css 41,568 `a756812f`; web js 210,688 `8f292c20`; web html 36,544
  `2719a3c4`. `@modelcontextprotocol/sdk` stays external to the daemon
  bundles by design.

### Not implemented

- The visual Assistant Profiles screen and Policy Editor UI
  (`P0-POLICY-UI-B`) were deliberately not built in this checkpoint; no owner
  web surface or browser route was added and no UI screenshot was taken.
  Context Passport UI remains untouched. F1C browser evidence correction and
  the P0-POLICY-UI-B Assistant Profiles UI have since shipped as their own
  checkpoints.

## P0-CRUD-F1A owner memory library reads

### Scope shipped

- Canonical owner-only wire DTOs in `@memori/schema`:
  `OwnerMemorySearchRequest` (query, type, status, sensitivity, scope, tag,
  limit, cursor; never identity, credentials, or authority time), the
  content-free `OwnerMemorySummary` row (bounded title, type, status, scope,
  sensitivity, verification, an 8-tag bounded sample with `tagsTruncated`,
  version, updated timestamp, `contentIncluded: false`), `OwnerMemoryListResult`
  (`memori-owner-memories/1`, vault id/revision, truthful `total`, `truncated`,
  deterministic `nextCursor`), and `OwnerMemoryDetailResult`
  (`memori-owner-memory-detail/1` carrying the complete validated canonical
  record after explicit selection). No duplicate DTO exists in the daemon,
  client, or tests.
- Authority `ownerMemoryLibraryList` is owner-only, quarantine-free, and
  all-or-nothing through `strictIndexProjectionState`; a present query resolves
  through the authoritative disposable SQLite FTS5 projection (lazy rebuild and
  one stale resnapshot, exactly like assistant search), tombstoned records are
  absent from both the plain list and the lexical candidate set, rows sort by
  ascending id, and pagination is cursor-based with limit 1..128 (default 50).
  `ownerMemoryLibraryDetail` validates the identifier against the shared safe-id
  contract, refuses tombstoned ids with a sanitized not-found, and returns the
  strict hash-verified canonical record; a corrupt leaf closes the detail as
  `memory_unavailable` without quarantining or repairing.
- HTTP: `POST /v1/owner/memories` (strict zod body, unknown fields rejected,
  4-KiB request cap, browser-origin CSRF through the existing single-use
  ceremony, owner authority before any existence or body disclosure) and
  `GET /v1/owner/memories/:id` (exact one-segment safe-id route; traversal and
  encoded separators never dispatch). Neither route shadows later owner routes;
  unknown methods fall through to the shared 404 fallback.
- Strict Node client: `ownerMemoryLibraryList(request?, options?)` validates the
  bounded request locally, pins one explicit limit, never retries, preserves
  timeout/AbortSignal, and parses through exact-key envelope validation
  (content-free rows, ascending unique ids, first-page total/truncation
  invariants, `nextCursor` consistency, 512-KiB cap). `ownerMemoryLibraryDetail`
  validates the id locally, encodes the path segment, verifies the returned id
  matches the request, revalidates the canonical record through
  `validateMemoryRecord` plus `verifyMemoryRecordHash`, and caps the detail at
  the record ceiling. No broad casts; malformed responses fail closed.
- Focused tests: `tests/owner-memory-read.test.ts` adds 24 unique specs (13
  unit client-parser/browser-surface cases, 11 integration/security cases over
  a disposable daemon) covering empty and populated lists, unknown-field,
  canonicalText-in-row, oversized title/tag/list, malformed id/cursor/date/
  enum, truthful pagination, detail id mismatch, tampered records, unsafe ids,
  assistant/anonymous/invalid authentication ordering, CSRF ceremony and replay,
  invalid and oversized request bodies, malformed JSON, hostile FTS queries,
  tombstone absence across list/search/detail, corrupted-leaf closure without
  leakage, and clean port release.

### Command evidence (this checkpoint)

- `pnpm typecheck` — PASS. `pnpm lint` — PASS. `pnpm format:check` — PASS,
  156 maintained files. `git diff --check` — PASS.
- `pnpm test` — PASS, 386/386 (unit 158/158, integration 248/248, security
  298/298, a11y 25/25) across 27 discovered `*.test.ts` files.
- `pnpm verify` — PASS end to end including the built smoke and the maintained
  five-viewport Review Inbox gate (`viewports=5 axeSeriousCritical=0 axeAll=0
reviewRoutes=23`).
- Two consecutive production builds emitted this identical sorted manifest:
  - `apps/cli/dist/index.js` — 107,766 bytes —
    `dcaf2d85952ca37cabe37925845ddb71224de1210d6f5024d4387938bff25835`
  - `apps/daemon/dist/handoff-loader-worker.js` — 19,548 bytes —
    `0bec80b0aaaaa291f989e7e3c374dbddcb7ea6c0f49ebe1fc7683ebe002f4bad`
  - `apps/daemon/dist/index.js` — 1,331,532 bytes —
    `a867e18de11b80a1c977a086dec5c21945b05d3d47cfd5d2a6ffaf105904af72`
  - `apps/daemon/dist/proposal-loader-worker.js` — 17,774 bytes —
    `bc3ac82e6fd3ad7b18136602046bd57dc763eee5d4440cfd29f4a991da7ef3a7`
  - `apps/daemon/dist/related-record-loader-worker.js` — 22,478 bytes —
    `aaf69a3d2999276ded394f5ebe6dbe888e433ea86807b347c5b9dcc7cac7079f`
  - `apps/daemon/dist/server.js` — 1,330,481 bytes —
    `57699c10d2b908b05ea55ae0f6fc91a40ace927b7bea49810d92f7a70d7e4d08`
  - `apps/mcp/dist/index.js` — 1,347,746 bytes —
    `f9c8ecfff87ae00914196fd8911535cbca569436b59b007d9398661d7d89b607`
  - `apps/web/dist/assets/index.css` — 27,388 bytes —
    `0d83bd50a29d4704de553d45ec4af8a06301b642efecb3a29d5e89039456bdb3`
  - `apps/web/dist/assets/index.js` — 104,870 bytes —
    `127180bb5e981be26e974b8d7538ca4489e757e567b287fadd2c497126aecc07`
  - `apps/web/dist/index.html` — 15,671 bytes —
    `76fc3b085367b4d478a22c48f21c3e837d657c22b342455095543e1ba8bcc615`

### Remaining truthful gaps

- No owner memory create/edit/delete/supersede/expire/correct routes, no
  version history read or mutation, no Quick Capture, no Memory Library UI, no
  browser-owner memory client, no CLI command, and no MCP tool exist yet;
  those are the next slice (`P0-CRUD-F1B` and later).
- An FTS query can never match `status: "deleted"` records because the lexical
  projection deliberately excludes them; a plain list still shows every
  non-tombstoned record. Filtering by `status: "deleted"` plus a query
  therefore returns an empty candidate set.
- `docs/benchmark-results.json` still carries the unstaged regenerated local
  benchmark output; the artifact-policy correction remains open P0 work.

## P0-WEB-F3 proposal decision lifecycle (historical)

### Scope shipped

- Authority transaction `ownerDecideProposal`: owner-only, serialized on the
  canonical mutation tail, decided proposal persisted only after the canonical
  effect applies, so a failed effect leaves the proposal pending.
  - `approve` over `create` writes a fresh hash-verified propose-only record
    (verification `assistant_proposed`, sharing deny-by-default, provenance
    citing the assistant proposal plus the owner's approving decision).
  - `approve` over `update` overlays the candidate onto the verified target as
    a new version with history; `supersede` creates the replacement and marks
    the target `superseded` with symmetric `supersedes`/`supersededBy` links;
    `expire` marks the target `expired` without rewriting its content;
    `delete_request` reuses the audited tombstone-first deletion service.
  - `edit_and_approve` validates and persists the owner-edited candidate (the
    original text is retained in the decision event row only as a SHA-256).
  - `reject` records the decision without touching canonical authority.
  - `merge` (create/update with 1..16 persisted duplicate candidates) writes
    symmetric duplicate links on both sides without rewriting duplicate
    content; larger duplicate sets are refused rather than truncated.
  - Identical re-decisions replay idempotently from the persisted decision and
    event row; a differing re-decision is refused with `proposal_already_decided`.
- One exact owner route `POST /v1/owner/proposals/:id/decision` (strict zod
  body, no wildcard dispatch, owner authority before existence or parsing,
  browser CSRF enforced, `proposal_already_decided`/`proposal_target_unavailable`
  mapped to 409) plus wire contract
  `memori-owner-proposal-decision/1`.
- Strict clients: Node `ownerDecideProposal` (outcome-sensitive, exact
  response validation) and browser-owner `proposalDecision` (fresh CSRF
  ceremony, single-flight, `outcome_unknown` never retried, 409 surfaced as a
  definitive request rejection).
- Review Inbox UI: decision panel for pending proposals with two-step
  confirmation inside a ten-second window, edit-and-approve form prefilled with
  the candidate and rendered through text-only DOM APIs, merge offered only for
  eligible duplicates, decided proposals render their recorded status, and the
  panel plus edit buffer purge on every lock and list reload.

### Command evidence (this checkpoint)

- `pnpm typecheck` — PASS; `pnpm lint` — PASS; `pnpm format:check` — PASS,
  155 maintained files; `git diff --check` — PASS.
- `pnpm test` — PASS, 362/362 (unit 145/145, integration 237/237, security
  287/287, a11y 25/25) across 26 discovered `*.test.ts` files, including the
  new `tests/proposal-decision.test.ts` lifecycle, HTTP/CSRF, restart
  persistence, FTS searchability, malformed-response, and browser-transport
  suites.
- `pnpm verify` — PASS end to end including built smoke.
- `pnpm test:e2e:built` — PASS: the five-viewport real-Chromium Review Inbox
  gate now drives a real edit-and-approve decision (single exact decision POST
  only after confirmation, hostile text inert in the editor, recorded decision
  rendered, queue refreshed to the decided status) and reports
  `viewports=5 axeSeriousCritical=0 axeAll=0 reviewRoutes=23`.
- Two consecutive production builds emitted an identical ten-artifact manifest
  (current values recorded in `docs/ACCEPTANCE_MATRIX.md`).

### Remaining truthful gaps

- Decisions are recorded in the proposal file and the append-only event log;
  there is not yet a dedicated owner-facing decision-history screen.
- The queue row still shows its pre-decision status until the owner refreshes;
  the decision panel states this explicitly and surfaces Refresh.
- Benchmark artifact policy, the remaining owner product screens (memory CRUD
  with Quick Capture, assistant profiles/policy, receipts, handoffs, Context
  Passport), and release hardening remain open P0 work.

## P0-RETRIEVAL clean verification and correction (historical)

### Independent clean-worktree verification of 6480f6a

A detached temporary Git worktree was created from `6480f6a` and verified
without either workspace-resident file (the `docs/benchmark-results.json`
working-tree change and the untracked `apps/mcp/src/bridge.ts`):

- `pnpm install --frozen-lockfile --offline` — PASS.
- `pnpm typecheck` and `pnpm lint` — PASS.
- `pnpm test:unit` — PASS, 142/142. `pnpm test:integration` — PASS, 215/215.
  `pnpm test:security` — PASS, 281/281. `pnpm test` — PASS, 340/340.
  `pnpm test:a11y` — PASS, 25/25. Exactly 25 `*.test.ts` files are discovered.
- `pnpm benchmark` — PASS with all four security floors at zero.
- `pnpm build` — PASS, and two consecutive builds emitted the identical
  ten-artifact manifest recorded below.
- `pnpm test:e2e:built` — PASS: the built web, daemon, CLI, API client,
  official MCP, backup/restore, and all three daemon workers, plus the
  maintained five-viewport Review Inbox gate reporting
  `viewports=5 axeSeriousCritical=0 axeAll=0 reviewRoutes=19`.
- A live built-artifact FTS proof against a fresh disposable daemon with a
  spaces-and-Unicode vault path proved owner record creation, assistant FTS
  retrieval through `index/projection.sqlite`, owner deletion removing the
  record from FTS, deletion of the index file followed by owner rebuild
  restoring equivalent retrieval, no WAL/SHM/journal sidecars at any point,
  clean SIGTERM shutdown with port release, and no memory-text or token
  leakage in daemon stderr.
- `pnpm verify` — FAILED only at `pnpm format:check`: the "Deterministic
  retrieval" row committed by `6480f6a` in `docs/ACCEPTANCE_MATRIX.md` exceeded
  the table's column widths and required re-padding by the authoritative
  formatter. This was the only clean-checkout defect.

### Corrections in this checkpoint

- `docs/ACCEPTANCE_MATRIX.md` was reformatted by the authoritative formatter;
  its content is unchanged.
- The never-tracked `apps/mcp/src/bridge.ts` (340 lines, SHA-256
  `46acc5993e7f28689b525a1f6f37b6818f8f9a5104dfad4e97817d3be46a9df8`) was
  inspected in full. No tracked source, test, script, build entry, or tsconfig
  path imports or references it; `tests/mcp-bridge.test.ts` launches
  `apps/mcp/src/index.ts` (official SDK) instead; the file self-describes as a
  non-production JSON-RPC dispatch helper retained for in-process unit testing,
  yet no tracked test uses it; and it is syntactically invalid TypeScript
  (TS1128 at line 340), so it cannot compile, cannot be formatted, and cannot
  be imported. The committed product does not require it. It was moved
  byte-identically into the ignored `quarantine/` directory as
  `quarantine/apps-mcp-src-bridge.ts`, so the maintained tree typechecks and
  formats without the previous ad-hoc quarantine/restore dance. It is
  preserved, remains untracked and ignored, is excluded from every gate, and is
  not deleted; it is not product code.
- `.gitignore` now ignores `quarantine/`.

### docs/benchmark-results.json decision

`docs/benchmark-results.json` is tracked, not untracked. The working-tree
modification present before this checkpoint is regenerated output from a real
local `pnpm benchmark` run (fresh `generatedAt`, hit@5 0.52, precision@5 0.104,
p50 about 6.0 ms, p95 about 7.7 ms) and reproduces under the same command. It
contains machine-specific latency measurements and a generation timestamp, so
it is not staged in this checkpoint: the committed HEAD copy remains the
recorded evidence, the working-tree copy is left as regenerated output, and
the open benchmark work item remains to stop the command from rewriting a
tracked artifact (write to an ignored path or require explicit reviewed
staging) together with computing the remaining hard floors.

### Node engine evidence

`engines.node >=22.16.0` is evidenced by the exact `node:sqlite` option set the
projection opens with (`readOnly` introduced in 22.12.0, `allowExtension` in
22.13.0, `timeout` in 22.16.0, which binds the floor), a runtime version gate
that rejects pre-floor runtimes, a live FTS5 compile-option and virtual-table
probe, and a unit test that binds `package.json` to `FTS_MINIMUM_NODE_VERSION`
with simulated pre-floor rejection. No Node 22.16.0 runtime exists on this
machine (available: 22.23.1 and 26.5.0), so the lower bound is
API-evidence-based and was executed on 22.23.1 only; no broader compatibility
is claimed and the bound was not changed.

### Current command evidence (corrected tree, this checkpoint)

- `pnpm typecheck` — PASS. `pnpm lint` — PASS. `pnpm format:check` — PASS,
  154 maintained files. `git diff --check` — PASS.
- `pnpm verify` — PASS end to end: typecheck, narrow lint, 154-file format
  check, build, 340/340 full tests, 25/25 a11y contracts, the substantive
  built-artifact smoke, and the maintained five-viewport Playwright/axe gate
  with zero violations.
- Two consecutive production builds emitted this identical sorted manifest:
  - `apps/cli/dist/index.js` — 90,162 bytes —
    `fa281a45bc246e11ddcfb26c774cc1dc73149281850c4a574ff606a5c148f97f`
  - `apps/daemon/dist/handoff-loader-worker.js` — 19,548 bytes —
    `0bec80b0aaaaa291f989e7e3c374dbddcb7ea6c0f49ebe1fc7683ebe002f4bad`
  - `apps/daemon/dist/index.js` — 1,320,897 bytes —
    `68041c6ee5ca30266ac0aab9f3227c052ea1df792ecf3237a691cafe9b6118f3`
  - `apps/daemon/dist/proposal-loader-worker.js` — 17,774 bytes —
    `bc3ac82e6fd3ad7b18136602046bd57dc763eee5d4440cfd29f4a991da7ef3a7`
  - `apps/daemon/dist/related-record-loader-worker.js` — 22,478 bytes —
    `aaf69a3d2999276ded394f5ebe6dbe888e433ea86807b347c5b9dcc7cac7079f`
  - `apps/daemon/dist/server.js` — 1,319,846 bytes —
    `972823c16457108f7097109705e9bc0421198566844fa133f79a74bf2b383639`
  - `apps/mcp/dist/index.js` — 1,330,087 bytes —
    `4dd15d3848131e5404504dfef4755146f3e2bcb3eef39dceff2d2a4597dcf61e`
  - `apps/web/dist/assets/index.css` — 27,388 bytes —
    `0d83bd50a29d4704de553d45ec4af8a06301b642efecb3a29d5e89039456bdb3`
  - `apps/web/dist/assets/index.js` — 104,870 bytes —
    `127180bb5e981be26e974b8d7538ca4489e757e567b287fadd2c497126aecc07`
  - `apps/web/dist/index.html` — 15,671 bytes —
    `76fc3b085367b4d478a22c48f21c3e837d657c22b342455095543e1ba8bcc615`

## P0-WEB-F2B read-only Review Inbox / independent cloud review PASS

- The shipped web surface renders only the strict F2A owner list/detail GETs.
  Queue rows are deterministic content-free summaries; detail is fetched only
  after explicit selection and contains the full proposal plus metadata-only
  related-memory summaries. No approve, edit, reject, merge, supersede, expire,
  or other decision control exists.
- Review state is page-memory only. Lock, authentication rejection, address
  change, lifecycle close, service-worker control, and asynchronous session close
  abort requests and synchronously clear retained proposal objects, rows, detail,
  count, and revision metadata. Epoch, session, selection, snapshot, and vault-
  revision guards reject late list/detail results before they can render.
- Proposal fields use text-only DOM sinks. Hostile HTML-like text creates no
  image, link, or executable node. At 820 pixels and below, only the active queue
  or detail pane is displayed; detail heading, Back/Escape restoration, Lock,
  and authority-loss focus behavior are explicit and tested.
- `playwright@1.62.1` and `@axe-core/playwright@4.13.0` are pinned. The explicit
  `pnpm setup:browsers` command installs the matching Chromium revision. The
  standalone focused gate rebuilds current artifacts; the internal built variant
  lets `pnpm verify` build once.
- The maintained gate starts a real disposable daemon and web server with
  synthetic proposals. It covers 1440x900, 1280x800, 1024x768, 390x844, and
  360x800; exact query-free GETs; no prefetch; hostile-text inertness; held late-
  result suppression; Lock and real 401/session-close purge; safe focus; no
  decision controls; no horizontal overflow; 23 exact review routes plus nine
  exact owner-memory route counters; a per-viewport Memory Library light phase
  (content-free list, row-to-detail navigation with focus restore, Quick Capture
  open/cancel, compact-layout navigation, overflow, axe); and a full built
  Memory Library CRUD journey at 1024x768 (Quick Capture create, deterministic
  FTS narrowing and restore, expectedVersion edit to v2, metadata-only history,
  server-side bump with deterministic 409 conflict that preserves the local
  draft, refresh adoption of server state through v4, supersede, expire, delete
  with FTS removal check, delayed detail that cannot repopulate after Lock, and
  outcome_unknown recovery through the durable mutation-status route with
  exactly one dispatched create); browser storage, cookie-attribute, and
  URL-content inspection; and 21 axe scans with zero violations. Temporary credentials are private and redacted, child
  processes are terminated on readiness or test failure, and the temporary root
  is removed.
- Curated synthetic release screenshots are stored in
  `docs/screenshots/web-f2b/`: desktop queue/detail at 1440x900 and mobile
  queue/detail at 390x844. Their SHA-256 values are
  `dfac140c3bf155596da445f2d1541b6dd1674fb36603e531331f1e4c9126bc1e`,
  `e33b3f582533cefd9aae9433118b9a05931d48812ea3ceade8c6e3a66f7f7de5`,
  `d53e430b7cf5bc193c689787852910e7a9cf41c303343a471d88ef456b0dd2a4`,
  and `bdf2ccbac2a5e88a1c344037be3f014d77e5eac4e017256f073334dc35bc4d4e`
  respectively.
- `pnpm test:a11y` passes 25/25 static semantic, focus, responsive, state,
  privacy, and truth contracts. Both final cloud reviewers returned PASS: the
  release review found no P0/P1 issues and independently reran the focused gate;
  the security review found no P0-P2 issues.
- Implementation and review used cloud GPT/Codex only. No local model was used,
  and Qwen 3.8 27B was explicitly skipped.

## P0-WEB-F2A read-only owner proposal contract / independent cloud review PASS

- Persisted `MemoryProposalV1` values now pass exact accessor-free plain-data
  validation, canonical dates and enums, operation/target and status/decision
  relationships, bounded nested fields and arrays, safe identifiers, and a
  256-KiB aggregate serialized ceiling. Normal proposal creation omits absent
  optional fields rather than persisting own `undefined` properties.
- Owner proposal loading is all-or-nothing. A short-lived worker is cwd-bound to
  the opened proposal directory while the parent binds and rechecks both the
  vault root and proposal directory. Stable no-follow regular-file reads, fatal
  UTF-8, filename/ID binding, ordinal uniqueness, 1,024-entry and 8-MiB aggregate
  limits, bounded output, and a five-second timeout fail closed without
  quarantine or repair.
- Exact owner-authenticated GET routes expose at most 128 deterministic
  content-free list summaries and one full proposal detail. Detail reviews at
  most 64 unique related IDs and returns only bounded record metadata summaries;
  related canonical text and provenance never cross this wire.
- Related records are read by a separate cwd-bound worker after the parent binds
  and rechecks the vault root and memories directory. IDs and vault ID use a
  bounded stdin envelope rather than process arguments. Every present record
  must pass stable no-follow reading, fatal UTF-8, exact schema, complete hash,
  filename/ID, and vault binding. Tombstoned or absent records are reported as
  missing; malformed, linked, nonregular, changed, or wrong-vault references
  close the detail without invoking snapshot quarantine.
- Node and browser-owner clients use exact routes, safe proposal IDs, strict
  response parsers, 512-KiB endpoint caps, the proposal's independent 256-KiB
  aggregate cap, and no retries. Authentication rejection still hard-locks the
  browser's memory-only session.
- The built smoke resolves both new worker artifacts, exercises proposal list
  and detail plus a related-memory summary, and proves no handoff, proposal, or
  related-record worker remains after use. The assistant MCP surface remains
  exactly four tools.
- Implementation and both final reviews used cloud GPT/Codex only. No local
  model was used, and Qwen 3.8 27B was explicitly skipped. Both final reviewers
  returned PASS; the focused security review passed 73/73.

## P0-WEB-F1 owner-session transport / independent cloud review PASS

- Health remains a credential-free exact bounded `GET /health`. Owner admission
  requires valid health for the unchanged normalized daemon base, the same
  textual HTTP loopback hostname as `window.location.origin`, and no controlling
  service worker.
- Admission performs one credentialed bounded no-store/no-referrer status GET.
  The UI exposes only Unlock, Lock, and session status; no count, memory,
  verify, rebuild, review, backup, restore, or product action is rendered.
- The daemon issues a cryptorandom 32-byte CSRF value under a random cookie name
  per daemon. The cookie is `HttpOnly`, `SameSite=Strict`, `Path=/v1/`, has a
  bounded TTL, and server state binds the token to exact Origin and credential
  digest. Duplicate cookies, replay, expiry, and bounded-store eviction reject.
- Browser owner requests are exact same-textual-host HTTP loopback, bounded,
  `credentials: include`, `cache: no-store`, `referrerPolicy: no-referrer`, and
  `redirect: error`. Verify obtains fresh CSRF immediately before each serialized
  POST. Ambiguous mutation outcomes are not retried; authentication rejection
  hard-locks the session.
- Chromium rejects bracketed IPv6 CSP sources. The shipped IPv6 web server binds
  `::1` but presents `localhost` to the browser and daemon address. Direct
  bracketed-literal transport is lower-layer evidence only.
- One-shot real Chrome/Playwright evidence covered 127→127,
  localhost→localhost, `::1` listener through localhost, mismatch-before-fetch,
  real cookies/preflight/replay, reload/pagehide/BFCache/address locks, storage
  cleanliness, active-service-worker refusal, and responsive geometry. This is
  release evidence, not a durable Playwright suite. Screenshots are in
  `docs/screenshots/web-f1/`.
- Screenshot evidence is exact: `desktop-ready.png` (1440×900,
  `56976e9593fb43080f22bf76c22d956218cec5fc472b23ff12cdf7cadeb48300`),
  `desktop-unlocked.png` (1440×900,
  `196b84e7f4e9055b2ca8eb8ce22f95d6a8ff5b4ac1d5cc49ed258a42b78b111e`),
  and `mobile-ready.png` (390×844,
  `01ceee498f21338a129c35965dd8362c2cb318f726415898371271275b3f3cfb`).

## P0-4A backup contract implemented / dual independent review PASS

- Exact access receipts replace the prior unchecked audit cast for persisted
  receipt rows and reject duplicate IDs, invalid owner/policy bindings, and
  revisions newer than the source manifest. Backup audit events admit only the
  six current designed event variants, including mutually exclusive deletion
  states. Unknown fields, event kinds, identifiers, dates, hashes, counts, array
  relationships, and oversized rows fail closed.
- `memori-backup/1` normalizes a fresh deterministic authority bundle containing
  the exact source manifest, all valid non-tombstoned current records, policies,
  complete tombstone history, receipts, and supported events. Records and
  policies sort ordinally; repeated-target tombstones and audit append order are
  preserved. Counts and six component SHA-256 checksums are recomputed during
  every validation.
- Exact 48-byte `MEMBKUP\n` framing carries six contiguous canonical JSON/LF
  sections. Fixed version/flags/header/reserved bytes, section/row/file limits,
  fatal UTF-8, exact JSON data shapes, canonical reserialization, and trailing
  byte rejection are enforced. Per-component limits and the complete plaintext
  file, including its header and physical manifest, are capped incrementally;
  hostile oversized fields reject before canonical string allocation.
- JSON rows may reach their advertised schema/log cap exactly. Their final LF
  is charged separately to component and whole-file budgets; exact-limit
  serialize/parse and limit-plus-one rejection are regression-tested.
- A memory tombstone suppresses a residual canonical record only after the
  record validates; untrusted bundles containing both fail closed. Audit mode
  repair checks all permission and special bits with `07777`.
- P0-4A itself performs no filesystem mutation; P0-4B builds its strict local
  filesystem publication boundary on this object/codec contract.

## P0-4B local backup publication / dual independent review PASS

- A strict non-mutating loader admits only the required manifest, all canonical
  record and assistant-policy files, and the three exact optional designed audit
  logs. It rejects unknown included entries, malformed/partial/future/duplicate
  authority, symlinks, nonregular/hard-linked sources, source changes, and
  count/component/aggregate overflow without quarantine or repair.
- `Authority.createBackup()` is owner-only and foundation-local. It closes new
  admission, drains active reads through receipt append, queues behind prior
  mutations, and keeps source-root and backup-directory identities bound through
  verified publication. No HTTP, API-client, CLI, web, or MCP operation exists.
- Backup-directory creation and legacy migration bind the exact no-follow
  directory inode before `fchmod(0700)`. Pre-existing symlinks fail without
  touching external targets. Published leaves use a strict `.mbak` basename,
  exact `0600`, complete writes, fsync, checked closes, atomic no-replace hard
  links, exact byte/inode/link-count verification, and owned-inode rollback.
- Independent reviewers reproduced and drove corrections for misplaced audit
  metadata, backup-directory symlink traversal, source/destination root
  substitution, and swallowed guard-close failures. Both final reviews pass.

## P0-4C isolated restore / dual independent review PASS

- One exact canonical `.mbak` is accepted only from a bound owner-private
  directory. Restore refuses a mismatched vault, linked/insecure source,
  pre-existing destination, unsafe leaf, or changed filesystem identity.
- A deterministic sibling transaction stages the exact incoming backup and all
  rederived output bytes under `0700` directories and `0600` files. A canonical
  self-hashed intent binds parent/stage identities, destination, vault, backup,
  source revision, fixed directory plan, and every output hash and size. Every
  created directory hierarchy segment and modified parent is fsynced.
- Intent is the point of no return. Pre-intent cleanup requires the exact stage
  inode captured by the originating call; recovery preserves unjournaled or
  ambiguous slots. Post-intent recovery independently reloads and rederives the
  plan and rolls forward even after the external backup disappears.
- Destination publication is absent-only, no-replace, tombstone-first, and
  deterministic. It rebuilds rather than restores the lexical projection,
  preserves the source manifest and designed audit authority, shares the live
  canonical record renderer, and never creates credentials or token files.
- The full intent marker blocks normal vault reads/creation. Strict restored-
  vault loading and exact backup reserialization must reproduce the source bytes
  before durable COMMIT. Exact pending COMMIT publication resumes across both
  hard-link crash windows; partial/divergent pending state fails closed.
- Recovery inventories the complete staged and existing destination trees before
  mutation. Unknown entries reject unchanged; source-only and target-only files
  require one link, while a partial publication requires exact bytes and the same
  two-link inode. Pending/final normalization waits until the destination and
  strict byte round-trip are fully validated.
- Cleanup remains authenticated before and after final stage removal. Daemon
  Authority startup recovers before normal vault open. Unknown destination or
  transaction state is preserved rather than overwritten or inferred as owned.
- Tests prove backup→restore→backup byte identity, real Authority-writer byte
  identity, repeated tombstone history, tombstone-first publication, external-
  source loss, before/after COMMIT and final-rmdir recovery, partial pending
  rejection, exact rollback ownership, startup recovery, and fail-closed reads.
- The deliberate residual is a cooperatively controlled same-user destination
  parent: Node has no `mkdirat/openat`. Replacement after `mkdir` but before open
  fails before data is written and preserves the replacement, while an empty
  operation-named directory may remain under the displaced parent.

## P0-4D owner backup/restore workflow / independent review PASS

- Six owner-only loopback routes implement backup create/status and restore
  preview/commit/recover/status with strict leaf/hash bodies, the existing
  Host/bearer/Origin/CSRF boundary, a 4-KiB request cap, bounded content-free
  responses, and fixed sanitized errors. Create, commit, and recover are
  single-attempt outcome-sensitive mutations.
- `MEMORI_RESTORE_PARENT_DIR` is startup-bound to one canonical pre-existing
  current-UID private directory. It cannot alias or nest with the vault or
  portable roots and is device/inode-rechecked before every use. Public requests
  never carry a path, identity, credential, time, or memory content.
- Preview durably records exact canonical private content-free capabilities
  under `.transactions/backup-restore-plans`. The registry admits at most 32
  files of 8 KiB, validates every sibling/body/hash, and never evicts an earlier
  capability. Status and source-independent post-intent recovery survive
  restart.
- The strict API client and CLI expose the same workflow. Commit requires exact
  plan/backup/destination hashes and `--approve-plaintext-restore`; this is an
  owner attestation, not secret scanning. Existing destinations are never
  merged or overwritten.
- Real HTTP integration proves backup→restore and fresh credentials. Built E2E
  uses the executable CLI to create/status/preview/commit/status, stops the
  source daemon, starts the restored vault, rejects the old owner and assistant
  tokens, creates a fresh assistant, and retrieves restored memory through CLI,
  source API client, and official MCP. MCP remains exactly four tools; source
  handoff delivery is proven without claiming handoffs are backed up.
- Independent review initially returned CHANGES_REQUIRED only because a macOS
  temp fixture supplied `/var/...` instead of the canonical `/private/var/...`.
  Production correctly failed closed. After canonicalizing the fixture, the
  fresh review returned PASS with integration 164/164 and built E2E PASS.

## P0-3C2 implemented / dual independent review PASS

- The shared owner wire accepts only strict `.mem` leaves and bounded hashes,
  never a directory. Six owner-authenticated loopback POST routes implement
  export preview/commit, import preview/commit, recovery, and outcome status.
  They share the existing Host, bearer, Origin/CSRF, fatal-UTF8 JSON, response,
  and sanitized-error boundaries and reduce portable request bodies to 4 KiB.
- Public file routes exist only when paired inbox/outbox directories are
  configured. Both must pre-exist as canonical absolute real directories,
  cannot be symlinks, require exact POSIX 0700/current UID across all four mode
  bits, and cannot equal by path or device/inode,
  contain, or be contained by each other or the vault. Nonzero
  `O_NOFOLLOW | O_DIRECTORY` opens bind device/inode at startup and every use;
  configured startup fails closed when these flags are unavailable.
- Public preview returns only counts, hashes, dates, at most 512 content-free
  actions, at most 16 structured conflict samples, and explicit
  `reviewContentIncluded: false`, within 512 KiB. Review bundles, canonical
  text, extension data, location hashes, and filesystem paths stay in-process.
  Approval attests an independent out-of-band owner plaintext/secret review;
  MEMORI does not scan or prove the file secret-free.
- Export/import commit and recovery make one attempt. If the server request
  deadline wins after dispatch, HTTP returns fixed `outcome_unknown` while the
  admitted operation remains under shutdown accounting. The API client also
  maps post-dispatch timeout, abort, network, redirect, malformed/oversized, or
  invalid-success ambiguity to `outcome_unknown`; valid daemon rejections remain
  known `http_error`. Import checkpoints retain 32 recent plan/transaction
  bindings; a private bounded 0600 export journal retains 32 recent exact
  plan/output/location/leaf bindings. Status requires those bindings and the
  exact configured-root/file state, so forged plan hashes do not borrow an
  output and recent results resolve after restart.
- CLI commands expose the same leaf-only owner workflow, with exact preview
  hashes and `--approve-secret-review` required for commit. The official
  assistant MCP surface remains exactly search, context preview, propose, and
  handoff read; no portable/path/owner/status/recovery tool was added.

## P0-3C1 implemented / dual independent review PASS

- Owner-only same-vault import commit requires exact approval of an issued preview,
  rechecks the external file and strict current vault state, and independently
  derives the complete action/conflict set before admitting a durable intent.
  Recovery reconstructs and rederives the same plan from private staged authority;
  forged omissions, substitutions, extra actions, post-state changes, zombie
  resurrection, invalid updates, and sensitivity downgrades fail closed.
- Exact 0700 transaction directories and 0600 files hold the staged incoming
  container, affected prior canonical bytes, full prior inventory, raw tombstone
  sequence, and a canonical bounded journal. The journal permits at most 128 rows
  and 8 MiB, each row at most 256 KiB, and a plan at most 512 actions.
- Exact preflight validates the final strict loader output, including the complete
  retained and rendered canonical record set, full prior and appended tombstone
  log, strict future manifest, 10,000-record ceiling, 64 MiB output ceiling, and
  64 MiB projection ceiling before the point of no return.
- Tombstone-first publication orders tombstones, history, canonical add/update/
  delete, projection, manifest, then the commit marker. Recovery recognizes only
  exact durable prefixes, resumes without duplicate tombstones, and is idempotent
  across repeated startup recovery.
- Authority opens transaction state before any create/repair path, synchronously
  recovers before server credentials/listen, drains active reads, and serializes
  all mutations. Already admitted work finishes before import freshness is tested.
  Cleanup-pending state permits committed reads but blocks a subsequent import.
- Partial journal tails and ambiguous unrecorded stages or temporary residues are
  preserved and rejected rather than pattern-deleted. Cleanup authority is limited
  to an exact captured inode or a journal-authorized completed transaction.
- Bounded checkpoints retain opaque latest-transaction recovery continuity and a
  prior journal hash; they are not a complete reconstructable semantic import audit.
- There is deliberately no public HTTP/wire/API-client/CLI/MCP/web portable route,
  cross-vault rewrite, automatic secret scanner, archive/extraction/streaming,
  encryption, backup/restore, multi-daemon coordination, or official-conformance
  claim in P0-3C1.

## P0-3C0-C2 implemented / dual independent review PASS

- The daemon has one strict read-only portable vault-state loader. It validates
  the manifest, every canonical record including non-active records, and the
  complete strict tombstone rows through bounded fatal-UTF8 no-follow reads with
  stable root/directory/file identities. Preview never quarantines or repairs.
  Canonical `memories/` and `audit/` directories are mandatory, the manifest,
  records, and tombstone log share a running 64 MiB raw-byte budget, and raw
  tombstone row order plus sorted first-row authority are integrity-bound.
  Missing tombstone-file authority is accepted only after repeated leaf absence
  and exact opened-audit-directory revalidation; leaf disappearance fails closed.
- Owner-only Authority methods implement export preview, approval-bound external
  export commit, and import preview under the existing in-process memory mutation
  queue. Exact own-data input validation rejects inherited/accessor/symbol/
  non-enumerable/unknown forms before property reads. Issued-plan authority binds
  exact source/destination/output, a realpath/device/inode/leaf location, and the
  complete returned review bundle hash; export plans are consumed only after success.
- The issued-plan cache retains bounded authority metadata and normalized
  owner-supplied export extension data. That reviewed extension can contain
  arbitrary owner strings, including path-like strings. The cache does not
  internally add source/destination paths or retain review/full memory bundles;
  it evicts oldest entries at 16 plans or 2 MiB canonical logical bytes.
- Export includes active non-tombstoned records and memory tombstones only,
  returns the exact review bundle, requires explicit owner secret-review
  confirmation, revalidates before publication, and leaves the vault byte-for-byte
  unchanged. Confirmation is not secret scanning or a secret-free claim.
- Same-vault import preview computes deterministic tombstone-first create/update/
  delete/tombstone actions, retains lower versions, deduplicates equal hash/version,
  and reports bounded conflicts for equal-version ambiguity, sensitivity downgrade,
  non-active local collisions, cross-key tombstone IDs, and more than 512 actions.
- There is deliberately no import commit, transaction staging/journal, recovery,
  or public HTTP/wire/API-client/CLI/MCP/web portable route in P0-3C0-C2.

## P0-3B-C2 implemented / dual independent review PASS

- One frozen 32-byte big-endian header identifies internal format version 1 and
  frames exactly the canonical manifest, record JSONL, and tombstone JSONL
  payloads. Exact total length and byte-for-byte reserialization reject missing,
  reordered, altered, noncanonical, and trailing data.
- The physical manifest contains only reviewed object authority plus fixed
  `internal/non-official` conformance metadata. Fatal UTF-8, JSON/JSONL,
  per-row/count/section/file limits, checksum validation, and all semantic rules
  route through `validateBundle`.
- The read/write API separates one existing directory from one strict `.mem`
  leaf, rejects path/separator/control/Windows-reserved forms, requires no-follow
  directory and regular-file descriptors, and checks stable identities.
- Exclusive output is serialized before mutation, written completely to a
  same-directory private 0600 file, fsynced, atomically published without
  replacement through a hard link, directory-fsynced, and full-identity/byte
  verified. Private input/output byte copies do not alias caller or pooled
  backing storage. Zero, fractional, and overreported I/O counts fail closed.
  Pre/post-link same-inode mutation and post-link target replacement have
  deterministic evidence; cleanup authority remains the original temp inode,
  so a replacement is preserved and only owned state is removed.
- Successful reads and writes require successful checked closure of every owned
  file and parent descriptor. A first close failure reports a fixed failure after
  one bounded retry; earlier errors remain primary. A write-parent close failure
  reopens only the same verified parent inode and rolls back only owned output.
- This remains an internal regular file, not ZIP/TAR or an official archive.
  It performs no extraction, streaming parse, vault mutation, transactional
  import, secret review, encryption, backup/restore, or daemon/CLI integration.
  The pathname-based API therefore requires a trusted, cooperatively controlled
  directory. Same-user ancestor swaps and mutation after the finite final
  verification point remain unclaimed because Node lacks `openat`/`linkat` and
  MEMORI is not an OS sandbox. A later read revalidates the complete file.

## P0-3A-C1 implemented / dual independent review PASS

- The in-memory portable object contract is now `memori-portable/0.2`; `0.1`
  inputs are rejected rather than silently migrated.
- Validation returns a fresh, ordinal-key-normalized bundle and rejects
  accessors, symbols, sparse arrays, custom prototypes, cycles, non-JSON values,
  unknown fields, noncanonical dates, mismatched vaults/counts/order, invalid
  records or tombstones, contradictions, and stale checksums.
- Canonical recursive-key JSON, final-LF JSONL rows, exact SHA-256 component
  checksums, UTF-8 per-component limits, and a running 64 MiB aggregate budget
  make output independent of caller object and array insertion order.
- Export charges memory tombstones, retained active/non-tombstoned records, and
  extension bytes incrementally, so an over-limit prefix rejects before a later
  invalid row. Omitted valid records remain validated but uncharged.
- Unpaired surrogate code units in field names reject before sorting/access;
  canonical key byte accounting remains exact, and the exported safety-limit
  object is frozen against runtime mutation.
- Two fresh reviewers independently reproduced the former aggregate-order and
  escaped-key attacks, verified that both now fail closed, and returned PASS.
- Export validates every source record before omitting valid inactive or
  memory-tombstoned records. Direct bundles contain active records and memory
  tombstones only.
- Merge is fresh and deterministic: cross-vault input is rejected, memory
  tombstones always win, handoff tombstones remain kind-isolated, local
  tombstone metadata wins a repeated authority key, and record version/hash
  conflicts fail closed.
- This slice is only the object seam. It does not implement a `.mem` archive,
  streaming parsing, extraction/link/path defense, transactional vault import,
  cross-vault rewrite, secrets detection, encryption, official conformance,
  backup/restore, or unknown resource-kind preservation.

## P0-2-C2 implemented / dual independent review PASS

- Owner deletion appends one fsynced memory tombstone before physical cleanup;
  retries do not duplicate it and complete canonical/projection cleanup after a
  partial failure.
- The owner HTTP result reports whether this attempt tombstoned, found an
  existing tombstone, removed canonical data, purged the projection, or still
  needs cleanup. A known valid canonical record contributes its content hash to
  the tombstone.
- Canonical Markdown cleanup parses the actual frontmatter-wrapped persisted
  form and rejects symlink/nonregular candidates without following their
  targets. The disposable projection rebuild receives the complete persisted
  tombstone set.
- Tombstoned records are absent immediately from active records. Persisted
  handoffs with top-level or decision references to a tombstoned memory are
  suppressed before explicit/latest/preview selection for assistants and owner;
  capsule files remain as evidence.
- Deterministic tests cover append-before-cleanup failure, canonical and
  projection cleanup failure/resume, stale hash-valid restoration, two
  independent tombstones, absent/already-deleted idempotence, owner HTTP output,
  direct reads, and the official SDK MCP process path.
- Tombstone authority is exact and bounded: safe identifiers, canonical dates,
  lowercase hashes, exact fields, duplicate-ID rejection, and first committed
  target rows. Tombstone, receipt, and event JSONL reads are size/row/count
  bounded and fatal-UTF-8; only an uncommitted final fragment is recoverable.
- Audit storage uses no-follow descriptor checks and controlled POSIX 0700/0600
  modes. Appends write completely, fsync, and roll back an in-process partial
  write before a retry.
- Record, handoff, and deletion mutations share one in-process serialization
  tail. Tombstoned IDs cannot be rewritten or newly referenced at the top level
  or within handoff decisions, before any durable mutation.
- Owner rebuild publication shares that serialization. A rebuild that captured
  pre-deletion state cannot overtake and overwrite the tombstone-aware projection
  published by a queued deletion; the deterministic race regression retains a
  valid canonical file through injected cleanup failure and proves the final
  projection still omits the deleted ID.
- Projection replacement uses an exclusive same-directory temporary file,
  complete write and fsync, directory/inode checks, and rename; a projection
  symlink is replaced as a link object and an index-directory symlink is rejected.

## P0-1 implemented / dual independent C2 review PASS

- `MemoryRecordV1.contentHash` is now the canonical SHA-256 of every persisted
  DTO field except the hash itself; array order is significant.
- Strict exact record and assistant-policy validators enforce bounded safe IDs,
  plain accessor-free data structures, nested shapes, arrays, numbers, enum
  domains, canonical timestamps, policy literals, the imported/inferred
  sensitivity floor, and the complete record DTO byte ceiling. Global records
  omit a scope ID; every non-global record scope requires one.
- Assistant policies enforce the aggregate compact JSON byte ceiling after all
  field checks. Policy creation also caps the exact pretty persisted form before
  policy, credential, manifest, or audit mutation and writes that checked string.
- Daemon recovery uses bounded fatal-UTF-8 no-follow regular-file reads and admits
  only hash-, filename-, and vault-bound records. Invalid record candidates are
  quarantined with fixed metadata and collision-safe, non-overwriting names when
  the candidate is a regular file or symbolic link; invalid or
  filename-mismatched policies are skipped fail-closed.
- Durable writes are validated before mutation, rehashed over the complete DTO,
  and rejected before canonical/history mutation if either compact DTO or
  rendered Markdown exceeds the byte ceiling. The rebuildable lexical
  projection requires a bounded no-follow strict manifest/trusted vault identity and excludes
  schema-, hash-, filename-, and vault-invalid records.
- The policy engine validates both inputs defensively, denies invalid values and
  undeclared purpose, treats `allowedScopes` as an allow-list for global records,
  binds project records to the effective request/default project, and enforces
  record `allowedProjectIds`. Owner authority paths remain separate.
- The owner HTTP record route treats optional `contentHash` input as
  non-authoritative: it validates through a known-valid placeholder and always
  persists the daemon-recomputed complete-record hash.
- Compatibility is explicit: legacy partial-hash records are rejected and need
  owner repair or a future migration; P0-1 performs no silent migration.

## Verified product state

### PASS

- P5A-1 canonical operation-specific wire types and current API-client method names.
- Public wire requests contain no caller identity, credential, policy, or authorization-time controls.
- Assistant receipt summaries exclude denied IDs/counts/reasons; full owner receipts retain owner-only evidence and record purpose/project/query hash.
- Assistant token/item requests cannot widen authenticated policy limits.
- Proposal results use their own `kind: "propose"`, remain pending, expose no candidate IDs, and use event audit rather than fabricated access receipts.
- Deterministic policy-engine unit cases for disabled/expired assistants, record status, scope, type, sensitivity ceiling, purpose, record override, and denied scope.
- Lexical ranking unit cases and whole-item token-budget composition.
- Stable canonical hashing and sensitivity monotonicity unit cases.
- Core handoff version/hash/deliverability primitives (not daemon authorization).
- Core tombstone non-resurrection fixture and the strict P0-3A-C1 portable-memory
  `0.2` object-contract regressions.
- Paths-with-spaces and basic traversal containment unit cases.
- Proposal persistence is separated from approved memory in the current daemon authority.
- Persisted proposals pass one exact 256-KiB schema boundary. Owner-only list and
  detail reads are deterministic and bounded; malformed proposal authority fails
  the complete inbox closed, while related-record detail reads are strict,
  tombstone-aware, non-mutating, and omit canonical text and provenance.
- Node and browser-owner proposal clients enforce exact GET routes, identifiers,
  response shapes, endpoint and proposal aggregate caps, and no retries. No
  decision route, CLI operation, or MCP tool was added. F2B consumes only these
  reads in the shipped Review Inbox.
- Daemon strict request schemas reject public `nowIso` fail-closed.
- Production API-client construction uses credential files only; exact loopback URL validation includes bracketed IPv6 and refuses redirects before a second request or body resend.
- API-client timeout/cancellation classification, descriptor-checked token files, bounded streaming UTF-8 decoding, response caps, malformed-envelope rejection, sanitized errors, and no automatic mutation retry are independently verified.
- Daemon credentials use 32 random bytes, exact POSIX 0700/0600 storage, bounded nofollow reads, digest-only SHA-256 entries, all-entry `timingSafeEqual`, duplicate-secret denial, fresh caller copies, and reload-based rotation.
- Daemon HTTP binds only exact loopback hosts; validates Host and configured Origin exactly; issues bounded, expiring, owner-only, single-use CSRF state; reloads canonical credentials per request; applies one strict path-safe identifier contract before filesystem-backed dispatch; bounds and fatally decodes requests; caps responses; sanitizes errors; and shuts down idempotently with signal-listener, clean-marker, socket, and port-release evidence.
- Production MCP uses official SDK server/stdio lifecycle, exactly four strict assistant tools, bounded input/output, SDK cancellation propagation, protocol-only stdout, fixed stderr diagnostics, token-file-only configuration, and a fresh daemon-owned identity proof before dispatch. Separate daemon and MCP subprocesses pass the official SDK client flow and shut down cleanly.
- CLI help/version/status/diagnostics/verify/rebuild/assistant setup/config and safe daemon description are strict and process-tested. Generic and Qwen `mcpServers.memori` descriptors contain only command, arguments, assistant ID, loopback daemon URL, and token-file path; they launch the official MCP server without exposing token content.
- Controlled handoff reads enforce exact target, project, purpose, enabled/expiry policy, canonical approved-or-consumed deliverability, capsule expiry, canonical integrity, per-record policy, item count, and token budget gates. Authorized projections contain only delivered references and carry a recomputed hash; unavailable cases are assistant-indistinguishable while owner receipts retain hashed selectors and redaction evidence.
- Persisted handoff files are loaded through a bounded inode-anchored child process with no-follow regular-file reads, fatal UTF-8, canonical filename/ID and duplicate checks, aggregate directory/byte/output/time limits, strict ordered parent protocol validation, and complete-write handling. Ancestor swaps, floods, malformed files, links, aliases, duplicates, and worker failures all fail closed without changing external targets.
- Context preview can include the latest authorized requested/default-project handoff through the official MCP flag. Preview and explicit read share canonical selection; default-project record filtering/header/receipt metadata agree; consumed capsules retain canonical deliverability; unauthorized capsules do not influence the response; and the 40,000-byte UTF-8 passport ceiling omits whole memory/handoff items without Markdown/structure/hash drift.
- Pinned esbuild emits seven executable Node 22 ESM artifacts plus deterministic
  browser HTML, JavaScript, and CSS. Two consecutive ten-artifact builds
  produce the same sorted byte/hash manifest, reject repository paths, and do
  not ship the design-reference raster.
- Package `main`, `bin`, `build`, and `start` fields resolve the emitted entries; source tests use an explicit source-only export condition so test behavior does not depend on stale `dist` state.
- Pinned Prettier checks an explicit deterministic maintained scope and fails on drift; P0-2 expands it to 121 files by adding one focused test file.
- The nonempty built-artifact E2E starts an OS-port-assigned daemon with a
  path-containing-spaces vault, creates real owner/assistant/handoff/proposal
  state, exercises strict proposal list/detail plus a related-memory summary,
  runs the executable CLI, initializes the built official MCP through its SDK
  client, delivers an active handoff, and proves clean signal shutdown, port
  release, and cleanup of all three daemon workers.
- P0-WEB-F1 keeps the health export Node-free, credential-free, and GET-only.
  Its separate browser-owner export has no persistence or arbitrary-route seam:
  it admits only the same textual HTTP loopback host as the page, refuses an
  active service worker, bounds and fatally decodes responses, sends no referrer,
  disables cache and redirects, and retains the bearer only in a private session.
- The built Meter Bridge reports loading, available, degraded-health,
  vault-unavailable, unreachable-or-Origin, timeout, HTTP, oversized, malformed,
  invalid, and cancelled states without fake values. The ledger populates only
  from a valid response, including the independent `ok` and `vaultState` fields.
  Native Fetch redirect rejection stays in the honest combined no-response state
  because `redirect: "error"` does not disclose whether the opaque failure was a
  redirect, network failure, or Origin denial. Owner workflows are visibly locked.
- One-shot real Chrome/Playwright inspection against isolated daemons proves
  exact 127→127 and localhost→localhost admission, shipped `::1` listener via
  localhost, mismatch refusal before fetch, real CORS/preflight/cookie/replay,
  reload/pagehide/BFCache/address/service-worker locks, storage cleanliness, and
  responsive geometry. Screenshots are durable under
  `docs/screenshots/web-f1/`. This evidence is not a durable Playwright suite.
  Independent cloud release and security reviewers both returned PASS.

### PARTIAL

- Retrieval/index: deterministic in-memory lexical ranking exists. `packages/index` is a thin re-export, search does not use a real SQLite/FTS projection, and projection updates are disconnected from durable writes.
- Deletion: P0-2-C2 covers the current daemon, projection, handoff, and official
  MCP paths and passed two independent reviews. P0-3 covers current portable
  export/import, P0-4A suppresses tombstoned residual records in backup, and
  P0-4C publishes the complete deletion history before restored records. Cache,
  vector, durable FTS, and multi-daemon propagation do not exist and are not
  claimed.
- Portable memory: P0-3A-C1 through P0-3C1 provide the reviewed object, regular
  file, strict planning/export, and same-vault transactional import/recovery
  authority. P0-3C2 adds a configured-root owner-only HTTP/API-client/CLI seam
  with content-free preview, explicit out-of-band approval, unknown-outcome
  resolution, and no assistant MCP expansion. Archive extraction, streaming,
  automatic secret checks, encryption, backup, cross-vault rewrite, and official
  conformance do not exist.
- Benchmark: runs 200 records and 50 queries with four reported zero floors, but several metrics/floors are incomplete or hard-coded and the command rewrites a tracked artifact.
- Web P0 is still partial beyond F3: the reviewed memory-only owner ceremony,
  protected internal verify transport, bounded strict owner proposal clients,
  the responsive Review Inbox with the full proposal decision lifecycle, and the
  maintained Playwright/axe gate exist, but the memory/policy/handoff product
  screens and a dedicated decision-history view do not.

### FAIL

- No new P0-WEB-F2B gate fails. This is not a whole-product release claim; the
  remaining P0 items below still block release.

### UNKNOWN / not implemented

- Remaining owner product screens beyond the Review Inbox (memory CRUD with
  Quick Capture, assistant profiles/policy, receipts, handoffs, Context
  Passport, decision history).
- Deletion evidence surfacing, backup workflows UI, benchmark completion.
- Automated and human accessibility coverage for future product routes.
- Optional Ollama integration.
- Tauri packaging (post-P0 only).

## P0-WEB-F2B command evidence (historical)

- `pnpm typecheck` — **PASS**.
- `pnpm lint` — exit 0; the narrow custom source-pattern scan remains **PARTIAL** rather than a general lint claim.
- Authoritative format — **PASS**, 152 maintained files. `git diff --check` —
  **PASS**. The unrelated untracked `apps/mcp/src/bridge.ts` was quarantined,
  restored, and remained byte-identical at SHA-256
  `46acc5993e7f28689b525a1f6f37b6818f8f9a5104dfad4e97817d3be46a9df8`.
- Test discovery — exactly 24 sorted `*.test.ts` files under `tests/`.
- `pnpm test:unit` — **PASS**, 142/142.
- `pnpm test:integration` — **PASS**, 199/199.
- `pnpm test:security` — **PASS**, 265/265.
- `pnpm test` — **PASS**, 324/324 unique assertions.
- `pnpm test:a11y` — **PASS**, 25/25 nonempty accessibility/truth contracts.
- Maintained Playwright/axe gate — **PASS** at five viewports with 19 exact
  review routes and 15 axe scans reporting zero violations.
- `pnpm verify` — **PASS**: typecheck, lint, 152-file format check, build,
  324/324 full tests, 25/25 a11y contracts, substantive built artifact smoke,
  and the maintained browser gate.
- The verify build and the immediately following second build emitted this
  identical sorted manifest:
  - `apps/cli/dist/index.js` — 86,199 bytes —
    `fc3d638641bbb305df4b674d260c856200a15659a17f4343edfd64ba2e3a5a7d`
  - `apps/daemon/dist/handoff-loader-worker.js` — 19,548 bytes —
    `0bec80b0aaaaa291f989e7e3c374dbddcb7ea6c0f49ebe1fc7683ebe002f4bad`
  - `apps/daemon/dist/index.js` — 1,264,103 bytes —
    `46578d8750aca170610a00403d0a4ff96276d0cc87484433d5246d709b30bae2`
  - `apps/daemon/dist/proposal-loader-worker.js` — 17,774 bytes —
    `bc3ac82e6fd3ad7b18136602046bd57dc763eee5d4440cfd29f4a991da7ef3a7`
  - `apps/daemon/dist/related-record-loader-worker.js` — 22,478 bytes —
    `aaf69a3d2999276ded394f5ebe6dbe888e433ea86807b347c5b9dcc7cac7079f`
  - `apps/daemon/dist/server.js` — 1,263,052 bytes —
    `c27ef4cee90a7cc57eba15fcf5b9d7513a1563c1b14459bfb1e5bcc06c8e7602`
  - `apps/mcp/dist/index.js` — 1,326,121 bytes —
    `e41c9dc176f0e0216c7d4ee2aa90d1a5b4b87a820e1499b512386a2a1fa6774b`
  - `apps/web/dist/assets/index.css` — 26,059 bytes —
    `b2008b3bfc4b6e034ab9ac1d3c24097faf5014205f32095a4956dd1ccd65a821`
  - `apps/web/dist/assets/index.js` — 89,074 bytes —
    `b342fae608b1b71476e1a182f4c401dbc16a6ec485dc402491ccc49257d7b3b6`
  - `apps/web/dist/index.html` — 13,806 bytes —
    `0bac3409ba33e3e02aec2845eab70846077682a1ecda13417bb38f01d5c46b6c`

The built E2E covers web, daemon, CLI, API client, official MCP, backup,
restore, strict owner proposal list/detail, related-memory summaries, and all
three daemon workers.

## Security and privacy caveats

- Policies govern only access through MEMORI; this is not an operating-system sandbox.
- Authorized handoff delivery and active-handoff preview, denied-existence noninterference, proposal isolation, and official MCP lifecycle are proven for the current daemon/MCP paths. P0-2-C2 adds dual-reviewed current-path tombstone propagation, strict bounded journal authority, safe serialized projection replacement, stale-rebuild prevention, and zombie-write rejection; nonexistent future storage/export paths remain unclaimed.
- Persisted handoff rejection deliberately leaves invalid entries in place because Node exposes no safe descriptor-relative rename/unlink primitive; every later load re-rejects them. Directory/aggregate/worker limits reject the complete handoff set, and unsupported no-follow platforms fail closed.
- Unexpected or malformed persisted proposal entries make the entire owner inbox
  unavailable until repaired. A corrupt referenced record makes that detail
  unavailable. Both strict readers are non-mutating and deliberately do not
  quarantine through descriptor-relative pathname operations Node cannot safely
  express.
- Current filtered security cleanup is proven under isolated temporary roots;
  remaining backup boundaries are web UI, automatic secret review, registry
  retirement, archive handling, and multi-daemon coordination.
- Audit journals intentionally fail closed at fixed bounds and do not rotate.
  Memory mutations are serialized only within one Authority instance; separate
  daemon writers are not coordinated. Descriptor checks reduce but do not claim
  containment of a malicious same-user vault-ancestor swap; pathname-based
  portable file operations require a trusted, cooperatively controlled directory.
- No P0 claim of encrypted backup, physical flash erasure, third-party log deletion, or official Portable Memory conformance is supported.

## Files changed in the current P0-POLICY-UI-A tree

P0-POLICY-UI-A changes `packages/schema` (wire DTOs and strict validators),
`apps/daemon` (authority, HTTP routes, new `assistant-config.ts` and
`assistant-connection.ts`, build-entry externalization of the MCP SDK),
`packages/api-client` (Node client, browser-owner session, contract), the CLI
`assistant setup` command, `scripts/build.mjs`, three existing test files, the
two new focused suites, and the durable docs. It does not change
`apps/web/index.html`, `apps/web/src/main.ts`, `apps/web/src/styles.css`, the
four-tool MCP surface, or the `quarantine/` directory.
`docs/benchmark-results.json` remains modified-unstaged by policy.

## Exact next implementation action

With `P0-POLICY-UI-A` (owner assistant profile backend and clients) complete,
implement `P0-POLICY-UI-B`: the visual Assistant Profiles screen and Policy
Editor UI consuming the strict wire contracts and browser-owner session
transport completed here — content-free profile queue, explicit detail,
conservative deny-all create defaults in the browser, versioned mutation
controls with two-step confirmation and outcome recovery, and no raw-token
display — under the same truthful-docs and gate discipline. Keep the benchmark
artifact-policy correction and release hardening visible.

- B1 continuity record (2026-09-05): B0e source base is `867946487b176e6a5fc5c02aaab4921c62e8a3b8`; B1 is accepted after the completed browser gate, root verify, and deterministic double-build evidence. The earlier sandbox-blocked attempt remains historical. No B1 commit hash is invented.

### B1 build evidence update (2026-09-05)

The browser-capable native Sol run completed the Activity matrix: 25 viewport/mode cells, Axe 0, unknown routes 0, 23 deep cases, 63 list GETs, 10 detail GETs, zero writes and deltas, zero unavailable-vault requests, 11 screenshots, and cleanup complete. This is UI evidence over synthetic intercepted list/detail fixtures plus a real-daemon owner-read delta proof; it is not operation-integration evidence. Terra’s source changes typecheck and web build successfully, including the five security fixes, four pagination/busy/coverage fixes, mobile 44px wrapped navigation, and terminal cursor refusal.

Recent exact invocations: Terra 07:17:01 implementation; Sol 07:21:21 sandbox-blocked browser attempt (rejected); Terra 07:26:08 corrections; Sol 07:35:20 CHANGES_REQUIRED review; Luna 07:35:52 edited seven docs; Terra 07:37:13 pagination; Terra 07:47:45 mobile nav; AGY Gemini 3.8 Flash High 07:50:12 static Handoff review (two claims rejected); Terra 08:05:27 terminal guard; Qwen 07:19:05 fixture audit rejected for invalid fixture kinds, identities, and relationships and unloaded. Source scopes/tests and dispositions are detailed in `AGENT_LEDGER.md`; GLM 5.3 quota fallback remains Sol. Root observed pressure 1, swap 1890.25 MiB, `models[]` empty.

**B1 is accepted.** Root completed exit-0 `pnpm verify` and the deterministic double-build comparison. C0 storage/read remains unimplemented and planned only; C–G remain pending. Exact staging/local commit awaits root final review.

### C0 final build/state checkpoint (2026-09-05)

The corrected tree’s root FULL verification is PASS: actual exit 0, 686/686 tests, 26/26 a11y, all listed typecheck/lint/format/build and web/daemon/CLI/API/MCP/backup-restore/worker smoke gates, Review 5, Policy 5, Context 25, Activity 25, Axe 0, unknown 0, Context 8 intended assistant receipts, and cleanup. Two builds are byte-identical by path/size/SHA manifest. C0 is limited to strict owner current/history reads and their worker/protocol/security evidence; no routes, clients, writers, UI, or backup payloads were added.

The accepted reader preserves assistant v1 and no-history selection, uses owner current-v2/history-v2 through the reused worker, and returns deep immutable snapshots. Strict candidates, schema/hash/UTF-8, canonical ID/version, no-follow/inode, parent, and private `dev`/`ino`/`size`/`mtimeNs`/`ctimeNs` metadata checks remain active. History is arbitrary-baseline but contiguous-retained only; trusted bounded legacy absence is empty without `mkdir`. The 8 MiB raw-source cap and 8 MiB + 64 KiB worker-output cap are unchanged and can produce unavailable. No full-history, cross-process atomicity, or undetectable-ABA claim is recorded.

### C1 candidate build and verification status (2026-09-05)

- Candidate status: Uncommitted candidate edits on accepted HEAD `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0 only). P0/MVP are NOT COMPLETE.
- Root full verification (`work/resume-c1-verify-frozen.log`):
  - Exit 0: **848/848 unique tests**, **26/26 accessibility tests**.
  - Typecheck, lint, format check, and production build PASS.
  - Production smoke PASS for web, daemon, CLI, API client, official MCP, backup/restore, and workers.
  - Browser gates PASS: Review 5, Policy 5, Context 25, Activity 25. Axe violations: 0. Unknown routes: 0.
  - Receipts and audit deltas: Context 8 expected assistant receipts; Activity direct owner-read deltas: receipts 0, audit 0, activity 0.
  - Initial run failed 846/847 before legacy corruption fixture reordering, then backup new test typing fix; final 848 pass actual.
  - No C2 Handoff UI gate exists yet.
  - **These PASSes are a PRE-CAPACITY-FIX candidate, NOT final C1 acceptance.**

### Capacity blocker and remediation status

- Independent native GPT-5.6 Terra read-only capacity review confirmed:
  - Writer at 1024 current files can publish 1025.
  - New, replacement, or history raw 8 MiB or worker 8 MiB + 64 KiB output growth can make previously readable owner storage unavailable.
- Active remediation: `resume-agy-handoff-capacity` on Gemini 3.8 Flash-high.
- Invariant: Writer must fail closed and reject BEFORE any writer filesystem change, preserving exact no-op, no autoprune, and no CAS claim.
- Mandatory gate: Terra independent review/tests + root verify after freeze required before any checkpoint. No fake accepted hash or commit claim.

### Storage and backup layout

- Current handoffs live at root `handoffs/*.json`; history at root `history/handoffs/*.vN.json` (do NOT use invented `handoffs/current` or `handoffs/history`).
- Durable mutation outcome registry: `audit/handoff-mutations.jsonl`, bounded and inspected as excluded registry alongside memory/assistant outcomes; not included in backup 1.
- Backup compatibility passed 27/27 including ownerCreateHandoff then createBackup. Full Handoff backup inclusion/restore D remains pending.
- Benchmark protected SHA remains `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` unstaged; quarantine untouched; no push.

## F1 harness checkpoint — 2026-09-05

Accept the benchmark harness and artifact policy only. Actual Gemini primary implementation, historical Luna independent tests, and native Terra final review passed; focused harness 3/3 and root full working-tree verification 858/858 (before C2 edits). Default `pnpm benchmark` writes ignored `.tmp/benchmark-results.json`; only explicit `benchmark:update-evidence` changes canonical evidence, and that command has not run. The fixture contains 247 pre-deletion candidates, 244 live records and 61 queries; 9 measured retrieval floors are zero with positive controls. Transport/auth/audit gates remain explicitly NOT_MEASURED, and synthetic tombstone-helper evidence is not real-vault E2E. Protected original canonical SHA remains unchanged and unstaged. Full F and G are pending.
