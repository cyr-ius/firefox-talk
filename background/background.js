// Event page: Firefox suspends it when idle, so nothing is kept in globals
// that could not be lost. Polling is driven by an alarm, state by storage.
import { TalkClient, pollLogin, startLogin } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { plainText } from "../lib/richtext.js";
import { detectNews, showBadge } from "../lib/rooms.js";
import {
  getDraft,
  hasHostAccess,
  isConfigured,
  loadSettings,
  normalizeServer,
  saveSettings,
  setDraft,
} from "../lib/settings.js";

const POLL = "poll";
const LOGIN = "login";
const LOGIN_LIFETIME = 20 * 60 * 1000; // validity of a login token on the server
const LOGIN_INTERVAL = 2000;

// --- Unread messages ---

async function scheduleAlarm(reset = false) {
  const { pollMinutes } = await loadSettings();
  if (!reset && (await browser.alarms.get(POLL))) return;
  browser.alarms.create(POLL, { delayInMinutes: 0.05, periodInMinutes: Math.max(1, Number(pollMinutes) || 1) });
}

async function checkMessages() {
  const settings = await loadSettings();
  if (!isConfigured(settings) || !(await hasHostAccess(settings.url))) {
    browser.action.setBadgeText({ text: "" });
    return;
  }
  let rooms;
  try {
    rooms = await new TalkClient(settings).rooms();
  } catch (error) {
    if (error.status === 401) {
      browser.action.setBadgeText({ text: "!" });
    }
    return; // offline or in maintenance: the next alarm tries again
  }
  showBadge(rooms);
  const { seen = null } = await browser.storage.session.get("seen");
  const { news, next } = detectNews(rooms, seen);
  await browser.storage.session.set({ seen: next });
  if (!settings.notify) return;
  for (const room of news) {
    const author = room.lastMessage.actorDisplayName;
    const text = plainText(room.lastMessage);
    browser.notifications.create(`room:${room.token}`, {
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/talk-48.png"),
      title: room.displayName,
      message: !settings.notifyPreview
        ? t("notificationNewMessage")
        : author && author !== room.displayName
          ? `${author}: ${text}`
          : text,
    });
  }
}

browser.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith("room:")) return;
  browser.notifications.clear(id);
  await openConversation(id.slice("room:".length));
});

/** Shows a conversation in the sidebar if it is open, else in the popup. */
async function openConversation(token) {
  await saveSettings({ room_id: token }); // the panel starts on this conversation
  const target = await browser.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  if (target) {
    await browser.windows.update(target.id, { focused: true });
    if (await browser.sidebarAction.isOpen({ windowId: target.id })) {
      await browser.runtime.sendMessage({ type: "open", token }).catch(() => {});
      return;
    }
    try {
      await browser.action.openPopup({ windowId: target.id });
      return;
    } catch {
      // Older versions of Firefox only allow it after a click on the page.
    }
  }
  await browser.windows.create({ url: "/popup/talk.html?view=window", type: "popup", width: 440, height: 640 });
}

const testNotification = () =>
  browser.notifications.create("test", {
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/talk-48.png"),
    title: "Nextcloud Talk",
    message: t("notificationTest"),
  });

// --- Connection ---

async function connect(address, optionsTab) {
  const server = normalizeServer(address);
  await browser.storage.session.remove("loginError");
  const { login, endpoint, token } = await startLogin(server);
  const tab = await browser.tabs.create({ url: login });
  await browser.storage.session.set({
    login: { server, endpoint, token, tab: tab.id, optionsTab, expires: Date.now() + LOGIN_LIFETIME },
  });
  browser.alarms.create(LOGIN, { periodInMinutes: 1 });
  watchLogin();
}

async function endLogin() {
  await browser.storage.session.remove("login");
  await browser.alarms.clear(LOGIN);
}

let checkingLogin = false;

/** Asks once whether the user approved. Returns true while still waiting. */
async function checkLogin() {
  const { login } = await browser.storage.session.get("login");
  if (!login) return false;
  if (checkingLogin) return true;
  checkingLogin = true;
  try {
    if (Date.now() > login.expires) {
      await endLogin();
      return false;
    }
    const credentials = await pollLogin(login);
    if (!credentials) return true;
    // The server gives the password only once: store it whatever comes next.
    const previous = await loadSettings();
    const sameAccount = previous.url === login.server && previous.username === credentials.username;
    try {
      await saveSettings({ url: login.server, ...credentials, room_id: sameAccount ? previous.room_id : "" });
    } catch (error) {
      // Typically a full disk. The password is lost: do not leave it valid.
      console.error("The credentials could not be saved:", error.name);
      await new TalkClient({ url: login.server, ...credentials }).revokeAppPassword().catch(() => {});
      await browser.storage.session.set({ loginError: "errorStorage" });
      await endLogin();
      return false;
    }
    await browser.storage.session.remove("seen");
    await endLogin();
    if (login.optionsTab) await browser.tabs.update(login.optionsTab, { active: true }).catch(() => {});
    await browser.tabs.remove(login.tab).catch(() => {});
    checkMessages();
    return false;
  } finally {
    checkingLogin = false;
  }
}

async function watchLogin() {
  while (await checkLogin()) await new Promise((resolve) => setTimeout(resolve, LOGIN_INTERVAL));
}

// If the page was suspended meanwhile, moving forward in the login tab (or the
// alarm) wakes it up.
browser.tabs.onUpdated.addListener(
  async (tabId) => {
    const { login } = await browser.storage.session.get("login");
    if (login?.tab === tabId) checkLogin();
  },
  { properties: ["status"] },
);

browser.tabs.onRemoved.addListener(async (tabId) => {
  const { login } = await browser.storage.session.get("login");
  if (login?.tab !== tabId) return;
  // Closing the tab right after approving is fine; otherwise it is a cancel.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (await checkLogin()) await endLogin();
});

async function disconnect() {
  const settings = await loadSettings();
  let revoked = false;
  try {
    await new TalkClient(settings).revokeAppPassword();
    revoked = true;
  } catch (error) {
    revoked = error.status === 401; // already revoked on the server
  }
  await browser.storage.local.remove(["username", "password", "room_id"]);
  await browser.storage.session.clear();
  browser.action.setBadgeText({ text: "" });
  return { revoked };
}

// --- Messages from the panel and the options page ---

const handlers = {
  // Sent from here so that closing the popup does not cancel the request.
  async send({ token, message, replyTo, referenceId }) {
    const client = new TalkClient(await loadSettings());
    const sent = await client.send(token, { message, replyTo, referenceId });
    if ((await getDraft(token)).trim() === message) await setDraft(token, "");
    return sent;
  },
  connect: ({ address }, sender) => connect(address, sender.tab?.id),
  cancelLogin: endLogin,
  disconnect,
  testNotification,
};

browser.runtime.onMessage.addListener(async (request, sender) => {
  if (sender.id !== browser.runtime.id || !Object.hasOwn(handlers, request?.type)) return undefined;
  try {
    return { ok: true, data: await handlers[request.type](request, sender) };
  } catch (error) {
    return { ok: false, status: error.status ?? -1 };
  }
});

browser.alarms.onAlarm.addListener(({ name }) => {
  if (name === POLL) checkMessages();
  if (name === LOGIN) checkLogin();
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pollMinutes) scheduleAlarm(true);
});

browser.runtime.onStartup.addListener(() => scheduleAlarm());
browser.runtime.onInstalled.addListener(({ reason }) => {
  scheduleAlarm(true);
  if (reason === "install") browser.runtime.openOptionsPage();
});
