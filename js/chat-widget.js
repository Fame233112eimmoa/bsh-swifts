/**
 * Floating help and chat widget (customer pages)
 * ---------------------------------------------
 * Help view: instant answers. Visitors can pick a suggested question, type a
 * question, or type a tracking number to see its status right in the panel.
 *
 * Team view: live chat with BSH Swifts staff, stored in Firestore:
 *   chats/{uid}                  one conversation per signed-in customer
 *   chats/{uid}/messages/{auto}  { sender: "customer" | "admin", text, createdAt }
 * Admins answer from the Messages view in the admin panel. Live chat needs an
 * account so every conversation belongs to a known customer.
 */
import {
  doc,
  getDoc,
  updateDoc,
  collection,
  query,
  orderBy,
  limitToLast,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { BRAND, SERVICE_TYPES } from "./config.js";
import { icon, logoMark } from "./icons.js";
import { observeUser } from "./auth.js";
import {
  escapeHtml,
  isValidTrackingId,
  trackingUrl,
  statusBadge,
  formatDate,
  formatTime,
  formatCalendarDate,
  toDate,
  friendlyError,
} from "./utils.js";
import { HELP_TOPICS, SUGGESTED_TOPIC_IDS, HUMAN_KEYWORDS, SERVICE_KEYWORDS } from "./help-content.js";

const MAX_MESSAGE = 1000;
const RESUME_KEY = "bsh-chat-resume";
const TRACKING_IN_TEXT = /BSH\d{10}[A-HJ-NP-Z]{2}/;

const state = {
  open: false,
  view: "help", // "help" | "team"
  user: undefined, // undefined until Firebase restores the session
  chat: null,
  chatLoaded: false,
  chatUnsub: null,
  messages: [],
  messagesLoaded: false,
  messagesError: null,
  messagesUnsub: null,
  sending: false,
  helpStarted: false,
};

let el = {};

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

export function initChatWidget() {
  if (document.getElementById("chatw")) return;

  const root = document.createElement("div");
  root.className = "chatw";
  root.id = "chatw";
  root.innerHTML = `
    <section class="chatw-panel" id="chatw-panel" role="dialog" aria-labelledby="chatw-title" hidden>
      <header class="chatw-head">
        <button class="chatw-icon-btn" type="button" data-chatw-back aria-label="Back to help" hidden>${icon("chevronLeft", { size: 20 })}</button>
        <span class="chatw-avatar" aria-hidden="true">${logoMark(32)}</span>
        <div class="chatw-head-text">
          <h2 class="chatw-title" id="chatw-title">${BRAND.name} Help</h2>
          <p class="chatw-sub" data-chatw-sub>Instant answers, any time</p>
        </div>
        <button class="chatw-icon-btn" type="button" data-chatw-close aria-label="Close help">${icon("x", { size: 20 })}</button>
      </header>
      <div class="chatw-body" data-chatw-body="help" role="log" aria-live="polite" aria-label="Help conversation"></div>
      <div class="chatw-body" data-chatw-body="team" role="log" aria-live="polite" aria-label="Conversation with our team" hidden></div>
      <form class="chatw-composer" data-chatw-form novalidate>
        <label class="visually-hidden" for="chatw-input">Message</label>
        <textarea class="chatw-input" id="chatw-input" rows="1" maxlength="${MAX_MESSAGE}" placeholder="Type a question or tracking number" autocomplete="off"></textarea>
        <button class="chatw-send" type="submit" aria-label="Send">${icon("send", { size: 18 })}</button>
      </form>
    </section>
    <button class="chatw-launcher" type="button" aria-controls="chatw-panel" aria-expanded="false" aria-label="Open help and chat">
      <span class="chatw-launcher-icon chatw-launcher-open">${icon("messageCircle", { size: 24 })}</span>
      <span class="chatw-launcher-icon chatw-launcher-close">${icon("x", { size: 24 })}</span>
      <span class="chatw-badge" data-chatw-badge hidden><span class="visually-hidden">New reply from our team</span></span>
    </button>`;
  document.body.appendChild(root);
  document.body.classList.add("has-chatw");

  el = {
    root,
    panel: root.querySelector(".chatw-panel"),
    launcher: root.querySelector(".chatw-launcher"),
    badge: root.querySelector("[data-chatw-badge]"),
    back: root.querySelector("[data-chatw-back]"),
    close: root.querySelector("[data-chatw-close]"),
    sub: root.querySelector("[data-chatw-sub]"),
    help: root.querySelector('[data-chatw-body="help"]'),
    team: root.querySelector('[data-chatw-body="team"]'),
    form: root.querySelector("[data-chatw-form]"),
    input: root.querySelector("#chatw-input"),
    send: root.querySelector(".chatw-send"),
  };

  el.launcher.addEventListener("click", () => setOpen(!state.open));
  el.close.addEventListener("click", () => setOpen(false));
  el.back.addEventListener("click", () => setView("help"));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) setOpen(false);
  });

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitComposer();
  });
  el.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitComposer();
    }
  });
  el.input.addEventListener("input", autosize);

  // Buttons inside the conversation (suggestions, talk to team, log in).
  root.addEventListener("click", onActionClick);

  observeUser((user) => {
    const changed = (state.user?.uid || null) !== (user?.uid || null);
    state.user = user;
    if (changed) watchChat();
    if (state.view === "team") renderTeam();

    // Returning from the login page after choosing "Talk to our team".
    if (user && !isAuthPage() && sessionStorage.getItem(RESUME_KEY)) {
      sessionStorage.removeItem(RESUME_KEY);
      setOpen(true);
      setView("team");
    }
  });
}

function isAuthPage() {
  return /\/(login|signup)(\.html)?$/.test(window.location.pathname);
}

function setOpen(open) {
  state.open = open;
  el.panel.hidden = !open;
  el.root.classList.toggle("is-open", open);
  el.launcher.setAttribute("aria-expanded", String(open));
  el.launcher.setAttribute("aria-label", open ? "Close help and chat" : "Open help and chat");
  if (open) {
    if (!state.helpStarted) startHelp();
    if (state.view === "team") {
      watchMessages();
      markReadIfNeeded();
    }
    updateBadge();
    // Focus the message box on larger screens; on phones it would pop the keyboard.
    if (window.matchMedia("(min-width: 600px)").matches && !el.form.hidden) el.input.focus();
    scrollToEnd();
  } else {
    el.launcher.focus();
  }
}

function setView(view) {
  state.view = view;
  const team = view === "team";
  el.help.hidden = team;
  el.team.hidden = !team;
  el.back.hidden = !team;
  el.sub.textContent = team ? BRAND.supportHours : "Instant answers, any time";
  el.input.placeholder = team ? "Write a message" : "Type a question or tracking number";
  if (team) {
    watchMessages();
    renderTeam();
    markReadIfNeeded();
  } else {
    el.form.hidden = false;
  }
  updateBadge();
  scrollToEnd();
  if (window.matchMedia("(min-width: 600px)").matches && !el.form.hidden) el.input.focus();
}

function autosize() {
  el.input.style.height = "auto";
  el.input.style.height = `${Math.min(el.input.scrollHeight, 120)}px`;
}

function scrollToEnd() {
  const body = state.view === "team" ? el.team : el.help;
  requestAnimationFrame(() => {
    body.scrollTop = body.scrollHeight;
  });
}

function submitComposer() {
  const text = el.input.value.trim();
  if (!text || state.sending) return;
  if (state.view === "team") {
    sendTeamMessage(text);
  } else {
    el.input.value = "";
    autosize();
    answer(text);
  }
}

function onActionClick(e) {
  const btn = e.target.closest("[data-chatw-action]");
  if (!btn) return;
  const action = btn.dataset.chatwAction;
  if (action === "topic") {
    const topic = HELP_TOPICS.find((t) => t.id === btn.dataset.topic);
    if (topic) {
      addHelpBubble("user", escapeHtml(topic.question));
      replyWithTopic(topic);
    }
  } else if (action === "team") {
    setView("team");
  } else if (action === "more") {
    addSuggestions("Here are some common questions.");
  } else if (action === "login") {
    sessionStorage.setItem(RESUME_KEY, "1");
  }
}

/* ------------------------------------------------------------------ */
/* Help view: instant answers                                          */
/* ------------------------------------------------------------------ */

function startHelp() {
  state.helpStarted = true;
  addHelpBubble(
    "bot",
    "Hi, how can we help? Ask a question, or enter a tracking number to see where your package is."
  );
  addSuggestions();
}

function addHelpBubble(from, html) {
  const row = document.createElement("div");
  row.className = `chatw-row chatw-row--${from === "user" ? "out" : "in"}`;
  row.innerHTML = `<div class="chatw-bubble">${html}</div>`;
  el.help.appendChild(row);
  scrollToEnd();
  return row;
}

function chipsHtml(topicIds, { withTeam = true, withMore = false } = {}) {
  const topics = topicIds.map((id) => HELP_TOPICS.find((t) => t.id === id)).filter(Boolean);
  return `<div class="chatw-chips">
    ${topics
      .map(
        (t) =>
          `<button class="chatw-chip" type="button" data-chatw-action="topic" data-topic="${t.id}">${escapeHtml(t.question)}</button>`
      )
      .join("")}
    ${withMore ? `<button class="chatw-chip" type="button" data-chatw-action="more">Other questions</button>` : ""}
    ${withTeam ? `<button class="chatw-chip chatw-chip--primary" type="button" data-chatw-action="team">${icon("headphones", { size: 16 })}Talk to our team</button>` : ""}
  </div>`;
}

function addSuggestions(lead) {
  if (lead) addHelpBubble("bot", escapeHtml(lead));
  const row = document.createElement("div");
  row.className = "chatw-row chatw-row--chips";
  row.innerHTML = chipsHtml(SUGGESTED_TOPIC_IDS);
  el.help.appendChild(row);
  scrollToEnd();
}

function addFollowUps() {
  const row = document.createElement("div");
  row.className = "chatw-row chatw-row--chips";
  row.innerHTML = chipsHtml([], { withMore: true });
  el.help.appendChild(row);
  scrollToEnd();
}

function replyWithTopic(topic) {
  addHelpBubble("bot", escapeHtml(topic.answer));
  addFollowUps();
}

/* Work out the best instant answer for free text. */
function answer(text) {
  addHelpBubble("user", escapeHtml(text).replace(/\n/g, "<br>"));

  const compact = text.toUpperCase().replace(/[\s-]+/g, "");
  const found = compact.match(TRACKING_IN_TEXT);
  if (found && isValidTrackingId(found[0])) {
    lookupShipment(found[0]);
    return;
  }
  if (/BSH\d/.test(compact)) {
    addHelpBubble(
      "bot",
      "That does not look like a complete tracking number. It should be BSH, then 10 digits, then 2 letters, for example BSH4829301756QZ."
    );
    addFollowUps();
    return;
  }

  const lower = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\s"']/gu, " ").replace(/\s+/g, " ")} `;
  const has = (k) => lower.includes(` ${k} `) || (k.length > 4 && lower.includes(k));

  let best = null;
  let bestScore = 0;
  for (const topic of HELP_TOPICS) {
    const score = topic.keywords.reduce((n, k) => n + (has(k) ? (k.includes(" ") ? 2 : 1) : 0), 0);
    if (score > bestScore) {
      best = topic;
      bestScore = score;
    }
  }
  const wantsHuman = HUMAN_KEYWORDS.some(has);
  const wantsServices = SERVICE_KEYWORDS.some(has);

  if (best && bestScore >= (wantsHuman ? 2 : 1)) {
    replyWithTopic(best);
  } else if (wantsHuman) {
    replyContact();
  } else if (wantsServices) {
    replyServices();
  } else if (/^\s*(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(text)) {
    addSuggestions("Hello. What can we help you with today?");
  } else if (/\b(thanks|thank you|thx|great|ok|okay)\b/i.test(text)) {
    addHelpBubble("bot", "You are welcome. Is there anything else we can help with?");
    addFollowUps();
  } else {
    addHelpBubble(
      "bot",
      "Sorry, we do not have an instant answer for that. Our team can help, or you can pick one of these common questions."
    );
    const row = document.createElement("div");
    row.className = "chatw-row chatw-row--chips";
    row.innerHTML = chipsHtml(SUGGESTED_TOPIC_IDS);
    el.help.appendChild(row);
    scrollToEnd();
  }
}

function contactListHtml() {
  const tel = BRAND.supportPhone.replace(/[^\d+]/g, "");
  return `<ul class="chatw-contact">
    <li>${icon("mail", { size: 16 })}<a href="mailto:${escapeHtml(BRAND.supportEmail)}">${escapeHtml(BRAND.supportEmail)}</a></li>
    <li>${icon("phone", { size: 16 })}<a href="tel:${escapeHtml(tel)}">${escapeHtml(BRAND.supportPhone)}</a></li>
    <li>${icon("clock", { size: 16 })}<span>${escapeHtml(BRAND.supportHours)}</span></li>
  </ul>`;
}

function replyContact() {
  addHelpBubble("bot", `You can chat with our team right here, or reach us directly.${contactListHtml()}`);
  const row = document.createElement("div");
  row.className = "chatw-row chatw-row--chips";
  row.innerHTML = chipsHtml([]);
  el.help.appendChild(row);
  scrollToEnd();
}

function replyServices() {
  const items = SERVICE_TYPES.map(
    (s) => `<li><strong>${escapeHtml(s.name)}</strong> <span class="chatw-muted">${escapeHtml(s.transit)}</span></li>`
  ).join("");
  addHelpBubble(
    "bot",
    `We offer four services:<ul class="chatw-list">${items}</ul>For a quote or to book a shipment, talk to our team.`
  );
  addFollowUps();
}

async function lookupShipment(id) {
  const pending = addHelpBubble(
    "bot",
    `<span class="chatw-typing" aria-label="Looking up ${escapeHtml(id)}"><span></span><span></span><span></span></span>`
  );
  try {
    const snap = await getDoc(doc(db, "shipments", id));
    if (!snap.exists()) {
      pending.querySelector(".chatw-bubble").innerHTML = `We could not find a shipment with the number <span class="mono">${escapeHtml(
        id
      )}</span>. Check the number on your receipt and try again. New shipments can take a short while to appear.`;
      addFollowUps();
      return;
    }
    const s = snap.data({ serverTimestamps: "estimate" });
    const updated = toDate(s.updatedAt);
    const eta = s.currentStatus !== "Delivered" ? formatCalendarDate(s.estimatedDelivery, { withWeekday: true }) : "";
    pending.querySelector(".chatw-bubble").innerHTML = `
      <div class="chatw-ship">
        <div class="chatw-ship-top">
          <span class="mono chatw-ship-id">${escapeHtml(id)}</span>
          ${statusBadge(s.currentStatus)}
        </div>
        <p class="chatw-ship-route">${escapeHtml(s.origin || "")} ${icon("arrowRight", { size: 14 })} ${escapeHtml(s.destination || "")}</p>
        ${s.currentLocation ? `<p class="chatw-muted">Last seen at ${escapeHtml(s.currentLocation)}${updated ? `, ${escapeHtml(formatDate(updated))} ${escapeHtml(formatTime(updated))}` : ""}</p>` : ""}
        ${eta ? `<p class="chatw-muted">Estimated delivery ${escapeHtml(eta)}</p>` : ""}
        <a class="chatw-link" href="${trackingUrl(id)}">View full tracking ${icon("arrowRight", { size: 14 })}</a>
      </div>`;
    addFollowUps();
  } catch (err) {
    pending.querySelector(".chatw-bubble").textContent =
      err?.code === "permission-denied"
        ? "Tracking is not available right now. Please try again shortly."
        : friendlyError(err, "We could not look up that shipment. Please try again.");
    addFollowUps();
  }
}

/* ------------------------------------------------------------------ */
/* Team view: live chat                                                */
/* ------------------------------------------------------------------ */

function chatRef() {
  return doc(db, "chats", state.user.uid);
}

/* Follow the customer's conversation document (for the unread badge). */
function watchChat() {
  state.chatUnsub?.();
  state.chatUnsub = null;
  state.messagesUnsub?.();
  state.messagesUnsub = null;
  state.chat = null;
  state.chatLoaded = false;
  state.messages = [];
  state.messagesLoaded = false;
  state.messagesError = null;
  updateBadge();
  if (!state.user) return;

  state.chatUnsub = onSnapshot(
    chatRef(),
    (snap) => {
      state.chat = snap.exists() ? snap.data({ serverTimestamps: "estimate" }) : null;
      state.chatLoaded = true;
      updateBadge();
      if (state.open && state.view === "team") markReadIfNeeded();
    },
    () => {
      // Rules not published yet, or offline: the badge simply stays hidden.
      state.chatLoaded = true;
    }
  );
  if (state.open && state.view === "team") watchMessages();
}

function watchMessages() {
  if (!state.user || state.messagesUnsub) return;
  state.messagesUnsub = onSnapshot(
    query(collection(chatRef(), "messages"), orderBy("createdAt", "asc"), limitToLast(200)),
    (snap) => {
      state.messages = snap.docs.map((d) => ({
        id: d.id,
        pending: d.metadata.hasPendingWrites,
        ...d.data({ serverTimestamps: "estimate" }),
      }));
      state.messagesLoaded = true;
      state.messagesError = null;
      if (state.view === "team") renderTeam();
    },
    (err) => {
      state.messagesLoaded = true;
      state.messagesError = err;
      state.messagesUnsub = null;
      if (state.view === "team") renderTeam();
    }
  );
}

function updateBadge() {
  const unread = Boolean(state.chat?.unreadForCustomer);
  const seeing = state.open && state.view === "team";
  el.badge.hidden = !unread || seeing;
}

async function markReadIfNeeded() {
  if (!state.user || !state.chat?.unreadForCustomer) return;
  try {
    await updateDoc(chatRef(), { unreadForCustomer: false });
  } catch {
    /* Not critical: the badge clears next time. */
  }
}

function renderTeam() {
  if (state.user === undefined) {
    el.form.hidden = true;
    el.team.innerHTML = `<div class="chatw-center"><span class="chatw-typing"><span></span><span></span><span></span></span></div>`;
    return;
  }

  if (!state.user) {
    el.form.hidden = true;
    const here = window.location.pathname + window.location.search + window.location.hash;
    const next = encodeURIComponent(isAuthPage() ? "/index.html" : here);
    el.team.innerHTML = `
      <div class="chatw-card">
        <span class="chatw-card-icon">${icon("headphones", { size: 22 })}</span>
        <h3>Chat with our team</h3>
        <p>Log in or create a free account to start a conversation. Your messages are saved, so you can pick up where you left off on any device.</p>
        <div class="chatw-card-actions">
          <a class="btn btn--primary btn--sm" href="/login.html?next=${next}" data-chatw-action="login">Log in</a>
          <a class="btn btn--secondary btn--sm" href="/signup.html?next=${next}" data-chatw-action="login">Sign up</a>
        </div>
      </div>
      <div class="chatw-card chatw-card--plain">
        <p class="chatw-muted">Prefer email or phone?</p>
        ${contactListHtml()}
      </div>`;
    return;
  }

  el.form.hidden = false;
  const intro = `
    <div class="chatw-row chatw-row--in">
      <div class="chatw-bubble">Send us a message and a member of our team will reply here. Include your tracking number if your question is about a shipment.</div>
    </div>`;

  if (state.messagesError) {
    el.form.hidden = true;
    el.team.innerHTML = `${intro}
      <div class="chatw-card chatw-card--plain">
        <p>Live chat is not available right now. Please reach us directly.</p>
        ${contactListHtml()}
      </div>`;
    return;
  }

  if (!state.messagesLoaded) {
    el.team.innerHTML = `${intro}<div class="chatw-center"><span class="chatw-typing"><span></span><span></span><span></span></span></div>`;
    return;
  }

  let lastDay = "";
  const rows = state.messages
    .map((m) => {
      const when = toDate(m.createdAt);
      const day = when ? formatDate(when) : "";
      const divider = day && day !== lastDay ? `<div class="chatw-day"><span>${escapeHtml(day)}</span></div>` : "";
      if (day) lastDay = day;
      const mine = m.sender === "customer";
      const meta = m.pending ? "Sending" : when ? formatTime(when) : "";
      return `${divider}
        <div class="chatw-row chatw-row--${mine ? "out" : "in"}">
          ${mine ? "" : `<span class="chatw-from">${escapeHtml(BRAND.name)} team</span>`}
          <div class="chatw-bubble">${escapeHtml(m.text || "").replace(/\n/g, "<br>")}</div>
          <span class="chatw-meta">${escapeHtml(meta)}</span>
        </div>`;
    })
    .join("");

  const waiting =
    state.messages.length && state.messages[state.messages.length - 1].sender === "customer"
      ? `<p class="chatw-note">Thanks. Our team has your message and will reply here. You can close this window; we will show a dot on the chat button when we reply.</p>`
      : "";

  el.team.innerHTML = intro + rows + waiting;
  scrollToEnd();
}

async function sendTeamMessage(text) {
  if (!state.user) return;
  const body = text.slice(0, MAX_MESSAGE);
  state.sending = true;
  el.send.disabled = true;

  const user = state.user;
  const batch = writeBatch(db);
  const chatData = {
    uid: user.uid,
    name: (user.displayName || user.email?.split("@")[0] || "Customer").slice(0, 100),
    email: user.email || "",
    lastMessage: body.slice(0, 140),
    lastMessageAt: serverTimestamp(),
    lastSender: "customer",
    unreadForAdmin: true,
    unreadForCustomer: false,
    status: "open",
  };
  if (state.chatLoaded && !state.chat) chatData.createdAt = serverTimestamp();
  batch.set(chatRef(), chatData, { merge: true });
  batch.set(doc(collection(chatRef(), "messages")), {
    sender: "customer",
    text: body,
    createdAt: serverTimestamp(),
  });

  el.input.value = "";
  autosize();
  try {
    await batch.commit();
  } catch (err) {
    el.input.value = body;
    autosize();
    const note = document.createElement("p");
    note.className = "chatw-note chatw-note--error";
    note.textContent =
      err?.code === "permission-denied"
        ? "Your message could not be sent. Live chat is not available right now."
        : friendlyError(err, "Your message could not be sent. Please try again.");
    el.team.appendChild(note);
    scrollToEnd();
  } finally {
    state.sending = false;
    el.send.disabled = false;
  }
}
