import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_COMMAND } from "../../src/core/ambient-policy.mjs";
import { parseDoveCli } from "../../src/cli/command-parser.mjs";
import { PROJECT_HOST_IDS } from "../../src/core/host-registry.mjs";
import { renderDoveMessageReminder } from "../../src/core/dove-research-contract.mjs";
import { renderDoveResearchDecisionReminder } from "../../src/core/command-manifest.mjs";
import { prepareDream, saveDream } from "../../src/core/dream.mjs";
import { readHookState, recordSessionGuidance } from "../../src/core/hook-state.mjs";
import { initializeProjectIntegration } from "../../src/core/project-installation.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../../src/core/package-metadata.mjs";
import { dailyDreamerContext, derivedCacheFile, readDailyDreamer, readResearchSynthesis, writeDerivedCache } from "../../src/core/project-history.mjs";
import { inspectRoundState } from "../../src/core/round-state.mjs";
import { contextSize, fitContext } from "../../src/core/context-budget.mjs";
import { inspectCurrentPromptGuidance, parseUserPromptSubmitPayload, userPromptSubmitAttentionOutput, userPromptSubmitFailureOutput, userPromptSubmitOutput } from "../../src/core/user-prompt-submit-hook.mjs";
import { stopOutput } from "../../src/core/stop-hook.mjs";
import { sessionStartOutput, userOriginalSourceContext } from "../../src/core/session-start-hook.mjs";
import { HOST_MIGRATION_PENDING_PATH, renderHostMigrationPending } from "../../src/core/host-migration.mjs";
import { HANDOFF_PATH } from "../../src/core/handoff.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const scratch = process.env.TMPDIR ?? path.join(root, ".claude/tmp");
const binaries = ["bin/dove.mjs", "bin/dove-package.mjs"];
const event = (prompt = "hello", extra = {}) => ({ hook_event_name: "UserPromptSubmit", prompt, ...extra });
const NOTICE = /只提示这一次/u;

function workspace(t, hosts = ["claude"]) {
  fs.mkdirSync(scratch, { recursive: true });
  const project = fs.mkdtempSync(path.join(scratch, "dove-live-guidance-"));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const previousConfig = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(project, ".test-config");
  t.after(() => {
    if (previousConfig === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousConfig;
  });
  initializeProjectIntegration(project, { hosts, packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION });
  return project;
}

function invoke(binary, project, payload, { host, cwd, explicitProject = true } = {}) {
  const args = [path.join(root, binary), "hook", "user-prompt-submit"];
  if (explicitProject) args.push("--project", project);
  if (host !== undefined) args.push("--host", host);
  const result = spawnSync(process.execPath, args, {
    cwd, input: typeof payload === "string" ? payload : JSON.stringify(payload), encoding: "utf8", timeout: 10_000
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function context(output) {
  return output.hookSpecificOutput.additionalContext;
}

function writeResearch(project, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(project, ".dove/research", relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const automaticPrompts = [
  "<task-notification>background result</task-notification>",
  " \n<task-notification data-id=\"1\">background result</task-notification>\n ",
  "<scheduled-wakeup>resume the loop</scheduled-wakeup>",
  "<background-task>worker finished</background-task>",
  "<agent-message>worker finished</agent-message>",
  "<teammate-message>worker finished</teammate-message>",
  "Another Claude session sent a message: worker finished",
  "<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\nbackground result",
  "[Your previous response had no visible output. Please continue and produce a user-visible response.]"
];
// Background subagents or tasks handing back their results, unlike the other automatic prompts.
const returnsBackground = (prompt) => /^<(?:task-notification|background-task)(?:\s|>)/u.test(prompt.trim());
// Synthetic handoff entries, numbered so a context shows which ones it carries.
const handoffLine = (number) => `- 2026-12-10 09:${String(number % 60).padStart(2, "0")} · Codex（另一会话） · HANDOFF_${String(number).padStart(2, "0")}_ 改了方法 · 依据：rounds/004-result.md · 还在跑：无 · 下一步：接着做`;
const handoffLines = (...numbers) => numbers.map((number) => `${handoffLine(number)}\n`).join("");
const handoffShown = (text) => [...text.matchAll(/HANDOFF_(\d\d)_/gu)].map((match) => Number(match[1]));
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

test("host notifications without a record stage remain source-labelled and minimal", (t) => {
  const project = workspace(t);
  const guidance = { version: PACKAGE_VERSION };
  const options = { project, now: new Date(2026, 10, 29, 12).getTime() };
  const outputs = automaticPrompts.map((prompt) => userPromptSubmitOutput(event(prompt, { session_id: "s" }), guidance, options));
  const expected = fitContext([
    { text: `Dove ${PACKAGE_VERSION} · 自动通知，不是用户的新要求。` },
    { text: renderDoveResearchDecisionReminder("claude") },
    { text: dailyDreamerContext(project, options) }
  ], "claude");
  for (const output of outputs) {
    assert.equal(output.hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.equal(context(output), expected);
  }
  assert.equal(readDailyDreamer(project, options).due, true, "repeated notices do not publish completion");
  writeResearch(project, { "IDENTITY.md": "Current round: rounds/091-brief.md\nMethod design: rounds/092-brief.md\n" });
  const missing = context(userPromptSubmitOutput(event(automaticPrompts[0], { session_id: "s" }), guidance, options));
  assert.doesNotMatch(missing, /研究接续材料|091-brief\.md|092-brief\.md/u, "missing records are not sources");
});

test("ordinary and automatic same-stage events re-read completion across sessions and hosts without expanding scope", (t) => {
  const project = workspace(t, ["claude", "codex", "pi", "dsh"]);
  const scratchDirectory = fs.mkdtempSync(path.join(scratch, "dove-daily-delivery-"));
  t.after(() => fs.rmSync(scratchDirectory, { recursive: true, force: true }));
  writeResearch(project, {
    "IDENTITY.md": "Mainline: SYNTHETIC_GOAL\nUser restrictions: FIXTURE_BOUNDARY\nCurrent round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/003-brief.md\n",
    "rounds/003-brief.md": "## 方法设计\n### 要解决什么问题\nFIXTURE_METHOD_BODY\n### 用户答复\nFIXTURE_METHOD_REPLY\n",
    "rounds/004-brief.md": "对准：fixture target\n见分晓：2099-01-05（开始：2099-01-01）\n",
    "EVAL.md": "Synthetic source material, not an actual research result.\n"
  });
  const env = { HOME: path.join(scratchDirectory, "home"), XDG_CONFIG_HOME: path.join(scratchDirectory, "config"), TMPDIR: path.join(scratchDirectory, "tmp") };
  const options = { project, env, now: new Date(2026, 10, 29, 12).getTime(), refreshOriginals: false, ask: () => assert.fail("no model"), fetch: () => assert.fail("no network"), spawn: () => assert.fail("no host process") };
  const guidance = { version: PACKAGE_VERSION };
  const prompts = ["Continue the authorized fixture work.", "<task-notification>first result</task-notification>", "<task-notification>second result</task-notification>", "只读回答状态，不要推进研究。", "Stop after answering this bounded question."];
  const deliver = (prefix) => {
    for (const host of ["claude", "codex", "pi", "dsh"]) {
      const scoped = { ...options, host };
      const daily = dailyDreamerContext(project, scoped);
      for (const prompt of prompts) {
        const text = context(userPromptSubmitOutput(event(prompt, { session_id: `${prefix}-${host}` }), guidance, scoped));
        assert.ok(text.includes(renderDoveResearchDecisionReminder(host)), `${host}: method pointer on every event`);
        assert.ok(text.includes(daily), `${host}: current completion on every event`);
        assert.ok(contextSize(text, host) <= 9000);
        if (prompt.startsWith("<task-notification>")) {
          assert.match(text, /自动通知，不是用户的新要求/u);
          assert.ok(text.includes(".dove/research/IDENTITY.md"));
          assert.ok(text.includes(".dove/research/rounds/004-brief.md、.dove/research/EVAL.md"));
          assert.ok(text.includes("当前方法：.dove/research/rounds/003-brief.md 的“## 方法设计”"));
          assert.doesNotMatch(text, /SYNTHETIC_GOAL|FIXTURE_BOUNDARY|FIXTURE_METHOD_BODY|FIXTURE_METHOD_REPLY|Synthetic source material/u);
        } else if (prompt === prompts[0]) {
          assert.ok(text.includes("User restrictions: FIXTURE_BOUNDARY"), `${host}: first user turn delivers the full boundary`);
        } else {
          assert.match(text, /接续记录未变/u, `${host}: subsequent unchanged turns stay incremental`);
          assert.doesNotMatch(text, /已载入|已读/u, "an on-demand pointer is not a receipt for the body");
          assert.doesNotMatch(text, /FIXTURE_BOUNDARY/u, `${host}: unchanged boundaries are not re-dumped on every message`);
        }
      }
    }
  };
  deliver("before");
  assert.equal(readDailyDreamer(project, options).due, true);
  assert.equal(fs.existsSync(derivedCacheFile(project, "project-history", env)), false, "delivery cannot create a completion record");
  const plan = { ...options, permissionMode: "plan" };
  for (const prompt of prompts) {
    const text = context(userPromptSubmitOutput(event(prompt, { session_id: "plan", permission_mode: "plan" }), guidance, options));
    assert.ok(text.includes(dailyDreamerContext(project, plan)));
  }
  assert.equal(readDailyDreamer(project, options).due, true);
  const prepared = prepareDream(project, options);
  assert.equal(readDailyDreamer(project, options).due, true);
  const format = JSON.parse(fs.readFileSync(prepared.format, "utf8"));
  fs.writeFileSync(prepared.resultFile, JSON.stringify({ ...format.result, synthesis: "Synthetic saved interpretation for hook delivery." }));
  const saved = saveDream(project, prepared.resultFile, options);
  assert.equal(saved.core.status, "saved");
  assert.equal(readDailyDreamer(project, options).due, false);
  const bytes = fs.readFileSync(derivedCacheFile(project, "project-history", env));
  deliver("after");
  writeResearch(project, { "EVAL.md": "New synthetic source record after core publication.\n" });
  assert.equal(readResearchSynthesis(project, options).stale, true);
  deliver("changed-source");
  assert.equal(readDailyDreamer(project, options).due, false);
  options.now = new Date(2026, 10, 30, 0, 1).getTime();
  const nextDay = context(userPromptSubmitOutput(event("继续", { session_id: "after-claude" }), guidance, options));
  assert.ok(nextDay.includes(readDailyDreamer(project, options).completedAt));
  assert.doesNotMatch(nextDay, /今日未完成|今日核心已保存/u);
  assert.equal(readDailyDreamer(project, options).due, true, "the same session/stage becomes due on the next local day");
  assert.deepEqual(fs.readFileSync(derivedCacheFile(project, "project-history", env)), bytes);
  const fsOps = new Proxy({}, { get: (_, method) => () => assert.fail(`self-push must return before ${String(method)}`) });
  assert.equal(userPromptSubmitOutput(event("Dove：returned continuation"), guidance, { ...options, fsOps }), null);
});

test("source dsh hooks distinguish real prompts from automatic notifications and returned Dove pushes", (t) => {
  const project = workspace(t, ["dsh"]);
  writeResearch(project, {
    "IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\n",
    "rounds/004-brief.md": "Author: host\n对准：完整任务\n见分晓：2099-01-05（开始：2099-01-01）\n"
  });
  const session_id = "source-dsh-turns";
  const invokeHook = (name, payload) => {
    const result = spawnSync(process.execPath, [path.join(root, binaries[0]), "hook", name, "--host", "dsh", "--project", project], {
      cwd: project, env: { ...process.env }, input: JSON.stringify({ cwd: project, session_id, transcript_path: "", ...payload }), encoding: "utf8", timeout: 10_000
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.equal(result.stderr, "");
    return result.stdout.trim() ? JSON.parse(result.stdout) : null;
  };
  const stop = () => invokeHook("stop", { hook_event_name: "Stop", stop_hook_active: false });
  const prompt = (text) => invokeHook("user-prompt-submit", event(text));
  const first = stop();
  assert.equal(first.decision, "block");
  assert.equal(stop(), null);
  const key = `moment:dsh:${session_id}`;
  let before = readHookState(project).sessions[key];
  assert.equal(before.key, "running:4");
  for (const text of automaticPrompts) {
    assert.match(context(prompt(text)), /自动通知，不是用户的新要求/u);
    if (returnsBackground(text)) {
      // Returned background work earns one continuation; the bridge replaying it adds nothing.
      assert.deepEqual(readHookState(project).sessions[key], { ...before, returned: true }, text);
      const resumed = stop();
      assert.match(resumed.reason, /^Dove：后台结果已交回/u, text);
      assert.equal(prompt(resumed.reason), null, text);
      before = readHookState(project).sessions[key];
      assert.deepEqual(Object.keys(before).sort(), ["at", "key"], text);
      assert.equal(before.key, "running:4", text);
    } else {
      assert.deepEqual(readHookState(project).sessions[key], before, text);
    }
    assert.equal(stop(), null, text);
  }
  assert.equal(prompt(first.reason), null);
  assert.deepEqual(readHookState(project).sessions[key], before);
  assert.equal(stop(), null);
  const privateText = "PRIVATE_DSH_PROMPT_NOT_TO_RETAIN";
  assert.ok(context(prompt(privateText)));
  assert.deepEqual(readHookState(project).sessions[key], before);
  assert.equal(stop(), null, "a new user turn does not repeat a delivered stage");
  assert.equal(Object.keys(readHookState(project).sessions).some((name) => name.startsWith("continue:")), false);
  assert.equal(JSON.stringify(readHookState(project)).includes(privateText), false);
  writeResearch(project, { "rounds/004-result.md": "判定：兑现\n结果证据：真实评测\n实测：1/1\n" });
  const changed = stop();
  assert.equal(changed.decision, "block");
  assert.ok(changed.reason.startsWith("Dove："));
  assert.ok(changed.reason.includes("科研结点与推进"));
  assert.equal(stop(), null);
  assert.equal(prompt(changed.reason), null);
});

test("only background returns earn the next Stop one more continuation, and their notice is unchanged", (t) => {
  const project = workspace(t);
  writeResearch(project, {
    "IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\n",
    "rounds/004-brief.md": "Author: host\n对准：完整任务\n见分晓：2099-01-05（开始：2099-01-01）\n"
  });
  const guidance = { version: PACKAGE_VERSION };
  const options = { project, now: new Date(2026, 11, 9, 12).getTime() };
  const notices = new Set();
  for (const [index, prompt] of automaticPrompts.entries()) {
    const session_id = `returned-${index}`;
    userPromptSubmitOutput(event("继续", { session_id }), guidance, options);
    const before = readHookState(project).sessions[`moment:${session_id}`];
    assert.equal(before.key, "running:4");
    notices.add(context(userPromptSubmitOutput(event(prompt, { session_id }), guidance, options)));
    assert.deepEqual(readHookState(project).sessions[`moment:${session_id}`], returnsBackground(prompt) ? { ...before, returned: true } : before, prompt);
    const stop = { hook_event_name: "Stop", session_id, transcript_path: "", stop_hook_active: false };
    const pushed = stopOutput(stop, options);
    if (returnsBackground(prompt)) assert.match(pushed.reason, /^Dove：后台结果已交回/u, prompt);
    else assert.equal(pushed, null, prompt);
    assert.equal(stopOutput(stop, options), null, prompt);
  }
  assert.equal(notices.size, 1, "a background return gets the same source-labelled notice as other automatic prompts");
  const quiet = "returned-quiet";
  userPromptSubmitOutput(event("继续", { session_id: quiet }), guidance, options);
  const before = readHookState(project).sessions[`moment:${quiet}`];
  for (const prompt of ["请解释这条消息：<task-notification>result</task-notification>", "Dove：后台结果已交回。"]) {
    userPromptSubmitOutput(event(prompt, { session_id: quiet }), guidance, options);
    assert.deepEqual(readHookState(project).sessions[`moment:${quiet}`], before, prompt);
  }
  const sessions = Object.keys(readHookState(project).sessions).sort();
  userPromptSubmitOutput(event(automaticPrompts[0]), guidance, options);
  assert.deepEqual(Object.keys(readHookState(project).sessions).sort(), sessions, "without a session id nothing is remembered");
});

test("an automatic return that also changes stage survives compaction until Stop receives it", (t) => {
  const project = workspace(t);
  const session_id = "return-at-judgment";
  const options = { project, home: path.join(project, "isolated-home"), now: new Date(2026, 11, 10, 12).getTime() };
  const submit = (prompt) => context(userPromptSubmitOutput(event(prompt, { session_id }), { version: "test" }, options));
  const stage = () => readHookState(project).sessions[`moment:${session_id}`];
  writeResearch(project, {
    "IDENTITY.md": "Mainline: 继续当前任务\nCurrent round: rounds/004-stage4b-brief.md\nRound status: ongoing\n",
    "rounds/004-stage4b-brief.md": "对准：完整任务\n"
  });
  submit("继续");
  const prior = stage().key;
  writeResearch(project, { "rounds/004-stage4b-result.md": "判定：兑现\n结果证据：真实评测\n实测：1/1\n" });
  assert.match(submit(automaticPrompts[0]), /记录线索为/u);
  assert.notEqual(stage().key, prior);
  assert.equal(stage().returned, true);
  sessionStartOutput({ source: "compact", session_id }, null, options);
  assert.equal(stage().returned, true);
  const stop = { hook_event_name: "Stop", session_id, transcript_path: "", stop_hook_active: false };
  assert.match(stopOutput(stop, options).reason, /^Dove：后台结果已交回/u);
  assert.equal(stopOutput(stop, options), null);
});

test("each user message carries the identity card, this round's situation and the source pointer", (t) => {
  const project = workspace(t);
  const guidance = inspectCurrentPromptGuidance(project, { packageVersion: PACKAGE_VERSION });
  assert.deepEqual(guidance, { version: PACKAGE_VERSION });
  const empty = context(userPromptSubmitOutput(event(""), guidance, { project }));
  assert.match(empty, /未读到身份卡 \.dove\/research\/IDENTITY\.md/u);
  assert.match(empty, /身份卡没有指向当前轮次/u);
  assert.ok(empty.includes(renderDoveMessageReminder()));

  writeResearch(project, {
    "IDENTITY.md": "Current round: rounds/003-brief.md\nRound status: ongoing\nMainline: 合成主线\nResearch state: 合成研究状态\n",
    "rounds/003-brief.md": "Author: mentor\n对准：数据与评价——完整方法与强对照同协议比较\n见分晓：2099-01-05（开始：2099-01-01）\n规模：全量 360 对，噪声约 1.5 点。\n\n一句话：合成轮次。\n\n## 预期结果\n\n完整任务中正确事件增加，强对照同协议比较。\n",
    "EVAL.md": "主指标：事件 F1（360 对开发集）；当前最好：72.8（2026-10-22，第 2 轮）\n\n| 日期 | 轮次 | 问题价值 | 创新 | 机制与理论 | 方法质量与可行性 | 数据与评价 | 实现 | 实验与证据价值 | 表达与交付 | 最卡的一维 |\n|---|---|---|---|---|---|---|---|---|---|---|\n| 2026-10-22 | 第 2 轮 | 3 | 1 | 未知 | 2 | 2 | 2 | 2 | 2 | 数据与评价 |\n",
    "MENTOR_NOTES.md": "## 2026-10-22 导师笔记\n\n### 待用户决定\n\n- 是否扩大到 494 对。\n"
  });
  const synthesis = "当前方法与评价修复的联系在于完整任务的约束覆盖；局部正确尚不能说明绑定机制有效，这是待检验的解释。";
  const at = new Date().toISOString();
  writeDerivedCache(project, "project-history", { schema: 2, checkedAt: at, at, synthesis, answer: null, covered: [] });
  const payload = event("CURRENT_USER_BODY_NOT_TO_COPY", { cwd: project, transcript_path: "/unread/source.jsonl", transcript: "PARENT_HISTORY_NOT_TO_COPY" });
  const delivered = context(invoke(binaries[0], project, payload));
  for (const expected of ["Mainline: 合成主线", "合成研究状态", "本轮：第 3 轮（rounds/003-brief.md，进行中）", "对准：数据与评价——完整方法与强对照同协议比较", "完整任务中正确事件增加，强对照同协议比较。", "规模：全量 360 对，噪声约 1.5 点", "见分晓：2099-01-05", "主指标：事件 F1（360 对开发集）；当前最好：72.8", "是否扩大到 494 对。"]) {
    assert.ok(delivered.includes(expected), expected);
  }
  assert.ok(delivered.includes(`研究论证（按需回查）：${derivedCacheFile(project, "project-history")} 的 synthesis。`), "prompt carries the on-demand synthesis pointer rather than dumping the full synthesis prose");
  assert.equal(delivered.includes(synthesis), false, "full synthesis prose is delivered at SessionStart/compaction, not on every prompt");
  assert.doesNotMatch(delivered, /最卡的一维/u);
  assert.ok(delivered.endsWith(userOriginalSourceContext(payload)));
  assert.doesNotMatch(delivered, /CURRENT_USER_BODY_NOT_TO_COPY|PARENT_HISTORY_NOT_TO_COPY/u);
  for (const binary of binaries) {
    for (const prompt of ["", "/dove:status", "不要写任何文件，只回答状态。", "x".repeat(100_000)]) {
      assert.equal(context(invoke(binary, project, event(prompt, { cwd: project, transcript_path: "/unread/source.jsonl" }))), delivered, "the situation comes from the records, not the prompt");
    }
  }

  // Missing auxiliary planning fields do not block the next substantive message.
  writeResearch(project, { "rounds/003-brief.md": "Author: mentor\n\n一句话：先实现完整方法。\n" });
  const incomplete = context(invoke(binaries[0], project, event()));
  assert.doesNotMatch(incomplete, /本轮说明开头还缺|补上再接着做|还没写“判定：”/u);
  writeResearch(project, { "rounds/003-result.md": "一句话：旧格式结果。\n" });
  const finished = context(invoke(binaries[0], project, event()));
  assert.doesNotMatch(finished, /还缺|还没写“判定：”/u);
});

test("user messages receive the structured real-result action and stop receiving it after a complete result", (t) => {
  const project = workspace(t);
  writeResearch(project, {
    "IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/004-brief.md\n",
    "rounds/004-brief.md": "Author: host\n对准：完整方法在真实开发集上完成目标输出\n见分晓：2099-01-05（开始：2099-01-01）\n规模：完整开发集。\n\n## 方法设计\n### 要解决什么问题\n真实任务仍没有完整输出。\n### 外部方法为什么不行\n外部方法只覆盖局部输出。\n### 我们的改法为什么能修\n沿完整输入到输出的链路实现目标能力。\n### 用户答复\n2026-10-23 · 当前会话：同意按此设计试一次。\n\n## 预期结果\n完整方法在真实开发集上完成目标输出并改善主指标。\n"
  });
  for (const binary of binaries) {
    const pending = context(invoke(binary, project, event("继续", { cwd: project })));
    assert.ok(pending.includes(inspectRoundState(project).nextAction.text), binary);
  }
  writeResearch(project, { "rounds/004-result.md": "判定：兑现\n结果证据：真实评测\n实测：F1 1.0（完整开发集，与参照比较）。\n" });
  for (const binary of binaries) {
    const complete = context(invoke(binary, project, event("继续", { cwd: project })));
    assert.doesNotMatch(complete, /下一动作：/u, binary);
  }
  writeResearch(project, { "rounds/004-result.md": "判定：兑现\n实测：待补充\n" });
  for (const binary of binaries) {
    const unlabeled = context(invoke(binary, project, event("继续", { cwd: project })));
    assert.equal(inspectRoundState(project).nextAction.kind, "label-result");
    assert.ok(unlabeled.includes(inspectRoundState(project).nextAction.text), binary);
  }
  const briefPath = path.join(project, ".dove/research/rounds/004-brief.md");
  fs.writeFileSync(briefPath, fs.readFileSync(briefPath, "utf8").replace("同意按此设计试一次。", "不同意这个方案，先不要实现。"));
  writeResearch(project, { "IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: paused（等用户改定方案）\nMethod design: rounds/004-brief.md\n" });
  for (const binary of binaries) {
    const refused = context(invoke(binary, project, event("继续", { cwd: project })));
    assert.doesNotMatch(refused, /下一动作：/u, binary);
  }
});

test("a session is told once after the installed guidance changed", (t) => {
  const project = workspace(t);
  const guidance = { version: "3.5.69" };
  const say = (session) => context(userPromptSubmitOutput(event("继续", { session_id: session }), guidance, { project }));
  assert.match(say("unknown-session"), NOTICE, "a session Dove has no record of may hold older guidance");
  assert.doesNotMatch(say("unknown-session"), NOTICE);
  recordSessionGuidance(project, "fresh-session", guidance.version);
  assert.doesNotMatch(say("fresh-session"), NOTICE, "a context that started on this version already read it");
  recordSessionGuidance(project, "old-session", "0.0.1");
  assert.match(say("old-session"), NOTICE);
  assert.doesNotMatch(say("old-session"), NOTICE);
  assert.doesNotMatch(context(userPromptSubmitOutput(event("继续"), guidance, { project })), NOTICE, "without a session id nothing is remembered or said");
});

test("migration notices ride along with user messages, not host notifications", (t) => {
  const project = workspace(t);
  const config = path.join(process.env.XDG_CONFIG_HOME, "dove/settings.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ hostMigration: true }));
  writeResearch(project, { "IDENTITY.md": "Mainline: USER_CARD_UNIQUE_MARKER\n" });
  fs.writeFileSync(path.join(project, HOST_MIGRATION_PENDING_PATH), "PENDING_MIGRATION_UNIQUE_MARKER\n");
  for (const binary of binaries) {
    const normal = context(invoke(binary, project, event("继续用户已确认的任务", { cwd: project })));
    assert.ok(normal.includes("USER_CARD_UNIQUE_MARKER"));
    assert.ok(normal.includes("PENDING_MIGRATION_UNIQUE_MARKER"));
    for (const prompt of automaticPrompts) {
      const automatic = context(invoke(binary, project, event(prompt, { cwd: project })));
      assert.equal(automatic.includes("USER_CARD_UNIQUE_MARKER"), false);
      assert.equal(automatic.includes("PENDING_MIGRATION_UNIQUE_MARKER"), false);
    }
    for (const prompt of ["请解释这条消息：<task-notification>result</task-notification>", "<system-reminder>用户提供的普通正文</system-reminder>"]) {
      assert.ok(context(invoke(binary, project, event(prompt, { cwd: project }))).includes("USER_CARD_UNIQUE_MARKER"), "user text that only mentions a notification is a user message");
    }
  }
});

test("the prompt hook CLIs remove a migration notice whose items are all done", (t) => {
  const project = workspace(t);
  const config = path.join(process.env.XDG_CONFIG_HOME, "dove/settings.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ hostMigration: true }));
  writeResearch(project, { "IDENTITY.md": "Mainline: 合成主线\nRound status: ongoing，等评测\n", "HANDOFF.md": handoffLines(1) });
  const pending = path.join(project, HOST_MIGRATION_PENDING_PATH);
  for (const binary of binaries) {
    fs.writeFileSync(pending, renderHostMigrationPending());
    const delivered = context(invoke(binary, project, event("继续", { cwd: project })));
    assert.equal(fs.existsSync(pending), false, binary);
    assert.doesNotMatch(delivered, /宿主迁移待办|Dove 已核对/u, binary);
  }
});

test("the hook never writes the card, the settings or the research records", (t) => {
  const project = workspace(t);
  const settingsPath = path.join(project, ".claude/settings.json");
  writeResearch(project, { "IDENTITY.md": `Mainline: 合成主线\n${"x".repeat(4096)}` });
  const cardPath = path.join(project, ".dove/research/IDENTITY.md");
  const before = [settingsPath, cardPath].map((file) => [fs.readFileSync(file), fs.statSync(file).mtimeMs]);
  for (const binary of binaries) {
    const delivered = context(invoke(binary, project, event("别再默认 CPU，这只是资源限制纠正。", { cwd: project, session_id: `write-check-${binary}` })));
    const wholeField = fs.readFileSync(cardPath, "utf8");
    assert.ok(delivered.includes(wholeField) || delivered.includes(".dove/research/IDENTITY.md"));
    assert.ok(contextSize(delivered, "claude") <= 9000);
  }
  for (const [index, file] of [settingsPath, cardPath].entries()) {
    assert.deepEqual(fs.readFileSync(file), before[index][0]);
    assert.equal(fs.statSync(file).mtimeMs, before[index][1]);
  }
  assert.equal(JSON.parse(fs.readFileSync(settingsPath)).hooks.UserPromptSubmit[0].hooks[0].command, DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_COMMAND);
});

test("older installations keep their context; other directories and bad input stay nonblocking", (t) => {
  const project = workspace(t);
  const manifestPath = path.join(project, ".dove/install/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.package.version = "0.0.1";
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`);
  for (const binary of binaries) assert.match(context(invoke(binary, project, event())), /项目指导为 0\.0\.1，命令行为/u);

  const outside = fs.mkdtempSync(path.join(scratch, "dove-wrong-cwd-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const attention = userPromptSubmitAttentionOutput();
  assert.deepEqual(invoke(binaries[0], project, event("hello", { cwd: outside })), attention);
  assert.deepEqual(invoke(binaries[0], outside, event()), attention);
  const nested = path.join(project, "subpackage");
  fs.mkdirSync(path.join(nested, ".dove/install"), { recursive: true });
  fs.writeFileSync(path.join(nested, ".dove/install/manifest.json"), "{}\n");
  assert.deepEqual(invoke(binaries[0], project, event("nested", { cwd: nested })), attention, "a nested Dove installation cannot borrow its parent's guidance");

  const payload = event("用户当前原文", { transcript_path: "/never-read-transcript" });
  assert.deepEqual(parseUserPromptSubmitPayload(JSON.stringify(payload)), payload);
  for (const binary of binaries) {
    for (const input of ["", "{", "null", "[]", "{}", '{"hook_event_name":"Stop","prompt":"hello"}', '{"hook_event_name":"UserPromptSubmit","prompt":42}']) {
      assert.throws(() => parseUserPromptSubmitPayload(input), /malformed JSON|unsupported or invalid prompt event/u);
      const output = invoke(binary, project, input);
      assert.deepEqual(Object.keys(output), ["systemMessage"]);
      assert.match(output.systemMessage, /UserPromptSubmit/u);
    }
  }
  assert.throws(() => userPromptSubmitOutput(event()), /requires verified project guidance/u);
  assert.throws(() => userPromptSubmitOutput(null), /requires a valid prompt event/u);
  assert.match(userPromptSubmitFailureOutput(new Error("bad\ninput")).systemMessage, /bad\?input/u);
});

test("hook and mentor host selectors are single-valued while statusline stays Claude-only", () => {
  const commands = [["hook", "session-start"], ["hook", "user-prompt-submit"], ["mentor", "brief"]];
  for (const command of commands) {
    assert.equal(parseDoveCli(command).options.host, undefined);
    for (const host of PROJECT_HOST_IDS) assert.equal(parseDoveCli([...command, "--host", host]).options.host, host);
    for (const args of [["--host", "claude,codex"], ["--host", "codex", "--host", "claude"], ["--host", "unknown"]]) {
      assert.throws(() => parseDoveCli([...command, ...args]), /--host/u);
    }
  }
  for (const host of PROJECT_HOST_IDS) assert.equal(parseDoveCli(["mentor", "brief", "--host", host]).options.host, host);
  assert.throws(() => parseDoveCli(["hook", "statusline", "--host", "codex"]), /--host/u);
});

test("mixed-host prompt hooks use their explicit source, native cwd and matching update manual", (t) => {
  const project = workspace(t, ["claude", "codex"]);
  const manifestPath = path.join(project, ".dove/install/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.package.version = "3.5.69";
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const nested = path.join(project, "work/nested");
  fs.mkdirSync(nested, { recursive: true });
  writeResearch(project, { "IDENTITY.md": "Mainline: MIXED_HOST_PARENT_CARD\n" });
  const native = (cwd) => ({
    cwd, session_id: "same-session-id", transcript_path: "/unread/codex/session.jsonl",
    hook_event_name: "UserPromptSubmit", model: "gpt-5-codex", prompt: "继续"
  });
  assert.deepEqual(parseUserPromptSubmitPayload(JSON.stringify(native(nested))), native(nested));
  assert.equal(inspectCurrentPromptGuidance(project, { host: "codex" }).version, "3.5.69");
  const claude = context(invoke(binaries[0], project, native(nested)));
  assert.ok(claude.includes(".claude/rules/dove.md"));
  const codexOptions = { host: "codex", explicitProject: false, cwd: path.dirname(project) };
  const codex = context(invoke(binaries[0], project, native(nested), codexOptions));
  assert.ok(codex.includes(".dove/install/OPERATING_MANUAL.md"));
  assert.equal(codex.includes(".claude/rules/dove.md"), false);
  assert.ok(codex.includes("MIXED_HOST_PARENT_CARD"));
  assert.ok(codex.includes(userOriginalSourceContext(native(nested), { host: "codex" })));
  assert.match(codex, NOTICE, "a normal-sized mixed-host update delivers its actual notice");
  assert.equal(readHookState(project).sessions["codex:same-session-id"].version, "3.5.69", "Claude cannot consume the independently keyed Codex notice");
  assert.equal(readHookState(project).sessions["same-session-id"].version, "3.5.69");
  assert.doesNotMatch(context(invoke(binaries[0], project, native(project), codexOptions)), NOTICE);
  const claudeMissingProject = spawnSync(process.execPath, [path.join(root, binaries[0]), "hook", "user-prompt-submit"], {
    input: JSON.stringify(native(project)), encoding: "utf8", timeout: 10_000
  });
  assert.equal(claudeMissingProject.status, 1);
  assert.match(claudeMissingProject.stderr, /--project/u);
});

test("Codex prompt root discovery never borrows another host or parent installation", (t) => {
  const claudeOnly = workspace(t);
  assert.throws(() => inspectCurrentPromptGuidance(claudeOnly, { host: "codex" }), /Codex integration/u);
  const codexOptions = { host: "codex", explicitProject: false };
  assert.deepEqual(invoke(binaries[0], claudeOnly, event("continue", { cwd: claudeOnly }), codexOptions), userPromptSubmitAttentionOutput());
  const codexOnly = workspace(t, ["codex"]);
  assert.throws(() => inspectCurrentPromptGuidance(codexOnly), /Claude Code integration/u);
  writeResearch(codexOnly, { "IDENTITY.md": "Mainline: CODEX_ONLY_CARD\n" });
  assert.ok(context(invoke(binaries[0], codexOnly, event("continue", { cwd: codexOnly }), codexOptions)).includes("CODEX_ONLY_CARD"));
  assert.deepEqual(invoke(binaries[0], codexOnly, event("continue", { cwd: codexOnly })), userPromptSubmitAttentionOutput());
  for (const cwd of [undefined, "relative/path", "", null, 42]) {
    assert.deepEqual(invoke(binaries[0], codexOnly, event("continue", { cwd }), codexOptions), userPromptSubmitAttentionOutput());
  }
  const nested = path.join(codexOnly, "nested");
  fs.mkdirSync(path.join(nested, ".dove/install"), { recursive: true });
  fs.copyFileSync(path.join(claudeOnly, ".dove/install/manifest.json"), path.join(nested, ".dove/install/manifest.json"));
  assert.deepEqual(invoke(binaries[0], codexOnly, event("continue", { cwd: nested }), codexOptions), userPromptSubmitAttentionOutput());
  assert.deepEqual(invoke(binaries[0], codexOnly, event("continue", { cwd: claudeOnly }), { host: "codex" }), userPromptSubmitAttentionOutput());
});

test("large context arrives whole through the pipe the host reads", (t) => {
  const project = workspace(t);
  const config = path.join(process.env.XDG_CONFIG_HOME, "dove/settings.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ hostMigration: true }));
  // A pending notice far beyond one pipe buffer.
  fs.writeFileSync(path.join(project, HOST_MIGRATION_PENDING_PATH), `${"迁移待办正文。".repeat(40_000)}\nEND_OF_PENDING\n`);
  for (const binary of binaries) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const delivered = context(invoke(binary, project, event("继续", { cwd: project })));
      assert.ok(contextSize(delivered, "claude") <= 9000, `${binary} attempt ${attempt}: complete hook fits`);
      assert.ok(delivered.includes("END_OF_PENDING") || delivered.includes(HOST_MIGRATION_PENDING_PATH), `${binary} attempt ${attempt}: maintenance material is delivered or named`);
      assert.ok(delivered.includes(renderDoveMessageReminder()), "the shared default cannot be crowded out by migration material");
    }
  }
});

test("handoff lines arrive once per session: the latest two in a fresh context, then the newest two of those added since", (t) => {
  const project = workspace(t);
  const guidance = { version: PACKAGE_VERSION };
  const options = { project, guidanceVersion: PACKAGE_VERSION };
  const file = path.join(project, HANDOFF_PATH);
  writeResearch(project, {
    "IDENTITY.md": "Mainline: 合成主线\n",
    "HANDOFF.md": `# 交接记录\n\n格式：- YYYY-MM-DD HH:MM · 谁 · 改了什么\n  - 2026-12-01 09:00 · INDENTED_NOT_AN_ENTRY\n${handoffLines(...range(1, 7))}`
  });
  const session = (source, session_id = "shared") => context(sessionStartOutput({ hook_event_name: "SessionStart", source, session_id }, null, options));
  const say = (prompt = "继续", session_id = "shared") => context(userPromptSubmitOutput(event(prompt, { session_id }), guidance, options));

  const start = session("startup");
  assert.deepEqual(handoffShown(start), [6, 7]);
  assert.ok(start.includes(`交接记录（${HANDOFF_PATH}，最近 2 行，更早的 5 行见原文件；由各会话追加，不是用户原话）：\n${handoffLines(6, 7).trimEnd()}`));
  assert.doesNotMatch(start, /INDENTED_NOT_AN_ENTRY|格式：/u);
  const quiet = say();
  assert.match(quiet, /记录未变/u);
  assert.deepEqual(handoffShown(quiet), [], "an ordinary message after startup adds nothing");

  fs.appendFileSync(file, handoffLines(8, 9));
  const next = say();
  assert.match(next, /记录未变/u, "new handoff lines are not a record change");
  assert.deepEqual(handoffShown(next), [8, 9]);
  assert.match(next, /自上次以来新增 2 行；/u);
  assert.deepEqual(handoffShown(say()), [], "each new line arrives once");

  fs.appendFileSync(file, handoffLines(10, 11, 12));
  const three = say();
  assert.deepEqual(handoffShown(three), [11, 12], "of three new lines the newest two arrive");
  assert.match(three, /自上次以来新增 3 行，这里是最近 2 行，另 1 行见原文件；/u);
  assert.deepEqual(handoffShown(say()), [], "the line left out is counted, not sent later");

  fs.appendFileSync(file, handoffLines(13));
  assert.deepEqual(handoffShown(session("compact")), [13], "compaction carries the lines added since");
  assert.deepEqual(handoffShown(say()), []);
  assert.deepEqual(handoffShown(session("resume")), []);
  assert.deepEqual(handoffShown(session("resume", "unmarked")), [12, 13], "a session with no count yet gets the latest two");

  fs.writeFileSync(file, handoffLines(...range(21, 27)));
  const rewritten = say();
  assert.deepEqual(handoffShown(rewritten), [26, 27], "a log shorter than the count falls back to the latest two");
  assert.match(rewritten, /最近 2 行，更早的 5 行见原文件；/u);

  fs.appendFileSync(file, handoffLines(...range(31, 42)));
  const many = say();
  assert.deepEqual(handoffShown(many), [41, 42]);
  assert.match(many, /自上次以来新增 12 行，这里是最近 2 行，另 10 行见原文件；/u);
  assert.deepEqual(handoffShown(session("clear")), [41, 42], "a cleared context starts from the latest two");
  assert.deepEqual(handoffShown(say()), []);

  // Head archiving removes older lines from the top without replaying seen lines or breaking incremental delivery.
  fs.writeFileSync(file, `# 交接记录\n\n${handoffLines(...range(35, 42))}`);
  assert.deepEqual(handoffShown(say()), [], "archiving older top entries never replays already-seen lines");
  fs.appendFileSync(file, handoffLines(43));
  const afterArchive = say();
  assert.deepEqual(handoffShown(afterArchive), [43]);
  assert.match(afterArchive, /自上次以来新增 1 行；/u);

  fs.rmSync(file);
  assert.doesNotMatch(say(), /交接记录/u, "a missing log adds nothing");
  assert.doesNotMatch(session("startup", "fresh"), /交接记录/u);
  assert.doesNotMatch(session("compact"), /交接记录/u);
});

test("automatic notifications carry new handoff lines once; Dove's own pushes leave them for the next message", (t) => {
  const project = workspace(t);
  const guidance = { version: PACKAGE_VERSION };
  const options = { project };
  const file = path.join(project, HANDOFF_PATH);
  writeResearch(project, {
    "IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\n",
    "rounds/004-brief.md": "Author: host\n对准：完整任务\n见分晓：2099-01-05（开始：2099-01-01）\n",
    "HANDOFF.md": handoffLines(1)
  });
  const say = (prompt, session_id = "notified") => userPromptSubmitOutput(event(prompt, { session_id }), guidance, options);
  assert.deepEqual(handoffShown(context(say("继续"))), [1], "a session without a count sees the latest lines");
  fs.appendFileSync(file, handoffLines(2, 3));
  const notified = context(say(automaticPrompts[0]));
  assert.match(notified, /自动通知，不是用户的新要求/u);
  assert.deepEqual(handoffShown(notified), [2, 3]);
  assert.match(notified, /自上次以来新增 2 行；/u);
  for (const prompt of automaticPrompts) assert.deepEqual(handoffShown(context(say(prompt))), [], prompt);
  const seen = readHookState(project).sessions["handoff:notified"];
  assert.equal(seen.seen, 3);
  fs.appendFileSync(file, handoffLines(4));
  for (const push of ["Dove：后台结果已交回。", "Dove：returned continuation"]) {
    assert.equal(say(push), null, push);
    assert.deepEqual(readHookState(project).sessions["handoff:notified"], seen, push);
  }
  assert.deepEqual(handoffShown(context(say("继续"))), [4], "what a push passed over arrives with the next message");
  assert.equal(readHookState(project).sessions["handoff:notified"].seen, 4);
  const keys = Object.keys(readHookState(project).sessions).sort();
  for (const prompt of ["继续", automaticPrompts[0]]) {
    assert.doesNotMatch(context(userPromptSubmitOutput(event(prompt), guidance, options)), /交接记录/u, "without a session id nothing is remembered or said");
  }
  assert.deepEqual(Object.keys(readHookState(project).sessions).sort(), keys);
});

test("ordinary turns notice each changed projection once, including pending-only and equal-length tail changes", (t) => {
  const project = workspace(t);
  const session_id = "phase";
  const at = "2026-12-10T14:00:00.000Z";
  const options = { project, guidanceVersion: PACKAGE_VERSION, now: Date.parse(at) };
  const say = (prompt = "继续") => context(userPromptSubmitOutput(event(prompt, { session_id }), { version: PACKAGE_VERSION }, options));
  const publish = (end) => writeDerivedCache(project, "project-history", { schema: 2, checkedAt: at, at, synthesis: `${"SAME_PREFIX".repeat(80)}_${end}` });
  const design = (end) => `对准：完整结果\n## 方法设计\n### 我们的方法与依据\n${"前提".repeat(100)}_METHOD_${end}\n`;
  const actual = (end) => `判定：未兑现\n结果证据：真实评测\n实测：实测对照_${end}\n产物：A_ONLY.csv\n`;
  writeResearch(project, {
    "IDENTITY.md": "Mainline: 完整任务\nTarget tier: 领域顶会\nCurrent round: rounds/004-stage4b-brief.md\nRound status: ongoing\n",
    "rounds/004-stage4b-brief.md": design("A"),
    "rounds/004-stage4a-result.md": actual("A"),
    "rounds/004-result.md": "判定：方法取舍\n结果证据：内部检查\n实测：PLAIN_ONLY\n",
    "MENTOR_NOTES.md": "待用户决定：待定事项 A\n"
  });
  publish("A");
  const start = context(sessionStartOutput({ source: "startup", session_id }, null, options));
  assert.match(start, /004-stage4b-brief\.md，进行中/u);
  assert.match(start, /其他结果记录[^\n]*004-stage4a-result\.md[^\n]*未兑现[^\n]*实测对照_A/u);
  assert.match(start, /其他结果记录[^\n]*004-result\.md[^\n]*内部检查[^\n]*PLAIN_ONLY/u);
  assert.match(start, /_METHOD_A/u);
  assert.equal(readHookState(project).sessions[session_id].snapshot.synthesis, "body");
  assert.match(say(), /记录未变/u);
  const changed = (marker) => {
    const text = say();
    assert.match(text, /接续材料有变化/u);
    assert.ok(text.includes(marker), marker);
    assert.match(say(), /记录未变/u);
    return text;
  };
  writeResearch(project, { "MENTOR_NOTES.md": "待用户决定：待定事项 B\n" });
  changed("待定事项 B");
  writeResearch(project, { "rounds/004-stage4b-brief.md": design("B") });
  const methodChange = changed("完整做法与依据：.dove/research/rounds/004-stage4b-brief.md 的“## 方法设计”");
  assert.doesNotMatch(methodChange, /_METHOD_/u);
  writeResearch(project, { "rounds/004-stage4a-result.md": actual("B") });
  assert.doesNotMatch(say(automaticPrompts[0]), /实测对照_B/u, "a notification is not a receipt");
  changed("实测对照_B");
  publish("B");
  const updated = changed(`${derivedCacheFile(project, "project-history")} 的 synthesis`);
  assert.doesNotMatch(updated, /SAME_PREFIX/u);
  assert.equal(readHookState(project).sessions[session_id].snapshot.synthesis, "pointer");
  writeResearch(project, { "rounds/004-stage4b-result.md": "判定：兑现\n结果证据：真实评测\n实测：当前实测\n产物：B_ONLY.csv\n" });
  const finished = changed("当前实测");
  assert.ok(finished.indexOf("B_ONLY.csv") < finished.indexOf("其他结果记录"));
  assert.doesNotMatch(JSON.stringify(readHookState(project)), /SAME_PREFIX|_METHOD_|实测对照|待定事项/u);
});
