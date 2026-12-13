import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { HANDOFF_PATH, recentHandoffExcerpt } from "./handoff.mjs";
import { readRegisteredProjects } from "./project-registry.mjs";
import { parseRoundFileName } from "./round-files.mjs";
import { roundStateLocalDate } from "./round-state.mjs";
import { insideRoot, transcriptFiles } from "./user-originals.mjs";
import { dedupeSessionMessages, sessionMessages } from "./session-messages.mjs";

// One derived research understanding, shared by the host and historical view.
const SCHEMA = 2;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const nowOf = (options) => typeof options.now === "function" ? options.now() : options.now ?? Date.now();
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && Boolean(value.trim());
const nullableText = (value) => value == null || text(value);
const excludedSource = (name) => /^(?:\.dove\/install|\.(?:claude|codex|opencode|agents)\/(?:rules|skills|agents|commands))(?:\/|$)/u.test(name)
  || /^\.dove\/research\/archive\/HANDOFF-\d{4}-\d{2}-\d{2}(?:-\d+)?\.md$/u.test(name);
const recordMemos = new WeakMap();
const sourceId = (name) => name.startsWith("conversation:") ? `c${hash(name.slice("conversation:".length)).slice(0, 16)}` : `s${hash(name).slice(0, 16)}`;

/** Paths are bound to their IDs. A growing conversation never invalidates project records. */
function sourceKeys(sources, missing) {
  const pairs = sources.map(({ id, digest }) => [id, digest]);
  return { key: hash([SCHEMA, pairs, missing]), recordsKey: hash([pairs.filter(([id]) => id.startsWith("s")), missing]) };
}

/** Check the prepared index, not a new inventory assembled at publication time. */
export function preparedHistoryInventory(material) {
  const { sources, missing } = material;
  if (!Array.isArray(sources) || !Array.isArray(missing) || !missing.every(text)
    || sources.some((source) => !text(source?.path) || source.id !== sourceId(source.path) || !/^[a-f0-9]{64}$/u.test(source.digest))) {
    throw new Error("Dreamer 本批材料来源无效，请重新取材料核对");
  }
  const keys = sourceKeys(sources, missing);
  if (keys.recordsKey !== material.sourcesKey || keys.key !== material.key) throw new Error("Dreamer 准备清单的来源或摘要已变，请重新取材料核对");
  return { ...keys, sources, missing };
}

export function derivedCacheFile(root, kind, env = process.env) {
  const base = env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config");
  return path.join(base, "dove", kind, `${hash(path.resolve(root))}.json`);
}

export function readDerivedCache(root, kind, options = {}) {
  try { return JSON.parse((options.fsOps ?? fs).readFileSync(derivedCacheFile(root, kind, options.env), "utf8")); }
  catch { return null; }
}

export function writeDerivedCache(root, kind, value, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const file = derivedCacheFile(root, kind, options.env);
  fsOps.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fsOps.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { flag: "wx", mode: 0o600 });
    fsOps.renameSync(temporary, file);
  } finally {
    try { fsOps.unlinkSync(temporary); } catch { /* renamed or not written */ }
  }
}

function references(body) {
  const found = new Set();
  const named = [...body.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)|`([^`\n]+)`/gu)].map((match) => match[1] ?? match[2]);
  const bare = body.match(/[^\s`()[\]<>“”‘’，。；：、]+/gu) ?? [];
  for (const value of [...named, ...bare]) {
    const raw = value.trim().replace(/^<|>$/gu, "").replace(/[,;:!?]+$/u, "").split(/[?#]/u)[0];
    if (/\.md$/iu.test(raw) || /(?:^|\/)(?:archive|archives|reflections)(?:\/[^\s]*)?\/?$/iu.test(raw)) found.add(raw);
  }
  return [...found];
}

function primaryReference(root, from, raw) {
  return path.isAbsolute(raw) ? path.relative(root, raw) : path.posix.join(path.posix.dirname(from), raw);
}

// A missing link disappears with its referring paragraph only if the archived
// paragraph actually named it, relative to the *original* record's location.
export function archivedReferencePaths(root, from, body) {
  return references(body).map((raw) => primaryReference(root, from, raw));
}

// Read the same actual message blocks as the originals collector, but retain
// assistant discussion and explicitly attributed Codex child delegation too.
function discussionOf(record, source, root, seen) {
  // Codex/pi sources have verified session ownership; Claude records can change cwd.
  if (record?.isSidechain || (!["codex", "pi"].includes(source.host) && !insideRoot(record, root))) return [];
  const messages = dedupeSessionMessages(sessionMessages(record, source).filter(({ kind, role }) =>
    ["user", "assistant"].includes(role) && (["human", "assistant", "unknown"].includes(kind) || (kind === "delegated" && source.sub))), seen);
  return messages.map(({ role, kind, text: body, time }) => {
    const speaker = kind === "unknown" ? "来源不明输入（不代表用户授权）"
      : source.sub ? (role === "user" ? "父助手委派" : "子代理助手")
        : role === "user" ? "用户" : "助手";
    return `${time ? `${time} ` : ""}${speaker}：${body.trim()}`;
  });
}

function discussionTail(file, fsOps, maxChars, source, root) {
  let items = [];
  for (const megabytes of [1, 4, 16]) {
    const size = fsOps.statSync(file).size;
    const start = Math.max(0, size - megabytes * 1024 * 1024);
    const bytes = Buffer.alloc(size - start);
    const fd = fsOps.openSync(file, "r");
    let count = 0;
    try {
      while (count < bytes.length) {
        const read = fsOps.readSync(fd, bytes, count, bytes.length - count, start + count);
        if (!read) break;
        count += read;
      }
    } finally { fsOps.closeSync(fd); }
    const lines = bytes.subarray(0, count).toString("utf8").split(/\r?\n/u);
    if (start) lines.shift();
    items = [];
    const seen = new Set();
    for (const line of lines) {
      try { items.push(...discussionOf(JSON.parse(line), source, root, seen)); } catch { /* Partial or non-message line. */ }
    }
    if (!start || items.reduce((total, item) => total + item.length, 0) >= maxChars) break;
  }
  return items.join("\n").slice(-maxChars);
}

/** Material inventory; record bodies are memoized by stat, never dated by it. */
export function collectProjectHistorySources(root, options = {}, memo = new Map()) {
  const fsOps = options.fsOps ?? fs;
  const realRoot = fsOps.realpathSync(root);
  const research = ".dove/research";
  // Same-size rewrites can share both timestamps. Only seed the cross-read
  // memo after the filesystem tick has passed, allowing whole-second clocks.
  const stableBefore = Date.now() - 1000;
  const sources = new Map();
  const missing = new Set();
  const directories = new Set();
  const probes = new Map();
  const inside = (target) => {
    const relative = path.relative(realRoot, target);
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  function probe(relative) {
    const target = path.resolve(realRoot, relative);
    if (probes.has(target)) return probes.get(target);
    let result = null;
    if (inside(target) && !excludedSource(path.relative(realRoot, target).split(path.sep).join("/"))) {
      let allowed;
      try {
        const resolved = target === realRoot ? realRoot : fsOps.realpathSync(target);
        const name = path.relative(realRoot, resolved).split(path.sep).join("/");
        // Do not let a link turn a handoff excerpt into an ordinary full source, or vice versa.
        const aliasesHandoff = name !== relative && (name === HANDOFF_PATH || relative === HANDOFF_PATH);
        allowed = inside(resolved) && !excludedSource(name) && !aliasesHandoff;
      } catch (error) { allowed = ["ENOENT", "ENOTDIR"].includes(error.code); }
      if (allowed) {
        let stat = null;
        try { stat = fsOps.statSync(target); } catch { /* Retain missing candidates for this inventory too. */ }
        result = { target, stat };
      }
    }
    probes.set(target, result);
    return result;
  }
  function directory(relative) {
    if (directories.has(relative)) return;
    directories.add(relative);
    const target = probe(relative)?.target;
    if (!target) return;
    try {
      for (const entry of fsOps.readdirSync(target, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))) {
        const child = path.posix.join(relative, entry.name);
        if (entry.isDirectory()) directory(child);
        else if (/\.md$/iu.test(entry.name)) add(child);
      }
    } catch { /* Optional research directory. */ }
  }
  function resolveReference(raw, from) {
    if (/^[a-z][a-z\d+.-]*:/iu.test(raw) || raw.includes("\0") || raw.includes("\\")) return;
    const first = primaryReference(realRoot, from, raw);
    const candidates = path.isAbsolute(raw) ? [first] : [first, path.posix.join(research, raw), raw];
    for (const candidate of [...new Set(candidates)]) {
      const relative = path.posix.normalize(candidate);
      const stat = probe(relative)?.stat;
      if (stat?.isFile() && /\.md$/iu.test(relative)) { add(relative); return; }
      if (stat?.isDirectory() && relative.startsWith(`${research}/`) && /(?:^|\/)(?:archive|archives|reflections)(?:\/|$)/iu.test(relative)) { directory(relative); return; }
    }
    if (/\.md$/iu.test(first) && probe(first)) missing.add(first);
  }
  function add(relative) {
    if (sources.has(relative)) return;
    const found = probe(relative);
    if (!found?.stat?.isFile()) return;
    try {
      const { target, stat } = found;
      const stamp = JSON.stringify([realRoot, stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);
      let entry = memo.get(relative);
      if (entry?.stamp !== stamp) {
        const original = fsOps.readFileSync(target, "utf8");
        const handoff = relative === HANDOFF_PATH;
        const body = handoff ? recentHandoffExcerpt(original) : original;
        // A collaborator's pointer is a lead, not permission to follow links.
        entry = { stamp, body, references: handoff ? [] : references(body), digest: hash(body), id: sourceId(relative), path: relative };
        if (Math.max(stat.mtimeMs, stat.ctimeMs) < stableBefore) memo.set(relative, entry);
        else memo.delete(relative);
      }
      if (relative === HANDOFF_PATH && !entry.body) return;
      sources.set(relative, entry);
      for (const raw of entry.references) resolveReference(raw, relative);
    } catch { /* An absent document is not a prerequisite for thinking. */ }
  }
  const globalPaths = ["IDENTITY.md", "EVAL.md", "FRAMEWORK.md", "PROJECT_MAP.md", "MENTOR_NOTES.md", "PRACTICE.md"].map((name) => `${research}/${name}`);
  globalPaths.push(HANDOFF_PATH);
  for (const name of globalPaths) add(name);
  add("PROJECT_MAP.md");
  try {
    const rounds = probe(`${research}/rounds`)?.target;
    for (const name of rounds ? fsOps.readdirSync(rounds).sort((a, b) => a.localeCompare(b, "en", { numeric: true })) : []) {
      if (parseRoundFileName(name)) add(`${research}/rounds/${name}`);
    }
  } catch { /* No rounds yet. */ }
  for (const name of ["reflections", "topics", "papers", "sources"]) directory(`${research}/${name}`);
  const rank = (name) => globalPaths.includes(name) ? globalPaths.indexOf(name) : name.startsWith(`${research}/rounds/`) ? globalPaths.length + 1 : globalPaths.length;
  const ordered = [...sources.values()].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path, "en", { numeric: true }) || a.path.localeCompare(b.path, "en"));
  if (options.includeTranscripts !== false) {
    const files = transcriptFiles(realRoot, options);
    // An explicit path is not proof of session ownership or of a Codex child's role.
    // Codex/pi must come from the verified inventory; Claude/dsh still need each cwd.
    if (options.transcript && !["codex", "pi"].includes(options.host) && !files.some((item) => item.file === options.transcript)) files.push({ file: options.transcript, host: options.host ?? "claude", sub: false });
    const seen = new Set();
    for (const item of files) {
      if (seen.has(item.file)) continue;
      seen.add(item.file);
      try {
        const stat = fsOps.statSync(item.file);
        const stamp = JSON.stringify([realRoot, stat.size, stat.mtimeMs, stat.ctimeMs, item.host, item.sub]);
        const key = `conversation:${item.file}`;
        let entry = memo.get(key);
        if (entry?.stamp !== stamp) {
          const dialogue = discussionTail(item.file, fsOps, options.transcriptChars ?? 24000, item, realRoot);
          const body = dialogue ? `会话文字节选（${item.host}${item.sub ? " 子代理，父助手委派不是用户原话" : ""}，不代表完整会话；助手讨论不是用户决定）：\n${dialogue}` : "";
          entry = { stamp, body, digest: hash(body), id: sourceId(key), path: key };
          memo.set(key, entry);
        }
        if (entry.body) ordered.push(entry);
      } catch { /* A session may have disappeared since enumeration. */ }
    }
  }
  const unresolved = [...missing].sort();
  return { ...sourceKeys(ordered, unresolved), sources: ordered, missing: unresolved };
}

/** Event history may be null when the materials do not establish an event sequence. */
export function parseProjectHistory(value) {
  if (!object(value) || !text(value.origin) || !Array.isArray(value.stages) || !Array.isArray(value.openQuestions)) return null;
  const stages = [];
  for (const stage of value.stages) {
    if (!object(stage) || !text(stage.title) || !text(stage.goal) || !text(stage.conclusion) || typeof stage.current !== "boolean" || !nullableText(stage.period) || !nullableText(stage.changeReason) || !Array.isArray(stage.methods)) return null;
    const methods = stage.methods.filter(object).filter((method) => text(method.name)).map(({ name, change, result, tradeoff, decision }) => ({
      name, change: text(change) ? change : null, result: text(result) ? result : null,
      tradeoff: text(tradeoff) ? tradeoff : null, decision: text(decision) ? decision : null
    }));
    stages.push({ title: stage.title, goal: stage.goal, period: stage.period ?? null, changeReason: stage.changeReason ?? null, methods, conclusion: stage.conclusion, current: stage.current });
  }
  return { origin: value.origin.trim(), stages, openQuestions: value.openQuestions.filter(text) };
}

function publicationOf(cache) {
  return object(cache) && cache.schema === SCHEMA && Number.isFinite(Date.parse(cache.checkedAt)) ? cache : null;
}

function contextFor(root, options) {
  const context = options.researchReadContext;
  return context && context.root === path.resolve(root) && (!options.fsOps || context.fsOps === options.fsOps) ? context : null;
}

/** A pinned absence is as meaningful as a pinned publication. Never lend either to a peer. */
export function readResearchPublication(root, options = {}) {
  const context = contextFor(root, options);
  if (context) return context.publication;
  if (!options.researchReadContext && Object.hasOwn(options, "publication")) return publicationOf(options.publication);
  return publicationOf(readDerivedCache(root, "project-history", options));
}

/** One project, one publication and at most one full record check, including failure. */
export function createResearchReadContext(root, options = {}, inventory) {
  root = path.resolve(root);
  const existing = contextFor(root, options);
  if (existing) return existing;
  const fsOps = options.fsOps ?? fs;
  const publication = readResearchPublication(root, options);
  let checked;
  return Object.freeze({
    root, fsOps, publication,
    progress(verify = options.verifyRecords) {
      if (!publication) return null;
      if (verify === false) return checked ?? publicationProgress(publication);
      return checked ??= checkedProgress(root, publication, options, inventory);
    }
  });
}

function currentRecords(root, options) {
  const fsOps = options.fsOps ?? fs;
  if (!recordMemos.has(fsOps)) recordMemos.set(fsOps, new Map());
  const projects = recordMemos.get(fsOps);
  const key = path.resolve(root);
  if (!projects.has(key)) projects.set(key, new Map());
  return collectProjectHistorySources(root, { ...options, includeTranscripts: false }, projects.get(key));
}

// null = not checked, not an assertion that the source material still matches.
function publicationProgress(cache, changed = null) {
  const sourceChanged = cache.sourceChanged || !text(cache.recordsKey) ? true : changed;
  const stale = cache.pending || cache.failed || cache.complete === false ? true : sourceChanged;
  return { stale, sourceChanged, complete: cache.complete !== false };
}

function checkedProgress(root, cache, options, inventory) {
  if (cache.sourceChanged || !text(cache.recordsKey)) return publicationProgress(cache);
  try { return publicationProgress(cache, cache.recordsKey !== (inventory ?? currentRecords(root, options)).recordsKey); }
  catch { return publicationProgress(cache, true); }
}

function researchProgress(root, cache, options) {
  if (!cache) return null;
  const context = contextFor(root, options);
  if (context) return context.progress(options.verifyRecords);
  return options.verifyRecords === false ? publicationProgress(cache) : checkedProgress(root, cache, options);
}

/** Read saved results and, unless explicitly skipped, compare records (never sessions). */
export function readResearchSynthesis(root, options = {}) {
  const cache = readResearchPublication(root, options);
  return text(cache?.synthesis) && Number.isFinite(Date.parse(cache.at))
    ? { text: cache.synthesis, at: cache.at, ...researchProgress(root, cache, options) } : null;
}

export function researchSynthesisContext(root, options = {}) {
  const synthesis = readResearchSynthesis(root, options);
  if (!synthesis) return "";
  const status = synthesis.stale ? "，待更新" : synthesis.sourceChanged === null ? "，本次未逐一核对来源" : "";
  return `研究论证（研究正文，Dreamer 于 ${synthesis.at} 按项目材料与会话节选写成，可修正${status}）：\n${synthesis.text}`;
}

/** Cache-only completion fact, independent of source freshness and session/host memory. */
export function readDailyDreamer(root, options = {}) {
  const now = new Date(nowOf(options)).getTime();
  const localDate = roundStateLocalDate(now);
  const cache = readResearchPublication(root, options);
  const time = typeof cache?.completedAt === "string" ? Date.parse(cache.completedAt) : NaN;
  // Native publication writes all three core results and their recordsKey together.
  // Legacy readable/default-complete synthesis, prepare and reminder times are not that fact.
  const completed = cache?.complete === true && text(cache.recordsKey) && text(cache.synthesis)
    && (cache.answer === null || object(cache.answer)) && Array.isArray(cache.experiences)
    && !cache.pending && !cache.failed && Number.isFinite(time) && time <= now
    && new Date(time).toISOString() === cache.completedAt;
  const completedAt = completed ? cache.completedAt : null;
  const completedLocalDate = completed ? roundStateLocalDate(time) : null;
  return { localDate, completedAt, completedLocalDate, due: completedLocalDate !== localDate };
}

/** A main-context state and responsibility pointer, not execution authority. */
export function dailyDreamerContext(root, options = {}) {
  if (!root) return "";
  const daily = readDailyDreamer(root, options);
  const saved = daily.completedAt ? `最近一次核心保存：${daily.completedAt}（本地日 ${daily.completedLocalDate}）` : "暂无可核实的核心保存记录";
  return `Dreamer ${saved}。分工见操作说明“分工／每日 Dreamer”。`;
}

function historyOf(cache, progress) {
  return text(cache?.synthesis) && Number.isFinite(Date.parse(cache.at))
    ? { at: cache.at, ...progress, synthesis: cache.synthesis, answer: parseProjectHistory(cache.answer) } : null;
}

function experiencesOf(cache, progress) {
  return Array.isArray(cache?.experiences) && Number.isFinite(Date.parse(cache.completedAt))
    ? { at: cache.completedAt, items: cache.experiences, ...progress } : null;
}

export function readProjectHistory(root, options = {}) {
  const cache = readResearchPublication(root, options);
  const history = historyOf(cache);
  return history ? { ...history, ...researchProgress(root, cache, options) } : null;
}

/** Only published experiences are shared; old draftExperiences never become formal. */
export function readProjectExperiences(root, options = {}) {
  const cache = readResearchPublication(root, options);
  return experiencesOf(cache, researchProgress(root, cache, options));
}

export function peerExperiences(root, options = {}) {
  const { publication, researchReadContext, ...peerOptions } = options;
  return readRegisteredProjects(options).filter((peer) => path.resolve(peer) !== path.resolve(root))
    .flatMap((peer) => {
      const published = readProjectExperiences(peer, peerOptions);
      return (published?.items ?? []).map((item) => ({ project: path.basename(peer), root: peer, at: published.at, stale: published.stale, sourceChanged: published.sourceChanged, ...item }));
    });
}

const SOURCE_ID = /^[sc][0-9a-f]{16}$/u;

export function parseExperiences(value, sources) {
  if (!Array.isArray(value)) throw new Error("experiences 必须是数组；没有可迁移认识时用 []");
  const parsed = [];
  for (const item of value) {
    if (!object(item) || !text(item.insight) || !text(item.conditions) || !Array.isArray(item.sources) || !item.sources.length
      || item.sources.some((id) => typeof id !== "string" || (!sources.has(id) && !SOURCE_ID.test(id)))) {
      throw new Error("经验缺少认识、适用条件或有效的本项目材料来源 ID");
    }
    const validIds = [...new Set(item.sources)].filter((id) => sources.has(id) && sources.get(id).path !== HANDOFF_PATH);
    if (!validIds.length) continue;
    parsed.push({
      insight: item.insight.trim(),
      conditions: item.conditions.trim(),
      sources: validIds.map((id) => ({ id, path: sources.get(id).path }))
    });
  }
  return parsed;
}

// A writer needs the exact content version of the publication it was given.
// Unlike a display reader it cannot treat a read/parse failure as an empty cache.
export function readResearchBatch(root, options = {}) {
  try {
    const cache = JSON.parse((options.fsOps ?? fs).readFileSync(derivedCacheFile(root, "project-history", options.env), "utf8"));
    return { baseVersion: hash(cache), publication: publicationOf(cache) };
  } catch (error) {
    if (error.code === "ENOENT") return { baseVersion: null, publication: null };
    throw error;
  }
}

export function researchResultVersion(root, options = {}) {
  return readResearchBatch(root, options).baseVersion;
}

export function projectHistoryMaterial(root, options = {}, batch = readResearchBatch(root, options)) {
  const inventory = collectProjectHistorySources(root, options);
  const { publication: cache, baseVersion } = batch;
  const progress = cache && checkedProgress(root, cache, options, inventory);
  return {
    ...inventory, baseVersion,
    previous: { ...historyOf(cache, progress), experiences: experiencesOf(cache, progress) }
  };
}

/** Validate one native result before any cache is replaced. */
export function prepareProjectHistory(root, value, inventory, options = {}) {
  if (!object(value) || !text(value.synthesis) || !Object.hasOwn(value, "history")) throw new Error("结果需要 synthesis、history、experiences；没有事件材料时 history 用 null");
  const answer = value.history === null ? null : parseProjectHistory(value.history);
  if (value.history !== null && !answer) throw new Error("history 格式不正确；没有事件材料时用 null");
  const experiences = parseExperiences(value.experiences, new Map(inventory.sources.map((source) => [source.id, source])));
  const at = new Date(nowOf(options)).toISOString();
  const recordsKey = inventory.recordsKey;
  if (!text(recordsKey) || (Object.hasOwn(value, "sourcesKey") && value.sourcesKey !== recordsKey)) throw new Error("sourcesKey 必须是本批准备清单的记录版本");
  return {
    schema: SCHEMA, key: inventory.key, recordsKey, checkedAt: at, at, completedAt: at,
    synthesis: value.synthesis.trim(), answer, experiences, complete: true, sourceChanged: false,
    views: { current: null, framework: null },
    sources: inventory.sources.map(({ id, path: name, digest }) => ({ id, path: name, digest }))
  };
}
