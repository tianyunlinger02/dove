import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { renderDashboardHtml, renderLoginHtml } from "../src/cli/dashboard-server.mjs";
import { DASHBOARD_CSS } from "../src/cli/dashboard-style.mjs";

function decodeAttribute(text) {
  return text.replace(/&quot;/gu, '"').replace(/&#39;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&");
}
function historyView() {
  let html = "", stages = [];
  return {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      for (const stage of stages) stage.isConnected = false;
      stages = [...value.matchAll(/<details class="history-stage" data-history-root="([^"]*)" data-history-stage="([^"]*)"( open)?>/gu)].map((match) => ({
        dataset: { historyRoot: decodeAttribute(match[1]), historyStage: match[2] },
        open: Boolean(match[3]), isConnected: true, listeners: {},
        addEventListener(event, listener) { this.listeners[event] = listener; }
      }));
    },
    querySelector: () => null,
    querySelectorAll(selector) { return selector === '[data-history-root]' ? stages : []; }
  };
}
function readingPage(projects) {
  const view = historyView();
  const element = () => ({ innerHTML: "", querySelector: () => null, querySelectorAll: () => [], classList: { remove() {}, toggle() {} } });
  const elements = { view, list: element(), picker: element(), meta: element() };
  const snapshot = { projects, generatedAt: "2026-12-01T12:00:00Z" };
  const context = vm.createContext({
    document: { getElementById: (id) => elements[id], querySelectorAll: () => [] },
    data: snapshot, selected: projects[0]?.root, mode: "projects", topicsTimer: null, CAN_EDIT: false,
    history: { replaceState() {} }, setTimeout: () => ({}), clearTimeout() {},
    fetch: async () => ({ ok: true, json: async () => structuredClone(snapshot) }),
    localStorage: { getItem() { assert.fail("history must stay in memory"); }, setItem() { assert.fail("history must stay in memory"); } }
  });
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  vm.runInContext(script.slice(script.indexOf("function esc("), script.indexOf("const backToTop =")), context);
  return { view, elements, context, snapshot, eval: (code) => vm.runInContext(code, context) };
}
function project(synthesis, decisionState = "none") {
  return {
    root: '/memory/reading"<&', name: "阅读项目", plain: { at: "2026-12-01T12:00:00Z", stale: false, answer: {
      doing: "目标与做法全文。", progress: "进展与认识全文。", next: "下一步全文。", blocker: "阻碍全文。",
      decisionState, decision: "是否采用 <新方案> & 增加预算？"
    } },
    history: { at: "2026-12-01T12:00:00Z", complete: true, synthesis, answer: {
      origin: "研究起点 <原问题>", stages: [
        { title: "最初阶段", period: "早期", goal: "阶段目标", changeReason: "转向的依据", conclusion: "阶段结论 <尚未解决>", methods: [
          { name: "完整方法", change: "具体改法", result: "实测效果", tradeoff: "代价 & 局限", decision: "方法取舍" }
        ] },
        { title: "当前阶段", conclusion: "当前结论", current: true, methods: [] }
      ], openQuestions: ["仍缺跨域证据", "完整费用尚待比较"]
    } }
  };
}
function render(projectValue) {
  const page = readingPage([projectValue]);
  page.eval("renderView();");
  return page.view.innerHTML;
}

test("timeline follows the first section at the highest Markdown heading level", () => {
  for (const heading of ["#", "##", "###"]) {
    const synthesis = `开场白。\n\n${heading} Alpha\n\n第一节正文。\n\n${heading}# Detail\n\n第一节的子节。\n\n${heading} Beta\n\n第二节正文。`;
    const html = render(project(synthesis));
    const timeline = html.indexOf('class="history-timeline"');
    assert.ok(html.indexOf("第一节的子节。") < timeline, heading);
    assert.ok(timeline < html.indexOf(">Beta</h"), heading);
    assert.ok(html.indexOf("第二节正文。") < html.indexOf("还没解决的问题"));
    assert.equal(html.match(/class="history-timeline"/gu)?.length, 1);
    assert.doesNotMatch(html, /完整历程|<summary>走过的路/u);
  }
});

test("section depth is selected across the whole article, not from its first heading", () => {
  const html = render(project("### Opening\n\n引言。\n\n## Alpha\n\n### Detail\n\n细节正文。\n\n## Beta\n\n尾段。"));
  const timeline = html.indexOf('class="history-timeline"');
  assert.ok(html.indexOf("细节正文。") < timeline);
  assert.ok(timeline < html.indexOf("<h2>Beta</h2>"));
});

test("a single document title does not hide the sections below it", () => {
  const html = render(project("# Document\n\n## First\n\n内容。\n\n## Second\n\n最后一段。"));
  const timeline = html.indexOf('class="history-timeline"');
  assert.ok(html.indexOf("内容。") < timeline);
  assert.ok(timeline < html.indexOf(">Second</h"));
});

test("no headings or no repeated heading level puts the timeline after all prose", () => {
  for (const synthesis of [
    "旧写法长文的第一段。\n\n最后一段。",
    "## Only\n\n第一段。\n\n### Nested\n\n最后一段。"
  ]) {
    const html = render(project(synthesis));
    assert.ok(html.indexOf("最后一段。") < html.indexOf('class="history-timeline"'));
    assert.ok(html.indexOf('class="history-timeline"') < html.indexOf("还没解决的问题"));
  }
});

test("fenced heading examples do not change section placement or safe Markdown", () => {
  for (const fence of ["```", "~~~", "````"]) {
    const synthesis = `## First\n\n${fence}markdown\n# Not a section\n## Not second\n<img src=x onerror=run()>\n${fence}\n\n证据 **成立**。\n\n## Second\n\n尾段。`;
    const html = render(project(synthesis));
    const timeline = html.indexOf('class="history-timeline"');
    assert.ok(html.indexOf("<strong>成立</strong>") < timeline);
    assert.ok(timeline < html.indexOf("<h2>Second</h2>"));
    assert.match(html, /<pre><code># Not a section\n## Not second/u);
    assert.ok(html.includes("&lt;img src=x onerror=run()&gt;"));
    assert.doesNotMatch(html, /<img\b|<h2>Not second/u);
  }
});

test("a published synthesis replaces repeated current fields but overview keeps them", () => {
  const p = project("## Purpose\n\n项目全貌。\n\n## Next\n\n完整判断。");
  const page = readingPage([p]);
  page.eval("renderView();");
  assert.match(page.view.innerHTML, /项目全貌。/u);
  for (const text of ["目标与做法", "进展与认识", "下一步", "阻碍"]) assert.ok(!page.view.innerHTML.includes(text), text);
  assert.match(page.view.innerHTML, /<h1 class="title">阅读项目<\/h1>.*上次整理于/u);
  page.eval('setMode("overview");');
  for (const key of ["doing", "progress", "next", "blocker"]) assert.ok(page.view.innerHTML.includes(p.plain.answer[key]), key);
});

test("without a synthesis all current fields and the native empty hint remain", () => {
  for (const synthesis of [null, "", " \n "]) {
    const p = project(synthesis, "required");
    const html = render(p);
    for (const label of ["近况", "目标与做法", "进展与认识", "下一步", "阻碍", "待你决定"]) assert.ok(html.includes(label), label);
    for (const key of ["doing", "progress", "next", "blocker"]) assert.ok(html.includes(p.plain.answer[key]), key);
    assert.ok(html.includes("是否采用 &lt;新方案&gt; &amp; 增加预算？"));
    assert.doesNotMatch(html, /research-synthesis/u);
    p.history = null;
    const empty = render(p);
    assert.match(empty, /尚未形成研究整理/u);
    assert.doesNotMatch(empty, /正在整理|后台更新/u);
  }
});

test("a required decision without verified freshness stays off the project and overview", () => {
  const p = project("已发布的正文。", "required");
  delete p.plain.stale;
  const page = readingPage([p]);
  for (const render of ["renderView()", "renderOverview()"]) {
    page.eval(render);
    assert.match(page.view.innerHTML, /阅读项目/u);
    assert.doesNotMatch(page.view.innerHTML, /data-decision-state|需要你处理|待你决定|增加预算/u);
  }
});

test("typed decision states appear once below the title with or without prose", () => {
  for (const synthesis of ["项目综合正文。", null]) {
    for (const state of ["required", "none", "unknown"]) {
      const html = render(project(synthesis, state));
      if (state === "required") {
        assert.match(html, /class="project-decision attention" data-decision-state="required"/u);
        assert.equal(html.match(/待你决定/gu)?.length, 1);
        assert.equal(html.match(/是否采用 &lt;新方案&gt; &amp; 增加预算？/gu)?.length, 1);
        assert.ok(html.indexOf('<h1 class="title">') < html.indexOf('data-decision-state="required"'));
        assert.ok(html.indexOf('data-decision-state="required"') < html.indexOf(synthesis ? 'class="research-history"' : 'class="plain-section"'));
      } else if (state === "unknown") {
        assert.match(html, /class="note project-decision" data-decision-state="unknown">待决情况未确认：/u);
        assert.doesNotMatch(html, /待你决定|project-decision attention/u);
      } else assert.doesNotMatch(html, /data-decision-state=|待你决定|是否采用|待决情况未确认/u);
    }
  }
});

test("stage summaries show period, current dot and conclusion before optional details", () => {
  const html = render(project("项目正文。"));
  assert.match(html, /<p class="history-origin prose">起点：研究起点 &lt;原问题&gt;<\/p>/u);
  assert.match(html, /<summary><span class="when">早期<\/span><span class="what">最初阶段/u);
  assert.match(html, /<span class="res prose">阶段结论 &lt;尚未解决&gt;<\/span><\/summary>/u);
  assert.match(html, /<li class="now"><details[^>]+data-history-stage="1"><summary><span class="what">当前阶段/u);
  for (const text of ["目标", "转向依据", "改法", "效果", "代价与局限", "取舍", "代价 &amp; 局限"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b|<尚未解决>|<原问题>/u);
});

test("each timeline stage keeps per-project memory through polling, closing and navigation", async () => {
  const first = project("正文。");
  const second = { ...structuredClone(first), root: "/memory/second", name: "第二项目" };
  const page = readingPage([first, second]);
  const stage = (index) => page.view.querySelectorAll('[data-history-root]')[index];
  page.eval("renderView();");
  assert.equal(stage(0).open, false);
  assert.equal(stage(1).open, false);
  const detached = stage(0);
  stage(0).open = true;
  await page.eval("load();");
  assert.equal(stage(0).open, true, "polling captures live DOM before a queued toggle");
  assert.equal(stage(1).open, false, "opening one stage does not unfold all stages");
  detached.open = false;
  detached.listeners.toggle();
  await page.eval("load();");
  assert.equal(stage(0).open, true, "detached toggles cannot overwrite live state");
  stage(1).open = true;
  stage(1).listeners.toggle();
  stage(0).open = false;
  page.eval('setMode("overview"); select(data.projects[1].root);');
  assert.equal(stage(0).open, false);
  assert.equal(stage(1).open, false, "equal stage titles in another project are independent");
  stage(0).open = true;
  stage(0).listeners.toggle();
  page.eval("select(data.projects[0].root);");
  assert.equal(stage(0).open, false, "navigation captures a close even before its toggle event");
  assert.equal(stage(1).open, true);
  page.snapshot.projects.reverse();
  await page.eval("load();");
  assert.equal(page.context.selected, first.root);
  assert.equal(stage(1).open, true, "project snapshot ordering does not change the saved state");
  stage(1).open = false;
  stage(1).listeners.toggle();
  await page.eval("load();");
  assert.equal(stage(1).open, false, "a deliberately closed stage stays closed");
});

test("overview keeps full text and does not mutate source data", () => {
  const p = project("正文。", "required");
  p.plain.answer.doing = "Route–Schedule Matching for City Buses 的完整目标。".repeat(20);
  const original = JSON.stringify(p);
  const page = readingPage([p]);
  page.eval('mode = "overview"; renderOverview();');
  const html = page.view.innerHTML;
  assert.ok(html.includes(p.plain.answer.doing));
  assert.ok(html.indexOf(p.name) < html.indexOf('<span class="stage-title">当前阶段</span>'));
  assert.match(html, /<span class="chip user" data-decision-state="required">待你决定<\/span>/u);
  const next = html.match(/<div class="next">([\s\S]*?)<\/div><\/div>/u)[1];
  assert.ok(next.includes(p.plain.answer.next));
  assert.equal(JSON.stringify(p), original, "presentation never truncates or mutates source data");
});

test("dashboard and login share built-in styles without external fonts or stylesheets", () => {
  for (const renderHtml of [renderDashboardHtml, renderLoginHtml]) {
    const html = renderHtml();
    assert.ok(html.includes(DASHBOARD_CSS));
    assert.doesNotMatch(html, /fonts\.googleapis|<link[^>]+https?:/u);
  }
});
