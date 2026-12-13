import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { createDashboardActions } from "../src/cli/dashboard-actions.mjs";
import {
  HOST_MIGRATION_PENDING_PATH, HOST_MIGRATION_REGISTERED_PATH, HOST_MIGRATION_TASK,
  hostMigrationContext, prepareHostMigration, readHostSettings, renderHostMigrationPending, settleHostMigration, writeHostSettings
} from "../src/core/host-migration.mjs";
import { HOOK_STATE_PATH, readHookState, recordSessionGuidance, takeGuidanceUpdateNotice } from "../src/core/hook-state.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { importProjectRoots, syncRegisteredProjects } from "../src/core/project-cascade.mjs";
import {
  initializeProjectIntegration, inspectProjectIntegration,
  syncProjectIntegration, updateProjectIntegration
} from "../src/core/project-installation.mjs";
import { readLastProjectSync } from "../src/core/project-registry.mjs";
import { writeDerivedCache } from "../src/core/project-history.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { ACTIVITY_INDEX_PATH, USER_ORIGINALS_PATH, USER_ORIGINALS_INDEX_PATH } from "../src/core/user-originals.mjs";
import { inspectCurrentPromptGuidance, userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";

const ROOT = "/memory/dove/project";
const HOME = "/memory/dove/home";
const NOW = "2026-10-15T12:00:00.000Z";
const PENDING = path.join(ROOT, HOST_MIGRATION_PENDING_PATH);
const REGISTERED = path.join(ROOT, HOST_MIGRATION_REGISTERED_PATH);
const MANIFEST = `${ROOT}/.dove/install/manifest.json`;
const USER_SETTINGS = `${HOME}/config/dove/settings.json`;
const FIGURE = { baseURL: "https://figures.example.test/v1", model: "synthetic-figure", apiKeyEnv: "DOVE_TEST_FIGURE_API_KEY" };
const event = { hook_event_name: "UserPromptSubmit", prompt: "Continue the current task." };

// A transaction-capable Map, not a real project or a disk fixture. Production
// lifecycle and registry operations below receive this fsOps exclusively.
function memory(t) {
  for (const name of ["readFileSync", "writeFileSync", "appendFileSync", "mkdirSync", "mkdtempSync", "renameSync", "unlinkSync", "rmSync", "rmdirSync", "chmodSync", "statSync", "lstatSync", "realpathSync", "readdirSync", "openSync", "readSync", "closeSync"]) {
    t.mock.method(fs, name, () => assert.fail(`Unexpected disk I/O: ${name}`));
  }
  const nodes = new Map([["/", { type: "directory", mode: 0o700 }]]);
  const reads = [];
  const writes = [];
  const handles = new Map();
  let nextFd = 1;
  t.after(() => assert.equal(handles.size, 0));
  const error = (code, file) => Object.assign(new Error(`${code}: ${file}`), { code });
  const get = (file) => { if (!nodes.has(file)) throw error("ENOENT", file); return nodes.get(file); };
  const stat = (file) => {
    const node = get(file);
    return { size: node.content?.length ?? 0, isDirectory: () => node.type === "directory", isFile: () => node.type === "file", isSymbolicLink: () => false, mode: node.mode, uid: process.getuid?.() };
  };
  const fsOps = {
    statSync: stat, lstatSync: stat,
    existsSync: (file) => nodes.has(file),
    realpathSync: (file) => { get(file); return file; },
    mkdirSync(file, options = {}) {
      if (nodes.has(file)) { if (options.recursive) return; throw error("EEXIST", file); }
      const parent = path.dirname(file);
      if (!nodes.has(parent) && options.recursive) fsOps.mkdirSync(parent, options);
      assert.equal(get(parent).type, "directory");
      nodes.set(file, { type: "directory", mode: options.mode ?? 0o700 });
      writes.push(file);
    },
    readFileSync(file, encoding) {
      reads.push(file);
      const node = get(file);
      assert.equal(node.type, "file");
      return encoding ? node.content.toString(encoding) : Buffer.from(node.content);
    },
    openSync(file, flags) {
      assert.equal(flags, "r");
      assert.equal(get(file).type, "file");
      const fd = nextFd++;
      handles.set(fd, file);
      return fd;
    },
    readSync(fd, buffer, offset, length, position) {
      const file = handles.get(fd);
      assert.ok(file);
      reads.push(file);
      return get(file).content.copy(buffer, offset, position, position + length);
    },
    closeSync(fd) { assert.ok(handles.delete(fd)); },
    writeFileSync(file, content, options = {}) {
      if (options.flag === "wx" && nodes.has(file)) throw error("EEXIST", file);
      assert.equal(get(path.dirname(file)).type, "directory");
      const mode = nodes.get(file)?.mode ?? options.mode ?? 0o600;
      nodes.set(file, { type: "file", content: Buffer.from(content), mode });
      writes.push(file);
    },
    renameSync(from, to) {
      const node = get(from);
      assert.equal(get(path.dirname(to)).type, "directory");
      nodes.set(to, node);
      nodes.delete(from);
      writes.push(from, to);
    },
    readdirSync(directory, options = {}) {
      assert.equal(get(directory).type, "directory");
      return [...nodes.keys()].filter((file) => file !== directory && path.dirname(file) === directory).sort().map((file) => options.withFileTypes ? { name: path.basename(file), ...stat(file) } : path.basename(file));
    },
    chmodSync(file, mode) { get(file).mode = mode; writes.push(file); },
    unlinkSync(file) { assert.equal(get(file).type, "file"); nodes.delete(file); writes.push(file); },
    rmdirSync(file) { assert.equal(fsOps.readdirSync(file).length, 0); nodes.delete(file); writes.push(file); }
  };
  fsOps.mkdirSync(ROOT, { recursive: true });
  fsOps.mkdirSync(HOME, { recursive: true });
  const options = { fsOps, env: { HOME, XDG_CONFIG_HOME: `${HOME}/config` }, packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, now: NOW };
  const put = (file, content) => { fsOps.mkdirSync(path.dirname(file), { recursive: true }); fsOps.writeFileSync(file, content); };
  const text = (file) => get(file).content.toString("utf8");
  const snapshot = () => [...nodes].filter(([, node]) => node.type === "file").map(([file, node]) => [file, node.content.toString("utf8"), node.mode]).sort(([a], [b]) => a.localeCompare(b));
  writes.length = 0;
  return { fsOps, options, nodes, reads, writes, put, text, snapshot };
}

function seedResearch(store) {
  const originals = new Map([
    [`${ROOT}/.dove/research/IDENTITY.md`, "Mainline: Keep my exact words.\n".repeat(200)],
    [`${ROOT}/.dove/research/EVAL.md`, "Historical measurement and conclusion\n".repeat(300)],
    [`${ROOT}/.dove/research/MENTOR_NOTES.md`, "Mentor's own notes\n".repeat(400)],
    [`${ROOT}/.dove/research/watch/config.json`, '{"source":"draft","keywords":["garment"]}\n']
  ]);
  for (const [file, content] of originals) store.put(file, content);
  store.reads.length = 0;
  store.writes.length = 0;
  return originals;
}

function assertResearchUntouched(store, originals) {
  for (const [file, content] of originals) assert.equal(store.text(file), content);
  assert.equal(store.reads.some((file) => file.startsWith(`${ROOT}/.dove/research/`)), false);
  assert.equal(store.writes.some((file) => file.startsWith(`${ROOT}/.dove/research/`)), false);
}

test("the migration puts every lesson in one record, keeps the user's words, and says when to do the work", () => {
  assert.ok(HOST_MIGRATION_TASK.startsWith("已有研究记录用于接续实际方法，不为整理格式另开工作；只在需要时补已有材料，不重跑、不改结论和用户原话，旧轮次不回改。\n\n1. "));
  assert.deepEqual(HOST_MIGRATION_TASK.split("\n").slice(2).map((line) => line.split(" ")[0]), ["1.", "2.", "3."]);
  assert.doesNotMatch(HOST_MIGRATION_TASK, /CHECK_NOTES/u);
  assert.match(HOST_MIGRATION_TASK, /Recent corrections 一栏：里面的纠正 PRACTICE\.md 里还没有的，补成一行（有原话照抄原话和日期）/u);
  assert.match(HOST_MIGRATION_TASK, /\n2\. 身份卡只记当前状态：`Round status` 压成一行（状态加一句在做什么或在等什么），原来写在里面的过程、证据和链接挪进当前轮次文件，不删内容。\n/u);
  assert.match(HOST_MIGRATION_TASK, /\n3\. 没有 `\.dove\/research\/HANDOFF\.md` 就新建，写第一行：.*只在换方向、换核心做法或主线状态变化时追加一行白话。已有的旧行不用改。$/u);
  assert.doesNotMatch(HOST_MIGRATION_TASK, /Completion/u, "nothing in the migration waits on the user's answer");
  const pending = renderHostMigrationPending("9.9.9", "2026-10-30T00:00:00.000Z");
  assert.match(pending, /迁移只改记录，什么时候做，看现在做会不会打断手上的事：正在等训练或评测结果，就在等的时候做；正在写代码、改稿或做一次实验的中途，做完手上这一步（这一版跑通、这一版编译完）再做；用户正在等你回答问题或做具体任务，先答完、做完再做；正在写决定备忘或回应 Dove 的追问，交出去之后再做。/u);
  assert.doesNotMatch(pending, /告一段落/u);
  assert.match(pending, /不重算任何结果。Dove 每次会自己核对各项，都做完就删掉这份待办，不用手动删；做了什么在回复里说一句。此待办不取代用户当前请求或其写入限制。/u);
  assert.doesNotMatch(pending, /完成后删除/u, "the host is not asked to delete it");
  assert.ok(pending.includes(HOST_MIGRATION_TASK));
});

test("host settings default off without creating a directory or file", (t) => {
  const store = memory(t);
  assert.deepEqual(readHostSettings(store.options), { hostMigration: false });
  assert.deepEqual(readHostSettings({ fsOps: store.fsOps, env: { HOME } }), { hostMigration: false });
  assert.deepEqual(store.writes, []);
  assert.equal(store.nodes.has(USER_SETTINGS), false);
  assert.equal(store.nodes.has(`${HOME}/config`), false);
});

test("host settings round-trip booleans through XDG and HOME without touching projects", (t) => {
  const store = memory(t);
  for (const hostMigration of [true, false]) {
    assert.deepEqual(writeHostSettings({ hostMigration }, store.options), { hostMigration });
    assert.deepEqual(readHostSettings(store.options), { hostMigration });
  }
  const homeOptions = { fsOps: store.fsOps, env: { HOME } };
  writeHostSettings({ hostMigration: true }, homeOptions);
  assert.deepEqual(readHostSettings(homeOptions), { hostMigration: true });
  assert.deepEqual(readHostSettings(store.options), { hostMigration: false });
  assert.equal(store.writes.some((file) => file.startsWith(`${ROOT}/`)), false);
  const before = store.snapshot();
  assert.throws(() => writeHostSettings({ hostMigration: "on" }, store.options), /boolean hostMigration/u);
  assert.deepEqual(store.snapshot(), before);
});

test("host settings reads preserve figure and unknown fields with migration defaulting off", (t) => {
  const store = memory(t);
  const saved = { figure: FIGURE, unrelated: { labels: ["keep"] }, optional: null };
  store.put(USER_SETTINGS, `${JSON.stringify(saved)}\n`);
  const before = store.snapshot();
  store.writes.length = 0;
  assert.deepEqual(readHostSettings(store.options), { ...saved, hostMigration: false });
  assert.deepEqual(store.writes, []);
  assert.deepEqual(store.snapshot(), before);
});

test("retired Stop preferences disappear from settings without changing other fields or writing on read", (t) => {
  const store = memory(t);
  const saved = { stopPrompts: false, figure: FIGURE, unrelated: { keep: true }, hostMigration: true };
  store.put(USER_SETTINGS, `${JSON.stringify(saved)}\n`);
  const before = store.snapshot();
  store.writes.length = 0;
  const expected = { figure: FIGURE, unrelated: { keep: true }, hostMigration: true };
  assert.deepEqual(readHostSettings(store.options), expected);
  assert.deepEqual(store.writes, []);
  assert.deepEqual(store.snapshot(), before);
  assert.deepEqual(writeHostSettings({ hostMigration: false }, store.options), { ...expected, hostMigration: false });
  assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), { ...expected, hostMigration: false });
});

test("guidance notices keep session memory while discarding retired Stop reminder state", (t) => {
  const store = memory(t);
  const file = path.join(ROOT, HOOK_STATE_PATH);
  store.put(file, JSON.stringify({ sessions: { prior: { version: "old", at: NOW } }, asked: { "stall:old": NOW } }));
  store.writes.length = 0;
  assert.deepEqual(readHookState(ROOT, store.options), { sessions: { prior: { version: "old", at: NOW } } });
  assert.deepEqual(store.writes, []);
  assert.equal(takeGuidanceUpdateNotice(ROOT, "prior", PACKAGE_VERSION, store.options), true);
  assert.equal(takeGuidanceUpdateNotice(ROOT, "prior", PACKAGE_VERSION, store.options), false);
  recordSessionGuidance(ROOT, "startup", PACKAGE_VERSION, store.options);
  assert.deepEqual(JSON.parse(store.text(file)), { sessions: {
    prior: { version: PACKAGE_VERSION, at: NOW }, startup: { version: PACKAGE_VERSION, at: NOW }
  } });
});

test("figure-only settings writes default migration off and retain private temporary-file writes", (t) => {
  const store = memory(t);
  const expected = { figure: FIGURE, hostMigration: false };
  assert.deepEqual(writeHostSettings({ figure: FIGURE }, store.options), expected);
  assert.deepEqual(readHostSettings(store.options), expected);
  assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), expected);
  assert.equal(store.nodes.get(path.dirname(USER_SETTINGS)).mode, 0o700);
  assert.equal(store.nodes.get(USER_SETTINGS).mode, 0o600);
  const temporary = `${USER_SETTINGS}.${process.pid}.tmp`;
  assert.deepEqual(store.writes.slice(-3), [temporary, temporary, USER_SETTINGS]);
  assert.equal(store.nodes.has(temporary), false);
});

test("CLI-shaped host migration writes preserve figure and unknown fields", (t) => {
  const store = memory(t);
  const saved = { figure: FIGURE, unrelated: { keep: true }, hostMigration: false };
  store.put(USER_SETTINGS, `${JSON.stringify(saved)}\n`);
  for (const hostMigration of [true, false]) {
    store.reads.length = 0;
    const expected = { ...saved, hostMigration };
    assert.deepEqual(writeHostSettings({ hostMigration }, store.options), expected);
    assert.deepEqual(store.reads, [USER_SETTINGS]);
    assert.deepEqual(readHostSettings(store.options), expected);
    assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), expected);
  }
});

test("figure and unknown-field patches shallowly merge without resetting host migration", (t) => {
  const store = memory(t);
  const saved = { hostMigration: true, figure: { ...FIGURE, oldOption: "replace" }, unrelated: { keep: true } };
  store.put(USER_SETTINGS, `${JSON.stringify(saved)}\n`);
  const figure = { ...FIGURE, model: "synthetic-figure-updated" };
  const patch = { figure };
  const expected = { ...saved, figure };
  assert.deepEqual(writeHostSettings(patch, store.options), expected);
  assert.deepEqual(patch, { figure });
  assert.deepEqual(readHostSettings(store.options), expected);
  assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), expected);
  assert.deepEqual(writeHostSettings({}, store.options), expected);
  const replaced = { ...expected, unrelated: { replacement: true }, added: "new" };
  assert.deepEqual(writeHostSettings({ unrelated: { replacement: true }, added: "new" }, store.options), replaced);
  assert.deepEqual(readHostSettings(store.options), replaced);
  assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), replaced);
});

test("dashboard host settings saves preserve figure, migration and unknown fields", (t) => {
  const store = memory(t);
  const saved = { figure: FIGURE, unrelated: { keep: true }, hostMigration: true };
  store.put(USER_SETTINGS, `${JSON.stringify(saved)}\n`);
  const actions = createDashboardActions({ packageOptions: store.options, env: store.options.env });
  for (const hostMigration of [false, true]) {
    const expected = { ...saved, hostMigration };
    assert.deepEqual(actions.saveHostSettings({ settings: { hostMigration } }), { hostMigration });
    assert.deepEqual(readHostSettings(store.options), expected);
    assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), expected);
  }
  const expected = saved;
  assert.deepEqual(actions.saveHostSettings({ settings: { figure: { baseURL: "https://unrelated.example.test/v1" } } }), { hostMigration: true });
  assert.deepEqual(actions.saveHostSettings({}), { hostMigration: true });
  assert.deepEqual(readHostSettings(store.options), expected);
  assert.deepEqual(JSON.parse(store.text(USER_SETTINGS)), expected);
});

test("invalid host settings patches retain validation errors without reading or writing", (t) => {
  const store = memory(t);
  store.put(USER_SETTINGS, JSON.stringify({ hostMigration: true, figure: FIGURE, unrelated: "keep" }));
  const before = store.snapshot();
  store.reads.length = 0;
  store.writes.length = 0;
  for (const value of [undefined, null, [], false, 42, "invalid", { hostMigration: null }, { hostMigration: "on" }, { hostMigration: 0 }]) {
    assert.throws(() => writeHostSettings(value, store.options), /boolean hostMigration/u);
  }
  assert.deepEqual(store.reads, []);
  assert.deepEqual(store.writes, []);
  assert.deepEqual(store.snapshot(), before);
});

test("invalid existing host settings fail reads and partial writes without being overwritten", (t) => {
  const store = memory(t);
  const invalid = [null, [], false, 42, "invalid", { hostMigration: null }, { hostMigration: "on" }, { hostMigration: 0 }];
  for (const content of ["{", ...invalid.map((value) => JSON.stringify(value))]) {
    store.put(USER_SETTINGS, content);
    const before = store.snapshot();
    store.writes.length = 0;
    const expected = content === "{" ? /valid JSON/u : /boolean hostMigration/u;
    assert.throws(() => readHostSettings(store.options), expected);
    for (const patch of [{ hostMigration: true }, { figure: FIGURE }]) {
      assert.throws(() => writeHostSettings(patch, store.options), expected);
    }
    assert.deepEqual(store.writes, []);
    assert.deepEqual(store.snapshot(), before);
  }
});

test("host settings preserve absolute-root and filesystem read errors", (t) => {
  const store = memory(t);
  const relative = { ...store.options, env: { HOME, XDG_CONFIG_HOME: "relative/config" } };
  assert.throws(() => readHostSettings(relative), /configuration root must be absolute/u);
  assert.throws(() => writeHostSettings({ figure: FIGURE }, relative), /configuration root must be absolute/u);
  assert.deepEqual(store.reads, []);
  const error = Object.assign(new Error("Synthetic settings read denied"), { code: "EACCES" });
  t.mock.method(store.fsOps, "readFileSync", () => { throw error; });
  assert.throws(() => readHostSettings(store.options), (caught) => caught === error);
  assert.throws(() => writeHostSettings({ hostMigration: true }, store.options), (caught) => caught === error);
  assert.deepEqual(store.writes, []);
  assert.equal(store.nodes.has(USER_SETTINGS), false);
});

test("disabled installation and updates neither register nor read research for migration", (t) => {
  const store = memory(t);
  const originals = seedResearch(store);
  initializeProjectIntegration(ROOT, store.options);
  assert.equal(updateProjectIntegration(ROOT, store.options).status, "unchanged");
  assert.equal(syncProjectIntegration(ROOT, store.options).status, "unchanged");
  assert.equal(store.nodes.has(PENDING), false);
  assert.equal(store.nodes.has(REGISTERED), false);
  assert.equal(store.nodes.has(USER_SETTINGS), false);
  assertResearchUntouched(store, originals);
});

test("enabled installation only registers version, time and existing-record tasks beside integration", (t) => {
  const store = memory(t);
  const originals = seedResearch(store);
  writeHostSettings({ hostMigration: true }, store.options);
  const result = initializeProjectIntegration(ROOT, store.options);
  assert.ok(result.changedPaths.includes(HOST_MIGRATION_PENDING_PATH));
  assert.ok(result.changedPaths.includes(HOST_MIGRATION_REGISTERED_PATH));
  assert.deepEqual(JSON.parse(store.text(REGISTERED)), { version: PACKAGE_VERSION, task: HOST_MIGRATION_TASK });
  assert.ok(store.text(PENDING).includes(`Dove ${PACKAGE_VERSION}`));
  assert.ok(store.text(PENDING).includes(NOW));
  assert.ok(store.text(PENDING).includes(HOST_MIGRATION_TASK));
  const pending = store.text(PENDING);
  assert.equal(result.manifest.managed.some((entry) => entry.path === HOST_MIGRATION_PENDING_PATH || entry.path === HOST_MIGRATION_REGISTERED_PATH), false);
  assert.equal(inspectProjectIntegration(ROOT, store.options).status, "current", "migration metadata is not guidance drift");
  assert.equal(inspectCurrentPromptGuidance(ROOT, store.options).version, PACKAGE_VERSION);
  assertResearchUntouched(store, originals);
});

test("duplicate host setting keys reject reads and writes without modifying bytes", (t) => {
  const store = memory(t);
  for (const content of ['{"hostMigration":true,"hostMigration":false}', '{"hostMigration":true,"host\\u004digration":false}']) {
    store.put(USER_SETTINGS, content);
    store.writes.length = 0;
    assert.throws(() => readHostSettings(store.options), /duplicate JSON object keys/u);
    assert.throws(() => writeHostSettings({ hostMigration: true }, store.options), /duplicate JSON object keys/u);
    assert.equal(store.text(USER_SETTINGS), content);
    assert.deepEqual(store.writes, []);
  }
});

test("implicit HOME initialization is rejected while explicit HOME and ordinary project roots remain available", (t) => {
  const store = memory(t);
  assert.throws(() => initializeProjectIntegration(undefined, { ...store.options, cwd: HOME }), /不会隐式在 HOME 初始化/u);
  assert.deepEqual(store.writes, []);
  assert.equal(initializeProjectIntegration(HOME, store.options).target, HOME);
});

test("explicit upgrade carries the 3.4.0 backlog while preserving all existing research", (t) => {
  const store = memory(t);
  const originals = seedResearch(store);
  initializeProjectIntegration(ROOT, { ...store.options, packageVersion: "3.4.0" });
  writeHostSettings({ hostMigration: true }, store.options);
  store.reads.length = 0;
  store.writes.length = 0;
  const result = updateProjectIntegration(ROOT, store.options);
  assert.equal(result.manifest.package.version, PACKAGE_VERSION);
  assert.ok(result.changedPaths.includes(HOST_MIGRATION_PENDING_PATH));
  assertResearchUntouched(store, originals);
});

test("repeat sync preserves pending edits and completion deletion never re-registers that version", (t) => {
  const store = memory(t);
  writeHostSettings({ hostMigration: true }, store.options);
  initializeProjectIntegration(ROOT, store.options);
  store.put(PENDING, `${store.text(PENDING)}\nHost note: next mentor call.\n`);
  const pending = store.text(PENDING);
  assert.equal(syncProjectIntegration(ROOT, store.options).status, "unchanged");
  assert.equal(store.text(PENDING), pending);
  store.fsOps.unlinkSync(PENDING);
  for (const operation of [syncProjectIntegration, updateProjectIntegration]) assert.equal(operation(ROOT, store.options).status, "unchanged");
  assert.equal(updateProjectIntegration(ROOT, store.options).status, "unchanged");
  assert.equal(store.nodes.has(PENDING), false);
  assert.deepEqual(JSON.parse(store.text(REGISTERED)), { version: PACKAGE_VERSION, task: HOST_MIGRATION_TASK });
  assert.equal(hostMigrationContext(ROOT, store.options), "");
});

test("current integration can register once when enabled later without rewriting guidance", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  const manifest = store.text(MANIFEST);
  writeHostSettings({ hostMigration: true }, store.options);
  const result = syncProjectIntegration(ROOT, store.options);
  assert.deepEqual(result.changedPaths, [HOST_MIGRATION_PENDING_PATH, HOST_MIGRATION_REGISTERED_PATH]);
  assert.equal(store.text(MANIFEST), manifest);
  assert.equal(inspectProjectIntegration(ROOT, store.options).status, "current");
});

test("this package does not register its task for another release or read research to infer work", (t) => {
  const store = memory(t);
  writeHostSettings({ hostMigration: true }, store.options);
  store.reads.length = 0;
  assert.deepEqual(prepareHostMigration(ROOT, { ...store.options, packageVersion: "0.0.0" }), []);
  assert.deepEqual(store.reads, []);
  assert.equal(store.nodes.has(PENDING), false);
});

test("changed migration content replaces an unfinished earlier notice instead of stacking it", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  const older = "# Earlier pending work\nKeep this unfinished instruction.\n";
  store.put(PENDING, older);
  store.put(REGISTERED, '{"version":"3.4.0"}\n');
  writeHostSettings({ hostMigration: true }, store.options);
  syncProjectIntegration(ROOT, store.options);
  assert.ok(!store.text(PENDING).includes("Earlier pending work"));
  assert.equal((store.text(PENDING).match(/宿主迁移待办/gu) ?? []).length, 1);
  assert.ok(store.text(PENDING).includes(HOST_MIGRATION_TASK));
  assert.deepEqual(JSON.parse(store.text(REGISTERED)), { version: PACKAGE_VERSION, task: HOST_MIGRATION_TASK });
});

test("registered-project cascade uses the same settings and preserves statusLine drift", (t) => {
  const store = memory(t);
  const originals = seedResearch(store);
  initializeProjectIntegration(ROOT, { ...store.options, packageVersion: "3.4.0" });
  const settingsPath = `${ROOT}/.claude/settings.json`;
  const settings = JSON.parse(store.text(settingsPath));
  settings.statusLine.command = "node /memory/local-statusline.mjs";
  const localSettings = `${JSON.stringify(settings)}\n`;
  store.put(settingsPath, localSettings);
  importProjectRoots([ROOT], store.options);
  writeHostSettings({ hostMigration: true }, store.options);
  store.reads.length = 0;
  store.writes.length = 0;
  const result = syncRegisteredProjects(store.options);
  assert.equal(result.status, "current");
  assert.equal(result.projects[0].status, "updated");
  assert.ok(result.projects[0].changedPaths.includes(HOST_MIGRATION_PENDING_PATH));
  assert.deepEqual(result.projects[0].preservedLocalEdits, [{ path: ".claude/settings.json", selector: "/statusLine[dove-project-directory]" }]);
  assert.equal(store.text(settingsPath), localSettings);
  assert.equal(inspectProjectIntegration(ROOT, store.options).status, "needs-update");
  assert.equal(inspectCurrentPromptGuidance(ROOT, store.options).version, PACKAGE_VERSION);
  assert.equal(readLastProjectSync(store.options).projects[0].status, "updated");
  assertResearchUntouched(store, originals);
});

function isDerivedUserOriginalWrite(file) {
  return [USER_ORIGINALS_PATH, USER_ORIGINALS_INDEX_PATH, ACTIVITY_INDEX_PATH].some((relative) => {
    const target = path.join(ROOT, relative);
    return file === target || file === `${target}.${process.pid}.tmp`;
  });
}

function assertOnlyDerivedUserOriginalWrites(store, before) {
  assert.deepEqual(store.writes.filter((file) => !isDerivedUserOriginalWrite(file)), []);
  assert.deepEqual(store.snapshot().filter(([file]) => !isDerivedUserOriginalWrite(file)), before.filter(([file]) => !isDerivedUserOriginalWrite(file)));
}

test("both existing hook events deliver research synthesis and pending work without changing migration or research", (t) => {
  const store = memory(t);
  writeHostSettings({ hostMigration: true }, store.options);
  initializeProjectIntegration(ROOT, store.options);
  const synthesis = "材料间的矛盾可能来自完整任务与局部代理目标的不同；这是研究推断，还需原始结果检验。";
  writeDerivedCache(ROOT, "project-history", { schema: 2, checkedAt: NOW, at: NOW, synthesis, answer: null, covered: [] }, store.options);
  const hookOptions = { ...store.options, project: ROOT };
  const before = store.snapshot();
  const guidance = inspectCurrentPromptGuidance(ROOT, store.options);
  store.writes.length = 0;
  const pending = store.text(PENDING).trim();
  // No research records yet: only the handoff log (item 3) is missing.
  const delivered = `${pending}\n\nDove 已核对：还差第 3 项；都做完后这份待办会自动删掉。`;
  const prompt = userPromptSubmitOutput(event, guidance, hookOptions);
  assert.ok(prompt.hookSpecificOutput.additionalContext.includes(delivered), "the pending task is delivered whole with what is still open, before the fixed reminder");
  assert.ok(prompt.hookSpecificOutput.additionalContext.startsWith(`Dove ${PACKAGE_VERSION}`));
  assert.match(prompt.hookSpecificOutput.additionalContext, /研究论证（按需回查）：.* 的 synthesis。/u, "prompt points to the cached synthesis on demand");
  assert.equal(prompt.hookSpecificOutput.additionalContext.includes(synthesis), false);
  for (const source of ["startup", "clear", "resume", "compact"]) {
    const output = sessionStartOutput({ hook_event_name: "SessionStart", source }, { status: "current" }, hookOptions);
    assert.equal(output.hookSpecificOutput.additionalContext.split(synthesis).length, 2, source);
    assert.ok(output.hookSpecificOutput.additionalContext.endsWith(delivered), source);
  }
  assert.deepEqual(userPromptSubmitOutput(event, guidance, hookOptions), prompt, "pending is delivered until the host completes it");
  assertOnlyDerivedUserOriginalWrites(store, before);
});

test("switching off restores original hook output without deleting or recreating pending work", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  const hookOptions = { ...store.options, project: ROOT };
  const guidance = inspectCurrentPromptGuidance(ROOT, store.options);
  const baselinePrompt = userPromptSubmitOutput(event, guidance, hookOptions);
  const sessionEvent = { hook_event_name: "SessionStart", source: "resume" };
  const baselineSession = sessionStartOutput(sessionEvent, { status: "current" }, hookOptions);
  writeHostSettings({ hostMigration: true }, store.options);
  syncProjectIntegration(ROOT, store.options);
  assert.notDeepEqual(userPromptSubmitOutput(event, guidance, hookOptions), baselinePrompt);
  writeHostSettings({ hostMigration: false }, store.options);
  const pending = store.text(PENDING);
  const before = store.snapshot();
  store.writes.length = 0;
  store.reads.length = 0;
  assert.deepEqual(userPromptSubmitOutput(event, guidance, hookOptions), baselinePrompt);
  assert.deepEqual(sessionStartOutput(sessionEvent, { status: "current" }, hookOptions), baselineSession);
  assert.equal(syncProjectIntegration(ROOT, store.options).status, "unchanged");
  assert.equal(store.reads.includes(PENDING), false);
  assert.equal(store.reads.includes(REGISTERED), false);
  assert.equal(store.text(PENDING), pending);
  assertOnlyDerivedUserOriginalWrites(store, before);
});

test("a new release with unchanged migration content registers nothing for a project that finished it", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  store.put(REGISTERED, `${JSON.stringify({ version: "3.4.0", task: HOST_MIGRATION_TASK })}\n`);
  writeHostSettings({ hostMigration: true }, store.options);
  syncProjectIntegration(ROOT, store.options);
  assert.equal(store.nodes.has(PENDING), false);
  store.put(REGISTERED, `${JSON.stringify({ version: "3.4.0", task: "an older task" })}\n`);
  syncProjectIntegration(ROOT, store.options);
  assert.ok(store.text(PENDING).includes(HOST_MIGRATION_TASK));
});

const CARD = `${ROOT}/.dove/research/IDENTITY.md`;
const CHECK_NOTES = `${ROOT}/.dove/research/CHECK_NOTES.md`;
const HANDOFF = `${ROOT}/.dove/research/HANDOFF.md`;
const ENTRY = "- 2026-12-10 18:00 · Claude（主会话） · 主线在跑第 12 轮 · 依据：rounds/012-brief.md · 下一步：等评测\n";
const ONE_LINE_CARD = "Current round: rounds/012-brief.md\nRound status: ongoing，等第 12 轮评测\nMainline: 合成主线\n";
const MIGRATION_TEXT = /宿主迁移待办|Dove 已核对/u;

// Migration on and this release's notice registered; the hooks run in process.
function pendingProject(t) {
  const store = memory(t);
  writeHostSettings({ hostMigration: true }, store.options);
  initializeProjectIntegration(ROOT, store.options);
  assert.ok(store.text(PENDING).includes(HOST_MIGRATION_TASK));
  const hookOptions = { ...store.options, project: ROOT };
  const guidance = inspectCurrentPromptGuidance(ROOT, store.options);
  return {
    store,
    say: () => userPromptSubmitOutput(event, guidance, hookOptions).hookSpecificOutput.additionalContext,
    start: (source = "startup") => sessionStartOutput({ hook_event_name: "SessionStart", source }, { status: "current" }, hookOptions).hookSpecificOutput.additionalContext
  };
}

test("Dove removes the notice itself once every item is done, from either hook", (t) => {
  const { store, say, start } = pendingProject(t);
  store.put(CARD, ONE_LINE_CARD);
  store.put(HANDOFF, `# 交接记录\n\n${ENTRY}`);
  const notice = store.text(PENDING);
  const registered = store.text(REGISTERED);
  const prompt = say();
  assert.equal(store.nodes.has(PENDING), false, "no CHECK_NOTES, no Recent corrections, a one-line Round status and a handoff entry");
  assert.doesNotMatch(prompt, MIGRATION_TEXT);
  assert.equal(store.text(REGISTERED), registered, "the registration stays, so the same task is not registered again");
  for (const operation of [syncProjectIntegration, updateProjectIntegration]) assert.equal(operation(ROOT, store.options).status, "unchanged");
  assert.equal(store.nodes.has(PENDING), false);
  for (const source of ["startup", "resume"]) {
    store.put(PENDING, notice);
    const text = start(source);
    assert.equal(store.nodes.has(PENDING), false, source);
    assert.doesNotMatch(text, MIGRATION_TEXT, source);
  }
});

test("a Round status that runs onto the next line keeps the notice, and the hooks name the item left", (t) => {
  const { store, say, start } = pendingProject(t);
  store.put(HANDOFF, ENTRY);
  store.put(CARD, "Current round: rounds/012-brief.md\nRound status: ongoing\n  第 12 轮在跑，等评测；证据见 rounds/012-result.md\nMainline: 合成主线\n");
  const notice = store.text(PENDING).trim();
  const left = "Dove 已核对：还差第 2 项；都做完后这份待办会自动删掉。";
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: false, remaining: [2], projectItems: 0 });
  assert.ok(say().endsWith(`${notice}\n\n${left}`));
  assert.ok(start("compact").endsWith(`${notice}\n\n${left}`));
  assert.equal(store.text(PENDING).trim(), notice, "the notice stays as written");
  // A blank line ends the field, as do the next field and a heading.
  for (const card of [
    "Current round: rounds/012-brief.md\nRound status: ongoing\n\nMainline: 合成主线\n",
    "- **Current round**：rounds/012-brief.md\n- **Round status**：ongoing，等第 12 轮评测\n- **Mainline**：合成主线\n",
    "Round status: completed，等用户选下一步\n## 备注\n其他说明\n"
  ]) {
    store.put(PENDING, `${notice}\n`);
    store.put(CARD, card);
    assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: true }, card);
    assert.equal(store.nodes.has(PENDING), false, card);
  }
});

test("Recent corrections kept as a field or a heading leaves item 2 open, however far down the card", (t) => {
  const { store } = pendingProject(t);
  store.put(HANDOFF, ENTRY);
  // Far past the 4096 bytes the hooks read of the card.
  const long = `Research state: ${"很长的研究状态。".repeat(800)}\n`;
  for (const card of [
    "Mainline: 合成主线\n\n## Recent corrections\n- 2026-11-01 不要默认 CPU\n",
    "Mainline: 合成主线\n- **Recent corrections**：2026-11-01 不要默认 CPU\n",
    `Mainline: 合成主线\n${long}Recent corrections: 2026-11-01 不要默认 CPU\n`
  ]) {
    store.put(CARD, card);
    assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: false, remaining: [1], projectItems: 0 }, card.slice(0, 40));
  }
  store.put(CARD, "Mainline: 合成主线\nResearch state: Recent corrections 里的纠正已并进 PRACTICE.md\n");
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: true }, "a mention inside another field is not the field");
});

test("without a card one handoff entry finishes the task", (t) => {
  const { store } = pendingProject(t);
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: false, remaining: [3], projectItems: 0 });
  store.put(HANDOFF, "# 交接记录\n\n格式：- YYYY-MM-DD HH:MM · 谁 · 现状\n");
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: false, remaining: [3], projectItems: 0 }, "a header is not a dated entry");
  store.put(HANDOFF, ENTRY);
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: true });
  assert.equal(store.nodes.has(PENDING), false);
  assert.equal(store.nodes.has(REGISTERED), true);
  assert.equal(settleHostMigration(ROOT, store.options), null, "nothing pending");
  assert.equal(hostMigrationContext(ROOT, store.options), "");
});

test("a record that cannot be read decides nothing: the notice stays and the hooks still answer", (t) => {
  const { store, say, start } = pendingProject(t);
  store.put(HANDOFF, ENTRY);
  store.fsOps.mkdirSync(CARD, { recursive: true });
  const notice = store.text(PENDING).trim();
  assert.equal(settleHostMigration(ROOT, store.options), null);
  assert.ok(say().endsWith(notice), "the notice arrives without a checked line");
  assert.ok(start("resume").endsWith(notice));
  assert.equal(store.text(PENDING).trim(), notice);
});

test("with migration switched off Dove neither checks nor removes the notice", (t) => {
  const { store, say, start } = pendingProject(t);
  store.put(CARD, ONE_LINE_CARD);
  store.put(HANDOFF, ENTRY);
  writeHostSettings({ hostMigration: false }, store.options);
  const notice = store.text(PENDING);
  assert.equal(settleHostMigration(ROOT, store.options), null);
  assert.doesNotMatch(say(), MIGRATION_TEXT);
  assert.doesNotMatch(start(), MIGRATION_TEXT);
  assert.equal(store.text(PENDING), notice);
});

test("an earlier release's notice is checked against the current items, spelled out where it lacks them", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  writeHostSettings({ hostMigration: true }, store.options);
  const older = "# Dove 3.6.66 宿主迁移待办\n\n3. 身份卡的 Completion 按贡献类型写做成的标准。\n";
  store.put(PENDING, older);
  store.put(CARD, "Round status: ongoing\n过程和证据还写在这里\n");
  const text = hostMigrationContext(ROOT, store.options).trim();
  assert.ok(text.startsWith(older.trim()));
  assert.ok(text.endsWith(`Dove 已核对：还差第 2、3 项；都做完后这份待办会自动删掉。第 2、3 项按现在的要求做：\n${HOST_MIGRATION_TASK.split("\n").slice(3).join("\n")}`));
  store.put(CARD, ONE_LINE_CARD);
  store.put(HANDOFF, ENTRY);
  assert.deepEqual(settleHostMigration(ROOT, store.options), { removed: true }, "the current items are done, so the older notice goes too");
});

test("install writes a changed task's notice even when its items are done; the next hook removes it", (t) => {
  const store = memory(t);
  initializeProjectIntegration(ROOT, store.options);
  store.put(HANDOFF, ENTRY);
  store.put(PENDING, "# Dove 3.6.66 宿主迁移待办\n\n旧的待办。\n");
  store.put(REGISTERED, `${JSON.stringify({ version: "3.6.66", task: "an older task" })}\n`);
  writeHostSettings({ hostMigration: true }, store.options);
  const result = syncProjectIntegration(ROOT, store.options);
  assert.equal(result.hostMigrationPending, HOST_MIGRATION_PENDING_PATH);
  assert.ok(store.text(PENDING).includes(HOST_MIGRATION_TASK), "install planning registers the new notice and removes nothing");
  assert.deepEqual(JSON.parse(store.text(REGISTERED)), { version: PACKAGE_VERSION, task: HOST_MIGRATION_TASK });
  userPromptSubmitOutput(event, inspectCurrentPromptGuidance(ROOT, store.options), { ...store.options, project: ROOT });
  assert.equal(store.nodes.has(PENDING), false);
  assert.equal(syncProjectIntegration(ROOT, store.options).status, "unchanged", "the finished task is not registered again");
  assert.equal(store.nodes.has(PENDING), false);
});

test("this project's own item keeps the notice until the hooks run the installed copy", (t) => {
  const { store } = pendingProject(t);
  store.put(CARD, ONE_LINE_CARD);
  store.put(HANDOFF, ENTRY);
  const settingsFile = `${ROOT}/.claude/settings.json`;
  const settings = store.text(settingsFile);
  store.put("/memory/other/bin/dove", "");
  store.put(settingsFile, JSON.stringify({ ...JSON.parse(settings), env: { PATH: "/memory/other/bin" } }));
  const installed = { ...store.options, packageRoot: "/memory/installed" };
  assert.deepEqual(settleHostMigration(ROOT, installed), { removed: false, remaining: [], projectItems: 1 });
  assert.ok(hostMigrationContext(ROOT, installed).endsWith("\n\nDove 已核对：还差这个项目另有的一项；都做完后这份待办会自动删掉。"));
  store.put(settingsFile, settings);
  assert.deepEqual(settleHostMigration(ROOT, installed), { removed: true });
});
