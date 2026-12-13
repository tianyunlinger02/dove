import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { renderDashboardHtml } from "../src/cli/dashboard-server.mjs";
import { parseFrameworkPlain } from "../src/core/framework-plain.mjs";

function projection() {
  const tree = ["数据", "输入", "模型", "输出", "训练", "评价"].map((name) => ({ name, label: name, text: `${name}的说明`, children: [] }));
  tree[2].children.push({ name: "RAW_ALIGN.py", label: "班次对齐", text: "把站报与计划表配对", assumption: "同一车次", children: [{ name: "RAW_MATCH", label: "站序匹配", text: "按站序找记录", children: [] }] });
  const ours = structuredClone(tree);
  ours[2].children[0].marker = "replace";
  ours[2].children[0].replaces = [["模型", "RAW_ALIGN.py", "RAW_MATCH"]];
  return parseFrameworkPlain(JSON.stringify({
    systems: [{ name: "RAW_SYSTEM", label: "公交到站预测", tree, ours }],
    works: [{ name: "一个外部方法", kind: "external", system: "RAW_SYSTEM", paths: [["模型", "RAW_ALIGN.py", "RAW_MATCH"], ["模型", "RAW_ALIGN.py"]], how: "按站序配对", result: "站报覆盖率80%" }],
    positioning: "我们改变站报配对的方法",
    selection: { landscape: "已有方法格局", gaps: [], candidates: [] }
  }));
}

function browser() {
  let html = "", details = [];
  const view = {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      for (const item of details) item.isConnected = false;
      details = [...value.matchAll(/<details data-candidate-key="([^"]*)"( open)?>/gu)].map((match) => ({
        dataset: { candidateKey: match[1].replace(/&quot;/gu, '"').replace(/&#39;/gu, "'").replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&') },
        open: Boolean(match[2]), isConnected: true, listeners: {},
        addEventListener(event, listener) { this.listeners[event] = listener; }
      }));
    },
    querySelectorAll(selector) { return selector === '[data-candidate-key]' ? details : []; },
    querySelector: () => null
  };
  const buttons = new Map();
  const button = (selector, dataset) => {
    const item = { dataset, click: null, addEventListener: (event, fn) => { item.click = fn; } };
    buttons.set(selector, [item]);
    return item;
  };
  const panel = { dataset: { fwPanel: "/project" }, querySelectorAll: (selector) => buttons.get(selector) ?? [] };
  const list = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const picker = { innerHTML: "" };
  const timers = new Map();
  const context = vm.createContext({
    document: { getElementById: (id) => ({ view, list, picker })[id], querySelectorAll: () => view.innerHTML.includes('data-fw-panel=') ? [panel] : [] },
    root: "/project", value: projection(), data: { projects: [] }, topics: { projects: [] }, selected: "/project", mode: "topics", CAN_EDIT: false,
    topicsRequest: null, topicsTimer: null, location: { reload: () => assert.fail("unexpected login failure") },
    fetch: () => assert.fail("unexpected request"),
    setTimeout: (fn) => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: (id) => timers.delete(id)
  });
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("async function loadTrends"));
  vm.runInContext(section, context);
  vm.runInContext('topics.projects = [{root, name:"项目", plain:null, history:null, frameworkPlain:value}];', context);
  return { context, button, view, list, eval: (text) => vm.runInContext(text, context) };
}

function visible(html) {
  return html.replace(/<[^>]+>/gu, "");
}

test("topic interactions use canonical paths but every visible path and relation uses human labels", () => {
  const page = browser();
  const work = page.button("[data-fw-work]", { fwWork: "0" });
  page.eval("renderTopics();");
  work.click();
  assert.deepEqual(JSON.parse(page.eval("JSON.stringify(frameworkStates.get(root).path)")), ["模型", "RAW_ALIGN.py"]);
  assert.match(visible(page.view.innerHTML), /模型 › 班次对齐 › 站序匹配/u);
  assert.doesNotMatch(visible(page.view.innerHTML), /RAW_ALIGN|RAW_SYSTEM|RAW_MATCH/u);
  page.eval('saveFrameworkState(root, {...frameworkStates.get(root), view:"ours", path:["模型"], work:null}); renderTopics();');
  assert.match(visible(page.view.innerHTML), /替代：模型 › 班次对齐 › 站序匹配/u);
  assert.doesNotMatch(visible(page.view.innerHTML), /RAW_ALIGN|RAW_SYSTEM|RAW_MATCH/u);
});

test("a detailed projection still displays and responds to work clicks after a broken work is discarded", () => {
  const value = JSON.parse(fs.readFileSync(new URL("./fixtures/framework-plain-transit.json", import.meta.url), "utf8"));
  const removedName = value.works[0].name;
  const remaining = value.works[1];
  value.works[0].paths = [["模型", "不存在"]];
  value.selection = { landscape: "此示例没有候选比较材料", gaps: [], candidates: [] };
  const page = browser();
  page.context.value = parseFrameworkPlain(JSON.stringify(value));
  const work = page.button("[data-fw-work]", { fwWork: "0" });
  page.eval("topics.projects[0].frameworkPlain = value; renderTopics();");
  let text = visible(page.view.innerHTML);
  assert.ok(page.view.innerHTML.includes(remaining.name), "unselected work names appear in hover titles");
  assert.ok(!page.view.innerHTML.includes(removedName));
  assert.match(text, /根据公交车已过站点预测后续各站到站时间/u);
  work.click();
  text = visible(page.view.innerHTML);
  assert.ok(text.includes(remaining.name));
  assert.ok(text.includes(remaining.how));
  assert.ok(text.includes(remaining.result));
  assert.ok(!text.includes(removedName));
});

test("missing frameworks have no graph controls or bindings", () => {
  for (const value of [null, { systems: [], works: [], selection: { landscape: "待比较的方向", gaps: [], candidates: [] } }]) {
    const page = browser();
    const path = page.button("[data-fw-path]", { fwPath: "[]" });
    page.context.value = value;
    page.eval("topics.projects[0].frameworkPlain = value; renderTopics();");
    assert.doesNotMatch(page.view.innerHTML, /data-fw-panel=|data-fw-path=|data-fw-filter=|class="framework-flow"|class="framework-training"/u);
    assert.equal(path.click, null);
    if (value) assert.ok(page.view.innerHTML.includes(value.selection.landscape));
  }
});

test("positioning remains visible without systems or candidates and does not create missing-material warnings", () => {
  const page = browser();
  page.context.value = {
    systems: [], works: [],
    positioning: "Route–Schedule Matching 将站报和运行计划按班次配对，而非只看站点名称。<科学假设>",
    selection: { landscape: "Dynamic Time Warping 与 Linear Assignment 在配对顺序的约束上有所不同。", gaps: [], candidates: [] }
  };
  page.eval("topics.projects[0].frameworkPlain = value; renderTopics();");
  assert.match(page.view.innerHTML, /class="history-origin research-positioning reading"/u);
  assert.match(page.view.innerHTML, /Route–Schedule Matching/u);
  assert.match(page.view.innerHTML, /&lt;科学假设&gt;/u);
  assert.ok(page.view.innerHTML.includes(page.context.value.selection.landscape));
  assert.doesNotMatch(page.view.innerHTML, /尚无研究框架|选题材料尚未整理|没有可供比较|data-fw-panel=|candidate-comparison/u);
  page.context.value.selection = null;
  page.eval("renderTopics();");
  assert.match(page.view.innerHTML, /Route–Schedule Matching/u, "positioning is independent of the selection comparison as well as the graph");
  assert.doesNotMatch(page.view.innerHTML, /尚未整理|尚无研究框架/u);
});

test("positioning and comparisons precede the graph and stay single when selecting nodes or our work", () => {
  const page = browser();
  const positioning = "Route–Schedule Matching 对齐站报与运行计划，在同名站点出现多次时保留停站顺序。";
  page.context.value.positioning = positioning;
  page.context.value.works[0].kind = "ours";
  const work = page.button("[data-fw-work]", { fwWork: "0" });
  const node = page.button("[data-fw-node]", { fwNode: encodeURIComponent(JSON.stringify(["模型", "RAW_ALIGN.py"])) });
  page.eval("renderTopics();");
  for (const interact of [() => {}, () => node.click({ target: { closest: () => null } }), () => work.click()]) {
    interact();
    const html = page.view.innerHTML;
    assert.equal(html.split(positioning).length - 1, 1);
    assert.ok(html.indexOf(positioning) < html.indexOf('data-fw-panel='));
    assert.ok(html.indexOf(page.context.value.selection.landscape) < html.indexOf('data-fw-panel='));
    assert.doesNotMatch(html, /选题材料尚未整理|没有可供比较的候选方向/u);
  }
  assert.match(visible(page.view.innerHTML), /按站序配对|站报覆盖率80%/u);
});

test("same-publication topic metadata appears once above positioning, comparison and diagram", () => {
  const page = browser();
  const at = "2026-11-29T10:00:00Z";
  const project = page.context.topics.projects[0];
  project.plain = { at, stale: true, answer: { doing: "项目当前做法。", progress: "项目当前认识。", decisionState: "unknown" } };
  project.history = { at, complete: true, sourceChanged: true, stale: true, synthesis: "项目综合正文不在选题重复。" };
  Object.assign(project.frameworkPlain, { at, sourceChanged: true, stale: "主线变化" });
  page.eval("renderTopics();");
  const html = page.view.innerHTML;
  assert.equal(html.split(new Date(at).toLocaleString("zh-CN")).length - 1, 1);
  assert.equal(html.split("材料已变化，待更新").length - 1, 1);
  assert.equal(html.split("框架属于上一条主线").length - 1, 1);
  assert.match(html, /class="framework-panel stale"/u);
  assert.ok(html.indexOf("材料已变化，待更新") < html.indexOf(project.frameworkPlain.positioning));
  assert.doesNotMatch(html, /项目当前做法|项目当前认识|项目综合正文不在选题重复/u);
  assert.ok(page.list.innerHTML.includes(project.plain.answer.doing));
  assert.doesNotMatch(page.list.innerHTML, /整理于|材料已变化/u);
});

test("a temporary empty state does not erase the saved deep path, system or filters", () => {
  const page = browser();
  page.eval('saveFrameworkState(root, {system:0,path:["模型","RAW_ALIGN.py"],view:"ours",work:0,node:["模型","RAW_ALIGN.py"],show:{external:false,candidate:true,ours:true}}); renderFramework(value, {root}); renderFramework(null, {root});');
  const saved = JSON.parse(page.eval("JSON.stringify(frameworkStates.get(root))"));
  assert.deepEqual(saved.path, ["模型", "RAW_ALIGN.py"]);
  assert.equal(saved.view, "ours");
  assert.equal(saved.show.external, false);
  const html = page.eval("renderFramework(value,{root})");
  assert.match(visible(html), /班次对齐/u);
});

test("a stale projection keeps its diagram and path without claiming any background task", () => {
  const page = browser();
  page.eval('value.sourceChanged = true; value.at = "2026-11-10T10:00:00Z"; saveFrameworkState(root, {system:0,path:["模型","RAW_ALIGN.py"],view:"ours",work:null,node:null,show:{external:true,candidate:true,ours:true}}); renderTopics();');
  const text = visible(page.view.innerHTML);
  assert.ok(text.includes(new Date("2026-11-10T10:00:00Z").toLocaleString("zh-CN")));
  assert.match(text, /材料已变化，待更新/u);
  assert.doesNotMatch(text, /整理中|正在重新整理|正在更新/u);
  assert.match(text, /班次对齐/u);
  assert.doesNotMatch(text, /先显示固定六框/u);
  assert.deepEqual(JSON.parse(page.eval("JSON.stringify(frameworkStates.get(root).path)")), ["模型", "RAW_ALIGN.py"]);
});

test("display cleanup removes accidental links and files from model prose without changing canonical paths", () => {
  const page = browser();
  const work = page.button("[data-fw-work]", { fwWork: "0" });
  page.eval('value.systems[0].label += " diagnostics/secret.py"; value.systems[0].tree[2].children[0].label += " FRAMEWORK.md"; value.systems[0].tree[2].children[0].text += " `rounds/001-result.md`"; value.systems[0].tree[2].children[0].assumption += " [相同车次](https://example.invalid/private)"; value.works[0].name += " diagnostics/secret.py"; value.works[0].how += " `config/settings.json`"; value.works[0].result += " data/results.csv"; value.positioning += " FRAMEWORK.md"; renderTopics();');
  assert.doesNotMatch(visible(page.view.innerHTML), /secret|FRAMEWORK|001-result|example.invalid|settings.json|results.csv/u);
  work.click();
  assert.deepEqual(JSON.parse(page.eval("JSON.stringify(frameworkStates.get(root).path)")), ["模型", "RAW_ALIGN.py"]);
  assert.match(visible(page.view.innerHTML), /按站序配对/u);
  assert.match(visible(page.view.innerHTML), /站报覆盖率80%/u);
  assert.doesNotMatch(visible(page.view.innerHTML), /secret|FRAMEWORK|001-result|example.invalid|settings.json|results.csv/u);
});

test("candidate comparison shows ideas, differences, evidence and tradeoffs before optional assumptions and risks", () => {
  const page = browser();
  const candidates = [["candidate-joint", "联合排班"], ["candidate-composition", "分段计时"], ["candidate-domain", "跨线参照"]].map(([key, name], index) => ({
    key, name, idea: `${name}的实质改法 <约束>`, difference: `与近邻的贡献差别 ${index}`,
    evidence: `依据 ${index}：当前只有局部实测。`, assumptions: `前提 ${index}：不同车次停站顺序一致。`,
    risk: `风险 ${index}：完整未见数据上可能不成立 <img src=x onerror=alert(1)>。`,
    verdict: `取舍 ${index}：保留比较，不宣称成果。`, status: "记录为推荐，尚未见用户选定"
  }));
  page.context.candidates = candidates;
  page.eval('value.selection = {landscape:"已有方法格局",gaps:["完整任务缺口"],candidates}; saveFrameworkState(root, {system:0,path:["模型","RAW_ALIGN.py"],view:"ours",work:null,node:null,show:{external:false,candidate:true,ours:true}}); renderTopics();');
  const cards = [...page.view.innerHTML.matchAll(/<article class="candidate-card">([\s\S]*?)<\/article>/gu)].map((match) => match[1]);
  assert.equal(cards.length, candidates.length);
  for (const [index, card] of cards.entries()) {
    const [main, detail] = card.split(/<details\b[^>]*><summary>前提与风险<\/summary>/u);
    const candidate = candidates[index];
    assert.ok(main.includes(candidate.name));
    assert.ok(main.includes(candidate.idea.replace('<', '&lt;').replace('>', '&gt;')));
    assert.ok(main.includes(candidate.difference));
    assert.ok(main.includes(candidate.verdict));
    assert.ok(main.includes(candidate.status), "recommendation is still the recorded status, not a user selection");
    assert.ok(main.includes(candidate.evidence));
    assert.ok(!main.includes(candidate.assumptions));
    assert.ok(!main.includes(candidate.risk));
    assert.ok(!detail.includes(candidate.evidence));
    assert.ok(detail.includes(candidate.assumptions));
    assert.ok(detail.includes(candidate.risk.replace('<', '&lt;').replace('>', '&gt;')));
    assert.doesNotMatch(card, /<img\b|<details[^>]*\bopen\b/u);
    assert.equal(card.match(/class="history-field"/gu)?.length, 5, "all scientific content remains available, with only assumptions and risks folded");
  }
  const state = JSON.parse(page.eval('JSON.stringify(frameworkStates.get(root))'));
  assert.equal(state.system, 0);
  assert.deepEqual(state.path, ["模型", "RAW_ALIGN.py"]);
  assert.equal(state.view, "ours");
  assert.equal(state.show.external, false);
  assert.deepEqual(JSON.parse(page.eval('JSON.stringify(value.systems[0].ours[2].children[0].replaces)')), [["模型", "RAW_ALIGN.py", "RAW_MATCH"]]);
});

test("candidate details keep stable per-project reading state through polling and framework redraws", async () => {
  const page = browser();
  const firstRoot = page.context.root;
  const secondRoot = '/other/project"<&';
  const first = { key: 'candidate-joint"<&', name: "同名候选", idea: "联合推理。", evidence: "局部实测。", assumptions: "对应可辨。", risk: "全量效果未知。", verdict: "待比较。", status: "尚未选定。" };
  const second = { ...first, key: "candidate-composition", idea: "组合推理。" };
  page.context.value.selection = { landscape: "格局", gaps: [], candidates: [first, second] };
  const work = page.button("[data-fw-work]", { fwWork: "0" });
  const detail = (root, key) => page.view.querySelectorAll('[data-candidate-key]').find((item) => item.dataset.candidateKey === JSON.stringify([root, key]));
  page.eval("renderTopics();");
  assert.equal(detail(firstRoot, first.key).open, false);
  assert.equal(detail(firstRoot, second.key).open, false);
  const original = detail(firstRoot, first.key);
  original.open = true;
  // Capture actual DOM state even if the browser has not delivered toggle yet.
  const snapshot = structuredClone(page.context.topics);
  let requests = 0;
  page.context.fetch = async () => { requests += 1; return { ok: true, json: async () => structuredClone(snapshot) }; };
  await page.eval("loadTopics();");
  assert.equal(requests, 1);
  assert.equal(detail(firstRoot, first.key).open, true, "an unchanged topics response does not fold the reading panel");
  assert.equal(detail(firstRoot, second.key).open, false, "equal display names do not share state");
  original.open = false;
  original.listeners.toggle();
  await page.eval("loadTopics();");
  assert.equal(detail(firstRoot, first.key).open, true, "a detached queued toggle cannot replace the live state");
  const candidates = page.context.topics.projects[0].frameworkPlain.selection.candidates;
  candidates.reverse();
  candidates.find((candidate) => candidate.key === first.key).name = "重新命名的候选";
  page.eval("renderTopics();");
  assert.equal(detail(firstRoot, first.key).open, true, "renaming and reordering preserve candidate identity");
  assert.equal(detail(firstRoot, second.key).open, false);
  detail(firstRoot, first.key).open = false;
  detail(firstRoot, second.key).open = true;
  detail(firstRoot, second.key).listeners.toggle();
  work.click();
  assert.deepEqual(JSON.parse(page.eval("JSON.stringify(frameworkStates.get(root).path)")), ["模型", "RAW_ALIGN.py"]);
  assert.equal(detail(firstRoot, first.key).open, false, "closing is captured before a framework-triggered redraw");
  assert.equal(detail(firstRoot, second.key).open, true);
  const other = { root: secondRoot, name: "另一个项目", frameworkPlain: structuredClone(page.context.topics.projects[0].frameworkPlain) };
  page.context.topics.projects.push(other);
  page.context.selected = secondRoot;
  page.eval("renderTopics();");
  assert.equal(detail(secondRoot, first.key).open, false);
  assert.equal(detail(secondRoot, second.key).open, false, "the same opaque key in another project stays independent");
  detail(secondRoot, first.key).open = true;
  detail(secondRoot, first.key).listeners.toggle();
  page.context.selected = firstRoot;
  page.eval("renderTopics();");
  assert.equal(detail(firstRoot, first.key).open, false);
  assert.equal(detail(firstRoot, second.key).open, true);
  page.context.selected = secondRoot;
  page.eval("renderTopics();");
  assert.equal(detail(secondRoot, first.key).open, true);
  assert.equal(detail(secondRoot, second.key).open, false);
  detail(secondRoot, first.key).open = false;
  detail(secondRoot, first.key).listeners.toggle();
  page.eval("renderTopics();");
  assert.equal(detail(secondRoot, first.key).open, false, "deliberately closing remains closed");
});

test("topic polling has one in-flight request and stops scheduling after leaving topics", async () => {
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("async function loadTopics()"), script.indexOf("async function loadTrends()"));
  let resolve;
  let calls = 0;
  let renders = 0;
  const timers = new Map();
  const context = vm.createContext({
    mode: "topics", topics: null, topicsRequest: null, topicsTimer: null,
    location: { reload: () => assert.fail("unexpected login failure") },
    renderTopics: () => { renders += 1; },
    fetch: () => { calls += 1; return new Promise((done) => { resolve = done; }); },
    setTimeout: (fn) => { timers.set(1, fn); return 1; },
    clearTimeout: (id) => timers.delete(id)
  });
  vm.runInContext(section, context);
  const first = vm.runInContext("loadTopics()", context);
  const second = vm.runInContext("loadTopics()", context);
  assert.equal(calls, 1);
  resolve({ ok: true, json: async () => ({ projects: [] }) });
  await Promise.all([first, second]);
  assert.equal(renders, 1);
  assert.equal(timers.size, 1);
  vm.runInContext('mode="overview"; stopTopicsPolling();', context);
  assert.equal(timers.size, 0);
  const late = vm.runInContext("loadTopics()", context);
  resolve({ ok: true, json: async () => ({ projects: [] }) });
  await late;
  assert.equal(renders, 1);
  assert.equal(timers.size, 0);
});
