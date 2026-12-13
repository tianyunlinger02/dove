import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { DSH_HOOKS_PATH, DSH_INSTRUCTIONS_PATH } from "../src/core/dsh-integration.mjs";
import { PI_EXTENSION_PATH, renderPiExtension } from "../src/core/pi-integration.mjs";
import { resourcesForHosts } from "../src/core/project-installation-resources.mjs";
import { stopOutput } from "../src/core/stop-hook.mjs";
import { userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";
import { piSessionsDirectory, refreshUserOriginals } from "../src/core/user-originals.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function temp(t, prefix) {
  const root = fs.mkdtempSync(path.join(process.env.DOVE_TEST_TMPDIR || os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("pi gets the shared Skills and role files with one Dove extension", () => {
  const paths = resourcesForHosts(["pi"]).map((entry) => entry.path);
  for (const expected of [PI_EXTENSION_PATH, ".agents/skills/dove-research/SKILL.md", ".agents/skills/dove-paper-search/SKILL.md", ".dove/install/OPERATING_MANUAL.md", ".dove/install/DOVE.md", ".dove/install/MENTOR.md", ".dove/install/CHECK.md"]) {
    assert.ok(paths.includes(expected), expected);
  }
  const extension = renderPiExtension();
  assert.ok(extension.includes("technical design, substantial implementation and short checks"), "the caller sees the technical role's implementation duty");
  for (const piece of ['pi.on("before_agent_start"', 'pi.on("session_compact"', 'pi.on("agent_end"', 'name: "dove_agent"', 'name: "dove_paper_search"', 'name: "dove_web"', '"hook", event, "--host", "pi"', "DOVE_PI_ROLE"]) {
    assert.ok(extension.includes(piece), piece);
  }
});

test("dsh gets the manual in AGENTS.local.md and Claude-format hooks for its bridge", () => {
  const resources = resourcesForHosts(["dsh"]);
  const manual = resources.find((entry) => entry.path === DSH_INSTRUCTIONS_PATH);
  assert.match(manual.content, /# Dove 操作说明/u);
  const hooks = JSON.parse(resources.find((entry) => entry.path === DSH_HOOKS_PATH).content).hooks;
  assert.deepEqual(Object.keys(hooks), ["SessionStart", "UserPromptSubmit", "Stop"]);
  for (const [event, entries] of Object.entries(hooks)) assert.match(entries[0].hooks[0].command, /^dove hook (?:session-start|user-prompt-submit|stop) --host dsh$/u, event);
  assert.ok(resources.some((entry) => entry.path === ".dsh/skills/dove-research/SKILL.md"));
});

test("pi Stop delivers a changed stage once, not another follow-up for tool work", (t) => {
  const root = temp(t, "dove-pi-stop-");
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Current round: rounds/004-brief.md\nRound status: ongoing\n");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-brief.md"), "Author: host\n对准：完整任务\n见分晓：2099-01-05（开始：2099-01-01）\n");
  const options = { project: root, host: "pi" };
  const guidance = { version: "test" };
  const transcript = path.join(root, "session.jsonl");
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "message", message: { role: "user", content: "现在进展怎么样？" } })}\n`);
  const payload = { hook_event_name: "Stop", session_id: "p1", transcript_path: transcript, stop_hook_active: true };
  userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "p1", prompt: "现在进展怎么样？" }, guidance, options);
  assert.equal(stopOutput(payload, options), null, "the prompt already delivered the running stage");
  fs.appendFileSync(transcript, `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "bash" }] } })}\n`);
  assert.equal(stopOutput(payload, options), null, "tool work alone does not earn a follow-up");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), "判定：兑现\n结果证据：真实评测\n实测：1/1\n");
  const push = stopOutput(payload, options);
  assert.equal(push.decision, "block");
  assert.ok(push.reason.startsWith("Dove："));
  assert.ok(push.reason.includes("科研结点与推进"));
  assert.equal(stopOutput(payload, options), null);
  assert.equal(userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "p1", prompt: push.reason }, guidance, options), null);
});

test("dsh's transcript-free Stop sends only a changed stage and ignores returned pushes", (t) => {
  const root = temp(t, "dove-dsh-stop-");
  fs.mkdirSync(path.join(root, ".dove/research/rounds"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Current round: rounds/004-brief.md\nRound status: ongoing\n");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-brief.md"), "Author: host\n对准：完整任务\n见分晓：2099-01-05（开始：2099-01-01）\n");
  const options = { project: root, host: "dsh" };
  let now = Date.parse("2026-11-18T10:00:00Z");
  const at = () => ({ ...options, now: (now += 1000) });
  // The bridge always says stop_hook_active: false.
  const stop = { hook_event_name: "Stop", session_id: "d1", transcript_path: "", stop_hook_active: false };
  userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "d1", prompt: "继续" }, { version: "test" }, at());
  assert.equal(stopOutput(stop, at()), null, "the running stage has already been delivered");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), "判定：兑现\n结果证据：真实评测\n实测：1/1\n");
  const push = stopOutput(stop, at());
  assert.equal(push.decision, "block");
  assert.ok(push.reason.startsWith("Dove："));
  assert.ok(push.reason.includes("科研结点与推进"));
  assert.equal(stopOutput(stop, at()), null);
  // Dove's push comes back through the prompt hook; it adds nothing and is not the user speaking.
  const guidance = { version: "test", note: "" };
  assert.equal(userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "d1", transcript_path: "", prompt: push.reason }, guidance, at()), null);
  assert.equal(stopOutput(stop, at()), null, "Dove's own push cannot repeat the stage");
  userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "d1", prompt: "<task-notification>finished</task-notification>" }, guidance, at());
  const returned = stopOutput(stop, at());
  assert.match(returned.reason, /^Dove：后台结果已交回/u, "returned background work earns one more continuation");
  assert.equal(userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "d1", transcript_path: "", prompt: returned.reason }, guidance, at()), null);
  assert.equal(stopOutput(stop, at()), null, "an automatic notification does not change the recorded stage");
  // A new user turn alone does not change the recorded stage either.
  userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "d1", transcript_path: "", prompt: "现在进展怎么样？" }, guidance, at());
  assert.equal(stopOutput(stop, at()), null);
});

test("the user's words in pi sessions join the originals summary", (t) => {
  const root = temp(t, "dove-pi-originals-");
  const agentDir = path.join(root, "pi-agent");
  const env = { HOME: path.join(root, "home"), PI_CODING_AGENT_DIR: agentDir };
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, ".dove/install"), { recursive: true });
  const directory = piSessionsDirectory(project, { env });
  assert.equal(path.basename(directory), `--${project.replace(/^\//u, "").replace(/\//gu, "-")}--`);
  fs.mkdirSync(directory, { recursive: true });
  const records = [
    { type: "session", cwd: project },
    { type: "message", timestamp: "2026-11-18T09:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "我要的是模型自己学会这件事，不要写规则" }] } },
    { type: "custom_message", customType: "dove-context", content: "Dove 注入的上下文不是用户的话" },
    { type: "message", timestamp: "2026-11-18T09:05:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "好的" }] } }
  ];
  fs.writeFileSync(path.join(directory, "2026-11-18T09-00-00_abcdef12.jsonl"), records.map((record) => JSON.stringify(record)).join("\n"));
  const result = refreshUserOriginals(project, { env, home: env.HOME });
  const summary = fs.readFileSync(path.join(project, result.path), "utf8");
  assert.match(summary, /本人 · 我要的是模型自己学会这件事，不要写规则/u);
  assert.doesNotMatch(summary, /Dove 注入的上下文/u);
});

test("the hook commands find a pi or dsh project from the payload's cwd", (t) => {
  const project = temp(t, "dove-pi-hook-");
  const env = { ...process.env, HOME: path.join(project, "home"), XDG_CONFIG_HOME: path.join(project, "home/.config") };
  const cli = (args, input = "") => spawnSync(process.execPath, [path.join(ROOT, "bin/dove.mjs"), ...args], { cwd: project, env, input, encoding: "utf8", timeout: 20_000 });
  assert.equal(cli(["init", "--project", project, "--host", "pi,dsh", "--json"]).status, 0);
  assert.ok(fs.existsSync(path.join(project, PI_EXTENSION_PATH)));
  assert.ok(fs.existsSync(path.join(project, DSH_INSTRUCTIONS_PATH)));
  for (const input of ["", "{", JSON.stringify({ hook_event_name: "PostToolUse", session_id: "legacy-dsh" })]) {
    const result = cli(["hook", "post-tool-use", "--host", "dsh"], input);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "");
  }
  for (const host of ["pi", "dsh"]) {
    const result = cli(["hook", "user-prompt-submit", "--host", host], JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "继续", session_id: `${host}-s`, cwd: project }));
    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /^Dove \d/u, host);
  }
});
