import { roundStatusKind } from "./identity-card.mjs";
import { selectRoundWindow } from "./round-files.mjs";
import { ACTUAL_LABELS, VERDICT_LABELS } from "./round-state.mjs";

export const PRESENTATION_ROUNDS = 40;

// The current pointer may be outside the recent window. Keep its result and
// every result at the highest recent number, not a winner by filename or mtime.
export function presentationResults(rounds = [], current) {
  const recent = selectRoundWindow(rounds.filter((round) => round.result), 1);
  const currentFile = current?.result?.file;
  const selected = currentFile ? [current, ...recent.filter(({ result }) => result.file !== currentFile)] : recent;
  return selected.map(({ result }) => ({
    file: result.file, current: Boolean(currentFile && currentFile === result.file),
    verdict: result.verdict, evidence: result.evidence, actual: result.actual?.text ?? result.measured ?? null,
    measuredAt: result.measuredAt, artifact: result.artifact
  }));
}

// Only typed record facts reach the page. In particular neither a task path nor
// the card's free-form status, a private handoff or an inferred run time does.
export function recordStatus(state) {
  if (!state) return null;
  const current = state.currentRound;
  if (!current) return state.previousMainline && !state.rounds.length ? "暂未读到新主线的轮次记录。" : "暂时无法从记录确认当前任务。";
  const status = { ongoing: "进行中", paused: "暂停", completed: "已完成" }[roundStatusKind(current.status)];
  const progress = status ? `标为“${status}”` : "未标明进度";
  if (current.number == null) return current.unreadableBrief ? "当前任务的记录还需核对。" : `当前任务${progress}。`;
  const others = state.rounds.filter((round) => round.number === current.number && round.key !== current.key);
  const task = `第 ${current.number} 轮${current.slug || others.length ? "的当前阶段" : ""}`;
  if (current.unreadableBrief || current.unreadableResult) return `${task}的记录还需核对。`;
  const result = current.result;
  if (result) {
    const verdict = VERDICT_LABELS[result.verdictKind];
    const evidence = result.actualKind === "unlabeled" ? "证据类型未确认" : `证据标为“${ACTUAL_LABELS[result.actualKind]}”`;
    const date = result.actualKind === "reported" && result.measuredAt?.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d{2}:\d{2})/u)?.[1];
    const measured = date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
    return [`${task}已有结果记录`, evidence, measured && `实测日期 ${date}`, verdict && `判定为“${verdict}”`].filter(Boolean).join("，") + "。";
  }
  if (!current.brief) return `${task}的说明暂时无法确认。`;
  return `${task}${progress}，尚未见对应的结果记录。${others.some((round) => round.result) ? "同轮其他阶段已有结果。" : ""}`;
}
