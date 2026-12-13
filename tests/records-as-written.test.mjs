import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { parseBriefHeader, parseMethodReplyStatus, parseMethodDesign } from "../src/core/round-state.mjs";

// Records the way hosts in real projects actually wrote them.

const DESIGN = `## 方法设计
### 要解决什么问题
问题与价值：长程预测会漂移。
### 外部方法为什么不行
外部怎么做：一步监督。
### 我们的改法为什么能修
我们怎么做：多步滚动监督。
`;

test("neutral method sections preserve the argument without requiring an old failure", () => {
  const original = parseMethodDesign(DESIGN);
  const neutral = DESIGN.replace("外部方法为什么不行", "已有研究与项目基础").replace("我们的改法为什么能修", "我们的方法与依据");
  assert.deepEqual(parseMethodDesign(neutral), original);
  const partial = parseMethodDesign(neutral.replace("### 我们的方法与依据\n我们怎么做：多步滚动监督。\n", ""));
  assert.deepEqual(partial.missing, ["我们的方法与依据"]);
});

test("the user's reply counts wherever the brief put it after the design", () => {
  const afterExperiment = `${DESIGN}\n## 实验设计\n要回答的问题：多步监督能否减少漂移。\n\n## 用户答复\n\n2026-11-08 · 当前会话 · 用户选择“批准并开始（推荐）”。\n`;
  const design = parseMethodDesign(afterExperiment);
  assert.match(design.userReply, /批准并开始/u);
  assert.equal(design.change, "我们怎么做：多步滚动监督。", "later sections do not leak into the arguments");
  assert.equal(parseMethodReplyStatus(design.userReply), "answered");
  const afterOtherSections = `${DESIGN}\n## 当前不做的事\n- 不做调度。\n\n### 用户答复\n\n本人2026-11-07：“按这个设计开始实现”。\n`;
  assert.match(parseMethodDesign(afterOtherSections).userReply, /按这个设计开始实现/u);
  assert.equal(parseMethodDesign(`${DESIGN}\n## 实验设计\n对照：上一版。\n`).userReply, null, "no reply heading, no reply");
});

test("a date followed by 开始 is the start, not the due date", () => {
  const conditional = parseBriefHeader("Author: host\n对准：x\n见分晓：2026-11-08开始；数据下载完成、两条训练和评测完成后判定。\n");
  assert.deepEqual([conditional.due, conditional.start], [null, "2026-11-08"]);
  const sameDay = parseBriefHeader("Author: host\n对准：x\n见分晓：2026-10-30（开始：2026-10-30）\n");
  assert.deepEqual([sameDay.due, sameDay.start], ["2026-10-30", "2026-10-30"]);
  const usual = parseBriefHeader("Author: host\n对准：x\n见分晓：2026-11-02（2026-10-26 开始）\n");
  assert.deepEqual([usual.due, usual.start], ["2026-11-02", "2026-10-26"]);
});

test("a long research state is preserved as an original identity field", async (t) => {
  const { identityCardContext } = await import("../src/core/identity-card.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-state-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  const long = "完整公交排班工具尚未做成。".repeat(100);
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Current round: rounds/012-brief.md\nRound status: completed\nMainline: 主线\nResearch state: ${long}\n`);
  const context = identityCardContext(root);
  assert.ok(context.includes(long), "the mentor's text is still shown whole");
  assert.ok(context.includes(`Research state: ${long}`));
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 主线\nResearch state: 短的研究状态。\n");
  assert.ok(identityCardContext(root).includes("Research state: 短的研究状态。"));
});

test("a framework written before the mainline was stopped sends no positioning", async (t) => {
  const { currentPositioning, frameworkContext } = await import("../src/core/framework.mjs");
  const { parseCardHeader } = await import("../src/core/topic-selection.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-stale-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  const record = path.join(root, ".dove/research/FRAMEWORK.md");
  fs.writeFileSync(record, "## 现有做法的框架\n几步\n\n## 我们的定位\n主要改动层：模型或表示\n");
  fs.utimesSync(record, new Date("2026-11-01T12:00:00Z"), new Date("2026-11-01T12:00:00Z"));
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Previous mainline: 到第 53 轮，2026-11-05 用户叫停\nMainline: 选题中\n");
  assert.equal(currentPositioning(root), null);
  assert.match(frameworkContext(root), /写于上一条主线（2026-11-05 叫停）之前，定位不再适用/u);
  fs.utimesSync(record, new Date("2026-11-06T12:00:00Z"), new Date("2026-11-06T12:00:00Z"));
  assert.equal(currentPositioning(root), "主要改动层：模型或表示", "a record rewritten after the stop is the new one");
  assert.equal(parseCardHeader("- 风险取向：探索\n").position, "探索");
  assert.equal(parseCardHeader("- 定位：稳健\n").position, "稳健", "older cards still read");
});

test("card labels with long notes and reply headings with dates", async (t) => {
  const { identityCardContext, cardField } = await import("../src/core/identity-card.mjs");
  const { summarizeProject } = await import("../src/core/dashboard-data.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-labels-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  const card = "- **Mainline（主线，2026-11-03本人要求按本次目的重写）**：源站报到目标班次的匹配\n- **Research state（科研现状，导师2026-11-05原文）**：第 4 轮新增结构没有成立。\n";
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), card);
  assert.equal(cardField(card, "Mainline"), "源站报到目标班次的匹配");
  assert.ok(identityCardContext(root).includes(card.trim().split("\n")[1]), "the original label, provenance and field text stay together");
  const summary = summarizeProject(root);
  assert.equal(summary.mainline, "源站报到目标班次的匹配");
  assert.equal(summary.researchState, "第 4 轮新增结构没有成立。");
  assert.match(parseMethodDesign(`${DESIGN}\n### 用户答复（2026-11-07）\n本人：“按这个设计开始实现”。\n`).userReply, /开始实现/u);
});

test("old result records stay readable without a derived failure-account checklist", async (t) => {
  const { inspectRoundState } = await import("../src/core/round-state.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-oldresult-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/rounds/018-brief.md"), "Author: host\n对准：x\n");
  const result = path.join(root, ".dove/research/rounds/018-result.md");
  fs.writeFileSync(result, "判定：未兑现\n实测：0/1\n");
  fs.utimesSync(result, new Date("2026-10-30T12:00:00Z"), new Date("2026-10-30T12:00:00Z"));
  const write = (status) => fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Current round: rounds/018-brief.md\nRound status: ${status}\nMainline: 主线\n`);
  for (const status of ["completed", "ongoing"]) {
    write(status);
    const state = inspectRoundState(root);
    assert.equal(Object.hasOwn(state, "chainGaps"), false);
    assert.equal(Object.hasOwn(state.currentRound.result, "failureMissing"), false);
    assert.equal(state.currentRound.result.verdictKind, "missed");
    assert.equal(state.currentRound.result.actual.text, "0/1");
    assert.equal(state.currentRound.result.file, "rounds/018-result.md");
  }
});

test("hooks that run another copy of Dove become this project's task for the host", async (t) => {
  const { prepareHostMigration, HOST_MIGRATION_PENDING_PATH } = await import("../src/core/host-migration.mjs");
  const { PACKAGE_VERSION } = await import("../src/core/package-metadata.mjs");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-hookcli-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  const installed = path.join(base, "installed");
  const copy = path.join(root, ".tools/node_modules/dove");
  for (const directory of [path.join(root, ".claude"), path.join(copy, "bin"), path.join(installed, "bin"), path.join(base, "config/dove")]) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(copy, "package.json"), JSON.stringify({ name: "dove", version: "3.5.6" }));
  fs.writeFileSync(path.join(copy, "bin/dove-package.mjs"), "");
  fs.mkdirSync(path.join(root, ".tools/node_modules/.bin"), { recursive: true });
  fs.symlinkSync("../dove/bin/dove-package.mjs", path.join(root, ".tools/node_modules/.bin/dove"));
  fs.writeFileSync(path.join(installed, "bin/dove"), "");
  fs.writeFileSync(path.join(base, "config/dove/settings.json"), JSON.stringify({ hostMigration: true }));
  const settings = (value) => fs.writeFileSync(path.join(root, ".claude/settings.json"), JSON.stringify({ env: { PATH: value } }));
  const options = { packageVersion: PACKAGE_VERSION, packageRoot: installed, env: { XDG_CONFIG_HOME: path.join(base, "config") } };
  settings(`${path.join(root, ".tools/node_modules/.bin")}:${path.join(installed, "bin")}:/usr/bin`);
  const entries = prepareHostMigration(root, options);
  const pending = entries.find((entry) => entry.relativePath === HOST_MIGRATION_PENDING_PATH)?.content ?? "";
  assert.match(pending, /这个项目另有一项：\n- 刚装的是 Dove [\d.]+，但这个项目的钩子实际调用的是 .*\.tools\/node_modules\/\.bin\/dove（Dove 3\.5\.6）/u);
  assert.match(pending, /查清是什么让钩子找到它，改成调用新装的这份；改不了就告诉用户/u);
  for (const entry of entries) fs.mkdirSync(path.dirname(path.join(root, entry.relativePath)), { recursive: true }), fs.writeFileSync(path.join(root, entry.relativePath), entry.content);
  assert.deepEqual(prepareHostMigration(root, options), [], "registered once");
  settings(`${path.join(installed, "bin")}:/usr/bin`);
  const after = prepareHostMigration(root, options);
  assert.ok(after.every((entry) => entry.relativePath !== HOST_MIGRATION_PENDING_PATH), "fixed: no new task, only the record");
});
