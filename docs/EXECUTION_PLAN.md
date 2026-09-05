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

Next executable task: B0 architecture and strict owner Activity/Receipt contract after the runtime checkpoint. Task-table worker labels are initial assignments; consult AGENT_LEDGER for actual external routes and revised ownership. Gemini3.8 is not advertised; explicit Gemini3.6 Flash fallback is being evaluated, never silently relabeled.

## Exact next task packet

### Task ID

B0a-ACTIVITY-CORE-CONTRACT

### Assigned model

GPT-5.6 Sol (`gpt-5.6-sol`) security architecture; GLM5.3 (`glm-5.3` via glm) independent cross-check. GPT-5.6 Terra implements only after review. Luna monitors RAM and continuity. Any Gemini assignment uses its verified exact ID.

### Role

Architecture reviewer, then bounded implementer.

### Objective

Implement the reviewed B0a additive owner list/detail/filter prerequisite over existing validated receipts and nine allowlisted primary events. Preserve current receipt API. B0b operational durability, B0c mutation/recovery sources, and B1 UI remain required; B0a is not whole PhaseB completion. See ADR-004.

### Current revision

Verify actual local A1 checkpoint HEAD and dirty benchmark SHA before edits; A1 base was c938a60.

### Relevant repository state

A0/A1 Context accepted; owner preview appends no receipt, assistant access does. Existing Authority.receipts reads the validated append log; Authority.events may contain arbitrary fields. Receipt operation taxonomy and generic event kinds are distinct. Earlier GLM proposals conflating them are rejected.

### Read these files

apps/daemon/src/authority.ts receipt/event methods; http.ts owner auth/receipt routes; packages/schema/src/wire.ts and validate.ts actual AccessReceiptV1 definitions; packages/api-client/src/client.ts, contract.ts and browser-owner.ts; directly relevant audit tests; PRIVACY.md and THREAT_MODEL.md relevant boundaries.

### Owned files

After RAM preflight (architecture accepted): authority/http; schema wire/validate; Node/contract/browser-owner; new tests/owner-activity.test.ts. Root owns root config and seven orchestration docs. No UI ownership yet.

### Do not edit

quarantine/, protected docs/benchmark-results.json, unrelated changes, global model configuration or real user vaults. Do not replace ownerReceipts incompatibly or serialize raw generic events.

### Dependencies

A1 checkpoint, RAM readiness, implementation opinion and independent Sol boundary review.

### Required behavior

Reuse existing engines. Exact content-free discriminated DTOs from actual schema; include project/policy-version filters and existing backup/restore/portable/recovery event sources as required by PhaseB; deterministic bounded pagination/detail/filter and cursor contract; exact identifiers, limits and response byte bounds; default-deny owner authorization; strict Node/browser malformed/unknown-shape rejection without response echo or retry. Preserve four MCP tools. Specify malformed/unknown persisted audit behavior explicitly rather than silently skipping records.

### Security/privacy constraints

No query text, memory body, secrets, tokens, arbitrary filesystem paths or uncontrolled event fields in summaries. Prove hostile extra fields cannot cross projection. Owner reads append no receipt. Do not apply selected-assistant disabled/expiry rules to owner authentication by analogy.

### Acceptance criteria

Reviewed contract; pagination/filter/byte/cursor bounds; owner/non-owner and method/Host/Origin/CSRF checks; strict hostile client responses/no retry/no echo; excluded sensitive canaries; actual assistant-access receipt visible while owner preview appends none; old receipt client remains compatible; focused tests/typecheck and independent diff review before checkpoint.

### Commands to run

Verify git status/protected hash; read-only architecture before edits. After implementation run typecheck and relevant focused tests with numeric runAll exit. Reviewers verify independently; root runs regression/build/checkpoint after PASS.

### Required return

Exact contract/decision, files changed, actual test exits/counts, risks, verdict and ready-for-review. Never claim whole P0 complete.

## B0a implementation contract refinement

Sol approved the bounded prerequisite after Terra implementation opinion. Sources: audit/receipts.jsonl and explicit projections of nine main event kinds only. New GET /v1/owner/activity and GET /v1/owner/activity/:kind/:id; keep GET /v1/receipts/clientownerReceipts unchanged. Request filters include kind, assistantId, namespaced operation/eventType, persisted projectId/policyVersion, canonical from/to, limit1..100(default50), cursor≤512bytes. Fixed512KiB daemon/client response bounds. Strict receipt schema; known eventrequiredfields validated, extras excluded by projection; unknown/malformed source fails sanitized without mutating logs. Bodyless authenticated owner reads require no new CSRF ceremony. Compatible discriminated envelopes leave future sources additive.

Cursor binds filter, both snapshot counts and combined validatedprefix digest plus lasttimestamp/kindrank/ordinal under per-Authority randomHMACkey. Concurrentappendexcludedfromcapturedsnapshot; prefixchange/compaction/restart/tamperinvalidcursor, never fallbacktopageone. Testsmallencodedboundandrestart. Detailidentity deterministic fromreceiptID or domain-separatedhashofprojectedevent+sourceordinal.

B0b must supply new timestamped operational audit history by reusing existing durable transaction boundaries and eventLog; atomically expand current strictbackup eventvalidation and allreaders withnewwriters. No backfillfabrication. B0c safemutation/recovery projections must reuse owning modules' validatedreaders, not duplicatehiddenjournalparsers. WholePhaseB remainsPARTIAL until those sourcesandB1UIrequiredjourneys pass. NativeSol/Terra planningcomplete; heavyimplementationheldforLunaRAMpreflight. CurrentHEAD0be566d.
