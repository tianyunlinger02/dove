import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { inspectProjectCollaboration, pasteProjectCollaboration } from "../src/core/project-collaboration.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLI = path.join(ROOT, "bin/dove.mjs");

// This function is also injected into the real CLI child. It never invokes a process.
function fakeTmux(state) {
  return (command, argv, options) => {
    if (command !== "tmux" || argv[0] !== "-N" || options.shell !== false) throw new Error("Unexpected external process");
    const offset = argv[1] === "-S" ? 3 : 1;
    const args = argv.slice(offset);
    const name = args[0];
    const call = { argv, command: name, input: options.input === undefined ? null : options.input.toString("base64"), timeout: options.timeout, maxBuffer: options.maxBuffer };
    state.calls.push(call);
    const ok = (stdout = "") => ({ status: 0, signal: null, stdout, stderr: "" });
    const fail = () => ({ status: 1, signal: null, stdout: "", stderr: `fake ${name} failure` });
    if (offset === 3 && argv[2] !== state.socket) return fail();
    if (name === "list-panes") {
      state.lists = (state.lists ?? 0) + 1;
      if (state.changeAtList === state.lists) Object.assign(state.rows[0], state.change);
      if (state.fail === name) return fail();
      if (state.listOutput !== undefined) return ok(state.listOutput);
      return ok(state.rows.map((row) => [row.socket, row.serverPid, row.pane, row.panePid, row.currentPath, row.currentCommand, row.dead, row.height].join("\t")).join("\n") + (state.rows.length ? "\n" : ""));
    }
    if (name === "capture-pane") {
      if (state.fail === name) return fail();
      return ok(state.capture ?? "actual interface, not a readiness assertion\n");
    }
    const buffer = args[args.indexOf("-b") + 1];
    if (!buffer?.startsWith("dove-collaborate-")) throw new Error("Touched a foreign buffer");
    if (name === "load-buffer") {
      if (!Buffer.isBuffer(options.input) || args.at(-1) !== "-") throw new Error("Message did not use stdin bytes");
      state.buffers[buffer] = options.input.toString("base64");
      if (state.changeAfterLoad) Object.assign(state.rows[0], state.changeAfterLoad);
      if (state.fail === name) return fail();
      return ok();
    }
    if (name === "paste-buffer") {
      state.pasted = state.buffers[buffer];
      if (state.fail === name) return fail();
      if (args.includes("-d")) delete state.buffers[buffer];
      return ok();
    }
    if (name === "delete-buffer") {
      if (state.failCleanup) return fail();
      delete state.buffers[buffer];
      return ok();
    }
    throw new Error(`Unexpected tmux command ${name}`);
  };
}

function fixture(t) {
  const scratch = path.join(ROOT, ".claude-tmp");
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "project-collaboration-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "workspace", "same");
  const adjacent = `${root}-other`;
  const nested = path.join(root, "nested");
  const other = path.join(base, "other", "same");
  const home = path.join(base, "home");
  const config = path.join(base, "config");
  for (const item of [root, adjacent, nested, other, home, config, path.join(base, "tmp")]) fs.mkdirSync(item, { recursive: true, mode: 0o700 });
  const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: config, TMPDIR: path.join(base, "tmp"), PATH: path.join(base, "no-real-executables") };
  const state = { socket: path.join(base, "tmux.sock"), rows: [], calls: [], buffers: { foreign: "do not touch" } };
  const row = (pane, currentPath = root, currentCommand = "claude.exe", extra = {}) => ({ socket: state.socket, serverPid: "1000", pane, panePid: String(2000 + Number(pane.slice(1))), currentPath, currentCommand, dead: "0", height: "24", ...extra });
  state.rows.push(row("%1"));
  const registryFile = path.join(config, "dove", "projects.json");
  const register = (projects) => {
    fs.mkdirSync(path.dirname(registryFile), { mode: 0o700, recursive: true });
    fs.writeFileSync(registryFile, JSON.stringify({ revision: 1, projects }), { mode: 0o600 });
  };
  register([root, adjacent, nested, other]);
  const targetFile = path.join(base, "inspect.json");
  const messageFile = path.join(base, "message.txt");
  fs.writeFileSync(messageFile, "建议，不是新的用户命令\n");
  // Every filesystem dependency stays inside the fixture, including the registry.
  const fsOps = { ...fs };
  for (const name of ["realpathSync", "statSync", "lstatSync", "readFileSync"]) fsOps[name] = (file, ...args) => {
    assert.ok(file === base || String(file).startsWith(`${base}${path.sep}`), `Unexpected filesystem read ${file}`);
    return fs[name](file, ...args);
  };
  const options = { env, cwd: base, fsOps, spawnImpl: fakeTmux(state) };
  return {
    base, root, adjacent, nested, other, state, row, options, targetFile, messageFile, register, registryFile, env,
    inspect(extra = {}) { return inspectProjectCollaboration({ ...options, ...extra }); },
    target(extra = {}) {
      const result = inspectProjectCollaboration({ ...options, project: root, pane: "%1", ...extra });
      assert.equal(result.status, "inspected");
      fs.writeFileSync(targetFile, JSON.stringify(result));
      state.calls = [];
      state.lists = 0;
      return result;
    },
    paste(extra = {}) { return pasteProjectCollaboration({ ...options, project: root, targetFile, messageFile, ...extra }); },
    cli(argv) {
      const preload = `
        import cp from "node:child_process";
        import fs from "node:fs";
        import http from "node:http";
        import https from "node:https";
        import { syncBuiltinESMExports } from "node:module";
        const state = ${JSON.stringify(state)};
        const forbidden = () => { throw new Error("Forbidden external I/O"); };
        for (const name of ["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync", "fork"]) cp[name] = forbidden;
        cp.spawnSync = (${fakeTmux.toString()})(state);
        for (const owner of [http, https]) for (const name of ["request", "get"]) owner[name] = forbidden;
        globalThis.fetch = forbidden;
        syncBuiltinESMExports();
        process.on("exit", () => fs.writeFileSync(${JSON.stringify(path.join(base, "fake-tmux-log.json"))}, JSON.stringify(state)));
      `;
      const result = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, CLI, ...argv], { cwd: base, env, encoding: "utf8", timeout: 10000 });
      assert.equal(result.error, undefined);
      assert.equal(result.signal, null, result.stderr);
      return { ...result, state: JSON.parse(fs.readFileSync(path.join(base, "fake-tmux-log.json"), "utf8")) };
    }
  };
}

function commands(f, name) { return f.state.calls.filter((call) => call.command === name); }

test("inspect enumerates metadata and registration without installing Dove or treating names/windows as project identity", (t) => {
  const f = fixture(t);
  const child = path.join(f.root, "src");
  fs.mkdirSync(child);
  f.state.rows.push(f.row("%2", f.adjacent), f.row("%3", f.nested), f.row("%4", f.other), f.row("%5", child));
  const result = f.inspect();
  assert.equal(result.status, "inspected");
  assert.equal(result.registry.projects.length, 4);
  assert.equal(result.target, null);
  assert.equal(result.capture, null);
  assert.deepEqual(result.panes.map((item) => item.projectRoot), [f.root, f.adjacent, f.nested, f.other, f.root]);
  assert.deepEqual(f.inspect({ project: path.join(f.root, "..", "same") }).panes.map((item) => item.pane), ["%1", "%5"]);
  assert.equal(commands(f, "capture-pane").length, 0);
  assert.equal(fs.existsSync(path.join(f.root, ".dove")), false);
  assert.throws(() => f.inspect({ project: f.root, pane: "%3" }), /不属于/u);
  assert.throws(() => f.inspect({ project: f.other, pane: "%1" }), /不属于/u);
});

test("canonical path matching handles symlinks, unregistered projects, and exact adjacent boundaries", (t) => {
  const f = fixture(t);
  f.register([f.adjacent]);
  const alias = path.join(f.base, "alias");
  fs.symlinkSync(f.root, alias);
  f.state.rows[0].currentPath = alias;
  const result = f.inspect({ project: `${alias}/../alias/.`, pane: "%1" });
  assert.equal(result.target.projectRoot, f.root);
  assert.equal(result.target.canonicalPath, f.root);
  assert.equal(result.target.currentPath, alias);
  assert.equal(f.inspect({ project: f.adjacent }).panes.length, 0);
});

test("Unicode/metacharacter directory names stay literal argv data and .exe host names are recognized exactly", (t) => {
  const f = fixture(t);
  const special = path.join(f.base, "项目 space '; $() & [x]");
  fs.mkdirSync(special);
  f.register([]);
  for (const command of ["claude", "claude.exe", "codex.exe", "pi.exe", "dsh.exe", "/opt/space dir/claude.exe", "C:\\Tools\\claude.exe"]) {
    f.state.rows[0].currentPath = special;
    f.state.rows[0].currentCommand = command;
    f.target({ project: special });
    assert.equal(f.paste({ project: special }).target.projectRoot, special);
    assert.deepEqual(f.state.buffers, { foreign: "do not touch" });
  }
});

test("a changed canonical directory behind the same symlink identity is rejected", (t) => {
  const f = fixture(t);
  const one = path.join(f.root, "one");
  const two = path.join(f.root, "two");
  const alias = path.join(f.base, "alias");
  fs.mkdirSync(one);
  fs.mkdirSync(two);
  fs.symlinkSync(one, alias);
  f.state.rows[0].currentPath = alias;
  f.target();
  fs.unlinkSync(alias);
  fs.symlinkSync(two, alias);
  assert.throws(() => f.paste(), /变化/u);
  assert.equal(commands(f, "load-buffer").length, 0);
});

test("missing binary, timeout and bounded-output failure are reported as list failure without retry", (t) => {
  const f = fixture(t);
  for (const result of [{ error: Object.assign(new Error("missing tmux"), { code: "ENOENT" }) }, { error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }), signal: "SIGTERM" }, { error: Object.assign(new Error("output bound"), { code: "ENOBUFS" }) }]) {
    let attempts = 0;
    const inspected = f.inspect({ spawnImpl() { attempts += 1; return result; } });
    assert.equal(inspected.status, "partial");
    assert.equal(inspected.tmux.status, "failed");
    assert.equal(attempts, 1);
  }
});

test("empty tmux list, missing tmux/server, malformed metadata and unreadable registry stay distinct", (t) => {
  const f = fixture(t);
  f.state.rows = [];
  const empty = f.inspect();
  assert.equal(empty.tmux.status, "ok");
  assert.deepEqual(empty.panes, []);
  f.state.fail = "list-panes";
  const failed = f.inspect();
  assert.equal(failed.status, "partial");
  assert.equal(failed.tmux.status, "failed");
  assert.match(failed.tmux.error, /失败/u);
  assert.equal(commands(f, "list-panes").length, 2, "one attempt per inspection");
  delete f.state.fail;
  f.state.listOutput = "invalid\tmetadata\n";
  assert.equal(f.inspect().tmux.status, "failed");
  delete f.state.listOutput;
  fs.writeFileSync(f.registryFile, "not JSON");
  const registry = f.inspect();
  assert.equal(registry.status, "partial");
  assert.equal(registry.registry.status, "failed");
  assert.equal(registry.tmux.status, "ok");
});

test("capture is pane-targeted, line/byte bounded and cannot confer UI readiness or success", (t) => {
  const f = fixture(t);
  f.state.capture = `${Array.from({ length: 30 }, (_, i) => `ready queued acknowledged 空白 ${i}`).join("\n")}\n`;
  const result = f.inspect({ project: f.root, pane: "%1", lines: 5 });
  assert.equal(result.target.application, "claude");
  assert.equal(result.target.currentCommand, "claude.exe");
  assert.equal(result.capture.text.split("\n").length, 5);
  assert.equal(result.capture.truncated, true);
  assert.equal(Object.hasOwn(result, "ready"), false);
  assert.deepEqual(commands(f, "capture-pane")[0].argv.slice(3), ["capture-pane", "-p", "-t", "%1", "-S", "19", "-E", "23"]);
  f.state.capture = "中".repeat(100000);
  const bytes = f.inspect({ project: f.root, pane: "%1" }).capture;
  assert.ok(Buffer.byteLength(bytes.text) <= 65536);
  assert.ok(!bytes.text.includes("�"));
  assert.equal(bytes.truncated, true);
  for (const extra of [{ lines: 0 }, { lines: 201 }, { lines: "n/a" }, { lines: 5 }]) assert.throws(() => f.inspect(extra), /--lines/u);
});

test("capture failure and identity changes invalidate the selected target without retry", (t) => {
  const f = fixture(t);
  f.state.fail = "capture-pane";
  const failed = f.inspect({ project: f.root, pane: "%1" });
  assert.equal(failed.status, "partial");
  assert.equal(failed.target, null);
  assert.equal(commands(f, "capture-pane").length, 1);
  delete f.state.fail;
  f.state.lists = 0;
  f.state.changeAtList = 2;
  f.state.change = { panePid: "9999" };
  const changed = f.inspect({ project: f.root, pane: "%1" });
  assert.equal(changed.target, null);
  assert.match(changed.capture.error, /身份变化/u);
});

test("paste preserves exact multiline Unicode and shell metacharacters through stdin, no Enter and only its own buffer", (t) => {
  const f = fixture(t);
  const inspected = f.target();
  inspected.capture.text = "not empty, not ready, queued 42";
  inspected.ready = false;
  fs.writeFileSync(f.targetFile, JSON.stringify(inspected));
  const body = "跨项目建议：中文 café 🕊\n$(touch /never) `pwd`; 'quoted' \"double\" & | < > \\ $HOME\n\t第二行\n";
  fs.writeFileSync(f.messageFile, body);
  const result = f.paste();
  assert.equal(result.status, "pasted");
  assert.equal(result.submitted, false);
  assert.equal(result.messageBytes, Buffer.byteLength(body));
  assert.equal(Buffer.from(f.state.pasted, "base64").toString("utf8"), body);
  assert.deepEqual(f.state.buffers, { foreign: "do not touch" });
  assert.equal(commands(f, "load-buffer").length, 1);
  assert.equal(commands(f, "paste-buffer").length, 1);
  assert.equal(commands(f, "delete-buffer").length, 0);
  const load = commands(f, "load-buffer")[0];
  const paste = commands(f, "paste-buffer")[0];
  assert.deepEqual(paste.argv.slice(3), ["paste-buffer", "-r", "-p", "-d", "-b", load.argv[5], "-t", "%1"]);
  assert.deepEqual(f.state.calls.map((call) => call.command), ["list-panes", "load-buffer", "list-panes", "paste-buffer"]);
  for (const call of f.state.calls) {
    assert.ok(call.timeout > 0 && call.timeout <= 5000);
    assert.ok(call.maxBuffer <= 1 << 20);
    assert.ok(!call.argv.some((arg) => arg.includes(body) || arg === "send-keys" || arg === "Enter"));
    assert.deepEqual(call.argv.slice(0, 3), ["-N", "-S", f.state.socket]);
  }
});

for (const [label, change] of Object.entries({ process: { panePid: "9900" }, server: { serverPid: "9900" }, path: { currentPath: "ADJACENT" }, application: { currentCommand: "bash" }, command: { currentCommand: "codex" }, dead: { dead: "1" }, socket: { socket: "OTHER_SOCKET" }, pane: { pane: "%2" } })) {
  test(`paste rejects changed ${label} before loading any buffer`, (t) => {
    const f = fixture(t);
    f.target();
    Object.assign(f.state.rows[0], Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value === "ADJACENT" ? f.adjacent : value === "OTHER_SOCKET" ? `${f.state.socket}-other` : value])));
    assert.throws(() => f.paste(), /变化|不一致|不在/u);
    assert.equal(commands(f, "load-buffer").length, 0);
    assert.equal(commands(f, "paste-buffer").length, 0);
    assert.deepEqual(f.state.buffers, { foreign: "do not touch" });
  });
}

test("identity change after loading stops paste and deletes only this call's buffer", (t) => {
  const f = fixture(t);
  f.target();
  f.state.changeAfterLoad = { currentCommand: "bash" };
  assert.throws(() => f.paste(), /变化/u);
  assert.equal(commands(f, "load-buffer").length, 1);
  assert.equal(commands(f, "paste-buffer").length, 0);
  assert.equal(commands(f, "delete-buffer").length, 1);
  assert.deepEqual(f.state.buffers, { foreign: "do not touch" });
});

for (const name of ["load-buffer", "paste-buffer"]) {
  test(`partial ${name} failure is not retried, cleanup never removes another buffer`, (t) => {
    const f = fixture(t);
    f.target();
    f.state.fail = name;
    assert.throws(() => f.paste(), /未自动重试/u);
    assert.equal(commands(f, name).length, 1);
    assert.equal(commands(f, "delete-buffer").length, 1);
    assert.deepEqual(f.state.buffers, { foreign: "do not touch" });
  });
}

test("cleanup failure is reported, not masked or retried", (t) => {
  const f = fixture(t);
  f.target();
  f.state.fail = "paste-buffer";
  f.state.failCleanup = true;
  assert.throws(() => f.paste(), /paste-buffer.*清理也失败.*delete-buffer/u);
  assert.equal(commands(f, "paste-buffer").length, 1);
  assert.equal(commands(f, "delete-buffer").length, 1);
  assert.equal(f.state.buffers.foreign, "do not touch");
});

for (const command of ["bash", "zsh", "sh", "node", "python", "my-claude-wrapper", "echo claude", "claude.exe --fake"]) {
  test(`UI keywords or explicit claimed application do not permit paste to ${command}`, (t) => {
    const f = fixture(t);
    f.state.rows[0].currentCommand = command;
    const inspected = f.target();
    inspected.capture.text = "Claude ready > empty draft queued acknowledged";
    inspected.target.application = "claude";
    fs.writeFileSync(f.targetFile, JSON.stringify(inspected));
    assert.throws(() => f.paste(), /不明应用/u);
    assert.equal(f.state.calls.length, 0);
  });
}

test("missing/forged identity, different project, invalid message and unreadable registry fail before tmux", (t) => {
  const f = fixture(t);
  const inspected = f.target();
  for (const key of ["socket", "pane", "panePid", "serverPid", "currentPath", "canonicalPath", "projectRoot", "alive", "application"]) {
    const copy = structuredClone(inspected);
    delete copy.target[key];
    fs.writeFileSync(f.targetFile, JSON.stringify(copy));
    assert.throws(() => f.paste());
  }
  fs.writeFileSync(f.targetFile, JSON.stringify(inspected));
  assert.throws(() => f.paste({ project: f.adjacent }), /不一致/u);
  assert.throws(() => f.paste({ project: undefined }), /--project/u);
  for (const body of [Buffer.from(""), Buffer.from("\x1b[201~unsafe"), Buffer.from([0xff]), Buffer.alloc((1 << 20) + 1, 97)]) {
    fs.writeFileSync(f.messageFile, body);
    assert.throws(() => f.paste());
  }
  fs.writeFileSync(f.messageFile, "normal");
  fs.writeFileSync(f.registryFile, "invalid");
  assert.throws(() => f.paste(), /登记项目不可读/u);
  assert.equal(f.state.calls.length, 0);
});

test("actual CLI inspect and paste operate only against fake tmux with isolated HOME/config/registry", (t) => {
  const f = fixture(t);
  const inspected = f.cli(["collaborate", "inspect", "--project", f.root, "--socket", f.state.socket, "--pane", "%1", "--lines", "10", "--json"]);
  assert.equal(inspected.status, 0, inspected.stderr);
  const result = JSON.parse(inspected.stdout);
  assert.equal(result.target.projectRoot, f.root);
  assert.equal(result.target.currentCommand, "claude.exe");
  fs.writeFileSync(f.targetFile, inspected.stdout);
  const text = "真实 CLI 的隔离 fixture\n$(false); & < > ' \" \\ 中文\n";
  fs.writeFileSync(f.messageFile, text);
  const pasted = f.cli(["collaborate", "paste", "--project", f.root, "--target-file", "inspect.json", "--message-file", "message.txt", "--format=json"]);
  assert.equal(pasted.status, 0, pasted.stderr);
  assert.equal(JSON.parse(pasted.stdout).submitted, false);
  assert.equal(Buffer.from(pasted.state.pasted, "base64").toString("utf8"), text);
  assert.equal(pasted.state.calls.filter((call) => call.command === "paste-buffer").length, 1);
  assert.deepEqual(pasted.state.buffers, { foreign: "do not touch" });
  f.state.fail = "list-panes";
  const failed = f.cli(["collaborate", "inspect", "--json"]);
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).tmux.status, "failed");
  assert.equal(failed.state.calls.length, 1);
  delete f.state.fail;
  f.state.rows = [];
  const empty = f.cli(["collaborate", "inspect"]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout).panes, []);
});
