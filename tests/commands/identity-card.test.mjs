import assert from "node:assert/strict";
import test from "node:test";

import { cardField, DOVE_IDENTITY_CARD_PATH, identityCardContext, identityCardParts, parseDoveCurrentRound, previousMainlineNote, readDoveIdentityCard, researchStateOf, roundStatusKind } from "../../src/core/identity-card.mjs";
import { contextSize, fitContext } from "../../src/core/context-budget.mjs";

function memoryCard(card) {
  return {
    fsOps: {
      realpathSync: (target) => target,
      lstatSync: (target) => ({ isSymbolicLink: () => false, isDirectory: () => !target.endsWith(".md"), isFile: () => target.endsWith(".md") }),
      readFileSync: () => Buffer.from(card)
    }
  };
}

test("the bounded public reader retains a UTF-8-safe prefix and current-round metadata", () => {
  const beginning = "Mainline: 合成目标\nCurrent round: rounds/003-brief.md\nRound status: ongoing\n";
  const card = beginning + "甲".repeat(1500);
  const raw = readDoveIdentityCard("/virtual", memoryCard(card));
  assert.ok(Buffer.byteLength(raw) <= 4096);
  assert.ok(raw.startsWith(beginning));
  assert.equal(raw.includes("�"), false);
  assert.deepEqual(parseDoveCurrentRound(raw), { brief: "rounds/003-brief.md", ongoing: true });
  assert.equal(readDoveIdentityCard("/virtual", { ...memoryCard(card), full: true }), card, "the full reader uses the same rooted-file boundary without a size prefix");
});

test("identity fields are whole parts, with goals and boundaries ahead of the record state", () => {
  const fields = [
    `Mainline: ${"目标".repeat(100)}\n  GOAL_END`,
    `Core capability: ${"模型能力".repeat(70)}\n  CAPABILITY_END`,
    "Target tier: 领域顶会\n  TIER_END",
    "Deployment inputs/outputs: 原始输入 → 完整输出\n  IO_END",
    "Completion: 在真实留出任务上满足完成标准\n  COMPLETION_END",
    "User restrictions: 用户 2026-11-01：不得替换核心任务\n  RESTRICTIONS_END"
  ];
  const state = `Research state: ${"历史过程".repeat(3000)}\n  STATE_END`;
  const card = [state, ...fields, "Recent corrections: RETIRED_CORRECTION", "Current round: rounds/009-brief.md", "Round status: ongoing"].join("\n");
  const parts = identityCardParts("/virtual", memoryCard(card));
  for (const field of fields) {
    const part = parts.find((item) => item.text === field);
    assert.equal(part?.priority, "goal");
    assert.equal(part.short, undefined, "source fields cannot be shortened into apparently complete requirements");
    assert.ok(parts.indexOf(part) < parts.findIndex((item) => item.text === state));
  }
  for (const host of ["claude", "codex"]) {
    const text = fitContext(parts, host);
    assert.ok(contextSize(text, host) <= 9000);
    for (const field of fields) assert.ok(text.includes(field), `${host}: ${field}`);
    assert.ok(text.includes(parts.find((item) => item.text === state).pointer));
    assert.equal(text.includes("STATE_END"), false);
    assert.equal(text.includes("RETIRED_CORRECTION"), false);
    assert.equal(text.includes("�"), false);
  }
});

test("an oversized critical field is explicitly undelivered, never shown as a partial requirement", () => {
  const core = `Core capability: CORE_BEGIN ${"关系".repeat(6000)} CORE_END`;
  const options = memoryCard(`Mainline: GOAL\n${core}\nUser restrictions: RESTRICTIONS\n`);
  for (const host of ["claude", "codex"]) {
    const parts = identityCardParts("/virtual", options);
    const text = identityCardContext("/virtual", { ...options, host });
    assert.ok(contextSize(text, host) <= 9000);
    assert.ok(text.includes(parts.find((part) => part.text === core).pointer));
    assert.ok(text.includes(DOVE_IDENTITY_CARD_PATH));
    assert.equal(text.includes("CORE_BEGIN"), false);
    assert.equal(text.includes("CORE_END"), false);
    assert.ok(text.includes("User restrictions: RESTRICTIONS"));
  }
});

test("a supplied full card is reused without reading again, including an observed absent card", () => {
  const fsOps = { readFileSync: () => assert.fail("the caller already read the card") };
  const cardText = "Research state: 多行原文\n第二行\n- **Core capability（说明）**：完整核心能力\n最后一行\n";
  const parts = identityCardParts("/virtual", { cardText, fsOps });
  assert.ok(parts.some((part) => part.text.includes("完整核心能力\n最后一行")));
  assert.equal(researchStateOf(cardText), "多行原文\n第二行");
  assert.ok(identityCardContext("/virtual", { cardText: "", fsOps }).includes(DOVE_IDENTITY_CARD_PATH));
});

test("multiline state arrives once and verbatim when it fits, independent of card size", () => {
  const state = `做了评价修复，未证明方法有效。\n${"没有新的方法结果。".repeat(120)}\nSTATE_LAST_SENTENCE`;
  const card = `Mainline: 原目标\n- **Research state（研究状态）**：${state}\nMethod design: rounds/005-brief.md\nCore capability: 泛化机制\n`;
  const context = identityCardContext("/virtual", memoryCard(card));
  assert.ok(context.includes(state));
  assert.equal(context.split("STATE_LAST_SENTENCE").length - 1, 1);
  assert.ok(context.includes("Method design: rounds/005-brief.md"));
  assert.ok(context.indexOf("Core capability:") < context.indexOf(state));
});

test("explicit record status spellings have the same canonical state", () => {
  for (const [status, kind] of [["进行中", "ongoing"], ["暂停", "paused"], ["已完成", "completed"], ["ongoing", "ongoing"], ["paused", "paused"], ["completed", "completed"]]) {
    assert.equal(roundStatusKind(`${status}（记录说明）`), kind);
  }
  assert.equal(roundStatusKind("not a status"), null);
});

test("the current record is the linked phase or task, not a neighboring mention", () => {
  for (const brief of [".dove/research/rounds/075-stage4b-brief.md", "missions/task.md"]) {
    const card = `Current round: [本次记录](${brief}#target)；对照 rounds/075-stage4a-brief.md\nRound status: ongoing`;
    assert.deepEqual(parseDoveCurrentRound(card), { brief, ongoing: true });
  }
});

test("a stopped objective stays stopped without blocking reuse under the current goal", () => {
  const note = previousMainlineNote({ text: "旧主线到第 12 轮", through: 12 });
  assert.match(note, /不自行恢复.*目标/u);
  assert.match(note, /复用.*无需/u);
  assert.match(note, /第 13 轮起/u);
});

test("empty fields cannot borrow the next field as their value", () => {
  const card = "Mainline: 原目标\nResearch state: \nMethod design:   \nCore capability: 不能误作方法设计\nCurrent round:\nRound status: ongoing\n";
  assert.equal(cardField(card, "Method design"), null);
  assert.equal(cardField(card, "Research state"), null);
  assert.equal(parseDoveCurrentRound(card), null);
  assert.ok(identityCardContext("/virtual", memoryCard(card)).includes("Core capability: 不能误作方法设计"));
});
