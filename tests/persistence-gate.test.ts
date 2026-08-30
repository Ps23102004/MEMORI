import { describe, it, assert } from "@memori/testkit";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

import {
  contentHashOf,
  MAX_ASSISTANT_POLICY_BYTES,
  MAX_MEMORY_RECORD_BYTES,
  validateAssistantPolicy,
  validateMemoryRecord,
  type AssistantPolicyV1,
  type MemoryRecordV1,
} from "@memori/schema";
import {
  Authority,
  generateToken,
  tokensDir,
  writeTokenFile,
} from "@memori/daemon";
import { rebuildIndex, recordBody, vaultPaths } from "@memori/vault";
import { makeMemory, makePolicy } from "./helpers.ts";

const VAULT_ID = "vault_local";

function relatedIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `mem_${String(index).padStart(4, "0")}_${"x".repeat(118)}`,
  );
}

function escapedPolicyPurposes(controlCount: number): string[] {
  return Array.from(
    { length: 256 },
    (_, index) =>
      `purpose_${String(index).padStart(3, "0")}_${"\u0001".repeat(controlCount)}`,
  );
}

function withRelated(record: MemoryRecordV1, count: number): MemoryRecordV1 {
  const candidate: MemoryRecordV1 = {
    ...record,
    relations: { ...record.relations, related: relatedIds(count) },
  };
  candidate.contentHash = contentHashOf(candidate);
  return candidate;
}

function writeRecord(root: string, filename: string, record: unknown): void {
  const dirs = vaultPaths(root);
  fs.mkdirSync(dirs.memories, { recursive: true });
  fs.writeFileSync(
    path.join(dirs.memories, filename),
    JSON.stringify(record, null, 2),
    "utf8",
  );
}

function corruptedHashRecord(id: string, marker: string): MemoryRecordV1 {
  const record = makeMemory({
    vaultId: VAULT_ID,
    title: marker,
    canonicalText: marker,
  });
  record.canonicalText = `${marker} tampered`;
  return record;
}

describe(
  "canonical persistence gate",
  () => {
    it("quarantines invalid records and fails a malformed persisted policy closed", async () => {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-persistence-"),
      );
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const valid = makeMemory({
          vaultId: VAULT_ID,
          title: "valid persistence record",
          canonicalText: "VALID_PERSISTENCE_MARKER",
          sharing: {
            defaultDecision: "allow",
            allowedAssistantIds: [],
            deniedAssistantIds: [],
            allowedPurposes: [],
            deniedPurposes: [],
            allowedProjectIds: [],
          },
        });
        valid.contentHash = "0".repeat(64);
        const created = await authority.createDurableRecord(valid);
        assert.ok(created.contentHash !== "0".repeat(64));
        assert.eq(created.contentHash, contentHashOf(valid));

        const wrongHash = corruptedHashRecord(
          "mem_wrong_hash",
          "WRONG_HASH_MARKER",
        );
        const wrongVault = makeMemory({
          vaultId: "vault_other",
          title: "WRONG_VAULT_MARKER",
          canonicalText: "WRONG_VAULT_MARKER",
        });
        const wrongFilename = makeMemory({
          vaultId: VAULT_ID,
          title: "WRONG_FILENAME_MARKER",
          canonicalText: "WRONG_FILENAME_MARKER",
        });
        writeRecord(root, `${wrongHash.id}.md`, wrongHash);
        writeRecord(root, `${wrongVault.id}.md`, wrongVault);
        writeRecord(root, "mem_alias.md", wrongFilename);

        const assistantId = "assistant_corrupt_policy";
        const corruptToken = generateToken();
        writeTokenFile(root, assistantId, corruptToken);
        const corruptPolicy = {
          ...makePolicy({ assistantId }),
          sensitivityCeiling: "unknown_sensitivity",
        } as unknown as AssistantPolicyV1;
        const policyPath = path.join(
          vaultPaths(root).assistants,
          `${assistantId}.policy.json`,
        );
        fs.mkdirSync(path.dirname(policyPath), { recursive: true });
        fs.writeFileSync(policyPath, JSON.stringify(corruptPolicy), "utf8");

        const aliasedAssistantId = "assistant_policy_alias";
        const aliasedToken = generateToken();
        writeTokenFile(root, aliasedAssistantId, aliasedToken);
        const filenameMismatchedPolicy = makePolicy({
          assistantId: "assistant_policy_bound",
        });
        fs.writeFileSync(
          path.join(
            vaultPaths(root).assistants,
            `${aliasedAssistantId}.policy.json`,
          ),
          JSON.stringify(filenameMismatchedPolicy),
          "utf8",
        );

        const ownerResult = await authority.search(
          { role: "owner" },
          { query: "PERSISTENCE", purpose: "review" },
        );
        const serialized = JSON.stringify(ownerResult);
        assert.ok(serialized.includes(valid.id));
        for (const marker of [
          "WRONG_HASH_MARKER",
          "WRONG_VAULT_MARKER",
          "WRONG_FILENAME_MARKER",
        ])
          assert.ok(
            !serialized.includes(marker),
            "invalid record content is absent",
          );
        const events = fs.readFileSync(
          path.join(vaultPaths(root).audit, "events.jsonl"),
          "utf8",
        );
        for (const marker of [
          "WRONG_HASH_MARKER",
          "WRONG_VAULT_MARKER",
          "WRONG_FILENAME_MARKER",
        ])
          assert.ok(
            !events.includes(marker),
            "quarantine audit metadata never includes record content",
          );

        const memories = fs.readdirSync(vaultPaths(root).memories);
        assert.eq(memories, [`${valid.id}.md`]);
        const quarantined = fs.readdirSync(vaultPaths(root).quarantine);
        for (const basename of [
          `${wrongHash.id}.md`,
          `${wrongVault.id}.md`,
          "mem_alias.md",
        ])
          assert.ok(
            quarantined.some((name) => name.endsWith(`-${basename}`)),
            "invalid record is quarantined by basename only",
          );

        const table = await authority.loadCredentials();
        assert.eq(table.resolve(corruptToken), null);
        assert.eq(table.resolve(aliasedToken), null);
        const assistantResult = await authority.search(
          {
            role: "assistant",
            assistantId,
            policy: corruptPolicy,
          },
          { query: "VALID", purpose: "review" },
        );
        assert.ok(!JSON.stringify(assistantResult).includes(valid.id));
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rebuilds the projection from filename-, vault-, schema-, and hash-valid records only", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "memori-projection-"));
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const valid = makeMemory({
          vaultId: VAULT_ID,
          title: "projection valid",
        });
        const wrongHash = corruptedHashRecord(
          "mem_projection_hash",
          "PROJECTION_HASH_MARKER",
        );
        const wrongVault = makeMemory({
          vaultId: "vault_other",
          title: "projection wrong vault",
        });
        const wrongFilename = makeMemory({
          vaultId: VAULT_ID,
          title: "projection wrong filename",
        });
        const unknownField = {
          ...makeMemory({
            vaultId: VAULT_ID,
            title: "projection unknown field",
          }),
          ownerOverride: true,
        };
        unknownField.contentHash = contentHashOf(
          unknownField as unknown as MemoryRecordV1,
        );

        writeRecord(root, `${valid.id}.md`, valid);
        writeRecord(root, `${wrongHash.id}.md`, wrongHash);
        writeRecord(root, `${wrongVault.id}.md`, wrongVault);
        writeRecord(root, "mem_projection_alias.md", wrongFilename);
        writeRecord(root, `${unknownField.id}.md`, unknownField);

        const manifest = fs.readFileSync(
          path.join(root, "manifest.json"),
          "utf8",
        );
        const entries = rebuildIndex(root, []);
        assert.eq(
          entries.map((entry) => entry.id),
          [valid.id],
        );
        assert.ok(
          !JSON.stringify(entries).includes("PROJECTION_HASH_MARKER"),
          "invalid record text is never indexed",
        );

        fs.unlinkSync(path.join(root, "manifest.json"));
        assert.eq(
          rebuildIndex(root, []),
          [],
          "projection fails closed without a trusted vault identity",
        );
        fs.writeFileSync(
          path.join(root, "manifest.json"),
          JSON.stringify({ ...JSON.parse(manifest), vaultId: "../foreign" }),
          "utf8",
        );
        assert.eq(
          rebuildIndex(root, []),
          [],
          "projection fails closed on a malformed manifest",
        );

        fs.unlinkSync(path.join(root, "manifest.json"));
        const manifestTarget = path.join(root, "manifest-target.json");
        fs.writeFileSync(manifestTarget, manifest, "utf8");
        let manifestLinkCreated = true;
        try {
          fs.symlinkSync(manifestTarget, path.join(root, "manifest.json"));
        } catch {
          manifestLinkCreated = false;
        }
        if (manifestLinkCreated)
          assert.eq(
            rebuildIndex(root, []),
            [],
            "projection does not trust a linked manifest",
          );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects oversized writes before mutation and reloads accepted rendered records", async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "memori-size-gate-"));
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const initial = makeMemory({
          vaultId: VAULT_ID,
          canonicalText: "SIZE_GATE_INITIAL_MARKER",
        });
        await authority.createDurableRecord(initial);
        const dirs = vaultPaths(root);
        const target = path.join(dirs.memories, `${initial.id}.md`);
        const before = fs.readFileSync(target, "utf8");
        const historyBefore = fs.readdirSync(dirs.historyMemories);

        const oversized = withRelated(initial, 4050);
        assert.ok(
          Buffer.byteLength(JSON.stringify(oversized), "utf8") >
            MAX_MEMORY_RECORD_BYTES,
        );
        await assert.rejects(async () => {
          await authority.createDurableRecord(oversized);
        });
        assert.eq(fs.readFileSync(target, "utf8"), before);
        assert.eq(fs.readdirSync(dirs.historyMemories), historyBefore);

        const renderOversized = withRelated(initial, 3850);
        assert.ok(
          Buffer.byteLength(JSON.stringify(renderOversized), "utf8") <=
            MAX_MEMORY_RECORD_BYTES,
        );
        validateMemoryRecord(renderOversized);
        await assert.rejects(async () => {
          await authority.createDurableRecord(renderOversized);
        });
        assert.eq(fs.readFileSync(target, "utf8"), before);
        assert.eq(fs.readdirSync(dirs.historyMemories), historyBefore);

        const accepted = withRelated(
          makeMemory({
            vaultId: VAULT_ID,
            canonicalText: "SIZE_GATE_RELOAD_MARKER",
          }),
          3500,
        );
        await authority.createDurableRecord(accepted);
        const acceptedPath = path.join(dirs.memories, `${accepted.id}.md`);
        assert.ok(fs.statSync(acceptedPath).size <= MAX_MEMORY_RECORD_BYTES);

        const reopened = new Authority({ root, createIfMissing: false });
        reopened.open();
        const result = await reopened.search(
          { role: "owner" },
          { query: "SIZE_GATE_RELOAD", purpose: "review" },
        );
        assert.ok(JSON.stringify(result).includes(accepted.id));
        assert.ok(fs.existsSync(acceptedPath));
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("rejects oversized policy forms before mutation and reloads a near-boundary policy", async () => {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-policy-size-gate-"),
      );
      const fixedNow = "2026-08-30T12:00:00.000Z";
      try {
        const authority = new Authority({
          root,
          createIfMissing: true,
          now: () => fixedNow,
        });
        authority.open();
        const dirs = vaultPaths(root);
        const manifestPath = path.join(root, "manifest.json");
        const manifestBefore = fs.readFileSync(manifestPath, "utf8");
        const eventsPath = path.join(dirs.audit, "events.jsonl");
        const tokenDirectory = tokensDir(root);
        const assertUnchanged = (): void => {
          assert.eq(fs.readFileSync(manifestPath, "utf8"), manifestBefore);
          assert.eq(fs.readdirSync(dirs.assistants), []);
          assert.ok(!fs.existsSync(tokenDirectory));
          assert.ok(!fs.existsSync(eventsPath));
          assert.eq(authority.manifest.indexRevision, 0);
        };
        const input = (fill: number, assistantId: string) => ({
          assistantId,
          displayName: "Policy size boundary",
          sensitivityCeiling: "private" as const,
          allowedPurposes: escapedPolicyPurposes(fill),
        });

        await assert.rejects(async () => {
          await authority.createPolicy(input(168, "assistant_policy_168"));
        });
        assertUnchanged();

        const prettyOnly = makePolicy({
          assistantId: "assistant_policy_167",
          displayName: "Policy size boundary",
          allowedPurposes: escapedPolicyPurposes(167),
        });
        assert.ok(
          Buffer.byteLength(JSON.stringify(prettyOnly), "utf8") <=
            MAX_ASSISTANT_POLICY_BYTES,
        );
        assert.ok(
          Buffer.byteLength(JSON.stringify(prettyOnly, null, 2), "utf8") >
            MAX_ASSISTANT_POLICY_BYTES,
        );
        validateAssistantPolicy(prettyOnly);
        await assert.rejects(async () => {
          await authority.createPolicy(input(167, "assistant_policy_167"));
        });
        assertUnchanged();

        const created = await authority.createPolicy(
          input(166, "assistant_policy_166"),
        );
        const policyPath = path.join(
          dirs.assistants,
          "assistant_policy_166.policy.json",
        );
        const persistedBytes = fs.statSync(policyPath).size;
        assert.ok(persistedBytes <= MAX_ASSISTANT_POLICY_BYTES);
        assert.ok(
          persistedBytes > MAX_ASSISTANT_POLICY_BYTES - 4096,
          "accepted fixture remains close to the rendered byte ceiling",
        );

        const reopened = new Authority({ root, createIfMissing: false });
        reopened.open();
        const table = await reopened.loadCredentials();
        const resolved = table.resolve(created.token);
        assert.ok(resolved !== null && resolved.role === "assistant");
        if (resolved !== null && resolved.role === "assistant")
          assert.eq(resolved.assistantId, "assistant_policy_166");
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("quarantines without overwrite and moves a broken link without following it", async () => {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), "memori-quarantine-gate-"),
      );
      const originalNow = Date.now;
      const fixedNow = 1_777_777_777_777;
      try {
        const authority = new Authority({ root, createIfMissing: true });
        authority.open();
        const dirs = vaultPaths(root);
        const basename = "mem_collision.md";
        const priorDestination = path.join(
          dirs.quarantine,
          `${fixedNow}-${basename}`,
        );
        fs.writeFileSync(priorDestination, "prior quarantine", "utf8");
        fs.writeFileSync(path.join(dirs.memories, basename), "{", "utf8");

        const missingTarget = path.join(root, "outside-missing-target");
        const brokenSource = path.join(dirs.memories, "mem_broken_link.md");
        let linkCreated = true;
        try {
          fs.symlinkSync(missingTarget, brokenSource);
        } catch {
          linkCreated = false;
        }

        Date.now = () => fixedNow;
        await authority.search(
          { role: "owner" },
          { query: "quarantine", purpose: "review" },
        );
        Date.now = originalNow;

        assert.eq(
          fs.readFileSync(priorDestination, "utf8"),
          "prior quarantine",
          "existing quarantine content remains unchanged",
        );
        assert.ok(
          fs.existsSync(
            path.join(dirs.quarantine, `${fixedNow}-1-${basename}`),
          ),
          "same-basename quarantine collision creates a new entry",
        );
        if (linkCreated) {
          assert.ok(!fs.existsSync(missingTarget), "link target stays absent");
          assert.ok(
            !fs.lstatSync(brokenSource, { throwIfNoEntry: false }),
            "source symlink is removed",
          );
          const quarantinedLink = path.join(
            dirs.quarantine,
            `${fixedNow}-mem_broken_link.md`,
          );
          assert.ok(
            fs.lstatSync(quarantinedLink).isSymbolicLink(),
            "quarantine keeps the link object",
          );
          assert.eq(
            fs.readlinkSync(quarantinedLink),
            missingTarget,
            "quarantine never follows or rewrites the link target",
          );
        }
      } finally {
        Date.now = originalNow;
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  },
  ["integration", "security"],
);
