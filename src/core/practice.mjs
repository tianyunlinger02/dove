import fs from "node:fs";
import path from "node:path";

import { readRecordText } from "./util.mjs";

// The project's lessons about how the work is done, in one file: a user's
// correction (原话), a problem a work review confirmed (复核), or what a
// failure reflection concluded (反思). Each says what was wrong and what is
// done instead. Dove brings back what to do instead (the latest lines, the
// user's own corrections first) at session start, after compaction and with
// each user message, and the full entries in the mentor's brief.
//
//   - 2026-10-25 · 写稿和图 · 原话：“……” · 错在哪：…… · 以后：……
//   - 2026-11-03 · 评测 · 复核：rounds/012-result.md · 错在哪：…… · 以后：……
//   - 2026-11-05 · 选题 · 反思：reflections/2026-11-05-选题.md · 以后：……

export const PRACTICE_PATH = ".dove/research/PRACTICE.md";

function field(fields, name) {
  const pattern = new RegExp(`^${name}(?:\\s*([（(][^）)\\r\\n]*[）)]))?\\s*[:：]\\s*`, "u");
  for (const item of fields) {
    const match = item.match(pattern);
    if (!match) continue;
    const rest = item.slice(match[0].length).trim();
    return match[1] ? `${match[1]} ${rest}`.trim() : rest;
  }
  return null;
}

export function parsePractice(text = "") {
  const entries = [];
  for (const line of String(text).split(/\r?\n/u)) {
    const match = line.match(/^\s*[-*]\s*(\d{4}-\d{2}-\d{2})\s*[·•|]\s*(.+?)\s*$/u);
    if (!match) continue;
    const fields = match[2].split(/\s*[·•]\s*/u);
    const topic = fields.shift().trim();
    const quote = field(fields, "原话");
    const review = field(fields, "复核");
    const reflection = field(fields, "反思");
    const source = quote ? "user" : review ? "check" : reflection ? "reflection" : "unknown";
    entries.push({ date: match[1], topic, source, quote, review, reflection, scope: field(fields, "适用") ?? field(fields, "情境"), wrong: field(fields, "错在哪"), next: field(fields, "以后") });
  }
  return entries.map((entry, index) => ({ ...entry, order: index }))
    .sort((left, right) => right.date.localeCompare(left.date) || right.order - left.order)
    .map(({ order, ...entry }) => entry);
}

export function readPractice(project, options = {}) {
  if (!project) return [];
  const text = readRecordText(path.join(project, PRACTICE_PATH), options.fsOps ?? fs);
  return text ? parsePractice(text) : [];
}

function line(entry) {
  const source = entry.source === "user" ? `用户原话：${entry.quote}`
    : entry.source === "check" ? `复核：${entry.review}`
      : entry.source === "reflection" ? `失败反思：${entry.reflection}` : "未注明";
  return [`- ${entry.date}`, `主题：${entry.topic}`, `来源：${source}`, `适用：${entry.scope ?? entry.topic}`,
    ...(entry.wrong ? [`当时问题：${entry.wrong}`] : []), ...(entry.next ? [`记录的更正：${entry.next}`] : [])].join(" · ");
}

/**
 * What to do instead, latest first: for session start, after compaction and
 * each user message. The user's own corrections come first; at most two
 * confirmed review problems or reflection lessons follow, so frequent review
 * notes never crowd them out.
 */
export function practiceContext(entries, limit = 8) {
  if (!entries.length) return "";
  const own = entries.filter((entry) => entry.source === "user").slice(0, limit);
  const others = entries.filter((entry) => (entry.source === "check" || entry.source === "reflection") && entry.next).slice(0, Math.min(2, limit));
  const lines = [];
  if (own.length || others.length) lines.push(`本项目做法更正（历史记录，结合本次任务、来源与适用情境判断，不是新的无条件指令；全文见 ${PRACTICE_PATH}）：`);
  if (own.length) lines.push("用户纠正（新的在前）：", ...own.map(line));
  if (others.length) lines.push("复核查实或失败反思：", ...others.map(line));
  return lines.join("\n");
}
