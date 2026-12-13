import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ACTIVITY_BUCKET_MS, ACTIVITY_INDEX_PATH, piSessionsDirectory, readActivity, refreshActivity, refreshUserOriginals, sessionDirectories, USER_ORIGINALS_INDEX_PATH, USER_ORIGINALS_PATH } from "../src/core/user-originals.mjs";

const encode = (value) => value.replace(/[^A-Za-z0-9]/gu, "-");
const user = (cwd, time, content, extra = {}) => JSON.stringify({ type: "user", cwd, timestamp: time, message: { role: "user", content }, ...extra });

function fixture(t, name = "transit-study") {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-originals-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "home");
  const project = path.join(base, name);
  const directory = path.join(home, ".claude/projects", encode(project));
  fs.mkdirSync(project);
  fs.mkdirSync(directory, { recursive: true });
  return { base, home, project, directory };
}

test("only the exact encoded root is scanned, with relays marked and noise left out", (t) => {
  const { base, home, project, directory } = fixture(t);
  const otherProject = path.join(base, "elsewhere", "transit-study");
  const sameBasename = path.join(home, ".claude/projects", encode(otherProject));
  const unrelated = path.join(home, ".claude/projects", "-home-someone-else");
  for (const other of [sameBasename, unrelated]) {
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "cccccccc-1.jsonl"), `${user(project, "2026-09-01T00:00:00Z", "即使 cwd 相同也不能读取其他来源目录")}\n`);
  }
  fs.writeFileSync(path.join(directory, "aaaaaaaa-1.jsonl"), `${user(project, "2026-09-06T16:05:00Z", "如果只给了几天的时刻表需不需要训练一个新模型")}\n`);
  fs.writeFileSync(path.join(directory, "bbbbbbbb-1.jsonl"), [
    user(project, "2026-10-04T10:00:00Z", "主会话 Claude，转达用户新要求：只推理，不训练"),
    user(project, "2026-10-04T10:01:00Z", "This session is being continued from a previous conversation."),
    user(project, "2026-10-04T10:02:00Z", [{ type: "tool_result", content: "工具输出不算" }]),
    user(project, "2026-10-04T10:03:00Z", "子任务里的话不算", { isSidechain: true }),
    user(project, "2026-10-04T10:03:00Z", "系统注入的话不算", { isMeta: true }),
    user(project, "2026-10-04T10:03:00Z", "压缩摘要里的话不算", { isCompactSummary: true }),
    user(project, "2026-10-04T10:04:00Z", "继续"),
    user(project, "2026-10-04T10:05:00Z", [{ type: "text", text: "记住不要把公交线路写死，而是要让模型学会识别班次" }]),
    user(project, "2026-10-04T10:06:00Z", "<command-message>dove.notes</command-message><command-args>斜杠命令里亲自输入的研究要求也应保留</command-args>"),
    user(project, "2026-11-29T05:21:44.636Z", "<local-command-stdout>Set model to `fixture-model`</local-command-stdout>", { uuid: "fixture-local-output", isSidechain: false }),
    ""
  ].join("\n"));
  assert.deepEqual(sessionDirectories(project, { home }), [directory]);
  const result = refreshUserOriginals(project, { home });
  assert.deepEqual([result.own, result.relay, result.directories], [4, 1, [directory]]);
  const text = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  assert.ok(text.indexOf("需不需要训练") < text.indexOf("让模型学会识别班次"), "entries are in time order across sessions");
  assert.match(text, /转述 · 主会话 Claude/u);
  assert.match(text, /本人 · 斜杠命令里亲自输入/u);
  assert.match(text, /本人 · 继续/u);
  assert.doesNotMatch(text, /短消息|只计数/u);
  assert.doesNotMatch(text, /工具输出不算|子任务里的话不算|系统注入的话不算|压缩摘要里的话不算|previous conversation|其他来源目录|fixture-model|<local-command-stdout>/u);
});

test("encoding collisions still require each record to have an absolute cwd within this root", (t) => {
  const { base, home, project, directory } = fixture(t);
  const collision = path.join(base, "transit_study");
  assert.equal(encode(collision), encode(project));
  const file = path.join(directory, "aaaaaaaa-collision.jsonl");
  fs.writeFileSync(file, [
    user(project, "2026-10-01T00:00:00Z", "当前项目本人的长期研究要求"),
    user(path.join(project, "experiments"), "2026-10-01T00:01:00Z", "项目子目录里的原话也应收录"),
    user(collision, "2026-10-01T00:02:00Z", "编码相同的另一个项目绝不能混入"),
    user(`${project}-other`, "2026-10-01T00:03:00Z", "名称前缀相同的相邻项目不能混入"),
    user(base, "2026-10-01T00:04:00Z", "父目录下的记录不属于这个项目"),
    user(undefined, "2026-10-01T00:05:00Z", "缺少工作目录的记录不能采信"),
    user("transit-study", "2026-10-01T00:06:00Z", "相对工作目录的记录不能采信"),
    user(null, "2026-10-01T00:07:00Z", "空工作目录的记录不能采信"),
    user(collision, "2026-10-01T00:08:00Z", "主会话 Claude，转达其他项目的用户要求"),
    user(undefined, "2026-10-01T00:09:00Z", "继续"),
    ""
  ].join("\n"));
  const result = refreshUserOriginals(project, { home });
  assert.deepEqual([result.own, result.relay, result.pendingBytes], [2, 0, 0]);
  const text = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  assert.match(text, /当前项目本人的长期研究要求/u);
  assert.match(text, /项目子目录里的原话也应收录/u);
  assert.doesNotMatch(text, /短消息/u);
  assert.doesNotMatch(text, /不能|不属于|其他项目/u);
  const index = JSON.parse(fs.readFileSync(path.join(project, USER_ORIGINALS_INDEX_PATH), "utf8"));
  assert.equal(index.files[file].offset, fs.statSync(file).size, "rejected records are consumed without entering the cache");
  assert.equal(index.files[file].entries.length, 2);
});

for (const invalid of ["legacy", "schema", "old-projection", "root"]) {
  test(`${invalid} indexes are discarded before a zero-budget refresh, including deleted-source pollution`, (t) => {
    const { base, home, project, directory } = fixture(t);
    const file = path.join(directory, "aaaaaaaa-current.jsonl");
    const deleted = path.join(directory, "bbbbbbbb-deleted.jsonl");
    fs.writeFileSync(file, `${user(project, "2026-10-01T00:00:00Z", "真实来源必须从头重新核验并收录")}\n`);
    fs.writeFileSync(deleted, `${user(project, "2026-10-01T00:01:00Z", "旧版本尚未核验过归属的会话内容")}\n`);
    refreshUserOriginals(project, { home });
    const indexFile = path.join(project, USER_ORIGINALS_INDEX_PATH);
    const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    for (const item of Object.values(index.files)) {
      item.entries = [{ time: "2026-09-01T00:00", session: "polluted", kind: "own", text: "旧缓存污染不得被保留或者复活" }];
      item.short = 77;
    }
    if (invalid === "legacy") { delete index.schema; delete index.root; }
    if (invalid === "schema") index.schema = -1;
    if (invalid === "old-projection") index.schema = 1;
    if (invalid === "root") index.root = path.join(base, "elsewhere", "transit-study");
    fs.writeFileSync(indexFile, JSON.stringify(index));
    fs.writeFileSync(path.join(project, USER_ORIGINALS_PATH), "旧缓存污染不得被保留或者复活\n");
    fs.unlinkSync(deleted);

    const deferred = refreshUserOriginals(project, { home, budgetMs: 0 });
    assert.deepEqual([deferred.own, deferred.relay, deferred.pendingBytes], [0, 0, fs.statSync(file).size]);
    const reset = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    assert.equal(reset.schema, 2);
    assert.equal(reset.root, project);
    assert.deepEqual(reset.files, { [file]: { revision: 1, offset: 0, entries: [] } });
    const empty = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
    assert.doesNotMatch(empty, /污染|旧版本|短消息/u);

    const done = refreshUserOriginals(project, { home });
    assert.deepEqual([done.own, done.pendingBytes], [1, 0], "old offsets must not skip unverified live records");
    const text = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
    assert.match(text, /真实来源必须从头重新核验并收录/u);
    assert.doesNotMatch(text, /污染|旧版本/u);
  });
}

test("current root-verified cache keeps deleted sessions but never retains entries from another source directory", (t) => {
  const { base, home, project, directory } = fixture(t);
  const file = path.join(directory, "aaaaaaaa-deleted.jsonl");
  fs.writeFileSync(file, [
    user(project, "2026-10-01T00:00:00Z", "本项目核验过的用户原话在会话删除后仍应保留"),
    user(project, "2026-10-01T00:01:00Z", "主会话 Claude，转达用户要求：同项目转述也应保留"),
    user(project, "2026-10-01T00:02:00Z", "继续"),
    ""
  ].join("\n"));
  refreshUserOriginals(project, { home });
  const indexFile = path.join(project, USER_ORIGINALS_INDEX_PATH);
  const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  const otherHome = path.join(base, "other-home");
  const outside = [
    path.join(home, ".claude/projects", encode(path.join(base, "elsewhere", "transit-study")), "bbbbbbbb.jsonl"),
    path.join(otherHome, ".claude/projects", encode(project), "cccccccc.jsonl"),
    path.join(directory, "nested", "dddddddd.jsonl")
  ];
  for (const foreign of outside) index.files[foreign] = { offset: 100, entries: [{ time: "2026-09-01T00:00", session: "foreign", kind: "own", text: "外目录缓存不得在末尾保留" }], short: 99 };
  fs.writeFileSync(indexFile, JSON.stringify(index));
  fs.unlinkSync(file);
  fs.rmdirSync(directory);

  const kept = refreshUserOriginals(project, { home, budgetMs: 0 });
  assert.deepEqual([kept.own, kept.relay, kept.pendingBytes, kept.directories], [2, 1, 0, []]);
  const text = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  assert.match(text, /本项目核验过的用户原话/u);
  assert.match(text, /本人 · 继续/u);
  assert.doesNotMatch(text, /短消息|只计数/u);
  assert.doesNotMatch(text, /外目录缓存/u);
  assert.deepEqual(JSON.parse(fs.readFileSync(indexFile, "utf8")).files, { [file]: index.files[file] });
  assert.equal(refreshUserOriginals(project, { home: otherHome, budgetMs: 0 }).own, 0, "a different HOME is not the verified source directory");
});

test("collection revisions rescan unchanged sources without discarding verified words from missing sessions", (t) => {
  const { home, project, directory } = fixture(t);
  const file = path.join(directory, "aaaaaaaa-readable.jsonl");
  const deleted = path.join(directory, "bbbbbbbb-deleted.jsonl");
  const words = ["这一条长原话在旧采集规则下已经存在", "说人话", "继续", "ok", "é"];
  fs.writeFileSync(file, `${words.map((text, index) => user(project, `2026-11-23T10:0${index}:00Z`, text, { uuid: `input-${index}` })).join("\n")}\n`);
  fs.writeFileSync(deleted, `${user(project, "2026-11-22T10:00:00Z", "源会话消失后仍应保留的已核验长原话")}\n`);
  refreshUserOriginals(project, { home });
  const indexFile = path.join(project, USER_ORIGINALS_INDEX_PATH);
  const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  const archived = index.files[deleted].entries;
  for (const item of Object.values(index.files)) {
    delete item.revision;
    item.short = 0;
  }
  index.files[file].entries = index.files[file].entries.slice(0, 1);
  index.files[file].short = words.length - 1;
  fs.writeFileSync(indexFile, JSON.stringify(index));
  fs.unlinkSync(deleted);
  const original = { body: fs.readFileSync(file, "utf8"), size: fs.statSync(file).size, mtime: fs.statSync(file).mtimeMs };
  const activityFile = path.join(project, ACTIVITY_INDEX_PATH);
  const activity = fs.readFileSync(activityFile, "utf8");

  const deferred = refreshUserOriginals(project, { home, budgetMs: 0 });
  assert.deepEqual([deferred.own, deferred.pendingBytes], [2, original.size]);
  const waiting = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  assert.equal(waiting.schema, 2, "the structure/provenance schema is not a collection revision");
  assert.deepEqual(waiting.files[deleted].entries, archived);
  assert.equal(waiting.files[file].revision, undefined, "deferred old entries are not claimed as rescanned");
  assert.ok(Object.values(waiting.files).every((item) => !Object.hasOwn(item, "short")));

  const positions = [];
  const fsOps = { ...fs, readSync(fd, buffer, offset, length, position) {
    positions.push(position);
    return fs.readSync(fd, buffer, offset, length, position);
  } };
  const done = refreshUserOriginals(project, { home, fsOps });
  assert.deepEqual([done.own, done.pendingBytes], [words.length + 1, 0]);
  assert.equal(positions[0], 0, "old offset and seen identities must not skip short inputs");
  const fresh = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  assert.equal(fresh.files[file].revision, 1);
  assert.equal(fresh.files[file].offset, original.size);
  assert.deepEqual(fresh.files[file].entries.map((entry) => entry.text), words);
  assert.deepEqual(fresh.files[deleted].entries, archived);
  assert.equal(fresh.files[deleted].revision, undefined, "a missing source was preserved, not reverified");
  assert.ok(Object.values(fresh.files).every((item) => !Object.hasOwn(item, "short")));
  const markdown = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  for (const text of [...words, archived[0].text]) assert.equal(markdown.split(`本人 · ${text}`).length - 1, 1);
  assert.doesNotMatch(markdown, /短消息|只计数/u);
  const reads = positions.length;
  assert.equal(refreshUserOriginals(project, { home, fsOps }).own, done.own);
  assert.equal(positions.length, reads, "the collection revision is applied once, not on every refresh");
  assert.deepEqual(JSON.parse(fs.readFileSync(indexFile, "utf8")), fresh);
  assert.equal(fs.readFileSync(activityFile, "utf8"), activity, "activity offsets, counts and historical marks are independent");
  assert.deepEqual({ body: fs.readFileSync(file, "utf8"), size: fs.statSync(file).size, mtime: fs.statSync(file).mtimeMs }, original);
});

for (const outcome of ["completed", "source disappeared"]) {
  test(`partial collection revisions preserve verified originals: ${outcome}`, (t) => {
    const { home, project, directory } = fixture(t);
    const file = path.join(directory, "aaaaaaaa-rescan.jsonl");
    const waitingFile = path.join(directory, "bbbbbbbb-waiting.jsonl");
    const repeated = "两次独立输入的相同原文都已通过来源核验";
    const words = [repeated, "继续", "说人话", repeated];
    const lines = words.map((text, index) => `${user(project, `2026-11-23T10:0${index}:00Z`, text, { uuid: `input-${index}` })}\n`);
    fs.writeFileSync(file, lines.join(""));
    fs.writeFileSync(waitingFile, `${user(project, "2026-11-22T10:00:00Z", "轮到它之前预算已耗尽的另一份已核验原文")}\n`);
    fs.utimesSync(waitingFile, new Date(0), new Date(0));
    refreshUserOriginals(project, { home });
    const indexFile = path.join(project, USER_ORIGINALS_INDEX_PATH);
    const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    for (const item of Object.values(index.files)) { delete item.revision; item.short = 0; }
    index.files[file].entries = [index.files[file].entries[0], index.files[file].entries[3]];
    index.files[file].short = 2;
    fs.writeFileSync(indexFile, JSON.stringify(index));
    const oldEntries = index.files[file].entries;
    const oldWaiting = index.files[waitingFile].entries;
    const original = { body: fs.readFileSync(file, "utf8"), size: fs.statSync(file).size, mtime: fs.statSync(file).mtimeMs };
    const firstPart = Buffer.byteLength(lines.slice(0, 2).join(""));
    let clock = 1000;
    t.mock.method(Date, "now", () => clock);
    const partialFs = { ...fs, readSync(fd, buffer, offset, length, position) {
      const count = fs.readSync(fd, buffer, offset, Math.min(length, firstPart), position);
      clock += 20;
      return count;
    } };
    const partial = refreshUserOriginals(project, { home, fsOps: partialFs, budgetMs: 10 });
    assert.equal(partial.own, 3, "old excerpts stay visible even when their replacement is partially scanned");
    assert.equal(partial.pendingBytes, original.size - firstPart + fs.statSync(waitingFile).size);
    const staged = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    assert.deepEqual(staged.files[file].entries, oldEntries);
    assert.equal(staged.files[file].revision, undefined);
    assert.deepEqual(staged.files[file].rescan.entries.map((entry) => entry.text), words.slice(0, 2));
    assert.equal(staged.files[file].rescan.offset, firstPart);
    assert.equal(staged.files[file].rescan.revision, 1);
    assert.deepEqual(staged.files[waitingFile].entries, oldWaiting);
    assert.equal(staged.files[waitingFile].revision, undefined, "a source not reached within the budget is not invalidated");
    assert.ok(Object.values(staged.files).every((item) => !Object.hasOwn(item, "short")));
    const markdown = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
    assert.equal(markdown.split(`本人 · ${repeated}`).length - 1, 2, "identical real inputs are not collapsed or duplicated by a merge");
    assert.match(markdown, /未整理/u);

    if (outcome === "source disappeared") fs.unlinkSync(file);
    const positions = [];
    const fsOps = { ...fs, readSync(fd, buffer, offset, length, position) {
      positions.push(position);
      return fs.readSync(fd, buffer, offset, length, position);
    } };
    const done = refreshUserOriginals(project, { home, fsOps });
    const final = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    assert.equal(done.own, outcome === "completed" ? 5 : 3);
    if (outcome === "completed") {
      assert.equal(positions[0], firstPart, "the pending replacement resumes its own offset and identities");
      assert.deepEqual(final.files[file].entries.map((entry) => entry.text), words);
      assert.equal(final.files[file].revision, 1);
      assert.equal(Object.hasOwn(final.files[file], "rescan"), false);
      assert.deepEqual({ body: fs.readFileSync(file, "utf8"), size: fs.statSync(file).size, mtime: fs.statSync(file).mtimeMs }, original);
    } else {
      assert.deepEqual(final.files[file], staged.files[file], "a vanished source keeps both its verified originals and unfinished replacement without claiming a recheck");
    }
    const reads = positions.length;
    assert.equal(refreshUserOriginals(project, { home, fsOps }).own, done.own);
    assert.equal(positions.length, reads);
    assert.deepEqual(JSON.parse(fs.readFileSync(indexFile, "utf8")), final);
  });
}

test("incremental scans resume at the saved offset and sort appended words across sessions", (t) => {
  const { home, project, directory } = fixture(t);
  const file = path.join(directory, "aaaaaaaa-growing.jsonl");
  fs.writeFileSync(file, `${user(project, "2026-10-03T00:00:00Z", "第三条原话先存在于持续增长的会话中")}\n`);
  fs.writeFileSync(path.join(directory, "bbbbbbbb-fixed.jsonl"), `${user(project, "2026-10-02T00:00:00Z", "第二条原话存在于另一个未改变的会话中")}\n`);
  assert.equal(refreshUserOriginals(project, { home }).own, 2);
  const start = fs.statSync(file).size;
  fs.appendFileSync(file, [
    user(project, "2026-10-01T00:00:00Z", "第一条原话后追加但时间最早应排在最前"),
    user(project, "2026-10-04T00:00:00Z", "第四条原话最后追加且时间最晚应排在最后"),
    ""
  ].join("\n"));
  const positions = [];
  const fsOps = { ...fs, readSync(fd, buffer, offset, length, position) {
    positions.push(position);
    return fs.readSync(fd, buffer, offset, length, position);
  } };
  const result = refreshUserOriginals(project, { home, fsOps });
  assert.deepEqual([result.own, result.pendingBytes], [4, 0]);
  assert.equal(positions[0], start);
  assert.ok(positions.every((position) => position >= start), "unchanged files and previously scanned bytes are not rescanned");
  const text = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  const locations = ["第一条原话", "第二条原话", "第三条原话", "第四条原话"].map((label) => text.indexOf(label));
  assert.ok(locations.every((location, index) => location >= 0 && (index === 0 || location > locations[index - 1])));
  const reads = positions.length;
  assert.equal(refreshUserOriginals(project, { home, fsOps }).own, 4);
  assert.equal(positions.length, reads, "a fully indexed session is not read again");
});

test("huge tool and image lines are skipped and a time budget defers the rest to the next call", (t) => {
  const { home, project, directory } = fixture(t, "big-study");
  const image = user(project, "2026-10-01T00:00:00Z", [{ type: "text", text: "x".repeat(600 << 10) }]);
  fs.writeFileSync(path.join(directory, "dddddddd-1.jsonl"), `${image}\n${user(project, "2026-10-02T00:00:00Z", "我们要的是跑完一整条公交线路")}\n`);
  const deferred = refreshUserOriginals(project, { home, budgetMs: 0 });
  assert.equal(deferred.own, 0);
  assert.ok(deferred.pendingBytes > 0);
  assert.match(fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8"), /未整理/u);
  const done = refreshUserOriginals(project, { home });
  assert.deepEqual([done.own, done.pendingBytes], [1, 0]);
  assert.doesNotMatch(fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8"), /xxxx/u);
});

test("queued human delivery is collected once across incremental scans and never reads rendered wrappers", (t) => {
  const { base, home, project, directory } = fixture(t);
  const file = path.join(directory, "aaaaaaaa-queued.jsonl");
  const prompt = "这是真实的排队输入，必须保留实际正文而不是包装。";
  const queued = (id, text = prompt, extra = {}, record = {}) => ({
    type: "attachment", uuid: `event-${id}`, timestamp: "2026-11-23T19:19:46.309Z", cwd: project, isSidechain: false,
    attachment: { type: "queued_command", prompt: text, source_uuid: `input-${id}`, delivery_id: `delivery-${id}`, commandMode: "prompt", origin: { kind: "human" }, humanTurn: true, ...extra },
    rendered: [{ content: "<system-reminder>RENDERED_WRAPPER_NOT_ORIGINAL</system-reminder>" }], renderedRole: "system", ...record
  });
  const append = (records) => fs.appendFileSync(file, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  append([
    { type: "queue-operation", operation: "enqueue", content: prompt, cwd: project, uuid: "input-first" },
    { type: "queue-operation", operation: "remove", content: prompt, cwd: project, uuid: "input-first" },
    queued("first"), queued("short", "继续"),
    queued("unknown", "UNKNOWN_ORIGIN_NOT_ORIGINAL", { origin: { kind: "unknown" } }),
    queued("no-origin", "ABSENT_ORIGIN_NOT_ORIGINAL", { origin: undefined }),
    queued("auto", "NON_HUMAN_NOT_ORIGINAL", { humanTurn: false }),
    queued("command", "COMMAND_MODE_NOT_ORIGINAL", { commandMode: "command" }),
    queued("sibling", "SIBLING_PROJECT_NOT_ORIGINAL", {}, { cwd: `${project}-other` }),
    queued("collision", "COLLIDING_PROJECT_NOT_ORIGINAL", {}, { cwd: path.join(base, "transit_study") }),
    queued("missing", "MISSING_CWD_NOT_ORIGINAL", {}, { cwd: undefined }),
    queued("sidechain", "SIDECHAIN_NOT_ORIGINAL", {}, { isSidechain: true }),
    JSON.parse(user(project, "2026-11-23T19:19:47Z", "同意不同意都只是这条消息的原文，不应由采集器裁决。", { uuid: "ordinary" }))
  ]);
  assert.equal(refreshUserOriginals(project, { home }).own, 3);
  const start = fs.statSync(file).size;
  append([
    queued("first"), queued("short", "继续"),
    JSON.parse(user(project, "2026-11-23T19:20:00Z", prompt, { uuid: "input-first" })),
    queued("next", prompt),
    queued("next", prompt, { source_uuid: "input-alias" }, { uuid: "alias-event" }),
    JSON.parse(user(project, "2026-11-23T19:21:00Z", prompt, { uuid: "input-alias" }))
  ]);
  const positions = [];
  const fsOps = { ...fs, readSync(fd, buffer, offset, length, position) {
    positions.push(position);
    return fs.readSync(fd, buffer, offset, length, position);
  } };
  const result = refreshUserOriginals(project, { home, fsOps });
  assert.deepEqual([result.own, result.relay, result.pendingBytes], [4, 0, 0]);
  assert.ok(positions.length && positions.every((position) => position >= start), "delivery identities survive without rescanning earlier bytes");
  const summary = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  assert.equal(summary.split(prompt).length - 1, 2, "independent identical human inputs are not collapsed by text");
  assert.equal(summary.split("本人 · 继续").length - 1, 1);
  assert.doesNotMatch(summary, /短消息|只计数/u);
  assert.doesNotMatch(summary, /NOT_ORIGINAL/u);
  const indexed = JSON.parse(fs.readFileSync(path.join(project, USER_ORIGINALS_INDEX_PATH), "utf8")).files[file];
  assert.equal(indexed.offset, fs.statSync(file).size);
  assert.ok(indexed.seen.includes("input:input-alias"));
  const reads = positions.length;
  assert.equal(refreshUserOriginals(project, { home, fsOps }).own, 4);
  assert.equal(positions.length, reads, "fully indexed transcripts remain cache hits");
});

test("Claude, Codex and pi share provenance boundaries while retaining their real user inputs", (t) => {
  const { home, project, directory } = fixture(t);
  const line = (records) => `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
  fs.writeFileSync(path.join(directory, "aaaaaaaa-provenance.jsonl"), line([
    JSON.parse(user(project, "2026-11-23T19:00:00Z", "CLAUDE_HUMAN_ORIGINAL", { uuid: "claude-human" })),
    JSON.parse(user(project, "2026-11-23T19:01:00Z", "UNKNOWN_SOURCE_NOT_ORIGINAL", { origin: { kind: "unknown" } })),
    JSON.parse(user(project, "2026-11-23T19:02:00Z", "<cross-session-message from=\"peer\">DELEGATED_NOT_ORIGINAL</cross-session-message>")),
    JSON.parse(user(project, "2026-11-23T19:03:00Z", [{ type: "tool_result", tool_use_id: "tool", content: "TOOL_NOT_ORIGINAL" }, { type: "text", text: "TOOL_COMPANION_NOT_ORIGINAL" }]))
  ]));
  const codex = path.join(home, ".codex/sessions/2026/11/23");
  fs.mkdirSync(codex, { recursive: true });
  const codexMessage = (role, text) => ({ type: "response_item", timestamp: "2026-11-23T19:05:00Z", payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
  fs.writeFileSync(path.join(codex, "rollout-main.jsonl"), line([
    { type: "session_meta", payload: { id: "codex-main", cwd: project } },
    { type: "event_msg", payload: { type: "user_message", message: "CODEX_HUMAN_ORIGINAL" } },
    codexMessage("user", "CODEX_HUMAN_ORIGINAL"), codexMessage("assistant", "ASSISTANT_NOT_ORIGINAL"),
    codexMessage("user", "<task-notification>AUTOMATIC_NOT_ORIGINAL</task-notification>")
  ]));
  fs.writeFileSync(path.join(codex, "rollout-child.jsonl"), line([
    { type: "session_meta", payload: { id: "codex-child", cwd: project, parent_thread_id: "codex-main", source: { subagent: { thread_spawn: { agent_role: "research" } } } } },
    codexMessage("user", "PARENT_DELEGATION_NOT_ORIGINAL")
  ]));
  const pi = piSessionsDirectory(project, { home, env: {} });
  fs.mkdirSync(pi, { recursive: true });
  fs.writeFileSync(path.join(pi, "2026-11-23_pi-session.jsonl"), line([
    { type: "session", cwd: project },
    { type: "message", id: "pi-human", timestamp: "2026-11-23T19:06:00Z", message: { role: "user", content: [{ type: "text", text: "PI_HUMAN_ORIGINAL" }] } },
    { type: "custom_message", content: "PI_INJECTION_NOT_ORIGINAL" },
    { type: "message", message: { role: "toolResult", content: [{ type: "text", text: "PI_TOOL_NOT_ORIGINAL" }] } },
    { type: "compaction", summary: "PI_SUMMARY_NOT_ORIGINAL" }
  ]));
  const result = refreshUserOriginals(project, { home, env: {} });
  assert.deepEqual([result.own, result.relay], [3, 0]);
  const summary = fs.readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
  for (const marker of ["CLAUDE_HUMAN_ORIGINAL", "CODEX_HUMAN_ORIGINAL", "PI_HUMAN_ORIGINAL"]) assert.equal(summary.split(marker).length - 1, 1);
  assert.doesNotMatch(summary, /NOT_ORIGINAL/u);
});

test("Codex patch marks preserve stage keys and respect the transcript cwd", (t) => {
  const { home, project } = fixture(t);
  const directory = path.join(home, ".codex/sessions/2026/11/10");
  fs.mkdirSync(directory, { recursive: true });
  const timestamp = "2026-11-10T10:00:00Z";
  const records = [
    { type: "session_meta", payload: { id: "abc", cwd: path.join(project, "src") } },
    { type: "response_item", timestamp, payload: { input: [
      "*** Add File: ../.dove/research/rounds/075-stage4a-foo-result.md",
      `*** Update File: ${project}/.dove/research/rounds/75-stage4b-foo-brief.md`,
      "*** Add File: .dove/research/rounds/75-stage4b-foo-result.md",
      "*** Add File: ../../outside/.dove/research/rounds/075-brief.md"
    ].join("\n") } }
  ];
  fs.writeFileSync(path.join(directory, "rollout-abc.jsonl"), records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  refreshActivity(project, { home, env: {} });
  assert.deepEqual(readActivity(project).marks, { "result:75:stage4a-foo": Date.parse(timestamp), "brief:75:stage4b-foo": Date.parse(timestamp) });
});

test("activity preserves call counts and first writes while resuming existing caches", (t) => {
  const { home, project, directory } = fixture(t);
  const file = path.join(directory, "aaaaaaaa-activity.jsonl");
  const bucket = (time) => String(Math.floor(Date.parse(time) / ACTIVITY_BUCKET_MS));
  const assistant = (time, content, extra = {}) => JSON.stringify({ type: "assistant", cwd: project, timestamp: time, message: { role: "assistant", content }, ...extra });
  const compaction = (time) => JSON.stringify({ type: "system", subtype: "compact_boundary", cwd: project, timestamp: time });
  fs.writeFileSync(file, [
    user(project, "2026-10-20T10:00:00Z", "这一轮保留完整开发集，继续比较整体方法的效果"),
    assistant("2026-10-20T10:01:00Z", [{ type: "text", text: "继续比较完整方法。" }]),
    assistant("2026-10-20T10:04:00Z", [{ type: "tool_use", id: "b", name: "Agent", input: { subagent_type: "dove-mentor", prompt: "x" } }, { type: "tool_use", id: "c", name: "Agent", input: { subagent_type: "general-purpose", prompt: "y" } }]),
    assistant("2026-10-20T10:06:00Z", [{ type: "tool_use", id: "e", name: "Write", input: { file_path: `${project}/.dove/research/rounds/016-brief.md`, content: "Author: mentor" } }]),
    assistant("2026-10-20T10:07:00Z", [{ type: "tool_use", id: "f", name: "Write", input: { file_path: ".dove/research/rounds/016-brief.md", content: "改写" } }]),
    assistant("2026-10-20T10:08:00Z", [{ type: "tool_use", id: "g", name: "Write", input: { file_path: "/elsewhere/.dove/research/rounds/017-brief.md", content: "别的项目" } }]),
    compaction("2026-10-20T11:00:00Z"),
    assistant("2026-10-20T12:01:00Z", [{ type: "tool_use", id: "h", name: "Write", input: { file_path: ".dove/research/rounds/016-result.md", content: "判定：未兑现" } }]),
    assistant("2026-10-20T12:02:00Z", [{ type: "tool_use", id: "i", name: "Agent", input: { subagent_type: "dove-mentor" } }], { isSidechain: true }),
    ""
  ].join("\n"));
  assert.equal(refreshUserOriginals(project, { home }).own, 1);
  const start = fs.statSync(file).size;
  const buckets = {
    [bucket("2026-10-20T10:00:00Z")]: { agents: 2, mentor: 1 },
    [bucket("2026-10-20T11:00:00Z")]: { compactions: 1 }
  };
  const marks = { "brief:16": Date.parse("2026-10-20T10:06:00Z"), "result:16": Date.parse("2026-10-20T12:01:00Z") };
  const indexFile = path.join(project, ACTIVITY_INDEX_PATH);
  const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  Object.assign(index.files[file].buckets[bucket("2026-10-20T10:00:00Z")], { chars: 1000, hedges: 3, gates: 2, claims: 1, unrun: 1 });
  index.files[file].evidence = true;
  fs.writeFileSync(indexFile, JSON.stringify(index));
  const positions = [];
  const fsOps = { ...fs, readSync(fd, buffer, offset, length, position) {
    positions.push(position);
    return fs.readSync(fd, buffer, offset, length, position);
  } };
  const cachedActivity = readActivity(project, { home });
  refreshActivity(project, { home, fsOps, budgetMs: 0 });
  assert.deepEqual({ positions, activity: cachedActivity, cache: JSON.parse(fs.readFileSync(indexFile, "utf8")) }, {
    positions: [],
    activity: { buckets, marks, scanned: true },
    cache: { schema: 2, root: project, files: { [file]: { offset: start, buckets, marks } } }
  }, "a cache-only refresh keeps valid progress without rescanning history");

  fs.appendFileSync(file, [
    user(project, "2026-10-20T12:10:00Z", "下一轮继续看完整方法在未见数据上的表现"),
    assistant("2026-10-20T12:11:00Z", [{ type: "tool_use", id: "j", name: "Task", input: { subagent_type: "dove-mentor", prompt: "z" } }]),
    compaction("2026-10-20T12:20:00Z"),
    assistant("2026-10-20T12:30:00Z", [{ type: "tool_use", id: "k", name: "Write", input: { file_path: ".dove/research/rounds/016-result.md", content: "补充结果" } }]),
    assistant("2026-10-20T12:32:00Z", [{ type: "tool_use", name: "Write", input: { file_path: ".dove/research/rounds/016-stage4a-foo-result.md" } }]),
    assistant("2026-10-20T12:34:00Z", [{ type: "tool_use", name: "Write", input: { file_path: `${project}/.dove/research/rounds/16_stage4b-foo_brief.md` } }]),
    assistant("2026-10-20T12:36:00Z", [{ type: "tool_use", name: "Write", input: { file_path: `${project}/../other/.dove/research/rounds/016-stage4b-foo-result.md` } }]),
    ""
  ].join("\n"));
  const result = refreshUserOriginals(project, { home, fsOps });
  assert.ok(positions.length && positions.every((position) => position >= start), "only newly appended bytes are read");
  assert.deepEqual({ own: result.own, pending: result.pendingBytes, activity: readActivity(project, { home, pending: true }), offset: JSON.parse(fs.readFileSync(indexFile, "utf8")).files[file].offset }, {
    own: 2,
    pending: 0,
    activity: {
      buckets: { ...buckets, [bucket("2026-10-20T12:10:00Z")]: { agents: 1, mentor: 1 }, [bucket("2026-10-20T12:20:00Z")]: { compactions: 1 } },
      marks: { ...marks, "result:16:stage4a-foo": Date.parse("2026-10-20T12:32:00Z"), "brief:16:stage4b-foo": Date.parse("2026-10-20T12:34:00Z") },
      scanned: true,
      pendingBytes: 0
    },
    offset: fs.statSync(file).size
  });
});
