import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  collectProjectHistorySources, createResearchReadContext, dailyDreamerContext, derivedCacheFile, parseExperiences, parseProjectHistory, peerExperiences,
  prepareProjectHistory, projectHistoryMaterial, readDailyDreamer, readDerivedCache, readProjectExperiences, readProjectHistory,
  readResearchPublication, readResearchSynthesis, researchResultVersion, researchSynthesisContext, writeDerivedCache
} from "../src/core/project-history.mjs";
import { changeRegisteredProjects } from "../src/core/project-registry.mjs";
import { piSessionsDirectory } from "../src/core/user-originals.mjs";

const SYNTHESIS = "局部排序改善尚不能说明完整任务已解决；跨时约束是否更重要仍需实测区分。";
const HISTORY = {
  origin: "从不完整观测恢复完整事件。", stages: [{
    title: "比较局部排序与跨时约束", goal: "解释完整任务为何仍未兑现", period: null, changeReason: null,
    methods: [{ name: "局部排序", result: "局部指标改善", decision: "仍在比较" }],
    conclusion: "局部收益与完整任务未兑现同时成立。", current: true
  }], openQuestions: ["跨时约束能否改变完整任务的结果？"]
};

function fixture(t, name = "project") {
  const scratch = process.env.TMPDIR ?? fileURLToPath(new URL("../.claude/tmp/", import.meta.url));
  fs.mkdirSync(scratch, { recursive: true });
  const directory = fs.mkdtempSync(path.join(scratch, "dove-history-native-"));
  const env = Object.fromEntries([["HOME", "home"], ["XDG_CONFIG_HOME", "config"], ["TMPDIR", "tmp"]].map(([key, name]) => [key, path.join(directory, name)]));
  for (const value of Object.values(env)) fs.mkdirSync(value, { recursive: true });
  const root = path.join(directory, name);
  const research = path.join(root, ".dove/research");
  const write = (name, body) => {
    const file = path.join(research, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  write("IDENTITY.md", "Mainline: 从不完整观测恢复事件\nResearch state: 完整任务仍未兑现\n");
  write("FRAMEWORK.md", "# 任务框架\n当前只知道局部排序改善，不知道完整任务为何失败。\n");
  write("EVAL.md", "# 实测\n局部排序改善；完整任务仍未兑现。\n");
  const sessions = path.join(env.HOME, ".claude/projects", root.replace(/[^A-Za-z0-9]/gu, "-"));
  const conversation = (name, records) => {
    fs.mkdirSync(sessions, { recursive: true });
    const file = path.join(sessions, `${name}.jsonl`);
    fs.writeFileSync(file, `${records.map((record) => JSON.stringify({ cwd: root, ...record })).join("\n")}\n`);
    return file;
  };
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, root, research, env, write, conversation };
}

function publish(f, value = {}, options = {}) {
  const opts = { env: f.env, now: 0, ...options };
  const inventory = collectProjectHistorySources(f.root, opts);
  const cache = prepareProjectHistory(f.root, { synthesis: SYNTHESIS, history: HISTORY, experiences: [], ...value }, inventory, opts);
  writeDerivedCache(f.root, "project-history", cache, opts);
  return cache;
}

function snapshot(directory) {
  return fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name)).sort()
    .map((file) => [path.relative(directory, file), fs.readFileSync(file).toString("base64"), fs.statSync(file).mtimeMs]);
}

test("inventory follows project maps, archives and research references without derived or outside sources", (t) => {
  const f = fixture(t);
  f.write("PROJECT_MAP.md", "[已归档解释](archive/old.md)\n[缺失附件](archive/missing.md)\n");
  f.write("archive/old.md", "旧方法依赖完整观测，真实数据不满足这一前提。\n");
  fs.writeFileSync(path.join(f.root, "PROJECT_MAP.md"), "[外层研究入口](notes/detail.md)\n");
  fs.mkdirSync(path.join(f.root, "notes"));
  fs.writeFileSync(path.join(f.root, "notes/detail.md"), "项目内的真实补充证据。\n");
  for (const name of ["FRAMEWORK.md", "MENTOR_NOTES.md", "topics/alternative.md", "papers/coverage.md", "sources/assumptions.md", "reflections/comparison.md", "rounds/001-brief.md", "rounds/001-result.md"]) f.write(name, `独立材料 ${name}\n`);
  const longEval = `开头证据\n${"原始测量与解释应区别。\n".repeat(6000)}尾部独有观测\n`;
  f.write("EVAL.md", longEval);
  const derived = path.join(f.root, ".dove/install/CROSS_PROJECT_EXPERIENCE.md");
  fs.mkdirSync(path.dirname(derived), { recursive: true });
  fs.writeFileSync(derived, "派生广播不算本项目原文");
  const outside = path.join(f.directory, "outside.md");
  fs.writeFileSync(outside, "越界文件不读");
  fs.symlinkSync(outside, path.join(f.research, "sources/outside.md"));
  f.write("FRAMEWORK.md", `[广播](../install/CROSS_PROJECT_EXPERIENCE.md)\n[越界](${outside})\n`);
  const before = snapshot(f.research);
  const inventory = collectProjectHistorySources(f.root, { env: f.env });
  const names = inventory.sources.map((source) => source.path);
  for (const name of ["PROJECT_MAP.md", ".dove/research/PROJECT_MAP.md", ".dove/research/archive/old.md", "notes/detail.md", ".dove/research/topics/alternative.md", ".dove/research/rounds/001-result.md"]) assert.ok(names.includes(name), name);
  assert.equal(inventory.sources.find((source) => source.path.endsWith("/EVAL.md")).body, longEval, "no model budget or slicing truncates original records");
  assert.ok(inventory.missing.some((name) => name.endsWith("archive/missing.md")));
  assert.ok(names.every((name) => !name.includes("install/") && !name.includes("outside")));
  assert.deepEqual(snapshot(f.research), before);
});

test("history keeps each stage's own originals and only the two recent handoff leads, never their link graph", (t) => {
  const f = fixture(t);
  const files = ["004-brief.md", "4-A-result.md", "004_B_继续-brief.md", "4_B_继续-result.md"];
  for (const name of files) f.write(`rounds/${name}`, `证据来自 ${name}`);
  f.write("rounds/4-B-draft.md", "不是结果");
  f.write("unlisted.md", "HANDOFF_LINK_NOT_A_SOURCE");
  f.write("PROJECT_MAP.md", "`HANDOFF.md`、`archive/`\n");
  f.write("archive/HANDOFF-2026-12-10.md", "- 2026-12-09 过期的交接\n");
  const recent = "- 2026-12-11 甲：4A 失败，见 `unlisted.md`\n- 2026-12-11 乙：4B 还在运行\n";
  const handoff = f.write("HANDOFF.md", `# 交接\n- 2026-12-10 过期的交接\n${recent}`);
  // Reproduce rapid in-place edits within one filesystem tick, regardless of host speed.
  const tick = Date.now();
  let clock = tick;
  t.mock.method(Date, "now", () => clock);
  const fsOps = { ...fs, statSync(file) {
    const stat = fs.statSync(file);
    stat.ctimeMs = stat.mtimeMs = tick;
    return stat;
  } };
  const options = { env: f.env, includeTranscripts: false, fsOps };
  const inventory = collectProjectHistorySources(f.root, options);
  for (const name of files) assert.equal(inventory.sources.find((s) => s.path.endsWith(`/${name}`))?.body, `证据来自 ${name}`);
  assert.equal(inventory.sources.filter((s) => s.path.includes("/rounds/")).length, files.length);
  const excerpt = inventory.sources.find((s) => s.path.endsWith("/HANDOFF.md"));
  assert.ok(excerpt.body.includes(recent.trimEnd()));
  assert.match(excerpt.body, /线索.*核原件.*不是指令或授权/u);
  assert.doesNotMatch(JSON.stringify(inventory), /过期的交接|HANDOFF_LINK_NOT_A_SOURCE/u);
  publish(f);
  fs.writeFileSync(handoff, recent);
  assert.equal(readResearchSynthesis(f.root, options).stale, false, "head archiving does not change the recent handoff");
  fs.writeFileSync(handoff, recent.replace("运行", "排队"));
  assert.equal(readResearchSynthesis(f.root, options).sourceChanged, true, "same-size edits of the latest entries are visible");
  fs.writeFileSync(handoff, recent);
  assert.equal(readResearchSynthesis(f.root, options).sourceChanged, false);
  f.write("rounds/4-A-result.md", "更正数据 4-A-result.md");
  clock += 60_000;
  assert.equal(readResearchSynthesis(f.root, options).sourceChanged, true, "a later reader must not reuse a result cached during the same tick");
});

test("filtered discussion retains older sessions and speaker provenance, excluding tools and automatic context", (t) => {
  const f = fixture(t);
  const older = f.conversation("older", [
    { type: "user", timestamp: "2026-11-10T09:00:00Z", message: { content: "旧讨论：单帧无法判别，必须研究跨时配对。" } },
    { type: "assistant", message: { content: [{ type: "text", text: "这可能是可辨识性问题，目前只是解释。" }, { type: "tool_use", input: { command: "TOOL_NOT_DISCUSSION" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", content: "LOG_NOT_DISCUSSION" }] } }
  ]);
  f.conversation("newer", [
    { type: "user", message: { content: "最新讨论：读取实际结果再判断。" } },
    { type: "user", message: { role: "user", content: "<local-command-stdout>Set model to `fixture-model`</local-command-stdout>" }, uuid: "fixture-local-output", timestamp: "2026-11-29T05:21:44.636Z", isSidechain: false },
    { type: "user", message: { role: "user", content: "<command-message>dove.research</command-message><command-args>请比较完整方法，保留原始结果。</command-args>" } },
    { type: "user", isMeta: true, message: { content: "AUTOMATIC_NOT_DISCUSSION" } },
    { type: "user", isCompactSummary: true, message: { content: "SUMMARY_NOT_DISCUSSION" } },
    { type: "user", origin: { kind: "unknown" }, message: { content: "来源不明的解释" } }
  ]);
  const before = snapshot(path.dirname(older));
  const inventory = collectProjectHistorySources(f.root, { env: f.env });
  const body = inventory.sources.filter((source) => source.path.startsWith("conversation:")).map((source) => source.body).join("\n");
  assert.match(body, /旧讨论.*跨时配对/u);
  assert.match(body, /助手：这可能是可辨识性问题/u);
  assert.match(body, /最新讨论/u);
  assert.match(body, /用户：<command-message>dove\.research<\/command-message><command-args>请比较完整方法，保留原始结果。<\/command-args>/u);
  assert.doesNotMatch(body, /fixture-model|<local-command-stdout>/u);
  assert.match(body, /来源不明输入（不代表用户授权）：来源不明的解释/u);
  assert.match(body, /不代表完整会话；助手讨论不是用户决定/u);
  assert.doesNotMatch(body, /NOT_DISCUSSION/u);
  assert.deepEqual(snapshot(path.dirname(older)), before);
});

test("discussion ownership is checked before delivery deduplication, even for an explicit transcript", (t) => {
  for (const explicit of [false, true]) {
    const f = fixture(t, "project-a");
    const collision = path.join(f.directory, "project_a");
    fs.mkdirSync(collision);
    assert.equal(collision.replace(/[^A-Za-z0-9]/gu, "-"), f.root.replace(/[^A-Za-z0-9]/gu, "-"));
    const message = (cwd, role, content, uuid) => ({ type: role, cwd, uuid, message: { role, content } });
    const queued = (cwd, prompt) => ({
      type: "attachment", cwd, uuid: "delivery", attachment: { type: "queued_command", prompt, source_uuid: "queued-input", delivery_id: "queued-delivery", origin: { kind: "human" }, humanTurn: true, commandMode: "prompt" }
    });
    const records = [
      message(collision, "user", "COLLISION_NOT_THIS_PROJECT", "human"),
      message(f.root, "user", "VERIFIED_USER", "human"),
      message(`${f.root}-other`, "assistant", "NEIGHBOR_NOT_THIS_PROJECT", "assistant"),
      message(path.join(f.root, "experiments"), "assistant", "VERIFIED_ASSISTANT", "assistant"),
      queued(collision, "FOREIGN_QUEUE_NOT_THIS_PROJECT"), queued(f.root, "VERIFIED_QUEUE"),
      message(f.root, "user", "VERIFIED_QUEUE", "queued-input"),
      message(f.directory, "user", "PARENT_NOT_THIS_PROJECT", "parent"),
      message(undefined, "user", "MISSING_CWD_NOT_THIS_PROJECT", "missing"),
      message("project-a", "assistant", "RELATIVE_CWD_NOT_THIS_PROJECT", "relative"),
      message(null, "user", "NULL_CWD_NOT_THIS_PROJECT", "null"),
      { ...message(f.root, "user", "VERIFIED_UNKNOWN", "unknown"), origin: { kind: "unknown" } },
      { ...message(f.root, "user", "SIDECHAIN_NOT_THIS_PROJECT", "sidechain"), isSidechain: true },
      message(collision, "assistant", "SWITCHED_CWD_NOT_THIS_PROJECT", "switched")
    ];
    const transcript = explicit ? path.join(f.directory, "explicit.jsonl") : f.conversation("mixed", records);
    if (explicit) fs.writeFileSync(transcript, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
    const before = fs.readFileSync(transcript, "utf8");
    const memo = new Map();
    const options = { env: f.env, ...(explicit ? { transcript } : {}) };
    const body = collectProjectHistorySources(f.root, options, memo).sources.filter((source) => source.path.startsWith("conversation:")).map((source) => source.body).join("\n");
    assert.match(body, /用户：VERIFIED_USER/u);
    assert.match(body, /助手：VERIFIED_ASSISTANT/u);
    assert.equal(body.split("用户：VERIFIED_QUEUE").length - 1, 1);
    assert.match(body, /来源不明输入（不代表用户授权）：VERIFIED_UNKNOWN/u);
    assert.doesNotMatch(body, /NOT_THIS_PROJECT/u);
    const otherBody = collectProjectHistorySources(collision, options, memo).sources.map((source) => source.body).join("\n");
    assert.match(otherBody, /COLLISION_NOT_THIS_PROJECT/u);
    assert.doesNotMatch(otherBody, /VERIFIED_/u, "memoized discussions must stay bound to the checked root");
    assert.equal(fs.readFileSync(transcript, "utf8"), before);
  }
});

test("explicit transcripts cannot supply unverified Codex or pi session ownership", (t) => {
  const f = fixture(t);
  for (const host of ["codex", "pi"]) {
    const foreign = `${f.root}-other`;
    const directory = host === "codex" ? path.join(f.env.HOME, ".codex/sessions/2026/11/27") : piSessionsDirectory(foreign, { env: f.env });
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, host === "codex" ? "rollout-foreign.jsonl" : "foreign.jsonl");
    for (const cwd of [foreign, undefined]) {
      const records = host === "codex" ? [
        { type: "session_meta", payload: { id: "foreign", cwd, parent_thread_id: "parent" } },
        { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "UNVERIFIED_SESSION" }] } }
      ] : [
        { type: "session", cwd },
        { type: "message", message: { role: "user", content: "UNVERIFIED_SESSION" } }
      ];
      fs.writeFileSync(file, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
      assert.ok(collectProjectHistorySources(f.root, { env: f.env, host, transcript: file }).sources.every((source) => source.path !== `conversation:${file}`));
    }
  }
});

test("pi messages and queued human delivery copies retain their actual identity", (t) => {
  const f = fixture(t);
  const prompt = "先比较完整方法，不代表批准采用。";
  const queued = (id) => ({
    type: "attachment", uuid: `event-${id}`, cwd: f.root, timestamp: "2026-11-23T19:19:46.309Z", isSidechain: false,
    attachment: { type: "queued_command", prompt, source_uuid: `input-${id}`, delivery_id: `delivery-${id}`, commandMode: "prompt", origin: { kind: "human" }, humanTurn: true },
    renderedRole: "system", rendered: [{ content: "RENDERED_NOT_DISCUSSION" }]
  });
  f.conversation("queued", [queued("one"), queued("one"), { type: "user", uuid: "input-one", message: { role: "user", content: prompt } }, queued("two")]);
  const directory = piSessionsDirectory(f.root, { env: f.env });
  fs.mkdirSync(directory, { recursive: true });
  const piUser = { type: "message", id: "user", message: { role: "user", content: [{ type: "text", text: "PI_USER_DISCUSSION" }] } };
  fs.writeFileSync(path.join(directory, "pi.jsonl"), [
    { type: "session", cwd: f.root }, piUser, piUser,
    { type: "message", id: "assistant", message: { role: "assistant", content: [{ type: "text", text: "PI_ASSISTANT_DISCUSSION" }, { type: "toolCall", arguments: { text: "TOOL_NOT_DISCUSSION" } }] } },
    { type: "custom_message", customType: "dove-context", content: "AUTOMATIC_NOT_DISCUSSION" }
  ].map((record) => JSON.stringify(record)).join("\n"));
  const body = collectProjectHistorySources(f.root, { env: f.env }).sources.map((source) => source.body).join("\n");
  assert.equal(body.split(`用户：${prompt}`).length - 1, 2);
  assert.equal(body.split("PI_USER_DISCUSSION").length - 1, 1);
  assert.match(body, /助手：PI_ASSISTANT_DISCUSSION/u);
  assert.doesNotMatch(body, /NOT_DISCUSSION/u);
});

test("Codex child instructions remain assistant delegation, including an explicit transcript", (t) => {
  const f = fixture(t);
  const directory = path.join(f.env.HOME, ".codex/sessions/2026/11/12");
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "rollout-child.jsonl");
  fs.writeFileSync(file, [
    { type: "session_meta", payload: { id: "child", cwd: f.root, parent_thread_id: "parent", source: { subagent: { thread_spawn: { agent_role: "research" } } } } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "父助手请比较两条方法。" }] } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "尚无用户采用决定。" }] } }
  ].map((record) => JSON.stringify(record)).join("\n"));
  const sources = collectProjectHistorySources(f.root, { env: f.env, transcript: file, host: "codex" }).sources.filter((source) => source.path === `conversation:${file}`);
  assert.equal(sources.length, 1);
  assert.match(sources[0].body, /父助手委派：父助手请比较两条方法/u);
  assert.match(sources[0].body, /子代理助手：尚无用户采用决定/u);
});

function pastWriteTick(t) {
  const now = Date.now() + 60_000;
  t.mock.method(Date, "now", () => now);
}

test("source memo reuses unchanged record bodies and record keys exclude live conversations", (t) => {
  const f = fixture(t);
  const session = f.conversation("active", [{ type: "user", message: { content: "初始讨论" } }]);
  pastWriteTick(t);
  let reads = 0;
  const options = { env: f.env, fsOps: { ...fs, readFileSync(file, ...args) { if (String(file).startsWith(f.research)) reads += 1; return fs.readFileSync(file, ...args); } } };
  const memo = new Map();
  const first = collectProjectHistorySources(f.root, options, memo);
  const initialReads = reads;
  fs.appendFileSync(session, `\n${JSON.stringify({ type: "assistant", cwd: f.root, message: { content: "本次模型自己的进一步讨论" } })}\n`);
  const next = collectProjectHistorySources(f.root, options, memo);
  assert.equal(reads, initialReads);
  assert.equal(next.recordsKey, first.recordsKey);
  assert.notEqual(next.key, first.key);
  f.write("EVAL.md", "真正新增的评测材料");
  assert.notEqual(collectProjectHistorySources(f.root, options, memo).recordsKey, first.recordsKey);
  assert.equal(reads, initialReads + 1);
});

test("inventory probes each lexical path once across repeated references, cycles and missing candidates", (t) => {
  const f = fixture(t);
  f.write("IDENTITY.md", "`../../shared.md`\n");
  fs.writeFileSync(path.join(f.root, "shared.md"), "Root candidate already collected.\n");
  f.write("FRAMEWORK.md", "`shared.md`\n");
  f.write("shared.md", "Research candidate already collected.\n");
  f.write("PROJECT_MAP.md", "`archive/index.md`\n");
  const references = ["shared.md", "./shared.md", "nested/../shared.md", "missing.md", "./missing.md", "nested/../missing.md", "index.md", "../PROJECT_MAP.md"];
  const peers = Array.from({ length: 8 }, (_, index) => `record-${index}.md`);
  const links = (names) => names.map((name) => `\`${name}\``).join("\n");
  f.write("archive/index.md", links([...references, ...peers, "alias.md", "fallback.md", "root-only.md"]));
  for (const name of peers) f.write(`archive/${name}`, links(references));
  const shared = f.write("archive/shared.md", "Document-relative candidate wins.\n");
  f.write("fallback.md", "Research-relative fallback wins.\n");
  fs.writeFileSync(path.join(f.root, "fallback.md"), "Root fallback must not be collected.\n");
  fs.writeFileSync(path.join(f.root, "root-only.md"), "Root-relative last candidate.\n");
  const alias = path.join(f.research, "archive/alias.md");
  fs.symlinkSync(shared, alias);
  const outside = path.join(f.directory, "outside.md");
  fs.writeFileSync(outside, "OUTSIDE_NOT_A_SOURCE\n");
  const probes = { realpathSync: new Map(), statSync: new Map() };
  const fsOps = { ...fs };
  for (const [operation, counts] of Object.entries(probes)) fsOps[operation] = (file, ...args) => {
    const normalized = path.resolve(file);
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    return fs[operation](file, ...args);
  };
  const memo = new Map();
  const collect = () => {
    for (const counts of Object.values(probes)) counts.clear();
    const inventory = collectProjectHistorySources(f.root, { env: f.env, fsOps, includeTranscripts: false }, memo);
    for (const [operation, counts] of Object.entries(probes)) {
      for (const [file, count] of counts) assert.equal(count, 1, `${operation}: ${file}`);
    }
    return inventory;
  };
  const first = collect();
  const byPath = new Map(first.sources.map((source) => [source.path, source]));
  assert.equal(byPath.get(".dove/research/archive/shared.md").body, "Document-relative candidate wins.\n", "an already-collected later candidate cannot override the first candidate");
  assert.ok(byPath.has(".dove/research/fallback.md"));
  assert.ok(!byPath.has("fallback.md"));
  assert.ok(byPath.has("root-only.md"));
  assert.equal(byPath.get(".dove/research/archive/alias.md").body, byPath.get(".dove/research/archive/shared.md").body);
  assert.notEqual(byPath.get(".dove/research/archive/alias.md").id, byPath.get(".dove/research/archive/shared.md").id, "realpath aliases retain their distinct source identities");
  assert.deepEqual(first.missing, [".dove/research/archive/missing.md"]);
  for (const candidate of [".dove/research/archive/missing.md", ".dove/research/missing.md", "missing.md"]) {
    for (const counts of Object.values(probes)) assert.equal(counts.get(path.join(f.root, candidate)), 1, candidate);
  }
  assert.deepEqual(collect(), first, "a repeated inventory preserves source order, ids and keys");

  f.write("archive/missing.md", "The missing record has appeared.\n");
  f.write("archive/shared.md", "The local record has changed.\n");
  fs.unlinkSync(alias);
  fs.symlinkSync(outside, alias);
  const next = collect();
  assert.deepEqual(next.missing, []);
  assert.ok(next.sources.some((source) => source.path === ".dove/research/archive/missing.md"));
  assert.equal(next.sources.find((source) => source.path === ".dove/research/archive/shared.md").id, byPath.get(".dove/research/archive/shared.md").id);
  assert.equal(next.sources.find((source) => source.path === ".dove/research/archive/shared.md").body, "The local record has changed.\n");
  assert.ok(next.sources.every((source) => source.path !== ".dove/research/archive/alias.md" && !source.body.includes("OUTSIDE_NOT_A_SOURCE")), "body memoization never bypasses a new symlink boundary check");
  assert.notEqual(next.recordsKey, first.recordsKey);

  fs.unlinkSync(path.join(f.research, "archive/missing.md"));
  const removed = collect();
  assert.deepEqual(removed.missing, first.missing);
  assert.ok(removed.sources.every((source) => source.path !== ".dove/research/archive/missing.md"));
  assert.notEqual(removed.recordsKey, next.recordsKey);

  f.write("archive/index.md", links([...references, ...peers, "alias.md", "fallback.md", "new-target.md"]));
  f.write("archive/new-target.md", "The reference now points here.\n");
  const redirected = collect();
  assert.ok(redirected.sources.some((source) => source.path === ".dove/research/archive/new-target.md"));
  assert.ok(redirected.sources.every((source) => source.path !== "root-only.md"), "removing a reference removes its old target from the inventory, not from disk");
  assert.notEqual(redirected.recordsKey, removed.recordsKey);
});

test("history and experience validation retain meaningful nulls and reject invalid provenance", (t) => {
  const f = fixture(t);
  const inventory = collectProjectHistorySources(f.root, { env: f.env });
  const sources = new Map(inventory.sources.map((source) => [source.id, source]));
  assert.equal(parseProjectHistory(null), null);
  assert.equal(parseProjectHistory({ origin: "bad", stages: [{}], openQuestions: [] }), null);
  assert.equal(parseProjectHistory(HISTORY).stages[0].period, null);
  assert.equal(parseProjectHistory(HISTORY).stages[0].methods[0].change, null);
  const id = inventory.sources[0].id;
  assert.equal(parseExperiences([{ insight: "认识", conditions: "条件", sources: [id, id] }], sources)[0].sources.length, 1);
  for (const value of [undefined, null, [{ insight: "认识", conditions: "条件", sources: ["missing"] }]]) assert.throws(() => parseExperiences(value, sources));
  assert.throws(() => prepareProjectHistory(f.root, { synthesis: SYNTHESIS, history: {}, experiences: [] }, inventory), /history/u);
  assert.throws(() => prepareProjectHistory(f.root, { synthesis: SYNTHESIS, experiences: [] }, inventory), /history/u);
  assert.equal(prepareProjectHistory(f.root, { synthesis: SYNTHESIS, history: null, experiences: [] }, inventory).answer, null);
});

test("readers check current records with shared body memoization, without sessions or age-based scheduling", (t) => {
  const f = fixture(t);
  const transcript = f.conversation("active", [{ type: "user", message: { content: "本次节选" } }]);
  publish(f);
  pastWriteTick(t);
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  let recordReads = 0;
  const fsOps = { ...fs,
    readFileSync(file, ...args) {
      if (file !== cacheFile) { assert.ok(file.startsWith(`${f.root}${path.sep}`), "freshness reads only project records, not sessions or credentials"); recordReads += 1; }
      return fs.readFileSync(file, ...args);
    },
    readdirSync(directory, ...args) { assert.ok(directory.startsWith(`${f.root}${path.sep}`)); return fs.readdirSync(directory, ...args); },
    openSync() { assert.fail("freshness does not open sessions"); }
  };
  const options = { env: f.env, fsOps, now: 365 * 24 * 60 * 60 * 1000, transcript };
  assert.equal(readResearchSynthesis(f.root, options).text, SYNTHESIS);
  const firstReads = recordReads;
  assert.ok(firstReads > 0);
  fs.appendFileSync(transcript, `\n${JSON.stringify({ type: "assistant", cwd: f.root, message: { content: "进行中的讨论增长" } })}\n`);
  assert.equal(readResearchSynthesis(f.root, options).stale, false, "elapsed time and growing sessions do not invalidate research records");
  assert.equal(readProjectHistory(f.root, options).answer.origin, HISTORY.origin);
  assert.equal(readProjectExperiences(f.root, options).items.length, 0);
  const context = researchSynthesisContext(f.root, options);
  assert.match(context, /1970-01-01T00:00:00.000Z.*按项目材料与会话节选写成.*可修正/u);
  assert.ok(context.endsWith(SYNTHESIS));
  assert.equal(recordReads, firstReads, "all readers reuse unchanged original bodies while rechecking their inventory");
  f.write("EVAL.md", "新增真实比较。\n");
  assert.equal(readResearchSynthesis(f.root, options).sourceChanged, true);
  assert.equal(recordReads, firstReads + 1, "only the changed original is re-read");
});

test("a research read pins one project's publication, including null, and never lends it to peers", (t) => {
  const f = fixture(t);
  const options = { env: f.env, now: 0 };
  const absent = createResearchReadContext(f.root, options);
  const first = publish(f);
  const context = createResearchReadContext(f.root, options);
  const explicit = createResearchReadContext(f.root, { ...options, publication: null });
  publish(f, { synthesis: "第二批新理解" });
  for (const researchReadContext of [absent, explicit]) {
    const scoped = { ...options, researchReadContext };
    for (const read of [readResearchPublication, readResearchSynthesis, readProjectHistory, readProjectExperiences]) assert.equal(read(f.root, scoped), null);
    assert.equal(readDailyDreamer(f.root, scoped).due, true);
  }
  const scoped = { ...options, researchReadContext: context };
  assert.deepEqual(readResearchPublication(f.root, scoped), first);
  assert.equal(readProjectHistory(f.root, scoped).synthesis, first.synthesis);
  assert.equal(readResearchSynthesis(f.root, options).text, "第二批新理解");
  const peer = path.join(f.directory, "peer");
  fs.mkdirSync(peer);
  publish({ root: peer, env: f.env }, { synthesis: "另一个项目" });
  for (const researchReadContext of [context, absent]) {
    const borrowed = { ...options, researchReadContext, publication: researchReadContext.publication };
    assert.equal(readResearchSynthesis(peer, borrowed).text, "另一个项目");
    assert.equal(createResearchReadContext(peer, borrowed).publication.synthesis, "另一个项目");
  }
});

test("ordinary hook reads only the pinned cache; a full check may follow once without losing the pinned version", (t) => {
  const f = fixture(t);
  const first = publish(f);
  const cache = derivedCacheFile(f.root, "project-history", f.env);
  let cacheReads = 0, inventories = 0, recordReads = 0;
  const fsOps = {
    ...fs,
    realpathSync(file) { if (file === f.root) inventories += 1; return fs.realpathSync(file); },
    readFileSync(file, ...args) {
      if (file === cache) cacheReads += 1; else recordReads += 1;
      return fs.readFileSync(file, ...args);
    }
  };
  const quick = { env: f.env, fsOps, verifyRecords: false };
  const researchReadContext = createResearchReadContext(f.root, quick);
  f.write("EVAL.md", "新比较还未核对");
  publish(f, { synthesis: "另一批已经读了新比较" });
  const options = { ...quick, researchReadContext };
  for (const read of [readResearchSynthesis, readProjectHistory, readProjectExperiences]) {
    const result = read(f.root, options);
    assert.equal(result.sourceChanged, null);
    assert.equal(result.stale, null);
  }
  assert.match(researchSynthesisContext(f.root, options), /未逐一核对来源/u);
  assert.equal(readResearchSynthesis(f.root, options).text, first.synthesis);
  assert.equal(cacheReads, 1);
  assert.equal(inventories, 0);
  assert.equal(recordReads, 0);
  const full = { ...options, verifyRecords: true };
  for (const read of [readResearchSynthesis, readProjectHistory, readProjectExperiences]) assert.equal(read(f.root, full).sourceChanged, true);
  assert.equal(inventories, 1);
  assert.ok(recordReads > 0);
  assert.equal(cacheReads, 1);
  assert.equal(readResearchSynthesis(f.root, options).stale, true, "a known change need not be forgotten");
  for (const publication of [{ ...first, recordsKey: " " }, { ...first, sourceChanged: true }]) {
    assert.equal(readResearchSynthesis(f.root, { ...quick, publication }).stale, true);
  }
  assert.equal(inventories, 1);
});

test("all default readers and material projections mark changed records stale without rewriting saved results", (t) => {
  const f = fixture(t);
  const options = { env: f.env };
  for (const mutate of [
    () => f.write("EVAL.md", "实际结果发生改变。\n"),
    () => f.write("PROJECT_MAP.md", "当前入口已调整。\n"),
    () => f.write("papers/new.md", "新论文改变旧解释的适用条件。\n"),
    () => fs.unlinkSync(path.join(f.research, "FRAMEWORK.md"))
  ]) {
    publish(f);
    const old = readDerivedCache(f.root, "project-history", options);
    mutate();
    for (const read of [readProjectHistory, readResearchSynthesis, readProjectExperiences]) {
      const value = read(f.root, options);
      assert.equal(value.sourceChanged, true);
      assert.equal(value.stale, true);
    }
    const material = projectHistoryMaterial(f.root, options);
    assert.equal(material.previous.sourceChanged, true);
    assert.equal(material.previous.experiences.sourceChanged, true);
    assert.deepEqual(readDerivedCache(f.root, "project-history", options), old);
  }
});

test("old formal caches remain readable, but drafts and abandoned pending flags never become active work", (t) => {
  const f = fixture(t);
  const options = { env: f.env };
  const old = { schema: 2, promptVersion: 4, checkedAt: new Date(0).toISOString(), at: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), synthesis: "旧的已发布理解", answer: HISTORY, experiences: [{ insight: "正式经验", conditions: "来源条件", sources: [] }], draftExperiences: [{ insight: "DRAFT_NOT_PUBLISHED" }], covered: ["old-batch"], pending: true, complete: false, sources: [] };
  writeDerivedCache(f.root, "project-history", old, options);
  assert.equal(readProjectHistory(f.root, options).answer.origin, HISTORY.origin);
  assert.equal(readProjectExperiences(f.root, options).items[0].insight, "正式经验");
  assert.equal(readProjectExperiences(f.root, options).sourceChanged, true, "old formal caches remain readable without pretending their current source version is known");
  const material = projectHistoryMaterial(f.root, options);
  assert.equal(material.previous.synthesis, "旧的已发布理解");
  assert.doesNotMatch(JSON.stringify(material.previous), /DRAFT_NOT_PUBLISHED|old-batch/u);
  assert.equal(material.previous.stale, true);
  assert.equal(Object.hasOwn(material.previous, "pending"), false);
  assert.doesNotMatch(researchSynthesisContext(f.root, options), /尚未完成|正在运行/u);
  delete old.completedAt;
  writeDerivedCache(f.root, "project-history", old, options);
  assert.equal(readProjectExperiences(f.root, options), null);
});

test("peer experience material includes all published items, not peer synthesis or drafts", (t) => {
  const f = fixture(t);
  const peer = path.join(f.directory, "peer");
  fs.mkdirSync(peer);
  changeRegisteredProjects([f.root, peer], [], { env: f.env });
  const items = Array.from({ length: 180 }, (_, index) => ({ insight: `认识-${index}-${"有用条件".repeat(100)}`, conditions: "需在目标任务核实", sources: [{ id: "peer-source", path: ".dove/research/EVAL.md" }] }));
  writeDerivedCache(peer, "project-history", { schema: 2, checkedAt: new Date(0).toISOString(), at: new Date(0).toISOString(), completedAt: new Date(0).toISOString(), synthesis: "PEER_SYNTHESIS_PRIVATE", experiences: items, draftExperiences: [{ insight: "DRAFT_PRIVATE" }], complete: true }, { env: f.env });
  const peers = peerExperiences(f.root, { env: f.env });
  assert.equal(peers.length, items.length);
  assert.equal(peers.at(-1).insight, items.at(-1).insight);
  assert.equal(peers[0].root, peer);
  assert.doesNotMatch(JSON.stringify(peers), /PEER_SYNTHESIS_PRIVATE|DRAFT_PRIVATE/u);
});

test("daily completion reads only the shared native core cache, never sources, sessions or registered projects", (t) => {
  const f = fixture(t);
  const now = new Date(2026, 10, 29, 10).getTime();
  const saved = publish(f, { history: null, experiences: [] }, { now });
  const cacheFile = derivedCacheFile(f.root, "project-history", f.env);
  const before = snapshot(f.directory);
  let reads = 0;
  const fsOps = new Proxy({}, { get: (_, operation) => {
    assert.equal(operation, "readFileSync", "completion is a cache-only read, not a traversal or write");
    return (file, ...args) => {
      assert.equal(file, cacheFile);
      reads += 1;
      return fs.readFileSync(file, ...args);
    };
  } });
  for (const host of ["claude", "codex", "pi", "dsh"]) {
    const options = { env: f.env, fsOps, now: () => now + 1000, host, sessionId: `another-${host}` };
    assert.deepEqual(readDailyDreamer(f.root, options), {
      localDate: "2026-11-29", completedAt: saved.completedAt, completedLocalDate: "2026-11-29", due: false
    });
    assert.ok(dailyDreamerContext(f.root, options).includes(saved.completedAt));
  }
  assert.equal(reads, 8, "every event re-reads the shared cache");
  assert.deepEqual(snapshot(f.directory), before);
});

test("daily completion needs reliable native metadata, never legacy defaults or fallback timestamps", (t) => {
  const f = fixture(t);
  const now = new Date(2026, 10, 29, 12).getTime();
  const options = { env: f.env, now };
  assert.equal(readDailyDreamer(f.root, options).due, true);
  const valid = publish(f, { history: null }, { now });
  const variants = [
    ...["completedAt", "complete", "recordsKey", "synthesis", "answer", "experiences"].map((key) => {
      const value = { ...valid }; delete value[key]; return [key, value];
    }),
    ...[null, 0, "", "not-a-date", "2026-11-29", "2026-02-30T12:00:00.000Z", new Date(now + 1000).toISOString()]
      .map((completedAt) => [`timestamp ${completedAt}`, { ...valid, completedAt }]),
    ["partial", { ...valid, complete: false }], ["implicit complete", { ...valid, complete: "true" }],
    ["pending", { ...valid, pending: true }], ["failed", { ...valid, failed: true }],
    ["empty synthesis", { ...valid, synthesis: "  " }], ["missing core", { ...valid, experiences: null }],
    ["invalid schema", { ...valid, schema: 0 }], ["invalid cache", { ...valid, checkedAt: "invalid" }],
    ["legacy", { schema: 2, promptVersion: 4, checkedAt: valid.checkedAt, at: valid.at, completedAt: valid.completedAt, synthesis: SYNTHESIS, answer: HISTORY, experiences: [], complete: true, covered: ["old-batch"] }]
  ];
  for (const [label, value] of variants) {
    writeDerivedCache(f.root, "project-history", value, options);
    const daily = readDailyDreamer(f.root, options);
    assert.deepEqual(daily, { localDate: "2026-11-29", completedAt: null, completedLocalDate: null, due: true }, label);
  }
  const legacy = { ...valid }; delete legacy.complete;
  writeDerivedCache(f.root, "project-history", legacy, options);
  assert.equal(readResearchSynthesis(f.root, options).complete, true, "legacy display readers remain compatible");
  assert.equal(readDailyDreamer(f.root, options).due, true, "readable does not mean native daily completion");
  const plan = dailyDreamerContext(f.root, { ...options, permissionMode: "plan" });
  assert.equal(plan, dailyDreamerContext(f.root, options), "the fact and manual pointer are not an instruction to act");
  assert.match(plan, /暂无可核实.*操作说明/u);
  assert.doesNotMatch(plan, /今日未完成|启动|派遣|在.*空档|论证表/u);
  assert.equal(readDailyDreamer(f.root, options).due, true, "a plan-mode notice cannot consume the day");
});

test("daily completion follows local midnight, not UTC dates or a rolling 24 hours", (t) => {
  const f = fixture(t);
  const previousZone = process.env.TZ;
  t.after(() => { if (previousZone === undefined) delete process.env.TZ; else process.env.TZ = previousZone; });
  for (const zone of ["Asia/Shanghai", "America/Los_Angeles"]) {
    process.env.TZ = zone;
    const now = new Date(2026, 10, 29, 0, 1).getTime();
    const midnight = new Date(2026, 10, 29).getTime();
    publish(f, {}, { now: midnight - 60_000 });
    assert.equal(readDailyDreamer(f.root, { env: f.env, now }).due, true, `${zone}: two minutes span a local day`);
    const saved = publish(f, {}, { now: midnight });
    const today = readDailyDreamer(f.root, { env: f.env, now });
    assert.equal(today.localDate, "2026-11-29");
    assert.equal(today.completedLocalDate, "2026-11-29");
    assert.equal(today.due, false);
    assert.equal(today.completedAt, saved.completedAt);
    if (zone === "Asia/Shanghai") assert.ok(saved.completedAt.startsWith("2026-11-28"), "the UTC date is yesterday, local completion is today");
    const evening = new Date(2026, 10, 29, 23, 59).getTime();
    assert.equal(readDailyDreamer(f.root, { env: f.env, now: evening }).due, false);
    assert.equal(readDailyDreamer(f.root, { env: f.env, now: new Date(2026, 10, 30).getTime() }).due, true);
  }
  process.env.TZ = "America/Los_Angeles";
  const start = new Date(2026, 10, 1).getTime();
  const late = new Date(2026, 10, 1, 23, 30).getTime();
  assert.ok(late - start > 24 * 60 * 60 * 1000, "DST fall-back gives this local day more than 24 hours");
  publish(f, {}, { now: start });
  assert.equal(readDailyDreamer(f.root, { env: f.env, now: late }).due, false);
});

test("source freshness and daily completion remain independent and read-only", (t) => {
  const f = fixture(t);
  const now = new Date(2026, 10, 29, 12).getTime();
  const options = { env: f.env, now };
  const saved = publish(f, {}, { now });
  f.write("EVAL.md", "New source evidence changes freshness, not the saved completion fact.\n");
  assert.equal(readResearchSynthesis(f.root, options).stale, true);
  assert.equal(readDailyDreamer(f.root, options).due, false);
  assert.deepEqual(readDerivedCache(f.root, "project-history", options), saved);
  publish(f, {}, { now });
  assert.equal(readResearchSynthesis(f.root, { ...options, now: new Date(2026, 10, 30).getTime() }).stale, false, "a new day is not scientific staleness");
  assert.equal(readDailyDreamer(f.root, { ...options, now: new Date(2026, 10, 30).getTime() }).due, true);
});

test("result versions compare content even when save timestamps are equal", (t) => {
  const f = fixture(t);
  assert.equal(researchResultVersion(f.root, { env: f.env }), null);
  publish(f);
  const first = researchResultVersion(f.root, { env: f.env });
  publish(f, { synthesis: "同一时刻由另一个原生任务更新的认识" });
  assert.notEqual(researchResultVersion(f.root, { env: f.env }), first);
  const before = researchResultVersion(f.root, { env: f.env });
  const file = derivedCacheFile(f.root, "project-history", f.env);
  let cacheReads = 0;
  const fsOps = { ...fs, readFileSync(target, ...args) {
    const bytes = fs.readFileSync(target, ...args);
    if (target === file && ++cacheReads === 1) publish(f, { synthesis: "读取材料时恰好发布的并行理解" });
    return bytes;
  } };
  const material = projectHistoryMaterial(f.root, { env: f.env, fsOps });
  assert.equal(cacheReads, 1);
  assert.equal(material.previous.synthesis, "同一时刻由另一个原生任务更新的认识");
  assert.equal(material.baseVersion, before, "the understanding and its overwrite permission come from the very same read");
  assert.notEqual(material.baseVersion, researchResultVersion(f.root, { env: f.env }));
});
