import { researchMaterialParts } from "./experience.mjs";
import { readFramework } from "./framework.mjs";
import { recentHandoffPart } from "./handoff.mjs";
import { DOVE_IDENTITY_CARD_PATH, identityCardParts } from "./identity-card.mjs";
import { clipLines, fitContext } from "./context-budget.mjs";
import { practiceContext, readPractice } from "./practice.mjs";
import { selectRoundWindow } from "./round-files.mjs";
import { ACTUAL_LABELS, inspectRoundState, methodMaterialParts, renderRoundSituation, researchDecisionPart, roundRecordSources } from "./round-state.mjs";
import { clip } from "./util.mjs";

function stamp(time) {
  const date = new Date(time);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Keep each verdict, measurement and artifact attached to its own file. The
// numeric window is not a chronology of phases or a verdict on the whole round.
export function resultRecordText(round, short = false) {
  const result = round.result;
  const field = (value, length) => short ? clip(value, length) : value;
  const evidence = result.evidence ?? ACTUAL_LABELS[result.actualKind];
  const fields = [
    `记录判定：${field(result.verdict ?? "未写", 50)}`,
    `结果证据：${field(evidence, 36)}`,
    result.actual && `实测：${field(result.actual.text, 120)}`,
    result.evaluation && `评测：${field(result.evaluation, 60)}`,
    result.measuredAt && `实测时间：${field(result.measuredAt, 48)}`,
    result.artifact && `产物：${field(result.artifact, 80)}`
  ];
  return `${round.name}（.dove/research/${result.file}）：${fields.filter(Boolean).join("；")}`;
}

export function recentResultParts(state, limit = 3) {
  const results = (state?.rounds ?? []).filter((item) => item.result && item.key !== state.currentRound?.key);
  const selected = selectRoundWindow(results, limit);
  // A few internal checks must not hide a real measurement still in view.
  const reported = (round) => round.result.actualKind === "reported";
  if (!selected.some(reported)) {
    const [measured] = selectRoundWindow(results.filter(reported), 1);
    if (measured) selected.push(...results.filter((round) => round.number === measured.number));
  }
  return selected.sort((a, b) => Number(reported(b)) - Number(reported(a))).map((round) => ({
    text: `其他结果记录 · ${resultRecordText(round)}`,
    short: `其他结果记录 · ${resultRecordText(round, true)}`,
    pointer: `其他结果 .dove/research/${round.result.file}`
  }));
}

function roundSituationPart(situation, state) {
  const files = roundRecordSources(state, [state?.currentRound], state?.stall?.results);
  const sources = [files, ...(state?.pending ?? []).map((item) => item.kind === "mentor"
    ? ".dove/research/MENTOR_NOTES.md" : state?.methodDesign && `.dove/research/${state.methodDesign.source}`)];
  const where = [...new Set(sources.filter(Boolean))].join("、") || `${DOVE_IDENTITY_CARD_PATH} 的 Current round 和 Round status`;
  const short = clipLines(situation, 180, 20);
  return { text: situation, short: short !== situation ? `${short}\n记录全文：${where}。` : undefined, pointer: `本轮情况：${where}` };
}

/** One priority order and one record read for author roles and both host hooks. */
export function projectRecordParts(project, state, situation, options) {
  const identity = identityCardParts(project, state ? { ...options, cardText: state.card } : options);
  const method = methodMaterialParts(state?.methodDesign);
  return {
    goals: identity.filter((part) => part.priority === "goal"),
    current: [
      ...method.filter((part) => part.priority === "reply"),
      researchDecisionPart(state),
      roundSituationPart(situation, state)
    ].filter(Boolean),
    recent: recentResultParts(state),
    method: method.filter((part) => part.priority === "method"),
    records: identity.filter((part) => part.priority !== "goal")
  };
}

/** Explicit context and author-side role starts are read-only, not main-session receipts. */
export function projectContext(project, options = {}) {
  const head = `Dove 项目近况（${stamp(options.now ?? Date.now())} 从记录生成，供参考；方法有没有效看真实评测）。`;
  const handoff = recentHandoffPart(project, options);
  const materials = researchMaterialParts(project, options);
  const files = "原始记录：.dove/research/IDENTITY.md、rounds/、reflections/、EVAL.md、FRAMEWORK.md、PRACTICE.md（用户纠正、复核查实和失败反思）、MENTOR_NOTES.md。";
  try {
    const state = inspectRoundState(project, { ...options, includeMethodBody: true });
    const situation = `记录事实快照：\n${renderRoundSituation(state, options)}`;
    const parts = projectRecordParts(project, state, situation, options);
    const framework = readFramework(project, { ...options, cardText: state.card });
    const stale = framework?.stale;
    const positioning = stale ? null : framework?.positioning;
    const measured = [state.currentRound, ...state.rounds].some((item) => item?.result?.actualKind === "reported");
    const practice = practiceContext(readPractice(project, options), 3);
    return fitContext([
      { text: head },
      ...parts.goals,
      ...parts.current,
      handoff,
      ...parts.recent,
      { text: measured ? "" : "当前及近期读到的结果中未见标注为真实评测的记录；未读到不等于未测，按需查原件和更早记录。" },
      { text: practice, pointer: "做法更正 .dove/research/PRACTICE.md" },
      ...parts.method,
      ...parts.records,
      { text: positioning ? `当前定位（FRAMEWORK.md）：\n${positioning}` : stale ? `FRAMEWORK.md 写于上一条主线（${stale} 叫停）之前，里面的定位不适用。` : "", pointer: "当前定位 .dove/research/FRAMEWORK.md" },
      ...materials,
      { text: files }
    ], options.host);
  } catch (error) {
    return fitContext([{ text: head }, ...identityCardParts(project, options), { text: `这次没能从记录算出近况（${clip(error instanceof Error ? error.message : String(error), 120)}），需要时直接读记录。` }, handoff, ...materials, { text: files }], options.host);
  }
}
