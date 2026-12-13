import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { prepareDream, saveDream } from "../src/core/dream.mjs";
import { readHandoffEntries, HANDOFF_PATH } from "../src/core/handoff.mjs";
import { latestLongTermIntent } from "../src/core/mentor-intent.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { parsePractice, practiceContext, PRACTICE_PATH } from "../src/core/practice.mjs";
import { initializeProjectIntegration, updateProjectIntegration } from "../src/core/project-installation.mjs";
import { readDailyDreamer, readResearchPublication, readResearchSynthesis } from "../src/core/project-history.mjs";
import { semanticDigest } from "../src/core/semantic-digest.mjs";
import {
  ARCHIVE_DIR_PATH,
  MENTOR_NOTES_PATH,
  archiveOversizedResearchRecords,
  splitHandoff,
  splitMentorNotes,
  splitPractice
} from "../src/core/research-archive.mjs";

function makeTempRoot(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-research-archive-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  return { base, root };
}

test("splitMentorNotes preserves top title, latest long-term intent verbatim, and ~64 KB heading-aligned tail", () => {
  const intent = [
    "## 长期意图（2026-11-24）",
    "### 核心需求",
    "- 从真实站报生成完整时刻表（用户 10-02 原话）",
    "### 约束",
    "- 不依赖固定班次表（10-23）"
  ].join("\n");
  const oldSections = Array.from({ length: 40 }, (_, i) => `## 2026-11-${String((i % 28) + 1).padStart(2, "0")} 第 ${i} 次历史判断\n${"历史诊断与已结轮过程细节。".repeat(120)}`).join("\n\n");
  const recentSections = Array.from({ length: 12 }, (_, i) => `## 2026-12-${String((i % 9) + 1).padStart(2, "0")} 最近判断 ${i}\n${"当前主线保留的有效分析。".repeat(60)}`).join("\n\n");
  const full = `# 导师笔记\n\n${intent}\n\n${oldSections}\n\n${recentSections}\n`;

  assert.ok(Buffer.byteLength(full, "utf8") > 180 * 1024);
  const split = splitMentorNotes(full);
  assert.ok(split);
  assert.ok(Buffer.byteLength(split.keptText, "utf8") <= 70 * 1024);
  assert.deepEqual(latestLongTermIntent(split.keptText), latestLongTermIntent(full));
  assert.ok(split.keptText.startsWith("# 导师笔记\n\n## 长期意图（2026-11-24）\n"));
  assert.ok(split.keptText.includes("最近判断 11"));
  assert.ok(split.archivedText.includes("第 0 次历史判断"));
  assert.equal(splitMentorNotes(split.keptText), null, "already-slimmed notes are idempotent");
});

test("splitPractice preserves 100% of user original quotes while archiving older review and reflection entries", () => {
  const userTop = Array.from({ length: 10 }, (_, i) => `- 2026-10-${String(i + 10).padStart(2, "0")} · 方向 · ${i % 2 === 0 ? "原话（本人）" : "原话"}：“用户早期原话-${i}” · 错在哪：跑偏 · 以后：守住主线-${i}`);
  const oldReviews = Array.from({ length: 90 }, (_, i) => `- 2026-11-${String((i % 28) + 1).padStart(2, "0")} · 评测 · 复核：rounds/${i}-result.md · 错在哪：${"历史复核细节".repeat(45)} · 以后：旧复核更正-${i}`);
  const userBottom = Array.from({ length: 5 }, (_, i) => `- 2026-12-0${i + 1} · 汇报 · 原话：“用户近期原话-${i}” · 以后：直给结论-${i}`);
  const recentReviews = Array.from({ length: 20 }, (_, i) => `- 2026-12-10 · 代码 · 复核：rounds/2${String(i).padStart(2, "0")}-result.md · 错在哪：口径偏差 · 以后：近期复核-${i}`);
  const full = ["# 做法更正", "", "只保留当前主线仍适用的做法。", "", ...userTop, ...oldReviews, ...userBottom, ...recentReviews, ""].join("\n");

  assert.ok(Buffer.byteLength(full, "utf8") > 60 * 1024);
  const split = splitPractice(full);
  assert.ok(split);
  const beforeParsed = parsePractice(full);
  const afterParsed = parsePractice(split.keptText);
  assert.deepEqual(
    afterParsed.filter((e) => e.source === "user"),
    beforeParsed.filter((e) => e.source === "user"),
    "every user original entry stays untouched"
  );
  assert.equal(afterParsed.filter((e) => e.source !== "user").length, 20);
  assert.equal(practiceContext(afterParsed), practiceContext(beforeParsed));
  assert.ok(split.archivedText.includes("旧复核更正-0"));
  assert.ok(!split.archivedText.includes("用户早期原话-0"));
  assert.equal(splitPractice(split.keptText), null, "already-slimmed practice log is idempotent");
});

test("splitHandoff keeps preamble and latest 20 entries", () => {
  const entries = Array.from({ length: 45 }, (_, i) => `- 2026-12-10 10:${String(i).padStart(2, "0")} · Claude · 交接-${i}`);
  const full = `# 项目交接\n\n仅追加实质交接变化。\n\n${entries.join("\n")}\n`;
  const split = splitHandoff(full);
  assert.ok(split);
  assert.ok(split.keptText.startsWith("# 项目交接\n\n仅追加实质交接变化。\n\n- 2026-12-10 10:25"));
  assert.ok(split.keptText.includes("交接-44"));
  assert.ok(!split.keptText.includes("交接-24"));
  assert.ok(split.archivedText.includes("交接-0"));
  assert.ok(split.archivedText.includes("交接-24"));
  assert.equal(splitHandoff(split.keptText), null);
});

function backlog(t) {
  const { base, root } = makeTempRoot(t);
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"), TMPDIR: path.join(base, "tmp") };
  const options = { env, now: new Date(2026, 11, 11, 12).getTime(), includeTranscripts: false, refreshOriginals: false };
  const research = path.join(root, ".dove/research");
  const notes = path.join(root, MENTOR_NOTES_PATH);
  const archive = path.join(root, ARCHIVE_DIR_PATH, "MENTOR_NOTES-2026-12-11.md");
  const original = Array.from({ length: 40 }, (_, i) => `## 判断 ${i}\n${"真实输出的比较条件。".repeat(100)}\n`).join("\n");
  fs.writeFileSync(notes, original);
  fs.writeFileSync(path.join(research, "IDENTITY.md"), "Mainline: 研究完整输出的质量\n");
  fs.writeFileSync(path.join(research, "EVAL.md"), "原来的比较\n");
  return { root, options, research, notes, archive, original };
}

test("a split produces checkable before, retained and archive digests without copying bodies into the receipt", (t) => {
  const { root, options, notes, archive, original } = backlog(t);
  const [receipt] = archiveOversizedResearchRecords(root, options);
  assert.equal(receipt.beforeDigest, semanticDigest(original));
  assert.equal(receipt.afterDigest, semanticDigest(fs.readFileSync(notes, "utf8")));
  assert.equal(receipt.archiveDigest, semanticDigest(fs.readFileSync(archive, "utf8")));
  assert.doesNotMatch(JSON.stringify(receipt), /真实输出/u);
});

test("only verified self-archiving is exempt; concurrent evidence and changes to either half remain visible", (t) => {
  for (const scenario of ["clean", "new-stage", "new-handoff", "changed-reference", "before-split", "after-split", "changed-archive"]) {
    const { root, options, research, notes, archive } = backlog(t);
    const handoff = path.join(root, HANDOFF_PATH);
    fs.writeFileSync(path.join(research, "PROJECT_MAP.md"), "可选材料：`archive/optional.md`\n");
    fs.writeFileSync(handoff, Array.from({ length: 28 }, (_, i) => `- 2026-12-11 10:00 · 协作者 · 仅作线索的交接 ${i}，核实后接手\n`).join(""));
    const prepared = prepareDream(root, options);
    const material = JSON.parse(fs.readFileSync(prepared.materials, "utf8"));
    const format = JSON.parse(fs.readFileSync(prepared.format, "utf8"));
    const source = material.sources.find((item) => item.path === MENTOR_NOTES_PATH);
    const insight = { insight: "检查收益能否传递到完整输出", conditions: "固定比较口径", sources: [source.id] };
    fs.writeFileSync(prepared.resultFile, JSON.stringify({ ...format.result, synthesis: "按原来的证据综合。", experiences: [insight] }));
    if (scenario === "before-split") fs.appendFileSync(notes, "\n## 并发新增\n刚刚收到的结果\n");
    const fsOps = { ...fs, renameSync(from, to) {
      fs.renameSync(from, to);
      if (to !== notes) return;
      if (scenario === "new-stage") {
        fs.mkdirSync(path.join(research, "rounds"));
        fs.writeFileSync(path.join(research, "rounds/004-B-result.md"), "新增的阶段结果\n");
      }
      if (scenario === "new-handoff") fs.appendFileSync(handoff, "- 2026-12-11 另一窗口的新交接\n");
      // An unrelated missing marker vanishes without adding a record body.
      if (scenario === "changed-reference") fs.mkdirSync(path.join(research, "archive/optional.md"));
      if (scenario === "after-split") fs.appendFileSync(notes, "\n## 并发补记\n刚刚修改的留存部分\n");
      if (scenario === "changed-archive") fs.appendFileSync(archive, "\n并发修改归档件\n");
    } };
    const result = saveDream(root, prepared.resultFile, { ...options, fsOps });
    const changed = scenario !== "clean";
    assert.equal(result.core.status, "saved", scenario);
    assert.equal(result.core.sourceChanged, changed, scenario);
    assert.equal(readResearchSynthesis(root, options).stale, changed, scenario);
    assert.equal(readDailyDreamer(root, options).due, false, scenario);
    assert.equal(readHandoffEntries(root).length, 20, scenario);
    assert.ok(fs.existsSync(archive), scenario);
    const saved = readResearchPublication(root, options);
    assert.deepEqual(saved.sources, material.sources.map(({ id, path, digest }) => ({ id, path, digest })), scenario);
    if (["clean", "new-stage", "new-handoff", "changed-reference"].includes(scenario)) {
      assert.deepEqual(saved.experiences[0].sources, [
        { id: source.id, path: source.path }, { id: source.id, path: `${ARCHIVE_DIR_PATH}/MENTOR_NOTES-2026-12-11.md` }
      ], scenario);
    } else assert.deepEqual(saved.experiences, [], scenario);
  }
});

test("an append while the final CAS read is in flight leaves the active file and no orphan archive", (t) => {
  const { root, options, notes, archive, original } = backlog(t);
  const append = "\n## 刚交回的实测\n不能忽略的新依据\n";
  let injected = false;
  const fsOps = { ...fs, readFileSync(file, ...args) {
    const bytes = fs.readFileSync(file, ...args);
    if (file === notes && fs.existsSync(archive) && !injected) {
      fs.appendFileSync(notes, append);
      injected = true;
    }
    return bytes;
  } };
  assert.deepEqual(archiveOversizedResearchRecords(root, { ...options, fsOps }), []);
  assert.equal(fs.readFileSync(notes, "utf8"), original + append);
  assert.equal(fs.existsSync(archive), false);
});

test("archiving cannot write through linked parents or delete someone else's edited archive on rollback", (t) => {
  const { root, options, notes, archive, original } = backlog(t);
  const directory = path.join(root, ARCHIVE_DIR_PATH);
  const outside = path.join(options.env.HOME, "other");
  fs.mkdirSync(outside, { recursive: true });
  fs.symlinkSync(outside, directory);
  assert.deepEqual(archiveOversizedResearchRecords(root, options), []);
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(directory);
  const fsOps = { ...fs, writeFileSync(target, ...args) {
    fs.writeFileSync(target, ...args);
    if (target === archive) fs.writeFileSync(archive, "another writer's content");
  } };
  assert.deepEqual(archiveOversizedResearchRecords(root, { ...options, fsOps }), []);
  assert.equal(fs.readFileSync(archive, "utf8"), "another writer's content");
  assert.equal(fs.readFileSync(notes, "utf8"), original);
});

test("CAS archiving rolls back if a file changes concurrently, and both saveDream and project update archive backlogs cleanly", (t) => {
  const { base, root } = makeTempRoot(t);
  const env = {
    HOME: path.join(base, "home"),
    XDG_CONFIG_HOME: path.join(base, "config"),
    TMPDIR: path.join(base, "tmp")
  };
  for (const dir of Object.values(env)) fs.mkdirSync(dir, { recursive: true });

  initializeProjectIntegration(root, { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, hosts: ["claude"], now: "2026-12-11T00:00:00.000Z" });
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Mainline: 测试主线\nCore capability: 完整能力\nRound status: ongoing\n");
  fs.writeFileSync(path.join(root, ".dove/research/EVAL.md"), "主指标：准确率 60%\n");

  const hugeNotes = `## 长期意图（2026-11-20）\n### 核心需求\n- 核心目标不变\n\n${Array.from({ length: 50 }, (_, i) => `## 2026-11-21 笔记 ${i}\n${"详细分析内容。".repeat(120)}`).join("\n\n")}\n`;
  const notesPath = path.join(root, MENTOR_NOTES_PATH);
  fs.writeFileSync(notesPath, hugeNotes);

  // Simulate concurrent append right before replace: CAS must abort and leave no orphan archive.
  let reads = 0;
  const concurrentFs = {
    ...fs,
    readFileSync(target, ...args) {
      const data = fs.readFileSync(target, ...args);
      if (path.resolve(String(target)) === path.resolve(notesPath) && ++reads === 2) {
        fs.appendFileSync(notesPath, "\n## 2026-12-11 并发新写入\n刚写入的判断不能丢。\n");
      }
      return data;
    }
  };
  const skipped = archiveOversizedResearchRecords(root, { fsOps: concurrentFs, now: Date.parse("2026-12-11T12:00:00Z") });
  assert.deepEqual(skipped, []);
  assert.match(fs.readFileSync(notesPath, "utf8"), /并发新写入/u);
  assert.equal(fs.existsSync(path.join(root, ARCHIVE_DIR_PATH, "MENTOR_NOTES-2026-12-11.md")), false);

  // Explicit project update archives MENTOR_NOTES and HANDOFF cleanly.
  const handoffEntries = Array.from({ length: 35 }, (_, i) => `- 2026-12-10 11:${String(i).padStart(2, "0")} · GPT · 第 ${i} 条交接说明，确保超过最小归档长度`).join("\n");
  fs.writeFileSync(path.join(root, HANDOFF_PATH), `# 交接\n\n${handoffEntries}\n`);
  updateProjectIntegration(root, { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, now: "2026-12-11T12:00:00.000Z" });
  assert.ok(fs.existsSync(path.join(root, ARCHIVE_DIR_PATH, "MENTOR_NOTES-2026-12-11.md")));
  assert.ok(fs.existsSync(path.join(root, ARCHIVE_DIR_PATH, "HANDOFF-2026-12-11.md")));
  assert.equal(readHandoffEntries(root).length, 20);
  assert.equal(latestLongTermIntent(fs.readFileSync(notesPath, "utf8"))?.date, "2026-11-20");

  // saveDream also archives PRACTICE without marking an otherwise-clean synthesis stale.
  const hugePractice = [
    "# 做法更正",
    "- 2026-10-15 · 主线 · 原话：“保留这句原话” · 以后：照原话执行",
    ...Array.from({ length: 80 }, (_, i) => `- 2026-11-10 · 评测 · 复核：rounds/${i}-result.md · 错在哪：${"旧复核记录".repeat(60)} · 以后：第 ${i} 条`)
  ].join("\n");
  fs.writeFileSync(path.join(root, PRACTICE_PATH), `${hugePractice}\n`);
  const prepared = prepareDream(root, { env, now: Date.parse("2026-12-11T13:00:00Z"), refreshOriginals: false });
  const format = JSON.parse(fs.readFileSync(prepared.format, "utf8"));
  const materials = JSON.parse(fs.readFileSync(prepared.materials, "utf8"));
  const currentView = JSON.parse(fs.readFileSync(materials.views.current, "utf8"));
  fs.writeFileSync(prepared.resultFile, JSON.stringify({
    ...format.result,
    synthesis: "## 要解决的问题\n测试综合。\n## 预期与实测\n| 预期 | 由什么推出 | 状态 |\n|---|---|---|\n| 准确率过半 | 已知基线 | 实测：60% |\n",
    views: {
      current: {
        key: currentView.key,
        answer: {
          lead: "测试项目。",
          goal: "完成完整任务。",
          path: [{ title: "主线推进", result: "60%" }],
          decisionState: "none",
          card: { doing: "跑主线。", latest: "准确率 60%。" }
        }
      }
    }
  }));
  const saved = saveDream(root, prepared.resultFile, { env, now: Date.parse("2026-12-11T13:05:00Z") });
  assert.equal(saved.status, "saved");
  assert.ok(fs.existsSync(path.join(root, ARCHIVE_DIR_PATH, "PRACTICE-2026-12-11.md")));
  assert.equal(readResearchSynthesis(root, { env }).stale, false, "self-archiving during saveDream does not mark the fresh synthesis stale");
});
