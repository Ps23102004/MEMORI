# MEMORI execution plan

Objective: complete genuinely required remaining P0 work, preserve local-first owner authority, and stop only with accurate evidence or a documented permitted stopping condition.

Starting revision: c691cf724d6be6c24cb54347baa22d90613dcdfe; accepted A0 revision: 8568929; branch main.

| Task        | Phase     | Objective                                                             | Worker       | Reviewer    | Owned files                                               | Dependencies        | Status                               |
| ----------- | --------- | --------------------------------------------------------------------- | ------------ | ----------- | --------------------------------------------------------- | ------------------- | ------------------------------------ |
| INIT-SEC    | Initial   | Highest security/architecture risks                                   | Sol          | Astra       | read only                                                 | none                | read-only reports complete           |
| INIT-PLAN   | Initial   | Dependency and release gate plan (GLM 5.3 fallback)                   | Sol          | Astra       | read only                                                 | none                | read-only reports complete           |
| INIT-IMPL   | Initial   | Smallest Context implementation boundary                              | Terra        | Sol         | read only                                                 | none                | read-only reports complete           |
| INIT-UI     | Initial   | UI/client/test gaps (GLM 5.2 fallback)                                | Terra        | Sol         | read only                                                 | none                | read-only reports complete           |
| INIT-ACCEPT | Initial   | Bounded acceptance audit (Qwen fallback via unavailable GLM 5.2)      | Terra        | Sol         | read only                                                 | none                | read-only reports complete           |
| INIT-PRIV   | Initial   | Privacy/threat/recovery requirements                                  | Luna         | Sol         | read only                                                 | none                | read-only reports complete           |
| INIT-MAP    | Initial   | Screens/routes/tests map (Turbo fallback)                             | Luna         | Astra       | read only                                                 | none                | read-only reports complete           |
| A0          | Context   | Full payload hash and selected-assistant exact owner preview contract | Terra        | Sol / Astra | context/schema/daemon/Node+browser clients; focused tests | initial assignments | PASS at 8568929                      |
| A1          | Context   | Exact owner Context Passport UI                                       | Terra        | Sol / Luna  | apps/web, browser tests/gate                              | A0                  | source PASS; browser gate incomplete |
| B           | Activity  | Receipts and activity owner UI                                        | Terra        | Sol         | TBD                                                       | A                   | pending                              |
| C           | Handoff   | Authoring, approval, history UI                                       | Terra        | Sol         | TBD                                                       | A                   | pending                              |
| D           | Recovery  | Portable, backup, restore, transaction UI                             | Terra        | Sol         | TBD                                                       | initial audit       | pending                              |
| E           | Review    | Implement evidence-backed missing review journeys                     | Terra        | Sol         | TBD                                                       | initial audit       | pending                              |
| F           | Benchmark | Intentional evidence update and deterministic fixture policy          | Terra        | Sol         | scripts/benchmark.ts, fixtures; Astra owns package.json   | initial audit       | pending                              |
| G           | Release   | Full P0 verification and corrections                                  | Terra / Luna | Sol / Astra | bounded per packet                                        | A–F                 | pending                              |

Acceptance: focused tests, actual diff inspection, independent review, regression verification, accurate durable docs, exact staged files and local checkpoint per accepted slice. No push.

Next executable task: finish the full A1 browser gate and independent review. A0 is accepted. Initial reports establish Context integrity as the earliest incomplete dependency. Luna is separately inspecting E/F/G acceptance and artifact policy (read-only).
