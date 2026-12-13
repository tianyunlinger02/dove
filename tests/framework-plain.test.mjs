import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  FRAMEWORK_PLAIN_PATH, FRAMEWORK_ROOTS,
  frameworkPlainFacts, frameworkPlainMaterial, parseFrameworkPlain,
  prepareFrameworkPlain, readFrameworkPlain
} from "../src/core/framework-plain.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory, readResearchPublication, readResearchSynthesis, writeDerivedCache } from "../src/core/project-history.mjs";

const NOW = Date.parse("2026-11-10T00:00:00Z");
const tree = () => FRAMEWORK_ROOTS.map((name) => ({ name, label: name, text: `${name}用人话说明`, children: [] }));
const emptySelection = () => ({ landscape: "当前材料只有框架，尚缺领域方法比较", gaps: [], candidates: [] });

function projection() {
  const existing = tree();
  existing[2].children = [{ name: "RAW_ALIGN", label: "这个任务的组成", text: "把输入变成结果", children: [], assumption: "输入包含所需信息" }];
  const ours = tree();
  ours[2].children = [{ name: "RAW_NEW", label: "新的整体计算", text: "一起决定输出", marker: "replace", replaces: [["模型", "RAW_ALIGN"]], children: [] }];
  return {
    systems: [{ name: "RAW_SYSTEM", label: "白话系统", tree: existing, ours }],
    works: [{ name: "外部工作", kind: "external", system: "RAW_SYSTEM", paths: [["模型", "RAW_ALIGN"], ["输出"]], how: "按这个办法处理", result: "真实评测准确率为80%" }],
    positioning: "我们改变任务中决定输出的方法",
    selection: emptySelection()
  };
}

function fixture(t) {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, "dove-framework-plain-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, text) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  put(".dove/research/IDENTITY.md", "Mainline: 真实主线\nCore capability: 从输入得到完整输出\nCurrent round: rounds/001-brief.md\nRound status: ongoing\n");
  put(".dove/research/rounds/001-brief.md", "一句话：一次真实评测\n对准：完整输出\n## 方法设计\n### 要解决什么问题\n现在的问题\n### 外部方法为什么不行\n这个前提不成立\n### 我们的改法为什么能修\n改完整计算\n## 用户答复\n同意\n");
  put(".dove/research/rounds/001-result.md", "结果证据：真实评测\n判定：兑现\n## 预期与实际\n实测：准确率0.8\n");
  put(".dove/research/FRAMEWORK.md", "# 任意格式的框架\n这个任务的数据、输入、方法和输出；旧结果。\n");
  const env = { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config"), TMPDIR: path.join(root, "tmp") };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  const options = { env, refreshOriginals: false, now: NOW };
  return { root, put, env, options };
}

function publish(root, answer, options) {
  const material = frameworkPlainMaterial(root, options);
  const synthesis = material.facts.researchSynthesis?.text ?? "通过共同决定输出改善完整任务，现有结果为准确率 0.8。";
  const cache = prepareFrameworkPlain(root, answer, { ...options, expectedKey: material.key, synthesis });
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const publication = prepareProjectHistory(root, { synthesis, history: null, experiences: [] }, inventory, options);
  publication.views.framework = cache;
  writeDerivedCache(root, "project-history", publication, options);
  return cache;
}

function selectionFixture(t, { framework = true } = {}) {
  const fixtureValue = fixture(t);
  const { root, put } = fixtureValue;
  if (!framework) fs.unlinkSync(path.join(root, ".dove/research/FRAMEWORK.md"));
  put(".dove/research/topics/cards/01-feedback.md", `# 反馈改结构
状态：推荐
阶段：方法候选
风险取向：探索
一句话：用反馈调整结构
缺口：固定结构无法适应约束变化
改在哪：模型 › 结构
来源机制：分解机制保留全局约束
对应关系：模块对应结构片段
成立前提：反馈可辨认全局约束
近邻差别：近邻只改参数
最大风险：局部反馈具有歧义
评审结论：修改
修改焦点：验证前提
最强反对：反馈无法辨认结构变化
评审依据：[原论文笔记](../../papers/mechanism.md)

## 正文依据
卡片正文说明机制适用边界；[待核实笔记](../../papers/missing.md)。
`);
  put(".dove/research/topics/cards/02-relation.md", "# 关系改输出\n状态：候选\n一句话：用关系约束共同决定输出\n\n还没有独立支持证据。\n");
  put(".dove/research/topics/PROJECT.md", "# 范围\n只讨论结构变化问题，用户尚未选定；资源需要核实。\n");
  put(".dove/research/topics/stage1.md", "# 方法格局\n现有方法分为固定结构调参、联合推断两类。\n");
  put(".dove/research/papers/mechanism.md", "# 机制笔记\n论文只证明固定约束下有效，迁移成立前提尚未验证。\n");
  put(".dove/research/watch/scan-2026-11-09.md", "# 领域扫描\n近邻覆盖固定约束，动态结构仍缺比较。\n");
  const value = framework ? projection() : { systems: [], works: [], positioning: "现有方向尚未选定，先核实结构变化的证据" };
  value.selection = {
    landscape: "已有方法分别在固定结构里调参或联合决定输出，对结构变化的处理依据仍不足。",
    gaps: ["固定结构假设如何在约束变化时被替换，尚缺直接证据。"],
    candidates: [
      { source: "topics/cards/01-feedback.md", references: ["topics/cards/01-feedback.md", "papers/mechanism.md"], name: "让反馈调整结构", idea: "反馈改变计算结构而非只调参数", difference: "与另一候选的输出约束不同，直接改结构假设", evidence: "原机制在固定约束下有支持，迁移到变化约束仍缺验证", assumptions: "反馈足以辨认约束变化", risk: "反馈的歧义可能导致错误改结构", verdict: "评审要求修改，先验证反馈能否辨认结构变化", status: "记录为推荐且需修改，尚未见用户选定" },
      { source: "topics/cards/02-relation.md", references: ["topics/cards/02-relation.md"], name: "让关系共同约束输出", idea: "通过输出之间的关系共同求解", difference: "不改变结构，而是改变输出的联合决定方式", evidence: "卡片提出联合求解，尚无独立支持证据", assumptions: "据此推断，可能依赖输出之间可用的关系约束", status: "记录为候选，尚未选定" }
    ]
  };
  return { ...fixtureValue, value };
}

test("selection facts include candidate fields, complete bodies, project documents, existing scan and explicit evidence only", (t) => {
  const { root, put, options } = selectionFixture(t);
  put(".dove/research/papers/mechanism.md", `${"原论文论证。".repeat(60000)}尾部迁移反例`);
  put(".dove/research/watch/scan-2026-11-09.md", `${"领域方法。".repeat(18000)}扫描尾部缺口`);
  put(".dove/research/topics/cards/03-long.md", `# ${"长".repeat(70000)}\n一句话：超长首行之后的有效头字段\n${"正文。".repeat(50000)}候选尾部依据`);
  const facts = frameworkPlainFacts(root, options);
  assert.equal(facts.selection.candidates.length, 3);
  assert.equal(facts.selection.candidates[0].focus, "验证前提");
  assert.equal(facts.selection.candidates[0].objection, "反馈无法辨认结构变化");
  assert.equal(facts.selection.candidates[2].summary, "超长首行之后的有效头字段");
  assert.equal(Object.hasOwn(facts.selection.candidates[0], "mtime"), false);
  const sources = new Map(facts.selection.sources.map((source) => [source.id, source.text]));
  assert.match(sources.get("topics/cards/01-feedback.md"), /卡片正文说明机制适用边界/u);
  assert.match(sources.get("topics/cards/03-long.md"), /候选尾部依据$/u);
  assert.match(sources.get("papers/mechanism.md"), /尾部迁移反例$/u);
  assert.match(sources.get("watch/scan-2026-11-09.md"), /扫描尾部缺口$/u);
  assert.match(sources.get("topics/stage1.md"), /固定结构调参、联合推断/u);
  assert.equal(sources.get("papers/missing.md"), null);
  assert.equal(sources.has("topics/README.md"), false);
  fs.utimesSync(path.join(root, ".dove/research/topics/cards/01-feedback.md"), new Date(), new Date());
  put(".dove/research/papers/unlinked.md", "没有被引用的论文笔记");
  put(".dove/research/MENTOR_NOTES.md", "无关历史笔记");
  assert.equal(frameworkPlainFacts(root, options).key, facts.key);
  for (const id of ["topics/cards/01-feedback.md", "topics/stage1.md", "papers/mechanism.md", "watch/scan-2026-11-09.md"]) {
    const before = frameworkPlainFacts(root, options);
    fs.appendFileSync(path.join(root, ".dove/research", id), "\n更新实际依据\n");
    const after = frameworkPlainFacts(root, options);
    assert.notEqual(after.key, before.key, id);
  }
});

test("selection follows explicit local Markdown links without escaping the research records or opening remote material", (t) => {
  const { root, put, options } = selectionFixture(t);
  put("outside.md", "OUTSIDE_FIXTURE_MARKER");
  put(".dove/research/papers/note with space.md", "编码路径的明确依据");
  fs.symlinkSync(path.join(root, "outside.md"), path.join(root, ".dove/research/papers/escape.md"));
  fs.appendFileSync(path.join(root, ".dove/research/topics/cards/01-feedback.md"), `
[编码笔记](<../../papers/note%20with%20space.md#结论>)
[外部](../../../../outside.md)
[符号链接](../../papers/escape.md)
[远程](https://example.com/should-not-fetch.md)
[定义引用]: ../../papers/defined.md
`);
  put(".dove/research/papers/defined.md", "引用定义指向的资料");
  const facts = frameworkPlainFacts(root, options);
  const sources = new Map(facts.selection.sources.map((source) => [source.id, source.text]));
  assert.equal(sources.get("papers/note with space.md"), "编码路径的明确依据");
  assert.equal(sources.get("papers/defined.md"), "引用定义指向的资料");
  assert.equal(sources.get("papers/escape.md"), null);
  assert.doesNotMatch(JSON.stringify(facts), /OUTSIDE_FIXTURE_MARKER/u);
  assert.equal([...sources.keys()].some((id) => id.startsWith("http") || id.includes("outside")), false);
});

test("selection parsing checks every real candidate and evidence reference without semantic regex or output size limits", (t) => {
  const { root, value, options } = selectionFixture(t);
  const facts = frameworkPlainFacts(root, options);
  assert.deepEqual(parseFrameworkPlain(JSON.stringify(value), facts).selection, value.selection);
  const faults = [
    (copy) => { delete copy.selection; },
    (copy) => { copy.selection.gaps = "不是数组"; },
    (copy) => { copy.selection.candidates[0].risk = []; },
    (copy) => { copy.selection.candidates[0].source = "topics/cards/invented.md"; },
    (copy) => { copy.selection.candidates[0].references.push("papers/missing.md"); },
    (copy) => { copy.selection.candidates[0].references.push("papers/invented.md"); },
    (copy) => { copy.selection.candidates[0].references = []; },
    (copy) => { copy.selection.candidates.pop(); },
    (copy) => { copy.selection.candidates.push(copy.selection.candidates[0]); }
  ];
  for (const mutate of faults) {
    const copy = structuredClone(value);
    mutate(copy);
    assert.equal(parseFrameworkPlain(JSON.stringify(copy), facts), null);
  }
  const many = structuredClone(value);
  const extra = Array.from({ length: 21 }, (_, index) => ({ ...value.selection.candidates[1], source: `topics/cards/extra-${index}.md`, references: [`topics/cards/extra-${index}.md`], evidence: "完整依据。".repeat(600) }));
  many.selection.candidates.push(...extra);
  facts.selection.candidates.push(...extra.map((candidate) => ({ file: candidate.source })));
  facts.selection.sources.push(...extra.map((candidate) => ({ id: candidate.source, text: "已记录候选" })));
  assert.equal(parseFrameworkPlain(JSON.stringify(many), facts).selection.candidates.length, 23);
});

test("native material and projection retain selection provenance without manufacturing a framework", (t) => {
  const { root, value, options } = selectionFixture(t, { framework: false });
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("projection reads and saves cannot request a model"));
  const material = frameworkPlainMaterial(root, options);
  assert.equal(material.facts.framework, null);
  assert.equal(material.previous, null);
  assert.match(material.format, /views\.framework\.answer/u);
  for (const text of ["方法格局", "卡片正文说明机制适用边界", "论文只证明固定约束下有效", "动态结构仍缺比较"]) assert.ok(JSON.stringify(material.facts).includes(text), text);
  publish(root, value, options);
  assert.equal(requests.mock.callCount(), 0);
  const visible = readFrameworkPlain(root, options);
  assert.deepEqual(visible.systems, []);
  assert.deepEqual(visible.works, []);
  assert.equal(visible.stale, null);
  assert.equal(visible.sourceChanged, false);
  assert.equal(visible.selection.candidates.length, 2);
  assert.match(visible.selection.candidates[0].status, /推荐.*尚未见用户选定/u);
  assert.match(visible.selection.candidates[1].assumptions, /据此推断/u);
  assert.equal(Object.hasOwn(visible.selection.candidates[1], "risk"), false);
  assert.equal(Object.hasOwn(visible.selection.candidates[1], "verdict"), false);
  for (const [index, candidate] of visible.selection.candidates.entries()) {
    assert.equal(Object.hasOwn(candidate, "source"), false);
    assert.equal(Object.hasOwn(candidate, "references"), false);
    assert.equal(candidate.key, createHash("sha256").update(JSON.stringify(value.selection.candidates[index].source)).digest("hex"));
  }
  const publication = readResearchPublication(root, options);
  const cache = publication.views.framework;
  assert.equal(cache.plain.selection.candidates[0].source, "topics/cards/01-feedback.md");
  assert.ok(cache.sources.some((source) => source.id === "papers/mechanism.md" && source.hash));
  assert.equal(Object.hasOwn(cache.sources[0], "text"), false);
  assert.equal(fs.existsSync(path.join(root, FRAMEWORK_PLAIN_PATH)), false);
  cache.plain.selection.candidates.reverse().forEach((candidate) => { candidate.name += "（更新表述）"; });
  writeDerivedCache(root, "project-history", publication, options);
  assert.deepEqual(readFrameworkPlain(root, options).selection.candidates.map((candidate) => candidate.key), visible.selection.candidates.map((candidate) => candidate.key).reverse(), "candidate keys follow source identity, not names or display order");
  assert.deepEqual(frameworkPlainMaterial(root, options).previous.answer.selection.candidates.map((candidate) => candidate.source), value.selection.candidates.map((candidate) => candidate.source).reverse());
  const invented = structuredClone(value);
  invented.systems = projection().systems;
  assert.equal(parseFrameworkPlain(JSON.stringify(invented), frameworkPlainFacts(root, options)), null, "candidates cannot manufacture a six-box framework");
});

test("invalid or stale native selection answers preserve the dated last answer", (t) => {
  const { root, value, options } = selectionFixture(t, { framework: false });
  publish(root, value, options);
  const before = readFrameworkPlain(root, options);
  const material = frameworkPlainMaterial(root, options);
  assert.throws(() => prepareFrameworkPlain(root, "bad", { ...options, expectedKey: material.key }), /结构或来源引用无效/u);
  const invented = structuredClone(value);
  invented.selection.candidates[0].references.push("papers/invented.md");
  assert.throws(() => prepareFrameworkPlain(root, invented, { ...options, expectedKey: material.key }), /结构或来源引用无效/u);
  fs.appendFileSync(path.join(root, ".dove/research/topics/cards/01-feedback.md"), "\n新证据否定前提\n");
  assert.throws(() => prepareFrameworkPlain(root, value, { ...options, expectedKey: material.key }), /材料已变化/u);
  const stale = readFrameworkPlain(root, options);
  assert.deepEqual(stale.selection, before.selection);
  assert.equal(stale.at, before.at);
  assert.equal(stale.sourceChanged, true);
});

test("unusable old caches are not converted, and an empty project needs no projection", (t) => {
  const { root, put, options } = fixture(t);
  const legacy = projection();
  delete legacy.selection;
  put(FRAMEWORK_PLAIN_PATH, JSON.stringify({ schema: 2, key: frameworkPlainFacts(root, options).key, at: new Date(NOW).toISOString(), plain: projection() }));
  assert.equal(readFrameworkPlain(root, options), null);
  assert.throws(() => prepareFrameworkPlain(root, legacy, { ...options, expectedKey: frameworkPlainMaterial(root, options).key }), /结构或来源引用无效/u);
  assert.equal(readFrameworkPlain(root, options), null);
  publish(root, projection(), options);
  const before = readFrameworkPlain(root, options);
  fs.unlinkSync(path.join(root, ".dove/research/FRAMEWORK.md"));
  assert.equal(frameworkPlainFacts(root, options), null);
  assert.equal(frameworkPlainMaterial(root, options), null);
  assert.throws(() => prepareFrameworkPlain(root, projection(), options), /没有框架或选题材料/u);
  assert.deepEqual(readFrameworkPlain(root, options), { ...before, sourceChanged: true });
});

test("JSON projections keep six roots, canonical paths, labels, assumptions and arbitrary depth", () => {
  const value = projection();
  const answer = JSON.stringify(value);
  for (const bad of ["没有 JSON", answer.slice(0, -1), '{"systems":[],"systems":[]}']) assert.equal(parseFrameworkPlain(bad), null);
  let leaf = value.systems[0].tree[2].children[0];
  for (let depth = 0; depth < 14; depth += 1) {
    const child = { name: `raw-${depth}`, label: `第${depth}部分`, text: "具体计算", children: [] };
    leaf.children.push(child);
    leaf = child;
  }
  const parsed = parseFrameworkPlain(JSON.stringify(value));
  assert.deepEqual(parsed.systems[0].tree.map((node) => node.name), FRAMEWORK_ROOTS);
  let actual = parsed.systems[0].tree[2].children[0];
  assert.equal(actual.label, "这个任务的组成");
  assert.equal(actual.assumption, "输入包含所需信息");
  while (actual.children.length) actual = actual.children[0];
  assert.equal(actual.path.length, 16);
  assert.equal(parsed.systems[0].ours[2].children[0].marker, "replace");
  assert.deepEqual(parsed.systems[0].ours[2].children[0].replaces, [["模型", "RAW_ALIGN"]]);
  assert.equal(parsed.works[0].system, "RAW_SYSTEM");
});

// The transit fixture exercises the full graph; selection is supplied independently.
const transitAnswer = JSON.stringify({ ...JSON.parse(fs.readFileSync(new URL("./fixtures/framework-plain-transit.json", import.meta.url), "utf8")), selection: emptySelection() });

test("code fences and surrounding explanation preserve the complete JSON projection", () => {
  const value = JSON.parse(transitAnswer);
  value.systems[0].tree[2].text += " 说明中的 ```json 和 ``` 保留。";
  const answer = JSON.stringify(value, null, 2);
  const expected = parseFrameworkPlain(answer);
  for (const wrapped of [
    `以下是整理结果：\n${answer}`,
    `${answer}\n以上是整理结果。`,
    `以下是整理结果：\n${answer}\n以上是整理结果。`,
    `\`\`\`json\n${answer}\n\`\`\``,
    `\`\`\`\n${answer}\n\`\`\``,
    `以下是整理结果：\n\`\`\`json\n${answer}\n\`\`\`\n以上是整理结果。`
  ]) assert.deepEqual(parseFrameworkPlain(wrapped), expected);
  assert.equal(parseFrameworkPlain("说明\n```json\n{不是 JSON}\n```\n结束"), null);
});

test("a detailed projection keeps its usable works and can still be cached after local damage", async (t) => {
  const { root, options } = fixture(t);
  const expected = parseFrameworkPlain(transitAnswer);
  assert.equal(expected.systems[0].tree.length, 20);
  assert.equal(expected.works.length, 3);
  const value = JSON.parse(transitAnswer);
  // Damage one complete path and part of another work, then add malformed entries.
  value.works[0].paths = [["模型", "分段时间预测错字"]];
  value.works[2].paths.push(["评价", "不存在"], null, "模型");
  value.works.push(null, ...[
    { system: "不存在的系统" }, { kind: "unknown" }, { how: [] }, { result: [] }, { name: "" }
  ].map((fault) => ({ ...value.works[1], ...fault })));
  publish(root, value, options);
  const cached = readFrameworkPlain(root, options);
  assert.deepEqual(cached.systems, expected.systems);
  assert.deepEqual(cached.works, expected.works.slice(1));
  assert.equal(Object.hasOwn(cached, "mismatches"), false);
  assert.equal(cached.positioning, expected.positioning);
  assert.equal(cached.sourceChanged, false);
});

test("a detailed projection fills missing fixed boxes and drops only unknown paths and replacements", () => {
  const value = JSON.parse(transitAnswer);
  const system = value.systems[0];
  system.tree = system.tree.filter((node) => node.name !== "评价");
  system.ours = system.ours.filter((node) => node.name !== "训练");
  delete system.label;
  const node = system.tree[2].children[0];
  delete node.label;
  delete node.children;
  node.marker = "unknown";
  node.replaces = [["模型", "分段时间预测"], ["模型", "不存在"], [], null, "模型"];
  value.works[0].paths.push(["模型", "不存在"]);
  const parsed = parseFrameworkPlain(JSON.stringify(value));
  assert.equal(parsed.systems[0].label, system.name);
  for (const [view, name] of [["tree", "评价"], ["ours", "训练"]]) {
    const roots = parsed.systems[0][view];
    assert.deepEqual(roots.slice(0, 6).map((item) => item.name), FRAMEWORK_ROOTS);
    const restored = roots.find((item) => item.name === name);
    assert.equal(Object.hasOwn(restored, "text"), false);
    assert.deepEqual(restored.path, [name]);
    assert.deepEqual(restored.children, []);
  }
  const recovered = parsed.systems[0].tree[2].children[0];
  assert.equal(recovered.label, node.name);
  assert.deepEqual(recovered.children, []);
  assert.equal(recovered.marker, null);
  assert.deepEqual(recovered.replaces, [["模型", "分段时间预测"]]);
  assert.equal(parsed.works.length, 3);
  assert.deepEqual(parsed.works[0].paths, value.works[0].paths.slice(0, -2));
  assert.deepEqual(parsed.works[1].paths, [["数据", "线路留出划分"], ["评价", "留出线路到站误差"]]);
});

test("bad systems and nodes are isolated without losing other systems or their path scope", () => {
  const value = projection();
  const second = { name: "SECOND", tree: tree(), ours: null };
  second.tree[2].children = [{ name: "OTHER", text: "另一系统的计算" }];
  second.tree[2].replaces = [["模型", "RAW_ALIGN"]];
  value.systems.unshift(null, {}, { name: "broken", tree: {} });
  value.systems.push(second, { ...second, label: "duplicate" });
  value.systems[3].tree[2].children.push(null, {}, { name: "RAW_ALIGN", text: "duplicate" });
  value.works.push({ ...value.works[0], system: "SECOND", paths: [["模型", "RAW_ALIGN"], ["模型", "OTHER"]] });
  value.works.push({ ...value.works[0], system: undefined });
  const parsed = parseFrameworkPlain(JSON.stringify(value));
  assert.deepEqual(parsed.systems.map((system) => system.name), ["RAW_SYSTEM", "SECOND"]);
  assert.equal(parsed.systems[0].tree[2].children.length, 1);
  assert.equal(parsed.systems[1].label, "SECOND");
  assert.deepEqual(parsed.systems[1].tree[2].replaces, []);
  assert.equal(parsed.works.length, 2);
  assert.deepEqual(parsed.works[1].paths, [["模型", "OTHER"]]);
  for (const bad of ["null", "[]", "{}", '{"systems":[{},null,{"name":"broken","tree":{}}]}']) {
    assert.equal(parseFrameworkPlain(bad), null);
  }
  const partial = parseFrameworkPlain(JSON.stringify({ systems: [{ name: "ours only", ours: [{ name: "模型" }] }], selection: emptySelection() }));
  assert.deepEqual(partial.systems[0].tree.map((node) => node.name), FRAMEWORK_ROOTS);
  assert.deepEqual(partial.systems[0].ours.map((node) => node.name), FRAMEWORK_ROOTS);
  assert.deepEqual(partial.works, []);
  assert.equal(Object.hasOwn(partial, "positioning"), false);
});

test("discarding a broken system cannot reassign an unowned work to the remaining system", () => {
  const value = projection();
  const unowned = { ...value.works[0], system: undefined, paths: [["模型"]] };
  value.works.push(unowned);
  const single = parseFrameworkPlain(JSON.stringify(value));
  assert.equal(single.works.length, 2, "a genuinely single-system reply may omit work.system");
  value.systems.push({ name: "SECOND", tree: {} });
  const parsed = parseFrameworkPlain(JSON.stringify(value));
  assert.equal(parsed.systems.length, 1);
  assert.deepEqual(parsed.works, single.works.slice(0, 1), "an ambiguous work is discarded, not silently attributed");
});

test("malformed nested path entries are discarded before canonical lookup, not with the whole reply", () => {
  const expected = parseFrameworkPlain(JSON.stringify(projection()));
  const nested = `${"[".repeat(7000)}null${"]".repeat(7000)}`;
  for (const field of ["paths", "replaces"]) {
    const value = projection();
    const entries = field === "paths" ? value.works[0].paths : value.systems[0].ours[2].children[0].replaces;
    entries.push("BROKEN_PATH");
    const answer = JSON.stringify(value).replace('"BROKEN_PATH"', nested);
    assert.doesNotThrow(() => JSON.parse(answer), "the input is valid JSON with one malformed path entry");
    assert.deepEqual(parseFrameworkPlain(answer), expected, field);
  }
});

test("the complete framework is retained and facts are independent of clock and file touches", (t) => {
  const { root, put, options } = fixture(t);
  put(".dove/research/FRAMEWORK.md", `${"完整记录。".repeat(60000)}尾部证据`);
  const facts = frameworkPlainFacts(root, options);
  assert.ok(Buffer.byteLength(facts.framework.text) > 256 * 1024);
  assert.match(facts.framework.text, /尾部证据$/u);
  assert.equal(facts.records.method.userReply, "同意");
  assert.equal(facts.records.results.length, 1);
  assert.equal(facts.records.results[0].actual, "准确率0.8");
  assert.equal(facts.records.results[0].current, true);
  fs.utimesSync(path.join(root, ".dove/research/rounds/001-brief.md"), new Date(), new Date());
  assert.equal(frameworkPlainFacts(root, { ...options, now: NOW + 86400000 }).key, facts.key);
});

test("framework facts distinguish the active stage from sibling results without choosing a verdict by name", (t) => {
  const { root, put, options } = fixture(t);
  put(".dove/research/IDENTITY.md", "Current round: rounds/075-stage4b-pilot-brief.md\nRound status: ongoing\n");
  put(".dove/research/rounds/075-stage4b-pilot-brief.md", "一句话：另一种环境。\n");
  put(".dove/research/rounds/075-result.md", "判定：兑现\n结果证据：内部检查\n实测：程序可启动\n");
  put(".dove/research/rounds/075-stage4a-test-result.md", "判定：未兑现\n结果证据：真实评测\n实测：误差 15%\n实测时间：2026-12-09\n产物：day1.json\n");
  const { records } = frameworkPlainFacts(root, options);
  assert.equal(records.current.file, "rounds/075-stage4b-pilot-brief.md");
  assert.deepEqual(records.results.map(({ file, current, verdict, evidence, actual, measuredAt, artifact }) => [file, current, verdict, evidence, actual, measuredAt, artifact]), [
    ["rounds/075-result.md", false, "兑现", "内部检查", "程序可启动", null, null],
    ["rounds/075-stage4a-test-result.md", false, "未兑现", "真实评测", "误差 15%", "2026-12-09", "day1.json"]
  ]);
});

test("only relevant fields enter the model input and cache key, not large research histories", async (t) => {
  const { root, put, options } = fixture(t);
  put(".dove/research/MENTOR_NOTES.md", "导师历史。".repeat(24000));
  put(".dove/research/PRACTICE.md", "纠正历史。".repeat(3000));
  put(".dove/research/EVAL.md", `主指标：准确率；当前最好：0.8\n${"历史评测。".repeat(20000)}`);
  fs.appendFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Research state: ${"长篇研究状态。".repeat(10000)}\n`);
  fs.appendFileSync(path.join(root, ".dove/research/rounds/001-brief.md"), `\n## 过程记录\n${"无关过程。".repeat(10000)}\n`);
  fs.appendFileSync(path.join(root, ".dove/research/rounds/001-result.md"), `\n${"历史明细。".repeat(10000)}\n`);
  const facts = frameworkPlainFacts(root, options);
  assert.equal(facts.records.method.problem, "现在的问题");
  assert.equal(facts.records.method.change, "改完整计算");
  assert.equal(facts.records.mainMetric, "准确率；当前最好：0.8");
  const material = JSON.stringify(frameworkPlainMaterial(root, options));
  assert.ok(material.length < 30000, `material has ${material.length} characters`);
  assert.doesNotMatch(material, /导师历史|纠正历史|历史评测|长篇研究状态|无关过程|历史明细|这个前提不成立/u);
  for (const relative of ["MENTOR_NOTES.md", "PRACTICE.md", "EVAL.md", "IDENTITY.md", "rounds/001-brief.md", "rounds/001-result.md"]) {
    fs.appendFileSync(path.join(root, ".dove/research", relative), "\n无关的新记录\n");
    assert.equal(frameworkPlainFacts(root, options).key, facts.key, relative);
  }
  const changes = [
    ["FRAMEWORK.md", "旧结果", "更新的框架"],
    ["IDENTITY.md", "Mainline: 真实主线", "Mainline: 更新主线"],
    ["IDENTITY.md", "Core capability: 从输入得到完整输出", "Core capability: 完整处理新任务"],
    ["rounds/001-brief.md", "对准：完整输出", "对准：新的输出"],
    ["rounds/001-brief.md", "一句话：一次真实评测", "一句话：新评测"],
    ["rounds/001-brief.md", "现在的问题", "新的问题"],
    ["rounds/001-brief.md", "改完整计算", "改新的计算"],
    ["rounds/001-brief.md", "\n同意\n", "\n先讨论\n"],
    ["rounds/001-result.md", "判定：兑现", "判定：未兑现"],
    ["rounds/001-result.md", "结果证据：真实评测", "结果证据：内部检查"],
    ["rounds/001-result.md", "实测：准确率0.8", "实测：准确率0.81"],
    ["EVAL.md", "当前最好：0.8", "当前最好：0.81"]
  ];
  for (const [relative, from, to] of changes) {
    const before = frameworkPlainFacts(root, options).key;
    const file = path.join(root, ".dove/research", relative);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(from, to));
    assert.notEqual(frameworkPlainFacts(root, options).key, before, `${relative}: ${from}`);
  }
});

test("framework fingerprints shared synthesis content, not its publication date or age", (t) => {
  const { root, options } = fixture(t);
  const before = frameworkPlainFacts(root, options);
  const at = new Date(NOW).toISOString();
  const synthesis = "据此推断，联合输出可能依赖可辨认的结构约束；这仍需用真实评测核实。";
  const { recordsKey } = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const cache = { schema: 2, promptVersion: 4, at, checkedAt: at, recordsKey, synthesis, answer: null, complete: true };
  writeDerivedCache(root, "project-history", cache, options);
  const facts = frameworkPlainFacts(root, options);
  assert.deepEqual(facts.researchSynthesis, readResearchSynthesis(root, options));
  assert.notEqual(facts.key, before.key);
  assert.equal(facts.records.results.length, 1);
  assert.equal(facts.records.results[0].actual, "准确率0.8");
  assert.equal(facts.records.results[0].current, true);
  const material = frameworkPlainMaterial(root, options);
  assert.match(material.format, /不是实测或用户决定/u);
  assert.ok(JSON.stringify(material.facts).includes(synthesis));
  publish(root, projection(), options);
  assert.equal(readFrameworkPlain(root, { ...options, now: NOW + 90 * 86400000 }).sourceChanged, false);
  const publication = readResearchPublication(root, options);
  const later = new Date(NOW + 86400000).toISOString();
  writeDerivedCache(root, "project-history", { ...publication, at: later, views: { current: null, framework: { ...publication.views.framework, at: later } } }, options);
  assert.equal(frameworkPlainFacts(root, options).key, facts.key);
  assert.equal(readFrameworkPlain(root, options).sourceChanged, false);
  writeDerivedCache(root, "project-history", { ...publication, sourceChanged: true }, options);
  assert.notEqual(frameworkPlainFacts(root, options).key, facts.key);
  assert.equal(readFrameworkPlain(root, options).sourceChanged, true);
  writeDerivedCache(root, "project-history", { ...cache, synthesis: "新材料说明另一个可能的约束关系。" }, options);
  assert.equal(readFrameworkPlain(root, options), null, "a later core with no view cannot borrow the previous framework");
  assert.throws(() => prepareFrameworkPlain(root, projection(), { ...options, expectedKey: facts.key }), /材料已变化/u);
});

test("a synthesis and framework published together stay fresh, but later real changes do not", (t) => {
  const { root, options } = fixture(t);
  const old = publish(root, projection(), options);
  const previous = readResearchPublication(root, options);
  const material = frameworkPlainMaterial(root, options);
  const synthesis = "新的综合说明为什么要共同决定输出，但尚无额外实测。";
  const prepared = prepareFrameworkPlain(root, projection(), { ...options, expectedKey: material.key, synthesis });
  assert.notEqual(prepared.key, material.key);
  assert.deepEqual(readResearchPublication(root, options), previous, "preparing a view does not perform a separate write");
  assert.equal(readFrameworkPlain(root, options).at, old.at);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const publication = prepareProjectHistory(root, { synthesis, history: null, experiences: [] }, inventory, options);
  publication.views.framework = prepared;
  writeDerivedCache(root, "project-history", publication, options);
  assert.equal(readFrameworkPlain(root, options).sourceChanged, false);
  assert.equal(frameworkPlainFacts(root, options).key, prepared.key);
  fs.appendFileSync(path.join(root, ".dove/research/FRAMEWORK.md"), "新的组成");
  assert.equal(readFrameworkPlain(root, options).sourceChanged, true);
  assert.throws(() => prepareFrameworkPlain(root, projection(), { ...options, expectedKey: prepared.key, synthesis }), /材料已变化/u);
});

test("native framework material and projection preserve precision, scientific names and structural paths", (t) => {
  const { root, put, options } = fixture(t);
  put(".dove/research/FRAMEWORK.md", "# 框架\nResNet-50 在 ImageNet 上实测分类误差 0.1432786。\n");
  const answer = projection();
  answer.systems[0].tree[2].children[0].label = "ResNet-50";
  answer.works[0].how = "在 ImageNet 上训练 ResNet-50";
  assert.match(frameworkPlainMaterial(root, options).facts.framework.text, /ResNet-50 在 ImageNet 上实测分类误差 0\.1432786/u);
  publish(root, answer, options);
  const visible = readFrameworkPlain(root, options);
  assert.equal(visible.systems[0].tree[2].children[0].label, "ResNet-50");
  assert.equal(visible.works[0].how, answer.works[0].how);
  assert.deepEqual(visible.works[0].paths, [["模型", "RAW_ALIGN"], ["输出"]]);
});

test("a retired independent framework cache is neither read nor converted or deleted", (t) => {
  const { root, put, options } = fixture(t);
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("cached views do not request a model"));
  const old = { schema: 3, key: frameworkPlainFacts(root, options).key, at: new Date(NOW).toISOString(), plain: projection() };
  const file = put(FRAMEWORK_PLAIN_PATH, JSON.stringify(old));
  const fsOps = { ...fs, readFileSync(target, ...args) { assert.notEqual(target, file, "the retired file is not opened"); return fs.readFileSync(target, ...args); } };
  for (let index = 0; index < 4; index += 1) {
    assert.equal(readFrameworkPlain(root, { ...options, fsOps }), null);
    assert.equal(frameworkPlainMaterial(root, { ...options, fsOps }).previous, null);
  }
  publish(root, projection(), { ...options, fsOps });
  assert.equal(readFrameworkPlain(root, options).positioning, old.plain.positioning);
  const publication = readResearchPublication(root, options);
  delete publication.views;
  writeDerivedCache(root, "project-history", publication, options);
  assert.equal(readFrameworkPlain(root, { ...options, fsOps }), null, "a legacy core never borrows the independent cache");
  assert.equal(readResearchSynthesis(root, options).at, old.at);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), old);
  assert.equal(requests.mock.callCount(), 0);
});

test("atomic publication failures retain the last dated explanation and clean temporary files", (t) => {
  const { root, put, options } = fixture(t);
  publish(root, projection(), options);
  const before = readFrameworkPlain(root, options);
  const fsOps = { ...fs, renameSync() { throw new Error("fixture write failure"); } };
  assert.throws(() => publish(root, { ...projection(), positioning: "新的解释" }, { ...options, now: NOW + 1000, fsOps }), /fixture write failure/u);
  assert.deepEqual(readFrameworkPlain(root, options), before);
  assert.equal(fs.existsSync(path.join(root, FRAMEWORK_PLAIN_PATH)), false);
  assert.ok(fs.readdirSync(path.dirname(derivedCacheFile(root, "project-history", options.env))).every((name) => !name.endsWith(".tmp")));
  put(".dove/research/rounds/001-result.md", "判定：兑现\n结果证据：真实评测\n实测：准确率0.9\n");
  assert.deepEqual(readFrameworkPlain(root, options), { ...before, sourceChanged: true });
  put(".dove/research/IDENTITY.md", "Mainline: 新主线\nCore capability: 新能力\n");
  assert.equal(readFrameworkPlain(root, options).sourceChanged, true);
});

test("pinned framework views and facts never read another publication, including explicit null", (t) => {
  const { root, options, value } = selectionFixture(t, { framework: false });
  publish(root, value, options);
  const publication = readResearchPublication(root, options);
  const before = readFrameworkPlain(root, options);
  const material = frameworkPlainMaterial(root, options);
  writeDerivedCache(root, "project-history", { ...publication, synthesis: "另一次已发布的认识。", views: { current: null, framework: null } }, options);
  const file = derivedCacheFile(root, "project-history", options.env);
  const fsOps = { ...fs, readFileSync(target, ...args) { assert.notEqual(target, file, "a pinned framework cannot read another batch"); return fs.readFileSync(target, ...args); } };
  const snapshot = { ...options, fsOps, publication };
  assert.deepEqual(readFrameworkPlain(root, snapshot), before);
  assert.deepEqual(frameworkPlainMaterial(root, snapshot), material);
  assert.equal(frameworkPlainFacts(root, snapshot).researchSynthesis.text, publication.synthesis);
  for (const absent of [null, undefined, {}, { ...publication, schema: 1 }]) {
    const missing = { ...options, fsOps, publication: absent };
    assert.equal(readFrameworkPlain(root, missing), null);
    assert.equal(frameworkPlainMaterial(root, missing).previous, null);
    assert.equal(frameworkPlainFacts(root, missing).researchSynthesis, null);
  }
  for (const framework of [null, {}, { ...publication.views.framework, plain: {} }, { ...publication.views.framework, at: new Date(0).toISOString() }]) {
    assert.equal(readFrameworkPlain(root, { ...snapshot, publication: { ...publication, views: { framework } } }), null);
  }
});
