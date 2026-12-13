import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { preparePlan } from "../src/core/project-installation-plan.mjs";
import { sha256 } from "../src/core/semantic-digest.mjs";
import { prepareResearchDefaults } from "../src/core/research-defaults.mjs";
import { inspectResearchDocuments } from "../src/core/research-documents.mjs";
import { renderDoveStatusLine } from "../src/core/statusline.mjs";

function virtualFiles(entries) {
  const root = "/virtual-project";
  const files = new Map(Object.entries(entries).map(([relative, content]) => [path.join(root, relative), Buffer.from(content)]));
  const directories = new Set([root]);
  for (const file of files.keys()) {
    for (let parent = path.dirname(file); parent.startsWith(root); parent = path.dirname(parent)) directories.add(parent);
  }
  const reads = [];
  const handles = new Map();
  let nextFd = 1;
  const stat = (target) => {
    if (!files.has(target) && !directories.has(target)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
    return { mode: 0o644, size: files.get(target)?.length ?? 0, isSymbolicLink: () => false, isDirectory: () => directories.has(target), isFile: () => files.has(target) };
  };
  const fsOps = {
    realpathSync: (value) => value,
    statSync: stat,
    lstatSync: stat,
    readFileSync(target) { reads.push(target); return files.get(target); },
    openSync(target, flags) {
      assert.equal(flags, "r");
      assert.ok(files.has(target));
      const fd = nextFd++;
      handles.set(fd, target);
      return fd;
    },
    readSync(fd, buffer, offset, length, position) {
      const target = handles.get(fd);
      assert.ok(target);
      reads.push(target);
      return files.get(target).copy(buffer, offset, position, position + length);
    },
    closeSync(fd) { assert.ok(handles.delete(fd)); },
    readdirSync(target) {
      if (!directories.has(target)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
      return [...new Set([...files.keys(), ...directories].filter((item) => path.dirname(item) === target).map((item) => path.basename(item)))];
    }
  };
  return { root, files, reads, fsOps };
}

test("doctor reads core documents without requiring or inspecting historical summaries", () => {
  const fixture = virtualFiles({
    ".dove/research/IDENTITY.md": "Mainline: unchanged\n",
    ".dove/research/EVAL.md": "| round | unseen |\n",
    ".dove/research/rounds/001-brief.md": "作者：用户\n",
    ".dove/research/MENTOR_NOTES.md": "Mentor memory is not a required installation summary\n",
    ".dove/research/watch/impact-2026-10-15.md": "Not an installation diagnostic\n",
    ".dove/research/missions/old.md": "not inspected"
  });
  const result = inspectResearchDocuments(fixture.root, fixture);
  assert.equal(result.healthy, true);
  assert.equal(result.rounds.path, ".dove/research/rounds");
  assert.equal(result.evaluation.path, ".dove/research/EVAL.md");
  assert.deepEqual(fixture.reads.map((target) => path.relative(fixture.root, target)).sort(), [".dove/research/EVAL.md", ".dove/research/IDENTITY.md"]);
});

test("the status line reads the card once and shows the active stage, not a sibling's result", () => {
  const fixture = virtualFiles({
    ".dove/research/IDENTITY.md": "Current round: rounds/075-stage4b-brief.md\nRound status: ongoing\nMainline: stable goal\n",
    ".dove/research/rounds/075-stage4b-brief.md": "对准：目标 B\n",
    ".dove/research/rounds/075-stage4a-result.md": "判定：未兑现\n"
  });
  const output = renderDoveStatusLine({}, { projectRoot: fixture.root, fsOps: fixture.fsOps, branch: null, env: { NO_COLOR: "1" } });
  assert.equal(output, "stable goal\n第75轮（stage4b） · 对准 目标 B\n/virtual-project");
  assert.equal(fixture.reads.filter((file) => file.endsWith("IDENTITY.md")).length, 1);
});

test("statusline's second line shows this round's aim, due date and the main metric from the records", () => {
  const fixture = virtualFiles({
    ".dove/research/IDENTITY.md": "Current round: rounds/007-brief.md\nRound status: ongoing\nMainline: stable goal\n",
    ".dove/research/rounds/007-brief.md": "Author: mentor\n对准：实验与证据价值\n见分晓：2099-03-09（开始：2099-03-01）\n规模：全量。\n",
    ".dove/research/EVAL.md": "主指标：联合正确件数（验证集 10370 件）；当前最好：4120/10370 件（2026-10-20，第 6 轮）\n"
  });
  const output = renderDoveStatusLine({}, { projectRoot: fixture.root, fsOps: fixture.fsOps, branch: null, env: { NO_COLOR: "1" } });
  assert.equal(output, "stable goal\n第7轮 · 对准 实验与证据价值 · 03-09 见分晓 · 主指标 联合正确件数 4120/10370 件（第6轮）\n/virtual-project");
  const bare = virtualFiles({ ".dove/research/IDENTITY.md": "Mainline: stable goal\n" });
  assert.equal(renderDoveStatusLine({}, { projectRoot: bare.root, fsOps: bare.fsOps, branch: null, env: { NO_COLOR: "1" } }), "stable goal\n/virtual-project", "without a round or metric the status line keeps two lines");
});
