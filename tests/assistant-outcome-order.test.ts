import { assert, describe, it } from "@memori/testkit";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Authority, AuthorityError, tokensDir } from "@memori/daemon";
import type { OwnerAssistantProfileCreateRequest } from "@memori/schema";

interface Fixture {
  base: string;
  root: string;
  authority: Authority;
  close(): void;
}

let fixtureCounter = 0;

function fixture(failureHooks?: { failAuditEvent: boolean }): Fixture {
  fixtureCounter += 1;
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), `memori-asst-outcome-${fixtureCounter}-`),
  );
  const root = path.join(base, "vault");
  const authority = new Authority({
    root,
    createIfMissing: true,
    ...(failureHooks === undefined ? {} : { failureHooks }),
  });
  authority.open();
  return {
    base,
    root,
    authority,
    close(): void {
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

const OWNER: { role: "owner" } = { role: "owner" };

function eventsPath(root: string): string {
  return path.join(root, "audit", "events.jsonl");
}

function assistantLogText(root: string): string {
  return fs.readFileSync(
    path.join(root, "audit", "assistant-mutations.jsonl"),
    "utf8",
  );
}

function durableRows(
  root: string,
  mutationId: string,
): Record<string, unknown>[] {
  return assistantLogText(root)
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((row) => row.mutationId === mutationId);
}

function eventRows(root: string): Record<string, unknown>[] {
  try {
    return fs
      .readFileSync(eventsPath(root), "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  } catch {
    return [];
  }
}

function createRequest(
  overrides: Partial<OwnerAssistantProfileCreateRequest> = {},
): OwnerAssistantProfileCreateRequest {
  return {
    mutationId:
      overrides.mutationId ??
      `mut_create_${Math.random().toString(36).slice(2, 10)}`,
    assistantId:
      overrides.assistantId ??
      `asst_outcome_${Math.random().toString(36).slice(2, 10)}`,
    displayName: overrides.displayName ?? "Outcome Order Assistant",
    ...overrides,
  };
}

/**
 * Replace audit/events.jsonl with a directory so exactly the primary event
 * append fails on disk; every other vault write keeps succeeding.
 */
function breakEventAppend(root: string): string {
  const target = eventsPath(root);
  const original = fs.readFileSync(target, "utf8");
  fs.rmSync(target);
  fs.mkdirSync(target);
  return original;
}

function restoreEventAppend(root: string, original: string | undefined): void {
  try {
    const target = eventsPath(root);
    if (fs.lstatSync(target).isDirectory()) {
      fs.rmdirSync(target);
      if (original !== undefined)
        fs.writeFileSync(target, original, { mode: 0o600 });
    }
  } catch {
    // fixture teardown removes the tree regardless
  }
}

describe("owner assistant outcome ordering across event append failures", () => {
  it("keeps an applied rotation replayable when the primary event append fails", async () => {
    const f = fixture();
    let originalEvents: string | undefined;
    try {
      const created = await f.authority.ownerCreateAssistantProfile(
        OWNER,
        createRequest({
          mutationId: "mut_order_create_1",
          assistantId: "asst_order_rotate",
        }),
      );
      assert.eq(created.status, "committed");
      const tokenPath = path.join(tokensDir(f.root), "asst_order_rotate");
      const firstToken = fs.readFileSync(tokenPath, "utf8");

      originalEvents = breakEventAppend(f.root);

      const rotated = await f.authority.ownerMutateAssistantProfile(
        OWNER,
        "asst_order_rotate",
        {
          operation: "rotate_credential",
          mutationId: "mut_order_rotate_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(rotated.status, "committed", "append failure is not retryable");
      assert.eq(rotated.operation, "rotate_credential");
      assert.eq(rotated.replay, false);
      assert.eq(rotated.credentialRotated, true);

      const rotatedToken = fs.readFileSync(tokenPath, "utf8");
      assert.ok(rotatedToken !== firstToken, "credential was rotated once");
      assert.ok(!JSON.stringify(rotated).includes(rotatedToken));
      assert.ok(!JSON.stringify(rotated).includes(firstToken));

      const rows = durableRows(f.root, "mut_order_rotate_1");
      assert.eq(rows.length, 1, "exactly one durable outcome row");
      assert.eq(rows[0]!.status, "committed");
      assert.eq(rows[0]!.operation, "rotate_credential");
      assert.eq(rows[0]!.credentialRotated, true);
      assert.ok(
        !assistantLogText(f.root).includes(rotatedToken),
        "durable outcome never carries credential material",
      );

      const status = await f.authority.ownerAssistantMutationStatus(
        OWNER,
        "mut_order_rotate_1",
      );
      assert.eq(status.status, "committed");
      assert.eq(status.operation, "rotate_credential");

      const retry = await f.authority.ownerMutateAssistantProfile(
        OWNER,
        "asst_order_rotate",
        {
          operation: "rotate_credential",
          mutationId: "mut_order_rotate_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(retry.replay, true, "identical retry replays the outcome");
      assert.eq(retry.appliedAt, rotated.appliedAt);
      assert.eq(
        fs.readFileSync(tokenPath, "utf8"),
        rotatedToken,
        "no second credential change on retry",
      );
      assert.eq(durableRows(f.root, "mut_order_rotate_1").length, 1);

      let conflict: unknown;
      try {
        await f.authority.ownerMutateAssistantProfile(
          OWNER,
          "asst_order_rotate",
          {
            operation: "enable",
            mutationId: "mut_order_rotate_1",
            expectedPolicyVersion: 1,
          },
        );
      } catch (error) {
        conflict = error;
      }
      assert.ok(conflict instanceof AuthorityError);
      assert.eq((conflict as AuthorityError).code, "conflict");
      assert.eq(
        fs.readFileSync(tokenPath, "utf8"),
        rotatedToken,
        "a conflicting request never re-rotates",
      );

      // Restart: the durable outcome replays without touching the credential.
      const restarted = new Authority({ root: f.root, createIfMissing: false });
      restarted.open();
      const statusAfterRestart = await restarted.ownerAssistantMutationStatus(
        OWNER,
        "mut_order_rotate_1",
      );
      assert.eq(statusAfterRestart.status, "committed");
      assert.eq(statusAfterRestart.assistantId, "asst_order_rotate");

      const replayAfterRestart = await restarted.ownerMutateAssistantProfile(
        OWNER,
        "asst_order_rotate",
        {
          operation: "rotate_credential",
          mutationId: "mut_order_rotate_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(replayAfterRestart.replay, true);
      assert.eq(
        fs.readFileSync(tokenPath, "utf8"),
        rotatedToken,
        "restart retry keeps the same credential bytes",
      );
      assert.eq(durableRows(f.root, "mut_order_rotate_1").length, 1);
    } finally {
      restoreEventAppend(f.root, originalEvents);
      f.close();
    }
  });

  it("persists successful create and policy mutation outcomes when the event append fails", async () => {
    const f = fixture({ failAuditEvent: true });
    try {
      const tokenAfter = () =>
        fs.readFileSync(
          path.join(tokensDir(f.root), "asst_order_hook"),
          "utf8",
        );

      const created = await f.authority.ownerCreateAssistantProfile(
        OWNER,
        createRequest({
          mutationId: "mut_hook_create_1",
          assistantId: "asst_order_hook",
          displayName: "Hook Outcome Assistant",
        }),
      );
      assert.eq(created.status, "committed");
      assert.eq(created.replay, false);
      assert.eq(created.policyVersion, 1);
      const createdToken = tokenAfter();
      assert.ok(
        createdToken.length > 0,
        "credential published despite no event",
      );
      assert.ok(!JSON.stringify(created).includes(createdToken));

      const createRows = durableRows(f.root, "mut_hook_create_1");
      assert.eq(createRows.length, 1);
      assert.eq(createRows[0]!.status, "committed");
      assert.eq(createRows[0]!.operation, "create");
      const requestHash = createRows[0]!.requestHash;
      assert.ok(
        typeof requestHash === "string" && /^[0-9a-f]{64}$/.test(requestHash),
        "outcome binds the request by hash only",
      );
      assert.ok(
        !JSON.stringify(createRows[0]).includes("Hook Outcome Assistant"),
        "raw request body is never persisted",
      );

      const enabled = await f.authority.ownerMutateAssistantProfile(
        OWNER,
        "asst_order_hook",
        {
          operation: "enable",
          mutationId: "mut_hook_enable_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(enabled.status, "committed");
      assert.eq(enabled.policyVersion, 2);

      const enableRows = durableRows(f.root, "mut_hook_enable_1");
      assert.eq(enableRows.length, 1);
      assert.eq(enableRows[0]!.status, "committed");
      assert.eq(enableRows[0]!.operation, "enable");

      assert.eq(
        eventRows(f.root).filter(
          (row) => row.event === "owner_assistant_mutation",
        ).length,
        0,
        "no primary event was recorded under injected failure",
      );

      const replayCreate = await f.authority.ownerCreateAssistantProfile(
        OWNER,
        createRequest({
          mutationId: "mut_hook_create_1",
          assistantId: "asst_order_hook",
          displayName: "Hook Outcome Assistant",
        }),
      );
      assert.eq(replayCreate.replay, true);
      assert.eq(
        tokenAfter(),
        createdToken,
        "replay never regenerates the token",
      );
    } finally {
      f.close();
    }
  });

  it("records the primary event exactly once on fully successful operations", async () => {
    const f = fixture();
    try {
      await f.authority.ownerCreateAssistantProfile(
        OWNER,
        createRequest({
          mutationId: "mut_once_create_1",
          assistantId: "asst_once",
        }),
      );
      const rotated = await f.authority.ownerMutateAssistantProfile(
        OWNER,
        "asst_once",
        {
          operation: "rotate_credential",
          mutationId: "mut_once_rotate_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(rotated.status, "committed");

      const counts = (): { create: number; rotate: number } => {
        const rows = eventRows(f.root).filter(
          (row) => row.event === "owner_assistant_mutation",
        );
        return {
          create: rows.filter((row) => row.mutationId === "mut_once_create_1")
            .length,
          rotate: rows.filter((row) => row.mutationId === "mut_once_rotate_1")
            .length,
        };
      };
      let observed = counts();
      assert.eq(observed.create, 1, "create event recorded exactly once");
      assert.eq(observed.rotate, 1, "rotate event recorded exactly once");

      const createEvent = eventRows(f.root).find(
        (row) =>
          row.event === "owner_assistant_mutation" &&
          row.mutationId === "mut_once_create_1",
      );
      assert.ok(createEvent !== undefined, "the event shape is preserved");
      assert.eq(createEvent!.operation, "create");
      assert.eq(createEvent!.assistantId, "asst_once");
      assert.eq(typeof createEvent!.at, "string");

      const replayCreate = await f.authority.ownerCreateAssistantProfile(
        OWNER,
        createRequest({
          mutationId: "mut_once_create_1",
          assistantId: "asst_once",
        }),
      );
      assert.eq(replayCreate.replay, true);
      const replayRotate = await f.authority.ownerMutateAssistantProfile(
        OWNER,
        "asst_once",
        {
          operation: "rotate_credential",
          mutationId: "mut_once_rotate_1",
          expectedPolicyVersion: 1,
        },
      );
      assert.eq(replayRotate.replay, true);

      observed = counts();
      assert.eq(observed.create, 1, "replays append no additional event");
      assert.eq(observed.rotate, 1);
    } finally {
      f.close();
    }
  });
});
