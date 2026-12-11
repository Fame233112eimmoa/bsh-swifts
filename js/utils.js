/**
 * Shared utilities
 * ----------------
 * Date formatting, tracking ID generation and parsing, image compression,
 * validation, status helpers, clipboard, toasts and friendly error messages.
 */
import { STATUS_STAGES, EXCEPTION_STATUSES, MAX_MULTI_TRACK } from "./config.js";
import { icon } from "./icons.js";

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

/* Escape a value for safe insertion into HTML. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* Read a query string parameter from the current URL. */
export function getParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

export function debounce(fn, wait = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ------------------------------------------------------------------ */
/* Tracking IDs                                                        */
/* ------------------------------------------------------------------ */

/* Letters used in tracking IDs: A-Z without I and O (easy to confuse with 1 and 0). */
const ID_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const TRACKING_ID_PATTERN = /^BSH\d{10}[A-HJ-NP-Z]{2}$/;

/* Generate a random tracking ID such as BSH4829301756QZ. */
export function generateTrackingId() {
  const rand = new Uint32Array(12);
  crypto.getRandomValues(rand);
  let digits = "";
  for (let i = 0; i < 10; i++) digits += String(rand[i] % 10);
  const letters = ID_LETTERS[rand[10] % ID_LETTERS.length] + ID_LETTERS[rand[11] % ID_LETTERS.length];
  return `BSH${digits}${letters}`;
}

/* Uppercase and strip all whitespace, so "bsh 4829 3017 56qz" works. */
export function normalizeTrackingId(value) {
  return String(value ?? "").replace(/\s+/g, "").toUpperCase();
}

export function isValidTrackingId(value) {
  return TRACKING_ID_PATTERN.test(normalizeTrackingId(value));
}

/**
 * Split user input (commas or new lines) into unique, normalized tracking IDs.
 * Returns { ids, truncated } where truncated is true if more than the max were entered.
 */
export function parseTrackingInput(text) {
  const parts = String(text ?? "")
    .split(/[,;\n\r]+/)
    .map(normalizeTrackingId)
    .filter(Boolean);
  const unique = [...new Set(parts)];
  return { ids: unique.slice(0, MAX_MULTI_TRACK), truncated: unique.length > MAX_MULTI_TRACK };
}

/* Build the public tracking page URL (relative to the current site). */
export function trackingUrl(trackingId, absolute = false) {
  const path = `/track.html?id=${encodeURIComponent(trackingId)}`;
  return absolute ? `${window.location.origin}${path}` : path;
}

/* ------------------------------------------------------------------ */
/* Dates and times (shown in the viewer's local time zone)            */
/* ------------------------------------------------------------------ */

const DATE_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const TIME_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const WEEKDAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "long" });

/* Convert a Firestore Timestamp, Date, number or ISO string into a Date (or null). */
export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value) ? null : value;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  const d = new Date(value);
  return isNaN(d) ? null : d;
}

/* "Dec 11, 2026" */
export function formatDate(value) {
  const d = toDate(value);
  return d ? DATE_FMT.format(d) : "";
}

/* "3:45 PM EST" (time zone abbreviation of the viewer) */
export function formatTime(value) {
  const d = toDate(value);
  return d ? TIME_FMT.format(d) : "";
}

/* "Dec 11, 2026, 3:45 PM EST" */
export function formatDateTime(value) {
  const d = toDate(value);
  return d ? `${DATE_FMT.format(d)}, ${TIME_FMT.format(d)}` : "";
}

/**
 * Format a calendar date stored as "YYYY-MM-DD" (e.g. estimated delivery).
 * It is a calendar day, not a moment in time, so it is never shifted by time zone.
 */
export function formatCalendarDate(isoDate, { withWeekday = false } = {}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ""));
  if (!m) return "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return withWeekday ? `${WEEKDAY_FMT.format(d)}, ${DATE_FMT.format(d)}` : DATE_FMT.format(d);
}

/* Today's date (local) as "YYYY-MM-DD", optionally offset by a number of days. */
export function isoDateFromToday(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ------------------------------------------------------------------ */
/* Units                                                               */
/* ------------------------------------------------------------------ */

const KG_TO_LB = 2.20462;

/* "2.5 kg (5.5 lb)" */
export function formatWeight(kg) {
  const n = Number(kg);
  if (!isFinite(n) || n <= 0) return "";
  const fmt = (v) => v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 2 : 1 });
  return `${fmt(n)} kg (${fmt(n * KG_TO_LB)} lb)`;
}

/* "245 KB" */
export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/* USD formatting, for any prices shown on the site. */
export function formatUSD(amount) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(amount) || 0);
}

/* ------------------------------------------------------------------ */
/* Image compression (browser canvas, no external service)            */
/* ------------------------------------------------------------------ */

const MAX_IMAGE_BYTES = 700 * 1024;

/* Approximate binary size of a base64 data URL. */
export function dataUrlBytes(dataUrl) {
  const base64 = dataUrl.split(",")[1] || "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image could not be read. Try a JPEG or PNG file."));
    };
    img.src = url;
  });
}

/**
 * Resize and compress an image file to a JPEG data URL.
 * - Longest side at most `maxSide` px (default 1000)
 * - JPEG quality starts at 0.7 and steps down until the file is under 700 KB
 * - If quality alone is not enough, the image is scaled down further
 * Returns { dataUrl, bytes, width, height, quality }.
 */
export async function compressImage(file, { maxSide = 1000, startQuality = 0.7, maxBytes = MAX_IMAGE_BYTES } = {}) {
  if (!file || !file.type || !file.type.startsWith("image/")) {
    throw new Error("Please choose an image file (JPEG, PNG or WebP).");
  }
  const img = await loadImageFromFile(file);
  const longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
  let scale = Math.min(1, maxSide / longest);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    // White background so transparent PNGs do not turn black as JPEG.
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let quality = startQuality;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrlBytes(dataUrl) > maxBytes && quality > 0.3) {
      quality = Math.round((quality - 0.1) * 10) / 10;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    const bytes = dataUrlBytes(dataUrl);
    if (bytes <= maxBytes) {
      return { dataUrl, bytes, width: canvas.width, height: canvas.height, quality };
    }
    scale *= 0.8; // still too large: shrink dimensions and try again
  }
  throw new Error("This image is too large to compress under 700 KB. Try a smaller photo.");
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? "").trim());
}

/* Basic international phone check: "+" country code then 6 to 15 digits in total. */
export function isValidPhone(value) {
  const v = String(value ?? "").trim();
  if (!/^\+\d{1,4}[\d\s().-]*$/.test(v)) return false;
  const digits = v.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

/* Combine a dialing code and local number into "+44 7700 900123". */
export function joinPhone(dial, number) {
  const local = String(number ?? "").trim().replace(/^\+/, "");
  if (!local) return "";
  return `${dial} ${local}`.trim();
}

/* Split "+44 7700 900123" back into { dial, number } using the known dialing codes. */
export function splitPhone(phone, dialCodes) {
  const v = String(phone ?? "").trim();
  const sorted = [...dialCodes].sort((a, b) => b.length - a.length);
  const match = sorted.find((code) => v.startsWith(code));
  if (!match) return { dial: "", number: v };
  return { dial: match, number: v.slice(match.length).trim() };
}

/* ------------------------------------------------------------------ */
/* Shipment status helpers                                             */
/* ------------------------------------------------------------------ */

export function isException(status) {
  return EXCEPTION_STATUSES.includes(status);
}

export function stageIndex(status) {
  return STATUS_STAGES.indexOf(status);
}

/**
 * Work out which of the 7 stages a shipment has reached.
 * For exception statuses, use the most recent main stage in its update history.
 * `updates` must be sorted newest first.
 */
export function progressIndex(currentStatus, updates = []) {
  const direct = stageIndex(currentStatus);
  if (direct >= 0) return direct;
  const lastMain = updates.find((u) => stageIndex(u.status) >= 0);
  if (lastMain) return stageIndex(lastMain.status);
  if (currentStatus === "Delivery Attempted") return stageIndex("Out for Delivery");
  return 0;
}

/* CSS modifier for a status badge. */
export function statusTone(status) {
  if (isException(status)) return "warning";
  if (status === "Delivered") return "success";
  if (status === "Label Created") return "neutral";
  return "active";
}

/* Status badge HTML. */
export function statusBadge(status) {
  const s = status || "Unknown";
  return `<span class="badge badge--${statusTone(s)}"><span class="badge-dot" aria-hidden="true"></span>${escapeHtml(s)}</span>`;
}

/* ------------------------------------------------------------------ */
/* Clipboard                                                           */
/* ------------------------------------------------------------------ */

export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy method */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Toast notifications                                                 */
/* ------------------------------------------------------------------ */

let toastRegion = null;

/**
 * Show a short notification at the bottom of the screen.
 * type: "success" | "error" | "info"
 */
export function toast(message, type = "success", duration = 3200) {
  if (!toastRegion) {
    toastRegion = document.createElement("div");
    toastRegion.className = "toast-region";
    toastRegion.setAttribute("role", "status");
    toastRegion.setAttribute("aria-live", "polite");
    document.body.appendChild(toastRegion);
  }
  const iconName = type === "error" ? "alert" : type === "info" ? "info" : "check";
  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.innerHTML = `<span class="toast-icon">${icon(iconName, { size: 18 })}</span><span>${escapeHtml(message)}</span>`;
  toastRegion.appendChild(el);
  requestAnimationFrame(() => el.classList.add("is-visible"));
  setTimeout(() => {
    el.classList.remove("is-visible");
    setTimeout(() => el.remove(), 300);
  }, duration);
}

/* ------------------------------------------------------------------ */
/* Friendly error messages                                             */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES = {
  // Authentication
  "auth/invalid-email": "Enter a valid email address.",
  "auth/missing-email": "Enter your email address.",
  "auth/user-disabled": "This account has been disabled. Contact support for help.",
  "auth/user-not-found": "Email or password is incorrect.",
  "auth/wrong-password": "Email or password is incorrect.",
  "auth/invalid-credential": "Email or password is incorrect.",
  "auth/invalid-login-credentials": "Email or password is incorrect.",
  "auth/email-already-in-use": "An account with this email already exists. Try logging in.",
  "auth/weak-password": "Use a password with at least 8 characters.",
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes and try again.",
  "auth/network-request-failed": "Network error. Check your connection and try again.",
  "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups and try again.",
  "auth/popup-closed-by-user": "The sign-in window was closed before finishing.",
  "auth/cancelled-popup-request": "The sign-in window was closed before finishing.",
  "auth/unauthorized-domain": "This domain is not authorized for sign-in yet. Add it in Firebase Authentication settings.",
  "auth/account-exists-with-different-credential": "An account already exists with this email. Log in with your password instead.",
  "auth/operation-not-allowed": "This sign-in method is not enabled.",
  // Firestore
  "permission-denied": "You do not have permission to do that.",
  unavailable: "The service is temporarily unavailable. Check your connection and try again.",
  "deadline-exceeded": "The request took too long. Please try again.",
  "resource-exhausted": "Too many requests right now. Please try again shortly.",
  "invalid-argument": "Some of the information is not valid. Check the form and try again.",
  "not-found": "We could not find that record.",
};

export function friendlyError(error, fallback = "Something went wrong. Please try again.") {
  if (!error) return fallback;
  return ERROR_MESSAGES[error.code] || (error.code ? fallback : error.message || fallback);
}
