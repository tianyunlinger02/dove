import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

import { createDashboardActions } from "../src/cli/dashboard-actions.mjs";
import { createDashboardServer, renderDashboardHtml } from "../src/cli/dashboard-server.mjs";
import { collectDashboard, researchPresentation, summarizeProject } from "../src/core/dashboard-data.mjs";
import { prepareDream, saveDream } from "../src/core/dream.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory } from "../src/core/project-history.mjs";
import { changeRegisteredProjects } from "../src/core/project-registry.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { subagentStartOutput } from "../src/core/subagent-start-hook.mjs";

function fixture(t) {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "dove-presentation-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  const research = path.join(root, ".dove/research");
  fs.mkdirSync(path.join(research, "topics"), { recursive: true });
  fs.writeFileSync(path.join(research, "IDENTITY.md"), "Mainline: 研究共享关系如何帮助完整结构生成\n");
  fs.writeFileSync(path.join(research, "topics/PROJECT.md"), "# 结构生成\n比较显式关系与独立生成。\n");
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"), TMPDIR: path.join(base, "tmp") };
  const options = { env, now: 0, refreshOriginals: false };
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const publish = (label, decision) => {
    const prepared = prepareDream(root, options);
    const material = read(prepared.materials);
    const value = {
      ...read(prepared.format).result,
      synthesis: `研究理解 ${label}`,
      history: null,
      experiences: [],
      views: {
        current: { key: read(material.views.current).key, answer: {
          lead: `项目概况 ${label}`, goal: `研究目标 ${label}`, path: [{ title: `走过的路 ${label}` }],
          decisionState: decision ? "required" : "none", decision,
          card: { doing: `研究做法 ${label}`, latest: `所得认识 ${label}`, next: `接续工作 ${label}` }
        } },
        framework: { key: read(material.views.framework).key, answer: { systems: [], works: [], positioning: `研究定位 ${label}`, selection: { landscape: `方法比较 ${label}`, gaps: [], candidates: [] } } }
      }
    };
    fs.writeFileSync(prepared.resultFile, JSON.stringify(value));
    const result = saveDream(root, prepared.resultFile, options);
    assert.equal(result.status, "saved", JSON.stringify(result));
    return fs.readFileSync(derivedCacheFile(root, "project-history", env));
  };
  return { root, research, options, publish };
}

test("same-day handoff and a later result update only record facts until the next publication", async (t) => {
  const { root, research, options, publish } = fixture(t);
  options.now = Date.parse("2026-12-11T10:00:00Z");
  fs.appendFileSync(path.join(research, "IDENTITY.md"), "Current round: rounds/075-stage4b-run-brief.md\nRound status: ongoing\n");
  const rounds = path.join(research, "rounds");
  fs.mkdirSync(rounds);
  fs.writeFileSync(path.join(rounds, "075-stage4b-run-brief.md"), "一句话：PRIVATE_STAGE\n");
  fs.writeFileSync(path.join(rounds, "075-stage4a-test-result.md"), "判定：未兑现\n结果证据：真实评测\n实测：旧条件 0.20\n实测时间：2026-12-09\n");
  fs.writeFileSync(path.join(rounds, "075-result.md"), "判定：方法取舍\n结果证据：内部检查\n");
  const decision = "请决定是否扩大预算。";
  publish("A", decision);
  const host = (source) => sessionStartOutput({ source, session_id: "author" }, null, { ...options, project: root }).hookSpecificOutput.additionalContext;
  const initial = host("startup");
  assert.match(initial, /075-stage4b-run-brief\.md，进行中/u);
  assert.match(initial, /075-stage4a-test-result\.md[^\n]*未兑现[^\n]*旧条件 0\.20/u);
  assert.match(initial, /075-result\.md[^\n]*方法取舍/u);
  const server = createDashboardServer({ collect: () => collectDashboard({ ...options, projects: [root] }) });
  const script = renderDashboardHtml().split("<script>")[1].split("</script>")[0];
  const read = async () => {
    const data = await new Promise((resolve) => server.emit("request", { method: "GET", url: "/api/dashboard" }, {
      writeHead(status) { assert.equal(status, 200); }, end(body) { resolve(JSON.parse(body)); }
    }));
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|HANDOFF|stage4|旧条件/u);
    const view = { innerHTML: "", querySelectorAll: () => [] };
    const page = vm.createContext({ data, selected: root, document: { getElementById: () => view } });
    vm.runInContext(script.slice(script.indexOf("function esc("), script.indexOf("function rerender()")), page);
    vm.runInContext("renderOverview()", page);
    const home = view.innerHTML;
    vm.runInContext("renderView()", page);
    return { ...data.projects[0], home, detail: view.innerHTML };
  };
  const first = await read();
  assert.match(first.home, /需要你处理.*扩大预算/u);
  assert.match(first.recordStatus, /进行中.*同轮其他阶段已有结果/u);
  assert.doesNotMatch(first.recordStatus, /未兑现|2026-12-09|实测/u);
  options.now += 60000;
  fs.writeFileSync(path.join(research, "HANDOFF.md"), "- 2026-12-11 · PRIVATE_HANDOFF：已有新决定，先核原件。\n");
  const changed = await read();
  assert.equal(changed.recordStatus, first.recordStatus);
  assert.equal(changed.plain.at, first.plain.at);
  assert.equal(changed.plain.stale, true);
  assert.equal(changed.history.sourceChanged, true);
  assert.equal(changed.frameworkPlain.sourceChanged, true);
  for (const html of [changed.home, changed.detail]) {
    assert.match(html, /当前记录：.*进行中.*材料已变化/u);
    assert.doesNotMatch(html, /扩大预算|待你决定|需要你处理|新实验|新的实测|新结果/u);
  }
  assert.match(changed.home, /当时计划.*接续工作 A/u);
  const file = path.join(rounds, "075-stage4b-run-result.md");
  fs.writeFileSync(file, "判定：兑现\n结果证据：真实评测\n实测：PRIVATE_RESULT\n");
  fs.utimesSync(file, 1, 1);
  const undated = await read();
  assert.match(undated.recordStatus, /真实评测.*判定为“兑现”/u);
  assert.doesNotMatch(undated.recordStatus, /实测日期|1970|2026-12-09|进行中/u);
  fs.appendFileSync(file, "实测时间：2026-12-10\n");
  const role = subagentStartOutput({ agent_type: "dove-mentor", session_id: "author" }, { ...options, project: root });
  const recovered = host("compact");
  for (const context of [role.hookSpecificOutput.additionalContext, recovered]) {
    assert.match(context, /PRIVATE_HANDOFF/u, "a role must not consume the author's unread handoff");
    assert.match(context, /075-stage4b-run-result\.md[\s\S]*实测：PRIVATE_RESULT/u);
    assert.match(context, /075-stage4a-test-result\.md[^\n]*旧条件 0\.20/u);
    assert.match(context, /待更新[^\n]*\n研究理解 A/u);
  }
  assert.ok(recovered.includes(first.history.at));
  assert.doesNotMatch(host("resume"), /PRIVATE_HANDOFF/u, "the main context has now received it");
  const measured = await read();
  assert.match(measured.recordStatus, /实测日期 2026-12-10/u);
  assert.equal(measured.history.at, first.history.at);
  options.now += 60000;
  publish("B");
  const latest = await read();
  assert.equal(latest.recordStatus, measured.recordStatus);
  assert.equal(latest.plain.stale, false);
  assert.equal(latest.history.sourceChanged, false);
  assert.equal(latest.frameworkPlain.sourceChanged, false);
  for (const projection of [latest.plain, latest.history, latest.frameworkPlain]) assert.equal(projection.at, new Date(options.now).toISOString());
  assert.match(latest.home, /所得认识 B.*下一步.*接续工作 B/u);
  assert.doesNotMatch(latest.home, /扩大预算|接续工作 A|材料已变化/u);
});

test("a presentation derives every field from one read even when a newer publication becomes available", (t) => {
  const f = fixture(t);
  const previous = f.publish("A");
  f.options.now = 1000;
  const latest = f.publish("B");
  const file = derivedCacheFile(f.root, "project-history", f.options.env);
  let reads = 0;
  const fsOps = {
    ...fs,
    readFileSync(target, encoding) {
      if (path.resolve(String(target)) !== file) return fs.readFileSync(target, encoding);
      const bytes = ++reads === 1 ? previous : latest;
      return encoding ? bytes.toString(typeof encoding === "string" ? encoding : encoding.encoding) : bytes;
    }
  };
  const project = summarizeProject(f.root, f.options);
  const display = researchPresentation(project, { ...f.options, fsOps });
  assert.equal(reads, 1, "all readers share the same publication, including their synthesis fingerprints");
  assert.equal(display.history.synthesis, "研究理解 A");
  assert.equal(display.plain.answer.kind, "page");
  assert.equal(display.plain.answer.card.latest, "所得认识 A");
  assert.equal(display.frameworkPlain.positioning, "研究定位 A");
  assert.equal(display.plain.at, display.history.at);
  assert.equal(display.frameworkPlain.at, display.history.at);
  assert.equal(display.plain.stale, false);
  assert.equal(display.frameworkPlain.sourceChanged, false);
});

test("an explicitly absent publication stays absent instead of borrowing a later result", (t) => {
  const f = fixture(t);
  f.publish("已存在");
  const project = summarizeProject(f.root, f.options);
  const file = derivedCacheFile(f.root, "project-history", f.options.env);
  const fsOps = {
    ...fs,
    readFileSync(target, ...args) {
      assert.notEqual(path.resolve(String(target)), file, "an observed empty snapshot must not be re-read");
      return fs.readFileSync(target, ...args);
    }
  };
  assert.deepEqual(researchPresentation(project, { ...f.options, fsOps, publication: null }), { plain: null, history: null, frameworkPlain: null });
});

for (const initial of ["published", "legacy-core", "absent"]) {
  test(`experience metadata and items share one publication when the first result is ${initial}`, (t) => {
    const f = fixture(t);
    changeRegisteredProjects([f.root], [], f.options);
    const inventory = collectProjectHistorySources(f.root, { ...f.options, includeTranscripts: false });
    const publication = (label, now) => prepareProjectHistory(f.root, {
      synthesis: `研究理解 ${label}`, history: null,
      experiences: [{ insight: `研究经验 ${label}`, conditions: `适用条件 ${label}`, sources: [inventory.sources[0].id] }]
    }, inventory, { ...f.options, now });
    const previous = { ...publication("A", 0), sourceChanged: true };
    const latest = publication("B", 1000);
    if (initial === "legacy-core") {
      delete previous.experiences;
      delete previous.views;
    }
    const file = derivedCacheFile(f.root, "project-history", f.options.env);
    let reads = 0;
    const fsOps = {
      ...fs,
      readFileSync(target, encoding) {
        if (path.resolve(String(target)) !== file) return fs.readFileSync(target, encoding);
        const value = ++reads === 1 ? (initial === "absent" ? null : previous) : latest;
        const bytes = Buffer.from(JSON.stringify(value));
        return encoding ? bytes.toString(typeof encoding === "string" ? encoding : encoding.encoding) : bytes;
      }
    };
    const actions = createDashboardActions({ env: f.options.env, packageOptions: { ...f.options, fsOps } });
    const response = actions.readExperience();
    assert.equal(reads, 1, "neither history fallback nor item collection reopens the publication");
    assert.deepEqual(response.projects, [{
      root: f.root, project: path.basename(f.root), at: initial === "published" ? previous.completedAt : null,
      published: initial === "published", complete: initial === "absent" ? null : true,
      stale: initial !== "absent", sourceChanged: initial !== "absent"
    }]);
    assert.deepEqual(response.items, initial === "published" ? previous.experiences.map((item) => ({
      ...item, root: f.root, project: path.basename(f.root), at: previous.completedAt, stale: true, sourceChanged: true
    })) : [], "newer B experiences never inherit the first snapshot's date or freshness");
    assert.equal(fs.existsSync(file), false, "the read-only fixture never writes a research publication");
  });
}

