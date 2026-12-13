import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import vm from "node:vm";

import { renderDashboardHtml } from "../src/cli/dashboard-server.mjs";
import { DASHBOARD_CSS } from "../src/cli/dashboard-style.mjs";
import { parsePlainStatus, plainStatusFacts, plainStatusMaterial, preparePlainStatus, readPlainStatus } from "../src/core/plain-status.mjs";

const AT = "2026-12-01T12:00:00.000Z";
const SYNTHESIS = "## First\n\n完整研究正文。\n\n## Second\n\n研究正文的最后一段。";
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function minimalPage() {
  return { lead: "正在比较两条路线。", goal: "把讲座压成一页摘要。", path: [{ title: "先挑片段再摘要" }], card: { doing: "挑出关键片段。", latest: "覆盖提高但还会漏结论。" }, decisionState: "none" };
}
function pageAnswer(extra = {}) {
  return {
    ...minimalPage(),
    quotes: [{ date: "10-03", text: "让没看过视频的人也知道讲了什么。" }],
    path: [
      { period: "10 月", title: "直接摘要整段字幕", result: "覆盖 52%", text: "容易漏掉中间的论点。" },
      { period: "11 月", title: "先切段再摘要", result: "覆盖 71%", text: "覆盖提高，但重复太多。" },
      { period: "现在", title: "先挑片段再摘要", result: "进行中", text: "正在接上摘要这一步。" }
    ],
    stuck: [{ title: "挑片段时常漏掉结论", text: "提问环节被当成闲聊。", numbers: [
      { value: "12 / 20", label: "漏结论的视频", note: "结论都在提问环节" }, { value: "52%", label: "整段摘要的覆盖" }
    ] }],
    holds: [{ name: "分段摘要", text: "覆盖 71%，整段直接摘要是 52%。" }],
    plan: [{ title: "保留提问环节", text: "重训后在全部视频上比较。", branches: [{ if: "覆盖超过 80%", then: "把篇幅压到一页" }, { if: "覆盖不涨", then: "检查挑片段的模型" }] }],
    decided: ["只做讲座类视频", "用人工论点清单评测"],
    card: { doing: "先挑片段再写摘要。", latest: "覆盖提高到 71%，但仍漏提问环节的结论。", next: "保留提问环节重训。" },
    ...extra
  };
}
function pageProject(answer = pageAnswer(), root = '/memory/page"<&') {
  return {
    root, name: "讲座摘要 <项目>", plain: { at: AT, stale: false, answer: parsePlainStatus(answer) },
    history: { at: AT, complete: true, synthesis: SYNTHESIS, answer: {
      origin: "研究起点", stages: [
        { title: "早期研究", period: "早期", goal: "恢复论点", conclusion: "覆盖仍不足", methods: [] },
        { title: "当前完整研究", conclusion: "完整证据仍在补充", current: true, methods: [] }
      ], openQuestions: ["跨视频的效果还没验证"]
    } }
  };
}

function decodeAttribute(text) {
  return text.replace(/&quot;/gu, '"').replace(/&#39;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&");
}
function detailsView(onReplace = () => {}) {
  let html = "", details = [], body = null;
  const bodyPattern = /(<div class="details-body">)([\s\S]*)(<\/div><\/details>)/u;
  return {
    get innerHTML() { return body ? html.replace(bodyPattern, (_, before, content, after) => before + body.innerHTML + after) : html; },
    get childElementCount() { return html ? 1 : 0; },
    set innerHTML(value) {
      for (const item of this.querySelectorAll('[data-history-root]')) item.isConnected = false;
      html = value;
      body = null;
      details = [...value.matchAll(/<details class="[^"]*" data-history-root="([^"]*)" data-history-stage="([^"]*)"( open)?>/gu)].map((match) => ({
        dataset: { historyRoot: decodeAttribute(match[1]), historyStage: match[2] },
        open: Boolean(match[3]), isConnected: true, listeners: {},
        addEventListener(event, listener) { this.listeners[event] = listener; }
      }));
      const records = details.find((item) => item.dataset.historyStage === "records");
      if (records) {
        body = detailsView();
        body.innerHTML = value.match(bodyPattern)[2];
        records.querySelector = (selector) => selector === '.details-body' ? body : null;
        details = [records];
      }
      onReplace();
    },
    querySelector: () => null,
    querySelectorAll(selector) { return selector === '[data-history-root]' ? [...details, ...(body?.querySelectorAll(selector) || [])] : []; }
  };
}
function browser(projects, options = {}) {
  const scroller = { scrollTop: 0 }, timers = new Map();
  const view = detailsView(() => { scroller.scrollTop = 0; });
  const element = () => ({
    innerHTML: "", listeners: {}, querySelector: () => null, querySelectorAll: () => [],
    addEventListener(event, listener) { this.listeners[event] = listener; },
    classList: { add() {}, remove() {}, toggle() {} }
  });
  const elements = Object.fromEntries(["list", "picker", "meta", "reload", "theme", "backToTop"].map((id) => [id, element()]));
  elements.view = view;
  const document = {
    hidden: Boolean(options.hidden), scrollingElement: scroller, listeners: {},
    getElementById: (id) => elements[id], querySelectorAll: () => [],
    addEventListener(event, listener) { this.listeners[event] = listener; }
  };
  const snapshot = { projects, generatedAt: AT };
  const context = vm.createContext({
    document, window: { scrollY: 0, addEventListener() {} },
    data: snapshot, selected: projects[0]?.root, mode: "projects", topicsTimer: null, CAN_EDIT: false,
    history: { replaceState() {} }, location: { reload() { this.reloads = (this.reloads || 0) + 1; } },
    setTimeout: (fn) => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: (id) => timers.delete(id),
    fetch: options.fetch || (async () => ({ ok: true, json: async () => structuredClone(snapshot) })),
    localStorage: { getItem() { assert.fail("history stays in memory"); }, setItem() { assert.fail("history stays in memory"); } }
  });
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  vm.runInContext(script.slice(script.indexOf("function esc("), script.indexOf("const backToTop =")), context);
  return {
    view, elements, context, snapshot, timers, document, eval: (code) => vm.runInContext(code, context),
    start() { vm.runInContext(script.slice(script.indexOf("const backToTop =")), context); },
    tick() { assert.equal(timers.size, 1); const [id, fn] = timers.entries().next().value; timers.delete(id); return fn(); },
    visibility(hidden) { document.hidden = hidden; document.listeners.visibilitychange(); }
  };
}
function render(project) {
  const page = browser([project]);
  page.eval("renderView();");
  return page.view.innerHTML;
}
function pendingFetch() {
  const requests = [];
  return {
    requests,
    fetch(url, options) {
      assert.equal(url, "/api/dashboard");
      assert.equal(options.cache, "no-store");
      return new Promise((resolve, reject) => requests.push({ resolve, reject }));
    }
  };
}
function respond(request, snapshot) {
  request.resolve({ ok: true, json: async () => structuredClone(snapshot) });
}

function replaceField(value, field, next) {
  const copy = structuredClone(value), parts = field.split(".");
  const target = parts.slice(0, -1).reduce((item, key) => item[key], copy);
  if (next === undefined) delete target[parts.at(-1)];
  else target[parts.at(-1)] = next;
  return copy;
}
function mapStrings(value, map) {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]));
}

test("project pages normalize strings and accept omitted optional fields without editorial limits", () => {
  const minimal = minimalPage(), full = pageAnswer();
  assert.deepEqual(parsePlainStatus(minimal), { ...minimal, kind: "page" });
  assert.deepEqual(parsePlainStatus(mapStrings(full, (text) => "  " + text + "\n")), { ...full, kind: "page" });
  assert.deepEqual(parsePlainStatus("```json\n" + JSON.stringify(full) + "\n```"), { ...full, kind: "page" });
  assert.deepEqual(parsePlainStatus("```\n" + JSON.stringify(minimal) + "\n```"), { ...minimal, kind: "page" });
  const before = JSON.stringify(full);
  assert.deepEqual(parsePlainStatus({ ...full, internal: "not published", kind: "status" }), { ...full, kind: "page" });
  assert.equal(JSON.stringify(full), before);
  const long = { ...full, lead: "很长的说明。".repeat(2000), path: Array.from({ length: 20 }, () => ({ title: "一段路" })), quotes: Array.from({ length: 20 }, () => ({ date: "12-01", text: "原话" })) };
  assert.deepEqual(parsePlainStatus(long), { ...long, kind: "page" });
  const emptyOptional = { ...minimal, decision: " ", quotes: [], stuck: [], holds: [], plan: [], decided: [], card: { ...minimal.card, next: " " }, path: [{ title: "阶段", period: " ", result: " ", text: " " }] };
  assert.deepEqual(parsePlainStatus(emptyOptional), { ...emptyOptional, kind: "page", decision: "", card: { ...minimal.card, next: "" }, path: [{ title: "阶段", period: "", result: "", text: "" }] });
});

test("project page required fields and decision states are checked by type, not wording", () => {
  const full = pageAnswer();
  for (const field of ["lead", "goal", "path", "path.0.title", "card", "card.doing", "card.latest", "decisionState"]) {
    for (const value of [undefined, null, " ", 42, []]) assert.equal(parsePlainStatus(replaceField(full, field, value)), null, field);
  }
  for (const value of [null, [], 42, "bad JSON", "{}", "NONE"]) assert.equal(parsePlainStatus(value), null);
  assert.equal(parsePlainStatus({ ...full, decisionState: "NONE" }), null);
  for (const decision of [undefined, "", " "]) assert.equal(parsePlainStatus({ ...full, decisionState: "required", decision }), null);
  const required = { ...full, decisionState: "required", decision: "不用更换主线，但需要你选择预算。" };
  assert.deepEqual(parsePlainStatus(required), { ...required, kind: "page" });
  assert.deepEqual(parsePlainStatus({ ...minimalPage(), decisionState: "unknown" }), { ...minimalPage(), decisionState: "unknown", kind: "page" });
});

test("present optional lists and every nested field reject wrong types or missing required text", () => {
  const full = pageAnswer({ decision: "说明" });
  for (const field of ["quotes", "stuck", "holds", "plan", "decided", "stuck.0.numbers", "plan.0.branches"]) {
    for (const value of [null, {}, "text", 42, [null]]) assert.equal(parsePlainStatus(replaceField(full, field, value)), null, field);
  }
  const required = ["quotes.0.date", "quotes.0.text", "stuck.0.title", "stuck.0.numbers.0.value", "stuck.0.numbers.0.label", "holds.0.name", "holds.0.text", "plan.0.title", "plan.0.branches.0.if", "plan.0.branches.0.then", "decided.0"];
  for (const field of required) for (const value of [undefined, null, " ", 42, []]) {
    assert.equal(parsePlainStatus(replaceField(full, field, value)), null, field);
  }
  const optional = ["path.0.period", "path.0.result", "path.0.text", "stuck.0.text", "stuck.0.numbers.0.note", "plan.0.text", "card.next", "decision"];
  for (const field of optional) for (const value of [null, 42, [], {}]) {
    assert.equal(parsePlainStatus(replaceField(full, field, value)), null, field);
  }
  assert.equal(parsePlainStatus({ ...full, path: [null] }), null);
  assert.equal(parsePlainStatus({ ...full, path: ["阶段"] }), null);
});

test("saving only accepts pages and fingerprints schema 3 with prompt version 5", () => {
  const project = { root: "/memory/save", name: "保存项目" }, options = { publication: null, now: 0 };
  const material = plainStatusMaterial(project, options);
  assert.equal(material.key, hash([3, 5, plainStatusFacts(project), null]));
  const answer = minimalPage();
  const cache = preparePlainStatus(project, answer, { ...options, expectedKey: material.key });
  assert.equal(cache.schema, 3);
  assert.deepEqual(cache.answer, { ...answer, kind: "page" });
  const legacy = { doing: "旧目标", progress: "旧进展", decisionState: "none" };
  assert.equal(parsePlainStatus(legacy), null);
  assert.throws(() => preparePlainStatus(project, legacy, { ...options, expectedKey: material.key }), /项目页格式无效/u);
  const example = material.format.split("\n").find((line) => line.startsWith('{"lead":'));
  assert.equal(parsePlainStatus(example)?.kind, "page");
  assert.ok(material.format.endsWith("不沿用旧展示。\n"));
});

function legacySnapshot(answer) {
  const project = { root: "/memory/legacy", name: "旧项目", rounds: [] }, synthesis = "旧研究正文。";
  const current = { schema: 2, at: AT, key: hash([2, 4, plainStatusFacts(project), { text: synthesis, complete: true }]), answer };
  const publication = { schema: 2, checkedAt: AT, at: AT, recordsKey: hash([[], []]), synthesis, complete: true, views: { current } };
  const fsOps = {
    realpathSync: (file) => file, readdirSync: () => [],
    statSync() { throw new Error("fixture has no records"); },
    readFileSync() { assert.fail("a pinned legacy view never reads another publication"); }
  };
  return { project, options: { publication, fsOps }, publication };
}

test("published schema 2 statuses retain the old home and project presentation", () => {
  const answer = { doing: "旧目标 <方法>", progress: "旧成果", next: "旧下一步", blocker: "旧阻碍", decisionState: "required", decision: "旧决定" };
  for (const value of [answer, "```json\n" + JSON.stringify(answer) + "\n```", mapStrings(answer, (text) => text === "required" ? text : " " + text + " ")]) {
    const f = legacySnapshot(value), plain = readPlainStatus(f.project, f.options);
    assert.deepEqual(plain, { answer: { ...answer, kind: "status" }, at: AT, stale: false });
    const p = { ...f.project, plain }, page = browser([p]);
    page.eval("renderOverview(); renderList();");
    for (const text of ["目标与做法", "进展与认识", "下一步", "阻碍", "旧目标 &lt;方法&gt;", "旧成果", "旧阻碍"]) assert.ok(page.view.innerHTML.includes(text), text);
    assert.match(page.elements.list.innerHTML, /旧目标 &lt;方法&gt;/u);
    const html = render(p);
    assert.match(html, /class="plain-summary"/u);
    assert.match(html, /待你决定/u);
    assert.doesNotMatch(html, /owner-page|page-details|你的原话/u);
    const withBody = render({ ...p, history: pageProject().history });
    assert.ok(withBody.indexOf('class="history-timeline"') < withBody.indexOf('<h2>Second</h2>'));
    assert.doesNotMatch(withBody, /owner-page|page-details|plain-summary/u);
    assert.equal(readPlainStatus({ ...f.project, researchState: "之后的新记录" }, f.options).stale, true);
    assert.equal(plainStatusMaterial(f.project, f.options).previous.answer.kind, "status");
  }
});

test("legacy statuses still obey their original validation rules", () => {
  const answer = { doing: "旧目标", progress: "旧成果", decisionState: "none" };
  for (const invalid of [{ ...answer, doing: " " }, { ...answer, progress: null }, { ...answer, decisionState: "required" }, { ...answer, next: "" }, { ...answer, blocker: [] }, { ...answer, decision: null }]) {
    const f = legacySnapshot(invalid);
    assert.equal(readPlainStatus(f.project, f.options), null);
  }
  const f = legacySnapshot(answer);
  f.publication.views.current.schema = 3;
  assert.equal(readPlainStatus(f.project, f.options), null, "schema 3 cannot carry legacy fields");
});

test("owner pages show every section in reading order with timeline, comparisons and branches", () => {
  const p = pageProject(), html = render(p);
  const labels = ["目标", "经过", "卡点", "资产", "路线", "拍板"];
  let previous = html.indexOf(p.plain.answer.lead);
  assert.ok(html.indexOf('<h1 class="title">') < html.indexOf("整理于"));
  assert.ok(html.indexOf("整理于") < previous);
  for (const label of labels) {
    const index = html.indexOf('<span class="section-label">' + label + '</span>');
    assert.ok(index > previous, label);
    previous = index;
  }
  assert.ok(previous < html.indexOf("详细记录：研究正文和完整历程"));
  for (const text of ["你的原话", "10-03", "1. 挑片段时常漏掉结论", "12 / 20", "漏结论的视频", "结论都在提问环节", "如果 覆盖超过 80% → 把篇幅压到一页", "如果 覆盖不涨 → 检查挑片段的模型", "✓", "只做讲座类视频"]) assert.ok(html.includes(text), text);
  assert.match(html, /<div class="page-number"><div class="value">12 \/ 20<\/div><div class="label">/u);
  assert.match(html, /<strong>分段摘要<\/strong> 覆盖 71%/u);
  assert.match(html, /<ol class="page-steps"><li><div><strong>保留提问环节<\/strong>/u);
  const path = html.match(/<ul class="tl page-path">([\s\S]*?)<\/ul>/u)[1];
  assert.equal(path.match(/<li class="now">/gu)?.length, 1);
  assert.match(path, /<li class="now"><span class="when">现在<\/span>/u);
  assert.match(path, /先挑片段再摘要<span class="page-result">进行中<\/span>/u);
  assert.match(DASHBOARD_CSS, /\.tl > li\.now::before \{ background: var\(--chalk\); \}/u);
});

test("optional sections disappear rather than inventing missing prose", () => {
  for (const answer of [minimalPage(), { ...minimalPage(), quotes: [], stuck: [], holds: [], plan: [], decided: [] }]) {
    const html = render(pageProject(answer));
    for (const label of ["卡点", "资产", "路线", "拍板"]) assert.ok(!html.includes('<span class="section-label">' + label + '</span>'), label);
    assert.doesNotMatch(html, /你的原话|page-numbers|page-branches|page-decided/u);
    assert.match(html, /你要的是什么/u);
    assert.match(html, /走过的路/u);
  }
  const p = pageProject(minimalPage());
  p.history = null;
  const html = render(p);
  assert.match(html, /详细记录：研究正文和完整历程/u);
  assert.match(html, /<div class="details-body"><\/div>/u);
});

test("required, none and unknown decisions have distinct page and home treatments", () => {
  for (const decisionState of ["required", "none", "unknown"]) {
    const decision = "不用换方向，但需要你选择资源。";
    const p = pageProject(pageAnswer({ decisionState, decision })), html = render(p);
    if (decisionState === "required") {
      assert.equal(html.match(/待你决定/gu)?.length, 1);
      assert.equal(html.split(decision).length - 1, 1);
      assert.ok(html.indexOf(p.plain.answer.lead) < html.indexOf('data-decision-state="required"'));
      assert.ok(html.indexOf('data-decision-state="required"') < html.indexOf("你要的是什么"));
      assert.doesNotMatch(html, /有没有要你决定的事/u);
    } else if (decisionState === "unknown") {
      assert.match(html, /有没有要你决定的事，记录里看不出来。/u);
      assert.ok(html.includes(decision));
      assert.doesNotMatch(html, /待你决定|project-decision attention/u);
    } else assert.doesNotMatch(html, /待你决定|有没有要你决定的事|需要你选择资源/u);
    const page = browser([p]);
    page.eval("renderOverview();");
    if (decisionState === "required") {
      assert.match(page.view.innerHTML, /需要你处理/u);
      assert.equal(page.view.innerHTML.split(decision).length - 1, 1);
      assert.match(page.view.innerHTML, /<span class="chip user" data-decision-state="required">待你决定<\/span>/u);
    } else assert.doesNotMatch(page.view.innerHTML, /需要你处理|待决情况未确认|有没有要你决定的事/u);
  }
  const unknown = render(pageProject({ ...minimalPage(), decisionState: "unknown" }));
  assert.match(unknown, /已定和待定/u);
  assert.match(unknown, /有没有要你决定的事，记录里看不出来<\/p>/u);
  assert.doesNotMatch(unknown, /page-decided/u);
});

test("without this batch's owner page only record facts lead, and published details remain opt-in", () => {
  const project = { ...pageProject(), plain: null, recordStatus: "当前阶段标为进行中。" };
  const page = browser([project]);
  for (const expression of ["renderOverview()", "renderView()"]) {
    page.eval(expression);
    assert.match(page.view.innerHTML, /当前阶段标为进行中。.*上次整理于.*近况尚未发布/u);
    assert.doesNotMatch(page.view.innerHTML, /当前完整研究|完整研究正文|未解决的问题|待你决定/u);
  }
  const [details] = page.view.querySelectorAll('[data-history-root]');
  assert.equal(details.open, false);
  details.open = true;
  details.listeners.toggle();
  assert.match(page.view.innerHTML, /完整研究正文。.*当前完整研究.*跨视频的效果还没验证/su);
});

test("closed records skip Markdown parsing and first expansion renders the complete body once", () => {
  const page = browser([pageProject()]);
  const expected = page.eval("historySection(data.projects[0], true)");
  page.context.parsed = [];
  page.eval("const parseMarkdown = md; md = (...args) => { parsed.push(args[0]); return parseMarkdown(...args); }; renderView();");
  const details = page.view.querySelectorAll('[data-history-root]');
  assert.equal(details.length, 1);
  const records = details[0], body = records.querySelector('.details-body');
  assert.equal(records.open, false);
  assert.equal(body.innerHTML, "");
  assert.equal(page.context.parsed.length, 0);
  assert.doesNotMatch(page.view.innerHTML, /research-synthesis|history-timeline|history-questions/u);
  records.open = true;
  records.listeners.toggle();
  assert.equal(body.innerHTML, expected, "full prose, timeline, stage fields and questions are retained");
  assert.deepEqual(page.context.parsed, [SYNTHESIS]);
  assert.equal(page.view.querySelectorAll('[data-history-root]').length, 3);
  for (const open of [false, true]) { records.open = open; records.listeners.toggle(); }
  assert.equal(records.querySelector('.details-body'), body);
  assert.deepEqual(page.context.parsed, [SYNTHESIS], "reopening the same snapshot does not parse again");
});

test("records refresh current prose while preserving nested toggles and reading position", async () => {
  const first = pageProject(), second = pageProject(pageAnswer(), "/memory/second");
  const page = browser([first, second]);
  const detail = (key) => page.view.querySelectorAll('[data-history-root]').find((item) => item.dataset.historyStage === key);
  const toggle = (key, open) => { detail(key).open = open; detail(key).listeners.toggle(); };
  page.eval("renderView();");
  const detached = detail("records");
  toggle("records", true);
  const detachedStage = detail("0");
  detail("0").open = true;
  page.document.scrollingElement.scrollTop = 740;
  const next = structuredClone(first);
  next.history.synthesis = "## Updated\n\nNew evidence after refresh.";
  next.history.answer.stages[0].goal = "Updated stage evidence.";
  page.snapshot.projects[0] = next;
  await page.eval("load();");
  assert.equal(detail("records").open, true);
  assert.equal(detail("0").open, true, "polls capture the DOM before queued toggle events");
  assert.equal(detail("1").open, false);
  assert.equal(page.document.scrollingElement.scrollTop, 740);
  assert.ok(page.view.innerHTML.includes("New evidence after refresh."));
  assert.ok(page.view.innerHTML.includes(next.history.answer.stages[0].goal));
  assert.doesNotMatch(page.view.innerHTML, /<h2>First<\/h2>/u, "refresh never restores old HTML");
  detached.open = false;
  detached.listeners.toggle();
  detachedStage.open = false;
  detachedStage.listeners.toggle();
  await page.eval("load();");
  assert.equal(detail("records").open, true, "detached toggles cannot overwrite live state");
  assert.equal(detail("0").open, true);
  toggle("1", true);
  detail("records").open = false;
  page.eval('setMode("overview"); select(data.projects[1].root);');
  assert.equal(detail("records").open, false);
  assert.equal(detail("0"), undefined);
  toggle("records", true);
  detail("1").open = true;
  page.eval("select(data.projects[0].root);");
  assert.equal(detail("records").open, false, "navigation captures a close before its toggle");
  assert.equal(detail("0"), undefined, "closed records stay unrendered after navigation");
  toggle("records", true);
  assert.equal(detail("0").open, true, "closing the outer fold does not reset its stages");
  assert.equal(detail("1").open, true);
  page.eval("select(data.projects[1].root);");
  assert.equal(detail("records").open, true);
  assert.equal(detail("0").open, false, "identical stage titles in other projects are independent");
  assert.equal(detail("1").open, true);
  page.snapshot.projects.reverse();
  await page.eval("load();");
  assert.equal(page.context.selected, second.root);
  assert.equal(detail("records").open, true);
  toggle("records", false);
  toggle("1", false);
  page.snapshot.projects[0].history.synthesis = "## Latest\n\nPublished while records were closed.";
  await page.eval("load();");
  assert.equal(detail("records").open, false);
  assert.equal(detail("records").querySelector('.details-body').innerHTML, "");
  toggle("records", true);
  assert.equal(detail("1").open, false, "deliberately closed details stay closed");
  assert.ok(page.view.innerHTML.includes("Published while records were closed."));
  assert.doesNotMatch(page.view.innerHTML, /<h2>First<\/h2>/u);
});

test("manual and scheduled refreshes share one flight, with a follow-up only after actions", async () => {
  const transport = pendingFetch(), page = browser([pageProject()], transport);
  page.start();
  const initial = page.eval("load()");
  await Promise.resolve();
  for (let i = 0; i < 4; i++) page.elements.reload.listeners.click();
  assert.equal(page.eval("load()"), initial);
  assert.equal(transport.requests.length, 1);
  assert.equal(page.timers.size, 0, "the next poll is not scheduled while reading");
  respond(transport.requests[0], page.snapshot);
  await initial;
  assert.equal(transport.requests.length, 1, "ordinary refreshes do not queue follow-up requests");
  assert.equal(page.timers.size, 1);

  const polling = page.tick(), previous = structuredClone(page.snapshot);
  await Promise.resolve();
  page.elements.reload.listeners.click();
  assert.equal(page.eval("load()"), polling);
  assert.equal(transport.requests.length, 2);
  page.snapshot.projects.push(pageProject(pageAnswer(), "/memory/new-registration"));
  assert.equal(page.eval("load({ afterAction: true })"), polling);
  assert.equal(page.eval("load({ afterAction: true })"), polling);
  respond(transport.requests[1], previous);
  await new Promise(setImmediate);
  assert.equal(transport.requests.length, 3, "completed actions need a response newer than the old flight");
  assert.equal(page.timers.size, 0);
  for (let i = 0; i < 4; i++) page.elements.reload.listeners.click();
  respond(transport.requests[2], page.snapshot);
  await polling;
  assert.equal(page.context.data.projects.length, 2);
  assert.equal(transport.requests.length, 3, "one follow-up covers actions completed during the same flight");
  assert.equal(page.timers.size, 1);
});

test("hidden pages pause polling and visibility recovery joins any outstanding refresh", async () => {
  const transport = pendingFetch(), page = browser([pageProject()], { ...transport, hidden: true });
  page.start();
  assert.equal(transport.requests.length, 0);
  assert.equal(page.timers.size, 0);
  page.visibility(false);
  const initial = page.eval("load()");
  await Promise.resolve();
  assert.equal(transport.requests.length, 1);
  page.visibility(true);
  respond(transport.requests[0], page.snapshot);
  await initial;
  assert.equal(page.timers.size, 0, "a response received while hidden does not restart polling");

  page.visibility(false);
  const resumed = page.eval("load()");
  await Promise.resolve();
  page.visibility(true);
  page.visibility(false);
  page.elements.reload.listeners.click();
  assert.equal(page.eval("load()"), resumed);
  assert.equal(transport.requests.length, 2);
  respond(transport.requests[1], page.snapshot);
  await resumed;
  assert.equal(transport.requests.length, 2);
  assert.equal(page.timers.size, 1);
  const queuedPoll = page.timers.values().next().value;
  page.visibility(true);
  assert.equal(page.timers.size, 0);
  await queuedPoll();
  assert.equal(transport.requests.length, 2, "a timer queued before hiding cannot start a hidden refresh");
  page.visibility(false);
  const final = page.eval("load()");
  await Promise.resolve();
  respond(transport.requests[2], page.snapshot);
  await final;
  assert.equal(page.timers.size, 1);
});

test("refresh failures release the flight, retain displayed data and preserve the 401 reload", async () => {
  const transport = pendingFetch(), page = browser([pageProject()], transport);
  page.eval("data = null");
  page.start();
  const initial = page.eval("load()");
  await Promise.resolve();
  transport.requests[0].reject(new Error("fixture offline"));
  await initial;
  assert.equal(page.eval("dashboardRequest"), null);
  assert.equal(page.timers.size, 1);
  assert.ok(page.elements.meta.textContent.includes("fixture offline"));
  const recovery = page.tick();
  await Promise.resolve();
  respond(transport.requests[1], page.snapshot);
  await recovery;
  const html = page.view.innerHTML, data = JSON.stringify(page.context.data), meta = page.elements.meta.textContent;
  const failures = [
    { ok: false, statusText: "fixture unavailable", json: async () => ({}) },
    { ok: true, json: async () => { throw new Error("fixture invalid JSON"); } }
  ];
  for (const response of failures) {
    const pending = page.tick();
    await Promise.resolve();
    transport.requests.at(-1).resolve(response);
    await pending;
    assert.equal(page.eval("dashboardRequest"), null);
    assert.equal(page.timers.size, 1);
    assert.equal(page.view.innerHTML, html);
    assert.equal(JSON.stringify(page.context.data), data);
    assert.notEqual(page.elements.meta.textContent, meta);
  }
  page.context.fetch = () => { throw new Error("fixture synchronous failure"); };
  await page.tick();
  assert.equal(page.eval("dashboardRequest"), null);
  assert.equal(page.timers.size, 1);
  assert.equal(page.view.innerHTML, html);
  page.context.fetch = transport.fetch;
  const unauthorized = page.tick();
  await Promise.resolve();
  transport.requests.at(-1).resolve({ status: 401, json() { assert.fail("unauthorized responses must not be decoded"); } });
  await unauthorized;
  assert.equal(page.context.location.reloads, 1);
  assert.equal(page.eval("dashboardRequest"), null);
  assert.equal(page.view.innerHTML, html);
});

test("home cards use only the three card sentences and the sidebar uses card.doing", () => {
  const p = pageProject();
  p.plain.answer.blocker = "不该显示的旧阻碍";
  p.plain.answer.doing = "不该显示的旧目标";
  p.plain.answer.card.doing = "完整名称 Route–Schedule Matching for City Buses。".repeat(20);
  const before = JSON.stringify(p), page = browser([p]);
  page.eval("renderOverview(); renderList();");
  const html = page.view.innerHTML, card = p.plain.answer.card;
  for (const text of Object.values(card)) assert.ok(html.includes(text), text);
  assert.ok(html.indexOf(card.doing) < html.indexOf(card.latest));
  assert.ok(html.indexOf(card.latest) < html.indexOf(card.next));
  assert.ok(html.indexOf("整理于") < html.indexOf(card.doing));
  assert.match(html, /<span class="k">研究判断<\/span>/u);
  assert.match(html, /<span class="k">下一步<\/span>/u);
  assert.doesNotMatch(html, /阻碍|不该显示的旧目标|待决情况未确认|stage-title|进展与认识/u);
  assert.ok(!html.includes(p.plain.answer.stuck[0].title));
  assert.ok(page.elements.list.innerHTML.includes(card.doing));
  assert.ok(!page.elements.list.innerHTML.includes(card.latest));
  assert.doesNotMatch(page.elements.list.innerHTML, /不该显示|整理于|待更新/u);
  assert.equal(JSON.stringify(p), before, "line clamping never truncates or mutates the data");
  assert.match(DASHBOARD_CSS, /\.overview-page \.doing \{ -webkit-line-clamp: 2;/u);
  assert.match(DASHBOARD_CSS, /\.overview-project \.next \.v \{[^}]*-webkit-line-clamp: 2;/u);
  const minimal = browser([pageProject(minimalPage())]);
  minimal.eval("renderOverview();");
  assert.match(minimal.view.innerHTML, /研究判断/u);
  assert.doesNotMatch(minimal.view.innerHTML, /下一步/u);
});

test("page timestamps and stale notices come from the page, not another projection", () => {
  const p = pageProject(pageAnswer({ decisionState: "required", decision: "上次需要你选择范围。" }));
  p.plain.stale = true;
  p.recordStatus = '第 75 轮的当前阶段标为“进行中”。';
  p.history.at = "2026-11-01T12:00:00.000Z";
  const html = render(p), time = new Date(AT).toLocaleString("zh-CN");
  assert.equal(html.split(time).length - 1, 1);
  assert.ok(html.indexOf(p.recordStatus) < html.indexOf(time) && html.indexOf(time) < html.indexOf(p.plain.answer.lead));
  assert.match(html, /待更新.*当时的认识和计划/u);
  assert.match(html, /当时的计划/u);
  assert.doesNotMatch(html, /待你决定|data-decision-state|上次需要你选择范围|之后有新记录|接下来怎么做|<li class="now">/u);
  const page = browser([p]);
  page.eval("renderOverview(); renderList();");
  const overview = page.view.innerHTML;
  assert.equal(overview.split(time).length - 1, 1);
  assert.match(overview, /当前记录：第 75 轮.*上次整理于.*待更新.*当时判断.*当时计划/u);
  assert.doesNotMatch(overview, /需要你处理|待你决定|待决|最新|下一步|新实验|新记录/u);
  assert.match(page.elements.list.innerHTML, /上次整理：/u);
});

test("an incomplete or changed publication cannot raise a decision even with an apparently fresh page", () => {
  for (const flags of [{ sourceChanged: true }, { stale: true }, { complete: false }, { pending: true }, { failed: true }]) {
    const p = pageProject(pageAnswer({ decisionState: "required", decision: "旧预算选择" }));
    Object.assign(p.history, flags);
    const page = browser([p]);
    page.eval("renderOverview();");
    for (const html of [page.view.innerHTML, render(p)]) {
      assert.doesNotMatch(html, /旧预算选择|需要你处理|待你决定|待决|data-decision-state/u);
      if (flags.sourceChanged) assert.match(html, /材料已变化/u);
      assert.ok(html.includes(p.plain.answer.card.next) || html.includes(p.plain.answer.plan[0].text), "dated plans stay readable");
    }
  }
});

test("all page fields, card fields, names and project attributes escape HTML", () => {
  const payload = '<img src=x onerror="run()"> & <svg onload="run()">\' ', values = [];
  const { decisionState, ...fields } = pageAnswer({ decision: "选择范围" });
  const marked = mapStrings(fields, (text) => { const value = payload + text; values.push(value); return value; });
  const p = pageProject({ ...marked, decisionState: "required" }, '/memory/" onmouseover="run()<&');
  p.name = payload + "项目名";
  const page = browser([p]);
  page.eval("renderView(); renderList();");
  let html = page.view.innerHTML + page.elements.list.innerHTML;
  page.eval("renderOverview();");
  html += page.view.innerHTML;
  const escaped = (text) => text.replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  for (const value of [...values, p.name, p.root]) assert.ok(html.includes(escaped(value)), value);
  assert.doesNotMatch(html, /<(?:img|svg|script|iframe)\b/u);
  assert.doesNotMatch(html, /data-root="\/memory\/" onmouseover=/u);
  assert.doesNotMatch(html, /data-history-root="\/memory\/" onmouseover=/u);
});

test("page styles reuse theme colors and keep narrow-screen content within the column", () => {
  assert.match(DASHBOARD_CSS, /\.owner-page \{[^}]*gap: 44px;[^}]*overflow-wrap: anywhere;/u);
  assert.match(DASHBOARD_CSS, /\.page-numbers \{[^}]*flex-wrap: wrap;/u);
  assert.match(DASHBOARD_CSS, /\.page-number \{[^}]*min-width: 0;[^}]*background: var\(--paper\)/u);
  assert.match(DASHBOARD_CSS, /\.page-result \{[^}]*background: var\(--chalk-soft\); color: var\(--chalk\)/u);
  const mobile = DASHBOARD_CSS.slice(DASHBOARD_CSS.indexOf("@media (max-width: 560px)"));
  assert.match(mobile, /\.page-number \{ flex-basis: 100%; \}/u);
  assert.match(mobile, /\.page-quotes li \{ grid-template-columns: minmax\(0, 1fr\);/u);
  assert.match(DASHBOARD_CSS, /table \{[^}]*table-layout: fixed/u);
  assert.match(DASHBOARD_CSS, /th, td \{[^}]*overflow-wrap: anywhere;[^}]*word-break: break-word/u);
  assert.doesNotMatch(renderDashboardHtml(), /fonts\.googleapis|<link[^>]+https?:/u);
});
