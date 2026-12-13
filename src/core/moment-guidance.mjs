import { DOVE_RESEARCH_QUALITY_REFERENCE_PATH, researchSubsection } from "./dove-research-contract.mjs";
import { DOVE_TOPIC_CRITERIA_REFERENCE_PATH, renderDoveTopicCriteriaReference } from "./dove-topic-criteria.mjs";
import { cardField, roundStatusKind } from "./identity-card.mjs";
import { readHookState, updateHookState } from "./hook-state.mjs";

// Subagents (mentor, check, dove) read the full research standard in clean
// contexts. The main session receives concise on-demand pointers when the
// record stage changes (and after compaction), rather than thousands of words
// of verbatim chapters pasted into the conversation.
export const CONTINUATION_COOLDOWN_MS = 30 * 60 * 1000;

const STAGES = Object.freeze({
  topic: Object.freeze({
    label: "选题中",
    focus: "先找值得解决的问题，让重要性、创新性和可行性共同决定同一候选。主线由用户选，选定前不实现，额外运行先请示。",
    parts: [["research", "科研结点与推进"], ["topic", "2.1 固定问题链，不以单篇论文或交卡数量为工作单位"], ["topic", "1.2 当前实验权限与资源"]]
  }),
  start: Object.freeze({
    label: "主线刚定、还没有第一轮",
    focus: "承接选题依据和已有成果，选最能决定投入的核心工作，对齐真实评价与强参照。",
    parts: [["research", "构思和重拟方法"], ["research", "科研结点与推进"], ["research", "真实评测和开发信号"], ["research", "自己定的门"], ["research", "外部对照和最简单的参照"]]
  }),
  design: Object.freeze({
    label: "方法设计",
    focus: "把近邻、历版得失与当前条件放在一起构思，说明关键改变怎样影响完整结果，什么检验能改变选择。",
    parts: [["research", "构思和重拟方法"], ["research", "科研结点与推进"], ["research", "方法设计各环"], ["research", "从能力到机制"], ["research", "真实评测和开发信号"]]
  }),
  running: Object.freeze({
    label: "当前阶段记录为进行中",
    focus: "核对实际运行、完整输出与评价校准，按中途结果和资源利用及时调整。",
    parts: [["research", "科研结点与推进"], ["research", "实验规模、并行和训练长度"], ["research", "从能力到机制"]]
  }),
  judging: Object.freeze({
    label: "当前阶段已有结果",
    focus: "对照预期区分系统效用、机制净作用与边界，判断完整目标与下一笔投入；证据已够就成稿。",
    parts: [["research", "科研结点与推进"], ["research", "下结论"], ["research", "外部对照和最简单的参照"]]
  }),
  missed: Object.freeze({
    label: "当前阶段记录为未兑现",
    focus: "核实哪条原理由变了，保留有效部分，分清修实现、改评价还是重拟完整做法。",
    parts: [["research", "失败原因和停滞"], ["research", "科研结点与推进"], ["research", "外部对照和最简单的参照"]]
  }),
  stalled: Object.freeze({
    label: "超时或停滞",
    focus: "从完整目标重看共同前提和其他解法，按需请独立导师复盘，不把历史线索当结论。",
    parts: [["research", "失败原因和停滞"], ["research", "科研结点与推进"], ["research", "从能力到机制"], ["research", "自己定的门"]]
  })
});

/** The stage a project's records put it in, or null when no stage applies. */
export function researchStage(_project, state) {
  const card = state?.card ?? "";
  const mainline = card ? cardField(card, "Mainline") : null;
  const round = state?.currentRound;
  if (!round && mainline && /选题中/u.test(mainline)) return { kind: "topic", key: "topic" };
  if (round && (round.unreadableBrief || round.unreadableResult || ["paused", "completed"].includes(roundStatusKind(round.status)))) return null;
  const designSource = state?.methodDesign?.source;
  if (designSource && (!round || (!round.open && !round.result && designSource === round.brief?.file))) return { kind: "design", key: `design:${designSource}` };
  // A mainline with no rounds yet (new, or just changed); rounds without a current one name no stage.
  if (!round) return mainline && !state?.rounds?.length ? { kind: "start", key: `start:${state?.previousMainline?.through ?? ""}` } : null;
  if (round.open) return state.overrun ? { kind: "stalled", key: `overrun:${round.key}` } : { kind: "running", key: `running:${round.key}` };
  if (!round.result) return null;
  // A card can point at a separate design before switching the current work.
  // Within one number the explicit reference, not the slug order, matters.
  if (designSource && round.number !== null && state.rounds.some((item) =>
    item.number >= round.number && item.key !== round.key && item.brief?.file === designSource && !item.result && !item.unreadableResult)) {
    return { kind: "design", key: `design:${designSource}` };
  }
  const verdict = round.result.verdictKind;
  // A method decision gets ordinary result judgment even when it contributes
  // to the historical stall count.
  if (state.stall?.rounds.includes(round.number) && verdict !== "delivered" && verdict !== "decision") return { kind: "stalled", key: `stall:${state.stall.rounds.join(",")}:${round.key}` };
  if (verdict === "missed") return { kind: "missed", key: `missed:${round.key}` };
  return { kind: "judging", key: `judging:${round.key}` };
}

// Verify a `### N.N 标题` (or `## 标题`) part exists in the topic criteria.
function topicPart(heading) {
  const lines = renderDoveTopicCriteriaReference().split("\n");
  const start = lines.findIndex((line) => line.replace(/^#+\s*/u, "") === heading && /^#{2,3}\s/u.test(line));
  if (start === -1) return null;
  return { title: heading, source: `选题标准 ${DOVE_TOPIC_CRITERIA_REFERENCE_PATH}` };
}

function part([doc, title]) {
  if (doc === "topic") return topicPart(title);
  const found = researchSubsection(title);
  if (!found) return null;
  const section = found.section === title ? " " : `“${found.section}”`;
  return { title, source: `研究标准 ${DOVE_RESEARCH_QUALITY_REFERENCE_PATH}${section}` };
}

/**
 * Concise on-demand routing for the current record stage ([] when nothing
 * applies). Names the stage clue, one-line focus, and exact canonical sections
 * to read on demand rather than pasting whole chapters into chat.
 */
export function momentParts(stage) {
  const spec = stage ? STAGES[stage.kind] : null;
  if (!spec) return [];
  const items = spec.parts.map(part).filter(Boolean);
  if (!items.length) return [];
  const cue = `Dove：记录线索为“${spec.label}”；所附是按需索引，不证明科研结点已完成，也不限定本次任务。`;
  const sources = items.map((item) => `${item.source}的“${item.title}”`).join("、");
  const text = `${cue}${spec.focus}\n按需查阅：${sources}。`;
  const pointer = `${cue}相关判断前按需读${sources}`;
  return [{ text, pointer, titles: items.map((item) => item.title) }];
}

function momentKey(sessionKey) {
  return `moment:${sessionKey}`;
}

function nowMs(options) {
  const raw = options.now ?? Date.now();
  return raw instanceof Date ? raw.getTime() : typeof raw === "string" ? Date.parse(raw) : Number(raw);
}

export function pendingMoment(project, sessionKey, stage, options = {}) {
  if (!project || !stage || typeof sessionKey !== "string" || !sessionKey) return false;
  return readHookState(project, options).sessions[momentKey(sessionKey)]?.key !== stage.key;
}

/** Record a delivered index, not a claim that its references were read. */
export function recordMoment(project, sessionKey, stage, options = {}) {
  if (!project || !stage || typeof sessionKey !== "string" || !sessionKey) return;
  updateHookState(project, (state) => {
    state.sessions[momentKey(sessionKey)] = { key: stage.key, at: new Date(nowMs(options)).toISOString() };
  }, options);
}

/** Background work handed its results back to this session: the next Stop may nudge continuation once more. */
export function noteBackgroundReturn(project, sessionKey, options = {}) {
  if (!project || typeof sessionKey !== "string" || !sessionKey) return;
  updateHookState(project, (state) => {
    const previous = state.sessions[momentKey(sessionKey)];
    const base = previous && typeof previous === "object" ? previous : {};
    state.sessions[momentKey(sessionKey)] = { ...base, returned: true };
  }, options);
}

const WAITING_OR_DONE_STATUS = /等用户|待用户|等负责人|用户叫停|已交付|投稿完成|论文已完成/u;

// The current round when it is marked completed on an active mainline and is
// not waiting on the user or finished; otherwise null.
function completedRound(state) {
  const card = state?.card ?? "";
  const mainline = card ? cardField(card, "Mainline") : null;
  const round = state?.currentRound;
  if (!mainline || /选题中/u.test(mainline) || !round) return null;
  if (round.unreadableBrief || round.unreadableResult || roundStatusKind(round.status) !== "completed") return null;
  if (WAITING_OR_DONE_STATUS.test(String(round.status ?? ""))) return null;
  return round;
}

/**
 * Decide whether Stop should deliver a changed stage, nudge once after
 * background work returned, nudge once on a completed round while mainline
 * research continues, or remind again after 30 minutes of staying in the same
 * stage. Returns null when stopping should proceed.
 */
export function takeStopContinuation(project, sessionKey, state, stage, options = {}) {
  if (!project || typeof sessionKey !== "string" || !sessionKey) return null;
  const now = nowMs(options);
  const seen = readHookState(project, options).sessions[momentKey(sessionKey)];
  if (stage && seen?.key !== stage.key) {
    recordMoment(project, sessionKey, stage, { ...options, now });
    return { kind: "stage", stage };
  }
  if (seen?.returned) {
    // One nudge per return; clearing the flag keeps this from becoming a polling loop.
    // A round completed in the same turn counts its completed nudge as given.
    const round = stage && stage.kind !== "topic" ? null : completedRound(state);
    const key = round ? `completed:${round.key}` : seen.key;
    updateHookState(project, (hookState) => {
      hookState.sessions[momentKey(sessionKey)] = { key, at: new Date(now).toISOString() };
    }, options);
    if (stage && stage.kind !== "topic") return { kind: "returned", stage };
    return round ? { kind: "returned", round } : null;
  }
  const seenAt = seen?.at ? Date.parse(seen.at) : NaN;
  const cooledDown = !Number.isFinite(seenAt) || (now - seenAt) >= CONTINUATION_COOLDOWN_MS;

  if (stage && stage.kind !== "topic") {
    if (!cooledDown) return null;
    recordMoment(project, sessionKey, stage, { ...options, now });
    return { kind: "cooldown", stage };
  }

  const round = completedRound(state);
  if (!round) return null;
  const key = `completed:${round.key}`;
  if (seen?.key === key && !cooledDown) return null;
  recordMoment(project, sessionKey, { key }, { ...options, now });
  return { kind: "completed", round };
}

/** Forget what this session was given, so a fresh context (startup, clear) gets the stage again. */
export function resetMoment(project, sessionKey, options = {}) {
  if (!project || typeof sessionKey !== "string" || !sessionKey) return;
  if (!readHookState(project, options).sessions[momentKey(sessionKey)]) return;
  updateHookState(project, (state) => {
    delete state.sessions[momentKey(sessionKey)];
  }, options);
}
