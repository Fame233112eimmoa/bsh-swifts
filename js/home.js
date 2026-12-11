/**
 * Homepage logic: tracking form (single or multiple numbers),
 * services, global network strip and support details.
 */
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { BRAND, HUBS, SERVICE_TYPES, MAX_MULTI_TRACK, STATUS_STAGES, EXCEPTION_STATUSES, STATUS_DESCRIPTIONS } from "./config.js";
import { icon } from "./icons.js";
import { initLayout } from "./layout.js";
import { recordTrackingHistory } from "./auth.js";
import {
  escapeHtml,
  parseTrackingInput,
  isValidTrackingId,
  trackingUrl,
  statusBadge,
  formatDateTime,
  friendlyError,
} from "./utils.js";

initLayout();
renderServices();
renderNetwork();
renderSupport();
renderStatusGuide();
initTrackForm();

/* ------------------------------------------------------------------ */
/* Static sections built from config                                   */
/* ------------------------------------------------------------------ */

function renderServices() {
  const grid = document.getElementById("services-grid");
  grid.innerHTML = SERVICE_TYPES.map(
    (s) => `
    <article class="service-card">
      <h3>${escapeHtml(s.name)}</h3>
      <p>${escapeHtml(s.description)}</p>
      <span class="service-transit">${icon("clock", { size: 16 })}${escapeHtml(s.transit)}</span>
    </article>`
  ).join("");
}

function renderNetwork() {
  const countries = new Set(HUBS.map((h) => h.country));
  document.getElementById("network-stats").innerHTML = `
    <div class="network-stat"><strong>${HUBS.length}</strong><span>Global hubs</span></div>
    <div class="network-stat"><strong>${countries.size}</strong><span>Hub countries</span></div>
    <div class="network-stat"><strong>6</strong><span>Continents</span></div>`;

  // Hubs shown one region at a time (tabs), in the order they appear in config.js.
  const regions = [...new Set(HUBS.map((h) => h.region || "Other"))];
  const box = document.getElementById("network-hubs");
  box.innerHTML = `
    <div class="hub-tabs" role="tablist" aria-label="Hub regions">
      ${regions
        .map((region, i) => {
          const count = HUBS.filter((h) => (h.region || "Other") === region).length;
          return `<button class="hub-tab" type="button" role="tab" id="hub-tab-${i}" aria-controls="hub-panel-${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${escapeHtml(region)} <span>${count}</span></button>`;
        })
        .join("")}
    </div>
    ${regions
      .map(
        (region, i) => `
      <ul class="hub-list" role="tabpanel" id="hub-panel-${i}" aria-labelledby="hub-tab-${i}"${i === 0 ? "" : " hidden"}>
        ${HUBS.filter((h) => (h.region || "Other") === region)
          .map((h) => `<li title="${escapeHtml(h.country)}">${escapeHtml(h.city)}</li>`)
          .join("")}
      </ul>`
      )
      .join("")}`;

  const tabs = [...box.querySelectorAll(".hub-tab")];
  const select = (index) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(`hub-panel-${i}`).hidden = !on;
    });
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(i));
    tab.addEventListener("keydown", (e) => {
      const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const next = (i + dir + tabs.length) % tabs.length;
      select(next);
      tabs[next].focus();
    });
  });
}

function renderSupport() {
  document.getElementById("support-list").innerHTML = `
    <li>${icon("mail", { size: 18 })}<a href="mailto:${BRAND.supportEmail}">${BRAND.supportEmail}</a></li>
    <li>${icon("phone", { size: 18 })}<a href="tel:${BRAND.supportPhone.replace(/[^\d+]/g, "")}">${BRAND.supportPhone}</a></li>
    <li>${icon("clock", { size: 18 })}<span>${BRAND.supportHours}</span></li>`;

  const quote = document.querySelector('[data-mail="quote"]');
  quote.href = `mailto:${BRAND.supportEmail}?subject=${encodeURIComponent("Shipping quote request")}`;
  const support = document.querySelector('[data-mail="support"]');
  support.href = `mailto:${BRAND.supportEmail}?subject=${encodeURIComponent("Delivery support")}`;
}

/* Tracking status guide, built from the same statuses the tracking page uses */
function renderStatusGuide() {
  const el = document.getElementById("status-guide");
  if (!el) return;
  el.innerHTML = [...STATUS_STAGES, ...EXCEPTION_STATUSES]
    .map((status) => `<div><dt>${escapeHtml(status)}</dt><dd>${escapeHtml(STATUS_DESCRIPTIONS[status] || "")}</dd></div>`)
    .join("");
}

/* ------------------------------------------------------------------ */
/* Tracking form                                                       */
/* ------------------------------------------------------------------ */

// No helper text under the box by default; the line is only used for errors and notices.
const DEFAULT_HELP = "";

function initTrackForm() {
  const form = document.getElementById("track-form");
  const input = document.getElementById("track-input");
  const message = document.getElementById("track-message");
  const results = document.getElementById("multi-results");

  // Grow the textarea with its content.
  const autosize = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 220)}px`;
  };
  input.addEventListener("input", () => {
    autosize();
    setMessage(DEFAULT_HELP);
  });

  // Enter submits; Shift + Enter adds a new line for multiple numbers.
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  function setMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("track-error", isError);
    form.classList.toggle("has-error", isError);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { ids, truncated } = parseTrackingInput(input.value);

    if (ids.length === 0) {
      setMessage("Enter a tracking number to continue.", true);
      input.focus();
      return;
    }

    // One number: go straight to its tracking page.
    if (ids.length === 1) {
      if (!isValidTrackingId(ids[0])) {
        setMessage("That number does not match our format: BSH, 10 digits and 2 letters.", true);
        return;
      }
      window.location.href = trackingUrl(ids[0]);
      return;
    }

    // Several numbers: show a list of results.
    setMessage(truncated ? `Showing the first ${MAX_MULTI_TRACK} numbers.` : DEFAULT_HELP);
    await showMultipleResults(results, ids);
  });
}

async function showMultipleResults(container, ids) {
  container.hidden = false;
  container.innerHTML = `
    <div class="multi-results-head"><span><strong>${ids.length}</strong> tracking numbers</span></div>
    <ul class="result-list">
      ${ids
        .map(
          () => `<li class="result-item"><div class="result-link">
            <span class="skeleton skeleton-line" style="width: 180px; margin: 0"></span>
            <span class="skeleton skeleton-line" style="width: 96px; margin: 0"></span>
          </div></li>`
        )
        .join("")}
    </ul>`;

  const lookups = await Promise.all(
    ids.map(async (id) => {
      if (!isValidTrackingId(id)) return { id, state: "invalid" };
      try {
        const snap = await getDoc(doc(db, "shipments", id));
        if (!snap.exists()) return { id, state: "missing" };
        recordTrackingHistory(id);
        return { id, state: "found", data: snap.data() };
      } catch (err) {
        return { id, state: "error", message: friendlyError(err) };
      }
    })
  );

  const found = lookups.filter((r) => r.state === "found").length;
  container.innerHTML = `
    <div class="multi-results-head">
      <span><strong>${found}</strong> of ${ids.length} found</span>
    </div>
    <ul class="result-list">
      ${lookups.map((r, i) => resultRow(r, i)).join("")}
    </ul>`;
  container.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function resultRow(r, index) {
  const delay = `style="animation-delay:${index * 40}ms"`;
  const id = escapeHtml(r.id);
  if (r.state === "found") {
    const d = r.data;
    const dest = [d.receiverCity, d.receiverCountry].filter(Boolean).join(", ");
    return `<li class="result-item" ${delay}>
      <a class="result-link" href="${trackingUrl(r.id)}">
        <span class="result-id mono">${id}</span>
        <span class="result-meta">${statusBadge(d.currentStatus)}<span>${escapeHtml(dest)}</span></span>
        <span class="result-arrow">${icon("chevronRight", { size: 18 })}</span>
      </a>
      <span class="visually-hidden">Updated ${escapeHtml(formatDateTime(d.updatedAt))}</span>
    </li>`;
  }
  const reason =
    r.state === "invalid" ? "Not a valid tracking number" : r.state === "missing" ? "Not found" : r.message;
  return `<li class="result-item" ${delay}>
    <div class="result-link">
      <span class="result-id mono">${id}</span>
      <span class="result-meta"><span class="badge badge--neutral">${escapeHtml(reason)}</span></span>
    </div>
  </li>`;
}
