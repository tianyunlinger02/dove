import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { parseDoveCurrentRound } from "../src/core/identity-card.mjs";
import { methodRecordOf, pairRoundFiles, parseRoundFileName, parseRoundReference, selectRoundWindow } from "../src/core/round-files.mjs";
import { summarizeProject } from "../src/core/dashboard-data.mjs";
import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import {
  computeOverrun,
  inspectRoundState,
  parseBriefHeader,
  parseMainMetric,
  parseMentorPending,
  parseMethodDesign,
  parseMethodReplyStatus,
  parseResultHeader,
  parseTrendTable,
  RECORD_CHAINS,
  renderRoundSituation,
  renderRoundStatusSummary,
  roundRecordSources
} from "../src/core/round-state.mjs";

const DAY = 86400000;
const at = (date) => Date.parse(`${date}T12:00:00`);

function memory(files) {
  const root = "/memory/project";
  const map = new Map(Object.entries(files).map(([relative, text]) => [path.join(root, relative), Buffer.from(text)]));
  const directories = new Set([root]);
  for (const file of map.keys()) for (let parent = path.dirname(file); parent.startsWith(root); parent = path.dirname(parent)) directories.add(parent);
  const handles = new Map();
  let nextFd = 1;
  const stat = (target) => {
    if (!map.has(target) && !directories.has(target)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
    return { isFile: () => map.has(target), isDirectory: () => directories.has(target), isSymbolicLink: () => false, size: map.get(target)?.length ?? 0, mtimeMs: at("2026-10-20"), birthtimeMs: at("2026-10-20") };
  };
  const fsOps = {
    statSync: stat,
    lstatSync: stat,
    realpathSync: (target) => target,
    readFileSync: (target) => map.get(target),
    openSync(target, flags) {
      assert.equal(flags, "r");
      assert.ok(map.has(target));
      const fd = nextFd++;
      handles.set(fd, target);
      return fd;
    },
    readSync(fd, buffer, offset, length, position) {
      assert.ok(handles.has(fd));
      return map.get(handles.get(fd)).copy(buffer, offset, position, position + length);
    },
    closeSync(fd) { assert.ok(handles.delete(fd)); },
    readdirSync(target) {
      if (!directories.has(target)) throw Object.assign(new Error("absent"), { code: "ENOENT" });
      return [...new Set([...map.keys(), ...directories].filter((item) => path.dirname(item) === target).map((item) => path.basename(item)))];
    }
  };
  return { root, fsOps };
}

test("round identity removes numeric padding only; pointers select local paths, never link labels", () => {
  const file = "075-stage4a-foo_实验.v2-result.md";
  const parsed = parseRoundFileName(file);
  assert.deepEqual(parsed, { name: file, number: 75, label: "075", slug: "stage4a-foo_实验.v2", kind: "result", key: parsed.key });
  assert.equal(parseRoundFileName("75_stage4a-foo_实验.v2_brief.md").key, parsed.key);
  assert.equal(parseRoundFileName("075-brief.md").slug, "");
  for (const name of ["075-result.md", "075-stage4a-foo-result.md", "075-stage4A-foo_实验.v2-brief.md"]) {
    assert.notEqual(parseRoundFileName(name).key, parsed.key);
  }
  for (const pointer of [`rounds/${file}`, `\`./rounds/${file}\``, `[另一阶段](.dove/research/rounds/${file}#判定)（上次实测）`]) {
    assert.deepEqual(parseRoundReference(pointer), parsed);
  }
  for (const name of ["075--result.md", "075-brief.md.bak", "075-../4a-brief.md", "075-x\\y-brief.md", "075-x\n-result.md", "02-reſult.md", "9007199254740993-result.md"]) {
    assert.equal(parseRoundFileName(name), null, name);
  }
  for (const pointer of ["../rounds/075-brief.md", "/rounds/075-brief.md", "rounds/075-brief.md.bak", "[rounds/075-brief.md](https://elsewhere.invalid/rounds/075-brief.md)", "[本轮](../rounds/075-brief.md)"]) {
    assert.equal(parseRoundReference(pointer), null, pointer);
    assert.equal(methodRecordOf(pointer), null, pointer);
    assert.equal(parseDoveCurrentRound(`Current round: ${pointer}`), null, pointer);
  }
  assert.equal(parseRoundReference("missions/075-brief.md"), null);
  assert.equal(parseRoundReference(".dove/research/075-brief.md"), null);
  assert.equal(methodRecordOf("rounds/075-a-brief.md 或 rounds/075-b-brief.md"), null);
  const names = ["09-alpha-brief.md", "9-alpha-result.md", "9-alpha_beta-result.md", "010-brief.md", "003-result.md"];
  const window = (items) => selectRoundWindow(pairRoundFiles(items), 2);
  assert.deepEqual(window(names), window([...names].reverse()));
  assert.deepEqual(window(names).map(({ number, slug }) => [number, slug]), [[10, ""], [9, "alpha"], [9, "alpha_beta"]]);
  assert.deepEqual(selectRoundWindow(pairRoundFiles(names), 0), []);
});

test("a plain result and a negative 4A cannot close 4B, and metadata reuses exactly the selected reads", () => {
  const files = {
    ".dove/research/IDENTITY.md": "Current round: [4A](rounds/75-stage4b-foo-brief.md#开工)\nRound status: ongoing\nMethod design: rounds/75-stage4a-foo-brief.md\n",
    ".dove/research/rounds/075-brief.md": "对准：PLAIN\n",
    ".dove/research/rounds/075-result.md": "判定：兑现\n实测：PLAIN\n",
    ".dove/research/rounds/075-stage4a-foo-brief.md": "# A\n作者：导师\n## 方法设计\nA_METHOD\n",
    ".dove/research/rounds/075-stage4a-foo-result.md": "判定：未兑现\n实测：A_ONLY\n实测时间：2026-11-15\n产物：a.csv\n",
    ".dove/research/rounds/075-stage4b-bar-result.md": "判定：方法取舍\n实测：OTHER_B\n",
    ".dove/research/rounds/075-stage4b-foo-brief.md": "# B\n作者：宿主\n对准：B_ONLY\n见分晓：2026-11-20（开始：2026-11-18）\n",
    ".dove/research/rounds/074-brief.md": "HISTORY_OUTSIDE_WINDOW"
  };
  const fixture = memory(files);
  const reads = [];
  const fsOps = { ...fixture.fsOps, openSync(file, flags) { reads.push(path.basename(file)); return fixture.fsOps.openSync(file, flags); } };
  const state = inspectRoundState(fixture.root, { fsOps, maxRounds: 1, now: at("2026-11-19"), includeMethodBody: true,
    includeRoundMetadata: (text, kind) => ({ kind, title: text.split("\n")[0] }) });
  assert.equal(state.currentRound.slug, "stage4b-foo");
  assert.equal(state.currentRound.open, true);
  assert.equal(state.currentRound.result, undefined);
  assert.equal(state.currentRound.brief.file, "rounds/075-stage4b-foo-brief.md");
  assert.equal(state.currentRound.brief.metadata, undefined);
  assert.equal(state.nextAction.source, state.currentRound.brief.file);
  assert.equal(state.methodDesign.body, "A_METHOD");
  assert.equal(state.methodSource, "rounds/075-stage4a-foo-brief.md");
  assert.equal(state.rounds.length, 4);
  assert.deepEqual([...new Set(state.rounds.map((round) => round.number))], [75]);
  assert.deepEqual(state.rounds[1].brief.metadata, { kind: "brief", title: "# A" });
  assert.equal(state.rounds[1].brief.author, "mentor");
  assert.equal(state.rounds[1].brief.mtime, at("2026-10-20"));
  assert.equal(state.rounds[1].result.metadata.title, "判定：未兑现");
  assert.deepEqual(reads.sort(), Object.keys(files).filter((file) => file.includes("/075-")).map((file) => path.basename(file)).sort());
  assert.doesNotMatch(renderRoundSituation(state), /A_ONLY|OTHER_B|PLAIN|已出结果/u);
  assert.match(renderRoundStatusSummary(state), /第75轮（stage4b-foo） · 对准 B_ONLY/u);

  const completed = memory({ ...files,
    ".dove/research/rounds/75_stage4b-foo_result.md": "判定：\n- 条件一较好\n- 条件二仍差\n结果证据：真实评测\n实测：B_TEST\n评测：B_PROTOCOL\n实测时间：2026-11-20\n产物：b.csv\n",
    ".dove/research/rounds/076-brief.md": "后续轮次\n"
  });
  const later = inspectRoundState(completed.root, { fsOps: completed.fsOps, maxRounds: 1 });
  assert.deepEqual(later.rounds.map(({ number }) => number), [76]);
  assert.equal(later.currentRound.open, false);
  assert.equal(later.currentRound.result.verdictKind, null);
  assert.equal(later.nextAction, null, "unclassified does not mean no verdict was recorded");
  const block = parseResultHeader("## 判定\n未兑现：甲\n兑现：乙\n实测：实测原文\n");
  assert.equal(block.verdict, "未兑现：甲\n兑现：乙");
  assert.equal(block.verdictKind, null);
  assert.equal(block.actual.text, "实测原文");
  const situation = renderRoundSituation(later);
  for (const marker of ["rounds/75_stage4b-foo_result.md", "条件一较好", "条件二仍差", "B_TEST", "B_PROTOCOL", "2026-11-20", "b.csv"]) assert.ok(situation.includes(marker), marker);
  assert.doesNotMatch(situation, /A_ONLY|OTHER_B|PLAIN|a\.csv/u);
});

test("exact paths win; ambiguous, unreadable and linked components never become absent results or overrun", () => {
  const brief = "对准：EXACT\n见分晓：2026-11-20（开始：2026-11-18）\n## 方法设计\nEXACT_METHOD\n";
  const files = {
    ".dove/research/IDENTITY.md": "Current round: rounds/075-stage4b-brief.md\nRound status: ongoing\nMethod design: rounds/75-stage4b-brief.md\n",
    ".dove/research/rounds/075-stage4b-brief.md": brief,
    ".dove/research/rounds/75-stage4b-brief.md": "对准：OTHER\n## 方法设计\nOTHER_METHOD\n",
    ".dove/research/rounds/075-stage4b-result.md": "判定：未兑现\n实测：FORBIDDEN\n",
    ".dove/research/rounds/75-stage4b-result.md": "判定：兑现\n实测：ANOTHER\n"
  };
  const inspect = (entries, link = null) => {
    const fixture = memory(entries);
    const fsOps = { ...fixture.fsOps, lstatSync(file) {
      return { ...fixture.fsOps.lstatSync(file), isSymbolicLink: () => link && file.endsWith(link) };
    } };
    const state = inspectRoundState(fixture.root, { fsOps, now: at("2026-12-01"), includeMethodBody: true });
    assert.equal(state.currentRound.open, false);
    assert.equal(state.nextAction, null);
    assert.equal(state.overrun, null);
    assert.equal(state.currentRound.unreadableResult, true);
    assert.match(renderRoundStatusSummary(state), /结果未知/u);
    assert.doesNotMatch(renderRoundSituation(state), /FORBIDDEN|ANOTHER|还没有结果|已出结果/u);
    return state;
  };
  const exact = inspect(files);
  assert.equal(exact.currentRound.brief.target, "EXACT");
  assert.equal(exact.methodDesign.body, "OTHER_METHOD");
  assert.equal(exact.currentRound.ambiguousResult, true);
  for (const original of ["075-stage4b-result.md", "75-stage4b-result.md"]) assert.ok(roundRecordSources(exact).includes(original));
  const ambiguous = inspect({ ...files, ".dove/research/IDENTITY.md": "Current round: rounds/0075-stage4b-brief.md\nRound status: ongoing\nMethod design: rounds/0075-stage4b-brief.md\n" });
  assert.equal(ambiguous.currentRound.ambiguousBrief, true);
  assert.equal(ambiguous.methodDesign, null);
  assert.ok(ambiguous.methodError);
  const one = { ...files };
  delete one[".dove/research/rounds/75-stage4b-result.md"];
  inspect(one, "/075-stage4b-result.md");
  assert.match(roundRecordSources(inspect(one, "/rounds")), /rounds\/075-stage4b-brief\.md/u);
});

test("a stopped method and numeric-looking mission stay separate from the new stage directory", () => {
  const fixture = memory({
    ".dove/research/IDENTITY.md": "Current round: missions/075-stage4b-brief.md\nRound status: ongoing\nMethod design: [旧方法](rounds/074-stage4a-brief.md#方法设计)\nPrevious mainline: 到第 74 轮\n",
    ".dove/research/missions/075-stage4b-brief.md": "对准：MISSION\n",
    ".dove/research/rounds/074-stage4a-brief.md": "## 方法设计\nOLD_METHOD\n",
    ".dove/research/rounds/075-stage4b-result.md": "判定：未兑现\n"
  });
  const state = inspectRoundState(fixture.root, { fsOps: fixture.fsOps, includeMethodBody: true });
  assert.equal(state.currentRound.number, null);
  assert.equal(state.currentRound.brief.target, "MISSION");
  assert.equal(state.currentRound.open, true);
  assert.equal(state.currentRound.result, undefined);
  assert.equal(state.methodDesign, null);
  assert.equal(state.methodSource, null);
  assert.equal(state.methodError, null);
  assert.deepEqual(state.rounds.map(({ number }) => number), [75]);
});

test("an unreadable mission keeps its own pointer and never borrows a round result", () => {
  const task = "missions/075-stage4b-brief.md";
  const { root, fsOps } = memory({
    ".dove/research/IDENTITY.md": `Current round: ${task}\nRound status: ongoing\n`,
    ".dove/research/rounds/075-stage4b-result.md": "判定：未兑现\n实测：OTHER_RECORD\n"
  });
  const state = inspectRoundState(root, { fsOps });
  assert.equal(state.currentRound.unreadableBrief, true);
  assert.equal(state.currentRound.open, false);
  assert.equal(state.nextAction, null);
  assert.equal(roundRecordSources(state), `.dove/research/${task}`);
  assert.match(renderRoundSituation(state), /当前任务 missions\/075-stage4b-brief\.md（ongoing）说明无法读取/u);
  assert.doesNotMatch(renderRoundSituation(state), /OTHER_RECORD|已出结果|没有指向/u);
});

test("a historical stall needs two distinct numbers with no contrary or unknown stage", () => {
  const inspect = (results) => {
    const fixture = memory(Object.fromEntries(Object.entries(results).map(([name, verdict]) => [`.dove/research/rounds/${name}.md`, `判定：${verdict}`])));
    return inspectRoundState(fixture.root, { fsOps: fixture.fsOps }).stall;
  };
  const same = { "075-stage4a-result": "未兑现", "075-stage4b-result": "未兑现" };
  assert.equal(inspect(same), null);
  const past = { ...same, "074-result": "未兑现" };
  assert.deepEqual(inspect(past).rounds, [74, 75]);
  assert.deepEqual(inspect(past).results, ["rounds/074-result.md", "rounds/075-stage4a-result.md", "rounds/075-stage4b-result.md"]);
  assert.equal(inspect({ ...past, "075-result": "兑现" }), null);
  assert.equal(inspect({ ...past, "075-stage4c-brief": "" }), null);
  assert.equal(inspect({ ...past, "75-stage4a-result": "未兑现" }), null);
});

test("tidy state carries navigation and file facts, not a map-shaped completion receipt", () => {
  const files = {
    ".dove/research/IDENTITY.md": "Current round: rounds/012-brief.md\nRound status: ongoing\nMainline: 当前主线\nPrevious mainline: 旧主线，到第 10 轮\n",
    ".dove/research/EVAL.md": "x".repeat(90 * 1024),
    ".dove/research/MENTOR_NOTES.md": "x".repeat(170 * 1024),
    ".dove/research/PRACTICE.md": Array.from({ length: 61 }, (_, index) => `- 2026-11-01 · 记录 ${index}\n`).join("")
  };
  for (let index = 1; index <= 81; index += 1) files[`.dove/research/rounds/${String(index).padStart(3, "0")}-brief.md`] = "Author: host\n";
  const facts = ["EVAL.md 已有 90 KB", "导师笔记已有 170 KB", "PRACTICE.md 已有 61 条", "rounds/ 下已有 81 个文件"];
  const inspect = (records, now = "2026-11-27") => {
    const { root, fsOps } = memory(records);
    return inspectRoundState(root, { fsOps, now: at(now) });
  };
  const withoutMap = inspect(files);
  assert.deepEqual(withoutMap.tidy, { projectMap: null, facts });
  const navigation = ".dove/research/PROJECT_MAP.md";
  for (const map of [
    "# 当前入口\n现行代码在 src/main.mjs；旧记录在 archive/。\n",
    "# 项目地图（整理于 2026-11-27）\n主线：旧主线\n",
    "# 项目地图（整理于 2020-01-01）\n主线：当前主线\n"
  ]) {
    const state = inspect({ ...files, [navigation]: map });
    assert.deepEqual(state.tidy, { projectMap: navigation, facts }, "neither a dated heading nor a mismatched mainline schedules or clears work");
    assert.deepEqual(inspect({ ...files, [navigation]: map }, "2026-12-01").tidy, state.tidy, "calendar age does not schedule Dreamer");
    assert.ok(renderRoundSituation(state).includes(navigation));
    for (const fact of facts) assert.ok(renderRoundSituation(state).includes(fact));
  }
  const small = inspect({ ".dove/research/IDENTITY.md": files[".dove/research/IDENTITY.md"] });
  assert.deepEqual(small.tidy, { projectMap: null, facts: [] }, "missing navigation or changed mainline does not create a task");
});

test("brief fields preserve the concrete aim alongside the date, scale and expected result", () => {
  const target = "方法质量与可行性——在缺站报时保持全程的站点顺序";
  const success = "完整班次的站序正确率超过旧方案，漏报率不能反弹。";
  const brief = parseBriefHeader(`Author: mentor\n**对准**：${target}\n见分晓：2026-10-30（开始：2026-10-23）\n规模：360 对全量。\n\n一句话：改用站序查找班次。\n\n## 预期结果\n\n${success}\n`);
  assert.deepEqual(
    { target: brief.target, due: brief.due, start: brief.start, scale: brief.scale, summary: brief.summary, success: brief.success },
    { target, due: "2026-10-30", start: "2026-10-23", scale: "360 对全量", summary: "改用站序查找班次。", success }
  );
  const state = { currentRound: { number: 1, open: true, brief }, pending: [] };
  assert.ok(renderRoundSituation(state).includes(target));
  assert.ok(renderRoundStatusSummary(state).includes(target));
  assert.equal(parseBriefHeader("见分晓：2026-10-30（2026-10-20 开始）\n").start, "2026-10-20");
  assert.equal(parseBriefHeader("见分晓：2026-10-30\n").start, null, "the due date is never taken as the start");
  assert.equal(parseBriefHeader("Author: x\n\n## 预期结果\n\n对准的能力应该改善。\n").target, null, "a later sentence is not the aim");
  assert.equal(parseBriefHeader("对准：评价\n").targetDimension, "数据与评价", "existing dimension names remain readable");
});

test("shared identity snapshots use the rooted reader once and reject identity or parent symlinks", () => {
  const text = `Mainline: 完整目标\n${"Research state 的续行。\n".repeat(600)}Core capability: CORE_AFTER_4K\nCurrent round: rounds/004-brief.md\nRound status: ongoing\n`;
  const files = { ".dove/research/IDENTITY.md": text, ".dove/research/rounds/004-brief.md": "对准：目标\n" };
  const fixture = memory(files);
  const identity = path.join(fixture.root, ".dove/research/IDENTITY.md");
  let identityReads = 0;
  const fsOps = { ...fixture.fsOps, readFileSync(file, ...args) {
    if (file === identity) identityReads += 1;
    return fixture.fsOps.readFileSync(file, ...args);
  } };
  const state = inspectRoundState(fixture.root, { fsOps });
  assert.equal(state.card, text.trim());
  assert.ok(state.card.includes("CORE_AFTER_4K"));
  assert.equal(identityReads, 1, "one rooted read supplies the full shared snapshot");
  for (const relative of [".dove", ".dove/research", ".dove/research/IDENTITY.md"]) {
    const linked = path.join(fixture.root, relative);
    const guarded = {
      ...fixture.fsOps,
      lstatSync(file) { return { ...fixture.fsOps.lstatSync(file), isSymbolicLink: () => file === linked }; },
      readFileSync(file, ...args) {
        assert.notEqual(file, identity, "a symlinked card or parent is rejected before opening the target");
        return fixture.fsOps.readFileSync(file, ...args);
      }
    };
    const rejected = inspectRoundState(fixture.root, { fsOps: guarded });
    assert.equal(rejected.card, "", relative);
    assert.equal(rejected.currentRound, null, relative);
  }
});

test("verdicts are read from the result's first lines and fall into three kinds", () => {
  assert.equal(parseResultHeader("判定：兑现（达到 55%）\n").verdictKind, "delivered");
  assert.equal(parseResultHeader("判定：未兑现\n").verdictKind, "missed");
  assert.equal(parseResultHeader("- **判定**：方法取舍（放弃类别分支）\n").verdictKind, "decision");
  assert.equal(parseResultHeader("判定：部分兑现\n").verdictKind, null, "other wording is shown as written, not guessed");
  assert.equal(parseResultHeader("一句话：旧格式结果。\n").verdict, null);
});

test("the current-round parser recognizes an explicit ongoing token, not a word prefix", () => {
  const parse = (status) => parseDoveCurrentRound(`Current round: rounds/004-brief.md\n${status === null ? "" : `Round status: ${status}\n`}`);
  assert.equal(parse("ongoing；A已完成，B待做").ongoing, true);
  assert.equal(parse("进行中，A已完成，B待做").ongoing, true);
  assert.equal(parse("**ongoing**（A已完成，B待做）").ongoing, true);
  for (const status of ["ongoingish", "进行中止", "paused", "completed", "A已完成，B待做", "unknown", null]) {
    assert.equal(parse(status)?.ongoing ?? false, false, `status is not ongoing: ${status}`);
  }
  assert.equal(parseDoveCurrentRound("Round status: ongoing\n"), null, "a missing current-round reference is unknown");
});

test("overrun means past the due date by as long again as planned, and at most a week", () => {
  const plan = { due: "2026-10-25", start: "2026-10-20" };
  assert.equal(computeOverrun(plan, at("2026-10-30")), null, "five days late on a five-day plan is not yet overrun");
  assert.deepEqual(computeOverrun(plan, at("2026-10-31")), { due: "2026-10-25", daysPastDue: 6, plannedDays: 5 });
  assert.equal(computeOverrun({ due: "2026-10-25", start: null, createdAt: at("2026-10-24") }, at("2026-10-26")), null);
  assert.ok(computeOverrun({ due: "2026-10-25", start: null, createdAt: at("2026-10-24") }, at("2026-10-27")), "without a start the brief's creation day counts");
  assert.equal(computeOverrun({ due: null }, at("2027-01-01")), null);
  assert.equal(at("2026-10-31") - at("2026-10-25"), 6 * DAY);
  // A four-week plan is asked about a week after its due date, not four weeks later.
  const long = { due: "2026-11-28", start: "2026-10-31" };
  assert.equal(computeOverrun(long, at("2026-12-05")), null, "seven days late is still within the wait");
  assert.deepEqual(computeOverrun(long, at("2026-12-06")), { due: "2026-11-28", daysPastDue: 8, plannedDays: 28 });
});

test("only an explicitly ongoing current round without a result can be open or overrun", () => {
  const overdue = { due: "2026-10-10", daysPastDue: 13, plannedDays: 2 };
  const statuses = [
    ["ongoing", true],
    ["ONGOING；A已完成，B待做", true],
    ["**ongoing**（A已完成，B待做）", true],
    ["ongoing，A已暂停并结束，B待做", true],
    ["进行中；A已完成，B待做", true],
    ["paused；A已完成，B待做", false],
    ["completed；B待做", false],
    ["暂停（后续 ongoing）", false],
    ["已完成（后续进行中）", false],
    ["ongoingish", false],
    ["ongoing_next", false],
    ["ongoing-next", false],
    ["ongoing2", false],
    ["ongoing待做", false],
    ["进行中止", false],
    ["unknown", false],
    ["A已完成，B待做", false],
    ["", false],
    [null, false]
  ];
  for (const [status, ongoing] of statuses) {
    for (const hasResult of [false, true]) {
      const { root, fsOps } = memory({
        ".dove/research/IDENTITY.md": `Current round: rounds/004-brief.md\n${status === null ? "" : `Round status: ${status}\n`}`,
        ".dove/research/rounds/004-brief.md": "对准：创新\n见分晓：2026-10-10（开始：2026-10-08）\n规模：全量。\n",
        ...(hasResult ? { ".dove/research/rounds/004-result.md": "判定：未兑现\n" } : {})
      });
      const state = inspectRoundState(root, { fsOps, now: at("2026-10-23") });
      const context = `status=${status}, result=${hasResult}`;
      assert.equal(state.currentRound.open, ongoing && !hasResult, context);
      assert.equal(state.currentRound.status, status || null, context);
      assert.deepEqual(state.overrun, ongoing && !hasResult ? overdue : null, context);
      assert.deepEqual(state.pending, [], "overrun alone does not imply a pending user decision");
      if (hasResult) {
        assert.equal(state.currentRound.result.verdictKind, "missed", context);
        assert.match(renderRoundSituation(state, { now: at("2026-10-23") }).split("\n")[0], /已出结果/u, context);
      }
    }
  }

  const absent = memory({ ".dove/research/rounds/004-brief.md": "见分晓：2026-10-10\n" });
  const state = inspectRoundState(absent.root, { fsOps: absent.fsOps, now: at("2026-10-23") });
  assert.equal(state.currentRound, null, "a round file without an identity-card reference is not the current round");
  assert.equal(state.overrun, null);
});

test("an existing current result takes precedence outside the recent-round window and without a brief or verdict", () => {
  for (const hasBrief of [false, true]) {
    const { root, fsOps } = memory({
      ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing；A已完成，B待做\n",
      ".dove/research/rounds/004-result.md": "一句话：旧格式结果。\n",
      ".dove/research/rounds/005-brief.md": "一句话：下一轮。\n",
      ...(hasBrief ? { ".dove/research/rounds/004-brief.md": "见分晓：2026-10-10（开始：2026-10-08）\n" } : {})
    });
    const state = inspectRoundState(root, { fsOps, maxRounds: 1, now: at("2026-10-23") });
    assert.deepEqual(state.rounds.map((round) => round.number), [5], "reading the current round does not enlarge the recent-round window");
    assert.equal(state.currentRound.number, 4);
    assert.equal(state.currentRound.result.file, "rounds/004-result.md");
    assert.equal(state.currentRound.result.verdict, null);
    assert.equal(state.currentRound.open, false);
    assert.equal(state.overrun, null);
    assert.match(renderRoundSituation(state, { now: at("2026-10-23") }).split("\n")[0], /已出结果/u);
    assert.match(renderRoundStatusSummary(state), /已出结果/u);
  }
});

test("the main metric line and the trend table are read from EVAL", () => {
  assert.deepEqual(parseMainMetric("# EVAL\n\n主指标（待用户确认）：事件 F1（360 对）；当前最好：72.8（2026-10-22，第 39 轮）\n"),
    { text: "事件 F1（360 对）；当前最好：72.8（2026-10-22，第 39 轮）", name: "事件 F1（360 对）", best: "72.8（2026-10-22，第 39 轮）" });
  assert.equal(parseMainMetric("| 主指标 | x |\n"), null);
  const trend = parseTrendTable("| 日期 | 轮次 | 问题价值 | 创新 | 机制与理论 | 方法质量与可行性 | 数据与评价 | 实现 | 实验与证据价值 | 表达与交付 | 最卡的一维 |\n|---|---|---|---|---|---|---|---|---|---|---|\n| 10-20 | 第 2 轮 | 3 | 1 | 未知 | 2 | 2 | 2 | 2 | 2 | 创新 |\n| 10-22 | 第 3 轮 | 3 | 2 | 未知 | 2 | 1 | 2 | 2 | 2 | 数据与评价 |\n");
  assert.equal(trend.rows.length, 2);
  assert.equal(trend.latest.bottleneck, "数据与评价");
  assert.equal(trend.latest.grades["创新"], "2");
});

test("what waits for the user: an unanswered method design and the mentor's listed items", () => {
  const design = (reply) => `## 方法设计\n### 要解决什么问题\n失败。\n### 外部方法为什么不行\n不足。\n### 我们的改法为什么能修\n改法。\n### 用户答复\n${reply}\n## 预期结果\n`;
  assert.equal(parseMethodDesign(design("")).userReply, null);
  assert.equal(parseMethodDesign(design("（待用户答复）")).userReply, null);
  assert.equal(parseMethodDesign(design("尚未答复。")).userReply, null);
  assert.ok(parseMethodDesign(design("- 本人 2026-10-23：“可以，就这么做。”")).userReply);
  assert.deepEqual(parseMentorPending("## 10-20\n### 待用户决定\n- 旧事项\n## 10-22 导师笔记\n### 待用户决定\n- 是否扩大到 494 对\n- 无\n### 担忧\n- 不是待定项\n"), ["是否扩大到 494 对"]);
  assert.deepEqual(parseMentorPending("待用户决定：主指标；资源\n"), ["主指标", "资源"]);
  assert.deepEqual(parseMentorPending("### 待用户决定\n无\n"), []);
});

test("resumption clues preserve ongoing work and result labels without choosing research tasks", () => {
  const design = (author = "host", reply = "2026-10-23 · 当前会话：同意按此设计试一次。") => `Author: ${author}
对准：完整方法在真实开发集上改善目标能力
见分晓：2026-10-30（开始：2026-10-23）
规模：完整开发集。

## 方法设计
### 要解决什么问题
真实任务仍没有完整输出。
### 外部方法为什么不行
外部方法只覆盖局部输出。
### 我们的改法为什么能修
沿完整输入到输出的链路实现目标能力，并用真实开发集检验。
### 用户答复
${reply}

## 预期结果
完整方法在真实开发集上改善目标能力，并记录与参照的比较。
`;
  const project = ({ status = "ongoing", author = "host", reply = "2026-10-23 · 当前会话：同意按此设计试一次。", methodReference = "rounds/004-brief.md", current = null, result = null } = {}) => {
    const currentBrief = current ?? design(author, reply);
    const identity = `Current round: rounds/004-brief.md\nRound status: ${status}\n${methodReference === null ? "" : `Method design: ${methodReference}\n`}`;
    return memory({
      ".dove/research/IDENTITY.md": identity,
      ".dove/research/rounds/004-brief.md": currentBrief,
      ...(result === null ? {} : { ".dove/research/rounds/004-result.md": result })
    });
  };

  const first = project({ reply: "2026-10-23 · 当前会话：同意按此设计试一次。" });
  const firstState = inspectRoundState(first.root, { fsOps: first.fsOps, now: at("2026-10-24") });
  assert.deepEqual(
    { ...firstState.nextAction, text: undefined },
    { kind: "continue-round", round: 4, source: "rounds/004-brief.md", evidence: null, text: undefined }
  );
  assert.ok(firstState.nextAction.text.includes("完整方法在真实开发集上改善目标能力"));
  assert.ok(firstState.nextAction.text.includes(firstState.nextAction.source));
  assert.ok(renderRoundSituation(firstState).includes(firstState.nextAction.text));
  assert.ok(renderRoundStatusSummary(firstState).includes("第4轮"));
  assert.equal(firstState.card, "Current round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/004-brief.md", "the rooted reader preserves all identity fields");

  // Only the result's own evidence label decides; the prose after it is never parsed.
  for (const [result, evidence, kind] of [
    ["判定：兑现\n结果证据：内部检查\n实测：训练损失下降；固定样例通过。\n", "unmeasured", "review-result"],
    ["判定：兑现\n结果证据：未测\n实测：真实评测尚未开始。\n", "unmeasured", "review-result"],
    ["判定：兑现\n实测：未测；只记录了训练损失下降。\n", "unmeasured", "review-result"],
    ["判定：兑现\n结果证据：真实评测\n实测：F1 13.2（完整开发集，与参照 11.5 比较）。\n", "reported", null],
    ["判定：兑现\n实测：真实评测：F1 13.2（完整开发集）。\n", "reported", null],
    ["结果证据：真实评测\n实测：F1 13.2（完整开发集，与参照 11.5 比较）。\n", "reported", "write-verdict"],
    ["判定：未兑现\n实测：官方 training split 的到站误差 ≤2min 为 81.3%。\n", "unlabeled", "label-result"],
    ["判定：方法取舍（放弃旧解码器）\n结果证据：真实评测\n实测：F1 10.1（完整开发集）。\n", "reported", null],
    ["判定：方法取舍（放弃旧解码器）\n结果证据：未测\n实测：设计核对后放弃。\n", "unmeasured", null],
    ["判定：方法取舍（放弃旧解码器）\n实测：设计核对后放弃。\n", "unlabeled", null]
  ]) {
    const { root, fsOps } = project({ reply: "2026-10-23 · 当前会话：同意按此设计试一次。", result });
    const state = inspectRoundState(root, { fsOps, now: at("2026-10-24") });
    assert.equal(state.currentRound.result.actualKind, evidence, result);
    assert.equal(state.nextAction?.kind ?? null, kind, result);
  }

  for (const [author, expected] of [["host", true], ["user", true], ["mentor", true], ["external", true]]) {
    const { root, fsOps } = project({ author });
    const state = inspectRoundState(root, { fsOps, now: at("2026-10-24") });
    assert.equal(Boolean(state.nextAction), expected, author);
  }

  for (const status of ["paused", "completed", "unknown"]) {
    const { root, fsOps } = project({ status });
    assert.equal(inspectRoundState(root, { fsOps, now: at("2026-10-24") }).nextAction, null, status);
  }

  // An ongoing round is still pushed on when its brief leaves out the aim.
  const noTarget = project({ current: design().replace("对准：完整方法在真实开发集上改善目标能力\n", "") });
  assert.equal(inspectRoundState(noTarget.root, { fsOps: noTarget.fsOps, now: at("2026-10-24") }).nextAction?.kind, "continue-round");
  const unknownAuthor = project({ current: design("unknown", "") });
  assert.equal(inspectRoundState(unknownAuthor.root, { fsOps: unknownAuthor.fsOps }).nextAction?.kind, "continue-round", "the author and missing reply do not decide whether ongoing work may continue");

  const reused = memory({
    ".dove/research/IDENTITY.md": "Current round: rounds/005-brief.md\nRound status: ongoing\nMethod design: rounds/004-brief.md\n",
    ".dove/research/rounds/004-brief.md": design("host"),
    ".dove/research/rounds/005-brief.md": "Author: mentor\n对准：修复后在真实开发集上完成完整输出\n见分晓：2026-10-30（开始：2026-10-24）\n规模：完整开发集。\n\n## 预期结果\n修复后的完整方法在真实开发集上改善目标能力。\n"
  });
  const reusedState = inspectRoundState(reused.root, { fsOps: reused.fsOps, now: at("2026-10-24") });
  assert.equal(reusedState.nextAction?.round, 5, "a repair round keeps using the explicitly approved method design");
  assert.equal(reusedState.nextAction?.source, "rounds/005-brief.md");

  const noReply = project({ methodReference: null, current: design("host", "") });
  const noReplyState = inspectRoundState(noReply.root, { fsOps: noReply.fsOps, now: at("2026-10-24") });
  assert.equal(noReplyState.nextAction?.kind, "continue-round", "a missing reply is not an approval gate");
  assert.deepEqual(noReplyState.pending.map((item) => item.kind), ["method-design"], "the missing record remains visible");

  const staleReference = project({ methodReference: "rounds/003-brief.md" });
  assert.equal(inspectRoundState(staleReference.root, { fsOps: staleReference.fsOps, now: at("2026-10-24") }).nextAction?.kind, "continue-round", "no readable design leaves nothing waiting on the user");
  // Cards write the reference with a note or as a link; the round brief it names is the method.
  for (const methodReference of [
    "rounds/004-brief.md（本人2026-10-23批准，见用户答复）",
    "[第4轮方法](rounds/004-brief.md#方法设计)。2026-10-23本人已批准",
    "rounds/003-result.md 的失败之后改用 rounds/004-brief.md"
  ]) {
    const annotated = project({ methodReference });
    const state = inspectRoundState(annotated.root, { fsOps: annotated.fsOps, now: at("2026-10-24") });
    assert.equal(state.nextAction?.kind, "continue-round", methodReference);
    assert.equal(state.methodDesign?.source, "rounds/004-brief.md", methodReference);
  }

  // Time changes the historical flag, not the research task chosen for the host.
  const overdue = inspectRoundState(first.root, { fsOps: first.fsOps, now: at("2026-11-08") });
  assert.deepEqual(overdue.nextAction, firstState.nextAction);
  assert.ok(overdue.overrun);
  assert.match(renderRoundStatusSummary(overdue), /已超时/u);
  const overdueUnmeasured = project({ reply: "2026-10-23 · 当前会话：同意按此设计试一次。", result: "判定：未兑现\n实测：未测；训练还在跑。\n" });
  const recorded = inspectRoundState(overdueUnmeasured.root, { fsOps: overdueUnmeasured.fsOps, now: at("2026-11-08") });
  assert.equal(recorded.nextAction.kind, "review-result");
  assert.equal(recorded.overrun, null, "an existing result is not silently reclassified as an open round");

  // Prose taken from real records is never classified; only the label is.
  for (const actual of ["官方 training split 的到站误差 ≤2min 为 6,637/8,160（81.3358%）", "18/30个固定线路训练对完成75步学习；没有本版完整360对的分数。", "KNN 早晚高峰二选一准确率 65.22%（45/69）"]) {
    assert.equal(parseResultHeader(`判定：未兑现\n实测：${actual}\n`).actualKind, "unlabeled", actual);
  }
});

test("a stall counts misses, method decisions and rounds without a real measurement", () => {
  const brief = (n) => `对准：方法 ${n}\n见分晓：2026-10-0${n}\n`;
  const state = (results) => {
    const files = { ".dove/research/IDENTITY.md": "Current round: rounds/003-brief.md\nRound status: completed\n" };
    results.forEach((result, index) => {
      files[`.dove/research/rounds/00${index + 1}-brief.md`] = brief(index + 1);
      files[`.dove/research/rounds/00${index + 1}-result.md`] = result;
    });
    const { root, fsOps } = memory(files);
    return inspectRoundState(root, { fsOps, now: at("2026-10-10") });
  };
  const missed = "判定：未兑现\n结果证据：真实评测\n实测：F1 10.0（真实开发集，参照 12.0）。\n";
  const decision = "判定：方法取舍（放弃旧解码器）\n结果证据：真实评测\n实测：F1 10.1（真实开发集，参照 12.0）。\n";
  const unmeasured = "判定：兑现\n实测：未测；只看了训练损失。\n";
  const unmeasuredDecision = "判定：方法取舍（放弃旧解码器）\n结果证据：未测\n实测：设计核对后放弃。\n";
  const delivered = "判定：兑现\n结果证据：真实评测\n实测：F1 13.0（真实开发集，参照 12.0）。\n";

  const alternating = state([missed, decision, missed]);
  assert.deepEqual(alternating.stall.rounds, [2, 3], "a method decision in between does not reset the count");
  assert.deepEqual(alternating.stall.kinds, ["decision", "missed"]);
  const categories = [
    ["missed", missed, "判定为未兑现"],
    ["decision", decision, "判定为方法取舍"],
    ["unmeasured", unmeasured, "未测或内部检查"],
    ["unmeasured", unmeasuredDecision, "未测或内部检查"]
  ];
  for (const [firstKind, first, firstLabel] of categories) {
    for (const [lastKind, last, lastLabel] of categories) {
      const historical = state([delivered, first, last]);
      const text = `第 2 轮${firstLabel}；第 3 轮${lastLabel}`;
      assert.deepEqual(historical.stall, {
        results: ["rounds/002-result.md", "rounds/003-result.md"],
        rounds: [2, 3],
        kinds: [firstKind, lastKind],
        text
      });
      assert.ok(renderRoundSituation(historical).includes(`历史停滞信号：${text}（来源：rounds/002-result.md、rounds/003-result.md`));
      assert.equal(historical.outsideReview.due, true, "individual labels do not change the historical review signal");
    }
  }
  assert.equal(state([missed, delivered, missed]).stall, null, "a delivered round with a real measurement ends it");
});

test("historical stall stays separate from the method and mentor note snapshots", () => {
  const { root, fsOps } = memory({
    ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/004-brief.md\nMainline: x\n",
    ".dove/research/rounds/002-result.md": "判定：未兑现\n",
    ".dove/research/rounds/003-result.md": "判定：未兑现（仍低于预期）\n",
    ".dove/research/rounds/004-brief.md": "Author: mentor\n\n一句话：没写计划。\n\n## 方法设计\n### 要解决什么问题\n失败。\n### 用户答复\n\n## 预期结果\n",
    ".dove/research/MENTOR_NOTES.md": "### 待用户决定\n- 是否扩大到 494 对\n",
    ".dove/research/EVAL.md": "主指标：F1（dev）；当前最好：0.5（第 3 轮）\n"
  });
  const state = inspectRoundState(root, { fsOps, now: at("2026-10-23") });
  assert.deepEqual({ results: state.stall.results, rounds: state.stall.rounds }, { results: ["rounds/002-result.md", "rounds/003-result.md"], rounds: [2, 3] });
  assert.equal(state.overrun, null, "a brief without a due date cannot overrun");
  assert.deepEqual(state.pending.map((item) => item.kind), ["method-design", "mentor"]);
  assert.equal(state.methodDesign.userReply, null);
  assert.equal(state.methodDesign.source, "rounds/004-brief.md");
  const situation = renderRoundSituation(state, { now: at("2026-10-23") });
  assert.match(situation, /本轮：第 4 轮（rounds\/004-brief\.md，进行中）：没写计划。/u);
  assert.match(situation, /历史停滞信号：第 2 轮判定为未兑现；第 3 轮判定为未兑现/u);
  assert.match(situation, /主指标：F1（dev）；当前最好：0\.5（第 3 轮）/u);
  assert.deepEqual(situation.split("\n").filter((line) => line.startsWith("- ")), state.pending.map((item) => `- ${item.text}`), "rendered pending items contain only the recorded method and mentor entries");

  const decided = memory({
    ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\n",
    ".dove/research/rounds/002-result.md": "判定：未兑现\n",
    ".dove/research/rounds/003-result.md": "判定：方法取舍（放弃类别分支）\n",
    ".dove/research/rounds/004-brief.md": "对准：创新\n见分晓：2026-10-10（开始：2026-10-08）\n规模：全量。\n"
  });
  const later = inspectRoundState(decided.root, { fsOps: decided.fsOps, now: at("2026-10-23") });
  assert.deepEqual(later.stall?.rounds, [2, 3], "a method decision does not reset the historical count");
  assert.deepEqual(later.overrun, { due: "2026-10-10", daysPastDue: 13, plannedDays: 2 });
  assert.deepEqual(later.pending, [], "overrun facts do not add a user-decision item");
});

test("an old written agreement cannot erase later missed verdicts or invent a pending decision", () => {
  const replies = [
    ["", null],
    ["（待用户答复）", null],
    ["用户 2026-10-01：可以，按这个方法继续。", "用户 2026-10-01：可以，按这个方法继续。"],
    ["用户 2026-10-01：暂停。", "用户 2026-10-01：暂停。"],
    ["用户 2026-10-01：换个方向试试。", "用户 2026-10-01：换个方向试试。"]
  ];
  for (const [reply, userReply] of replies) {
    const { root, fsOps } = memory({
      ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\nMethod design: rounds/001-brief.md\n",
      ".dove/research/rounds/001-brief.md": `## 方法设计\n### 要解决什么问题\n失败。\n### 外部方法为什么不行\n不足。\n### 我们的改法为什么能修\n改法。\n### 用户答复\n${reply}\n`,
      ".dove/research/rounds/002-result.md": "判定：未兑现\n",
      ".dove/research/rounds/003-result.md": "判定：未兑现\n",
      ".dove/research/rounds/004-brief.md": "对准：创新\n见分晓：2026-10-10（开始：2026-10-08）\n规模：全量。\n"
    });
    const state = inspectRoundState(root, { fsOps, now: at("2026-10-23") });
    assert.deepEqual({ results: state.stall.results, rounds: state.stall.rounds }, { results: ["rounds/002-result.md", "rounds/003-result.md"], rounds: [2, 3] }, `recorded reply does not change historical verdicts: ${reply}`);
    assert.deepEqual(state.overrun, { due: "2026-10-10", daysPastDue: 13, plannedDays: 2 });
    assert.equal(state.methodDesign.userReply, userReply);
    assert.deepEqual(state.pending.map((item) => item.kind), userReply ? [] : ["method-design"]);
    assert.deepEqual(renderRoundSituation(state, { now: at("2026-10-23") }).split("\n").filter((line) => line.startsWith("- ")), state.pending.map((item) => `- ${item.text}`));
  }
});

test("the per-message situation says what Dove cannot read and how each record is handled", () => {
  const situation = (files) => {
    const { root, fsOps } = memory(files);
    return renderRoundSituation(inspectRoundState(root, { fsOps, now: at("2026-10-23") }), { now: at("2026-10-23") });
  };
  const card = (status) => `Current round: rounds/004-brief.md\n${status === null ? "" : `Round status: ${status}\n`}`;
  const brief = "对准：创新\n见分晓：2026-10-10（开始：2026-10-08）\n";

  const overdue = situation({ ".dove/research/IDENTITY.md": card("ongoing"), ".dove/research/rounds/004-brief.md": brief });
  assert.match(overdue, /^超时：本轮已过见分晓 13 天（原计划 2 天），还没有结果。$/mu);
  assert.ok(overdue.includes("rounds/004-brief.md"), "the overdue record remains the resumption source");
  assert.doesNotMatch(overdue, /一倍/u);

  const undated = situation({ ".dove/research/IDENTITY.md": card("ongoing"), ".dove/research/rounds/004-brief.md": "对准：创新\n" });
  assert.match(undated, /本轮说明未记录见分晓日期，无法据此计算超时/u);

  for (const [status, said] of [["训练中，预计 11-02 出结果", /Round status 写的是“训练中，预计 11-02 出结果”，读不出是否在进行/u], ["running", /Round status 写的是“running”/u], [null, /身份卡没写 Round status/u]]) {
    const text = situation({ ".dove/research/IDENTITY.md": card(status), ".dove/research/rounds/004-brief.md": brief });
    assert.match(text, said, String(status));
    assert.doesNotMatch(text, /^超时：/mu, "an unread status never overruns");
  }
  for (const status of ["paused；等用户定", "completed", "进行中"]) {
    assert.doesNotMatch(situation({ ".dove/research/IDENTITY.md": card(status), ".dove/research/rounds/004-brief.md": brief }), /Round status 写的是|没写 Round status/u, status);
  }

  const result = (verdict) => situation({ ".dove/research/IDENTITY.md": card("ongoing"), ".dove/research/rounds/004-brief.md": brief, ".dove/research/rounds/004-result.md": `判定：${verdict}\n` });
  assert.match(result("部分兑现（A 做成，B 没做成）"), /判定写的是“部分兑现（A 做成，B 没做成）”，未归入兑现 \/ 未兑现 \/ 方法取舍，保留原文/u);
  assert.match(result("未兑现"), /^记录判定：未兑现。$/mu);
  assert.doesNotMatch(result("未兑现，按用户约定转入论文整理。"), /。。/u, "a verdict that ends in a full stop gets no second one");
  assert.doesNotMatch(result("兑现（达到 55%）"), /判定写的是|先认原因/u);
  assert.doesNotMatch(result("未兑现"), /Round status 写的是|没写 Round status/u, "a finished round's status is not asked about");

  const pending = situation({
    ".dove/research/IDENTITY.md": `${card("ongoing")}Method design: rounds/004-brief.md\n`,
    ".dove/research/rounds/004-brief.md": `${brief}\n## 方法设计\n### 要解决什么问题\n失败。\n### 用户答复\n\n`,
    ".dove/research/MENTOR_NOTES.md": "### 待用户决定\n- 是否扩大到 494 对\n"
  });
  assert.match(pending, /^待定记录（文件快照，对照最新原话处理）：$/mu);
  assert.deepEqual(pending.split("\n").filter((line) => line.startsWith("- ")), ["- 方法设计（rounds/004-brief.md）尚未记录书面答复（当前文件快照）。", "- 导师笔记快照：是否扩大到 494 对"]);
});

test("a brief carries its own optional grounds and prediction, without inventing a missing-field task", () => {
  const evidence = "已知站序能恢复部分班次；跨夜班次仍失败，迁移条件尚未核实";
  const prediction = "F1 61.4 → 68–71；若站序能区分班次，顺序正确至少 82/100";
  const actual = "F1 65.3；顺序正确 85/100（第 5 轮，完整开发集）";
  const text = `Author: mentor\n对准：保持全部班次中各站的先后关系\n见分晓：2026-11-02（开始：2026-10-26）\n依据：${evidence}\n预测（主指标）：${prediction}\n`;
  const header = parseBriefHeader(text);
  assert.equal(header.positiveEvidence, evidence);
  assert.equal(parseBriefHeader(text.replace("依据：", "正向证据：")).positiveEvidence, evidence, "previously written evidence remains readable");
  assert.deepEqual({ prediction: header.prediction, actual: parseResultHeader(`判定：未兑现\n实测：${actual}\n`).actual }, { prediction: { text: prediction }, actual: { text: actual } });
  const state = (brief) => ({ currentRound: { number: 5, open: true, brief: { file: "rounds/005-brief.md", ...brief } }, pending: [] });
  const minimal = parseBriefHeader("Author: mentor\n对准：保持全部班次中各站的先后关系\n见分晓：2026-11-02（开始：2026-10-26）\n");
  const projected = renderRoundSituation(state(header));
  assert.ok(projected.includes("rounds/005-brief.md"));
  assert.ok(projected.includes(`依据：${evidence}\n预测：${prediction}`));
  assert.equal(projected.replace(`依据：${evidence}\n预测：${prediction}\n`, ""), renderRoundSituation(state(minimal)));
  assert.equal(renderRoundSituation(state({ ...header, success: prediction })).split(prediction).length, 2);
  const completed = { ...state(header), currentRound: { ...state(header).currentRound, open: false, result: { verdict: null } } };
  assert.doesNotMatch(renderRoundSituation(completed), /无法判断/u, "what a record does not state is left out");
  completed.currentRound.result.actual = parseResultHeader(`实测：${actual}\n`).actual;
  assert.ok(renderRoundSituation(completed).includes(completed.currentRound.result.actual.text));
});

test("human record labels remain available without a derived gap engine", () => {
  assert.deepEqual(RECORD_CHAINS.method.slice(2, 5), ["之前试过", "改在哪", "我们怎么做"]);
  const { root, fsOps } = memory({
    ".dove/research/IDENTITY.md": "Current round: rounds/004-brief.md\nRound status: ongoing\n",
    ".dove/research/rounds/004-brief.md": "对准：目标能力\n## 方法设计\n### 要解决什么问题\n问题与价值：完整任务。\n### 用户答复\n",
    ".dove/research/rounds/004-result.md": "判定：未兑现\n结果证据：真实评测\n实测：0/1\n## 导师建议落实\n先保留原始结果，按本次问题判断。\n"
  });
  const state = inspectRoundState(root, { fsOps });
  assert.equal(Object.hasOwn(state, "chainGaps"), false);
  assert.equal(Object.hasOwn(state.currentRound.brief, "experimentMissing"), false);
  assert.equal(Object.hasOwn(state.currentRound.result, "failureMissing"), false);
  assert.equal(state.currentRound.result.mentorFollowThrough, "先保留原始结果，按本次问题判断。");
  assert.equal(Object.hasOwn(summarizeProject(root, { fsOps }).progress, "chainGaps"), false);
});


test("a recorded user reply counts as answered for every author", () => {
  const brief = (author, reply) => `Author: ${author}
对准：完整任务
规模：全量
## 方法设计
### 要解决什么问题
目标
### 外部方法为什么不行
缺口
### 我们的改法为什么能修
改法
### 用户答复
${reply}
## 预期结果
提升完整效果
`;
  for (const author of ["host", "user", "mentor", "external"]) {
    for (const [reply, expected] of [
      ["", "missing"],
      ['2026-11-06 用户：“同意，按此设计实现。”', "answered"],
      ['2026-11-06 用户：“可以先解释一下吗？”', "answered"]
    ]) {
      const {root, fsOps} = memory({
        ".dove/research/IDENTITY.md": "Current round: rounds/001-brief.md\nRound status: ongoing\nMethod design: rounds/001-brief.md\n",
        ".dove/research/rounds/001-brief.md": brief(author, reply)
      });
      const state = inspectRoundState(root, {fsOps});
      assert.equal(state.methodReplyStatus, expected, `${author}: ${reply}`);
      assert.equal(Boolean(state.nextAction), true, `${author}: ${reply}`);
      assert.equal(Object.hasOwn(state, "methodApproval"), false, "no compatibility alias");
    }
  }
});

test("the latest reply section is selected before placeholder handling across state, dashboard and mentor", () => {
  const design = "## 方法设计\n### 要解决什么问题\n问题原文。\n### 已有研究与项目基础\n已有知识。\n### 我们的方法与依据\n方法原文。\n";
  const reply = "2026-11-24 本人：先解释  两处关系。\n\n> 保留这行原文。\n```md\n## 用户答复（代码中的伪标题）\n示例，不另起答复。\n```";
  const cases = [
    ["### 用户答复\n（待用户答复）\n## 实验设计\n对照：旧版。\n## 用户答复（2026-11-24）\n" + reply, reply],
    ["### 用户答复\n旧答复。\n### 用户答复\n" + reply, reply],
    ["### 用户答复\n旧答复。\n## 用户答复\n", null],
    ["### 用户答复\n旧答复。\n### 用户答复\n（待用户答复）\n", null],
    ["### 用户答复\n" + reply, reply]
  ];
  for (const [sections, expected] of cases) {
    const { root, fsOps } = memory({
      ".dove/research/IDENTITY.md": "Current round: rounds/001-brief.md\nRound status: ongoing\nMethod design: rounds/001-brief.md\n",
      ".dove/research/rounds/001-brief.md": design + sections
    });
    const parsed = parseMethodDesign(design + sections);
    const state = inspectRoundState(root, { fsOps });
    const dashboard = summarizeProject(root, { fsOps });
    const mentor = renderMentorBrief(root, { fsOps });
    assert.equal(parsed.userReply, expected);
    assert.equal(state.methodDesign.userReply, expected);
    assert.equal(dashboard.methodDesign.userReply, expected);
    assert.equal(state.methodReplyStatus, parseMethodReplyStatus(expected));
    assert.equal(state.pending.some((item) => item.kind === "method-design"), expected === null);
    assert.ok(state.nextAction, "missing and non-approving replies do not classify permission");
    if (expected) assert.ok(mentor.includes(expected.split("\n").map((line) => `> ${line}`).join("\n")), "mentor keeps the selected reply verbatim");
    else assert.ok(mentor.includes("尚未记录答复，不等于用户尚未决定"));
  }
});

test("full method projection preserves all subsections and fenced headings while excluding replies and later logs", () => {
  const beforeReply = [
    "    # significant indentation and trailing spaces  ",
    "方法正文，尚无三级标题。",
    "### 数据、计算与监督",
    "x → f_θ(x) → output",
    "#### 目标函数",
    "L = Σ_i (ŷ_i - y_i)^2",
    "````md",
    "## 用户答复（围栏内）",
    "```",
    "## 方法设计（围栏内）",
    "````",
    "### 外部构造的实际区别",
    "~~~~text",
    "## 运行日志（围栏内）",
    "~~~~",
    "EXTERNAL_END"
  ].join("\n");
  const afterReply = "### 推理流程\nINFERENCE_END  ";
  const suffix = "## 运行日志\nLOG_NOT_METHOD\n### 用户答复（最后）\nLATEST_REPLY\n## 后续工作\nNOT_A_REPLY\n";
  const text = `\`\`\`md\n## 方法设计\nFAKE_DESIGN\n\`\`\`\n## 方法设计（方案）\n\n${beforeReply}\n### 用户答复\nOBSOLETE_REPLY\n#### 答复的下级标题\nREPLY_DETAIL\n${afterReply}\n\n${suffix}`;
  const light = parseMethodDesign(text);
  const full = parseMethodDesign(text, { includeBody: true });
  assert.equal(Object.hasOwn(light, "body"), false);
  assert.deepEqual(full, { ...light, body: `${beforeReply}\n${afterReply}` });
  assert.equal(full.userReply, "LATEST_REPLY");
  for (const marker of ["FAKE_DESIGN", "OBSOLETE_REPLY", "REPLY_DETAIL", "LOG_NOT_METHOD", "LATEST_REPLY", "NOT_A_REPLY"]) assert.equal(full.body.includes(marker), false, marker);
  for (const heading of ["## 用户答复", "### 用户答复"]) {
    const parsed = parseMethodDesign(`## 方法设计\n${beforeReply}\n${heading}\nLATEST_REPLY\n## 运行日志\nNOT_METHOD`, { includeBody: true });
    assert.equal(parsed.body, beforeReply);
    assert.equal(parsed.userReply, "LATEST_REPLY");
  }
  assert.equal(parseMethodDesign("## 方法设计\n### 用户答复\nREPLY_ONLY\n", { includeBody: true }).body, null);
  assert.equal(parseMethodDesign("## 日志\nNO_METHOD\n", { includeBody: true }), null);
});

test("method body is an explicit projection of the existing read, with unchanged round windows and lightweight dashboard data", () => {
  const source = "rounds/001-brief.md";
  const body = `### 计算与输出\nBODY_BEGIN\n${"λ → output\n".repeat(8000)}BODY_END`;
  const files = {
    ".dove/research/IDENTITY.md": `Current round: rounds/002-brief.md\nRound status: ongoing\nMethod design: ${source}\n`,
    [`.dove/research/${source}`]: `## 方法设计\n${body}\n## 用户答复\nLATEST_REPLY\n`
  };
  for (let index = 2; index <= 45; index += 1) files[`.dove/research/rounds/${String(index).padStart(3, "0")}-brief.md`] = `对准：ROUND_${index}\n`;
  const fixture = memory(files);
  const reads = [];
  const fsOps = { ...fixture.fsOps, openSync(file, flags) {
    reads.push(file);
    return fixture.fsOps.openSync(file, flags);
  } };
  for (const maxRounds of [40, Infinity]) {
    reads.length = 0;
    const light = inspectRoundState(fixture.root, { fsOps, maxRounds });
    const ordinaryReads = [...reads];
    reads.length = 0;
    const full = inspectRoundState(fixture.root, { fsOps, maxRounds, includeMethodBody: true });
    assert.deepEqual(reads, ordinaryReads, "the explicit projection adds no reads");
    assert.equal(full.rounds.length, maxRounds === Infinity ? 45 : 40);
    assert.equal(full.currentRound.number, 2, "an older current round remains distinct from the method source");
    assert.equal(full.methodDesign.source, source);
    assert.equal(full.methodDesign.body, body, "the body extends beyond the normal 64 KiB record window");
    const { body: omitted, ...projection } = full.methodDesign;
    assert.deepEqual({ ...full, methodDesign: projection }, light);
    assert.equal(omitted, body);
    assert.equal(Object.hasOwn(light.methodDesign, "body"), false);
    assert.equal(renderRoundSituation(full).includes("BODY_BEGIN"), false, "per-message situation never broadcasts the body");
  }
  const dashboard = summarizeProject(fixture.root, { fsOps });
  assert.equal(Object.hasOwn(dashboard.methodDesign, "body"), false);
  assert.equal(JSON.stringify(dashboard).includes("BODY_BEGIN"), false, "full body is not added to dashboard payloads");
});

test("full method delivery uses only the selected record and respects stopped-mainline boundaries", () => {
  const oldMethod = "## 方法设计\nOLD_SELECTED_METHOD\n### 用户答复\nOLD_REPLY\n";
  for (const [fields, expected] of [
    ["Current round: rounds/002-brief.md\n", null],
    ["Current round: rounds/099-brief.md\n", null],
    ["Current round: rounds/002-brief.md\nMethod design: rounds/099-brief.md\n", null],
    ["Current round: rounds/002-brief.md\nMethod design: rounds/001-brief.md\n", "OLD_SELECTED_METHOD"],
    ["Current round: rounds/002-brief.md\nMethod design: rounds/001-brief.md\nPrevious mainline: 到第1轮，已停\n", null],
    ["Current round: missions/current.md\n", "MISSION_METHOD"],
    ["Current round: ../outside.md\n", null]
  ]) {
    const { root, fsOps } = memory({
      ".dove/research/IDENTITY.md": fields,
      ".dove/research/rounds/001-brief.md": oldMethod,
      ".dove/research/rounds/002-brief.md": "对准：CURRENT_WORK\n",
      ".dove/research/missions/current.md": "## 方法设计\nMISSION_METHOD\n",
      ".dove/outside.md": "## 方法设计\nOUTSIDE_METHOD\n"
    });
    const state = inspectRoundState(root, { fsOps, includeMethodBody: true });
    assert.equal(state.methodDesign?.body ?? null, expected, fields);
    if (expected === "OLD_SELECTED_METHOD") {
      assert.equal(state.methodDesign.source, "rounds/001-brief.md");
      assert.equal(state.currentRound.brief.file, "rounds/002-brief.md");
    }
  }
});

test("a reply beginning with placeholder-like words remains a reply", () => {
  const design = "## 方法设计\n### 要解决什么问题\n问题。\n### 用户答复\n";
  for (const reply of ["无论如何，班次和时刻必须共同更新。", "未必需要小实验，先实现核心。", "待会执行，但先保留共同更新。", "（待用户答复）\n2026-11-25 用户：先实现核心。"]) {
    assert.equal(parseMethodDesign(`${design}${reply}\n## 后续记录\n`).userReply, reply);
  }
  for (const placeholder of ["（待用户答复）", "尚未答复。", "pending", "无", "（待用户确认）", "尚未收到用户回复", "待回复", "暂无用户反馈"]) {
    assert.equal(parseMethodDesign(`${design}${placeholder}\n## 后续记录\n`).userReply, null);
  }
});

test("a user reply preserves indented code and significant edge whitespace", () => {
  const reply = "    # 训练命令\n    python train.py --dry-run  ";
  const design = `## 方法设计\n### 用户答复\n\n${reply}\n\n## 后续记录\n不是答复。`;
  assert.equal(parseMethodDesign(design).userReply, reply);
});

test("a user reply keeps nested headings but ends at a sibling section", () => {
  const design = "## 方法设计\n### 要解决什么问题\n问题。\n";
  const reply = "2026-11-24 用户：\n\n### 第一部分\n核心关系。\n### 用户答复补充\n继续保留。\n#### 更细一层\n补充条件。";
  assert.equal(parseMethodDesign(`${design}## 用户答复\n${reply}\n## 后续记录\n不是答复。`).userReply, reply);
  assert.equal(parseMethodDesign(`${design}### 用户答复\n开始。\n#### 下级标题\n核心。\n### 后续记录\n不是答复。`).userReply, "开始。\n#### 下级标题\n核心。");
  assert.equal(parseMethodDesign(`${design}## 用户答复\n${reply}\n## 用户答复\n最新答复。\n## 其他\n不是答复。`).userReply, "最新答复。");
  assert.equal(parseMethodDesign(`${design}## 用户答复\n旧答复。\n### 用户答复\n（待用户答复）\n`).userReply, null);
  assert.equal(parseMethodDesign(`${design}## 用户答复\n旧答复。\n### 用户答复（最新）\n新答复。`).userReply, "新答复。");
  for (const heading of ["用户答复记录", "用户答复补充"]) {
    assert.equal(parseMethodDesign(`${design}### ${heading}\n答复。`).userReply, "答复。");
  }
});

test("the evidence label alone decides the kind of result; the extra header fields stay readable", () => {
  for (const [header, kind] of [
    ["结果证据：真实评测\n实测：验证集 RMSE 0.42", "reported"],
    ["结果证据：未测\n实测：计划明天评测", "unmeasured"],
    ["结果证据：内部检查\n实测：训练集准确率95%", "unmeasured"],
    ["实测：预计真实开发集准确率提升10%", "unlabeled"],
    ["实测：真实开发集效果改善", "unlabeled"],
    ["实测：待补充", "unlabeled"],
    ["", "unlabeled"]
  ]) assert.equal(parseResultHeader(`判定：兑现\n${header}\n`).actualKind, kind, header);
  const result = parseResultHeader("判定：兑现\n结果证据：真实评测\n实测：任务距离：0.42\n评测：真实留出集100例，协议v2\n产物：[结果](../../../out/metrics.json)\n实测时间：2026-11-06T12:00:00Z\n");
  assert.equal(result.actualKind, "reported");
  assert.equal(result.evidence, "真实评测");
  assert.equal(result.evaluation, "真实留出集100例，协议v2");
  assert.equal(result.artifact, "[结果](../../../out/metrics.json)");
  assert.equal(result.measuredAt, "2026-11-06T12:00:00Z");
});


test("a missing evidence label remains a record fact rather than a new measurement task", () => {
  const {root, fsOps} = memory({
    ".dove/research/IDENTITY.md": "Current round: rounds/002-brief.md\nRound status: ongoing\nMethod design: rounds/002-brief.md\n",
    ".dove/research/rounds/002-brief.md": "Author: mentor\n对准：完整输出\n见分晓：2026-10-24（开始：2026-10-23）\n## 方法设计\n### 要解决什么问题\n目标\n### 外部方法为什么不行\n差距\n### 我们的改法为什么能修\n改法\n### 用户答复\n2026-10-23 · 当前会话 · 用户：‘同意，按此设计实施。’\n## 预期结果\n完整效果提高\n",
    ".dove/research/rounds/001-result.md": "判定：兑现\n实测：待补充\n",
    ".dove/research/rounds/002-result.md": "判定：兑现\n实测：待补充\n"
  });
  const state = inspectRoundState(root, {fsOps, now: at("2026-11-06")});
  assert.equal(state.nextAction.kind, "label-result");
  assert.equal(state.stall, null);
  assert.ok(renderRoundSituation(state).includes(state.currentRound.result.file));
  assert.equal(state.currentRound.result.actual.text, "待补充");
  assert.equal(state.overrun, null);
  assert.match(renderRoundStatusSummary(state), /未标结果证据/u);
});

test("current work can live outside rounds/, and only what the field opens with is the current record", () => {
  const card = "Current round: missions/estimate-arrival-times.md（用户 2026-11-09 选定方案 B；018 负结果见 [018结果](rounds/018-result.md)）\nRound status: ongoing\nPrevious mainline: 到第018轮，2026-11-09 用户叫停原论文改稿路线\n";
  assert.equal(parseDoveCurrentRound(card).brief, "missions/estimate-arrival-times.md", "a record mentioned later in the note is not the current one");
  assert.equal(parseDoveCurrentRound("Current round: [学习式站报—计划时刻表转换](rounds/004-brief.md)。2026-11-04 本人要求实施\n").brief, "rounds/004-brief.md");
  assert.equal(parseDoveCurrentRound("Current round: [rounds/007-brief.md](rounds/007-brief.md)\n").brief, "rounds/007-brief.md");
  const { root, fsOps } = memory({
    ".dove/research/IDENTITY.md": card,
    ".dove/research/missions/estimate-arrival-times.md": "# 整程到站时间预测\n对准：到站预测比 RouteTable 更准确，不能漏报站点\n见分晓：2099-01-05（开始：2099-01-01）\n",
    ".dove/research/rounds/018-brief.md": "对准：旧论文路线\n",
    ".dove/research/rounds/018-result.md": "判定：未兑现\n"
  });
  const state = inspectRoundState(root, { fsOps, now: at("2099-01-02") });
  assert.equal(state.currentRound.name, "当前任务（missions/estimate-arrival-times.md）");
  assert.equal(state.currentRound.open, true);
  const text = renderRoundSituation(state, { now: at("2099-01-02") });
  assert.match(text, /本轮：当前任务（missions\/estimate-arrival-times\.md）（进行中）/u);
  assert.match(text, /对准：到站预测比 RouteTable 更准确/u);
  assert.doesNotMatch(text, /新主线还没开第一轮/u);
  assert.equal(renderRoundStatusSummary(state).startsWith("当前任务"), true);
});

test("a card listing several stopped mainlines counts the latest boundary, not rounds mentioned in passing", () => {
  const state = (field, notes = "") => {
    const { root, fsOps } = memory({
      ".dove/research/IDENTITY.md": `Current round: rounds/031-brief.md\nRound status: ongoing\nPrevious mainline: ${field}\n`,
      ".dove/research/rounds/031-brief.md": "对准：新主线\n",
      ".dove/research/MENTOR_NOTES.md": notes
    });
    return inspectRoundState(root, { fsOps });
  };
  const through = (field) => state(field).previousMainline.through;
  const field = "A 到第 18 轮，2026-10-01 叫停；B 第 19–30 轮，2026-11-01 叫停";
  const notes = "## 2026-10-25 导师笔记\n### 待用户决定\n- 旧事项\n";
  assert.deepEqual(state(field, notes).previousMainline, { text: field, through: 30, date: "2026-11-01" });
  assert.deepEqual(state(field, notes).pending, []);
  const current = state(field, `${notes}## 2026-11-02 导师笔记\n### 待用户决定\n- 新事项\n`);
  assert.deepEqual(current.pending.map((item) => item.text), ["导师笔记快照：新事项"]);
  assert.equal(through("到第50轮，2026-11-05 叫停；在随后选择的路径中，第53轮的扩展已被用户要求停止"), 50, "a path stopped inside the new mainline is not a mainline boundary");
  assert.equal(through("旧主线见 rounds/012-result.md"), 12, "a mention is used only when no boundary is written");
});
