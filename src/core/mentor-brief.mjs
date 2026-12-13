import fs from "node:fs";
import path from "node:path";

import { readOwnEntries } from "./cross-project.mjs";
import { parsePaperImpacts } from "./dashboard-data.mjs";
import { recentHandoffPart } from "./handoff.mjs";
import { identityCardParts, longResearchStateNote, readDoveIdentityCard, researchStateOf } from "./identity-card.mjs";
import { finishedRoundsOf, latestLongTermIntent, longTermIntentProgress, ownMessagesSince } from "./mentor-intent.mjs";
import { researchMaterialParts } from "./experience.mjs";
import { PRACTICE_PATH, readPractice } from "./practice.mjs";
import { resultRecordText } from "./project-context.mjs";
import { readProjectRecord, selectRoundWindow } from "./round-files.mjs";
import { inspectRoundState, methodMaterialParts, researchDecisionPart, roundStateLocalDate } from "./round-state.mjs";
import { HOST_REGISTRY } from "./host-registry.mjs";
import { USER_ORIGINALS_PATH } from "./user-originals.mjs";
import { clip } from "./util.mjs";

const RESEARCH = ".dove/research";
const IMPACT_FILE = /^impact-\d{4}-\d{2}-\d{2}\.md$/u;
const DIGEST_FILE = /^\d{4}-\d{2}-\d{2}\.json$/u;
const SCAN_FILE = /^scan-\d{4}-\d{2}-\d{2}\.md$/u;
const DAY_MS = 86400000;
const WATCH_INTERVAL_DAYS = 7;

function dayText(time) {
  const value = new Date(time);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

// What Dove reads from the records itself, so the mentor checks facts rather than the host's account of them.
function computedFacts(state) {
  if (!state) return ["未能读取轮次记录。"];
  const lines = [];
  const round = state.currentRound;
  if (!round) lines.push("- 当前轮次：身份卡没有指向当前轮次。");
  else {
    const brief = round.brief;
    const source = brief?.file ?? `${round.reference}（说明文件缺失、歧义或不可读）`;
    const result = round.unreadableResult ? `结果未知（${round.resultSources?.join("、") || "无法确认原件"}）` : round.result ? `结果 ${round.result.file}` : "尚无结果";
    lines.push(`- 当前轮次：${round.name}（${source}，${result}）；Round status：${round.status ?? "未记录"}。`);
    if (brief?.target) lines.push(`  对准：${brief.target}`);
    if (brief?.due) lines.push(`  见分晓：${brief.due}${brief.start ? `（开始 ${brief.start}）` : ""}。`);
    if (brief?.scale) lines.push(`  规模：${brief.scale}`);
    if (brief?.positiveEvidence) lines.push(`  依据（轮次原文）：${brief.positiveEvidence}`);
    if (brief?.success) lines.push(`  预期结果首段：${brief.success}`);
    if (round.result) lines.push(`  当前结果：${resultRecordText(round)}`);
  }
  if (state.overrun) lines.push(`- 超时：原定 ${state.overrun.due} 见分晓，预计 ${state.overrun.plannedDays} 天，已过 ${state.overrun.daysPastDue} 天，还没有结果。`);
  if (state.stall) lines.push(`- 历史停滞信号：${state.stall.text}（${state.stall.rounds.length} 轮；来源：${state.stall.results.join("、")}）；最近跳出框架复盘日期：${state.outsideReview?.last ?? "未记录"}。这是历史对照，不据此认定当前仍待答复或扩大本次判断范围。`);
  const recent = selectRoundWindow(state.rounds.filter((item) => item.result && item.key !== round?.key), 6);
  if (recent.length) lines.push("- 其他近期结果（逐文件列出，同号各阶段不表示先后或整轮结论）：");
  for (const item of recent) {
    const target = item.brief?.target ? `；对准 ${item.brief.target}（${item.brief.file}）` : "";
    lines.push(`  - ${resultRecordText(item)}${target}`);
  }
  if (state.mainMetric) lines.push(`- 主指标：${state.mainMetric.text}`);
  if (state.nextAction) {
    lines.push(`- 记录接续线索（${round.name}）：${state.nextAction.text}。`);
  }
  if (state.methodDesign) {
    lines.push(`- 方法设计答复记录（${state.methodDesign.source}）：${state.methodReplyStatus === "answered" ? "已记录答复；是否允许实施由宿主理解原话" : "尚未记录答复，不等于用户尚未决定"}。`);
  }
  lines.push(state.pending.length ? "- 记录里尚未有答复或仍列为笔记事项（不等于用户没有说过）：" : "- 本次读取未见能归到当前主线的未答复事项。");
  for (const item of state.pending) lines.push(`  - ${item.text}`);
  return lines;
}

function practiceLines(project, fsOps) {
  const entries = readPractice(project, { fsOps });
  if (!entries.length) return [`- 做法更正（${PRACTICE_PATH}）：还没有记录。`];
  return [
    `- 做法更正（${PRACTICE_PATH}，共 ${entries.length} 条，最近 10 条原始记录如下）：`,
    ...entries.slice(0, 10).map((entry) => `  - ${entry.date} · ${entry.topic}${entry.quote ? ` · 原话：${entry.quote}` : ""}${entry.review ? ` · 复核：${entry.review}` : ""}${entry.reflection ? ` · 反思：${entry.reflection}` : ""}${entry.wrong ? ` · 错在哪：${entry.wrong}` : ""}${entry.next ? ` · 以后：${entry.next}` : ""}`),
    `  全文见 ${PRACTICE_PATH}；核对这次及下一步工作有没有真的因此改变。`
  ];
}

// The latest saved paper-impact judgment decides whether a weekly watch review is due.
function watchDue(project, fsOps, now) {
  const names = list(path.join(project, RESEARCH, "watch"), fsOps).filter((name) => IMPACT_FILE.test(name)).sort();
  const last = names.at(-1)?.slice(7, 17) ?? null;
  if (!last) return { due: true, last: null };
  const age = (Date.parse(`${dayText(now ?? Date.now())}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / DAY_MS;
  return { due: age >= WATCH_INTERVAL_DAYS || age < 0, last };
}

function list(directory, fsOps) {
  try {
    return fsOps.readdirSync(directory);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}

function describe(root, relative, fsOps) {
  try {
    return `\`${relative}\`${fsOps.statSync(path.join(root, relative)).isFile() ? "" : "（不是文件）"}`;
  } catch (error) {
    return `\`${relative}\`（${error.code === "ENOENT" ? "缺失" : `无法读取：${error.code ?? error.message}`}）`;
  }
}

// Read an explicit file window, without following links in the record.
function readWindow(file, fsOps, maxBytes = 16384, tail = false) {
  let fd;
  try {
    const stat = fsOps.statSync(file);
    if (!stat.isFile()) return { error: "不是文件" };
    fd = fsOps.openSync(file, "r");
    const bytes = Buffer.alloc(Math.min(stat.size, maxBytes));
    const position = tail ? Math.max(0, stat.size - bytes.length) : 0;
    const count = fsOps.readSync(fd, bytes, 0, bytes.length, position);
    let start = 0;
    while (start < count && (bytes[start] & 0xc0) === 0x80) start += 1;
    const truncated = stat.size > count;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start, count), { stream: truncated && !tail });
    return { text, truncated, startByte: position + start, endByte: position + count, fileBytes: stat.size };
  } catch (error) {
    return { error: error.code === "ENOENT" ? "缺失" : `无法读取：${error.code ?? error.message}` };
  } finally {
    if (fd !== undefined) fsOps.closeSync(fd);
  }
}

function quote(text) {
  return String(text).split("\n").map((line) => `> ${line}`).join("\n");
}

function sourceAttachment(root, suppliedPath, fsOps) {
  const file = path.resolve(root, suppliedPath);
  const result = readWindow(file, fsOps, 8192, true);
  const source = `- 来源：\`${file}\``;
  if (result.error) return `${source}（${result.error}；未附正文）`;
  if (result.text.includes("\0")) return `${source}（二进制内容，未展开）`;
  const range = result.truncated
    ? `末尾片段，读取字节 ${result.startByte + 1}–${result.endByte} / ${result.fileBytes}；起首可能是残行，不代表全文`
    : `全文，${result.fileBytes} 字节`;
  return `${source}（${range}）\n${result.text ? quote(result.text) : "文件为空。"}`;
}

// `last`: the date of the latest saved paper-impact judgment, or null.
function watchMaterials(root, fsOps, last = null) {
  const relative = `${RESEARCH}/watch`;
  const directory = path.join(root, relative);
  const names = list(directory, fsOps).sort().reverse();
  const config = `${relative}/config.json`;
  const lines = [`- 配置：${describe(root, config, fsOps)}`];
  const configText = readWindow(path.join(root, config), fsOps, 8192);
  if (!configText.error) lines.push(quote(clip(configText.text.trim(), 1600)), "配置仅摘录，全文见路径。");
  let source = null;
  if (!configText.error && !configText.truncated) {
    try { source = JSON.parse(configText.text)?.source; } catch { /* Keep unreadable configuration distinct from an adopted suggestion. */ }
  }
  lines.push(source === "mentor" || source === "user"
    ? `- 配置来源：${source}（已保存）。是否仍服务主线尚待判断。`
    : `- 配置来源未确认（${configText.error ?? (configText.truncated ? "读取不完整" : source === "draft" ? "draft 初稿" : "来源未确认或 JSON 无法解析")}）；不能视为已采纳的导师或用户配置。`);

  // Only extract explicit saved labels, never infer a paper's scientific impact.
  // Historical brief labels remain usable; oversized records are not silently
  // treated as fully searched when identifying the remaining candidates.
  let incomplete = false;
  const impacts = names.filter((name) => IMPACT_FILE.test(name));
  const judged = new Set(Object.keys(parsePaperImpacts(root, {
    fsOps,
    readImpactRecord(relative) {
      const record = readProjectRecord(root, `${RESEARCH}/${relative}`, fsOps, 65536, true);
      incomplete ||= !record || record.truncated;
      // A bounded tail may start inside a row; never apply that fragment.
      if (!record?.truncated) return record?.text ?? null;
      const newline = record.text.indexOf("\n");
      return newline === -1 ? "" : record.text.slice(newline + 1);
    }
  })));
  if (impacts.length) lines.push(`- 影响记录：\`${relative}/\`（含历史 brief 判断）`);
  for (const name of impacts.slice(0, 3)) lines.push(`- 最近影响：${describe(root, `${relative}/${name}`, fsOps)}`);
  if (incomplete) lines.push("判断记录有缺失或超过每文件末尾 64 KiB 的读取范围；以下仅表示在已读片段中未找到判断，无法据此排除历史已有判断。");

  // Every digest since the last saved judgment (that day's included: a second
  // run adds to it); earlier digests only count what was never judged.
  const digests = names.filter((name) => DIGEST_FILE.test(name));
  const since = last ? digests.filter((name) => name.slice(0, 10) >= last) : digests;
  const earlier = last ? digests.filter((name) => name.slice(0, 10) < last) : [];
  const readDigest = (name) => {
    const result = readWindow(path.join(directory, name), fsOps, 262144);
    if (result.error || result.truncated) return { error: `${result.error ?? "超过 256 KiB，未展开"}；未判断项未知` };
    let digest;
    try {
      digest = JSON.parse(result.text);
    } catch {
      return { error: "JSON 无法解析，未判断项未知" };
    }
    return Array.isArray(digest?.items) ? { status: digest.status ?? "未记录", items: digest.items } : { error: "缺少论文清单，未判断项未知" };
  };
  const idOf = (item) => String(item.id).replace(/v\d+$/u, "");
  const pending = new Map();
  let unfinished = false;
  for (const name of since) {
    const digest = readDigest(name);
    if (digest.error) {
      lines.push(`- 清单：\`${relative}/${name}\`（${digest.error}）`);
      continue;
    }
    lines.push(`- 清单：\`${relative}/${name}\`（检索状态：${digest.status}）`);
    unfinished ||= digest.status !== "done";
    for (const [order, item] of digest.items.entries()) {
      if (!item?.id) continue;
      const id = idOf(item);
      if (!judged.has(id) && !pending.has(id)) pending.set(id, { item, file: path.join(directory, name), day: name.slice(0, 10), order });
    }
  }
  if (unfinished) lines.push("检索状态不是 done 的清单可能漏了论文，失败或部分完成不代表没有新论文。");
  const older = new Set();
  for (const name of earlier) {
    const digest = readDigest(name);
    if (digest.error) {
      lines.push(`- 更早清单：\`${relative}/${name}\`（${digest.error}）`);
      continue;
    }
    for (const item of digest.items) {
      if (item?.id && !judged.has(idOf(item)) && !pending.has(idOf(item))) older.add(idOf(item));
    }
  }
  // Across digests by score, newer digests first among equals.
  const ranked = [...pending].sort(([, left], [, right]) => (Number(right.item.score) || 0) - (Number(left.item.score) || 0)
    || right.day.localeCompare(left.day) || left.order - right.order);
  lines.push("", `### ${incomplete ? "未找到判断的论文（待核对历史）" : "未判断的论文"}`);
  if (!digests.length) lines.push("未找到追踪清单。");
  else {
    const shown = ranked.length > 8 ? "下面按分数展开前 8 篇，其余每篇一行；两部分均未在已读记录中找到正式影响判断。" : ranked.length ? "下面按分数逐篇展开。" : "";
    lines.push(`${last ? `上次判断（${last}）以来` : "还没有保存过追踪判断；"}共有 ${since.length} 份清单、${ranked.length} 篇未判断。${shown}清单只收命中追踪配置关键词、关注作者或引用近邻论文的论文；用别的说法写同一问题、或未命中这些条件的工作可能未收录。`);
    if (older.size) lines.push(`更早的清单中另有 ${older.size} 篇未在已读记录中找到判断，来源 \`${relative}/\`；本次未展开编号和标题。`);
  }
  for (const [id, { item, file }] of ranked.slice(0, 8)) {
    lines.push("", quote(`${id} · ${clip(item.title ?? "未提供标题", 200)}\n原始发表日期：${item.published || "未记录"}\n来源：${file}\n${item.line ? "已有一句话" : "原摘要"}（不代表全文已读）：${clip(item.line || item.abstract || "未提供摘要", 400)}`));
  }
  if (ranked.length > 8) {
    lines.push("", `其余 ${ranked.length - 8} 篇（编号 · 标题 · 检索线索）：`);
    for (const [id, { item }] of ranked.slice(8)) {
      const reasons = Array.isArray(item.reasons) && item.reasons.length ? item.reasons.join("；") : "未记录";
      lines.push(`- ${id} · ${clip(item.title ?? "未提供标题", 120)} · 检索线索：${clip(reasons, 120)}`);
    }
  }
  const scan = names.find((name) => SCAN_FILE.test(name));
  lines.push("", scan ? `- 最近扫描（${scan.slice(5, 15)}）：${describe(root, `${relative}/${scan}`, fsOps)}` : "- 最近扫描：未找到。");
  return lines.join("\n");
}

function watchSection(project, fsOps, options) {
  const schedule = watchDue(project, fsOps, options.now);
  const command = `dove mentor brief${options.host && options.host !== "claude" ? ` --host ${options.host}` : ""} --watch`;
  if (options.watch || schedule.due) {
    return [schedule.last ? `上次判断追踪结果是 ${schedule.last}，${options.watch ? "这次按 --watch 附上追踪材料" : "已满一周"}。` : "还没有保存过追踪判断。", "", watchMaterials(project, fsOps, schedule.last)];
  }
  return [`上次判断追踪结果是 ${schedule.last}，未满一周，本次没附追踪材料。已有清单位于 \`${RESEARCH}/watch/\`；${command} 可在未满一周时也附上材料。本次判断涉及前沿变化时，可按任务需要取用。`];
}

function opinionAttachment(root, opinion, fsOps) {
  if (!opinion) return "未附意见文件。";
  const file = path.resolve(root, opinion);
  const result = readWindow(file, fsOps, 4096);
  if (result.error) throw new Error(`意见文件${result.error}：${file}`);
  const length = Array.from(result.text).length;
  const author = result.text.match(/^\s*(?:[-*]\s*)?(?:\*\*)?(?:Author|作者)(?:\*\*)?\s*[:：][ \t]*(\S[^\r\n]*)$/imu)?.[1];
  // Report authorship and length; a long or unsigned opinion is still the executor's material.
  return `- 意见文件：\`${file}\`\n${quote(`作者：${author ?? "未署名（按执行者意见看待）"}\n篇幅：${result.truncated ? "超过 4 KiB，导师按路径读全文" : `约 ${length} 字（建议 1000 字内）`}`)}`;
}

/**
 * Render a read-only mentor handoff; no model invocation or research writes.
 * Options: host (default claude), trigger, userSource, since, until, userOriginal, userOriginals,
 * opinion (one path), artifact (path array), watch (include the paper watch even
 * if judged within the week), now, fsOps (synchronous filesystem injection).
 * The identity card, saved originals index and explicit artifacts get excerpts;
 * private sessions and paths mentioned inside records are never opened here.
 */
export function renderMentorBrief(root, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const host = options.host ?? "claude";
  // Claude Code, Codex and pi sessions are collected; dsh relies on what the call supplies.
  const explicitSourceOnly = !["claude", "codex", "pi"].includes(host);
  const hostLabel = HOST_REGISTRY[host]?.label ?? host;
  const project = path.resolve(root);
  const notes = readProjectRecord(project, `${RESEARCH}/MENTOR_NOTES.md`, fsOps, Infinity);
  const intent = notes ? latestLongTermIntent(notes.text) : null;
  let state = null;
  try {
    state = inspectRoundState(project, { fsOps, now: options.now, includeMethodBody: true });
  } catch {
    state = null;
  }
  const selected = selectRoundWindow(state?.rounds ?? [], 2)
    .flatMap((round) => [round.brief?.file, round.result?.file].filter(Boolean));
  const card = state?.card ?? readDoveIdentityCard(project, { fsOps, full: true }) ?? "";
  const largeCard = Buffer.byteLength(card) > 16384;
  const identity = largeCard ? identityCardParts(project, { cardText: card })
    .filter((part) => part.priority === "goal").map((part) => part.text).join("\n") : card;
  const stateNote = longResearchStateNote(researchStateOf(card));
  const handoff = recentHandoffPart(project, options);
  const decision = researchDecisionPart(state);
  const method = methodMaterialParts(state?.methodDesign).map((part) => part.text).join("\n\n");
  let newOwnMessages = 0;
  try {
    newOwnMessages = ownMessagesSince(readOwnEntries(project, { fsOps }), intent?.date ?? null);
  } catch {
    newOwnMessages = 0;
  }
  const finishedRounds = finishedRoundsOf(state?.rounds ?? [], roundStateLocalDate);
  const coverage = longTermIntentProgress(intent, finishedRounds, newOwnMessages);
  const intentAge = intent?.date ? Math.round((Date.parse(`${dayText(options.now ?? Date.now())}T00:00:00Z`) - Date.parse(`${intent.date}T00:00:00Z`)) / DAY_MS) : null;
  const intentStatus = `${!notes ? "导师笔记缺失或不可读" : !intent ? "笔记中没有长期意图一节" : !intent.date ? "长期意图没有有效日期" : `最近一次为 ${intent.date}${Number.isFinite(intentAge) && intentAge >= 0 ? `（${intentAge} 天前）` : ""}`}${intent?.date && newOwnMessages ? `，之后${explicitSourceOnly ? " Claude Code、Codex 和 pi 会话摘录收录了" : "用户又说了"} ${newOwnMessages} 条本人原话` : ""}`;
  const originals = options.userOriginals?.path ?? USER_ORIGINALS_PATH;
  const materials = researchMaterialParts(project, { ...options, fsOps }).map((part) => part.text).join("\n\n");
  const lines = [
    "# Dove 导师调用材料", "", `项目：\`${project}\`（材料路径相对此目录）`,
    "本材料原样作为调用正文。按本次用户问题与授权范围，结合用户原话、相关知识和原始材料独立判断；宿主简报只是目录和观点，建议不等于用户指令。历史停滞、长期意图和维护信号不改变本次范围与只读要求；明确委托整体复盘时按研究标准做，有界调用先完成这次判断。", "",
    "## 用户原话与来源", "",
    quote(`来源：${options.userSource || "未提供"}\n日期范围：${options.since || "未提供起点"} — ${options.until || "未提供终点"}`), "",
    options.userOriginal ? `当前直接提供的原话（原样附入）：\n${quote(options.userOriginal)}` : "未直接附原话。",
    "日期范围仅按输入展示；生成器不读取私有 session，导师需按来源核对本人正文。", "",
    "### 本次要判断什么", "", quote(options.trigger || "未填写"), "",
    "这是宿主提出的问题，不是用户指令。涉及取舍时，简要说明什么还没定、什么已由用户定下；已有方案只作候选。再次判断时说明变了什么。", "",
    "## 用户要的完整结果与核心能力", "",
    `- 身份卡来源：\`${RESEARCH}/IDENTITY.md\`（${!card ? "缺失或不可读" : largeCard ? "仅附目标、档次与边界字段；其余按路径读全文" : "全文"}）。`,
    ...(identity ? [quote(identity)] : []),
    ...(stateNote ? [`- ${stateNote.replace("下次请导师判断时，让它把", "这次返回的")}`] : []),
    "先对齐 Mainline、Core capability、Target tier、Completion 与真实输入输出；保留用户原文，卡片存在不等于用户确认，不从局部判定推定最终目标完成。", "",
    ...(handoff ? [handoff.text, ""] : []),
    "### 过去的纠正与长期意图", "",
    "USER_ORIGINALS.md 是索引性摘录：压缩空白、每条最多 700 字，转述单列，不是完整原话；判断过去的纠正需回原始来源核对上下文。",
    ...(explicitSourceOnly ? [`当前宿主为 ${hostLabel}。已有 USER_ORIGINALS.md 和据此计算的本人消息数只表示 Claude Code、Codex 和 pi 会话的摘录；尚未自动采集 ${hostLabel} 会话，本次未刷新原话缓存或跨项目经验。当前宿主的原话按上面的显式来源、日期范围和直接提供的正文核对；缺少摘录不等于用户没说过。`] : []),
    ...(options.userOriginals
      ? [`- 整理范围：本人 ${options.userOriginals.own} 条、转述 ${options.userOriginals.relay} 条，${options.userOriginals.directories.length} 个会话目录${options.userOriginals.pendingBytes ? "（尚未整理完，当前可能缺时段）" : ""}。`, `- 原会话目录（仅供导师按来源定位）：${options.userOriginals.directories.map((directory) => `\`${directory}\``).join("、") || "未找到"}。`]
      : []),
    sourceAttachment(project, originals, fsOps),
    ...(options.userOriginalsError ? [`- 汇总整理失败：${options.userOriginalsError}。已有摘录可能不完整，缺失不等于用户没说过。`] : []),
    `- 长期意图对照${coverage.due ? "到期信号" : "信号"}（${intentStatus}）：记录中${intent?.date ? "该日期之后" : ""}有 ${coverage.rounds} 轮结果，其中 ${coverage.decisions} 轮含方法取舍，原话摘录新增 ${newOwnMessages} 条本人消息；按既有计数${coverage.due ? "已到期" : "尚未到期"}（3 轮、方法取舍或 30 条本人消息）。来源为 MENTOR_NOTES.md、轮次结果与 USER_ORIGINALS.md。此信号供本次相关判断参考，不自动追加全局复盘或扩大授权。`,
    "本次涉及目标、核心需求或约束时，按 USER_ORIGINALS.md 的来源回查本人原话，与现有长期意图对照；本次委托包含更新长期意图时，返回带日期的“长期意图”，保留“### 核心需求”和“### 约束”。其他有界判断只处理本次需要的部分。",
    ...practiceLines(project, fsOps), "",
    "## 原始结果文件与数字", "",
    ...[`${RESEARCH}/EVAL.md`, `${RESEARCH}/FRAMEWORK.md`].map((file) => `- ${describe(project, file, fsOps)}`),
    ...(state?.tidy.projectMap ? [`- 现行入口与归档：\`${state.tidy.projectMap}\`。`] : []),
    "按本次选择从 EVAL 回读实际结果；FRAMEWORK 是外部比较入口，有决定性差别就核论文正文、笔记或实现。不要用最新轮次替代相关历版证据。", "",
    "下面只附了主会话明确给出的前 4 个文件，每个最多附末尾 8 KiB，汇总写在文件开头的可能不在附件里。这是附件的范围，不是你能读的范围：判断要用到时，按路径读全文，读结果文件里链接的原始输出和失败样例；第 5 个以后的文件只列了路径，同样按需去读。主会话一个原始结果都没给、你按路径也找不到时，才写证据不足。宿主声称已读或已测不算证据。",
    ...(options.artifact?.length
      ? options.artifact.map((file, index) => index < 4 ? sourceAttachment(project, file, fsOps) : `- \`${path.resolve(project, file)}\`（超出本次展开数量，仅列路径）`)
      : ["未提供原始结果文件或数字。"]), "",
    ...(decision ? [decision.text, ""] : []),
    ...(method ? ["## 方法设计与记录答复", "", method, ""] : []),
    "## Dove 算出的事实", "",
    "以下从轮次、EVAL 和导师笔记读取，只是记录快照，不是科研判定；记录写错时以原始结果为准。", "",
    ...computedFacts(state), "",
    ...(materials ? ["## 研究综合", "", materials, ""] : []),
    "## 宿主记录与目录（不是结论框架）", "",
    ...[".dove/install/RESEARCH_QUALITY.md", `${RESEARCH}/MENTOR_NOTES.md`].map((file) => `- ${describe(project, file, fsOps)}`), "",
    "EVAL、brief/result 和执行者意见用于定位材料、提出观点，不能代替原始结果；仅列路径不代表导师已读。",
    "### 最近 brief/result", "",
    ...(selected.length ? selected.map((file) => `- \`${RESEARCH}/${file}\``) : ["未读到可确认的轮次文件。"]),
    "这里只列最近两个轮号的可读说明和结果，上面另列当前及至多六个轮号的其他结果。同号按阶段分开核实。按本次判断回查历史，覆盖决定性版本与相关成败条件，用累计结果理解当前认识、发展贡献构想并判断下一项工作，具体按导师角色说明执行。", "",
    opinionAttachment(project, options.opinion, fsOps), "",
    "### 选题阶段适用的标准", "",
    `- ${describe(project, ".dove/install/TOPIC_CRITERIA.md", fsOps)}（Dove 的选题标准）`,
    `- ${describe(project, `${RESEARCH}/topics/PROJECT.md`, fsOps)}（本项目的选题设置）`, "",
    "## 论文追踪", "", ...watchSection(project, fsOps, options)
  ];
  return `${lines.join("\n")}\n`;
}
