/**
 * Shared customer-side layout: top navigation and footer.
 * Pages include <header id="site-header"></header> and <footer id="site-footer"></footer>
 * and call initLayout(). Brand and contact details come from config.js.
 */
import { BRAND } from "./config.js";
import { icon, logoMark } from "./icons.js";
import { observeUser, logout } from "./auth.js";
import { toast, friendlyError } from "./utils.js";
import { initChatWidget } from "./chat-widget.js";

/* Logo markup (mark + wordmark). `inverse` is used on the dark footer. */
export function logoHtml({ inverse = false, href = "/index.html" } = {}) {
  return `<a class="logo${inverse ? " logo--inverse" : ""}" href="${href}" aria-label="${BRAND.name} home">
    ${logoMark(32)}
    <span class="logo-word"><strong>${BRAND.nameBold}</strong> ${BRAND.nameRegular}</span>
  </a>`;
}

function headerHtml() {
  return `
  <div class="container nav">
    ${logoHtml()}
    <button class="nav-toggle icon-btn" type="button" aria-expanded="false" aria-controls="nav-menu" aria-label="Open menu">
      <span class="nav-toggle-open">${icon("menu", { size: 22 })}</span>
      <span class="nav-toggle-close">${icon("x", { size: 22 })}</span>
    </button>
    <nav id="nav-menu" class="nav-menu" aria-label="Main">
      <ul class="nav-links">
        <li><a href="/index.html#track" data-nav="track">Track</a></li>
        <li><a href="/index.html#services" data-nav="services">Services</a></li>
        <li><a href="/index.html#support" data-nav="support">Support</a></li>
      </ul>
      <div class="nav-auth" data-auth-slot aria-live="polite"></div>
    </nav>
  </div>`;
}

function footerHtml() {
  return `
  <div class="container footer-grid">
    <div class="footer-brand">
      ${logoHtml({ inverse: true })}
      <p class="footer-tagline">${BRAND.tagline}</p>
    </div>
    <nav class="footer-col" aria-label="Footer">
      <h2 class="footer-heading">Company</h2>
      <ul class="footer-links">
        <li><a href="/index.html#track">Track</a></li>
        <li><a href="/index.html#ship">Ship</a></li>
        <li><a href="/index.html#support">Support</a></li>
        <li><a href="/privacy.html">Privacy</a></li>
        <li><a href="/terms.html">Terms</a></li>
      </ul>
    </nav>
    <div class="footer-col">
      <h2 class="footer-heading">Global support</h2>
      <ul class="footer-contact">
        <li>${icon("mail", { size: 18 })}<a href="mailto:${BRAND.supportEmail}">${BRAND.supportEmail}</a></li>
        <li>${icon("phone", { size: 18 })}<a href="tel:${BRAND.supportPhone.replace(/[^\d+]/g, "")}">${BRAND.supportPhone}</a></li>
        <li>${icon("clock", { size: 18 })}<span>${BRAND.supportHours}</span></li>
      </ul>
    </div>
  </div>
  <div class="container footer-bottom">
    <p>&copy; ${BRAND.year} ${BRAND.name}. All rights reserved.</p>
  </div>`;
}

/* Render the auth area of the navbar for a signed-in or signed-out visitor. */
function renderAuthSlot(slot, user) {
  if (user) {
    slot.innerHTML = `
      <a class="btn btn--secondary btn--sm" href="/dashboard.html">${icon("package", { size: 18 })}My Shipments</a>
      <button class="btn btn--ghost btn--sm" type="button" data-logout>${icon("logOut", { size: 18 })}Log out</button>`;
    slot.querySelector("[data-logout]").addEventListener("click", async () => {
      try {
        await logout();
        window.location.href = "/index.html";
      } catch (err) {
        toast(friendlyError(err), "error");
      }
    });
  } else {
    slot.innerHTML = `
      <a class="btn btn--ghost btn--sm" href="/login.html">Log in</a>
      <a class="btn btn--primary btn--sm" href="/signup.html">Sign up</a>`;
  }
  slot.classList.add("is-ready");
}

/**
 * Insert header and footer, wire up the mobile menu and auth links.
 * Returns nothing; pages that need the user should call observeUser themselves.
 */
export function initLayout() {
  const header = document.getElementById("site-header");
  const footer = document.getElementById("site-footer");

  if (header) {
    header.classList.add("site-header");
    header.innerHTML = headerHtml();

    const toggle = header.querySelector(".nav-toggle");
    const menu = header.querySelector(".nav-menu");
    const setOpen = (open) => {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      header.classList.toggle("is-open", open);
      document.body.classList.toggle("nav-open", open);
    };
    toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
    // Close the mobile menu after following a link.
    menu.addEventListener("click", (e) => {
      if (e.target.closest("a")) setOpen(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") setOpen(false);
    });
    // Close the dropdown when tapping anywhere outside the header.
    document.addEventListener("click", (e) => {
      if (header.classList.contains("is-open") && !header.contains(e.target)) setOpen(false);
    });

    // Light shadow once scrolled. On the homepage, use the dark glass look
    // while the header is still over the hero photo.
    const photoHero = document.querySelector(".hero--photo");
    const onScroll = () => {
      header.classList.toggle("is-scrolled", window.scrollY > 4);
      if (photoHero) {
        const overHero = photoHero.getBoundingClientRect().bottom > header.offsetHeight;
        header.classList.toggle("is-over-hero", overHero);
      }
    };
    window.addEventListener("resize", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    const slot = header.querySelector("[data-auth-slot]");
    observeUser((user) => renderAuthSlot(slot, user));
  }

  if (footer) {
    footer.classList.add("site-footer");
    footer.innerHTML = footerHtml();
  }

  // Floating help and chat button on every customer page.
  initChatWidget();
}
