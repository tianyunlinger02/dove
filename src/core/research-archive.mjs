import { randomUUID } from "node:crypto";

import { HANDOFF_ENTRY, HANDOFF_PATH } from "./handoff.mjs";
import { latestLongTermIntent } from "./mentor-intent.mjs";
import { PRACTICE_PATH, parsePractice } from "./practice.mjs";
import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { roundStateLocalDate } from "./round-state.mjs";
import { semanticDigest, sha256 } from "./semantic-digest.mjs";

export const MENTOR_NOTES_PATH = ".dove/research/MENTOR_NOTES.md";
export const ARCHIVE_DIR_PATH = ".dove/research/archive";
export const MENTOR_NOTES_KEEP_BYTES = 64 * 1024;
export const MENTOR_NOTES_MIN_ARCHIVE_BYTES = 4 * 1024;
export const PRACTICE_TRIGGER_BYTES = 48 * 1024;
export const PRACTICE_KEEP_REVIEW_ENTRIES = 20;
export const HANDOFF_KEEP_ENTRIES = 20;

const nowOf = (options) => typeof options.now === "function" ? options.now() : options.now ?? Date.now();
const trimLeadingBlanks = (lines) => {
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i += 1;
  return lines.slice(i);
};
const trimTrailingBlanks = (lines) => {
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  return lines.slice(0, end);
};
const trimBlankEdges = (lines) => trimTrailingBlanks(trimLeadingBlanks(lines));

function dateIn(text) {
  const date = String(text).match(/\b\d{4}-\d{2}-\d{2}\b/u)?.[0];
  const time = date ? Date.parse(`${date}T00:00:00Z`) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : null;
}

/**
 * Split MENTOR_NOTES.md when it exceeds `keepBytes`: preserve an optional top `#`
 * heading, the latest `长期意图` section verbatim, and the last ~`keepBytes` split
 * cleanly on a heading boundary. Move earlier judgment sections to `archivedText`.
 */
export function splitMentorNotes(text = "", keepBytes = MENTOR_NOTES_KEEP_BYTES) {
  const normalized = String(text).replace(/\r\n/gu, "\n");
  const totalBytes = Buffer.byteLength(normalized, "utf8");
  if (totalBytes <= keepBytes) return null;

  const lines = normalized.split("\n");
  const byteOffsets = [];
  let offset = 0;
  for (const line of lines) {
    byteOffsets.push(offset);
    offset += Buffer.byteLength(line, "utf8") + 1;
  }

  const headings = [];
  const parents = [];
  let fence = null;
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/u)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const match = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/u);
    if (!match) {
      const explicitDate = line.match(/^\s*(?:[-*]\s*)?(?:\*\*)?日期(?:\*\*)?\s*[:：]\s*(\d{4}-\d{2}-\d{2})\s*$/u)?.[1];
      if (parents.length && explicitDate) parents.at(-1).bodyDate ??= dateIn(explicitDate);
      continue;
    }
    const level = match[1].length;
    while (parents.length && parents.at(-1).level >= level) parents.pop();
    const ancestorWithDate = [...parents].reverse().find((parent) => parent.date);
    const heading = {
      index,
      level,
      title: match[2],
      byteOffset: byteOffsets[index],
      date: dateIn(match[2]),
      inheritedDate: ancestorWithDate?.date ?? null,
      ancestorLine: ancestorWithDate?.index ?? null
    };
    headings.push(heading);
    parents.push(heading);
  }
  if (headings.length < 2) return null;

  const headerEnd = headings[0].index === 0 && headings[0].level === 1
    ? (headings[1].byteOffset <= 1024 ? headings[1].index : 1)
    : 0;

  let latestIntent = null;
  for (const [pos, heading] of headings.entries()) {
    if (!/^长期意图(?:\s|[（(:：—–-]|$)/u.test(heading.title)) continue;
    const end = headings.slice(pos + 1).find((next) => next.level <= heading.level)?.index ?? lines.length;
    const effectiveDate = heading.date ?? heading.bodyDate ?? heading.inheritedDate;
    const candidate = {
      start: heading.index,
      end,
      date: effectiveDate,
      ownDate: Boolean(heading.date || heading.bodyDate),
      ancestorLine: heading.ancestorLine
    };
    if (!latestIntent || (candidate.date && (!latestIntent.date || candidate.date >= latestIntent.date)) || (!candidate.date && !latestIntent.date)) {
      latestIntent = candidate;
    }
  }

  const targetByte = totalBytes - keepBytes;
  let candidates = headings.filter((h) => h.index > headerEnd && h.level <= 2);
  if (!candidates.length) candidates = headings.filter((h) => h.index > headerEnd && h.level <= 3);
  if (!candidates.length) return null;

  const chosen = candidates.find((h) => h.byteOffset >= targetByte) ?? candidates.at(-1);
  let tailStart = chosen.index;
  if (tailStart <= headerEnd) return null;

  const headerLines = trimTrailingBlanks(lines.slice(0, headerEnd));
  let keptBody;
  let archivedBody;

  if (!latestIntent || latestIntent.start >= tailStart) {
    keptBody = lines.slice(tailStart);
    archivedBody = lines.slice(headerEnd, tailStart);
  } else if (latestIntent.end <= tailStart) {
    const intentLines = !latestIntent.ownDate && latestIntent.ancestorLine !== null && latestIntent.ancestorLine >= headerEnd && latestIntent.ancestorLine < latestIntent.start
      ? [lines[latestIntent.ancestorLine], ...lines.slice(latestIntent.start, latestIntent.end)]
      : lines.slice(latestIntent.start, latestIntent.end);
    keptBody = [...trimBlankEdges(intentLines), "", ...trimLeadingBlanks(lines.slice(tailStart))];
    archivedBody = [...lines.slice(headerEnd, latestIntent.start), ...lines.slice(latestIntent.end, tailStart)];
  } else {
    tailStart = latestIntent.start;
    if (tailStart <= headerEnd) return null;
    keptBody = lines.slice(tailStart);
    archivedBody = lines.slice(headerEnd, tailStart);
  }

  const archivedTrimmed = trimBlankEdges(archivedBody);
  if (!archivedTrimmed.length) return null;
  const archivedText = `${archivedTrimmed.join("\n")}\n`;
  if (Buffer.byteLength(archivedText, "utf8") < MENTOR_NOTES_MIN_ARCHIVE_BYTES) return null;

  const keptParts = [...(headerLines.length ? [...headerLines, ""] : []), ...trimBlankEdges(keptBody)];
  const keptText = `${keptParts.join("\n")}\n`;
  if (Buffer.byteLength(keptText, "utf8") >= totalBytes) return null;

  if (JSON.stringify(latestLongTermIntent(keptText)) !== JSON.stringify(latestLongTermIntent(normalized))) {
    return null;
  }
  return { keptText, archivedText };
}

function classifyPracticeBullet(line) {
  const match = line.match(/^\s*[-*]\s*(\d{4}-\d{2}-\d{2})\s*[·•|]\s*(.+?)\s*$/u);
  if (!match) return null;
  const fields = match[2].split(/\s*[·•]\s*/u);
  fields.shift();
  const hasQuote = fields.some((item) => /^原话(?:\s*[（(][^）)\r\n]*[）)])?\s*[:：]/u.test(item));
  return { date: match[1], isUser: hasQuote };
}

/**
 * Split PRACTICE.md when it exceeds `triggerBytes` and has more than `keepOthers`
 * non-user (review / reflection) entries: retain 100% of user `原话` entries and
 * the newest `keepOthers` non-user entries, moving older non-user entries to archive.
 */
export function splitPractice(text = "", { triggerBytes = PRACTICE_TRIGGER_BYTES, keepOthers = PRACTICE_KEEP_REVIEW_ENTRIES } = {}) {
  const normalized = String(text).replace(/\r\n/gu, "\n");
  const totalBytes = Buffer.byteLength(normalized, "utf8");
  if (totalBytes <= triggerBytes) return null;

  const lines = normalized.split("\n");
  const blocks = [];
  let order = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const bullet = classifyPracticeBullet(line);
    if (bullet) {
      const group = [line];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim() || /^\s*#{1,6}\s/u.test(next) || classifyPracticeBullet(next)) break;
        group.push(next);
        i += 1;
      }
      blocks.push({ kind: "bullet", date: bullet.date, isUser: bullet.isUser, order: order++, lines: group, keep: bullet.isUser });
    } else {
      blocks.push({ kind: "other", lines: [line], keep: true });
    }
  }

  const nonUser = blocks.filter((b) => b.kind === "bullet" && !b.isUser);
  if (nonUser.length <= keepOthers) return null;

  const ranked = [...nonUser].sort((left, right) => right.date.localeCompare(left.date) || right.order - left.order);
  const keepSet = new Set(ranked.slice(0, keepOthers));
  for (const block of nonUser) block.keep = keepSet.has(block);

  const archivedBlocks = blocks.filter((b) => b.kind === "bullet" && !b.keep);
  if (!archivedBlocks.length) return null;

  const rawKeptLines = [];
  for (const block of blocks) {
    if (!block.keep) continue;
    for (const line of block.lines) {
      if (!line.trim() && (!rawKeptLines.length || !rawKeptLines.at(-1).trim())) continue;
      rawKeptLines.push(line);
    }
  }
  const keptLines = trimBlankEdges(rawKeptLines);
  const keptText = `${keptLines.join("\n")}\n`;
  const archivedText = `${archivedBlocks.flatMap((b) => b.lines).join("\n")}\n`;
  if (Buffer.byteLength(keptText, "utf8") >= totalBytes) return null;

  const beforeUsers = parsePractice(normalized).filter((e) => e.source === "user");
  const afterUsers = parsePractice(keptText).filter((e) => e.source === "user");
  if (JSON.stringify(afterUsers) !== JSON.stringify(beforeUsers)) return null;

  return { keptText, archivedText };
}

/**
 * Split HANDOFF.md when it exceeds `keepEntries` dated lines: preserve preamble
 * lines and the latest `keepEntries` entries, moving older entries to archive.
 */
export function splitHandoff(text = "", keepEntries = HANDOFF_KEEP_ENTRIES) {
  const normalized = String(text).replace(/\r\n/gu, "\n");
  const lines = normalized.split("\n");
  const entryIndices = [];
  for (const [index, line] of lines.entries()) {
    if (HANDOFF_ENTRY.test(line)) entryIndices.push(index);
  }
  if (entryIndices.length <= keepEntries) return null;

  const firstEntry = entryIndices[0];
  const cutEntry = entryIndices[entryIndices.length - keepEntries];
  const preamble = trimTrailingBlanks(lines.slice(0, firstEntry));
  const archivedLines = trimBlankEdges(lines.slice(firstEntry, cutEntry));
  const keptEntries = trimBlankEdges(lines.slice(cutEntry));
  if (!archivedLines.length || !keptEntries.length) return null;

  const keptParts = [...(preamble.length ? [...preamble, ""] : []), ...keptEntries];
  const keptText = `${keptParts.join("\n")}\n`;
  const archivedText = `${archivedLines.join("\n")}\n`;
  if (Buffer.byteLength(keptText, "utf8") >= Buffer.byteLength(normalized, "utf8")) return null;
  return { keptText, archivedText };
}

function writeUniqueArchiveFile(files, stem, day, content, mode) {
  files.mkdir(ARCHIVE_DIR_PATH, { recursive: true });
  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const suffix = attempt === 1 ? "" : `-${attempt}`;
    const target = `${ARCHIVE_DIR_PATH}/${stem}-${day}${suffix}.md`;
    try {
      files.writeNewFile(target, content, { mode });
      return target;
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
  }
  throw new Error(`无法创建唯一归档文件：${stem}-${day}`);
}

function archiveFileWithCas(root, relativePath, stem, minSizeBytes, splitFn, options) {
  const files = openRootedFilesystem(root, options);
  const stat = files.tryLstat(relativePath);
  if (!stat?.isFile() || stat.size <= minSizeBytes) return null;
  const originalBytes = files.readFile(relativePath);
  let originalText;
  try {
    originalText = new TextDecoder("utf-8", { fatal: true }).decode(originalBytes);
  } catch {
    return null;
  }
  if (originalText.includes("\0")) return null;

  const split = splitFn(originalText);
  if (!split) return null;

  const originalDigest = sha256(originalBytes);
  if (sha256(files.readFile(relativePath)) !== originalDigest) return null;

  const day = roundStateLocalDate(nowOf(options));
  const mode = (stat.mode & 0o777) || 0o644;
  const archivePath = writeUniqueArchiveFile(files, stem, day, split.archivedText, mode);
  const temporary = `${relativePath}.${randomUUID()}.tmp`;
  let replaced = false;
  try {
    files.writeNewFile(temporary, split.keptText, { mode });
    if (files.readFile(archivePath).toString("utf8") !== split.archivedText || sha256(files.readFile(relativePath)) !== originalDigest) return null;
    const latest = files.inspectRegularFile(relativePath);
    if (latest.ino !== stat.ino || latest.size !== stat.size || latest.ctimeMs !== stat.ctimeMs || latest.mode !== stat.mode) return null;
    files.rename(temporary, relativePath);
    replaced = true;
    // Bind the receipt to what this split produced, not a later reread that
    // may already contain another writer's work. Use the inventory's text hash.
    return {
      path: relativePath, archivePath,
      beforeDigest: semanticDigest(originalBytes.toString("utf8")),
      afterDigest: semanticDigest(split.keptText),
      archiveDigest: semanticDigest(split.archivedText),
      beforeBytes: originalBytes.length,
      afterBytes: Buffer.byteLength(split.keptText, "utf8")
    };
  } finally {
    if (!replaced) {
      try { files.unlink(temporary, { force: true }); } catch { /* best-effort cleanup */ }
      try {
        if (files.readFile(archivePath).toString("utf8") === split.archivedText) files.unlink(archivePath);
      } catch { /* never remove an archive another writer changed */ }
    }
  }
}

/**
 * Safely archive oversized cumulative research logs (MENTOR_NOTES, PRACTICE, HANDOFF)
 * outside context hooks (during `dove dream --save` and project update/sync).
 */
export function archiveOversizedResearchRecords(root, options = {}) {
  const results = [];
  for (const [relativePath, stem, minBytes, splitFn] of [
    [MENTOR_NOTES_PATH, "MENTOR_NOTES", MENTOR_NOTES_KEEP_BYTES, splitMentorNotes],
    [PRACTICE_PATH, "PRACTICE", PRACTICE_TRIGGER_BYTES, splitPractice],
    [HANDOFF_PATH, "HANDOFF", 1024, splitHandoff]
  ]) {
    try {
      const outcome = archiveFileWithCas(root, relativePath, stem, minBytes, splitFn, options);
      if (outcome) results.push(outcome);
    } catch {
      // Archiving is non-fatal maintenance; preserve existing records untouched on unexpected I/O failure.
    }
  }
  return results;
}
