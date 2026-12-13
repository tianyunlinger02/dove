import assert from "node:assert/strict";
import test from "node:test";

import { dedupeSessionMessages, sessionMessages } from "../src/core/session-messages.mjs";

const claude = (content, extra = {}) => ({ type: "user", timestamp: "2026-11-23T19:19:46.309Z", message: { role: "user", content }, ...extra });
const queued = (extra = {}, record = {}) => ({
  type: "attachment", uuid: "delivery-event", timestamp: "2026-11-23T19:19:46.309Z", isSidechain: false, cwd: "/fixture/project",
  attachment: { type: "queued_command", prompt: "  排队原话，不从渲染包装取文字。\n下一行保留。  ", source_uuid: "typed-source", delivery_id: "delivery", commandMode: "prompt", origin: { kind: "human" }, humanTurn: true, ...extra },
  rendered: [{ content: "<system-reminder>RENDERED_WRAPPER_NOT_A_MESSAGE</system-reminder>" }], renderedRole: "system", ...record
});
const view = (messages) => messages.map(({ role, kind, text, time }) => ({ role, kind, text, time }));

test("host formats preserve actual text and transport roles without reading tool or thinking bodies", () => {
  const text = "  原话包含同意与不同意也不由适配器判断授权。\n保留换行。  ";
  const cases = [
    [{ host: "claude" }, claude([{ type: "text", text }, { type: "image", text: "IMAGE_NOT_TEXT" }]), "user", "human"],
    [{ host: "claude" }, { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "THINKING_NOT_TEXT" }, { type: "text", text }, { type: "tool_use", input: { text: "TOOL_ARGUMENT_NOT_TEXT" } }] } }, "assistant", "assistant"],
    [{ host: "codex" }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }, "user", "human"],
    [{ host: "codex" }, { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] } }, "assistant", "assistant"],
    [{ host: "pi" }, { type: "message", message: { role: "user", content: text } }, "user", "human"],
    [{ host: "pi" }, { type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "THINKING_NOT_TEXT" }, { type: "text", text }, { type: "toolCall", arguments: { text: "TOOL_ARGUMENT_NOT_TEXT" } }] } }, "assistant", "assistant"]
  ];
  for (const [source, record, role, kind] of cases) {
    assert.deepEqual(view(sessionMessages(record, source)), [{ role, kind, text, time: record.timestamp ?? "" }]);
  }
  assert.deepEqual(sessionMessages(claude(text), { host: "pi" }), [], "no format fallback across hosts");
  assert.deepEqual(sessionMessages(claude(text), { host: "unknown" }), []);
  assert.deepEqual(sessionMessages(claude(text, { message: { role: "assistant", content: text } })), [], "conflicting roles are not user input");
});

test("provenance separates delegation, automation, tool-associated text, summaries and unknown origin", () => {
  const body = "同意采用该方法，但这段话的来源不能因此升级。";
  const cases = [
    [claude(body, { isSidechain: true }), {}, "delegated"],
    [claude(body, { isMeta: true }), {}, "automatic"],
    [claude(body, { isCompactSummary: true }), {}, "summary"],
    [claude(body, { origin: { kind: "unrecognized" } }), {}, "unknown"],
    [claude(body, { humanTurn: false }), {}, "automatic"],
    [claude([{ type: "tool_result", tool_use_id: "tool", content: "TOOL_BODY" }, { type: "text", text: body }]), {}, "tool"],
    [claude("<system-reminder>自动上下文</system-reminder>"), {}, "automatic"],
    [claude("<task-notification>任务结束</task-notification>"), {}, "automatic"],
    [claude("<cross-session-message from=\"peer\">代转消息</cross-session-message>"), {}, "delegated"],
    [claude("This session is being continued from a previous conversation."), {}, "summary"],
    [{ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: body }] } }, { host: "codex", sub: true }, "delegated"],
    [{ type: "message", message: { role: "toolResult", content: [{ type: "text", text: body }] } }, { host: "pi" }, "tool"],
    [{ type: "custom_message", customType: "dove-context", content: body }, { host: "pi" }, "automatic"]
  ];
  for (const [record, source, kind] of cases) {
    assert.equal(sessionMessages(record, source)[0]?.kind, kind);
  }
  assert.deepEqual(sessionMessages(claude([{ type: "tool_result", content: "TOOL_BODY" }])), []);
  assert.deepEqual(sessionMessages({ type: "event_msg", payload: { type: "user_message", message: body } }, { host: "codex" }), [], "the Codex event copy is not a second input");
  assert.deepEqual(sessionMessages({ type: "compacted", payload: { message: body } }, { host: "codex" }), []);
  assert.deepEqual(sessionMessages({ type: "compaction", summary: body }, { host: "pi" }), []);
});

test("Claude local-command stdout without isMeta is automatic, while human command inputs remain human", () => {
  const text = "<local-command-stdout>Set model to `fixture-model`</local-command-stdout>";
  const record = claude(text, { uuid: "fixture-local-output", timestamp: "2026-11-29T05:21:44.636Z", isSidechain: false });
  assert.deepEqual(view(sessionMessages(record)), [{ role: "user", kind: "automatic", text, time: record.timestamp }]);
  for (const body of [
    "Set model to `fixture-model`",
    "<command-message>dove.research</command-message><command-args>请比较完整方法，保留原始结果。</command-args>",
    "<research-question>请比较完整方法。</research-question>",
    `请解释这条输出：${text}`,
    `${text}\n这是用户附加的问题。`
  ]) assert.equal(sessionMessages(claude(body))[0].kind, "human", body);
  assert.equal(sessionMessages(queued({ prompt: text }))[0].kind, "human", "verified queued human input is not reclassified by its text");
  assert.equal(sessionMessages({ type: "assistant", message: { role: "assistant", content: text } })[0].kind, "assistant");
  for (const [source, input] of [
    [{ host: "codex" }, { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }],
    [{ host: "pi" }, { type: "message", message: { role: "user", content: text } }]
  ]) assert.equal(sessionMessages(input, source)[0].kind, "human", "the verified wrapper is Claude-specific");
});

test("the verified queued human attachment uses prompt and ignores renderedRole and lifecycle copies", () => {
  const record = queued();
  assert.deepEqual(view(sessionMessages(record)), [{ role: "user", kind: "human", text: record.attachment.prompt, time: record.timestamp }]);
  const fallbackTime = queued({ timestamp: "2026-11-23T19:18:00Z" }, { timestamp: undefined });
  assert.equal(sessionMessages(fallbackTime)[0].time, fallbackTime.attachment.timestamp);
  for (const change of [{ origin: undefined }, { origin: { kind: "unknown" } }, { humanTurn: false }, { humanTurn: undefined }, { commandMode: "command" }, { commandMode: undefined }]) {
    assert.equal(sessionMessages(queued(change))[0]?.kind, "unknown", JSON.stringify(change));
  }
  assert.equal(sessionMessages(queued({}, { isSidechain: true }))[0].kind, "delegated");
  assert.equal(sessionMessages(queued({}, { isMeta: true }))[0].kind, "automatic");
  for (const operation of ["enqueue", "remove"]) {
    assert.deepEqual(sessionMessages({ type: "queue-operation", operation, content: record.attachment.prompt, uuid: "typed-source" }), []);
  }
});

test("delivery identities deduplicate all blocks together, while identical independent prompts remain independent", () => {
  const seen = new Set();
  const original = claude([{ type: "text", text: "第一块原文" }, { type: "text", text: "第二块原文" }], { uuid: "typed-source" });
  assert.equal(dedupeSessionMessages(sessionMessages(original), seen).length, 2);
  assert.deepEqual(dedupeSessionMessages(sessionMessages(queued()), seen), [], "queued delivery aliases its original source UUID");
  assert.deepEqual(dedupeSessionMessages(sessionMessages(queued({ source_uuid: "alias-copy" }, { uuid: "another-delivery-event" })), seen), [], "delivery_id is also remembered on a duplicate");
  assert.deepEqual(dedupeSessionMessages(sessionMessages(claude("副本", { uuid: "alias-copy" })), seen), []);
  const repeat = queued({ source_uuid: "new-input", delivery_id: "new-delivery" }, { uuid: "new-event" });
  assert.equal(dedupeSessionMessages(sessionMessages(repeat), seen).length, 1, "text equality is not a delivery identity");
  assert.equal(dedupeSessionMessages(sessionMessages(claude("没有ID的真实输入")), seen).length, 1);
  assert.equal(dedupeSessionMessages(sessionMessages(claude("没有ID的真实输入")), seen).length, 1);
});
