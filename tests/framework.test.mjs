import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { renderDashboardHtml } from "../src/cli/dashboard-server.mjs";
import { summarizeProject } from "../src/core/dashboard-data.mjs";
import { renderDoveOperatingManual } from "../src/core/dove-research-contract.mjs";
import { frameworkContext, parseInteractiveFramework, positioningOf, readFramework } from "../src/core/framework.mjs";
import { parseFrameworkPlain } from "../src/core/framework-plain.mjs";
import { plainStatusFacts } from "../src/core/plain-status.mjs";
import { RECORD_CHAINS } from "../src/core/round-state.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { parseCardHeader } from "../src/core/topic-selection.mjs";

const FRAMEWORK = `# 现有做法的框架与我们的定位

## 现有做法的框架

### 系统：公交到站预测
- 数据：RiverBus-A 训练；RiverBus-B 未见线路测试；按站序记录实际到站时刻
- 输入：同一车次的计划表与前段站报
- 模型：
  - 班次筛选：按线路和发车时段选参照
  - 分段时间预测：计算各站间隔
    - 停靠时间：按站点求中位数
  - 延误累加：从最后一站向后推算
  - 区间估计：给出每个站的到站时间范围
- 输出：预测时刻；对应的到站区间
- 训练：在训练集上用实际到站时刻监督
- 评价：平均绝对误差；不在留出线路上调参
共同假设（模型 › 分段时间预测）：先估计各段耗时，再把它们相加得到到站时刻。

| 工作 | 改在哪 | 怎么做 | 做到多少 | 出处 |
|---|---|---|---|---|
| 甲 | 模型 › 分段时间预测 | 时段分组 + 路段中位数 | 平均误差 1.42 分钟 | Transit Demo 2025 |
| 候选 02 | 模型 › 分段时间预测；模型 › 延误累加 | 按剩余站数拟合行程时间 | 拟议 | topics/cards/02-transit.md |
| 我们 | 模型 › 分段时间预测；模型 › 延误累加 | 一次估计到每个后续站的剩余时间 | 拟议 | |

## 我们的做法
- 模型：
  - 班次筛选：沿用
  - 整程估计（替代：分段时间预测、延误累加）：从最新站报直接预测到各站的剩余时间
  - 区间估计：改：按剩余站数分别校准区间
- 输出：沿用
- 训练：改：加入从当前站到终点的总耗时监督

## 我们的定位

状态：拟议
改在哪：模型 › 分段时间预测；模型 › 延误累加
改变的关系：不再依赖上一个站点的预测时刻
沿用的部分：班次筛选规则
`;

function project(t, { framework = FRAMEWORK, mainline = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-framework-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.mkdirSync(path.join(root, ".dove/install"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Current round: rounds/001-brief.md\nRound status: ongoing\n${mainline ? "Mainline: 公交到站预测\n" : ""}`);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/001-brief.md"), "Author: host\n对准：未见线路的完整到站时刻表\n");
  if (framework) fs.writeFileSync(path.join(root, ".dove/research/FRAMEWORK.md"), framework);
  return root;
}

function contextOptions(root) {
  const home = path.join(root, "home");
  return { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: path.join(root, "tmp") } };
}

test("the positioning is read from its own section and sent when a context starts", (t) => {
  assert.equal(positioningOf(FRAMEWORK).split("\n")[0], "状态：拟议");
  assert.doesNotMatch(positioningOf(FRAMEWORK), /共同假设|\| 甲/u, "the framework section stays out of the positioning");
  assert.equal(positioningOf("# 框架\n\n## 现有做法的框架\n几步"), null);
  const manual = renderDoveOperatingManual({ responsePolicy: [], participation: "", preferencesPath: ".dove/install/AUTHOR_PREFERENCES.md" });
  assert.ok(manual.includes("\n## 什么事归用户、什么时候停\n"), "the decision-boundary pointer resolves in the operating manual");
  const root = project(t);
  assert.match(readFramework(root).text, /\| 我们 \|/u);
  for (const source of ["startup", "compact"]) {
    const context = sessionStartOutput({ hook_event_name: "SessionStart", source }, null, contextOptions(root)).hookSpecificOutput.additionalContext;
    assert.match(context, /本项目在现有做法框架里的定位[\s\S]*改在哪：模型 › 分段时间预测/u);
    assert.ok(context.includes(positioningOf(FRAMEWORK)), "the proposed relation and the reused parts are sent with the positioning");
    assert.ok(context.includes('操作说明 .dove/install/OPERATING_MANUAL.md 的“什么事归用户、什么时候停”'));
    assert.doesNotMatch(context, /\| 甲 \|/u, "only the positioning is sent, not the whole framework");
  }
});

test("a mainline without the record writes it when the current work reaches a pause", (t) => {
  const missing = project(t, { framework: null });
  assert.match(frameworkContext(missing), /还没有 \.dove\/research\/FRAMEWORK\.md[\s\S]*告一段落时写出来/u);
  const headless = project(t, { framework: "# 框架\n\n## 现有做法的框架\n几步\n" });
  assert.match(frameworkContext(headless), /还没有“## 我们的定位”一节[\s\S]*告一段落时补上/u);
  assert.equal(frameworkContext(project(t, { framework: null, mainline: false })), "", "topic selection gets this from its own instructions");
});

test("the parser keeps fixed roots, nested paths, multi-path work and our relations", () => {
  const parsed = parseInteractiveFramework(FRAMEWORK);
  assert.equal(parsed.systems.length, 1);
  const system = parsed.systems[0];
  assert.deepEqual(system.tree.slice(0, 6).map((node) => node.name), ["数据", "输入", "模型", "输出", "训练", "评价"]);
  assert.deepEqual(system.tree.find((node) => node.name === "模型").children.map((node) => node.name), ["班次筛选", "分段时间预测", "延误累加", "区间估计"]);
  assert.equal(system.tree.find((node) => node.name === "模型").children[1].children[0].path.join(" › "), "模型 › 分段时间预测 › 停靠时间");
  assert.equal(system.tree.find((node) => node.name === "模型").children[1].assumption, "先估计各段耗时，再把它们相加得到到站时刻。");
  assert.deepEqual(parsed.works.map(({ name, kind, paths, system: workSystem }) => ({ name, kind, paths, system: workSystem })), [
    { name: "甲", kind: "external", paths: [["模型", "分段时间预测"]], system: "公交到站预测" },
    { name: "候选 02", kind: "candidate", paths: [["模型", "分段时间预测"], ["模型", "延误累加"]], system: "公交到站预测" },
    { name: "我们", kind: "ours", paths: [["模型", "分段时间预测"], ["模型", "延误累加"]], system: "公交到站预测" }
  ]);
  const ours = system.ours.find((node) => node.name === "模型").children.find((node) => node.name === "整程估计");
  assert.equal(ours.marker, "replace");
  assert.deepEqual(ours.replaces, [["模型", "分段时间预测"], ["模型", "延误累加"]]);
});

test("multiple system diagrams keep their names and assign nearby work", () => {
  const parsed = parseInteractiveFramework(`## 现有做法的框架
### 系统：检测
- 模型：检测器
| 工作 | 改在哪 | 怎么做 |
|---|---|---|
| 外部甲 | 模型 | 方案甲 |
### 系统：训练流程
- 训练：预训练后微调
| 工作 | 改在哪 | 怎么做 |
|---|---|---|
| 外部乙 | 训练 | 方案乙 |
`);
  assert.deepEqual(parsed.systems.map((system) => system.name), ["检测", "训练流程"]);
  assert.deepEqual(parsed.works.map(({ name, system }) => [name, system]), [["外部甲", "检测"], ["外部乙", "训练流程"]]);
  const malformed = parseInteractiveFramework("## 现有做法的框架\\n这里不是列表或表格");
  assert.equal(malformed.parsed, false);
  assert.equal(malformed.raw, "## 现有做法的框架\\n这里不是列表或表格");
  assert.equal(parseInteractiveFramework("").empty, true);
});

test("the project page uses mentor summaries while framework records remain internal", (t) => {
  const root = project(t);
  const summary = summarizeProject(root);
  assert.match(summary.framework.positioning, /改在哪：模型 › 分段时间预测/u);
  assert.match(plainStatusFacts(summary), /【在现有做法框架里的定位】状态：拟议/u);
  const view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const page = (framework) => {
    const p = {
      root, name: "P", mainline: "内部主线", rounds: [], progress: {}, framework,
      plain: { answer: { doing: "导师当前工作", progress: "导师可读的进展", blocker: "目前没有需要单独处理的阻塞", decision: "不需要你拍板" } }
    };
    vm.runInNewContext(`${section}\nrenderView();`, { document: { getElementById: () => view }, data: { projects: [p] }, selected: root, CAN_EDIT: false });
    return view.innerHTML;
  };
  const html = page(summary.framework);
  assert.match(html, /导师当前工作/u);
  assert.match(html, /导师可读的进展/u);
  assert.doesNotMatch(html, /研究框架|数据|输入|模型|输出|训练|评价|分段时间预测|外部 1|候选 1|我们 1|现有做法|我们的做法|替代|改在哪：/u);
  assert.doesNotMatch(page(null), /这是每个项目都有的骨架|研究框架/u);
  assert.equal(parseCardHeader("- 定位：探索\n- 改在哪：模型 › 分段时间预测\n").frame, "模型 › 分段时间预测");
  assert.equal(parseCardHeader("- 定位：探索\n- 框架定位：模型或表示 · 估算时间这一步\n").frame, "模型或表示 · 估算时间这一步");
  assert.equal(parseCardHeader("- 定位：探索\n").position, "探索", "the risk position stays its own field");
  assert.deepEqual(RECORD_CHAINS.method.slice(2, 5), ["之前试过", "改在哪", "我们怎么做"]);
});

test("the topic page shows only the human projection, without record names or raw text", (t) => {
  const root = project(t);
  const framework = parseFrameworkPlain(JSON.stringify({
    systems: [{
      name: "白话系统",
      tree: ["数据", "输入", "模型", "输出", "训练", "评价"].map((name) => ({ name, text: `${name} 的白话说明`, children: name === "模型" ? [{ name: "这个任务的组成", text: "把输入变成结果", children: [] }] : [] })),
      ours: null
    }],
    works: [{ name: "外部 1", kind: "external", paths: [["模型", "这个任务的组成"]], how: "按这个办法处理", result: "真实评测达到 80%" }],
    positioning: "我们改模型里的这个任务的组成",
    selection: { landscape: "已有方法格局", gaps: [], candidates: [] }
  }));
  const view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("async function loadTopics"));
  const p = { root, name: "P", rounds: [], plain: { answer: { doing: "导师当前工作", progress: "进展", blocker: "无", decision: "不需要你拍板" } } };
  const list = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const picker = { innerHTML: "" };
  const render = (value) => {
    vm.runInNewContext(`${section}\nrenderTopics();`, { document: { getElementById: (id) => ({ view, list, picker })[id] }, data: { projects: [p] }, topics: { projects: [{ root, name: "P", frameworkPlain: value }] }, selected: root, mode: "topics", CAN_EDIT: false });
    return view.innerHTML;
  };
  const html = render(framework);
  for (const value of ["研究框架", "数据", "输入", "模型", "输出", "训练", "评价"]) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /导师当前工作|当前目标与工作/u, "topics do not repeat project progress");
  assert.match(html, /data-fw-node=/u, "boxes with structure inside can be opened");
  assert.match(html, /外部 1/u, "work hangs on the boxes");
  assert.match(html, /模型里的这个任务的组成/u);
  assert.doesNotMatch(html, /rounds\/012-result\.md|diagnostics\/time_check\.py|FRAMEWORK\.md|topics\/cards|出处|原文|RiverBus-A/u);
  const empty = render(null);
  assert.match(empty, /<div class="note">选题与定位尚未发布。<\/div>/u);
  assert.doesNotMatch(empty, /data-fw-panel=|data-fw-node=|data-fw-filter=|class="framework-flow"|class="topic-comparison"/u);
  assert.ok(empty.includes('id="topicProject"'), "an unpublished topic view still links to the project's research history");
});
