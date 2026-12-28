// Pure helpers on conversations, shared by the background page and the panel.
import { RoomType } from "./api.js";

const LEVEL = { DEFAULT: 0, ALWAYS: 1, MENTION: 2, NEVER: 3 };

export function isModerator(room) {
  const personal = [RoomType.ONE_TO_ONE, RoomType.FORMER].includes(room.type);
  return !personal && [1, 2, 6].includes(room.participantType);
}

export function canPost(room) {
  const lobby = room.lobbyState === 1 && !isModerator(room);
  const denied = room.permissions > 0 && !(room.permissions & 128);
  return !room.readOnly && !lobby && !denied && room.type !== RoomType.CHANGELOG;
}

export function sortRooms(rooms) {
  return [...rooms].sort(
    (a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || b.lastActivity - a.lastActivity,
  );
}

function notificationLevel(room) {
  if (room.notificationLevel && room.notificationLevel !== LEVEL.DEFAULT) return room.notificationLevel;
  return room.type === RoomType.ONE_TO_ONE ? LEVEL.ALWAYS : LEVEL.MENTION;
}

export function unreadTotal(rooms) {
  return rooms
    .filter((room) => !room.isArchived && notificationLevel(room) !== LEVEL.NEVER)
    .reduce((sum, room) => sum + (room.unreadMessages ?? 0), 0);
}

/**
 * Compares two polls and returns the conversations worth a notification,
 * following the notification level chosen for each of them in Nextcloud.
 * `seen` is null on the first poll of a session: nothing is announced then.
 */
export function detectNews(rooms, seen) {
  const next = {};
  const news = [];
  for (const room of rooms) {
    const last = room.lastMessage;
    const id = last?.id ?? 0;
    next[room.token] = { id, mention: Boolean(room.unreadMention) };
    if (!seen || !room.unreadMessages || room.isArchived) continue;
    const before = seen[room.token] ?? { id: 0, mention: false };
    const own = last?.actorType === room.actorType && last?.actorId === room.actorId;
    if (id <= before.id || own || last.systemMessage) continue;
    const level = notificationLevel(room);
    const newMention = room.unreadMention && !before.mention;
    if (level === LEVEL.ALWAYS || (level === LEVEL.MENTION && newMention)) news.push(room);
  }
  return { news, next };
}

export function showBadge(rooms) {
  const total = unreadTotal(rooms);
  browser.action.setBadgeBackgroundColor({ color: "#c9282d" });
  browser.action.setBadgeTextColor({ color: "#ffffff" });
  browser.action.setBadgeText({ text: total > 99 ? "99+" : total ? String(total) : "" });
}
