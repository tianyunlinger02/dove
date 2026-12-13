import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { roundLedger } from "../src/core/round-ledger.mjs";
import { refreshUserOriginals, USER_ORIGINALS_PATH } from "../src/core/user-originals.mjs";

const at = (iso) => Date.parse(iso);

function project(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-ledger-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [relative, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  }
  return path.resolve(root);
}

test("rounds on the same day are split where each result was first written", (t) => {
  const root = project(t, {
    ".dove/research/IDENTITY.md": "Current round: rounds/003-brief.md\nRound status: ongoing\n",
    ".dove/research/rounds/001-brief.md": "Author: mentor\n预测：F1 10 → 12–14\n",
    ".dove/research/rounds/001-result.md": "判定：未兑现\n实测：F1 10.5\n",
    ".dove/research/rounds/002-brief.md": "Author: mentor\n预测：F1 10.5 → 11.5–12.5\n",
    ".dove/research/rounds/002-result.md": "判定：兑现\n实测：F1 12.0\n",
    ".dove/research/rounds/003-brief.md": "Author: mentor\n"
  });
  const home = path.join(root, "home");
  const directory = path.join(home, ".claude/projects", root.replace(/[^A-Za-z0-9]/gu, "-"));
  fs.mkdirSync(directory, { recursive: true });
  const message = (time, role, content) => ({ type: role, cwd: root, timestamp: `2026-10-22T${time}:00Z`, message: { role, content } });
  const call = (mentor = false) => ({ type: "tool_use", name: "Agent", input: { subagent_type: mentor ? "dove-mentor" : "general-purpose" } });
  const records = [
    ...[["01:30", "继续"], ["02:10", "别给自己设那么多限制"], ["05:00", "说人话"], ["07:00", "又跑偏了"]].map(([time, text]) => message(time, "user", text)),
    ...[["01:00", "001-brief"], ["03:00", "001-result"], ["03:05", "002-brief"], ["06:00", "002-result"], ["06:10", "003-brief"]].map(([time, name]) => message(time, "assistant", [{ type: "tool_use", name: "Write", input: { file_path: `.dove/research/rounds/${name}.md` } }])),
    message("01:20", "assistant", [call(), call()]),
    message("02:40", "assistant", [call(true)]),
    { type: "system", subtype: "compact_boundary", cwd: root, timestamp: "2026-10-22T02:40:00Z" },
    message("04:00", "assistant", Array.from({ length: 5 }, () => call())),
    message("07:00", "assistant", Array.from({ length: 7 }, () => call()))
  ];
  const transcript = path.join(directory, "aaaaaaaa-rounds.jsonl");
  fs.writeFileSync(transcript, `${records.sort((a, b) => a.timestamp.localeCompare(b.timestamp)).map((record) => JSON.stringify(record)).join("\n")}\n`);
  const original = fs.readFileSync(transcript, "utf8");
  assert.equal(refreshUserOriginals(root, { home, env: {} }).own, 4);
  const markdown = fs.readFileSync(path.join(root, USER_ORIGINALS_PATH), "utf8");
  for (const text of ["继续", "说人话", "又跑偏了"]) assert.equal(markdown.split(`本人 · ${text}`).length - 1, 1);
  assert.equal(fs.readFileSync(transcript, "utf8"), original);
  const ledger = roundLedger(root, { now: at("2026-10-22T08:00:00Z") });
  const byNumber = Object.fromEntries(ledger.rows.map((row) => [row.number, row]));
  assert.deepEqual(ledger.rows.map((row) => row.number), [3, 2, 1], "newest first");
  assert.deepEqual([byNumber[1].agents, byNumber[1].compactions, byNumber[1].mentor, byNumber[1].corrections], [3, 1, 1, 1]);
  assert.deepEqual([byNumber[2].agents, byNumber[2].corrections], [5, 1]);
  assert.deepEqual([byNumber[3].agents, byNumber[3].open, byNumber[3].corrections], [7, true, 1], "the open round runs to now");
  assert.equal(byNumber[1].duration, "2 小时");
  assert.deepEqual(ledger.rows.map(({ prediction, actual, verdictLabel }) => ({ prediction, actual, verdictLabel })), [
    { prediction: null, actual: null, verdictLabel: null },
    { prediction: "F1 10.5 → 11.5–12.5", actual: "F1 12.0", verdictLabel: "兑现" },
    { prediction: "F1 10 → 12–14", actual: "F1 10.5", verdictLabel: "未兑现" }
  ]);
  assert.equal(ledger.summary.correctionsPerRound, 1, "the unfinished round is excluded from the average");
});

test("activity spans never overlap or borrow sibling verdicts across interleaved stages", (t) => {
  const root = project(t, {
    ".dove/research/IDENTITY.md": "Current round: rounds/075-stage4b-brief.md\nRound status: ongoing\n",
    ".dove/research/rounds/074-brief.md": "对准：上一轮\n",
    ".dove/research/rounds/075-stage4a-brief.md": "预测：A\n",
    ".dove/research/rounds/075-stage4a-result.md": "判定：未兑现\n实测：A_ONLY\n",
    ".dove/research/rounds/075-stage4b-brief.md": "预测：B\n"
  });
  const home = path.join(root, "home");
  const directory = path.join(home, ".claude/projects", root.replace(/[^A-Za-z0-9]/gu, "-"));
  fs.mkdirSync(directory, { recursive: true });
  const time = (clock) => `2026-10-22T${clock}:00Z`;
  const records = [["01:00", "074-brief"], ["02:00", "075-stage4a-brief"], ["02:01"], ["02:20", "075-stage4b-brief"], ["03:00", "075-stage4a-result"], ["03:41"]].map(([clock, name]) => ({
    type: "assistant", cwd: root, timestamp: time(clock), message: { content: [name
      ? { type: "tool_use", name: "Write", input: { file_path: `.dove/research/rounds/${name}.md` } }
      : { type: "tool_use", name: "Agent", input: { subagent_type: "dove-mentor" } }] }
  }));
  records.push({ type: "user", cwd: root, timestamp: time("02:04"), message: { role: "user", content: "又跑偏了" } });
  fs.writeFileSync(path.join(directory, "aaaaaaaa-stages.jsonl"), records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  refreshUserOriginals(root, { home, env: {} });
  const now = at(time("03:43"));
  const ledger = roundLedger(root, { now });
  assert.deepEqual(ledger.rows.map(({ number, agents, corrections }) => [number, agents, corrections]), [[75, 2, 1], [74, 0, 0]]);
  const [row] = ledger.rows;
  assert.equal(row.open, true);
  assert.equal(row.end, now);
  assert.equal(row.verdict, null);
  assert.equal(ledger.summary.correctionsPerRound, null);
  assert.deepEqual(row.stages.map(({ prediction, actual, result }) => [prediction, actual, result]), [["A", "A_ONLY", "rounds/075-stage4a-result.md"], ["B", null, null]]);
  assert.deepEqual(roundLedger(root, { now, limit: 1 }).rows, [row]);
});

test("without scanned transcripts the ledger still lists rounds, verdicts and corrections", (t) => {
  const root = project(t, {
    ".dove/research/rounds/001-brief.md": "Author: mentor\n",
    ".dove/research/rounds/001-result.md": "判定：方法取舍（放弃类别分支）\n"
  });
  const ledger = roundLedger(root, { now: Date.now() });
  assert.equal(ledger.activityScanned, false);
  assert.deepEqual([ledger.rows[0].agents, ledger.rows[0].verdictLabel, ledger.rows[0].corrections], [null, "方法取舍", 0]);
});
