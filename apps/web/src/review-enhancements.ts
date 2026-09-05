import type {
  BrowserOwnerMemoryDetailRecord,
  BrowserOwnerSession,
} from "@memori/api-client/browser-owner";

export function renderMemoryReviewMetadata(
  record: BrowserOwnerMemoryDetailRecord,
  now = Date.now(),
): HTMLElement {
  const section = document.createElement("section");
  section.className = "proposal-detail-section";

  const title = document.createElement("h3");
  title.className = "proposal-section-title";
  title.textContent = "Review and relationships";
  section.appendChild(title);

  const dl = document.createElement("dl");
  dl.className = "memory-meta-grid";
  section.appendChild(dl);

  const add = (dtText: string, ddNode: Node) => {
    const dt = document.createElement("dt");
    dt.textContent = dtText;
    const dd = document.createElement("dd");
    dd.appendChild(ddNode);
    const wrap = document.createElement("div");
    wrap.className = "meta-item";
    wrap.appendChild(dt);
    wrap.appendChild(dd);
    dl.appendChild(wrap);
  };

  const fmt = (s?: string) =>
    s && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : "Not set";
  const last = record.validity.lastReviewedAt
    ? fmt(record.validity.lastReviewedAt)
    : "Not set";
  const exp = record.validity.expiresAt
    ? fmt(record.validity.expiresAt)
    : "Not set";
  const reviewAfter = record.validity.reviewAfter ?? null;
  let reviewState = "No review scheduled";
  if (reviewAfter) {
    const t = Date.parse(reviewAfter);
    if (!isNaN(t)) {
      reviewState = t <= now ? "Review due" : "Review scheduled";
    } else {
      reviewState = "No review scheduled";
    }
  }

  const lastSpan = document.createElement("span");
  lastSpan.textContent = last;
  add("Last reviewed", lastSpan);

  const reviewAfterSpan = document.createElement("span");
  reviewAfterSpan.textContent = fmt(reviewAfter ?? undefined);
  add("Review after", reviewAfterSpan);

  const reviewStateSpan = document.createElement("span");
  reviewStateSpan.textContent = reviewState;
  add("Review state", reviewStateSpan);

  const expiresSpan = document.createElement("span");
  expiresSpan.textContent = exp;
  add("Expires at", expiresSpan);

  const supersedes = document.createElement("span");
  if (record.relations.supersedes.length) {
    record.relations.supersedes.forEach((id, index) => {
      if (index) supersedes.appendChild(document.createTextNode(", "));
      const s = document.createElement("span");
      s.className = "hash-string";
      s.textContent = id;
      supersedes.appendChild(s);
    });
  } else {
    supersedes.textContent = "None";
  }
  add("Supersedes", supersedes);

  const supersededBy = document.createElement("span");
  if (record.relations.supersededBy.length) {
    record.relations.supersededBy.forEach((id, index) => {
      if (index) supersededBy.appendChild(document.createTextNode(", "));
      const s = document.createElement("span");
      s.className = "hash-string";
      s.textContent = id;
      supersededBy.appendChild(s);
    });
  } else {
    supersededBy.textContent = "None";
  }
  add("Superseded by", supersededBy);

  return section;
}

export interface ComparisonContext {
  proposalId: string;
  vaultId: string;
  vaultRevision: string;
  referenceIds: readonly string[];
}

export function createSelectedMemoryComparison(options: {
  host: HTMLElement;
  getSession: () => BrowserOwnerSession | undefined;
  getContext: () => ComparisonContext | undefined;
}) {
  let disposed = false;
  let currentEpoch = 0;
  let abortCtrl: AbortController | null = null;
  let onCloseUnsub: (() => void) | null = null;
  let focusedOrigin: HTMLElement | null = null;

  const host = options.host;
  host.hidden = true;
  host.setAttribute("role", "region");
  host.setAttribute("aria-label", "Selected memory comparison");

  const container = document.createElement("section");
  container.className = "proposal-detail-section";
  host.appendChild(container);

  const header = document.createElement("h3");
  header.className = "proposal-section-title";
  header.textContent = "Selected memory comparison";
  container.appendChild(header);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "Close comparison";
  container.appendChild(closeBtn);

  const statusEl = document.createElement("div");
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  container.appendChild(statusEl);

  const metaPre = document.createElement("pre");
  metaPre.className = "memory-canonical-text";
  container.appendChild(metaPre);

  const canonicalPre = document.createElement("pre");
  canonicalPre.className = "memory-canonical-text";
  container.appendChild(canonicalPre);

  const clearDOM = () => {
    statusEl.textContent = "";
    metaPre.textContent = "";
    canonicalPre.textContent = "";
    host.hidden = true;
  };

  const clearAndStop = () => {
    currentEpoch++;
    focusedOrigin = null;
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    if (onCloseUnsub) {
      onCloseUnsub();
      onCloseUnsub = null;
    }
    clearDOM();
  };

  const dismiss = () => {
    const origin = focusedOrigin;
    clearAndStop();
    if (origin?.isConnected) origin.focus();
  };
  closeBtn.addEventListener("click", dismiss);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    }
  };
  host.addEventListener("keydown", onKey);

  const handlePageHide = () => clearAndStop();
  window.addEventListener("pagehide", handlePageHide);

  const handlePageShow = (e: PageTransitionEvent) => {
    if (e.persisted) clearAndStop();
  };
  window.addEventListener("pageshow", handlePageShow);

  const show = async (id: string, origin?: HTMLElement) => {
    if (disposed) return;
    const session = options.getSession();
    const ctx = options.getContext();
    if (!session || !ctx || session.closed) {
      clearAndStop();
      return;
    }
    if (!ctx.referenceIds.includes(id)) {
      clearAndStop();
      return;
    }

    currentEpoch += 1;
    const epoch = currentEpoch;
    focusedOrigin = origin && document.contains(origin) ? origin : null;

    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortController();
    if (onCloseUnsub) onCloseUnsub();
    onCloseUnsub = session.onClose(() => {
      if (epoch === currentEpoch) clearAndStop();
    });

    clearDOM();
    host.hidden = false;
    statusEl.textContent = "Loading…";

    const capturedSession = session;
    const capturedCtx = { ...ctx, referenceIds: [...ctx.referenceIds] };

    try {
      const res = await capturedSession.memoryDetail(id, {
        signal: abortCtrl!.signal,
      });
      if (disposed) return;
      if (epoch !== currentEpoch) return;
      if (capturedSession !== options.getSession()) {
        clearAndStop();
        return;
      }
      const curS = options.getSession();
      if (!curS || curS.closed) {
        clearAndStop();
        return;
      }
      const curCtx = options.getContext();
      if (!curCtx) {
        clearAndStop();
        return;
      }
      if (
        curCtx.proposalId !== capturedCtx.proposalId ||
        curCtx.vaultId !== capturedCtx.vaultId ||
        curCtx.vaultRevision !== capturedCtx.vaultRevision
      ) {
        clearAndStop();
        return;
      }
      if (!curCtx.referenceIds.includes(id)) {
        clearAndStop();
        return;
      }
      if (!res.ok) {
        statusEl.textContent =
          "Related memory is unavailable. Recheck the selection.";
        return;
      }
      const { vaultId, vaultRevision, memory } = res.value;
      if (
        vaultId !== capturedCtx.vaultId ||
        vaultRevision !== capturedCtx.vaultRevision
      ) {
        clearAndStop();
        return;
      }
      if (memory.id !== id || memory.vaultId !== capturedCtx.vaultId) {
        clearAndStop();
        return;
      }

      statusEl.textContent = "";
      metaPre.textContent = `ID: ${memory.id}\nVersion: ${memory.version}\nStatus: ${memory.status}\nTitle: ${memory.title}`;
      canonicalPre.textContent = memory.canonicalText;
    } catch {
      if (
        !disposed &&
        epoch === currentEpoch &&
        capturedSession === options.getSession() &&
        !capturedSession.closed
      ) {
        statusEl.textContent =
          "Related memory is unavailable. Recheck the selection.";
      }
    }
  };

  const clear = () => {
    clearAndStop();
  };

  const dispose = () => {
    disposed = true;
    clearAndStop();
    host.removeEventListener("keydown", onKey);
    window.removeEventListener("pagehide", handlePageHide);
    window.removeEventListener("pageshow", handlePageShow);
    host.replaceChildren();
  };

  return { show, clear, dispose };
}
