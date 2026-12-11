/**
 * Customer dashboard (dashboard.html)
 * -----------------------------------
 * Greets the user, offers a tracking search, and lists the shipments
 * saved in users/{uid}/history with their live status.
 */
import {
  doc,
  getDoc,
  deleteDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { icon } from "./icons.js";
import { initLayout } from "./layout.js";
import { getCurrentUser } from "./auth.js";
import {
  escapeHtml,
  normalizeTrackingId,
  trackingUrl,
  statusBadge,
  formatDateTime,
  formatDate,
  toast,
  friendlyError,
} from "./utils.js";

const HISTORY_LIMIT = 50;

const root = document.getElementById("history-root");
const countEl = document.getElementById("dash-count");
const shipmentCache = new Map(); // trackingId -> shipment data, or null if it no longer exists

initLayout();
initSearch();
init();

async function init() {
  const user = await getCurrentUser();
  if (!user) {
    window.location.replace("/login.html?next=/dashboard.html");
    return;
  }
  renderGreeting(user);
  renderSkeleton();
  watchHistory(user);
}

/* ------------------------------------------------------------------ */
/* Greeting and search                                                 */
/* ------------------------------------------------------------------ */

async function renderGreeting(user) {
  const el = document.getElementById("greeting");
  let name = user.displayName || "";
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists() && snap.data().fullName) name = snap.data().fullName;
  } catch {
    /* fall back to the auth profile name */
  }
  const first = (name || user.email?.split("@")[0] || "there").split(" ")[0];
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  el.textContent = `${part}, ${first}`;
}

function initSearch() {
  const form = document.getElementById("dash-search");
  const input = document.getElementById("dash-search-input");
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
/* History list                                                        */
/* ------------------------------------------------------------------ */

function renderSkeleton() {
  root.innerHTML = `<ul class="shipment-grid">${Array.from({ length: 3 })
    .map(
      () => `<li class="shipment-card shipment-card--skeleton" aria-hidden="true">
        <span class="skeleton skeleton-line skeleton-line--lg" style="width: 70%"></span>
        <span class="skeleton skeleton-line" style="width: 40%; margin-bottom: 24px"></span>
        <span class="skeleton skeleton-line" style="width: 85%"></span>
        <span class="skeleton skeleton-line" style="width: 60%"></span>
      </li>`
    )
    .join("")}</ul>`;
}

function watchHistory(user) {
  const q = query(collection(db, "users", user.uid, "history"), orderBy("lastViewedAt", "desc"), limit(HISTORY_LIMIT));
  onSnapshot(
    q,
    async (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      await loadShipments(items.map((i) => i.id));
      renderHistory(user, items);
    },
    (err) => {
      root.setAttribute("aria-busy", "false");
      root.innerHTML = `
        <div class="card state-card">
          <div class="empty-state-icon">${icon("alert", { size: 28 })}</div>
          <h2>Your shipments could not be loaded</h2>
          <p>${escapeHtml(friendlyError(err))}</p>
          <div class="state-actions"><button class="btn btn--primary" type="button" onclick="location.reload()">Try again</button></div>
        </div>`;
    }
  );
}

/* Fetch each shipment once (public single-document reads). */
async function loadShipments(ids) {
  const missing = ids.filter((id) => !shipmentCache.has(id));
  await Promise.all(
    missing.map(async (id) => {
      try {
        const snap = await getDoc(doc(db, "shipments", id));
        shipmentCache.set(id, snap.exists() ? snap.data() : null);
      } catch {
        shipmentCache.set(id, null);
      }
    })
  );
}

function renderHistory(user, items) {
  root.setAttribute("aria-busy", "false");
  countEl.textContent = items.length ? `${items.length} ${items.length === 1 ? "shipment" : "shipments"}` : "";

  if (items.length === 0) {
    root.innerHTML = `
      <div class="card empty-state">
        <div class="empty-state-icon">${icon("inbox", { size: 24 })}</div>
        <h3>No tracked shipments yet</h3>
        <p>Track a shipment while logged in and it will appear here automatically.</p>
        <a class="btn btn--primary" href="/index.html#track">Track a shipment</a>
      </div>`;
    return;
  }

  root.innerHTML = `<ul class="shipment-grid">${items.map((item, i) => cardHtml(item, i)).join("")}</ul>`;

  root.querySelectorAll("[data-remove]").forEach((btn) =>
    btn.addEventListener("click", () => removeItem(user, btn.dataset.remove, btn.closest(".shipment-card")))
  );
}

function cardHtml(item, index) {
  const s = shipmentCache.get(item.id);
  const id = escapeHtml(item.id);
  const removeBtn = `<button class="icon-btn remove-btn" type="button" data-remove="${id}" aria-label="Remove ${id} from history">${icon("trash", { size: 18 })}</button>`;
  const style = `style="animation-delay:${Math.min(index, 8) * 40}ms"`;

  if (!s) {
    return `<li class="shipment-card" ${style}>
      <div class="shipment-card-link">
        <div class="shipment-card-top"><span class="shipment-card-id mono">${id}</span></div>
        <span class="badge badge--neutral">No longer available</span>
        <div class="shipment-card-meta"><span>${icon("history", { size: 16 })}Viewed ${escapeHtml(formatDate(item.lastViewedAt))}</span></div>
      </div>
      ${removeBtn}
    </li>`;
  }

  const destination = [s.receiverCity, s.receiverCountry].filter(Boolean).join(", ");
  return `<li class="shipment-card" ${style}>
    <a class="shipment-card-link" href="${trackingUrl(item.id)}">
      <div class="shipment-card-top">
        <span class="shipment-card-id mono">${id}</span>
      </div>
      <div>${statusBadge(s.currentStatus)}</div>
      <div class="shipment-card-meta">
        <span>${icon("mapPin", { size: 16 })}<strong>${escapeHtml(destination || s.receiverCountry || "")}</strong></span>
        <span>${icon("clock", { size: 16 })}Updated ${escapeHtml(formatDateTime(s.updatedAt))}</span>
      </div>
      <span class="shipment-card-foot">View tracking ${icon("arrowRight", { size: 18 })}</span>
    </a>
    ${removeBtn}
  </li>`;
}

async function removeItem(user, trackingId, card) {
  card?.classList.add("is-removing");
  try {
    await deleteDoc(doc(db, "users", user.uid, "history", trackingId));
    toast("Removed from your shipments");
  } catch (err) {
    card?.classList.remove("is-removing");
    toast(friendlyError(err), "error");
  }
}
