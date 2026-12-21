import { formatClock, formatRange, utteranceTime } from "./time.js";
import { speakerName, attendeeNames } from "./speakers.js";

export function minutesHeader(meeting) {
  return {
    title: meeting.minutes?.title || meeting.title || "회의록",
    when: formatRange(new Date(meeting.startedAt), meeting.durationSec || 0),
    attendees: attendeeNames(meeting).join(", "),
  };
}

/** Minutes as Markdown (also reads fine as plain text). */
export function minutesToMarkdown(meeting) {
  const m = meeting.minutes;
  const h = minutesHeader(meeting);
  const out = [`# ${h.title}`, "", `- 일시: ${h.when}`, `- 참석자: ${h.attendees}`, ""];
  out.push("## 요약", "", m.summary, "");
  if (m.topics.length) {
    out.push("## 논의 내용", "");
    m.topics.forEach((t, i) => {
      out.push(`### ${i + 1}. ${t.title}${t.start_time ? ` (${t.start_time}~)` : ""}`, "");
      t.points.forEach((p) => out.push(`- ${p.speaker ? `[${p.speaker}] ` : ""}${p.content}`));
      out.push("");
    });
  }
  out.push("## 결정사항", "");
  (m.decisions.length ? m.decisions : ["없음"]).forEach((d) => out.push(`- ${d}`));
  out.push("", "## 할 일", "");
  if (m.action_items.length) {
    out.push("| 할 일 | 담당자 | 기한 |", "|---|---|---|");
    m.action_items.forEach((a) => out.push(`| ${a.task} | ${a.owner} | ${a.due} |`));
  } else out.push("- 없음");
  if (m.open_issues.length) {
    out.push("", "## 미결 사항", "");
    m.open_issues.forEach((d) => out.push(`- ${d}`));
  }
  return out.join("\n") + "\n";
}

export function transcriptToText(meeting) {
  const h = minutesHeader(meeting);
  const lines = [`${meeting.title || h.title} 대화록`, `일시: ${h.when}`, `참석자: ${h.attendees}`, ""];
  for (const u of meeting.utterances) {
    lines.push(`[${formatClock(utteranceTime(meeting, u.start))}] ${speakerName(meeting, u.speaker)}: ${u.text}`);
  }
  return lines.join("\n") + "\n";
}

export function download(filename, blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(a.href);
  }, 10000);
}

export function safeFileName(meeting, suffix, ext) {
  const d = new Date(meeting.startedAt);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const title = (meeting.minutes?.title || meeting.title || "회의").replace(/[\\/:*?"<>|]/g, "").slice(0, 40);
  return `${ymd}_${title}_${suffix}.${ext}`;
}

/** Word document of the minutes (+ transcript as an appendix). */
export async function minutesToDocx(meeting) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, PageBreak } =
    await import("docx");
  const m = meeting.minutes;
  const h = minutesHeader(meeting);
  const font = "Malgun Gothic";
  const p = (text, opts = {}) => new Paragraph({ children: [new TextRun({ text, font })], ...opts });
  const heading = (text, level) => new Paragraph({ heading: level, children: [new TextRun({ text, font })] });
  const bullet = (text) => p(text, { bullet: { level: 0 } });
  const labelLine = (label, value) =>
    new Paragraph({ children: [new TextRun({ text: `${label}: `, bold: true, font }), new TextRun({ text: value, font })] });
  const cell = (text, bold = false) =>
    new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold, font })] })] });

  const children = [
    heading(h.title, HeadingLevel.TITLE),
    labelLine("일시", h.when),
    labelLine("참석자", h.attendees),
    heading("요약", HeadingLevel.HEADING_1),
    p(m.summary),
  ];
  if (m.topics.length) {
    children.push(heading("논의 내용", HeadingLevel.HEADING_1));
    m.topics.forEach((t, i) => {
      children.push(heading(`${i + 1}. ${t.title}${t.start_time ? ` (${t.start_time}~)` : ""}`, HeadingLevel.HEADING_2));
      t.points.forEach((pt) => children.push(bullet(`${pt.speaker ? `[${pt.speaker}] ` : ""}${pt.content}`)));
    });
  }
  children.push(heading("결정사항", HeadingLevel.HEADING_1));
  (m.decisions.length ? m.decisions : ["없음"]).forEach((d) => children.push(bullet(d)));
  children.push(heading("할 일", HeadingLevel.HEADING_1));
  if (m.action_items.length) {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ tableHeader: true, children: [cell("할 일", true), cell("담당자", true), cell("기한", true)] }),
          ...m.action_items.map((a) => new TableRow({ children: [cell(a.task), cell(a.owner), cell(a.due)] })),
        ],
      })
    );
  } else children.push(bullet("없음"));
  if (m.open_issues.length) {
    children.push(heading("미결 사항", HeadingLevel.HEADING_1));
    m.open_issues.forEach((d) => children.push(bullet(d)));
  }
  children.push(new Paragraph({ children: [new PageBreak()] }), heading("부록: 대화록", HeadingLevel.HEADING_1));
  for (const u of meeting.utterances) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({ text: `[${formatClock(utteranceTime(meeting, u.start))}] `, color: "888888", font }),
          new TextRun({ text: `${speakerName(meeting, u.speaker)}: `, bold: true, font }),
          new TextRun({ text: u.text, font }),
        ],
      })
    );
  }
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBlob(doc);
}
