import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { codexHookDigest, codexHostLines, inspectCodexHost } from "../src/core/codex-host-state.mjs";
import { canonicalJson, semanticDigest, sha256 } from "../src/core/semantic-digest.mjs";
import { readActivity, refreshUserOriginals, transcriptFiles, USER_ORIGINALS_PATH } from "../src/core/user-originals.mjs";

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-codex-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "proj");
  const home = path.join(base, "home");
  fs.mkdirSync(path.join(root, ".dove/install"), { recursive: true });
  const day = path.join(home, ".codex/sessions/2026/11/10");
  fs.mkdirSync(day, { recursive: true });
  const line = (record) => `${JSON.stringify(record)}\n`;
  const meta = (id, cwd, extra = {}) => line({ timestamp: "2026-11-10T09:00:00.000Z", type: "session_meta", payload: { session_id: id, id, timestamp: "2026-11-10T09:00:00.000Z", cwd, ...extra, base_instructions: { text: "x".repeat(5000) } } });
  const user = (time, text) => line({ timestamp: time, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  fs.writeFileSync(path.join(day, "rollout-2026-11-10T09-00-00-aaaa1111.jsonl"), [
    meta("aaaa1111", root),
    user("2026-11-10T09:00:01.000Z", "# AGENTS.md instructions for /proj\n\n<INSTRUCTIONS>…"),
    user("2026-11-10T09:00:02.000Z", "<environment_context>\n  <cwd>/proj</cwd>"),
    user("2026-11-10T09:42:00.000Z", "我要的是你思考好我们怎样改，怎样实现，才能最终完成"),
    user("2026-11-10T10:51:00.000Z", "同意"),
    user("2026-11-10T11:00:00.000Z", "Claude：用户刚澄清了一点，转给你"),
    line({ timestamp: "2026-11-10T11:10:00.000Z", type: "response_item", payload: { type: "custom_tool_call", name: "exec", input: "text(await tools.apply_patch(\"*** Begin Patch\\n*** Add File: .dove/research/rounds/003-brief.md\\n+Author: host\\n*** End Patch\"))" } }),
    line({ timestamp: "2026-11-10T11:20:00.000Z", type: "compacted", payload: { message: "summary" } })
  ].join(""));
  fs.writeFileSync(path.join(day, "rollout-2026-11-10T09-30-00-bbbb2222.jsonl"), [
    meta("bbbb2222", root, { parent_thread_id: "aaaa1111", source: { subagent: { thread_spawn: { parent_thread_id: "aaaa1111", depth: 1, agent_role: "dove-mentor" } } } }),
    user("2026-11-10T09:30:01.000Z", "请判断这个方向是否值得继续，材料如下……")
  ].join(""));
  fs.writeFileSync(path.join(day, "rollout-2026-11-10T09-31-00-cccc3333.jsonl"), [meta("cccc3333", path.join(base, "other")), user("2026-11-10T09:31:00.000Z", "别的项目里说的话不该出现")].join(""));
  const env = {
    HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: path.join(base, "tmp"), DOVE_TEMP_ROOT: path.join(base, "workspaces"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CODEX_HOME: path.join(home, ".codex"), PI_CODING_AGENT_DIR: path.join(home, ".pi/agent")
  };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  return { base, root, home, options: { home, env } };
}

test("Codex sessions count as the project's sessions, by the directory they ran in", (t) => {
  const { root, options } = setup(t);
  const files = transcriptFiles(root, options);
  assert.deepEqual(files.map((file) => [file.host, file.sub, file.role]).sort(), [["codex", false, null], ["codex", true, "dove-mentor"]]);
  const result = refreshUserOriginals(root, options);
  assert.equal(result.own, 2);
  assert.equal(result.relay, 1);
  const summary = fs.readFileSync(path.join(root, USER_ORIGINALS_PATH), "utf8");
  assert.match(summary, /2026-11-10 09:42 · 本人 · 我要的是你思考好我们怎样改/u);
  assert.match(summary, /Claude Code、Codex 和 pi 会话/u);
  for (const absent of ["AGENTS.md instructions", "environment_context", "请判断这个方向", "别的项目"]) assert.ok(!summary.includes(absent), absent);
  const activity = readActivity(root, options);
  const total = (field) => Object.values(activity.buckets).reduce((sum, counts) => sum + (counts[field] ?? 0), 0);
  assert.deepEqual([total("agents"), total("mentor"), total("compactions")], [1, 1, 1]);
  assert.equal(activity.marks["brief:3"], Date.parse("2026-11-10T11:10:00.000Z"));
  refreshUserOriginals(root, options);
  assert.equal(Object.values(readActivity(root, options).buckets).reduce((sum, counts) => sum + (counts.agents ?? 0), 0), 1, "a subagent thread is counted once");
});

// Independent bytes from rust-v0.166.0; expected approvals never call the
// normalizer or canonical serializer under test.
const SESSION_BYTES = '{"event_name":"session_start","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":600,"type":"command"}]}';
const fromBytes = (bytes) => `sha256:${createHash("sha256").update(bytes, "utf8").digest("hex")}`;
const SESSION_HASH = fromBytes(SESSION_BYTES);
const sessionHook = { type: "command", command: "dove hook session-start --host codex" };
const sessionGroup = { hooks: [sessionHook] };

function hookFixture(t, hooks = { SessionStart: [sessionGroup] }) {
  const fixture = setup(t);
  const hooksFile = path.join(fixture.root, ".codex/hooks.json");
  fs.mkdirSync(path.dirname(hooksFile), { recursive: true });
  fs.writeFileSync(hooksFile, JSON.stringify({ hooks }));
  const config = path.join(fixture.home, ".codex/config.toml");
  const trust = `[projects.${JSON.stringify(path.dirname(fixture.root))}]\ntrust_level = "trusted"\n`;
  const writeState = (entries = []) => fs.writeFileSync(config, trust + entries.map(([suffix, fields]) => `\n[hooks.state.${JSON.stringify(`${hooksFile}:${suffix}`)}]\n${fields}\n`).join(""));
  writeState();
  return { ...fixture, hooksFile, config, writeState, inspect: (extra = {}) => inspectCodexHost(fixture.root, ["codex"], { ...fixture.options, ...extra }) };
}

test("semantic digest matches the independent official fingerprint vector", () => {
  const value = { rows: [{ z: 2, a: 1 }, { z: 4, a: 3 }], nested: { z: "text", a: true } };
  const bytes = '{"nested":{"a":true,"z":"text"},"rows":[{"a":1,"z":2},{"a":3,"z":4}]}';
  const golden = "a5e4c8fbdbc75d185b0f2b5291bfb2de10e8c523d6c89248876fd78a97c83176";
  assert.equal(canonicalJson(value), bytes);
  assert.equal(sha256(bytes), golden);
  assert.equal(semanticDigest(value), golden);
  assert.notEqual(semanticDigest({ ...value, rows: [...value.rows].reverse() }), golden, "array order is significant");
});

test("Codex hashes one normalized handler with explicit defaults and omitted None fields", () => {
  assert.equal(codexHookDigest("SessionStart", sessionGroup, sessionHook), SESSION_HASH);
  for (const hook of [
    { ...sessionHook, timeout: 600, async: false },
    { ...sessionHook, additionalContextLimit: 2500 },
    { ...sessionHook, timeout: null, statusMessage: null, commandWindows: null, additionalContextLimit: null }
  ]) assert.equal(codexHookDigest("SessionStart", sessionGroup, hook), SESSION_HASH);
  assert.equal(codexHookDigest("SessionStart", { matcher: null, hooks: [sessionHook, { type: "command", command: "unrelated" }] }, sessionHook), SESSION_HASH, "siblings are not part of the identity");
  for (const [event, bytes] of [
    ["SessionStart", SESSION_BYTES],
    ["UserPromptSubmit", '{"event_name":"user_prompt_submit","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":600,"type":"command"}]}'],
    ["Stop", '{"event_name":"stop","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":600,"type":"command"}]}'],
    ["SubagentStart", '{"event_name":"subagent_start","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":600,"type":"command"}]}']
  ]) assert.equal(codexHookDigest(event, sessionGroup, sessionHook), fromBytes(bytes), event);
  assert.equal(codexHookDigest("SessionStart", sessionGroup, { ...sessionHook, timeout: 0 }), fromBytes('{"event_name":"session_start","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":1,"type":"command"}]}'));
  assert.equal(codexHookDigest("SessionStart", sessionGroup, { ...sessionHook, async: true, statusMessage: "准备 λ", additionalContextLimit: 0 }), fromBytes('{"event_name":"session_start","hooks":[{"additionalContextLimit":0,"async":true,"command":"dove hook session-start --host codex","statusMessage":"准备 λ","timeout":600,"type":"command"}]}'));
});

test("Codex retains meaningful matcher and command bytes, and selects the platform command before hashing", () => {
  for (const event of ["SessionStart", "SubagentStart"]) {
    const digests = [undefined, "", "*", " * ", "startup|resume"].map((matcher) => codexHookDigest(event, { hooks: [sessionHook], ...(matcher === undefined ? {} : { matcher }) }, sessionHook));
    assert.equal(new Set(digests).size, digests.length, event);
  }
  assert.equal(codexHookDigest("SessionStart", { matcher: " * ", hooks: [sessionHook] }, sessionHook), fromBytes('{"event_name":"session_start","hooks":[{"async":false,"command":"dove hook session-start --host codex","timeout":600,"type":"command"}],"matcher":" * "}'));
  for (const event of ["Stop", "UserPromptSubmit"]) {
    assert.equal(codexHookDigest(event, { matcher: " * ", hooks: [sessionHook] }, sessionHook), codexHookDigest(event, sessionGroup, sessionHook));
  }
  for (const event of ["SessionStart", "UserPromptSubmit", "SubagentStart"]) {
    assert.notEqual(codexHookDigest(event, sessionGroup, { ...sessionHook, additionalContextLimit: 0 }), codexHookDigest(event, sessionGroup, sessionHook));
    assert.equal(codexHookDigest(event, sessionGroup, { ...sessionHook, additionalContextLimit: 2500 }), codexHookDigest(event, sessionGroup, sessionHook));
  }
  assert.equal(codexHookDigest("Stop", sessionGroup, { ...sessionHook, additionalContextLimit: 0 }), codexHookDigest("Stop", sessionGroup, sessionHook));
  assert.equal(codexHookDigest("SessionStart", sessionGroup, { ...sessionHook, command: ` ${sessionHook.command} ` }), fromBytes('{"event_name":"session_start","hooks":[{"async":false,"command":" dove hook session-start --host codex ","timeout":600,"type":"command"}]}'));
  const windowsBytes = '{"event_name":"session_start","hooks":[{"async":false,"command":"dove hook windows ","timeout":600,"type":"command"}]}';
  for (const field of ["commandWindows", "command_windows"]) {
    const hook = { ...sessionHook, [field]: "dove hook windows " };
    assert.equal(codexHookDigest("SessionStart", sessionGroup, hook, { platform: "win32" }), fromBytes(windowsBytes));
    assert.equal(codexHookDigest("SessionStart", sessionGroup, hook, { platform: "linux" }), SESSION_HASH);
  }
  assert.equal(codexHookDigest("SessionStart", sessionGroup, sessionHook, { platform: "win32" }), SESSION_HASH);
});

test("Codex never guesses approval for an unverified event or command schema", () => {
  assert.equal(codexHookDigest("FutureEvent", sessionGroup, sessionHook), null);
  for (const group of [{ hooks: [], future: true }, { hooks: [], matcher: 1 }, { hooks: {} }]) assert.equal(codexHookDigest("SessionStart", group, sessionHook), null);
  for (const change of [
    { type: "prompt" }, { future: true }, { timeout: -1 }, { timeout: -0 }, { timeout: 1.5 }, { timeout: Number.MAX_SAFE_INTEGER + 1 },
    { async: "false" }, { async: null }, { command: 5 }, { command: "\ud800" }, { statusMessage: false },
    { additionalContextLimit: -1 }, { commandWindows: "a", command_windows: "a" }
  ]) assert.equal(codexHookDigest("SessionStart", sessionGroup, { ...sessionHook, ...change }), null, JSON.stringify(change));
});

test("doctor compares actual approvals at the original indexes, without writing any files", (t) => {
  const store = hookFixture(t, {
    SessionStart: [sessionGroup],
    Stop: [{ hooks: [{ type: "command", command: "user-stop" }] }, { hooks: [{ type: "command", command: "user-first" }, { type: "command", command: "dove hook stop --host codex" }] }],
    SubagentStart: [{ matcher: "dove|dove-mentor|dove-check", hooks: [{ type: "command", command: "dove hook subagent-start --host codex" }] }]
  });
  store.writeState([
    ["session_start:0:0", `trusted_hash = "${SESSION_HASH}"`],
    ["stop:1:1", `trusted_hash = "${fromBytes('{"event_name":"stop","hooks":[{"async":false,"command":"dove hook stop --host codex","timeout":600,"type":"command"}]}')}"`]
  ]);
  const before = [store.hooksFile, store.config].map((file) => [fs.readFileSync(file), fs.statSync(file).mtimeMs]);
  let writes = 0;
  const fsOps = { ...fs };
  for (const method of ["writeFileSync", "appendFileSync", "renameSync", "mkdirSync", "unlinkSync", "rmSync"]) fsOps[method] = () => { writes += 1; throw new Error("doctor must not write"); };
  const codex = store.inspect({ fsOps });
  assert.equal(codex.trusted, true, "trust on a parent directory covers the project");
  assert.deepEqual(codex.hooks.map(({ event, approval, enabled }) => ({ event, approval, enabled })), [
    { event: "SessionStart", approval: "trusted", enabled: true },
    { event: "Stop", approval: "trusted", enabled: true },
    { event: "SubagentStart", approval: "untrusted", enabled: true }
  ]);
  assert.equal(codex.hooks[1].key, `${store.hooksFile}:stop:1:1`);
  assert.match(codexHostLines(codex, store.root).join("\n"), /还没批准.*SubagentStart/u);
  assert.equal(writes, 0);
  for (const [index, file] of [store.hooksFile, store.config].entries()) {
    assert.deepEqual(fs.readFileSync(file), before[index][0]);
    assert.equal(fs.statSync(file).mtimeMs, before[index][1]);
  }
  fs.writeFileSync(store.config, "");
  assert.match(codexHostLines(store.inspect(), store.root)[0], /Codex 还没信任这个项目/u);
  const unused = inspectCodexHost(store.root, ["claude"], store.options);
  assert.equal(unused.sessions, 1);
  assert.match(codexHostLines(unused, store.root, ["claude"])[0], /开过 1 个会话，但没装 Dove 的 Codex 接入.*--host claude,codex/u);
});

test("changed declarations require matching approval while disabling is independent", (t) => {
  const store = hookFixture(t);
  for (const [fields, approval, enabled] of [
    [`trusted_hash = "${SESSION_HASH}"`, "trusted", true],
    [`trusted_hash = "${SESSION_HASH}"\nenabled = false`, "trusted", false],
    ['trusted_hash = "sha256:wrong"', "modified", true],
    ['trusted_hash = "sha256:wrong"\nenabled = false', "modified", false],
    ["enabled = true", "untrusted", true],
    ["enabled = false", "untrusted", false],
    ['enabled = "false"', "unknown", null],
    [`trusted_hash = "${SESSION_HASH}"\nfuture = true`, "unknown", true]
  ]) {
    store.writeState([["session_start:0:0", fields]]);
    const codex = store.inspect();
    assert.equal(codex.hooks[0].approval, approval, fields);
    assert.equal(codex.hooks[0].enabled, enabled, fields);
    const lines = codexHostLines(codex, store.root).join("\n");
    if (enabled === false) {
      assert.match(lines, /不会运行.*主动禁用可保持.*需要时.*启用/u);
      assert.doesNotMatch(lines, /重新批准|核对并批准/u);
    }
  }
  store.writeState([["session_start:0:0", `trusted_hash = "${SESSION_HASH}"`]]);
  for (const change of [{ command: `${sessionHook.command} ` }, { timeout: 10 }, { async: true }, { statusMessage: "running" }, { additionalContextLimit: 0 }]) {
    fs.writeFileSync(store.hooksFile, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ ...sessionHook, ...change }] }] } }));
    assert.equal(store.inspect().hooks[0].approval, "modified", JSON.stringify(change));
  }
  fs.writeFileSync(store.hooksFile, JSON.stringify({ hooks: { SessionStart: [{ matcher: "", hooks: [sessionHook] }] } }));
  assert.equal(store.inspect().hooks[0].approval, "modified", "an explicit empty matcher is not None");
});

test("unreadable, ambiguous and unsupported Codex declarations remain visible and unknown", (t) => {
  const store = hookFixture(t);
  store.writeState([["session_start:0:0", `trusted_hash = "${SESSION_HASH}"`]]);
  for (const value of [
    { hooks: { SessionStart: [{ hooks: [{ ...sessionHook, future: true }] }] } },
    { hooks: { SessionStart: [{ future: true, hooks: [sessionHook] }] } },
    { hooks: { FutureEvent: [sessionGroup] } },
    { future: true, hooks: { SessionStart: [sessionGroup] } }
  ]) {
    fs.writeFileSync(store.hooksFile, JSON.stringify(value));
    const codex = store.inspect();
    assert.equal(codex.hooks[0].approval, "unknown");
    assert.match(codexHostLines(codex, store.root).join("\n"), /无法核验/u);
  }
  for (const bytes of [
    "{", "null", '{"hooks":[]}', '{"hooks":{"SessionStart":{}}}', '{"hooks":{"SessionStart":[{}]}}', '{"hooks":{},"hooks":{}}',
    ...["600.0", "6e2", "-0", "9007199254740992", "9007199254740991.1"].map((number) => `{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"dove hook session-start --host codex","timeout":${number}}]}]}}`),
    Buffer.concat([Buffer.from('{"hooks":{},"invalid":"'), Buffer.from([0xff]), Buffer.from('"}')])
  ]) {
    fs.writeFileSync(store.hooksFile, bytes);
    assert.ok(store.inspect().issues.length, bytes);
  }
  fs.writeFileSync(store.hooksFile, JSON.stringify({ hooks: { SessionStart: [sessionGroup] } }));
  for (const bytes of ["[broken", 'hooks = "invalid"', 'hooks.state = "invalid"', "hooks = 2026-11-27", "hooks.state = 2026-11-27"]) {
    fs.writeFileSync(store.config, bytes);
    const codex = store.inspect();
    assert.equal(codex.hooks[0].approval, "unknown");
    assert.equal(codex.hooks[0].enabled, null);
    assert.ok(codex.issues.length);
  }
  for (const unreadable of [store.config, store.hooksFile]) {
    const fsOps = { ...fs, readFileSync(file, ...args) {
      if (file === unreadable) throw Object.assign(new Error("unreadable"), { code: "EACCES" });
      return fs.readFileSync(file, ...args);
    } };
    assert.ok(store.inspect({ fsOps }).issues.length, unreadable);
  }
});

test("source doctor keeps static success while reporting Codex approval work, without side effects", (t) => {
  const { root, home, options } = setup(t);
  const cli = fileURLToPath(new URL("../bin/dove.mjs", import.meta.url));
  const run = (args) => spawnSync(process.execPath, [cli, ...args, "--project", root], { cwd: root, env: { ...process.env, ...options.env }, encoding: "utf8", timeout: 20_000 });
  const initialized = run(["init", "--host", "codex", "--json"]);
  assert.equal(initialized.status, 0, initialized.stderr);
  const config = path.join(home, ".codex/config.toml");
  fs.writeFileSync(config, `[projects.${JSON.stringify(root)}]\ntrust_level = "trusted"\n`);
  const snapshot = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? snapshot(file) : [[file, fs.statSync(file).mtimeMs, fs.readFileSync(file).toString("base64")]];
  });
  const before = snapshot(root).concat(snapshot(home));
  const json = run(["doctor", "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const result = JSON.parse(json.stdout);
  assert.equal(result.staticChecksPassed, true);
  assert.ok(result.codex.hooks.every(({ approval }) => approval === "untrusted"));
  const plain = run(["doctor"]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /还没批准.*SessionStart/u);
  assert.doesNotMatch(plain.stdout, /无需处理/u);
  assert.deepEqual(snapshot(root).concat(snapshot(home)), before, "doctor writes neither integration nor approval/config files");
});
