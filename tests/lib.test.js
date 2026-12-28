import assert from "node:assert/strict";
import { test } from "node:test";

import { TalkClient } from "../lib/api.js";
import { plainText, safeUrl } from "../lib/richtext.js";
import { canPost, detectNews, isModerator, sortRooms, unreadTotal } from "../lib/rooms.js";
import { normalizeServer, originPattern } from "../lib/settings.js";

const room = (values) => ({
  token: "a", type: 2, participantType: 3, permissions: 254, readOnly: 0, lobbyState: 0,
  notificationLevel: 0, unreadMessages: 1, unreadMention: false, actorType: "users", actorId: "me",
  lastMessage: { id: 10, actorType: "users", actorId: "alice", systemMessage: "" },
  ...values,
});

test("server address is normalized", () => {
  assert.equal(normalizeServer(" cloud.example.com/ "), "https://cloud.example.com");
  assert.equal(normalizeServer("https://example.com/nc/index.php/apps/spreed/"), "https://example.com/nc");
  assert.equal(normalizeServer("http://localhost:8080/call/abc"), "http://localhost:8080");
  assert.throws(() => normalizeServer("ftp://example.com"));
  assert.throws(() => normalizeServer(""));
});

test("host permission covers a single host", () => {
  assert.equal(originPattern("https://cloud.example.com:8443/nc"), "https://cloud.example.com/*");
});

test("only http(s) links are accepted", () => {
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,x"), null);
});

test("preview text resolves parameters and drops markdown", () => {
  const messageParameters = { "mention-user1": { name: "Alice" } };
  assert.equal(plainText({ message: "**Hi** {mention-user1}\n{constructor}", messageParameters, markdown: true }), "Hi Alice {constructor}");
  assert.equal(plainText({ message: "**raw**", messageParameters: [] }), "**raw**");
});

test("writing rights", () => {
  assert.equal(canPost(room()), true);
  assert.equal(canPost(room({ readOnly: 1 })), false);
  assert.equal(canPost(room({ permissions: 1 })), false);
  assert.equal(canPost(room({ lobbyState: 1 })), false);
  assert.equal(canPost(room({ lobbyState: 1, participantType: 1 })), true);
  assert.equal(isModerator(room({ type: 1, participantType: 1 })), false);
});

test("favorites come first, then the latest activity", () => {
  const rooms = [room({ token: "old", lastActivity: 1 }), room({ token: "new", lastActivity: 2 }), room({ token: "fav", lastActivity: 0, isFavorite: true })];
  assert.deepEqual(sortRooms(rooms).map(({ token }) => token), ["fav", "new", "old"]);
});

test("muted and archived conversations are not counted", () => {
  assert.equal(unreadTotal([room({ unreadMessages: 2 }), room({ notificationLevel: 3 }), room({ isArchived: true })]), 2);
});

test("notifications follow the level of the conversation", () => {
  const seen = { a: { id: 5, mention: false } };
  const announced = (values, before = seen) => detectNews([room(values)], before).news.length;
  assert.equal(announced({ type: 1 }, null), 0, "first poll of a session");
  assert.equal(announced({ type: 1 }), 1, "one-to-one");
  assert.equal(announced({}), 0, "group without mention");
  assert.equal(announced({ unreadMention: true }), 1, "group with mention");
  assert.equal(announced({ unreadMention: true }, { a: { id: 5, mention: true } }), 0, "mention already announced");
  assert.equal(announced({ notificationLevel: 1 }), 1, "always");
  assert.equal(announced({ type: 1, notificationLevel: 3 }), 0, "never");
  assert.equal(announced({ type: 1 }, { a: { id: 10, mention: false } }), 0, "already seen");
  assert.equal(announced({ type: 1, actorId: "alice" }), 0, "own message");
});

test("createRoom sends the type, and a password only for a public conversation", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    sent.push({ path: url.pathname, method, body: JSON.parse(body) });
    return Response.json({ ocs: { data: { token: "abc" } } }, { status: 201 });
  });
  const client = new TalkClient({ url: "https://example.com", username: "me", password: "secret" });
  assert.equal((await client.createRoom({ name: "Team", isPublic: false, password: "x" })).token, "abc");
  await client.createRoom({ name: "Open", isPublic: true, password: "x" });
  await client.addParticipant("abc", "alice");
  const path = "/ocs/v2.php/apps/spreed/api/v4/room";
  assert.deepEqual(sent, [
    { path, method: "POST", body: { roomType: 2, roomName: "Team" } },
    { path, method: "POST", body: { roomType: 3, roomName: "Open", password: "x" } },
    { path: `${path}/abc/participants`, method: "POST", body: { newParticipant: "alice", source: "users" } },
  ]);
});
