// Client for the Nextcloud Talk (spreed) OCS API.

export const USER_AGENT = "Nextcloud Talk";

const CHAT = "/ocs/v2.php/apps/spreed/api/v1";
const ROOM = "/ocs/v2.php/apps/spreed/api/v4";

export const RoomType = { ONE_TO_ONE: 1, GROUP: 2, PUBLIC: 3, CHANGELOG: 4, FORMER: 5, NOTE: 6 };

export class ApiError extends Error {
  /** @param {number} status HTTP status, 0 when the server is unreachable. */
  constructor(status) {
    super(status ? `HTTP ${status}` : "Network error");
    this.name = "ApiError";
    this.status = status;
  }
}

function basicAuth(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  return `Basic ${btoa(String.fromCharCode(...bytes))}`;
}

export class TalkClient {
  #headers;

  constructor({ url, username, password }) {
    this.url = url;
    this.username = username;
    this.#headers = {
      Authorization: basicAuth(username, password),
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "OCS-APIRequest": "true",
    };
  }

  async #fetch(path, { method = "GET", query, body, signal } = {}) {
    const url = new URL(this.url + path);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const headers = { ...this.#headers };
    if (body) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        signal,
        credentials: "omit",
        cache: method === "GET" ? "default" : "no-store",
        body: body && JSON.stringify(body),
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new ApiError(0);
    }
    if (!response.ok && response.status !== 304) throw new ApiError(response.status);
    return response;
  }

  async #ocs(path, options) {
    const response = await this.#fetch(path, options);
    if (response.status === 304) return { data: [], headers: response.headers, status: 304 };
    try {
      const json = await response.json();
      return { data: json.ocs.data, headers: response.headers, status: response.status };
    } catch (error) {
      if (error.name === "AbortError") throw error;
      // A captive portal or a proxy answered instead of Nextcloud.
      throw new ApiError(0);
    }
  }

  #chat(token, suffix = "") {
    return `${CHAT}/chat/${encodeURIComponent(token)}${suffix}`;
  }

  #room(token, suffix = "") {
    return `${ROOM}/room/${encodeURIComponent(token)}${suffix}`;
  }

  // --- Server ---

  async capabilities() {
    const { data } = await this.#ocs("/ocs/v2.php/cloud/capabilities");
    const spreed = data.capabilities?.spreed;
    return { features: new Set(spreed?.features ?? []), conversations: spreed?.config?.conversations ?? {} };
  }

  revokeAppPassword() {
    return this.#ocs("/ocs/v2.php/core/apppassword", { method: "DELETE" });
  }

  async image(path, signal) {
    const response = await this.#fetch(path, { signal });
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new ApiError(415);
    return blob;
  }

  // --- Conversations ---

  async rooms() {
    const { data } = await this.#ocs(`${ROOM}/room`, { query: { noStatusUpdate: 1 } });
    return data;
  }

  async createOneToOne(userId) {
    const { data } = await this.#ocs(`${ROOM}/room`, {
      method: "POST",
      body: { roomType: RoomType.ONE_TO_ONE, invite: userId },
    });
    return data;
  }

  /** Group conversation, or public one: anyone with the link can join it. */
  async createRoom({ name, isPublic, password }) {
    const body = { roomType: isPublic ? RoomType.PUBLIC : RoomType.GROUP, roomName: name };
    if (isPublic && password) body.password = password;
    const { data } = await this.#ocs(`${ROOM}/room`, { method: "POST", body });
    return data;
  }

  addParticipant(token, userId) {
    return this.#ocs(this.#room(token, "/participants"), {
      method: "POST",
      body: { newParticipant: userId, source: "users" },
    });
  }

  setFavorite(token, favorite) {
    return this.#ocs(this.#room(token, "/favorite"), { method: favorite ? "POST" : "DELETE" });
  }

  async searchUsers(search, signal) {
    const { data } = await this.#ocs("/ocs/v2.php/core/autocomplete/get", {
      query: { search, itemType: "call", itemId: "new", "shareTypes[]": 0, limit: 8 },
      signal,
    });
    return data.filter((entry) => entry.source === "users");
  }

  // --- Messages ---

  /** History page, oldest first. `before` is the offset given by the previous page. */
  async history(token, { before, limit = 50, signal } = {}) {
    const query = { lookIntoFuture: 0, limit, setReadMarker: 0 };
    if (before) query.lastKnownMessageId = before;
    const { data, headers, status } = await this.#ocs(this.#chat(token), { query, signal });
    return {
      messages: data.reverse(),
      offset: Number(headers.get("X-Chat-Last-Given")) || 0,
      end: status === 304 || data.length < limit,
    };
  }

  /** Long poll: resolves with the new messages, or [] after the timeout. */
  async poll(token, after, signal) {
    const { data } = await this.#ocs(this.#chat(token), {
      query: { lookIntoFuture: 1, timeout: 30, lastKnownMessageId: after, setReadMarker: 0 },
      signal,
    });
    return data;
  }

  async send(token, { message, replyTo, referenceId }) {
    const body = { message, referenceId };
    if (replyTo) body.replyTo = replyTo;
    const { data } = await this.#ocs(this.#chat(token), { method: "POST", body });
    return data;
  }

  async edit(token, id, message) {
    const { data } = await this.#ocs(this.#chat(token, `/${id}`), { method: "PUT", body: { message } });
    return data;
  }

  async remove(token, id) {
    const { data } = await this.#ocs(this.#chat(token, `/${id}`), { method: "DELETE" });
    return data;
  }

  clearHistory(token) {
    return this.#ocs(this.#chat(token), { method: "DELETE" });
  }

  markRead(token, lastReadMessage) {
    return this.#ocs(this.#chat(token, "/read"), { method: "POST", body: { lastReadMessage } });
  }

  markUnread(token) {
    return this.#ocs(this.#chat(token, "/read"), { method: "DELETE" });
  }

  async mentions(token, search, signal) {
    const { data } = await this.#ocs(this.#chat(token, "/mentions"), {
      query: { search, limit: 6 },
      signal,
    });
    return data;
  }

  react(token, id, reaction, add) {
    return this.#ocs(`${CHAT}/reaction/${encodeURIComponent(token)}/${id}`, {
      method: add ? "POST" : "DELETE",
      body: { reaction },
    });
  }

  // --- Paths ---

  roomAvatarPath(room) {
    const version = encodeURIComponent(room.avatarVersion ?? "");
    return `${CHAT}/room/${encodeURIComponent(room.token)}/avatar?v=${version}`;
  }

  userAvatarPath(userId) {
    return `/index.php/avatar/${encodeURIComponent(userId)}/64`;
  }

  previewPath(fileId) {
    return `/index.php/core/preview?fileId=${encodeURIComponent(fileId)}&x=480&y=320&a=1`;
  }

  callUrl(token) {
    return `${this.url}/index.php/call/${encodeURIComponent(token)}`;
  }
}

// --- Login flow v2 (https://docs.nextcloud.com → Login Flow) ---

export async function startLogin(server) {
  let response;
  try {
    response = await fetch(`${server}/index.php/login/v2`, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0);
  }
  if (!response.ok) throw new ApiError(response.status);
  let login, endpoint, token;
  try {
    ({ login, poll: { endpoint, token } } = await response.json());
  } catch {
    throw new ApiError(404);
  }
  // Behind a reverse proxy Nextcloud may advertise http:// or an internal
  // name: stay on the origin the user typed and gave access to.
  const rebase = (value) => {
    const { pathname, search } = new URL(value);
    return new URL(server).origin + pathname + search;
  };
  return { login: rebase(login), endpoint: rebase(endpoint), token };
}

/** Resolves with the credentials, or null while the user has not approved yet. */
export async function pollLogin({ endpoint, token }) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json" },
      credentials: "omit",
      cache: "no-store",
      body: JSON.stringify({ token }),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const { loginName, appPassword } = await response.json();
  return { username: loginName, password: appPassword };
}
