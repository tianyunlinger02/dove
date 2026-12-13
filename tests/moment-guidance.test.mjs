import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { contextSize, fitContext } from "../src/core/context-budget.mjs";
import { DOVE_RESEARCH_QUALITY_REFERENCE_PATH, renderDoveResearchQualityReference, researchSubsection } from "../src/core/dove-research-contract.mjs";
import { DOVE_TOPIC_CRITERIA_REFERENCE_PATH, renderDoveTopicCriteriaReference } from "../src/core/dove-topic-criteria.mjs";
import { momentParts, researchStage } from "../src/core/moment-guidance.mjs";
import { inspectRoundState } from "../src/core/round-state.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { stopOutput } from "../src/core/stop-hook.mjs";
import { userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";

const BRIEF = "Author: host\n对准：完整任务上的真实效果\n见分晓：2099-01-05（开始：2099-01-01）\n规模：完整开发集\n";

function project(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-moment-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [relative, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  }
  return root;
}

const card = (round, status = "ongoing", mainline = "变化区域检测") => `${round ? `Current round: rounds/${round}-brief.md\n` : ""}Round status: ${status}\nMainline: ${mainline}\n`;
const stageOf = (root) => researchStage(root, inspectRoundState(root, {}), {});
const prompt = (root, sessionId, text = "继续") => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: text, session_id: sessionId }, { version: "test" }, { project: root }).hookSpecificOutput.additionalContext;

test("the records decide the stage, never the wording of a message", (t) => {
  assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": card(null, "paused", "选题中") })).kind, "topic");
  assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": card(null, "paused") })).kind, "start", "a mainline with no rounds yet");
  assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": card("004"), ".dove/research/rounds/004-brief.md": BRIEF })).kind, "running");
  const design = `${BRIEF}## 方法设计\n### 要解决什么问题\n问题与价值：漏检\n### 用户答复\n`;
  const answered = design.replace("### 用户答复\n", "### 用户答复\n2026-11-17 · 当前会话：同意。\n");
  for (const brief of [design, answered]) {
    assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": card("004"), ".dove/research/rounds/004-brief.md": brief })).kind, "running", "the reply record does not override ongoing work");
    assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": `${card(null)}Method design: rounds/004-brief.md\n`, ".dove/research/rounds/004-brief.md": brief })).kind, "design", "design material without current work selects design references, not an approval state");
  }
  const result = (verdict) => `判定：${verdict}\n结果证据：真实评测\n实测：F1 77.1（真实开发集）\n`;
  for (const [verdict, kind] of [["兑现", "judging"], ["未兑现", "missed"], ["方法取舍（放弃残差比较）", "judging"]]) {
    assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": card("004"), ".dove/research/rounds/004-brief.md": BRIEF, ".dove/research/rounds/004-result.md": result(verdict) })).kind, kind, verdict);
  }
  const stalled = project(t, {
    ".dove/research/IDENTITY.md": card("005"),
    ".dove/research/rounds/004-brief.md": BRIEF, ".dove/research/rounds/004-result.md": result("未兑现"),
    ".dove/research/rounds/005-brief.md": BRIEF, ".dove/research/rounds/005-result.md": result("未兑现")
  });
  assert.equal(stageOf(stalled).kind, "stalled", "two missed rounds in a row");
  assert.equal(stageOf(project(t, { ".dove/research/IDENTITY.md": "Round status: paused\nMainline: 变化区域检测\n", ".dove/research/rounds/004-brief.md": BRIEF })), null, "rounds without a current one name no stage");
});

test("current scope and the already-read card take precedence over historical missing replies and stalls", (t) => {
  const root = project(t, {
    ".dove/research/IDENTITY.md": `${card("006")}Method design: rounds/004-brief.md\n`,
    ".dove/research/rounds/004-brief.md": `${BRIEF}## 方法设计\n### 用户答复\n`,
    ".dove/research/rounds/004-result.md": "判定：未兑现\n",
    ".dove/research/rounds/005-result.md": "判定：未兑现\n",
    ".dove/research/rounds/006-brief.md": BRIEF
  });
  const state = inspectRoundState(root);
  assert.ok(state.stall);
  assert.equal(state.methodReplyStatus, "missing");
  assert.equal(researchStage(root, state).kind, "running", "the new open round is not sent back to the old design or stall");
  const overdue = inspectRoundState(root, { now: Date.parse("2099-01-10T12:00:00Z") });
  assert.deepEqual(researchStage(root, overdue), { kind: "stalled", key: "overrun:6" }, "an open round still gets its own overrun stage");
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), card("006"));
  fs.writeFileSync(path.join(root, ".dove/research/rounds/006-brief.md"), `${BRIEF}## 方法设计\n### 用户答复\n`);
  const currentDesign = inspectRoundState(root, { now: Date.parse("2099-01-10T12:00:00Z") });
  assert.equal(currentDesign.methodReplyStatus, "missing");
  assert.deepEqual(researchStage(root, currentDesign), { kind: "stalled", key: "overrun:6" }, "a missing design reply does not suppress current overrun references");
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), card("006", "paused", "选题中"));
  assert.equal(researchStage(root, state).kind, "running", "stage is a projection of the shared read, not a second disk read");
  for (const status of ["paused", "completed"]) {
    const scoped = { ...state, currentRound: { ...state.currentRound, status, open: false } };
    assert.equal(researchStage(root, scoped), null, status);
  }
  const dir = path.join(root, ".dove/research");
  const next = "rounds/007-brief.md";
  fs.writeFileSync(path.join(dir, "IDENTITY.md"), `${card("006")}Method design: ${next}\n`);
  fs.writeFileSync(path.join(dir, next), `${BRIEF}## 方法设计\nNEW_METHOD_BODY\n`);
  assert.equal(stageOf(root).kind, "running", "a newer design does not override an open current round");
  fs.writeFileSync(path.join(dir, "rounds/006-result.md"), "判定：兑现\n结果证据：真实评测\n实测：CURRENT_RESULT_ACTUAL\n");
  const judging = { kind: "judging", key: "judging:6" };
  for (const source of ["rounds/004-brief.md", "rounds/008-brief.md"]) {
    fs.writeFileSync(path.join(dir, "IDENTITY.md"), `${card("006")}Method design: ${source}\nPrevious mainline: 到第 004 轮，已停\n`);
    assert.deepEqual(stageOf(root), judging, "an old or missing design is not a new stage");
  }
  fs.writeFileSync(path.join(dir, "IDENTITY.md"), `${card("006")}Method design: ${next}\n`);
  assert.deepEqual(stageOf(root), { kind: "design", key: `design:${next}` });
  const delivered = prompt(root, "new-design");
  assert.match(delivered, /记录线索为“方法设计”/u);
  assert.match(delivered, /实测：CURRENT_RESULT_ACTUAL/u, "the latest result is still delivered");
  assert.doesNotMatch(delivered, /NEW_METHOD_BODY/u, "a normal prompt contains the stage reference, not the method body");
  fs.writeFileSync(path.join(dir, "rounds/007-result.md"), "判定：兑现\n");
  assert.deepEqual(stageOf(root), judging, "a design with its own result is not a new stage");
});

test("method decisions get ordinary result judgment while historical stall categories stay intact", (t) => {
  const verdict = "方法取舍（放弃残差比较，改做对齐后的配对比较）";
  for (const history of [false, true]) {
    const root = project(t, {
      ".dove/research/IDENTITY.md": card("006"),
      ".dove/research/rounds/006-brief.md": BRIEF,
      ...(history ? {
        ".dove/research/rounds/004-result.md": "判定：未兑现\n结果证据：真实评测\n实测：F1 77.0\n",
        ".dove/research/rounds/005-result.md": "判定：未兑现\n结果证据：真实评测\n实测：F1 77.1\n"
      } : {})
    });
    const before = inspectRoundState(root);
    assert.deepEqual(before.stall?.rounds ?? null, history ? [4, 5] : null);
    fs.writeFileSync(path.join(root, ".dove/research/rounds/006-result.md"), `判定：${verdict}\n结果证据：未测\n实测：方法在设计核对中被放弃\n`);
    const state = inspectRoundState(root);
    assert.equal(state.currentRound.result.verdict, verdict);
    assert.equal(state.currentRound.result.verdictKind, "decision");
    assert.equal(state.currentRound.result.actualKind, "unmeasured");
    assert.equal(state.nextAction, null, "a dropped method is not sent back for measurement");
    if (history) {
      assert.deepEqual(state.stall.rounds, [5, 6]);
      assert.deepEqual(state.stall.kinds, ["missed", "unmeasured"], "unmeasured takes precedence over the decision verdict in historical counting");
      assert.equal(state.outsideReview.due, before.outsideReview.due, "the historical review signal is unchanged");
    } else assert.equal(state.stall, null);
    const stage = researchStage(root, state);
    assert.deepEqual(stage, { kind: "judging", key: "judging:6" });
    assert.ok(momentParts(stage).some((part) => part.text.includes("“下结论”")));
    for (const status of ["paused", "completed"]) {
      assert.equal(researchStage(root, { ...state, currentRound: { ...state.currentRound, status } }), null, status);
    }
  }
});

test("record stages retain their canonical section mapping as compact on-demand reading pointers", () => {
  const titles = {
    topic: ["科研结点与推进", "2.1 固定问题链，不以单篇论文或交卡数量为工作单位", "1.2 当前实验权限与资源"],
    start: ["构思和重拟方法", "科研结点与推进", "真实评测和开发信号", "自己定的门", "外部对照和最简单的参照"],
    design: ["构思和重拟方法", "科研结点与推进", "方法设计各环", "从能力到机制", "真实评测和开发信号"],
    running: ["科研结点与推进", "实验规模、并行和训练长度", "从能力到机制"],
    judging: ["科研结点与推进", "下结论", "外部对照和最简单的参照"],
    missed: ["失败原因和停滞", "科研结点与推进", "外部对照和最简单的参照"],
    stalled: ["失败原因和停滞", "科研结点与推进", "从能力到机制", "自己定的门"]
  };
  const progression = researchSubsection("科研结点与推进");
  assert.ok(progression, "the shared progression reference resolves in the canonical research standard");
  assert.ok(renderDoveResearchQualityReference().includes(progression.text));
  const progressionReference = `研究标准 ${DOVE_RESEARCH_QUALITY_REFERENCE_PATH} 的“${progression.title}”`;
  const topicSource = renderDoveTopicCriteriaReference();
  for (const [kind, expectedTitles] of Object.entries(titles)) {
    const parts = momentParts({ kind, key: kind });
    assert.equal(parts.length, 1, `${kind}: one compact on-demand index block`);
    assert.deepEqual(parts[0].titles, expectedTitles, kind);
    assert.equal(parts[0].text.split(`“${progression.title}”`).length, 2, kind);
    assert.ok(parts[0].text.includes(progressionReference), kind);
    assert.ok(parts[0].pointer.includes(progressionReference), kind);
    const cue = `${parts[0].text.split("。")[0]}。`;
    assert.ok(parts[0].pointer.startsWith(cue), `${kind}: pointer preserves the record-reference notice`);
    for (const title of expectedTitles) {
      let body;
      let source;
      if (kind === "topic" && title !== progression.title) {
        assert.ok(topicSource.includes(`### ${title}\n`), title);
        body = topicSource.split(`### ${title}\n`)[1].split(/^#{1,3}\s/mu)[0].trim();
        source = `选题标准 ${DOVE_TOPIC_CRITERIA_REFERENCE_PATH}`;
      } else {
        const canonical = researchSubsection(title);
        assert.ok(canonical, title);
        body = canonical.text;
        source = `研究标准 ${DOVE_RESEARCH_QUALITY_REFERENCE_PATH}${canonical.section === title ? " " : `“${canonical.section}”`}`;
      }
      assert.ok(parts[0].text.includes(`${source}的“${title}”`), `${kind}: exact ${title} reading path`);
      assert.ok(parts[0].pointer.includes(`${source}的“${title}”`), `${kind}: exact ${title} pointer`);
      assert.equal(parts[0].text.includes(body), false, `${kind}: ${title} full prose stays on demand, not pasted into chat`);
    }
    assert.ok(contextSize(parts[0].text, "codex") <= 1500, `${kind}: compact on-demand index fits well inside Codex budget`);
  }
  assert.deepEqual(momentParts(null), []);
  assert.deepEqual(momentParts({ kind: "unknown" }), []);
});

test("stage delivery uses compact on-demand blocks or exact pointers within each host budget", () => {
  for (const kind of ["topic", "start", "design", "running", "judging", "missed", "stalled"]) {
    const parts = momentParts({ kind, key: kind });
    assert.match(parts[0].text, /^Dove：记录线索为“/u);
    const whole = parts.map(({ text }) => text).join("\n\n");
    const pointers = `这次放不下、需要时读全文：${parts.map(({ pointer }) => pointer).join("；")}。`;
    for (const host of ["claude", "codex"]) {
      assert.equal(fitContext(parts, host, { budget: contextSize(whole, host) }), whole, `${host}: all of ${kind}`);
      const delivered = fitContext(parts, host);
      assert.ok(contextSize(delivered, host) <= 1500, `${host}: ${kind}`);
      assert.equal(delivered, whole);
      const notice = "Dove test · 自动通知，不是用户的新要求。";
      const pointerOnly = `${notice}\n\n${pointers}`;
      const budget = contextSize(pointerOnly, host);
      assert.equal(fitContext([{ text: notice }, ...parts], host, { budget }), pointerOnly, `${host}: ${kind}: notification-only context retains the first cue and every exact pointer`);
    }
  }
});

test("starting a mainline and designing a method point to canonical whole-proposal judgment first", () => {
  const { title } = researchSubsection("构思和重拟方法");
  for (const kind of ["start", "design"]) {
    const parts = momentParts({ kind, key: kind });
    assert.equal(parts[0].titles[0], title, kind);
    assert.ok(parts[0].text.includes(`“${title}”`), kind);
  }
});

test("a stage's part comes with the first message of that stage, again after compaction, and anew when the stage changes", (t) => {
  const root = project(t, { ".dove/research/IDENTITY.md": card("004"), ".dove/research/rounds/004-brief.md": BRIEF });
  const first = prompt(root, "s1");
  assert.match(first, /记录线索为“当前阶段记录为进行中”[\s\S]*“实验规模、并行和训练长度”/u);
  assert.doesNotMatch(prompt(root, "s1"), /记录线索为/u, "not repeated on every message");
  assert.match(prompt(root, "s2"), /记录线索为“当前阶段记录为进行中”/u, "another session gets it too");
  const compact = sessionStartOutput({ hook_event_name: "SessionStart", source: "compact", session_id: "s1" }, null, { project: root }).hookSpecificOutput.additionalContext;
  assert.match(compact, /记录线索为“当前阶段记录为进行中”/u, "what was read before compaction is gone, so it comes again");
  assert.doesNotMatch(prompt(root, "s1"), /记录线索为/u);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), "判定：未兑现\n结果证据：真实评测\n实测：F1 77.1（真实开发集）\n");
  assert.match(prompt(root, "s1", "<task-notification>训练结束</task-notification>"), /自动通知[\s\S]*记录线索为“当前阶段记录为未兑现”[\s\S]*“失败原因和停滞”/u, "a notification that opens a new stage carries it");
  const startup = sessionStartOutput({ hook_event_name: "SessionStart", source: "startup", session_id: "s1" }, null, { project: root, guidanceVersion: "test" }).hookSpecificOutput.additionalContext;
  assert.match(startup, /记录线索为“当前阶段记录为未兑现”/u, "a fresh context receives the stage at startup");
  assert.doesNotMatch(prompt(root, "s1"), /记录线索为/u, "the following message does not repeat the startup delivery");
});

test("a method decision entered during the turn receives result judgment once at Stop", (t) => {
  const root = project(t, {
    ".dove/research/IDENTITY.md": card("004"),
    ".dove/research/rounds/004-brief.md": BRIEF
  });
  const payload = { hook_event_name: "Stop", session_id: "s1", stop_hook_active: true };
  prompt(root, "s1");
  assert.equal(stopOutput(payload, { project: root }), null, "the running stage was already delivered");
  fs.writeFileSync(path.join(root, ".dove/research/rounds/004-result.md"), "判定：方法取舍（放弃残差比较，改做对齐后的配对比较）\n结果证据：未测\n实测：没测，方法在设计核对中被放弃\n");
  const state = inspectRoundState(root);
  assert.equal(state.nextAction, null, "no “finish the real result” for a method the round dropped");
  const output = stopOutput(payload, { project: root });
  assert.equal(output.decision, "block");
  assert.ok(output.reason.startsWith("Dove："));
  assert.match(output.reason, /记录线索为“当前阶段已有结果”[\s\S]*“科研结点与推进”[\s\S]*“下结论”/u);
  for (const part of momentParts(researchStage(root, state))) assert.ok(output.reason.includes(part.text) || output.reason.includes(part.pointer));
  assert.equal(stopOutput(payload, { project: root }), null);
});

test("each named stage gets its own reference; a different result or ambiguous pair cannot close it", (t) => {
  const root = project(t, {
    ".dove/research/IDENTITY.md": card("075-phase-z"),
    ".dove/research/rounds/075-result.md": "判定：未兑现\n",
    ".dove/research/rounds/075-phase-z-brief.md": BRIEF,
    ".dove/research/rounds/075-phase-a-brief.md": `${BRIEF}## 方法设计\n核心方案\n`
  });
  const dir = path.join(root, ".dove/research");
  const before = stageOf(root);
  assert.equal(before.kind, "running");
  assert.match(prompt(root, "stages"), /记录线索为/u);
  fs.writeFileSync(path.join(dir, "IDENTITY.md"), card("075-phase-a"));
  assert.notEqual(stageOf(root).key, before.key);
  assert.match(prompt(root, "stages"), /记录线索为/u);
  assert.doesNotMatch(prompt(root, "stages"), /记录线索为/u);
  fs.writeFileSync(path.join(dir, "rounds/075-phase-z-result.md"), "判定：未兑现\n");
  fs.writeFileSync(path.join(dir, "IDENTITY.md"), `${card("075-phase-z")}Method design: rounds/075-phase-a-brief.md\n`);
  assert.equal(stageOf(root).kind, "design", "explicit design, even with an earlier lexical slug");
  for (const label of ["075", "75"]) fs.writeFileSync(path.join(dir, `rounds/${label}-phase-a-result.md`), "判定：兑现\n");
  assert.equal(stageOf(root).kind, "missed", "ambiguous result does not turn the other stage into a fresh design");
  for (const status of ["ongoing", "completed"]) {
    fs.writeFileSync(path.join(dir, "IDENTITY.md"), card("075-phase-a", status));
    assert.equal(stageOf(root), null);
    assert.equal(stopOutput({ session_id: "unknown" }, { project: root }), null);
  }
});
