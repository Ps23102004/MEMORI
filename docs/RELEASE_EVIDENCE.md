# MEMORI release evidence

Baseline recorded 2026-09-05T01:40:11.708211+00:00.

- Starting revision: c691cf724d6be6c24cb54347baa22d90613dcdfe on main.
- Working tree: docs/benchmark-results.json modified and unstaged. Initial SHA-256: `487035b807c05f83b4b387a787807419012943b13b2e44a8e5ae925919461c37`. Preserve until dedicated benchmark phase.
- quarantine/ exists, ignored legacy helper remains untouched.
- No reset, cleanup, push, or vault access performed.
- Existing checkpoint evidence remains in BUILD_STATE, ACCEPTANCE_MATRIX, ORCHESTRATION_STATE; it is historical evidence, not a fresh mission test run.
- Fresh unit/integration/security/a11y counts: NOT RUN.
- Fresh E2E journeys, exact route counters, five viewports/screenshots: NOT RUN.
- Fresh benchmark/MCP/process cleanup/build manifests/SHA comparisons/leak scans: NOT RUN.
- Current P0 acceptance: NOT COMPLETE; audit pending.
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
