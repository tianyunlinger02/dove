import fs from "node:fs";

import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { fitContext } from "./context-budget.mjs";
import { currentRecordOf } from "./round-files.mjs";

export const DOVE_IDENTITY_CARD_PATH = ".dove/research/IDENTITY.md";
const MAX_CARD_BYTES = 4096;
const CARD_FIELD = /^[ \t]*(?:[-*][ \t]*)?\**[ \t]*(Current round|Round status|Previous mainline|Mainline|Research scope|研究范围|Core capability|Target tier|Deployment inputs\/outputs|Completion|User restrictions|Recent corrections|Research state|研究状态|Method design)(?:[（(][^）)\r\n]*[）)])?[^:：\r\n*]{0,20}\**[ \t]*[:：][ \t]*(.*)$/iu;
const STATE_FIELD = /^(?:Research state|研究状态)$/iu;
const GOAL_FIELDS = ["Mainline", "Core capability", "Target tier", "Deployment inputs/outputs", "Completion", "User restrictions", "Research scope", "研究范围"];
const ROUND_STATUS = /^\**\s*(ongoing|paused|completed|进行中|暂停|已完成)(?=$|[^\p{L}\p{M}\p{N}_-])/iu;

function readCard(project, options, full = false) {
  if (!project) return null;
  try {
    const root = openRootedFilesystem(project, { fsOps: options.fsOps ?? fs });
    const bytes = root.readFile(DOVE_IDENTITY_CARD_PATH);
    const truncated = bytes.length > MAX_CARD_BYTES;
    const text = new TextDecoder("utf-8", { fatal: true })
      .decode(full ? bytes : bytes.subarray(0, MAX_CARD_BYTES), { stream: !full && truncated }).trim();
    return text ? { text, truncated } : null;
  } catch {
    return null;
  }
}

export function readDoveIdentityCard(project, options = {}) {
  return readCard(project, options, options.full === true)?.text ?? null;
}

// Card fields may be written as "Field: value", "- Field: value" or "- **Field（说明）**：value".
export function cardField(card, name) {
  const pattern = new RegExp(`^[ \\t]*(?:[-*][ \\t]*)?\\**[ \\t]*${name}(?:[（(][^）)\\r\\n]*[）)])?[^:：\\r\\n*]{0,20}\\**[ \\t]*[:：][ \\t]*([^\\r\\n]*)\\r?$`, "imu");
  return card.match(pattern)?.[1]?.trim() || null;
}

/** The explicit Round status, normalized to ongoing / paused / completed; null when unreadable. */
export function roundStatusKind(status) {
  const token = String(status ?? "").match(ROUND_STATUS)?.[1]?.toLowerCase() ?? null;
  return ({ 进行中: "ongoing", 暂停: "paused", 已完成: "completed" })[token] ?? token;
}

export function parseDoveCurrentRound(card = "") {
  const value = cardField(card, "Current round");
  const status = cardField(card, "Round status");
  const brief = currentRecordOf(value);
  return brief ? { brief, ongoing: roundStatusKind(status) === "ongoing" } : null;
}

/**
 * The card's `Previous mainline`, written when the user stops a mainline or
 * changes the topic: the last round of that mainline ("到第 50 轮", "第 1–50 轮"
 * or "rounds/050") and the date of that stop. Rounds up to `through` belong to
 * the old mainline. Null when the card has no such field.
 */
export function parsePreviousMainline(card = "") {
  const text = cardField(card, "Previous mainline");
  if (!text) return null;
  // Several stopped mainlines can be listed ("A 到第 18 轮；B 第 19–30 轮"):
  // the latest boundary counts. A round only mentioned in passing is not a
  // boundary; it is used only when no boundary is written.
  let through = null, stop = text;
  for (const entry of text.split(/[；;]/u)) {
    for (const match of entry.matchAll(/第\s*\d+\s*[–—~～-]\s*(\d+)\s*轮|到\s*第?\s*0*(\d+)\s*轮/gu)) {
      const number = Number(match[1] ?? match[2]);
      if (through !== null && number < through) continue;
      through = number;
      stop = entry;
    }
  }
  if (through === null) {
    const mention = text.match(/rounds\/0*(\d+)/u) ?? text.match(/第\s*(\d+)\s*轮/u);
    if (mention) through = Number(mention[1]);
  }
  return { text, through, date: stop.match(/\d{4}-\d{2}-\d{2}/u)?.[0] ?? null };
}

/** What a previous mainline means for the work now; empty without one. */
export function previousMainlineNote(previous) {
  if (!previous) return "";
  const where = previous.through === null
    ? "Previous mainline 没写到第几轮，Dove 分不出哪些轮次属于上一条主线；按“到第 N 轮”补上。"
    : `Dove 只看第 ${previous.through + 1} 轮起的轮次。`;
  return `上一条主线已停：${previous.text}。不自行恢复用户已放弃的目标。旧主线的核心能力、指标、方法指定和停滞不再约束新问题，用户对研究方式的通用要求照旧有效。在当前授权内可按原条件和来源借鉴结果、关系和失败边界，复用适用的代码、数据和方法部件，无需为此另行请示。${where}`;
}

/**
 * The card as blocks ({ name, text }): the lines before the first field (name
 * null), then each field line with the lines that follow it up to the next field.
 */
export function cardBlocks(card) {
  const blocks = [];
  for (const line of card.split(/\r?\n/u)) {
    const name = line.match(CARD_FIELD)?.[1] ?? null;
    if (name || !blocks.length) blocks.push({ name, lines: [line] });
    else blocks.at(-1).lines.push(line);
  }
  return blocks.map((block) => ({ name: block.name, text: block.lines.join("\n") }));
}

/** The card's Research state, all its lines, or "" when the card has none. */
export function researchStateOf(cardText = "") {
  const block = cardBlocks(cardText).find((item) => item.name && STATE_FIELD.test(item.name));
  if (!block) return "";
  const lines = block.text.split("\n");
  return [lines[0].match(CARD_FIELD)[2], ...lines.slice(1)].join("\n").trim();
}

// The mentor writes about 300 characters; well past that, the card says so.
const STATE_CHARS = 300;
export function longResearchStateNote(state) {
  const count = Array.from(state ?? "").length;
  return count > STATE_CHARS * 3 ? "研究状态写得很长：下次请导师判断时，让它只留结论，证据和过程细节放进导师笔记。" : "";
}

/** Whole identity fields, goals/boundaries first. Reuse the round reader's card
 * via options.cardText; an empty supplied card is an observed absence, not a
 * reason to read a different snapshot. No field has a clipped short form. */
export function identityCardParts(project, options = {}) {
  const card = typeof options.cardText === "string" ? options.cardText : readCard(project, options, true)?.text ?? "";
  if (!card.trim()) return [{ priority: "goal", text: `未读到身份卡 ${DOVE_IDENTITY_CARD_PATH}。需要项目要求时读取已有说明和用户原话核对，不把缺失记录当作用户未作决定。`, pointer: DOVE_IDENTITY_CARD_PATH }];
  const blocks = cardBlocks(card).filter((block) => block.text.trim() && !/^Recent corrections$/iu.test(block.name ?? ""));
  const goalOrder = (block) => GOAL_FIELDS.findIndex((name) => name.toLowerCase() === block.name?.toLowerCase());
  const goals = blocks.filter((block) => goalOrder(block) >= 0).sort((left, right) => goalOrder(left) - goalOrder(right));
  const records = blocks.filter((block) => goalOrder(block) < 0);
  const fieldPart = (block, priority) => ({
    priority,
    text: block.text.trim(),
    pointer: `${block.name ?? "卡片说明"}（完整字段未送达；相关决定前先读全文 ${DOVE_IDENTITY_CARD_PATH}）`
  });
  const previous = previousMainlineNote(parsePreviousMainline(card));
  return [
    { priority: "goal", text: "项目身份卡（原字段；不能替代用户最新原话）：" },
    ...goals.map((block) => fieldPart(block, "goal")),
    ...(previous ? [{ priority: "record", text: previous, pointer: `Previous mainline：${DOVE_IDENTITY_CARD_PATH}` }] : []),
    ...records.map((block) => fieldPart(block, "record"))
  ];
}

export function identityCardContext(project, options = {}) {
  return fitContext(identityCardParts(project, options), options.host, options);
}
