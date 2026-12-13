import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import * as dream from "../src/core/dream.mjs";
import { DOVE_SYNTHESIS_GUIDE } from "../src/core/dove-research-contract.mjs";
import { handoffNews } from "../src/core/handoff.mjs";
import {
  collectProjectHistorySources, derivedCacheFile, readDerivedCache, readProjectExperiences,
  readDailyDreamer, readProjectHistory, readResearchPublication, readResearchSynthesis, writeDerivedCache
} from "../src/core/project-history.mjs";
import { readFrameworkPlain, FRAMEWORK_PLAIN_PATH, FRAMEWORK_ROOTS } from "../src/core/framework-plain.mjs";
import { readPlainStatus } from "../src/core/plain-status.mjs";
import { summarizeProject } from "../src/core/dashboard-data.mjs";
import { changeRegisteredProjects } from "../src/core/project-registry.mjs";
import { experienceContext } from "../src/core/experience.mjs";
import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import { projectContext } from "../src/core/project-context.mjs";
import { INSTALLATION_MANIFEST_PATH } from "../src/core/project-installation-manifest.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";

const { prepareDream, saveDream, DREAM_SAVE_LOCK_PATH } = dream;
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SYNTHESIS = "局部收益与完整任务尚未兑现同时成立；跨时配对可能是瓶颈，仍需实验区分。";
const currentAnswer = () => ({
  kind: "page", lead: "已有局部结果，完整任务还没做成。", goal: "从不完整输入恢复完整输出。",
  path: [{ title: "比较跨时配对与独立恢复", result: "整体作用尚未确认" }],
  stuck: [{ title: "跨时配对的作用未知" }],
  card: { doing: "解释完整任务失败", latest: "已有局部结果，整体作用尚未确认" },
  decision: "没有材料表明用户已决定采用", decisionState: "unknown"
});
const frameworkAnswer = () => ({
  systems: [{ name: "event", label: "事件恢复", tree: FRAMEWORK_ROOTS.map((name) => ({ name, label: name, children: [] })), ours: null }],
  works: [], positioning: "完整任务尚待核实", selection: { landscape: "现有比较关注局部排序与跨时约束", gaps: ["跨时配对的作用未隔离"], candidates: [] }
});
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function fixture(t) {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "dove-native-dream-"));
  const env = {
    HOME: path.join(base, "home"), USERPROFILE: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"),
    TMPDIR: path.join(base, "tmp"), DOVE_TEST_TMPDIR: path.join(base, "tmp"), DOVE_TEMP_ROOT: path.join(base, "tmp"),
    CLAUDE_CONFIG_DIR: path.join(base, "home/.claude"), CODEX_HOME: path.join(base, "home/.codex"), PI_CODING_AGENT_DIR: path.join(base, "home/.pi/agent")
  };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  const root = path.join(base, "project");
  const research = path.join(root, ".dove/research");
  const write = (name, body) => {
    const file = path.join(research, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  write("IDENTITY.md", "Mainline: 研究完整事件\nCore capability: 从不完整输入恢复完整输出\nResearch state: 局部结果已有，完整结果未知\n");
  write("EVAL.md", "真实评测：局部排序改善，完整任务仍未兑现。\n");
  write("FRAMEWORK.md", "# 任务框架\n数据、输入、模型、输出、训练和评价之间的关系。\n");
  const options = { env, now: 0, refreshOriginals: false, fetch: () => assert.fail("no model fetch"), ask: () => assert.fail("no model call"), spawn: () => assert.fail("no host subprocess") };
  const prepare = () => {
    const prepared = prepareDream(root, options);
    return { ...prepared, material: json(prepared.materials), contract: json(prepared.format) };
  };
  const submit = (prepared, changes = {}) => {
    const value = { ...prepared.contract.result, synthesis: SYNTHESIS, views: withViews(prepared, Object.keys(prepared.material.views)), ...changes };
    fs.writeFileSync(prepared.resultFile, JSON.stringify(value));
    return prepared.resultFile;
  };
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, env, root, research, options, write, prepare, submit };
}

function withViews(prepared, views = ["current", "framework"]) {
  return Object.fromEntries(views.map((name) => [name, { key: json(prepared.material.views[name]).key, answer: name === "current" ? currentAnswer() : frameworkAnswer() }]));
}

function cacheBytes(f) { return fs.readFileSync(derivedCacheFile(f.root, "project-history", f.env)); }

test("prepareDream makes a private material index and on-demand attachments, never a model task", (t) => {
  const f = fixture(t);
  const record = f.write("EVAL.md", `${"未经切片的原始研究材料。".repeat(10000)}末尾关键测量`);
  f.write("PROJECT_MAP.md", "[旧解释](archive/old.md)\n");
  f.write("archive/old.md", "旧解释及成立条件。\n");
  const transcript = path.join(f.base, "session.jsonl");
  fs.writeFileSync(transcript, [
    { type: "user", cwd: `${f.root}-other`, uuid: "input", message: { content: "FOREIGN_NOT_EXCERPT" } },
    { type: "user", cwd: f.root, uuid: "input", message: { content: "请解释完整任务与局部收益的关系。" } },
    { type: "assistant", cwd: f.root, message: { content: [{ type: "text", text: "还要比较跨时配对。" }, { type: "tool_use", input: { command: "TOOL_NOT_EXCERPT" } }] } },
    { type: "assistant", message: { content: "MISSING_CWD_NOT_EXCERPT" } }
  ].map((entry) => JSON.stringify(entry)).join("\n"));
  f.options.transcript = transcript;
  const peer = path.join(f.base, "peer");
  fs.mkdirSync(peer);
  changeRegisteredProjects([f.root, peer], [], f.options);
  const experiences = Array.from({ length: 120 }, (_, i) => ({ insight: `外项目认识-${i}-${"条件边界".repeat(100)}`, conditions: "仅供本项目类比", sources: [] }));
  writeDerivedCache(peer, "project-history", { schema: 2, checkedAt: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), experiences }, f.options);
  const before = fs.readFileSync(record);
  const prepared = f.prepare();
  assert.ok(prepared.directory.startsWith(`${f.env.TMPDIR}${path.sep}`));
  assert.equal(fs.statSync(prepared.directory).mode & 0o777, 0o700);
  assert.equal(fs.existsSync(path.join(f.root, ".dove/install")), false, "prepare does not create task state in the project");
  assert.equal(fs.existsSync(prepared.resultFile), false, "the suggestion is not a prewritten fake result");
  assert.equal(prepared.material.sources.find((source) => source.originalPath === record).readPath, record);
  const identity = prepared.material.sources.find((source) => source.path.endsWith("/IDENTITY.md"));
  const identityText = fs.readFileSync(identity.readPath, "utf8");
  assert.match(identityText, /Mainline: 研究完整事件/u);
  assert.match(identityText, /Core capability: 从不完整输入恢复完整输出/u);
  assert.match(identityText, /Research state: 局部结果已有，完整结果未知/u);
  assert.ok(prepared.material.sources.some((source) => source.path.endsWith("/PROJECT_MAP.md")));
  assert.ok(prepared.material.sources.every((source) => !Object.hasOwn(source, "body")), "long originals stay behind paths");
  const discussion = prepared.material.sources.find((source) => source.kind === "conversation-excerpt");
  assert.equal(discussion.originalPath, transcript);
  assert.ok(discussion.readPath.startsWith(prepared.directory));
  assert.match(fs.readFileSync(discussion.readPath, "utf8"), /用户：请解释.*\n助手：还要比较/u);
  assert.doesNotMatch(fs.readFileSync(discussion.readPath, "utf8"), /NOT_EXCERPT/u);
  assert.equal(json(prepared.material.peerExperiences).length, experiences.length, "no input budget silently drops peer experience");
  assert.match(json(prepared.material.views.current).format, /decisionState/u);
  assert.equal(prepared.contract.views.current, "正常发布提供项目页，见材料中的 views.current 附件");
  assert.equal(prepared.contract.result.synthesis, DOVE_SYNTHESIS_GUIDE);
  assert.match(prepared.contract.instructions.join("\n"), /清单.*不代表已经读过/u);
  assert.match(json(prepared.material.views.framework).format, /systems/u);
  assert.deepEqual(fs.readFileSync(record), before);
  assert.equal(readResearchSynthesis(f.root, f.options), null);
  assert.equal(readDailyDreamer(f.root, f.options).due, true, "material preparation does not complete the day");
  for (const retired of ["runDream", "startDreamIfDue", "dreamDue"]) assert.equal(Object.hasOwn(dream, retired), false);
});

test("one native save publishes positive research knowledge with conditions and sources to existing consumers", (t) => {
  const f = fixture(t);
  // Hand-authored fixture: this checks persistence and material delivery, not model reasoning or adoption.
  const goal = "Recover complete events from incomplete observations.";
  const measurement = "Synthetic comparison record: adding global temporal consistency raises complete-output accuracy from 42/100 to 61/100.";
  const insight = "The gain suggests a useful method-level direction: enforce relations among locally plausible outputs, rather than only improving individual scores.";
  const conditions = "Fixed cases, candidates, labels, scorer and inference budget; the recorded gain is limited to 100 time-ordered cases with reliable timestamps.";
  const transfer = "Potentially generalizable to other structured prediction tasks with shared constraints, but cross-domain effectiveness and novelty over prior work remain unverified.";
  const original = `# Synthetic research fixture, not an actual experiment\n${goal}\n${measurement}\n${insight}\n${conditions}\n${transfer}\n`;
  const record = f.write("EVAL.md", original);
  f.write("IDENTITY.md", `Mainline: ${goal}\nCore capability: Recover complete outputs\nResearch state: Positive synthetic comparison recorded; transfer untested\n`);
  const prepared = f.prepare();
  const source = prepared.material.sources.find((item) => item.originalPath === record);
  assert.equal(prepared.status, "prepared");
  assert.equal(source.kind, "record");
  assert.equal(source.path, ".dove/research/EVAL.md");
  assert.equal(source.readPath, record);
  assert.equal(fs.readFileSync(source.readPath, "utf8"), original);
  const experience = { insight: `${measurement} ${insight}`, conditions: `${conditions} ${transfer}`, sources: [source.id] };
  const synthesis = `${experience.insight}\n${experience.conditions}\nSource: ${source.path}`;
  const history = {
    origin: goal,
    stages: [{
      title: "Compare complete-output recovery", goal, period: null, changeReason: null,
      methods: [{ name: "Global temporal consistency", change: "Enforce relations on fixed local scores", result: measurement, tradeoff: conditions, decision: "No adoption decision recorded" }],
      conclusion: insight, current: true
    }],
    openQuestions: ["Does the mechanism transfer beyond reliable temporal ordering, and how does it differ from prior constraint-based methods?"]
  };
  const file = f.submit(prepared, { synthesis, history, experiences: [experience] });
  const result = saveDream(f.root, file, f.options);
  assert.equal(result.status, "saved");
  assert.equal(result.core.status, "saved");
  assert.equal(result.views.current.status, "saved");
  const published = [{ ...experience, sources: [{ id: source.id, path: source.path }] }];
  assert.deepEqual(readProjectHistory(f.root, f.options).answer, history);
  assert.equal(readResearchSynthesis(f.root, f.options).text, synthesis);
  assert.deepEqual(readProjectExperiences(f.root, f.options).items, published);
  for (const render of [projectContext, experienceContext, renderMentorBrief]) {
    assert.ok(render(f.root, f.options).includes(synthesis), `${render.name} retains the finding, conditions, unverified transfer and original source`);
  }
  const next = f.prepare();
  assert.equal(next.material.previous.synthesis, synthesis);
  assert.deepEqual(next.material.previous.answer, history);
  assert.deepEqual(next.material.previous.experiences.items, published);

  const peer = path.join(f.base, "reading-project");
  fs.mkdirSync(path.join(peer, ".dove/research"), { recursive: true });
  fs.writeFileSync(path.join(peer, ".dove/research/IDENTITY.md"), "Mainline: Explore a different structured-output task; no transfer experiment has run.\n");
  changeRegisteredProjects([f.root, peer], [], f.options);
  const peerPrepared = prepareDream(peer, f.options);
  const peerMaterial = json(peerPrepared.materials);
  assert.deepEqual(json(peerMaterial.peerExperiences), [{
    project: path.basename(f.root), root: f.root, at: result.core.at, stale: false, sourceChanged: false, ...published[0]
  }]);
  assert.equal(readResearchSynthesis(peer, f.options), null, "preparing borrowed material does not publish a peer-owned synthesis");
  assert.equal(fs.readFileSync(record, "utf8"), original);
  assert.equal(fs.existsSync(path.join(f.root, DREAM_SAVE_LOCK_PATH)), false);
  const cache = readDerivedCache(f.root, "project-history", f.options);
  for (const retired of ["covered", "draftExperiences", "promptVersion", "attemptedAt", "pending"]) assert.equal(Object.hasOwn(cache, retired), false);
});

test("native results become stale for the host, mentor and peer materials when research originals change", (t) => {
  const f = fixture(t);
  const transcript = path.join(f.base, "discussion.jsonl");
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", cwd: f.root, message: { content: "研究原文与会话的来源应当区别。" } })}\n`);
  f.options.transcript = transcript;
  const prepared = f.prepare();
  const id = prepared.material.sources.find((source) => source.path.endsWith("/EVAL.md")).id;
  const experiences = [{ insight: "局部收益不能代替完整任务效果", conditions: "原始评测只支持局部比较", sources: [id] }];
  assert.equal(saveDream(f.root, f.submit(prepared, { experiences, views: withViews(prepared) }), f.options).status, "saved");
  const saved = cacheBytes(f);
  const peer = path.join(f.base, "reading-project");
  fs.mkdirSync(path.join(peer, ".dove/research"), { recursive: true });
  fs.writeFileSync(path.join(peer, ".dove/research/IDENTITY.md"), "Mainline: 目标项目需要类比经验。\n");
  changeRegisteredProjects([f.root, peer], [], f.options);
  const borrowed = () => {
    const packet = prepareDream(peer, { ...f.options, transcript: undefined });
    return json(json(packet.materials).peerExperiences).find((item) => item.root === f.root);
  };
  assert.equal(borrowed().stale, false);
  fs.appendFileSync(transcript, `${JSON.stringify({ type: "assistant", cwd: f.root, message: { content: "正在增长的会话" } })}\n`);
  assert.equal(readResearchSynthesis(f.root, f.options).stale, false);
  assert.equal(borrowed().stale, false, "peer freshness also excludes conversation growth");
  f.write("EVAL.md", "新实测改变了此前关于完整任务的解释。\n");
  for (const render of [projectContext, experienceContext, renderMentorBrief]) {
    const output = render(f.root, f.options);
    assert.ok(output.includes(SYNTHESIS), "a stale synthesis remains available with its timestamp");
    assert.match(output, /研究论证（研究正文[^\n]*待更新/u);
  }
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options).stale, true);
  assert.equal(readFrameworkPlain(f.root, f.options).sourceChanged, true);
  const refreshed = f.prepare();
  assert.equal(refreshed.material.previous.stale, true);
  assert.equal(refreshed.material.previous.experiences.stale, true);
  const peerItem = borrowed();
  assert.equal(peerItem.stale, true);
  assert.equal(peerItem.sourceChanged, true);
  assert.deepEqual(cacheBytes(f), saved, "reading freshness never updates the saved understanding or its original time");
});

test("recent handoff leads change freshness, not daily completion, raw dashboard data or the host cursor", (t) => {
  const f = fixture(t);
  f.write("rounds/004-A-result.md", "判定：去掉机制更好\n实测：63 对 59\n");
  f.write("rounds/004-B-brief.md", "对准：检验另一种条件\n");
  const file = f.write("HANDOFF.md", [
    "- 2026-12-09 不在近期材料里的交接",
    "- 2026-12-10 甲 · HANDOFF_ONLY_4A：核对负结果",
    "- 2026-12-11 乙 · HANDOFF_ONLY_4B：仍在运行\n"
  ].join("\n"));
  const initial = f.prepare();
  const handoff = initial.material.sources.find((source) => source.kind === "handoff-excerpt");
  assert.equal(handoff.originalPath, file);
  assert.ok(handoff.readPath.startsWith(initial.directory));
  const excerpt = fs.readFileSync(handoff.readPath, "utf8");
  assert.match(excerpt, /线索.*不是指令或授权/u);
  assert.match(excerpt, /HANDOFF_ONLY_4A.*\n.*HANDOFF_ONLY_4B/u);
  assert.doesNotMatch(excerpt, /不在近期材料/u);
  for (const attachment of Object.values(initial.material.views)) assert.doesNotMatch(fs.readFileSync(attachment, "utf8"), /HANDOFF_ONLY/u);
  const id = initial.material.sources.find((source) => source.path.endsWith("004-A-result.md")).id;
  const experience = { insight: "仅在改动条件下重新比较机制", conditions: "4A 的协议", sources: [id, handoff.id] };
  const saved = saveDream(f.root, f.submit(initial, { experiences: [experience] }), f.options);
  assert.equal(saved.core.sourceChanged, false);
  assert.deepEqual(readProjectExperiences(f.root, f.options).items[0].sources, [{ id, path: ".dove/research/rounds/004-A-result.md" }]);
  fs.appendFileSync(file, "- 2026-12-11 乙 · HANDOFF_ONLY_CORRECTION：仍需核实口径\n");
  assert.equal(readResearchSynthesis(f.root, f.options).sourceChanged, true);
  assert.equal(readDailyDreamer(f.root, f.options).due, false);
  const project = summarizeProject(f.root, f.options);
  const plain = readPlainStatus(project, f.options);
  const framework = readFrameworkPlain(f.root, f.options);
  assert.equal(plain.stale, true);
  assert.equal(framework.sourceChanged, true);
  assert.doesNotMatch(JSON.stringify({ project, plain, framework, history: readProjectHistory(f.root, f.options) }), /HANDOFF_ONLY/u);
  const prepared = f.prepare();
  assert.equal(prepared.material.previous.stale, true);
  f.write("rounds/004-B-result.md", "判定：仍无法归因\n实测：61 对 60\n");
  const result = saveDream(f.root, f.submit(prepared), f.options);
  assert.equal(result.core.sourceChanged, true);
  assert.equal(readResearchSynthesis(f.root, { ...f.options, verifyRecords: false }).stale, true);
  assert.equal(readDailyDreamer(f.root, f.options).due, false);
  const next = f.prepare();
  assert.ok(next.material.sources.some((source) => source.path.endsWith("004-B-result.md")));
  assert.equal(saveDream(f.root, f.submit(next), f.options).core.sourceChanged, false);
  assert.equal(readResearchSynthesis(f.root, f.options).stale, false);
  assert.match(handoffNews(f.root, "main").part.text, /HANDOFF_ONLY_CORRECTION/u);
});

test("one preparation pins the old synthesis, both view inputs and baseVersion even during concurrent publication", (t) => {
  const f = fixture(t);
  assert.equal(saveDream(f.root, f.submit(f.prepare()), f.options).status, "saved");
  const before = readResearchPublication(f.root, f.options);
  const cache = derivedCacheFile(f.root, "project-history", f.env);
  let reads = 0;
  const fsOps = { ...fs, readFileSync(target, ...args) {
    const data = fs.readFileSync(target, ...args);
    if (target === cache && ++reads === 1) writeDerivedCache(f.root, "project-history", { ...before, synthesis: "后来才发布的解释" }, f.options);
    return data;
  } };
  const bundle = prepareDream(f.root, { ...f.options, fsOps });
  const material = json(bundle.materials);
  assert.equal(reads, 1);
  assert.equal(material.previous.synthesis, SYNTHESIS);
  assert.equal(json(material.views.current).researchSynthesis.text, SYNTHESIS);
  assert.equal(json(material.views.framework).facts.researchSynthesis.text, SYNTHESIS);
  const conflict = saveDream(f.root, f.submit({ ...bundle, material, contract: json(bundle.format) }), f.options);
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.latest.synthesis, "后来才发布的解释");
});

test("invalid JSON, missing core fields and unknown source IDs never replace existing results", (t) => {
  const f = fixture(t);
  let prepared = f.prepare();
  assert.equal(saveDream(f.root, f.submit(prepared), f.options).status, "saved");
  const before = cacheBytes(f);
  for (const changes of [{ synthesis: "" }, { history: { stages: [] } }, { experiences: null }, { experiences: [{ insight: "bad", conditions: "bad", sources: ["unknown"] }] }, { sourcesKey: "" }, { sourcesKey: "   " }, { sourcesKey: "0".repeat(64) }]) {
    prepared = f.prepare();
    const result = saveDream(f.root, f.submit(prepared, changes), f.options);
    assert.equal(result.status, "failed", JSON.stringify(result));
    assert.equal(result.core.status, "not-saved");
    assert.deepEqual(cacheBytes(f), before);
  }
  prepared = f.prepare();
  fs.writeFileSync(prepared.resultFile, "{not JSON");
  assert.equal(saveDream(f.root, prepared.resultFile, f.options).status, "failed");
  fs.writeFileSync(prepared.resultFile, JSON.stringify({ synthesis: SYNTHESIS, history: null, experiences: [] }));
  assert.match(saveDream(f.root, prepared.resultFile, f.options).error, /baseVersion/u);
  assert.deepEqual(cacheBytes(f), before);
});

test("a result based on an older published version returns the current understanding for merging", (t) => {
  const f = fixture(t);
  const first = f.prepare();
  const concurrent = f.prepare();
  assert.equal(saveDream(f.root, f.submit(first, { synthesis: "并行任务新理解" }), f.options).status, "saved");
  const before = cacheBytes(f);
  const stale = saveDream(f.root, f.submit(concurrent, { synthesis: "陈旧任务理解" }), f.options);
  assert.equal(stale.status, "conflict");
  assert.equal(stale.latest.synthesis, "并行任务新理解");
  assert.equal(typeof stale.baseVersion, "string");
  assert.deepEqual(cacheBytes(f), before);
  assert.equal(fs.existsSync(path.join(f.root, DREAM_SAVE_LOCK_PATH)), false);
});

test("concurrently changed or archived sources do not block saveDream, mark synthesis stale, and drop only stale experience entries", (t) => {
  const f = fixture(t);
  const record = f.write("MENTOR_NOTES.md", "已读取的研究依据。\n");
  const evalRecord = path.join(f.research, "EVAL.md");
  let prepared = f.prepare();
  const oldId = prepared.material.sources.find((source) => source.path.endsWith("/MENTOR_NOTES.md")).id;
  const evalId = prepared.material.sources.find((source) => source.originalPath === evalRecord).id;
  assert.equal(saveDream(f.root, f.submit(prepared), f.options).status, "saved");
  prepared = f.prepare();
  fs.mkdirSync(path.join(f.research, "archive"));
  fs.renameSync(record, path.join(f.research, "archive/notes.md"));
  f.write("PROJECT_MAP.md", "[归档依据](archive/notes.md)\n");
  const staleExperience = { insight: "旧路径来源已归档的认识", conditions: "原文明确条件", sources: [oldId] };
  const keptExperience = { insight: "现存来源仍有效的认识", conditions: "评测原文条件", sources: [evalId, oldId] };
  const concurrentSave = saveDream(f.root, f.submit(prepared, { experiences: [staleExperience, keptExperience] }), f.options);
  assert.equal(concurrentSave.status, "saved");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, true, "concurrent record changes stay marked pending update");
  assert.deepEqual(readProjectExperiences(f.root, f.options).items, [
    { ...keptExperience, sources: [{ id: evalId, path: ".dove/research/EVAL.md" }] }
  ]);
  prepared = f.prepare();
  const archivedId = prepared.material.sources.find((source) => source.path.endsWith("archive/notes.md")).id;
  assert.notEqual(archivedId, oldId);
  const refreshedSave = saveDream(f.root, f.submit(prepared, { experiences: [{ ...staleExperience, sources: [archivedId] }] }), f.options);
  assert.equal(refreshedSave.status, "saved");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, false);
  assert.equal(readProjectExperiences(f.root, f.options).items[0].sources[0].path, ".dove/research/archive/notes.md");
});

test("publishing cannot claim save-time records, changed same-path evidence or views from another preparation", (t) => {
  const f = fixture(t);
  const prepared = f.prepare();
  const source = (suffix) => prepared.material.sources.find((item) => item.path.endsWith(suffix));
  const oldEval = source("/EVAL.md");
  const stable = source("/FRAMEWORK.md");
  f.write("IDENTITY.md", "Mainline: 验证变化后的前提\nResearch state: 新证据动摇原解释\n");
  f.write("EVAL.md", "同一路径，后来才出现的实测否定了之前的推断。\n");
  f.write("topics/new.md", "增加的选题材料\n");
  const later = f.prepare();
  const unknown = later.material.sources.find((item) => item.path.endsWith("/new.md"));
  const views = withViews(prepared);
  views.current.key = json(later.material.views.current).key;
  assert.notEqual(views.current.key, json(prepared.material.views.current).key);
  const experience = { insight: "不要在测量条件改变时外推", conditions: "原条件", sources: [stable.id, oldEval.id, unknown.id] };
  const result = saveDream(f.root, f.submit(prepared, { views, experiences: [experience, { ...experience, sources: [oldEval.id] }] }), f.options);
  assert.equal(result.status, "partial");
  assert.equal(result.core.sourceChanged, true);
  assert.equal(result.views.current.status, "failed");
  assert.equal(result.views.framework.status, "saved");
  const publication = readResearchPublication(f.root, f.options);
  assert.equal(publication.views.current, null);
  assert.ok(!publication.views.framework.sources.some((item) => item.id === "topics/new.md"));
  assert.equal(publication.key, prepared.material.key);
  assert.equal(publication.recordsKey, prepared.material.sourcesKey);
  assert.deepEqual(publication.sources, prepared.material.sources.map(({ id, path, digest }) => ({ id, path, digest })));
  assert.deepEqual(publication.experiences, [{ ...experience, sources: [{ id: stable.id, path: stable.path }] }]);
});

test("a result can use only its own unaltered preparation, never a supplied path or linked index", (t) => {
  const f = fixture(t);
  const prepared = f.prepare();
  const result = f.submit(prepared);
  const tampered = structuredClone(prepared.material);
  const changed = tampered.sources[0];
  for (const field of ["id", "path", "digest"]) {
    const original = changed[field];
    changed[field] = field === "digest" ? "0".repeat(64) : `changed-${original}`;
    fs.writeFileSync(prepared.materials, JSON.stringify(tampered));
    assert.equal(saveDream(f.root, result, f.options).status, "failed", field);
    changed[field] = original;
  }
  const other = path.join(f.base, "other.json");
  fs.writeFileSync(other, JSON.stringify(prepared.material));
  fs.unlinkSync(prepared.materials);
  fs.symlinkSync(other, prepared.materials);
  const reads = [];
  const fsOps = { ...fs, readFileSync(target, ...args) { reads.push(target); return fs.readFileSync(target, ...args); } };
  const linked = saveDream(f.root, f.submit(prepared, { materials: other }), { ...f.options, fsOps });
  assert.equal(linked.status, "failed");
  assert.ok(!reads.includes(other) && !reads.includes(prepared.materials), "a symlink cannot substitute another file for this index");
  assert.equal(readResearchPublication(f.root, f.options), null);
  assert.equal(fs.existsSync(path.join(f.root, DREAM_SAVE_LOCK_PATH)), false);
});

test("failed and baseVersion-conflicting native saves stay due, while concurrent record edits save and stay marked stale", (t) => {
  const f = fixture(t);
  f.options.now = new Date(2026, 10, 29, 10).getTime();
  const prepared = f.prepare();
  const initial = readDailyDreamer(f.root, f.options);
  assert.equal(initial.due, true);
  assert.equal(saveDream(f.root, f.submit(prepared, { synthesis: "" }), f.options).status, "failed");
  assert.deepEqual(readDailyDreamer(f.root, f.options), initial);
  const lock = path.join(f.root, DREAM_SAVE_LOCK_PATH);
  fs.writeFileSync(lock, "synthetic concurrent publisher");
  assert.equal(saveDream(f.root, f.submit(prepared), f.options).status, "busy");
  assert.deepEqual(readDailyDreamer(f.root, f.options), initial);
  fs.unlinkSync(lock);
  f.write("EVAL.md", "Changed source version while the native Dreamer is working.\n");
  const saved = saveDream(f.root, f.submit(prepared), f.options);
  assert.equal(saved.status, "saved");
  assert.equal(saved.core.status, "saved");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, true, "unread concurrent edits remain flagged as stale");
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options).stale, true);
  for (const host of ["claude", "codex", "pi", "dsh"]) {
    const completion = readDailyDreamer(f.root, { ...f.options, host, sessionId: `new-${host}` });
    assert.equal(completion.due, false);
    assert.equal(completion.completedAt, saved.core.at);
  }
  const fresh = f.prepare();
  assert.equal(saveDream(f.root, f.submit(fresh), f.options).status, "saved");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, false);
  f.write("EVAL.md", "Later evidence needs fresh interpretation.\n");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, true);
  assert.equal(readDailyDreamer(f.root, f.options).due, false);
});

test("conversation appends while the native task runs do not invalidate the record version", (t) => {
  const f = fixture(t);
  const transcript = path.join(f.base, "conversation.jsonl");
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", cwd: f.root, message: { content: "研究讨论" } })}\n`);
  f.options.transcript = transcript;
  const prepared = f.prepare();
  fs.appendFileSync(transcript, `${JSON.stringify({ type: "assistant", cwd: f.root, message: { content: "原生任务进行中的解释" } })}\n`);
  const opened = [];
  const fsOps = { ...fs, openSync(file, ...args) { opened.push(file); return fs.openSync(file, ...args); } };
  const result = saveDream(f.root, f.submit(prepared), { ...f.options, fsOps });
  assert.equal(result.status, "saved");
  assert.equal(readResearchSynthesis(f.root, f.options).stale, false);
  assert.equal(opened.includes(transcript), false, "saving never rescans a growing conversation");
  const saved = readResearchPublication(f.root, f.options);
  assert.equal(saved.sources.find((source) => source.path === `conversation:${transcript}`).digest,
    prepared.material.sources.find((source) => source.kind === "conversation-excerpt").digest);
});

test("core atomic-write failure preserves the whole previous batch and does not complete today", (t) => {
  const f = fixture(t);
  f.options.now = new Date(2026, 10, 28, 23, 59).getTime();
  let prepared = f.prepare();
  assert.equal(saveDream(f.root, f.submit(prepared), f.options).status, "saved");
  assert.equal(readDailyDreamer(f.root, f.options).due, false);
  f.options.now = new Date(2026, 10, 29, 0, 1).getTime();
  prepared = f.prepare();
  assert.equal(readDailyDreamer(f.root, f.options).due, true);
  const before = cacheBytes(f);
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  const fsOps = { ...fs, renameSync(from, to) { if (to === cacheFile) throw new Error("synthetic denied rename"); return fs.renameSync(from, to); } };
  const result = saveDream(f.root, f.submit(prepared, { synthesis: "不能落盘的新理解", views: withViews(prepared) }), { ...f.options, fsOps });
  assert.equal(result.status, "failed");
  assert.equal(result.core.status, "not-saved");
  assert.equal(result.views.current.status, "not-saved");
  assert.deepEqual(cacheBytes(f), before);
  assert.deepEqual(readPlainStatus(summarizeProject(f.root, f.options), f.options), { answer: currentAnswer(), at: JSON.parse(before).at, stale: false });
  assert.equal(readFrameworkPlain(f.root, f.options).at, JSON.parse(before).at);
  assert.equal(fs.existsSync(path.join(f.root, DREAM_SAVE_LOCK_PATH)), false);
  assert.ok(fs.readdirSync(path.dirname(cacheFile)).every((name) => !name.endsWith(".tmp")));
  assert.deepEqual(readDailyDreamer(f.root, f.options), {
    localDate: "2026-11-29", completedAt: JSON.parse(before).completedAt, completedLocalDate: "2026-11-28", due: true
  });
  assert.equal(saveDream(f.root, prepared.resultFile, f.options).core.status, "saved", "the same result can be saved after the write failure is fixed");
  assert.equal(readDailyDreamer(f.root, f.options).due, false);
});

test("the save lock only guards publication; busy or denied locks leave existing content alone", (t) => {
  const f = fixture(t);
  const prepared = f.prepare();
  const file = f.submit(prepared);
  const lock = path.join(f.root, DREAM_SAVE_LOCK_PATH);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, "another synchronous save");
  assert.equal(saveDream(f.root, file, f.options).status, "busy");
  assert.equal(fs.readFileSync(lock, "utf8"), "another synchronous save");
  fs.unlinkSync(lock);
  const fsOps = { ...fs, writeFileSync(target, ...args) { if (target === lock) throw new Error("synthetic save permission denied"); return fs.writeFileSync(target, ...args); } };
  assert.equal(saveDream(f.root, file, { ...f.options, fsOps }).status, "failed");
  assert.equal(readResearchSynthesis(f.root, f.options), null);
});

test("one atomic core write publishes synthesis, history, experiences and views with exactly one timestamp", (t) => {
  const f = fixture(t);
  const prepared = f.prepare();
  const source = prepared.material.sources.find((item) => item.path.endsWith("/EVAL.md"));
  const history = { origin: "研究完整事件恢复", stages: [], openQuestions: [] };
  const experiences = [{ insight: "整体约束补足局部评分", conditions: "事件共享时序关系", sources: [source.id] }];
  const writes = [];
  const renames = [];
  const fsOps = {
    ...fs,
    writeFileSync(target, data, ...args) { writes.push([target, data]); return fs.writeFileSync(target, data, ...args); },
    renameSync(from, to) { renames.push([from, to]); return fs.renameSync(from, to); }
  };
  let tick = 1000;
  const result = saveDream(f.root, f.submit(prepared, { history, experiences }), { ...f.options, fsOps, now: () => tick++ });
  assert.equal(result.status, "saved", JSON.stringify(result));
  const publication = readResearchPublication(f.root, f.options);
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  assert.equal(renames.length, 1);
  assert.equal(renames[0][1], cacheFile);
  assert.deepEqual(writes.map(([file]) => file).sort(), [path.join(f.root, DREAM_SAVE_LOCK_PATH), renames[0][0]].sort());
  assert.deepEqual(JSON.parse(writes.find(([file]) => file === renames[0][0])[1]), publication, "the temporary file already contains all core results and both views");
  assert.equal(publication.synthesis, SYNTHESIS);
  assert.deepEqual(publication.answer, history);
  assert.deepEqual(publication.experiences, [{ ...experiences[0], sources: [{ id: source.id, path: source.path }] }]);
  for (const name of ["current", "framework"]) {
    assert.deepEqual(result.views[name], { status: "saved", at: publication.at });
    assert.equal(publication.views[name].at, publication.at, "a moving clock cannot date views from different batches");
  }
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options).stale, false);
  assert.equal(readFrameworkPlain(f.root, f.options).sourceChanged, false);
  assert.equal(fs.existsSync(derivedCacheFile(f.root, "plain-status", f.env)), false);
  assert.equal(fs.existsSync(path.join(f.root, FRAMEWORK_PLAIN_PATH)), false);
});

test("missing views are empty in the new batch and never borrow either old publication or independent caches", (t) => {
  const f = fixture(t);
  let prepared = f.prepare();
  assert.equal(saveDream(f.root, f.submit(prepared), f.options).status, "saved");
  const old = readResearchPublication(f.root, f.options);
  const frameworkFile = path.join(f.root, FRAMEWORK_PLAIN_PATH);
  const currentFile = derivedCacheFile(f.root, "plain-status", f.env);
  fs.writeFileSync(frameworkFile, JSON.stringify(old.views.framework));
  writeDerivedCache(f.root, "plain-status", old.views.current, f.options);
  const oldFramework = fs.readFileSync(frameworkFile);
  const oldCurrent = fs.readFileSync(currentFile);
  const reads = [];
  const fsOps = { ...fs, readFileSync(target, ...args) { reads.push(target); return fs.readFileSync(target, ...args); } };
  prepared = f.prepare();
  const coreOnly = saveDream(f.root, f.submit(prepared, { synthesis: "后来形成的新解释", views: undefined }), { ...f.options, fsOps });
  assert.equal(coreOnly.status, "partial");
  assert.equal(coreOnly.core.status, "saved");
  assert.equal(readDailyDreamer(f.root, f.options).due, false, "missing views do not undo daily core completion");
  assert.equal(coreOnly.views.current.status, "not-submitted");
  assert.equal(coreOnly.views.framework.status, "not-submitted");
  assert.deepEqual(readResearchPublication(f.root, f.options).views, { current: null, framework: null });
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), { ...f.options, fsOps }), null);
  assert.equal(readFrameworkPlain(f.root, { ...f.options, fsOps }), null);
  assert.ok(!reads.includes(frameworkFile) && !reads.includes(currentFile), "independent files are never read");
  assert.equal(readProjectHistory(f.root, f.options).synthesis, "后来形成的新解释");
  prepared = f.prepare();
  const currentOnly = saveDream(f.root, f.submit(prepared, { views: withViews(prepared, ["current"]) }), f.options);
  assert.equal(currentOnly.status, "partial", "framework material exists but its view is missing");
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options).stale, false);
  assert.equal(readFrameworkPlain(f.root, f.options), null);
  assert.deepEqual(fs.readFileSync(frameworkFile), oldFramework);
  assert.deepEqual(fs.readFileSync(currentFile), oldCurrent);
  fs.unlinkSync(path.join(f.research, "FRAMEWORK.md"));
  prepared = f.prepare();
  assert.equal(Object.hasOwn(prepared.material.views, "framework"), false);
  const noFramework = saveDream(f.root, f.submit(prepared), f.options);
  assert.equal(noFramework.status, "saved", "without framework or topic material only current is needed");
  assert.equal(noFramework.views.framework.status, "not-submitted");
  assert.equal(readFrameworkPlain(f.root, f.options), null);
  assert.deepEqual(fs.readFileSync(frameworkFile), oldFramework);
});

test("invalid views report partial publication without undoing daily core completion or retaining earlier views", (t) => {
  const f = fixture(t);
  f.options.now = new Date(2026, 10, 28, 12).getTime();
  const first = f.prepare();
  assert.equal(saveDream(f.root, f.submit(first), f.options).status, "saved");
  for (const scenario of [
    { name: "framework", mutate(views) { views.framework.answer = { systems: "bad" }; }, failed: ["framework"] },
    { name: "current", mutate(views) { views.current.answer = { lead: "缺少目标、历程和首页卡片" }; }, failed: ["current"] },
    { name: "stale attachment", mutate(views) { views.current.key = "older-input"; }, failed: ["current"] },
    { name: "invalid container", replace: [], failed: ["current", "framework"] },
    { name: "unknown view", replace: { other: {} }, failed: ["current", "framework"] }
  ]) {
    f.options.now += 86400000;
    const prepared = f.prepare();
    assert.equal(readDailyDreamer(f.root, f.options).due, true);
    const views = scenario.replace ?? withViews(prepared);
    scenario.mutate?.(views);
    const invalid = saveDream(f.root, f.submit(prepared, { synthesis: `核心理解已更新：${scenario.name}`, views }), f.options);
    assert.equal(invalid.status, "partial", scenario.name);
    assert.equal(invalid.core.status, "saved");
    const publication = readResearchPublication(f.root, f.options);
    for (const name of ["current", "framework"]) {
      assert.equal(invalid.views[name].status, scenario.failed.includes(name) ? "failed" : "saved");
      assert.equal(publication.views[name] === null, scenario.failed.includes(name));
    }
    if (scenario.failed.includes("current")) assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options), null);
    if (scenario.failed.includes("framework")) assert.equal(readFrameworkPlain(f.root, f.options), null);
    assert.equal(readDailyDreamer(f.root, f.options).due, false, "view failure cannot undo atomic core publication");
    assert.equal(readDailyDreamer(f.root, f.options).completedAt, invalid.core.at);
  }
});

test("core readers preserve legacy results and explicit publication snapshots without rereading", (t) => {
  const f = fixture(t);
  const prepared = f.prepare();
  const source = prepared.material.sources.find((item) => item.path.endsWith("/EVAL.md"));
  assert.equal(saveDream(f.root, f.submit(prepared, { experiences: [{ insight: "可复用认识", conditions: "条件完整", sources: [source.id] }] }), f.options).status, "saved");
  const publication = readResearchPublication(f.root, f.options);
  delete publication.views;
  writeDerivedCache(f.root, "project-history", publication, f.options);
  const readers = [readResearchSynthesis, readProjectHistory, readProjectExperiences, readDailyDreamer];
  const before = readers.map((read) => read(f.root, f.options));
  assert.equal(before[0].text, SYNTHESIS);
  assert.equal(before[2].items[0].insight, "可复用认识");
  assert.equal(before[3].due, false);
  assert.equal(readPlainStatus(summarizeProject(f.root, f.options), f.options), null);
  assert.equal(readFrameworkPlain(f.root, f.options), null);
  const next = f.prepare();
  saveDream(f.root, f.submit(next, { synthesis: "另一次理解", experiences: [] }), { ...f.options, now: 86400000 });
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  let publicationReads = 0;
  const fsOps = { ...fs, readFileSync(target, ...args) { if (target === cacheFile) publicationReads += 1; return fs.readFileSync(target, ...args); } };
  for (const [index, read] of readers.entries()) assert.deepEqual(read(f.root, { ...f.options, fsOps, publication }), before[index]);
  for (const absent of [null, undefined, {}, { ...publication, schema: 1 }, { ...publication, checkedAt: "invalid" }]) {
    const options = { ...f.options, fsOps, publication: absent };
    assert.equal(readResearchPublication(f.root, options), null);
    for (const read of readers.slice(0, 3)) assert.equal(read(f.root, options), null);
    assert.equal(readDailyDreamer(f.root, options).due, true);
  }
  assert.equal(publicationReads, 0, "explicit valid, invalid and null snapshots never reopen the publication");
});

test("material attachments stay outside the project even when TMPDIR points inside it", (t) => {
  const f = fixture(t);
  const prepared = prepareDream(f.root, { ...f.options, env: { ...f.env, TMPDIR: path.join(f.root, "scratch"), DOVE_TEMP_ROOT: path.join(f.root, "scratch") } });
  assert.equal(fs.existsSync(path.join(f.root, "scratch")), false);
  assert.ok(prepared.directory.startsWith(`${path.join(f.env.HOME, ".cache/dove/tmp")}${path.sep}`));
});

test("source CLI prepares and saves without network or child processes, exposes honest failures and read-only dashboard state", (t) => {
  const f = fixture(t);
  const manifest = path.join(f.root, INSTALLATION_MANIFEST_PATH);
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ revision: "2.0", package: { name: PACKAGE_NAME, version: PACKAGE_VERSION }, runtime: { mode: "user-cli" }, hosts: ["claude"], managed: [], createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() }));
  const guard = path.join(f.base, "no-model-or-host.mjs");
  fs.writeFileSync(guard, `import childProcess from 'node:child_process';\nimport {syncBuiltinESMExports} from 'node:module';\nglobalThis.fetch=()=>{throw new Error('network forbidden in CLI fixture')};\nfor(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) childProcess[name]=()=>{throw new Error('child process forbidden in CLI fixture')};\nsyncBuiltinESMExports();\n`);
  const run = (args) => spawnSync(process.execPath, [path.join(ROOT, "bin/dove.mjs"), ...args], { cwd: f.base, env: { PATH: process.env.PATH, ...f.env, NODE_OPTIONS: `--import=${guard}` }, encoding: "utf8", timeout: 20000 });
  let response = run(["dream", "--project", f.root, "--json"]);
  assert.equal(response.status, 0, response.stderr);
  const prepared = JSON.parse(response.stdout);
  assert.equal(prepared.status, "prepared");
  const payload = { ...json(prepared.format).result, synthesis: SYNTHESIS, views: withViews({ material: json(prepared.materials) }) };
  fs.writeFileSync(prepared.resultFile, JSON.stringify(payload));
  response = run(["dream", "--project", f.root, "--save", prepared.resultFile, "--json"]);
  assert.equal(response.status, 0, response.stderr);
  assert.equal(JSON.parse(response.stdout).core.status, "saved");
  response = run(["dream", "--project", f.root, "--save", prepared.resultFile]);
  assert.equal(response.status, 1);
  assert.match(response.stdout, /核心理解：未保存/u);
  assert.match(response.stdout, /近况展示：未保存/u);
  response = run(["dream", "--project", f.root, "--force", "--json"]);
  assert.equal(response.status, 1);
  assert.match(response.stderr, /--force/u);
  response = run(["context", "--project", f.root]);
  assert.equal(response.status, 0, response.stderr);
  assert.ok(response.stdout.includes(SYNTHESIS));
  changeRegisteredProjects([f.root], [], f.options);
  f.write("EVAL.md", "原文出现新比较，旧理解待更新。\n");
  for (const args of [["context", "--project", f.root], ["mentor", "brief", "--project", f.root, "--host", "dsh"]]) {
    response = run(args);
    assert.equal(response.status, 0, response.stderr);
    assert.match(response.stdout, /研究论证（研究正文[^\n]*待更新/u);
  }
  response = run(["dashboard", "--json"]);
  assert.equal(response.status, 0, response.stderr);
  const dashboard = JSON.parse(response.stdout);
  assert.equal(dashboard.projects[0].history.stale, true);
  assert.equal(dashboard.projects[0].history.synthesis, SYNTHESIS);
  assert.equal(Object.hasOwn(dashboard, "historyPending"), false);
  assert.equal(Object.hasOwn(dashboard, "plainPending"), false);
  fs.renameSync(f.root, path.join(f.base, "moved-project"));
  response = run(["dashboard", "--json"]);
  assert.equal(response.status, 0, response.stderr);
  assert.equal(JSON.parse(response.stdout).projects.some((project) => project.root === f.root), false, "missing registered projects are not displayed as current");
});
