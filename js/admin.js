/**
 * Admin dashboard (admin/index.html)
 * ----------------------------------
 * - Access guard: only users with an admins/{uid} document may stay
 * - Overview: stat cards and recently updated shipments
 * - Create Shipment: form, unique tracking ID, success modal
 * - All Shipments: live searchable and filterable table
 * - Detail panel: one-click status updates, edit details, delete
 * - Messages: live chat inbox (see admin-chats.js)
 */
import {
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  orderBy,
  onSnapshot,
  writeBatch,
  updateDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  HUBS,
  SERVICE_TYPES,
  STATUS_STAGES,
  EXCEPTION_STATUSES,
  STATUS_DESCRIPTIONS,
  COUNTRIES,
  DIAL_CODES,
  findCountry,
} from "./config.js";
import { icon, STATUS_ICONS } from "./icons.js";
import { logoHtml } from "./layout.js";
import { observeUser, checkIsAdmin, logout } from "./auth.js";
import { initAdminChats, setMessagesVisible } from "./admin-chats.js";
import {
  escapeHtml,
  generateTrackingId,
  normalizeTrackingId,
  trackingUrl,
  isException,
  progressIndex,
  statusBadge,
  formatDate,
  formatTime,
  formatDateTime,
  formatCalendarDate,
  formatWeight,
  isoDateFromToday,
  isValidPhone,
  joinPhone,
  splitPhone,
  copyToClipboard,
  toast,
  friendlyError,
  debounce,
} from "./utils.js";

/* ------------------------------------------------------------------ */
/* State and small helpers                                             */
/* ------------------------------------------------------------------ */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const VIEWS = {
  overview: "Overview",
  create: "Create Shipment",
  shipments: "All Shipments",
  messages: "Messages",
};

const state = {
  booted: false,
  redirecting: false,
  shipments: [],
  byId: new Map(),
  loaded: false,
  drawerId: null,
  drawerUpdates: [],
  drawerUnsub: null,
  editing: false,
  savingStatus: false,
  deleting: false,
  lastFocus: null,
};

/* Fill every [data-icon] placeholder inside root with its SVG. */
function fillIcons(root = document) {
  $$("[data-icon]", root).forEach((el) => {
    if (el.dataset.filled) return;
    const size = el.classList.contains("modal-icon") ? 24 : 18;
    el.innerHTML = icon(el.dataset.icon, { size });
    el.dataset.filled = "1";
  });
}

function setLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
}

/* ------------------------------------------------------------------ */
/* Access guard                                                        */
/* ------------------------------------------------------------------ */

observeUser(async (user) => {
  if (state.redirecting) return;
  if (!user) {
    window.location.replace("/admin/login.html");
    return;
  }
  try {
    const isAdmin = await checkIsAdmin(user);
    if (!isAdmin) {
      state.redirecting = true;
      await logout();
      window.location.replace("/admin/login.html?denied=1");
      return;
    }
  } catch (err) {
    showGateError(err);
    return;
  }
  if (!state.booted) boot(user);
});

function showGateError(err) {
  $("#admin-gate").innerHTML = `
    <div class="admin-gate-inner admin-gate-error">
      <div class="empty-state-icon">${icon("alert", { size: 24 })}</div>
      <h1>We could not check your access</h1>
      <p class="muted">${escapeHtml(friendlyError(err))}</p>
      <button class="btn btn--primary" type="button" onclick="location.reload()">Try again</button>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function boot(user) {
  state.booted = true;
  fillIcons();
  $("#sidebar-logo").innerHTML = logoHtml({ href: "/admin/index.html#overview" });
  $("#admin-email-label").textContent = user.email || "Admin";
  $("#hub-list").innerHTML = HUBS.map((h) => `<option value="${escapeHtml(h.name)}"></option>`).join("");

  initNavigation();
  initFilters();
  initCreateForm();
  initDrawer();
  initSuccessModal();
  watchShipments();
  initAdminChats(user);

  $("#admin-gate").remove();
  $("#admin-shell").hidden = false;
}

/* ------------------------------------------------------------------ */
/* Navigation (hash-based views and mobile sidebar)                    */
/* ------------------------------------------------------------------ */

function initNavigation() {
  const toggle = $("#sidebar-toggle");
  const setSidebar = (open) => {
    document.body.classList.toggle("sidebar-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setSidebar(!document.body.classList.contains("sidebar-open")));
  $("#sidebar-scrim").addEventListener("click", () => setSidebar(false));
  $$("[data-view-link]").forEach((a) => a.addEventListener("click", () => setSidebar(false)));

  $("#admin-logout").addEventListener("click", async () => {
    state.redirecting = true;
    try {
      await logout();
    } finally {
      window.location.replace("/admin/login.html");
    }
  });

  window.addEventListener("hashchange", showView);
  showView();
}

function showView() {
  const requested = window.location.hash.slice(1);
  const view = VIEWS[requested] ? requested : "overview";
  $$(".admin-view").forEach((section) => (section.hidden = section.dataset.view !== view));
  $$("[data-view-link]").forEach((a) => {
    const active = a.dataset.viewLink === view;
    a.classList.toggle("is-active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.classList.toggle("is-messages-view", view === "messages");
  setMessagesVisible(view === "messages");
  $("#topbar-create").hidden = view === "create";
  $("#view-title").textContent = VIEWS[view];
  document.title = `${VIEWS[view]} | Admin | BSH Swifts`;
  window.scrollTo({ top: 0 });
}

/* ------------------------------------------------------------------ */
/* Live shipments list                                                 */
/* ------------------------------------------------------------------ */

function watchShipments() {
  renderOverviewSkeleton();
  renderTableSkeleton();
  onSnapshot(
    query(collection(db, "shipments"), orderBy("updatedAt", "desc")),
    (snap) => {
      state.shipments = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      state.byId = new Map(state.shipments.map((s) => [s.id, s]));
      state.loaded = true;
      renderOverview();
      renderCountryFilter();
      renderTable();
      refreshDrawer();
    },
    (err) => {
      toast(friendlyError(err, "Shipments could not be loaded."), "error", 5000);
      $("#recent-list").innerHTML = `<li class="admin-empty">${escapeHtml(friendlyError(err))}</li>`;
      $("#shipments-tbody").innerHTML = `<tr><td colspan="6" class="admin-empty">${escapeHtml(friendlyError(err))}</td></tr>`;
    }
  );
}

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

const STAT_CARDS = [
  { label: "Total shipments", status: null, icon: "package" },
  { label: "In Transit", status: "In Transit", icon: "truck" },
  { label: "Customs Clearance", status: "Customs Clearance", icon: "fileCheck" },
  { label: "Out for Delivery", status: "Out for Delivery", icon: "route" },
  { label: "Delivered", status: "Delivered", icon: "packageCheck" },
];

function renderOverviewSkeleton() {
  $("#stat-grid").innerHTML = STAT_CARDS.map(
    () => `<div class="stat-card"><span class="skeleton skeleton-line" style="width: 60%"></span><span class="skeleton skeleton-line skeleton-line--lg" style="width: 40%; margin: 0"></span></div>`
  ).join("");
  $("#recent-list").innerHTML = Array.from({ length: 4 })
    .map(() => `<li class="recent-item"><span class="skeleton skeleton-line" style="width: 100%; margin: 8px 0"></span></li>`)
    .join("");
}

function renderOverview() {
  $("#stat-grid").innerHTML = STAT_CARDS.map((card) => {
    const count = card.status ? state.shipments.filter((s) => s.currentStatus === card.status).length : state.shipments.length;
    return `<a class="stat-card" href="#shipments" data-stat-status="${escapeHtml(card.status || "")}">
      <span class="stat-label">${icon(card.icon, { size: 18 })}${escapeHtml(card.label)}</span>
      <span class="stat-value">${count.toLocaleString("en-US")}</span>
    </a>`;
  }).join("");

  // Clicking a stat card filters the table by that status.
  $$("[data-stat-status]").forEach((a) =>
    a.addEventListener("click", () => {
      $("#filter-status").value = a.dataset.statStatus;
      renderTable();
    })
  );

  const recent = state.shipments.slice(0, 6);
  if (recent.length === 0) {
    $("#recent-list").innerHTML = `
      <li class="admin-empty">
        <p>No shipments yet.</p>
        <a class="btn btn--primary btn--sm" href="#create">${icon("plus", { size: 18 })}Create a shipment</a>
      </li>`;
    return;
  }
  $("#recent-list").innerHTML = recent
    .map(
      (s) => `<li class="recent-item">
        <button class="recent-btn" type="button" data-open="${escapeHtml(s.id)}">
          <span class="recent-main">
            <span class="recent-id mono">${escapeHtml(s.id)}</span>
            <span class="recent-route">${escapeHtml(s.receiverName || "")}${s.receiverCountry ? ` · ${escapeHtml(s.receiverCountry)}` : ""}</span>
          </span>
          <span class="recent-side">
            ${statusBadge(s.currentStatus)}
            <span class="recent-time">${escapeHtml(formatDateTime(s.updatedAt))}</span>
          </span>
        </button>
      </li>`
    )
    .join("");
  $$("#recent-list [data-open]").forEach((b) => b.addEventListener("click", () => openDrawer(b.dataset.open)));
}

/* ------------------------------------------------------------------ */
/* All shipments: filters and table                                   */
/* ------------------------------------------------------------------ */

function initFilters() {
  const statusSel = $("#filter-status");
  statusSel.innerHTML =
    `<option value="">All statuses</option>` +
    [...STATUS_STAGES, ...EXCEPTION_STATUSES].map((s) => `<option>${escapeHtml(s)}</option>`).join("");

  $("#filter-service").innerHTML =
    `<option value="">All services</option>` + SERVICE_TYPES.map((s) => `<option>${escapeHtml(s.name)}</option>`).join("");

  $("#filter-country").innerHTML = `<option value="">All destinations</option>`;

  $("#filter-search").addEventListener("input", debounce(renderTable, 150));
  ["#filter-status", "#filter-service", "#filter-country"].forEach((sel) => $(sel).addEventListener("change", renderTable));

  // Rows open the detail panel (click or Enter).
  const tbody = $("#shipments-tbody");
  tbody.addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-id]");
    if (row) openDrawer(row.dataset.id);
  });
  tbody.addEventListener("keydown", (e) => {
    const row = e.target.closest("tr[data-id]");
    if (row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openDrawer(row.dataset.id);
    }
  });
}

/* Destination countries that actually appear in the data */
function renderCountryFilter() {
  const select = $("#filter-country");
  const current = select.value;
  const countries = [...new Set(state.shipments.map((s) => s.receiverCountry).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  select.innerHTML =
    `<option value="">All destinations</option>` + countries.map((c) => `<option>${escapeHtml(c)}</option>`).join("");
  select.value = countries.includes(current) ? current : "";
}

function filteredShipments() {
  const term = $("#filter-search").value.trim().toLowerCase();
  const compactTerm = normalizeTrackingId(term).toLowerCase();
  const status = $("#filter-status").value;
  const service = $("#filter-service").value;
  const country = $("#filter-country").value;

  return state.shipments.filter((s) => {
    if (status && s.currentStatus !== status) return false;
    if (service && s.serviceType !== service) return false;
    if (country && s.receiverCountry !== country) return false;
    if (!term) return true;
    if (s.id.toLowerCase().includes(compactTerm)) return true;
    const haystack = [s.receiverName, s.senderName, s.receiverCity, s.receiverCountry, s.origin, s.destination, s.description]
      .join(" ")
      .toLowerCase();
    return haystack.includes(term);
  });
}

function renderTableSkeleton() {
  $("#shipments-tbody").innerHTML = Array.from({ length: 5 })
    .map(
      () =>
        `<tr class="is-skeleton">${Array.from({ length: 6 })
          .map(() => `<td><span class="skeleton skeleton-line" style="margin: 0"></span></td>`)
          .join("")}</tr>`
    )
    .join("");
}

function renderTable() {
  if (!state.loaded) return;
  const rows = filteredShipments();
  const tbody = $("#shipments-tbody");
  $("#table-meta").textContent = `Showing ${rows.length} of ${state.shipments.length} ${
    state.shipments.length === 1 ? "shipment" : "shipments"
  }`;

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="admin-empty">${
      state.shipments.length === 0 ? "No shipments yet. Create one to get started." : "No shipments match these filters."
    }</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map(
      (s) => `<tr data-id="${escapeHtml(s.id)}" tabindex="0" aria-label="Open ${escapeHtml(s.id)}">
        <td data-label="Tracking number"><span class="mono table-id">${escapeHtml(s.id)}</span></td>
        <td data-label="Receiver">${escapeHtml(s.receiverName || "")}</td>
        <td data-label="Destination">${escapeHtml([s.receiverCity, s.receiverCountry].filter(Boolean).join(", "))}</td>
        <td data-label="Service">${escapeHtml(s.serviceType || "")}</td>
        <td data-label="Status">${statusBadge(s.currentStatus)}</td>
        <td data-label="Updated"><span class="table-date">${escapeHtml(formatDate(s.updatedAt))}</span><span class="table-time">${escapeHtml(
        formatTime(s.updatedAt)
      )}</span></td>
      </tr>`
    )
    .join("");
}

/* ------------------------------------------------------------------ */
/* Shipment form (shared by Create and Edit)                           */
/* ------------------------------------------------------------------ */

/**
 * Build a shipment form from the <template>.
 * options: { mode: "create" | "edit", prefix, shipment, onSubmit(values), onCancel }
 */
function mountShipmentForm(container, { mode, prefix, shipment = null, onSubmit, onCancel }) {
  const fragment = $("#shipment-form-template").content.cloneNode(true);

  // Give every id a unique prefix so Create and Edit forms can coexist.
  $$("[id]", fragment).forEach((el) => (el.id = `${prefix}-${el.id}`));
  $$("label[for]", fragment).forEach((label) => (label.htmlFor = `${prefix}-${label.htmlFor}`));
  container.replaceChildren(fragment);

  const form = $("form", container);
  const el = (name) => form.elements.namedItem(name);
  fillIcons(form);

  // Select options
  el("serviceType").innerHTML =
    `<option value="">Select a service</option>` +
    SERVICE_TYPES.map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)} (${escapeHtml(s.transit)})</option>`).join("");
  const countryOptions =
    `<option value="">Select a country</option>` +
    COUNTRIES.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  $$("[data-country]", form).forEach((s) => (s.innerHTML = countryOptions));
  const dialOptions = `<option value="">Code</option>` + DIAL_CODES.map((d) => `<option value="${d}">${d}</option>`).join("");
  $$("[data-dial]", form).forEach((s) => (s.innerHTML = dialOptions));

  // Choosing a country fills the matching dialing code, unless it was picked by hand.
  $$("[data-dial]", form).forEach((s) => s.addEventListener("change", () => (s.dataset.touched = "1")));
  $$("[data-country]", form).forEach((countrySelect) =>
    countrySelect.addEventListener("change", () => {
      const dial = el(countrySelect.dataset.country);
      const country = findCountry(countrySelect.value);
      if (country && (!dial.value || !dial.dataset.touched)) dial.value = country.dial;
    })
  );

  // Live kg to lb hint
  const weightHint = $("[data-weight-hint]", form);
  el("weightKg").addEventListener("input", () => {
    const text = formatWeight(el("weightKg").value);
    weightHint.textContent = text ? `= ${text.split("(")[1].replace(")", "")}` : "Enter the weight in kilograms.";
  });

  // Clear a field's error as soon as it is edited.
  form.addEventListener("input", (e) => clearFieldError(e.target));
  form.addEventListener("change", (e) => clearFieldError(e.target));

  if (mode === "edit" && shipment) {
    setFormValues(form, shipment);
    $("[data-submit]", form).textContent = "Save changes";
    $("[data-submit]", form).classList.remove("btn--lg");
    const cancel = $("[data-cancel]", form);
    cancel.hidden = false;
    cancel.addEventListener("click", () => onCancel && onCancel());
  } else {
    el("estimatedDelivery").min = isoDateFromToday(0);
    el("estimatedDelivery").value = isoDateFromToday(5);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = $("[data-form-alert]", form);
    alertEl.hidden = true;

    const errors = validateShipmentForm(form);
    if (errors.length) {
      alertEl.innerHTML = `${icon("alert", { size: 18 })}<span>Check the highlighted fields.</span>`;
      alertEl.hidden = false;
      errors[0].focus();
      errors[0].scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    const submit = $("[data-submit]", form);
    setLoading(submit, true);
    try {
      await onSubmit(readFormValues(form));
      if (mode === "create") {
        form.reset();
        $$("[data-dial]", form).forEach((s) => delete s.dataset.touched);
        el("estimatedDelivery").value = isoDateFromToday(5);
        weightHint.textContent = "Enter the weight in kilograms.";
      }
    } catch (err) {
      alertEl.innerHTML = `${icon("alert", { size: 18 })}<span>${escapeHtml(friendlyError(err))}</span>`;
      alertEl.hidden = false;
    } finally {
      setLoading(submit, false);
    }
  });

  return form;
}

function clearFieldError(input) {
  const field = input?.closest?.(".field");
  if (!field) return;
  field.classList.remove("has-error");
  $$("[aria-invalid]", field).forEach((i) => i.removeAttribute("aria-invalid"));
}

function setFieldError(input, message) {
  const field = input.closest(".field");
  field.classList.add("has-error");
  input.setAttribute("aria-invalid", "true");
  const errorEl = $(".field-error", field);
  if (errorEl) errorEl.textContent = message;
}

/* Returns the invalid inputs (first one gets focus). */
function validateShipmentForm(form) {
  const el = (name) => form.elements.namedItem(name);
  const invalid = [];
  const require = (name, message) => {
    const input = el(name);
    if (!String(input.value).trim()) {
      setFieldError(input, message);
      invalid.push(input);
      return false;
    }
    return true;
  };

  require("description", "Describe the contents.");
  const weight = Number(el("weightKg").value);
  if (!(weight > 0) || weight > 100000) {
    setFieldError(el("weightKg"), "Enter a weight greater than 0 kg.");
    invalid.push(el("weightKg"));
  }
  require("serviceType", "Choose a service type.");
  require("senderName", "Enter the sender's name.");
  checkPhone(form, "senderDial", "senderPhoneLocal", invalid);
  require("senderCountry", "Choose the sender's country.");
  require("receiverName", "Enter the receiver's name.");
  checkPhone(form, "receiverDial", "receiverPhoneLocal", invalid);
  require("receiverStreet", "Enter the street address.");
  require("receiverCity", "Enter the city.");
  require("receiverCountry", "Choose the destination country.");
  require("origin", "Choose or type the origin.");
  require("destination", "Choose or type the destination.");
  if (require("estimatedDelivery", "Choose an estimated delivery date.")) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(el("estimatedDelivery").value)) {
      setFieldError(el("estimatedDelivery"), "Enter a valid date.");
      invalid.push(el("estimatedDelivery"));
    }
  }
  return invalid;
}

function checkPhone(form, dialName, localName, invalid) {
  const dial = form.elements.namedItem(dialName);
  const local = form.elements.namedItem(localName);
  if (!dial.value) {
    setFieldError(local, "Choose a country code.");
    invalid.push(dial);
    return;
  }
  if (!isValidPhone(joinPhone(dial.value, local.value))) {
    setFieldError(local, "Enter a valid phone number, for example 7700 900123.");
    invalid.push(local);
  }
}

function readFormValues(form) {
  const v = (name) => String(form.elements.namedItem(name).value).trim();
  return {
    description: v("description"),
    weightKg: Math.round(Number(v("weightKg")) * 100) / 100,
    serviceType: v("serviceType"),
    senderName: v("senderName"),
    senderPhone: joinPhone(v("senderDial"), v("senderPhoneLocal")),
    senderCountry: v("senderCountry"),
    receiverName: v("receiverName"),
    receiverPhone: joinPhone(v("receiverDial"), v("receiverPhoneLocal")),
    receiverStreet: v("receiverStreet"),
    receiverCity: v("receiverCity"),
    receiverRegion: v("receiverRegion"),
    receiverPostalCode: v("receiverPostalCode"),
    receiverCountry: v("receiverCountry"),
    origin: v("origin"),
    destination: v("destination"),
    estimatedDelivery: v("estimatedDelivery"),
  };
}

function setFormValues(form, s) {
  const set = (name, value) => {
    const input = form.elements.namedItem(name);
    if (input) input.value = value ?? "";
  };
  [
    "description",
    "weightKg",
    "serviceType",
    "senderName",
    "senderCountry",
    "receiverName",
    "receiverStreet",
    "receiverCity",
    "receiverRegion",
    "receiverPostalCode",
    "receiverCountry",
    "origin",
    "destination",
    "estimatedDelivery",
  ].forEach((name) => set(name, s[name]));

  const sender = splitPhone(s.senderPhone, DIAL_CODES);
  set("senderDial", sender.dial);
  set("senderPhoneLocal", sender.number);
  const receiver = splitPhone(s.receiverPhone, DIAL_CODES);
  set("receiverDial", receiver.dial);
  set("receiverPhoneLocal", receiver.number);
  $$("[data-dial]", form).forEach((d) => (d.dataset.touched = "1"));
  form.elements.namedItem("weightKg").dispatchEvent(new Event("input"));
}

/* ------------------------------------------------------------------ */
/* Create shipment                                                     */
/* ------------------------------------------------------------------ */

function initCreateForm() {
  mountShipmentForm($("#create-form-root"), {
    mode: "create",
    prefix: "create",
    onSubmit: async (values) => {
      const id = await createShipment(values);
      showSuccess(id);
    },
  });
}

/* Generate a tracking ID and confirm it is not already used. */
async function generateUniqueTrackingId() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = generateTrackingId();
    const snap = await getDoc(doc(db, "shipments", id));
    if (!snap.exists()) return id;
  }
  throw new Error("Could not generate a unique tracking number. Please try again.");
}

/* Save the shipment and its first update in one batch. */
async function createShipment(values) {
  const trackingId = await generateUniqueTrackingId();
  const batch = writeBatch(db);

  batch.set(doc(db, "shipments", trackingId), {
    ...values,
    trackingId,
    currentStatus: "Label Created",
    currentLocation: values.origin,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(collection(db, "shipments", trackingId, "updates")), {
    status: "Label Created",
    location: values.origin,
    note: "",
    timestamp: serverTimestamp(),
  });

  await batch.commit();
  return trackingId;
}

/* ------------------------------------------------------------------ */
/* Modals                                                              */
/* ------------------------------------------------------------------ */

function openModal(modal) {
  state.lastFocus = document.activeElement;
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  setTimeout(() => $("button, a[href]", modal)?.focus(), 50);
}

function closeModal(modal) {
  modal.classList.remove("is-open");
  modal.setAttribute("aria-hidden", "true");
  state.lastFocus?.focus?.();
}

function initSuccessModal() {
  const modal = $("#success-modal");
  $("#success-copy").addEventListener("click", async () => {
    const ok = await copyToClipboard($("#success-id").textContent);
    toast(ok ? "Tracking number copied" : "Could not copy the tracking number.", ok ? "success" : "error");
  });
  $("#success-manage").addEventListener("click", () => {
    const id = $("#success-id").textContent;
    closeModal(modal);
    window.location.hash = "#shipments";
    openDrawer(id);
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal(modal);
  });
}

function showSuccess(trackingId) {
  $("#success-id").textContent = trackingId;
  $("#success-view").href = trackingUrl(trackingId);
  openModal($("#success-modal"));
}

/* Confirmation dialog. Resolves true if confirmed. */
function confirmDialog({ title, text, confirmLabel = "Delete" }) {
  const modal = $("#confirm-modal");
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = text;
  const ok = $("#confirm-ok");
  const cancel = $("#confirm-cancel");
  ok.textContent = confirmLabel;
  openModal(modal);
  setTimeout(() => cancel.focus(), 60);

  return new Promise((resolve) => {
    const done = (result) => {
      ok.removeEventListener("click", onOk);
      cancel.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onKey, true);
      closeModal(modal);
      resolve(result);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    const onBackdrop = (e) => e.target === modal && done(false);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done(false);
      }
    };
    ok.addEventListener("click", onOk);
    cancel.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
    document.addEventListener("keydown", onKey, true);
  });
}

/* ------------------------------------------------------------------ */
/* Detail panel (drawer)                                               */
/* ------------------------------------------------------------------ */

function initDrawer() {
  const drawer = $("#drawer");
  $("#drawer-close").addEventListener("click", closeDrawer);
  drawer.addEventListener("click", (e) => {
    if (e.target === drawer) closeDrawer();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("#success-modal").classList.contains("is-open")) closeModal($("#success-modal"));
    else if (state.drawerId) closeDrawer();
    else document.body.classList.remove("sidebar-open");
  });

  $("#drawer-copy").addEventListener("click", async () => {
    const ok = await copyToClipboard(state.drawerId);
    toast(ok ? "Tracking number copied" : "Could not copy the tracking number.", ok ? "success" : "error");
  });

  // Hub quick-select chips for the location field
  const locationInput = $("#update-location");
  const chips = $("#location-chips");
  chips.innerHTML = HUBS.map(
    (h) => `<button class="chip" type="button" data-hub="${escapeHtml(h.name)}">${escapeHtml(h.name.replace(" Hub", ""))}</button>`
  ).join("");
  chips.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-hub]");
    if (!chip) return;
    locationInput.value = chip.dataset.hub;
    clearFieldError(locationInput);
    syncChips();
  });
  locationInput.addEventListener("input", () => {
    clearFieldError(locationInput);
    syncChips();
  });

  $("#edit-toggle").addEventListener("click", startEditing);
  $("#delete-shipment").addEventListener("click", deleteCurrentShipment);
}

function syncChips() {
  const value = $("#update-location").value.trim();
  $$("#location-chips .chip").forEach((chip) => chip.classList.toggle("is-active", chip.dataset.hub === value));
}

function openDrawer(id) {
  const s = state.byId.get(id);
  if (!s) {
    toast("That shipment could not be found.", "error");
    return;
  }
  if (state.drawerId && state.drawerId !== id) stopDrawerListener();

  state.drawerId = id;
  state.editing = false;
  state.drawerUpdates = [];
  state.lastFocus = document.activeElement;

  $("#update-location").value = s.currentLocation || "";
  $("#update-note").value = "";
  clearFieldError($("#update-location"));
  syncChips();

  refreshDrawer();
  $("#drawer-timeline").innerHTML = `<li><span class="skeleton skeleton-line" style="width: 80%"></span><span class="skeleton skeleton-line" style="width: 60%"></span></li>`;
  $("#drawer-body").scrollTop = 0;

  const drawer = $("#drawer");
  drawer.classList.add("is-open");
  drawer.setAttribute("aria-hidden", "false");
  document.body.classList.add("drawer-open");
  setTimeout(() => $(".drawer", drawer).focus(), 50);

  // Live updates for this shipment's history
  state.drawerUnsub = onSnapshot(
    query(collection(db, "shipments", id, "updates"), orderBy("timestamp", "desc")),
    (snap) => {
      state.drawerUpdates = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      renderDrawerTimeline();
      renderStageButtons();
    },
    () => {
      $("#drawer-timeline").innerHTML = `<li class="muted">History could not be loaded.</li>`;
    }
  );
}

function stopDrawerListener() {
  if (state.drawerUnsub) state.drawerUnsub();
  state.drawerUnsub = null;
}

function closeDrawer() {
  stopDrawerListener();
  state.drawerId = null;
  state.editing = false;
  const drawer = $("#drawer");
  drawer.classList.remove("is-open");
  drawer.setAttribute("aria-hidden", "true");
  document.body.classList.remove("drawer-open");
  state.lastFocus?.focus?.();
}

/* Re-render the drawer when the shipment changes */
function refreshDrawer() {
  if (!state.drawerId) return;
  const s = state.byId.get(state.drawerId);
  if (!s) {
    if (!state.deleting) toast("This shipment was deleted.", "info");
    closeDrawer();
    return;
  }
  $("#drawer-title").textContent = s.id;
  $("#drawer-badges").innerHTML = `${statusBadge(s.currentStatus)}<span class="badge badge--neutral">${escapeHtml(s.serviceType || "")}</span>`;
  $("#drawer-open-public").href = trackingUrl(s.id);
  renderStageButtons();
  if (!state.editing) renderDetails(s);
}

/* The 7 stages as large buttons, plus the two exception buttons */
function renderStageButtons() {
  const s = state.byId.get(state.drawerId);
  if (!s) return;
  const current = s.currentStatus;
  const reached = progressIndex(current, state.drawerUpdates);
  const exception = isException(current);
  const nextIndex = current === "Delivered" ? -1 : reached + 1;

  $("#stage-grid").innerHTML = STATUS_STAGES.map((stage, i) => {
    const isCurrent = !exception && stage === current;
    const isDone = i < reached || (exception && i === reached);
    const isNext = i === nextIndex;
    const classes = ["stage-btn", isDone && "is-done", isCurrent && "is-current", isNext && "is-next"].filter(Boolean).join(" ");
    const tag = isCurrent ? "Current" : isNext ? "Next" : isDone ? "Done" : "";
    return `<button class="${classes}" type="button" data-status="${escapeHtml(stage)}" ${
      isCurrent ? 'aria-current="step"' : ""
    }>
      <span class="stage-btn-icon">${icon(isDone ? "check" : STATUS_ICONS[stage], { size: 20 })}</span>
      <span class="stage-btn-text">
        <span class="stage-btn-num">Step ${i + 1}</span>
        <span class="stage-btn-label">${escapeHtml(stage)}</span>
      </span>
      ${tag ? `<span class="stage-btn-tag">${tag}</span>` : ""}
    </button>`;
  }).join("");

  $("#exception-row").innerHTML = EXCEPTION_STATUSES.map(
    (status) => `<button class="exception-btn${current === status ? " is-current" : ""}" type="button" data-status="${escapeHtml(status)}">
      ${icon(STATUS_ICONS[status], { size: 18 })}${escapeHtml(status)}${current === status ? '<span class="stage-btn-tag">Current</span>' : ""}
    </button>`
  ).join("");

  $$("#stage-grid [data-status], #exception-row [data-status]").forEach((button) => {
    button.disabled = state.savingStatus;
    button.addEventListener("click", () => updateStatus(button.dataset.status, button));
  });
}

/* One click: update the shipment and add an entry to its history */
async function updateStatus(status, button) {
  const id = state.drawerId;
  const s = state.byId.get(id);
  if (!s || state.savingStatus) return;

  const locationInput = $("#update-location");
  const noteInput = $("#update-note");
  const location = locationInput.value.trim() || s.currentLocation || "";
  if (!location) {
    setFieldError(locationInput, "Choose a hub or type a location first.");
    locationInput.focus();
    return;
  }
  const note = noteInput.value.trim();

  state.savingStatus = true;
  $$("#stage-grid button, #exception-row button").forEach((b) => (b.disabled = true));
  button.classList.add("is-saving");

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "shipments", id), {
      currentStatus: status,
      currentLocation: location,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, "shipments", id, "updates")), {
      status,
      location,
      note,
      timestamp: serverTimestamp(),
    });
    await batch.commit();
    noteInput.value = "";
    locationInput.value = location;
    syncChips();
    toast(`Status updated to ${status}`);
  } catch (err) {
    toast(friendlyError(err), "error");
  } finally {
    state.savingStatus = false;
    renderStageButtons();
  }
}

function renderDrawerTimeline() {
  const list = $("#drawer-timeline");
  if (state.drawerUpdates.length === 0) {
    list.innerHTML = `<li class="muted">No updates yet.</li>`;
    return;
  }
  list.innerHTML = state.drawerUpdates
    .map((u, i) => {
      const classes = ["timeline-item", i === 0 && "is-latest", isException(u.status) && "is-warning"].filter(Boolean).join(" ");
      const note = u.note || STATUS_DESCRIPTIONS[u.status] || "";
      return `<li class="${classes}">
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
}

/* Read-only details */
function renderDetails(s) {
  $("#edit-toggle").hidden = false;
  const address = [s.receiverStreet, [s.receiverCity, s.receiverRegion].filter(Boolean).join(", "), s.receiverPostalCode, s.receiverCountry]
    .filter(Boolean)
    .map(escapeHtml)
    .join("<br />");
  const row = (label, value) => `<div><dt>${label}</dt><dd>${value || '<span class="muted">Not set</span>'}</dd></div>`;

  $("#details-root").innerHTML = `
    <dl class="details-list">
      ${row("Description", escapeHtml(s.description))}
      ${row("Weight", escapeHtml(formatWeight(s.weightKg)))}
      ${row("Route", `${escapeHtml(s.origin)} ${icon("arrowRight", { size: 14 })} ${escapeHtml(s.destination)}`)}
      ${row("Estimated delivery", escapeHtml(formatCalendarDate(s.estimatedDelivery)))}
      ${row("Sender", `${escapeHtml(s.senderName)}<br /><span class="muted">${escapeHtml(s.senderPhone)} · ${escapeHtml(s.senderCountry)}</span>`)}
      ${row("Receiver", `${escapeHtml(s.receiverName)}<br /><span class="muted">${escapeHtml(s.receiverPhone)}</span>`)}
      ${row("Delivery address", address)}
      ${row("Created", escapeHtml(formatDateTime(s.createdAt)))}
      ${row("Last updated", escapeHtml(formatDateTime(s.updatedAt)))}
    </dl>`;
}

function startEditing() {
  const s = state.byId.get(state.drawerId);
  if (!s) return;
  state.editing = true;
  $("#edit-toggle").hidden = true;
  const form = mountShipmentForm($("#details-root"), {
    mode: "edit",
    prefix: "edit",
    shipment: s,
    onSubmit: (values) => saveEdits(s.id, values),
    onCancel: stopEditing,
  });
  form.querySelector("input")?.focus();
}

function stopEditing() {
  state.editing = false;
  const s = state.byId.get(state.drawerId);
  if (s) renderDetails(s);
}

async function saveEdits(id, values) {
  await updateDoc(doc(db, "shipments", id), { ...values, updatedAt: serverTimestamp() });

  toast("Shipment details saved");
  stopEditing();
}

/* Delete the shipment and all of its updates (plus any photo saved by an older version) */
async function deleteCurrentShipment() {
  const id = state.drawerId;
  if (!id) return;
  const confirmed = await confirmDialog({
    title: `Delete ${id}?`,
    text: "The shipment and its full tracking history will be permanently removed. Customers will no longer be able to track it.",
    confirmLabel: "Delete shipment",
  });
  if (!confirmed) return;

  const button = $("#delete-shipment");
  setLoading(button, true);
  state.deleting = true;
  try {
    const updates = await getDocs(collection(db, "shipments", id, "updates"));
    const refs = updates.docs.map((d) => d.ref);

    // Firestore batches hold up to 500 writes; stay well under.
    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(db);
      refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    const final = writeBatch(db);
    final.delete(doc(db, "shipmentImages", id));
    final.delete(doc(db, "shipments", id));
    await final.commit();

    closeDrawer();
    toast(`Shipment ${id} deleted`);
  } catch (err) {
    toast(friendlyError(err), "error");
  } finally {
    state.deleting = false;
    setLoading(button, false);
  }
}
