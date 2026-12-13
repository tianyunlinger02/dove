import { fitContext } from "./context-budget.mjs";
import { adapterPathForCommand, renderDoveResearchDecisionReminder } from "./command-manifest.mjs";
import { dailyDreamerContext } from "./project-history.mjs";
import { momentParts, researchStage, takeStopContinuation } from "./moment-guidance.mjs";
import { inspectRoundState } from "./round-state.mjs";
import { sessionKeyOf } from "./session-start-hook.mjs";

// Stop delivers a concise stage index when the stage changes, and gently nudges
// continuation once when background work has handed back its results, when a
// round is marked completed (while mainline research is not finished/paused) or
// when the same active stage has stalled for 30 minutes.

const NOTICES = {
  stage: "记录阶段有变化。",
  completed: "本轮记录已标为完成，请对照本次任务与完整目标。",
  cooldown: "距上次阶段提醒已满 30 分钟，记录阶段未变。",
  returned: "后台结果已交回，先核对它对当前工作的影响。"
};
const SCOPE = "提醒和交回不扩大授权。只读、讨论、限定交付、叫停与权限拒绝按原范围执行。获准持续推进且目标未达时，校准、定稿或单轮收尾只是中间步骤；有独立工作就接着做。需要用户决定、任务已完成或只剩等待时结束本回合，不轮询。";

export function parseStopPayload(input) {
  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    throw new Error("Dove Stop hook received malformed JSON.");
  }
  if (payload?.hook_event_name !== "Stop") throw new Error("Dove Stop hook received an unsupported event.");
  return payload;
}

/** The Stop reference that dsh may replay through the prompt hook. */
export function isDovePush(prompt) {
  return /^Dove：/u.test(String(prompt ?? "").trim());
}

/** Returns one stage/continuation prompt, or null to let the host stop. Writes only Dove's hook state. */
export function stopOutput(payload, options = {}) {
  if (payload?.permission_mode === "plan") return null;
  const sessionKey = sessionKeyOf(payload, options);
  if (!sessionKey) return null;
  let state;
  let stage;
  try {
    state = inspectRoundState(options.project, options);
    stage = researchStage(options.project, state, options);
  } catch {
    return null;
  }
  const decision = takeStopContinuation(options.project, sessionKey, state, stage, options);
  if (!decision) return null;
  const host = options.host ?? "claude";
  const lead = `Dove：${NOTICES[decision.kind]}${SCOPE}`;
  const parts = decision.stage ? momentParts(decision.stage) : [];
  return { decision: "block", reason: fitContext([
    { text: lead },
    { text: renderDoveResearchDecisionReminder(host), pointer: `Research ${adapterPathForCommand(host, "dove.research")}` },
    { text: dailyDreamerContext(options.project, options), pointer: "操作说明“分工／每日 Dreamer”与本项目核心保存回执" },
    ...parts
  ], host) };
}
