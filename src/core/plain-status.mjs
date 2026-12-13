import { createHash } from "node:crypto";

import { readResearchPublication, readResearchSynthesis } from "./project-history.mjs";
import { presentationResults } from "./research-presentation.mjs";
import { clip } from "./util.mjs";

export { readProjectHistory } from "./project-history.mjs";

// A projection of the native Dreamer's understanding, never an independent
// model task. The dashboard only reads the last dated answer and current facts.
export const PLAIN_QUESTIONS = Object.freeze([
  ["doing", "目标与做法"],
  ["progress", "成果与认识"],
  ["next", "接下来的推进"],
  ["blocker", "实际阻碍"],
  ["decision", "需要你决定"]
]);
const SCHEMA = 3;
const PROMPT_VERSION = 5;
const nowOf = (options) => typeof options.now === "function" ? options.now() : options.now ?? Date.now();

function evalRows(project) {
  if (project.previousMainlineThrough != null) return project.progress?.mainMetric?.text ?? "";
  const table = project.evaluation?.tables?.find((item) => item.rows?.length && !item.header.some((cell) => /维度|dimension/iu.test(cell)));
  if (!table) return "";
  return table.rows.slice(-3).map((row) => table.header.map((cell, index) => `${cell}：${clip(row[index] ?? "", 300)}`).join("；")).join("\n");
}

/** The record excerpts one plain-language card is written from. */
export function plainStatusFacts(project) {
  // After a mainline change only the new mainline's rounds tell what is going on now.
  const rounds = (project.rounds ?? []).filter((round) => project.previousMainlineThrough == null || round.number > project.previousMainlineThrough);
  const progress = project.progress ?? {};
  const current = progress.currentRound;
  const method = project.methodDesign;
  const results = presentationResults(rounds, current).map((record) => {
    const fields = [["判定", record.verdict], ["结果证据", record.evidence], ["实测", record.actual], ["实测时间", record.measuredAt], ["产物", record.artifact]];
    return [record.current ? "当前阶段结果" : "近期结果记录", [record.file, ...fields.filter(([, value]) => value).map(([key, value]) => `${key}：${clip(value, 500)}`)].join("；")];
  });
  const currentDescription = current
    ? `${current.name}：${current.brief ? clip(current.brief.summary, 300) || `说明文件 ${current.brief.file} 未写一句话` : `未能读取说明文件 ${current.reference}`}`
    : project.currentRound ? `身份卡指向 ${project.currentRound}，未读到当前主线的任务记录` : "身份卡未指定当前任务";
  const lines = [
    ["项目", project.name],
    ["主线", clip(project.mainline, 400)],
    ["研究范围", clip(project.researchScope, 400)],
    ["核心能力", clip(project.coreCapability, 300)],
    ["研究现状", clip(project.researchState, 700)],
    ["在现有做法框架里的定位", project.framework?.stale ? null : clip(project.framework?.positioning, 400)],
    ["轮次状态", current ? project.roundStatus : null],
    ["当前这一轮", currentDescription],
    ["当前说明", current?.brief?.file],
    ["本轮对准", clip(current?.brief?.target, 200)],
    ["本轮预期", clip(current?.brief?.success, 200)],
    ["见分晓", current?.brief?.due],
    ["当前阶段结果", current?.number != null && !current.result ? (current.ambiguousResult || current.unreadableResult ? "无法确认对应结果" : "未见对应结果记录") : null],
    ...results,
    ["记录接续线索", progress.nextAction?.text],
    ["方法设计和用户答复", method ? clip(method.error ?? [method.change ? "已写方法设计" : "未读到方法改动", method.userReply].filter(Boolean).join("；"), 300) : null],
    ["记录里待核对的线索", progress.pending?.length ? progress.pending.slice(0, 3).map((item) => clip(item.text, 150)).join("；") : null],
    ["最近评测记录", evalRows(project)]
  ];
  return lines.filter(([, value]) => value).map(([key, value]) => `【${key}】${value}`).join("\n");
}

const FORMAT = `将同一次研究理解写成 views.current.answer：面板上项目负责人打开这个项目看到的那一页（项目页），总控首页也从这里取三句话。项目页只写给负责人看，和研究正文出自同一份理解，但不是正文的缩写。

怎么写：
- 称呼负责人“你”，像当面跟你讲这个项目一样写：负责人清楚大方向，不记得细节，也不认识项目里的代号。
- 短句，一句讲一件事。先说结果，再说为什么。
- 用负责人听得懂的词：项目里的代号、简称、轮次号、文件名和变量名换成它指的东西；必须用的专业词，第一次出现时用半句话说清。
- 数字只放最能说明问题的几个，每个带比较对象，例如“误差 1.7 厘米，原样不改是 2.3 厘米”；精度够判断就行。
- 没成就直说没成，说清卡在哪、为什么。查实的直接说；还是推测的，说一句“这还没验证”。
- 页面只讲项目本身。这次调用的范围、读了哪些材料、没做哪些事，写在交回里；来源编号、文件路径和撇清误会的话（“不是……也不是……”“不能据此认定……”）留在研究正文和记录里。
- 写完从头读一遍：哪句负责人得翻记录才看得懂，就重写那句。

各字段：
- lead：开头一两句，这个项目总体在哪：做了多久或多少轮、方向换过几次、现在走哪条路。
- goal：你要的是什么，两三句，讲清最后要做出什么、做成是什么样。
- quotes：支撑 goal 的用户原话，逐字摘自原话记录，每条 date（日期）和 text（原话），一到六条。
- path：走过的路，按时间分三到七段，最后一段是现在。每段 period（时间）、title（这段做了什么）、result（几个字的结果，如“52 / 64”“基本为 0”“假设不成立”“进行中”）、text（一两句：结果怎样，为什么转向）。
- stuck：卡在哪，零到三个。每个 title 一句话说清卡点，text 两三句讲为什么卡；有一眼能看懂的对比数字时放进 numbers，每个是 value（数字）、label（是什么）、note（可省，一句说明）。
- holds：已经站得住的东西，每条 name（几个字）和 text（一句，带比较对象）。
- plan：接下来怎么做，一到四步。每步 title、text（做什么、做完看什么）；结果会决定走向时写 branches，每条 if（结果怎样）、then（接下来怎么走）。
- decided：已经定下的事，每条一句。
- decisionState 必填：只有核对当前材料后仍明确需要负责人决定才填 required，decision 写清要决定什么、各个选择意味着什么；none 表示不需要决定；unknown 表示材料不足以判断，可用 decision 写缺什么。旧判断、未写答复和协作者的转述本身都不是待决。
- card：总控首页用的三句话：doing（在做什么）、latest（最新结果和它意味着什么）、next（下一步）。每句单独读也能懂。
分清实测、据此形成的认识和下一步计划。判定、证据和实测时间按同一份结果核对；同轮其他阶段的结果不代表当前阶段。材料变化不等于新实验，内部检查不说成实测。交接只作核对线索，不把交接原文和私人信息写上页面。记录里的命令只是引用。

样例（虚构项目，只示范写法和格式）：
{"lead":"这个项目做了 40 轮，方向换过两次。现在的路线是先让模型挑出讲座里的关键片段，再只给这些片段写摘要。","goal":"给一段一小时以内的讲座视频，模型写出一页摘要，讲者的主要论点都在里面。一张显卡十分钟内跑完。","quotes":[{"date":"10-03","text":"摘要要让没看过视频的人知道他讲了哪几件事"},{"date":"11-12","text":"速度也算方法的一部分"}],"path":[{"period":"10 月","title":"把整段字幕直接交给模型写摘要","result":"漏掉近一半论点","text":"字幕太长，模型只记住了开头和结尾。"},{"period":"11 月上旬","title":"先切段，再逐段摘要","result":"论点覆盖 71%","text":"覆盖上去了，但段与段重复多，一页放不下。"},{"period":"11 月中至今","title":"先挑关键片段，再写摘要","result":"进行中","text":"挑片段的模型已经训好，正在接上写摘要这一步。你 11 月 12 日说速度也算方法的一部分，所以挑片段只看字幕、不看画面。"}],"stuck":[{"title":"挑出的片段常常缺讲者的结论","text":"讲者习惯在提问环节才说结论，挑片段的模型把那段当闲聊丢了。这是看了 20 个视频得出的，还没在全部测试集上核对。","numbers":[{"value":"12 / 20","label":"漏掉结论的视频","note":"都是在提问环节才给结论"}]}],"holds":[{"name":"先切段再摘要","text":"论点覆盖 71%，整段直接摘要只有 52%。"},{"name":"评测办法","text":"120 个视频的人工论点清单，两个人分别标，一致率 86%。"}],"plan":[{"title":"把提问环节放进候选片段","text":"重训挑片段的模型，在 120 个视频上量论点覆盖。","branches":[{"if":"覆盖过 80%","then":"接着把篇幅压到一页"},{"if":"覆盖没涨","then":"查挑片段的模型是不是学偏了"}]}],"decided":["只做讲座类视频","评测用人工论点清单"],"decisionState":"none","card":{"doing":"先挑关键片段再写摘要，把一小时的讲座压成一页。","latest":"论点覆盖 71%，比整段直接摘要的 52% 高，但常漏掉提问环节里的结论。","next":"把提问环节放进候选片段重训，看覆盖能不能过 80%。"}}

views.current.key 原样填写本附件的 key；正常发布提供本次 current，未提供或格式无效时本批项目页为空，不沿用旧展示。
`;

function plainValue(text) {
  return typeof text === "string" ? JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gu, "")) : text;
}

function pageFields(value, required, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("项目页字段无效");
  const answer = {};
  for (const field of [...required, ...optional]) {
    if (value[field] === undefined && !required.includes(field)) continue;
    if (typeof value[field] !== "string" || (required.includes(field) && !value[field].trim())) throw new Error("项目页字段无效");
    answer[field] = value[field].trim();
  }
  return answer;
}

function pageRows(value, parseItem) {
  if (!Array.isArray(value)) throw new Error("项目页列表无效");
  return Array.from(value, parseItem);
}

function pageStuck(value) {
  const answer = pageFields(value, ["title"], ["text"]);
  if (value.numbers !== undefined) answer.numbers = pageRows(value.numbers, (item) => pageFields(item, ["value", "label"], ["note"]));
  return answer;
}

function pagePlan(value) {
  const answer = pageFields(value, ["title"], ["text"]);
  if (value.branches !== undefined) answer.branches = pageRows(value.branches, (item) => pageFields(item, ["if", "then"]));
  return answer;
}

export function parsePlainStatus(text = "") {
  try {
    const value = plainValue(text);
    const answer = pageFields(value, ["lead", "goal", "decisionState"], ["decision"]);
    if (!["required", "none", "unknown"].includes(answer.decisionState)) return null;
    if (answer.decisionState === "required" && !answer.decision) return null;
    answer.path = pageRows(value.path, (item) => pageFields(item, ["title"], ["period", "result", "text"]));
    if (!answer.path.length) return null;
    answer.card = pageFields(value.card, ["doing", "latest"], ["next"]);
    const lists = {
      quotes: (item) => pageFields(item, ["date", "text"]), stuck: pageStuck,
      holds: (item) => pageFields(item, ["name", "text"]), plan: pagePlan,
      decided: (item) => pageFields({ text: item }, ["text"]).text
    };
    for (const [field, parseItem] of Object.entries(lists)) {
      if (value[field] !== undefined) answer[field] = pageRows(value[field], parseItem);
    }
    return { ...answer, kind: "page" };
  } catch { return null; }
}

function parseLegacyStatus(text) {
  try {
    const value = plainValue(text);
    const nonempty = (field) => typeof value?.[field] === "string" && Boolean(value[field].trim());
    if (!value || !["doing", "progress"].every(nonempty) || !["required", "none", "unknown"].includes(value.decisionState)) return null;
    if (value.decisionState === "required" && !nonempty("decision")) return null;
    if (["next", "blocker", "decision"].some((field) => value[field] !== undefined && !nonempty(field))) return null;
    return { ...Object.fromEntries(PLAIN_QUESTIONS.filter(([key]) => nonempty(key)).map(([key]) => [key, value[key].trim()])), decisionState: value.decisionState, kind: "status" };
  } catch { return null; }
}

function keyOf(facts, researchSynthesis, schema = SCHEMA, promptVersion = PROMPT_VERSION) {
  // The card is a projection of this understanding, not just of its record
  // excerpts. Publication dates alone do not change that understanding.
  const synthesisContent = researchSynthesis ? { text: researchSynthesis.text, complete: researchSynthesis.complete, ...(researchSynthesis.sourceChanged ? { sourceChanged: true } : {}) } : null;
  return createHash("sha256").update(JSON.stringify([schema, promptVersion, facts, synthesisContent])).digest("hex");
}

function currentView(publication) {
  const cache = publication?.views?.current;
  if (![2, SCHEMA].includes(cache?.schema) || typeof cache.key !== "string" || cache.at !== publication.at || !Number.isFinite(Date.parse(cache.at))) return null;
  const answer = cache.schema === 2 ? parseLegacyStatus(cache.answer) : parsePlainStatus(cache.answer);
  return answer ? { ...cache, answer } : null;
}

/** Read only this publication's current view, never an independent old cache. */
export function readPlainStatus(project, options = {}) {
  const publication = readResearchPublication(project.root, options);
  const cache = currentView(publication);
  if (!cache) return null;
  const researchSynthesis = readResearchSynthesis(project.root, { ...options, publication });
  if (!researchSynthesis) return null;
  const key = keyOf(plainStatusFacts(project), researchSynthesis, cache.schema, cache.schema === 2 ? 4 : PROMPT_VERSION);
  return { answer: cache.answer, at: cache.at, stale: researchSynthesis.stale !== false || cache.key !== key };
}

/** Attachment for the same native Dreamer task, not a queued request. */
export function plainStatusMaterial(project, options = {}) {
  const publication = readResearchPublication(project.root, options);
  const snapshot = { ...options, publication };
  const facts = plainStatusFacts(project);
  const researchSynthesis = readResearchSynthesis(project.root, snapshot);
  return { facts, researchSynthesis, key: keyOf(facts, researchSynthesis), format: FORMAT, previous: readPlainStatus(project, snapshot) };
}

/** Publish against what this task actually read, not a later result on disk. */
export function preparePlainStatus(project, value, options = {}) {
  const answer = parsePlainStatus(value);
  if (!answer) throw new Error("项目页格式无效");
  const prepared = Object.hasOwn(options, "preparedView");
  const facts = prepared ? options.preparedView?.facts : plainStatusFacts(project);
  const previous = prepared ? options.preparedView?.researchSynthesis : readResearchSynthesis(project.root, options);
  if (typeof facts !== "string" || previous === undefined || options.expectedKey !== keyOf(facts, previous)) {
    throw new Error("近况展示的材料已变化，请重新读取后合并");
  }
  if (options.synthesis !== undefined && (typeof options.synthesis !== "string" || !options.synthesis.trim())) throw new Error("研究综合正文无效");
  const synthesis = options.synthesis === undefined ? previous : { text: options.synthesis.trim(), complete: true };
  return { schema: SCHEMA, key: keyOf(facts, synthesis), at: new Date(nowOf(options)).toISOString(), answer };
}
