/**
 * Tracking page (track.html?id=XXXX)
 * ----------------------------------
 * Listens to the shipment and its updates with onSnapshot,
 * so the page changes live when an admin updates the status.
 */
import {
  doc,
  collection,
  query,
  orderBy,
  onSnapshot,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { STATUS_STAGES, STATUS_DESCRIPTIONS, BRAND } from "./config.js";
import { icon, STATUS_ICONS } from "./icons.js";
import { initLayout } from "./layout.js";
import { recordTrackingHistory, observeUser } from "./auth.js";
import {
  escapeHtml,
  getParam,
  normalizeTrackingId,
  isValidTrackingId,
  trackingUrl,
  isException,
  progressIndex,
  statusBadge,
  formatDate,
  formatTime,
  formatDateTime,
  formatCalendarDate,
  formatWeight,
  copyToClipboard,
  toast,
  friendlyError,
  prefersReducedMotion,
} from "./utils.js";

initLayout();

const root = document.getElementById("track-root");
const STEP_INTERVAL = 320; // ms between stages while the progress line animates

/* Page state */
const state = {
  id: normalizeTrackingId(getParam("id")),
  shipment: null,
  updates: [],
  updatesLoaded: false,
  signedIn: undefined, // undefined until Firebase restores the session
  detailsOpen: false, // phones: "Shipment details" expanded
  shellRendered: false,
  displayedIndex: -1, // stage currently shown on the stepper
  stepTimers: [],
  animatingUntil: 0,
  seenUpdateIds: new Set(),
  lastStatus: null,
  unsubscribers: [],
};

initMiniSearch();
start();

// The shipment history is only shown to signed-in customers.
observeUser((user) => {
  state.signedIn = Boolean(user);
  render();
});

/* ------------------------------------------------------------------ */
/* Startup                                                             */
/* ------------------------------------------------------------------ */

function start() {
  if (!state.id) {
    renderState({
      iconName: "search",
      title: "Enter a tracking number",
      text: "Type your BSH Swifts tracking number above to see where your package is.",
    });
    return;
  }

  if (!isValidTrackingId(state.id)) {
    renderNotFound();
    return;
  }

  // Keep the address bar tidy (uppercase, no spaces).
  if (getParam("id") !== state.id) {
    history.replaceState(null, "", trackingUrl(state.id));
  }
  document.title = `${state.id} | Track Shipment | ${BRAND.name}`;

  renderSkeleton();

  // Shipment document
  state.unsubscribers.push(
    onSnapshot(
      doc(db, "shipments", state.id),
      (snap) => {
        if (!snap.exists()) {
          stopListening();
          renderNotFound();
          return;
        }
        const isFirst = !state.shipment;
        state.shipment = snap.data({ serverTimestamps: "estimate" });
        if (isFirst) recordTrackingHistory(state.id);
        render();
      },
      (err) => renderError(err)
    )
  );

  // Updates subcollection (newest first)
  state.unsubscribers.push(
    onSnapshot(
      query(collection(db, "shipments", state.id, "updates"), orderBy("timestamp", "desc")),
      (snap) => {
        state.updates = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
        state.updatesLoaded = true;
        render();
      },
      () => {
        // The summary still works without the timeline.
        state.updates = [];
        state.updatesLoaded = true;
        render();
      }
    )
  );
}

function stopListening() {
  state.unsubscribers.forEach((unsub) => unsub());
  state.unsubscribers = [];
  clearStepTimers();
}

window.addEventListener("pagehide", stopListening);

/* Search box at the top of the page */
function initMiniSearch() {
  const form = document.getElementById("mini-search");
  const input = document.getElementById("mini-search-input");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = normalizeTrackingId(input.value);
    if (!id) {
      input.focus();
      return;
    }
    window.location.href = trackingUrl(id);
  });
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render() {
  if (!state.shipment || !state.updatesLoaded || state.signedIn === undefined) return;

  if (!state.shellRendered) {
    renderShell();
    state.shellRendered = true;
    root.setAttribute("aria-busy", "false");
  }

  const s = state.shipment;
  renderException(s);
  renderSummary(s);
  renderHistoryAccess();
  if (state.signedIn) renderTimeline();

  const target = progressIndex(s.currentStatus, state.updates);
  animateStepperTo(target, s.currentStatus);

  // Let the viewer know when a live change arrives.
  if (state.lastStatus && state.lastStatus !== s.currentStatus) {
    toast(`Status updated: ${s.currentStatus}`, "info");
  }
  state.lastStatus = s.currentStatus;
}

/* Page skeleton shown while data loads */
function renderSkeleton() {
  root.innerHTML = `
    <section class="card card-pad" aria-label="Loading shipment">
      <div class="summary">
        <div>
          <span class="skeleton skeleton-line skeleton-line--sm" style="width: 90px"></span>
          <span class="skeleton skeleton-line skeleton-line--lg" style="width: 60%; max-width: 280px; margin-bottom: 24px"></span>
          <span class="skeleton" style="height: 84px; margin-bottom: 24px; border-radius: 12px"></span>
          <span class="skeleton skeleton-line" style="width: 80%"></span>
          <span class="skeleton skeleton-line" style="width: 65%"></span>
          <span class="skeleton skeleton-line" style="width: 72%"></span>
        </div>
        <span class="skeleton" style="aspect-ratio: 1 / 1; border-radius: 12px"></span>
      </div>
    </section>
    <section class="card card-pad" aria-hidden="true">
      <span class="skeleton skeleton-line skeleton-line--lg" style="width: 160px; margin-bottom: 32px"></span>
      <span class="skeleton" style="height: 56px"></span>
    </section>`;
}

/* Main layout, created once. Parts are updated in place afterwards. */
function renderShell() {
  root.innerHTML = `
    <div id="exception-slot"></div>

    <section class="card card-pad" aria-labelledby="summary-title">
      <h2 class="visually-hidden" id="summary-title">Shipment summary</h2>
      <div class="summary">
        <div id="summary-main"></div>
      </div>
    </section>

    <section class="card card-pad progress-card" aria-labelledby="progress-title">
      <div class="card-head">
        <h2 class="card-title" id="progress-title">Progress</h2>
        <span class="live-pill">Live updates</span>
      </div>
      <ol class="stepper" id="stepper">
        ${STATUS_STAGES.map(
          (stage, i) => `
          <li class="step" data-index="${i}">
            ${i < STATUS_STAGES.length - 1 ? '<span class="step-line" aria-hidden="true"><span class="step-line-fill"></span></span>' : ""}
            <span class="step-dot" aria-hidden="true">${icon(STATUS_ICONS[stage], { size: 18 })}</span>
            <span class="step-text">
              <span class="step-label">${escapeHtml(stage)}</span>
              <span class="step-sub"></span>
            </span>
          </li>`
        ).join("")}
      </ol>
      <div class="progress-foot" id="progress-foot"></div>
    </section>

    <section class="card card-pad history-locked" id="history-locked" hidden>
      <span class="history-locked-icon">${icon("history", { size: 20 })}</span>
      <p><strong>See the full shipment history</strong>Log in or create a free account to see every scan, with times and locations.</p>
      <div class="history-locked-actions">
        <a class="btn btn--primary btn--sm" id="history-login" href="/login.html">Log in</a>
        <a class="btn btn--secondary btn--sm" id="history-signup" href="/signup.html">Sign up</a>
      </div>
    </section>

    <section class="card card-pad" id="history-section" aria-labelledby="timeline-title" hidden>
      <div class="card-head">
        <h2 class="card-title" id="timeline-title">Shipment history</h2>
        <span class="muted" style="font-size: 0.875rem">Times shown in your local time zone</span>
      </div>
      <ol class="timeline" id="timeline"></ol>
    </section>`;
}

/* Show the history to signed-in customers; others see a short log-in prompt. */
function renderHistoryAccess() {
  document.getElementById("history-section").hidden = !state.signedIn;
  document.getElementById("history-locked").hidden = state.signedIn;
  if (!state.signedIn) {
    const next = encodeURIComponent(trackingUrl(state.id));
    document.getElementById("history-login").href = `/login.html?next=${next}`;
    document.getElementById("history-signup").href = `/signup.html?next=${next}`;
  }
}

/* Muted warning banner for On Hold / Delivery Attempted */
function renderException(s) {
  const slot = document.getElementById("exception-slot");
  if (!isException(s.currentStatus)) {
    slot.innerHTML = "";
    return;
  }
  const latest = state.updates[0];
  const note =
    latest && latest.status === s.currentStatus && latest.note ? latest.note : STATUS_DESCRIPTIONS[s.currentStatus];
  slot.innerHTML = `
    <div class="exception-banner" role="status">
      ${icon("alert", { size: 20 })}
      <div>
        <strong>${escapeHtml(s.currentStatus)}</strong>
        <p>${escapeHtml(note)}</p>
      </div>
    </div>`;
}

/* Receiver name and delivery address, one part per line.
   The street address is only shown to signed-in customers. */
function receiverHtml(s) {
  if (!state.signedIn) {
    const area = [s.receiverCity, s.receiverCountry].filter(Boolean).join(", ");
    return `<strong class="receiver-name">${escapeHtml(s.receiverName || "")}</strong>${
      area ? `<span class="receiver-address">${escapeHtml(area)}</span>` : ""
    }<span class="receiver-hint">Log in to see the full address</span>`;
  }
  const cityLine = [s.receiverCity, [s.receiverRegion, s.receiverPostalCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const lines = [s.receiverStreet, cityLine, s.receiverCountry].filter(Boolean);
  return `<strong class="receiver-name">${escapeHtml(s.receiverName || "")}</strong>${
    lines.length ? `<address class="receiver-address">${lines.map(escapeHtml).join("<br>")}</address>` : ""
  }`;
}

function renderSummary(s) {
  const main = document.getElementById("summary-main");
  const delivered = s.currentStatus === "Delivered";
  const deliveredUpdate = delivered ? state.updates.find((u) => u.status === "Delivered") : null;

  const etaLabel = delivered ? "Delivered on" : "Estimated delivery";
  const etaValue = delivered
    ? formatDate(deliveredUpdate?.timestamp || s.updatedAt)
    : formatCalendarDate(s.estimatedDelivery, { withWeekday: true }) || "To be confirmed";

  main.innerHTML = `
    <div class="summary-top">
      <div>
        <span class="summary-label">Tracking number</span>
        <div class="summary-id">
          <span class="mono">${escapeHtml(s.trackingId || state.id)}</span>
          <button class="icon-btn" type="button" data-copy-id aria-label="Copy tracking number">${icon("copy", { size: 18 })}</button>
        </div>
      </div>
      <div class="summary-status">
        ${statusBadge(s.currentStatus)}
        <span class="muted" style="font-size: 0.8125rem">Updated ${escapeHtml(formatDateTime(s.updatedAt))}</span>
      </div>
    </div>

    <div class="route" aria-label="Route">
      <div class="route-end">
        <span class="summary-label">From</span>
        <strong>${escapeHtml(s.origin || "Origin")}</strong>
        <span>${escapeHtml(s.senderCountry || "")}</span>
      </div>
      <div class="route-line">${icon("arrowRight", { size: 18 })}</div>
      <div class="route-end route-end--dest">
        <span class="summary-label">To</span>
        <strong>${escapeHtml(s.destination || "Destination")}</strong>
        <span>${escapeHtml([s.receiverCity, s.receiverCountry].filter(Boolean).join(", "))}</span>
      </div>
    </div>

    <div class="m-eta">
      <span class="summary-label">${etaLabel}</span>
      <strong>${escapeHtml(etaValue)}</strong>
    </div>

    ${miniProgressHtml(s)}

    <button class="m-details-toggle" type="button" data-details-toggle aria-expanded="${state.detailsOpen}" aria-controls="detail-grid">
      Shipment details ${icon("chevronDown", { size: 18 })}
    </button>

    <dl class="detail-grid${state.detailsOpen ? " is-open" : ""}" id="detail-grid">
      <div class="detail-eta"><dt>${icon("calendar", { size: 14 })}${etaLabel}</dt><dd>${escapeHtml(etaValue)}</dd></div>
      <div><dt>${icon("plane", { size: 14 })}Service</dt><dd>${escapeHtml(s.serviceType || "")}</dd></div>
      <div><dt>${icon("weight", { size: 14 })}Weight</dt><dd>${escapeHtml(formatWeight(s.weightKg) || "Not set")}</dd></div>
      <div><dt>${icon("mapPin", { size: 14 })}Current location</dt><dd>${escapeHtml(s.currentLocation || "Not available")}</dd></div>
      <div class="detail-receiver"><dt>${icon("user", { size: 14 })}Receiver</dt><dd>${receiverHtml(s)}</dd></div>
      <div class="detail-wide detail-description"><dt>${icon("package", { size: 14 })}Description</dt><dd>${escapeHtml(s.description || "")}</dd></div>
    </dl>

    <div class="summary-actions">
      <button class="btn btn--secondary btn--sm" type="button" data-share>${icon("share", { size: 18 })}Share tracking</button>
      <button class="btn btn--ghost btn--sm copy-number-btn" type="button" data-copy-id>${icon("copy", { size: 18 })}Copy number</button>
    </div>`;

  main.querySelectorAll("[data-copy-id]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ok = await copyToClipboard(state.id);
      toast(ok ? "Tracking number copied" : "Could not copy. Select the number and copy it manually.", ok ? "success" : "error");
    })
  );
  main.querySelector("[data-share]").addEventListener("click", shareTracking);

  const toggle = main.querySelector("[data-details-toggle]");
  toggle.addEventListener("click", () => {
    state.detailsOpen = !state.detailsOpen;
    toggle.setAttribute("aria-expanded", String(state.detailsOpen));
    main.querySelector("#detail-grid").classList.toggle("is-open", state.detailsOpen);
  });
}

/* Phones: one slim progress bar instead of the full stepper. */
function miniProgressHtml(s) {
  const total = STATUS_STAGES.length;
  const idx = progressIndex(s.currentStatus, state.updates);
  const delivered = s.currentStatus === "Delivered";
  const pct = Math.round((idx / (total - 1)) * 100);
  const remaining = total - 1 - idx;
  const note = delivered
    ? "Delivery complete"
    : `${remaining} ${remaining === 1 ? "stage" : "stages"} to go`;
  return `
    <div class="m-progress${isException(s.currentStatus) ? " is-warning" : ""}${delivered ? " is-done" : ""}">
      <div class="m-progress-text">
        <span>Step ${idx + 1} of ${total}: <strong>${escapeHtml(STATUS_STAGES[idx])}</strong></span>
        <span class="muted">${note}</span>
      </div>
      <div class="m-progress-bar" role="progressbar" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${idx + 1}" aria-label="Delivery progress">
        <span style="width: ${Math.max(pct, 4)}%"></span>
      </div>
    </div>`;
}

async function shareTracking() {
  const url = trackingUrl(state.id, true);
  const ok = await copyToClipboard(url);
  toast(ok ? "Tracking link copied" : "Could not copy the link.", ok ? "success" : "error");
}

/* Timeline of updates, newest first */
function renderTimeline() {
  const list = document.getElementById("timeline");
  if (state.updates.length === 0) {
    list.innerHTML = `<li class="muted">No updates yet. Check back soon.</li>`;
    return;
  }
  const firstRender = state.seenUpdateIds.size === 0;
  list.innerHTML = state.updates
    .map((u, i) => {
      const isNew = !firstRender && !state.seenUpdateIds.has(u.id);
      const classes = ["timeline-item", i === 0 && "is-latest", isException(u.status) && "is-warning", isNew && "is-new"]
        .filter(Boolean)
        .join(" ");
      const note = u.note || STATUS_DESCRIPTIONS[u.status] || "";
      return `
      <li class="${classes}">
        <span class="timeline-marker" aria-hidden="true"></span>
        <div class="timeline-body">
          <span class="timeline-status">${escapeHtml(u.status)}</span>
          ${u.location ? `<span class="timeline-location">${icon("mapPin", { size: 14 })}${escapeHtml(u.location)}</span>` : ""}
          ${note ? `<p class="timeline-note">${escapeHtml(note)}</p>` : ""}
          <span class="timeline-when"><strong>${escapeHtml(formatDate(u.timestamp))}</strong>${escapeHtml(formatTime(u.timestamp))}</span>
        </div>
      </li>`;
    })
    .join("");
  state.updates.forEach((u) => state.seenUpdateIds.add(u.id));
}

/* ------------------------------------------------------------------ */
/* Progress stepper animation                                          */
/* ------------------------------------------------------------------ */

function clearStepTimers() {
  state.stepTimers.forEach(clearTimeout);
  state.stepTimers = [];
}

/**
 * Move the stepper to `target`. Going forward animates stage by stage:
 * first the connecting line fills, then the next dot becomes current.
 * Going backward (an admin correction) or reduced motion jumps directly.
 */
function animateStepperTo(target, status) {
  // Same target while an animation is still running: let it finish.
  if (target === state.displayedIndex && Date.now() < state.animatingUntil) return;
  clearStepTimers();
  const from = state.displayedIndex;

  if (from < 0) {
    applyStepper(0, 0, status); // start at the first stage
  }

  const start = Math.max(from, 0);
  if (prefersReducedMotion() || target <= start) {
    applyStepper(target, target, status);
    state.displayedIndex = target;
    return;
  }

  let delay = from < 0 ? 200 : 0; // short pause on first load so the motion is visible
  for (let k = start + 1; k <= target; k++) {
    state.stepTimers.push(setTimeout(() => applyStepper(k - 1, k, status), delay)); // fill line to stage k
    delay += STEP_INTERVAL;
    state.stepTimers.push(setTimeout(() => applyStepper(k, k, status), delay)); // stage k becomes current
  }
  state.displayedIndex = target;
  state.animatingUntil = Date.now() + delay;
}

/**
 * Apply classes to every step.
 * current: index of the current stage; linesTo: lines before this index are filled.
 */
function applyStepper(current, linesTo, status) {
  const steps = document.querySelectorAll("#stepper .step");
  const finalIndex = STATUS_STAGES.length - 1;
  const atTarget = current === progressIndex(status, state.updates);
  const warning = atTarget && isException(status);

  steps.forEach((step, i) => {
    const stage = STATUS_STAGES[i];
    const complete = i < current;
    const isCurrent = i === current;
    const isFinalDone = isCurrent && i === finalIndex && status === "Delivered";

    step.classList.toggle("is-complete", complete);
    step.classList.toggle("is-current", isCurrent);
    step.classList.toggle("is-final", isFinalDone);
    step.classList.toggle("is-warning", isCurrent && warning);
    step.classList.toggle("is-line-filled", i < linesTo);

    const dot = step.querySelector(".step-dot");
    const wantCheck = complete || isFinalDone;
    if (dot.dataset.check !== String(wantCheck)) {
      dot.innerHTML = wantCheck ? icon("check", { size: 18, strokeWidth: 2.5 }) : icon(STATUS_ICONS[stage], { size: 18 });
      dot.dataset.check = String(wantCheck);
    }

    // Small caption under each stage: date reached, or current exception.
    const sub = step.querySelector(".step-sub");
    let text = "";
    if (isCurrent && warning) text = status;
    else if (complete || isCurrent) {
      const u = state.updates.find((x) => x.status === stage);
      text = u ? formatDate(u.timestamp) : "";
    }
    sub.textContent = text;

    if (isCurrent) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });

  renderProgressFoot(status);
}

function renderProgressFoot(status) {
  const foot = document.getElementById("progress-foot");
  const s = state.shipment;
  const idx = progressIndex(status, state.updates);
  const remaining = STATUS_STAGES.length - 1 - idx;
  foot.innerHTML = `
    <span>${icon("mapPin", { size: 16 })}<strong>${escapeHtml(s.currentLocation || "Location pending")}</strong></span>
    <span>${icon("route", { size: 16 })}${
      status === "Delivered" ? "Delivery complete" : `${remaining} ${remaining === 1 ? "stage" : "stages"} to delivery`
    }</span>`;
}

/* ------------------------------------------------------------------ */
/* Empty, not found and error states                                   */
/* ------------------------------------------------------------------ */

function renderState({ iconName, title, text, actions = "" }) {
  root.setAttribute("aria-busy", "false");
  root.innerHTML = `
    <section class="card state-card">
      <div class="empty-state-icon">${icon(iconName, { size: 28 })}</div>
      <h2>${escapeHtml(title)}</h2>
      <p>${text}</p>
      ${actions ? `<div class="state-actions">${actions}</div>` : ""}
    </section>`;
}

function renderNotFound() {
  state.shellRendered = false;
  renderState({
    iconName: "search",
    title: "We could not find that shipment",
    text: `No shipment matches <strong class="mono">${escapeHtml(state.id)}</strong>. Check the number on your receipt or label and try again. New shipments can take a few minutes to appear.`,
    actions: `
      <a class="btn btn--primary" href="/index.html#track">Try another number</a>
      <a class="btn btn--secondary" href="mailto:${BRAND.supportEmail}">Contact support</a>`,
  });
}

function renderError(err) {
  stopListening();
  renderState({
    iconName: "alert",
    title: "Tracking is temporarily unavailable",
    // Permission errors here mean the rules are not published yet; keep the public message neutral.
    text: escapeHtml(
      err?.code === "permission-denied"
        ? "We could not load this shipment right now. Please try again shortly."
        : friendlyError(err, "We could not load this shipment. Check your connection and try again.")
    ),
    actions: `<button class="btn btn--primary" type="button" onclick="location.reload()">Try again</button>`,
  });
}
