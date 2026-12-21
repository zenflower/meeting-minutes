// Date/time helpers. All display is in the device's local time zone.

const pad = (n) => String(n).padStart(2, "0");

function valid(y, mo, d, h = 0, mi = 0, s = 0) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(y, mo - 1, d, h, mi, s);
  return isNaN(date) ? null : date;
}

/**
 * Try to read the recording start time from a phone recorder file name.
 * Handles e.g. "음성 251221_143005.m4a" (Samsung, yyMMdd_HHmmss),
 * "20261221_143005.m4a", "2026-12-21 14.30.05.m4a", "Recording 2026-12-21 14-30.m4a".
 */
export function dateFromFileName(name) {
  const base = name.replace(/\.[^.]+$/, "");
  let m = base.match(/(20\d{2})[-_. ]?(\d{2})[-_. ]?(\d{2})[ _T-]+(\d{2})[-_.:h ]?(\d{2})(?:[-_.:m ]?(\d{2}))?/);
  if (m) return valid(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0));
  m = base.match(/(?<!\d)(\d{2})(\d{2})(\d{2})[_ -](\d{2})(\d{2})(\d{2})?(?!\d)/);
  if (m) return valid(2000 + +m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0));
  m = base.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  return null;
}

/** Value for <input type="datetime-local"> */
export function toLocalInput(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value) {
  const d = new Date(value);
  return isNaN(d) ? null : d;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** "2026년 12월 21일 (월) 14:30" */
export function formatDateTime(date) {
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 (${WEEKDAYS[date.getDay()]}) ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatOffset(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mi = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(mi)}:${pad(s % 60)}` : `${pad(mi)}:${pad(s % 60)}`;
}

export function formatDuration(sec) {
  if (sec < 60) return `${Math.max(1, Math.round(sec))}초`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

/** "14:30 ~ 15:42" */
export function formatRange(start, durationSec) {
  const end = new Date(start.getTime() + durationSec * 1000);
  const sameDay = end.toDateString() === start.toDateString();
  const endStr = sameDay ? `${pad(end.getHours())}:${pad(end.getMinutes())}` : formatDateTime(end);
  return `${formatDateTime(start)} ~ ${endStr}`;
}

/** Absolute clock time of an utterance. */
export function utteranceTime(meeting, startMs) {
  return new Date(new Date(meeting.startedAt).getTime() + startMs);
}
