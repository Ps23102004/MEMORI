# MEMORI engineering decisions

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
- Reversibility: additive API; invocation-local cursors. Operational writers are a separate reviewed checkpoint because they affect durable state.
- Evidence required: authorization, exact parsing/filters, bounded responses, prefix snapshots, restart invalidation, hostile projection canaries, no read mutations, backward compatibility; independent Sol review and actual tests. FullPhaseB waits for B0b/B0c/B1 and browser evidence.
- Status: Sol approves B0a for implementation; new heavy work held pending Luna RAM preflight. No B0 code written yet.
