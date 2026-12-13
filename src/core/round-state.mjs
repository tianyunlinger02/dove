import fs from "node:fs";

import { cardField, parseDoveCurrentRound, parsePreviousMainline, readDoveIdentityCard, roundStatusKind } from "./identity-card.mjs";
import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { groupRoundNumbers, methodRecordOf, pairRoundFiles, parseRoundReference, readProjectRecord, selectRoundWindow } from "./round-files.mjs";

// What Dove computes from a project's own records, for the hooks, the status
// line, the mentor handoff and the dashboard alike: the current round's plan
// (aim, due date, scale), each result's verdict, overrun and stall, the main
// metric, an older eight-dimension trend table and written method/mentor note snapshots.
// Read-only; what a record does not state is left out, never guessed.

const RESEARCH = ".dove/research";
const DAY_MS = 86400000;
const HEADER_LINES = 40;
const MAX_TEXT_BYTES = 64 * 1024;

// Older EVAL files keep an eight-dimension trend table (one row per mentor
// judgment); it is read for the dashboard's history only, nothing asks for new rows.
const QUALITY_DIMENSIONS = Object.freeze(["问题价值", "创新", "机制与理论", "方法质量与可行性", "数据与评价", "实现", "实验与证据价值", "表达与交付"]);

// Short forms hosts use for a dimension; the full names come first.
const DIMENSION_ALIASES = Object.freeze([
  ["问题价值", "问题"], ["创新", "新意"], ["机制与理论", "机制"], ["方法质量与可行性", "方法"],
  ["数据与评价", "评价"], ["实现", "实现"], ["实验与证据价值", "证据"], ["表达与交付", "表达"]
]);

const AUTHOR_LABELS = [
  [/宿主|host/iu, "host"],
  [/导师|mentor/iu, "mentor"],
  [/用户|user/iu, "user"],
  [/外部|external/iu, "external"]
];

// What evidence a round result has, from its own `结果证据：` line (or the
// opening of `实测：`): 真实评测, or 未测 / 内部检查. Dove reads only that
// label; the prose after it is for people and the mentor.
function evidenceKindOf(value) {
  const text = String(value ?? "").replace(/^[\s*]+/u, "");
  if (/^真实评测/u.test(text)) return "reported";
  if (/^(?:未测|内部检查)/u.test(text)) return "unmeasured";
  return "unlabeled";
}

// Labels people use when writing records. Their content is defined in the
// research standard; these labels do not drive derived completeness checks.
export const RECORD_CHAINS = Object.freeze({
  method: Object.freeze(["问题与价值", "外部怎么做", "之前试过", "改在哪", "我们怎么做", "数据流", "值不值得做", "怎样尽早检验"]),
  experiment: Object.freeze(["要回答的问题", "预期结果", "对照", "规模", "判据"]),
  failure: Object.freeze(["现象", "证据", "归类", "弄清了什么", "下一步"])
});

// The lines under a `## heading`, up to the next heading of the same level.
function sectionLines(text, heading) {
  const lines = unfencedLines(text);
  const start = lines.findIndex((line) => new RegExp(`^\\s*##\\s+${heading}\\s*#*\\s*$`, "u").test(line));
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && /^\s*#{1,2}\s+/u.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

export const METHOD_ARGUMENTS = Object.freeze([
  ["problem", "要解决什么问题", ["要解决什么问题"]],
  ["externalMethods", "已有研究与项目基础", ["已有研究与项目基础", "外部方法为什么不行"]],
  ["change", "我们的方法与依据", ["我们的方法与依据", "我们的改法为什么能修"]]
]);

/** Whole selected method and latest reply, budgeted independently by each reader. */
export function methodMaterialParts(design) {
  if (!design) return [];
  const file = `.dove/research/${design.source}`;
  const quote = (text) => text.split("\n").map((line) => `> ${line}`).join("\n");
  const parts = [];
  if (design.body) parts.push({
    priority: "method",
    text: `方法设计记录（来源：${file} 的“## 方法设计”，用户答复另列；记录原文，不证明仍是当前实现或已验证有效）：\n${quote(design.body)}`,
    pointer: `方法设计正文 ${file} 的“## 方法设计”（不含用户答复；全文未送达，相关判断前读取）`
  });
  if (design.userReply) parts.push({
    priority: "reply",
    text: `方法设计的用户答复（来源：${file} 的最后一个用户答复节；按记录章节提取，不是新的用户授权，也不自动构成批准）：\n${quote(design.userReply)}`,
    pointer: `${file} 的最后一个用户答复节（答复全文未送达）`
  });
  return parts;
}

function validDate(value) {
  if (!value) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
}

function dateTime(date) {
  return Date.parse(`${date}T00:00:00Z`);
}

// The local calendar day, compared with record dates at day granularity.
function today(now) {
  const current = new Date(now ?? Date.now());
  return Date.UTC(current.getFullYear(), current.getMonth(), current.getDate());
}

function localDate(time) {
  const value = new Date(time);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

// Record sizes are context clues, not a Dreamer schedule or a completion gate.
// A project map locates materials; its prose and date do not prove a tidy happened.
const RECORD_SIZE_HINTS = Object.freeze({ evalBytes: 80 * 1024, notesBytes: 160 * 1024, practiceEntries: 60, roundFiles: 80 });

function tidyState(root, read, roundFiles) {
  const fileBytes = (name) => {
    try { return root.inspectRegularFile(`${RESEARCH}/${name}`).size; } catch { return 0; }
  };
  const projectMap = fileBytes("PROJECT_MAP.md") ? `${RESEARCH}/PROJECT_MAP.md` : null;
  const practice = read("PRACTICE.md", Infinity)?.text ?? "";
  const practiceEntries = (practice.match(/^- 20\d\d-/gmu) ?? []).length;
  const evalBytes = fileBytes("EVAL.md");
  const notesBytes = fileBytes("MENTOR_NOTES.md");
  const facts = [
    ...(evalBytes > RECORD_SIZE_HINTS.evalBytes ? [`EVAL.md 已有 ${Math.round(evalBytes / 1024)} KB`] : []),
    ...(notesBytes > RECORD_SIZE_HINTS.notesBytes ? [`导师笔记已有 ${Math.round(notesBytes / 1024)} KB`] : []),
    ...(practiceEntries > RECORD_SIZE_HINTS.practiceEntries ? [`PRACTICE.md 已有 ${practiceEntries} 条`] : []),
    ...(roundFiles > RECORD_SIZE_HINTS.roundFiles ? [`rounds/ 下已有 ${roundFiles} 个文件`] : [])
  ];
  return { projectMap, facts };
}

// Lines outside fenced code, so an example inside a code block is not a field.
function unfencedLines(text, limit = Infinity) {
  const lines = [];
  let fence = null;
  for (const line of String(text).split(/\r?\n/u)) {
    if (lines.length >= limit) break;
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/u)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      lines.push("");
      continue;
    }
    lines.push(fence ? "" : line);
  }
  return lines;
}

// "对准：x", "- 对准：x", "**对准**：x" and "主指标（待用户确认）：x" are the same field.
function headerField(lines, name) {
  const pattern = new RegExp(`^[ \\t]*(?:[-*][ \\t]*)?\\**[ \\t]*${name}[ \\t]*(?:[（(][^）)\\r\\n]{0,30}[）)])?[ \\t]*\\**[ \\t]*[:：][ \\t]*(.*?)[ \\t]*$`, "u");
  for (const [index, line] of lines.entries()) {
    const match = line.match(pattern);
    if (match?.[1]) {
      const value = match[1].replace(/\*\*/gu, "").trim();
      if (value) return value;
    }
    if (name === "判定" && (match || /^\s*#{1,4}\s+判定\s*#*\s*$/u.test(line))) {
      // Some results put several conditions below the label. Keep the block
      // as written, stopping before the next field or section.
      const block = [];
      for (const next of lines.slice(index + 1)) {
        if (!next.trim() && !block.length) continue;
        if (!next.trim() || /^\s*(?:#{1,6}\s|(?:[-*]\s*)?\**(?:判定|实测(?:时间)?|结果证据|评测|产物|一句话)\**\s*[:：])/u.test(next)) break;
        block.push(next);
      }
      return block.join("\n").trim() || null;
    }
  }
  return null;
}

export function parseAuthor(text = "") {
  const line = String(text).split(/\r?\n/u).slice(0, 12).find((item) => /^\s*(?:[-*]\s*)?\**\s*(Author|作者)\s*\**\s*[:：]/iu.test(item));
  if (!line) return null;
  const value = line.replace(/^[^:：]*[:：]\s*/u, "");
  for (const [pattern, label] of AUTHOR_LABELS) if (pattern.test(value)) return label;
  return "other";
}

export function normalizeDimension(value) {
  if (!value) return null;
  const text = String(value);
  return QUALITY_DIMENSIONS.find((name) => text.includes(name))
    ?? DIMENSION_ALIASES.find(([, alias]) => text.includes(alias))?.[0]
    ?? null;
}

function plainLine(text, limit = 240) {
  if (!text) return null;
  const flat = String(text).replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1").replace(/[`*]/gu, "").replace(/\s+/gu, " ").trim();
  if (!flat) return null;
  const characters = Array.from(flat);
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : flat;
}

function sectionParagraph(lines, pattern) {
  const start = lines.findIndex((line) => /^\s*#{1,4}\s+/u.test(line) && pattern.test(line));
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#{1,4}\s+/u.test(line)) break;
    if (!line.trim()) {
      if (body.length) break;
      continue;
    }
    body.push(line.trim().replace(/^[-*+]\s+/u, ""));
  }
  return body.join(" ") || null;
}

/** The plan a round brief commits to at its top. */
export function parseBriefHeader(text = "") {
  const lines = unfencedLines(text);
  const head = lines.slice(0, HEADER_LINES);
  const targetText = headerField(head, "对准");
  const dueText = headerField(head, "见分晓");
  const dates = dueText?.match(/\d{4}-\d{2}-\d{2}/gu) ?? [];
  // "见分晓：2026-10-30（开始：2026-10-23）" or "…（2026-10-23 开始）". A date
  // followed by 开始 is the start, so "2026-11-08开始；训练完成后判定" names no due date.
  const startAfter = dueText?.match(/开始\s*[:：]?\s*(\d{4}-\d{2}-\d{2})/u)?.[1];
  const startBefore = dates.find((date) => new RegExp(`${date}\\s*开始`, "u").test(dueText));
  const dueDate = dueText?.replace(/开始\s*[:：]?\s*\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}\s*开始/gu, "").match(/\d{4}-\d{2}-\d{2}/u)?.[0];
  const prediction = headerField(head, "预测");
  return {
    summary: plainLine(headerField(lines, "一句话"), 200),
    author: parseAuthor(head.join("\n")),
    target: targetText,
    targetDimension: normalizeDimension(targetText),
    due: validDate(dueDate),
    start: validDate(startAfter ?? startBefore),
    scale: headerField(head, "规模")?.replace(/[。；;，,\s]+$/u, "") || null,
    prediction: prediction ? { text: prediction } : null,
    positiveEvidence: headerField(head, "(?:依据|正向证据)")?.replace(/[。；;，,\s]+$/u, "") || null,
    success: plainLine(sectionParagraph(lines, /^\s*#{1,4}\s+预期结果\s*#*\s*$/u), 300)
  };
}

export function verdictKind(value) {
  if (!value || /[\r\n]/u.test(value)) return null;
  const text = String(value).replace(/^[\s*]+/u, "");
  if (/^未兑现/u.test(text)) return "missed";
  if (/^方法取舍/u.test(text)) return "decision";
  if (/^兑现/u.test(text)) return "delivered";
  return null;
}

export const VERDICT_LABELS = Object.freeze({ delivered: "兑现", missed: "未兑现", decision: "方法取舍" });

/** "answered" when a user reply is recorded, otherwise "missing". Whether the reply lets the design go ahead is the host's reading; a hold shows up as a paused round that names what it waits for. */
export function parseMethodReplyStatus(reply = "") {
  return String(reply ?? "").trim() ? "answered" : "missing";
}

/** The verdict a round result records against its own brief, and what evidence it has. */
export function parseResultHeader(text = "") {
  const head = unfencedLines(text, HEADER_LINES);
  const verdict = headerField(head, "判定");
  const actual = headerField(head, "实测");
  const evidence = headerField(head, "结果证据");
  return {
    verdict, verdictKind: verdictKind(verdict), actual: actual ? { text: actual } : null,
    evidence, actualKind: evidenceKindOf(evidence ?? actual), evaluation: headerField(head, "评测"),
    artifact: headerField(head, "产物"), measuredAt: headerField(head, "实测时间"),
    mentorFollowThrough: sectionLines(text, "导师建议落实").join("\n").trim() || null
  };
}

export function parseMarkdownTables(text = "") {
  const tables = [];
  let current = null;
  const cells = (line) => line.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((cell) => cell.trim());
  for (const line of String(text).split(/\r?\n/u)) {
    if (!/^\s*\|.*\|\s*$/u.test(line)) {
      if (current) tables.push(current);
      current = null;
      continue;
    }
    const row = cells(line);
    if (row.every((cell) => /^:?-+:?$/u.test(cell))) continue;
    if (!current) current = { header: row, rows: [] };
    else current.rows.push(row);
  }
  if (current) tables.push(current);
  return tables;
}

/** EVAL's top line: `主指标：名称（数据与协议）；当前最好：值（日期，第 N 轮）`. */
export function parseMainMetric(text = "") {
  const value = headerField(unfencedLines(text, 80), "主指标");
  if (!value) return null;
  const [name, best] = value.split(/[；;]\s*当前最好\s*[:：]\s*/u);
  return { text: value, name: name.trim() || null, best: best?.trim() || null };
}

/** The eight-dimension trend table: one row per mentor judgment, the last row is the latest. */
export function parseTrendTable(text = "") {
  const table = parseMarkdownTables(text).filter((candidate) =>
    candidate.header.some((cell) => cell.includes("最卡"))
    && candidate.header.filter((cell) => normalizeDimension(cell)).length >= 4).at(-1);
  if (!table) return null;
  const bottleneckColumn = table.header.findIndex((cell) => cell.includes("最卡"));
  const dateColumn = table.header.findIndex((cell) => /日期|date/iu.test(cell));
  const roundColumn = table.header.findIndex((cell) => /轮|round/iu.test(cell));
  const rows = table.rows.filter((row) => row.some(Boolean)).map((row) => ({
    date: row[dateColumn] ?? null,
    round: row[roundColumn] ?? null,
    grades: Object.fromEntries(table.header.map((cell, index) => [normalizeDimension(cell), row[index]])
      .filter(([dimension], index) => dimension && index !== bottleneckColumn)),
    bottleneck: normalizeDimension(row[bottleneckColumn]) ?? (row[bottleneckColumn] || null)
  }));
  return { header: table.header, rows, latest: rows.at(-1) ?? null };
}

// The trend rows that belong to the current mainline (rows naming no round stay).
function scopeTrend(trend, keep) {
  if (!trend) return null;
  const rows = trend.rows.filter((row) => keep(row.round?.match(/\d+/u) ? Number(row.round.match(/\d+/u)[0]) : null));
  return rows.length ? { ...trend, rows, latest: rows.at(-1) } : null;
}

// The default projection stays small for dashboard and per-message consumers.
// includeBody retains every method subsection from the same parse, excluding
// reply sections and anything after the next level-1/2 heading.
export function parseMethodDesign(text = "", options = {}) {
  const paragraphs = { problem: [], externalMethods: [], change: [], userReply: [] };
  const body = options.includeBody ? [] : null;
  let inDesign = false;
  let designEnded = false;
  let active = null;
  let replyLevel = 0;
  let fence = null;
  for (const line of String(text).split(/\r?\n/u)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (inDesign && !designEnded && active !== "userReply") body?.push(line);
      if (active) paragraphs[active].push(line);
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      if (inDesign && !designEnded && active !== "userReply") body?.push(line);
      if (active) paragraphs[active].push(line);
      continue;
    }
    const heading = line.match(/^ {0,3}(#{1,3})\s+(.+?)\s*#*\s*$/u);
    if (!inDesign) {
      if (heading?.[1] === "##" && /^方法设计(?:$|[\s（(：:—-])/u.test(heading[2])) inDesign = true;
      continue;
    }
    if (heading) {
      // An explicit reply heading always starts the latest snapshot. Other
      // subheadings belong to the reply until its own level or above.
      const nested = active === "userReply" && heading[1].length > replyLevel;
      const reply = (nested ? /^用户答复(?:$|[\s（(：:—-])/u : /^用户答复/u).test(heading[2]);
      if (!reply && nested) {
        paragraphs.userReply.push(line);
        continue;
      }
      // The design ends at the next level-2 heading; the user's reply may still
      // follow later sections, written as "### 用户答复" or "## 用户答复".
      // Each reply heading starts a new snapshot. Select the last section
      // before checking for an empty body or a placeholder.
      if (reply) {
        paragraphs.userReply = [];
        replyLevel = heading[1].length;
      }
      if (heading[1].length <= 2) designEnded = true;
      active = reply ? "userReply" : designEnded ? null : METHOD_ARGUMENTS.find(([, , headings]) => headings.includes(heading[2]))?.[0] ?? null;
      if (!designEnded && !reply) body?.push(line);
      continue;
    }
    if (!designEnded && active !== "userReply") body?.push(line);
    if (active) paragraphs[active].push(line);
  }
  if (!inDesign) return null;
  const fields = Object.fromEntries(Object.entries(paragraphs).map(([key, lines]) =>
    [key, key === "userReply" ? trimBlankLines(lines) : lines.join("\n").trim() || null]));
  // A placeholder such as "（待用户答复）" or "尚未答复" is not the user's reply.
  if (fields.userReply && PLACEHOLDER_REPLY.test(fields.userReply.replace(/^[-*>\s]+/u, ""))) fields.userReply = null;
  return { ...fields, ...(body ? { body: trimBlankLines(body) } : {}), missing: METHOD_ARGUMENTS.filter(([key]) => !fields[key]).map(([, label]) => label) };
}

function trimBlankLines(lines) {
  const start = lines.findIndex((line) => line.trim());
  if (start === -1) return null;
  let end = lines.length;
  while (!lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end).join("\n");
}

const NOTHING = /^(?:无|没有|暂无|none|n\/a)[。.]?$/iu;
const PLACEHOLDER_REPLY = /^[（(【\[]?\s*(?:待|尚未|未|暂无|无|还没有|目前没有|当前没有|TBD|pending)(?:收到)?(?:用户)?(?:答复|回复|反馈|确认)?\s*[）)】\]]?[。.!！]?\s*$/iu;

/** Items the mentor's latest note leaves for the user, under a `待用户决定` heading or line. */
export function parseMentorPending(text = "", afterDate = null) {
  const lines = unfencedLines(text);
  let start = -1;
  let level = 0;
  let inline = null;
  let noteDate = null;
  for (const [index, line] of lines.entries()) {
    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/u);
    if (heading && heading[1].length <= 2) {
      noteDate = validDate(heading[2].match(/\d{4}-\d{2}-\d{2}/u)?.[0]);
    }
    // An old or undated note cannot become current just because a new round started.
    if (afterDate && (!noteDate || noteDate <= afterDate)) continue;
    if (heading && /待(?:用户|你)决定|等(?:用户|你)定/u.test(heading[2])) {
      start = index;
      level = heading[1].length;
      inline = null;
      continue;
    }
    const field = line.match(/^\s*(?:[-*]\s*)?\**\s*待(?:用户|你)决定\s*\**\s*[:：]\s*(.*)$/u);
    if (field) {
      start = -1;
      inline = field[1];
    }
  }
  if (inline !== null) return inline.split(/[；;]/u).map((item) => item.trim()).filter((item) => item && !NOTHING.test(item));
  if (start === -1) return [];
  const items = [];
  for (const line of lines.slice(start + 1)) {
    const heading = line.match(/^\s*(#{1,6})\s+/u);
    if (heading && heading[1].length <= level) break;
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/u)?.[1]?.trim();
    if (item && !NOTHING.test(item)) items.push(item);
  }
  return items;
}

// Overrun: past the due date by the planned span again, or by a week when the
// plan was longer than that. The planned span runs from the stated start (or
// the brief file's creation) to the due date, at least a day.
const OVERRUN_WAIT_MAX_MS = 7 * DAY_MS;

export function computeOverrun({ due, start, createdAt }, now) {
  if (!due) return null;
  const dueTime = dateTime(due);
  const startTime = start ? dateTime(start) : createdAt ? today(createdAt) : null;
  const span = startTime !== null && startTime < dueTime ? dueTime - startTime : DAY_MS;
  const current = today(now);
  if (current <= dueTime + Math.min(span, OVERRUN_WAIT_MAX_MS)) return null;
  return { due, daysPastDue: Math.round((current - dueTime) / DAY_MS), plannedDays: Math.round(span / DAY_MS) };
}

// A resumption clue, not a research decision or an approval gate. Missing
// reply/evidence records and elapsed dates cannot prescribe a scientific task.
function nextActionFor(round) {
  const brief = round?.brief;
  if (!brief || round.unreadableResult || roundStatusKind(round.status) !== "ongoing") return null;
  const result = round.result;
  if (result?.verdictKind === "decision" || (result?.actualKind === "reported" && result.verdict)) return null;
  const kind = result?.actualKind === "reported" ? "write-verdict"
    : result?.actualKind === "unlabeled" ? "label-result"
    : result ? "review-result" : "continue-round";
  const recordNote = kind === "write-verdict" ? `结果 ${result.file} 标注了真实评测，尚未记录判定；`
    : kind === "label-result" ? `结果 ${result.file} 未标注结果证据，不能据此推定是否测过；`
    : result ? `结果 ${result.file} 标注为${ACTUAL_LABELS[result.actualKind]}；` : "";
  const aim = brief.target ? `记录对准“${brief.target}”；` : "";
  return {
    kind,
    round: round.number,
    source: brief.file,
    evidence: result?.actualKind ?? null,
    text: `${aim}${recordNote}接续位置是 ${brief.file} 和 Round status 中的进展与下一步，结合已有结果、最新用户原话及本次授权判断如何接续`
  };
}

// Historical stall categories, not judgments of research failure. Unmeasured
// takes precedence over the verdict; a method decision does not reset the count.
function stallKind(result) {
  if (result.actualKind === "unmeasured") return "unmeasured";
  if (result.verdictKind === "missed" || result.verdictKind === "decision") return result.verdictKind;
  return null;
}

// The latest outside-the-frame review the mentor returned, as the date in its
// "## 跳出框架复盘（YYYY-MM-DD）" heading, or null.
function lastOutsideReview(notes) {
  let last = null;
  for (const match of String(notes).matchAll(/^##\s*跳出框架复盘\s*[（(](\d{4}-\d{2}-\d{2})[）)]/gmu)) {
    if (!last || match[1] > last) last = match[1];
  }
  return last;
}

function historicalStall(rounds) {
  // An unreadable or conflicting result breaks the signal. In particular two
  // stages of one round are never two consecutive rounds.
  const groups = groupRoundNumbers(rounds).filter((group) => group.some((stage) => stage.result || stage.unreadableResult)).slice(0, 2).reverse();
  if (groups.length !== 2 || groups.flat().some((stage) => !stage.result || stage.unreadableBrief || !stallKind(stage.result))) return null;
  const labels = { missed: "判定为未兑现", decision: "判定为方法取舍", unmeasured: "未测或内部检查" };
  const kinds = groups.map((group) => [...new Set(group.map((stage) => stallKind(stage.result)))]);
  return {
    rounds: groups.map(([stage]) => stage.number),
    results: groups.flat().map((stage) => stage.result.file),
    kinds: kinds.map((values) => values.length === 1 ? values[0] : null),
    text: groups.map((group) => group.map((stage) => `${stage.name}${labels[stallKind(stage.result)]}`).join("、")).join("；")
  };
}

// Resolve the method independently: it can explicitly name a different spelling
// of the same stage, or a brief outside the current and recent records.
function selectedMethod(reference, pairs, fallback, ofNewMainline) {
  if (!reference) return { file: fallback };
  const ref = parseRoundReference(methodRecordOf(reference));
  if (!ref) return { source: reference, error: "方法设计引用没有点名可读的本地轮次说明。" };
  if (!ofNewMainline(ref.number)) return {};
  const entry = pairs.find((pair) => pair.key === ref.key);
  if (entry?.briefCandidates && !entry.briefCandidates.includes(ref.name)) {
    return { source: `rounds/${ref.name}`, error: "方法设计引用对应多份轮次说明，无法确认原件。" };
  }
  return { file: `rounds/${entry?.briefCandidates ? ref.name : entry?.brief ?? ref.name}` };
}

function recordHeader(file, record, kind) {
  const header = kind === "brief" ? parseBriefHeader(record.text) : parseResultHeader(record.text);
  return { file, mtime: record.mtime, createdAt: record.birthtime ?? record.mtime, truncated: record.truncated, ...header };
}

/** Select distinct numbers before opening any records. Only the two explicit
 * pointers (current work and method) can add reads outside that window. */
function readStages(names, card, current, ofNewMainline, read, options) {
  const ref = parseRoundReference(current?.brief);
  const pairs = pairRoundFiles(names ?? [], ref).filter((entry) => ofNewMainline(entry.number));
  const selected = options.selectRounds?.(pairs) ?? selectRoundWindow(pairs, options.maxRounds ?? 12);
  const active = ref && ofNewMainline(ref.number) ? pairs.find((stage) => stage.key === ref.key) ?? ref : null;
  const task = !ref && current?.brief?.replace(/^(?:\.\/)?(?:\.dove\/research\/)?/u, "");
  const fallback = active?.brief ? `rounds/${active.brief}` : task && !task.startsWith("rounds/") ? task : null;
  const reference = cardField(card, "Method design");
  const method = selectedMethod(reference, pairs, fallback, ofNewMainline);
  const methodRecord = method.file ? read(method.file, Infinity) : null;
  const methodDesign = methodRecord ? parseMethodDesign(methodRecord.text, { includeBody: options.includeMethodBody === true }) : null;
  if (reference && method.file && !methodDesign) method.error = methodRecord ? "引用的轮次说明中没有“方法设计”。" : "未能读取方法设计引用的轮次说明。";
  const get = (file) => file === method.file ? methodRecord : read(file);

  let currentRound = null;
  function readStage(entry, includeMetadata) {
    const { number, label, key, slug } = entry;
    const stage = { number, label, key, slug, name: `第 ${number} 轮${slug ? `（${slug}）` : ""}` };
    const projection = {};
    for (const kind of ["brief", "result"]) {
      const file = entry[kind] && `rounds/${entry[kind]}`;
      const candidates = entry[`${kind}Candidates`];
      const record = file && get(file);
      if (record) {
        stage[kind] = recordHeader(file, record, kind);
        if (includeMetadata) projection[kind] = { ...stage[kind], metadata: includeMetadata(record.text, kind) };
      } else if (file || candidates || !names) {
        const title = kind === "brief" ? "Brief" : "Result";
        stage[`unreadable${title}`] = true;
        if (!file && candidates) stage[`ambiguous${title}`] = true;
        const sources = candidates ?? (entry.kind === kind ? [entry.name] : []);
        stage[`${kind}Sources`] = file ? [file] : sources.map((name) => `rounds/${name}`);
      }
    }
    if (entry === active) currentRound = stage;
    return includeMetadata ? { ...stage, ...projection } : stage;
  }
  const rounds = selected.map((entry) => readStage(entry, options.includeRoundMetadata));
  if (active && !currentRound) readStage(active);
  if (task && fallback) {
    const record = get(task);
    currentRound = { number: null, label: task, key: task, slug: "", name: `当前任务（${task}）` };
    if (record) currentRound.brief = recordHeader(task, record, "brief");
    else Object.assign(currentRound, { unreadableBrief: true, briefSources: [task] });
  }
  return {
    rounds, currentRound,
    methodDesign: methodDesign ? { source: method.file, ...methodDesign } : null,
    methodSource: method.source ?? method.file ?? null,
    methodError: method.error ?? null
  };
}

/** maxRounds counts numbers, not files. includeRoundMetadata(text, kind) projects
 * optional display details on rounds only. includeMethodBody retains the method
 * body from the same read; neither option adds any record reads. */
export function inspectRoundState(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const card = readDoveIdentityCard(project, { ...options, full: true }) ?? "";
  const current = parseDoveCurrentRound(card);
  const roundStatus = cardField(card, "Round status");
  const previousMainline = parsePreviousMainline(card);
  const after = previousMainline?.through ?? null;
  const ofNewMainline = (number) => after === null || number === null || number > after;
  let root, names;
  try {
    root = openRootedFilesystem(project, { fsOps });
    names = root.readdir(`${RESEARCH}/rounds`);
  } catch (error) {
    names = error.code === "ENOENT" ? [] : null;
  }
  const read = (file, limit, tail) => readProjectRecord(root, `${RESEARCH}/${file}`, fsOps, limit, tail);
  const { rounds, currentRound, methodDesign, methodSource, methodError } = readStages(names, card, current, ofNewMainline, read, options);
  const open = Boolean(currentRound?.brief && !currentRound.result && !currentRound.unreadableResult && current?.ongoing);
  const overrun = open ? computeOverrun(currentRound.brief, options.now) : null;
  const stall = historicalStall(rounds);

  const evaluation = read("EVAL.md", 256 * 1024);
  const metric = parseMainMetric(evaluation?.text);
  // EVAL still headed by the old mainline's best (it names one of its rounds).
  const metricRound = Number(metric?.best?.match(/第\s*(\d+)\s*轮/u)?.[1] ?? NaN);
  const staleMetric = metric && after !== null && metricRound <= after ? metric : null;
  const mainMetric = staleMetric ? null : metric;
  const trend = scopeTrend(parseTrendTable(evaluation?.text), ofNewMainline);

  const methodReplyStatus = parseMethodReplyStatus(methodDesign?.userReply);
  const notes = read("MENTOR_NOTES.md", MAX_TEXT_BYTES, true)?.text ?? "";
  // Compare the historical stall and the latest recorded outside review.
  // This signal does not choose the scope or priority of a mentor call.
  const lastReview = lastOutsideReview(notes);
  const stallSince = stall
    ? rounds.filter((item) => stall.rounds.includes(item.number) && item.result?.mtime).map((item) => localDate(item.result.mtime)).sort().at(-1) ?? null
    : null;
  const outsideReview = { due: Boolean(stall && (!lastReview || (stallSince && lastReview < stallSince))), last: lastReview, since: stallSince, ...(stall ? { reason: stall.text } : {}) };
  // Written gaps and mentor notes are snapshots, not evidence of the user's
  // current decision. Historical stall/overrun facts remain independent.
  const pending = [];
  if (methodDesign && !methodDesign.userReply) {
    pending.push({ kind: "method-design", text: `方法设计（${methodSource}）尚未记录书面答复（当前文件快照）。` });
  }
  // Right after a mainline change the mentor's open items belong to the old one.
  const mentorPending = after !== null && !rounds.length ? [] : parseMentorPending(notes, previousMainline?.date);
  for (const item of mentorPending) pending.push({ kind: "mentor", text: `导师笔记快照：${item}` });

  const currentWithState = currentRound ? { ...currentRound, reference: current.brief, status: roundStatus, open } : null;
  const nextAction = nextActionFor(currentWithState);
  return {
    card,
    currentRound: currentWithState,
    rounds,
    previousMainline,
    overrun,
    stall,
    mainMetric,
    evaluationFile: evaluation ? `${RESEARCH}/EVAL.md` : null,
    staleMetric,
    trend,
    methodDesign,
    methodSource,
    methodError,
    methodReplyStatus,
    nextAction,
    pending,
    outsideReview,
    tidy: tidyState(root, read, names?.length ?? 0)
  };
}

/** Read the basis of the current choice before using recent activity to decide what to do. */
export function researchDecisionPart(state) {
  const design = state?.methodDesign;
  const method = design?.body ? `${RESEARCH}/${design.source} 的“## 方法设计”` : null;
  const evaluation = !state?.staleMetric ? state?.evaluationFile : null;
  const sources = [method && `完整做法与依据：${method}`, evaluation && `实证：${evaluation} 所指的实际结果`].filter(Boolean);
  return sources.length ? {
    text: `研究接续材料（作相关选择前按需读）：${sources.join("；")}。`,
    pointer: sources.join("；")
  } : null;
}

/** Full sources of the projected facts, from the same read as those facts. */
export function roundRecordSources(state, rounds = [state?.currentRound], resultFiles = []) {
  const files = rounds.flatMap((round) => [round?.brief?.file, round?.result?.file, ...(round?.briefSources ?? []), ...(round?.resultSources ?? [])]).concat(resultFiles).filter(Boolean);
  return [...new Set(files)].map((file) => `${RESEARCH}/${file}`).concat(state?.evaluationFile ?? []).join("、");
}

export const ACTUAL_LABELS = Object.freeze({ reported: "真实评测", unmeasured: "未测或内部检查", unlabeled: "没写结果证据" });

function dueText(due, now) {
  if (!due) return "未写";
  const days = Math.round((dateTime(due) - today(now)) / DAY_MS);
  return `${due}（${days > 0 ? `还有 ${days} 天` : days === 0 ? "就是今天" : `已过 ${-days} 天`}）`;
}

const NO_DUE = "本轮说明未记录见分晓日期，无法据此计算超时。";

// Said when Dove cannot read the status of a round that has no result: such a
// round is treated as not in progress, so it never overruns.
function statusNote(round) {
  if (!round || round.result || round.open) return null;
  if (!round.status) return "身份卡没写 Round status，无法从记录确认是否在进行。";
  if (roundStatusKind(round.status)) return null;
  return `Round status 写的是“${plainLine(round.status, 40)}”，读不出是否在进行（可读状态为 ongoing / paused / completed）。`;
}

function verdictLines(result) {
  if (!result?.verdict) return [];
  const line = `记录判定：${result.verdict.replace(/[。.]+$/u, "")}。`;
  if (!result.verdictKind) {
    return [line, `判定写的是“${plainLine(result.verdict, 40)}”，未归入兑现 / 未兑现 / 方法取舍，保留原文。`];
  }
  return [line];
}

/** The per-message situation: this round's plan, historical flags and record snapshots. */
export function renderRoundSituation(state, options = {}) {
  const lines = [];
  const round = state.currentRound;
  const status = round?.result ? [round.status, "已出结果"].filter(Boolean).join("，") : round?.open ? "进行中" : (round?.status ?? "未写状态");
  const previous = state.previousMainline;
  if (previous) lines.push(`上一条主线${previous.through === null ? "" : `到第 ${previous.through} 轮`}已停，这里只算之后的轮次、结果和停滞。`);
  if (!round && previous) lines.push("新主线还没有当前轮次记录；接续时以最新用户原话与身份卡的目标、边界为准。");
  else if (!round) lines.push("身份卡没有指向当前轮次（Current round）。");
  else if (!round.brief) {
    const problem = round.ambiguousBrief ? "有多份候选" : "无法读取";
    const sources = round.briefSources?.join("、");
    const detail = round.unreadableBrief ? `说明${problem}${sources && sources !== round.reference ? `：${sources}` : ""}` : "还没有说明文件";
    lines.push(`${round.number === null ? "当前任务" : "当前轮次"} ${round.reference}（${status}）${detail}。`);
  } else {
    const where = round.number === null ? `${round.name}（` : `第 ${round.number} 轮（${round.brief.file}，`;
    lines.push(`本轮：${where}${status}）${round.brief.summary ? `：${round.brief.summary}` : "。"}`);
  }
  if (round?.unreadableResult) lines.push(`结果${round.ambiguousResult ? "有多份候选" : "无法读取"}，状态未知：${round.resultSources?.join("、") || "rounds/"}。`);
  const note = statusNote(round);
  if (note) lines.push(note);
  if (round?.brief) {
    const brief = round.brief;
    if (brief.target) lines.push(`对准：${brief.target}`);
    if (brief.positiveEvidence) lines.push(`依据：${brief.positiveEvidence}`);
    if (brief.prediction?.text && brief.prediction.text !== brief.success) lines.push(`预测：${brief.prediction.text}`);
    if (brief.success) lines.push(`预期结果：${brief.success}`);
    if (brief.scale) lines.push(`规模：${brief.scale}`);
    if (brief.due) lines.push(`见分晓：${dueText(brief.due, options.now)}。`);
    else if (round.open) lines.push(NO_DUE);
  }
  const result = round?.result;
  if (result?.file) lines.push(`结果原件：${RESEARCH}/${result.file}`);
  lines.push(...verdictLines(result));
  if (result?.evidence) lines.push(`结果证据：${result.evidence}`);
  if (result?.actual) lines.push(`实测：${result.actual.text}`);
  if (result?.evaluation) lines.push(`评测：${result.evaluation}`);
  if (result?.measuredAt) lines.push(`实测时间：${result.measuredAt}`);
  if (result?.artifact) lines.push(`产物：${result.artifact}`);
  if (state.nextAction) {
    const action = state.nextAction;
    lines.push(`接续线索：${action.text}。`);
  }
  if (state.overrun) lines.push(`超时：本轮已过见分晓 ${state.overrun.daysPastDue} 天（原计划 ${state.overrun.plannedDays} 天），还没有结果。`);
  if (state.stall) lines.push(`历史停滞信号：${state.stall.text}（来源：${state.stall.results.join("、")}${state.outsideReview?.since ? `；最近结果日期 ${state.outsideReview.since}` : ""}）。`);
  if (state.tidy?.projectMap) lines.push(`项目导航：${state.tidy.projectMap}`);
  if (state.tidy?.facts?.length) lines.push(`资料体量（文件事实）：${state.tidy.facts.join("；")}。`);
  if (state.mainMetric) lines.push(`主指标：${state.mainMetric.text}`);
  if (state.staleMetric) lines.push(`EVAL 开头的主指标还是上一条主线的（${plainLine(state.staleMetric.text, 80)}），不作为当前主指标。`);
  if (state.pending.length) {
    lines.push(
      "待定记录（文件快照，对照最新原话处理）：",
      ...state.pending.map((item) => `- ${item.text}`)
    );
  }
  return lines.join("\n");
}

/** Status line text: main metric, this round's aim and due date. */
export function renderRoundStatusSummary(state, options = {}) {
  const parts = [];
  const round = state.currentRound;
  if (round) parts.push(round.number === null ? "当前任务" : `第${round.number}轮${round.slug ? `（${round.slug}）` : ""}`);
  else if (state.previousMainline) parts.push("新主线未开轮");
  const brief = round?.brief;
  if (round?.unreadableBrief) parts.push("说明未能确认");
  if (brief?.target) parts.push(`对准 ${plainLine(brief.target, 40)}`);
  if (brief?.due && !round.result && !round.unreadableResult) parts.push(`${brief.due.slice(5)} 见分晓`);
  if (round?.unreadableResult) parts.push("结果未知");
  if (round?.result) parts.push(round.result.verdict ? `判定 ${VERDICT_LABELS[round.result.verdictKind] ?? plainLine(round.result.verdict, 12)}` : "已出结果");
  if (state.nextAction && state.nextAction.kind !== "continue-round") parts.push({ "label-result": "未标结果证据", "write-verdict": "未写判定", "review-result": "有结果记录" }[state.nextAction.kind]);
  if (state.overrun) parts.push("已超时");
  if (state.stall) parts.push("历史停滞");
  if (state.mainMetric) {
    // Short form: the metric's name without its protocol, the best value and its round.
    const name = (state.mainMetric.name ?? state.mainMetric.text).replace(/（[^）]*）|\([^)]*\)/gu, "").trim();
    const value = state.mainMetric.best?.split(/[（(]/u)[0].trim();
    const where = state.mainMetric.best?.match(/第\s*\d+\s*轮/u)?.[0];
    parts.push(`主指标 ${plainLine([name, value].filter(Boolean).join(" "), options.metricLimit ?? 40)}${where ? `（${where.replace(/\s+/gu, "")}）` : ""}`);
  }
  return parts.join(" · ");
}

export { localDate as roundStateLocalDate, methodRecordOf };
