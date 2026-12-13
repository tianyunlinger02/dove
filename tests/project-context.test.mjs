import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { projectContext } from "../src/core/project-context.mjs";
import { inspectRoundState, methodMaterialParts } from "../src/core/round-state.mjs";
import { contextSize } from "../src/core/context-budget.mjs";
import { researchMaterialParts } from "../src/core/experience.mjs";
import { PROJECT_HOST_IDS } from "../src/core/host-registry.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory, writeDerivedCache } from "../src/core/project-history.mjs";
import { DOVE_SUBAGENT_ROLES, subagentStartOutput } from "../src/core/subagent-start-hook.mjs";

const NOW = Date.parse("2026-11-10T10:00:00Z");
const SYNTHESIS = "模型还不能恢复整张时刻表，可能是同名站的顺序没有区分；该解释还需在更多线路上实测。";
const optionsFor = (root) => ({ now: NOW, env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") } });

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-context-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (relative, text, mtime) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (mtime) fs.utimesSync(file, new Date(mtime), new Date(mtime));
  };
  write(".dove/research/IDENTITY.md", "Current round: rounds/102-brief.md\nRound status: ongoing\nMainline: 从线路计划和配对 CSV 站报恢复时刻表\nMethod design: rounds/102-brief.md\nCore capability: 模型学会从零散站报恢复完整时刻表（用户原话：核心是让模型学会）\nCompletion: 测试线路每站到站误差 ≤5min\n");
  write(".dove/research/rounds/101-brief.md", "Author: host\n对准：全程到站时刻\n");
  write(".dove/research/rounds/101-result.md", "判定：未兑现\n结果证据：真实评测\n实测：全程 0/1\n", "2026-11-05T12:00:00Z");
  write(".dove/research/rounds/102-brief.md", "Author: host\n对准：全程时刻表\n\n## 方法设计\n### 要解决什么问题\n问题与价值：全程时刻缺失。\n### 外部方法为什么不行\n外部怎么做：逐站估计。\n### 我们的改法为什么能修\n我们怎么做：按班次累加。\n\n## 用户答复\n2026-11-07 用户：“按这个设计开始实现”。\n");
  write(".dove/research/rounds/102-result.md", "判定：未兑现\n结果证据：真实评测\n实测：全程 0/1，模型没有输出到站时刻字段\n", "2026-11-07T12:00:00Z");
  write(".dove/research/EVAL.md", "主指标：全程预测在时限内的班次比例（完整任务）；当前最好：0/1（第 102 轮）\n");
  write(".dove/research/PRACTICE.md", "- 2026-11-08 · 变成工程 · 原话：不要替模型手填各站时刻 · 以后：只用模型输入中提供的站报推算其余时刻\n");
  const at = new Date(NOW).toISOString();
  writeDerivedCache(root, "project-history", { schema: 2, checkedAt: at, at, synthesis: SYNTHESIS, answer: null, covered: [] }, optionsFor(root));
  write(".dove/research/CHECK_NOTES.md", "- 2026-10-01 · 很早的问题 · a.py · 修了\n- 2026-11-09 · 重复站名被误合并，跨夜班次漏计 · schedule_reader.py · 记下\n");
  return root;
}

const DESIGN_SOURCE = ".dove/research/rounds/103-brief.md";
const quoted = (text) => text.split("\n").map((line) => `> ${line}`).join("\n");

function writeDesign(root, reply) {
  const card = path.join(root, ".dove/research/IDENTITY.md");
  fs.writeFileSync(card, fs.readFileSync(card, "utf8").replace("Method design: rounds/102-brief.md", "Method design: rounds/103-brief.md"));
  fs.writeFileSync(path.join(root, DESIGN_SOURCE), `## 方法设计\n### 要解决什么问题\n未解决的问题。\n### 用户答复\nOBSOLETE_REPLY\n## 后续设计\n记录的补充。\n## 用户答复（最近一次）\n${reply}\n## 后续记录\n随后讨论。\n`);
}

function omissionOf(text) {
  return text.split("\n").find((line) => line.startsWith("这次放不下、需要时读全文：")) ?? "";
}

function assertReplyPointer(text) {
  const omission = omissionOf(text);
  assert.ok(omission.includes(DESIGN_SOURCE), "the omission points to the selected method record");
  assert.match(omission, /最后.{0,5}用户答复/u, "the pointer distinguishes the last reply section");
}

test("project context separates the record snapshot, original corrections and model research synthesis", (t) => {
  const root = project(t);
  const text = projectContext(root, optionsFor(root));
  assert.match(text, /^Dove 项目近况（.*从记录生成/u);
  assert.match(text, /记录事实快照：/u);
  assert.equal(text.split(SYNTHESIS).length, 2, "the cached synthesis is delivered once");
  assert.ok(text.indexOf(SYNTHESIS) > text.indexOf("PRACTICE.md"));
  assert.match(text, /方法有没有效看真实评测/u);
  assert.ok(text.includes("Core capability: 模型学会从零散站报恢复完整时刻表（用户原话：核心是让模型学会）"));
  assert.match(text, /结果原件：\.dove\/research\/rounds\/102-result\.md\n记录判定：未兑现。\n结果证据：真实评测\n实测：全程 0\/1，模型没有输出到站时刻字段/u);
  assert.match(text, /其他结果记录[^\n]*101-result\.md[^\n]*真实评测[^\n]*实测：全程 0\/1/u);
  assert.doesNotMatch(text, /记录里之后|结果文件最后更新|2026-11-05/u, "a file timestamp is not the measurement date or a chronology");
  assert.ok(text.includes(".dove/research/EVAL.md"));
  assert.ok(text.includes("2026-11-07 用户：“按这个设计开始实现”。"));
  assert.ok(text.includes("2026-11-08") && text.includes("不要替模型手填各站时刻") && text.includes("只用模型输入中提供的站报推算其余时刻"));
  assert.equal(text.includes("schedule_reader.py"), false, "legacy CHECK_NOTES is not a parallel active-correction broadcast");
  assert.equal(text.includes("很早的问题"), false);
  assert.doesNotMatch(text, /下一动作/u, "no derived next action that could pass for an order");
  assert.ok(contextSize(text, "claude") <= 9000);
});

test("the snapshot does not turn the recent-round window into a claim about all evaluations", (t) => {
  const root = project(t);
  for (let number = 103; number <= 116; number += 1) {
    const label = String(number).padStart(3, "0");
    fs.writeFileSync(path.join(root, `.dove/research/rounds/${label}-brief.md`), "对准：近期工作\n");
    fs.writeFileSync(path.join(root, `.dove/research/rounds/${label}-result.md`), "判定：未兑现\n结果证据：内部检查\n");
  }
  const text = projectContext(root, optionsFor(root));
  assert.ok(text.includes("102-result.md") && text.includes("模型没有输出到站时刻字段"), "an explicit result outside the numeric window is still visible");
  assert.doesNotMatch(text, /未见标注为真实评测|记录里还没有一次真实评测结果/u);
  assert.equal(text.includes("当前方法设计（"), false, "later rounds do not prove whether a particular design was evaluated");
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Current round: rounds/116-brief.md\n");
  assert.match(projectContext(root, optionsFor(root)), /未见标注为真实评测的记录；未读到不等于未测/u);
});

test("only Dove's internal roles get the snapshot, and missing records remain identifiable", (t) => {
  const root = project(t);
  assert.equal(subagentStartOutput({ hook_event_name: "SubagentStart", agent_type: "Explore" }, { ...optionsFor(root), project: root }), null);
  const output = subagentStartOutput({ hook_event_name: "SubagentStart", agent_type: "dove-check" }, { ...optionsFor(root), project: root });
  assert.equal(output.hookSpecificOutput.hookEventName, "SubagentStart");
  assert.match(output.hookSpecificOutput.additionalContext, /Dove 项目近况/u);
  assert.ok(output.hookSpecificOutput.additionalContext.includes(SYNTHESIS));
  assert.equal(output.hookSpecificOutput.additionalContext, projectContext(root, optionsFor(root)));
  const missing = projectContext(path.join(root, "nowhere"), optionsFor(root));
  assert.ok(missing.includes(".dove/research/IDENTITY.md"));
});

test("author readers recover sibling evidence and recent handoff without touching the main cursor or independent review", (t) => {
  const root = project(t);
  const research = path.join(root, ".dove/research");
  fs.writeFileSync(path.join(research, "IDENTITY.md"), "Mainline: COMPLETE_OUTPUT\nCurrent round: rounds/103-stage4b-brief.md\nRound status: ongoing\nTarget tier: TIER_MARKER\n");
  fs.writeFileSync(path.join(research, "HANDOFF.md"), "- 2026-12-09 · OMIT_OLD\n- 2026-12-10 · LATEST_DECISION\n- 2026-12-11 · RECENT_HANDOFF\n");
  fs.writeFileSync(path.join(research, "rounds/103-stage4b-brief.md"), "对准：CURRENT_TARGET\n## 方法设计\nWHY_THIS_METHOD\n");
  fs.writeFileSync(path.join(research, "rounds/103-stage4a-result.md"), "判定：未兑现\n结果证据：真实评测\n实测：A_FAILURE\n产物：A.csv\n");
  for (const phase of ["", "-stage4c", "-stage4d", "-stage4e"]) {
    fs.writeFileSync(path.join(research, `rounds/103${phase}-result.md`), `判定：方法取舍\n结果证据：内部检查\n实测：CHECK_${phase}\n`);
  }
  const fsOps = Object.create(fs);
  const cursors = [];
  for (const name of ["readFileSync", "openSync", "writeFileSync", "renameSync"]) fsOps[name] = (file, ...args) => {
    if (String(file).includes("hook-state.json")) cursors.push(file);
    return fs[name](file, ...args);
  };
  for (const host of PROJECT_HOST_IDS) {
    const options = { ...optionsFor(root), host, project: root, fsOps };
    const context = projectContext(root, options);
    assert.ok(contextSize(context, host) <= 9000);
    assert.match(context, /103-stage4b-brief\.md，进行中/u);
    assert.match(context, /其他结果记录[^\n]*103-stage4a-result\.md[^\n]*真实评测[^\n]*A_FAILURE[^\n]*A\.csv/u);
    assert.doesNotMatch(context, /OMIT_OLD|已出结果|已判定为/u);
    for (const marker of ["TIER_MARKER", "LATEST_DECISION", "RECENT_HANDOFF", "WHY_THIS_METHOD", "102-result.md", "101-result.md"]) {
      assert.ok(context.includes(marker) && context.indexOf(marker) < context.indexOf(SYNTHESIS), `${host}: ${marker}`);
    }
    for (const agent_type of DOVE_SUBAGENT_ROLES) {
      assert.equal(subagentStartOutput({ agent_type, session_id: "shared" }, options).hookSpecificOutput.additionalContext, context);
    }
    for (const agent_type of ["reviewer", "dove-review", "general-purpose", "Explore"]) {
      assert.equal(subagentStartOutput({ agent_type, session_id: "shared" }, options), null);
    }
  }
  assert.deepEqual(cursors, []);
});

test("internal role starts reuse the shared published research material after the record snapshot", (t) => {
  const root = project(t);
  const options = optionsFor(root);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(root, {
    synthesis: SYNTHESIS, history: null,
    experiences: [{ insight: "ROLE_EXPERIENCE", conditions: "ROLE_CONDITIONS", sources: [inventory.sources[0].id] }]
  }, inventory, options);
  writeDerivedCache(root, "project-history", saved, options);
  const materials = researchMaterialParts(root, options).map(({ text }) => text).join("\n\n");
  for (const host of PROJECT_HOST_IDS) {
    const scoped = { ...options, project: root, host };
    const text = projectContext(root, scoped);
    assert.ok(text.includes(materials), host);
    assert.ok(text.indexOf(materials) > text.indexOf("记录事实快照："));
    for (const agent_type of DOVE_SUBAGENT_ROLES) {
      assert.equal(subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, scoped).hookSpecificOutput.additionalContext, text, `${host}/${agent_type}`);
    }
  }
});

function writeArguments(root, paragraphs, reply = "ARGUMENT_REPLY") {
  writeDesign(root, reply);
  fs.writeFileSync(path.join(root, DESIGN_SOURCE), `## 方法设计\n${paragraphs.map(([label, text]) => `### ${label}\n${text}\n`).join("\n")}### 用户答复\n${reply}\n`);
}

test("recent facts, corrections and the independent reply precede a whole method or its exact pointer", (t) => {
  const root = project(t);
  const paragraphs = [
    ["要解决什么问题", "PROBLEM_BEGIN\n保留完整目标。\n\n  保留  空格、\t制表符和 👗。\nPROBLEM_END"],
    ["已有研究与项目基础", "BASE_BEGIN\n已有公开结果与本项目失败的条件。\nBASE_END"],
    ["我们的方法与依据", "CHANGE_BEGIN\n> 已有引文\n```md\n### 用户答复（代码示例，不是实际答复）\n```\nCHANGE_END"],
    ["计算与训练", "FLOW_BEGIN\nx → encoder(x) → decoder(z)\n#### 监督\nL = Σ_i (ŷ_i - y_i)^2\n~~~~text\n## 运行日志（示例）\n~~~\n~~~~\nFLOW_END"],
    ["部署接口", "INTERFACE_BEGIN\n输出预测和逐项置信度。\nINTERFACE_END"]
  ];
  writeArguments(root, paragraphs);
  const body = paragraphs.map(([label, text]) => `### ${label}\n${text}\n`).join("\n").trimEnd();
  const method = methodMaterialParts(inspectRoundState(root, { includeMethodBody: true }).methodDesign)[0];
  for (const host of PROJECT_HOST_IDS) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(text.includes(method.text), `${host}: one shared method material entry`);
    assert.equal(text.split(quoted(body)).length, 2, `${host}: every original line is delivered together exactly once`);
    const source = `完整做法与依据：${DESIGN_SOURCE} 的“## 方法设计”；实证：.dove/research/EVAL.md 所指的实际结果`;
    assert.ok(text.includes(source));
    assert.ok(text.indexOf("Core capability:") < text.indexOf(source));
    assert.ok(text.indexOf(source) < text.indexOf("记录事实快照："));
    assert.ok(text.indexOf("记录事实快照：") < text.indexOf(quoted(body)));
    assert.ok(text.indexOf(quoted("ARGUMENT_REPLY")) < text.indexOf(quoted(body)));
    assert.equal(omissionOf(text).includes(method.pointer), false);
  }
  const cardPath = path.join(root, ".dove/research/IDENTITY.md");
  fs.writeFileSync(cardPath, fs.readFileSync(cardPath, "utf8").replace(/^Mainline: .*$/mu, `Mainline: ${"x".repeat(630)}`));
  writeArguments(root, [...paragraphs, ["旧设计细节", `OLD_DESIGN_CANDIDATE ${"x".repeat(7200)}`]], "INDEPENDENT_CORRECTED_REPLY");
  const [longMethod, reply] = methodMaterialParts(inspectRoundState(root, { includeMethodBody: true }).methodDesign);
  for (const host of ["claude", "codex"]) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(contextSize(longMethod.text, host) < 9000, `${host}: the method by itself is not oversized`);
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(text.includes(reply.text));
    assert.ok(text.includes("实测：全程 0/1，模型没有输出到站时刻字段"));
    assert.ok(text.includes("不要替模型手填各站时刻"));
    assert.ok(omissionOf(text).includes(longMethod.pointer));
    assert.equal(text.includes("OLD_DESIGN_CANDIDATE"), false);
  }
});

test("an oversized method yields the exact source pointer and no partial paragraphs", (t) => {
  const root = project(t);
  const paragraphs = [
    ["要解决什么问题", "SMALL_PROBLEM_NOT_PARTIALLY_SENT"],
    ["计算细节", `VERY_LONG_METHOD_BEGIN\n${"研".repeat(30000)}\nVERY_LONG_METHOD_END`],
    ["我们的方法与依据", "SMALL_CHANGE_NOT_PARTIALLY_SENT"]
  ];
  writeArguments(root, paragraphs);
  const method = methodMaterialParts(inspectRoundState(root, { includeMethodBody: true }).methodDesign)[0];
  assert.ok(method.pointer.includes(`${DESIGN_SOURCE} 的“## 方法设计”`));
  for (const host of PROJECT_HOST_IDS) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(omissionOf(text).includes(method.pointer), host);
    for (const marker of ["SMALL_PROBLEM_NOT_PARTIALLY_SENT", "VERY_LONG_METHOD_BEGIN", "VERY_LONG_METHOD_END", "SMALL_CHANGE_NOT_PARTIALLY_SENT"]) assert.equal(text.includes(marker), false, `${host}: ${marker}`);
    assert.equal(text.includes(method.text.split("\n")[0]), false, "no misleading introduction to an omitted block");
    assert.ok(text.includes(quoted("ARGUMENT_REPLY")), "omitting the method does not omit the independent reply");
  }
});

test("an absent or reply-only method never revives another round's method", (t) => {
  const root = project(t);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/101-brief.md"), "## 方法设计\nOLD_METHOD_NOT_SELECTED\n");
  for (const record of ["Author: host\n", "## 方法设计\n \n", "## 方法设计\n### 用户答复\nREPLY_ONLY\n"]) {
    fs.writeFileSync(path.join(root, ".dove/research/rounds/102-brief.md"), record);
    for (const host of PROJECT_HOST_IDS) {
      const text = projectContext(root, { ...optionsFor(root), host });
      assert.equal(text.includes("OLD_METHOD_NOT_SELECTED"), false, host);
      assert.equal(text.includes("方法设计正文"), false, host);
      assert.equal(text.includes("方法设计记录（"), false, host);
      assert.equal(text.includes(quoted("REPLY_ONLY")), record.includes("REPLY_ONLY"));
    }
  }
});

test("the latest recorded reply reaches each host verbatim, independently of the facts", (t) => {
  const root = project(t);
  const reply = [
    `2026-11-24 用户：${"先对照完整任务，不要替换原问题；".repeat(12)}`,
    "",
    "  保留缩进、两个  空格和\t制表符；多语言：公交 🚌 café é。",
    "### 必须保留的计算关系",
    "站点和班次必须联合推断；不能降成事后修补。",
    "> 还需要解释验证方式。",
    "    # 缩进代码里的注释",
    "    python example.py --dry-run",
    "```md",
    "## 用户答复（只是代码块内容）",
    "保留上面的标题，不另选答复。",
    "```",
    "最后一行，结束。"
  ].join("\n");
  assert.ok(Array.from(reply).length > 90);
  writeDesign(root, reply);
  for (const host of PROJECT_HOST_IDS) {
    const options = { ...optionsFor(root), host, project: root };
    const text = projectContext(root, options);
    assert.ok(contextSize(text, host) <= 9000, host);
    const delivered = quoted(reply);
    assert.equal(text.split(delivered).length, 2, `${host}: the entire reply is quoted exactly once`);
    assert.equal(delivered.split("\n").map((line) => line.slice(2)).join("\n"), reply, `${host}: every original line is recoverable`);
    assert.ok(text.indexOf(DESIGN_SOURCE) < text.indexOf(delivered), `${host}: provenance precedes the reply`);
    assert.ok(text.indexOf("Core capability:") < text.indexOf(delivered), `${host}: identity goals stay first`);
    assert.ok(text.indexOf(delivered) < text.indexOf("记录事实快照："), `${host}: the latest reply precedes the record snapshot`);
    assert.equal(text.includes("OBSOLETE_REPLY"), false);
    assert.ok(text.includes("第 102 轮") && text.includes("第 101 轮"));
    assert.ok(text.includes("PRACTICE.md") && text.includes(SYNTHESIS));
    for (const agent_type of DOVE_SUBAGENT_ROLES) {
      const output = subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, options);
      assert.equal(output.hookSpecificOutput.additionalContext, text, `${host}/${agent_type}`);
    }
  }
});

test("different host measures either deliver the whole reply or name its last section", (t) => {
  const root = project(t);
  const reply = `UNICODE_REPLY_BEGIN\n${"研".repeat(3300)}\nUNICODE_REPLY_END`;
  const synthesis = `LONG_SYNTHESIS_BEGIN ${"研究解释。".repeat(3000)} LONG_SYNTHESIS_END`;
  const options = optionsFor(root);
  const at = new Date(NOW).toISOString();
  writeDesign(root, reply);
  writeDerivedCache(root, "project-history", { schema: 2, checkedAt: at, at, synthesis, answer: null, covered: [] }, options);
  assert.ok(contextSize(reply, "claude") < 9000);
  assert.ok(contextSize(reply, "codex") > 9000);
  for (const host of PROJECT_HOST_IDS) {
    const scoped = { ...options, host, project: root };
    const text = projectContext(root, scoped);
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(text.includes("Core capability:") && text.includes("记录事实快照：") && text.includes("PRACTICE.md"));
    assert.ok(text.includes(derivedCacheFile(root, "project-history", options.env)), `${host}: the omitted synthesis keeps its source`);
    assert.equal(text.includes("LONG_SYNTHESIS_BEGIN"), false);
    if (host === "codex") {
      assertReplyPointer(text);
      assert.equal(text.includes("UNICODE_REPLY_BEGIN"), false);
      assert.equal(text.includes("UNICODE_REPLY_END"), false);
    } else {
      assert.ok(text.includes(quoted(reply)), `${host}: the full reply takes priority over the long synthesis`);
    }
    for (const agent_type of DOVE_SUBAGENT_ROLES) {
      const output = subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, scoped);
      assert.equal(output.hookSpecificOutput.additionalContext, text, `${host}/${agent_type}`);
    }
  }
});

test("an older correction cannot crowd out the latest user reply", (t) => {
  const root = project(t);
  const reply = `LARGE_REPLY_BEGIN ${"x".repeat(5900)} LARGE_REPLY_END`;
  writeDesign(root, reply);
  fs.writeFileSync(path.join(root, ".dove/research/PRACTICE.md"), `- 2026-11-08 · 变成工程 · 原话：OLD_CORRECTION ${"x".repeat(3500)} · 以后：看真实结果\n`);
  for (const host of PROJECT_HOST_IDS) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(text.includes(quoted(reply)), `${host}: the latest user reply is whole`);
    assert.ok(text.includes("实测：全程 0/1，模型没有输出到站时刻字段"), `${host}: the recent actuals are included`);
    assert.ok(omissionOf(text).includes("做法更正 .dove/research/PRACTICE.md"));
    assert.equal(text.includes("OLD_CORRECTION"), false);
  }
});

test("an oversized reply yields an exact pointer without emitting a misleading prefix", (t) => {
  const root = project(t);
  const reply = `VERY_LONG_REPLY_BEGIN ${"x".repeat(160)}\n${"界".repeat(12000)}\nVERY_LONG_REPLY_END`;
  writeDesign(root, reply);
  for (const host of PROJECT_HOST_IDS) {
    const options = { ...optionsFor(root), host, project: root };
    const text = projectContext(root, options);
    assert.ok(contextSize(text, host) <= 9000, host);
    assertReplyPointer(text);
    assert.equal(text.includes(reply), false);
    assert.equal(text.includes(reply.slice(0, 90)), false);
    assert.equal(text.includes("VERY_LONG_REPLY_BEGIN"), false);
    assert.equal(text.includes("VERY_LONG_REPLY_END"), false);
    assert.equal(text.includes("OBSOLETE_REPLY"), false);
    for (const agent_type of DOVE_SUBAGENT_ROLES) {
      const output = subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, options);
      assert.equal(output.hookSpecificOutput.additionalContext, text, `${host}/${agent_type}`);
    }
  }
});

test("identity goals remain ahead of a reply when both cannot fit", (t) => {
  const root = project(t);
  const reply = `IDENTITY_PRIORITY_REPLY_BEGIN ${"界".repeat(2200)} IDENTITY_PRIORITY_REPLY_END`;
  writeDesign(root, reply);
  const card = path.join(root, ".dove/research/IDENTITY.md");
  const goal = `Mainline: GOAL_BEGIN ${"x".repeat(7400)} GOAL_END`;
  fs.writeFileSync(card, fs.readFileSync(card, "utf8").replace(/^Mainline: .*$/mu, goal));
  for (const host of PROJECT_HOST_IDS) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.ok(text.includes(goal), `${host}: the entire goal wins`);
    assertReplyPointer(text);
    assert.equal(text.includes("IDENTITY_PRIORITY_REPLY_BEGIN"), false);
  }
});

test("a reply beginning with ordinary negative wording is still delivered", (t) => {
  const root = project(t);
  const reply = "无论如何，班次和时刻必须共同更新。\n未必需要先做小实验。";
  writeDesign(root, reply);
  for (const host of PROJECT_HOST_IDS) {
    const text = projectContext(root, { ...optionsFor(root), host });
    assert.ok(text.includes(quoted(reply)), host);
    assert.equal(text.includes("OBSOLETE_REPLY"), false);
  }
});

test("an empty latest reply does not revive an older answer", (t) => {
  const root = project(t);
  writeDesign(root, "");
  const text = projectContext(root, optionsFor(root));
  assert.equal(text.includes("OBSOLETE_REPLY"), false);
  assert.equal(omissionOf(text).includes(DESIGN_SOURCE), false);
});

