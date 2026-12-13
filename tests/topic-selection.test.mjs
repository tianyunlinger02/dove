import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { parseCardHeader, readTopicCriteriaInfo, readTopics, startTopicSelection } from "../src/core/topic-selection.mjs";
import { prepareDream, saveDream } from "../src/core/dream.mjs";

function setup(t) {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "dove-topics-"));
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"), TMPDIR: path.join(base, "tmp") };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  const root = path.join(base, "project");
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, env, root };
}

test("topic selection follows Dove's installed standard and keeps only project settings in the project", (t) => {
  const { root } = setup(t);
  const standard = fs.readFileSync(new URL("../docs/TOPIC_CRITERIA.md", import.meta.url), "utf8");
  const version = standard.match(/^版本：第(\d+)版$/mu)?.[1];
  assert.ok(version, "the canonical standard declares its version");
  const info = readTopicCriteriaInfo();
  assert.deepEqual([info.present, info.source, info.version], [true, "dove", version]);
  const topics = startTopicSelection(root);
  assert.equal(topics.started, true);
  assert.deepEqual(topics.criteria, info, "before installation the bundled standard applies");
  assert.equal(fs.existsSync(path.join(root, ".dove/research/topics/CRITERIA.md")), false, "the project keeps no copy of the standard");
  fs.mkdirSync(path.join(root, ".dove/install"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/install/TOPIC_CRITERIA.md"), "# 选题标准\n\n第29版。\n");
  assert.equal(readTopics(root).criteria.version, "29", "the copy Dove installed in the project is the one in use");
  const readme = fs.readFileSync(path.join(root, ".dove/research/topics/README.md"), "utf8");
  assert.ok(readme.includes(".dove/install/TOPIC_CRITERIA.md"));
  assert.ok(readme.includes("头部前 40 行"));
  for (const field of ["一句话", "缺口", "改在哪", "来源机制", "对应关系", "成立前提", "近邻差别", "最大风险", "改进自", "评审结论", "修改焦点", "最强反对", "评审依据"]) {
    assert.ok(readme.includes(`${field}：`));
  }
  assert.ok(readme.includes("RESEARCH_QUALITY.md"));
  const project = fs.readFileSync(path.join(root, ".dove/research/topics/PROJECT.md"), "utf8");
  assert.match(project, /用户原话.*日期\/出处/u);
  assert.match(project, /明确.*不重复确认.*未知.*待用户确认.*暂定.*不把记录当批准/u);
  assert.match(project, /只读\/设计讨论.*资源.*宿主权限.*仍适用/u);
});

test("readTopics distinguishes missing, unstarted and started projects without hiding the framework", (t) => {
  const { root } = setup(t);
  const missing = path.join(root, "does-not-exist");
  fs.writeFileSync(path.join(root, ".dove/research/FRAMEWORK.md"), "## 现有做法的框架\n- 数据：真实数据\n");
  const unstarted = readTopics(root);
  assert.equal(unstarted.exists, true);
  assert.equal(unstarted.started, false);
  assert.deepEqual(unstarted.framework.systems[0].tree.slice(0, 6).map((node) => node.name), ["数据", "输入", "模型", "输出", "训练", "评价"]);
  assert.deepEqual(readTopics(missing), { exists: false, started: false, framework: null });
  assert.throws(() => startTopicSelection(missing), /项目目录不存在/u);
  startTopicSelection(root);
  assert.equal(readTopics(root).started, true);
});

test("card headers expose seven candidate columns and the adversarial verdict", () => {
  const card = parseCardHeader(`# 方向甲
状态：推荐
- **阶段**：三
定位：平衡
一句话：让反馈决定何时改变结构
缺口：现有方法保留了不适合当前约束的结构假设
改在哪：模型 › 结构更新决策
- **来源机制：** [P1] 的分解机制在原问题中保留全局约束
对应关系：原问题的模块对应这里的结构片段
成立前提：局部反馈足以识别全局约束变化
近邻差别：[P2] 只修改固定结构内的参数
最大风险：局部反馈无法辨别结构变化
改进自：C1；补充来源机制及成立条件
评审结论：修改
修改焦点：依据
最强反对：现有证据尚不能证明该条件在目标问题成立
评审依据：[P1] 第三节仅覆盖固定约束，需要核实其边界

## 详细论证
正文……`);
  assert.deepEqual(card, {
    title: "方向甲",
    status: "推荐",
    stage: "三",
    position: "平衡",
    summary: "让反馈决定何时改变结构",
    gap: "现有方法保留了不适合当前约束的结构假设",
    frame: "模型 › 结构更新决策",
    source: "[P1] 的分解机制在原问题中保留全局约束",
    mapping: "原问题的模块对应这里的结构片段",
    assumptions: "局部反馈足以识别全局约束变化",
    novelty: "[P2] 只修改固定结构内的参数",
    risk: "局部反馈无法辨别结构变化",
    improves: "C1；补充来源机制及成立条件",
    verdict: "修改",
    focus: "依据",
    objection: "现有证据尚不能证明该条件在目标问题成立",
    reviewEvidence: "[P1] 第三节仅覆盖固定约束，需要核实其边界"
  });
});

test("card headers preserve explicit text without deriving decisions or reading retired fields", () => {
  assert.deepEqual(parseCardHeader(), {});
  assert.deepEqual(parseCardHeader("# 新能力候选\n状态：候选\n一句话：由共同表示产生一致输出\n\n## 完整做法\n正文说明问题价值、计算与依据。"), {
    title: "新能力候选", status: "候选", summary: "由共同表示产生一致输出"
  }, "a candidate needs no gap, migration or review fields to be indexed");
  assert.deepEqual(parseCardHeader("# 旧卡\n状态：候选\n六点：问题 满足｜创新 不满足"), { title: "旧卡", status: "候选" });
  const card = parseCardHeader("# 简卡\r\n一句话: 想法\r\n修改焦点：   \r\n评审结论：否掉（来源不支持迁移）\r\n评审结论：留下\r\nconstructor：不读取\r\n__proto__：不读取");
  assert.deepEqual(card, { title: "简卡", summary: "想法", verdict: "否掉（来源不支持迁移）" });
  assert.deepEqual(parseCardHeader(`${"\n".repeat(40)}评审结论：留下`), {}, "Only the first forty header lines feed the dashboard");
});

test("the topics API serves the same published research batch as dashboard without exposing raw cards or framework", async (t) => {
  const { createDashboardActions } = await import("../src/cli/dashboard-actions.mjs");
  const { renderDashboardHtml, startDashboardServer } = await import("../src/cli/dashboard-server.mjs");
  const { collectDashboard, readProjectDocument } = await import("../src/core/dashboard-data.mjs");
  const { changeRegisteredProjects } = await import("../src/core/project-registry.mjs");
  const { base: fixtureRoot, env, root } = setup(t);
  const bare = path.join(fixtureRoot, "bare");
  fs.mkdirSync(bare);
  const missing = path.join(root, "missing-registered-project");
  startTopicSelection(root);
  startTopicSelection(bare);
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 让完整结构适应约束变化\nCore capability: 从反馈推断结构关系\n");
  fs.writeFileSync(path.join(root, ".dove/research/topics/cards/01-a.md"), "# 方向甲\n状态：候选\n阶段：一\n定位：探索\n一句话：甲\n缺口：待正文核实\n来源机制：待阅读\n对应关系：待说明\n成立前提：待核实\n近邻差别：待比较\n最大风险：前提不成立\n");
  fs.writeFileSync(path.join(root, ".dove/research/topics/stage1-问题池.md"), "# 问题池\n");
  assert.deepEqual(readTopics(root).documents, ["topics/PROJECT.md", "topics/README.md", "topics/stage1-问题池.md"]);
  assert.match(readProjectDocument(root, "topics/cards/01-a.md").text, /方向甲/u);
  assert.equal(readProjectDocument(root, "topics/../IDENTITY.md"), null);
  assert.equal(readProjectDocument(root, "topics/cards/../../IDENTITY.md"), null);
  fs.appendFileSync(path.join(root, ".dove/research/topics/cards/01-a.md"), "\n## 内部原卡\nRAW_CARD_PRIVATE_MARKER，只有候选假设，尚无实证。\n");
  const source = "topics/cards/01-a.md";
  const projected = {
    systems: [], works: [], positioning: "尚未选定方向，需要核实来源和成立条件",
    selection: {
      landscape: "现有材料尚不足以完整比较领域方法格局。",
      gaps: ["固定结构可能限制适用范围，但缺少直接近邻比较。"],
      candidates: [{ source, references: [source], name: "比较结构变化的方向", idea: "尝试改变原来的结构假设", difference: "与近邻的差别尚待比较", evidence: "现有卡片只有假设，尚缺论文或实测支持", assumptions: "成立条件尚待核实", risk: "核心前提可能不成立", verdict: "尚未记录评审结论", status: "记录为候选，不表示用户已经选定" }]
    }
  };
  const options = { env, refreshOriginals: false };
  const fetchOriginal = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    assert.equal(new URL(url).hostname, "127.0.0.1", "only the local dashboard fixture may receive requests");
    return fetchOriginal(url, init);
  });
  const originals = readTopics(root).documents.concat(source).map((file) => [file, fs.readFileSync(path.join(root, ".dove/research", file), "utf8")]);
  changeRegisteredProjects([root, bare, missing], [], { env });
  const prepared = prepareDream(root, options);
  const material = JSON.parse(fs.readFileSync(prepared.materials, "utf8"));
  const framework = JSON.parse(fs.readFileSync(material.views.framework, "utf8"));
  const current = JSON.parse(fs.readFileSync(material.views.current, "utf8"));
  const currentAnswer = {
    kind: "page", lead: "形成了候选思路，还需要与近邻方法比较。", goal: "让完整结构适应约束变化。",
    path: [{ title: "研究如何用反馈调整计算结构", result: "尚未选定方向" }],
    card: {
      doing: "研究如何用反馈调整计算结构，使输出适应约束变化。",
      latest: "形成了改变结构假设的候选思路，现有依据还不能区分它与近邻方法。",
      next: "建议先比较近邻处理变化约束的完整做法，再确定方法设计。"
    },
    decisionState: "unknown", decision: "缺少用户对候选方向的选择。"
  };
  assert.match(framework.facts.selection.sources.find((item) => item.id === source).text, /RAW_CARD_PRIVATE_MARKER/u, "the native task receives the complete source, not just card headers");
  fs.writeFileSync(prepared.resultFile, JSON.stringify({
    baseVersion: material.baseVersion, sourcesKey: material.sourcesKey,
    synthesis: "候选方向尝试让反馈改变计算结构，以适应约束变化；现有材料还需要与近邻做具体比较。", history: null, experiences: [],
    views: { current: { key: current.key, answer: currentAnswer }, framework: { key: framework.key, answer: projected } }
  }));
  const saved = saveDream(root, prepared.resultFile, options);
  assert.equal(saved.status, "saved", JSON.stringify(saved));
  assert.equal(saved.views.framework.status, "saved");
  for (const [file, text] of originals) assert.equal(fs.readFileSync(path.join(root, ".dove/research", file), "utf8"), text, "projection never rewrites research records");
  const actions = createDashboardActions({ env, packageOptions: options });
  const server = await startDashboardServer({ collect: () => collectDashboard({ ...options, projects: [root] }), listRoots: () => [root, bare, missing], readDocument: readProjectDocument, actions, port: 0 });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const overview = await (await fetch(`${base}/api/topics`)).json();
    assert.deepEqual(overview.criteria, readTopicCriteriaInfo());
    const byRoot = new Map(overview.projects.map((item) => [item.root, item]));
    assert.deepEqual([...byRoot.keys()].sort(), [bare, missing, root].sort());
    assert.equal(Object.hasOwn(byRoot.get(root), "cards"), false, "internal topic cards are not sent to the mentor page");
    assert.equal(byRoot.get(bare).frameworkPlain, null);
    assert.equal(byRoot.get(missing).frameworkPlain, null);
    const project = byRoot.get(root);
    assert.equal(Object.hasOwn(project, "framework"), false, "the topic API does not expose the raw framework");
    assert.deepEqual(Object.keys(project).sort(), ["root", "name", "plain", "history", "frameworkPlain"].sort());
    assert.deepEqual(project.plain.answer, currentAnswer);
    assert.equal(project.plain.at, saved.core.at);
    assert.equal(project.history.at, saved.core.at);
    assert.equal(project.frameworkPlain.at, saved.core.at);
    assert.equal(project.plain.stale, false);
    assert.equal(project.history.stale, false);
    const dashboard = await (await fetch(`${base}/api/dashboard`)).json();
    const dashboardProject = dashboard.projects.find((item) => item.root === root);
    for (const field of ["plain", "history", "frameworkPlain"]) assert.deepEqual(dashboardProject[field], project[field], `${field} comes from the same publication in both APIs`);
    assert.equal(dashboard.projects.some((item) => item.root === bare), false, "topics keeps its broader registered project scope");
    assert.deepEqual(project.frameworkPlain.systems, [], "candidates without FRAMEWORK retain an empty interactive framework");
    assert.deepEqual(project.frameworkPlain.selection.gaps, projected.selection.gaps);
    assert.equal(project.frameworkPlain.selection.candidates[0].idea, projected.selection.candidates[0].idea);
    assert.match(project.frameworkPlain.selection.candidates[0].status, /候选.*不表示用户已经选定/u);
    assert.equal(project.frameworkPlain.sourceChanged, false);
    assert.equal(Object.hasOwn(project.frameworkPlain, "refreshing"), false);
    assert.doesNotMatch(JSON.stringify(overview), /RAW_CARD_PRIVATE_MARKER|topics\/cards\/|"references"|"documents"|"plainStatus"|"framework"/u);
    fs.appendFileSync(path.join(root, ".dove/research/topics/cards/01-a.md"), "\n新增的依据需要重整\n");
    const waiting = await (await fetch(`${base}/api/topics`)).json();
    const previous = waiting.projects.find((item) => item.root === root).frameworkPlain;
    assert.equal(previous.at, project.frameworkPlain.at);
    assert.equal(previous.sourceChanged, true);
    assert.deepEqual(previous.selection, project.frameworkPlain.selection);
    fs.writeFileSync(path.join(root, ".dove/research/FRAMEWORK.md"), "# RAW_FRAMEWORK_PRIVATE_MARKER\n- 模型：框架实际方法\n");
    assert.doesNotMatch(JSON.stringify(await (await fetch(`${base}/api/topics`)).json()), /RAW_FRAMEWORK_PRIVATE_MARKER/u);
    const coreOnly = prepareDream(root, options);
    const nextFormat = JSON.parse(fs.readFileSync(coreOnly.format, "utf8"));
    const synthesis = "新的整体解释已形成，但本次没有完成展示。";
    fs.writeFileSync(coreOnly.resultFile, JSON.stringify({ ...nextFormat.result, synthesis }));
    const partial = saveDream(root, coreOnly.resultFile, options);
    assert.equal(partial.status, "partial");
    assert.equal(partial.core.status, "saved");
    for (const endpoint of ["topics", "dashboard"]) {
      const response = await (await fetch(`${base}/api/${endpoint}`)).json();
      const fresh = response.projects.find((item) => item.root === root);
      assert.equal(fresh.history.synthesis, synthesis);
      assert.equal(fresh.history.at, partial.core.at);
      assert.equal(fresh.plain, null, "no old near-term explanation is attached to new synthesis");
      assert.equal(fresh.frameworkPlain, null, "no old selection explanation is attached to new synthesis");
    }
    assert.throws(() => actions.startTopics({ root: missing }), /项目目录不存在/u);
    const refused = await fetch(`${base}/api/action`, { method: "POST", headers: { "content-type": "application/json", "x-dove-request": "1" }, body: JSON.stringify({ type: "saveTopicCriteria", text: "# 任意\n" }) });
    assert.notEqual(refused.status, 200, "the standard is revised in Dove, not saved from the dashboard");
  } finally {
    server.close();
  }
  for (const options of [{ canEdit: true }, { canEdit: true, canSignOut: true }]) {
    const html = renderDashboardHtml(options);
    assert.doesNotThrow(() => new Function(html.split("<script>")[1].split("</script>")[0]));
  }
});
