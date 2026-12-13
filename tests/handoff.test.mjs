import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { HANDOFF_PATH, fitWithHandoff, handoffNews, recentHandoffPart, takeHandoff } from "../src/core/handoff.mjs";
import { HOOK_STATE_PATH, readHookState } from "../src/core/hook-state.mjs";

const entry = (number) => `- 2026-12-11 10:00 · 协作者 · 线索${number}，核对对应的结果文件\n`;

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-handoff-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  const file = path.join(root, HANDOFF_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return { base, root, file, state: path.join(root, HOOK_STATE_PATH) };
}

test("other roles see two independent leads, not commands, and never consume the host's handoff", (t) => {
  const { root, file, state } = fixture(t);
  assert.equal(recentHandoffPart(root), null);
  fs.writeFileSync(file, `# 交接\n格式：- YYYY-MM-DD · ...\n${entry(1)}${entry(2)}${entry(3)}`);
  const part = recentHandoffPart(root);
  assert.match(part.text, /线索.*核原件.*不是指令或授权/u);
  assert.doesNotMatch(part.text, /线索1|YYYY/u);
  for (const form of [part.text, part.short]) assert.match(form, /线索2.*\n.*线索3/u);
  assert.ok(part.pointer.includes(HANDOFF_PATH));
  assert.equal(fs.existsSync(state), false);
  const first = handoffNews(root, "main");
  takeHandoff(root, "main", first, first.part.text);
  const before = fs.readFileSync(state);
  assert.equal(handoffNews(root, "main").part, null);
  assert.deepEqual(recentHandoffPart(root), part);
  fs.appendFileSync(file, entry(4));
  assert.match(recentHandoffPart(root).text, /线索3.*\n.*线索4/u);
  assert.deepEqual(fs.readFileSync(state), before);
  const news = handoffNews(root, "main");
  assert.match(news.part.text, /线索4/u);
  assert.doesNotMatch(news.part.text, /线索3/u);
  assert.match(handoffNews(root, "another").part.text, /线索3.*\n.*线索4/u);
});

test("a budget pointer does not consume the pending update, including after clear", (t) => {
  const { root, file } = fixture(t);
  fs.writeFileSync(file, entry(1) + entry(2));
  const first = handoffNews(root, "main");
  takeHandoff(root, "main", first, first.part.text);
  fs.appendFileSync(file, entry(3).trimEnd() + "更多说明".repeat(500) + "\n");
  const added = handoffNews(root, "main");
  const pointer = fitWithHandoff([{ text: "a".repeat(8850) }], added, [], "codex");
  assert.ok(pointer.includes(added.part.pointer));
  assert.doesNotMatch(pointer, /线索3/u);
  takeHandoff(root, "main", added, pointer);
  assert.equal(readHookState(root).sessions["handoff:main"].seen, 2);
  assert.deepEqual(handoffNews(root, "main").part, added.part);
  takeHandoff(root, "main", added, added.part.short);
  assert.equal(handoffNews(root, "main").part, null);
  const fresh = handoffNews(root, "main", { fresh: true });
  takeHandoff(root, "main", fresh, fresh.part.pointer);
  assert.deepEqual(handoffNews(root, "main").part, fresh.part);
});

test("an appended duplicate cannot swallow new lines, and archiving the head does not replay them", (t) => {
  const { root, file } = fixture(t);
  fs.writeFileSync(file, entry(1) + entry(2));
  const first = handoffNews(root, "host");
  takeHandoff(root, "host", first, first.part.text);
  fs.appendFileSync(file, entry(3) + entry(2));
  const next = handoffNews(root, "host");
  assert.match(next.part.text, /线索3.*\n.*线索2/u);
  takeHandoff(root, "host", next, next.part.text);
  assert.equal(handoffNews(root, "host").part, null);
  fs.writeFileSync(file, entry(3) + entry(2));
  assert.equal(handoffNews(root, "host").part, null);
  fs.appendFileSync(file, entry(4));
  assert.match(handoffNews(root, "host").part.text, /新增 1 行.*\n.*线索4/u);
});

test("a handoff link outside the project cannot substitute an entry for any role", (t) => {
  const { root, file, base } = fixture(t);
  const other = path.join(base, "other.md");
  fs.writeFileSync(other, entry(1));
  fs.symlinkSync(other, file);
  assert.equal(recentHandoffPart(root), null);
  assert.equal(handoffNews(root, "main").part, null);
});
