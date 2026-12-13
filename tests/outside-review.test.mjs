import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import { momentParts } from "../src/core/moment-guidance.mjs";
import { inspectRoundState, renderRoundSituation, roundStateLocalDate } from "../src/core/round-state.mjs";

const BRIEF = "Author: host\n对准：完整任务上的真实效果\n见分晓：2099-01-05（开始：2099-01-01）\n";
const MISSED = "判定：未兑现\n结果证据：真实评测\n实测：F1 77.1（真实开发集）\n";

function stalledProject(t, notes = "") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-outside-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    ".dove/research/IDENTITY.md": "Current round: rounds/005-brief.md\nRound status: ongoing\nMainline: 变化区域检测\nCompletion: 真实开发集上胜过最强方法\n",
    ".dove/research/rounds/004-brief.md": BRIEF, ".dove/research/rounds/004-result.md": MISSED,
    ".dove/research/rounds/005-brief.md": BRIEF, ".dove/research/rounds/005-result.md": MISSED,
    ".dove/research/MENTOR_NOTES.md": notes
  };
  for (const [relative, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  }
  return root;
}

test("historical stall and intent signals stay sourced without replacing a bounded mentor question", (t) => {
  const root = stalledProject(t);
  const state = inspectRoundState(root, {});
  assert.equal(state.outsideReview.due, true);
  assert.deepEqual(state.stall.rounds, [4, 5]);
  assert.deepEqual(state.stall.results, ["rounds/004-result.md", "rounds/005-result.md"]);
  assert.equal(state.outsideReview.since, roundStateLocalDate(Date.now()));
  const situation = renderRoundSituation(state);
  assert.ok(situation.includes(state.stall.text));
  for (const file of state.stall.results) assert.ok(situation.includes(file));
  const trigger = "本次只读：只判断接合目标冲突这个决定，不做全局复盘。";
  const brief = renderMentorBrief(root, { trigger, userOriginal: trigger });
  assert.ok(brief.includes(trigger));
  assert.ok(brief.includes("历史停滞、长期意图和维护信号不改变本次范围与只读要求"));
  assert.ok(brief.includes(`历史停滞信号：${state.stall.text}`));
  assert.ok(brief.includes("长期意图对照到期信号"));
  assert.ok(brief.includes("2 轮结果"));
  assert.equal(brief.split("\n").some((line) => /^## 这次先/u.test(line)), false);
  assert.match(momentParts({ kind: "stalled", key: "stall" })[0].text, /“失败原因和停滞”/u);
});

test("review dates remain factual and explicit whole-project review requests remain in the material", (t) => {
  const today = roundStateLocalDate(Date.now());
  const root = stalledProject(t, `## 跳出框架复盘（${today}）\n前提：测的数据是不是最终目标……\n`);
  const state = inspectRoundState(root, {});
  assert.equal(state.outsideReview.due, false);
  assert.equal(state.outsideReview.last, today);
  assert.ok(renderRoundSituation(state).includes(state.stall.text), "a later review does not erase result history");
  const trigger = "用户明确委托：做一次跳出当前框架的整体复盘。";
  const brief = renderMentorBrief(root, { trigger, userOriginal: trigger });
  assert.ok(brief.includes(trigger));
  assert.ok(brief.includes(`最近跳出框架复盘日期：${today}`));
  assert.ok(brief.includes("明确委托整体复盘时按研究标准做"));
  const older = stalledProject(t, "## 跳出框架复盘（2020-01-01）\n旧的复盘\n");
  assert.equal(inspectRoundState(older, {}).outsideReview.due, true, "the dated comparison signal is retained without forcing a review");
});
