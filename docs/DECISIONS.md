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
- Status: adopted.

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
- Status: implementation authorized; final acceptance pending independent diff/test review.

### ADR-002 security resolution

Sol A0-ARCH independently approved removing volatile Generated/generatedAt/ageDays from delivered passport semantics; server time remains internal for ranking/expiry. Hashing volatile delivered data would defeat recomposition parity, while excluding it from hashing would leave delivered semantics unauthenticated. Terra is authorized to adjust the existing MCP timestamp-normalization test to assert true parity. The hash uses a versioned canonical projection.
