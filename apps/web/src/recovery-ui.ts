import {
  type BrowserOwnerSession,
  type PortablePlanSummary,
  type IsolatedRestorePlanSummary,
  type PortableOutcomeStatusValue,
  type IsolatedRestoreOutcomeResult,
} from "@memori/api-client/browser-owner";
import { createRecoveryView, type RecoveryControls } from "./recovery-view.js";

export interface InitRecoveryUiOptions {
  getSession: () => BrowserOwnerSession | undefined;
}

type RecoveryOp = "export" | "import" | "backup" | "restore";

interface InputSnapshot {
  readonly operation: RecoveryOp;
  readonly filename: string;
  readonly destination: string;
}

type BoundPlan = PortablePlanSummary | IsolatedRestorePlanSummary;

interface RecoveryBinding {
  readonly operation: RecoveryOp;
  readonly filename: string;
  readonly destination: string;
  readonly planHash: string;
  readonly outputHash: string;
  readonly backupHash: string;
  readonly sourceHash: string;
  readonly destinationHash: string;
}

export function initRecoveryUi({ getSession }: InitRecoveryUiOptions): void {
  const navAnchor = document.querySelector<HTMLAnchorElement>("#recovery-nav");
  const section = document.querySelector<HTMLElement>("#recovery");
  const statusEl = document.querySelector<HTMLElement>("#recovery-status");
  const workspace = document.querySelector<HTMLElement>("#recovery-workspace");
  const lockedBrief = document.querySelector<HTMLElement>(
    "#recovery-locked-brief",
  );

  if (!navAnchor || !section || !statusEl || !workspace) {
    throw new Error("Required recovery UI elements missing from DOM");
  }

  const controls: RecoveryControls = createRecoveryView(workspace);

  let epoch = 0;
  let currentSession: BrowserOwnerSession | undefined;
  let sessionUnsubscribe: (() => void) | null = null;
  let activeAbortController: AbortController | null = null;
  let isLocked = true;

  let currentPlan: BoundPlan | null = null;
  let currentBinding: RecoveryBinding | null = null;
  let isManualBinding = false;
  let isUnresolved = false;
  let isWriting = false;
  let canRecover = false;
  let sessionGeneration = 0;

  function setStatusText(text: string): void {
    statusEl!.textContent = text;
  }

  function clearOutput(): void {
    controls.output.replaceChildren();
  }

  function abortActiveRequest(): void {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  }

  function lockSession(): void {
    epoch++;
    abortActiveRequest();
    if (sessionUnsubscribe) {
      sessionUnsubscribe();
      sessionUnsubscribe = null;
    }
    currentSession = undefined;
    isLocked = true;
    currentPlan = null;
    currentBinding = null;
    isManualBinding = false;
    isUnresolved = false;
    isWriting = false;
    canRecover = false;

    controls.filename.value = "";
    controls.destination.value = "";
    controls.approval.checked = false;
    controls.planHash.value = "";
    controls.outputHash.value = "";
    controls.backupHash.value = "";

    clearOutput();
    setStatusText("");
    updateNavAndWorkspace();
  }

  function updateNavAndWorkspace(): void {
    const session = getSession();
    const available = Boolean(session && !session.closed);

    if (!available || isLocked) {
      navAnchor!.textContent = "Recovery";
      navAnchor!.setAttribute("aria-label", "Recovery, owner session required");
      workspace!.hidden = true;
      if (lockedBrief) lockedBrief.hidden = false;
      disableAllControls();
    } else {
      navAnchor!.textContent = "Recovery";
      navAnchor!.removeAttribute("aria-label");
      workspace!.hidden = false;
      if (lockedBrief) lockedBrief.hidden = true;
      updateControlStates();
    }
  }

  function disableAllControls(): void {
    controls.operation.disabled = true;
    controls.filename.disabled = true;
    controls.destination.disabled = true;
    controls.approval.disabled = true;
    controls.preview.disabled = true;
    controls.commit.disabled = true;
    controls.check.disabled = true;
    controls.recover.disabled = true;
    controls.reset.disabled = true;
    controls.planHash.disabled = true;
    controls.outputHash.disabled = true;
    controls.backupHash.disabled = true;
    controls.load.disabled = true;
  }

  function updateControlStates(): void {
    if (isLocked) {
      disableAllControls();
      return;
    }

    const op = controls.operation.value as RecoveryOp;
    controls.destinationGroup.hidden = op !== "restore";
    controls.outputHashGroup.hidden = op !== "export";
    controls.backupHashGroup.hidden = op !== "restore";

    const frozen = isWriting || isUnresolved;

    controls.operation.disabled = frozen;
    controls.filename.disabled = frozen;
    controls.destination.disabled = frozen;
    controls.planHash.disabled = frozen;
    controls.outputHash.disabled = frozen;
    controls.backupHash.disabled = frozen;
    controls.load.disabled = frozen;
    controls.reset.disabled = frozen;

    if (frozen) {
      controls.preview.disabled = true;
      controls.commit.disabled = true;
      controls.approval.disabled = true;
    } else {
      controls.approval.disabled = false;
      controls.preview.disabled = isWriting || op === "backup";

      if (op === "backup") {
        const hasName = controls.filename.value.trim().length > 0;
        controls.commit.disabled = !(hasName && controls.approval.checked);
      } else {
        const hasValidPlan = Boolean(currentPlan && currentPlan.committable);
        controls.commit.disabled = !(hasValidPlan && controls.approval.checked);
      }
    }

    controls.check.disabled = !currentBinding || isWriting;
    const isRecoverableOp = op === "import" || op === "restore";
    controls.recover.disabled = !isRecoverableOp || !canRecover || isWriting;
  }

  function attachToSession(session: BrowserOwnerSession): void {
    if (currentSession === session && !session.closed) {
      return;
    }
    lockSession();
    currentSession = session;
    isLocked = session.closed;
    sessionGeneration++;

    if (!isLocked) {
      sessionUnsubscribe = session.onClose(() => {
        lockSession();
      });
    }
    updateNavAndWorkspace();
  }

  function getSnapshot(): InputSnapshot {
    return {
      operation: controls.operation.value as RecoveryOp,
      filename: controls.filename.value.trim(),
      destination: controls.destination.value.trim(),
    };
  }

  function invalidatePlanAndApproval(): void {
    epoch++;
    abortActiveRequest();
    isManualBinding = false;
    currentPlan = null;
    controls.approval.checked = false;
    clearOutput();
    if (!isUnresolved) {
      currentBinding = null;
      canRecover = false;
      setStatusText("");
    }
    updateControlStates();
  }

  function isCallbackValid(
    cbEpoch: number,
    cbGen: number,
    cbSession: BrowserOwnerSession,
  ): boolean {
    return (
      cbEpoch === epoch &&
      cbGen === sessionGeneration &&
      currentSession === cbSession &&
      getSession() === cbSession &&
      !cbSession.closed
    );
  }

  function renderPortablePlan(plan: PortablePlanSummary): void {
    clearOutput();
    const container = document.createElement("div");

    const facts = document.createElement("div");
    const f1 = document.createElement("p");
    f1.textContent = "Vault ID: " + plan.vaultId;
    const f2 = document.createElement("p");
    f2.textContent = "Prepared: " + plan.preparedAt;
    const f3 = document.createElement("p");
    f3.textContent = "Plan Hash: " + plan.planHash;
    const f4 = document.createElement("p");
    f4.textContent = "Output Hash: " + plan.outputHash;
    const f5 = document.createElement("p");
    f5.textContent =
      "Counts \u2014 Records: " +
      plan.counts.records +
      ", Tombstones: " +
      plan.counts.tombstones +
      ", Actions: " +
      plan.counts.actions +
      ", Conflicts: " +
      plan.counts.conflicts;
    facts.append(f1, f2, f3, f4, f5);
    container.appendChild(facts);

    if (plan.conflicts.length > 0) {
      const conflictHeading = document.createElement("h4");
      conflictHeading.textContent = "Conflicts";
      const cList = document.createElement("ul");
      for (const conflict of plan.conflicts) {
        const li = document.createElement("li");
        li.textContent = conflict;
        cList.appendChild(li);
      }
      container.append(conflictHeading, cList);
    }

    const actionHeading = document.createElement("h4");
    actionHeading.textContent = "Actions";
    const aList = document.createElement("ul");
    const boundedActions = plan.actions.slice(0, 512);
    for (const action of boundedActions) {
      const li = document.createElement("li");
      if (action.kind === "add") {
        li.textContent =
          "Add ID: " +
          action.id +
          " (Version: " +
          action.postVersion +
          ", PostHash: " +
          action.postHash +
          ")";
      } else if (action.kind === "update") {
        li.textContent =
          "Update ID: " +
          action.id +
          " (PreVersion: " +
          action.preVersion +
          " \u2192 PostVersion: " +
          action.postVersion +
          ", PreHash: " +
          action.preHash +
          ", PostHash: " +
          action.postHash +
          ")";
      } else if (action.kind === "delete") {
        li.textContent =
          "Delete ID: " +
          action.id +
          " (PreVersion: " +
          action.preVersion +
          ", PreHash: " +
          action.preHash +
          ")";
      } else if (action.kind === "tombstone_add") {
        li.textContent =
          "Tombstone Add ID: " +
          action.id +
          " (Target: " +
          action.targetId +
          ", PostHash: " +
          action.postHash +
          ")";
      }
      aList.appendChild(li);
    }
    const note = document.createElement("p");
    note.textContent = "Canonical file content not included.";
    container.append(actionHeading, aList, note);

    controls.output.replaceChildren(container);
  }

  function renderIsolatedRestorePlan(plan: IsolatedRestorePlanSummary): void {
    clearOutput();
    const container = document.createElement("div");
    const p1 = document.createElement("p");
    p1.textContent = "Vault ID: " + plan.vaultId;
    const p2 = document.createElement("p");
    p2.textContent = "Source Revision: " + plan.sourceRevision;
    const p3 = document.createElement("p");
    p3.textContent = "Backup Size (Bytes): " + plan.backupByteLength;
    const p4 = document.createElement("p");
    p4.textContent = "Backup Hash: " + plan.backupHash;
    const p5 = document.createElement("p");
    p5.textContent = "Plan Hash: " + plan.planHash;
    const p6 = document.createElement("p");
    p6.textContent =
      "Counts \u2014 Records: " +
      plan.counts.records +
      ", Policies: " +
      plan.counts.policies +
      ", Tombstones: " +
      plan.counts.tombstones;
    const note = document.createElement("p");
    note.textContent = "Canonical file content not included.";
    container.append(p1, p2, p3, p4, p5, p6, note);
    controls.output.replaceChildren(container);
  }

  async function handlePreview(): Promise<void> {
    if (isWriting || isUnresolved) return;
    const session = getSession();
    if (!session || session.closed) {
      lockSession();
      return;
    }
    attachToSession(session);

    const snapshot = getSnapshot();
    if (snapshot.operation === "backup") {
      return;
    }
    if (!snapshot.filename) {
      setStatusText("Filename required for preview.");
      return;
    }
    if (snapshot.operation === "restore" && !snapshot.destination) {
      setStatusText("Destination required for restore preview.");
      return;
    }

    epoch++;
    abortActiveRequest();
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;
    const callEpoch = epoch;
    const callGen = sessionGeneration;

    currentPlan = null;
    controls.approval.checked = false;
    clearOutput();
    controls.commit.disabled = true;
    setStatusText("Previewing plan...");

    try {
      if (snapshot.operation === "export") {
        const res = await session.ownerPreviewPortableExport(
          { filename: snapshot.filename },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          currentPlan = res.value;
          renderPortablePlan(res.value);
          setStatusText(
            "Preview generated. Review details and approve to commit.",
          );
        } else {
          currentPlan = null;
          setStatusText("Preview rejected: " + res.error.code);
        }
      } else if (snapshot.operation === "import") {
        const res = await session.ownerPreviewPortableImport(
          { filename: snapshot.filename },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          currentPlan = res.value;
          renderPortablePlan(res.value);
          setStatusText(
            "Preview generated. Review details and approve to commit.",
          );
        } else {
          currentPlan = null;
          setStatusText("Preview rejected: " + res.error.code);
        }
      } else if (snapshot.operation === "restore") {
        const res = await session.ownerPreviewIsolatedRestore(
          {
            filename: snapshot.filename,
            destinationName: snapshot.destination,
          },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          currentPlan = res.value;
          renderIsolatedRestorePlan(res.value);
          setStatusText(
            "Preview generated. Review details and approve to commit.",
          );
        } else {
          currentPlan = null;
          setStatusText("Preview rejected: " + res.error.code);
        }
      }
    } catch {
      if (!isCallbackValid(callEpoch, callGen, session)) return;
      currentPlan = null;
      setStatusText("Preview operation failed.");
    } finally {
      if (isCallbackValid(callEpoch, callGen, session)) {
        updateControlStates();
      }
    }
  }

  async function handleCommit(): Promise<void> {
    if (isWriting || isUnresolved) return;
    isManualBinding = false;
    const session = getSession();
    if (!session || session.closed) {
      lockSession();
      return;
    }
    attachToSession(session);

    if (!controls.approval.checked) {
      return;
    }

    const snapshot = getSnapshot();
    if (
      snapshot.operation !== "backup" &&
      (!currentPlan || !currentPlan.committable)
    ) {
      return;
    }
    epoch++;
    abortActiveRequest();
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;
    const callEpoch = epoch;
    const callGen = sessionGeneration;

    isWriting = true;
    isUnresolved = true;
    controls.commit.disabled = true;
    updateControlStates();

    setStatusText("Committing operation...");

    try {
      if (snapshot.operation === "backup") {
        currentBinding = {
          operation: "backup",
          filename: snapshot.filename,
          destination: "",
          planHash: "",
          outputHash: "",
          backupHash: "",
          sourceHash: "",
          destinationHash: "",
        };
        const res = await session.ownerCreateBackup(
          { filename: snapshot.filename },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          isUnresolved = false;
          currentPlan = null;
          controls.approval.checked = false;
          setStatusText("Backup published successfully.");
          clearOutput();
          const info = document.createElement("div");
          const p1 = document.createElement("p");
          p1.textContent = "Filename: " + res.value.filename;
          const p2 = document.createElement("p");
          p2.textContent = "Vault ID: " + res.value.vaultId;
          const p3 = document.createElement("p");
          p3.textContent = "Source Revision: " + res.value.sourceRevision;
          const p4 = document.createElement("p");
          p4.textContent = "Byte Length: " + res.value.byteLength;
          const p5 = document.createElement("p");
          p5.textContent = "File Hash: " + res.value.fileHash;
          info.append(p1, p2, p3, p4, p5);
          controls.output.replaceChildren(info);
        } else {
          handleMutationError(res.error.code);
        }
      } else if (snapshot.operation === "export") {
        const plan = currentPlan as PortablePlanSummary;
        currentBinding = {
          operation: "export",
          filename: snapshot.filename,
          destination: "",
          planHash: plan.planHash,
          outputHash: plan.outputHash,
          backupHash: "",
          sourceHash: plan.sourceHash,
          destinationHash: plan.destinationHash,
        };
        const res = await session.ownerCommitPortableExport(
          {
            filename: snapshot.filename,
            planHash: plan.planHash,
            sourceHash: plan.sourceHash,
            destinationHash: plan.destinationHash,
            secretReviewApproved: true,
          },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          isUnresolved = false;
          currentPlan = null;
          controls.approval.checked = false;
          setStatusText("Export committed successfully.");
          clearOutput();
          const info = document.createElement("div");
          const p1 = document.createElement("p");
          p1.textContent = "Output Hash: " + res.value.outputHash;
          const p2 = document.createElement("p");
          p2.textContent = "Record Count: " + res.value.recordCount;
          const p3 = document.createElement("p");
          p3.textContent = "Tombstone Count: " + res.value.tombstoneCount;
          info.append(p1, p2, p3);
          controls.output.replaceChildren(info);
        } else {
          handleMutationError(res.error.code);
        }
      } else if (snapshot.operation === "import") {
        const plan = currentPlan as PortablePlanSummary;
        currentBinding = {
          operation: "import",
          filename: snapshot.filename,
          destination: "",
          planHash: plan.planHash,
          outputHash: plan.outputHash,
          backupHash: "",
          sourceHash: plan.sourceHash,
          destinationHash: plan.destinationHash,
        };
        const res = await session.ownerCommitPortableImport(
          {
            filename: snapshot.filename,
            planHash: plan.planHash,
            sourceHash: plan.sourceHash,
            destinationHash: plan.destinationHash,
            secretReviewApproved: true,
          },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          currentPlan = null;
          controls.approval.checked = false;
          isUnresolved = res.value.cleanupPending;
          canRecover = res.value.cleanupPending;
          setStatusText(
            res.value.cleanupPending
              ? "Import committed with cleanup pending. Recovery available."
              : "Import committed successfully.",
          );
          clearOutput();
          const info = document.createElement("div");
          const p1 = document.createElement("p");
          p1.textContent = "Transaction ID: " + res.value.transactionId;
          const p2 = document.createElement("p");
          p2.textContent = "Actions Applied: " + res.value.actionsApplied;
          const p3 = document.createElement("p");
          p3.textContent = "Records Added: " + res.value.recordsAdded;
          const p4 = document.createElement("p");
          p4.textContent = "Records Updated: " + res.value.recordsUpdated;
          const p5 = document.createElement("p");
          p5.textContent = "Records Deleted: " + res.value.recordsDeleted;
          const p6 = document.createElement("p");
          p6.textContent = "Tombstones Added: " + res.value.tombstonesAdded;
          const p7 = document.createElement("p");
          p7.textContent = "Index Revision: " + res.value.indexRevision;
          info.append(p1, p2, p3, p4, p5, p6, p7);
          controls.output.replaceChildren(info);
        } else {
          handleMutationError(res.error.code);
        }
      } else if (snapshot.operation === "restore") {
        const plan = currentPlan as IsolatedRestorePlanSummary;
        currentBinding = {
          operation: "restore",
          filename: snapshot.filename,
          destination: snapshot.destination,
          planHash: plan.planHash,
          outputHash: "",
          backupHash: plan.backupHash,
          sourceHash: "",
          destinationHash: plan.destinationHash,
        };
        const res = await session.ownerCommitIsolatedRestore(
          {
            filename: snapshot.filename,
            destinationName: snapshot.destination,
            planHash: plan.planHash,
            backupHash: plan.backupHash,
            destinationHash: plan.destinationHash,
            plaintextReviewApproved: true,
          },
          {
            signal,
          },
        );

        if (
          res.ok &&
          res.value.status === "committed" &&
          session.closed &&
          (getSession() === undefined || getSession() === session) &&
          callGen === sessionGeneration
        ) {
          setStatusText(
            "Restore completed. Open the restored vault with fresh credentials.",
          );
          return;
        }

        if (!isCallbackValid(callEpoch, callGen, session)) return;

        if (res.ok) {
          currentPlan = null;
          controls.approval.checked = false;
          if (res.value.status === "committed") {
            isUnresolved = false;
            canRecover = false;
            setStatusText("Restore committed successfully.");
          } else if (res.value.status === "cleanup_pending") {
            isUnresolved = true;
            canRecover = true;
            setStatusText("Restore cleanup pending. Recovery available.");
          } else {
            isUnresolved = true;
            canRecover = true;
            setStatusText("Restore status pending. Recovery available.");
          }
        } else {
          handleMutationError(res.error.code);
        }
      }
    } catch {
      if (!isCallbackValid(callEpoch, callGen, session)) return;
      isUnresolved = true;
      setStatusText("Outcome unconfirmed. Check status before another write.");
    } finally {
      if (isCallbackValid(callEpoch, callGen, session)) {
        isWriting = false;
        updateControlStates();
      }
    }
  }

  function handleMutationError(code: string): void {
    if (
      code === "request_rejected" ||
      code === "invalid_options" ||
      code === "session_closed"
    ) {
      isUnresolved = false;
      currentPlan = null;
      controls.approval.checked = false;
      setStatusText("Mutation rejected: " + code);
    } else {
      isUnresolved = true;
      setStatusText("Outcome unconfirmed. Check status before another write.");
    }
  }

  function handleStatusError(prefix: string, code: string): void {
    if (isManualBinding && code === "invalid_options") {
      isManualBinding = false;
      isUnresolved = false;
      currentBinding = null;
      currentPlan = null;
      canRecover = false;
      controls.approval.checked = false;
      setStatusText(
        "Status query failed: invalid_options. Correct the loaded outcome and retry.",
      );
      return;
    }
    setStatusText(prefix + code);
  }

  async function handleCheckStatus(): Promise<void> {
    if (isWriting) return;
    const session = getSession();
    if (!session || session.closed) {
      lockSession();
      return;
    }
    attachToSession(session);

    if (!currentBinding) {
      setStatusText("No active operation binding to check.");
      return;
    }

    const bound = currentBinding;
    epoch++;
    abortActiveRequest();
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;
    const callEpoch = epoch;
    const callGen = sessionGeneration;

    setStatusText("Checking operation status...");

    try {
      if (bound.operation === "export") {
        const res = await session.ownerPortableStatus(
          {
            operation: "export",
            filename: bound.filename,
            planHash: bound.planHash,
            outputHash: bound.outputHash,
          },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          applyPortableStatus(res.value.status);
        } else {
          handleStatusError("Status query failed: ", res.error.code);
        }
      } else if (bound.operation === "import") {
        const res = await session.ownerPortableStatus(
          { operation: "import", planHash: bound.planHash },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          applyPortableStatus(res.value.status);
        } else {
          handleStatusError("Status query failed: ", res.error.code);
        }
      } else if (bound.operation === "backup") {
        const res = await session.ownerBackupStatus(
          { filename: bound.filename },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          if (res.value.status === "published") {
            isUnresolved = false;
            canRecover = false;
            setStatusText("Backup published and confirmed.");
          } else {
            isUnresolved = true;
            canRecover = false;
            setStatusText("Backup status unknown. Outcome unconfirmed.");
          }
        } else {
          handleStatusError("Backup status query failed: ", res.error.code);
        }
      } else if (bound.operation === "restore") {
        const res = await session.ownerIsolatedRestoreStatus(
          {
            destinationName: bound.destination,
            planHash: bound.planHash,
            backupHash: bound.backupHash,
          },
          { signal },
        );
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          applyRestoreStatus(res.value);
        } else {
          handleStatusError("Restore status query failed: ", res.error.code);
        }
      }
    } catch {
      if (!isCallbackValid(callEpoch, callGen, session)) return;
      setStatusText("Status query failed.");
    } finally {
      if (isCallbackValid(callEpoch, callGen, session)) {
        updateControlStates();
      }
    }
  }

  function applyPortableStatus(status: PortableOutcomeStatusValue): void {
    if (status === "committed") {
      isUnresolved = false;
      canRecover = false;
      setStatusText("Status confirmed: committed.");
    } else if (status === "cleanup_pending") {
      isUnresolved = true;
      canRecover = true;
      setStatusText("Status: cleanup pending. Recovery available.");
    } else if (status === "pending") {
      isUnresolved = true;
      canRecover = true;
      setStatusText("Status: pending. Recovery available.");
    } else {
      isUnresolved = true;
      canRecover = false;
      setStatusText("Status: unknown. Outcome unconfirmed.");
    }
  }

  function applyRestoreStatus(res: IsolatedRestoreOutcomeResult): void {
    if (res.status === "committed") {
      isUnresolved = false;
      canRecover = false;
      setStatusText("Restore status confirmed: committed.");
    } else if (res.status === "cleanup_pending") {
      isUnresolved = true;
      canRecover = true;
      setStatusText("Restore status: cleanup pending. Recovery available.");
    } else if (res.status === "pending") {
      isUnresolved = true;
      canRecover = true;
      setStatusText("Restore status: pending. Recovery available.");
    } else {
      isUnresolved = true;
      canRecover = false;
      setStatusText("Restore status: " + res.status + ". Outcome unconfirmed.");
    }
  }

  async function handleRecover(): Promise<void> {
    if (isWriting) return;
    const session = getSession();
    if (!session || session.closed) {
      lockSession();
      return;
    }
    attachToSession(session);

    const op = controls.operation.value as RecoveryOp;
    if (op !== "import" && op !== "restore") {
      return;
    }

    epoch++;
    abortActiveRequest();
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;
    const callEpoch = epoch;
    const callGen = sessionGeneration;

    isWriting = true;
    controls.recover.disabled = true;
    updateControlStates();

    setStatusText("Initiating recovery...");

    try {
      if (op === "import") {
        const res = await session.ownerRecoverPortableTransactions({ signal });
        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          if (
            !res.value.recovered &&
            !res.value.committed &&
            !res.value.cleanupPending
          ) {
            isUnresolved = true;
            canRecover = true;
            setStatusText("Recovery unconfirmed. Status unknown.");
          } else if (res.value.cleanupPending) {
            isUnresolved = true;
            canRecover = true;
            setStatusText(
              "Import recovery finished with cleanup still pending.",
            );
          } else {
            isUnresolved = false;
            canRecover = false;
            setStatusText("Portable transaction recovery completed.");
          }
          clearOutput();
          const info = document.createElement("div");
          const p1 = document.createElement("p");
          p1.textContent = "Recovered: " + res.value.recovered;
          const p2 = document.createElement("p");
          p2.textContent = "Committed: " + res.value.committed;
          const p3 = document.createElement("p");
          p3.textContent = "Cleanup Pending: " + res.value.cleanupPending;
          if (res.value.transactionId) {
            const p4 = document.createElement("p");
            p4.textContent = "Transaction ID: " + res.value.transactionId;
            info.append(p1, p2, p3, p4);
          } else {
            info.append(p1, p2, p3);
          }
          controls.output.replaceChildren(info);
        } else {
          handleMutationError(res.error.code);
        }
      } else if (op === "restore") {
        if (!currentBinding) {
          setStatusText("No restore binding available to recover.");
          return;
        }
        const res = await session.ownerRecoverIsolatedRestore(
          {
            destinationName: currentBinding.destination,
            planHash: currentBinding.planHash,
            backupHash: currentBinding.backupHash,
          },
          {
            signal,
          },
        );

        if (
          res.ok &&
          res.value.status === "committed" &&
          session.closed &&
          (getSession() === undefined || getSession() === session) &&
          callGen === sessionGeneration
        ) {
          setStatusText(
            "Restore completed. Open the restored vault with fresh credentials.",
          );
          return;
        }

        if (!isCallbackValid(callEpoch, callGen, session)) return;
        if (res.ok) {
          if (res.value.status === "committed") {
            isUnresolved = false;
            canRecover = false;
            setStatusText("Restore recovery completed: committed.");
          } else if (res.value.status === "cleanup_pending") {
            isUnresolved = true;
            canRecover = true;
            setStatusText("Restore recovery cleanup pending.");
          } else if (res.value.status === "pending") {
            isUnresolved = true;
            canRecover = true;
            setStatusText("Restore recovery pending.");
          } else {
            isUnresolved = true;
            canRecover = false;
            setStatusText(
              "Restore recovery outcome: " +
                res.value.status +
                ". Outcome unconfirmed.",
            );
          }
        } else {
          handleMutationError(res.error.code);
        }
      }
    } catch {
      if (!isCallbackValid(callEpoch, callGen, session)) return;
      isUnresolved = true;
      setStatusText("Outcome unconfirmed. Check status before another write.");
    } finally {
      if (isCallbackValid(callEpoch, callGen, session)) {
        isWriting = false;
        updateControlStates();
      }
    }
  }

  function handleResetReview(): void {
    if (isWriting || isUnresolved) {
      return;
    }
    epoch++;
    abortActiveRequest();
    currentPlan = null;
    currentBinding = null;
    isManualBinding = false;
    canRecover = false;
    controls.approval.checked = false;
    clearOutput();
    setStatusText("Review state reset.");
    updateControlStates();
  }

  function handleLoadOutcome(): void {
    if (isWriting || isUnresolved) {
      return;
    }
    const session = getSession();
    if (!session || session.closed) {
      lockSession();
      return;
    }
    attachToSession(session);
    isManualBinding = false;

    const snapshot = getSnapshot();
    const planHash = controls.planHash.value.trim();
    const outputHash = controls.outputHash.value.trim();
    const backupHash = controls.backupHash.value.trim();

    if (!snapshot.filename) {
      setStatusText("Filename required to load outcome.");
      return;
    }

    if (snapshot.operation === "export") {
      if (!planHash || !outputHash) {
        setStatusText("Plan hash and output hash required for export outcome.");
        return;
      }
    } else if (snapshot.operation === "import") {
      if (!planHash) {
        setStatusText("Plan hash required for import outcome.");
        return;
      }
    } else if (snapshot.operation === "restore") {
      if (!snapshot.destination || !planHash || !backupHash) {
        setStatusText(
          "Destination, plan hash, and backup hash required for restore outcome.",
        );
        return;
      }
    }

    epoch++;
    abortActiveRequest();
    currentPlan = null;
    controls.approval.checked = false;
    clearOutput();

    currentBinding = {
      operation: snapshot.operation,
      filename: snapshot.filename,
      destination: snapshot.destination,
      planHash,
      outputHash,
      backupHash,
      sourceHash: "",
      destinationHash: "",
    };

    isManualBinding = true;
    isUnresolved = true;
    canRecover =
      snapshot.operation === "import" || snapshot.operation === "restore";
    setStatusText("Outcome loaded into binding. Checking status...");
    updateControlStates();
    void handleCheckStatus();
  }

  controls.operation.addEventListener("change", () => {
    invalidatePlanAndApproval();
  });

  controls.filename.addEventListener("input", () => {
    invalidatePlanAndApproval();
  });

  controls.destination.addEventListener("input", () => {
    invalidatePlanAndApproval();
  });

  controls.approval.addEventListener("change", () => {
    updateControlStates();
  });

  controls.preview.addEventListener("click", () => {
    void handlePreview();
  });

  controls.commit.addEventListener("click", () => {
    void handleCommit();
  });

  controls.check.addEventListener("click", () => {
    void handleCheckStatus();
  });

  controls.recover.addEventListener("click", () => {
    void handleRecover();
  });

  controls.reset.addEventListener("click", () => {
    handleResetReview();
  });

  controls.load.addEventListener("click", () => {
    handleLoadOutcome();
  });

  navAnchor.addEventListener("click", () => {
    const session = getSession();
    if (session && !session.closed) {
      attachToSession(session);
    } else {
      lockSession();
    }
  });

  window.addEventListener("memori-owner-session-opened", () => {
    const session = getSession();
    if (session && !session.closed) {
      attachToSession(session);
    } else {
      lockSession();
    }
  });

  window.addEventListener("memori-owner-session-cleared", () => {
    lockSession();
  });

  window.addEventListener("pagehide", () => {
    sessionGeneration++;
    lockSession();
  });

  window.addEventListener("pageshow", (event: PageTransitionEvent) => {
    if (event.persisted) {
      sessionGeneration++;
      lockSession();
    }
  });

  const initialSession = getSession();
  if (initialSession && !initialSession.closed) {
    attachToSession(initialSession);
  } else {
    lockSession();
  }
}
