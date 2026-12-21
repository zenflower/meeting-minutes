// AssemblyAI pre-recorded transcription with speaker diarization (Korean).
const BASE = "https://api.assemblyai.com";

function friendlyError(status, body) {
  if (status === 401) return "AssemblyAI API 키가 올바르지 않습니다. 설정에서 키를 확인해 주세요.";
  if (status === 402) return "AssemblyAI 잔액이 부족합니다. 계정에 결제 수단이나 크레딧을 확인해 주세요.";
  const msg = body && (body.error || body.message);
  return `AssemblyAI 오류 (${status})${msg ? ": " + msg : ""}`;
}

/** Upload raw file bytes. Resolves to the private upload_url. */
export function uploadFile(apiKey, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/v2/upload`);
    xhr.setRequestHeader("authorization", apiKey);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.upload_url) resolve(body.upload_url);
      else reject(new Error(friendlyError(xhr.status, body)));
    };
    xhr.onerror = () =>
      reject(new Error("업로드 중 네트워크 오류가 났습니다. 인터넷 연결을 확인해 주세요."));
    xhr.send(file);
  });
}

async function api(apiKey, path, init = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { authorization: apiKey, "content-type": "application/json", ...(init.headers || {}) },
    });
  } catch {
    throw new Error("AssemblyAI에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* ignore */
  }
  if (!res.ok) throw new Error(friendlyError(res.status, body));
  return body;
}

/** Start a Korean transcription job with speaker labels. Returns the transcript id. */
export async function submitTranscript(apiKey, audioUrl, { speakersExpected } = {}) {
  const body = {
    audio_url: audioUrl,
    language_code: "ko",
    speech_models: ["assemblyai-stt-3-7", "universal-2"],
    speaker_labels: true,
    punctuate: true,
    format_text: true,
  };
  if (speakersExpected && speakersExpected > 1) body.speakers_expected = speakersExpected;
  const data = await api(apiKey, "/v2/transcript", { method: "POST", body: JSON.stringify(body) });
  return data.id;
}

export async function getTranscript(apiKey, id) {
  return api(apiKey, `/v2/transcript/${id}`);
}

/** Poll until completed. onTick(status) is called on each poll. */
export async function waitForTranscript(apiKey, id, onTick, signal) {
  for (;;) {
    if (signal?.aborted) throw new Error("취소됨");
    const t = await getTranscript(apiKey, id);
    onTick?.(t.status);
    if (t.status === "completed") return t;
    if (t.status === "error") throw new Error("받아쓰기 실패: " + (t.error || "알 수 없는 오류"));
    await new Promise((r) => setTimeout(r, 4000));
  }
}

/** Reduce the API response to what we keep. */
export function toUtterances(transcript) {
  const list = transcript.utterances?.length
    ? transcript.utterances
    : [{ speaker: "A", start: 0, end: (transcript.audio_duration || 0) * 1000, text: transcript.text || "" }];
  return list.map((u) => ({ speaker: u.speaker, start: u.start, end: u.end, text: u.text }));
}
