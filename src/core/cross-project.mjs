import fs from "node:fs";
import path from "node:path";

import { readProjectExperiences } from "./project-history.mjs";
import { USER_ORIGINALS_PATH } from "./user-originals.mjs";
import { clip, readRecordText } from "./util.mjs";

// Kept for explicit uninstall cleanup; no longer generated or consumed.
export const CROSS_PROJECT_EXPERIENCE_PATH = ".dove/install/CROSS_PROJECT_EXPERIENCE.md";
const DAY_MS = 86400000;

/** Published experiences only; source freshness is checked against research records, never regenerated. */
export function collectExperiences(roots, options = {}) {
  const items = [];
  for (const root of roots) {
    const published = readProjectExperiences(root, options);
    if (!published) continue;
    for (const item of published.items) items.push({ ...item, root, project: path.basename(root), at: published.at, stale: published.stale, sourceChanged: published.sourceChanged });
  }
  return items.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
}

// Topics follow "the user's most frequent sayings". Keyword grouping is a
// rough index for Dove's development, not a judgment of any message.
// `short` names the topic in a practice correction.
export const CORRECTION_TOPICS = Object.freeze([
  { id: "plain", short: "说人话", label: "说人话、讲清楚", pattern: /说人话|看不懂|听不懂|大白话|白话|第一次接手|讲清楚|说清楚/u },
  { id: "drift", short: "跑偏", label: "跑偏、换成别的问题", pattern: /跑偏|带偏|偏了|偏离|等价成|主问题|不是我要的|离题|答非所问/u },
  { id: "limits", short: "设限", label: "给自己设限", pattern: /给自己设|自设|套授权|不要给自己|别给自己|设那[么麽]多|自己加的限制|不需要授权/u },
  { id: "scale", short: "实验太小", label: "实验太小", pattern: /小规模|规模太小|样本太少|跑全量/u },
  { id: "engineering", short: "变成工程", label: "变成工程", pattern: /变成工程|工程化|不是科研|工程上的/u },
  { id: "seeds", short: "补种子", label: "补种子、加步数", pattern: /种子|seed/iu },
  { id: "facts", short: "莫须有", label: "莫须有、编造", pattern: /莫须有|编造|瞎说|胡说|乱说|没有依据/u },
  { id: "generality", short: "通用和泛化", label: "通用和泛化", pattern: /泛化|狭窄|局限成/u },
  { id: "finish", short: "没做完", label: "没做完、半途收窄", pattern: /没做完|赶紧做完|半途|收窄/u },
  { id: "method-first", short: "先讲清问题和方法", label: "先讲清问题和方法", pattern: /现有方法为什么不好|要解决什么问题|先回答我/u },
  { id: "stall", short: "停滞", label: "停滞、没进展", pattern: /停滞|没进展|没有进展|进展缓慢|一直没有|原地/u }
]);

function ownEntries(text) {
  const entries = [];
  for (const line of String(text).split(/\r?\n/u)) {
    const match = line.match(/^- (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) · 本人 · (.*)$/u);
    if (!match) continue;
    // The summary keeps transcript time (UTC); rounds are counted in local days.
    const at = Date.parse(`${match[1]}T${match[2]}:00Z`);
    entries.push({ date: match[1], time: `${match[1]} ${match[2]}`, at, day: dayString(at), text: match[3] });
  }
  return entries;
}

/** The user's own messages from a project's originals summary, with their local day. */
export function readOwnEntries(root, options = {}) {
  const text = readRecordText(path.join(root, USER_ORIGINALS_PATH), options.fsOps ?? fs);
  return text ? ownEntries(text) : [];
}

/** Whether one of the user's own messages is a correction on a recurring topic. */
export function isCorrection(text) {
  return CORRECTION_TOPICS.some((topic) => topic.pattern.test(text));
}

function dayString(time) {
  const value = new Date(time);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

/** The user's own messages per topic over the last 7 and 30 days, with the most recent wording. */
export function summarizeCorrections(roots, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const now = options.now ?? Date.now();
  const since30 = dayString(now - 29 * DAY_MS);
  const since7 = dayString(now - 6 * DAY_MS);
  const topics = CORRECTION_TOPICS.map((topic) => ({ id: topic.id, label: topic.label, count7: 0, count30: 0, projects: {}, recent: [] }));
  let messages = 0;
  for (const root of roots) {
    const text = readRecordText(path.join(root, USER_ORIGINALS_PATH), fsOps);
    if (!text) continue;
    const project = path.basename(root);
    for (const entry of ownEntries(text)) {
      if (entry.date < since30) continue;
      messages += 1;
      for (const [index, topic] of CORRECTION_TOPICS.entries()) {
        if (!topic.pattern.test(entry.text)) continue;
        const summary = topics[index];
        summary.count30 += 1;
        if (entry.date >= since7) summary.count7 += 1;
        summary.projects[project] = (summary.projects[project] ?? 0) + 1;
        summary.recent.push({ project, time: entry.time, text: clip(entry.text, 300) });
      }
    }
  }
  for (const topic of topics) topic.recent = topic.recent.sort((left, right) => right.time.localeCompare(left.time)).slice(0, 5);
  return { since: since30, since7, messages, topics: topics.filter((topic) => topic.count30 > 0).sort((left, right) => right.count30 - left.count30) };
}
