/**
 * Admin Messages inbox (admin/index.html#messages)
 * -----------------------------------------------
 * Lists customer conversations from chats/{uid} live, shows a thread, and lets
 * admins reply. Replies appear instantly in the customer's chat widget.
 */
import {
  doc,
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
import { icon } from "./icons.js";
import { escapeHtml, toDate, formatDate, formatTime, toast, friendlyError } from "./utils.js";

const MAX_MESSAGE = 1000;
const $ = (selector, root = document) => root.querySelector(selector);

const state = {
  admin: null,
  chats: [],
  loaded: false,
  error: null,
  filter: "open",
  selectedId: null,
  messages: [],
  messagesLoaded: false,
  messagesUnsub: null,
  visible: false,
  sending: false,
  firstSnapshot: true,
};

let el = {};

export function initAdminChats(adminUser) {
  state.admin = adminUser;
  el = {
    root: $("#inbox"),
    list: $("#inbox-list"),
    thread: $("#inbox-thread"),
    tabs: $("#inbox-tabs"),
    badge: $("#messages-badge"),
  };

  el.tabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    state.filter = btn.dataset.filter;
    renderList();
  });

  el.list.addEventListener("click", (e) => {
    const item = e.target.closest("[data-chat]");
    if (item) selectChat(item.dataset.chat);
  });

  renderListSkeleton();
  renderThread();
  watchChats();
}

/* Called by admin.js when the Messages view is shown or hidden. */
export function setMessagesVisible(visible) {
  state.visible = visible;
  if (visible) markRead();
}

/* ------------------------------------------------------------------ */
/* Conversation list                                                   */
/* ------------------------------------------------------------------ */

function watchChats() {
  onSnapshot(
    query(collection(db, "chats"), orderBy("lastMessageAt", "desc")),
    (snap) => {
      if (!state.firstSnapshot) notifyNew(snap);
      state.firstSnapshot = false;
      state.chats = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      state.loaded = true;
      state.error = null;
      renderList();
      renderBadge();
      renderThreadHead();
      markRead();
    },
    (err) => {
      state.loaded = true;
      state.error = err;
      renderList();
    }
  );
}

/* Toast when a customer writes while the admin is looking elsewhere. */
function notifyNew(snap) {
  snap.docChanges().forEach((change) => {
    if (change.type === "removed") return;
    const c = change.doc.data();
    if (!c.unreadForAdmin || c.lastSender !== "customer") return;
    if (change.doc.metadata.hasPendingWrites) return;
    const watching = state.visible && state.selectedId === change.doc.id && !document.hidden;
    if (!watching) toast(`New message from ${c.name || "a customer"}`, "info", 4000);
  });
}

function renderBadge() {
  const unread = state.chats.filter((c) => c.unreadForAdmin).length;
  el.badge.textContent = unread > 99 ? "99+" : String(unread);
  el.badge.hidden = unread === 0;
  el.badge.setAttribute("aria-label", `${unread} unread`);
}

function renderListSkeleton() {
  el.list.innerHTML = Array.from({ length: 4 })
    .map(
      () => `<li class="inbox-item inbox-item--skeleton">
        <span class="skeleton skeleton-line" style="width: 50%"></span>
        <span class="skeleton skeleton-line" style="width: 85%"></span>
      </li>`
    )
    .join("");
}

function listTime(value) {
  const d = toDate(value);
  if (!d) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString() ? formatTime(d) : formatDate(d);
}

function renderList() {
  const open = state.chats.filter((c) => c.status !== "resolved");
  const resolved = state.chats.filter((c) => c.status === "resolved");
  el.tabs.querySelectorAll("[data-filter]").forEach((btn) => {
    const active = btn.dataset.filter === state.filter;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
    const count = btn.querySelector("[data-count]");
    if (count) count.textContent = String(btn.dataset.filter === "open" ? open.length : resolved.length);
  });

  if (!state.loaded) return;

  if (state.error) {
    el.list.innerHTML = `<li class="admin-empty">${escapeHtml(
      state.error.code === "permission-denied"
        ? "Messages could not be loaded. Publish the latest firestore.rules in the Firebase console."
        : friendlyError(state.error, "Messages could not be loaded.")
    )}</li>`;
    return;
  }

  const items = state.filter === "open" ? open : resolved;
  if (!items.length) {
    el.list.innerHTML = `<li class="admin-empty">
      <div class="empty-state-icon">${icon("inbox", { size: 22 })}</div>
      <p>${state.filter === "open" ? "No open conversations. New customer messages appear here." : "No resolved conversations yet."}</p>
    </li>`;
    return;
  }

  el.list.innerHTML = items
    .map((c) => {
      const preview = `${c.lastSender === "admin" ? "You: " : ""}${c.lastMessage || ""}`;
      return `<li>
        <button class="inbox-item${c.unreadForAdmin ? " is-unread" : ""}${c.id === state.selectedId ? " is-active" : ""}" type="button" data-chat="${escapeHtml(c.id)}">
          <span class="inbox-item-top">
            <span class="inbox-item-name">${escapeHtml(c.name || c.email || "Customer")}</span>
            <span class="inbox-item-time">${escapeHtml(listTime(c.lastMessageAt))}</span>
          </span>
          <span class="inbox-item-preview">${escapeHtml(preview)}</span>
          ${c.unreadForAdmin ? `<span class="inbox-dot" aria-label="Unread"></span>` : ""}
        </button>
      </li>`;
    })
    .join("");
}

/* ------------------------------------------------------------------ */
/* Thread                                                              */
/* ------------------------------------------------------------------ */

function selectChat(id) {
  if (state.selectedId !== id) {
    state.messagesUnsub?.();
    state.selectedId = id;
    state.messages = [];
    state.messagesLoaded = false;
    renderThread();
    state.messagesUnsub = onSnapshot(
      query(collection(db, "chats", id, "messages"), orderBy("createdAt", "asc"), limitToLast(300)),
      (snap) => {
        if (state.selectedId !== id) return;
        state.messages = snap.docs.map((d) => ({
          id: d.id,
          pending: d.metadata.hasPendingWrites,
          ...d.data({ serverTimestamps: "estimate" }),
        }));
        state.messagesLoaded = true;
        renderMessages();
      },
      (err) => {
        if (state.selectedId !== id) return;
        state.messagesLoaded = true;
        $(".inbox-messages", el.thread).innerHTML = `<p class="admin-empty">${escapeHtml(friendlyError(err))}</p>`;
      }
    );
  }
  el.root.classList.add("is-thread-open");
  renderList();
  markRead();
  const input = $("#inbox-input");
  if (input && window.matchMedia("(min-width: 900px)").matches) input.focus();
}

function closeThread() {
  el.root.classList.remove("is-thread-open");
}

function currentChat() {
  return state.chats.find((c) => c.id === state.selectedId) || null;
}

function renderThread() {
  if (!state.selectedId) {
    el.thread.innerHTML = `<div class="inbox-placeholder">
      <div class="empty-state-icon">${icon("messageCircle", { size: 24 })}</div>
      <p>Select a conversation to read and reply.</p>
    </div>`;
    return;
  }

  el.thread.innerHTML = `
    <div class="inbox-thread-head" id="inbox-thread-head"></div>
    <div class="inbox-messages" role="log" aria-live="polite" aria-label="Messages">
      <div class="inbox-loading"><span class="skeleton skeleton-line" style="width: 40%"></span><span class="skeleton skeleton-line" style="width: 60%; margin-left: auto"></span></div>
    </div>
    <form class="inbox-composer" id="inbox-form" novalidate>
      <label class="visually-hidden" for="inbox-input">Reply</label>
      <textarea class="input inbox-input" id="inbox-input" rows="1" maxlength="${MAX_MESSAGE}" placeholder="Write a reply"></textarea>
      <button class="btn btn--primary" type="submit" id="inbox-send">${icon("send", { size: 18 })}<span class="hide-sm">Send</span></button>
    </form>`;

  renderThreadHead();

  const form = $("#inbox-form", el.thread);
  const input = $("#inbox-input", el.thread);
  const autosize = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  };
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || state.sending) return;
    input.value = "";
    autosize();
    const ok = await sendReply(text);
    if (!ok) {
      input.value = text;
      autosize();
    }
    input.focus();
  });
}

function renderThreadHead() {
  const head = $("#inbox-thread-head", el.thread);
  if (!head) return;
  const c = currentChat();
  const resolved = c?.status === "resolved";
  head.innerHTML = `
    <button class="icon-btn inbox-back" type="button" data-inbox-back aria-label="Back to conversations">${icon("arrowLeft", { size: 20 })}</button>
    <div class="inbox-thread-who">
      <h2 class="inbox-thread-name">${escapeHtml(c?.name || "Customer")}</h2>
      ${c?.email ? `<a class="inbox-thread-email" href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a>` : ""}
    </div>
    ${
      c
        ? `<span class="badge badge--${resolved ? "success" : "active"}"><span class="badge-dot" aria-hidden="true"></span>${resolved ? "Resolved" : "Open"}</span>
           <button class="btn btn--secondary btn--sm" type="button" data-inbox-status>${resolved ? "Reopen" : `${icon("check", { size: 16 })}Mark resolved`}</button>`
        : ""
    }`;
  $("[data-inbox-back]", head).addEventListener("click", closeThread);
  $("[data-inbox-status]", head)?.addEventListener("click", (e) => toggleResolved(e.currentTarget));
}

function renderMessages() {
  const box = $(".inbox-messages", el.thread);
  if (!box) return;
  if (!state.messages.length) {
    box.innerHTML = `<p class="admin-empty">No messages yet.</p>`;
    return;
  }
  let lastDay = "";
  box.innerHTML = state.messages
    .map((m) => {
      const when = toDate(m.createdAt);
      const day = when ? formatDate(when) : "";
      const divider = day && day !== lastDay ? `<div class="inbox-day"><span>${escapeHtml(day)}</span></div>` : "";
      if (day) lastDay = day;
      const mine = m.sender === "admin";
      return `${divider}
        <div class="inbox-msg inbox-msg--${mine ? "out" : "in"}">
          <div class="inbox-bubble">${escapeHtml(m.text || "").replace(/\n/g, "<br>")}</div>
          <span class="inbox-meta">${mine ? "You" : "Customer"}${m.pending ? ", sending" : when ? `, ${escapeHtml(formatTime(when))}` : ""}</span>
        </div>`;
    })
    .join("");
  box.scrollTop = box.scrollHeight;
}

async function markRead() {
  const c = currentChat();
  if (!state.visible || !c || !c.unreadForAdmin || document.hidden) return;
  if (!el.root.classList.contains("is-thread-open") && !window.matchMedia("(min-width: 900px)").matches) return;
  try {
    await updateDoc(doc(db, "chats", c.id), { unreadForAdmin: false });
  } catch {
    /* Not critical: it will be retried on the next update. */
  }
}

async function sendReply(text) {
  const id = state.selectedId;
  if (!id) return false;
  state.sending = true;
  const sendBtn = $("#inbox-send", el.thread);
  if (sendBtn) sendBtn.disabled = true;
  const body = text.slice(0, MAX_MESSAGE);
  try {
    const batch = writeBatch(db);
    batch.set(doc(collection(db, "chats", id, "messages")), {
      sender: "admin",
      text: body,
      adminUid: state.admin?.uid || "",
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, "chats", id), {
      lastMessage: body.slice(0, 140),
      lastMessageAt: serverTimestamp(),
      lastSender: "admin",
      unreadForAdmin: false,
      unreadForCustomer: true,
      status: "open",
    });
    await batch.commit();
    return true;
  } catch (err) {
    toast(friendlyError(err, "Your reply could not be sent."), "error", 5000);
    return false;
  } finally {
    state.sending = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

async function toggleResolved(button) {
  const c = currentChat();
  if (!c) return;
  const next = c.status === "resolved" ? "open" : "resolved";
  button.disabled = true;
  try {
    await updateDoc(doc(db, "chats", c.id), { status: next, unreadForAdmin: false });
    toast(next === "resolved" ? "Conversation marked as resolved" : "Conversation reopened");
  } catch (err) {
    toast(friendlyError(err), "error");
    button.disabled = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) markRead();
});
