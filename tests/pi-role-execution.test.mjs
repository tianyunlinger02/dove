import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { renderPiExtension } from "../src/core/pi-integration.mjs";
import { COMMAND_SURFACE_BY_ID, DOVE_INTERNAL_METHOD_PATHS } from "../src/core/command-manifest.mjs";
import { resourcesForHosts } from "../src/core/project-installation-resources.mjs";

test("pi role execution reports completion, failure, cancellation and the role-specific timeout", { timeout: 10000 }, async () => {
  const base = process.env.DOVE_TEST_TMPDIR || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, "dove-pi-role-"));
  const resources = resourcesForHosts(["pi"]);
  for (const relative of [".dove/install/OPERATING_MANUAL.md", ".dove/install/DREAMER.md", ...Object.values(DOVE_INTERNAL_METHOD_PATHS)]) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), resources.find(({ path }) => path === relative).content);
  }
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  const hook = path.join(bin, "dove");
  fs.writeFileSync(hook, `#!${process.execPath}\nprocess.stdin.resume();\nprocess.stdin.on("end", () => process.stdout.write(JSON.stringify({hookSpecificOutput:{additionalContext:"fixture snapshot"}})));\n`, { mode: 0o755 });
  const fakePi = path.join(root, "fake-pi.mjs");
  fs.writeFileSync(fakePi, `import fs from "node:fs";
const task = process.argv.at(-1);
const send = (text, errorMessage) => process.stdout.write(JSON.stringify({type:"message_end",message:{role:"assistant",content:[{type:"text",text}],...(errorMessage ? {errorMessage} : {})}}) + "\\n");
if (task.endsWith("success")) { send("intermediate"); send("final answer"); }
else if (task.endsWith("dreamer")) {
  const prompts = process.argv.flatMap((arg, index) => arg === "--append-system-prompt" ? [fs.readFileSync(process.argv[index + 1], "utf8")] : []);
  send(JSON.stringify({ role: process.env.DOVE_PI_ROLE, prompts, tools: process.argv[process.argv.indexOf("--tools") + 1] }));
}
else if (task.endsWith("failure")) { send("partial work"); process.exitCode = 7; }
else if (task.endsWith("reported-error")) { send("partial work", "fixture failure"); }
else if (task.endsWith("slow")) { send("starting"); setTimeout(() => send("slow final"), 350); }
else if (task.endsWith("cancel")) { fs.writeFileSync(process.env.FAKE_PI_STARTED, String(process.pid)); send("partial work"); setInterval(() => {}, 1000); }
else if (task.endsWith("pre-abort")) { fs.writeFileSync(process.env.FAKE_PI_STARTED, String(process.pid)); send("unexpected start"); }
`);
  let source = renderPiExtension();
  const typeImport = 'import { Type } from "typebox";';
  const timeout = "const ROLE_TIMEOUT_MS = 60 * 60 * 1000;";
  assert.ok(source.includes(typeImport) && source.includes(timeout));
  source = source.replace(typeImport, "const Type = { Object: (x) => x, String: (x) => x, Optional: (x) => x, Any: (x) => x };")
    .replace(timeout, "const ROLE_TIMEOUT_MS = 100;");
  const extension = path.join(root, "extension.mjs");
  fs.writeFileSync(extension, source);
  const variables = ["PATH", "HOME", "XDG_CONFIG_HOME", "TMPDIR", "DOVE_PI_ROLE", "FAKE_PI_STARTED"];
  const oldEnv = Object.fromEntries(variables.map((key) => [key, process.env[key]]));
  const oldArgv = process.argv[1];
  const started = path.join(root, "started");
  const controller = new AbortController();
  try {
    process.env.PATH = bin;
    process.env.HOME = root;
    process.env.XDG_CONFIG_HOME = path.join(root, "config");
    process.env.TMPDIR = root;
    process.env.FAKE_PI_STARTED = started;
    delete process.env.DOVE_PI_ROLE;
    process.argv[1] = fakePi;
    let tool;
    const handlers = new Map();
    const pi = { registerTool(value) { if (value.name === "dove_agent") tool = value; }, on(name, handler) { handlers.set(name, handler); } };
    (await import(pathToFileURL(extension).href)).default(pi);
    assert.ok(tool);
    for (const prompt of ["ordinary request", "formal delivery"]) {
      const turn = await handlers.get("before_agent_start")({ systemPrompt: "host prompt", prompt }, { cwd: root });
      for (const [slug, methodPath] of Object.entries(DOVE_INTERNAL_METHOD_PATHS)) {
        const method = COMMAND_SURFACE_BY_ID[`dove.${slug}`];
        assert.equal(turn.systemPrompt.split(method.contract.ambientParticipation).length - 1, 1, `pi's ordinary-turn path retains the ${slug} instruction`);
        assert.ok(turn.systemPrompt.includes(`\`${methodPath}\``));
        assert.equal(fs.readFileSync(path.join(root, methodPath), "utf8"), resources.find(({ path }) => path === methodPath).content);
        assert.equal(fs.existsSync(path.join(root, `.agents/skills/dove-${slug}/SKILL.md`)), false, `${slug} is not discoverable as a user Skill`);
        for (const action of method.contract.actions) assert.equal(turn.systemPrompt.includes(action), false, "full methods remain on demand");
      }
    }
    for (const role of ["dove", "dove-mentor", "dove-check", "dove-dreamer"]) {
      process.env.DOVE_PI_ROLE = role;
      const childEvents = [];
      const childTools = [];
      const child = await import(`${pathToFileURL(extension).href}?role=${role}`);
      child.default({ registerTool(value) { childTools.push(value.name); }, on(name) { childEvents.push(name); } });
      assert.ok(childEvents.every((event) => event === "session_shutdown"), `${role}: only source-tool cleanup, no main-session event hook or daily scheduling`);
      assert.equal(childTools.includes("dove_agent"), false, `${role}: no recursive role launcher`);
    }
    delete process.env.DOVE_PI_ROLE;
    const run = (role, task, signal) => tool.execute("fixture", { role, task }, signal, () => {}, { cwd: root });
    const dreamer = JSON.parse((await run("dove-dreamer", "dreamer")).content[0].text);
    assert.equal(dreamer.role, "dove-dreamer");
    assert.equal(dreamer.tools, "read,bash,edit,write,grep,find,ls");
    assert.deepEqual(dreamer.prompts, [resources.find(({ path }) => path === ".dove/install/DREAMER.md").content, "fixture snapshot"], "the native child receives the one role definition plus its factual snapshot");
    assert.equal((await run("dove", "success")).content[0].text, "final answer");
    await assert.rejects(run("dove", "failure"), /未完成.*退出码 7/u);
    await assert.rejects(run("dove", "reported-error"), /未完成.*fixture failure/u);
    assert.equal((await run("dove", "slow")).content[0].text, "slow final", "technical work is not cut off by the other roles' timer");
    await assert.rejects(run("dove-mentor", "slow"), /未完成.*超过时限/u);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await assert.rejects(run("dove", "pre-abort", alreadyAborted.signal), /未完成.*已取消/u);
    assert.equal(fs.existsSync(started), false, "an already cancelled task never starts pi");
    const pending = run("dove", "cancel", controller.signal);
    for (let attempt = 0; attempt < 200 && !fs.existsSync(started); attempt += 1) await delay(10);
    assert.equal(fs.existsSync(started), true, "the fake child starts before cancellation");
    const pid = Number(fs.readFileSync(started, "utf8"));
    controller.abort();
    await assert.rejects(pending, /未完成.*已取消/u);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the cancelled child has exited");
  } finally {
    controller.abort();
    process.argv[1] = oldArgv;
    for (const key of variables) {
      if (oldEnv[key] === undefined) delete process.env[key];
      else process.env[key] = oldEnv[key];
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
