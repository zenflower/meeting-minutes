// Speaker labels from diarization are "A", "B", ...; users map them to names.

export function speakerLabels(meeting) {
  const seen = [];
  for (const u of meeting.utterances || []) if (!seen.includes(u.speaker)) seen.push(u.speaker);
  return seen;
}

export function speakerName(meeting, label) {
  const name = meeting.speakers?.[label]?.trim();
  return name || `화자 ${label}`;
}

/** Distinct attendee names in order of first appearance (two labels may share a name). */
export function attendeeNames(meeting) {
  const names = [];
  for (const label of speakerLabels(meeting)) {
    const n = speakerName(meeting, label);
    if (!names.includes(n)) names.push(n);
  }
  return names;
}

/** Speaking time per label, in seconds. */
export function speakingTime(meeting) {
  const t = {};
  for (const u of meeting.utterances || []) t[u.speaker] = (t[u.speaker] || 0) + (u.end - u.start) / 1000;
  return t;
}

const COLORS = ["#2563eb", "#db2777", "#059669", "#d97706", "#7c3aed", "#0891b2", "#dc2626", "#4d7c0f"];
export function speakerColor(meeting, label) {
  const i = speakerLabels(meeting).indexOf(label);
  return COLORS[(i < 0 ? 0 : i) % COLORS.length];
}
