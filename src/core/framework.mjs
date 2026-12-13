import fs from "node:fs";
import path from "node:path";

import { parsePreviousMainline } from "./identity-card.mjs";
import { clip, readRecord } from "./util.mjs";

// FRAMEWORK.md is the host-authored, read-only description of the task skeleton,
// the existing approach, and where the current work sits in it. The dashboard
// may render a best-effort structure, but the file itself remains the source.

export const FRAMEWORK_PATH = ".dove/research/FRAMEWORK.md";
const MAX_BYTES = 256 * 1024;
const POSITIONING_CHARS = 1500;
const DEFAULT_SYSTEM = "默认系统";

const FIXED_ROOTS = Object.freeze([
  { name: "数据", aliases: ["数据", "data"] },
  { name: "输入", aliases: ["输入", "input"] },
  { name: "模型", aliases: ["模型", "model"] },
  { name: "输出", aliases: ["输出", "output"] },
  { name: "训练", aliases: ["训练", "training", "train"] },
  { name: "评价", aliases: ["评价", "评测", "evaluation", "eval"] }
]);
const FIXED_BY_ALIAS = new Map(FIXED_ROOTS.flatMap(({ name, aliases }) => aliases.map((alias) => [alias.toLowerCase(), name])));

function cleanMarkup(value) {
  return String(value ?? "").replace(/[`*_~]/gu, "").trim();
}

function canonicalRoot(value) {
  const cleaned = cleanMarkup(value);
  return FIXED_BY_ALIAS.get(cleaned.toLowerCase()) ?? cleaned;
}

function splitPipe(line) {
  let value = String(line).trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|")) value = value.slice(0, -1);
  const cells = [];
  let cell = "";
  let escaped = false;
  for (const character of value) {
    if (character === "|" && !escaped) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }
    if (character === "\\" && !escaped) escaped = true;
    else escaped = false;
    cell += character;
  }
  cells.push(cell.trim());
  return cells;
}

function tableSeparator(value) {
  return /^:?-{2,}:?$/u.test(cleanMarkup(value).replace(/\s+/gu, ""));
}

function isTableLine(line) {
  return /^\s*\|.*\|\s*$/u.test(String(line));
}

function tableAt(lines, start) {
  if (!isTableLine(lines[start]) || !isTableLine(lines[start + 1])) return null;
  const header = splitPipe(lines[start]);
  const rule = splitPipe(lines[start + 1]);
  if (!header.length || !rule.some(tableSeparator)) return null;
  const rows = [];
  let end = start + 2;
  while (end < lines.length && isTableLine(lines[end])) {
    rows.push(splitPipe(lines[end]));
    end += 1;
  }
  return { header, rows, start, end };
}

function normalizeColumn(value) {
  return cleanMarkup(value).replace(/[：:]/gu, "").replace(/\s+/gu, "").toLowerCase();
}

const COLUMN_ALIASES = Object.freeze({
  work: new Set(["工作", "工作名", "工作名称", "work", "name"]),
  paths: new Set(["改在哪", "框架定位", "改动层", "改动层次", "位置", "where", "path", "paths"]),
  how: new Set(["怎么做", "做法", "方法", "how", "approach"]),
  result: new Set(["做到多少", "做到", "结果", "进展", "result", "progress"]),
  source: new Set(["出处", "来源", "source", "citation"]),
  system: new Set(["系统", "system"])
});

function columnIndex(headers, key) {
  const aliases = COLUMN_ALIASES[key];
  return headers.findIndex((header) => aliases.has(normalizeColumn(header)));
}

function headingMatch(line, level) {
  const match = String(line).match(new RegExp(`^#{${level}}\\s+(.+?)\\s*$`, "u"));
  return match ? cleanMarkup(match[1]) : null;
}

function sectionBody(lines, matcher) {
  const start = lines.findIndex((line) => matcher.test(String(line)));
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+\S/u.test(lines[index])) {
      end = index;
      break;
    }
  }
  return { start, end, lines: lines.slice(start + 1, end) };
}

function systemBlocks(lines) {
  const headings = [];
  lines.forEach((line, index) => {
    const title = headingMatch(line, 3);
    if (title && /^(?:系统\s*[：:]\s*|system\s*:\s*)/iu.test(title)) {
      headings.push({ index, name: title.replace(/^(?:系统\s*[：:]\s*|system\s*:\s*)/iu, "").trim() || DEFAULT_SYSTEM });
    }
  });
  if (!headings.length) return [{ name: DEFAULT_SYSTEM, lines, start: 0, end: lines.length }];
  return headings.map((heading, index) => ({
    name: heading.name,
    lines: lines.slice(heading.index + 1, headings[index + 1]?.index ?? lines.length),
    start: heading.index + 1,
    end: headings[index + 1]?.index ?? lines.length
  }));
}

function splitListItem(line) {
  const match = String(line).match(/^(\s*)(?:[-*+]\s+|\d+[.)]\s+)(.*)$/u);
  if (!match) return null;
  return { indent: match[1].replace(/\t/gu, "    ").length, content: match[2].trim() };
}

function labelAndText(value) {
  const cleaned = String(value ?? "").trim().replace(/^\*+|\*+$/gu, "").trim();
  let depth = 0;
  for (let index = 0; index < cleaned.length; index += 1) {
    const character = cleaned[index];
    if (character === "（" || character === "(") depth += 1;
    else if (character === "）" || character === ")") depth = Math.max(0, depth - 1);
    else if (!depth && (character === "：" || character === ":")) {
      return { name: cleanMarkup(cleaned.slice(0, index)), text: cleaned.slice(index + 1).trim() };
    }
  }
  return { name: cleanMarkup(cleaned), text: "" };
}

function relationOf(name, text) {
  let marker = null;
  let replaces = [];
  let nextName = name;
  let nextText = text;
  const setRelation = (kind, value = "") => {
    marker = marker ?? kind;
    if (kind === "替代" && value.trim()) replaces = splitPathList(value, { commas: true });
  };
  const nameMatch = nextName.match(/^(沿用|改|新|替代)\s*[：:]?\s*(.*)$/u);
  if (nameMatch) {
    setRelation(nameMatch[1], nameMatch[2]);
    nextName = nameMatch[2].trim() || nextName;
  } else {
    const inlineMatch = nextName.match(/^(.+?)\s*[（(]\s*(沿用|改|新|替代)\s*[：:]?\s*(.*?)\s*[）)]\s*$/u);
    if (inlineMatch) {
      nextName = inlineMatch[1].trim();
      setRelation(inlineMatch[2], inlineMatch[3]);
    }
  }
  const textMatch = nextText.match(/^(沿用|改|新|替代)\s*[：:]?\s*(.*)$/u);
  if (textMatch) {
    setRelation(textMatch[1], textMatch[2]);
    nextText = textMatch[2].trim();
  }
  if (marker === "替代" && !replaces.length) replaces = splitPathList(nextText, { commas: true });
  const markerMap = { 沿用: "reuse", 改: "change", 新: "new", 替代: "replace" };
  return { name: nextName, text: nextText, marker: markerMap[marker] ?? null, replaces };
}

function parseTree(lines, { ours = false } = {}) {
  const roots = [];
  const stack = [];
  let current = null;
  for (const rawLine of lines) {
    const item = splitListItem(rawLine);
    if (item) {
      const label = labelAndText(item.content);
      const relation = ours ? relationOf(label.name, label.text) : { name: label.name, text: label.text, marker: null, replaces: [] };
      const node = {
        name: relation.name || "未命名框",
        text: relation.text || "还没写",
        path: [],
        fixed: false,
        children: [],
        assumption: null,
        ...(ours && relation.marker ? { marker: relation.marker } : {}),
        ...(ours && relation.replaces.length ? { replaces: relation.replaces } : {})
      };
      while (stack.length && item.indent <= stack.at(-1).indent) stack.pop();
      if (stack.length) stack.at(-1).node.children.push(node);
      else roots.push(node);
      stack.push({ indent: item.indent, node });
      current = node;
      continue;
    }
    const trimmed = String(rawLine).trim();
    if (!trimmed || isTableLine(trimmed) || /^#{1,6}\s/u.test(trimmed) || /^共同假设(?:（|\()/u.test(trimmed)) continue;
    if (current && !/^\|/u.test(trimmed)) current.text = current.text === "还没写" ? trimmed : `${current.text}\n${trimmed}`;
  }
  return roots;
}

function decorateTree(roots, ours = false) {
  const fixed = new Map();
  const extras = [];
  for (const node of roots) {
    const rootName = canonicalRoot(node.name);
    if (FIXED_BY_ALIAS.has(rootName.toLowerCase()) || FIXED_ROOTS.some((item) => item.name === rootName)) {
      if (!fixed.has(rootName)) fixed.set(rootName, { ...node, name: rootName, fixed: true });
      else fixed.get(rootName).children.push(...node.children);
    } else extras.push({ ...node, name: cleanMarkup(node.name), fixed: false });
  }
  const ordered = [];
  for (const item of FIXED_ROOTS) {
    ordered.push(fixed.get(item.name) ?? { name: item.name, text: "还没写", path: [], fixed: true, children: [], assumption: null, ...(ours ? {} : {}) });
  }
  ordered.push(...extras);
  const visit = (node, parentPath = []) => {
    node.name = cleanMarkup(node.name) || "未命名框";
    node.path = [...parentPath, node.name];
    node.text = String(node.text ?? "").trim() || "还没写";
    node.children = Array.isArray(node.children) ? node.children : [];
    node.assumption = node.assumption || null;
    if (ours && node.marker === undefined) node.marker = null;
    if (ours && Array.isArray(node.replaces)) {
      node.replaces = node.replaces.map((parts) => parts.length === 1 && parentPath.length && !FIXED_ROOTS.some((item) => item.name === parts[0]) ? [...parentPath, ...parts] : parts);
    }
    node.children.forEach((child) => visit(child, node.path));
    return node;
  };
  return ordered.map((node) => visit(node));
}

function splitPathList(value, { commas = false } = {}) {
  const separator = commas ? /[;；,，、\n]+/u : /[;；\n]+/u;
  return String(value ?? "")
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => item.replace(/\s*(?:›|>|➡|→|->|=>)\s*/gu, "›").split("›").map((part, index) => index === 0 ? canonicalRoot(part) : cleanMarkup(part)).filter(Boolean))
    .filter((parts) => parts.length);
}

function pathEquals(left, right) {
  return left.length === right.length && left.every((part, index) => cleanMarkup(part) === cleanMarkup(right[index]));
}

function findNode(roots, target) {
  let found = null;
  const visit = (node) => {
    if (pathEquals(node.path, target)) { found = node; return; }
    node.children?.forEach(visit);
  };
  roots.forEach(visit);
  return found;
}

function assumptionsFor(lines, tree) {
  for (const line of lines) {
    const match = String(line).match(/^\s*共同假设(?:（|\()\s*(.*?)\s*(?:）|\))\s*[：:]\s*(.+?)\s*$/u);
    if (!match) continue;
    const path = splitPathList(match[1])[0];
    if (!path) continue;
    const node = findNode(tree, path);
    if (node) node.assumption = match[2].trim();
  }
}

function parseWorkTables(lines, systemRanges, sectionStart = 0) {
  const works = [];
  for (let index = 0; index < lines.length - 1;) {
    const table = tableAt(lines, index);
    if (!table) { index += 1; continue; }
    const headers = table.header.map(normalizeColumn);
    const workIndex = columnIndex(table.header, "work");
    const pathIndex = columnIndex(table.header, "paths");
    if (workIndex < 0 || pathIndex < 0) { index = table.end; continue; }
    const howIndex = columnIndex(table.header, "how");
    const resultIndex = columnIndex(table.header, "result");
    const sourceIndex = columnIndex(table.header, "source");
    const systemIndex = columnIndex(table.header, "system");
    const absoluteIndex = sectionStart + index;
    const range = systemRanges.find((candidate) => absoluteIndex >= candidate.start && absoluteIndex < candidate.end) ?? systemRanges[0];
    for (const cells of table.rows) {
      const name = cleanMarkup(cells[workIndex] ?? "");
      if (!name) continue;
      const paths = splitPathList(cells[pathIndex] ?? "");
      const kind = /^(?:我们|our|ours)$/iu.test(name) ? "ours" : /^(?:候选|candidate)\s*/iu.test(name) ? "candidate" : "external";
      const item = {
        name,
        kind,
        paths,
        how: cleanMarkup(cells[howIndex] ?? "") || null,
        result: cleanMarkup(cells[resultIndex] ?? "") || null,
        source: cleanMarkup(cells[sourceIndex] ?? "") || null,
        ...(cleanMarkup(cells[systemIndex] ?? "") ? { system: cleanMarkup(cells[systemIndex]) } : range ? { system: range.name } : {})
      };
      works.push(item);
    }
    index = table.end;
  }
  return works;
}

function parseSystemTrees(section) {
  const blocks = systemBlocks(section.lines);
  return blocks.map((block) => {
    const tree = decorateTree(parseTree(block.lines));
    assumptionsFor(block.lines, tree);
    return { name: block.name, tree, _start: section.start + block.start, _end: section.start + block.end };
  });
}

function parseOursTrees(section) {
  if (!section) return new Map();
  return new Map(systemBlocks(section.lines).map((block) => [block.name, decorateTree(parseTree(block.lines, { ours: true }), true)]));
}

/** Parse the fixed-skeleton Markdown without rejecting incomplete or malformed input. */
export function parseInteractiveFramework(text = "") {
  const source = String(text ?? "");
  const lines = source.split(/\r?\n/u);
  const existing = sectionBody(lines, /^##\s+现有做法的框架(?:\s|$)/u);
  const oursSection = sectionBody(lines, /^##\s+我们的做法(?:\s|$)/u);
  const systems = existing ? parseSystemTrees(existing) : [{ name: DEFAULT_SYSTEM, tree: decorateTree([]), _start: 0, _end: lines.length }];
  const oursTrees = parseOursTrees(oursSection);
  const systemRanges = systems.map((system) => ({ name: system.name, start: system._start, end: system._end }));
  const works = existing ? parseWorkTables(existing.lines, systemRanges, existing.start) : [];
  for (const system of systems) {
    const ours = oursTrees.get(system.name) ?? (oursTrees.size === 1 ? [...oursTrees.values()][0] : null);
    system.ours = ours ?? null;
    delete system._start;
    delete system._end;
  }
  const parsed = Boolean(existing && (systems.some((system) => system.tree.some((node) => node.text !== "还没写" || node.children.length)) || works.length || oursSection));
  return {
    systems,
    works,
    positioning: positioningOf(source),
    parsed,
    empty: !source.trim(),
    raw: parsed ? null : source,
    text: source
  };
}

/** The text under the first level-2 heading that names the positioning ("## 我们的定位"), or null. */
export function positioningOf(text = "") {
  const lines = String(text).split(/\r?\n/u);
  const start = lines.findIndex((line) => /^##\s+.*定位/u.test(line));
  if (start < 0) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/u.test(line)) break;
    body.push(line);
  }
  return body.join("\n").trim() || null;
}

function identityText(project, options) {
  if (typeof options.cardText === "string") return options.cardText;
  return readRecord(path.join(project, ".dove/research/IDENTITY.md"), options.fsOps ?? fs)?.text ?? "";
}

/**
 * Structured framework plus the original record, or null when FRAMEWORK.md is absent.
 * A present empty file remains distinguishable from a missing file for the dashboard.
 */
export function readFramework(project, options = {}) {
  if (!project) return null;
  const record = readRecord(path.join(project, FRAMEWORK_PATH), options.fsOps ?? fs, MAX_BYTES);
  if (!record) return null;
  const parsed = parseInteractiveFramework(record.text);
  const stopped = parsePreviousMainline(identityText(project, options))?.date ?? null;
  const stale = stopped && record.mtime !== null && record.mtime < Date.parse(`${stopped}T00:00:00`) ? stopped : null;
  return { ...parsed, text: record.text, positioning: positioningOf(record.text), mtime: record.mtime, stale };
}

/** The positioning that applies now: none when the record belongs to a stopped mainline. */
export function currentPositioning(project, options = {}) {
  const framework = readFramework(project, options);
  return framework && !framework.stale ? framework.positioning : null;
}

// A card with a Mainline line is in a mainline, however long the label's note
// ("- **Mainline（主线，…）**：…"); "Previous mainline" alone is not.
function inMainline(project, options) {
  return /^[ \t]*(?:[-*][ \t]*)?\**[ \t]*(?:Mainline|主线)(?![a-z])/imu.test(identityText(project, options));
}

/** What the host is told at session start about the framework and positioning; "" when nothing applies. */
export function frameworkContext(project, options = {}) {
  if (!project) return "";
  const framework = readFramework(project, options);
  if (framework?.stale) {
    return `${FRAMEWORK_PATH} 写于上一条主线（${framework.stale} 叫停）之前，定位不再适用：改名归档，在新主线的空档重写框架和定位。`;
  }
  if (framework?.positioning) {
    return `本项目在现有做法框架里的定位（${FRAMEWORK_PATH} 的“我们的定位”）：\n${clip(framework.positioning, POSITIONING_CHARS)}\n定位用于比较，不代替完整目标、当前做法和真实结果。新方法、结果或近邻改变了当前比较时，更新框架。涉及改题或变更授权，按操作说明 .dove/install/OPERATING_MANUAL.md 的“什么事归用户、什么时候停”判断。`;
  }
  if (framework) return `${FRAMEWORK_PATH} 还没有“## 我们的定位”一节：在手头工作告一段落时补上，说清我们改变的关系和计算、在框架里落在哪些路径、沿用什么。`;
  if (!inMainline(project, options)) return "";
  return `还没有 ${FRAMEWORK_PATH}（现有做法的框架和我们的定位）：在手头工作告一段落时写出来。`;
}
