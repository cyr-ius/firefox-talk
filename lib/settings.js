// Persistent settings (storage.local) and per-session state (storage.session).

const DEFAULTS = {
  url: "",
  username: "",
  password: "",
  room_id: "",
  notify: true,
  notifyPreview: true,
  pollMinutes: 1,
};

/** Turns what the user typed into a clean base URL, or throws. */
export function normalizeServer(input) {
  let value = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || !url.hostname) {
    throw new TypeError("Unsupported server address");
  }
  // Accept an address copied from the browser bar (…/apps/spreed, /call/abc…).
  const path = url.pathname
    .replace(/\/(index\.php|apps|call|login)(\/.*)?$/, "")
    .replace(/\/+$/, "");
  return url.origin + path;
}

/** Match pattern to request for a server. Patterns cannot carry a port. */
export function originPattern(server) {
  const { protocol, hostname } = new URL(server);
  return `${protocol}//${hostname}/*`;
}

export async function loadSettings() {
  const settings = await browser.storage.local.get(DEFAULTS);
  // Versions before 3.0 stored the address exactly as typed.
  if (settings.url) {
    try {
      settings.url = normalizeServer(settings.url);
    } catch {
      settings.url = "";
    }
  }
  return settings;
}

export function saveSettings(values) {
  return browser.storage.local.set(values);
}

export function isConfigured(settings) {
  return Boolean(settings.url && settings.username && settings.password);
}

export function hasHostAccess(server) {
  return browser.permissions.contains({ origins: [originPattern(server)] });
}

const draftKey = (token) => `draft:${token}`;

export async function getDraft(token) {
  const key = draftKey(token);
  return (await browser.storage.session.get(key))[key] ?? "";
}

export function setDraft(token, text) {
  const key = draftKey(token);
  return text
    ? browser.storage.session.set({ [key]: text })
    : browser.storage.session.remove(key);
}
