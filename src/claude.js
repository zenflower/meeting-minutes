import Anthropic from "@anthropic-ai/sdk";
import { formatClock, formatRange, utteranceTime } from "./time.js";
import { speakerName, attendeeNames } from "./speakers.js";

const str = { type: "string" };
const strList = { type: "array", items: str };

// The app fills in date/time and attendees itself; Claude writes the content.
const MINUTES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "topics", "decisions", "action_items", "open_issues"],
  properties: {
    title: { type: "string", description: "회의 제목 (짧게)" },
    summary: { type: "string", description: "회의 전체 요약, 3~5문장" },
    topics: {
      type: "array",
      description: "안건별 논의 내용, 회의에서 다룬 순서대로",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "start_time", "points"],
        properties: {
          title: str,
          start_time: { type: "string", description: "이 안건 논의가 시작된 시각, HH:MM" },
          points: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["speaker", "content"],
              properties: {
                speaker: { type: "string", description: "주로 발언한 참석자 이름, 여럿이면 쉼표로" },
                content: str,
              },
            },
          },
        },
      },
    },
    decisions: { ...strList, description: "확정된 결정사항" },
    action_items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["task", "owner", "due"],
        properties: {
          task: str,
          owner: { type: "string", description: "담당자 이름, 정해지지 않았으면 \"미정\"" },
          due: { type: "string", description: "기한, 언급이 없으면 \"미정\"" },
        },
      },
    },
    open_issues: { ...strList, description: "결론이 나지 않았거나 다음 회의로 넘긴 사항" },
  },
};

const SYSTEM = `당신은 한국어 회의록 작성 전문가입니다. 음성인식으로 받아쓴 회의 대화록을 읽고 회의록을 작성합니다.

- 대화록은 음성인식 결과라 오탈자나 잘못 인식된 단어가 있을 수 있습니다. 문맥으로 바로잡되, 확실하지 않은 숫자·고유명사는 대화록에 나온 그대로 둡니다.
- 화자 구분도 자동이라 가끔 틀릴 수 있습니다. 발언 내용상 명백히 다른 사람의 말이면 문맥에 맞게 판단합니다.
- 각 발언 앞의 [HH:MM:SS]는 실제 시각입니다. 안건 시작 시각은 이 값을 씁니다.
- 대화록에 없는 내용을 지어내지 않습니다. 결정되지 않은 것을 결정사항에 넣지 않습니다.
- 잡담이나 회의와 무관한 대화는 빼고, 업무상 의미 있는 내용 위주로 간결한 개조식 문장("~함", "~하기로 함")으로 씁니다.
- 참석자는 대화록에 표시된 이름 그대로 부릅니다.`;

export function transcriptForPrompt(meeting) {
  return meeting.utterances
    .map((u) => `[${formatClock(utteranceTime(meeting, u.start))}] ${speakerName(meeting, u.speaker)}: ${u.text}`)
    .join("\n");
}

export async function generateMinutes({ apiKey, model, meeting, onProgress }) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const start = new Date(meeting.startedAt);
  const header = [
    `회의 일시: ${formatRange(start, meeting.durationSec || 0)}`,
    `참석자: ${attendeeNames(meeting).join(", ")}`,
    meeting.note ? `참고 메모: ${meeting.note}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const stream = client.beta.messages.stream({
    model,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: MINUTES_SCHEMA },
    },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `${header}\n\n<대화록>\n${transcriptForPrompt(meeting)}\n</대화록>\n\n위 대화록으로 회의록을 작성해 주세요.`,
      },
    ],
  });

  let chars = 0;
  stream.on("text", (t) => {
    chars += t.length;
    onProgress?.(chars);
  });

  let message;
  try {
    message = await stream.finalMessage();
  } catch (err) {
    throw new Error(claudeErrorMessage(err));
  }
  if (message.stop_reason === "refusal") {
    throw new Error("Claude가 이 회의록 작성을 거절했습니다. 다시 시도하거나 다른 모델을 골라 주세요.");
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error("회의가 너무 길어 회의록이 중간에 잘렸습니다.");
  }
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("회의록 결과를 읽지 못했습니다. 다시 시도해 주세요.");
  }
}

function claudeErrorMessage(err) {
  const status = err?.status;
  if (status === 401) return "Claude API 키가 올바르지 않습니다. 설정에서 키를 확인해 주세요.";
  if (status === 402 || /credit balance/i.test(err?.message || ""))
    return "Claude API 크레딧이 부족합니다. console.anthropic.com에서 결제 정보를 확인해 주세요.";
  if (status === 429) return "요청이 많아 잠시 막혔습니다. 1분 뒤 다시 시도해 주세요.";
  if (status === 529 || status === 503) return "Claude 서버가 혼잡합니다. 잠시 뒤 다시 시도해 주세요.";
  if (!status) return "Claude에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.";
  return `Claude 오류 (${status}): ${err.message}`;
}
