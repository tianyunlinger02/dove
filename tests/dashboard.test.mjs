import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import vm from "node:vm";

import { collectDashboard, parseAuthor, parseMarkdownTables, parsePaperImpacts, readProjectDocument, researchPresentation, summarizeProject } from "../src/core/dashboard-data.mjs";
import { createDashboardServer, renderDashboardHtml, startDashboardServer } from "../src/cli/dashboard-server.mjs";
import { createDashboardActions } from "../src/cli/dashboard-actions.mjs";
import { changeRegisteredProjects } from "../src/core/project-registry.mjs";
import { collectProjectHistorySources, derivedCacheFile, readProjectHistory, writeDerivedCache } from "../src/core/project-history.mjs";
import { frameworkPlainMaterial, prepareFrameworkPlain, readFrameworkPlain } from "../src/core/framework-plain.mjs";
import { plainStatusMaterial, preparePlainStatus, readPlainStatus } from "../src/core/plain-status.mjs";
import { inspectRoundState, METHOD_ARGUMENTS } from "../src/core/round-state.mjs";

function fixtureProject(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-dashboard-"));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

const researchFiles = {
  ".dove/research/IDENTITY.md": "Current round: rounds/002-brief.md\nRound status: ongoing\nMainline: 从零散站报恢复公交线路结构\nCore capability: 从稀疏输入恢复完整结构并在未见类别上泛化\n",
  ".dove/research/EVAL.md": "# EVAL\n\n| 轮次 | 基线 | 未见类别 |\n|---|---:|---:|\n| 001 | 0.31 | 0.12 |\n| 002 | 0.31 | 0.18 |\n",
  ".dove/research/rounds/001-brief.md": "# 统一解码\nAuthor: 导师\n\n预测：未见类别 0.15\n",
  ".dove/research/rounds/001-result.md": "未见类别 0.12，低于预测。\n",
  ".dove/research/rounds/002-brief.md": "# 联合生成\n作者：用户\n"
};

test("summarizes records and original predictions without opening linked artifacts or writing", (t) => {
  const prediction = "未见类别 0.12 → 0.15–0.18；若改善绑定，结构通过至少 76/100";
  const actual = "未见类别 0.12；结构通过 79/100（完整开发集）";
  const root = fixtureProject({
    ...researchFiles,
    ".dove/research/rounds/001-brief.md": `# 统一解码\nAuthor: 导师\n\n预测：${prediction}\n`,
    ".dove/research/rounds/001-result.md": `判定：未兑现\n实测：${actual}\n\n## 测到了什么\n未见类别 0.12，低于预测。见[产物](../../../outputs/metrics.json)。\n`,
    "outputs/metrics.json": '{"unseen": 0.12, "structure": 79}'
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const before = fs.readdirSync(path.join(root, ".dove/research/rounds")).sort();
  const accessed = [];
  const descriptors = new Map();
  const fsOps = {
    ...fs,
    lstatSync(file, ...args) { accessed.push(file); return fs.lstatSync(file, ...args); },
    statSync(file, ...args) { accessed.push(file); return fs.statSync(file, ...args); },
    readFileSync(file, ...args) { accessed.push(file); return fs.readFileSync(file, ...args); },
    openSync(file, ...args) {
      accessed.push(file);
      const fd = fs.openSync(file, ...args);
      descriptors.set(fd, file);
      return fd;
    },
    readSync(fd, ...args) { accessed.push(descriptors.get(fd)); return fs.readSync(fd, ...args); },
    closeSync(fd) { descriptors.delete(fd); return fs.closeSync(fd); }
  };
  const project = summarizeProject(root, { fsOps });
  assert.deepEqual({
    rows: project.progress.ledger.rows.map(({ number, prediction, actual, verdictLabel, agents }) => ({ number, prediction, actual, verdictLabel, agents })),
    activityScanned: project.progress.ledger.activityScanned,
    correctionsPerRound: project.progress.ledger.summary.correctionsPerRound,
    artifactAccesses: accessed.filter((file) => file === path.join(root, "outputs/metrics.json"))
  }, {
    rows: [
      { number: 2, prediction: null, actual: null, verdictLabel: null, agents: null },
      { number: 1, prediction, actual, verdictLabel: "未兑现", agents: null }
    ],
    activityScanned: false,
    correctionsPerRound: 0,
    artifactAccesses: []
  });
  assert.equal(project.mainline, "从零散站报恢复公交线路结构");
  assert.equal(project.currentRound, "rounds/002-brief.md");
  assert.equal(project.roundStatus, "ongoing");
  assert.deepEqual(project.evaluation.tables[0].header, ["轮次", "基线", "未见类别"]);
  assert.equal(project.evaluation.tables[0].rows.length, 2);
  assert.deepEqual(project.rounds.map((round) => [round.label, round.author, Boolean(round.result)]), [["002", "user", false], ["001", "mentor", true]]);
  assert.equal(project.rounds[1].title, "统一解码");
  assert.equal(project.rounds[1].brief.text, undefined);
  assert.match(readProjectDocument(root, "001-result.md").text, /低于预测/u);
  assert.equal(readProjectDocument(root, "../IDENTITY.md"), null);
  assert.match(readProjectDocument(root, "EVAL.md").text, /未见类别/u);
  assert.equal(project.evaluation.text, null);
  assert.deepEqual(fs.readdirSync(path.join(root, ".dove/research/rounds")).sort(), before);
});

test("project current round comes directly from the shared reader, preserving its target and success criteria", (t) => {
  const target = "数据与评价——完整方法在真实全量数据和未见类别上的实际效果。";
  const success = "未见类别上的完整结构通过率提高。";
  const brief = `# 联合生成\n对准：${target}\n见分晓：2026-10-30（开始：2026-10-28）\n规模：完整开发集。\n\n一句话：比较完整方法与外部方法。\n\n## 预期结果\n${success}\n`;
  const root = fixtureProject({ ...researchFiles, ".dove/research/rounds/002-brief.md": brief });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { now: new Date(2026, 9, 28) };
  const project = summarizeProject(root, options);
  assert.deepEqual(project.progress.currentRound, inspectRoundState(root, options).currentRound);
  assert.equal(project.currentSummary, "比较完整方法与外部方法。");
  assert.equal(project.progress.currentRound.brief.success, success);
  assert.equal(project.rounds.find((round) => round.number === 2).brief.target, target);
  assert.equal(fs.readFileSync(path.join(root, ".dove/research/rounds/002-brief.md"), "utf8"), brief);
});

test("the dashboard reads one bounded window of distinct numbers and keeps every stage's own metadata", (t) => {
  const records = Object.fromEntries(Array.from({ length: 75 }, (_, i) => [`.dove/research/rounds/${i + 1}-brief.md`, `一句话：普通轮 ${i + 1}`]));
  const root = fixtureProject({ ...records,
    ".dove/research/IDENTITY.md": "Current round: rounds/75-stage4b-run-brief.md\nRound status: ongoing\nMethod design: rounds/75-stage4a-test-brief.md\n",
    ".dove/research/rounds/036-edge-brief.md": "# Also in the window\n",
    ".dove/research/rounds/075-stage4a-test-brief.md": "# 第一组\n作者：导师\n对准：甲\n" + methodBrief(),
    ".dove/research/rounds/075-stage4a-test-result.md": "判定：未兑现\n结果证据：真实评测\n实测：甲为 40%\n实测时间：2026-12-10\n产物：甲记录\n",
    ".dove/research/rounds/75-result.md": "判定：兑现\n结果证据：内部检查\n实测：仅检查输入\n",
    ".dove/research/rounds/075-stage4b-run-brief.md": "# 第二组\n作者：用户\n对准：乙\n一句话：在另一组环境检验。\n"
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const opened = [];
  const fsOps = { ...fs, openSync(file, ...args) {
    if (path.basename(path.dirname(file)) === "rounds") opened.push(path.basename(file));
    return fs.openSync(file, ...args);
  } };
  const project = summarizeProject(root, { fsOps });
  assert.equal(new Set(project.rounds.map((item) => item.number)).size, 40);
  assert.equal(project.rounds.length, 43);
  assert.equal(opened.length, 45, "43 briefs plus two results, no second pass or old file reads");
  assert.equal(new Set(opened).size, opened.length);
  assert.ok(!opened.includes("35-brief.md") && opened.includes("036-edge-brief.md"));
  const [plain, a, b] = project.rounds.filter((item) => item.number === 75);
  assert.deepEqual([plain.result.verdict, plain.result.measured, plain.result.measuredAt], ["兑现", "仅检查输入", null]);
  assert.deepEqual([a.title, a.author, a.brief.target, a.result.measured, a.result.measuredAt, a.result.artifact], ["第一组", "mentor", "甲", "甲为 40%", "2026-12-10", "甲记录"]);
  assert.deepEqual([b.title, b.author, b.brief.target, b.result], ["第二组", "user", "乙", undefined]);
  assert.equal(project.progress.currentRound.key, b.key);
  assert.equal(project.progress.currentRound.open, true);
  assert.equal(project.methodDesign.source, a.brief.file);
  assert.equal(project.progress.actualStatus, null);
  assert.match(project.recordStatus, /第 75 轮.*当前阶段.*进行中.*同轮其他阶段已有结果/u);
  assert.doesNotMatch(project.recordStatus, /stage4|实测|兑现|甲|乙/u);
});

test("record facts do not invent a date or reduce an ambiguous or conditional result to a verdict", (t) => {
  const root = fixtureProject({
    ...researchFiles,
    ".dove/research/rounds/002-result.md": "判定：\n兑现一项\n未兑现另一项\n结果证据：内部检查\n实测时间：2026-12-10\n"
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const checked = summarizeProject(root);
  assert.match(checked.recordStatus, /内部检查/u);
  assert.doesNotMatch(checked.recordStatus, /兑现|实测日期|2026-12-10/u);
  const directory = path.join(root, ".dove/research/rounds");
  fs.writeFileSync(path.join(directory, "002-result.md"), "判定：兑现\n结果证据：真实评测\n实测时间：2026-02-30\n");
  assert.doesNotMatch(summarizeProject(root).recordStatus, /实测日期|2026-02-30/u);
  fs.writeFileSync(path.join(directory, "2-result.md"), "判定：未兑现\n结果证据：真实评测\n");
  const ambiguous = summarizeProject(root);
  assert.match(ambiguous.recordStatus, /需核对/u);
  assert.doesNotMatch(ambiguous.recordStatus, /未见|真实评测|兑现/u);
  assert.match(plainStatusMaterial(ambiguous, { publication: null }).facts, /【当前阶段结果】无法确认对应结果/u);
});

test("project documents accept stage filenames, not handoffs or links to private material", (t) => {
  const root = fixtureProject({
    ".dove/research/rounds/075-stage4a-test-result.md": "阶段结果",
    ".dove/research/HANDOFF.md": "PRIVATE_HANDOFF",
    ".dove/research/topics/PROJECT.md": "选题",
    ".dove/install/DOCTOR.md": "检查"
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, ".dove/research");
  fs.symlinkSync("../HANDOFF.md", path.join(base, "rounds/075-stage4b-run-result.md"));
  fs.symlinkSync("..", path.join(base, "topics/cards"));
  fs.symlinkSync("HANDOFF.md", path.join(base, "EVAL.md"));
  assert.equal(readProjectDocument(root, "075-stage4a-test-result.md").text, "阶段结果");
  assert.equal(readProjectDocument(root, "topics/PROJECT.md").text, "选题");
  assert.equal(readProjectDocument(root, "DOCTOR.md").text, "检查");
  for (const name of ["075-stage4b-run-result.md", "EVAL.md", "HANDOFF.md", "topics/cards/HANDOFF.md", "topics/../HANDOFF.md", "075-../HANDOFF-result.md", "075-stage4a-test-result.md#private", "075-bad/part-brief.md", "075-stage4a-test-result.md\\..\\HANDOFF.md"]) {
    assert.equal(readProjectDocument(root, name), null, name);
  }
});

test("conflicting paper judgments in sibling stages reopen a paper until a later record resolves it", (t) => {
  const root = fixtureProject({
    ".dove/research/rounds/074-brief.md": "2610.00001 | 无关 | 旧判断\n2610.00002 | 无关 | 旧判断\n",
    ".dove/research/rounds/075-stage4a-first-brief.md": "2610.00001 | 新基线 | 甲\n2610.00002 | 新基线 | 甲\n2610.00003 | 撞题 | 甲\n2610.00004 | 可借用 | 甲\n",
    ".dove/research/rounds/75-stage4b-next-brief.md": "2610.00001 | 撞题 | 乙\n2610.00002 | 未知 | 乙\n2610.00003 | 不明 | 乙\n2610.00003 | 撞题 | 乙更正\n2610.00004 | 无关 | 乙\n",
    ".dove/research/watch/impact-2026-12-11.md": "2610.00004 | 新基线 | 核对\n"
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const impacts = parsePaperImpacts(root);
  assert.deepEqual(Object.keys(impacts).sort(), ["2610.00003", "2610.00004"]);
  assert.equal(impacts["2610.00003"].impact, "overlap");
  assert.equal(impacts["2610.00004"].impact, "baseline");
});

test("parses authors and markdown tables tolerantly", () => {
  assert.equal(parseAuthor("Author: external reviewer"), "external");
  assert.equal(parseAuthor("- **作者**：导师"), "mentor");
  assert.equal(parseAuthor("Author: host（宿主拟议，用户同意）"), "host");
  assert.equal(parseAuthor("no author line"), null);
  assert.deepEqual(parseMarkdownTables("| a | b |\n| :- | -: |\n| 1 | 2 |\n\ntext\n| c |\n|---|\n"), [
    { header: ["a", "b"], rows: [["1", "2"]] },
    { header: ["c"], rows: [] }
  ]);
});

test("collect skips missing roots and projects without research records", () => {
  const withResearch = fixtureProject(researchFiles);
  const bare = fixtureProject({ "README.md": "x" });
  const result = collectDashboard({ projects: [withResearch, bare, path.join(bare, "missing")], packageVersion: "9.9.9" });
  assert.deepEqual(result.projects.map((project) => project.root), [withResearch]);
  assert.equal(result.version, "9.9.9");
});

test("server serves the page and a narrow read-only presentation, separate from CLI records", async (t) => {
  const root = fixtureProject({ ...researchFiles,
    ".dove/research/IDENTITY.md": researchFiles[".dove/research/IDENTITY.md"].replace("ongoing", "ongoing；PRIVATE_STATUS"),
    ".dove/research/HANDOFF.md": "PRIVATE_HANDOFF",
    ".dove/research/MENTOR_NOTES.md": "## 待用户决定\n- PRIVATE_PENDING\n",
    ".dove/research/rounds/002-brief.md": "一句话：PRIVATE_GOAL\n"
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(collectDashboard({ projects: [root] }).projects[0].currentSummary, "PRIVATE_GOAL", "the CLI still carries the research record");
  const server = await startDashboardServer({ collect: () => collectDashboard({ projects: [root] }), listRoots: () => [root], readDocument: readProjectDocument, port: 0 });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await fetch(`${base}/`);
    assert.match(await page.text(), /Dove 科研面板/u);
    const api = await (await fetch(`${base}/api/dashboard`)).json();
    assert.equal(api.projects[0].name, path.basename(root));
    assert.match(api.projects[0].recordStatus, /第 2 轮.*进行中/u);
    assert.equal(api.projects[0].plain, null);
    assert.equal(api.projects[0].history, null);
    assert.doesNotMatch(JSON.stringify(api), /PRIVATE_|HANDOFF|IDENTITY|rounds\/|"pending"|"practice"|"ledger"/u);
    for (const action of ["renderOverview();", "renderView();"]) {
      const html = renderedResearchView(api.projects, action);
      assert.match(html, /当前记录：第 2 轮.*进行中/u);
      assert.doesNotMatch(html, /待决|待你决定|需要你处理|整理于|PRIVATE_/u);
    }
    const brief = await (await fetch(`${base}/api/doc?project=${encodeURIComponent(root)}&name=001-brief.md`)).json();
    assert.match(brief.text, /预测：未见类别 0\.15/u);
    assert.equal((await fetch(`${base}/api/doc?project=${encodeURIComponent(root)}&name=../IDENTITY.md`)).status, 404);
    assert.equal((await fetch(`${base}/api/doc?project=%2Ftmp&name=001-brief.md`)).status, 404);
    assert.equal((await fetch(`${base}/api/dashboard`, { method: "POST" })).status, 405);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  } finally {
    server.close();
  }
  assert.ok(renderDashboardHtml().includes("/api/dashboard"));
});

test("with a password every page and API request needs the session cookie", async () => {
  const root = fixtureProject(researchFiles);
  const server = await startDashboardServer({ collect: () => collectDashboard({ projects: [root] }), listRoots: () => [root], readDocument: readProjectDocument, password: "s3cret-pass", port: 0 });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await (await fetch(`${base}/`)).text();
    assert.match(login, /请输入访问密码/u);
    assert.doesNotMatch(login, /从四张图/u);
    assert.equal((await fetch(`${base}/api/dashboard`)).status, 401);
    assert.equal((await fetch(`${base}/api/doc?project=${encodeURIComponent(root)}&name=001-brief.md`)).status, 401);
    const post = (password) => fetch(`${base}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password }) });
    const wrong = await post("nope");
    assert.equal(wrong.headers.get("location"), "/?failed=1");
    assert.equal(wrong.headers.get("set-cookie"), null);
    const right = await post("s3cret-pass");
    const cookie = right.headers.get("set-cookie");
    assert.match(cookie, /^dove_dashboard=[^;]+; Path=\/; HttpOnly; SameSite=Strict/u);
    const headers = { cookie: cookie.split(";")[0] };
    assert.equal((await fetch(`${base}/api/dashboard`, { headers })).status, 200);
    assert.match(await (await fetch(`${base}/`, { headers })).text(), /action="\/logout"/u);
    assert.equal((await fetch(`${base}/api/dashboard`, { headers: { cookie: "dove_dashboard=forged" } })).status, 401);
  } finally {
    server.close();
  }
});

test("password changes trim before validation and keep the same session after restart", async () => {
  const request = (server, method, url, body = "", headers = {}) => new Promise((resolve) => {
    const input = Readable.from([Buffer.from(body)]);
    Object.assign(input, { method, url, headers, socket: {} });
    const response = {
      headers: {},
      writeHead(status, values = {}) { this.status = status; Object.assign(this.headers, values); return this; },
      end(text = "") { resolve({ status: this.status, headers: this.headers, text: String(text) }); }
    };
    server.emit("request", input, response);
  });
  let saved = null;
  const serverOptions = {
    collect: () => ({}), listRoots: () => [], readDocument: () => null,
    password: "synthetic-original",
    actions: { changePassword: (value) => { saved = value; } }
  };
  const server = createDashboardServer(serverOptions);
  const login = await request(server, "POST", "/login", new URLSearchParams({ password: serverOptions.password }).toString());
  const cookie = login.headers["set-cookie"].split(";")[0];
  const headers = { cookie, "x-dove-request": "1" };
  for (const password of ["        ", "  short  "]) {
    assert.equal((await request(server, "POST", "/api/action", JSON.stringify({ type: "changePassword", password }), headers)).status, 400);
    assert.equal(saved, null);
  }
  const changed = await request(server, "POST", "/api/action", JSON.stringify({ type: "changePassword", password: "  synthetic-new  \n" }), headers);
  assert.equal(changed.status, 200);
  assert.equal(saved, "synthetic-new");
  const nextCookie = changed.headers["set-cookie"].split(";")[0];
  assert.equal((await request(server, "GET", "/api/dashboard", "", { cookie })).status, 401);
  assert.equal((await request(server, "GET", "/api/dashboard", "", { cookie: nextCookie })).status, 200);
  const restarted = createDashboardServer({ ...serverOptions, password: saved.trim() });
  assert.equal((await request(restarted, "GET", "/api/dashboard", "", { cookie: nextCookie })).status, 200);
  const denied = createDashboardServer({ ...serverOptions, actions: { changePassword() { throw new Error("Synthetic write denied"); } } });
  assert.equal((await request(denied, "POST", "/api/action", JSON.stringify({ type: "changePassword", password: "synthetic-failed" }), headers)).status, 400);
  assert.equal((await request(denied, "GET", "/api/dashboard", "", { cookie })).status, 200);
});

test("page scripts parse in every mode", () => {
  for (const options of [{}, { canEdit: true }, { canEdit: true, canSignOut: true }]) {
    const html = renderDashboardHtml(options);
    assert.doesNotThrow(() => new Function(html.split("<script>")[1].split("</script>")[0]), JSON.stringify(options));
  }
});

test("back-to-top appears after scrolling and honors reduced-motion preferences", () => {
  for (const canEdit of [false, true]) {
    const html = renderDashboardHtml({ canEdit });
    assert.match(html, /<button id="backToTop"[^>]*type="button"[^>]*aria-label=/u);
    const script = html.split("<script>")[1].split("</script>")[0];
    const section = script.slice(script.indexOf("const backToTop ="), script.indexOf('document.getElementById("reload")'));
    let onScroll;
    let onClick;
    let reducedMotion = false;
    const positions = [];
    const button = { hidden: true, addEventListener(event, listener) { assert.equal(event, "click"); onClick = listener; } };
    const window = {
      scrollY: 0,
      addEventListener(event, listener, options) { assert.equal(event, "scroll"); assert.equal(options.passive, true); onScroll = listener; },
      scrollTo(position) { positions.push(JSON.parse(JSON.stringify(position))); }
    };
    vm.runInNewContext(section, {
      document: { getElementById(id) { assert.equal(id, "backToTop"); return button; } }, window,
      matchMedia(query) { assert.equal(query, "(prefers-reduced-motion: reduce)"); return { matches: reducedMotion }; }
    });
    assert.equal(button.hidden, true);
    window.scrollY = 900;
    onScroll();
    assert.equal(button.hidden, false);
    onClick();
    assert.deepEqual(positions.pop(), { top: 0, behavior: "smooth" });
    reducedMotion = true;
    onClick();
    assert.deepEqual(positions.pop(), { top: 0, behavior: "auto" });
    window.scrollY = 0;
    onScroll();
    assert.equal(button.hidden, true);
  }
});

test("project data keeps the latest intent after long notes and reads without mutation", () => {
  const note = `${"历史笔记。\n".repeat(12000)}\n## 长期意图（2026-10-15）\n要证明通用能力。\n### 指标\n未见数据。\n## 预测\n下一轮预测。`;
  const root = fixtureProject({ ...researchFiles, ".dove/research/MENTOR_NOTES.md": note });
  const project = summarizeProject(root, { now: new Date(2026, 9, 16) });
  assert.equal(project.coreCapability, "从稀疏输入恢复完整结构并在未见类别上泛化");
  assert.deepEqual(project.longTermIntent, { date: "2026-10-15", text: "要证明通用能力。\n### 指标\n未见数据。", due: false });
  assert.equal(fs.readFileSync(path.join(root, ".dove/research/MENTOR_NOTES.md"), "utf8"), note);
  assert.equal(readProjectDocument(root, "MENTOR_NOTES.md"), null, "notes are not exposed as arbitrary documents");
});

test("core capability is read with English or Chinese explanatory labels", () => {
  for (const label of ["Core capability", "Core capability（核心能力）", "Core capability (核心能力)", "核心能力"]) {
    const identity = `${label}: 学会通用能力而不是逐例修补\n`;
    const root = fixtureProject({ ".dove/research/IDENTITY.md": identity });
    assert.equal(summarizeProject(root).coreCapability, "学会通用能力而不是逐例修补", label);
    assert.equal(fs.readFileSync(path.join(root, ".dove/research/IDENTITY.md"), "utf8"), identity);
  }
});

test("project view shows current judgment and a history empty state, never raw records", () => {
  const root = "/memory/project";
  const project = {
    root, name: "Project", mainline: "内部主线不应显示", coreCapability: "内部能力不应显示", rounds: [],
    plain: { at: new Date().toISOString(), stale: false, answer: { doing: "正在整理导师能判断的当前问题 <阶段>", progress: "已有一份可读摘要。", blocker: "跨域标注尚不足。", decisionState: "required", decision: "需要选择标注范围。" } },
    longTermIntent: { date: "2026-10-15", text: "内部长期意图不应显示", due: false }
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects: [project] }, selected: root, CAN_EDIT: false };
  vm.runInNewContext(`${section}\nrenderView();`, context);
  for (const value of ["近况", "目标与做法", "进展与认识", "阻碍", "待你决定", "正在整理导师能判断的当前问题 &lt;阶段&gt;", "已有一份可读摘要。"]) assert.ok(view.innerHTML.includes(value), value);
  assert.match(view.innerHTML, /<dl class="plain-summary">/u);
  assert.doesNotMatch(view.innerHTML, /plaincard|class="card"/u);
  assert.ok(!view.innerHTML.includes("正在整理导师能判断的当前问题 <阶段>"));
  for (const value of ["内部主线不应显示", "内部能力不应显示", "内部长期意图不应显示", "FRAMEWORK.md", "技术详情", "项目档案"]) assert.ok(!view.innerHTML.includes(value), value);
});

test("project view shows a natural empty state without raw fallbacks when the summary is missing", () => {
  const root = "/memory/project";
  const project = {
    root, name: "Project", mainline: "内部主线不应显示", currentSummary: "内部摘要不应显示",
    framework: { text: "内部框架原文不应显示" }, progress: { nextAction: { text: "内部动作不应显示" } }, rounds: []
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects: [project] }, selected: root, CAN_EDIT: false };
  vm.runInNewContext(`${section}\nrenderView();`, context);
  assert.match(view.innerHTML, /近况尚未发布/u);
  assert.doesNotMatch(view.innerHTML, /待决|待你决定|data-decision-state/u);
  assert.doesNotMatch(view.innerHTML, /内部主线不应显示|内部摘要不应显示|内部框架原文不应显示|内部动作不应显示|FRAMEWORK\.md|还没写/u);
});

test("overview projects without summaries stay compact and clickable", () => {
  const project = { root: "/memory/missing", name: "Missing summary" };
  let click;
  let destination;
  const button = { dataset: { root: project.root }, addEventListener(event, listener) { assert.equal(event, "click"); click = listener; } };
  const view = { innerHTML: "", querySelectorAll: () => [button] };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects: [project] }, select: (root) => { destination = root; } };
  const state = vm.runInNewContext(`${section}\nrenderOverview(); decisionState(data.projects[0]);`, context);
  assert.ok(view.innerHTML.includes(project.name));
  assert.ok(view.innerHTML.includes('data-root="' + project.root + '"'));
  assert.doesNotMatch(view.innerHTML, /class="doing"|class="progress"|class="overview-next"/u);
  assert.equal(state, null, "an absent view is not a decision");
  click();
  assert.equal(destination, project.root);
});

test("project overview leads with mentor decisions and current summaries", () => {
  const root = "/memory/project";
  const project = {
    root, name: "Project", mainline: "内部主线不应显示", roundStatus: "ongoing", lastActivity: Date.now(),
    plain: { stale: false, answer: { doing: "正在验证完整方法", progress: "已完成真实输入", next: "用完整开发集比较 Route–Schedule Matching for City Buses 与 Dynamic Time Warping。", blocker: "结果还未标证据", decision: "需要你决定是否换方法", decisionState: "required" } },
    currentSummary: "内部本轮摘要不应显示",
    progress: { pending: [{ text: "内部待答复不应显示。" }], nextAction: { text: "内部下一动作不应显示" } }
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects: [project] }, selected: null, mode: "overview" };
  vm.runInNewContext(`${section}\nrenderOverview();`, context);
  assert.ok(view.innerHTML.indexOf("需要你处理") < view.innerHTML.indexOf("各项目当前状态"));
  assert.match(view.innerHTML, /需要你决定是否换方法/u);
  assert.match(view.innerHTML, /正在验证完整方法/u);
  assert.match(view.innerHTML, /已完成真实输入/u);
  assert.match(view.innerHTML, /待你决定/u);
  assert.match(view.innerHTML, /class="attention-item"/u);
  assert.equal(view.innerHTML.split(project.plain.answer.decision).length - 1, 1, "only the attention section repeats the full question");
  const card = view.innerHTML.match(/<button class="overview-project"[\s\S]*?<\/button>/u)[0];
  assert.match(card, /data-decision-state="required"[^]*待你决定/u);
  assert.ok(card.includes(project.plain.answer.next), "the published next step is directly visible without shortening scientific names");
  assert.ok(card.indexOf(project.plain.answer.doing) < card.indexOf(project.plain.answer.progress));
  assert.ok(card.indexOf(project.plain.answer.progress) < card.indexOf(project.plain.answer.next));
  assert.ok(!card.includes(project.plain.answer.decision));
  assert.doesNotMatch(view.innerHTML, /内部主线不应显示|内部本轮摘要不应显示|内部待答复不应显示|内部下一动作不应显示/u);
});

function renderedResearchView(projects, expression, extra = {}) {
  const view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects }, selected: projects[0]?.root, CAN_EDIT: false, ...extra };
  vm.runInNewContext(`${section}\n${expression}`, context);
  return view.innerHTML;
}

function openedRecords(project) {
  return renderedResearchView([project], 'historyExpanded.set(selected, new Map([["records", true]])); renderView();');
}

test("a core-only publication leaves current empty while keeping its new synthesis readable", (t) => {
  const root = fixtureProject(researchFiles);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") }, now: Date.parse("2026-11-27T10:00:00Z") };
  const at = new Date(options.now).toISOString();
  const { recordsKey } = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const core = { schema: 2, checkedAt: at, at, recordsKey, complete: true, synthesis: "原先理解认为当前方法可以继续。" };
  const project = summarizeProject(root, options);
  for (const decisionState of ["none", "required"]) {
    writeDerivedCache(root, "project-history", core, options);
    const answer = {
      lead: "尚缺完整结果。", goal: "还原公交线路结构。", path: [{ title: "验证关键约束" }],
      stuck: [{ title: "关键约束尚未验证。" }], card: { doing: "还原公交线路结构。", latest: "尚缺完整结果。" },
      decisionState, decision: decisionState === "none" ? "过去无需追加决定。" : "过去需要决定资源。"
    };
    const material = plainStatusMaterial(project, options);
    const current = preparePlainStatus(project, answer, { ...options, expectedKey: material.key });
    writeDerivedCache(root, "project-history", { ...core, views: { current, framework: null } }, options);
    assert.equal(readPlainStatus(project, options).stale, false);
    const synthesis = "新的研究理解改变了前提，原待决说明已不代表当前判断。";
    const updatedAt = "2026-11-27T10:01:00.000Z";
    writeDerivedCache(root, "project-history", { ...core, checkedAt: updatedAt, at: updatedAt, synthesis, views: { current: null, framework: null } }, options);
    const plain = readPlainStatus(project, options);
    assert.equal(plain, null);
    const history = readProjectHistory(root, options);
    const overview = renderedResearchView([{ ...project, plain, history }], "renderOverview();");
    assert.match(overview, /当前记录：第 2 轮.*进行中/u);
    assert.match(overview, /近况尚未发布。可查看已有研究整理。/u);
    assert.doesNotMatch(overview, /需要你处理|data-decision-state|class="attention-item"|待决|待你决定/u);
    const detail = renderedResearchView([{ ...project, plain, history }], "renderView();");
    assert.match(detail, /当前记录：第 2 轮.*进行中.*近况尚未发布.*详细记录/u);
    assert.ok(!detail.includes(synthesis));
    assert.ok(openedRecords({ ...project, plain, history }).includes(synthesis));
    assert.equal(detail.split(new Date(updatedAt).toLocaleString("zh-CN")).length - 1, 1);
    for (const text of [answer.card.doing, answer.card.latest, answer.stuck[0].title, answer.decision]) assert.ok(!detail.includes(text), text);
    assert.doesNotMatch(detail, /整理中|正在更新|整理失败/u);
  }
});

test("research presentation shares one lazy inventory and publication across all three projections", (t) => {
  const root = fixtureProject({ ...researchFiles, ".dove/research/FRAMEWORK.md": "# Framework\nA complete structural comparison.\n" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") }, now: Date.parse("2026-12-04T10:00:00Z") };
  const at = new Date(options.now).toISOString();
  const { recordsKey } = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const core = { schema: 2, checkedAt: at, at, recordsKey, complete: true, synthesis: "First published understanding." };
  writeDerivedCache(root, "project-history", core, options);
  const project = summarizeProject(root, options);
  const current = preparePlainStatus(project, {
    lead: "A comparison is underway.", goal: "Recover the complete structure.", path: [{ title: "Compare complete methods" }],
    card: { doing: "Compare complete methods.", latest: "The comparison is incomplete." }, decisionState: "none"
  }, { ...options, expectedKey: plainStatusMaterial(project, options).key });
  const framework = prepareFrameworkPlain(root, {
    systems: [{ name: "Fixture system", tree: [] }], works: [], positioning: "First published framework.",
    selection: { gaps: [], candidates: [] }
  }, { ...options, expectedKey: frameworkPlainMaterial(root, options).key });
  const publication = { ...core, views: { current, framework } };
  writeDerivedCache(root, "project-history", publication, options);
  const expected = { plain: readPlainStatus(project, options), history: readProjectHistory(root, options), frameworkPlain: readFrameworkPlain(root, options) };
  assert.equal(expected.plain.stale, false);
  assert.equal(expected.history.sourceChanged, false);
  assert.equal(expected.frameworkPlain.sourceChanged, false);
  const later = "2026-12-04T10:01:00.000Z";
  const replacement = { ...publication, checkedAt: later, at: later, synthesis: "A later published understanding.", views: { current: null, framework: null } };
  const cacheFile = derivedCacheFile(root, "project-history", options.env);
  let publicationReads = 0;
  let inventories = 0;
  let failInventory = false;
  const fsOps = { ...fs,
    readFileSync(file, ...args) {
      assert.ok(file.startsWith(`${root}${path.sep}`), "only this fixture's records and publication are read");
      if (file === cacheFile) return JSON.stringify(++publicationReads === 1 ? publication : replacement);
      return fs.readFileSync(file, ...args);
    },
    realpathSync(file, ...args) {
      if (file === root) {
        inventories += 1;
        if (failInventory) throw new Error("Synthetic inventory failure");
      }
      return fs.realpathSync(file, ...args);
    },
    writeFileSync() { assert.fail("presentation does not write"); },
    renameSync() { assert.fail("presentation does not publish"); }
  };
  // Identity-card safety uses .native separately from the material inventory.
  fsOps.realpathSync.native = fs.realpathSync.native;
  const present = (extra = {}) => {
    publicationReads = 0;
    inventories = 0;
    return researchPresentation(project, { ...options, fsOps, ...extra });
  };
  assert.deepEqual(present(), expected, "all projections retain the same publication and standalone-reader semantics");
  assert.equal(publicationReads, 1);
  assert.equal(inventories, 1);

  fs.appendFileSync(path.join(root, ".dove/research/EVAL.md"), "\nNew evidence changes the comparison.\n");
  const changed = present();
  assert.equal(changed.plain.stale, true);
  assert.equal(changed.history.sourceChanged, true);
  assert.equal(changed.frameworkPlain.sourceChanged, true);
  assert.equal(inventories, 1, "the next presentation checks a new inventory");
  assert.equal(publicationReads, 1);

  failInventory = true;
  const failed = present();
  assert.equal(failed.plain.stale, true);
  assert.equal(failed.history.sourceChanged, true);
  assert.equal(failed.frameworkPlain.sourceChanged, true);
  assert.equal(inventories, 1, "a failed inventory is not retried by each projection");
  assert.equal(publicationReads, 1);
  for (const empty of [null, { ...publication, synthesis: null, views: { current: null, framework: null } }]) {
    assert.deepEqual(present({ publication: empty }), { plain: null, history: null, frameworkPlain: null });
    assert.equal(publicationReads, 0, "an explicit snapshot, including null, never reads a newer batch");
    assert.equal(inventories, 0, "without a usable view there is no freshness traversal");
  }
});

test("experience API returns published content with research freshness and no generation", async (t) => {
  const base = fixtureProject({});
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config") };
  const cases = {
    published: { published: true, complete: true }, empty: { published: true, empty: true, complete: true },
    pending: { published: true, complete: false, pending: true }, failed: { published: true, complete: false, failed: true, errorCode: "model" },
    "first-pending": { complete: false, pending: true }, "first-failed": { complete: false, failed: true, errorCode: "response" },
    "first-status-pending": { complete: false, pending: true, statusOnly: true },
    "first-status-failed": { complete: false, failed: true, statusOnly: true, errorCode: "not-a-public-code" },
    legacy: { complete: true }, changed: { published: true, complete: true, sourceChanged: true },
    "changed-empty": { published: true, empty: true, complete: true, sourceChanged: true },
    stale: { published: true, complete: true, old: true }, absent: null
  };
  const roots = Object.fromEntries(Object.keys(cases).map((name) => {
    const root = path.join(base, name);
    fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
    fs.writeFileSync(path.join(root, ".dove/research/MENTOR_NOTES.md"), "可迁移：原始笔记不得充当发布结果。\n");
    return [name, root];
  }));
  const at = "2026-11-11T10:00:00.000Z";
  const now = Date.parse(at) + 60000;
  const privateError = "fixture-private-error /private/model-request <script>secret()</script>";
  const item = { insight: "局部边界的改善仍可能破坏完整装配。", conditions: "约束依赖多个部件的绑定关系时。", sources: [{ id: "local-source", path: ".dove/research/rounds/001-result.md" }] };
  for (const [name, flags] of Object.entries(cases)) {
    if (!flags) continue;
    writeDerivedCache(roots[name], "project-history", {
      schema: 2, promptVersion: 4, checkedAt: flags.old ? "2026-11-09T10:00:00.000Z" : at,
      ...(name === "legacy" ? {} : { recordsKey: collectProjectHistorySources(roots[name], { env, includeTranscripts: false }).recordsKey }),
      at: flags.statusOnly ? null : at, synthesis: flags.statusOnly ? null : "综合可以早于首次经验发布。",
      ...(flags.published ? { completedAt: at, experiences: flags.empty ? [] : [item] } : {}),
      pending: Boolean(flags.pending), failed: Boolean(flags.failed), complete: flags.complete, sourceChanged: Boolean(flags.sourceChanged),
      errorCode: flags.errorCode, error: privateError, failureReason: privateError,
      draftExperiences: [{ ...item, insight: "未完成的经验不发布。" }]
    }, { env });
  }
  changeRegisteredProjects(Object.values(roots), [], { env });
  const fsOps = Object.create(fs);
  const reads = [];
  for (const method of ["readFileSync", "openSync", "readdirSync"]) fsOps[method] = (file, ...args) => {
    reads.push(String(file));
    return fs[method](file, ...args);
  };
  for (const method of ["writeFileSync", "renameSync"]) fsOps[method] = () => assert.fail("experience GET must never write");
  const actions = createDashboardActions({ env, packageOptions: { fsOps, now } });
  const server = await startDashboardServer({ collect: () => ({}), listRoots: () => Object.values(roots), actions, port: 0 });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/experience`);
    assert.equal(response.status, 200);
    const result = await response.json();
    const withItems = Object.keys(cases).filter((name) => cases[name]?.published && !cases[name].empty).sort();
    assert.deepEqual(result.items, withItems.map((name) => ({ project: name, at, root: roots[name], ...item, stale: Boolean(cases[name].pending || cases[name].failed || cases[name].sourceChanged), sourceChanged: Boolean(cases[name].sourceChanged) })));
    for (const project of result.projects) {
      const flags = cases[project.project];
      const readable = flags && !flags.statusOnly;
      assert.deepEqual(project, {
        root: roots[project.project], project: project.project,
        published: Boolean(flags?.published), at: flags?.published ? at : null,
        complete: readable ? flags.complete : null,
        stale: Boolean(readable && (!flags.complete || flags.sourceChanged || flags.pending || flags.failed || project.project === "legacy")), sourceChanged: Boolean(readable && (flags.sourceChanged || project.project === "legacy"))
      });
    }
    assert.ok(!JSON.stringify(result).includes(privateError), "cache errors and arbitrary failureReason values must never reach the API");
    assert.ok(!JSON.stringify(result).includes("未完成的经验不发布"));
    assert.ok(reads.length > 0);
    assert.ok(reads.every((file) => file.startsWith(env.XDG_CONFIG_HOME) || Object.values(roots).some((root) => file.startsWith(path.join(root, ".dove/research")))), JSON.stringify(reads));
    assert.ok(reads.every((file) => !file.endsWith(".jsonl")), "freshness reads no raw sessions");
    fs.appendFileSync(path.join(roots.published, ".dove/research/MENTOR_NOTES.md"), "新材料推翻了原解释的适用前提。\n");
    const changed = await (await fetch(`http://127.0.0.1:${server.address().port}/api/experience`)).json();
    const changedItem = changed.items.find((entry) => entry.root === roots.published);
    const changedProject = changed.projects.find((entry) => entry.root === roots.published);
    assert.equal(changedItem.stale, true);
    assert.equal(changedItem.sourceChanged, true);
    assert.equal(changedProject.stale, true);
    assert.equal(changedProject.sourceChanged, true);
    assert.equal(changedItem.insight, item.insight);
    assert.equal(changedItem.at, at);
    const view = { innerHTML: "" };
    const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
    const helpers = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
    const page = script.slice(script.indexOf("function renderExperience()"), script.indexOf("function renderCorrections()"));
    vm.runInNewContext(`${helpers}\n${page}\nrenderExperience();`, { document: { getElementById: () => view }, experience: changed });
    assert.ok(view.innerHTML.includes(`published · 整理于 ${new Date(at).toLocaleString("zh-CN")} · 材料已变化，待更新`));
    assert.ok(view.innerHTML.includes(item.insight));
    assert.doesNotMatch(view.innerHTML, /整理中|正在更新/u);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("experience view shows insight, conditions, provenance and completion time without source ids as prose", () => {
  const at = "2026-11-11T10:00:00.000Z";
  const item = { root: "/memory/peer", project: "观察来源项目", at, insight: "绑定关系 <完整机制>", conditions: "存在跨部件依赖时 & 尚待本地检验", sources: [{ id: "opaque-source-17", path: ".dove/research/rounds/001-result.md" }] };
  const projects = [{ root: item.root, project: item.project, published: true, at, pending: true, failed: false }, { root: "/memory/empty", project: "已完成空经验项目", published: true, at, pending: false, failed: false }];
  const view = { innerHTML: "" };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const helpers = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const page = script.slice(script.indexOf("function renderExperience()"), script.indexOf("function renderCorrections()"));
  const context = { document: { getElementById: () => view }, experience: { items: [item], projects } };
  vm.runInNewContext(`${helpers}\n${page}\nrenderExperience();`, context);
  for (const value of ["绑定关系 &lt;完整机制&gt;", "存在跨部件依赖时 &amp; 尚待本地检验", item.project, item.sources[0].path, "已完成空经验项目"]) assert.ok(view.innerHTML.includes(value), value);
  assert.ok(view.innerHTML.includes(new Date(at).toLocaleString("zh-CN")));
  assert.ok(!view.innerHTML.includes(item.sources[0].id));
  assert.ok(!view.innerHTML.includes("<完整机制>"));
  assert.equal(view.innerHTML.match(/<article /gu)?.length, 1, "pending work retains the last complete insight while an empty publication adds no fake row");
  for (const flags of [{ pending: false, failed: false }, { pending: true, failed: false }, { pending: false, failed: true }]) {
    context.experience = { items: [item], projects: [{ ...projects[0], ...flags }] };
    vm.runInNewContext("renderExperience();", context);
    assert.equal(view.innerHTML.split(item.project).length - 1, 1, "publication state shares the project metadata instead of repeating it below");
    assert.equal(view.innerHTML.split(new Date(at).toLocaleString("zh-CN")).length - 1, 1);
    if (flags.failed) assert.match(view.innerHTML, /整理失败，保留上次结果/u);
    else if (flags.pending) assert.match(view.innerHTML, /上次整理未完成，保留上次结果/u);
    assert.ok(view.innerHTML.includes(item.insight.replace("<", "&lt;").replace(">", "&gt;")));
  }
  context.experience = { items: [], projects: projects.slice(1) };
  vm.runInNewContext("renderExperience();", context);
  assert.equal(view.innerHTML.includes("<article "), false);
  assert.ok(view.innerHTML.includes("已完成空经验项目"));
});

test("experience metadata preserves publication status, retained results and snapshot updates without repeated headers", () => {
  const at = "2026-11-11T10:00:00.000Z";
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const helpers = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const page = script.slice(script.indexOf("function renderExperience()"), script.indexOf("function renderCorrections()"));
  const view = { innerHTML: "" };
  const project = { root: "/memory/experience", project: "经验来源", at, published: true };
  const item = { ...project, insight: "完整机制认识。", conditions: "跨部件依赖。", sources: [] };
  const context = vm.createContext({ document: { getElementById: () => view }, experience: null });
  vm.runInContext(`${helpers}\n${page}`, context);
  for (const [flags, state] of [
    [{ published: false, at: null, complete: null }, "尚未发布经验"],
    [{ published: false, at: null, pending: true }, "上次整理未完成，尚未发布"],
    [{ published: false, at: null, failed: true, failureReason: "本轮模型调用未完成。" }, "整理失败，尚未发布"],
    [{ published: true, complete: true }, "本次未提炼出可复用经验"],
    [{ published: true, complete: false }, "上次整理未完成，保留上次结果"],
    [{ published: true, pending: true }, "上次整理未完成，保留上次结果"],
    [{ published: true, failed: true, failureReason: "本轮模型调用未完成。" }, "整理失败，保留上次结果"],
    [{ published: true, complete: true, stale: true, sourceChanged: true }, "本次未提炼出可复用经验 · 材料已变化，待更新"],
    [{ published: false, at: null, complete: true, stale: true, sourceChanged: true }, "尚未发布经验 · 材料已变化，待更新"],
    [{ published: true, complete: true, stale: true }, "待更新"]
  ]) {
    context.experience = { items: [], projects: [{ ...project, ...flags }] };
    vm.runInContext("renderExperience();", context);
    assert.ok(view.innerHTML.includes(state), state);
    assert.ok(!view.innerHTML.includes("<article "), "publication state does not create an invented insight");
    if (flags.complete === false || flags.pending || flags.failed || !flags.published) assert.ok(!view.innerHTML.includes("本次未提炼出可复用经验"));
    if (flags.failed) assert.ok(view.innerHTML.includes(flags.failureReason));
    if (flags.at === null) assert.doesNotMatch(view.innerHTML, /整理于|保留上次结果/u);
  }
  context.experience = { items: [item], projects: [{ ...project, complete: true, sourceChanged: true, stale: true }] };
  vm.runInContext("renderExperience();", context);
  assert.match(view.innerHTML, /材料已变化，待更新/u);
  assert.match(view.innerHTML, /完整机制认识。/u);
  assert.doesNotMatch(view.innerHTML, /整理中|正在更新|整理失败|尚未完成|本次未提炼出可复用经验/u);
  context.experience = { items: [item, { ...item, insight: "另一条认识。" }], projects: [{ ...project, pending: true }] };
  vm.runInContext("renderExperience();", context);
  for (const text of [project.project, new Date(at).toLocaleString("zh-CN"), "上次整理未完成，保留上次结果"]) assert.equal(view.innerHTML.split(text).length - 1, 1, text);
  assert.equal(view.innerHTML.match(/<article /gu)?.length, 2);
  assert.match(view.innerHTML, /完整机制认识。/u);
  assert.match(view.innerHTML, /另一条认识。/u);
});

test("history pages only read native results and never expose a generation action", () => {
  const root = "/memory/native";
  for (const history of [null, { at: new Date().toISOString(), complete: true, answer: { origin: "原问题", stages: [] } }]) {
    for (const CAN_EDIT of [false, true]) {
      const project = { root, name: "Native", history };
      const html = renderedResearchView([project], "renderView();", {
        CAN_EDIT, act: () => assert.fail("rendering must not start generation")
      });
      assert.doesNotMatch(html, /organizeHistory|整理研究历程|整理中|正在更新|正在整理|排队/u);
      if (!history) assert.match(html, /尚未形成研究整理/u);
      else assert.match(html, /原问题/u);
    }
  }
  const source = renderDashboardHtml({ canEdit: true });
  assert.doesNotMatch(source, /organizeHistory|saveModelSettings|modelSettings|plainPending/u);
  assert.match(source, /id="figureBaseURL"/u);
  assert.match(source, /saveFigureSettings/u);
});

test("retired text actions are rejected while figure settings retain login, header and root checks", { timeout: 10000 }, async (t) => {
  const root = fixtureProject(researchFiles);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") };
  changeRegisteredProjects([root], [], { env });
  const actions = createDashboardActions({ env });
  const server = await startDashboardServer({ collect: () => ({}), listRoots: () => [root], actions, password: "synthetic-password", port: 0 });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (body, headers = {}) => fetch(`${base}/api/action`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) });
    assert.equal((await post({ type: "saveFigureSettings" }, { "x-dove-request": "1" })).status, 401);
    const login = await fetch(`${base}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ password: "synthetic-password" }) });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    assert.equal((await post({ type: "saveFigureSettings" }, { cookie })).status, 403);
    const headers = { cookie, "x-dove-request": "1" };
    assert.equal((await post({ type: "saveWatchConfig", root: "/unregistered" }, headers)).status, 404);
    for (const type of ["organizeHistory", "saveModelSettings"]) {
      assert.equal(typeof actions[type], "undefined");
      const response = await post({ type, root, settings: { model: "retired-text" } }, headers);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "不支持的操作" });
    }
    const figure = { baseURL: "https://images.example.test/v1", model: "fixture-image", apiKey: "synthetic-http-image-key" };
    const saved = await post({ type: "saveFigureSettings", settings: figure }, headers);
    assert.equal(saved.status, 200);
    const result = await saved.json();
    assert.deepEqual(result.result, { baseURL: figure.baseURL, model: figure.model, apiKeySet: true, savedKeySet: true });
    assert.ok(!JSON.stringify(result).includes(figure.apiKey));
    assert.equal((await post({ type: "saveFigureSettings", settings: { ...figure, baseURL: "invalid" } }, headers)).status, 400);
    const read = await fetch(`${base}/api/settings`, { headers: { cookie } });
    const body = await read.json();
    assert.equal(Object.hasOwn(body, "modelSettings"), false);
    assert.equal(body.figureSettings.model, figure.model);
    assert.ok(!JSON.stringify(body).includes(figure.apiKey));
    const host = await post({ type: "saveHostSettings", settings: { hostMigration: true } }, headers);
    assert.deepEqual(await host.json(), { ok: true, result: { hostMigration: true } });
    const cleared = await post({ type: "saveFigureSettings", settings: { clearApiKey: true } }, headers);
    assert.equal(cleared.status, 200);
    assert.equal((await cleared.json()).result.apiKeySet, false);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("project sidebar keeps full current work without duplicating dates or warnings", () => {
  const at = "2026-11-29T10:00:00Z";
  const project = { root: "/memory/time", name: "Time", plain: { at, stale: true, answer: { doing: "Route–Schedule Matching for City Buses 的完整目标。".repeat(20), progress: "当前进展" } } };
  const original = JSON.stringify(project);
  const list = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const picker = { innerHTML: "" };
  renderedResearchView([project], "renderList();", { mode: "overview", document: { getElementById: (id) => id === "list" ? list : picker } });
  assert.ok(list.innerHTML.includes(project.plain.answer.doing));
  assert.ok(!list.innerHTML.includes(project.plain.answer.progress), "the sidebar keeps only one current-work line");
  assert.ok(!list.innerHTML.includes(new Date(at).toLocaleString("zh-CN")));
  assert.doesNotMatch(list.innerHTML, /NaN|待更新|整理于/u);
  assert.equal(JSON.stringify(project), original, "the sidebar never truncates or mutates source data");
});

test("project history exposes every mainline and scientific tradeoff without opening records", () => {
  const stages = [
    { title: "整程行车时刻表", goal: "恢复完整的发车和到站时刻", period: "较早阶段", conclusion: "完整效果没有超过简单参照", methods: [] },
    { title: "到站延误概率", goal: "估计每个站点延误的概率", period: "11月6日起", changeReason: "改为验证较明确的概率问题", methods: [] },
    { title: "沿线延误传递", goal: "解释上游拥堵如何影响后续站点", period: "11月9日起", changeReason: "用户明确提升为新主线", current: true, methods: [
      { name: "分段延误估计", change: "用上一站的偏差修正下一站的预测", result: "完整未见数据上未兑现，但局部概率有改善", tradeoff: "局部收益没有变成完整能力", decision: "保留局部认识，不宣称成功" },
      { name: "路段组合预测", change: "按途经路段合并行程时间分布", result: "尚未实施", decision: "候选未选，不是新成果" }
    ], conclusion: "目标保留，方法仍在选择" }
  ];
  const project = { root: "/memory/history", name: "History", plain: { stale: false, answer: { decision: "需要选择方法", decisionState: "required" } }, history: { at: new Date().toISOString(), complete: true, answer: { origin: "从完整的公交行程预测出发", stages, openQuestions: ["完整任务效果还没有做成"] } } };
  const html = renderedResearchView([project], "renderView();");
  for (const text of ["整程行车时刻表", "到站延误概率", "沿线延误传递", "用户明确提升为新主线", "局部概率有改善", "候选未选，不是新成果", "完整任务效果还没有做成"]) assert.ok(html.includes(text), text);
  assert.ok(html.indexOf("整程行车时刻表") < html.indexOf("到站延误概率"));
  assert.ok(html.indexOf("到站延误概率") < html.indexOf("沿线延误传递"));
  assert.equal(html.match(/需要选择方法/gu)?.length, 1, "a pending decision is shown only once on a project page");
  assert.match(html, /<section class="history-timeline"><h2>走过的路<\/h2>/u);
  assert.equal(html.match(/<details class="history-stage"/gu)?.length, stages.length);
  assert.match(html, /data-history-root="\/memory\/history" data-history-stage="2"/u);
  for (const text of ["转向依据", "代价与局限", "还没解决的问题", stages[2].conclusion]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /class="card history-|说明全文|结果全文|FRAMEWORK\.md/u);
});

test("research synthesis can be opened independently of an event history", () => {
  const synthesis = "局部结果提示两种方法可能受同一信息瓶颈限制；值得核对的是站报与计划表的配对。";
  const project = { root: "/memory/synthesis", name: "Synthesis", history: { at: new Date().toISOString(), synthesis, answer: null } };
  const html = openedRecords(project);
  assert.ok(html.includes(synthesis));
  assert.match(html, /<article class="research-synthesis"><div class="reading md">/u);
  assert.doesNotMatch(html, /尚未形成研究整理|history-stages|history-stage="\d+"/u);
});

test("research synthesis uses safe Markdown and leaves stage details optional", () => {
  const synthesis = [
    "第一段讨论 **站序约束**，并保留 `F1`。",
    "接续同一段的证据。",
    "",
    "第二段比较完整结果。",
    "",
    "## 证据与解释",
    "| 方法 | F1 |",
    "| --- | --- |",
    "| 联合推理 | 0.72 |",
    "",
    "- 尚未解决跨域偏移。",
    "- 不把局部提升当成完整结果。",
    "",
    '<script>globalThis.executed = true</script><img src=x onerror="alert(1)"><svg onload="alert(2)">',
    "",
    '[危险链接](javascript:alert(3)) 与 [文献](https://example.invalid/paper) 只保留文字。',
    "",
    "```html",
    '<iframe src="javascript:alert(4)"></iframe>',
    "```"
  ].join("\n");
  const project = { root: '/memory/markdown"<root>', name: "Markdown", history: { at: new Date().toISOString(), complete: true, synthesis, answer: { origin: "原问题 <img src=x>", stages: [], openQuestions: ["未解 & 问题"] } } };
  const html = openedRecords(project);
  const article = html.match(/<article class="research-synthesis">([\s\S]*?)<\/article>/u)[1];
  assert.match(article, /<div class="reading md"><p>第一段讨论 <strong>站序约束<\/strong>，并保留 <code>F1<\/code>。 接续同一段的证据。<\/p><p>第二段比较完整结果。<\/p>/u);
  assert.match(article, /<h2>证据与解释<\/h2>/u);
  assert.match(article, /<table><thead><tr><th>方法<\/th><th>F1<\/th>/u);
  assert.match(article, /<td class="num">0\.72<\/td>/u);
  assert.match(article, /<ul><li>尚未解决跨域偏移。<\/li>/u);
  for (const text of ['&lt;script&gt;', '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', '&lt;svg onload=&quot;alert(2)&quot;&gt;', '&lt;iframe src=&quot;javascript:alert(4)&quot;&gt;']) assert.ok(article.includes(text), text);
  assert.doesNotMatch(article, /<(?:script|img|svg|iframe|a)\b/u, "untrusted HTML and arbitrary link targets never become elements or attributes");
  assert.ok(article.includes("危险链接"));
  assert.ok(article.includes("文献"));
  assert.ok(!article.includes("https://example.invalid"));
  assert.ok(html.indexOf("第一段讨论") < html.indexOf('class="history-timeline"'), "one-section articles precede the timeline");
  assert.doesNotMatch(html, /<details class="history-stage"/u, "an origin without stages needs no stage fold");
  const staged = openedRecords({ ...project, history: { ...project.history, answer: { ...project.history.answer, stages: [{ title: "阶段", methods: [] }] } } });
  assert.match(staged, /data-history-root="\/memory\/markdown&quot;&lt;root&gt;" data-history-stage="0"/u);
  assert.ok(html.includes("原问题 &lt;img src=x&gt;"));
  assert.ok(html.includes("未解 &amp; 问题"));
});

test("current work stays plain escaped text and keeps every blocker and next judgment point", () => {
  const answer = {
    doing: "**检验完整方法** <script>run()</script>",
    progress: "实测 F1=0.72，尚未跨域验证。",
    blocker: "不用改目标，但算力和跨域标注仍不足。下一步不能省略完整评测。",
    decision: "需要决定资源。", decisionState: "required", next: "比较全量结果 & 误差范围。"
  };
  const html = renderedResearchView([{ root: "/memory/current", name: "Current", plain: { at: new Date().toISOString(), stale: false, answer } }], "renderView();");
  assert.match(html, /<dd class="prose plain-doing">\*\*检验完整方法\*\* &lt;script&gt;run\(\)&lt;\/script&gt;<\/dd>/u);
  for (const text of [answer.progress, answer.blocker, answer.decision]) assert.equal(html.split(text).length - 1, 1, text);
  assert.match(html, /<dt>下一步<\/dt><dd class="prose plain-next">比较全量结果 &amp; 误差范围。<\/dd>/u);
  assert.ok(html.indexOf('plain-next') < html.indexOf('plain-blocker'));
  assert.ok(html.indexOf('plain-decision') < html.indexOf('plain-doing'), "required decisions lead beneath the project title");
  assert.doesNotMatch(html, /plaincard|<strong>|<script>/u);
});

test("current views lead with research and next steps without inventing blockers or decisions", () => {
  const answer = {
    doing: "用 Dynamic Time Warping 比较公交站报与计划表的差异。",
    progress: "单站配对准确率提高，完整班次的匹配率没有提高；跨夜班次仍是瓶颈。",
    next: "在同一组班次上比较按站名和按站序配对的结果。",
    decisionState: "none", decision: "不用再次批准既定方案。"
  };
  const project = { root: "/memory/research-first", name: "Research first", plain: { answer } };
  for (const expression of ["renderOverview();", "renderView();"]) {
    const html = renderedResearchView([project], expression);
    for (const text of [answer.doing, answer.progress, answer.next]) assert.equal(html.split(text).length - 1, 1, text);
    assert.ok(html.indexOf(answer.doing) < html.indexOf(answer.progress));
    assert.ok(html.indexOf(answer.progress) < html.indexOf(answer.next));
    assert.doesNotMatch(html, /需要你处理|待你决定|待决事项|无需决定|不用再次批准|阻碍|卡点尚未整理|这一项尚未整理/u);
  }
  for (const stale of [false, true]) {
    const unknown = { ...project, plain: { stale, answer: { ...answer, decisionState: "unknown", decision: undefined, next: undefined } } };
    for (const expression of ["renderOverview();", "renderView();"]) {
      const html = renderedResearchView([unknown], expression);
      if (stale) assert.doesNotMatch(html, /data-decision-state|待决情况未确认/u);
      else assert.match(html, /data-decision-state="unknown">待决情况未确认/u);
      assert.equal(html.match(/待更新/gu)?.length || 0, stale ? 1 : 0);
      assert.doesNotMatch(html, /需要你处理|下一步|暂无待决事项|无需决定/u);
    }
  }
});

test("project publication date and freshness are explained once for current work and synthesis", () => {
  const at = "2026-11-29T10:00:00Z";
  const project = {
    root: "/memory/same-publication", name: "Same publication",
    plain: { at, stale: true, answer: { doing: "班次匹配。", progress: "完整结果未兑现。", next: "比较误差机制。", decisionState: "required", decision: "此前需要决定标注规模。" } },
    history: { at, complete: true, sourceChanged: true, stale: true, synthesis: "完整结果表明跨夜班次在日期转换时被拆开。", answer: { origin: "核对车次归属。", stages: [] } },
    frameworkPlain: { at, sourceChanged: true, systems: [], works: [], selection: { landscape: "领域格局。", gaps: [], candidates: [] } }
  };
  const html = renderedResearchView([project], "renderView();");
  assert.equal(html.split(new Date(at).toLocaleString("zh-CN")).length - 1, 1);
  assert.equal(html.split("材料已变化，待更新").length - 1, 1);
  for (const text of [project.plain.answer.doing, project.plain.answer.progress, project.plain.answer.next]) assert.ok(!html.includes(text), text);
  assert.ok(html.indexOf(project.history.synthesis) < html.indexOf('class="history-timeline"'));
  assert.equal(html.match(/<article class="research-synthesis">/gu)?.length, 1);
  assert.doesNotMatch(html, /<h2>研究(?:综合|整理)<\/h2>/u, "the article does not repeat an extra section heading");
  assert.match(html, /<h2>走过的路<\/h2>/u);
  assert.match(html, /当时的认识和计划/u);
  assert.doesNotMatch(html, /data-decision-state|需要你处理|整理中|正在更新|此前需要决定标注规模/u);
  const freshProject = {
    ...project,
    plain: { ...project.plain, stale: false }, history: { ...project.history, sourceChanged: false, stale: false },
    frameworkPlain: { ...project.frameworkPlain, sourceChanged: false, stale: "旧主线" }
  };
  const fresh = renderedResearchView([freshProject], "renderView();");
  assert.doesNotMatch(fresh, /待更新|上一条主线/u, "a previous-mainline graph belongs on topics, not the current-work page");
  assert.match(fresh, /data-decision-state="required"/u);
});

test("old unfinished first passes remain empty rather than claiming background work", (t) => {
  const root = fixtureProject({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") };
  const checkedAt = "2026-11-25T10:00:00.000Z";
  for (const failed of [false, true]) {
    writeDerivedCache(root, "project-history", {
      schema: 2, checkedAt, at: null, synthesis: null, answer: null, complete: false,
      pending: !failed, failed, errorCode: "model", error: "private-request-body", failureReason: "private-cache-reason"
    }, { env });
    const history = readProjectHistory(root, { env, now: Date.parse(checkedAt) });
    assert.equal(history, null);
    for (const CAN_EDIT of [false, true]) {
      const html = renderedResearchView([{ root, name: "First pass", history }], "renderView();", { CAN_EDIT });
      const section = html.match(/<section class="research-history">([\s\S]*?)<\/section>/u)[1];
      assert.match(section, /尚未形成研究整理/u);
      assert.doesNotMatch(section, /保留已有内容|整理于|整理中|正在更新|organizeHistory/u);
      assert.doesNotMatch(section, /private-request-body|private-cache-reason|research-synthesis|<details/u);
    }
  }
});

test("history metadata distinguishes failed, pending, partial and stale without claiming a current stage", () => {
  const at = new Date().toISOString();
  for (const [flags, expected] of [
    [{ complete: true }, ""],
    [{ complete: false }, "上次整理未完成"],
    [{ complete: false, pending: true }, "上次整理未完成，保留已有内容"],
    [{ complete: false, pending: true, failed: true, stale: true, failureReason: "模型调用未完成。" }, "整理失败，保留已有内容"],
    [{ complete: true, stale: true }, "待更新"],
    [{ complete: true, sourceChanged: true, stale: true }, "材料已变化，待更新"]
  ]) {
    const project = { root: "/memory/states", name: "States", plain: { answer: {} }, history: { at, ...flags, synthesis: "已有综合。", answer: { stages: [{ title: "已知阶段", current: true, methods: [] }] } } };
    const html = renderedResearchView([project], "renderView();");
    assert.ok(html.includes("已有综合。"));
    assert.ok(html.includes("已知阶段"));
    if (expected) assert.ok(html.includes(expected), expected);
    if (flags.stale && !flags.sourceChanged) assert.ok(html.includes("待更新"));
    if (flags.failed) {
      assert.ok(!html.includes("整理中，尚未完成"), "failure wins over a stale pending flag");
      assert.ok(html.includes(flags.failureReason));
    }
    if (flags.sourceChanged) assert.doesNotMatch(html, /整理失败|整理中|正在更新|尚未完成/u);
    if (flags.complete === false || flags.stale) {
      assert.match(html, /上次整理时的当前方向/u);
      const overview = renderedResearchView([project], "renderOverview();");
      assert.ok(!overview.includes("已知阶段"), "old or partial stage must not become the overview's current phase");
    } else assert.match(html, /<span class="chip ongoing">当前方向<\/span>/u);
    assert.doesNotMatch(html, /已到日常检查时间/u);
  }
  for (const answer of [null, { origin: "", stages: [], openQuestions: [] }]) {
    const html = renderedResearchView([{ root: "/memory/empty-history", name: "Empty", history: { at, complete: false, answer } }], "renderView();");
    assert.match(html, /上次整理未完成/u);
    assert.match(html, /尚无可读的研究正文或历程/u);
    assert.doesNotMatch(html, /<details|history-stages|research-synthesis/u);
  }
});

test("partial and stale history keeps known stages but does not invent transition reasons", () => {
  const project = { root: "/memory/partial", name: "Partial", history: { at: new Date().toISOString(), stale: true, complete: false, answer: { origin: "旧目标", stages: [{ title: "旧阶段", goal: "原问题", methods: [] }, { title: "后续阶段", goal: "新问题", methods: [] }], openQuestions: [] } } };
  const html = renderedResearchView([project], "renderView();");
  for (const text of ["旧阶段", "后续阶段", "上次整理未完成", "待更新"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /确切时间未记录|没有明确记录这次转向的原因/u);
});

test("decision badges use exact typed states rather than wording or outdated decisions", () => {
  const staleProject = { root: "/memory/stale", name: "Stale", plain: { stale: true, answer: { decisionState: "none", decision: "过去无需决定。" } } };
  const projects = [
    { root: "/memory/required", name: "Required", plain: { stale: false, answer: { decisionState: "required", decision: "不用更换主线，但需要选择方法。" } } },
    { root: "/memory/none", name: "None", plain: { stale: false, answer: { decisionState: "none", decision: "无需决定。" } } },
    { root: "/memory/unknown", name: "Unknown", plain: { stale: false, answer: { decisionState: "unknown", decision: "暂无用户决定的证据。" } } },
    { root: "/memory/invalid", name: "Invalid", plain: { stale: false, answer: { decisionState: "NONE", decision: "未确认。" } } },
    staleProject,
    { root: "/memory/unchecked", name: "Unchecked", plain: { answer: { decisionState: "required", decision: "尚未核对的请求" } } },
    { root: "/memory/missing", name: "Missing" }
  ];
  const html = renderedResearchView(projects, "renderOverview();");
  assert.equal(html.match(/data-decision-state="required"/gu)?.length, 1);
  assert.doesNotMatch(html, /data-decision-state="none"/u);
  assert.equal(html.match(/data-decision-state="unknown"/gu)?.length, 1, "only the explicit fresh unknown state is shown; missing, stale and invalid views are not decisions");
  assert.equal(html.match(/不用更换主线，但需要选择方法。/gu)?.length, 1);
  assert.doesNotMatch(html, /暂无待决事项|无需决定。|Dove 按当前计划推进|当前没有需要你拍板/u);
  assert.match(html, /data-root="\/memory\/missing"/u);
  assert.match(html, /data-root="\/memory\/stale"/u);
  assert.match(html, /待决情况未确认/u);
  assert.match(html, /待更新/u);
  assert.doesNotMatch(html, /过去无需决定/u);
  const stale = renderedResearchView([staleProject], "renderView();");
  assert.doesNotMatch(stale, /data-decision-state|过去无需决定|待决/u);
  assert.equal(stale.match(/待更新/gu)?.length, 1);
  const unconfirmed = { root: "/memory/unconfirmed", name: "Unconfirmed", plain: { stale: false, answer: { decisionState: "unknown", decision: "旧描述称无需决定。" } } };
  assert.match(renderedResearchView([unconfirmed], "renderView();"), /待决情况未确认：旧描述称无需决定。/u);
});

test("topic view compares candidates without a progress summary and keeps the selected project", () => {
  const view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const list = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const picker = { innerHTML: "" };
  const script = renderDashboardHtml({ canEdit: true }).split("<script>")[1].split("</script>")[0];
  const functions = script.slice(script.indexOf("function esc("), script.indexOf("const backToTop ="));
  const project = { root: "/memory/second", name: "Second", frameworkPlain: { systems: [], works: [], selection: { landscape: "已有方法按整趟车估计", gaps: ["真实班次证据不足"], candidates: [{ key: "candidate-composition", name: "组合时段", idea: "按发车时段估计各段用时", difference: "不直接预测终点时刻", evidence: "当前只有单线证据", assumptions: "各时段可以区分", risk: "完整效果未知", verdict: "等待选择", status: "推荐不等于选定" }] } } };
  const context = { document: { getElementById: (id) => ({ view, list, picker })[id], querySelector: () => null }, data: { projects: [{ ...project, plain: { answer: { doing: "不应显示的项目进度" } } }] }, topics: { projects: [{ root: "/memory/first", name: "First" }, project] }, selected: project.root, mode: "topics", CAN_EDIT: true };
  vm.runInNewContext(`${functions}\nrenderTopics();`, context);
  assert.equal(context.selected, project.root);
  for (const text of ["已有方法按整趟车估计", "真实班次证据不足", "组合时段", "完整效果未知", "推荐不等于选定"]) assert.ok(view.innerHTML.includes(text), text);
  assert.doesNotMatch(view.innerHTML, /不应显示的项目进度|当前目标与工作|项目摘要|data-fw-panel=|data-fw-filter=/u);
  assert.doesNotMatch(view.innerHTML, /tPick|data-root=/u);
  assert.ok(view.innerHTML.includes(project.name));
  assert.match(list.innerHTML, /class="project active" data-root="\/memory\/second"/u);
  assert.match(view.innerHTML, /id="topicProject"/u);
  vm.runInNewContext('data.projects = []; renderTopics();', context);
  assert.match(view.innerHTML, /组合时段/u, "a topics-only project remains comparable");
  assert.doesNotMatch(view.innerHTML, /id="topicProject"/u, "do not link to a project filtered out of the dashboard");
  assert.equal(context.selected, project.root);
});

function topicNavigation(state = {}) {
  const element = (extra = {}) => ({ innerHTML: "", listeners: {}, addEventListener(event, fn) { this.listeners[event] = fn; }, ...extra });
  const details = element();
  const view = element({ querySelectorAll: () => [], querySelector: () => view.innerHTML.includes('id="topicProject"') ? details : null });
  const list = element({ buttons: [], querySelector: () => null, querySelectorAll() {
    this.buttons = [...this.innerHTML.matchAll(/<button class="(project[^"]*)" data-root="([^"]+)"/gu)].map(([, className, root]) => element({ className, dataset: { root } }));
    return this.buttons;
  } });
  const picker = element();
  const navTopics = { classList: { remove() {}, toggle() {} } };
  const elements = { view, list, picker, navTopics, meta: {} };
  const timers = new Map();
  const location = { hash: "#topics" };
  const context = vm.createContext({
    document: { getElementById: (id) => elements[id], querySelectorAll: () => [] }, location,
    history: { replaceState: (_state, _title, hash) => { location.hash = hash; } },
    mode: "topics", selected: null, data: { projects: [] }, topics: { projects: [] }, topicsRequest: null, topicsTimer: null, CAN_EDIT: false,
    setTimeout: (fn) => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: (id) => timers.delete(id),
    fetch: () => assert.fail("unexpected request"), ...state
  });
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const functions = script.slice(script.indexOf("function esc("), script.indexOf("const backToTop ="));
  const pickerBinding = script.slice(script.indexOf('document.getElementById("picker").addEventListener'), script.indexOf('document.getElementById("theme").addEventListener'));
  vm.runInContext(`${functions}\n${pickerBinding}`, context);
  return { context, view, list, picker, details, timers, location, eval: (code) => vm.runInContext(code, context) };
}

function topicProject(root, name) {
  return { root, name, plain: null, history: null, frameworkPlain: { systems: [], works: [], selection: { landscape: `${name} candidate comparison`, gaps: [], candidates: [] } } };
}

function assertTopicSelection(page, project) {
  assert.equal(page.context.mode, "topics");
  assert.equal(page.context.selected, project.root);
  assert.equal(page.location.hash, "#topics");
  assert.equal(page.list.buttons.find((button) => button.className.includes("active"))?.dataset.root, project.root);
  assert.ok(page.picker.innerHTML.includes(`value="${project.root}" selected`));
  assert.ok(page.view.innerHTML.includes(project.name));
}

test("sidebar and mobile project selection stay in topics while explicit history opens the project", () => {
  const first = topicProject("/memory/first", "First");
  const second = topicProject("/memory/second", "Second");
  const page = topicNavigation({ data: { projects: [first] }, topics: { projects: [first, second] } });
  page.eval("renderTopics(); topicsTimer = setTimeout(loadTopics, 30000); saveFrameworkState(selected, {path:['模型'], view:'ours'});");
  assertTopicSelection(page, first);
  assert.doesNotMatch(page.view.innerHTML, /tPick/u);
  page.list.buttons.find((button) => button.dataset.root === second.root).listeners.click();
  assertTopicSelection(page, second);
  assert.ok(page.view.innerHTML.includes(second.frameworkPlain.selection.landscape));
  assert.doesNotMatch(page.view.innerHTML, /id="topicProject"/u);
  assert.equal(page.timers.size, 1, "switching projects keeps the topics poll scheduled");
  page.picker.listeners.change({ target: { value: first.root } });
  assertTopicSelection(page, first);
  assert.equal(page.eval("frameworkStates.get(selected).view"), "ours");
  assert.equal(page.timers.size, 1);
  page.details.listeners.click();
  assert.equal(page.context.mode, "projects");
  assert.equal(page.context.selected, first.root);
  assert.equal(page.location.hash, `#${encodeURIComponent(first.root)}`);
  assert.equal(page.timers.size, 0);
  assert.ok(page.view.innerHTML.includes('class="project-heading"'));
  page.picker.listeners.change({ target: { value: first.root } });
  assert.equal(page.context.mode, "projects", "project selection outside topics keeps its existing destination");
});

test("topics navigation includes topic-only projects and preserves selected dashboard projects across snapshots", async () => {
  const first = topicProject("/memory/first", "First");
  const second = topicProject("/memory/second", "Second");
  const page = topicNavigation({ data: null, topics: { projects: [first, second] } });
  page.eval("renderTopics();");
  assertTopicSelection(page, first);
  page.list.buttons.find((button) => button.dataset.root === second.root).listeners.click();
  page.context.fetch = async () => ({ ok: true, json: async () => ({ projects: [second], generatedAt: new Date().toISOString() }) });
  await page.eval("load();");
  assertTopicSelection(page, second);
  page.context.topics = { projects: [first] };
  page.eval("renderTopics();");
  assertTopicSelection(page, second);
  assert.ok(!page.view.innerHTML.includes(first.frameworkPlain.selection.landscape));
  assert.doesNotMatch(page.view.innerHTML, /id="topicProject"/u);
  page.context.data = { projects: [] };
  page.eval("renderTopics();");
  assertTopicSelection(page, first);
  page.context.topics = { projects: [] };
  page.eval("renderTopics();");
  assert.equal(page.context.selected, null);
  assert.equal(page.list.buttons.length, 0);
  assert.doesNotMatch(page.picker.innerHTML, /\/memory\//u);
});

test("topics and its sidebar use one complete response even when dashboard polls arrive out of order", async () => {
  const root = "/memory/publication";
  const earlier = {
    ...topicProject(root, "Earlier"),
    plain: { at: "2026-11-28T10:00:00Z", answer: { doing: "旧目标与做法。", progress: "旧近况。", decisionState: "required", decision: "旧待决。" } },
    history: { at: "2026-11-28T10:00:00Z", complete: true, synthesis: "旧综合。" }
  };
  const at = "2026-11-29T10:00:00Z";
  const latest = {
    ...topicProject(root, "Latest"),
    plain: { at, answer: { doing: "新目标与做法。", progress: "新进展与认识。", decisionState: "none" } },
    history: { at, complete: true, synthesis: "新综合。" },
    frameworkPlain: { at, systems: [], works: [], positioning: "新定位：用站序核对班次归属。", selection: { landscape: "新领域比较。", gaps: [], candidates: [] } }
  };
  const page = topicNavigation({ data: { projects: [earlier] }, topics: { projects: [earlier] }, selected: root });
  page.eval("renderTopics();");
  page.context.fetch = async (url) => ({ ok: true, json: async () => structuredClone(url === "/api/topics" ? { projects: [latest] } : { projects: [earlier], generatedAt: at }) });
  await page.eval("loadTopics();");
  assertTopicSelection(page, latest);
  assert.ok(page.list.innerHTML.includes(latest.plain.answer.doing));
  assert.ok(!page.list.innerHTML.includes(latest.plain.answer.progress));
  assert.equal(page.eval("projectsForNavigation()[0].history.synthesis"), latest.history.synthesis);
  assert.ok(page.view.innerHTML.includes(latest.frameworkPlain.positioning));
  assert.equal(page.view.innerHTML.split(new Date(at).toLocaleString("zh-CN")).length - 1, 1);
  await page.eval("load();");
  assertTopicSelection(page, latest);
  for (const html of [page.view.innerHTML, page.list.innerHTML]) {
    assert.doesNotMatch(html, /旧目标与做法|旧近况|旧待决|旧综合|Earlier candidate comparison/u);
    assert.ok(!html.includes(new Date(earlier.history.at).toLocaleString("zh-CN")));
  }
  assert.ok(page.list.innerHTML.includes(latest.plain.answer.doing));
  assert.doesNotMatch(page.view.innerHTML, /新目标与做法|新进展与认识|新综合/u, "topics does not repeat the project progress or synthesis");
});

test("null topic views never fall back to an older dashboard publication", async () => {
  const root = "/memory/empty-current";
  const old = {
    ...topicProject(root, "Old"),
    plain: { at: "2026-11-28T10:00:00Z", answer: { doing: "旧近况不能借用。", progress: "旧进展不能借用。", decisionState: "required", decision: "旧决定不能借用。" } },
    history: { at: "2026-11-28T10:00:00Z", synthesis: "旧综合不能借用。" }
  };
  const current = { root, name: "Current", plain: null, history: { at: "2026-11-29T10:00:00Z", synthesis: "新综合仍可读。" }, frameworkPlain: null };
  const topicOnly = topicProject("/memory/topics-only", "Topics only");
  const page = topicNavigation({ data: { projects: [old] }, topics: { projects: [current, topicOnly] }, selected: root });
  page.eval("renderTopics();");
  const project = page.eval("projectsForNavigation().find((project) => project.root === selected)");
  assert.equal(project.plain, null);
  assert.equal(project.frameworkPlain, null);
  assert.equal(project.history, current.history);
  assert.match(page.list.innerHTML, /近况尚未发布/u);
  assert.match(page.view.innerHTML, /选题与定位尚未发布/u);
  for (const html of [page.view.innerHTML, page.list.innerHTML]) assert.doesNotMatch(html, /旧近况不能借用|旧进展不能借用|旧决定不能借用|旧综合不能借用|Old candidate comparison/u);
  page.list.buttons.find((button) => button.dataset.root === topicOnly.root).listeners.click();
  page.context.fetch = async () => ({ ok: true, json: async () => ({ projects: [old], generatedAt: current.history.at }) });
  await page.eval("load();");
  assertTopicSelection(page, topicOnly);
  assert.ok(page.view.innerHTML.includes(topicOnly.frameworkPlain.selection.landscape));
  assert.doesNotMatch(page.view.innerHTML, /id="topicProject"/u);
  page.context.topics = { projects: [topicOnly] };
  page.eval("chooseProject(data.projects[0].root);");
  assert.equal(page.eval("projectsForNavigation().find((project) => project.root === selected).plain"), undefined, "dashboard-only navigation contributes identity, not another publication's views");
  assert.doesNotMatch(page.list.innerHTML, /旧近况不能借用|旧进展不能借用/u);
});

test("topics responses synchronize first selection and retain a project chosen during refresh", async () => {
  const first = topicProject("/memory/first", "First");
  const second = topicProject("/memory/second", "Second");
  let resolve;
  let requests = 0;
  const page = topicNavigation({ data: { projects: [first, second] }, topics: null, fetch: () => { requests += 1; return new Promise((done) => { resolve = done; }); } });
  page.eval("renderTopics();");
  const initial = page.eval("loadTopics();");
  assert.equal(requests, 1);
  resolve({ ok: true, json: async () => ({ projects: [first, second] }) });
  await initial;
  assertTopicSelection(page, first);
  const refreshed = page.eval("loadTopics();");
  page.list.buttons.find((button) => button.dataset.root === second.root).listeners.click();
  assertTopicSelection(page, second);
  resolve({ ok: true, json: async () => ({ projects: [first, second] }) });
  await refreshed;
  assert.equal(requests, 2);
  assertTopicSelection(page, second);
  assert.equal(page.timers.size, 1);
});

test("dashboard arriving after topics refreshes the project navigation without changing selection", async () => {
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const load = script.slice(script.indexOf("let dashboardRequest = null;"), script.indexOf("const backToTop ="));
  const project = { root: "/memory/second", name: "Second" };
  let rendered = 0;
  const context = { mode: "topics", topics: { projects: [project] }, selected: project.root, data: null,
    document: { getElementById: () => ({ textContent: "" }) }, location: {}, setTimeout: () => {}, clearTimeout: () => {},
    renderList: () => {}, renderTopics: () => { rendered += 1; },
    fetch: async () => ({ ok: true, json: async () => ({ projects: [project], generatedAt: new Date().toISOString() }) }) };
  await vm.runInNewContext(`${load}\nload();`, context);
  assert.equal(rendered, 1, "arrival of the main list repairs the pending topic link immediately");
  assert.equal(context.selected, project.root);
});

test("dashboard wraps dense content without horizontal scrolling", () => {
  const html = renderDashboardHtml();
  assert.match(html, /body \{[^}]*overflow-x: hidden/u);
  assert.match(html, /\.tablewrap \{ overflow: hidden;/u);
  assert.match(html, /table \{[^}]*table-layout: fixed/u);
  assert.match(html, /th, td \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;[^}]*word-break: break-word/u);
  assert.match(html, /\.md pre \{[^}]*overflow: visible;[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere/u);
  assert.doesNotMatch(html, /\.tablewrap \{[^}]*overflow-x:\s*auto/u);
});

test("round summaries give the trajectory its goal, expected result and actual outcome", async () => {
  const { summarizeRoundText } = await import("../src/core/dashboard-data.mjs");
  const brief = "作者：导师\n方法版本：v2\n\n一句话：用 [全量数据](x.md) 检验 **新解码器** 是否减少漏报。\n\n## 预期结果\n- 漏报下降一半；没下降就换对应方法。\n\n## 细节\n略";
  assert.deepEqual(summarizeRoundText(brief, "brief"), { summary: "用 全量数据 检验 新解码器 是否减少漏报。", expected: "漏报下降一半；没下降就换对应方法。" });
  const result = "# 结果\nAuthor: mentor\n\n漏报从 30% 降到 18%。\n\n## 预期与实际\n| 项目 | 预测 | 实际 |\n|---|---|---|\n| 漏报 | 15% | 18% |\n\n## 改了什么\n解码器";
  assert.deepEqual(summarizeRoundText(result, "result"), { summary: "漏报从 30% 降到 18%。", actual: "漏报：15% → 18%；" });
});

const methodArguments = {
  problem: `${"官方真实开发集仍有漏报，原始结果见 results/dev.json。".repeat(20)}\n\n具体失败：稀疏输入下漏掉完整结构。`,
  externalMethods: "论文 A 的逐片段解码不能约束整体覆盖。\n真实开发集对照仍漏掉 18%，见 [原始结果](results/baseline.json)。",
  change: "联合生成完整结构，直接约束覆盖。\n\n#### 预期与成立、失败条件\n预期：真实开发集漏报下降。\n成立：漏报下降且完整结构准确率不退步。\n失败：漏报不降或准确率退步。"
};

function methodBrief(userReply = "") {
  return `# 联合生成\n\n## 方法设计\n### 要解决什么问题\n${methodArguments.problem}\n\n### 外部方法为什么不行\n${methodArguments.externalMethods}\n\n### 我们的改法为什么能修\n${methodArguments.change}\n${userReply ? `\n### 用户答复\n${userReply}\n` : ""}\n## 本轮安排\n只修评测。\n`;
}

test("method design reads the current brief reference without shortening arguments or inventing consent", () => {
  const userReply = "2026-10-22 · 出处：当前会话\n用户原话：我看过了，先别开工，我还有问题。";
  const identity = `${researchFiles[".dove/research/IDENTITY.md"]}Method design: rounds/002-brief.md\n`;
  const brief = methodBrief(userReply);
  const root = fixtureProject({ ...researchFiles, ".dove/research/IDENTITY.md": identity, ".dove/research/rounds/002-brief.md": brief });
  assert.deepEqual(summarizeProject(root).methodDesign, { source: "rounds/002-brief.md", ...methodArguments, userReply, missing: [] });
  assert.equal(fs.readFileSync(path.join(root, ".dove/research/IDENTITY.md"), "utf8"), identity);
  assert.equal(fs.readFileSync(path.join(root, ".dove/research/rounds/002-brief.md"), "utf8"), brief);
});

test("later repair and evaluation rounds keep the explicitly referenced method design", () => {
  const root = fixtureProject({
    ...researchFiles,
    ".dove/research/IDENTITY.md": "Current round: rounds/003-brief.md\nRound status: ongoing\nMethod design: rounds/002-brief.md\n",
    ".dove/research/rounds/002-brief.md": methodBrief(),
    ".dove/research/rounds/003-brief.md": "# 修复官方评测\n\n一句话：修复评分接口，不改方法。\n"
  });
  const project = summarizeProject(root);
  assert.equal(project.currentRound, "rounds/003-brief.md");
  assert.deepEqual(project.methodDesign, { source: "rounds/002-brief.md", ...methodArguments, userReply: null, missing: [] });
});

test("annotated and linked method references resolve the same local brief in the dashboard", () => {
  for (const reference of [
    "rounds/002-brief.md（用户已批准）",
    "[第2轮方法](rounds/002-brief.md#方法设计)"
  ]) {
    const root = fixtureProject({
      ...researchFiles,
      ".dove/research/IDENTITY.md": `Current round: rounds/003-brief.md\nRound status: ongoing\nMethod design: ${reference}\n`,
      ".dove/research/rounds/002-brief.md": methodBrief(),
      ".dove/research/rounds/003-brief.md": "# 修复官方评测\n\n一句话：修复评分接口，不改方法。\n"
    });
    assert.deepEqual(summarizeProject(root).methodDesign, { source: "rounds/002-brief.md", ...methodArguments, userReply: null, missing: [] }, reference);
  }
});

test("without a method reference only the current brief supplies a design, never an older card", () => {
  const root = fixtureProject({ ...researchFiles, ".dove/research/rounds/001-brief.md": methodBrief("旧方法的用户答复。") });
  assert.equal(summarizeProject(root).methodDesign, null);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/002-brief.md"), methodBrief());
  assert.deepEqual(summarizeProject(root).methodDesign, { source: "rounds/002-brief.md", ...methodArguments, userReply: null, missing: [] });
});

test("dashboard does not carry an old method design across a stopped mainline", () => {
  const root = fixtureProject({
    ...researchFiles,
    ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\nMainline: 新问题\nPrevious mainline: 到第 3 轮，2026-11-05 用户叫停\nMethod design: rounds/002-brief.md\n",
    ".dove/research/rounds/002-brief.md": methodBrief(),
    ".dove/research/rounds/004-brief.md": "# 新问题\n对准：新问题第一版\n"
  });
  assert.equal(summarizeProject(root).methodDesign, null);
});

test("method design reports a missing argument even when a user reply was recorded", () => {
  const root = fixtureProject({
    ...researchFiles,
    ".dove/research/rounds/002-brief.md": "## 方法设计\n### 要解决什么问题\n真实数据上的漏报。\n### 我们的改法为什么能修\n覆盖约束；预期漏报下降，否则失败。\n### 用户答复\n2026-10-22 · 当前会话：我还没看完。\n"
  });
  const design = summarizeProject(root).methodDesign;
  assert.equal(design.problem, "真实数据上的漏报。");
  assert.equal(design.externalMethods, null);
  assert.deepEqual(design.missing, [METHOD_ARGUMENTS.find(([key]) => key === "externalMethods")[1]]);
  assert.equal(design.userReply, "2026-10-22 · 当前会话：我还没看完。");
});

test("an explicit method reference must name a local round brief and never falls back to the current design", () => {
  const root = fixtureProject({ ...researchFiles, ".dove/research/rounds/002-brief.md": methodBrief() });
  for (const reference of ["rounds/002-result.md", "rounds/099-brief.md"]) {
    fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Current round: rounds/002-brief.md\nMethod design: ${reference}\n`);
    const design = summarizeProject(root).methodDesign;
    assert.equal(design.source, reference);
    assert.ok(design.error);
    assert.equal(design.problem, undefined);
  }
});

test("fenced examples do not create a method design or a user reply", () => {
  for (const fence of ["```", "~~~"]) {
    const example = `${fence}markdown\n## 方法设计\n### 要解决什么问题\n示例问题。\n### 外部方法为什么不行\n示例外部方法。\n### 我们的改法为什么能修\n示例改法。\n### 用户答复\n示例：已同意开工。\n${fence}`;
    const root = fixtureProject({ ...researchFiles, ".dove/research/rounds/002-brief.md": example });
    assert.equal(summarizeProject(root).methodDesign, null, "a fenced design is not a real design");
    const problem = `${methodArguments.problem}\n\n${example}\n围栏之后的问题依据。`;
    fs.writeFileSync(path.join(root, ".dove/research/rounds/002-brief.md"), methodBrief().replace(methodArguments.problem, problem));
    assert.deepEqual(summarizeProject(root).methodDesign, { source: "rounds/002-brief.md", ...methodArguments, problem, userReply: null, missing: [] }, "example headings remain original text, not user consent");
  }
});

test("project view explains current work without exposing internal action and history records", () => {
  const root = "/memory/project";
  const project = {
    root, name: "Project", mainline: "内部主线", currentRound: "rounds/003-brief.md",
    rounds: [{ number: 3, title: "内部轮次", brief: { file: "003-brief.md", summary: "内部摘要" } }],
    methodDesign: { source: "rounds/003-brief.md", problem: "内部方法问题", externalMethods: "内部外部方法", change: "内部改法", userReply: "内部答复" },
    evaluation: { tables: [{ header: ["内部指标"], rows: [["内部结果"]] }] },
    progress: { nextAction: { text: "内部下一动作" }, practice: [{ quote: "内部原话" }], ledger: { rows: [{ number: 3 }] } },
    plain: { answer: { doing: "导师可读的当前工作", progress: "导师可读的进展", blocker: "导师可读的阻塞", decision: "需要你拍板：是否继续" } }
  };
  const view = { innerHTML: "", querySelectorAll: () => [] };
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const section = script.slice(script.indexOf("function esc("), script.indexOf("function rerender()"));
  const context = { document: { getElementById: () => view }, data: { projects: [project] }, selected: root, CAN_EDIT: false };
  vm.runInNewContext(`${section}\nrenderView();`, context);
  assert.match(view.innerHTML, /导师可读的当前工作/u);
  assert.doesNotMatch(view.innerHTML, /需要你拍板：是否继续/u, "untyped text is not a user decision");
  assert.doesNotMatch(view.innerHTML, /内部主线|rounds\/003-brief\.md|内部轮次|内部摘要|内部方法问题|内部外部方法|内部改法|内部答复|方法设计|技术详情|内部指标|内部结果|内部下一动作|内部原话|进展和历史|科研轨迹|评测结果/u);
});
