import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { summarizeProject } from "../src/core/dashboard-data.mjs";
import { inspectRoundState } from "../src/core/round-state.mjs";
import * as plainStatus from "../src/core/plain-status.mjs";
import { parsePlainStatus, plainStatusFacts, plainStatusMaterial, preparePlainStatus, readPlainStatus } from "../src/core/plain-status.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory, readDerivedCache, readResearchPublication, writeDerivedCache } from "../src/core/project-history.mjs";

const CARD = {
  kind: "page", lead: "第一趟车还没发出，正在修正起点站的排班。",
  goal: "让整条公交线路按时刻表跑完并保持班次间隔稳定。",
  path: [{ title: "先核对每一班的发车时刻", result: "模拟还没开始" }],
  stuck: [{ title: "两趟车被安排占用同一个站台，模拟器拒绝启动。" }],
  card: { doing: "让整条公交线路按时刻表跑完并保持班次间隔稳定。", latest: "第一趟车还没发出，运营模拟没能开始。" },
  decision: "助手在按计划做，不需要额外决定。", decisionState: "none"
};
const ANSWER = JSON.stringify(CARD);

function summary(root, extra = {}) {
  return {
    root, name: "transit", mainline: "研究公交运营仿真",
    researchState: "plan0状态`provisional`；CSV在UTC时刻检查中被拒绝", roundStatus: "ongoing",
    currentRound: "rounds/037-brief.md",
    rounds: [{ label: "037", number: 37, brief: { summary: "plan0只安排起点发车", target: "全线跑通" }, result: null }],
    evaluation: { tables: [{ header: ["日期", "测量结果"], rows: [["11-04", "运行0趟"], ["11-05", "主指标仍0/1"]] }] },
    progress: { currentRound: { number: 37, name: "第 37 轮", reference: "rounds/037-brief.md", brief: { file: "rounds/037-brief.md", summary: "plan0只安排起点发车", target: "全线跑通" } }, nextAction: { text: "沿已获准方法取得第一份真实结果" }, pending: [] }, ...extra
  };
}

function fixture(t) {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const directory = fs.mkdtempSync(path.join(scratch, "dove-plain-"));
  const env = { HOME: path.join(directory, "home"), XDG_CONFIG_HOME: path.join(directory, "config"), TMPDIR: path.join(directory, "tmp") };
  for (const value of Object.values(env)) fs.mkdirSync(value, { recursive: true });
  const root = path.join(directory, "project");
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { env, root };
}

function save(project, answer, options) {
  const material = plainStatusMaterial(project, options);
  const synthesis = material.researchSynthesis?.text ?? "站台分配和发车时刻冲突，第一趟车尚未发出；尚未取得完整仿真结果。";
  const cache = preparePlainStatus(project, answer, { ...options, expectedKey: material.key, synthesis });
  publishSynthesis(project.root, synthesis, options, { current: cache, framework: null });
  return cache;
}

function publishSynthesis(root, synthesis, options, views) {
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const publication = prepareProjectHistory(root, { synthesis, history: null, experiences: [] }, inventory, options);
  if (views) publication.views = views;
  writeDerivedCache(root, "project-history", publication, options);
  return publication;
}

test("current excerpts preserve current-mainline scope and explicit decision semantics", (t) => {
  const f = fixture(t);
  const facts = plainStatusFacts(summary(f.root));
  assert.match(facts, /【主线】研究公交运营仿真/u);
  assert.match(facts, /【当前这一轮】第 37 轮：plan0只安排起点发车/u);
  assert.match(facts, /【记录接续线索】沿已获准方法取得第一份真实结果/u);
  assert.match(facts, /【最近评测记录】日期：11-04；测量结果：运行0趟\n日期：11-05/u);
  assert.match(facts, /【当前阶段结果】未见对应结果记录/u);
  assert.deepEqual(parsePlainStatus(ANSWER), CARD);
  const unknown = { ...CARD, decision: "没有明显需要你处理的事，但资料不完整。", decisionState: "unknown", card: { ...CARD.card, next: "等第一份完整结果" } };
  assert.deepEqual(parsePlainStatus(JSON.stringify(unknown)), unknown, "decision is not inferred from a Chinese prefix");
  assert.equal(parsePlainStatus(JSON.stringify({ ...CARD, decisionState: undefined })), null);
  for (const decisionState of ["none", "unknown"]) {
    const minimal = { kind: "page", lead: CARD.lead, goal: CARD.goal, path: CARD.path, card: CARD.card, decisionState };
    assert.deepEqual(parsePlainStatus(minimal), minimal, "stuck, decision and next are not compulsory prose");
    const card = { ...CARD.card, next: "按已有方案调整首站的发车时刻，再跑一次全线仿真。" };
    assert.deepEqual(parsePlainStatus({ ...minimal, card }), { ...minimal, card });
    assert.equal(parsePlainStatus({ ...minimal, lead: " " }), null);
    assert.equal(parsePlainStatus({ ...minimal, goal: null }), null);
  }
  assert.equal(parsePlainStatus({ ...CARD, decisionState: "required", decision: undefined }), null);
  const required = { ...CARD, decisionState: "required", decision: "请确认是否改用整条线路的准点率作为主指标。" };
  assert.deepEqual(parsePlainStatus(required), required);
  for (const field of ["stuck", "decision", "card"]) for (const value of [null, 42, []]) {
    if (field !== "stuck" || !Array.isArray(value)) assert.equal(parsePlainStatus({ ...CARD, [field]: value }), null);
  }
  const scoped = plainStatusFacts(summary(f.root, { previousMainlineThrough: 36, rounds: [{ label: "037", number: 37, brief: { summary: "新主线当前方法" } }, { label: "036", number: 36, result: { measured: "旧主线成果不当当前结果" } }] }));
  assert.doesNotMatch(scoped, /旧主线成果/u);
});

for (const scenario of [
  { name: "unnumbered current mission", reference: "missions/check-003.md", file: "missions/check-003.md", number: null },
  { name: "missing unnumbered mission", reference: "missions/missing-003.md", number: null, unreadable: true },
  { name: "missing numbered brief with a historical suffix match", reference: "rounds/1003-brief.md", number: 1003 },
  { name: "result without its current brief", reference: "rounds/004-brief.md", number: 4, resultOnly: true },
  { name: "current round outside the history window", reference: "rounds/001-brief.md", file: "rounds/001-brief.md", number: 1, outsideWindow: true },
  { name: "current pointer with different zero padding", reference: "rounds/1-brief.md", file: "rounds/001-brief.md", number: 1 },
  { name: "current pointer belonging to the stopped mainline", reference: "rounds/003-brief.md", previous: true },
  { name: "no current pointer", reference: null }
]) {
  test(`real project facts preserve ${scenario.name} without substituting history`, (t) => {
    const f = fixture(t);
    const files = {
      "IDENTITY.md": `Mainline: 当前研究\nRound status: ongoing\n${scenario.reference ? `Current round: ${scenario.reference}\n` : ""}${scenario.previous ? "Previous mainline: 到第 3 轮，2026-11-26 用户叫停\n" : ""}`,
      "rounds/003-brief.md": "一句话：HISTORICAL_GOAL\n对准：HISTORICAL_TARGET\n\n## 预期结果\nHISTORICAL_EXPECTED\n",
      "rounds/003-result.md": "判定：未兑现\n实测：HISTORICAL_MEASUREMENT\n"
    };
    if (scenario.file) files[scenario.file] = "一句话：CURRENT_GOAL\n对准：CURRENT_TARGET\n见分晓：2026-11-30（开始：2026-11-27）\n\n## 预期结果\nCURRENT_SUCCESS\n";
    if (scenario.resultOnly) files["rounds/004-result.md"] = "判定：方法取舍\n结果证据：未测或内部检查\n实测：CURRENT_RESULT\n";
    if (scenario.outsideWindow) {
      for (let number = 4; number <= 45; number += 1) files[`rounds/${String(number).padStart(3, "0")}-brief.md`] = "一句话：HISTORICAL_WINDOW_GOAL\n";
      files["rounds/045-result.md"] = "判定：未兑现\n实测：HISTORICAL_MEASUREMENT\n";
    }
    for (const [name, body] of Object.entries(files)) {
      const file = path.join(f.root, ".dove/research", name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body);
    }
    const options = { env: f.env, now: Date.parse("2026-11-27T12:00:00Z") };
    const state = inspectRoundState(f.root, { ...options, maxRounds: 40 });
    const project = summarizeProject(f.root, options);
    assert.equal(project.currentRound, scenario.reference);
    assert.deepEqual(project.progress.currentRound, state.currentRound);
    assert.equal(project.progress.currentRound?.number, scenario.number);
    if (scenario.unreadable) {
      assert.deepEqual(state.currentRound.briefSources, [scenario.reference]);
      assert.equal(state.currentRound.open, false);
      assert.match(project.recordStatus, /还需核对/u);
      assert.doesNotMatch(project.recordStatus, /进行中|missing-003/u);
    }
    assert.equal(project.currentSummary, scenario.file ? "CURRENT_GOAL" : null);
    const facts = plainStatusFacts(project);
    const currentLine = facts.split("\n").find((line) => line.startsWith("【当前这一轮】"));
    assert.doesNotMatch(currentLine, /HISTORICAL_/u);
    assert.doesNotMatch(facts, /【本轮(?:对准|预期)】HISTORICAL_/u);
    if (scenario.file) {
      assert.equal(project.progress.currentRound.brief.file, scenario.file);
      assert.equal(project.progress.currentRound.brief.success, "CURRENT_SUCCESS");
      assert.equal(currentLine, `【当前这一轮】${state.currentRound.name}：CURRENT_GOAL`);
      assert.match(facts, /【本轮对准】CURRENT_TARGET\n【本轮预期】CURRENT_SUCCESS\n【见分晓】2026-11-30/u);
    } else {
      assert.equal(project.progress.currentRound?.brief, undefined);
      assert.doesNotMatch(facts, /【本轮对准】|【本轮预期】|【见分晓】/u);
      if (scenario.reference) {
        assert.ok(currentLine.includes(scenario.reference));
        assert.match(currentLine, /未能读取说明文件|未读到当前主线的任务记录/u);
      } else assert.match(currentLine, /未指定当前任务/u);
    }
    if (scenario.number == null) assert.doesNotMatch(facts, /【当前阶段结果】/u);
    if (scenario.previous) assert.doesNotMatch(facts, /HISTORICAL_/u);
    else if (!scenario.resultOnly) assert.match(facts, /【近期结果记录】[^\n]*HISTORICAL_MEASUREMENT/u);
    if (scenario.outsideWindow) {
      assert.equal(project.rounds.length, 40);
      assert.ok(project.rounds.every((round) => round.number !== 1));
    }
    for (const [name, body] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(f.root, ".dove/research", name), "utf8"), body);
  });
}

test("current and recent judgments keep the evidence, time and artifact of their own phase", (t) => {
  const f = fixture(t);
  const current = { number: 2, name: "第 2 轮", brief: { file: "rounds/002-check-brief.md", summary: "当前检查" },
    result: { file: "rounds/002-check-result.md", verdict: "未兑现", evidence: "内部检查", actual: { text: "检查 A" }, measuredAt: null, artifact: "A.json" } };
  const project = summary(f.root, {
    progress: { currentRound: current, actualStatus: "DO_NOT_REUSE" },
    rounds: [
      { number: 75, slug: "first", result: { file: "rounds/075-first-result.md", verdict: "兑现", evidence: "真实评测", measured: "数据 B", measuredAt: "2026-12-09", artifact: "B.json" } },
      { number: 75, slug: "second", result: { file: "rounds/75-second-result.md", verdict: "未兑现", evidence: "内部检查", measured: "检查 C", artifact: "C.json" } }
    ]
  });
  const facts = plainStatusFacts(project);
  const rows = facts.split("\n").filter((line) => /【(?:当前阶段结果|近期结果记录)】/u.test(line));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /当前阶段结果.*002-check-result.md.*未兑现.*内部检查.*检查 A.*A.json/u);
  assert.match(rows[1], /近期结果记录.*075-first-result.md.*兑现.*真实评测.*数据 B.*2026-12-09.*B.json/u);
  assert.match(rows[2], /近期结果记录.*75-second-result.md.*未兑现.*内部检查.*检查 C.*C.json/u);
  assert.doesNotMatch(rows[0] + rows[2], /实测时间|2026-12-09|真实评测/u);
  assert.doesNotMatch(facts, /DO_NOT_REUSE/u);
});

test("prepared pages validate the old inputs and fingerprint the new synthesis without reopening live records", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  publishSynthesis(f.root, "准备时的研究认识", options);
  const preparedView = plainStatusMaterial(project, options);
  const viewOptions = { ...options, expectedKey: preparedView.key, synthesis: "本批整理", preparedView };
  const expected = preparePlainStatus(project, CARD, { ...options, expectedKey: preparedView.key, synthesis: "本批整理" });
  publishSynthesis(f.root, "并发记录", options);
  const hidden = { root: f.root, get mainline() { assert.fail("no live facts"); } };
  assert.deepEqual(preparePlainStatus(hidden, CARD, viewOptions), expected);
  assert.notEqual(expected.key, preparedView.key);
  assert.throws(() => preparePlainStatus(hidden, CARD, { ...viewOptions, expectedKey: "a".repeat(64) }), /材料已变化/u);
  assert.throws(() => preparePlainStatus(hidden, CARD, { ...viewOptions, preparedView: { ...preparedView, facts: "另一个版本" } }), /材料已变化/u);
  assert.throws(() => preparePlainStatus(hidden, CARD, { ...viewOptions, preparedView: null }), /材料已变化/u);
});

test("native material supplies the existing format and preparing a view performs no writes or requests", (t) => {
  const f = fixture(t);
  const options = { env: f.env, now: 0 };
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("presentation must not request a model"));
  const project = summary(f.root);
  const material = plainStatusMaterial(project, options);
  assert.equal(material.facts, plainStatusFacts(project));
  assert.equal(material.previous, null);
  assert.match(material.format, /views\.current\.answer/u);
  assert.match(material.format, /decisionState 必填/u);
  assert.match(material.format, /项目页只写给负责人看/u);
  const synthesis = "让同一站台的班次错开发车时刻，再进行全线运营仿真。";
  const cache = preparePlainStatus(project, CARD, { ...options, expectedKey: material.key, synthesis });
  assert.deepEqual(cache.answer, CARD);
  assert.equal(readPlainStatus(project, options), null);
  assert.deepEqual(fs.readdirSync(f.env.XDG_CONFIG_HOME), []);
  assert.equal(Object.hasOwn(plainStatus, "createPlainStatusRefresher"), false);
  publishSynthesis(f.root, synthesis, options, { current: cache, framework: null });
  assert.deepEqual(readPlainStatus(project, options), { answer: CARD, at: new Date(0).toISOString(), stale: false });
  assert.equal(fs.existsSync(derivedCacheFile(f.root, "plain-status", f.env)), false);
  assert.equal(requests.mock.callCount(), 0);
});

test("cache-only polls retain dated explanations without queueing or aging them automatically", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  const old = save(project, ANSWER, options);
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("a read cannot produce an explanation"));
  for (const now of [1000, 86400000, 90 * 86400000]) {
    assert.deepEqual(readPlainStatus(project, { ...options, now }), { answer: CARD, at: old.at, stale: false });
  }
  const changed = summary(f.root, { researchState: "第一趟车已发出" });
  assert.deepEqual(readPlainStatus(changed, options), { answer: CARD, at: old.at, stale: true });
  assert.equal(plainStatusMaterial(changed, options).previous.stale, true);
  assert.deepEqual(readResearchPublication(f.root, options).views.current, old);
  assert.equal(requests.mock.callCount(), 0);
});

test("native current projection binds the synthesis published with it and disappears after a core-only update", (t) => {
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("current views never request a model"));
  for (const prior of [null, "旧综合认为可以沿已定方法继续。"]) {
    const f = fixture(t);
    const project = summary(f.root);
    const options = { env: f.env, now: 0 };
    if (prior) publishSynthesis(f.root, prior, options);
    const material = plainStatusMaterial(project, options);
    assert.equal(material.researchSynthesis?.text ?? null, prior);
    const previous = readResearchPublication(f.root, options);
    const synthesis = "新综合发现当前资源不足，需要用户决定是否调整资源。";
    const answer = { ...CARD, decisionState: "required", decision: "需要你决定是否调整资源。" };
    const cache = preparePlainStatus(project, answer, { ...options, now: 1000, expectedKey: material.key, synthesis });
    assert.notEqual(cache.key, material.key);
    assert.deepEqual(readResearchPublication(f.root, options), previous, "preparation does not publish anything");
    publishSynthesis(f.root, synthesis, { ...options, now: 1000 }, { current: cache, framework: null });
    assert.deepEqual(readPlainStatus(project, options), { answer, at: cache.at, stale: false }, "the same publication's new synthesis must not invalidate its new card");
    assert.equal(plainStatusMaterial(project, options).key, cache.key);
    publishSynthesis(f.root, "补充理解改变了原先的资源判断，旧待决说明不再代表当前结论。", { ...options, now: 2000 });
    assert.equal(readResearchPublication(f.root, options).views.current, null);
    assert.equal(readPlainStatus(project, options), null, "omitted views never borrow the previous batch's explanation");
    assert.equal(plainStatusMaterial(project, options).previous, null);
    assert.throws(() => preparePlainStatus(project, answer, { ...options, expectedKey: cache.key, synthesis }), /材料已变化/u);
  }
  assert.equal(requests.mock.callCount(), 0);
});

test("current freshness ignores synthesis dates but detects changes outside the current-card excerpts", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  const research = path.join(f.root, ".dove/research");
  fs.mkdirSync(research, { recursive: true });
  fs.writeFileSync(path.join(research, "MENTOR_NOTES.md"), "现有方法的一个前提仍需检查。\n");
  const synthesis = "尚无证据支持当前方法的关键前提。";
  publishSynthesis(f.root, synthesis, options);
  const old = save(project, CARD, options);
  const dated = { ...old, at: new Date(90 * 86400000).toISOString() };
  publishSynthesis(f.root, synthesis, { ...options, now: 90 * 86400000 }, { current: dated, framework: null });
  assert.deepEqual(readPlainStatus(project, options), { answer: CARD, at: dated.at, stale: false });
  fs.appendFileSync(path.join(research, "MENTOR_NOTES.md"), "新材料推翻了关键前提。\n");
  assert.deepEqual(readPlainStatus(project, options), { answer: CARD, at: dated.at, stale: true });
  assert.equal(plainStatusMaterial(project, options).researchSynthesis.sourceChanged, true);
  assert.deepEqual(readResearchPublication(f.root, options).views.current, dated);
});

test("retired independent projections stay untouched and are never mixed into a readable legacy core", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  const key = createHash("sha256").update(JSON.stringify([2, 3, plainStatusFacts(project)])).digest("hex");
  const old = { schema: 2, key, at: new Date(0).toISOString(), answer: { doing: CARD.card.doing, progress: CARD.card.latest, decisionState: "none" } };
  writeDerivedCache(f.root, "plain-status", old, options);
  assert.equal(readPlainStatus(project, options), null);
  const publication = publishSynthesis(f.root, "旧的完整研究正文仍然有效。", options);
  delete publication.views;
  writeDerivedCache(f.root, "project-history", publication, options);
  const file = derivedCacheFile(f.root, "plain-status", f.env);
  const fsOps = { ...fs, readFileSync(target, ...args) { assert.notEqual(target, file, "the retired file is not even opened"); return fs.readFileSync(target, ...args); } };
  assert.equal(readPlainStatus(project, { ...options, fsOps }), null);
  assert.equal(plainStatusMaterial(project, { ...options, fsOps }).previous, null);
  assert.deepEqual(readDerivedCache(f.root, "plain-status", options), old);
});

test("invalid and stale native answers cannot replace the last projection", (t) => {
  const f = fixture(t);
  const options = { env: f.env, now: 0 };
  const project = summary(f.root);
  const old = save(project, ANSWER, options);
  const material = plainStatusMaterial(project, options);
  for (const answer of ["bad JSON", { ...CARD, decisionState: undefined }, { ...CARD, card: { ...CARD.card, next: null } }]) {
    assert.throws(() => preparePlainStatus(project, answer, { ...options, expectedKey: material.key }), /格式无效/u);
  }
  for (const synthesis of ["", null, {}]) {
    assert.throws(() => preparePlainStatus(project, CARD, { ...options, expectedKey: material.key, synthesis }), /研究综合正文无效/u);
  }
  assert.throws(() => preparePlainStatus(project, CARD, options), /材料已变化/u);
  const changed = summary(f.root, { researchState: "准备新班次输入" });
  assert.throws(() => preparePlainStatus(changed, CARD, { ...options, expectedKey: material.key }), /材料已变化/u);
  assert.deepEqual(readResearchPublication(f.root, options).views.current, old);
});

test("an atomic publication failure preserves the previous answer and its original date", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  const old = save(project, ANSWER, options);
  const previous = readResearchPublication(f.root, options);
  const cache = preparePlainStatus(project, { ...CARD, card: { ...CARD.card, next: "按计划继续全线运营仿真" } }, { ...options, now: 1000, expectedKey: plainStatusMaterial(project, options).key });
  const fsOps = { ...fs, renameSync() { throw new Error("fixture write failure"); } };
  assert.throws(() => publishSynthesis(f.root, previous.synthesis, { ...options, now: 1000, fsOps }, { current: cache, framework: null }), /fixture write failure/u);
  assert.deepEqual(readResearchPublication(f.root, options), previous);
  assert.deepEqual(readPlainStatus(project, options), { answer: CARD, at: old.at, stale: false });
});

test("a pinned current view uses its own synthesis, including explicit null and invalid snapshots", (t) => {
  const f = fixture(t);
  const project = summary(f.root);
  const options = { env: f.env, now: 0 };
  const old = save(project, CARD, options);
  const publication = readResearchPublication(f.root, options);
  publishSynthesis(f.root, "另一批已更新的研究理解。", { ...options, now: 1000 });
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  const fsOps = { ...fs, readFileSync(target, ...args) { assert.notEqual(target, cacheFile, "a pinned view cannot read another publication"); return fs.readFileSync(target, ...args); } };
  assert.deepEqual(readPlainStatus(project, { ...options, fsOps, publication }), { answer: CARD, at: old.at, stale: false });
  assert.equal(plainStatusMaterial(project, { ...options, fsOps, publication }).researchSynthesis.text, publication.synthesis);
  for (const absent of [null, undefined, {}, { ...publication, schema: 1 }, { ...publication, checkedAt: "bad" }]) {
    assert.equal(readPlainStatus(project, { ...options, fsOps, publication: absent }), null);
    assert.equal(plainStatusMaterial(project, { ...options, fsOps, publication: absent }).researchSynthesis, null);
  }
  for (const views of [{}, { current: { ...old, answer: {} } }, { current: { ...old, at: new Date(2000).toISOString() } }]) {
    assert.equal(readPlainStatus(project, { ...options, fsOps, publication: { ...publication, views } }), null);
  }
});
