export interface RecoveryControls {
  operation: HTMLSelectElement;
  filename: HTMLInputElement;
  destination: HTMLInputElement;
  destinationGroup: HTMLElement;
  approval: HTMLInputElement;
  preview: HTMLButtonElement;
  commit: HTMLButtonElement;
  check: HTMLButtonElement;
  recover: HTMLButtonElement;
  reset: HTMLButtonElement;
  planHash: HTMLInputElement;
  outputHash: HTMLInputElement;
  backupHash: HTMLInputElement;
  outputHashGroup: HTMLElement;
  backupHashGroup: HTMLElement;
  load: HTMLButtonElement;
  output: HTMLElement;
}

function field(
  labelText: string,
  input: HTMLElement,
  groupClass = "recovery-field",
): { input: HTMLElement; group: HTMLElement } {
  const group = document.createElement("div");
  group.className = groupClass;
  const label = document.createElement("label");
  const id = input.id;
  label.htmlFor = id;
  label.textContent = labelText;
  group.appendChild(label);
  group.appendChild(input);
  return { input, group };
}

export function createRecoveryView(workspace: HTMLElement): RecoveryControls {
  workspace.replaceChildren();

  const wrapper = document.createElement("div");
  wrapper.className = "recovery-fields";
  workspace.appendChild(wrapper);

  const op = document.createElement("select");
  op.id = "recovery-operation";
  (
    [
      ["export", "Export .mem"],
      ["import", "Import .mem"],
      ["backup", "Create backup"],
      ["restore", "Restore backup"],
    ] as const
  ).forEach(([v, t]) => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = t;
    op.appendChild(o);
  });
  const opGroup = field("Operation", op).group;
  wrapper.appendChild(opGroup);

  const fn = document.createElement("input");
  fn.id = "recovery-filename";
  fn.type = "text";
  fn.maxLength = 255;
  fn.setAttribute("autocomplete", "off");
  fn.setAttribute("spellcheck", "false");
  fn.placeholder = "notes.mem";
  wrapper.appendChild(field("Filename", fn).group);

  const dest = document.createElement("input");
  dest.id = "recovery-destination";
  dest.type = "text";
  dest.maxLength = 255;
  dest.autocomplete = "off";
  dest.spellcheck = false;
  const destGroup = field("Absent destination name", dest).group;
  destGroup.hidden = true;
  wrapper.appendChild(destGroup);

  const appr = document.createElement("input");
  appr.id = "recovery-approval";
  appr.type = "checkbox";
  const apprGroup = document.createElement("div");
  apprGroup.className = "recovery-field";
  const apprLabel = document.createElement("label");
  apprLabel.htmlFor = "recovery-approval";
  apprLabel.textContent =
    "I approve this plaintext operation, including any secrets in the reviewed local content.";
  apprLabel.prepend(appr);
  apprGroup.appendChild(apprLabel);
  appr.checked = false;
  wrapper.appendChild(apprGroup);

  const actions = document.createElement("div");
  actions.className = "recovery-actions";
  const mkBtn = (id: string, text: string) => {
    const b = document.createElement("button");
    b.id = id;
    b.type = "button";
    b.textContent = text;
    b.disabled = true;
    actions.appendChild(b);
    return b as HTMLButtonElement;
  };
  const preview = mkBtn("recovery-preview", "Preview");
  const commit = mkBtn("recovery-commit", "Commit");
  const check = mkBtn("recovery-check", "Check status");
  const recover = mkBtn("recovery-recover", "Recover");
  const reset = mkBtn("recovery-reset", "Reset review");
  wrapper.appendChild(actions);

  const notes1 = document.createElement("div");
  notes1.className = "proposal-section-note";
  notes1.textContent =
    "Files stay in configured local folders. Enter filenames, not paths.";
  wrapper.appendChild(notes1);
  const notes2 = document.createElement("div");
  notes2.className = "proposal-section-note";
  notes2.textContent =
    "Backups and .mem files are plaintext. This preview shows metadata only. Review the local content before approving. Restore uses an absent destination and needs fresh credentials.";
  wrapper.appendChild(notes2);

  const details = document.createElement("details");
  const sum = document.createElement("summary");
  sum.textContent = "Resolve an earlier operation";
  details.appendChild(sum);

  const plan = document.createElement("input");
  plan.id = "recovery-plan-hash";
  plan.type = "text";
  plan.maxLength = 64;
  plan.setAttribute("autocomplete", "off");
  plan.setAttribute("spellcheck", "false");
  const planGroup = field("Plan hash", plan).group;
  details.appendChild(planGroup);

  const outHash = document.createElement("input");
  outHash.id = "recovery-output-hash";
  outHash.type = "text";
  outHash.maxLength = 64;
  outHash.setAttribute("autocomplete", "off");
  outHash.setAttribute("spellcheck", "false");
  const outGroup = field("Export output hash", outHash).group;
  details.appendChild(outGroup);

  const backHash = document.createElement("input");
  backHash.id = "recovery-backup-hash";
  backHash.type = "text";
  backHash.maxLength = 64;
  backHash.setAttribute("autocomplete", "off");
  backHash.setAttribute("spellcheck", "false");
  const backGroup = field("Backup hash", backHash).group;
  backGroup.hidden = true;
  details.appendChild(backGroup);

  const expl = document.createElement("div");
  expl.className = "proposal-section-note";
  expl.textContent =
    "Use the saved operation hashes from your local records. Checking an outcome does not repeat the write.";
  details.appendChild(expl);

  const load = document.createElement("button");
  load.id = "recovery-load";
  load.type = "button";
  load.textContent = "Load outcome";
  load.disabled = true;
  details.appendChild(load);
  wrapper.appendChild(details);

  const outSec = document.createElement("section");
  outSec.id = "recovery-output";
  outSec.className = "proposal-detail-section";
  outSec.tabIndex = -1;
  outSec.textContent = "Choose an operation and request a preview.";
  wrapper.appendChild(outSec);

  const foot = document.createElement("div");
  const a = document.createElement("a");
  a.href = "#activity-section";
  a.textContent = "Recorded files and operations";
  const n = document.createElement("p");
  n.className = "proposal-section-note";
  n.textContent =
    "Activity shows bounded retained operations and current file observations, not a complete backup inventory.";
  foot.appendChild(a);
  foot.appendChild(n);
  wrapper.appendChild(foot);

  return {
    operation: op,
    filename: fn,
    destination: dest,
    destinationGroup: destGroup,
    approval: appr,
    preview,
    commit,
    check,
    recover,
    reset,
    planHash: plan,
    outputHash: outHash,
    backupHash: backHash,
    outputHashGroup: outGroup,
    backupHashGroup: backGroup,
    load,
    output: outSec,
  };
}
