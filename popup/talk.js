// Panel shown in the toolbar popup and in the sidebar.
import { RoomType, TalkClient } from "../lib/api.js";
import { formatDay, formatFull, formatShort, formatTime, t, translatePage } from "../lib/i18n.js";
import { plainText, renderMessage } from "../lib/richtext.js";
import { canPost, isModerator, showBadge, sortRooms } from "../lib/rooms.js";
import { getDraft, hasHostAccess, isConfigured, loadSettings, saveSettings, setDraft } from "../lib/settings.js";
import { EmojiPicker } from "./emoji-picker.js";

const $ = (selector) => document.querySelector(selector);
const VIEW = new URLSearchParams(location.search).get("view") ?? "tab";
const ROOMS_INTERVAL = 15000;
const GROUP_GAP = 5 * 60; // seconds between two messages of a same block
const EDIT_LIMIT = 24 * 3600;
const DELETE_LIMIT = 6 * 3600;
// Events that only describe a change on another message.
const SILENT_EVENTS = new Set([
  "message_edited", "message_deleted", "reaction", "reaction_deleted", "reaction_revoked",
  "poll_voted", "thread_created", "thread_renamed",
]);

let client;
let features = new Set();
let conversations = {}; // server rules about the conversations
let rooms = [];
let chat = null; // state of the open conversation, see openRoom()

document.documentElement.dataset.view = VIEW;
translatePage();
const picker = new EmojiPicker($("#picker"));

// --- Small helpers ---

function create(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function iconButton(name, label, onClick) {
  const button = create("button", "icon", icon(name));
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", onClick);
  return button;
}

function show(view) {
  for (const id of ["setup", "list", "create", "chat"]) $(`#${id}`).hidden = id !== view;
}

let statusTimer;
function setStatus(text, seconds) {
  clearTimeout(statusTimer);
  $("#status").textContent = text ?? "";
  $("#status").hidden = !text;
  if (seconds) statusTimer = setTimeout(() => setStatus(null), seconds * 1000);
}

/** Shows what went wrong. Returns true when the panel had to leave the current view. */
function report(error) {
  if (error.name === "AbortError") return false;
  if (error.status === undefined) console.error(error);
  if (error.status === 401) {
    showSetup("expired");
    return true;
  }
  const key = { 0: "errorOffline", 403: "errorForbidden", 404: "errorNotFound", 413: "errorTooLong", 429: "errorTooMany", 503: "errorMaintenance" };
  setStatus(t(key[error.status] ?? "errorGeneric"), 6);
  return false;
}

function openTab(url) {
  browser.tabs.create({ url });
  if (VIEW === "popup") window.close();
}

function openOptions() {
  browser.runtime.openOptionsPage();
  if (VIEW === "popup") window.close();
}

function confirmDialog(text, action) {
  const dialog = $("#confirm");
  dialog.querySelector("p").textContent = text;
  dialog.querySelector("[value=ok]").textContent = action;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
  });
}

// --- Images: they need the Authorization header, hence the blobs ---

const images = new Map();

function loadImage(img, path) {
  if (!images.has(path)) images.set(path, client.image(path).then((blob) => URL.createObjectURL(blob), () => null));
  images.get(path).then((url) => {
    if (url) img.src = url;
    else img.remove();
  });
}

function avatar(name, path, small) {
  const label = (name || "?").trim();
  const node = create("span", small ? "avatar small" : "avatar", [...label][0]?.toLocaleUpperCase() ?? "?");
  node.setAttribute("aria-hidden", "true");
  let hue = 0;
  for (const char of label) hue = (hue * 31 + char.codePointAt(0)) % 360;
  node.style.setProperty("--hue", hue);
  if (path) {
    const img = create("img");
    img.alt = "";
    node.append(img);
    loadImage(img, path);
  }
  return node;
}

const roomAvatar = (room, small) =>
  avatar(room.displayName, features.has("avatar") ? client.roomAvatarPath(room) : null, small);

// --- Setup ---

function showSetup(reason) {
  closeRoom();
  setStatus(null);
  $("#setup-title").textContent = t(`${reason}Title`);
  $("#setup-text").textContent = t(`${reason}Text`);
  $("#setup-button").textContent = t(`${reason}Button`);
  show("setup");
}
$("#setup-button").addEventListener("click", openOptions);

// --- Conversation list ---

let contacts = [];
let contactSearch;

function roomItem(room) {
  const unread = room.unreadMessages > 0;
  const item = create("button", unread ? "room unread" : "room", roomAvatar(room));
  const name = create("span", "name", room.displayName);
  if (room.isFavorite) name.append(icon("star"));
  const time = create("time", "", room.lastActivity ? formatShort(room.lastActivity) : "");
  const last = create("span", "last");
  if (room.hasCall) {
    last.textContent = t("callInProgress");
    last.classList.add("in-call");
  } else if (room.lastMessage?.message) {
    const { lastMessage } = room;
    const text = plainText(lastMessage);
    const own = lastMessage.actorType === room.actorType && lastMessage.actorId === room.actorId;
    const author = own ? t("you") : lastMessage.actorDisplayName;
    const prefixed = !lastMessage.systemMessage && author && (own || room.type !== 1) && room.type !== 6;
    last.textContent = prefixed ? `${author}: ${text}` : text;
  }
  item.append(name, time, last);
  if (unread) {
    const quiet = room.type !== 1 && !room.unreadMention;
    item.append(create("span", quiet ? "count quiet" : "count", room.unreadMention && room.type !== 1 ? `@ ${room.unreadMessages}` : String(room.unreadMessages)));
  }
  item.addEventListener("click", () => openRoom(room.token));
  return item;
}

function contactItem(contact) {
  const item = create("button", "room contact", avatar(contact.label, client.userAvatarPath(contact.id)), create("span", "name", contact.label));
  item.addEventListener("click", async () => {
    try {
      const room = await client.createOneToOne(contact.id);
      rooms = [room, ...rooms.filter(({ token }) => token !== room.token)];
      $("#search").value = "";
      contacts = [];
      openRoom(room.token);
    } catch (error) {
      report(error);
    }
  });
  return item;
}

function renderRooms() {
  const query = $("#search").value.trim().toLocaleLowerCase();
  const unreadOnly = $("#unread-only").getAttribute("aria-pressed") === "true";
  const visible = sortRooms(rooms).filter((room) =>
    query
      ? room.displayName.toLocaleLowerCase().includes(query)
      : !room.isArchived && (!unreadOnly || room.unreadMessages > 0),
  );
  const known = new Set(rooms.filter((room) => room.type === 1).map((room) => room.name));
  const people = query ? contacts.filter((contact) => !known.has(contact.id)) : [];
  const nodes = visible.map(roomItem);
  if (people.length) nodes.push(create("h2", "", t("newConversation")), ...people.map(contactItem));
  if (!nodes.length) nodes.push(create("p", "hint", t(query ? "noResult" : unreadOnly ? "allRead" : "noConversation")));

  // Keep the keyboard position across periodic refreshes.
  const list = $("#rooms");
  const focused = [...list.children].indexOf(document.activeElement);
  const { scrollTop } = list;
  list.replaceChildren(...nodes);
  list.scrollTop = scrollTop;
  if (focused >= 0) list.children[focused]?.focus();
}

async function refreshRooms() {
  rooms = await client.rooms();
  showBadge(rooms);
  if (!$("#list").hidden) renderRooms();
  if (chat) {
    const room = rooms.find(({ token }) => token === chat.token);
    if (room) {
      chat.room = room;
      renderHeader();
    }
  }
}

$("#search").addEventListener("input", () => {
  renderRooms();
  contactSearch?.abort();
  const query = $("#search").value.trim();
  if (query.length < 2) {
    contacts = [];
    return;
  }
  const controller = (contactSearch = new AbortController());
  setTimeout(async () => {
    if (controller.signal.aborted) return;
    try {
      contacts = await client.searchUsers(query, controller.signal);
      renderRooms();
    } catch {
      // The search among existing conversations still works.
    }
  }, 250);
});
$("#search").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== "ArrowDown") return;
  event.preventDefault();
  const first = $("#rooms button");
  if (event.key === "Enter") first?.click();
  else first?.focus();
});
$("#rooms").addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const items = [...$("#rooms").querySelectorAll("button")];
  (items[items.indexOf(document.activeElement) + step] ?? $("#search")).focus();
});
$("#unread-only").addEventListener("click", ({ currentTarget }) => {
  currentTarget.setAttribute("aria-pressed", currentTarget.getAttribute("aria-pressed") !== "true");
  renderRooms();
});
$("#open-settings").addEventListener("click", openOptions);
$("#open-web").addEventListener("click", () => openTab(`${client.url}/index.php/apps/spreed`));
$("#open-sidebar").hidden = VIEW === "sidebar";
$("#open-sidebar").addEventListener("click", () => {
  browser.sidebarAction.open();
  window.close();
});

function showList() {
  closeRoom();
  saveSettings({ room_id: "" });
  show("list");
  renderRooms();
  $("#search").focus();
  refreshRooms().catch(report);
}

// --- New conversation ---

let members = [];
let found = [];
let memberSearch;

function renderMembers() {
  $("#members").replaceChildren(...members.map((member) => {
    const button = create("button", "", create("span", "", member.label), icon("close"));
    button.type = "button";
    button.title = t("removeMember", member.label);
    button.setAttribute("aria-label", button.title);
    button.addEventListener("click", () => {
      members = members.filter(({ id }) => id !== member.id);
      renderMembers();
      $("#member-search").focus();
    });
    return button;
  }));
  const chosen = new Set(members.map(({ id }) => id));
  $("#member-results").replaceChildren(...found.filter(({ id }) => !chosen.has(id)).map((contact) => {
    const button = create("button", "room contact", avatar(contact.label, client.userAvatarPath(contact.id)), create("span", "name", contact.label));
    button.type = "button";
    button.addEventListener("click", () => {
      members.push(contact);
      clearMemberSearch();
      $("#member-search").focus();
    });
    return button;
  }));
}

function clearMemberSearch() {
  memberSearch?.abort();
  found = [];
  $("#member-search").value = "";
  renderMembers();
}

function renderPassword() {
  const visible = $("#room-public").checked && features.has("conversation-creation-password");
  $("#room-password-field").hidden = !visible;
  $("#room-password").required = visible && Boolean(conversations["force-passwords"]);
}

$("#new-room").addEventListener("click", () => {
  $("#create-form").reset();
  members = [];
  clearMemberSearch();
  renderPassword();
  show("create");
  $("#room-name").focus();
});
$("#create-back").addEventListener("click", showList);
$("#room-public").addEventListener("change", renderPassword);
$("#member-search").addEventListener("input", () => {
  memberSearch?.abort();
  const query = $("#member-search").value.trim();
  if (query.length < 2) {
    found = [];
    renderMembers();
    return;
  }
  const controller = (memberSearch = new AbortController());
  setTimeout(async () => {
    if (controller.signal.aborted) return;
    try {
      const people = await client.searchUsers(query, controller.signal);
      if (controller.signal.aborted) return;
      found = people;
      renderMembers();
    } catch (error) {
      report(error);
    }
  }, 250);
});
$("#member-search").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault(); // picks a person instead of submitting the form
  $("#member-results button")?.click();
});
$("#create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("#room-name").value.trim();
  if (!name) {
    $("#room-name").value = "";
    $("#room-name").reportValidity();
    return;
  }
  const isPublic = $("#room-public").checked;
  const password = $("#room-password-field").hidden ? "" : $("#room-password").value;
  const invited = [...members];
  $("#create-submit").disabled = true;
  setStatus(null);
  try {
    const room = await client.createRoom({ name, isPublic, password });
    // The conversation exists from here on: a refused participant must not hide it.
    const refused = [];
    for (const member of invited) {
      try {
        await client.addParticipant(room.token, member.id);
      } catch {
        refused.push(member.label);
      }
    }
    rooms = [room, ...rooms.filter(({ token }) => token !== room.token)];
    if (!$("#create").hidden) openRoom(room.token);
    else if (!$("#list").hidden) renderRooms();
    if (refused.length) setStatus(t("membersRefused", refused.join(", ")), 10);
  } catch (error) {
    if (error.status === 400 && password) setStatus(t("errorPassword"), 6);
    else report(error);
  } finally {
    $("#create-submit").disabled = false;
  }
});

// --- Conversation ---

function closeRoom() {
  chat?.controller.abort();
  chat = null;
}

async function openRoom(token) {
  closeRoom();
  const room = rooms.find((candidate) => candidate.token === token);
  if (!room) return showList();
  const controller = new AbortController();
  const current = (chat = {
    token,
    room,
    controller,
    messages: new Map(), // id → message
    outbox: new Map(), // referenceId → message being sent
    nodes: new Map(), // key → { signature, node }
    unreadAfter: room.unreadMessages > 0 ? room.lastReadMessage : 0,
    offset: 0,
    lastId: 0,
    readId: 0,
    reply: null,
    edit: null,
  });
  saveSettings({ room_id: token });
  show("chat");
  renderHeader();
  setContext();
  closeMentions();
  $("#messages").replaceChildren();
  $("#older").hidden = true;
  $("#to-bottom").hidden = true;
  $("#to-bottom").classList.remove("news");
  $("#empty").hidden = false;
  $("#empty").textContent = t("loading");
  const draft = await getDraft(token);
  if (chat !== current) return;
  setInput(draft);
  $("#input").focus();

  let failed = false;
  for (;;) {
    try {
      const page = await client.history(token, { signal: controller.signal });
      if (chat !== current) return;
      if (failed) setStatus(null);
      $("#empty").textContent = t("noMessage");
      page.messages.forEach(store);
      current.offset = page.offset;
      current.lastId = page.messages.at(-1)?.id ?? 0;
      $("#older").hidden = page.end;
      renderMessages();
      const marker = $("#messages .new");
      if (marker) marker.scrollIntoView({ block: "center" });
      else scrollToBottom();
      markRead();
      break;
    } catch (error) {
      if (chat !== current || error.name === "AbortError" || report(error)) return;
      if (error.status !== 0 && error.status < 500) return showList();
      failed = true;
      await pause(5000);
      if (chat !== current) return;
    }
  }
  listen(current);
}

const pause = (delay) => new Promise((resolve) => setTimeout(resolve, delay));

/** Receives the new messages for as long as the conversation stays open. */
async function listen(current) {
  let failures = 0;
  while (chat === current) {
    const started = Date.now();
    try {
      const incoming = await client.poll(current.token, current.lastId, current.controller.signal);
      if (chat !== current) return;
      if (failures) setStatus(null);
      failures = 0;
      if (incoming.length) {
        const bottom = atBottom();
        incoming.forEach(store);
        current.lastId = Math.max(current.lastId, ...incoming.map(({ id }) => id));
        renderMessages();
        if (bottom) scrollToBottom();
        else if (incoming.some((message) => !SILENT_EVENTS.has(message.systemMessage))) $("#to-bottom").classList.add("news");
        markRead();
      }
      // Some proxies cut long polls short: never loop without a pause.
      if (Date.now() - started < 1000) await pause(1000);
    } catch (error) {
      if (chat !== current || error.name === "AbortError") return;
      failures += 1;
      if (error.status === 401) return void report(error);
      if (error.status === 404) {
        showList();
        return void report(error);
      }
      if (failures > 1) setStatus(t("reconnecting"));
      await pause(Math.min(30000, 1000 * 2 ** failures));
    }
  }
}

/** Adds a message to the open conversation, applying the change it describes. */
function store(message) {
  if (SILENT_EVENTS.has(message.systemMessage)) {
    const { parent } = message;
    if (parent?.id && chat.messages.has(parent.id)) {
      const before = chat.messages.get(parent.id);
      chat.messages.set(parent.id, { ...parent, parent: before.parent, reactionsSelf: parent.reactionsSelf ?? before.reactionsSelf });
    }
    return;
  }
  if (message.systemMessage === "history_cleared") {
    chat.messages.clear();
    $("#older").hidden = true;
  }
  if (message.referenceId) chat.outbox.delete(message.referenceId);
  chat.messages.set(message.id, message);
}

async function markRead() {
  const current = chat;
  const last = current?.lastId;
  if (!last || last === current.readId || document.visibilityState !== "visible") return;
  current.readId = last;
  try {
    await client.markRead(current.token, last);
    await refreshRooms();
  } catch {
    current.readId = 0; // tried again with the next message
  }
}
document.addEventListener("visibilitychange", markRead);

function renderHeader() {
  const { room } = chat;
  $("#chat-name").textContent = room.displayName;
  $("#chat-name").title = room.displayName;
  const key = `${room.token}/${room.avatarVersion}/${room.displayName}`;
  if ($("#chat-avatar").dataset.key !== key) {
    $("#chat-avatar").dataset.key = key;
    $("#chat-avatar").replaceChildren(roomAvatar(room, true));
  }
  $("#join-call").hidden = !room.hasCall;
  $("#favorite span").textContent = t(room.isFavorite ? "removeFavorite" : "addFavorite");
  $("#copy-link").hidden = room.type !== RoomType.PUBLIC;
  $("#mark-unread").hidden = !features.has("chat-unread");
  $("#clear").hidden = !(isModerator(room) && features.has("clear-history"));
  const writable = canPost(room);
  $("#form").hidden = !writable;
  $("#closed").hidden = writable;
  const others = rooms.filter((other) => other.token !== room.token && !other.isArchived && other.notificationLevel !== 3 && other.unreadMessages > 0).length;
  $("#other-unread").hidden = !others;
  $("#other-unread").textContent = others;
}

// --- Messages ---

const isOwn = (message) => message.actorType === chat.room.actorType && message.actorId === chat.room.actorId;
const isEmojiOnly = (text) => text.length <= 24 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u.test(text) && /\p{Extended_Pictographic}/u.test(text);

function actions(message) {
  const age = Date.now() / 1000 - message.timestamp;
  const own = isOwn(message);
  const comment = message.messageType === "comment";
  const writable = canPost(chat.room);
  const text = !Object.values(message.messageParameters ?? {}).some(({ type }) => type === "file");
  return {
    react: comment && writable && features.has("reactions"),
    reply: comment && message.isReplyable && writable,
    edit: comment && own && text && writable && features.has("edit-messages") && (age < EDIT_LIMIT || (chat.room.type === 6 && features.has("edit-messages-note-to-self"))),
    remove: comment && writable && (own || isModerator(chat.room)) && features.has("delete-messages") && (age < DELETE_LIMIT || features.has("delete-messages-unlimited")),
  };
}

function toolbar(message) {
  const allowed = actions(message);
  const tools = create("div", "tools");
  if (allowed.react) tools.append(iconButton("smile", t("react"), () => picker.open((emoji) => react(message, emoji, true))));
  if (allowed.reply) tools.append(iconButton("reply", t("reply"), () => setContext({ reply: message })));
  tools.append(iconButton("copy", t("copy"), async () => {
    await navigator.clipboard.writeText(sourceText(message));
    setStatus(t("copied"), 2);
  }));
  if (allowed.edit) tools.append(iconButton("edit", t("edit"), () => setContext({ edit: message })));
  if (allowed.remove) tools.append(iconButton("trash", t("delete"), () => removeMessage(message)));
  return tools;
}

/** Text as typed: mentions go back to their @id form. */
function sourceText(message) {
  return message.message.replace(/\{([\w.-]{1,100})\}/gu, (raw, key) => {
    const params = message.messageParameters;
    if (!params || !Object.hasOwn(params, key)) return raw;
    const param = params[key];
    return key.startsWith("mention-") ? mentionText(param["mention-id"] ?? param.id) : param.name;
  });
}

function messageNode(message, first) {
  if (message.systemMessage) return create("li", "system", renderMessage(message, chat.room));
  const own = isOwn(message);
  const deleted = message.messageType === "comment_deleted";
  const node = create("li", "msg");
  node.classList.toggle("own", own);
  node.classList.toggle("first", first);
  node.classList.toggle("deleted", deleted);
  node.classList.toggle("pending", message.state === "pending");
  node.classList.toggle("failed", message.state === "failed");
  if (message.id) node.dataset.id = message.id;

  const author = message.actorDisplayName || t("guest");
  if (!own) node.append(avatar(author, first && message.actorType === "users" ? client.userAvatarPath(message.actorId) : null, true));
  const stack = create("div", "stack");
  if (!own && first && chat.room.type !== 1) stack.append(create("span", "author", author));

  const bubble = create("div", "bubble");
  const { parent } = message;
  if (parent?.id && !parent.deleted) {
    const quote = create("button", "quote", create("strong", "", parent.actorDisplayName || t("guest")), create("span", "", plainText(parent)));
    quote.addEventListener("click", () => reveal(parent.id));
    bubble.append(quote);
  }
  const body = create("div", "body", renderMessage(message, chat.room));
  body.classList.toggle("jumbo", isEmojiOnly(message.message));
  for (const image of body.querySelectorAll("[data-preview]")) loadImage(image, client.previewPath(image.dataset.preview));
  const meta = create("time", "meta", (message.lastEditTimestamp ? `${t("edited")} · ` : "") + formatTime(message.timestamp));
  meta.title = formatFull(message.timestamp);
  bubble.append(body, meta);
  stack.append(bubble);

  const reactions = Object.entries(message.reactions ?? {});
  if (reactions.length && !deleted) {
    const row = create("div", "reactions");
    for (const [emoji, count] of reactions) {
      const mine = message.reactionsSelf?.includes(emoji) ?? false;
      const button = create("button", mine ? "mine" : "", `${emoji} ${count}`);
      button.setAttribute("aria-pressed", mine);
      button.addEventListener("click", () => react(message, emoji, !mine));
      row.append(button);
    }
    stack.append(row);
  }
  if (message.state === "failed") {
    const retry = create("button", "retry", t("retry"));
    retry.addEventListener("click", () => deliver(message));
    stack.append(retry);
  }
  node.append(stack);
  if (!message.state && !deleted) node.append(toolbar(message));
  return node;
}

/** Updates the list in place: unchanged messages keep their node, focus and images. */
function renderMessages() {
  const messages = [...chat.messages.values()].sort((a, b) => a.id - b.id).concat([...chat.outbox.values()]);
  const wanted = [];
  const nodes = new Map();
  const add = (key, signature, build) => {
    const known = chat.nodes.get(key);
    const entry = known?.signature === signature ? known : { signature, node: build() };
    nodes.set(key, entry);
    wanted.push(entry.node);
  };
  let previous = null;
  let marked = false;
  for (const message of messages) {
    const day = new Date(message.timestamp * 1000).toDateString();
    if (day !== previous?.day) {
      const label = formatDay(message.timestamp);
      add(`day:${day}`, label, () => create("li", "day", label));
      previous = null;
    }
    if (!marked && chat.unreadAfter && message.id > chat.unreadAfter) {
      marked = true;
      if (!isOwn(message)) {
        add("new", "", () => create("li", "new", t("newMessages")));
        previous = null;
      }
    }
    const first = !previous || previous.system || previous.actor !== `${message.actorType}/${message.actorId}` || message.timestamp - previous.time > GROUP_GAP;
    add(message.id ? `m:${message.id}` : `r:${message.referenceId}`, JSON.stringify([message, first]), () => messageNode(message, first));
    previous = { day, system: Boolean(message.systemMessage), actor: `${message.actorType}/${message.actorId}`, time: message.timestamp };
  }
  chat.nodes = nodes;
  const list = $("#messages");
  const keep = new Set(wanted);
  for (const child of [...list.children]) if (!keep.has(child)) child.remove();
  wanted.forEach((node, index) => {
    if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
  });
  $("#empty").hidden = messages.length > 0;
}

const atBottom = () => {
  const box = $("#scroller");
  return box.scrollHeight - box.scrollTop - box.clientHeight < 60;
};
function scrollToBottom() {
  $("#scroller").scrollTop = $("#scroller").scrollHeight;
}
// Pictures get their size after the scroll: stay at the bottom if we were there.
let stick = true;
new ResizeObserver(() => stick && chat && scrollToBottom()).observe($("#messages"));
$("#scroller").addEventListener("scroll", () => {
  stick = atBottom();
  $("#to-bottom").hidden = stick;
  if (stick) $("#to-bottom").classList.remove("news");
  if ($("#scroller").scrollTop < 40) loadOlder();
});
$("#to-bottom").addEventListener("click", scrollToBottom);
$("#older").addEventListener("click", () => loadOlder());

let loadingOlder = false;
async function loadOlder() {
  const current = chat;
  if (loadingOlder || !current?.offset || $("#older").hidden) return;
  loadingOlder = true;
  try {
    const page = await client.history(current.token, { before: current.offset, signal: current.controller.signal });
    if (chat !== current) return;
    // Oldest events first would hide later edits: only add what is unknown.
    page.messages.filter(({ id, systemMessage }) => !current.messages.has(id) && !SILENT_EVENTS.has(systemMessage)).forEach((message) => current.messages.set(message.id, message));
    current.offset = page.offset;
    $("#older").hidden = page.end || !page.offset;
    const box = $("#scroller");
    const fromBottom = box.scrollHeight - box.scrollTop;
    renderMessages();
    box.scrollTop = box.scrollHeight - fromBottom;
  } catch (error) {
    if (chat === current) report(error);
  } finally {
    loadingOlder = false;
  }
}

function reveal(id) {
  const node = $(`#messages [data-id="${Number(id)}"]`);
  if (!node) return setStatus(t("messageTooOld"), 3);
  node.scrollIntoView({ block: "center", behavior: "smooth" });
  node.classList.remove("flash");
  requestAnimationFrame(() => node.classList.add("flash"));
}

async function react(message, emoji, add) {
  const current = chat;
  try {
    await client.react(current.token, message.id, emoji, add);
    const latest = current.messages.get(message.id);
    const self = new Set(latest.reactionsSelf);
    if (chat !== current || self.has(emoji) === add) return;
    const reactions = { ...latest.reactions };
    reactions[emoji] = (reactions[emoji] ?? 0) + (add ? 1 : -1);
    if (reactions[emoji] <= 0) delete reactions[emoji];
    if (add) self.add(emoji);
    else self.delete(emoji);
    current.messages.set(message.id, { ...latest, reactions, reactionsSelf: [...self] });
    renderMessages();
  } catch (error) {
    report(error);
  }
}

async function removeMessage(message) {
  const current = chat;
  if (!(await confirmDialog(t("confirmDelete"), t("delete")))) return;
  try {
    const event = await client.remove(current.token, message.id);
    if (chat !== current) return;
    store(event);
    renderMessages();
  } catch (error) {
    report(error);
  }
}

// --- Composer ---

const input = $("#input");

function setInput(text) {
  input.value = text;
  resizeInput();
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight + 2}px`;
  $("#send").disabled = !input.value.trim();
}

/** Switches the composer between a new message, a reply and an edit. */
function setContext({ reply = null, edit = null } = {}) {
  const wasEditing = chat.edit;
  chat.reply = reply;
  chat.edit = edit;
  const target = reply ?? edit;
  const box = $("#context");
  box.hidden = !target;
  if (target) {
    box.querySelector("use").setAttribute("href", reply ? "#i-reply" : "#i-edit");
    box.querySelector("strong").textContent = reply ? t("replyTo", reply.actorDisplayName || t("guest")) : t("editing");
    box.querySelector("span").textContent = plainText(target);
  }
  if (edit) {
    setInput(sourceText(edit));
  } else if (wasEditing) {
    const { token } = chat;
    getDraft(token).then((draft) => chat?.token === token && !chat.edit && setInput(draft));
  }
  input.focus();
}
$("#context-close").addEventListener("click", () => setContext());

function insert(text, from = input.selectionStart) {
  input.setRangeText(text, from, input.selectionEnd, "end");
  input.dispatchEvent(new Event("input"));
  input.focus();
}

async function submit() {
  const text = input.value.trim();
  if (!text) return;
  const current = chat;
  if (current.edit) {
    const target = current.edit;
    try {
      const event = await client.edit(current.token, target.id, text);
      if (chat !== current) return;
      store(event);
      renderMessages();
      setContext();
    } catch (error) {
      report(error);
    }
    return;
  }
  const { reply, room } = current;
  setInput("");
  setContext();
  closeMentions();
  const message = {
    referenceId: Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    actorType: room.actorType,
    actorId: room.actorId,
    message: text,
    messageType: "comment",
    timestamp: Math.floor(Date.now() / 1000),
    systemMessage: "",
    markdown: true,
    ...(reply && { parent: reply }),
  };
  deliver(message);
}

async function deliver(message) {
  const current = chat;
  current.outbox.set(message.referenceId, { ...message, state: "pending" });
  renderMessages();
  scrollToBottom();
  const result = await browser.runtime.sendMessage({
    type: "send",
    token: current.token,
    message: message.message,
    replyTo: message.parent?.id,
    referenceId: message.referenceId,
  });
  if (chat !== current) return;
  if (result?.ok) {
    current.outbox.delete(message.referenceId);
    store(result.data);
  } else if (current.outbox.has(message.referenceId)) {
    current.outbox.set(message.referenceId, { ...message, state: "failed" });
    if (report({ status: result?.status ?? -1 })) return;
  }
  renderMessages();
  scrollToBottom();
}

$("#form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit();
});
input.addEventListener("input", () => {
  resizeInput();
  if (!chat.edit) setDraft(chat.token, input.value);
  suggestMentions();
});
input.addEventListener("keydown", (event) => {
  if (event.isComposing || mentionKey(event)) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    submit();
  } else if (event.key === "Escape" && (chat.reply || chat.edit)) {
    event.preventDefault();
    setContext();
  } else if (event.key === "ArrowUp" && !input.value) {
    const last = [...chat.messages.values()].filter((message) => isOwn(message) && actions(message).edit).sort((a, b) => b.id - a.id)[0];
    if (!last) return;
    event.preventDefault();
    setContext({ edit: last });
  }
});
$("#emoji").addEventListener("click", () => picker.open((emoji) => insert(emoji)));

// --- Mentions ---

const mentionText = (id) => (/^[\w.-]+$/.test(id) ? `@${id}` : `@"${id}"`);
let mentionSearch;

function closeMentions() {
  mentionSearch?.abort();
  $("#mentions").hidden = true;
}

function suggestMentions() {
  closeMentions();
  const match = /(?:^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(input.value.slice(0, input.selectionStart));
  if (!match) return;
  const { token } = chat;
  const from = input.selectionStart - match[1].length - 1;
  const controller = (mentionSearch = new AbortController());
  setTimeout(async () => {
    if (controller.signal.aborted) return;
    try {
      const found = await client.mentions(token, match[1], controller.signal);
      if (controller.signal.aborted || !found.length) return;
      $("#mentions").replaceChildren(...found.map((entry, index) => {
        const option = create("button", "", entry.label);
        option.type = "button";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", index === 0);
        option.addEventListener("click", () => {
          closeMentions();
          insert(`${mentionText(entry.mentionId ?? entry.id)} `, from);
        });
        return option;
      }));
      $("#mentions").hidden = false;
    } catch {
      // Without suggestions the mention can still be typed.
    }
  }, 150);
}

/** Keyboard handling while suggestions are shown. Returns true when consumed. */
function mentionKey(event) {
  const box = $("#mentions");
  if (box.hidden) return false;
  const options = [...box.children];
  const index = options.findIndex((option) => option.getAttribute("aria-selected") === "true");
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    options[index].setAttribute("aria-selected", "false");
    options.at((index + step) % options.length).setAttribute("aria-selected", "true");
  } else if (event.key === "Enter" || event.key === "Tab") {
    options[index].click();
  } else if (event.key === "Escape") {
    closeMentions();
  } else {
    return false;
  }
  event.preventDefault();
  return true;
}

// --- Conversation menu ---

$("#back").addEventListener("click", showList);
$("#open-room").addEventListener("click", () => openTab(client.callUrl(chat.token)));
$("#join-call").addEventListener("click", () => openTab(client.callUrl(chat.token)));
$("#copy-link").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(client.callUrl(chat.token));
    setStatus(t("linkCopied"), 3);
  } catch (error) {
    report(error);
  }
});
$("#favorite").addEventListener("click", async () => {
  try {
    await client.setFavorite(chat.token, !chat.room.isFavorite);
    await refreshRooms();
  } catch (error) {
    report(error);
  }
});
$("#mark-unread").addEventListener("click", async () => {
  const { token } = chat;
  closeRoom(); // otherwise the next message would mark it as read again
  try {
    await client.markUnread(token);
  } catch (error) {
    report(error);
  }
  if ($("#setup").hidden) showList();
});
$("#clear").addEventListener("click", async () => {
  const current = chat;
  if (!(await confirmDialog(t("confirmClear", current.room.displayName), t("clearHistory")))) return;
  try {
    await client.clearHistory(current.token);
    if (chat === current) openRoom(current.token);
  } catch (error) {
    report(error);
  }
});
for (const menu of document.querySelectorAll(".menu")) menu.addEventListener("click", () => menu.hidePopover());

// Links leave the popup behind them.
document.addEventListener("click", (event) => {
  const anchor = event.target.closest("a[href]");
  if (!anchor) return;
  event.preventDefault();
  openTab(anchor.href);
});

// --- Start ---

async function start() {
  const settings = await loadSettings();
  if (!isConfigured(settings)) return showSetup("welcome");
  if (!(await hasHostAccess(settings.url))) return showSetup("permission");
  client = new TalkClient(settings);
  $("#list").hidden = true;
  setStatus(t("loading"));
  for (;;) {
    try {
      [{ features, conversations }, rooms] = await Promise.all([client.capabilities(), client.rooms()]);
      break;
    } catch (error) {
      if (report(error)) return;
      setStatus(t("reconnecting"));
      await pause(5000);
    }
  }
  setStatus(null);
  // Older servers do not tell: they answer 403 when it is not allowed.
  $("#new-room").hidden = conversations["can-create"] === false;
  showBadge(rooms);
  if (rooms.some(({ token }) => token === settings.room_id)) openRoom(settings.room_id);
  else {
    show("list");
    renderRooms();
    $("#search").focus();
  }
  setInterval(() => {
    if (document.visibilityState === "visible" && $("#setup").hidden) {
      refreshRooms().catch((error) => error.status === 401 && report(error));
    }
  }, ROOMS_INTERVAL);
}

// The sidebar outlives a (dis)connection made in the options page.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.password || changes.url)) location.reload();
});
// Click on a notification while the sidebar is open.
browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id || message?.type !== "open" || !client || VIEW === "popup") return;
  refreshRooms().then(() => chat?.token !== message.token && openRoom(message.token), report);
});
browser.permissions.onAdded.addListener(() => {
  if (!$("#setup").hidden) location.reload();
});

start();
