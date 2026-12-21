import "./style.css";
import { loadSettings, saveSettings, listMeetings, getMeeting, saveMeeting, deleteMeeting, newId } from "./store.js";
import { uploadFile, submitTranscript, waitForTranscript, toUtterances } from "./assembly.js";
import { generateMinutes } from "./claude.js";
import {
  dateFromFileName,
  toLocalInput,
  fromLocalInput,
  formatDateTime,
  formatClock,
  formatOffset,
  formatDuration,
  formatRange,
  utteranceTime,
} from "./time.js";
import { speakerLabels, speakerName, attendeeNames, speakingTime, speakerColor } from "./speakers.js";
import { minutesToMarkdown, transcriptToText, minutesToDocx, download, safeFileName, minutesHeader } from "./export.js";

const app = document.getElementById("app");
let settings = null;
const pendingFiles = new Map(); // meetingId -> File (only while this tab is open)
const running = new Set(); // meetingIds being processed
const progress = new Map(); // meetingId -> text

/* ---------- tiny DOM helper ---------- */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "value") node.value = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function toast(msg) {
  const t = el("div", { class: "toast" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

/* ---------- routing ---------- */
function route() {
  const hash = location.hash || "#/";
  const m = hash.match(/^#\/m\/(.+)$/);
  if (m) return renderMeeting(decodeURIComponent(m[1]));
  if (hash === "#/new") return renderNew();
  if (hash === "#/settings") return renderSettings();
  return renderHome();
}
window.addEventListener("hashchange", route);

function topbar(title, back) {
  return el(
    "header",
    { class: "topbar" },
    back ? el("a", { href: back, class: "back", "aria-label": "뒤로" }, "‹") : el("span", { class: "logo" }, "🎙️"),
    el("h1", {}, title),
    el("a", { href: "#/settings", class: "icon-btn", "aria-label": "설정" }, "⚙︎")
  );
}

const keysReady = () => settings.assemblyKey && settings.claudeKey;

/* ---------- home ---------- */
async function renderHome() {
  const meetings = await listMeetings();
  const list = meetings.length
    ? el(
        "ul",
        { class: "meeting-list" },
        meetings.map((m) =>
          el(
            "li",
            {},
            el(
              "a",
              { href: `#/m/${encodeURIComponent(m.id)}`, class: "card meeting-item" },
              el("div", { class: "mi-title" }, m.minutes?.title || m.title || "제목 없는 회의"),
              el(
                "div",
                { class: "mi-meta" },
                formatDateTime(new Date(m.startedAt)),
                m.durationSec ? ` · ${formatDuration(m.durationSec)}` : "",
                m.utterances ? ` · 참석자 ${attendeeNames(m).length}명` : ""
              ),
              statusBadge(m)
            )
          )
        )
      )
    : el("p", { class: "empty" }, "아직 회의가 없어요. 휴대폰 녹음 파일을 올려 첫 회의록을 만들어 보세요.");

  app.replaceChildren(
    topbar("회의록"),
    el(
      "main",
      {},
      !keysReady() &&
        el(
          "div",
          { class: "banner" },
          "시작하려면 먼저 API 키를 입력해 주세요. ",
          el("a", { href: "#/settings" }, "설정으로 가기")
        ),
      el("a", { href: "#/new", class: "btn primary big" }, "+ 녹음 파일로 새 회의록"),
      list
    )
  );
}

function statusBadge(m) {
  const map = {
    uploading: ["업로드 중", "wait"],
    transcribing: ["받아쓰는 중", "wait"],
    ready: [m.minutes ? "회의록 완료" : "이름 지정 대기", m.minutes ? "ok" : "todo"],
    error: ["오류", "err"],
  };
  const [text, cls] = map[m.status] || ["", ""];
  return text ? el("span", { class: `badge ${cls}` }, text) : null;
}

/* ---------- new meeting ---------- */
function renderNew() {
  if (!keysReady()) {
    toast("먼저 API 키를 입력해 주세요.");
    location.hash = "#/settings";
    return;
  }
  let file = null;
  let dateSource = "manual";
  const fileLabel = el("span", {}, "녹음 파일 고르기");
  const dateHint = el("small", { class: "hint" }, "");
  const dateInput = el("input", { type: "datetime-local", required: true, value: toLocalInput(new Date()) });
  const titleInput = el("input", { type: "text", placeholder: "예: 주간 업무 회의 (비워 두면 자동으로 지어요)" });
  const speakersSelect = el(
    "select",
    {},
    el("option", { value: "" }, "모름 (자동)"),
    [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => el("option", { value: n }, `${n}명`))
  );
  const noteInput = el("textarea", {
    rows: 3,
    placeholder: "선택: 참석자 이름, 안건, 전문 용어 등을 적으면 회의록이 더 정확해져요.",
  });
  const fileInput = el("input", {
    type: "file",
    accept: "audio/*,video/*,.m4a,.mp3,.wav,.aac,.amr,.3gp,.ogg,.webm,.mp4,.flac",
    class: "visually-hidden",
    id: "file",
    onchange: () => {
      file = fileInput.files[0];
      if (!file) return;
      fileLabel.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(1)}MB)`;
      const fromName = dateFromFileName(file.name);
      if (fromName) {
        dateInput.value = toLocalInput(fromName);
        dateSource = "filename";
        dateHint.textContent = "파일 이름에서 녹음 시작 시각을 읽었어요. 다르면 고쳐 주세요.";
      } else if (file.lastModified) {
        dateInput.value = toLocalInput(new Date(file.lastModified));
        dateSource = "modified";
        dateHint.textContent =
          "파일 저장 시각을 기준으로 했어요. 받아쓰기가 끝나면 녹음 길이만큼 빼서 시작 시각을 맞춰요. 다르면 고쳐 주세요.";
      }
    },
  });

  const submit = el("button", { type: "submit", class: "btn primary big" }, "받아쓰기 시작");
  const form = el(
    "form",
    {
      class: "card form",
      onsubmit: async (e) => {
        e.preventDefault();
        if (!file) return toast("녹음 파일을 골라 주세요.");
        const start = fromLocalInput(dateInput.value);
        if (!start) return toast("회의 날짜와 시간을 확인해 주세요.");
        submit.disabled = true;
        const meeting = {
          id: newId(),
          title: titleInput.value.trim(),
          note: noteInput.value.trim(),
          startedAt: start.toISOString(),
          dateSource: dateInput.dataset.touched ? "manual" : dateSource,
          fileName: file.name,
          speakersExpected: speakersSelect.value ? +speakersSelect.value : null,
          status: "uploading",
          speakers: {},
          createdAt: new Date().toISOString(),
        };
        await saveMeeting(meeting);
        pendingFiles.set(meeting.id, file);
        location.hash = `#/m/${encodeURIComponent(meeting.id)}`;
        processMeeting(meeting.id);
      },
    },
    el("label", { for: "file", class: "file-drop" }, "📁 ", fileLabel),
    fileInput,
    el("p", { class: "hint" }, "휴대폰 녹음기로 녹음한 파일(m4a, mp3 등)을 고르세요. 노트북에서는 휴대폰에서 옮긴 파일을 고르면 돼요."),
    el("label", {}, "회의 시작 날짜·시간", dateInput, dateHint),
    el("label", {}, "회의 제목", titleInput),
    el("label", {}, "참석 인원 (알면 화자 구분이 더 정확해져요)", speakersSelect),
    el("label", {}, "메모", noteInput),
    submit
  );
  dateInput.addEventListener("input", () => {
    dateInput.dataset.touched = "1";
    dateHint.textContent = "";
  });

  app.replaceChildren(topbar("새 회의록", "#/"), el("main", {}, form));
}

/* ---------- processing pipeline ---------- */
async function processMeeting(id) {
  if (running.has(id)) return;
  running.add(id);
  const setProgress = (text) => {
    progress.set(id, text);
    const node = document.getElementById("progress-text");
    if (node && currentMeetingId() === id) node.textContent = text;
  };
  try {
    let m = await getMeeting(id);
    if (m.status === "uploading") {
      const file = pendingFiles.get(id);
      if (!file) throw new Error("업로드가 중간에 끊겼어요. 녹음 파일을 다시 올려 주세요.");
      setProgress("파일 올리는 중… 0%");
      const url = await uploadFile(settings.assemblyKey, file, (r) =>
        setProgress(`파일 올리는 중… ${Math.round(r * 100)}%`)
      );
      setProgress("받아쓰기 요청 중…");
      m.transcriptId = await submitTranscript(settings.assemblyKey, url, { speakersExpected: m.speakersExpected });
      m.status = "transcribing";
      await saveMeeting(m);
      pendingFiles.delete(id);
      refreshIfViewing(id);
    }
    if (m.status === "transcribing") {
      const began = Date.now();
      const t = await waitForTranscript(settings.assemblyKey, m.transcriptId, (s) => {
        const sec = Math.round((Date.now() - began) / 1000);
        setProgress(
          `${s === "queued" ? "대기 중" : "받아쓰고 화자 나누는 중"}… (${formatOffset(sec * 1000)} 경과, 1시간 녹음은 보통 몇 분 걸려요)`
        );
      });
      m = await getMeeting(id);
      m.utterances = toUtterances(t);
      m.durationSec = t.audio_duration || (m.utterances.at(-1)?.end || 0) / 1000;
      if (m.dateSource === "modified" && m.durationSec) {
        m.startedAt = new Date(new Date(m.startedAt).getTime() - m.durationSec * 1000).toISOString();
        m.dateSource = "modified-adjusted";
      }
      m.status = "ready";
      m.error = null;
      await saveMeeting(m);
    }
  } catch (err) {
    const m = await getMeeting(id);
    if (m) {
      m.status = "error";
      m.error = err.message;
      await saveMeeting(m);
    }
  } finally {
    running.delete(id);
    progress.delete(id);
    refreshIfViewing(id);
  }
}

function currentMeetingId() {
  const m = (location.hash || "").match(/^#\/m\/(.+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}
function refreshIfViewing(id) {
  if (currentMeetingId() === id) renderMeeting(id);
}

/* ---------- meeting view ---------- */
let activeTab = "minutes";

async function renderMeeting(id) {
  const m = await getMeeting(id);
  if (!m) {
    app.replaceChildren(topbar("회의", "#/"), el("main", {}, el("p", { class: "empty" }, "회의를 찾을 수 없어요.")));
    return;
  }
  // Resume a transcription that was still running when the app was closed.
  if ((m.status === "transcribing" || m.status === "uploading") && !running.has(id)) processMeeting(id);

  const save = async (patch) => {
    const fresh = await getMeeting(id);
    Object.assign(fresh, patch);
    await saveMeeting(fresh);
    return fresh;
  };

  const titleInput = el("input", {
    class: "title-input",
    value: m.minutes?.title || m.title || "",
    placeholder: "회의 제목",
    onchange: async (e) => {
      const fresh = await getMeeting(id);
      fresh.title = e.target.value.trim();
      if (fresh.minutes) fresh.minutes.title = fresh.title;
      await saveMeeting(fresh);
    },
  });
  const dateInput = el("input", {
    type: "datetime-local",
    value: toLocalInput(new Date(m.startedAt)),
    onchange: async (e) => {
      const d = fromLocalInput(e.target.value);
      if (!d) return;
      await save({ startedAt: d.toISOString(), dateSource: "manual" });
      renderMeeting(id);
    },
  });

  const head = el(
    "section",
    { class: "card meeting-head" },
    titleInput,
    el("label", { class: "inline" }, "시작", dateInput),
    el(
      "div",
      { class: "mi-meta" },
      m.durationSec ? formatRange(new Date(m.startedAt), m.durationSec) : formatDateTime(new Date(m.startedAt)),
      m.durationSec ? ` (${formatDuration(m.durationSec)})` : "",
      m.fileName ? ` · ${m.fileName}` : ""
    ),
    m.dateSource === "modified-adjusted" &&
      el("small", { class: "hint" }, "시작 시각은 파일 저장 시각에서 녹음 길이를 빼서 추정했어요. 다르면 고쳐 주세요.")
  );

  const body = [];
  if (m.status === "uploading" || m.status === "transcribing") {
    body.push(
      el(
        "section",
        { class: "card status" },
        el("div", { class: "spinner" }),
        el("p", { id: "progress-text" }, progress.get(id) || "처리 중…"),
        el("small", { class: "hint" }, m.status === "uploading"
          ? "업로드가 끝날 때까지 이 화면을 닫지 마세요."
          : "이제 앱을 닫아도 돼요. 다시 열면 이어서 확인해요.")
      )
    );
  } else if (m.status === "error") {
    body.push(
      el(
        "section",
        { class: "card error" },
        el("p", {}, m.error || "알 수 없는 오류"),
        m.transcriptId
          ? el(
              "button",
              {
                class: "btn",
                onclick: async () => {
                  await save({ status: "transcribing", error: null });
                  renderMeeting(id);
                },
              },
              "다시 확인"
            )
          : el("a", { class: "btn", href: "#/new" }, "파일 다시 올리기")
      )
    );
  }

  if (m.utterances?.length) {
    body.push(renderSpeakers(m, id));
    const tabs = el(
      "div",
      { class: "tabs", role: "tablist" },
      ["minutes", "transcript"].map((t) =>
        el(
          "button",
          {
            class: `tab ${activeTab === t ? "active" : ""}`,
            role: "tab",
            onclick: () => {
              activeTab = t;
              renderMeeting(id);
            },
          },
          t === "minutes" ? "회의록" : "대화록"
        )
      )
    );
    body.push(tabs, activeTab === "minutes" ? renderMinutesPanel(m, id) : renderTranscript(m));
  }

  body.push(
    el(
      "button",
      {
        class: "btn danger-link",
        onclick: async () => {
          if (!confirm("이 회의를 삭제할까요? 되돌릴 수 없어요.")) return;
          await deleteMeeting(id);
          location.hash = "#/";
        },
      },
      "회의 삭제"
    )
  );

  app.replaceChildren(topbar("회의", "#/"), el("main", {}, head, body));
}

function renderSpeakers(m, id) {
  const times = speakingTime(m);
  const rows = speakerLabels(m).map((label) => {
    const sample = m.utterances.filter((u) => u.speaker === label).sort((a, b) => b.text.length - a.text.length)[0];
    return el(
      "div",
      { class: "speaker-row" },
      el("span", { class: "chip", style: `background:${speakerColor(m, label)}` }, label),
      el(
        "div",
        { class: "speaker-main" },
        el("input", {
          value: m.speakers?.[label] || "",
          placeholder: `화자 ${label} 이름`,
          onchange: async (e) => {
            const fresh = await getMeeting(id);
            fresh.speakers = { ...(fresh.speakers || {}), [label]: e.target.value.trim() };
            await saveMeeting(fresh);
            renderMeeting(id);
          },
        }),
        el(
          "small",
          { class: "hint" },
          `발언 ${formatDuration(times[label] || 0)}`,
          sample ? ` · "${sample.text.slice(0, 60)}${sample.text.length > 60 ? "…" : ""}"` : ""
        )
      )
    );
  });
  return el(
    "section",
    { class: "card" },
    el("h2", {}, "참석자 이름 지정"),
    el("p", { class: "hint" }, "대표 발언을 보고 누구인지 이름을 적어 주세요. 같은 사람이 둘로 나뉘었다면 같은 이름을 적으면 합쳐져요."),
    rows
  );
}

function renderTranscript(m) {
  return el(
    "section",
    { class: "card transcript" },
    el(
      "div",
      { class: "actions" },
      el(
        "button",
        {
          class: "btn",
          onclick: () =>
            download(safeFileName(m, "대화록", "txt"), new Blob([transcriptToText(m)], { type: "text/plain;charset=utf-8" })),
        },
        "대화록 저장 (.txt)"
      )
    ),
    m.utterances.map((u) =>
      el(
        "div",
        { class: "utt" },
        el(
          "div",
          { class: "utt-head" },
          el("span", { class: "utt-name", style: `color:${speakerColor(m, u.speaker)}` }, speakerName(m, u.speaker)),
          el("span", { class: "utt-time" }, formatClock(utteranceTime(m, u.start)))
        ),
        el("p", {}, u.text)
      )
    )
  );
}

function renderMinutesPanel(m, id) {
  const status = el("p", { class: "hint", id: "gen-status" }, "");
  const generate = async (btn) => {
    if (!settings.claudeKey) {
      toast("설정에서 Claude API 키를 입력해 주세요.");
      return;
    }
    btn.disabled = true;
    status.textContent = "회의록 만드는 중… (보통 1분 안팎)";
    try {
      const fresh = await getMeeting(id);
      const minutes = await generateMinutes({
        apiKey: settings.claudeKey,
        model: settings.model,
        meeting: fresh,
        onProgress: (n) => (status.textContent = `회의록 작성 중… ${n.toLocaleString()}자`),
      });
      if (fresh.title) minutes.title = fresh.title;
      fresh.minutes = minutes;
      fresh.minutesAt = new Date().toISOString();
      await saveMeeting(fresh);
      renderMeeting(id);
    } catch (err) {
      status.textContent = err.message;
      status.className = "hint err-text";
      btn.disabled = false;
    }
  };

  if (!m.minutes) {
    const btn = el("button", { class: "btn primary big", onclick: () => generate(btn) }, "✨ 회의록 만들기");
    return el(
      "section",
      { class: "card" },
      el("p", {}, "참석자 이름을 지정한 뒤 회의록을 만들면 이름이 반영돼요."),
      btn,
      status
    );
  }

  const mm = m.minutes;
  const h = minutesHeader(m);
  const regen = el(
    "button",
    {
      class: "btn",
      onclick: () => {
        if (confirm("회의록을 새로 만들까요? 지금 회의록은 바뀌어요.")) generate(regen);
      },
    },
    "다시 만들기"
  );
  const actions = el(
    "div",
    { class: "actions no-print" },
    el(
      "button",
      {
        class: "btn",
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(minutesToMarkdown(m));
            toast("회의록을 복사했어요.");
          } catch {
            toast("복사하지 못했어요. 텍스트 저장을 써 주세요.");
          }
        },
      },
      "복사"
    ),
    el(
      "button",
      {
        class: "btn",
        onclick: async () => download(safeFileName(m, "회의록", "docx"), await minutesToDocx(m)),
      },
      "Word 저장"
    ),
    el(
      "button",
      {
        class: "btn",
        onclick: () =>
          download(safeFileName(m, "회의록", "md"), new Blob([minutesToMarkdown(m)], { type: "text/markdown;charset=utf-8" })),
      },
      "텍스트 저장"
    ),
    el("button", { class: "btn", onclick: () => window.print() }, "인쇄·PDF"),
    regen
  );

  const section = (title, ...content) => el("div", { class: "min-section" }, el("h3", {}, title), content);
  const ul = (items) => el("ul", {}, items.map((i) => el("li", {}, i)));

  return el(
    "section",
    { class: "card minutes" },
    actions,
    status,
    el(
      "article",
      { class: "print-area" },
      el("h2", {}, h.title),
      el(
        "table",
        { class: "meta-table" },
        el("tr", {}, el("th", {}, "일시"), el("td", {}, h.when)),
        el("tr", {}, el("th", {}, "참석자"), el("td", {}, h.attendees))
      ),
      section("요약", el("p", {}, mm.summary)),
      mm.topics.length &&
        section(
          "논의 내용",
          mm.topics.map((t, i) =>
            el(
              "div",
              { class: "topic" },
              el("h4", {}, `${i + 1}. ${t.title}`, t.start_time ? el("span", { class: "utt-time" }, ` ${t.start_time}~`) : ""),
              el(
                "ul",
                {},
                t.points.map((p) => el("li", {}, p.speaker ? el("b", {}, `${p.speaker}: `) : "", p.content))
              )
            )
          )
        ),
      section("결정사항", ul(mm.decisions.length ? mm.decisions : ["없음"])),
      section(
        "할 일",
        mm.action_items.length
          ? el(
              "table",
              { class: "todo-table" },
              el("tr", {}, el("th", {}, "할 일"), el("th", {}, "담당자"), el("th", {}, "기한")),
              mm.action_items.map((a) => el("tr", {}, el("td", {}, a.task), el("td", {}, a.owner), el("td", {}, a.due)))
            )
          : ul(["없음"])
      ),
      mm.open_issues.length && section("미결 사항", ul(mm.open_issues))
    )
  );
}

/* ---------- settings ---------- */
function renderSettings() {
  const aKey = el("input", { type: "password", value: settings.assemblyKey, autocomplete: "off", placeholder: "AssemblyAI API 키" });
  const cKey = el("input", { type: "password", value: settings.claudeKey, autocomplete: "off", placeholder: "sk-ant-…" });
  const model = el(
    "select",
    {},
    [
      ["claude-opus-5-5", "Claude Opus 5.5 (추천, 가장 정확)"],
      ["claude-sonnet-5-5", "Claude Sonnet 5.5 (절반 가격)"],
    ].map(([v, t]) => el("option", { value: v, selected: settings.model === v }, t))
  );
  const form = el(
    "form",
    {
      class: "card form",
      onsubmit: async (e) => {
        e.preventDefault();
        settings = { ...settings, assemblyKey: aKey.value.trim(), claudeKey: cKey.value.trim(), model: model.value };
        await saveSettings(settings);
        toast("저장했어요.");
        location.hash = "#/";
      },
    },
    el("label", {}, "AssemblyAI API 키 (받아쓰기·화자 구분)", aKey),
    el(
      "p",
      { class: "hint" },
      el("a", { href: "https://www.assemblyai.com/dashboard/signup", target: "_blank", rel: "noopener" }, "assemblyai.com"),
      "에 가입한 뒤 대시보드의 API Keys에서 복사하세요."
    ),
    el("label", {}, "Claude API 키 (회의록 작성)", cKey),
    el(
      "p",
      { class: "hint" },
      el("a", { href: "https://console.anthropic.com/settings/keys", target: "_blank", rel: "noopener" }, "console.anthropic.com"),
      "에서 결제 정보를 등록하고 API 키를 만들어 복사하세요."
    ),
    el("label", {}, "회의록 작성 모델", model),
    el("button", { type: "submit", class: "btn primary big" }, "저장"),
    el(
      "p",
      { class: "hint" },
      "키는 이 기기의 브라우저에만 저장되고 어디로도 보내지지 않아요(각 서비스 호출에만 쓰여요). 노트북과 휴대폰에 각각 한 번씩 입력해 주세요. 회의 기록도 기기마다 따로 저장돼요."
    )
  );
  app.replaceChildren(topbar("설정", "#/"), el("main", {}, form));
}

/* ---------- boot ---------- */
(async () => {
  settings = await loadSettings();
  route();
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
})();
