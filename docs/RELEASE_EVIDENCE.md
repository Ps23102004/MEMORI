# MEMORI release evidence

## Current authoritative release — 2026-09-05

**P0 COMPLETE. MVP COMPLETE.** All required product phases A–G pass. Source tests: 977/977; final named security scenario run: 39/39; source accessibility: 26/26; six browser gates, typecheck, lint, format, production smoke, and deterministic comparison of ten artifacts pass. The final audit-canary additions were verified in the 39-scenario run after the full suite. Browser coverage and scoped security limits are recorded in `release-evidence/p0-final/verification.json`.

Accepted checkpoints: D1 `bbc9aa17a6fb5ee93d461fbbca0fef4be6bc1781`; joint UI `5ae36134b91735832b9d343e80e6c049b0c55388`; F benchmark/security `3cefc330a9963ccac45901c590e1d9261dc310b5`. This containing G commit completes the release record. Production source and artifact hashes still match the accepted browser/build evidence. The pure retrieval report correctly leaves transport/log scenarios NOT_MEASURED; the owning composite uses separately executed security assertions, with zero observed scenario violations, without claiming a leaked-byte measurement or exhaustive security coverage.

The runtime heartbeat is PAUSED, the sampler stopped with exit 0, and large local models are unloaded. User browser review is next, followed by GitHub push only after confirmation. No push has occurred. Notes are durable in the project and output files; private-vault synchronization awaits the destination and is not claimed. Optional P1 features remain backlog. All status sections below are historical and are superseded by this release decision.

## Current authoritative final F/G checkpoint — 2026-09-05

The final joint UI checkpoint is accepted for C2, D2, E, Policy, Context, and Activity. C2 passed 25 cells + 36 synthetic cases with cleanup complete and Axe 0; D2 passed 25 + 8; E passed five viewports plus two desktop/mobile lineage journeys. Source tests are 977/977 (`work/g-full-tests-final.log`), a11y 26/26, typecheck/lint/format pass, built smoke passes, and the ten-artifact deterministic double-build comparison passes. Evidence is durable under `release-evidence/ui-final/`. Visual adjudication is PASS with corrected `--surface`, verified scroll/focus endpoints, and no clipping defect.

F is release-accepted by `release-evidence/security-scenarios/report.json` and composite `release-evidence/benchmark-final/result.json`: 39 scoped security assertions pass and named violating scenarios observed is 0. The zero is assertion-scoped, not a leaked-byte count or exhaustive production claim; the pure transport/log benchmark floor remains NOT_MEASURED. G validation is PASS, with final record/checkpoint and monitor closure pending. No private-vault synchronization is claimed.

## Historical superseded release status — 2026-09-05T20:24Z

D2 shipping evidence is current: 25 real cells + 8 synthetic cases PASS with cleanup, `work/local-d2-browser-eight.log`, and canonical `docs/release-evidence/recovery-ui/browser-gate.json`. E evidence passes five viewports plus two supersession journeys with zero Axe; detailed counts are in `work/local-e-browser-lineage-final.log`, with lineage gate evidence under `docs/screenshots/web-f1c/browser-gate.json`.

C2 is not accepted: earlier 25+34 evidence is superseded by the post-list `resolveOutcome` epoch race. The guard passed High follow-up review, but the added 36-case pagehide/owner-clear regression remains unrun. Luna’s visual review found a transparent handoff modal caused by undefined `--surface`; corrected proof is pending. Last full tests remain 974/976; lint/typecheck PASS, five-file format check outstanding. Three benchmark security floors and F/G remain open.

## D1 checkpoint update — 2026-09-05

D1 local checkpoint acceptance is now supported by daemon integration 7/7, root 97/97 exit 0, full typecheck, coherent build, and real HTTP restore/fresh-credential evidence. This is backend-only and not yet a root commit. AGY V1 review findings were withdrawn by adjudication; the original FAIL remains historical. C2/D2/E/F/G still prevent release.

## Current release checkpoint — 2026-09-05

No release claim: HEAD `8d93db14f86970c0ba4a21573f338a4f429b565f` is unchanged. D1 is 97/97 plus coherent build/typecheck PASS but awaits fresh independent review; D2 client is 41 focused PASS. C2’s 25 real cells preceded synthetic fault failure; E browser evidence is partial, and F/G remain pending. Protected benchmark/screenshots are preserved; no vault sync.

## Active resumed status — 2026-09-05

This checkpoint accepts the bounded owner Handoff approval-preview API/schema/clients. C1 backend is `c41588c`, F1 harness is `f9d09a7`. Root focused preview verification passed 57/57, backend TypeScript and browser-only bundling passed, and native Terra independently accepted the core security boundary. Handoff UI remains incomplete; no UI files are part of this preview checkpoint.

C1 owner Handoff reads, durable create/revise/approve/status, atomic version history, and pre-publication capacity admission were accepted at `c41588cfa0fc90279188188f2214fe64fd7c0d63`. Parent checkpoint is `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0); Context UI and Activity UI remain accepted. P0/MVP are not complete.

Native GPT-5.6 Terra independently accepted the corrected capacity guard: primary capacity 9/9, independent padded-history 1/1, C0 security 15/15, writer/fault 10/10, and typecheck PASS. It now charges physical archive bytes and rejects before any publication changes. Root final verification after the correction passed 858/858 unique working-tree tests, 26/26 a11y, typecheck, lint, format, build, built smoke, and existing Review/Policy/Context/Activity browser gates. The total includes separate unstaged F1 harness tests; it is not a clean C1-only checkout count. See the latest entries in RELEASE_EVIDENCE.md and AGENT_LEDGER.md for attribution and limitations.

Current routing is GPT-6 Astra orchestration and GPT-5.6 Terra implementation/review fallback. Actual agy `gemini-3.8-flash-high` primary work hit individual quota; its completed edits remain attributed, and new Gemini work is paused until availability returns. No local model or new Sol/Luna/GLM dispatches. The C2 approval-preview contract is now frozen after actual Gemini planning and Terra review; C2 UI, D Recovery, E remaining Review journeys, F final benchmark evidence, and G release hardening remain required. Protected `docs/benchmark-results.json` remains unchanged and unstaged; F1 harness/artifact-policy changes are accepted in this separate checkpoint; full F/G evidence remains pending. No push or private-vault sync has occurred.

Latest accepted gate: C0 strict owner Handoff storage reads on accepted B1 a5cb6d2. Root verify686/686, accessibility26/26, independentSol15/15, three built-worker modes, all four browser gates and ten identical artifacts across two builds PASS. Canonical evidence: release-evidence/handoff-owner-reads/. Twenty-one changed synthetic screenshots hashed. P0/MVP remain incomplete; older entries below are historical.

Baseline recorded 2026-09-05T01:40:11.708211+00:00.

- Starting revision: c691cf724d6be6c24cb54347baa22d90613dcdfe on main.
- Working tree: docs/benchmark-results.json modified and unstaged. Initial SHA-256: `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37`. Preserve until dedicated benchmark phase.
- quarantine/ exists, ignored legacy helper remains untouched.
- No reset, cleanup, push, or vault access performed.
- Existing checkpoint evidence remains in BUILD_STATE, ACCEPTANCE_MATRIX, ORCHESTRATION_STATE; it is historical evidence, not a fresh mission test run.
- Fresh unit/integration/security/a11y counts: NOT RUN.
- Fresh E2E journeys, exact route counters, five viewports/screenshots: NOT RUN.
- Fresh benchmark/MCP/process cleanup/build manifests/SHA comparisons/leak scans: NOT RUN.
- Current P0 acceptance: NOT COMPLETE; C–G remain pending.
- Residual risks: unimplemented owner workflows and unverified release criteria must be established by initial workers.

## Baseline verification — 2026-09-05T01:47:38.163633+00:00

- Node v22.23.1; pnpm 9.15.9.
- Independent root command `pnpm test` exited 0: 525/525 unique tests (filter=all). Log: ignored work/baseline-tests.log. This is baseline coverage, not evidence for new Context code.
- Initial git diff --check passed. Only tracked difference was the protected benchmark output; four new orchestration records were then added.
- git check-ignore confirms quarantine/ ignored; git ls-files quarantine returns no tracked files.

## Audit findings (not measured release results)

Luna found benchmark traversal count hard-coded, omitted from floor conjunction, and tombstone metric checking superseded status. Existing floors_pass is insufficient release evidence. Dedicated F phase must measure every required floor with positive controls, preserve the initial artifact before intentional replacement, and add an ignored ordinary-run destination.

Context hash does not yet bind text; selected-assistant owner exact preview and four remaining owner surfaces are absent. A0 is in progress.

## F0 deterministic fixture prerequisite

- Sol independent review initially CHANGES_REQUIRED, then PASS after two material corrections.
- Root independent focused fixture command: `node --conditions=source --experimental-strip-types --input-type=module -e 'await import("./tests/benchmark-fixtures.test.ts"); const {runAll}=await import("./packages/testkit/src/index.ts"); process.exitCode=await runAll();'` — exit0,5/5.
- 247 pre-deletion candidates;244 authoritative live records;61 labeled queries;3 assistants;3 projects;one distinct durable tombstone and a matching lexical pre-deletion candidate.
- Canonical fixture digest: ee31cc5fe6fa0c76a4594f2b0ee0dce4eed897831c41b2c5f2aeb768c040eaa8. Fixed IDs/clock, no random or runtime clock dependency.
- Fixture tests validate canonical content, semantic labels, deterministic bytes, and candidate coverage. Actual daemon retrieval/tombstone/non-resurrection benchmark floors remain NOT MEASURED by this prerequisite.
- Original docs/benchmark-results.json hash remains 487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37 and unstaged.

## A0 initial verification (before review fixes)

- Worker: pnpm typecheck PASS; tagged unit282/282,integration278/278,security328/328. Tagged counts overlap.
- Root: focused context-passport, owner-context-preview and mcp-bridge suite11/11 exit0; work/a0-independent-tests.log.
- Sol: same focused suite11/11; overall review CHANGES_REQUIRED on strict nested client validation. Hash/authority design accepted.
- Root production build succeeded; work/a1-build.log. It is an intermediate build, not final release manifest.
- A1 static/controller tests8/8 and web typecheck passed; independent source review CHANGES_REQUIRED. Populated browser/axe acceptance NOT RUN yet.

## Browser evidence corrections in progress

- First populated Context axe scan failed scrollable-region-focusable on structured JSON. Root integration fix makes both exact-output regions keyboard-focusable and named.
- High-contrast grid must use actual app settings plus system mode; prior screenshot filename alone is not mode evidence. Existing historical high-contrast screenshots are not relied upon for this release claim.
- Whole-page axe assertion retained. No Context browser PASS or complete release claim yet.
- A0 parser production rereview passed; required actual Node hostile-response regression remains pending, so overall A0 review not yet PASS.

## A0 final review

- Sol final independent A0 verdict PASS after actual Node malformed HTTP response regressions. Focused owner-context1/1 exit0; earlier root Context+owner-context+MCP11/11 exit0.
- Full new-state regression running before checkpoint; no P0 COMPLETE claim.
- A1 browser requirements still pending: denied disabled/expired profiles, policy budget clamp/whole-item trim, authorized/hidden active handoff, delayed response invalidation, full appearance grid/route counters.

## A0 checkpoint acceptance — 2026-09-05T02:17:45.731914+00:00

- Independent Sol final review PASS; root inspected core, wire, validator and actual-client regression diffs.
- Root `pnpm test` exited0:541/541 unique working-tree tests, including uncheckpointed A1/F0 files. This number is explicitly not presented as a clean A0-only checkout count. Log work/context-regression-tests.log.
- Root `pnpm typecheck` exit0; `pnpm lint` exit0 (existing narrow pattern scanner, not a general lint claim).
- Format check found only the four-line root accessibility integration wrapping in apps/web/src/main.ts; exact default formatter applied. UI remains separate from A0 staging.
- A0 stages only context/schema/daemon/clients/focused backend tests and seven durable state files. No UI, new browser script, fixture files, screenshots or benchmark artifact staged in this checkpoint.
- A1 remains incomplete pending required deep browser assertions and final whole-page five-mode evidence.

## Checkpoints

- A0:8568929, exact stable Context hash and owner preview contract accepted.
- F0: fixture prerequisite accepted independently5/5; staged separately now. Benchmark harness/quality/security floors still unmeasured and original modified evidence remains untouched.
- A1: source accepted, final browser verification incomplete; fresh worker continues after prior worker context limit.

## A1 final acceptance — 2026-09-05 UTC

- Terra implemented UI/browser gate; GLM5.2 authored final profile-label invalidation correction integrated by Astra; Qwen independently identified the narrow regression; Sol final independent finish verdict PASS, both material findings resolved. Luna documented the surface extension.
- Root `pnpm verify` exit0 on final frozen source: typecheck, existing pattern lint, format, build, **542/542** unique tests, **26/26** a11y, built smoke and Review/Policy/Context browser gates. Log work/context-final-verify.log. Earlier attempts stopped at formatting failures and are not PASS.
- Context:1440×900,1280×800,1024×768,390×844,360×800 × light,dark,actual highcontrast,reduced transparency,reduced motion =25 populated cells; zeroAxe and unknownroutes0. Ordinary cell csrf1/ownerPreview1/profileDetail1/profileList0; deep1024light csrf8/ownerPreview8/profileDetail4/profileList1. Eight expected assistant receipts; owner preview no new receipts. Machine record release-evidence/context-ui/browser-gate.json.
- Deep cases: owner/HTTP/official-MCP/search exact parity; identity after edits/compose; disabled/expired refusal; effective budget clamp/whole-item trim; handoff target isolation; delayed input/Lock responses, clipboard resolve/reject currentness, closure/reset/policy refresh purge; browser storage/token exclusion. Evidence JSON emits only after daemon/browser/webserver cleanup in finally.
- Review:5 viewports, axeSeriousCritical0/**axeAll0** after distinct queue landmark; reviewRoutes23,memoryListReads18,memoryDetailReads14,memoryHistoryReads1,memoryCreates2,memoryMutations5,memoryMutationStatusReads1,memoryCsrfCeremonies25.
- Policy:5 viewports zeroAxe; deep assistantListReads9,assistantDetailReads11,assistantCreates1,assistantMutations8,assistantMutationStatusReads1,assistantConfigReads1,assistantConnectionTests3,assistantSimulations1,assistantCsrfCeremonies13; unexpected0.
- Historical Review/Policy high-contrast filenames alone do not establish actual high-contrast enablement. New Context gate exercises real app mode. Regenerated old images are regression evidence, not upgraded historical mode claims.
- Four unique Context PNGs: desktop/mobile form/output; paths/bytes/SHA in release-evidence/context-ui/screenshots.json. Sol visually inspected final images and confirmed identity/distinct captures.
- Final verify build then independent `pnpm build` exit0: **10/10** exact path/byte/SHA matches in build-1.json/build-2.json. Nodev22.23.1,pnpm9.15.9,darwin. Built smoke starts web/daemon/CLI/API/MCP/backup-restore/workers and cleans up.
- Protected benchmark SHA remains487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37 and unstaged. Quarantine untouched; no push.
- Existing lint is a pattern scanner, not full recursive code lint. Activity/Handoff authoring/Recovery/decision history/benchmark/offline release evidence remain open. P0/MVP NOT COMPLETE.

## B0a Activity and modern backup compatibility acceptance — 2026-09-05 UTC

- Terra implemented the owner Activity list/detail/client prerequisite. GLM 5.2 authored the substantial modern backup patch; after a second timed-out corrective run, Sol implemented its bounded corrections. A separate Sol worker independently reviewed both final source lanes and returned Activity PASS and Backup PASS with combined targeted81/81 and typecheck exit0. Root made only small callback-typing and final cross-field guard integration fixes; independent hostile regressions cover them.
- Root `pnpm verify` exited0 on the frozen combined working tree: **570/570** unique tests, **26/26** accessibility tests, typecheck, existing pattern lint, format, production build, built web/daemon/CLI/API/MCP/backup-restore/worker smoke and all three browser gates. Log: ignored work/activity-backup-final-verify.log. This is combined working-tree evidence, not a claim that the two source lanes were tested as separate clean commits.
- Activity tests cover owner authorization, Host/Origin/method/duplicate query rejection, legacy receipt compatibility, no audit append for reads, snapshot-prefix cursor integrity and restart/filter/tamper rejection, canonical dates, bounded response parsing, Node/browser response identity, strict nine-event shapes and operation-dependent metadata, complete receipt detail counts/refs and hostile field rejection. This checkpoint adds no Activity UI or operational snapshot readers.
- Backup focused author run65/65; independent combined gate81/81 includes those suites. Nine primary event shapes now survive strict backup/parse/isolated-restore/reload. Merge and expiry combinations are exact. Both excluded mutation registries are inspected for ownership, no-follow regular-file identity, link count, size and aggregate budget, including final revalidation; neither is exported/restored. Old mutation replay/status remains absent after restore; normal restart behavior is unchanged.
- Browser regression: Review five viewports, axeAll0, counts23/18/14/1/2/5/1/25 for review/list/detail/history/create/mutation/status/CSRF. Policy five viewports zeroAxe, deep counts9/11/1/8/1/1/3/1/13 for list/detail/create/mutation/status/config/connect/simulate/CSRF. Context25 cells, zeroAxe/unknownroutes0, eight assistant receipts and no owner-preview receipt; ordinary counters1/1/1/0 and deep8/8/4/1 for CSRF/preview/detail/list. Cleanup completed. Machine record: release-evidence/activity-core/context-regression.json.
- Ten production artifacts match exact paths, bytes and SHA-256 after a second successful build. Manifests: release-evidence/activity-core/build-1.json and build-2.json. Browser scripts regenerated existing screenshot paths; current hashes are in release-evidence/activity-core/regression-screenshots.json. Historical A1 screenshot/build manifests describe the immutable0be566d checkpoint, not a new visual-design acceptance. Root inspected the regenerated Context output; no frontend design code changed.
- Benchmark SHA256 remains487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37; quarantine untouched and ignored; no push. Phase B remains PARTIAL. ADR-005 defines the next bounded operational evidence prerequisites; Activity UI, Handoff, Recovery UI, Review history gaps, benchmark harness and final P0 hardening remain required.

## B0b operational readers — verification in progress

Portable reader: Terra author44/44, independent Sol50/50 PASS. Backup reader: GLM5.3 authored source and fixtures before a600-second timeout; root fixed two fixture instrumentation issues and passed37/37; Sol independent backup verdict PASS. The combined backup/restore run was68/70 with typecheck exit2. Terra corrected restore leaf identity and missing-child revalidation plus author-test types; independent race instrumentation is being reconciled for canonical `/private/var` paths and Node filesystem mocks. Final restore PASS and root integration verification are pending; no accepted checkpoint is claimed for these uncommitted readers.

GLM5.2 assistant outcome-before-event work is separate and currently unverified. Sol's read-only investigation, challenged by Astra on eviction, confirmed the durable replay-retention gap after512 cached outcomes. That finding is a required next fix, not a tested implementation.

## B0b accepted operational evidence prerequisite — 2026-09-05 UTC

- Terra portable reader author44/44; independent Sol50/50 PASS. GLM5.3 backup source survived its600-second timeout and root's two fixture corrections; independent Sol combined backup/restore snapshot gate70/70 PASS. Terra final restore author27/27 andtypecheck0. Sol repaired only canonical-path/mock instrumentation and asserted each injection occurred before checking rejection: byte-identical registry inode swap and appearance of either missing registry ancestor all fail with storage_changed. These are finite observation checks, not atomic snapshot claims.
- GLM5.2 assistant ordering implementation completed04:49:51–04:54:28 UTC, exit0, with real authority edits and three new tests. Both create/mutate save outcomes before best-effort primary audit append. Real event append failure preserves rotation replay across restart, changed binding conflicts, and successful events remain exactly once. Root and independent Sol each ran60/60 focused tests and typecheck0. Outcome disk append/crash gaps and the confirmed512-entry eviction gap remain explicitly separate; this patch does not claim lossless persistence.
- Root frozen-tree integration: typecheck exit0; existing maintained-source pattern lint exit0; exact format check189 files exit0; production build; **604/604** unique tests; built smoke exit0 for web/daemon/CLI/API/MCP/backup-restore/workers. Initial root focused launcher used the wrong testkit path and exited before running tests; corrected launcher returned60/60. No product defect or skipped test was hidden by that correction.
- Two production builds have identical paths, sizes and SHA-256 for all ten artifacts. Machine evidence: release-evidence/operational-readers/verification.json and build-1.json/build-2.json. No UI code changed and browser gates were not rerun in this backend prerequisite; their latest accepted evidence is d38fa29. Full current browser/release journeys remain required when their later phases change.
- Snapshots are current/bounded retained operational metadata, explicitly historicalComplete:false. Export admission never becomes invented publication success; compacted imports omit unretained times; backup current artifacts expose no raw filenames or contents; restore statuses use configured destination proof and omit unretained transaction IDs/times. No snapshot read repairs or creates storage.
- Protected benchmark bytes retain the initial hash; quarantine unchanged and ignored. Local checkpoint only, no push. Phase B/P0/MVP remain incomplete. Next is strict Authority-owned durable mutation replay on cache miss and bounded snapshot, followed by operational Activity integration and UI.

## B0c durable mutation replay and snapshot acceptance — 2026-09-05 UTC

- Fresh Codex CLI Terra implemented the async readiness barrier, strict durable row validators, bounded startup caches, durable cache-miss replay/status and owner-only newest32-per-source snapshot. First independent review rejected permissive matrices, invalid calendar dates and insufficient tests. Corrective Terra run reported7/7,typecheck0 with exact readonly types/shape and meaningful coverage. Its first broad unit run was sandbox-listener blocked; that was never accepted as full PASS.
- Sol independently reproduced a late unrelated-ID conflict escaping cache-miss validation:89/90 exit1. Root consolidated the duplicate logic with a small shared helper; Sol added live memory cache-eviction/no-side-effect cases and returned **91/91**,typecheck/format/diff exit0 PASS. Both memory and assistant conflicting logs now block fresh mutations and status without changing authority bytes. Identical old IDs remain replayable through cache eviction and restart; changed bindings conflict. Author rotation test proves actual credential bytes survive restart cache trimming; independent memory test proves real live eviction using a genuine mutation.
- Root full **pnpm verify exit0** on final frozen source: **613/613 unique tests**, **26/26 accessibility**, typecheck,existing maintained-source pattern lint,format,production build/smoke,all existing browser gates. Log is projectless work/mutation-replay-verify.log. No skipped/remaining failure is counted as PASS.
- Review5 viewports zeroAxe/unexpected0, route counts23/18/14/1/2/5/1/25 (review,list,detail,history,create,mutation,status,CSRF). Policy5 zeroAxe/unexpected0, deep9/11/1/8/1/1/3/1/13. Context25 actual viewport/mode cells zeroAxe,8 assistant receipts,ordinary1/1/1/0 anddeep8/8/4/1 forCSRF/preview/detail/list,unknownroutes0,cleanupcompleted. Updated machine data: release-evidence/mutation-replay/context-regression.json and verification.json.
- Ten exact artifact paths/sizes/SHA256 match two successful production builds (build-1.json/build-2.json in that evidence directory). Browser gates regenerated11 existing screenshot files; hashes in regression-screenshots.json. Root visually inspected regenerated Context output. No frontend design code changed; historical manifests remain anchored to their prior commits.
- Snapshot reads contain no private requestHash,rawcontent,policy,token or paths, do not inject current vault identity/revision and never claim complete history. Source read uses the audit owning primitive's bounded committed-prefix/no-follow behavior. Pending outcome disk-write/crash/cache-only gaps remain explicitly outside this durable-evidence guarantee. Protected benchmark initialSHA remains487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37; quarantine unchanged; no push. P0/MVP and Activity UI remain incomplete.

## B0d operational Activity API acceptance — 2026-09-05 UTC

- Actual separate implementation lanes: fresh Sol CLI backend, GLM5.2 wire (source preserved after timeout), fresh Terra CLI clients, and completed GLM5.2 browser correction. Native Sol independent final41/41/typecheck0/format0/diff0 PASS. Initial drafts/failures remain in AGENT_LEDGER; author331/331 and4/4 were never treated as whole-packet acceptance. Root tiny guards corrected coverage/selection, exact HTTPquery allowlisting and undefinedfilters/options type compatibility.
- Root pnpm verify exit0:638/638unique,26/26accessibility,typecheck,existing maintained-source patternlint,format,build and production smoke. RealHTTP owner/auth/Host/Origin/query and restore/import fixtures supplement directAuthority tests; no mocked helper-only PASS replaces transport proof. Pending→committed cursor invalidation and preparedrestore list/detail parity are independently tested.
- Review5zeroAxe/unexpected0, counters23/18/14/1/2/5/1/25; Policy5zeroAxe/unexpected0, deep9/11/1/8/1/1/3/1/13. Context25actualcells zeroAxe,8assistantreceipts,ordinary1/1/1/0 anddeep8/8/4/1 forCSRF/preview/detail/list,unknown0,cleanupcompleted.13existing regression screenshots regenerated; root visually inspected Contextoutput.
- Ten exact artifacts match across two successful builds. Machine manifests/context/verification/screenshot hashes are under release-evidence/operational-activity/. Raw root logs are projectless work/operational-activity-verify.log and operational-activity-build-2.log. Only docs/format changed after the successful source verification.
- Six operational rows are exact owning projections; source coverage, strict row/status/date/hash/identity matrices, sourcecount/absence coherence and v1/v2 typing are tested in Node/browser. Source-window rollover and current projected inventory/status/configuredbinding changes invalidate; byte-identical same-name inode replacement across calls is not distinguishable and is not claimed. Whole read failures are fixed and nonpartial. No read-side events/cleanup/storage mutation.
- Benchmark protected bytes unchanged, quarantine untouched, localcheckpointonly/no push. B0eobservedevents/B1UI andremainingphases are pending; P0/MVP NOT COMPLETE.

## B0e accepted observed-event gate

Mission baseline `c691cf724d6be6c24cb54347baa22d90613dcdfe`, branch `main`. This checkpoint accepts observed operational events on top of accepted B0d `00efbe9`. A0, A1 Context UI, F0 benchmark fixtures, legacy Activity, owning operational snapshots and strict mutation replay remain accepted.

Root `pnpm verify` passed **671/671 unique tests**, **26/26 accessibility tests**, typecheck, maintained-source pattern lint, formatting, production smoke and all existing browser gates. Independent Sol consolidated security passed **33/33**. Review and Policy each covered five viewports; Context covered five viewports by five actual appearance modes. All reported zero Axe violations and zero unexpected routes; Context created eight intended assistant receipts and cleaned up. Ten artifact paths, sizes and SHA-256 hashes match across two builds. Evidence: `docs/release-evidence/operational-events/`. Thirteen existing synthetic regression screenshots were regenerated and hashed; root inspected the desktop Context output.

B0e uses the existing event log. New exact private transitions project only as Activity v2 `operational_event`, with `observedAt`. Default v1 omits valid new transitions and preserves legacy private-metadata projection. Full source validation precedes filtering and cursor slicing; all physical rows remain digest-bound. Identical transition observations preserve the first public row/time; conflicts fail reads closed. Owning ID helpers retain existing IDs, with shared private import identity recomputation and strict Node/browser bounds.

Export, import, backup, restore and proven pending recovery observe only durable success. The caught read-before-append queue preserves operation results when audit I/O fails. Synchronous startup recovery freezes its proof and preserves the exact public result; reads await previously scheduled observations but create none. No historical backfill, lossless audit persistence, cross-process exactly-once, full-history or cross-page inode identity is claimed. A crash before queued startup observation can lose that observation.

Substantial implementation came from actual fresh Terra and Sol CLI workers, with independent native/fresh Sol tests. Astra made small integration corrections, reviewed diffs and ran final gates. Luna completed runtime/continuity and Activity/Handoff mapping. Four selected `agy --model gemini-3.8-flash-high` static reviews have completed; no independent backend identity echo or runtime PASS is attributed to them. Earlier actual GLM and prime-agent Qwen work remains credited. Latest GLM5.3 review hit provider quota, with explicit Sol fallback. Latest root RAM pressure was normal; Qwen remains unloaded and no user service/cache was changed.

**P0/MVP NOT COMPLETE.** Next: B1 Activity UI, C Handoff authoring/history/approval, D Recovery UI, E remaining Review history/refresh, F benchmark harness/artifact policy, G final hardening. The protected benchmark SHA remains `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` and stays unstaged until its dedicated slice. Quarantine is untouched. Local checkpoint only; no push. Separate private vault target is still unknown, so repo/output notes do not claim vault synchronization.

- Historical B1 continuity record (2026-09-05): this earlier note predates the completed native Sol browser gate and root verification. It remains historical; the current B1 release evidence is recorded below. No push; protected benchmark SHA and separate vault status remain unchanged/unknown.

### B1 Activity evidence update (2026-09-05)

Native Sol final browser evidence records 25 cells (5 viewports × 5 actual modes), Axe 0, unknown routes 0, 23 deep cases, 63 list GETs, 10 detail GETs, zero writes, zero unknown Activity routes, zero unavailable-vault requests, 0 real-daemon receipt/audit/activity deltas around direct owner reads, 11 screenshots, and completed cleanup. It proves the browser/UI gate; deep list/detail cases use synthetic intercepted fixtures and are not real-backend operation integration. Terra’s source corrections passed typecheck and web build. The prior sandbox-blocked Sol launch is historical and rejected, not contradictory evidence.

Recent model ledger: Terra 07:17:01 implementation (`index.html`, `main.ts`, `styles.css`, typecheck/build PASS); Sol 07:21:21 browser launch rejected before page creation; Terra 07:26:08 correction (`main.ts`, typecheck/build/raw Prettier/diff PASS); Sol 07:35:20 review CHANGES_REQUIRED on four defects; Luna 07:35:52 edited seven docs; Terra 07:37:13 pagination (`main.ts`, formatting/typecheck/build/diff PASS); Terra 07:47:45 mobile nav (`styles.css`, build/targeted checks/diff PASS); AGY Gemini 3.8 Flash High 07:50:12 static Handoff review (two incorrect claims rejected); Terra 08:05:27 terminal guard (`main.ts`, formatting/typecheck/build/diff PASS); Qwen 07:19:05 fixture audit rejected for invalid fixture kinds, identities, and relationships, then unloaded. GLM 5.3 quota fallback remains Sol. Root observed pressure 1, swap 1890.25 MiB, `models[]` empty.

**B1 is accepted in this checkpoint.** Root recorded actual `pnpm verify` exit 0 and deterministic double-build equality for all 10 artifacts. The accepted B1 commit hash does not yet exist; exact staging/local commit awaits root final review. P0/MVP, C/D/E/F/G, private vault synchronization, and history completeness remain unclaimed.

## C0 final evidence — strict owner storage/read PASS (2026-09-05)

Root FULL verification is PASS and supersedes earlier partial C0 results: actual exit 0, 686/686 tests, 26/26 a11y, typecheck/lint/format/build, smoke coverage, Review 5/Policy 5/Context 25/Activity 25, Axe 0, unknown 0, Context 8 intended assistant receipts, and cleanup. Two builds have identical path/size/SHA manifests. Planned evidence includes `build-1.json`, `build-2.json`, `verification.json`, `independent-security.json`, `built-owner-worker.json`, `context-regression.json`, `activity-regression.json`, and `screenshots.json`; retained logs are in the projectless work directory.

C0 strict owner current/history reads are accepted with the reused worker/descriptor boundary, deep immutable snapshots, strict `.json` candidates, independent parent validation, canonical IDs/versions/hashes/UTF-8, no-follow/inode checks, and private five-field stamps bounded to nonnegative 64-bit values. Arbitrary baselines, contiguous retained history, identical precommit no-ops, bounded trusted legacy absence, and no-mkdir reads are covered. The unchanged 8 MiB raw-source cap and 8 MiB + 64 KiB worker-output cap can conservatively make large valid sources unavailable. Assistant v1 and no history selection remain unchanged; no HTTP/client/writer/UI/backup, refresh, receipt, or event write is claimed. Full C is PARTIAL and P0/MVP are NOT COMPLETE.

Final checkpoint usage reading: 86% of the weekly account window used, 14% remaining. No hard limit or reset redemption. The current bounded C0 slice is verified; preserve the exact next C1 packet and take the requested clean usage pause. Earlier83% readings above remain historical.

## C1 candidate release evidence and capacity review gate (2026-09-05)

### Verification status: PRE-CAPACITY-FIX candidate (NOT accepted checkpoint)

- Accepted HEAD: `873d5a6fac8ddd9cba3d5187f9aa0172fe451466` (C0 only). All C1/F1 candidate edits are uncommitted. P0/MVP are NOT COMPLETE.
- Root full verification (`work/resume-c1-verify-frozen.log`): actual exit 0.
  - Tests: **848/848 unique tests**, **26/26 accessibility**.
  - Quality gates: `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm format:check` exit 0, `pnpm build` exit 0.
  - Production smoke: web, daemon, CLI, API client, official MCP, backup/restore, worker processes all clean.
  - Browser gates: Review 5 viewports, Policy 5 viewports, Context 25 viewport/mode cells, Activity 25 viewport/mode cells.
  - Accessibility & routing: Axe serious/critical 0, Axe all 0, unknown routes 0.
  - Side-effect proofs: Context 8 expected assistant receipts; Activity direct real-daemon owner-read deltas: receipts 0, audit 0, activity 0.
  - Initial test run failed at 846/847 before legacy corruption fixture reordering, then backup new test typing fix; final run 848/848 pass actual.
  - No C2 Handoff UI gate exists yet.
  - **These PASSes are pre-capacity-fix candidate evidence, NOT final C1 acceptance.**

### Independent capacity review findings (BLOCKER)

- Native GPT-5.6 Terra read-only capacity review confirmed:
  - Writer at 1024 current files can publish a 1025th file.
  - New, replacement, or history raw 8 MiB or worker 8 MiB + 64 KiB output growth can make previously readable owner storage unavailable.
- Active remediation: `resume-agy-handoff-capacity` on Gemini 3.8 Flash-high.
- Invariant: Writer must fail closed and reject BEFORE any writer filesystem modification. Preserves exact no-op, no autoprune, and no CAS claim.
- Mandatory gate: Terra independent review/tests + root verify after freeze required before any checkpoint. No fake accepted hash or commit claim.

### Backup compatibility evidence

- Passed 27/27 including real `ownerCreateHandoff` then `createBackup`.
- New `audit/handoff-mutations.jsonl` is bounded and inspected as an excluded registry alongside existing memory and assistant outcome registries; not included in backup 1.
- Current handoffs live at root `handoffs/*.json`; history at root `history/handoffs/*.vN.json` (do NOT use invented `handoffs/current` or `handoffs/history`).
- Full Handoff backup inclusion and restore remain Phase D.

### F1 benchmark harness evidence boundary

- Gemini primary + Luna 3 acceptance tests: 247 pre-deletion candidates, 244 live records, 61 labeled queries, canonical digest `ee31cc5fe6fa0c76a4594f2b0ee0dce4eed897831c41b2c5f2aeb768c040eaa8`.
- 9 measured retrieval floors zero, controls and probes true.
- Default output is ignored `.tmp/benchmark-results.json`. Explicit `benchmark:update-evidence` is intentional only (not run).
- Protected existing dirty `docs/benchmark-results.json` SHA `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37` remains unchanged and unstaged.
- Synthetic tombstones and production `isTombstoned` do not represent real-vault end-to-end proof; transport, auth, and audit floors remain unmeasured; whole F/G pending.

## C1 capacity correction independent acceptance — 2026-09-05

Actual Gemini correction task `resume-agy-capacity-fix` returned at 15:48:36 UTC. Native Terra final review accepted trusted physical history-byte accounting, exact existing archive handling, and pre-publication refusal. Primary capacity 9/9, independent real 8 MiB padded-history boundary 1/1, C0 owner reader security 15/15, writer/fault 10/10 and typecheck passed. Evidence: projectless `work/resume-terra-capacity-final-review.md` and `.log`. No cross-process CAS/ABA guarantee is made. Root final full verification remains required before C1 checkpoint.

## C1 final checkpoint acceptance — 2026-09-05 16:05 UTC

Root `pnpm verify` exited 0 after the capacity correction and final test formatting: 858/858 unique working-tree tests; 26/26 a11y; typecheck, lint, default formatting, build; built web/daemon/CLI/API/MCP/backup-restore/worker smoke. Log `work/resume-c1-verify-capacity-final2.log`, exact completion 16:05:09 UTC. The preceding attempt stopped at one test formatting issue and is not a PASS. This working tree includes separately unstaged F1 benchmark harness tests.

Review 5 viewports and Policy 5 viewports passed with axe 0. Context and Activity each passed the actual 5-viewports × 5-appearance-modes grid, 25 cells, axe 0 and unknown routes 0. Activity retained 23 deep cases, 63 list/10 detail requests, zero write and receipt/audit/activity deltas; cleanup completed. These are regression gates, not C2 Handoff UI evidence. Regenerated existing screenshots remain separate from this backend checkpoint. Full build determinism/release acceptance remains G work.

C1 is accepted; C2 approval preview/UI remains next. F1 harness and protected canonical benchmark evidence are excluded from this checkpoint. Protected SHA remains `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37`. No push or private-vault sync.

## F1 harness checkpoint — 2026-09-05

Accept the benchmark harness and artifact policy only. Actual Gemini primary implementation, historical Luna independent tests, and native Terra final review passed; focused harness 3/3 and root full working-tree verification 858/858 (before C2 edits). Default `pnpm benchmark` writes ignored `.tmp/benchmark-results.json`; only explicit `benchmark:update-evidence` changes canonical evidence, and that command has not run. The fixture contains 247 pre-deletion candidates, 244 live records and 61 queries; 9 measured retrieval floors are zero with positive controls. Transport/auth/audit gates remain explicitly NOT_MEASURED, and synthetic tombstone-helper evidence is not real-vault E2E. Protected original canonical SHA remains unchanged and unstaged. Full F and G are pending.

## C2 approval-preview checkpoint acceptance — 2026-09-05 16:38 UTC

Actual Gemini implemented schema/Authority and HTTP/clients; Gemini correction/UI attempts hit individual quota and produced no usable result. Two fresh native GPT-5.6 Terra workers corrected core/schema and transport fixtures. Transport worker independently reviewed the corrected core and added decision-embedded reference/dedup/tombstone security coverage; final verdict PASS.

Root exact final focused run passed 57/57 with exit 0, including core/schema, real HTTP, Node/browser clients and embedded-reference security. Log `work/resume-preview-final-focused.log`, metadata completion 16:37:59 UTC. Root backend `pnpm exec tsc -p tsconfig.check.json` and browser-only esbuild bundle passed. Earlier combined run passed 98/99 including 43 unchanged legacy mutation/security tests; the sole test used a bare `?` that Node normalized away. It was replaced with an actual visible query (`?empty=`), and root final HTTP/full-focused runs passed. No production query relaxation. Whole-app full verification is deferred until the in-progress UI freezes; no UI PASS claimed.

The strict 16 KiB metadata result echoes current identity/version/hash/revision/clock, real policy ID/version/budget and split eligible/denied/deleted/missing reference counts. Preview uses shared approval evaluation and existing selection/filtering, writes no artifacts or audit/receipt/outcome records, and is advisory; approval rechecks independently. No CAS/ABA guarantee.
