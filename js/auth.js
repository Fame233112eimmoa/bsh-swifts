/**
 * Customer authentication
 * -----------------------
 * Core helpers (observe user, sign up, log in, Google sign-in, log out, reset)
 * plus the page logic for login.html and signup.html.
 */
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";
import { icon, GOOGLE_G } from "./icons.js";
import { isValidEmail, friendlyError, escapeHtml } from "./utils.js";

/* ------------------------------------------------------------------ */
/* Core helpers                                                        */
/* ------------------------------------------------------------------ */

/* Subscribe to sign-in state. Returns an unsubscribe function. */
export function observeUser(callback) {
  return onAuthStateChanged(auth, callback);
}

/* Resolve once with the current user (or null) after Firebase restores the session. */
export function getCurrentUser() {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => {
      unsub();
      resolve(user);
    });
  });
}

/* Create users/{uid} if it does not exist yet. */
export async function ensureUserDoc(user, fullName) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      fullName: fullName || user.displayName || "",
      email: user.email || "",
      createdAt: serverTimestamp(),
    });
  }
}

export async function signUpWithEmail(fullName, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName: fullName });
  await ensureUserDoc(cred.user, fullName);
  return cred.user;
}

export async function logInWithEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  await ensureUserDoc(cred.user);
  return cred.user;
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email);
}

export function logout() {
  return signOut(auth);
}

/**
 * True if admins/{uid} exists for this user.
 * Permission errors count as "not an admin"; network errors are re-thrown
 * so the caller can show a connection message instead of "Access denied".
 */
export async function checkIsAdmin(user) {
  if (!user) return false;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch (err) {
    if (err?.code === "permission-denied") return false;
    throw err;
  }
}

/**
 * Save a tracked shipment to the signed-in user's history.
 * Does nothing for visitors without an account. Never throws.
 */
export async function recordTrackingHistory(trackingId) {
  try {
    const user = auth.currentUser || (await getCurrentUser());
    if (!user) return;
    await setDoc(doc(db, "users", user.uid, "history", trackingId), {
      trackingId,
      lastViewedAt: serverTimestamp(),
    });
  } catch {
    /* History is a convenience; tracking still works if saving fails. */
  }
}

/* ------------------------------------------------------------------ */
/* Shared form helpers for the auth pages                              */
/* ------------------------------------------------------------------ */

/* Only allow redirects to paths on this site (prevents open redirects). */
function safeNext(fallback = "/dashboard.html") {
  const next = new URLSearchParams(window.location.search).get("next");
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/admin")) return next;
  return fallback;
}

function setFieldError(input, message) {
  const field = input.closest(".field");
  const errorEl = field.querySelector(".field-error");
  field.classList.toggle("has-error", Boolean(message));
  input.setAttribute("aria-invalid", message ? "true" : "false");
  if (errorEl) errorEl.textContent = message || "";
}

function clearErrors(form) {
  form.querySelectorAll(".field").forEach((f) => f.classList.remove("has-error"));
  form.querySelectorAll("[aria-invalid]").forEach((i) => i.setAttribute("aria-invalid", "false"));
}

function showAlert(el, message, type = "error") {
  if (!message) {
    el.hidden = true;
    return;
  }
  const iconName = type === "success" ? "check" : type === "info" ? "info" : "alert";
  el.className = `alert alert--${type}`;
  el.innerHTML = `${icon(iconName, { size: 18 })}<span>${escapeHtml(message)}</span>`;
  el.hidden = false;
}

function setLoading(button, loading) {
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
}

/* Show / hide password buttons */
function initPasswordToggles(root) {
  root.querySelectorAll("[data-toggle-password]").forEach((btn) => {
    const input = document.getElementById(btn.dataset.togglePassword);
    btn.innerHTML = icon("eye", { size: 18 });
    btn.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.innerHTML = icon(show ? "eyeOff" : "eye", { size: 18 });
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });
}

/* True while a sign-in is in progress, so the "already signed in" redirect
   does not fire before the users/{uid} document has been written. */
let authBusy = false;

/* Google button: shared by login and signup */
function initGoogleButton(button, alertEl, onSuccess) {
  button.innerHTML = `${GOOGLE_G}<span>Continue with Google</span>`;
  button.addEventListener("click", async () => {
    showAlert(alertEl, "");
    authBusy = true;
    setLoading(button, true);
    try {
      await signInWithGoogle();
      onSuccess();
    } catch (err) {
      // Closing the popup is a normal choice, not an error worth shouting about.
      if (err?.code !== "auth/popup-closed-by-user" && err?.code !== "auth/cancelled-popup-request") {
        showAlert(alertEl, friendlyError(err));
      }
      authBusy = false;
      setLoading(button, false);
    }
  });
}

/* ------------------------------------------------------------------ */
/* login.html                                                          */
/* ------------------------------------------------------------------ */

export function initLoginPage() {
  const form = document.getElementById("login-form");
  const email = document.getElementById("login-email");
  const password = document.getElementById("login-password");
  const submit = document.getElementById("login-submit");
  const alertEl = document.getElementById("login-alert");
  const resetBtn = document.getElementById("forgot-password");
  const signupLink = document.getElementById("signup-link");

  const goNext = () => window.location.replace(safeNext());
  signupLink.href = `/signup.html${window.location.search}`;
  initPasswordToggles(form);

  // Already signed in? Go straight to the dashboard (or the requested page).
  observeUser((user) => {
    if (user && !authBusy) goNext();
  });

  initGoogleButton(document.getElementById("google-btn"), alertEl, goNext);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    showAlert(alertEl, "");

    let valid = true;
    if (!isValidEmail(email.value)) {
      setFieldError(email, "Enter a valid email address.");
      valid = false;
    }
    if (!password.value) {
      setFieldError(password, "Enter your password.");
      valid = false;
    }
    if (!valid) {
      form.querySelector("[aria-invalid='true']")?.focus();
      return;
    }

    authBusy = true;
    setLoading(submit, true);
    try {
      await logInWithEmail(email.value.trim(), password.value);
      goNext();
    } catch (err) {
      authBusy = false;
      showAlert(alertEl, friendlyError(err));
      setLoading(submit, false);
    }
  });

  // Password reset uses the email typed in the form.
  resetBtn.addEventListener("click", async () => {
    clearErrors(form);
    if (!isValidEmail(email.value)) {
      setFieldError(email, "Enter your email address first, then select Forgot password.");
      email.focus();
      return;
    }
    resetBtn.disabled = true;
    try {
      await resetPassword(email.value.trim());
      showAlert(alertEl, `If an account exists for ${email.value.trim()}, a reset link is on its way. Check your inbox.`, "success");
    } catch (err) {
      if (err?.code === "auth/user-not-found") {
        // Same message either way, so the form does not reveal which emails have accounts.
        showAlert(alertEl, `If an account exists for ${email.value.trim()}, a reset link is on its way. Check your inbox.`, "success");
      } else {
        showAlert(alertEl, friendlyError(err));
      }
    } finally {
      resetBtn.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ */
/* signup.html                                                         */
/* ------------------------------------------------------------------ */

function passwordStrength(value) {
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score++;
  if (/\d/.test(value)) score++;
  if (/[^A-Za-z0-9]/.test(value)) score++;
  return Math.min(score, 4);
}

export function initSignupPage() {
  const form = document.getElementById("signup-form");
  const name = document.getElementById("signup-name");
  const email = document.getElementById("signup-email");
  const password = document.getElementById("signup-password");
  const confirm = document.getElementById("signup-confirm");
  const submit = document.getElementById("signup-submit");
  const alertEl = document.getElementById("signup-alert");
  const meter = document.getElementById("password-meter");
  const loginLink = document.getElementById("login-link");

  const goNext = () => window.location.replace(safeNext());
  loginLink.href = `/login.html${window.location.search}`;
  initPasswordToggles(form);

  observeUser((user) => {
    if (user && !authBusy) goNext();
  });

  initGoogleButton(document.getElementById("google-btn"), alertEl, goNext);

  // Live password strength bar
  const colors = ["#C9CCC8", "#D9B46A", "#C4DF3A", "#B2CC2C", "#5A7410"];
  password.addEventListener("input", () => {
    const score = password.value ? passwordStrength(password.value) : 0;
    meter.style.width = `${password.value ? (score + 1) * 20 : 0}%`;
    meter.style.backgroundColor = colors[score];
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    showAlert(alertEl, "");

    let valid = true;
    if (name.value.trim().length < 2) {
      setFieldError(name, "Enter your full name.");
      valid = false;
    }
    if (!isValidEmail(email.value)) {
      setFieldError(email, "Enter a valid email address.");
      valid = false;
    }
    if (password.value.length < 8) {
      setFieldError(password, "Use at least 8 characters.");
      valid = false;
    }
    if (confirm.value !== password.value || !confirm.value) {
      setFieldError(confirm, "Passwords do not match.");
      valid = false;
    }
    if (!valid) {
      form.querySelector("[aria-invalid='true']")?.focus();
      return;
    }

    authBusy = true;
    setLoading(submit, true);
    try {
      await signUpWithEmail(name.value.trim(), email.value.trim(), password.value);
      goNext();
    } catch (err) {
      authBusy = false;
      showAlert(alertEl, friendlyError(err));
      setLoading(submit, false);
    }
  });
}
