import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { parsePaperImpacts } from "../src/core/dashboard-data.mjs";
import { researchMaterialParts } from "../src/core/experience.mjs";
import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory } from "../src/core/project-history.mjs";
import { methodMaterialParts, parseMethodDesign } from "../src/core/round-state.mjs";
import { readRecord, readRecordText } from "../src/core/util.mjs";

const ROOT = "/memory/dove/project";
const RESEARCH = ".dove/research";
const WATCH = `${RESEARCH}/watch`;

// Every project byte lives in this Map. No disk fixtures or real project reads.
function memoryFiles(t, entries = {}, times = {}) {
  for (const name of ["readFileSync", "writeFileSync", "appendFileSync", "mkdirSync", "mkdtempSync", "renameSync", "unlinkSync", "rmSync", "statSync", "lstatSync", "realpathSync", "readdirSync", "openSync", "readSync", "closeSync"]) {
    t.mock.method(fs, name, () => assert.fail(`Unexpected disk I/O: ${name}`));
  }
  const files = new Map(Object.entries(entries).map(([file, text]) => [path.resolve(ROOT, file), Buffer.from(text)]));
  const mtimes = new Map(Object.entries(times).map(([file, time]) => [path.resolve(ROOT, file), time]));
  const reads = [];
  const inspected = [];
  const handles = new Map();
  let nextFd = 1;
  const absent = (file) => Object.assign(new Error(`No in-memory file: ${file}`), { code: "ENOENT" });
  const directory = (file) => file === ROOT || [...files.keys()].some((name) => name.startsWith(`${file}/`));
  const fsOps = {
    realpathSync(file) { return file; },
    lstatSync(file) { return { ...this.statSync(file), isSymbolicLink: () => false }; },
    readFileSync(file, encoding) {
      if (!files.has(file)) throw absent(file);
      reads.push({ file, length: files.get(file).length, position: 0 });
      return encoding ? files.get(file).toString(encoding) : files.get(file);
    },
    statSync(file) {
      inspected.push(file);
      if (!files.has(file) && !directory(file)) throw absent(file);
      return { size: files.get(file)?.length ?? 0, mtimeMs: mtimes.get(file), isFile: () => files.has(file), isDirectory: () => directory(file) };
    },
    readdirSync(file) {
      inspected.push(file);
      if (!directory(file)) throw absent(file);
      return [...new Set([...files.keys()].filter((name) => name.startsWith(`${file}/`)).map((name) => name.slice(file.length + 1).split("/")[0]))];
    },
    openSync(file, flags) {
      assert.equal(flags, "r");
      if (!files.has(file)) throw absent(file);
      const fd = nextFd++;
      handles.set(fd, file);
      return fd;
    },
    readSync(fd, target, offset, length, position) {
      const file = handles.get(fd);
      assert.ok(file, "read requires an open memory handle");
      reads.push({ file, length, position });
      return files.get(file).copy(target, offset, position, position + length);
    },
    closeSync(fd) {
      assert.ok(handles.delete(fd), "all memory handles close once");
    }
  };
  t.after(() => assert.equal(handles.size, 0));
  return { files, reads, inspected, fsOps };
}

test("record head and tail read only their windows even when whole-file reads are available", (t) => {
  const relative = "records/window.md";
  const file = path.join(ROOT, relative);
  const size = 2 * 1024 * 1024;
  const mtime = Date.parse("2026-11-12T12:00:00Z");
  const birthtime = mtime - 86400000;
  const memory = memoryFiles(t, { [relative]: Buffer.alloc(size, "x") }, { [relative]: mtime });
  let wholeReads = 0;
  const fsOps = {
    ...memory.fsOps,
    statSync(file) { return { ...memory.fsOps.statSync(file), birthtimeMs: birthtime }; },
    readFileSync(file) { wholeReads += 1; return memory.files.get(file); }
  };
  const expected = { text: "x".repeat(1024), truncated: true, mtime, birthtime };
  assert.deepEqual(readRecord(file, fsOps, 1024), expected);
  assert.deepEqual(readRecord(file, fsOps, 1024, true), expected);
  assert.equal(wholeReads, 0);
  assert.deepEqual(memory.reads, [{ file, length: 1024, position: 0 }, { file, length: 1024, position: size - 1024 }]);
});

test("Infinity reads the complete record across chunks without a size cap", (t) => {
  const relative = "records/complete.md";
  const file = path.join(ROOT, relative);
  const text = `${"甲😀乙".repeat(10000)}最后一行。`;
  const memory = memoryFiles(t, { [relative]: text });
  assert.equal(readRecordText(file, memory.fsOps), text);
  assert.ok(memory.reads.length > 1);
  let position = 0;
  for (const read of memory.reads) {
    assert.equal(read.position, position);
    assert.ok(read.length <= 8192);
    position += read.length;
  }
  assert.equal(position, Buffer.byteLength(text));
  assert.deepEqual(readRecord(file, memory.fsOps, Infinity), { text, truncated: false, mtime: null, birthtime: null });
});

test("record windows omit split UTF-8 characters at either boundary", (t) => {
  const relative = "records/utf8.md";
  const file = path.join(ROOT, relative);
  const text = "甲😀乙";
  const memory = memoryFiles(t, { [relative]: text });
  for (const [limit, head, tail] of [[1, "", ""], [3, "甲", "乙"], [5, "甲", "乙"], [7, "甲😀", "😀乙"], [9, "甲😀", "😀乙"], [10, text, text]]) {
    for (const [fromTail, expected] of [[false, head], [true, tail]]) {
      const record = readRecord(file, memory.fsOps, limit, fromTail);
      assert.equal(record.text, expected, `limit=${limit}, tail=${fromTail}`);
      assert.equal(record.truncated, limit < Buffer.byteLength(text));
    }
  }
});

test("a failed record read still closes its descriptor", (t) => {
  const relative = "records/unreadable.md";
  const memory = memoryFiles(t, { [relative]: "synthetic record" });
  t.mock.method(memory.fsOps, "readSync", () => { throw Object.assign(new Error("synthetic read denied"), { code: "EACCES" }); });
  assert.equal(readRecord(path.join(ROOT, relative), memory.fsOps), null);
});

function digest(items, status = "done") {
  return JSON.stringify({ date: "2026-10-15", status, items });
}

function paper(id, title = `Paper ${id}`) {
  return { id, title, published: "2026-10-10", abstract: `Original abstract for ${id}` };
}

test("empty memory project renders a short fixed template without creating records", (t) => {
  const memory = memoryFiles(t);
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  assert.equal(typeof brief, "string");
  assert.match(brief, /## Dove 算出的事实/u);
  assert.doesNotMatch(brief, /^## 固定问题/mu);
  assert.match(brief, /当前轮次：身份卡没有指向当前轮次/u);
  assert.match(brief, /长期意图对照到期信号（导师笔记缺失/u, "a missing comparison is a sourced historical signal");
  assert.match(brief, /IDENTITY\.md`（缺失或不可读）/u);
  for (const file of [".dove/install/RESEARCH_QUALITY.md", `${RESEARCH}/MENTOR_NOTES.md`, `${RESEARCH}/EVAL.md`, ".dove/install/TOPIC_CRITERIA.md", `${RESEARCH}/topics/PROJECT.md`, `${WATCH}/config.json`]) {
    assert.ok(brief.includes(`\`${file}\`（缺失）`), file);
  }
  assert.match(brief, /来源：未提供/u);
  assert.match(brief, /日期范围：未提供起点 — 未提供终点/u);
  assert.match(brief, /未找到追踪清单/u);
  assert.match(brief, /最近扫描：未找到/u);
  assert.equal(memory.files.size, 0);
  assert.equal(memory.reads.length, 0);
});

test("mentor handoff reuses all research materials without applying a hook-sized budget", (t) => {
  const memory = memoryFiles(t, {
    [`${RESEARCH}/IDENTITY.md`]: "Mainline: MEMORY_GOAL\n",
    [`${RESEARCH}/EVAL.md`]: "MEMORY_EVIDENCE\n"
  });
  const options = { fsOps: memory.fsOps, now: Date.parse("2026-11-29T10:00:00Z"), env: { HOME: "/memory/home", XDG_CONFIG_HOME: "/memory/config" } };
  const inventory = collectProjectHistorySources(ROOT, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(ROOT, {
    synthesis: `SYNTHESIS_BEGIN ${"完整解释".repeat(3000)} SYNTHESIS_END`, history: null,
    experiences: [
      { insight: "MEMORY_INSIGHT", conditions: `CONDITION_BEGIN ${"完整条件".repeat(3000)} CONDITION_END`, sources: inventory.sources.map(({ id }) => id) },
      { insight: "LAST_MEMORY_INSIGHT", conditions: "LAST_MEMORY_CONDITIONS", sources: [inventory.sources[0].id] }
    ]
  }, inventory, options);
  memory.files.set(derivedCacheFile(ROOT, "project-history", options.env), Buffer.from(JSON.stringify(saved)));
  const before = [...memory.files];
  const materials = researchMaterialParts(ROOT, options).map(({ text }) => text).join("\n\n");
  const brief = renderMentorBrief(ROOT, options);
  assert.ok(brief.includes(`## 研究综合\n\n${materials}\n\n## 宿主记录与目录`));
  assert.ok(brief.indexOf(materials) > brief.indexOf("## Dove 算出的事实"));
  assert.ok(materials.length > 9000, "the fixture distinguishes complete mentor assembly from hook fitting");
  assert.deepEqual([...memory.files], before);
});

test("materials use actual paths, recent numbered rounds, and verbatim user fields without reading sessions", (t) => {
  const source = "/private/host/session.jsonl";
  const artifact = "outputs/raw.csv";
  const original = "请保留完整任务。\n不要把我的要求改成最窄的设计。";
  const decision = "完整输出仍须保留：先复用同条件的外部做法，还是继续投入当前候选？";
  const identity = "Mainline: unchanged\nCore capability: 完整问答少犯视觉错误且保留原有正确回答\nDeployment inputs/outputs: 图像与问题 → 完整回答\nCompletion: 完整任务优于原模型与强对照\nCurrent round: rounds/010-brief.md\n";
  const target = "方法质量与可行性——完整问答保留对象绑定";
  const memory = memoryFiles(t, {
    ".dove/install/RESEARCH_QUALITY.md": "quality is read by mentor",
    ".dove/install/AUTHOR_PREFERENCES.md": "private preferences",
    [`${RESEARCH}/IDENTITY.md`]: identity,
    [`${RESEARCH}/MENTOR_NOTES.md`]: "mentor memory\n".repeat(1000),
    [`${RESEARCH}/EVAL.md`]: Array.from({ length: 30 }, (_, index) => `| measure-${String(index + 1).padStart(2, "0")} | 0.5 |`).join("\n"),
    [".dove/install/TOPIC_CRITERIA.md"]: "dove criteria",
    [`${RESEARCH}/topics/PROJECT.md`]: "project settings",
    [`${RESEARCH}/rounds/002-brief.md`]: "old brief",
    [`${RESEARCH}/rounds/002-result.md`]: "old result",
    [`${RESEARCH}/rounds/009-brief.md`]: "recent brief",
    [`${RESEARCH}/rounds/009-result.md`]: "recent result",
    [`${RESEARCH}/rounds/010-brief.md`]: `对准：${target}\n一句话：latest brief\n`,
    [`${RESEARCH}/rounds/011-result.md`]: "latest result",
    [`${RESEARCH}/rounds/execution-dialogue.md`]: "do not read execution dialogue",
    [artifact]: "method,real_dev_score\nbaseline,0.62\nours,0.58\n",
    [source]: "private execution conversation"
  });
  const before = [...memory.files];
  const brief = renderMentorBrief(ROOT, {
    fsOps: memory.fsOps, trigger: decision, userSource: source,
    since: "2026-10-14", until: "2026-10-15 10:30", userOriginal: original,
    artifact: [artifact, "/external/new-output.json"],
    task: "replace the fixed questions", body: "arbitrary executor task", template: "custom template"
  });
  assert.ok(brief.includes(`> 来源：${source}`));
  assert.ok(brief.includes("> 日期范围：2026-10-14 — 2026-10-15 10:30"));
  const quotedOriginal = original.split("\n").map((line) => `> ${line}`).join("\n");
  const quotedDecision = `> ${decision}`;
  assert.ok(brief.includes(quotedOriginal));
  assert.ok(brief.includes(quotedDecision));
  assert.ok(brief.indexOf(quotedOriginal) < brief.indexOf(quotedDecision));
  assert.ok(brief.indexOf(quotedDecision) < brief.indexOf("### 过去的纠正与长期意图"));
  assert.equal(brief.indexOf(quotedDecision), brief.lastIndexOf(quotedDecision));
  const recent = brief.split("### 最近 brief/result\n\n")[1].split("这里只列")[0];
  assert.deepEqual(recent.trim().split("\n"), ["011-result.md", "010-brief.md"].map((name) => `- \`${RESEARCH}/rounds/${name}\``));
  assert.ok(!brief.includes("002-brief.md"));
  assert.ok(!recent.includes("002-result.md"));
  assert.match(brief, /002-result\.md[^\n]*记录判定：未写/u, "a result shown outside the short directory still names its source");
  assert.ok(!brief.includes("measure-18"));
  assert.ok(!brief.includes("measure-19"));
  assert.ok(!brief.includes("measure-30"), "executor EVAL remains a pointer, not the conclusion frame");
  const quotedIdentity = identity.trimEnd().split("\n").map((line) => `> ${line}`).join("\n");
  assert.ok(brief.includes(quotedIdentity), "the mentor receives the actual complete-goal fields, not just a path");
  assert.ok(brief.includes(target), "a recognized quality dimension does not erase the concrete method target");
  assert.ok(brief.indexOf(quotedIdentity) < brief.indexOf("原始结果文件与数字"));
  assert.ok(brief.includes("> baseline,0.62\n> ours,0.58"));
  assert.ok(brief.indexOf("原始结果文件与数字") < brief.indexOf("Dove 算出的事实"));
  assert.ok(brief.indexOf("Dove 算出的事实") < brief.indexOf("宿主记录与目录"));
  assert.ok(brief.includes(path.join(ROOT, artifact)));
  assert.ok(brief.includes("/external/new-output.json"));
  assert.ok(!brief.includes("arbitrary executor task"));
  assert.ok(!brief.includes("custom template"));
  const opened = memory.reads.map(({ file }) => path.relative(ROOT, file));
  assert.ok(opened.includes(artifact), "explicit artifacts are bounded source attachments");
  // Besides explicit artifacts, Dove reads only the records it computes facts from.
  assert.ok(opened.every((file) => file === artifact || [`${RESEARCH}/MENTOR_NOTES.md`, `${RESEARCH}/IDENTITY.md`, `${RESEARCH}/EVAL.md`].includes(file) || /^\.dove\/research\/rounds\/\d+-(?:brief|result)\.md$/u.test(file)), opened.join(", "));
  assert.equal(opened.includes(`${RESEARCH}/rounds/execution-dialogue.md`), false);
  assert.equal(opened.includes(".dove/install/AUTHOR_PREFERENCES.md"), false);
  assert.ok(!memory.inspected.includes(source), "source pointer is not even stat-ed");
  assert.ok(memory.inspected.includes(path.join(ROOT, artifact)), "only explicit artifact paths are inspected");
  assert.deepEqual([...memory.files], before);
});

test("a skills-only host's mentor materials identify the saved session excerpts and preserve explicit source windows without opening sessions", (t) => {
  const source = "/private/agents/session.jsonl";
  const history = ".dove/install/USER_ORIGINALS.md";
  const memory = memoryFiles(t, {
    [history]: "# Claude history\n- 2026-10-25 12:00 · 本人 · SAVED_CLAUDE_QUOTE\n",
    [`${RESEARCH}/MENTOR_NOTES.md`]: "## 长期意图（2026-10-24）\n### 核心需求\n保存的完整目标。\n",
    [`${WATCH}/impact-2026-10-25.md`]: "保存的追踪判断。\n",
    [source]: "PRIVATE_CODEX_SOURCE_MUST_STAY_UNREAD\n"
  });
  const fsOps = {
    ...memory.fsOps,
    lstatSync(file) { return { ...memory.fsOps.statSync(file), isSymbolicLink: () => false }; },
    readFileSync(file, encoding) {
      memory.reads.push({ file });
      assert.ok(memory.files.has(file));
      return encoding ? memory.files.get(file).toString(encoding) : memory.files.get(file);
    }
  };
  const before = [...memory.files];
  const options = { host: "dsh", fsOps, now: new Date(2026, 9, 26, 12), userSource: source, since: "2026-10-25", until: "2026-10-26", userOriginal: "EXPLICIT_CURRENT_USER_TEXT" };
  const brief = renderMentorBrief(ROOT, options);
  assert.ok(brief.includes("SAVED_CLAUDE_QUOTE"));
  assert.ok(brief.includes("EXPLICIT_CURRENT_USER_TEXT"));
  assert.ok(brief.includes("> 日期范围：2026-10-25 — 2026-10-26"));
  assert.match(brief, /Claude Code、Codex 和 pi 会话摘录收录了 1 条本人原话/u);
  assert.match(brief, /当前宿主为 DeepSeek Harness \(dsh\)。.*尚未自动采集 DeepSeek Harness \(dsh\) 会话/u);
  assert.ok(brief.includes("dove mentor brief --host dsh --watch"), "a follow-up command keeps its source host");
  assert.doesNotMatch(renderMentorBrief(ROOT, { ...options, host: "codex" }), /尚未自动采集/u, "Codex sessions are collected like Claude's");
  assert.equal(memory.inspected.includes(source), false);
  assert.equal(memory.reads.some(({ file }) => file === source), false);
  assert.deepEqual([...memory.files], before);
  memory.files.delete(path.join(ROOT, history));
  const missingBefore = [...memory.files];
  assert.ok(renderMentorBrief(ROOT, options).includes(history));
  assert.deepEqual([...memory.files], missingBefore, "a missing history summary remains missing instead of triggering collection");
});

test("a long identity card preserves complete goal fields and target tier beyond the old byte window", (t) => {
  const identity = `${RESEARCH}/IDENTITY.md`;
  const goal = "Mainline: 完整结构生成\nCore capability: 从真实输入得到完整结构\nCompletion: 完整任务优于强对照\n";
  const text = `${goal}Research state: ${"旧研究状态。\n".repeat(3000)}IDENTITY_TAIL_NOT_ATTACHED\nTarget tier: 领域顶会\n  TIER_END\n`;
  const memory = memoryFiles(t, { [identity]: text });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  for (const field of goal.trim().split("\n")) assert.ok(brief.includes(`> ${field}`));
  assert.match(brief, /仅附目标、档次与边界字段/u);
  assert.match(brief, /> Target tier: 领域顶会\n>   TIER_END/u);
  assert.ok(!brief.includes("IDENTITY_TAIL_NOT_ATTACHED"));
  assert.ok(!brief.includes("�"));
  assert.deepEqual(memory.files.get(path.join(ROOT, identity)), Buffer.from(text));
});

test("mentor facts keep historical misses separate from unanswered record snapshots", (t) => {
  const identity = `${RESEARCH}/IDENTITY.md`;
  const design = `${RESEARCH}/rounds/003-brief.md`;
  const memory = memoryFiles(t, {
    [identity]: "Current round: rounds/003-brief.md\nRound status: ongoing；A已完成，B待做\nMethod design: rounds/003-brief.md\n",
    [`${RESEARCH}/rounds/001-result.md`]: "判定：未兑现\n",
    [`${RESEARCH}/rounds/002-result.md`]: "判定：未兑现\n",
    [design]: "对准：实现\n见分晓：2026-10-21（开始：2026-10-20）\n规模：完整输入输出。\n",
    [`${RESEARCH}/MENTOR_NOTES.md`]: "### 待用户决定\n- 是否增加新数据。\n"
  });
  const render = () => renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 9, 26, 12) });
  let brief = render();
  assert.ok(brief.includes("2 轮；来源：rounds/001-result.md、rounds/002-result.md"), "historical misses retain both result sources");
  assert.match(brief, /原定 2026-10-21 见分晓/u);
  assert.match(brief, /导师笔记快照：是否增加新数据/u);
  assert.doesNotMatch(brief, /继续当前方法、换方法还是换方向，等用户定/u);
  memory.files.set(path.join(ROOT, design), Buffer.from("## 方法设计\n### 要解决什么问题\n核心未实现。\n### 外部方法为什么不行\n缺完整输出。\n### 我们的改法为什么能修\n补齐计算链路。\n### 用户答复\n"));
  brief = render();
  assert.ok(brief.includes("方法设计答复记录（rounds/003-brief.md）：尚未记录答复"));
  memory.files.set(path.join(ROOT, design), Buffer.from(`${memory.files.get(path.join(ROOT, design)).toString()}2026-10-26 当前会话：先补齐核心代码。\n`));
  brief = render();
  assert.ok(brief.includes("方法设计答复记录（rounds/003-brief.md）：已记录答复"));
  assert.ok(brief.includes("2 轮；来源：rounds/001-result.md、rounds/002-result.md"), "recording a reply does not erase the historical misses");
  assert.match(brief, /导师笔记快照：是否增加新数据/u, "the saved note is still a snapshot, not a current decision judgment");
});

test("mentor receives the whole selected method before local facts, separate from replies and raw outputs", (t) => {
  const source = "rounds/137-intent-compiled-brief.md";
  const paragraphs = [
    ["要解决什么问题", "PROBLEM_BEGIN\n完整任务的缺口。\n\n保留  两个空格和\t制表符。\nPROBLEM_END"],
    ["已有研究与项目基础", `BASE_BEGIN\n${"既有结果及其成立条件。".repeat(3000)}\nBASE_END`],
    ["我们的方法与依据", "CHANGE_BEGIN\n> 已有引文\n```md\n## 用户答复（代码示例）\n## 运行日志（代码示例）\n```\nCHANGE_END"],
    ["计算与训练", "TRAINING_BEGIN\nx → h_θ(x) → y\nL = Σ_i (ŷ_i - y_i)^2\nTRAINING_END"],
    ["完整推理", "INFERENCE_END"]
  ];
  const reply = "LATEST_METHOD_REPLY";
  const body = paragraphs.map(([label, text]) => `### ${label}\n${text}\n`).join("\n").trimEnd();
  const design = `## 方法设计\n${body}\n### 用户答复\nOBSOLETE_REPLY\n## 运行日志\nLOG_NOT_METHOD\n## 用户答复（最新）\n${reply}\n`;
  const memory = memoryFiles(t, {
    [`${RESEARCH}/IDENTITY.md`]: `Mainline: COMPLETE_GOAL\nCurrent round: rounds/138-brief.md\nMethod design: ${source}\n`,
    [`${RESEARCH}/${source}`]: design,
    [`${RESEARCH}/rounds/138-brief.md`]: "对准：LOCAL_TARGET\n",
    "outputs/raw.csv": "ACTUAL_OUTPUT\n"
  });
  const before = [...memory.files];
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, artifact: ["outputs/raw.csv"] });
  const parts = methodMaterialParts({ source, ...parseMethodDesign(design, { includeBody: true }) });
  const quoted = (text) => text.split("\n").map((line) => `> ${line}`).join("\n");
  assert.equal(brief.split(quoted(body)).length, 2, "all method subsections arrive together without a hook-sized or 64 KiB cap");
  assert.ok(brief.includes(parts.map((part) => part.text).join("\n\n")), "the same method material entry supplies the handoff");
  assert.ok(brief.indexOf("COMPLETE_GOAL") < brief.indexOf(quoted(body)));
  assert.ok(brief.indexOf(quoted(body)) < brief.indexOf("LOCAL_TARGET"));
  assert.ok(brief.indexOf("COMPLETE_GOAL") < brief.indexOf("ACTUAL_OUTPUT"));
  assert.ok(brief.indexOf("ACTUAL_OUTPUT") < brief.indexOf(quoted(body)));
  assert.equal(brief.split(quoted(reply)).length, 2, "latest reply is delivered once independently");
  for (const marker of ["OBSOLETE_REPLY", "LOG_NOT_METHOD"]) assert.equal(brief.includes(marker), false, marker);
  assert.deepEqual([...memory.files], before);
});

test("method materials are pure whole-text parts with separate exact source pointers", () => {
  const body = "  BODY\n\n### Arbitrary heading\n\tindented  \n> nested";
  const reply = "  REPLY\n\tunchanged";
  const source = "rounds/004-brief.md";
  const design = Object.freeze({ source, body, userReply: reply });
  const parts = methodMaterialParts(design);
  assert.deepEqual(parts.map((part) => part.priority), ["method", "reply"]);
  for (const [index, original] of [body, reply].entries()) {
    const part = parts[index];
    assert.equal(part.text.split("\n").slice(1).map((line) => line.slice(2)).join("\n"), original);
    assert.ok(part.pointer.includes(`${RESEARCH}/${source}`));
    assert.equal(Object.hasOwn(part, "short"), false, "only whole material or its pointer is offered");
  }
  assert.ok(parts[0].pointer.includes("## 方法设计"));
  assert.ok(parts[1].pointer.includes("最后一个用户答复节"));
  assert.deepEqual(methodMaterialParts({ source, userReply: reply }), [parts[1]]);
  assert.deepEqual(methodMaterialParts({ source, body }), [parts[0]]);
  for (const empty of [undefined, null, { source }, { source, problem: "OLD_ARGUMENT", change: "OLD_CHANGE" }]) assert.deepEqual(methodMaterialParts(empty), []);
});

test("an absent method does not attach old history and a reply-only record stays independent", (t) => {
  const source = "rounds/004-brief.md";
  const memory = memoryFiles(t, {
    [`${RESEARCH}/IDENTITY.md`]: `Mainline: 完整任务\nMethod design: ${source}\n`,
    [`${RESEARCH}/rounds/003-brief.md`]: "## 方法设计\nOLD_METHOD_NOT_SELECTED\n",
    [`${RESEARCH}/${source}`]: "Author: host\n"
  });
  for (const record of ["Author: host\n", "## 方法设计\n \n", "## 方法设计\n### 用户答复\nREPLY_ONLY\n"]) {
    memory.files.set(path.join(ROOT, RESEARCH, source), Buffer.from(record));
    const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
    assert.equal(brief.includes("OLD_METHOD_NOT_SELECTED"), false);
    assert.equal(brief.includes("方法设计记录（"), false);
    assert.equal(brief.includes("> REPLY_ONLY"), record.includes("REPLY_ONLY"));
  }
  const body = "### 任意组织的具体做法\nONLY_METHOD_BODY";
  memory.files.set(path.join(ROOT, RESEARCH, source), Buffer.from(`## 方法设计\n${body}\n`));
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  assert.ok(brief.includes(body.split("\n").map((line) => `> ${line}`).join("\n")));
  assert.equal(brief.includes("OLD_METHOD_NOT_SELECTED"), false);
});

test("recent brief/result pairs both files of each of the two highest recorded rounds", (t) => {
  const names = ["135-brief.md", "135-result.md", "136-brief.md", "136-result.md", "137-brief.md", "137-result.md"];
  const memory = memoryFiles(t, Object.fromEntries(names.map((name) => [`${RESEARCH}/rounds/${name}`, "Author: host\n"])));
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  const recent = brief.split("### 最近 brief/result\n\n")[1].split("这里只列")[0];
  const expected = ["137-brief.md", "137-result.md", "136-brief.md", "136-result.md"];
  assert.deepEqual(recent.trim().split("\n"), expected.map((name) => `- \`${RESEARCH}/rounds/${name}\``));
  assert.equal(recent.includes("135-"), false);
});

test("mentor sees current, sibling and plain results separately and never guesses between aliases", (t) => {
  const memory = memoryFiles(t, {
    [`${RESEARCH}/IDENTITY.md`]: "Current round: rounds/004-stage4b-brief.md\nRound status: ongoing\n",
    [`${RESEARCH}/HANDOFF.md`]: "- 2026-12-09 · OLD_HANDOFF\n- 2026-12-10 · SOURCE_SWITCH\n- 2026-12-11 · CURRENT_METHOD\n",
    [`${RESEARCH}/rounds/003-result.md`]: "判定：方法取舍\n",
    [`${RESEARCH}/rounds/004-stage4b-brief.md`]: "对准：STAGE_B\n## 方法设计\nB_RATIONALE\n",
    [`${RESEARCH}/rounds/004-stage4a-result.md`]: "判定：未兑现\n结果证据：真实评测\n实测：A_FAILED\n实测时间：2026-11-20\n产物：A.csv\n",
    [`${RESEARCH}/rounds/004-result.md`]: "判定：兑现\n结果证据：内部检查\n实测：PLAIN_ONLY\n产物：plain.csv\n"
  });
  const at = "2026-11-29T10:00:00.000Z";
  const options = { fsOps: memory.fsOps, env: { HOME: "/memory/home" } };
  memory.files.set(derivedCacheFile(ROOT, "project-history", options.env), Buffer.from(JSON.stringify({ schema: 2, checkedAt: at, at, synthesis: "PAST_DREAM" })));
  const brief = renderMentorBrief(ROOT, options);
  assert.match(brief, /当前轮次：[^\n]*stage4b-brief\.md，尚无结果[^\n]*ongoing/u);
  assert.match(brief, /004-stage4a-result\.md[^\n]*未兑现[^\n]*真实评测[^\n]*A_FAILED[^\n]*2026-11-20[^\n]*A\.csv/u);
  assert.match(brief, /004-result\.md[^\n]*内部检查[^\n]*PLAIN_ONLY[^\n]*plain\.csv/u);
  assert.doesNotMatch(brief, /OLD_HANDOFF|历史停滞信号/u);
  for (const marker of ["SOURCE_SWITCH", "CURRENT_METHOD", "B_RATIONALE", "A_FAILED"]) {
    assert.ok(brief.includes(marker) && brief.indexOf(marker) < brief.indexOf("PAST_DREAM"), marker);
  }
  const recent = brief.split("### 最近 brief/result\n\n")[1].split("这里只列")[0];
  for (const name of ["004-stage4b-brief.md", "004-stage4a-result.md", "004-result.md", "003-result.md"]) assert.ok(recent.includes(name));
  for (const label of ["4", "004"]) memory.files.set(path.join(ROOT, RESEARCH, `rounds/${label}-stage4b-result.md`), Buffer.from("实测：DO_NOT_GUESS\n"));
  const ambiguous = renderMentorBrief(ROOT, options);
  assert.match(ambiguous, /当前轮次：[^\n]*结果未知/u);
  assert.doesNotMatch(ambiguous, /DO_NOT_GUESS/u);
  assert.ok(!memory.inspected.some((file) => file.endsWith("hook-state.json")), "a mentor never consumes host cursors");
});

test("mentor facts carry the same record resumption clue as the round state", (t) => {
  const identity = `${RESEARCH}/IDENTITY.md`;
  const briefFile = `${RESEARCH}/rounds/004-brief.md`;
  const memory = memoryFiles(t, {
    [identity]: "Current round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/004-brief.md\n",
    [briefFile]: "Author: host\n对准：完整方法在真实开发集上完成目标输出\n见分晓：2099-01-05（开始：2099-01-01）\n规模：完整开发集。\n\n## 方法设计\n### 要解决什么问题\n真实任务仍没有完整输出。\n### 外部方法为什么不行\n外部方法只覆盖局部输出。\n### 我们的改法为什么能修\n沿完整输入到输出的链路实现目标能力。\n### 用户答复\n2026-10-23 · 当前会话：同意按此设计试一次。\n\n## 预期结果\n完整方法在真实开发集上完成目标输出并改善主指标。\n"
  });
  let brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 10, 6, 12) });
  assert.match(brief, /记录接续线索（第 4 轮）：记录对准“完整方法在真实开发集上完成目标输出”/u);
  memory.files.set(path.join(ROOT, `${RESEARCH}/rounds/004-result.md`), Buffer.from("判定：兑现\n结果证据：真实评测\n实测：F1 1.0（完整开发集，与参照比较）。\n"));
  brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 10, 6, 12) });
  assert.doesNotMatch(brief, /记录接续线索（/u);
});

test("large original results get a bounded sourced tail instead of an EVAL conclusion", (t) => {
  const artifact = "outputs/results.csv";
  const memory = memoryFiles(t, {
    [`${RESEARCH}/EVAL.md`]: "宿主结论：方法取得重大突破。",
    [artifact]: `${"旧测量行，不应读完整历史。\n".repeat(30000)}${Array.from({ length: 20 }, (_, index) => `最新-${index} | ${"观测".repeat(300)}\n`).join("")}`
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, artifact: [artifact] });
  const reads = memory.reads.filter(({ file }) => file.endsWith("/results.csv"));
  assert.equal(reads.length, 1);
  assert.equal(reads[0].length, 8192);
  assert.ok(reads[0].position > 0);
  assert.match(brief, /末尾片段，读取字节 \d+–\d+ \/ \d+；起首可能是残行，不代表全文/u);
  assert.ok(brief.includes("最新-19"));
  assert.ok(!brief.includes("最新-0 |"));
  assert.ok(!brief.includes("旧测量行"));
  assert.ok(!brief.includes("重大突破"), "Dove reads only EVAL's main-metric line and trend table, never its conclusions");
  assert.ok(!brief.includes("�"));
  assert.ok(Buffer.byteLength(brief) < 15000);
});

test("user wording, correction excerpts and raw numbers precede host framing without opening sessions", (t) => {
  const originals = ".dove/install/USER_ORIGINALS.md";
  const source = "/private/host/session.jsonl";
  const index = "# 用户本人原话汇总\n- 2026-10-19 10:00 · 本人 · 你这感觉变成工程，不是科研了啊\n- 2026-10-20 11:00 · 转述 · 这里只是代传，不是用户确认\n";
  const original = "先回答我。\n\n保留  原来的空格。";
  const raw = "outputs/results.json";
  const opinion = "outputs/host-proposal.md";
  const memory = memoryFiles(t, {
    [originals]: index,
    [raw]: `{\"real_dev_baseline\":0.72,\"real_dev_ours\":0.61,\"next_file\":\"${source}\"}`,
    [opinion]: "作者：宿主\n建议直接继续",
    [`${RESEARCH}/EVAL.md`]: "宿主称结果完全成功",
    [source]: "PRIVATE_CONVERSATION_NOT_TO_READ"
  });
  const brief = renderMentorBrief(ROOT, {
    fsOps: memory.fsOps, userOriginal: original, userSource: source, since: "2026-10-20", until: "2026-10-22",
    userOriginals: { path: originals, own: 1, relay: 1, directories: ["/private/session-directory"], pendingBytes: 1 },
    artifact: [raw], opinion
  });
  assert.ok(brief.includes(original.split("\n").map((line) => `> ${line}`).join("\n")), "direct supplied wording stays verbatim");
  assert.ok(brief.includes(index.split("\n").map((line) => `> ${line}`).join("\n")));
  assert.match(brief, /索引性摘录.*每条最多 700 字.*不是完整原话/u);
  assert.match(brief, /尚未整理完/u);
  assert.match(brief, /日期范围仅按输入展示/u);
  assert.ok(brief.indexOf(original.split("\n")[0]) < brief.indexOf("你这感觉变成工程"));
  assert.ok(brief.indexOf("你这感觉变成工程") < brief.indexOf("real_dev_baseline"));
  assert.ok(brief.includes(path.join(ROOT, opinion)));
  assert.ok(brief.indexOf("real_dev_baseline") < brief.indexOf(path.join(ROOT, opinion)));
  assert.ok(!brief.includes("完全成功"));
  assert.ok(!brief.includes("PRIVATE_CONVERSATION_NOT_TO_READ"));
  assert.ok(!memory.inspected.includes(source));
  assert.ok(!memory.inspected.includes("/private/session-directory"));
});

test("raw attachments are bounded explicit files, not recursive data or claimed reads", (t) => {
  const artifacts = ["outputs/a.csv", "outputs", "outputs/binary.bin", "/external/missing.csv", "outputs/extra.csv"];
  const memory = memoryFiles(t, {
    [artifacts[0]]: "baseline,0.55\nours,0.48\n",
    "outputs/not-requested.csv": "NOT_REQUESTED_SECRET",
    [artifacts[2]]: "binary\0payload",
    [artifacts[4]]: "EXTRA_NOT_READ",
    ".dove/install/USER_ORIGINALS.md": `${"old excerpt\n".repeat(1000)}- 2026-10-22 · 本人 · 先回答有没有实质科研进展\n`
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, artifact: artifacts });
  assert.match(brief, /baseline,0.55/u);
  assert.ok(brief.includes(`来源：\`${path.join(ROOT, artifacts[0])}\`（全文，`));
  assert.match(brief, /不是文件；未附正文/u);
  assert.match(brief, /二进制内容，未展开/u);
  assert.match(brief, /缺失；未附正文/u);
  assert.match(brief, /超出本次展开数量，仅列路径/u);
  assert.match(brief, /先回答有没有实质科研进展/u);
  assert.match(brief, /末尾片段，读取字节/u);
  assert.ok(!brief.includes("NOT_REQUESTED_SECRET"));
  assert.ok(!brief.includes("EXTRA_NOT_READ"));
  assert.ok(!memory.inspected.includes(path.join(ROOT, artifacts[4])));
  assert.ok(!memory.inspected.includes(path.join(ROOT, "outputs/not-requested.csv")));
  assert.ok(memory.reads.every(({ length }) => length <= 8192));
});

test("watch summaries exclude explicit historical judgments and show latest config and scan", (t) => {
  const memory = memoryFiles(t, {
    [`${WATCH}/config.json`]: JSON.stringify({ source: "draft", keywords: ["mechanism"] }),
    [`${WATCH}/2026-10-15.json`]: digest([paper("2610.00001"), paper("2610.00002"), { ...paper("2610.00003"), line: "已写的中文一句话" }], "partial"),
    [`${WATCH}/2026-10-14.json`]: digest([paper("2610.00003"), paper("2610.00004v2")]),
    [`${WATCH}/2026-10-13.json`]: digest([paper("2610.00005"), paper("2610.00006")]),
    [`${WATCH}/2026-10-12.json`]: digest([paper("2610.99999", "old digest is not read")]),
    [`${WATCH}/impact-2026-10-01.md`]: "- 2610.00001 | 无关 | 不当作未判断\n- 2610.00004 | 撞题 | 已判断\n",
    [`${WATCH}/impact-2026-10-15.md`]: "- 2610.00005 | 可借用 | 已判断 | 方向 | 已有摘要\n",
    [`${RESEARCH}/rounds/001-brief.md`]: "作者：导师\n- 2610.00002 | 新基线 | 历史判断仍有效\n",
    [`${WATCH}/scan-2026-10-01.md`]: "older scan body",
    [`${WATCH}/scan-2026-10-15.md`]: "latest scan body stays at path"
  });
  const before = [...memory.files];
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, watch: true });
  assert.ok(brief.includes('"source":"draft"'));
  assert.match(brief, /检索状态：partial/u);
  assert.match(brief, /检索状态不是 done 的清单可能漏了论文/u);
  // The latest judgment is 2026-10-15: that day's digest is read in full, earlier ones only for what was never judged.
  assert.match(brief, /上次判断（2026-10-15）以来共有 1 份清单、1 篇未判断。下面按分数逐篇展开。/u);
  assert.ok(brief.includes(`清单：\`${WATCH}/2026-10-15.json\`（检索状态：partial）`), "digest source and retrieval status accompany the candidates");
  assert.ok(brief.includes("> 2610.00003 ·"));
  assert.ok(brief.includes("已写的中文一句话"));
  assert.ok(brief.includes("原始发表日期：2026-10-10"));
  assert.ok(brief.includes(`更早的清单中另有 2 篇未在已读记录中找到判断，来源 \`${WATCH}/\``), "2610.00006 and 2610.99999 were never judged");
  for (const id of ["2610.00001", "2610.00002", "2610.00004", "2610.00005", "2610.00006", "2610.99999"]) assert.ok(!brief.includes(id), id);
  assert.ok(brief.includes("scan-2026-10-15.md"));
  assert.ok(!brief.includes("scan-2026-10-01.md"));
  assert.ok(!brief.includes("latest scan body"));
  assert.ok(!memory.reads.some(({ file }) => file.includes("scan-")));
  assert.deepEqual([...memory.files], before);
});

test("bounded mentor and dashboard agree on linked/fullwidth exact labels and newer uncertain rows", (t) => {
  const ids = Array.from({ length: 7 }, (_, index) => `2610.${String(index + 1).padStart(5, "0")}`);
  const memory = memoryFiles(t, {
    [`${RESEARCH}/rounds/001-brief.md`]: ids.map((id) => `- ${id} | 无关 | 旧的正式判断`).join("\n"),
    [`${WATCH}/impact-2026-10-15.md`]: [
      "2610.00001 | 无关？待核实 | 需要复核",
      "1. | [\`arXiv:2610.00002v2\`](https://arxiv.org/abs/2610.00002) | **可借用** | A \\| B | 方向 | 一句话 |",
      "- 2610.00003 ｜ 新基线 ｜ 已确定",
      "- 2610.00004 | 未知 | 暂无结论",
      "- 2610.00005 | 无关 | 已核实",
      "- 2610.00006 | 撞题（暂定） | 还需核实",
      "- 2610.00007 | 无关? | 同文件较早的不确定判断",
      "- 2610.00007 | 撞题 | 新判断覆盖"
    ].join("\n"),
    [`${WATCH}/impact-2026-10-14.md`]: "- 2610.00001 | 无关 | 中间正式判断\n",
    [`${WATCH}/2026-10-15.json`]: digest(ids.map((id) => paper(id)))
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, watch: true });
  const fsOps = {
    ...memory.fsOps,
    lstatSync(file) { return { ...memory.fsOps.statSync(file), isSymbolicLink: () => false }; },
    readFileSync(file, encoding) { assert.ok(memory.files.has(file)); return encoding ? memory.files.get(file).toString(encoding) : memory.files.get(file); },
    readdirSync(directory) {
      const prefix = `${directory}/`;
      return [...new Set([...memory.files.keys()].filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length).split("/")[0]))];
    }
  };
  const impacts = parsePaperImpacts(ROOT, { fsOps });
  const pending = [ids[0], ids[3], ids[5]];
  assert.match(brief, /共有 1 份清单、3 篇未判断/u);
  for (const id of ids) {
    assert.equal(!impacts[id], pending.includes(id), id);
    assert.equal(brief.includes(`> ${id} ·`), pending.includes(id), id);
  }
  assert.equal(impacts[ids[1]].note, "A | B");
  assert.ok(memory.reads.every(({ file, length }) => length <= (file.endsWith(".json") ? 262144 : 65536)));
});

test("watch judgments from conflicting stages stay open regardless of file enumeration order", (t) => {
  const memory = memoryFiles(t, {
    [`${RESEARCH}/rounds/004-stage4b-brief.md`]: "- 2610.00001 | 无关 | B\n- 2610.00002 | 新基线 | B\n",
    [`${RESEARCH}/rounds/004-stage4a-brief.md`]: "- 2610.00001 | 新基线 | A\n",
    [`${WATCH}/2026-10-15.json`]: digest([paper("2610.00001"), paper("2610.00002")])
  });
  for (const reverse of [false, true]) {
    const fsOps = { ...memory.fsOps, readdirSync(file) {
      const names = memory.fsOps.readdirSync(file);
      return reverse ? names.reverse() : names;
    } };
    const brief = renderMentorBrief(ROOT, { fsOps, watch: true });
    assert.match(brief, /> 2610\.00001 ·/u);
    assert.doesNotMatch(brief, /> 2610\.00002 ·/u);
  }
});

test("watch bounds summaries and marks incomplete history, oversized or malformed digests", (t) => {
  const memory = memoryFiles(t, {
    [`${RESEARCH}/rounds/001-brief.md`]: `${"old material\n".repeat(10000)}- 2610.00001 | 可借用 | saved at the end\n`,
    [`${WATCH}/2026-10-15.json`]: digest(Array.from({ length: 12 }, (_, index) => ({ ...paper(`2610.${String(index + 1).padStart(5, "0")}`), abstract: "据摘要说明".repeat(300) }))),
    [`${WATCH}/2026-10-14.json`]: "{broken JSON",
    [`${WATCH}/2026-10-13.json`]: digest([{ ...paper("2610.99998"), abstract: "x".repeat(300000) }])
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  assert.match(brief, /待核对历史/u);
  assert.match(brief, /JSON 无法解析/u);
  assert.match(brief, /超过 256 KiB/u);
  assert.match(brief, /还没有保存过追踪判断；共有 3 份清单、11 篇未判断/u);
  assert.equal((brief.match(/> 原始发表日期：/gu) ?? []).length, 8);
  assert.ok(!brief.includes("2610.00001"), "judgment at the end of an old long brief remains usable");
  assert.match(brief, /其余 3 篇（编号 · 标题 · 检索线索）：\n- 2610\.00010 · Paper 2610\.00010 · 检索线索：未记录\n- 2610\.00011 · /u, "papers past the first eight still get one line");
  assert.ok(!brief.includes("> 2610.00010 ·"));
  assert.ok(memory.reads.every(({ file, length }) => length <= (file.endsWith(".json") ? 262144 : 65536)));
});

test("unreadable earlier digests retain their paths and unknown pending coverage", (t) => {
  const earlier = ["2026-10-09.json", "2026-10-08.json", "2026-10-07.json"];
  const memory = memoryFiles(t, {
    [`${WATCH}/impact-2026-10-10.md`]: "- 2610.00001 | 无关 | 已判断\n",
    [`${WATCH}/2026-10-11.json`]: digest([paper("2610.00002")]),
    [`${WATCH}/${earlier[0]}`]: "{broken JSON",
    [`${WATCH}/${earlier[1]}`]: digest([{ ...paper("2610.99998"), abstract: "x".repeat(300000) }]),
    [`${WATCH}/${earlier[2]}`]: digest([paper("2610.99997")])
  });
  const open = memory.fsOps.openSync;
  memory.fsOps.openSync = (file, flags) => {
    if (file === path.join(ROOT, WATCH, earlier[2])) throw Object.assign(new Error("unreadable digest"), { code: "EACCES" });
    return open(file, flags);
  };
  const before = [...memory.files];
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, watch: true });
  for (const name of earlier) {
    const line = brief.split("\n").find((text) => text.startsWith(`- 更早清单：\`${WATCH}/${name}\``));
    assert.ok(line, `${name}: retain the failed source`);
    assert.ok(line.includes("未判断项未知"), `${name}: unknown is not empty coverage`);
  }
  assert.ok(brief.includes("> 2610.00002 ·"), "readable current candidates remain available");
  assert.ok(!brief.includes("2610.99997"));
  assert.deepEqual([...memory.files], before);
  assert.ok(memory.reads.every(({ file, length }) => length <= (file.endsWith(".json") ? 262144 : 65536)));
});

test("unjudged papers since the last judgment are ranked across digests, the rest one line each", (t) => {
  const scored = (id, score, reasons = []) => ({ ...paper(id), score, reasons });
  const memory = memoryFiles(t, {
    [`${WATCH}/impact-2026-10-10.md`]: "- 2610.00013 | 无关 | 已判断\n",
    [`${WATCH}/2026-10-14.json`]: digest([scored("2610.00001", 3), scored("2610.00002v3", 9, ["引用了近邻论文 2306.03642"])]),
    [`${WATCH}/2026-10-12.json`]: digest([scored("2610.00002v2", 100), scored("2610.00003", 12), ...Array.from({ length: 7 }, (_, index) => scored(`2610.0010${index}`, 1, ["标题含 garment"]))]),
    [`${WATCH}/2026-10-10.json`]: digest([scored("2610.00011", 3)]),
    [`${WATCH}/2026-10-08.json`]: digest([scored("2610.00012", 20), scored("2610.00013", 20)])
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 9, 20, 9) });
  assert.match(brief, /上次判断追踪结果是 2026-10-10，已满一周/u);
  assert.match(brief, /上次判断（2026-10-10）以来共有 3 份清单、11 篇未判断。下面按分数展开前 8 篇，其余每篇一行/u, "the judgment day's own digest is included");
  const expanded = [...brief.matchAll(/^> (2610\.\d{5}) ·/gmu)].map((match) => match[1]);
  assert.deepEqual(expanded, ["2610.00003", "2610.00002", "2610.00001", "2610.00011", "2610.00100", "2610.00101", "2610.00102", "2610.00103"], "canonical ids use the newest digest, ranked by score, date, then original order");
  assert.ok(brief.includes(`来源：${path.join(ROOT, WATCH, "2026-10-14.json")}`));
  assert.equal((brief.match(/^- 2610\.\d{5} · .* · 检索线索：标题含 garment$/gmu) ?? []).length, 3);
  assert.match(brief, /更早的清单中另有 1 篇未在已读记录中找到判断/u, "2610.00012 from before the judgment; 2610.00013 was judged");
  assert.ok(!brief.includes("2610.00012"));
});

test("watch attachments follow the seven-day schedule or explicit watch, not user wording", async (t) => {
  const cases = [
    { name: "no saved impact", last: null, included: true },
    { name: "six days", last: "2026-10-25", included: false },
    { name: "seven days", last: "2026-10-24", included: true },
    { name: "explicit watch before due", last: "2026-10-25", watch: true, included: true },
    { name: "watch false before due", last: "2026-10-25", watch: false, included: false },
    { name: "watch false when due", last: "2026-10-24", watch: false, included: true }
  ];
  for (const item of cases) await t.test(item.name, (t) => {
    const digestFile = path.join(ROOT, WATCH, "2026-10-30.json");
    const memory = memoryFiles(t, {
      ...(item.last ? { [`${WATCH}/impact-${item.last}.md`]: "- 2610.00001 | 无关 | 已判断\n" } : {}),
      [`${WATCH}/2026-10-30.json`]: digest([paper("2610.00002")])
    });
    const before = [...memory.files];
    for (const original of ["只核对给定结果，不做完整追踪。\n保留  空格。", "请完整追踪，并修正 keywords。\n保留  空格。"]) {
      memory.reads.length = 0;
      const brief = renderMentorBrief(ROOT, {
        fsOps: memory.fsOps, now: new Date(2026, 9, 31, 9),
        ...(item.watch === undefined ? {} : { watch: item.watch }),
        trigger: original, userOriginal: original
      });
      assert.equal(brief.includes("> 2610.00002 ·"), item.included);
      assert.equal(memory.reads.some(({ file }) => file === digestFile), item.included, "omitted material is not read");
      assert.ok(brief.includes(original.split("\n").map((line) => `> ${line}`).join("\n")), "user wording passes through verbatim");
      if (item.last) assert.ok(brief.includes(`上次判断追踪结果是 ${item.last}`));
      if (!item.included) assert.ok(brief.includes("dove mentor brief --watch"), "early attachment remains available");
      assert.deepEqual([...memory.files], before, "the renderer never writes research or derived records");
    }
  });
});

test("mentor material pointers preserve source access and long-term-intent triggers", (t) => {
  const memory = memoryFiles(t, {
    [`${RESEARCH}/MENTOR_NOTES.md`]: "## 长期意图（2026-10-10）\n### 核心需求\n- 写可改的程序\n",
    [`${RESEARCH}/rounds/001-brief.md`]: "Author: mentor\n",
    [`${RESEARCH}/rounds/001-result.md`]: "判定：未兑现\n"
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 9, 26, 9) });
  assert.match(brief, /这是附件的范围，不是你能读的范围：判断要用到时，按路径读全文，读结果文件里链接的原始输出和失败样例；第 5 个以后的文件只列了路径，同样按需去读。主会话一个原始结果都没给、你按路径也找不到时，才写证据不足。/u);
  assert.doesNotMatch(brief, /不追读文件中的路径/u);
  assert.match(brief, /长期意图对照信号（最近一次为 2026-10-10（16 天前））/u);
  assert.match(brief, /按既有计数尚未到期/u);
  assert.ok(brief.includes("来源为 MENTOR_NOTES.md、轮次结果与 USER_ORIGINALS.md"));
  assert.ok(brief.includes("其他有界判断只处理本次需要的部分"));
});

test("the long-term intent comparison comes due by rounds, not calendar days", (t) => {
  const notesFile = `${RESEARCH}/MENTOR_NOTES.md`;
  const resultFile = `${RESEARCH}/rounds/001-result.md`;
  const memory = memoryFiles(t, {
    [notesFile]: "## 长期意图（2026-10-10）\n最近对照。",
    [`${RESEARCH}/rounds/001-brief.md`]: "Author: mentor\n",
    [resultFile]: "判定：未兑现\n"
  }, { [resultFile]: Date.parse("2026-10-11T12:00:00") });
  const due = () => renderMentorBrief(ROOT, { fsOps: memory.fsOps }).includes("长期意图对照到期");
  assert.equal(due(), false, "one round since the comparison");
  memory.files.set(path.join(ROOT, notesFile), Buffer.from("## 长期意图\n无日期。"));
  assert.equal(due(), true, "an undated comparison is due");
  memory.files.set(path.join(ROOT, notesFile), Buffer.from(`${"历史。\n".repeat(20000)}\n## 长期意图（2026-10-10）\n最近对照。`));
  memory.files.set(path.join(ROOT, resultFile), Buffer.from("判定：方法取舍（放弃类别分支）\n"));
  assert.equal(due(), true, "a method decision since the comparison");
  memory.files.set(path.join(ROOT, RESEARCH, "rounds/001-check-result.md"), Buffer.from("判定：兑现\n"));
  assert.match(renderMentorBrief(ROOT, { fsOps: memory.fsOps }), /有 1 轮结果，其中 1 轮含方法取舍/u);
});

test("tracking guidance reflects the saved source and never treats broken configuration as adopted", (t) => {
  const file = path.join(ROOT, WATCH, "config.json");
  const memory = memoryFiles(t);
  const render = () => renderMentorBrief(ROOT, { fsOps: memory.fsOps });
  assert.ok(render().includes("配置来源未确认（缺失）"));
  for (const source of ["draft", "mentor", "user"]) {
    memory.files.set(file, Buffer.from(JSON.stringify({ source, keywords: ["mechanism"] })));
    const brief = render();
    assert.ok(brief.includes(source === "draft" ? "配置来源未确认（draft 初稿）" : `配置来源：${source}（已保存）`));
    assert.ok(brief.includes(`> ${memory.files.get(file).toString()}`), "the saved configuration excerpt stays sourced");
  }
  for (const [text, state] of [
    ["{broken JSON", "来源未确认或 JSON 无法解析"],
    [JSON.stringify({ source: "other", keywords: [] }), "来源未确认或 JSON 无法解析"],
    [JSON.stringify({ source: "mentor", keywords: ["x".repeat(9000)] }), "读取不完整"]
  ]) {
    memory.files.set(file, Buffer.from(text));
    assert.ok(render().includes(`配置来源未确认（${state}）`));
    assert.equal(memory.reads.filter((read) => read.file === file).at(-1).length, Math.min(8192, Buffer.byteLength(text)));
  }
});

test("an opinion stays a path attachment that reports its author and length without blocking the call", (t) => {
  const file = "notes/executor-opinion.md";
  const author = "作者：执行者\n";
  const opinion = `${author}${"观".repeat(1000 - Array.from(author).length)}`;
  const memory = memoryFiles(t, { [file]: opinion });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, opinion: file });
  assert.ok(brief.includes(path.join(ROOT, file)));
  assert.ok(brief.includes("作者：执行者"));
  assert.ok(brief.includes("约 1000 字"));
  assert.ok(!brief.includes("观观观"), "opinion body is not copied into the call");
  const target = path.join(ROOT, file);
  memory.files.set(target, Buffer.from(`${opinion}${"多".repeat(2000)}`));
  assert.ok(renderMentorBrief(ROOT, { fsOps: memory.fsOps, opinion: file }).includes("超过 4 KiB"));
  memory.files.set(target, Buffer.from("Unattributed advice"));
  assert.ok(renderMentorBrief(ROOT, { fsOps: memory.fsOps, opinion: file }).includes("未署名"));
  memory.files.set(target, Buffer.from("**Author**: Executor\nA labeled opinion."));
  assert.ok(renderMentorBrief(ROOT, { fsOps: memory.fsOps, opinion: file }).includes("作者：Executor"));
  assert.throws(() => renderMentorBrief(ROOT, { fsOps: memory.fsOps, opinion: "missing-opinion.md" }), /意见文件缺失/u);
});

test("long notes omit mentor-side compaction prompts, and the brief lists the practice corrections", (t) => {
  const notesFile = `${RESEARCH}/MENTOR_NOTES.md`;
  const memory = memoryFiles(t, {
    [notesFile]: `## 长期意图（2026-10-20）\n### 核心需求\n- 写可改的程序\n${"历史判断。\n".repeat(16000)}`,
    [`${RESEARCH}/PRACTICE.md`]: "- 2026-10-25 · 写稿和图 · 原话：“查不出自己的行话” · 错在哪：只自查 · 以后：交付前冷读\n- 2026-10-24 · 写稿和图 · 原话：“摘要堆数字” · 以后：先讲发现\n"
  });
  const brief = renderMentorBrief(ROOT, { fsOps: memory.fsOps, now: new Date(2026, 9, 26, 9) });
  assert.doesNotMatch(brief, /导师笔记整理信号|整理后的导师笔记/u);
  assert.match(brief, /做法更正（\.dove\/research\/PRACTICE\.md，共 2 条，最近 10 条原始记录如下）/u);
  assert.match(brief, /2026-10-25 · 写稿和图 · 原话：“查不出自己的行话” · 错在哪：只自查 · 以后：交付前冷读/u);
  assert.match(brief, /全文见 \.dove\/research\/PRACTICE\.md；核对这次及下一步工作有没有真的因此改变/u);
});
