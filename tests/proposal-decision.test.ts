import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";

import {
  Authority,
  createDaemonServer,
  generateToken,
  writeTokenFile,
  type DaemonServer,
} from "@memori/daemon";
import {
  validateMemoryRecord,
  verifyMemoryRecordHash,
  type MemoryProposalV1,
  type MemoryRecordV1,
} from "@memori/schema";
import { tombstoneLog, eventLog } from "@memori/audit";
import { vaultPaths } from "@memori/vault";
import { LoopbackDaemonClient, MemoriClientError } from "@memori/api-client";
import {
  openBrowserOwnerSession,
  type BrowserOwnerSession,
  type BrowserOwnerStatus,
} from "@memori/api-client/browser-owner";
import type { Caller } from "../apps/daemon/src/auth.ts";
import type { AssistantPolicyV1 } from "@memori/schema";
import { makeMemory, makePolicy } from "./helpers.ts";

interface Fixture {
  base: string;
  root: string;
  authority: Authority;
  daemon: DaemonServer;
  ownerToken: string;
  assistantToken: string;
  close(): Promise<void>;
}

const LOCAL_ORIGIN = "http://127.0.0.1:3210";

async function fixture(
  options: { allowedOrigins?: string[] } = {},
): Promise<Fixture> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memori-decision-"));
  const root = path.join(base, "vault");
  let daemon: DaemonServer | undefined;
  try {
    const authority = new Authority({ root, createIfMissing: true });
    authority.open();
    const ownerToken = generateToken();
    writeTokenFile(root, "owner", ownerToken);
    const policy = await authority.createPolicy({
      assistantId: "assistant_decision",
      displayName: "Decision test assistant",
      sensitivityCeiling: "private",
      allowedPurposes: ["review"],
    });
    daemon = await createDaemonServer(authority, {
      host: "127.0.0.1",
      port: 0,
      ...(options.allowedOrigins === undefined
        ? {}
        : { allowedOrigins: options.allowedOrigins }),
    });
    return {
      base,
      root,
      authority,
      daemon,
      ownerToken,
      assistantToken: policy.token,
      async close(): Promise<void> {
        try {
          await daemon!.stop();
        } finally {
          fs.rmSync(base, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    if (daemon !== undefined) await daemon.stop().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
    throw error;
  }
}

interface Response {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function request(
  daemon: DaemonServer,
  method: string,
  pathname: string,
  headers: http.OutgoingHttpHeaders = {},
  body?: Buffer | string,
): Promise<Response> {
  const payload =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body)
        : body;
  const outgoing = { ...headers };
  if (payload !== undefined) {
    outgoing["content-type"] ??= "application/json";
    outgoing["content-length"] ??= String(payload.length);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(pathname, daemon.url),
      { method, headers: outgoing, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function jsonBody(response: Response): Record<string, unknown> {
  return JSON.parse(response.body.toString("utf8"));
}

function errorCodeOf(body: Record<string, unknown>): string | undefined {
  const error = body.error;
  if (error === null || typeof error !== "object") return undefined;
  const code = (error as Record<string, unknown>).code;
  return typeof code === "string" ? code : undefined;
}

function assistantCallerPolicy(): AssistantPolicyV1 {
  return makePolicy({ assistantId: "assistant_decision" });
}

async function propose(
  f: Fixture,
  input: Partial<Parameters<Authority["propose"]>[1]> & {
    canonicalText: string;
  },
): Promise<string> {
  const caller: Caller = {
    role: "assistant",
    assistantId: "assistant_decision",
    policy: assistantCallerPolicy(),
  };
  const result = await f.authority.propose(caller, {
    rationale: "decision fixture rationale",
    ...input,
  });
  return result.proposal.id;
}

function readProposal(f: Fixture, proposalId: string): MemoryProposalV1 {
  const file = path.join(vaultPaths(f.root).proposals, `${proposalId}.json`);
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  return parsed as MemoryProposalV1;
}

function readRecord(f: Fixture, memoryId: string): MemoryRecordV1 {
  const file = path.join(vaultPaths(f.root).memories, `${memoryId}.md`);
  const raw = fs.readFileSync(file, "utf8");
  const match = raw.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  const body = match !== null && match[1] !== undefined ? match[1] : raw;
  const parsed: unknown = JSON.parse(body.trim());
  validateMemoryRecord(parsed);
  verifyMemoryRecordHash(parsed);
  return parsed;
}

describe(
  "proposal decision lifecycle: authority transactions",
  () => {
    it("approves a create proposal into a hash-verified propose-only record", async () => {
      const f = await fixture();
      try {
        const target = "Owner prefers plain-text status updates";
        const proposalId = await propose(f, { canonicalText: target });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(decision.replay, false);
        assert.eq(decision.proposalStatus, "approved");
        assert.ok(decision.applied.memoryId !== undefined);
        assert.eq(decision.applied.version, 1);
        const record = readRecord(f, decision.applied.memoryId!);
        assert.eq(record.canonicalText, target);
        assert.eq(record.verification, "assistant_proposed");
        assert.eq(record.sharing.defaultDecision, "deny");
        assert.eq(record.status, "active");
        assert.eq(record.createdBy, "assistant_proposal");
        const persisted = readProposal(f, proposalId);
        assert.eq(persisted.status, "approved");
        assert.ok(persisted.decidedAt !== undefined);
        const events = await eventLog(f.root).readAll();
        assert.ok(
          events.some(
            (row) =>
              row.event === "proposal_decision" &&
              row.proposalId === proposalId,
          ),
        );
      } finally {
        await f.close();
      }
    });

    it("approves an update proposal as a new version with history", async () => {
      const f = await fixture();
      try {
        const base = makeMemory({
          vaultId: "vault_local",
          canonicalText: "Original canonical text that will be replaced now",
        });
        const created = await f.authority.createDurableRecord(base);
        const proposalId = await propose(f, {
          operation: "update",
          targetMemoryId: created.id,
          canonicalText: "Replacement canonical text after owner approval",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(decision.applied.memoryId, created.id);
        assert.eq(decision.applied.version, 2);
        const record = readRecord(f, created.id);
        assert.eq(
          record.canonicalText,
          "Replacement canonical text after owner approval",
        );
        assert.ok(
          fs.existsSync(
            path.join(
              vaultPaths(f.root).historyMemories,
              `${created.id}.v1.json`,
            ),
          ),
        );
      } finally {
        await f.close();
      }
    });

    it("approves a supersede proposal with symmetric supersede links", async () => {
      const f = await fixture();
      try {
        const base = makeMemory({
          vaultId: "vault_local",
          canonicalText: "Old fact that a newer fact should fully replace",
        });
        const created = await f.authority.createDurableRecord(base);
        const proposalId = await propose(f, {
          operation: "supersede",
          targetMemoryId: created.id,
          canonicalText: "Newer fact that replaces the old one completely",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.ok(decision.applied.memoryId !== undefined);
        assert.ok(
          decision.applied.memoryId !== created.id,
          "supersede must create a new record",
        );
        const replacement = readRecord(f, decision.applied.memoryId!);
        assert.eq(recordIds(replacement.relations.supersedes), [created.id]);
        const target = readRecord(f, created.id);
        assert.eq(target.status, "superseded");
        assert.eq(recordIds(target.relations.supersededBy), [
          decision.applied.memoryId!,
        ]);
        assert.eq(
          target.canonicalText,
          "Old fact that a newer fact should fully replace",
        );
      } finally {
        await f.close();
      }
    });

    it("approves an expire proposal by expiring the target only", async () => {
      const f = await fixture();
      try {
        const base = makeMemory({
          vaultId: "vault_local",
          canonicalText: "A temporary commitment that the owner will expire",
        });
        const created = await f.authority.createDurableRecord(base);
        const proposalId = await propose(f, {
          operation: "expire",
          targetMemoryId: created.id,
          canonicalText: "Expiry request for the temporary commitment note",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(decision.applied.memoryId, created.id);
        const target = readRecord(f, created.id);
        assert.eq(target.status, "expired");
        assert.eq(
          target.canonicalText,
          "A temporary commitment that the owner will expire",
        );
        assert.ok(target.validity.lastReviewedAt !== undefined);
      } finally {
        await f.close();
      }
    });

    it("approves a delete_request through the audited deletion service", async () => {
      const f = await fixture();
      try {
        const base = makeMemory({
          vaultId: "vault_local",
          canonicalText: "Sensitive note the owner asked the assistant to drop",
        });
        const created = await f.authority.createDurableRecord(base);
        const proposalId = await propose(f, {
          operation: "delete_request",
          targetMemoryId: created.id,
          canonicalText: "Deletion request for the sensitive note",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(decision.applied.deleted, true);
        assert.eq(decision.applied.memoryId, created.id);
        assert.ok(
          !fs.existsSync(
            path.join(vaultPaths(f.root).memories, `${created.id}.md`),
          ),
        );
        const tombstones = await tombstoneLog(f.root).readAll();
        assert.ok(
          tombstones.some(
            (tombstone) =>
              tombstone.kind === "memory" && tombstone.targetId === created.id,
          ),
        );
      } finally {
        await f.close();
      }
    });

    it("persists the edited candidate for edit-and-approve decisions", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Assistant-drafted text that needs owner correction",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          {
            proposalId,
            decision: "edit_and_approve",
            decisionNote: "tightened wording",
            editedCandidate: {
              canonicalText: "Owner-corrected text that becomes canonical",
              title: "Owner title",
            },
          },
        );
        assert.eq(decision.proposalStatus, "edited_and_approved");
        const record = readRecord(f, decision.applied.memoryId!);
        assert.eq(
          record.canonicalText,
          "Owner-corrected text that becomes canonical",
        );
        assert.eq(record.title, "Owner title");
        const persisted = readProposal(f, proposalId);
        assert.eq(
          persisted.candidate.canonicalText,
          "Owner-corrected text that becomes canonical",
        );
        assert.eq(persisted.decisionNote, "tightened wording");
      } finally {
        await f.close();
      }
    });

    it("rejects a proposal without touching canonical authority", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Rejected proposal text must never become a record",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "reject", decisionNote: "not accurate" },
        );
        assert.eq(decision.proposalStatus, "rejected");
        assert.eq(decision.applied.memoryId, undefined);
        assert.eq(decision.applied.duplicateIds, []);
        assert.eq(fs.readdirSync(vaultPaths(f.root).memories), []);
        const persisted = readProposal(f, proposalId);
        assert.eq(persisted.decisionNote, "not accurate");
      } finally {
        await f.close();
      }
    });

    it("merges duplicates with symmetric duplicate links and capped scope", async () => {
      const f = await fixture();
      try {
        const duplicateText =
          "Duplicate candidate one about the owner merge preference";
        const first = await f.authority.createDurableRecord(
          makeMemory({ vaultId: "vault_local", canonicalText: duplicateText }),
        );
        const proposalId = await propose(f, {
          canonicalText: `${duplicateText} v2`,
        });
        const before = readProposal(f, proposalId);
        assert.eq(recordIds(before.duplicateCandidateIds), [first.id]);
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "merge" },
        );
        assert.eq(decision.proposalStatus, "merged");
        const merged = readRecord(f, decision.applied.memoryId!);
        assert.eq(recordIds(merged.relations.duplicates), [first.id]);
        const duplicate = readRecord(f, first.id);
        assert.eq(recordIds(duplicate.relations.duplicates), [
          decision.applied.memoryId!,
        ]);
        assert.eq(
          duplicate.canonicalText,
          duplicateText,
          "merge links must not rewrite duplicate content",
        );
      } finally {
        await f.close();
      }
    });

    it("refuses merge decisions without eligible duplicates", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "A unique proposal with no duplicate candidates here",
        });
        await rejectsCode(
          () =>
            f.authority.ownerDecideProposal(
              { role: "owner" },
              { proposalId, decision: "merge" },
            ),
          "invalid_request",
        );
        assert.eq(readProposal(f, proposalId).status, "pending");
      } finally {
        await f.close();
      }
    });

    it("replays an identical decision and refuses a conflicting one", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Idempotency probe for repeated identical decisions",
        });
        const first = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(first.replay, false);
        const replay = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.eq(replay.replay, true);
        assert.eq(replay.proposalStatus, "approved");
        assert.eq(replay.applied.memoryId, first.applied.memoryId);
        assert.eq(replay.applied.version, first.applied.version);
        assert.eq(replay.applied.contentHash, first.applied.contentHash);
        await rejectsCode(
          () =>
            f.authority.ownerDecideProposal(
              { role: "owner" },
              { proposalId, decision: "reject" },
            ),
          "proposal_already_decided",
        );
      } finally {
        await f.close();
      }
    });

    it("survives daemon restart with decided statuses persisted", async () => {
      const f = await fixture();
      try {
        const approvedId = await propose(f, {
          canonicalText: "Restart persistence probe for approved decisions",
        });
        await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId: approvedId, decision: "approve" },
        );
        const rejectedId = await propose(f, {
          canonicalText: "Restart persistence probe for rejected decisions",
        });
        await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId: rejectedId, decision: "reject" },
        );
        await f.daemon.stop();
        const reopened = new Authority({ root: f.root });
        reopened.open();
        try {
          const list = await reopened.ownerProposalList({ role: "owner" });
          const statuses = new Map(
            list.proposals.map((summary) => [summary.id, summary.status]),
          );
          assert.eq(statuses.get(approvedId), "approved");
          assert.eq(statuses.get(rejectedId), "rejected");
        } finally {
          void reopened;
        }
      } finally {
        await f.close();
      }
    });

    it("makes approved create proposals assistant-searchable through the index", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText:
            "Quokka habitat preference notes for the rotational sanctuary",
        });
        const decision = await f.authority.ownerDecideProposal(
          { role: "owner" },
          { proposalId, decision: "approve" },
        );
        assert.ok(decision.applied.memoryId !== undefined);
        const searched = await f.authority.search(
          { role: "owner" },
          { query: "quokka habitat sanctuary", purpose: "review" },
        );
        assert.ok(
          searched.passport.items.some((item) =>
            item.ref.startsWith(`mem:${decision.applied.memoryId}@v`),
          ),
          "approved proposal content must be retrievable after the decision",
        );
      } finally {
        await f.close();
      }
    });

    it("refuses assistant callers before proposal existence is probed", async () => {
      const f = await fixture();
      try {
        await rejectsCode(
          () =>
            f.authority.ownerDecideProposal(
              {
                role: "assistant",
                assistantId: "assistant_decision",
                policy: assistantCallerPolicy(),
              },
              { proposalId: "prop_missing", decision: "approve" },
            ),
          "owner_required",
        );
      } finally {
        await f.close();
      }
    });
  },
  ["integration"],
);

describe(
  "proposal decision lifecycle: owner HTTP route and CSRF",
  () => {
    it("decides through the exact owner route and returns the bounded contract", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "HTTP decision route probe with owner credentials",
        });
        const response = await request(
          f.daemon,
          "POST",
          `/v1/owner/proposals/${proposalId}/decision`,
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(response.status, 200);
        const body = jsonBody(response);
        assert.eq(body.kind, "owner_proposal_decision");
        assert.eq(body.schema, "memori-owner-proposal-decision/1");
        assert.eq(body.proposalId, proposalId);
        assert.eq(body.proposalStatus, "approved");
        assert.eq(body.replay, false);
        assert.ok(
          typeof body.applied === "object" &&
            body.applied !== null &&
            Array.isArray(
              (body.applied as Record<string, unknown>).duplicateIds,
            ),
        );
      } finally {
        await f.close();
      }
    });

    it("requires owner authority before existence and body parsing", async () => {
      const f = await fixture();
      try {
        const assistant = await request(
          f.daemon,
          "POST",
          "/v1/owner/proposals/prop_missing/decision",
          { authorization: `Bearer ${f.assistantToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(assistant.status, 403);
        assert.eq(errorCodeOf(jsonBody(assistant)), "owner_required");
        const anonymous = await request(
          f.daemon,
          "POST",
          "/v1/owner/proposals/prop_missing/decision",
          {},
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(anonymous.status, 401);
      } finally {
        await f.close();
      }
    });

    it("rejects malformed decision bodies with exact field enforcement", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Malformed body probe for decision validation rules",
        });
        const cases: Array<[string, number | string]> = [
          [JSON.stringify({}), 400],
          [JSON.stringify({ decision: "unknown_kind" }), 400],
          [
            JSON.stringify({
              decision: "approve",
              editedCandidate: { canonicalText: "x" },
            }),
            400,
          ],
          [
            JSON.stringify({ decision: "edit_and_approve", decisionNote: "n" }),
            400,
          ],
          [JSON.stringify({ decision: "approve", extra: 1 }), 400],
          ["not json", 400],
        ];
        for (const [body, expected] of cases) {
          const response = await request(
            f.daemon,
            "POST",
            `/v1/owner/proposals/${proposalId}/decision`,
            { authorization: `Bearer ${f.ownerToken}` },
            body,
          );
          assert.eq(response.status, expected, body);
        }
        assert.eq(readProposal(f, proposalId).status, "pending");
      } finally {
        await f.close();
      }
    });

    it("reports unknown proposals and refuses wildcard path shapes", async () => {
      const f = await fixture();
      try {
        const missing = await request(
          f.daemon,
          "POST",
          "/v1/owner/proposals/prop_missing/decision",
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(missing.status, 404);
        assert.eq(errorCodeOf(jsonBody(missing)), "not_found");
        const extra = await request(
          f.daemon,
          "POST",
          "/v1/owner/proposals/prop_x/decision/extra",
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(extra.status, 404);
        const traversal = await request(
          f.daemon,
          "POST",
          "/v1/owner/proposals/..%2F..%2Fowner/decision",
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(traversal.status, 404);
      } finally {
        await f.close();
      }
    });

    it("enforces CSRF for browser-origin decision posts only", async () => {
      const f = await fixture({ allowedOrigins: [LOCAL_ORIGIN] });
      try {
        const proposalId = await propose(f, {
          canonicalText: "CSRF enforcement probe for browser decision posts",
        });
        const origin = LOCAL_ORIGIN;
        const blocked = await request(
          f.daemon,
          "POST",
          `/v1/owner/proposals/${proposalId}/decision`,
          { authorization: `Bearer ${f.ownerToken}`, origin },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(blocked.status, 403);
        assert.eq(errorCodeOf(jsonBody(blocked)), "csrf_rejected");
        assert.eq(readProposal(f, proposalId).status, "pending");

        const csrfFetch = await request(f.daemon, "GET", "/v1/csrf", {
          authorization: `Bearer ${f.ownerToken}`,
          origin,
        });
        assert.eq(csrfFetch.status, 200);
        const csrfToken = String(jsonBody(csrfFetch).csrfToken);
        const cookieHeader = String(csrfFetch.headers["set-cookie"]?.[0] ?? "");
        const cookie = cookieHeader.split(";")[0];
        const allowed = await request(
          f.daemon,
          "POST",
          `/v1/owner/proposals/${proposalId}/decision`,
          {
            authorization: `Bearer ${f.ownerToken}`,
            origin,
            cookie,
            "x-csrf-token": csrfToken,
          },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(allowed.status, 200);
        assert.eq(jsonBody(allowed).proposalStatus, "approved");
      } finally {
        await f.close();
      }
    });

    it("returns a definitive conflict for a differing re-decision", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Conflict probe for differing repeated decisions",
        });
        const first = await request(
          f.daemon,
          "POST",
          `/v1/owner/proposals/${proposalId}/decision`,
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "approve" }),
        );
        assert.eq(first.status, 200);
        const conflict = await request(
          f.daemon,
          "POST",
          `/v1/owner/proposals/${proposalId}/decision`,
          { authorization: `Bearer ${f.ownerToken}` },
          JSON.stringify({ decision: "reject" }),
        );
        assert.eq(conflict.status, 409);
        assert.eq(errorCodeOf(jsonBody(conflict)), "proposal_already_decided");
      } finally {
        await f.close();
      }
    });
  },
  ["integration", "security"],
);

describe(
  "proposal decision lifecycle: strict clients",
  () => {
    it("decides and replays through the Node owner client", async () => {
      const f = await fixture();
      try {
        const proposalId = await propose(f, {
          canonicalText: "Node client decision transport probe text sample",
        });
        const client = new LoopbackDaemonClient({
          baseUrl: f.daemon.url,
          testOnlyToken: f.ownerToken,
        });
        const decided = await client.ownerDecideProposal({
          proposalId,
          decision: "approve",
        });
        assert.eq(decided.proposalId, proposalId);
        assert.eq(decided.proposalStatus, "approved");
        const replay = await client.ownerDecideProposal({
          proposalId,
          decision: "approve",
        });
        assert.eq(replay.replay, true);
        assert.eq(replay.applied.memoryId, decided.applied.memoryId);
        await rejectsCode(
          () =>
            client.ownerDecideProposal({
              proposalId: "../escape",
              decision: "approve",
            }),
          "invalid_client_options",
        );
      } finally {
        await f.close();
      }
    });

    it("refuses malformed decision responses in the Node client", async () => {
      const good = {
        kind: "owner_proposal_decision",
        schema: "memori-owner-proposal-decision/1",
        vaultId: "vault_local",
        vaultRevision: "4",
        proposalId: "prop_owner_client",
        operation: "create",
        proposalStatus: "approved",
        decision: "approve",
        decidedAt: "2026-01-01T00:00:00.000Z",
        replay: false,
        applied: { duplicateIds: [], memoryId: "mem_owner", version: 1 },
      };
      let mode = "ok";
      const server = http.createServer((req, res) => {
        const url = req.url ?? "";
        const isDecisionRoute =
          req.method === "POST" &&
          url === "/v1/owner/proposals/prop_owner_client/decision";
        if (!isDecisionRoute) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ error: { code: "not_found", message: "x" } }),
          );
          return;
        }
        const send = (body: unknown) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (mode === "ok") return send(good);
        if (mode === "wrong_status")
          return send({ ...good, proposalStatus: "rejected" });
        if (mode === "wrong_proposal")
          return send({ ...good, proposalId: "prop_other" });
        if (mode === "unsafe_memory")
          return send({
            ...good,
            applied: { duplicateIds: [], memoryId: "../escape" },
          });
        if (mode === "bad_hash")
          return send({
            ...good,
            applied: { duplicateIds: [], contentHash: "XYZ" },
          });
        if (mode === "extra_field")
          return send({ ...good, decisionNote: "unapproved field" });
        return send(good);
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const address = server.address();
      const baseUrl = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
      try {
        const client = new LoopbackDaemonClient({
          baseUrl,
          testOnlyToken: "x".repeat(64),
        });
        const decide = () =>
          client.ownerDecideProposal({
            proposalId: "prop_owner_client",
            decision: "approve",
          });
        const valid = await decide();
        assert.eq(valid.proposalId, "prop_owner_client");
        assert.eq(valid.applied.memoryId, "mem_owner");
        for (const probe of [
          "wrong_status",
          "wrong_proposal",
          "unsafe_memory",
          "bad_hash",
          "extra_field",
        ]) {
          mode = probe;
          let code: string | undefined;
          try {
            await decide();
          } catch (error) {
            if (error instanceof MemoriClientError) code = error.code;
          }
          assert.eq(code, "invalid_response", probe);
        }
      } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("runs the browser decision transport with CSRF and no blind retry", async () => {
      const credential = "b".repeat(64);
      const csrfToken = "c".repeat(64);
      const status: BrowserOwnerStatus = {
        vault: { id: "vault_local", indexRevision: 3, available: true },
        counts: {
          records: 0,
          policies: 1,
          handoffs: 0,
          tombstones: 0,
          proposals: 1,
          receipts: 0,
        },
        provider: { id: "none", ok: true },
        loopback: true,
      };
      const decision = {
        kind: "owner_proposal_decision",
        schema: "memori-owner-proposal-decision/1",
        vaultId: "vault_local",
        vaultRevision: "4",
        proposalId: "prop_browser",
        operation: "create",
        proposalStatus: "approved",
        decision: "approve",
        decidedAt: "2026-01-01T00:00:00.000Z",
        replay: false,
        applied: { duplicateIds: [], memoryId: "mem_browser", version: 1 },
      };
      const seen: string[] = [];
      const fetchImpl: typeof fetch = async function (_input, init) {
        const method = (init as RequestInit | undefined)?.method ?? "GET";
        seen.push(method);
        if (method === "GET") {
          const url = String(_input);
          if (url.endsWith("/status")) {
            return new Response(JSON.stringify(status), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ csrfToken }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        const headers = (init as RequestInit).headers as Record<string, string>;
        assert.eq(headers["x-csrf-token"], csrfToken);
        return new Response(JSON.stringify(decision), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };
      const opened = await openBrowserOwnerSession(
        "http://127.0.0.1:8787",
        credential,
        {
          pageOrigin: "http://127.0.0.1:4173",
          serviceWorkerControlled: false,
          fetchImpl,
        },
      );
      assert.eq(opened.ok, true);
      if (!opened.ok) return;
      const session: BrowserOwnerSession = opened.value.session;
      const result = await session.proposalDecision("prop_browser", {
        decision: "approve",
      });
      assert.eq(result.ok, true);
      if (result.ok) {
        assert.eq(result.value.proposalId, "prop_browser");
        assert.eq(result.value.applied.memoryId, "mem_browser");
      }
      assert.eq(seen.slice(0, 3), ["GET", "GET", "POST"]);
      const invalid = await session.proposalDecision("prop_browser", {
        decision: "edit_and_approve",
      });
      assert.eq(invalid.ok, false);
      if (!invalid.ok) assert.eq(invalid.error.code, "invalid_options");
      session.close();
    });
  },
  ["unit", "integration"],
);

function recordIds(ids: readonly string[]): string[] {
  return [...ids];
}

async function rejectsCode(
  fn: () => Promise<unknown>,
  expected: string,
): Promise<void> {
  let code: string | undefined;
  try {
    await fn();
  } catch (error) {
    if (error instanceof Error)
      code = (error as { code?: string }).code ?? "uncoded";
  }
  assert.eq(code, expected);
}
