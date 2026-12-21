import { get, set, del, keys, getMany } from "idb-keyval";

const SETTINGS_KEY = "settings";
const MEETING_PREFIX = "meeting:";

export const DEFAULT_SETTINGS = {
  assemblyKey: "",
  claudeKey: "",
  model: "claude-opus-5-5",
};

export async function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...((await get(SETTINGS_KEY)) || {}) };
}

export async function saveSettings(settings) {
  await set(SETTINGS_KEY, settings);
}

export async function listMeetings() {
  const all = (await keys()).filter((k) => typeof k === "string" && k.startsWith(MEETING_PREFIX));
  const meetings = (await getMany(all)).filter(Boolean);
  return meetings.sort((a, b) => (b.startedAt || "").localeCompare(a.startedAt || ""));
}

export async function getMeeting(id) {
  return get(MEETING_PREFIX + id);
}

export async function saveMeeting(meeting) {
  meeting.updatedAt = new Date().toISOString();
  await set(MEETING_PREFIX + meeting.id, meeting);
  return meeting;
}

export async function deleteMeeting(id) {
  await del(MEETING_PREFIX + id);
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
