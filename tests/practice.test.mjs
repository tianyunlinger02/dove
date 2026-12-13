import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { parsePractice, practiceContext, readPractice, PRACTICE_PATH } from "../src/core/practice.mjs";
import { experienceContext } from "../src/core/experience.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";

const PRACTICE = [
  "# 做法更正",
  "",
  "- 2026-10-20 · 说人话 · 原话：“还是一股实验报告的味道” · 错在哪：摘要堆数字 · 以后：摘要先讲发现，数字进表格",
  "- 2026-10-25 · 写稿和图 · 原话：“写稿的人自己检查，查不出自己的行话” · 错在哪：只查编译、页数和数字 · 以后：交付前做冷读终检",
  "- 2026-10-24 · 跑偏、换成别的问题 · 原话：“又跑偏了” · 以后：先对照主线再动手",
  "- 2026-10-22 · 随手记 · 原话：“…” · 以后：其他做法",
  ""
].join("\n");

function project(t, practice = PRACTICE) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-practice-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  if (practice !== null) fs.writeFileSync(path.join(root, PRACTICE_PATH), practice);
  return root;
}

function contextOptions(root) {
  const home = path.join(root, "home");
  return { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
}

test("practice corrections retain their date, topic, source and applicability", () => {
  const entries = parsePractice(PRACTICE);
  assert.deepEqual(entries.map((entry) => entry.date), ["2026-10-25", "2026-10-24", "2026-10-22", "2026-10-20"]);
  assert.equal(entries[0].quote, "“写稿的人自己检查，查不出自己的行话”");
  assert.equal(entries[0].next, "交付前做冷读终检");
  const context = practiceContext(entries);
  for (const entry of entries) {
    const line = context.split("\n").find((value) => value.startsWith(`- ${entry.date}`));
    for (const value of [entry.topic, entry.quote, entry.next]) assert.ok(line.includes(value));
  }
  const scoped = parsePractice("- 2026-11-20 · testing · 原话：source quote · 适用：paper handoff · 以后：cold read\n");
  assert.equal(scoped[0].scope, "paper handoff");
  assert.ok(practiceContext(scoped).includes("paper handoff"));
  const annotated = parsePractice("- 2026-11-14 · 中途看真实任务结果 · 原话（本人）：“现在跑出来的中间结果咋样” · 以后：长训练中途看样例\n");
  assert.equal(annotated[0].source, "user");
  assert.ok(annotated[0].quote.includes("（本人）"));
  assert.ok(annotated[0].quote.includes("现在跑出来的中间结果咋样"));
  assert.equal(parsePractice("- 2026-11-20 · topic · 以后：do something")[0].source, "unknown", "a source-free correction is not promoted to the user speaking");
  assert.equal(practiceContext([]), "");
});

test("review findings and reflection lessons share the file without crowding out the user's corrections", () => {
  const reviews = Array.from({ length: 6 }, (_, index) => `- 2026-11-0${index + 1} · 评测 · 复核：rounds/01${index}-result.md · 错在哪：分母没固定 · 以后：每版固定分母第${index}次`);
  const entries = parsePractice([PRACTICE, ...reviews, "- 2026-11-08 · 选题 · 反思：reflections/2026-11-08-选题.md · 以后：先查公开起点"].join("\n"));
  assert.deepEqual([...new Set(entries.map((entry) => entry.source))].sort(), ["check", "reflection", "user"]);
  assert.equal(entries.find((entry) => entry.source === "check").review, "rounds/015-result.md");
  const context = practiceContext(entries, 5);
  for (const entry of entries.filter((entry) => entry.source === "user")) assert.ok(context.includes(entry.next));
  const lines = context.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(lines.length, 6, "four user corrections and at most two other lessons");
  for (const entry of entries.filter((entry) => entry.source !== "user").slice(0, 2)) {
    const line = lines.find((value) => value.startsWith(`- ${entry.date}`));
    assert.ok(line.includes(entry.review ?? entry.reflection));
    assert.ok(line.includes(entry.topic) && line.includes(entry.next));
  }
});

test("session start after compaction and every user message bring the corrections back", (t) => {
  const root = project(t);
  const compact = sessionStartOutput({ hook_event_name: "SessionStart", source: "compact" }, null, contextOptions(root));
  assert.ok(compact.hookSpecificOutput.additionalContext.includes(PRACTICE_PATH));
  const prompt = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "看看显存还够不够", session_id: "s" }, { version: "test" }, contextOptions(root));
  assert.ok(prompt.hookSpecificOutput.additionalContext.includes(parsePractice(PRACTICE)[0].next));
  const empty = project(t, null);
  assert.equal(sessionStartOutput({ hook_event_name: "SessionStart", source: "compact" }, null, contextOptions(empty)).hookSpecificOutput.additionalContext.includes(parsePractice(PRACTICE)[0].next), false);
});

test("a starting context gets the user's core needs, a refresh notice and original corrections without extracting mentor lines", (t) => {
  const root = project(t);
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Current round: rounds/003-brief.md\nRound status: ongoing\n");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/003-brief.md"), "Author: mentor\n对准：数据与评价\n\n一句话：固定测试集分母，重新评测。\n");
  fs.writeFileSync(path.join(root, ".dove/research/MENTOR_NOTES.md"), [
    "## 长期意图（2026-10-20）",
    "### 核心需求",
    "- 模型学会从零散站报恢复完整时刻表（用户 9 月原话）",
    "### 约束",
    "- 不手填各站时刻（10-23）",
    "### 其他判断",
    "主线和指标对得上。",
    "## 2026-10-21 导师笔记",
    "- 可迁移（数据与评价）：测试集分母必须固定，失败留在分母里。",
    ""
  ].join("\n"));
  fs.mkdirSync(path.join(root, ".dove/install"), { recursive: true });
  const own = Array.from({ length: 31 }, (_, index) => `- 2026-10-2${index < 15 ? 2 : 3} 0${index % 9}:1${index % 6} · 本人 · 第 ${index} 条要求`).join("\n");
  fs.writeFileSync(path.join(root, ".dove/install/USER_ORIGINALS.md"), `# 用户本人原话汇总\n\n${own}\n`);
  // The hook refreshes the originals summary from transcripts first, so the count is read directly here.
  const experience = experienceContext(root, contextOptions(root));
  assert.ok(experience.includes("2026-10-20") && experience.includes("31"));
  for (const host of ["codex", "pi", "dsh"]) {
    const projected = experienceContext(root, { ...contextOptions(root), host });
    assert.equal(projected, experience, "the same collected source count is not relabeled by the consuming host");
  }
  const context = sessionStartOutput({ hook_event_name: "SessionStart", source: "compact" }, null, contextOptions(root)).hookSpecificOutput.additionalContext;
  assert.ok(context.includes("2026-10-20") && context.includes("MENTOR_NOTES.md"));
  assert.ok(context.includes("模型学会从零散站报恢复完整时刻表（用户 9 月原话）"));
  assert.ok(context.includes("不手填各站时刻（10-23）"));
  assert.doesNotMatch(context, /主线和指标对得上/u, "only the two sections a host carries");
  assert.ok(context.includes(PRACTICE_PATH));
  assert.ok(!context.includes("测试集分母必须固定，失败留在分母里。"), "mentor notes are not exported as raw experience recommendations");
  const startup = sessionStartOutput({ hook_event_name: "SessionStart", source: "startup" }, null, contextOptions(root)).hookSpecificOutput.additionalContext;
  assert.match(startup, /用户的核心需求与约束/u, "a new session starts from them too");
});

test("readPractice reads PRACTICE.md files larger than 512 KB without silently dropping user corrections", (t) => {
  const filler = Array.from({ length: 1800 }, (_, i) => `- 2026-11-01 · 评测 · 复核：rounds/${i}-result.md · 错在哪：${"冗长复核过程记录".repeat(30)} · 以后：统一分母-${i}`).join("\n");
  const large = `# 做法更正\n\n- 2026-12-10 · 主线 · 原话：“保留用户核心纠正” · 以后：不因文件变大丢失纠正\n${filler}\n`;
  assert.ok(Buffer.byteLength(large, "utf8") > 550 * 1024);
  const root = project(t, large);
  const entries = readPractice(root);
  assert.equal(entries.find((e) => e.source === "user")?.quote, "“保留用户核心纠正”");
  assert.ok(practiceContext(entries).includes("不因文件变大丢失纠正"));
});

