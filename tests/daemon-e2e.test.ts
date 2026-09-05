import { describe, it, assert } from "@memori/testkit";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  Authority,
  AuthorityError,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import { capsuleContentHash } from "@memori/core";
import {
  handoffCapsuleContentHash,
  MAX_HANDOFF_CAPSULE_BYTES,
  sha256,
  type HandoffCapsuleV1,
  type HandoffResult,
} from "@memori/schema";
import { vaultPaths } from "@memori/vault";
import { loadHandoffCapsules } from "../apps/daemon/src/handoff-files.ts";
import {
  HANDOFF_LOADER_PROTOCOL_VERSION,
  MAX_HANDOFF_DIRECTORY_ENTRIES,
  type HandoffLoaderSuccess,
} from "../packages/vault/src/handoff-loader-protocol.ts";
import {
  runWorker,
  type WorkerWriter,
} from "../packages/vault/src/handoff-loader-worker.ts";
import { makeMemory } from "./helpers.ts";

const FIXED_NOW = "2026-06-01T12:00:00.000Z";
const PROJECT_ID = "project_e2e_authorized";
const CROSS_PROJECT_ID = "project_e2e_cross";
const CONSUMED_PROJECT_ID = "project_e2e_consumed";
const ALPHA_ID = "asst_e2e_alpha";
const BETA_ID = "asst_e2e_beta";
const VISIBLE_TEXT = "E2E_VISIBLE_TEXT_2ab9e10f policy-safe context";
const OTHER_VISIBLE_TEXT =
  "E2E_OTHER_VISIBLE_TEXT_75cd812a policy-safe context";
const DENIED_TEXT = "E2E_DENIED_TEXT_6f22c718 must never reach alpha";
const DEFAULT_PROJECT_TEXT = "E2E_DEFAULT_PROJECT_RECORD_2c287c8f";
const CROSS_PROJECT_TEXT = "E2E_CROSS_PROJECT_RECORD_5f046ce9";
const SHARING_PROJECT_DENIED_TEXT =
  "E2E record context SHARING_PROJECT_DENIED_18f04ac2";
const PROPOSAL_TEXT = "E2E_PENDING_PROPOSAL_f3bd9e28 remains non-durable";
const BACKUP_RESTORE_TEXT =
  "E2E_BACKUP_RESTORE_MEMORY_02c0de66 survives isolated restore";

function capsuleInput(input: {
  id: string;
  targetAssistantId: string;
  status?: HandoffCapsuleV1["status"];
  version?: number;
  expiresAt?: string;
  marker: string;
  memoryIds?: string[];
  tokenBudget?: number;
  projectId?: string;
  updatedAt?: string;
}): Omit<HandoffCapsuleV1, "contentHash"> {
  return {
    schemaVersion: 1,
    id: input.id,
    version: input.version ?? 1,
    projectId: input.projectId ?? PROJECT_ID,
    title: `${input.marker} title`,
    sourceAssistantId: "asst_e2e_source",
    targetAssistantId: input.targetAssistantId,
    goal: `${input.marker} goal`,
    currentState: `${input.marker} current state`,
    completed: [`${input.marker} completed`],
    decisions: [
      {
        decision: `${input.marker} decision`,
        memoryIds: input.memoryIds ?? [],
      },
    ],
    openTasks: [{ text: `${input.marker} task`, status: "todo" }],
    blockers: [],
    constraints: [],
    failedApproaches: [],
    relevantFiles: [],
    nextRecommendedAction: `${input.marker} next action`,
    memoryIds: input.memoryIds ?? [],
    tokenBudget: input.tokenBudget ?? 80,
    status: input.status ?? "approved",
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    createdAt: FIXED_NOW,
    updatedAt: input.updatedAt ?? FIXED_NOW,
  };
}

function persistedCapsule(
  input: Parameters<typeof capsuleInput>[0],
): HandoffCapsuleV1 {
  const payload = capsuleInput(input);
  return { ...payload, contentHash: handoffCapsuleContentHash(payload) };
}

function withoutVolatileReceipt(result: HandoffResult): unknown {
  const { id: _id, durationMs: _durationMs, ...stableReceipt } = result.receipt;
  void _id;
  void _durationMs;
  return { ...result, receipt: stableReceipt };
}

async function bindReleasedPort(port: number): Promise<void> {
  const probe = createNetServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", resolve);
  });
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error === undefined ? resolve() : reject(error))),
  );
}

describe(
  "daemon end-to-end memory firewall and handoff delivery",
  () => {
    it("keeps two assistant views isolated and delivers only an intact target-bound handoff", async () => {
      const root = mkdtempSync(join(tmpdir(), "memori-daemon-e2e-"));
      let daemon: DaemonServer | undefined;
      try {
        const authority = new Authority({
          root,
          createIfMissing: true,
          now: () => FIXED_NOW,
        });
        authority.open();
        const ownerTokenPath = writeTokenFile(root, "owner", generateToken());
        const alpha = await authority.createPolicy({
          assistantId: ALPHA_ID,
          displayName: "E2E Alpha",
          sensitivityCeiling: "normal",
          allowedScopes: [
            { kind: "global" },
            { kind: "project", id: PROJECT_ID },
            { kind: "project", id: CROSS_PROJECT_ID },
            { kind: "project", id: CONSUMED_PROJECT_ID },
          ],
          allowedPurposes: ["review", "handoff"],
          defaultProjectId: PROJECT_ID,
          maxItems: 1,
          tokenBudget: 120,
        });
        const beta = await authority.createPolicy({
          assistantId: BETA_ID,
          displayName: "E2E Beta",
          sensitivityCeiling: "highly_sensitive",
          allowedScopes: [
            { kind: "global" },
            { kind: "project", id: PROJECT_ID },
          ],
          allowedPurposes: ["review", "handoff"],
          defaultProjectId: PROJECT_ID,
          maxItems: 4,
          tokenBudget: 1000,
        });

        const shared = {
          defaultDecision: "allow" as const,
          allowedAssistantIds: [],
          deniedAssistantIds: [],
          allowedPurposes: [],
          deniedPurposes: [],
          allowedProjectIds: [],
        };
        const visible = makeMemory({
          vaultId: "vault_local",
          title: "E2E visible record",
          canonicalText: VISIBLE_TEXT,
          sharing: shared,
        });
        const otherVisible = makeMemory({
          vaultId: "vault_local",
          title: "E2E second visible record",
          canonicalText: OTHER_VISIBLE_TEXT,
          sharing: shared,
        });
        const denied = makeMemory({
          vaultId: "vault_local",
          title: "E2E above-ceiling record",
          canonicalText: DENIED_TEXT,
          sensitivity: "highly_sensitive",
          sharing: shared,
        });
        const crossProjectRecord = makeMemory({
          vaultId: "vault_local",
          title: "E2E cross-project record",
          canonicalText: CROSS_PROJECT_TEXT,
          scope: { kind: "project", id: CROSS_PROJECT_ID },
          sharing: shared,
        });
        const defaultProjectRecord = makeMemory({
          vaultId: "vault_local",
          title: "E2E default-project record",
          canonicalText: DEFAULT_PROJECT_TEXT,
          scope: { kind: "project", id: PROJECT_ID },
          sharing: shared,
        });
        const sharingProjectDenied = makeMemory({
          vaultId: "vault_local",
          title: "E2E sharing-project denied record",
          canonicalText: SHARING_PROJECT_DENIED_TEXT,
          sharing: {
            ...shared,
            allowedProjectIds: [CROSS_PROJECT_ID],
          },
        });
        await authority.createDurableRecord(visible);
        await authority.createDurableRecord(otherVisible);
        await authority.createDurableRecord(denied);
        await authority.createDurableRecord(crossProjectRecord);
        await authority.createDurableRecord(defaultProjectRecord);
        await authority.createDurableRecord(sharingProjectDenied);

        await assert.rejects(async () => {
          void (await authority.createHandoff(
            capsuleInput({
              id: "../unsafe_new_handoff",
              targetAssistantId: ALPHA_ID,
              marker: "E2E_INVALID_NEW_HANDOFF_4adf96f9",
            }),
          ));
        }, "new handoffs are validated again at the persistence boundary");

        const authorizedId = "handoff_e2e_authorized";
        const missingReferenceId = "mem_e2e_missing_reference";
        await authority.createHandoff(
          capsuleInput({
            id: authorizedId,
            targetAssistantId: ALPHA_ID,
            marker: "E2E_AUTHORIZED_HANDOFF_619f31f3",
            memoryIds: [
              visible.id,
              otherVisible.id,
              denied.id,
              missingReferenceId,
            ],
            tokenBudget: 80,
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_wrong_target",
            targetAssistantId: BETA_ID,
            marker: "E2E_WRONG_TARGET_MARKER_9e877d0c",
            memoryIds: [denied.id],
            version: 99,
            updatedAt: "2026-06-01T12:00:00.004Z",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_old_high_version",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_OLD_HIGH_VERSION_09f8c3dd",
            version: 500,
            updatedAt: "2026-05-31T23:59:59.999Z",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_newer_low_version",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_NEWER_LOW_VERSION_9d83434e",
            version: 1,
            memoryIds: [denied.id],
            updatedAt: "2026-06-01T12:00:00.001Z",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_cross_project",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_CROSS_PROJECT_a5429c78",
            projectId: CROSS_PROJECT_ID,
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_consumed",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_CONSUMED_HANDOFF_194351c3",
            projectId: CONSUMED_PROJECT_ID,
            status: "consumed",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_draft",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_DRAFT_MARKER_b6e5e7ad",
            status: "draft",
            memoryIds: [denied.id],
            updatedAt: "2026-06-01T12:00:00.003Z",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_boundary_expired",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_BOUNDARY_EXPIRED_72e82e4a",
            expiresAt: FIXED_NOW,
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_expired",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_EXPIRED_MARKER_e1b9b889",
            expiresAt: "2026-05-01T00:00:00.000Z",
            memoryIds: [denied.id],
            updatedAt: "2026-06-01T12:00:00.002Z",
          }),
        );
        await authority.createHandoff(
          capsuleInput({
            id: "handoff_e2e_tampered",
            targetAssistantId: ALPHA_ID,
            marker: "E2E_TAMPERED_MARKER_81056c1c",
            memoryIds: [denied.id],
          }),
        );

        const disabled = await authority.createPolicy({
          assistantId: "asst_e2e_disabled",
          displayName: "E2E disabled",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["handoff"],
          defaultProjectId: PROJECT_ID,
          enabled: false,
        });
        const purposeDenied = await authority.createPolicy({
          assistantId: "asst_e2e_purpose_denied",
          displayName: "E2E purpose denied",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["review"],
          defaultProjectId: PROJECT_ID,
        });
        const projectDenied = await authority.createPolicy({
          assistantId: "asst_e2e_project_denied",
          displayName: "E2E project denied",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["handoff"],
          defaultProjectId: PROJECT_ID,
        });
        const boundaryPolicy = await authority.createPolicy({
          assistantId: "asst_e2e_policy_boundary",
          displayName: "E2E policy boundary",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["handoff"],
          defaultProjectId: PROJECT_ID,
        });
        const policyPath = (assistantId: string): string =>
          join(vaultPaths(root).assistants, `${assistantId}.policy.json`);
        const boundaryPolicyRecord = JSON.parse(
          readFileSync(policyPath("asst_e2e_policy_boundary"), "utf8"),
        ) as Record<string, unknown>;
        boundaryPolicyRecord.expiresAt = FIXED_NOW;
        writeFileSync(
          policyPath("asst_e2e_policy_boundary"),
          JSON.stringify(boundaryPolicyRecord, null, 2),
          "utf8",
        );
        const projectDeniedRecord = JSON.parse(
          readFileSync(policyPath("asst_e2e_project_denied"), "utf8"),
        ) as Record<string, unknown>;
        projectDeniedRecord.deniedScopes = [
          { kind: "project", id: PROJECT_ID },
        ];
        writeFileSync(
          policyPath("asst_e2e_project_denied"),
          JSON.stringify(projectDeniedRecord, null, 2),
          "utf8",
        );
        for (const [assistantId, handoffId, marker] of [
          [
            "asst_e2e_disabled",
            "handoff_e2e_disabled",
            "E2E_DISABLED_CAPSULE_c5cd61dd",
          ],
          [
            "asst_e2e_purpose_denied",
            "handoff_e2e_purpose_denied",
            "E2E_PURPOSE_DENIED_CAPSULE_6891e8c5",
          ],
          [
            "asst_e2e_project_denied",
            "handoff_e2e_project_denied",
            "E2E_PROJECT_DENIED_CAPSULE_e0ff9411",
          ],
          [
            "asst_e2e_policy_boundary",
            "handoff_e2e_policy_boundary",
            "E2E_POLICY_BOUNDARY_CAPSULE_6933ff8d",
          ],
        ] as const) {
          await authority.createHandoff(
            capsuleInput({
              id: handoffId,
              targetAssistantId: assistantId,
              marker,
              memoryIds: [],
            }),
          );
        }

        const tamperedPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_tampered.json",
        );
        const tampered = JSON.parse(
          readFileSync(tamperedPath, "utf8"),
        ) as HandoffCapsuleV1;
        tampered.goal = "E2E_TAMPERED_CONTENT_347e6ff5";
        writeFileSync(tamperedPath, JSON.stringify(tampered, null, 2), "utf8");

        const handoffEntriesBeforeCorruptCreate = readdirSync(
          vaultPaths(root).handoffs,
        );
        let corruptSourceFailure: unknown;
        try {
          await authority.createHandoff(
            capsuleInput({
              id: "handoff_e2e_attempted_on_corrupt",
              targetAssistantId: ALPHA_ID,
              marker: "E2E_ATTEMPTED_ON_CORRUPT_8f3d1b22",
            }),
          );
        } catch (error) {
          corruptSourceFailure = error;
        }
        assert.ok(
          corruptSourceFailure instanceof AuthorityError,
          "attempted create on corrupt source fails with AuthorityError",
        );
        assert.eq(
          (corruptSourceFailure as AuthorityError).code,
          "conflict",
          "attempted create on corrupt source fails closed with conflict",
        );
        assert.ok(
          !existsSync(
            join(
              vaultPaths(root).handoffs,
              "handoff_e2e_attempted_on_corrupt.json",
            ),
          ),
          "attempted create on corrupt source adds no file",
        );
        assert.eq(
          readdirSync(vaultPaths(root).handoffs),
          handoffEntriesBeforeCorruptCreate,
          "handoffs directory is untouched by rejected create",
        );

        const malformedPersisted = JSON.parse(
          JSON.stringify(
            capsuleInput({
              id: "handoff_e2e_malformed_nested",
              targetAssistantId: ALPHA_ID,
              marker: "E2E_MALFORMED_NESTED_844196a4",
            }),
          ),
        ) as Record<string, unknown>;
        malformedPersisted.openTasks = [
          { text: "invalid nested type", status: 7 },
        ];
        malformedPersisted.contentHash =
          handoffCapsuleContentHash(malformedPersisted);
        const malformedPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_malformed_nested.json",
        );
        writeFileSync(
          malformedPath,
          JSON.stringify(malformedPersisted, null, 2),
          "utf8",
        );

        const oversizedRaw = persistedCapsule({
          id: "handoff_e2e_oversized_raw",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_OVERSIZED_RAW_6129e17c",
        });
        const oversizedRawJson = JSON.stringify(oversizedRaw);
        const oversizedRawPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_oversized_raw.json",
        );
        writeFileSync(
          oversizedRawPath,
          `${" ".repeat(
            MAX_HANDOFF_CAPSULE_BYTES - Buffer.byteLength(oversizedRawJson) + 1,
          )}${oversizedRawJson}`,
          "utf8",
        );

        const invalidUtf8 = persistedCapsule({
          id: "handoff_e2e_invalid_utf8",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_INVALID_UTF8_�_004c018b",
        });
        const validUtf8Bytes = Buffer.from(JSON.stringify(invalidUtf8), "utf8");
        const replacementBytes = Buffer.from("�", "utf8");
        const replacementOffset = validUtf8Bytes.indexOf(replacementBytes);
        assert.ok(replacementOffset >= 0);
        const invalidUtf8Bytes = Buffer.concat([
          validUtf8Bytes.subarray(0, replacementOffset),
          Buffer.from([0xff]),
          validUtf8Bytes.subarray(
            replacementOffset + replacementBytes.byteLength,
          ),
        ]);
        const invalidUtf8Path = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_invalid_utf8.json",
        );
        writeFileSync(invalidUtf8Path, invalidUtf8Bytes);

        const symlinkCapsule = persistedCapsule({
          id: "handoff_e2e_symlink",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_SYMLINK_HANDOFF_1ea7d8ea",
        });
        const symlinkTarget = join(root, "outside-handoff-symlink-target.json");
        const symlinkTargetText = JSON.stringify(symlinkCapsule);
        writeFileSync(symlinkTarget, symlinkTargetText, "utf8");
        const symlinkPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_symlink.json",
        );
        symlinkSync(symlinkTarget, symlinkPath);

        const nonregularPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_nonregular.json",
        );
        mkdirSync(nonregularPath);

        const filenameMismatch = persistedCapsule({
          id: "handoff_e2e_filename_embedded",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_FILENAME_MISMATCH_fd3e6a11",
        });
        const filenameMismatchPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_filename_alias.json",
        );
        writeFileSync(
          filenameMismatchPath,
          JSON.stringify(filenameMismatch),
          "utf8",
        );

        const duplicate = persistedCapsule({
          id: "handoff_e2e_duplicate",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_DUPLICATE_ID_d9cb8895",
        });
        const duplicateCanonicalPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_duplicate.json",
        );
        const duplicateAliasPath = join(
          vaultPaths(root).handoffs,
          "handoff_e2e_duplicate_alias.json",
        );
        writeFileSync(
          duplicateCanonicalPath,
          JSON.stringify(duplicate),
          "utf8",
        );
        writeFileSync(duplicateAliasPath, JSON.stringify(duplicate), "utf8");
        const quarantineNamesBefore = readdirSync(vaultPaths(root).quarantine);
        const invalidActivePaths = [
          malformedPath,
          oversizedRawPath,
          invalidUtf8Path,
          symlinkPath,
          nonregularPath,
          filenameMismatchPath,
          duplicateCanonicalPath,
          duplicateAliasPath,
        ];

        daemon = await createDaemonServer(authority, {
          host: "127.0.0.1",
          port: 0,
        });
        const ownerClient = new LoopbackDaemonClient({
          baseUrl: daemon.url,
          tokenFile: ownerTokenPath,
        });
        const alphaClient = new LoopbackDaemonClient({
          baseUrl: daemon.url,
          tokenFile: alpha.tokenPath,
        });
        const betaClient = new LoopbackDaemonClient({
          baseUrl: daemon.url,
          tokenFile: beta.tokenPath,
        });
        const gateClients = [
          disabled,
          purposeDenied,
          projectDenied,
          boundaryPolicy,
        ].map(
          (profile) =>
            new LoopbackDaemonClient({
              baseUrl: daemon!.url,
              tokenFile: profile.tokenPath,
            }),
        );

        const alphaSearch = await alphaClient.search({
          query: "E2E record context",
          purpose: "review",
          projectId: PROJECT_ID,
        });
        const betaSearch = await betaClient.search({
          query: "E2E record context",
          purpose: "review",
          projectId: PROJECT_ID,
        });
        const alphaWire = JSON.stringify(alphaSearch);
        const betaWire = JSON.stringify(betaSearch);
        assert.ok(!alphaWire.includes(denied.id));
        assert.ok(!alphaWire.includes(DENIED_TEXT));
        assert.ok(!alphaWire.includes(SHARING_PROJECT_DENIED_TEXT));
        assert.ok(betaWire.includes(denied.id));
        assert.ok(betaWire.includes(DENIED_TEXT));
        assert.ok(!betaWire.includes(SHARING_PROJECT_DENIED_TEXT));
        assert.ok(
          alphaWire !== betaWire,
          "policy-distinct assistants receive distinct views",
        );
        assert.ok(!("redactedMemoryIds" in alphaSearch.receipt));
        assert.ok(!("omittedReasonCounts" in alphaSearch.receipt));

        const previewOne = await alphaClient.contextPreview({
          purpose: "review",
          query: "E2E visible",
          projectId: PROJECT_ID,
        });
        const previewTwo = await alphaClient.contextPreview({
          purpose: "review",
          query: "E2E visible",
          projectId: PROJECT_ID,
        });
        assert.eq(
          previewOne.passport.payloadHash,
          previewTwo.passport.payloadHash,
          "a fixed Authority clock and unchanged vault yield a stable passport hash",
        );

        const previewFalse = await alphaClient.contextPreview({
          purpose: "review",
          query: "E2E visible",
          projectId: PROJECT_ID,
          includeActiveHandoff: false,
        });
        assert.eq(
          previewFalse.passport,
          previewOne.passport,
          "an absent and explicit false handoff flag produce the same passport",
        );

        const defaultProjectAbsent = await alphaClient.contextPreview({
          purpose: "review",
          query: DEFAULT_PROJECT_TEXT,
        });
        const defaultProjectFalse = await alphaClient.contextPreview({
          purpose: "review",
          query: DEFAULT_PROJECT_TEXT,
          includeActiveHandoff: false,
        });
        assert.eq(
          defaultProjectFalse.passport,
          defaultProjectAbsent.passport,
          "absent and false use the same assistant default project",
        );
        assert.eq(
          (defaultProjectAbsent.passport.structure as Record<string, unknown>)
            .projectId,
          PROJECT_ID,
          "the effective default project is rendered without handoff inclusion",
        );
        assert.ok(
          defaultProjectAbsent.passport.items.some(
            (item) => item.ref === `mem:${defaultProjectRecord.id}@v1`,
          ),
          "default-project record filtering uses the same effective project",
        );
        const defaultProjectReceipt = (await ownerClient.ownerReceipts()).find(
          (receipt) => receipt.id === defaultProjectAbsent.receipt.id,
        );
        assert.eq(
          defaultProjectReceipt?.projectId,
          PROJECT_ID,
          "the false/absent effective project is recorded truthfully",
        );

        const beforeActivePreview = await ownerClient.ownerStatus();
        const activePreviewOne = await alphaClient.contextPreview({
          purpose: "review",
          query: DEFAULT_PROJECT_TEXT,
          includeActiveHandoff: true,
        });
        const afterActivePreview = await ownerClient.ownerStatus();
        assert.eq(
          afterActivePreview.counts.receipts,
          beforeActivePreview.counts.receipts + 1,
          "one preview request writes exactly one access receipt",
        );
        const activeHandoffItems = activePreviewOne.passport.items.filter(
          (item) => item.ref.startsWith("handoff:"),
        );
        assert.eq(activeHandoffItems.length, 1);
        assert.eq(
          activeHandoffItems[0]?.ref,
          "handoff:handoff_e2e_newer_low_version@v1",
          "default-project preview selects the latest authorized capsule by updatedAt",
        );
        assert.ok(
          activeHandoffItems[0]?.text.includes(
            "E2E_NEWER_LOW_VERSION_9d83434e",
          ) ?? false,
        );
        assert.eq(
          (activePreviewOne.passport.structure as Record<string, unknown>)
            .projectId,
          PROJECT_ID,
          "the default-project selection is reflected in the passport header",
        );
        assert.ok(
          activePreviewOne.passport.items.some(
            (item) => item.ref === `mem:${defaultProjectRecord.id}@v1`,
          ),
        );
        const activePreviewWire = JSON.stringify(activePreviewOne);
        for (const forbidden of [
          denied.id,
          DENIED_TEXT,
          crossProjectRecord.id,
          CROSS_PROJECT_TEXT,
          "E2E_WRONG_TARGET_MARKER_9e877d0c",
          "E2E_DRAFT_MARKER_b6e5e7ad",
          "E2E_EXPIRED_MARKER_e1b9b889",
          "E2E_TAMPERED_MARKER_81056c1c",
          "E2E_TAMPERED_CONTENT_347e6ff5",
          "E2E_MALFORMED_NESTED_844196a4",
        ])
          assert.ok(
            !activePreviewWire.includes(forbidden),
            "preview exposes neither capsule references nor hidden capsule evidence",
          );
        assert.ok(!("redactedMemoryIds" in activePreviewOne.receipt));
        assert.ok(!("omittedReasonCounts" in activePreviewOne.receipt));

        const activePreviewTwo = await alphaClient.contextPreview({
          purpose: "review",
          query: DEFAULT_PROJECT_TEXT,
          includeActiveHandoff: true,
        });
        assert.eq(
          activePreviewTwo.passport.payloadHash,
          activePreviewOne.passport.payloadHash,
          "the active-handoff passport hash is stable under the Authority clock",
        );

        const crossProjectPreview = await alphaClient.contextPreview({
          purpose: "review",
          query: CROSS_PROJECT_TEXT,
          projectId: CROSS_PROJECT_ID,
          includeActiveHandoff: true,
        });
        assert.ok(
          crossProjectPreview.passport.items.some(
            (item) => item.ref === "handoff:handoff_e2e_cross_project@v1",
          ),
          "an explicit preview project selects its latest authorized capsule",
        );
        assert.ok(
          crossProjectPreview.passport.items.some(
            (item) => item.ref === `mem:${crossProjectRecord.id}@v1`,
          ),
          "ordinary records use the same explicitly requested project context",
        );
        assert.eq(
          (crossProjectPreview.passport.structure as Record<string, unknown>)
            .projectId,
          CROSS_PROJECT_ID,
        );

        const consumedPreview = await alphaClient.contextPreview({
          purpose: "review",
          projectId: CONSUMED_PROJECT_ID,
          includeActiveHandoff: true,
        });
        assert.ok(
          consumedPreview.passport.items.some(
            (item) => item.ref === "handoff:handoff_e2e_consumed@v1",
          ),
          "preview preserves canonical consumed-capsule deliverability",
        );
        const consumedRead = await alphaClient.readHandoff({
          handoffId: "handoff_e2e_consumed",
        });
        assert.eq(
          consumedRead.handoff?.id,
          "handoff_e2e_consumed",
          "preview and read share canonical consumed-capsule semantics",
        );

        const budgetOmission = await alphaClient.contextPreview({
          purpose: "review",
          projectId: PROJECT_ID,
          tokenBudget: 1,
          includeActiveHandoff: true,
        });
        assert.ok(
          !budgetOmission.passport.items.some((item) =>
            item.ref.startsWith("handoff:"),
          ),
          "an active capsule is omitted as a whole item when it does not fit",
        );
        assert.ok(
          budgetOmission.passport.omittedMemoryIds.includes(
            "handoff:handoff_e2e_newer_low_version",
          ),
        );
        assert.eq(budgetOmission.passport.budgetExceeded, true);
        assert.ok(
          !JSON.stringify(budgetOmission).includes(
            "E2E_NEWER_LOW_VERSION_9d83434e",
          ),
        );

        const purposeSeparatedPreview = await alphaClient.contextPreview({
          purpose: "purpose_not_allowed_for_records",
          projectId: PROJECT_ID,
          includeActiveHandoff: true,
        });
        assert.ok(
          purposeSeparatedPreview.passport.items.some(
            (item) => item.ref === "handoff:handoff_e2e_newer_low_version@v1",
          ),
        );
        assert.ok(
          !purposeSeparatedPreview.passport.items.some((item) =>
            item.ref.startsWith("mem:"),
          ),
          "ordinary preview records remain filtered by the declared preview purpose",
        );

        const fullActiveReceipt = (await ownerClient.ownerReceipts()).find(
          (receipt) => receipt.id === activePreviewOne.receipt.id,
        );
        assert.ok(
          fullActiveReceipt !== undefined,
          "the preview receipt is available to the owner audit API",
        );
        assert.eq(fullActiveReceipt!.operation, "preview");
        assert.eq(fullActiveReceipt!.declaredPurpose, "review");
        assert.eq(
          fullActiveReceipt!.projectId,
          PROJECT_ID,
          "the selected default project is recorded truthfully",
        );
        assert.eq(fullActiveReceipt!.queryHash, sha256(DEFAULT_PROJECT_TEXT));
        assert.eq(
          fullActiveReceipt!.payloadHash,
          activePreviewOne.passport.payloadHash,
        );

        for (let index = 0; index < gateClients.length; index++) {
          const hidden = await gateClients[index]!.contextPreview({
            purpose: "review",
            includeActiveHandoff: true,
          });
          const omitted = await gateClients[index]!.contextPreview({
            purpose: "review",
            includeActiveHandoff: false,
          });
          assert.eq(
            hidden.passport,
            omitted.passport,
            "unauthorized empty-reference capsules cannot influence preview output",
          );
        }

        const ownerPreviewWithoutProject = await ownerClient.contextPreview({
          purpose: "review",
          includeActiveHandoff: true,
        });
        const ownerPreviewWithoutHandoff = await ownerClient.contextPreview({
          purpose: "review",
          includeActiveHandoff: false,
        });
        assert.eq(
          ownerPreviewWithoutProject.passport,
          ownerPreviewWithoutHandoff.passport,
          "owner preview requires an explicit project before selecting a capsule",
        );
        const ownerProjectPreview = await ownerClient.contextPreview({
          purpose: "review",
          projectId: PROJECT_ID,
          includeActiveHandoff: true,
        });
        assert.ok(
          ownerProjectPreview.passport.items.some(
            (item) => item.ref === "handoff:handoff_e2e_wrong_target@v99",
          ),
          "owner project preview bypasses target policy but preserves latest ordering",
        );

        const beforeProposal = await ownerClient.ownerStatus();
        const proposal = await alphaClient.proposeMemory({
          canonicalText: PROPOSAL_TEXT,
          rationale: "prove proposal-only behavior end to end",
        });
        const afterProposal = await ownerClient.ownerStatus();
        assert.eq(proposal.kind, "propose");
        assert.eq(proposal.proposal.status, "pending");
        assert.eq(
          afterProposal.counts.records,
          beforeProposal.counts.records,
          "a proposal does not change approved records",
        );
        assert.eq(
          afterProposal.counts.proposals,
          beforeProposal.counts.proposals + 1,
        );
        const proposalSearch = await alphaClient.search({
          query: PROPOSAL_TEXT,
          purpose: "review",
          projectId: PROJECT_ID,
        });
        assert.ok(
          !JSON.stringify(proposalSearch).includes(PROPOSAL_TEXT),
          "pending proposal text is not searchable memory",
        );

        const delivered = await alphaClient.readHandoff({
          handoffId: authorizedId,
        });
        assert.eq(delivered.kind, "read_handoff");
        assert.ok(delivered.handoff !== undefined);
        assert.eq(delivered.handoff?.id, authorizedId);
        assert.eq(delivered.handoff?.targetAssistantId, ALPHA_ID);
        assert.eq(
          delivered.passport.items.length,
          1,
          "assistant maxItems clamps referenced records before composition",
        );
        assert.ok(
          delivered.passport.estimatedTokens <= 80,
          "the lower capsule/policy token budget is enforced",
        );
        const deliveredId = delivered.receipt.returnedMemoryIds[0];
        assert.ok(
          deliveredId === visible.id || deliveredId === otherVisible.id,
        );
        assert.eq(delivered.handoff?.memoryIds, [deliveredId]);
        assert.ok(
          delivered.handoff?.decisions.every((decision) =>
            decision.memoryIds.every((id) => id === deliveredId),
          ) ?? false,
        );
        assert.eq(
          delivered.handoff?.contentHash,
          capsuleContentHash(delivered.handoff!),
          "the filtered wire capsule carries a truthful projection hash",
        );
        const deliveredWire = JSON.stringify(delivered);
        assert.ok(!deliveredWire.includes(denied.id));
        assert.ok(!deliveredWire.includes(DENIED_TEXT));
        assert.ok(
          !("queryHash" in delivered.receipt),
          "the hashed explicit selector remains owner-receipt-only",
        );

        const crossProject = await alphaClient.readHandoff({
          handoffId: "handoff_e2e_cross_project",
        });
        assert.eq(
          crossProject.handoff?.projectId,
          CROSS_PROJECT_ID,
          "an explicit ID may select an allowed project other than the default",
        );

        const latest = await alphaClient.readHandoff({ projectId: PROJECT_ID });
        assert.eq(
          latest.handoff?.id,
          "handoff_e2e_newer_low_version",
          "updatedAt outranks a higher version on another capsule ID",
        );

        const gateResults = await Promise.all([
          gateClients[0]!.readHandoff({ handoffId: "handoff_e2e_disabled" }),
          gateClients[1]!.readHandoff({
            handoffId: "handoff_e2e_purpose_denied",
          }),
          gateClients[2]!.readHandoff({
            handoffId: "handoff_e2e_project_denied",
          }),
          gateClients[3]!.readHandoff({
            handoffId: "handoff_e2e_policy_boundary",
          }),
        ]);
        for (const result of gateResults) {
          assert.eq(
            result.handoff,
            undefined,
            "capsule authorization applies even when there are no record references",
          );
          assert.eq(result.receipt.returnedMemoryIds, []);
        }
        const gateWire = JSON.stringify(gateResults);
        for (const marker of [
          "E2E_DISABLED_CAPSULE_c5cd61dd",
          "E2E_PURPOSE_DENIED_CAPSULE_6891e8c5",
          "E2E_PROJECT_DENIED_CAPSULE_e0ff9411",
          "E2E_POLICY_BOUNDARY_CAPSULE_6933ff8d",
        ])
          assert.ok(!gateWire.includes(marker));

        const deniedReads = await Promise.all([
          alphaClient.readHandoff({ handoffId: "handoff_e2e_wrong_target" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_draft" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_expired" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_tampered" }),
          alphaClient.readHandoff({
            handoffId: "handoff_e2e_boundary_expired",
          }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_oversized_raw" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_invalid_utf8" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_symlink" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_nonregular" }),
          alphaClient.readHandoff({
            handoffId: "handoff_e2e_filename_embedded",
          }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_duplicate" }),
          alphaClient.readHandoff({ handoffId: "handoff_e2e_missing" }),
        ]);
        const baseline = withoutVolatileReceipt(deniedReads[0]!);
        for (const result of deniedReads) {
          assert.eq(
            withoutVolatileReceipt(result),
            baseline,
            "wrong-target, draft, expired, tampered, and missing are noninterfering",
          );
          assert.eq(result.handoff, undefined);
          assert.eq(result.receipt.returnedMemoryIds, []);
        }
        const deniedWire = JSON.stringify(deniedReads);
        for (const forbidden of [
          "handoff_e2e_wrong_target",
          "handoff_e2e_draft",
          "handoff_e2e_expired",
          "handoff_e2e_tampered",
          "handoff_e2e_boundary_expired",
          "handoff_e2e_oversized_raw",
          "handoff_e2e_invalid_utf8",
          "handoff_e2e_symlink",
          "handoff_e2e_nonregular",
          "handoff_e2e_filename_embedded",
          "handoff_e2e_duplicate",
          "handoff_e2e_missing",
          "E2E_WRONG_TARGET_MARKER_9e877d0c",
          "E2E_DRAFT_MARKER_b6e5e7ad",
          "E2E_EXPIRED_MARKER_e1b9b889",
          "E2E_TAMPERED_MARKER_81056c1c",
          "E2E_TAMPERED_CONTENT_347e6ff5",
          "E2E_BOUNDARY_EXPIRED_72e82e4a",
          "E2E_OVERSIZED_RAW_6129e17c",
          "E2E_INVALID_UTF8_",
          "E2E_SYMLINK_HANDOFF_1ea7d8ea",
          "E2E_FILENAME_MISMATCH_fd3e6a11",
          "E2E_DUPLICATE_ID_d9cb8895",
          denied.id,
          DENIED_TEXT,
        ])
          assert.ok(
            !deniedWire.includes(forbidden),
            "failed handoff leaks no evidence",
          );

        const receipts = await ownerClient.ownerReceipts();
        const successfulReceipt = receipts.find(
          (receipt) =>
            receipt.assistantId === ALPHA_ID &&
            receipt.operation === "read_handoff" &&
            receipt.returnedMemoryIds.includes(deliveredId!),
        );
        assert.ok(
          successfulReceipt !== undefined,
          "handoff access receipt is durable",
        );
        assert.ok(
          successfulReceipt!.redactedMemoryIds.includes(denied.id),
          "owner-only receipt retains the denied reference id",
        );
        assert.ok(
          successfulReceipt!.redactedMemoryIds.includes(missingReferenceId),
          "owner-only receipt retains a missing attempted reference",
        );
        assert.eq(successfulReceipt!.omittedReasonCounts.sensitivity_denied, 1);
        assert.eq(
          successfulReceipt!.omittedReasonCounts.handoff_reference_unavailable,
          1,
        );
        assert.eq(
          successfulReceipt!.queryHash,
          sha256(authorizedId),
          "the attempted explicit selector is owner-auditable only as a hash",
        );

        const ownerProjection = await ownerClient.readHandoff({
          handoffId: authorizedId,
        });
        assert.ok(ownerProjection.handoff !== undefined);
        assert.eq(
          ownerProjection.handoff?.contentHash,
          capsuleContentHash(ownerProjection.handoff!),
        );
        assert.eq(
          ownerProjection.handoff?.memoryIds,
          ownerProjection.receipt.returnedMemoryIds,
          "owner reads retain the truthful budgeted projection contract",
        );
        assert.ok(
          new Set(ownerProjection.handoff?.memoryIds).size ===
            ownerProjection.handoff?.memoryIds.length,
        );
        const ownerTargetBypass = await ownerClient.readHandoff({
          handoffId: "handoff_e2e_wrong_target",
        });
        assert.eq(
          ownerTargetBypass.handoff?.id,
          "handoff_e2e_wrong_target",
          "the owner bypasses the target gate for a valid deliverable capsule",
        );
        assert.eq(
          ownerTargetBypass.handoff?.contentHash,
          capsuleContentHash(ownerTargetBypass.handoff!),
        );
        const ownerDraft = await ownerClient.readHandoff({
          handoffId: "handoff_e2e_draft",
        });
        assert.eq(
          ownerDraft.handoff,
          undefined,
          "owner bypass does not bypass capsule status or expiry",
        );

        for (const invalidPath of invalidActivePaths)
          assert.ok(
            existsSync(invalidPath),
            "rejected handoff entries are left untouched when safe openat-style " +
              "quarantine primitives are unavailable",
          );
        assert.eq(
          readFileSync(symlinkTarget, "utf8"),
          symlinkTargetText,
          "rejecting a symlink never follows or changes its target",
        );
        assert.eq(
          readdirSync(vaultPaths(root).quarantine),
          quarantineNamesBefore,
          "rejection creates no pathname-racy quarantine residue",
        );

        let assistantReceiptFailure: unknown;
        try {
          await alphaClient.ownerReceipts();
        } catch (error) {
          assistantReceiptFailure = error;
        }
        assert.ok(assistantReceiptFailure instanceof MemoriClientError);
        assert.eq(
          (assistantReceiptFailure as MemoriClientError).code,
          "http_error",
        );
        const assistantFailureWire = String(assistantReceiptFailure);
        assert.ok(!assistantFailureWire.includes(denied.id));
        assert.ok(!assistantFailureWire.includes(DENIED_TEXT));
        assert.ok(!assistantFailureWire.includes("sensitivity_denied"));

        const releasedPort = daemon.port;
        await daemon.stop();
        await bindReleasedPort(releasedPort);
      } finally {
        await daemon?.stop();
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("backs up through real HTTP, restores into an isolated vault, and requires fresh credentials", async () => {
      const base = realpathSync(
        mkdtempSync(join(tmpdir(), "memori-daemon-backup-e2e-")),
      );
      const sourceRoot = join(base, "source vault");
      const restoreParent = join(base, "restore parent");
      const destinationName = "restored e2e vault";
      const restoredRoot = join(restoreParent, destinationName);
      let sourceDaemon: DaemonServer | undefined;
      let restoredDaemon: DaemonServer | undefined;
      try {
        mkdirSync(restoreParent, { mode: 0o700 });
        if (process.platform !== "win32") chmodSync(restoreParent, 0o700);
        const sourceAuthority = new Authority({
          root: sourceRoot,
          createIfMissing: true,
          now: () => FIXED_NOW,
        });
        sourceAuthority.open();
        const ownerTokenPath = writeTokenFile(
          sourceRoot,
          "owner",
          generateToken(),
        );
        const sourceAssistant = await sourceAuthority.createPolicy({
          assistantId: "asst_e2e_backup_source",
          displayName: "E2E Backup Source",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["review"],
          defaultProjectId: PROJECT_ID,
        });
        const sourceAssistantToken = readFileSync(
          sourceAssistant.tokenPath,
          "utf8",
        );
        await sourceAuthority.createDurableRecord(
          makeMemory({
            vaultId: "vault_local",
            title: "E2E backup restore durable record",
            canonicalText: BACKUP_RESTORE_TEXT,
            scope: { kind: "project", id: PROJECT_ID },
            sharing: {
              defaultDecision: "allow",
              allowedAssistantIds: [],
              deniedAssistantIds: [],
              allowedPurposes: [],
              deniedPurposes: [],
              allowedProjectIds: [PROJECT_ID],
            },
          }),
        );

        sourceDaemon = await createDaemonServer(sourceAuthority, {
          host: "127.0.0.1",
          port: 0,
          restoreParentDirectory: restoreParent,
        });
        const ownerClient = new LoopbackDaemonClient({
          baseUrl: sourceDaemon.url,
          tokenFile: ownerTokenPath,
        });
        const publication = await ownerClient.ownerCreateBackup({
          filename: "e2e backup with spaces.mbak",
        });
        assert.eq(publication.filename, "e2e backup with spaces.mbak");
        assert.ok(publication.byteLength > 0);
        assert.eq(
          await ownerClient.ownerBackupStatus({
            filename: "e2e backup with spaces.mbak",
          }),
          { status: "published", publication },
        );
        const preview = await ownerClient.ownerPreviewIsolatedRestore({
          filename: publication.filename,
          destinationName,
        });
        assert.eq(preview.contentIncluded, false);
        assert.eq(preview.counts.records, 1);
        const committed = await ownerClient.ownerCommitIsolatedRestore({
          filename: publication.filename,
          destinationName,
          planHash: preview.planHash,
          backupHash: preview.backupHash,
          destinationHash: preview.destinationHash,
          plaintextReviewApproved: true,
        });
        assert.eq(committed.status, "committed");
        if (committed.status === "committed")
          assert.eq(committed.result.recordCount, 1);
        const restoredStatus = await ownerClient.ownerIsolatedRestoreStatus({
          destinationName,
          planHash: preview.planHash,
          backupHash: preview.backupHash,
        });
        assert.eq(restoredStatus, committed);

        await sourceDaemon.stop();
        sourceDaemon = undefined;
        assert.ok(existsSync(restoredRoot), "restore created the destination");
        assert.ok(
          !existsSync(join(restoredRoot, "tokens", "owner")),
          "backup restore does not publish source credentials",
        );

        const restoredAuthority = new Authority({
          root: restoredRoot,
          createIfMissing: false,
          now: () => FIXED_NOW,
        });
        restoredAuthority.open();
        const restoredOwnerTokenPath = writeTokenFile(
          restoredRoot,
          "owner",
          generateToken(),
        );
        const restoredAssistant = await restoredAuthority.createPolicy({
          assistantId: "asst_e2e_backup_restored",
          displayName: "E2E Backup Restored",
          sensitivityCeiling: "normal",
          allowedScopes: [{ kind: "project", id: PROJECT_ID }],
          allowedPurposes: ["review"],
          defaultProjectId: PROJECT_ID,
        });
        restoredDaemon = await createDaemonServer(restoredAuthority, {
          host: "127.0.0.1",
          port: 0,
        });
        const staleOwnerClient = new LoopbackDaemonClient({
          baseUrl: restoredDaemon.url,
          testOnlyToken: readFileSync(ownerTokenPath, "utf8"),
        });
        const staleAssistantClient = new LoopbackDaemonClient({
          baseUrl: restoredDaemon.url,
          testOnlyToken: sourceAssistantToken,
        });
        for (const staleClient of [staleOwnerClient, staleAssistantClient]) {
          let failure: unknown;
          try {
            await staleClient.search({
              query: BACKUP_RESTORE_TEXT,
              purpose: "review",
              projectId: PROJECT_ID,
            });
          } catch (error) {
            failure = error;
          }
          assert.ok(failure instanceof MemoriClientError);
          assert.eq((failure as MemoriClientError).code, "http_error");
          const wire = String(failure);
          assert.ok(!wire.includes(BACKUP_RESTORE_TEXT));
          assert.ok(!wire.includes(sourceAssistantToken));
        }

        const freshOwnerClient = new LoopbackDaemonClient({
          baseUrl: restoredDaemon.url,
          tokenFile: restoredOwnerTokenPath,
        });
        assert.eq((await freshOwnerClient.ownerStatus()).counts.records, 1);
        const freshAssistantClient = new LoopbackDaemonClient({
          baseUrl: restoredDaemon.url,
          tokenFile: restoredAssistant.tokenPath,
        });
        const restoredSearch = await freshAssistantClient.search({
          query: BACKUP_RESTORE_TEXT,
          purpose: "review",
          projectId: PROJECT_ID,
        });
        assert.ok(
          JSON.stringify(restoredSearch).includes(BACKUP_RESTORE_TEXT),
          "a fresh assistant can read the restored durable memory",
        );
      } finally {
        await restoredDaemon?.stop();
        await sourceDaemon?.stop();
        rmSync(base, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);

describe(
  "inode-anchored persisted handoff loading",
  () => {
    it("rejects a worker whose cwd resolved through a swapped vault ancestor", () => {
      const base = mkdtempSync(join(tmpdir(), "memori-handoff-cwd-race-"));
      const root = join(base, "vault");
      const alternate = join(base, "alternate");
      const held = join(base, "held");
      const mutableChildProcess = createRequire(import.meta.url)(
        "node:child_process",
      ) as {
        spawnSync: typeof spawnSync;
      };
      const originalSpawn = mutableChildProcess.spawnSync;
      let swapped = false;
      let restored = false;
      try {
        new Authority({
          root,
          createIfMissing: true,
          now: () => FIXED_NOW,
        }).open();
        new Authority({
          root: alternate,
          createIfMissing: true,
          now: () => FIXED_NOW,
        }).open();
        const original = persistedCapsule({
          id: "handoff_inode_bound",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_INODE_ORIGINAL_5f4e112d",
        });
        const attacker = persistedCapsule({
          id: "handoff_inode_bound",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_INODE_ALTERNATE_38fcd079",
        });
        writeFileSync(
          join(vaultPaths(root).handoffs, `${original.id}.json`),
          JSON.stringify(original),
          "utf8",
        );
        writeFileSync(
          join(vaultPaths(alternate).handoffs, `${attacker.id}.json`),
          JSON.stringify(attacker),
          "utf8",
        );
        assert.eq(
          loadHandoffCapsules(root).map((capsule) => capsule.title),
          [original.title],
          "the canonical inode delivers before the adversarial swap",
        );
        assert.eq(
          loadHandoffCapsules(alternate).map((capsule) => capsule.title),
          [attacker.title],
          "the alternate fixture is independently valid",
        );

        mutableChildProcess.spawnSync = ((
          ...args: Parameters<typeof spawnSync>
        ): ReturnType<typeof spawnSync> => {
          const workerArgs = args[1];
          if (
            !swapped &&
            Array.isArray(workerArgs) &&
            workerArgs.some((arg) =>
              String(arg).includes("handoff-loader-worker"),
            )
          ) {
            swapped = true;
            renameSync(root, held);
            renameSync(alternate, root);
            try {
              return originalSpawn(...args);
            } finally {
              renameSync(root, alternate);
              renameSync(held, root);
              restored = true;
            }
          }
          return originalSpawn(...args);
        }) as typeof spawnSync;
        syncBuiltinESMExports();

        const raced = loadHandoffCapsules(root);
        assert.ok(
          swapped && restored,
          "the ancestor swap and restoration both occurred",
        );
        assert.eq(
          raced,
          [],
          "a cwd inode mismatch rejects the entire worker result",
        );
        assert.ok(
          !JSON.stringify(raced).includes("E2E_INODE_ALTERNATE_38fcd079"),
        );
        assert.eq(
          loadHandoffCapsules(root).map((capsule) => capsule.title),
          [original.title],
          "the restored canonical directory remains usable",
        );
      } finally {
        mutableChildProcess.spawnSync = originalSpawn;
        syncBuiltinESMExports();
        if (swapped && !restored) {
          try {
            renameSync(root, alternate);
          } catch {
            /* already restored */
          }
          try {
            renameSync(held, root);
          } catch {
            /* already restored */
          }
        }
        rmSync(base, { recursive: true, force: true });
      }
    });

    it("fails closed before collecting or sorting a directory beyond its entry cap", () => {
      const base = mkdtempSync(join(tmpdir(), "memori-handoff-entry-cap-"));
      const root = join(base, "vault");
      try {
        new Authority({
          root,
          createIfMissing: true,
          now: () => FIXED_NOW,
        }).open();
        const canonical = persistedCapsule({
          id: "handoff_entry_cap_canonical",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_ENTRY_CAP_CANONICAL_8c2fe1ca",
        });
        writeFileSync(
          join(vaultPaths(root).handoffs, `${canonical.id}.json`),
          JSON.stringify(canonical),
          "utf8",
        );
        for (let index = 1; index < 1200; index += 1) {
          writeFileSync(
            join(
              vaultPaths(root).handoffs,
              `handoff_flood_${String(index).padStart(4, "0")}.json`,
            ),
            "{}",
            "utf8",
          );
        }
        assert.eq(readdirSync(vaultPaths(root).handoffs).length, 1200);
        assert.ok(1200 > MAX_HANDOFF_DIRECTORY_ENTRIES);
        const loaded = loadHandoffCapsules(root);
        assert.eq(
          loaded,
          [],
          "an over-cap directory cannot deliver even a valid capsule",
        );
        assert.ok(
          !JSON.stringify(loaded).includes("E2E_ENTRY_CAP_CANONICAL_8c2fe1ca"),
        );
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    });

    it("charges invalid raw files before decoding and fails the aggregate set closed", () => {
      const base = mkdtempSync(join(tmpdir(), "memori-handoff-raw-cap-"));
      const root = join(base, "vault");
      try {
        new Authority({
          root,
          createIfMissing: true,
          now: () => FIXED_NOW,
        }).open();
        const canonical = persistedCapsule({
          id: "handoff_raw_cap_canonical",
          targetAssistantId: ALPHA_ID,
          marker: "E2E_RAW_CAP_CANONICAL_568b3b10",
        });
        writeFileSync(
          join(vaultPaths(root).handoffs, `${canonical.id}.json`),
          JSON.stringify(canonical),
          "utf8",
        );
        const invalidUtf8 = Buffer.alloc(MAX_HANDOFF_CAPSULE_BYTES, 0xff);
        for (let index = 0; index < 33; index += 1) {
          writeFileSync(
            join(
              vaultPaths(root).handoffs,
              `handoff_invalid_utf8_${String(index).padStart(2, "0")}.json`,
            ),
            invalidUtf8,
          );
        }
        assert.eq(readdirSync(vaultPaths(root).handoffs).length, 34);
        const loaded = loadHandoffCapsules(root);
        assert.eq(
          loaded,
          [],
          "33 invalid 256 KiB reads exceed the aggregate cap before decode loss",
        );
        assert.ok(
          !JSON.stringify(loaded).includes("E2E_RAW_CAP_CANONICAL_568b3b10"),
        );
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    });

    it("rejects injected duplicate and reversed worker protocol capsules", () => {
      const base = mkdtempSync(
        join(tmpdir(), "memori-handoff-protocol-order-"),
      );
      const root = join(base, "vault");
      const mutableChildProcess = createRequire(import.meta.url)(
        "node:child_process",
      ) as {
        spawnSync: typeof spawnSync;
      };
      const originalSpawn = mutableChildProcess.spawnSync;
      let mode: "duplicate" | "reverse" | undefined;
      let injections = 0;
      try {
        new Authority({
          root,
          createIfMissing: true,
          now: () => FIXED_NOW,
        }).open();
        for (const [id, marker] of [
          ["handoff_protocol_alpha", "E2E_PROTOCOL_ALPHA_c94372ae"],
          ["handoff_protocol_beta", "E2E_PROTOCOL_BETA_184a8b4d"],
        ] as const) {
          const capsule = persistedCapsule({
            id,
            targetAssistantId: ALPHA_ID,
            marker,
          });
          writeFileSync(
            join(vaultPaths(root).handoffs, `${id}.json`),
            JSON.stringify(capsule),
            "utf8",
          );
        }
        assert.eq(
          loadHandoffCapsules(root).map((capsule) => capsule.id),
          ["handoff_protocol_alpha", "handoff_protocol_beta"],
        );

        mutableChildProcess.spawnSync = ((
          ...args: Parameters<typeof spawnSync>
        ): ReturnType<typeof spawnSync> => {
          const result = originalSpawn(...args);
          const workerArgs = args[1];
          if (
            mode === undefined ||
            !Array.isArray(workerArgs) ||
            !workerArgs.some((arg) =>
              String(arg).includes("handoff-loader-worker"),
            ) ||
            !Buffer.isBuffer(result.stdout)
          )
            return result;
          const protocol = JSON.parse(result.stdout.toString("utf8")) as {
            capsules?: unknown[];
          };
          if (
            !Array.isArray(protocol.capsules) ||
            protocol.capsules.length !== 2
          )
            throw new Error("worker protocol fixture was not canonical");
          protocol.capsules =
            mode === "duplicate"
              ? [
                  protocol.capsules[0],
                  protocol.capsules[0],
                  protocol.capsules[1],
                ]
              : [...protocol.capsules].reverse();
          injections += 1;
          return {
            ...result,
            stdout: Buffer.from(JSON.stringify(protocol), "utf8"),
          } as ReturnType<typeof spawnSync>;
        }) as typeof spawnSync;
        syncBuiltinESMExports();

        mode = "duplicate";
        assert.eq(
          loadHandoffCapsules(root),
          [],
          "duplicate protocol IDs fail the complete result closed",
        );
        mode = "reverse";
        assert.eq(
          loadHandoffCapsules(root),
          [],
          "non-canonical protocol order fails the complete result closed",
        );
        assert.eq(
          injections,
          2,
          "both protocol mutations reached parent validation",
        );
      } finally {
        mutableChildProcess.spawnSync = originalSpawn;
        syncBuiltinESMExports();
        rmSync(base, { recursive: true, force: true });
      }
    });

    it("writes the fixed worker protocol completely or exits fail-closed", () => {
      const success: HandoffLoaderSuccess = {
        version: HANDOFF_LOADER_PROTOCOL_VERSION,
        ok: true,
        cwd: { dev: "1", ino: "2" },
        capsules: [],
      };
      const partialChunks: Buffer[] = [];
      const partialWriter: WorkerWriter = (
        _descriptor,
        buffer,
        offset,
        length,
      ) => {
        const written = Math.min(3, length);
        partialChunks.push(
          Buffer.from(buffer.subarray(offset, offset + written)),
        );
        return written;
      };
      assert.eq(
        runWorker(() => success, partialWriter),
        0,
      );
      assert.eq(
        Buffer.concat(partialChunks).toString("utf8"),
        JSON.stringify(success),
        "partial writes are completed without truncating the success protocol",
      );

      const failureChunks: Buffer[] = [];
      const failureWriter: WorkerWriter = (
        _descriptor,
        buffer,
        offset,
        length,
      ) => {
        const written = Math.min(2, length);
        failureChunks.push(
          Buffer.from(buffer.subarray(offset, offset + written)),
        );
        return written;
      };
      assert.eq(
        runWorker(() => {
          throw new Error("not serialized");
        }, failureWriter),
        0,
      );
      assert.eq(
        Buffer.concat(failureChunks).toString("utf8"),
        JSON.stringify({
          version: HANDOFF_LOADER_PROTOCOL_VERSION,
          ok: false,
        }),
        "loader failures emit only the complete fixed failure protocol",
      );

      assert.eq(
        runWorker(
          () => success,
          () => 0,
        ),
        1,
        "a zero-byte write terminates with a nonzero exit code",
      );
      assert.eq(
        runWorker(
          () => success,
          () => {
            throw new Error("not serialized");
          },
        ),
        1,
        "a thrown write terminates with a nonzero exit code",
      );
    });
  },
  ["integration", "security"],
);
