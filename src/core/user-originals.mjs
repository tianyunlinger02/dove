import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseRoundFileName } from "./round-files.mjs";
import { dedupeSessionMessages, sessionMessages } from "./session-messages.mjs";

// The user's own words, gathered from every Claude Code and Codex session of a
// project so a fresh mentor reads the long-term intent instead of relays,
// summaries or tool output. Derived on mentor calls and daily prewarming;
// research records stay untouched. Claude Code keeps a project's sessions in
// one directory named after its path; Codex keeps all sessions by date, each
// file opening with the working directory it ran in.
export const USER_ORIGINALS_PATH = ".dove/install/USER_ORIGINALS.md";
export const USER_ORIGINALS_INDEX_PATH = ".dove/install/user-originals-index.json";
// Activity from the same transcripts, in ten-minute buckets: subagent and
// mentor calls and context compactions, plus when each round's brief and result
// were first written. Several rounds can share a day, so days are too coarse.
export const ACTIVITY_INDEX_PATH = ".dove/install/activity-index.json";
export const ACTIVITY_BUCKET_MS = 600000;
const ACTIVITY_SCHEMA = 2;
const ACTIVITY_FIELDS = Object.freeze(["agents", "compactions", "mentor"]);

const SKIP = /^(?:<|# AGENTS\.md instructions|\[Image|\[Your previous response|\[Request interrupted|This session is being continued|Base directory for this skill|# dove\.|Another Claude session sent|Caveat:|Continue the conversation from where|Stop hook feedback|【Dove 引用用户)/u;
// Messages typed into the host on the user's behalf by a supervising session or a document.
const RELAY = /^(?:主会话 ?Claude|Claude[:：，,]|用户已同意|【用户已同意|告知[:：]|更正上一条|转达|用户 ?\d{4}-\d{2}-\d{2} ?决定|用户原话（|请先完整阅读)/u;
const LIMIT = 700;
const CHUNK = 8 << 20;
// Structure and provenance stay valid when a collection rule changes.
const INDEX_SCHEMA = 2;
// Rescan readable sources once to recover short originals skipped by earlier collectors.
const COLLECTION_REVISION = 1;
// Typed messages are small; larger lines are tool output or images and are skipped unread.
const MAX_LINE = 256 << 10;
// Each mentor call or daily prewarm gets this scan budget; the rest resumes next time.
export const USER_ORIGINALS_BUDGET_MS = 20000;

const encode = (value) => value.replace(/[^A-Za-z0-9]/gu, "-");
const homeOf = (options) => options.home ?? options.env?.HOME ?? os.homedir();
const CODEX_ROLLOUT = /^rollout-.*\.jsonl$/u;
const CODEX_DATE_PART = /^\d+$/u;
const CODEX_HEAD_BYTES = 4096;
const CODEX_LINE_BYTES = 1 << 20;

function sessionDirectory(root, options) {
  return path.join(homeOf(options), ".claude/projects", encode(root));
}

// pi keeps one folder per working directory under its agent dir:
// ~/.pi/agent/sessions/--home-user-project--/<time>_<id>.jsonl.
export function piSessionsDirectory(root, options = {}) {
  const env = options.env ?? process.env;
  const agentDir = env.PI_CODING_AGENT_DIR || path.join(homeOf(options), ".pi/agent");
  return path.join(agentDir, "sessions", `--${root.replace(/^[/\\]/u, "").replace(/[/\\:]/gu, "-")}--`);
}

export function codexSessionsRoot(options = {}) {
  const codexHome = (options.env ?? process.env).CODEX_HOME;
  return path.join(codexHome || path.join(homeOf(options), ".codex"), "sessions");
}

function codexRollouts(directory, fsOps, depth = 0, found = []) {
  let names = [];
  try {
    names = fsOps.readdirSync(directory);
  } catch {
    return found;
  }
  for (const name of names) {
    if (CODEX_ROLLOUT.test(name)) found.push(path.join(directory, name));
    else if (depth < 3 && CODEX_DATE_PART.test(name)) codexRollouts(path.join(directory, name), fsOps, depth + 1, found);
  }
  return found;
}

function readHead(file, fsOps, bytes) {
  let fd = null;
  try {
    fd = fsOps.openSync(file, "r");
    const buffer = Buffer.alloc(bytes);
    const count = fsOps.readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, count).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) fsOps.closeSync(fd);
  }
}

function stringField(text, name) {
  const match = text.match(new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*")`, "u"));
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

// The opening record of a Codex session: where it ran, and whether it is a
// subagent's thread (with its role) rather than the user's own conversation.
// The fields come before the long base instructions, so the first few KB do.
const codexMetaCache = new Map();
function codexMeta(file, fsOps) {
  if (codexMetaCache.has(file)) return codexMetaCache.get(file);
  let head = readHead(file, fsOps, CODEX_HEAD_BYTES);
  const cut = head.indexOf('"base_instructions"');
  if (cut >= 0) head = head.slice(0, cut);
  let meta = null;
  if (head.startsWith("{") && head.includes('"session_meta"')) {
    let cwd = stringField(head, "cwd");
    let line = null;
    if (cwd === null) {
      const text = readHead(file, fsOps, CODEX_LINE_BYTES);
      try {
        line = JSON.parse(text.slice(0, text.indexOf("\n") >>> 0)).payload ?? null;
      } catch {
        line = null;
      }
      cwd = typeof line?.cwd === "string" ? line.cwd : null;
    }
    if (cwd) {
      const role = line ? line.source?.subagent?.thread_spawn?.agent_role ?? null : stringField(head, "agent_role");
      meta = {
        cwd,
        id: String((line ? line.id : stringField(head, "id")) ?? ""),
        time: Date.parse((line ? line.timestamp : stringField(head, "timestamp")) ?? ""),
        sub: line ? Boolean(line.parent_thread_id || line.source?.subagent) : /"parent_thread_id":"|"subagent":/u.test(head),
        role
      };
    }
  }
  if (meta) codexMetaCache.set(file, meta);
  return meta;
}

// Only the complete encoded working path is a source; matching basenames are unrelated.
export function sessionDirectories(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = path.resolve(project);
  const directory = sessionDirectory(root, options);
  try {
    return fsOps.readdirSync(path.dirname(directory)).includes(encode(root)) ? [directory] : [];
  } catch {
    return [];
  }
}

/**
 * Every session transcript of the project: Claude Code sessions from its
 * project directory, Codex sessions whose working directory is inside it.
 * Each is { file, name, host, session, sub, role, time }; `sub` marks a Codex
 * subagent's own thread, whose opening "user" message is the parent's brief.
 */
export function transcriptFiles(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = path.resolve(project);
  const files = [];
  for (const directory of sessionDirectories(root, options)) {
    let names = [];
    try {
      names = fsOps.readdirSync(directory).filter((name) => name.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const name of names) files.push({ file: path.join(directory, name), name, host: "claude", session: name.slice(0, 8), sub: false, role: null, time: null });
  }
  for (const file of codexRollouts(codexSessionsRoot(options), fsOps)) {
    const meta = codexMeta(file, fsOps);
    if (!meta || !insideRoot(meta, root)) continue;
    files.push({ file, name: path.basename(file), host: "codex", cwd: meta.cwd, session: meta.id.slice(0, 8), sub: meta.sub, role: meta.role, time: meta.time });
  }
  // pi: sessions started in this directory; Dove's role children run without a session file.
  const piDirectory = piSessionsDirectory(root, options);
  let piNames = [];
  try {
    piNames = fsOps.readdirSync(piDirectory).filter((name) => name.endsWith(".jsonl"));
  } catch {
    piNames = [];
  }
  for (const name of piNames) files.push({ file: path.join(piDirectory, name), name, host: "pi", session: name.replace(/\.jsonl$/u, "").split("_").at(-1).slice(0, 8), sub: false, role: null, time: null });
  return files;
}

export function classifyUserText(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed || SKIP.test(trimmed)) return null;
  return RELAY.test(trimmed) ? "relay" : "own";
}

// Visit complete lines appended after `start` without holding the file in memory.
// Returns the offset after the last complete line visited.
function scanNewLines(file, start, fsOps, onLine, deadline) {
  const fd = fsOps.openSync(file, "r");
  let position = start;
  let consumed = start;
  let carry = [];
  let carried = 0;
  let skipping = false;
  try {
    const chunk = Buffer.alloc(CHUNK);
    while (Date.now() < deadline) {
      const count = fsOps.readSync(fd, chunk, 0, CHUNK, position);
      if (!count) break;
      const base = position;
      position += count;
      let from = 0;
      for (;;) {
        const newline = chunk.indexOf(10, from);
        if (newline === -1 || newline >= count) {
          if (!skipping) {
            carry.push(Buffer.from(chunk.subarray(from, count)));
            carried += count - from;
            if (carried > MAX_LINE) { carry = []; carried = 0; skipping = true; }
          }
          break;
        }
        if (!skipping && carried + newline - from <= MAX_LINE) {
          const line = carried ? Buffer.concat([...carry, chunk.subarray(from, newline)]) : chunk.subarray(from, newline);
          onLine(line.toString("utf8"));
        }
        carry = [];
        carried = 0;
        skipping = false;
        from = newline + 1;
        consumed = base + from;
      }
    }
  } finally {
    fsOps.closeSync(fd);
  }
  return consumed;
}

export function insideRoot(record, root) {
  if (typeof record?.cwd !== "string" || !path.isAbsolute(record.cwd)) return false;
  const relative = path.relative(root, record.cwd);
  return !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
}


function bump(found, bucket, field, amount = 1) {
  if (!amount) return;
  const counts = found.buckets[bucket] ?? (found.buckets[bucket] = {});
  counts[field] = (counts[field] ?? 0) + amount;
}

function markRoundWrite(found, root, cwd, target, time) {
  if (typeof target !== "string") return;
  const file = path.resolve(cwd, target);
  if (path.dirname(file) !== path.join(root, ".dove/research/rounds")) return;
  const round = parseRoundFileName(path.basename(file));
  if (!round) return;
  const key = `${round.kind}:${round.key}`;
  if (!(found.marks[key] <= time)) found.marks[key] = time;
}

function collectActivity(line, root, found) {
  const compaction = line.includes('"compact_boundary"');
  const assistant = line.includes('"type":"assistant"');
  if (!compaction && !assistant) return;
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return;
  }
  if (record?.isSidechain || !insideRoot(record, root)) return;
  const time = Date.parse(record.timestamp);
  if (!Number.isFinite(time)) return;
  const bucket = String(Math.floor(time / ACTIVITY_BUCKET_MS));
  if (record.type === "system" && record.subtype === "compact_boundary") {
    bump(found, bucket, "compactions");
    return;
  }
  if (record.type !== "assistant" || !Array.isArray(record.message?.content)) return;
  for (const block of record.message.content) {
    if (block?.type !== "tool_use") continue;
    const input = block.input ?? {};
    if (block.name === "Agent" || block.name === "Task") {
      bump(found, bucket, "agents");
      if (input.subagent_type === "dove-mentor") bump(found, bucket, "mentor");
    } else if (block.name === "Write") {
      markRoundWrite(found, root, record.cwd, input.file_path, time);
    }
  }
}

const PATCHED_FILE = /\*\*\* (?:Add|Update) File: ([^\n\\"]+)/gu;

// Codex: compactions, and round files written through apply_patch. Subagent
// threads are counted once each from their opening record (see refreshActivity).
function collectCodexActivity(line, root, found, cwd) {
  const compaction = line.includes('"type":"compacted"');
  const patch = line.includes("*** Add File:") || line.includes("*** Update File:");
  if (!compaction && !patch) return;
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return;
  }
  const time = Date.parse(record?.timestamp);
  if (!Number.isFinite(time)) return;
  const bucket = String(Math.floor(time / ACTIVITY_BUCKET_MS));
  if (record.type === "compacted") {
    bump(found, bucket, "compactions");
    return;
  }
  if (record.type !== "response_item") return;
  const input = String(record.payload?.input ?? record.payload?.arguments ?? "");
  for (const match of input.matchAll(PATCHED_FILE)) markRoundWrite(found, root, cwd, match[1].trim(), time);
}

function mergeBuckets(target, source) {
  for (const [bucket, counts] of Object.entries(source ?? {})) {
    for (const field of ACTIVITY_FIELDS) {
      if (!counts[field]) continue;
      const into = target[bucket] ?? (target[bucket] = {});
      into[field] = (into[field] ?? 0) + counts[field];
    }
  }
  return target;
}

function mergeMarks(target, source) {
  for (const [key, time] of Object.entries(source ?? {})) if (!(target[key] <= time)) target[key] = time;
  return target;
}

function collect(line, source, root, found, seen) {
  if (!line.includes('"user"') && !line.includes('"queued_command"')) return;
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return;
  }
  // Encoded paths can collide, and a session can change cwd between messages.
  // A Codex session's directory is checked once, from its opening record.
  if (source.host === "codex" ? source.sub : source.host !== "pi" && !insideRoot(record, root)) return;
  const session = source.session;
  const messages = dedupeSessionMessages(sessionMessages(record, source).filter((message) => message.kind === "human"), seen);
  for (const { text: raw, time } of messages) {
    // Words typed after a slash command arrive wrapped in command tags.
    const args = /^\s*<command-(?:message|name)>/u.test(raw) ? raw.match(/<command-args>([\s\S]*?)<\/command-args>/u)?.[1] : undefined;
    const text = args ?? raw;
    const kind = classifyUserText(text);
    if (!kind) continue;
    const characters = Array.from(text.replace(/\s+/gu, " ").trim());
    found.entries.push({ time: time.slice(0, 16), session, kind, text: characters.length > LIMIT ? `${characters.slice(0, LIMIT).join("")}…` : characters.join("") });
  }
}

function collectionState(item) {
  return {
    offset: item.offset,
    entries: item.entries,
    ...(item.seen ? { seen: item.seen } : {}),
    ...(item.revision === undefined ? {} : { revision: item.revision })
  };
}

function readIndex(file, root, fsOps) {
  try {
    const index = JSON.parse(fsOps.readFileSync(file, "utf8"));
    if (index?.schema !== INDEX_SCHEMA || index.root !== root || !index.files || typeof index.files !== "object") return { files: {} };
    return { files: Object.fromEntries(Object.entries(index.files).map(([name, item]) => [name, {
      ...collectionState(item),
      ...(item.rescan ? { rescan: collectionState(item.rescan) } : {})
    }])) };
  } catch {
    return { files: {} };
  }
}

function writeAtomic(file, content, fsOps) {
  fsOps.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fsOps.writeFileSync(temporary, content);
  fsOps.renameSync(temporary, file);
}

function render(directories, entries, pending) {
  const own = entries.filter((entry) => entry.kind === "own").length;
  const lines = [
    "# 用户本人原话汇总",
    "",
    "Dove 在生成导师调用材料时整理，常驻面板每天预热；整理本项目全部 Claude Code、Codex 和 pi 会话。已排除子任务对话、工具返回、上下文压缩摘要、技能说明、后台通知和系统注入；由监督会话或文档代为输入的内容标为“转述”，不当作用户原话。",
    "",
    `会话目录：${directories.map((directory) => `\`${directory}\``).join("、") || "未找到"}`,
    `本人 ${own} 条，转述 ${entries.length - own} 条。按时间排列。`,
    ...(pending ? [`会话记录较大，还有约 ${Math.ceil(pending / (1 << 20))} MB 未整理，下次生成导师调用材料或每日预热时继续；目前的汇总可能缺少部分时段。`] : []),
    ""
  ];
  for (const entry of entries) lines.push(`- ${entry.time.replace("T", " ")} · ${entry.kind === "own" ? "本人" : "转述"} · ${entry.text}`);
  return `${lines.join("\n")}\n`;
}

function readActivityIndex(file, root, fsOps) {
  try {
    const index = JSON.parse(fsOps.readFileSync(file, "utf8"));
    if (index?.schema !== ACTIVITY_SCHEMA || index.root !== root || !index.files || typeof index.files !== "object") return { files: {} };
    // Read only live counters without invalidating historical offsets or first-write times.
    return { files: Object.fromEntries(Object.entries(index.files).map(([name, item]) => [name, {
      offset: item.offset,
      buckets: mergeBuckets({}, item.buckets),
      marks: item.marks ?? {},
      ...(item.spawned ? { spawned: true } : {})
    }])) };
  } catch {
    return { files: {} };
  }
}

function transcriptsOf(project, options, fsOps) {
  const transcripts = [];
  for (const source of transcriptFiles(project, { ...options, fsOps })) {
    try {
      const stat = fsOps.statSync(source.file);
      transcripts.push({ ...source, size: stat.size, mtime: stat.mtimeMs ?? 0 });
    } catch {
      // Unreadable now; anything counted from it earlier is kept.
    }
  }
  // Newest sessions first, so recent weeks are complete within the time budget.
  return transcripts.sort((left, right) => right.mtime - left.mtime);
}

/** Count activity in ten-minute buckets, resuming where the last scan stopped. */
export function refreshActivity(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = path.resolve(project);
  const indexFile = path.join(root, ACTIVITY_INDEX_PATH);
  const previous = readActivityIndex(indexFile, root, fsOps);
  const deadline = Date.now() + (options.budgetMs ?? USER_ORIGINALS_BUDGET_MS);
  const files = {};
  let pending = 0;
  for (const source of transcriptsOf(root, options, fsOps)) {
    const { file, size } = source;
    const known = previous.files[file];
    const resume = known && known.offset <= size ? known : { offset: 0, buckets: {}, marks: {} };
    // A Codex subagent thread counts as one call (a mentor call by its role) when first seen.
    if (source.host === "codex" && source.sub && !resume.spawned && Number.isFinite(source.time)) {
      const bucket = String(Math.floor(source.time / ACTIVITY_BUCKET_MS));
      const counted = { buckets: {} };
      bump(counted, bucket, "agents");
      if (source.role === "dove-mentor") bump(counted, bucket, "mentor");
      resume.buckets = mergeBuckets({ ...resume.buckets }, counted.buckets);
      resume.spawned = true;
    }
    if (resume.offset === size || Date.now() >= deadline) {
      files[file] = resume;
      if (resume.offset < size) pending += size - resume.offset;
      continue;
    }
    const found = { buckets: {}, marks: {} };
    // pi sessions add their user words above; activity counts come from Claude Code and Codex.
    const visit = source.host === "codex" ? (line) => collectCodexActivity(line, root, found, source.cwd) : source.host === "pi" ? () => {} : (line) => collectActivity(line, root, found);
    const offset = scanNewLines(file, resume.offset, fsOps, visit, deadline);
    files[file] = { offset, buckets: mergeBuckets(resume.buckets, found.buckets), marks: mergeMarks({ ...resume.marks }, found.marks), ...(resume.spawned ? { spawned: true } : {}) };
    if (offset < size) pending += size - offset;
  }
  for (const [file, item] of Object.entries(previous.files)) if (!(file in files)) files[file] = item;
  writeAtomic(indexFile, `${JSON.stringify({ schema: ACTIVITY_SCHEMA, root, files })}\n`, fsOps);
  return { pendingBytes: pending };
}

/**
 * Subagent/mentor calls and compactions per ten-minute bucket (keys are epoch
 * time / ACTIVITY_BUCKET_MS) and first-write times of round files ("brief:15",
 * "result:14:stage4a"), gathered so far, without scanning.
 * With `pending: true`, also stats the transcripts to report bytes not yet counted.
 */
export function readActivity(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = path.resolve(project);
  const index = readActivityIndex(path.join(root, ACTIVITY_INDEX_PATH), root, fsOps);
  const buckets = {};
  const marks = {};
  for (const item of Object.values(index.files)) {
    mergeBuckets(buckets, item.buckets);
    mergeMarks(marks, item.marks);
  }
  const result = { buckets, marks, scanned: Object.keys(index.files).length > 0 };
  if (options.pending) {
    result.pendingBytes = transcriptsOf(root, options, fsOps)
      .reduce((sum, { file, size }) => sum + Math.max(0, size - (index.files[file]?.offset ?? 0)), 0);
  }
  return result;
}

export function refreshUserOriginals(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = path.resolve(project);
  const sourceDirectory = sessionDirectory(root, options);
  const codexRoot = codexSessionsRoot(options);
  const indexFile = path.join(root, USER_ORIGINALS_INDEX_PATH);
  const previous = readIndex(indexFile, root, fsOps);
  const files = {};
  const deadline = Date.now() + (options.budgetMs ?? USER_ORIGINALS_BUDGET_MS);
  let pending = 0;
  const transcripts = transcriptsOf(root, options, fsOps);
  const directories = [
    ...sessionDirectories(root, options),
    ...(transcripts.some((source) => source.host === "codex") ? [codexRoot] : []),
    ...(transcripts.some((source) => source.host === "pi") ? [piSessionsDirectory(root, options)] : [])
  ];
  for (const source of transcripts) {
    const { file, size } = source;
    const known = previous.files[file];
    const resume = [known, known?.rescan].find((item) => item?.revision === COLLECTION_REVISION && item.offset <= size) ?? { revision: COLLECTION_REVISION, offset: 0, entries: [] };
    if (Date.now() >= deadline) {
      files[file] = known ?? resume;
      pending += size - resume.offset;
      continue;
    }
    if (resume.offset === size) {
      files[file] = resume;
      continue;
    }
    const found = { entries: [] };
    const seen = new Set(resume.seen ?? []);
    const offset = scanNewLines(file, resume.offset, fsOps, (line) => collect(line, source, root, found, seen), deadline);
    const collected = { revision: COLLECTION_REVISION, offset, entries: [...resume.entries, ...found.entries], ...(seen.size ? { seen: [...seen] } : {}) };
    // Keep verified originals visible until the replacement scan is complete,
    // including when its source disappears between refreshes. Never merge by text.
    files[file] = known && resume !== known && offset < size ? { ...known, rescan: collected } : collected;
    if (offset < size) pending += size - offset;
  }
  // Deleted sessions keep only words verified under this schema, root and source directory.
  for (const [file, item] of Object.entries(previous.files)) {
    if ((path.dirname(file) === sourceDirectory || path.dirname(file) === piSessionsDirectory(root, options) || file.startsWith(`${codexRoot}${path.sep}`)) && !(file in files)) files[file] = item;
  }
  const entries = Object.values(files).flatMap((item) => item.entries).sort((left, right) => left.time.localeCompare(right.time));
  writeAtomic(indexFile, `${JSON.stringify({ schema: INDEX_SCHEMA, root, files })}\n`, fsOps);
  writeAtomic(path.join(root, USER_ORIGINALS_PATH), render(directories, entries, pending), fsOps);
  let activity = { pendingBytes: null };
  try {
    activity = refreshActivity(root, { ...options, budgetMs: Math.max(0, deadline - Date.now()) });
  } catch {
    // Activity counts are a side view; the originals summary stands on its own.
  }
  return { path: USER_ORIGINALS_PATH, directories, own: entries.filter((entry) => entry.kind === "own").length, relay: entries.filter((entry) => entry.kind === "relay").length, pendingBytes: pending, activityPendingBytes: activity.pendingBytes };
}
