import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observeGuidance, renderObservation } from "../scripts/observe-guidance.mjs";

test("observation windows count numbers and keep every stage's own outcome and elapsed time", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-observation-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ".dove/research/rounds");
  fs.mkdirSync(dir, { recursive: true });
  for (const [number, stage, date] of [[74, "a", 11], [74, "b", 12], [75, "a", 15], [75, "b", 13], [76, "a", 16]]) {
    const prefix = path.join(dir, `0${number}-${stage}`);
    fs.writeFileSync(`${prefix}-brief.md`, `见分晓：2026-11-20（开始：2026-11-${date}）\n`);
    if (number !== 75 || stage !== "b") fs.writeFileSync(`${prefix}-result.md`, `判定：未兑现\n实测：${stage}\n结果证据：真实评测\n实测时间：2026-11-15\n产物：${stage}.csv`);
  }
  fs.writeFileSync(path.join(dir, "../PRACTICE.md"), "- 2026-11-14 · 跑偏 · 原话：“改变完整结果” · 错在哪：调局部 · 以后：看整体\n");
  const observe = () => observeGuidance(root, { fromRound: 75, count: 1, expected: "看完整结果", now: Date.parse("2026-11-20") });
  const partial = observe();
  assert.deepEqual(partial.before.map((row) => row.round), [74, 74]);
  assert.deepEqual(partial.after.map((row) => row.slug), ["a", "b"]);
  assert.deepEqual(partial.after.map((row) => row.artifact), ["a.csv", null]);
  assert.equal(partial.observedFinishedRounds, 0);
  assert.equal(partial.corrections.after.length, 1, "use the earliest explicit start, not stage order");
  fs.writeFileSync(path.join(dir, "075-b-result.md"), "判定：兑现\n结果证据：真实评测\n实测：B_ONLY\n实测时间：2026-11-14\n产物：b.csv");
  const done = observe();
  assert.equal(done.observedFinishedRounds, 1);
  assert.deepEqual(done.after.map((row) => row.daysToReportedResult), [0, 1]);
  assert.match(renderObservation(done), /075-b-result\.md\n判定：兑现\n实测：B_ONLY/u);
  fs.writeFileSync(path.join(dir, "75-b-result.md"), "判定：未兑现\n");
  const ambiguous = observe();
  assert.equal(ambiguous.observedFinishedRounds, 0);
  assert.match(renderObservation(ambiguous), /未能确认（rounds\/075-b-result\.md、rounds\/75-b-result\.md）\n判定、实测和用时未知/u);
});

test("observation uses explicit dates and reported measurements, with sourced corrections and mentor follow-through", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-observation-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    "rounds/001-brief.md": "见分晓：2026-10-03（开始：2026-10-01）\n对准：完整输出\n",
    "rounds/001-result.md": "判定：未兑现\n实测：未测；只有内部检查\n实测时间：2026-10-03\n",
    "rounds/002-brief.md": "见分晓：2026-10-08（开始：2026-10-05）\n对准：完整输出与真实评测\n",
    "rounds/002-result.md": "判定：兑现\n结果证据：真实评测\n实测：验证集 RMSE 0.42\n评测：dev 100例，v2\n产物：[结果](../../../out/result.json)\n实测时间：2026-10-07T12:00:00Z\n\n## 导师建议落实\n导师建议先跑完整输出；已跑dev，见[结果](../../../out/result.json)。\n",
    "rounds/003-brief.md": "见分晓：2026-10-12（开始：2026-10-09）\n",
    "rounds/003-result.md": "判定：兑现\n实测：计划明天评测\n实测时间：2026-10-10\n",
    "PRACTICE.md": "- 2026-10-02 · 跑偏 · 原话：“回到完整目标” · 错在哪：只做局部 · 以后：跑完整输出\n- 2026-10-06 · 跑偏 · 原话：“又只修局部了” · 错在哪：重复偏离 · 以后：先测完整输出\n",
    "MENTOR_NOTES.md": "## 2026-10-05\n先跑完整输出。\n"
  };
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, ".dove/research", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const readBefore = () => Object.keys(files).map((name) => fs.readFileSync(path.join(root, ".dove/research", name), "utf8"));
  const original = readBefore();
  const report = observeGuidance(root, { fromRound: 2, expected: "更早取得完整结果", now: Date.parse("2026-10-12T12:00:00Z") });
  assert.equal(report.before[0].daysToReportedResult, null, "an engineering-only result supplies no real-result time");
  assert.equal(report.after[0].daysToReportedResult, 2);
  assert.equal(report.after[1].daysToReportedResult, null, "forecast stays unmeasured despite a date");
  assert.equal(report.after[0].evaluation, "dev 100例，v2");
  assert.match(report.after[0].mentorFollowThrough, /已跑dev/u);
  assert.equal(report.corrections.recurringTopics.length, 1);
  assert.match(renderObservation(report), /又只修局部了/u);
  assert.deepEqual(readBefore(), original, "observation never changes research");
  assert.deepEqual(fs.readdirSync(path.join(root, ".dove/research")).sort(), ["MENTOR_NOTES.md", "PRACTICE.md", "rounds"]);
});

test("observation leaves missing history, dates and corrections unknown instead of using mtimes or zero", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-observation-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/rounds/001-brief.md"), "对准：真实结果\n");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/001-result.md"), "判定：兑现\n实测：F1 12\n");
  const report = observeGuidance(root, { fromRound: 1, expected: "结果更快" });
  assert.equal(report.after[0].daysToReportedResult, null);
  assert.equal(report.corrections.after, null);
  assert.equal(report.corrections.recurringTopics, null);
  assert.equal(report.mentorNotes, null);
  assert.match(renderObservation(report), /计划 2 轮，目前有判定 1 轮/u);
  assert.throws(() => observeGuidance(root, { fromRound: 1 }), /--expect/u);
  assert.throws(() => observeGuidance(root, { fromRound: NaN, expected: "x" }), /正整数/u);
});

test("correction windows stop at the next round and remain unknown when its start is missing", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-observation-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const research = path.join(root, ".dove/research");
  fs.mkdirSync(path.join(research, "rounds"), { recursive: true });
  fs.writeFileSync(path.join(research, "rounds/001-brief.md"), "见分晓：2026-10-03（开始：2026-10-01）\n");
  fs.writeFileSync(path.join(research, "rounds/002-brief.md"), "见分晓：2026-10-08（开始：2026-10-05）\n");
  const nextBrief = path.join(research, "rounds/003-brief.md");
  fs.writeFileSync(nextBrief, "对准：后续工作\n");
  fs.writeFileSync(path.join(research, "PRACTICE.md"), [
    "- 2026-10-02 · 跑偏 · 原话：“回到完整目标” · 错在哪：只做局部 · 以后：跑完整输出",
    "- 2026-10-06 · 跑偏 · 原话：“先测完整输出” · 错在哪：重复偏离 · 以后：先测完整输出",
    "- 2026-10-09 · 跑偏 · 原话：“这是后续轮次” · 错在哪：重复偏离 · 以后：先测完整输出"
  ].join("\n"));
  const options = { fromRound: 2, count: 1, expected: "更早取得完整结果", now: Date.parse("2026-10-12T12:00:00Z") };
  const unknown = observeGuidance(root, options);
  assert.equal(unknown.corrections.before.length, 1);
  assert.equal(unknown.corrections.after, null, "a later round without a start must not extend the window to today");
  assert.equal(unknown.corrections.recurringTopics, null);

  fs.writeFileSync(nextBrief, "见分晓：2026-10-12（开始：2026-10-09）\n");
  const bounded = observeGuidance(root, options);
  assert.deepEqual(bounded.corrections.after.map((entry) => entry.date), ["2026-10-06"]);
  assert.equal(bounded.corrections.recurringTopics.length, 1);
});
