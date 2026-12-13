import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { renderDashboardHtml, renderPaperCard, startDashboardServer } from "../src/cli/dashboard-server.mjs";

const paper = {
  id: "2610.04074", title: "Source & mechanism", url: "https://arxiv.org/abs/2610.04074",
  abstract: "A source mechanism's assumptions and results.", authors: ["First Author", "Second Author"],
  published: "2026-10-08", reasons: ["标题含「mechanism」"]
};

test("paper cards lead with the Chinese takeaway and keep retrieval reasons as secondary evidence", () => {
  const line = "用来源机制回答一个具体问题。";
  const html = renderPaperCard({ ...paper, line });
  assert.ok(html.indexOf(line) < html.indexOf("标题含"));
  assert.match(html, /<details class="abs">.*<summary>.*<\/summary>/u);
  assert.match(html, /Source &amp; mechanism/u);
  assert.match(html, /mechanism&#39;s assumptions/u);
  assert.match(html, /First Author、Second Author/u);
  const pending = renderPaperCard(paper);
  assert.match(pending, /<div class="takeaway">[^<]+<\/div>/u);
  assert.ok(!pending.includes('<div class="takeaway">标题含'));
});

test("mentor impact takeaways override stale digest lines without changing source metadata", () => {
  const html = renderPaperCard({ ...paper, line: "旧摘要" }, { line: "按摘要修正的一句话", note: "可作比较", file: "watch/impact-2026-10-15.md" });
  assert.match(html, /按摘要修正的一句话/u);
  assert.ok(!html.includes("旧摘要"));
  assert.match(html, /可作比较/u);
  assert.match(html, /2610\.04074/u);
});

test("topic presentation uses the candidate projection and omits project progress and raw records", () => {
  const view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const list = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const picker = { innerHTML: "" };
  const script = renderDashboardHtml({ canEdit: true }).split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("async function loadTopics()"));
  const root = "/memory/project";
  const project = {
    root, name: "Project",
    plain: { answer: { doing: "导师可读的当前工作", progress: "导师可读的进展", blocker: "目前没有需要单独处理的阻塞", decision: "不需要你拍板" } }
  };
  const context = {
    topics: {
      criteria: { present: true },
      projects: [{ exists: true, started: true, root, name: "Project", cards: [{ title: "内部候选", gap: "内部缺口", source: "内部来源", verdict: "内部评审", file: "topics/cards/01.md" }], documents: [], frameworkPlain: { systems: [], works: [], selection: { landscape: "已有方法格局", gaps: ["待解决的贡献缺口"], candidates: [] } } }]
    },
    data: { projects: [project] }, selected: root, mode: "topics", frameworkStates: new Map(),
    document: { getElementById: (id) => ({ view, list, picker })[id] }, esc: (value) => String(value ?? "")
  };
  vm.runInNewContext(`${section}\nrenderTopics();`, context);
  assert.match(view.innerHTML, /已有方法格局/u);
  assert.match(view.innerHTML, /待解决的贡献缺口/u);
  assert.doesNotMatch(view.innerHTML, /导师可读的当前工作|导师可读的进展/u);
  assert.doesNotMatch(view.innerHTML, /内部候选|内部缺口|内部来源|内部评审|topics\/cards\/01\.md|六点/u);
});

test("trends render shared paper cards and Markdown scans from the current feed", () => {
  const view = { innerHTML: "" };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("async function loadTopics()"));
  const context = {
    document: { getElementById: () => view },
    trends: {
      since: "2026-11-05",
      top: [{ ...paper, projects: ["结构对应"], impacts: [{ project: "结构对应", label: "可借用", line: "机制迁移的内容说明。" }] }],
      hot: [{ ...paper, line: "社区热点的中文说明。" }],
      scans: [{ project: "结构对应", date: "2026-11-10", text: "**比较结论**\n\n| 方法 | 结果 |\n|---|---|\n| <候选> | 待核实 |" }]
    }
  };
  vm.runInNewContext(`${section}\nrenderTrends();`, context);
  for (const text of ["结构对应", "机制迁移的内容说明。", "社区热点的中文说明。", "Source &amp; mechanism", "<strong>比较结论</strong>", "<table>", "&lt;候选&gt;"]) assert.ok(view.innerHTML.includes(text), text);
});

test("literature downloads stay read-only and accumulation requires its explicit named action", async () => {
  let reads = 0, writes = 0;
  const root = "/memory/project";
  const actions = {
    readLibrary({ root: selected, format }) { assert.equal(selected, root); reads += 1; return format === "json" ? { papers: [paper] } : `export-${format}`; },
    syncPaperLibrary({ root: selected }) { assert.equal(selected, root); writes += 1; return { papers: [paper] }; }
  };
  const server = await startDashboardServer({ collect: () => ({}), listRoots: () => [root], actions, port: 0 });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const format of ["json", "md", "bib"]) {
      const response = await fetch(`${base}/api/library?project=${encodeURIComponent(root)}&format=${format}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-disposition"), new RegExp(`library\\.${format}`));
      if (format === "json") assert.equal((await response.json()).papers[0].id, paper.id);
      else { assert.equal(await response.text(), `export-${format}`); assert.match(response.headers.get("content-disposition"), new RegExp(`library\\.${format}`)); }
    }
    assert.equal(reads, 3);
    assert.equal(writes, 0);
    const response = await fetch(`${base}/api/action`, { method: "POST", headers: { "x-dove-request": "1", "content-type": "application/json" }, body: JSON.stringify({ type: "syncPaperLibrary", root }) });
    assert.equal(response.status, 200);
    assert.equal(writes, 1);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test("host-migration settings preserve default-off display and save both switch values", async () => {
  const script = renderDashboardHtml({ canEdit: true }).split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("const lines = (v)"), script.indexOf("function setMode("));
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, { checked: false, addEventListener(event, fn) { this[event] = fn; } });
    return elements.get(id);
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const saves = [];
  const context = {
    settings: { watchGlobal: { dailyHour: 8, lookbackDays: 3 }, projects: [], registered: [], hostSettings: { hostMigration: false } },
    document: { getElementById: (id) => id === "view" ? view : byId(id) }, esc: String,
    loadSettings: async () => {}, toast: () => {}, act: async (type, body) => saves.push({ type, ...body })
  };
  vm.runInNewContext(`${section}\nrenderSettings();`, context);
  assert.ok(view.innerHTML.includes('id="hostMigration">'));
  assert.ok(!view.innerHTML.includes('id="hostMigration" checked'));
  for (const checked of [true, false]) {
    byId("hostMigration").checked = checked;
    await byId("hostSave").click({ currentTarget: byId("hostSave") });
    assert.equal(saves.at(-1).type, "saveHostSettings");
    assert.equal(saves.at(-1).settings.hostMigration, checked);
  }
  context.settings.hostSettings.hostMigration = true;
  vm.runInNewContext("renderSettings();", context);
  assert.ok(view.innerHTML.includes('id="hostMigration" checked'));
});

test("image settings retain explicit save and clear without a separate Dreamer service", async () => {
  const script = renderDashboardHtml({ canEdit: true }).split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("const lines = (v)"), script.indexOf("function setMode("));
  const elements = new Map();
  const byId = (id) => {
    if (!elements.has(id)) elements.set(id, { value: "", addEventListener(event, fn) { this[event] = fn; } });
    return elements.get(id);
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const figureSettings = { baseURL: "https://images.example.test/v1", model: "fixture-image", apiKeySet: true, savedKeySet: false, apiKey: "synthetic-must-not-render" };
  const saves = [], messages = [];
  let reads = 0;
  const context = {
    settings: { figureSettings, watchGlobal: {}, projects: [], registered: [] },
    document: { getElementById: (id) => id === "view" ? view : byId(id) }, esc: (value) => String(value ?? ""),
    loadSettings: async () => { reads += 1; }, toast: (text) => messages.push(text), act: async (type, body) => saves.push({ type, ...body })
  };
  vm.runInNewContext(`${section}\nrenderSettings();`, context);
  assert.doesNotMatch(view.innerHTML, /Dreamer|modelBaseURL|modelKey|modelSave|modelClear/u);
  assert.match(view.innerHTML, /画图模型/u);
  assert.match(view.innerHTML, /当前 Key 由环境配置提供/u);
  assert.match(view.innerHTML, /id="figureClear" disabled/u);
  assert.doesNotMatch(view.innerHTML, /synthetic-must-not-render/u);
  assert.doesNotMatch(view.innerHTML.split("<h2>论文追踪")[0], /排队|正在运行|失败|重试/u);
  assert.ok(view.innerHTML.includes(`value="${figureSettings.baseURL}"`));
  assert.ok(view.innerHTML.includes(`value="${figureSettings.model}"`));
  assert.ok(view.innerHTML.includes('type="password" id="figureKey"'));
  for (const apiKey of ["synthetic-new-key", ""]) {
    const settings = { baseURL: figureSettings.baseURL, model: figureSettings.model, apiKey };
    byId("figureBaseURL").value = settings.baseURL;
    byId("figureName").value = settings.model;
    byId("figureKey").value = apiKey;
    const button = byId("figureSave");
    await button.click({ currentTarget: button });
    assert.equal(JSON.stringify(saves.at(-1)), JSON.stringify({ type: "saveFigureSettings", settings }));
    assert.equal(button.disabled, false);
  }
  figureSettings.savedKeySet = true;
  vm.runInNewContext("renderSettings();", context);
  assert.doesNotMatch(view.innerHTML, /id="figureClear" disabled/u);
  await byId("figureClear").click({ currentTarget: byId("figureClear") });
  assert.equal(JSON.stringify(saves.at(-1)), JSON.stringify({ type: "saveFigureSettings", settings: { clearApiKey: true } }));
  assert.equal(reads, 3);
  assert.equal(messages.at(-1), "已清除本地保存的 Key");
});

test("all dashboard script variants parse with the shared paper-card renderer", () => {
  for (const options of [{}, { canEdit: true }, { canEdit: true, canSignOut: true }]) {
    const script = renderDashboardHtml(options).split("<script>")[1].split("</script>")[0];
    assert.doesNotThrow(() => new Function(script));
    assert.ok(script.includes(renderPaperCard.toString()));
    assert.ok(script.includes('id="wSupplement"'));
    assert.ok(script.includes('supplementOlder: byId("wSupplement").checked'));
    assert.ok(script.includes('hostMigration: byId("hostMigration").checked'));
  }
});
