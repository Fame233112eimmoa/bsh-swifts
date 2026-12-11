/**
 * Admin login (admin/login.html)
 * ------------------------------
 * Email/password sign-in, then checks admins/{uid}.
 * Anyone without an admin document is signed out and shown "Access denied".
 */
import { observeUser, logInWithEmail, logout, checkIsAdmin } from "./auth.js";
import { logoHtml } from "./layout.js";
import { icon } from "./icons.js";
import { isValidEmail, friendlyError, escapeHtml, getParam } from "./utils.js";

const form = document.getElementById("admin-login-form");
const email = document.getElementById("admin-email");
const password = document.getElementById("admin-password");
const submit = document.getElementById("admin-submit");
const alertEl = document.getElementById("admin-alert");

const DENIED = "Access denied. This account does not have admin access.";

document.getElementById("admin-login-brand").innerHTML = logoHtml();

let busy = false;

if (getParam("denied")) showAlert(DENIED);

// Already signed in as an admin? Go to the dashboard.
observeUser(async (user) => {
  if (!user || busy) return;
  try {
    if (await checkIsAdmin(user)) window.location.replace("/admin/index.html");
  } catch {
    /* stay on the login page */
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  showAlert("");
  setFieldError(email, isValidEmail(email.value) ? "" : "Enter a valid email address.");
  setFieldError(password, password.value ? "" : "Enter your password.");
  if (!isValidEmail(email.value) || !password.value) return;

  busy = true;
  setLoading(true);
  try {
    const user = await logInWithEmail(email.value.trim(), password.value);
    const isAdmin = await checkIsAdmin(user);
    if (!isAdmin) {
      await logout();
      showAlert(DENIED);
      setLoading(false);
      busy = false;
      return;
    }
    window.location.replace("/admin/index.html");
  } catch (err) {
    showAlert(friendlyError(err));
    setLoading(false);
    busy = false;
  }
});

function setLoading(loading) {
  submit.disabled = loading;
  submit.classList.toggle("is-loading", loading);
}

function setFieldError(input, message) {
  const field = input.closest(".field");
  field.classList.toggle("has-error", Boolean(message));
  input.setAttribute("aria-invalid", message ? "true" : "false");
  field.querySelector(".field-error").textContent = message;
}

function showAlert(message) {
  alertEl.hidden = !message;
  if (!message) return;
  alertEl.className = "alert alert--error";
  alertEl.innerHTML = `${icon("alert", { size: 18 })}<span>${escapeHtml(message)}</span>`;
}
