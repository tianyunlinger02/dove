import fs from "node:fs";

import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { readRecord } from "./util.mjs";

// Only the numeric prefix loses padding. The entire description, including
// case and its internal separators, identifies a stage. A plain round is not
// the default result for its named stages. Keep its existing activity key.
export function parseRoundFileName(name) {
  if (typeof name !== "string" || name.includes("..")) return null;
  const match = name.match(/^(\d+)[-_](?:([\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*)[-_])?([a-zA-Z]+)\.[mM][dD]$/u);
  if (!match) return null;
  const [, label, slug = "", suffix] = match;
  const number = Number(label);
  const kind = suffix.toLowerCase();
  if (!Number.isSafeInteger(number) || (kind !== "brief" && kind !== "result")) return null;
  return { name, number, label, slug, kind, key: slug ? `${number}:${slug}` : String(number) };
}

// Take the leading local record, never a link's display text or a later
// citation in the note. Preserve the actual spelling, minus Markdown/anchor.
export function currentRecordOf(value) {
  const text = String(value ?? "").trim();
  const target = text.startsWith("[") ? text.match(/^\[[^\]]*\]\(([^\s)]+)\)/u)?.[1]
    : text.startsWith("`") ? text.match(/^`([^`]+)`/u)?.[1]
    : text.match(/^[^\s`\[\]()（）“”，。；;、,]+/u)?.[0];
  const file = target?.split("#")[0];
  if (!file || !/^(?:\.\/)?(?:\.dove\/research\/)?(?:[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_.-]*\/)*[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_.-]*\.md$/iu.test(file) || file.includes("..")) return null;
  return file;
}

export function parseRoundReference(reference) {
  const file = currentRecordOf(reference);
  return file ? parseRoundFileName(file.replace(/^(?:\.\/)?(?:(?:\.dove\/research\/)?rounds\/)?/u, "")) : null;
}

// Method design may cite a previous result before naming the brief. Consume
// links as units so that a path in a label or a remote URL is not a pointer.
export function methodRecordOf(reference) {
  const tokens = String(reference ?? "").match(/\[[^\]]*\]\([^)]*\)|`[^`]+`|[^\s，。；;、,（）()]+/gu) ?? [];
  const briefs = tokens.map(parseRoundReference).filter((file) => file?.kind === "brief");
  const names = new Set(briefs.map((file) => file.name));
  return names.size === 1 ? `rounds/${briefs[0].name}` : null;
}

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/** Newest number first. Ordering within a number is for display, not time. */
export function groupRoundNumbers(rounds) {
  const groups = new Map();
  for (const round of rounds) {
    if (!groups.has(round.number)) groups.set(round.number, []);
    groups.get(round.number).push(round);
  }
  return [...groups.keys()].sort((a, b) => b - a).map((number) => groups.get(number).sort((a, b) =>
    compare(a.slug, b.slug) || compare(a.kind, b.kind) || compare(a.name, b.name)));
}

export function selectRoundWindow(pairs, limit) {
  return groupRoundNumbers(pairs).slice(0, Math.max(0, limit)).flat();
}

/** Never choose among aliases by directory order. An explicit path can
 * disambiguate its own record only, not an ambiguous opposite half. */
export function pairRoundFiles(names, preferred = null) {
  const stages = new Map();
  for (const name of names) {
    const file = parseRoundFileName(name);
    if (!file) continue;
    const { number, slug, key, kind } = file;
    if (!stages.has(key)) stages.set(key, { number, slug, key, brief: [], result: [] });
    stages.get(key)[kind].push(file);
  }
  const pairs = [];
  for (const { number, slug, key, brief, result } of stages.values()) {
    const pair = { number, slug, key };
    for (const files of [brief, result]) {
      if (!files.length) continue;
      const { kind } = files[0];
      const selected = files.length === 1 ? files[0] : files.find((file) => file.name === preferred?.name);
      if (selected) {
        pair.label ??= selected.label;
        pair[kind] = selected.name;
      }
      if (files.length > 1) pair[`${kind}Candidates`] = files.map((file) => file.name).sort();
    }
    pair.label ??= preferred?.key === key ? preferred.label : String(number);
    pairs.push(pair);
  }
  return pairs;
}

// Use the same parent-chain checks as IDENTITY.md before opening a bounded
// record window. A link cannot silently substitute a different stage's bytes.
export function readProjectRecord(project, relative, fsOps = fs, maxBytes, tail) {
  try {
    const root = typeof project === "string" ? openRootedFilesystem(project, { fsOps }) : project;
    root.inspectRegularFile(relative);
    return readRecord(root.displayPath(relative), root.fsOps, maxBytes, tail);
  } catch {
    return null;
  }
}
