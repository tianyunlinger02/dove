#!/usr/bin/env node
// Read existing research records to review a guidance change. No model,
// experiment, project writes or transcript collection is started here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openRootedFilesystem } from "../src/core/rooted-filesystem.mjs";
import { groupRoundNumbers, readProjectRecord } from "../src/core/round-files.mjs";
import { inspectRoundState, ACTUAL_LABELS } from "../src/core/round-state.mjs";
import { parsePractice } from "../src/core/practice.mjs";

const DAY = 86400000;
const RESEARCH = ".dove/research";

function started(group) {
  const dates = group?.map((stage) => day(stage.brief?.start));
  return dates?.length && dates.every(Number.isFinite) ? Math.min(...dates) : null;
}

function day(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value ?? "")) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

// Explicit dates are used at calendar-day precision. File mtimes are never
// presented as experiment time: a result file may have been copied or edited.
function resultDate(result) {
  const value = result?.measuredAt;
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:$|T)/u.test(value)) return null;
  if (value.length > 10 && !Number.isFinite(Date.parse(value))) return null;
  return day(value.slice(0, 10));
}

export function observeGuidance(project, { fromRound, count = 2, expected, now = Date.now() }) {
  if (!Number.isSafeInteger(fromRound) || fromRound < 1 || !Number.isSafeInteger(count) || count < 1) throw new Error("轮次和观察数量必须是正整数。");
  if (!String(expected ?? "").trim()) throw new Error("请用 --expect 写明本次指导改动希望改变的实际行动。");
  const workspace = openRootedFilesystem(project);
  if (!workspace.tryLstat(RESEARCH)?.isDirectory()) throw new Error("项目没有研究记录。");
  const root = workspace.root;
  // Include one later number for the correction boundary, not the whole archive.
  const state = inspectRoundState(root, { now, selectRounds(pairs) {
    const groups = groupRoundNumbers(pairs).reverse();
    const pivot = groups.filter(([stage]) => stage.number < fromRound).length;
    return groups.slice(Math.max(0, pivot - count), pivot + count + 1).flat();
  } });
  const groups = groupRoundNumbers(state.rounds).reverse();
  const before = groups.filter(([stage]) => stage.number < fromRound);
  const later = groups.slice(before.length);
  const after = later.slice(0, count);
  const practiceText = readProjectRecord(workspace, `${RESEARCH}/PRACTICE.md`, fs, Infinity)?.text ?? null;
  const practice = parsePractice(practiceText ?? "");
  const cut = started(after[0]);
  const next = later[count];
  const start = started(before[0]);
  const today = day(new Date(now).toISOString().slice(0, 10));
  // Only an open-ended window runs through today. If a later round exists
  // but its start is unknown, its corrections cannot be assigned safely.
  const end = next ? started(next) : today + DAY;
  const row = (round) => {
    const begun = day(round.brief?.start);
    const measured = resultDate(round.result);
    const timingKnown = round.result?.actualKind === "reported" && begun !== null && measured !== null && measured >= begun && measured <= today;
    return {
      round: round.number, slug: round.slug, key: round.key,
      brief: round.brief?.file ?? null, result: round.result?.file ?? null,
      briefSources: round.briefSources, resultSources: round.resultSources,
      verdict: round.result?.verdict ?? null,
      target: round.brief?.target ?? null, started: round.brief?.start ?? null,
      actualKind: round.result?.actualKind ?? null, actual: round.result?.actual?.text ?? null,
      evaluation: round.result?.evaluation ?? null, artifact: round.result?.artifact ?? null,
      measuredAt: round.result?.measuredAt ?? null,
      daysToReportedResult: timingKnown ? (measured - begun) / DAY : null,
      mentorFollowThrough: round.result?.mentorFollowThrough ?? null
    };
  };
  const corrections = (lower, upper) => {
    if (practiceText === null || lower === null || upper === null || upper <= lower) return null;
    return practice.filter((entry) => {
      const recorded = day(entry.date);
      return recorded !== null && recorded >= lower && recorded < upper;
    });
  };
  const beforeCorrections = corrections(start, cut);
  const afterCorrections = corrections(cut, end);
  const beforeTopics = new Set((beforeCorrections ?? []).map((entry) => entry.topic));
  const recurrence = afterCorrections === null || beforeCorrections === null ? null
    : afterCorrections.filter((entry) => beforeTopics.has(entry.topic));
  return {
    project: root, expected: String(expected).trim(), fromRound, requestedRounds: count,
    generatedAt: new Date(now).toISOString(),
    before: before.flat().map(row), after: after.flat().map(row),
    observedFinishedRounds: after.filter((group) => group.every((stage) => stage.result?.verdict && !stage.unreadableBrief)).length,
    corrections: { source: `${RESEARCH}/PRACTICE.md`, before: beforeCorrections, after: afterCorrections, recurringTopics: recurrence },
    mentorNotes: readProjectRecord(workspace, `${RESEARCH}/MENTOR_NOTES.md`, fs, 0) ? `${RESEARCH}/MENTOR_NOTES.md` : null,
    limitations: [
      "仅汇总已有记录，未启动模型或研究；已报告实测不等于核验了原始产物或完整目标。",
      "以当前主线上的不同轮号计数，同号分阶段列出；各阶段均有判定才计一次，不据此推定整轮结论。",
      "前后窗口以开始日期划分，后续轮次缺开始日期时不推测纠正归属。",
      "用时按开始日期与实测时间作日粒度计算；缺日期或日期矛盾为未知，不用文件修改时间补猜。",
      "纠正来自 PRACTICE 的已记录条目；同主题复现是待核查线索，缺记录不等于零纠正。同日多轮无法按日期归属。",
      "导师建议落实保留结果文件的原文，需对照导师笔记及实际产物；没有该节不表示建议未落实。",
      "用户或外部模型直接介入、任务难度和资源变化需人工核对；报告不作因果归因或自动通过判定。"
    ]
  };
}

export function renderObservation(report) {
  const lines = ["# Dove 指导改动观察", "", `项目：${report.project}`, `希望改变的行动：${report.expected}`,
    `从第 ${report.fromRound} 轮开始观察；计划 ${report.requestedRounds} 轮，目前有判定 ${report.observedFinishedRounds} 轮。`, ""];
  for (const [title, rows] of [["改动前", report.before], ["改动后", report.after]]) {
    lines.push(`## ${title}`, "");
    if (!rows.length) lines.push("尚无记录。", "");
    for (const row of rows) {
      const unknown = (files, absent) => files ? `未能确认（${files.join("、")}）` : absent;
      lines.push(`### 第 ${row.round} 轮${row.slug ? `（${row.slug}）` : ""}`, "", `目标：${row.target ?? (row.briefSources ? "未知" : "未记录")}`,
        `记录：${row.brief ?? unknown(row.briefSources, "无说明")} → ${row.result ?? unknown(row.resultSources, "无结果文件")}`);
      if (!row.result) {
        lines.push("判定、实测和用时未知。", "");
        continue;
      }
      lines.push(`判定：${row.verdict ?? "未记录"}`,
        `实测：${row.actual ?? "未记录"}（${ACTUAL_LABELS[row.actualKind]}）；实测时间：${row.measuredAt ?? "未记录"}`,
        `评测：${row.evaluation ?? "查看结果原文"}；产物：${row.artifact ?? "查看结果原文"}`,
        `开始至记录中实测：${row.daysToReportedResult === null ? "未知" : `${row.daysToReportedResult} 天（日粒度）`}`,
        "", "导师建议落实（记录原文）：", "", row.mentorFollowThrough ?? "未单列；请对照导师笔记、轮次改动和实际产物。", "");
    }
  }
  lines.push("## 纠正与落实", "", `来源：${report.corrections.source}`);
  for (const [label, entries] of [["改动前", report.corrections.before], ["改动后", report.corrections.after]]) {
    lines.push(`${label}：${entries === null ? "记录或日期不足，未知" : `记录了 ${entries.length} 条纠正`}`);
    for (const entry of entries ?? []) lines.push(`- ${entry.date} · ${entry.topic} · ${entry.quote ?? "未记原话"} · 已定做法：${entry.next ?? "未记录"}`);
  }
  lines.push("", `改动后与前段同主题的纠正：${report.corrections.recurringTopics === null ? "未知" : report.corrections.recurringTopics.length}；需读原话判断是否同一错误。`,
    `导师笔记：${report.mentorNotes ?? "未找到"}`, "", "## 判断与后续", "",
    "待对照产物回答：下一步实际做法变了吗；真实结果是否更早得到；同类纠正是否复现；导师建议是否落实或有据不采纳。记录不够时继续观察正常获准工作，不为验收另开实验。", "",
    ...report.limitations.map((line) => `- ${line}`), "");
  return lines.join("\n");
}

function main(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!["--project", "--from-round", "--rounds", "--expect", "--format"].includes(key) || !argv[i + 1]) throw new Error(`无效参数：${key}`);
    options[key] = argv[i + 1];
  }
  if (!options["--project"] || !options["--from-round"]) throw new Error("用法：node scripts/observe-guidance.mjs --project <root> --from-round <N> --expect <希望改变的行动> [--rounds 2] [--format json|md]");
  if (options["--format"] && !["json", "md"].includes(options["--format"])) throw new Error("--format 只支持 json 或 md。");
  const report = observeGuidance(options["--project"], { fromRound: Number(options["--from-round"]), count: Number(options["--rounds"] ?? 2), expected: options["--expect"] });
  console.log(options["--format"] === "json" ? JSON.stringify(report, null, 2) : renderObservation(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
