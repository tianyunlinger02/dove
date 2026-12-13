import fs from "node:fs";

import { readOwnEntries } from "./cross-project.mjs";
import { parsePreviousMainline, readDoveIdentityCard } from "./identity-card.mjs";
import { coreNeedsOf, latestLongTermIntent, LONG_TERM_INTENT_MESSAGES, ownMessagesSince } from "./mentor-intent.mjs";
import { createResearchReadContext, derivedCacheFile, readProjectExperiences, researchSynthesisContext } from "./project-history.mjs";
import { practiceContext, readPractice } from "./practice.mjs";
import { readProjectRecord } from "./round-files.mjs";

// What the project has learned, put in front of the host itself rather than
// left for the mentor: the user's core needs and constraints, original practice
// corrections and separately labeled model research synthesis, including useful
// connections to other projects. Injected when a context starts or is compacted.

const MENTOR_NOTES = ".dove/research/MENTOR_NOTES.md";

/** Fix the publication (including its absence) across one reader's projections. */
export function researchReadOptions(project, options = {}) {
  if (!project) return options;
  return { ...options, researchReadContext: createResearchReadContext(project, options) };
}

/** Published research materials: whole experiences, then the full explanatory synthesis. */
export function researchMaterialParts(project, options = {}) {
  if (typeof project !== "string" || !project) return [];
  const shared = researchReadOptions(project, options);
  const cache = derivedCacheFile(project, "project-history", options.env);
  const published = readProjectExperiences(project, shared);
  const status = published?.stale ? "，待更新" : published?.sourceChanged === null ? "，本次未逐一核对来源" : "";
  const provenance = published ? `Dreamer 研究经验（批次时间：${published.at}；模型提炼，可修正${status}）` : "";
  // A shared pointer lets fitContext name the omitted collection once, however
  // many items do not fit. Each delivered item keeps its own provenance too.
  const pointer = `${provenance}：${cache} 的 experiences（insight、conditions、sources）`;
  const parts = (published?.items ?? []).map((item, index) => ({
    text: `${provenance} #${index + 1}：\n认识：${item.insight}\n适用条件：${item.conditions}\n来源：${item.sources.map((source) => `${source.id} → ${source.path}`).join("；")}`,
    pointer
  }));
  const synthesis = researchSynthesisContext(project, shared);
  if (synthesis) parts.push({ priority: "argument", text: synthesis, pointer: `研究论证（研究正文）：${cache} 的 synthesis` });
  return parts;
}

/** The block a starting or compacted context reads; empty when the project has nothing yet. */
export function experienceContext(project, options = {}) {
  return experienceParts(project, options).map((part) => part.text).join("\n\n");
}

/** The same content as parts ({ text, short, pointer }) for a budgeted injection. */
export function experienceParts(project, options = {}) {
  if (typeof project !== "string" || !project) return [];
  const fsOps = options.fsOps ?? fs;
  const parts = [];
  const notes = readProjectRecord(project, MENTOR_NOTES, fsOps, Infinity)?.text;
  const intent = notes ? latestLongTermIntent(notes) : null;
  const needs = coreNeedsOf(intent);
  // Needs distilled before the user stopped the last mainline describe that mainline.
  const previous = parsePreviousMainline(typeof options.cardText === "string" ? options.cardText : readDoveIdentityCard(project, { fsOps, full: true }) ?? "");
  if (needs && previous?.date && intent?.date && intent.date <= previous.date) {
    parts.push({ text: `导师在 ${intent.date} 提炼的需求不晚于上一条主线叫停（${previous.date}），此处不展示旧主线的目标和方法；需要时回查 ${MENTOR_NOTES}，本次按用户最新原话和当前身份卡核对。` });
  } else if (needs) parts.push({ text: `用户的核心需求与约束（导师 ${intent.date ?? "未注明日期"} 从用户原话作的模型提炼；来源 ${MENTOR_NOTES} 最近一节长期意图，可修正，不是另一份独立证据或新授权）：\n${needs}`, pointer: `导师需求提炼：${MENTOR_NOTES} 最近一节长期意图` });
  let fresh = 0;
  try {
    fresh = ownMessagesSince(readOwnEntries(project, { fsOps }), intent?.date ?? null);
  } catch {
    fresh = 0;
  }
  if (fresh >= LONG_TERM_INTENT_MESSAGES) {
    parts.push({ text: `长期意图记录覆盖情况：${intent?.date ? `上次提炼在 ${intent.date}，` : "导师还没有提炼过，"}之后已采集来源收录了 ${fresh} 条本人原话；这是历史覆盖计数，不代表本次任务或用户要求发生了何种变化。`, pointer: `长期意图来源：${MENTOR_NOTES}、.dove/install/USER_ORIGINALS.md` });
  }
  const practice = practiceContext(readPractice(project, { fsOps }), 3);
  return [
    ...(practice ? [{ priority: "practice", text: practice, pointer: "做法更正 .dove/research/PRACTICE.md" }] : []),
    ...parts,
    ...researchMaterialParts(project, { ...options, fsOps })
  ];
}
