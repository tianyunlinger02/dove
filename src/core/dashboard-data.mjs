import fs from "node:fs";
import path from "node:path";

import { cardField, parseDoveCurrentRound, researchStateOf } from "./identity-card.mjs";
import { readOwnEntries } from "./cross-project.mjs";
import { finishedRoundsOf, latestLongTermIntent, longTermIntentProgress, ownMessagesSince } from "./mentor-intent.mjs";
import { readFramework } from "./framework.mjs";
import { readFrameworkPlain } from "./framework-plain.mjs";
import { readPlainStatus } from "./plain-status.mjs";
import { createResearchReadContext, readProjectHistory } from "./project-history.mjs";
import { readPractice } from "./practice.mjs";
import { readRegisteredProjects } from "./project-registry.mjs";
import { PRESENTATION_ROUNDS, recordStatus } from "./research-presentation.mjs";
import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { groupRoundNumbers, parseRoundFileName, readProjectRecord } from "./round-files.mjs";
import { roundLedger } from "./round-ledger.mjs";
import { ACTUAL_LABELS, inspectRoundState, METHOD_ARGUMENTS, parseAuthor, parseMarkdownTables, roundStateLocalDate } from "./round-state.mjs";

function newOwnMessagesSince(root, intent, options) {
  try {
    return ownMessagesSince(readOwnEntries(root, { fsOps: options.fsOps }), intent?.date ?? null);
  } catch {
    return 0;
  }
}

export { parseAuthor, parseMarkdownTables };

// Read-only view of each registered project's research core: identity card,
// EVAL.md and rounds/. Nothing here writes to a project.
const RESEARCH_ROOT = ".dove/research";

export function parseCardFields(text = "") {
  const fields = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(/^\s*(?:[-*]\s*)?\**([^:：*\n]{1,120}?)\**\s*[:：]\s*(.+)$/u);
    if (!match) continue;
    // "Research state（科研现状，导师 11-05 原文）" is the field "Research state".
    const key = match[1].replace(/[（(][^）)]*[）)]/gu, "").trim();
    if (!(key in fields)) fields[key] = match[2].trim();
  }
  return fields;
}

const SUMMARY_LINE = /^\s*(?:[-*]\s*)?\**\s*一句话\s*\**\s*[:：]\s*(.+)$/u;
// Short "key: value" lines at the top of a record are metadata, not its purpose.
const META_LINE = /^\s*(?:[-*]\s*)?\**\s*[^:：\s][^:：]{0,15}?\s*\**\s*[:：]/u;
const HEADING = /^\s*#{1,4}\s+(.*)$/u;
const EXPECTED_HEADING = /预期|预测|expected|prediction/iu;
const ACTUAL_HEADING = /预期与实际|预测与实际|prediction versus actual|prediction vs/iu;

// Plain text for one dashboard line: no Markdown link targets, code marks or emphasis.
function plainLine(text, limit = 240) {
  if (!text) return null;
  const flat = String(text).replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1").replace(/[`*]/gu, "").replace(/\s+/gu, " ").trim();
  if (!flat) return null;
  const characters = Array.from(flat);
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : flat;
}

function sectionText(lines, pattern) {
  const start = lines.findIndex((line) => HEADING.test(line) && pattern.test(line.match(HEADING)[1]));
  if (start === -1) return null;
  const body = [];
  let tableHeader = true;
  for (const line of lines.slice(start + 1)) {
    if (HEADING.test(line)) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\|.*\|$/u.test(trimmed)) {
      // A prediction-versus-actual table reads as "item: cells" per row, without its header or rule.
      const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
      if (cells.every((cell) => /^:?-+:?$/u.test(cell))) continue;
      if (tableHeader) { tableHeader = false; continue; }
      body.push(`${cells[0]}：${cells.slice(1).filter(Boolean).join(" → ")}；`);
      continue;
    }
    body.push(trimmed.replace(/^[-*+]\s+/u, ""));
  }
  return body.join(" ");
}

function firstParagraph(lines) {
  const body = [];
  for (const line of lines) {
    if (HEADING.test(line) || META_LINE.test(line)) { if (body.length) break; continue; }
    if (!line.trim()) { if (body.length) break; continue; }
    body.push(line.trim().replace(/^[-*+]\s+/u, ""));
  }
  return body.join(" ");
}

// What a round set out to do, what it expected and what actually happened,
// taken from the record's own one-line summary and headings.
export function summarizeRoundText(text = "", kind = "brief") {
  const lines = String(text).split(/\r?\n/u);
  const summary = lines.map((line) => line.match(SUMMARY_LINE)?.[1]).find(Boolean) ?? firstParagraph(lines);
  return {
    summary: plainLine(summary),
    ...(kind === "brief" ? { expected: plainLine(sectionText(lines.filter((line) => !ACTUAL_HEADING.test(line)), EXPECTED_HEADING)) } : {}),
    ...(kind === "result" ? { actual: plainLine(sectionText(lines, ACTUAL_HEADING)) } : {})
  };
}

function firstHeading(text = "") {
  const heading = text.split(/\r?\n/u).find((line) => /^#{1,3}\s+\S/u.test(line));
  return heading ? heading.replace(/^#{1,3}\s+/u, "").trim() : null;
}

function roundSummary({ brief, result, ...phase }) {
  const entry = { ...phase };
  if (brief) {
    const { file, truncated, mtime, target, due, scale, metadata } = brief;
    entry.author = brief.author;
    entry.title = metadata.title;
    entry.brief = { file, truncated, mtime, target, due, scale, summary: metadata.summary, expected: metadata.expected };
  }
  if (result) {
    const { file, truncated, mtime, verdict, verdictKind, evidence, actualKind, measuredAt, artifact, metadata } = result;
    entry.result = { file, truncated, mtime, ...metadata, verdict, verdictKind, evidence, actualKind, measured: result.actual?.text ?? null, measuredAt, artifact };
  }
  return entry;
}

function evaluationSummary(evaluation) {
  const tables = parseMarkdownTables(evaluation.text);
  // Tables carry the content; the raw file is fetched on demand to keep the first load small.
  return { mtime: evaluation.mtime, truncated: evaluation.truncated, tables, text: tables.length ? null : evaluation.text };
}

function progressSummary(root, options) {
  try {
    const state = inspectRoundState(root, {
      fsOps: options.fsOps, now: options.now, maxRounds: PRESENTATION_ROUNDS,
      includeRoundMetadata: (text, kind) => ({ ...summarizeRoundText(text, kind), ...(kind === "brief" ? { title: firstHeading(text) } : {}) })
    });
    return {
      state,
      progress: {
        currentRound: state.currentRound,
        mainMetric: state.mainMetric,
        trend: state.trend ? { header: state.trend.header, rows: state.trend.rows } : null,
        overrun: state.overrun,
        stall: state.stall,
        nextAction: state.nextAction,
        actualStatus: state.currentRound?.result ? (state.currentRound.result.evidence ?? ACTUAL_LABELS[state.currentRound.result.actualKind]) : null,
        pending: state.pending,
        ledger: roundLedger(root, { fsOps: options.fsOps, now: options.now, state, home: options.home, env: options.env }),
        practice: readPractice(root, { fsOps: options.fsOps }).slice(0, 12)
      }
    };
  } catch {
    return { state: null, progress: null };
  }
}

export function summarizeProject(root, options = {}) {
  const fsOps = options.fsOps ?? fs;
  let exists = false;
  try {
    exists = fsOps.lstatSync(root).isDirectory();
  } catch {
    exists = false;
  }
  const { state, progress } = exists ? progressSummary(root, options) : { state: null, progress: null };
  const card = state?.card ?? "";
  let cardTime = null;
  if (card) {
    try { cardTime = fsOps.statSync(path.join(root, RESEARCH_ROOT, "IDENTITY.md")).mtimeMs; } catch { /* The card may have moved since the read. */ }
  }
  const evaluation = readProjectRecord(root, `${RESEARCH_ROOT}/EVAL.md`, fsOps);
  const notes = readProjectRecord(root, `${RESEARCH_ROOT}/MENTOR_NOTES.md`, fsOps, Infinity);
  const intent = notes ? latestLongTermIntent(notes.text) : null;
  const doctor = readProjectRecord(root, ".dove/install/DOCTOR.md", fsOps);
  const framework = exists ? readFramework(root, { fsOps }) : null;
  const rounds = state?.rounds.map(roundSummary) ?? [];
  const fields = parseCardFields(card);
  const current = parseDoveCurrentRound(card);
  const methodDesign = state?.methodDesign ?? (state?.methodError ? {
    source: state.methodSource, missing: METHOD_ARGUMENTS.map(([, label]) => label), error: state.methodError
  } : null);
  const times = [cardTime, evaluation?.mtime, ...rounds.flatMap((round) => [round.brief?.mtime, round.result?.mtime])].filter(Number.isFinite);
  return {
    root,
    name: path.basename(root),
    exists,
    mainline: fields.Mainline ?? fields["主线"] ?? null,
    researchScope: fields["Research scope"] ?? fields["Research scope（研究范围）"] ?? fields["研究范围"] ?? null,
    coreCapability: fields["Core capability"] ?? fields["Core capability（核心能力）"] ?? fields["Core capability (核心能力)"] ?? fields["核心能力"] ?? null,
    longTermIntent: intent ? { ...intent, due: longTermIntentProgress(intent, finishedRoundsOf(state?.rounds ?? [], roundStateLocalDate), newOwnMessagesSince(root, intent, options)).due } : null,
    currentRound: current?.brief ?? null,
    previousMainlineThrough: state?.previousMainline?.through ?? null,
    currentSummary: progress?.currentRound?.brief?.summary ?? null,
    methodDesign,
    framework,
    targetTier: fields["Target tier"] ?? fields["Target tier (conference/journal level)"] ?? fields["目标档次"] ?? null,
    researchState: plainLine(researchStateOf(card) || fields["研究现状"] || null, 600),
    roundStatus: cardField(card, "Round status"),
    recordStatus: recordStatus(state),
    lastActivity: times.length ? Math.max(...times) : null,
    identity: card ? { text: card, truncated: false, mtime: cardTime } : null,
    evaluation: evaluation ? evaluationSummary(evaluation) : null,
    rounds,
    progress,
    doctor: doctor ? { mtime: doctor.mtime } : null
  };
}

const NAMED_DOCUMENTS = { "EVAL.md": `${RESEARCH_ROOT}/EVAL.md`, "DOCTOR.md": ".dove/install/DOCTOR.md" };

// Only round files, topic-selection documents and the two named documents are served; anything else is refused.
export function readProjectDocument(root, name, options = {}) {
  if (typeof name !== "string") return null;
  const topic = /^topics\/(?:cards\/)?(?!\.)[^/\\\r\n]+\.md$/u.test(name) && !name.includes("..") ? `${RESEARCH_ROOT}/${name}` : null;
  const relative = parseRoundFileName(name) ? `${RESEARCH_ROOT}/rounds/${name}` : topic ?? (Object.hasOwn(NAMED_DOCUMENTS, name) ? NAMED_DOCUMENTS[name] : null);
  return relative ? readProjectRecord(root, relative, options.fsOps) : null;
}

const IMPACTS = [["撞题", "overlap"], ["新基线", "baseline"], ["可借用", "borrow"], ["无关", "irrelevant"]];

// A recognizable paper row can revoke an older judgment: only an exact label
// is final; question marks, suffixes and unknown labels leave the paper pending.
// Pure so full dashboard records and the mentor's bounded windows agree.
export function parsePaperImpactLine(line = "") {
  if (/[\r\n]/u.test(line)) return null;
  const text = String(line).replace(/｜/gu, "|").trim().replace(/^(?:[-*]\s*|\d+[.)]\s+)/u, "");
  const cells = [""];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\" && /[\\|]/u.test(text[index + 1] ?? "")) cells[cells.length - 1] += text[++index];
    else if (character === "|") cells.push("");
    else cells[cells.length - 1] += character;
  }
  if (!cells[0].trim()) cells.shift();
  if (cells.length > 3 && !cells.at(-1).trim()) cells.pop();
  if (cells.length < 3) return null;
  const [paper, judgment, note = "", direction = "", summary = ""] = cells.map((cell) => cell.trim());
  const idText = paper.replace(/\*\*/gu, "").replace(/^\[([^\]]+)\]\([^)]*\)$/u, "$1").replace(/^`(.*)`$/u, "$1").replace(/^arXiv:\s*/iu, "");
  const id = idText.match(/^(\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7}|W\d+)(?:v\d+)?$/iu)?.[1];
  if (!id) return null;
  const label = judgment.replace(/\*\*/gu, "").replace(/^`(.*)`$/u, "$1").trim();
  const hit = IMPACTS.find(([known]) => known === label);
  return { id, impact: hit?.[1] ?? null, label: hit?.[0] ?? null, note: note.slice(0, 300), direction, line: summary };
}

// A file can correct itself. Different stages of one number have no time
// order: conflicting judgments leave the paper open for review.
function mergePaperImpacts(byId, fileRows) {
  for (const [id, row] of fileRows) {
    if (!byId.has(id)) byId.set(id, row?.impact ? row : null);
    else if (byId.get(id)?.impact !== row?.impact) byId.set(id, null);
  }
}

// Historical briefs first; dated standalone judgments then take precedence.
export function parsePaperImpacts(root, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const list = (directory) => {
    try { return openRootedFilesystem(root, { fsOps }).readdir(`${RESEARCH_ROOT}/${directory}`); }
    catch { return []; }
  };
  const briefs = list("rounds").map(parseRoundFileName).filter((file) => file?.kind === "brief");
  const groups = groupRoundNumbers(briefs).reverse().map((files) => files.map(({ name }) => `rounds/${name}`));
  for (const name of list("watch").sort()) {
    if (/^impact-\d{4}-\d{2}-\d{2}\.md$/u.test(name)) groups.push([`watch/${name}`]);
  }
  // The mentor supplies its bounded reader. Dashboard reads the full record
  // to retain judgments near the end of long historical briefs.
  const read = options.readImpactRecord ?? ((name) => readProjectRecord(root, `${RESEARCH_ROOT}/${name}`, fsOps, Infinity)?.text);
  const impacts = {};
  for (const group of groups) {
    const byId = new Map();
    for (const name of group) {
      const text = read(name);
      if (!text) continue;
      const fileRows = new Map();
      for (const line of text.split(/\r?\n/u)) {
        const parsed = parsePaperImpactLine(line);
        if (!parsed) continue;
        const { id, ...row } = parsed;
        fileRows.set(id, { ...row, file: name, ...(name.startsWith("rounds/") ? { round: name.slice(7) } : {}) });
      }
      mergePaperImpacts(byId, fileRows);
    }
    for (const [id, row] of byId) {
      if (row) impacts[id] = row;
      else delete impacts[id];
    }
  }
  return impacts;
}

/** All explanatory fields in a response come from one published understanding. */
export function researchPresentation(project, options = {}) {
  const researchReadContext = createResearchReadContext(project.root, options);
  const snapshot = { ...options, publication: researchReadContext.publication, researchReadContext };
  // Reuse the same observed phases for the framework fingerprint, including
  // an absent current task. A second inspection could see a different stage.
  const roundState = {
    card: project.identity?.text ?? "", currentRound: project.progress?.currentRound, rounds: project.rounds,
    mainMetric: project.progress?.mainMetric, methodDesign: project.methodDesign?.error ? null : project.methodDesign
  };
  return {
    plain: readPlainStatus(project, snapshot),
    history: readProjectHistory(project.root, snapshot),
    frameworkPlain: readFrameworkPlain(project.root, { ...snapshot, roundState })
  };
}

export function collectDashboard(options = {}) {
  const roots = options.projects ?? readRegisteredProjects(options);
  const projects = roots.map((root) => summarizeProject(root, options))
    .filter((project) => project.exists && (project.identity || project.evaluation || project.rounds.length))
    .map((project) => ({ ...project, ...researchPresentation(project, options) }));
  projects.sort((left, right) => (right.lastActivity ?? 0) - (left.lastActivity ?? 0));
  return { generatedAt: new Date(options.now ?? Date.now()).toISOString(), version: options.packageVersion ?? null, projects };
}
