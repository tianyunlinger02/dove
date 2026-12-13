import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { isDovePush, parseStopPayload, stopOutput } from "../src/core/stop-hook.mjs";
import { userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";
import { readHookState } from "../src/core/hook-state.mjs";
import { CONTINUATION_COOLDOWN_MS, momentParts, researchStage, recordMoment } from "../src/core/moment-guidance.mjs";
import { inspectRoundState } from "../src/core/round-state.mjs";
import { sessionKeyOf } from "../src/core/session-start-hook.mjs";
import { renderDoveResearchDecisionReminder } from "../src/core/command-manifest.mjs";
import { dailyDreamerContext, readDailyDreamer } from "../src/core/project-history.mjs";
import { contextSize } from "../src/core/context-budget.mjs";

const LEAD = "Dove：记录阶段有变化";
const RETURNED_LEAD = "Dove：后台结果已交回";
const BRIEF = "Author: host\n对准：完整方法在真实开发集上完成目标输出\n见分晓：2099-01-05（开始：2099-01-01）\n";
const RESULT = "判定：兑现\n结果证据：真实评测\n实测：1/1\n";

function project(t, { status = "ongoing", brief = BRIEF, result = null, said = "继续" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-stop-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const research = path.join(root, ".dove/research/rounds");
  fs.mkdirSync(research, { recursive: true });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `Current round: rounds/004-brief.md\nRound status: ${status}\n`);
  fs.writeFileSync(path.join(research, "004-brief.md"), brief);
  if (result) fs.writeFileSync(path.join(research, "004-result.md"), result);
  const transcript = path.join(root, "transcript.jsonl");
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { content: said } })}\n`);
  return { root, transcript };
}

const stop = (transcript = "", extra = {}) => ({ hook_event_name: "Stop", session_id: "s1", transcript_path: transcript, stop_hook_active: false, ...extra });
const append = (transcript, entry) => fs.appendFileSync(transcript, `${JSON.stringify(entry)}\n`);

function markSeen(root, payload = stop(), options = {}) {
  const stage = researchStage(root, inspectRoundState(root, options));
  recordMoment(root, sessionKeyOf(payload, options), stage, options);
}

// Something reaches the host between turns, through its prompt hook.
const arrive = (root, prompt, now) => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id: "s1", prompt }, { version: "test" }, { project: root, now });

// Deliver the running stage, then spend its 30-minute reminder.
function spendCooldown(root, transcript, t0) {
  assert.ok(stopOutput(stop(transcript), { project: root, now: t0 }).reason.startsWith(LEAD));
  const reminder = stopOutput(stop(transcript), { project: root, now: t0 + CONTINUATION_COOLDOWN_MS });
  assert.match(reminder.reason, /^Dove：距上次阶段提醒已满 30 分钟/u);
  return { spent: t0 + CONTINUATION_COOLDOWN_MS, reminder };
}

test("an already-delivered running stage permits stopping even after tools and an active Stop hook", (t) => {
  const { root, transcript } = project(t);
  const payload = stop(transcript);
  markSeen(root, payload);
  const before = readHookState(root);
  assert.equal(stopOutput(payload, { project: root }), null);
  for (const type of ["tool_use", "function_call", "custom_tool_call", "local_shell_call", "toolCall"]) {
    append(transcript, { type: "assistant", message: { content: [{ type, name: "Read" }] } });
    assert.equal(stopOutput({ ...payload, stop_hook_active: true }, { project: root }), null, type);
  }
  assert.equal(stopOutput(payload, { project: root }), null, "a new turn alone cannot repeat the stage");
  assert.deepEqual(readHookState(root), before, "no continuation counts or tool offsets are written");
});

test("a new result or newer design gets its stage reference at Stop without requiring continuation", (t) => {
  const { root, transcript } = project(t);
  const options = { project: root };
  const payload = stop(transcript, { stop_hook_active: true });
  markSeen(root, payload, options);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), RESULT);
  const output = stopOutput(payload, options);
  assert.equal(output.decision, "block");
  assert.ok(output.reason.startsWith(LEAD));
  assert.match(output.reason, /记录线索为“当前阶段已有结果”/u);
  assert.ok(output.reason.includes("“科研结点与推进”"));
  assert.ok(output.reason.includes("“下结论”"));
  assert.equal(isDovePush(output.reason), true);
  assert.equal(stopOutput(payload, options), null);
  append(transcript, { type: "tool_use", name: "Read" });
  assert.equal(stopOutput(stop(transcript), options), null, "a result snapshot is not another reason to block");

  const dir = path.join(root, ".dove/research");
  const card = path.join(dir, "IDENTITY.md");
  const next = "rounds/005-brief.md";
  fs.appendFileSync(card, `Method design: ${next}\n`);
  assert.equal(stopOutput(payload, options), null, "a reference without a parsed brief does not change the last stage");
  fs.writeFileSync(path.join(dir, next), `${BRIEF}\n## 方法设计\nUNBROADCAST_METHOD_BODY\n### 用户答复\n已答复，不改变阶段。\n`);
  assert.equal(stopOutput({ ...payload, permission_mode: "plan" }, options), null, "planning consumes no stage delivery");
  const design = stopOutput(payload, options);
  assert.equal(design.decision, "block");
  assert.ok(design.reason.startsWith(LEAD));
  assert.match(design.reason, /记录线索为“方法设计”[\s\S]*“构思和重拟方法”/u);
  assert.doesNotMatch(design.reason, /UNBROADCAST_METHOD_BODY/u);
  assert.equal(readHookState(root).sessions["moment:s1"].key, `design:${next}`);
  assert.equal(stopOutput(payload, options), null, "same key does not force another continuation");
});

test("Research and daily Dreamer accompany stage delivery, not tool work or a new day", (t) => {
  for (const host of ["claude", "codex", "pi", "dsh"]) {
    const { root, transcript } = project(t);
    const options = { project: root, host, env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") }, now: new Date(2026, 10, 29, 23, 59).getTime() };
    const check = (output, kind) => {
      assert.equal(output.decision, "block");
      assert.ok(output.reason.startsWith(LEAD), host);
      assert.ok(output.reason.includes(renderDoveResearchDecisionReminder(host)), host);
      assert.ok(output.reason.includes(dailyDreamerContext(root, options)), host);
      for (const part of momentParts({ kind })) assert.ok(output.reason.includes(part.text) || output.reason.includes(part.pointer), `${host}: ${part.pointer}`);
      assert.ok(contextSize(output.reason, host) <= 9000, host);
      assert.equal(readDailyDreamer(root, options).due, true, "delivery is not Dreamer completion");
    };
    check(stopOutput(stop(transcript), options), "running");
    const before = readHookState(root);
    options.now = new Date(2026, 10, 30, 0, 1).getTime();
    append(transcript, { type: "tool_use", name: "Read" });
    assert.equal(stopOutput(stop(transcript, { stop_hook_active: true }), options), null);
    assert.deepEqual(readHookState(root), before);
    fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), RESULT);
    check(stopOutput(stop(transcript, { stop_hook_active: true }), options), "judging");
    assert.equal(stopOutput(stop(transcript), options), null);
    fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "");
    assert.equal(stopOutput(stop(transcript), options), null, "daily due alone cannot create a stage");
  }
});

test("paused records and waiting-on-user or finished-paper completed records permit stopping immediately", (t) => {
  for (const status of ["paused", "paused（等用户定）", "暂停", "completed（等用户定）", "completed（论文已交付）"]) {
    for (const result of [null, "判定：未兑现\n结果证据：真实评测\n实测：0/1\n"]) {
      const { root, transcript } = project(t, { status, result, brief: `${BRIEF}\n## 方法设计\n### 用户答复\n` });
      fs.appendFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 变化区域检测\n");
      fs.writeFileSync(path.join(root, ".dove/research/rounds/002-result.md"), "判定：未兑现\n");
      fs.writeFileSync(path.join(root, ".dove/research/rounds/003-result.md"), "判定：未兑现\n");
      assert.equal(stopOutput(stop(transcript), { project: root }), null, `${status}, result=${Boolean(result)}`);
    }
  }
});

test("a completed round on an active mainline nudges once, then respects the 30-minute cooldown", (t) => {
  const { root, transcript } = project(t, { status: "completed", result: RESULT });
  fs.appendFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 变化区域检测\n");
  const t0 = Date.parse("2026-12-09T06:00:00Z");
  const first = stopOutput(stop(transcript), { project: root, now: t0 });
  assert.equal(first.decision, "block");
  assert.match(first.reason, /^Dove：本轮记录已标为完成/u);
  assert.match(first.reason, /获准持续推进.*单轮收尾/u);
  assert.equal(stopOutput(stop(transcript, { stop_hook_active: true }), { project: root, now: t0 + 60_000 }), null, "within 30 minutes it lets the host stop");
  assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + CONTINUATION_COOLDOWN_MS - 1 }), null);
  const reminder = stopOutput(stop(transcript), { project: root, now: t0 + CONTINUATION_COOLDOWN_MS });
  assert.equal(reminder.decision, "block");
  assert.match(reminder.reason, /^Dove：本轮记录已标为完成/u);
});

test("an active stage stalled for 30 minutes receives one cooldown continuation reminder", (t) => {
  const { root, transcript } = project(t);
  const t0 = Date.parse("2026-12-09T06:00:00Z");
  const initial = stopOutput(stop(transcript), { project: root, now: t0 });
  assert.equal(initial.decision, "block");
  assert.ok(initial.reason.startsWith(LEAD));
  assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + 10 * 60_000 }), null);
  const after30m = stopOutput(stop(transcript), { project: root, now: t0 + CONTINUATION_COOLDOWN_MS });
  assert.equal(after30m.decision, "block");
  assert.match(after30m.reason, /^Dove：距上次阶段提醒已满 30 分钟/u);
  assert.match(after30m.reason, /只读.*限定交付.*权限拒绝/u);
  assert.doesNotMatch(after30m.reason, /新开实现子代理/u);
  assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + CONTINUATION_COOLDOWN_MS + 60_000 }), null);
});

test("background results returning right after a spent reminder earn exactly one more continuation", (t) => {
  const { root, transcript } = project(t);
  const { spent } = spendCooldown(root, transcript, Date.parse("2026-12-09T06:00:00Z"));
  const back = spent + 40_000;
  arrive(root, "<task-notification>subagent finished</task-notification>", back);
  const resumed = stopOutput(stop(transcript), { project: root, now: back + 60_000 });
  assert.equal(resumed.decision, "block");
  assert.ok(resumed.reason.startsWith(RETURNED_LEAD));
  assert.equal(isDovePush(resumed.reason), true);
  assert.match(resumed.reason, /不扩大授权.*有独立工作.*只剩等待/u);
  assert.ok(resumed.reason.includes(renderDoveResearchDecisionReminder("claude")));
  assert.match(resumed.reason, /记录线索为“当前阶段记录为进行中”/u, "an active stage keeps its reference");
  assert.deepEqual(readHookState(root).sessions["moment:s1"], { key: "running:4", at: new Date(back + 60_000).toISOString() }, "the return is spent and the stage kept");
  assert.equal(stopOutput(stop(transcript, { stop_hook_active: true }), { project: root, now: back + 60_000 }), null, "an immediate second Stop lets the host stop");
  assert.equal(stopOutput(stop(transcript), { project: root, now: back + 120_000 }), null, "no polling loop");
});

test("without a background return a spent reminder holds; other automatic prompts, user text and Dove's own push do not re-arm it", (t) => {
  const { root, transcript } = project(t);
  const { spent, reminder } = spendCooldown(root, transcript, Date.parse("2026-12-09T06:00:00Z"));
  assert.equal(stopOutput(stop(transcript), { project: root, now: spent + 60_000 }), null, "the 30-minute cooldown is respected");
  for (const prompt of [
    "<scheduled-wakeup>resume the loop</scheduled-wakeup>",
    "<agent-message>worker finished</agent-message>",
    "<teammate-message>worker finished</teammate-message>",
    "Another Claude session sent a message: worker finished",
    "<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\nbackground result",
    "[Your previous response had no visible output. Please continue and produce a user-visible response.]",
    "请解释这条消息：<task-notification>result</task-notification>",
    reminder.reason
  ]) {
    arrive(root, prompt, spent + 100_000);
    assert.equal(readHookState(root).sessions["moment:s1"].returned, undefined, prompt);
    assert.equal(stopOutput(stop(transcript), { project: root, now: spent + 160_000 }), null, prompt);
  }
});

test("a background return lets the next Stop proceed when paused, waiting on the user, finished, choosing a topic or without a mainline", (t) => {
  const t0 = Date.parse("2026-12-09T06:00:00Z");
  const round = (status, mainline = "Mainline: 变化区域检测\n") => `Current round: rounds/004-brief.md\nRound status: ${status}\n${mainline}`;
  for (const card of [round("paused"), round("paused（等用户定）"), round("completed（等用户定）"), round("completed（论文已交付）"), round("completed", ""), "Mainline: 选题中\n"]) {
    const { root, transcript } = project(t, { result: RESULT });
    fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), card);
    stopOutput(stop(transcript), { project: root, now: t0 });
    assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + 1000 }), null, card);
    arrive(root, "<task-notification>subagent finished</task-notification>", t0 + 40_000);
    assert.equal(readHookState(root).sessions["moment:s1"].returned, true, card);
    assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + 100_000 }), null, card);
    assert.equal(readHookState(root).sessions["moment:s1"].returned, undefined, `${card}: the return is spent, not carried to a later Stop`);
  }
});

test("a completed round whose nudge was already spent gets one returned push after background work returns", (t) => {
  const { root, transcript } = project(t, { status: "completed", result: RESULT });
  fs.appendFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 变化区域检测\n");
  const t0 = Date.parse("2026-12-09T06:00:00Z");
  assert.match(stopOutput(stop(transcript), { project: root, now: t0 }).reason, /^Dove：本轮记录已标为完成/u);
  assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + 60_000 }), null, "the completed nudge is spent");
  const { key } = readHookState(root).sessions["moment:s1"];
  arrive(root, "<background-task>worker finished</background-task>", t0 + 100_000);
  const resumed = stopOutput(stop(transcript), { project: root, now: t0 + 160_000 });
  assert.equal(resumed.decision, "block");
  assert.ok(resumed.reason.startsWith(RETURNED_LEAD));
  assert.doesNotMatch(resumed.reason, /记录线索为/u, "a completed round names no stage");
  assert.deepEqual(readHookState(root).sessions["moment:s1"], { key, at: new Date(t0 + 160_000).toISOString() });
  assert.equal(stopOutput(stop(transcript, { stop_hook_active: true }), { project: root, now: t0 + 160_000 }), null);
  assert.equal(stopOutput(stop(transcript), { project: root, now: t0 + 160_000 + CONTINUATION_COOLDOWN_MS - 1 }), null, "the next completed reminder counts from the returned push");
});

test("plan mode and missing session keys return before any filesystem access", () => {
  const accessed = [];
  const fsOps = new Proxy({}, { get: (_, method) => () => { accessed.push(String(method)); throw new Error("unexpected filesystem access"); } });
  const options = { project: "/unused-project", fsOps };
  assert.equal(stopOutput(stop("", { permission_mode: "plan" }), options), null);
  for (const session_id of [undefined, null, "", 42]) assert.equal(stopOutput(stop("", { session_id }), options), null);
  assert.deepEqual(accessed, [], "a swallowed read error is not an early return");
});

test("unknown status without a stage and unreadable round state permit stopping", (t) => {
  const { root } = project(t, { status: "unknown" });
  assert.equal(stopOutput(stop(), { project: root }), null);
  assert.equal(stopOutput(stop(), { project: null }), null, "inspection errors do not block the host");
});

test("Stop never opens or stats the transcript, regardless of wording or punctuation", (t) => {
  for (const said of ["现在训练到哪了？", "现在训练到哪了", "继续？", "继续", "先停下来"]) {
    const { root, transcript } = project(t, { said });
    const touched = [];
    const fsOps = { ...fs };
    for (const method of ["statSync", "lstatSync", "readFileSync", "openSync"]) {
      fsOps[method] = (file, ...args) => {
        if (file === transcript) touched.push(method);
        return fs[method](file, ...args);
      };
    }
    const options = { project: root, fsOps };
    const first = stopOutput(stop(transcript), options);
    assert.equal(first.decision, "block");
    assert.ok(first.reason.startsWith(LEAD));
    append(transcript, { type: "tool_use", name: "Read" });
    assert.equal(stopOutput(stop(transcript, { stop_hook_active: true }), options), null);
    assert.deepEqual(touched, [], "Stop does not inspect transcripts even if a read failure would be caught");
  }
});

test("recorded reply wording does not create another delivery of the same stage", (t) => {
  for (const reply of ["", "（待用户答复）", "本人：先解释方法，我没有批准。", "本人：实施。 "]) {
    const { root } = project(t, { brief: `${BRIEF}\n## 方法设计\n### 用户答复\n${reply}\n` });
    markSeen(root);
    assert.equal(stopOutput(stop(), { project: root }), null, reply);
  }
});

test("session and host stage memory stays independent, including transcript-free hosts", (t) => {
  const { root } = project(t);
  for (const host of ["claude", "codex", "pi", "dsh"]) {
    const options = { project: root, host };
    assert.equal(stopOutput(stop(), options).decision, "block", host);
    assert.equal(stopOutput(stop("", { stop_hook_active: true }), options), null, host);
  }
  assert.deepEqual(Object.keys(readHookState(root).sessions).sort(), ["moment:s1", "moment:codex:s1", "moment:pi:s1", "moment:dsh:s1"].sort());
  assert.equal(stopOutput(stop("", { session_id: "s2" }), { project: root }).decision, "block");
});

test("Stop payload parsing and returned Dove push recognition retain their protocol", () => {
  const payload = stop();
  assert.deepEqual(parseStopPayload(JSON.stringify(payload)), payload);
  assert.throws(() => parseStopPayload("{"), /malformed JSON/u);
  for (const input of ["{}", "null", '{"hook_event_name":"UserPromptSubmit"}']) assert.throws(() => parseStopPayload(input), /unsupported event/u);
  assert.equal(isDovePush(` \n${LEAD}`), true);
  assert.equal(isDovePush("用户提到 Dove：参考"), false);
});

test("changing only the named stage re-arms completion without spending another stage's return", (t) => {
  const { root } = project(t);
  const dir = path.join(root, ".dove/research");
  const now = Date.parse("2026-12-12T12:00:00Z");
  for (const name of ["004-phase-a", "004-phase-b"]) {
    fs.writeFileSync(path.join(dir, "IDENTITY.md"), `Current round: rounds/${name}-brief.md\nRound status: completed\nMainline: main\n`);
    fs.writeFileSync(path.join(dir, `rounds/${name}-brief.md`), BRIEF);
    fs.writeFileSync(path.join(dir, `rounds/${name}-result.md`), RESULT);
    const phase = inspectRoundState(root).currentRound;
    assert.match(stopOutput(stop(), { project: root, now }).reason, /本轮记录已标为完成/u);
    arrive(root, "<task-notification>已交回</task-notification>", now);
    assert.ok(stopOutput(stop(), { project: root, now }).reason.startsWith(RETURNED_LEAD));
    assert.equal(readHookState(root).sessions["moment:s1"].key, `completed:${phase.key}`);
    assert.equal(stopOutput(stop(), { project: root, now }), null);
  }
});
