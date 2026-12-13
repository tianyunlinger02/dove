import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { contextSize, fitContext } from "../src/core/context-budget.mjs";
import { researchMaterialParts } from "../src/core/experience.mjs";
import { rememberMomentDelivery, sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { guidanceUpdateNotice, userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";
import { readHookState, recordSessionGuidance, seenGuidanceVersion } from "../src/core/hook-state.mjs";
import { HANDOFF_PATH } from "../src/core/handoff.mjs";
import { momentParts } from "../src/core/moment-guidance.mjs";
import { renderDoveMessageReminder, renderDoveResearchReanchor } from "../src/core/dove-research-contract.mjs";
import { adapterPathForCommand, renderDoveResearchDecisionReminder } from "../src/core/command-manifest.mjs";
import { identityCardParts } from "../src/core/identity-card.mjs";
import { subagentStartOutput } from "../src/core/subagent-start-hook.mjs";
import { collectProjectHistorySources, dailyDreamerContext, derivedCacheFile, prepareProjectHistory, writeDerivedCache } from "../src/core/project-history.mjs";
import { PACKAGE_VERSION } from "../src/core/package-metadata.mjs";

test("parts go in whole, shortened or only named, within the host's own measure", () => {
  const big = "研".repeat(4000);
  const parts = [{ text: "开头" }, { text: big, short: "研究状态的开头", pointer: "身份卡" }, { text: "x".repeat(20) }];
  const claude = fitContext(parts, "claude");
  assert.ok(claude.includes(big), "4000 characters fit Claude's 9000-character budget");
  const codex = fitContext(parts, "codex");
  assert.ok(!codex.includes(big) && codex.includes("研究状态的开头"), "12000 bytes do not fit Codex, the short form does");
  const tight = fitContext([{ text: "开头" }, { text: big, pointer: "身份卡 IDENTITY.md" }], "codex");
  assert.match(tight, /这次放不下、需要时读全文：身份卡 IDENTITY\.md。$/u);
  assert.equal(contextSize("研究", "codex"), 6);
  assert.equal(contextSize("研究", "claude"), 2);
});

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-budget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (relative, text) => {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  };
  write(".dove/research/IDENTITY.md", `Current round: rounds/014-brief.md\nRound status: ongoing\nMainline: 公交排班工具\nResearch state: ${"完整公交排班工具尚未做成。".repeat(650)}\nCore capability: 模型自动排班能力\nUser restrictions: 不要过于防御\n`);
  write(".dove/research/rounds/014-brief.md", "Author: host\n对准：模型从原始 source 生成可执行时刻表\n见分晓：2099-01-05（开始：2099-01-01）\n");
  write(".dove/research/PRACTICE.md", "- 2026-11-01 · 说人话 · 原话：“说人话” · 以后：先讲结论\n");
  return root;
}

test("goals and boundaries precede current-record context and survive a long state", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  for (const host of ["claude", "codex"]) {
    const output = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "继续推进", session_id: `s-${host}` }, { version: "test" }, { ...options, host });
    const text = output.hookSpecificOutput.additionalContext;
    assert.ok(contextSize(text, host) <= 9000, `${host}: ${contextSize(text, host)}`);
    assert.ok(text.indexOf("Core capability:") < text.indexOf("rounds/014-brief.md"), `${host}: the whole core requirement precedes current-round facts`);
    assert.ok(text.includes("Core capability: 模型自动排班能力"));
    assert.ok(text.includes("User restrictions: 不要过于防御"));
    assert.ok(text.includes(renderDoveMessageReminder()), `${host}: the shared reminder stays`);
    const decision = renderDoveResearchDecisionReminder(host);
    const daily = dailyDreamerContext(root, options);
    assert.ok(text.includes(decision), `${host}: method pointer precedes long model state`);
    assert.ok(text.includes(daily), `${host}: daily state precedes long model state`);
    assert.ok(text.indexOf("User restrictions:") < text.indexOf(decision));
    assert.ok(text.indexOf("User restrictions:") < text.indexOf(daily));
  }
  const compact = sessionStartOutput({ hook_event_name: "SessionStart", source: "compact" }, null, { ...options, host: "codex" });
  assert.ok(contextSize(compact.hookSpecificOutput.additionalContext, "codex") <= 9000);
  assert.match(compact.hookSpecificOutput.additionalContext, /本轮：第 14 轮/u);
});

test("an upgrade and a long card keep start, design and running guidance within the complete hook budget", (t) => {
  for (const kind of ["start", "design", "running"]) {
    const root = project(t);
    const home = path.join(root, "home");
    const cardPath = path.join(root, ".dove/research/IDENTITY.md");
    if (kind === "start") {
      fs.writeFileSync(cardPath, fs.readFileSync(cardPath, "utf8").replace(/^Current round:.*\n/u, ""));
      fs.rmSync(path.join(root, ".dove/research/rounds"), { recursive: true });
    } else if (kind === "design") {
      fs.writeFileSync(cardPath, fs.readFileSync(cardPath, "utf8").replace(/^Current round:/u, "Method design:"));
      fs.appendFileSync(path.join(root, ".dove/research/rounds/014-brief.md"), "\n## 方法设计\n### 要解决什么问题\n问题与价值：生成可用构件\n### 用户答复\n");
    }
    for (const host of ["claude", "codex"]) {
      const options = { project: root, home, host, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
      const session = `${host}-${kind}`;
      recordSessionGuidance(root, host === "codex" ? `codex:${session}` : session, "3.6.0", options);
      const text = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "继续推进", session_id: session }, { version: PACKAGE_VERSION }, options).hookSpecificOutput.additionalContext;
      assert.ok(contextSize(text, host) <= 9000, `${host}: ${kind}: ${contextSize(text, host)}`);
      const notice = guidanceUpdateNotice(PACKAGE_VERSION, { since: "3.6.0", host });
      const manual = host === "claude" ? ".claude/rules/dove.md" : ".dove/install/OPERATING_MANUAL.md";
      assert.ok(notice && (text.includes(notice) || text.includes(`指导变更摘要未送达；查当前操作说明 ${manual}`)), `${host}: ${kind}: maintenance notice is delivered or points to current guidance`);
      for (const part of momentParts({ kind, key: kind })) {
        assert.ok(text.includes(part.text) || text.includes(part.pointer), `${host}: ${kind}: ${part.pointer}`);
      }
      assert.ok(text.includes(renderDoveMessageReminder()), `${host}: ${kind}: the reserved tail survives`);
    }
  }
});

test("what a subagent or teammate sends back is not the user speaking", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  const notice = "Dove test · 自动通知，不是用户的新要求。";
  for (const host of ["claude", "codex"]) {
    const texts = ["<agent-message from=\"a8f1\">\nKey paths found", "<teammate-message teammate_id=\"r\">done</teammate-message>", "Another Claude session sent a message:\n<agent-message from=\"x\">hi"]
      .map((prompt) => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt, session_id: `s-${host}` }, { version: "test" }, { ...options, host }).hookSpecificOutput.additionalContext);
    // Stage references arrive once; the decision pointers and daily fact survive every notification.
    const [first, recurring, fromAnotherSession] = texts;
    for (const text of texts) {
      assert.ok(text.startsWith(notice));
      assert.ok(text.includes(renderDoveResearchDecisionReminder(host)));
      assert.ok(text.includes(dailyDreamerContext(root, options)));
      assert.ok(text.includes(".dove/research/IDENTITY.md"));
      assert.ok(text.includes(".dove/research/rounds/014-brief.md"));
      assert.doesNotMatch(text, /公交排班工具|模型从原始 source 生成可执行时刻表/u);
      assert.ok(contextSize(text, host) <= 9000, host);
    }
    for (const part of momentParts({ kind: "running" })) {
      assert.ok(first.includes(part.text) || first.includes(part.pointer), `${host}: ${part.pointer}`);
      assert.ok(!recurring.includes(part.text) && !recurring.includes(part.pointer));
    }
    assert.equal(fromAnotherSession, recurring);
  }
});

test("omission notices and reserved tails are charged at their full host size", () => {
  const pointers = Array.from({ length: 22 }, (_, index) => `字段-${index}：.dove/research/long-source-${index}.md`);
  const parts = [{ text: "HIGH_PRIORITY" }, ...pointers.map((pointer) => ({ text: "研".repeat(9000), pointer }))];
  const tail = "尾部来源。".repeat(70);
  for (const host of ["claude", "codex"]) {
    const text = fitContext(parts, host, { reserve: contextSize(tail, host) });
    assert.ok(contextSize(text + tail, host) <= 9000);
    assert.ok(text.includes("HIGH_PRIORITY"));
    for (const pointer of pointers) assert.ok(text.includes(pointer));
  }
  for (const budget of [0, 1, 12, 150]) {
    assert.ok(contextSize(fitContext(parts, "codex", { budget }), "codex") <= budget);
  }
});

test("compact fields do not reserve longer omission notices at the expense of earlier evidence", () => {
  const parts = [
    { text: "完整目标" },
    { text: "当前实测" },
    { text: "状态", pointer: "状态字段若未送达应按身份卡的对应字段回读" }
  ];
  const whole = parts.map((part) => part.text).join("\n\n");
  for (const host of ["claude", "codex"]) assert.equal(fitContext(parts, host, { budget: contextSize(whole, host) }), whole);
});

test("an overflow of phase pointers cannot discard priority evidence or consume an omitted stage index", (t) => {
  const root = project(t);
  const stage = { kind: "running", key: "running:14" };
  const moment = momentParts(stage);
  const notice = "已核实的结果：当前对照未兑现";
  const overflow = Array.from({ length: 80 }, (_, i) => ({ text: "大段结果".repeat(50), pointer: `rounds/014-phase-${i}-result.md` }));
  const delivered = fitContext([{ text: notice }, ...moment, ...overflow], "codex", { budget: 250 });
  assert.ok(delivered.includes(notice));
  assert.match(delivered, /未送达/u);
  rememberMomentDelivery(root, "budget-stage", stage, moment, delivered, {});
  assert.equal(readHookState(root).sessions["moment:budget-stage"], undefined);
  const pointer = fitContext([{ text: notice }, ...moment], "codex", { budget: contextSize(`${notice}\n\n这次放不下、需要时读全文：${moment[0].pointer}。`, "codex") });
  assert.ok(pointer.includes(moment[0].pointer));
  rememberMomentDelivery(root, "budget-stage", stage, moment, pointer, {});
  assert.equal(readHookState(root).sessions["moment:budget-stage"].key, stage.key);
});

test("an experience at the exact host budget is whole, one unit below becomes a cache pointer", (t) => {
  const root = project(t);
  const options = { now: Date.parse("2026-11-29T10:00:00Z"), env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") } };
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(root, {
    synthesis: "EXPLANATION", history: null,
    experiences: [{ insight: "BOUNDARY_INSIGHT", conditions: `CONDITION_BEGIN ${"有界条件𠮷".repeat(200)} CONDITION_END`, sources: [inventory.sources[0].id] }]
  }, inventory, options);
  writeDerivedCache(root, "project-history", saved, options);
  const [part] = researchMaterialParts(root, options);
  for (const host of ["claude", "codex"]) {
    const size = contextSize(part.text, host);
    assert.equal(fitContext([part], host, { budget: size }), part.text, host);
    const omitted = fitContext([part], host, { budget: size - 1 });
    assert.ok(contextSize(omitted, host) <= size - 1);
    assert.ok(omitted.includes(part.pointer));
    assert.equal(omitted.includes("BOUNDARY_INSIGHT"), false);
    assert.equal(omitted.includes("CONDITION_BEGIN"), false);
  }
});

test("many omitted experiences share one real cache entry without displacing goals or current facts", (t) => {
  const root = project(t);
  const options = { project: root, now: Date.parse("2026-11-29T10:00:00Z"), env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") } };
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const experiences = Array.from({ length: 40 }, (_, index) => ({
    insight: `OMITTED_INSIGHT_${index}`, conditions: `CONDITIONS_${index} ${"条件".repeat(5000)}`, sources: [inventory.sources[0].id]
  }));
  experiences.push({ insight: "LATER_SHORT_INSIGHT", conditions: "LATER_SHORT_CONDITIONS", sources: [inventory.sources[1].id] });
  const saved = prepareProjectHistory(root, { synthesis: `SYNTHESIS_BEGIN ${"解释".repeat(6000)} SYNTHESIS_END`, history: null, experiences }, inventory, options);
  writeDerivedCache(root, "project-history", saved, options);
  const cache = derivedCacheFile(root, "project-history", options.env);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache, "utf8")).experiences, saved.experiences);
  const materials = researchMaterialParts(root, options);
  const pointer = materials[0].pointer;
  assert.ok(pointer.includes(`${cache} 的 experiences`));
  assert.equal(new Set(materials.slice(0, -1).map((part) => part.pointer)).size, 1);
  for (const host of ["claude", "codex"]) {
    const scoped = { ...options, host };
    const deliveries = [
      ...["startup", "clear", "compact", "resume"].map((source) => sessionStartOutput({ hook_event_name: "SessionStart", source }, null, scoped)),
      subagentStartOutput({ hook_event_name: "SubagentStart", agent_type: "dove" }, scoped)
    ];
    for (const output of deliveries) {
      const text = output.hookSpecificOutput.additionalContext;
      assert.ok(contextSize(text, host) <= 9000, `${host}: ${contextSize(text, host)}`);
      assert.ok(text.includes("Mainline: 公交排班工具"));
      assert.ok(text.includes("Core capability: 模型自动排班能力"));
      assert.ok(text.includes("User restrictions: 不要过于防御"));
      assert.ok(text.includes("第 14 轮"));
      assert.equal(text.split(pointer).length, 2, "one shared pointer, not forty omission descriptions");
      assert.equal(text.includes("OMITTED_INSIGHT_"), false, "an insight cannot detach from its oversized conditions");
      assert.equal(text.includes("CONDITIONS_"), false);
      assert.ok(text.includes(materials.at(-2).text), "a later small complete item still fits");
      assert.ok(text.includes(materials.at(-1).pointer));
      assert.equal(text.includes("SYNTHESIS_BEGIN"), false);
    }
  }
});

test("all restored readers and subagents receive complete critical fields or their exact nondelivery pointers", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") }, now: Date.parse("2026-11-24T10:00:00Z") };
  const critical = [
    `Mainline: ${"完整任务".repeat(60)}\n  GOAL_LAST_LINE`,
    `Core capability: ${"核心模型关系".repeat(55)}\n  CAPABILITY_LAST_LINE`,
    "Deployment inputs/outputs: 原始输入 → 完整输出\n  IO_LAST_LINE",
    "Completion: 真实留出条件\n  COMPLETION_LAST_LINE",
    `User restrictions: ${"用户明确边界".repeat(45)}\n  RESTRICTIONS_LAST_LINE`
  ];
  const state = `Research state: ${"历史过程。".repeat(4000)} STATE_END`;
  const card = ["Current round: rounds/014-brief.md", "Round status: ongoing", state, ...critical, "Recent corrections: RETIRED_IDENTITY_CORRECTION"].join("\n");
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), card);
  const at = new Date(options.now).toISOString();
  const synthesis = `SYNTHESIS_BEGIN ${"模型解释。".repeat(7000)} SYNTHESIS_END`;
  writeDerivedCache(root, "project-history", { schema: 2, at, checkedAt: at, synthesis, answer: null, covered: [] }, options);
  fs.writeFileSync(path.join(root, ".dove/research/CHECK_NOTES.md"), "- 2026-11-23 · RETIRED_CHECK_BROADCAST\n");
  for (const host of ["claude", "codex"]) {
    const scoped = { ...options, host };
    const parts = identityCardParts(root, { cardText: card });
    const deliveries = [
      ...["startup", "clear", "compact", "resume"].map((source) => ({
        label: source,
        reminder: renderDoveResearchReanchor(),
        text: sessionStartOutput({ hook_event_name: "SessionStart", source, session_id: `${host}-${source}`, transcript_path: "/fixture/session.jsonl" }, null, scoped).hookSpecificOutput.additionalContext
      })),
      { label: "prompt", reminder: renderDoveMessageReminder(), text: userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "bounded fixture request", session_id: `${host}-prompt`, transcript_path: "/fixture/session.jsonl" }, { version: "test" }, scoped).hookSpecificOutput.additionalContext },
      ...["dove", "dove-mentor", "dove-check", "dove-dreamer"].map((agent_type) => ({ label: agent_type, text: subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, scoped).hookSpecificOutput.additionalContext }))
    ];
    for (const { label, reminder, text } of deliveries) {
      assert.ok(contextSize(text, host) <= 9000, `${host}/${label}: ${contextSize(text, host)}`);
      if (reminder) {
        assert.ok(text.includes(reminder), `${host}/${label}: actual shared default`);
        assert.ok(text.includes("/fixture/session.jsonl"), `${host}/${label}: normal source pointer survives lower-priority material`);
        assert.ok(text.includes(renderDoveResearchDecisionReminder(host)) || text.includes(adapterPathForCommand(host, "dove.research")), `${host}/${label}: method or its exact nondelivery pointer`);
        assert.ok(text.includes(dailyDreamerContext(root, scoped)) || text.includes("操作说明“分工／每日 Dreamer”与本项目核心保存回执"), `${host}/${label}: completion or its explicit nondelivery pointer`);
        for (const part of momentParts({ kind: "running" })) {
          assert.ok(text.includes(part.text) || text.includes(part.pointer), `${host}/${label}: ${part.pointer}`);
        }
      } else {
        assert.equal(text.includes(dailyDreamerContext(root, scoped)), false, `${host}/${label}: no main-session daily duty in shared role snapshots`);
        assert.equal(text.includes(renderDoveResearchDecisionReminder(host)), false, `${host}/${label}: no main-session decision reminder in role snapshots`);
      }
      for (const field of critical) {
        const part = parts.find((item) => item.text === field);
        assert.ok(text.includes(field) || text.includes(part.pointer), `${host}/${label}: ${field.split(":")[0]}`);
        if (!text.includes(field)) assert.equal(text.includes(field.split("\n")[0]), false, "no clipped requirement posing as a complete field");
      }
      assert.equal(text.includes("RETIRED_IDENTITY_CORRECTION"), false);
      assert.equal(text.includes("RETIRED_CHECK_BROADCAST"), false);
      assert.equal(text.includes("SYNTHESIS_BEGIN"), false, "long model interpretation yields instead of being clipped");
      assert.equal(text.includes("�"), false);
    }
  }
});

test("a budget-omitted upgrade notice is not marked delivered and is retried after room is available", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, host: "codex", env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  const sessionId = "codex:deferred-notice";
  const payload = { hook_event_name: "UserPromptSubmit", prompt: "fixture", session_id: "deferred-notice" };
  const cardPath = path.join(root, ".dove/research/IDENTITY.md");
  const goal = `Mainline: ${"x".repeat(5850)}\n`;
  fs.writeFileSync(cardPath, goal);
  const version = "3.6.40";
  const since = "3.6.34";
  recordSessionGuidance(root, sessionId, since, options);
  const update = guidanceUpdateNotice(version, { host: "codex", since });
  // The generic recent summary fits; it must not be used to stand in for the
  // larger since-summary when the session's actual previous version is known.
  const recent = guidanceUpdateNotice(version, { host: "codex" });
  const unseen = userPromptSubmitOutput({ ...payload, session_id: "unseen" }, { version }, options).hookSpecificOutput.additionalContext;
  assert.ok(recent && unseen.includes(recent));
  const first = userPromptSubmitOutput(payload, { version }, options).hookSpecificOutput.additionalContext;
  assert.ok(contextSize(first, "codex") <= 9000);
  assert.ok(first.includes(goal.trim()));
  assert.doesNotMatch(first, /Dove 指导已更新到|常驻/u);
  assert.match(first, /指导变更摘要未送达；查当前操作说明 \.dove\/install\/OPERATING_MANUAL\.md 的“分工”“七个时刻”，研究标准 \.dove\/install\/RESEARCH_QUALITY\.md 的“科研结点与推进”“构思和重拟方法”/u);
  assert.equal(seenGuidanceVersion(root, sessionId, options), since, "an omission pointer is not a delivered notice");
  fs.writeFileSync(cardPath, "Mainline: smaller fixture goal\n");
  const second = userPromptSubmitOutput(payload, { version }, options).hookSpecificOutput.additionalContext;
  assert.ok(contextSize(second, "codex") <= 9000);
  assert.ok(update && second.includes(update));
  assert.equal(seenGuidanceVersion(root, sessionId, options), version);
  assert.doesNotMatch(userPromptSubmitOutput(payload, { version }, options).hookSpecificOutput.additionalContext, /指导已更新到/u);
});

test("one hook reuses one complete identity read across state, stage, experience and framework projections", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  fs.writeFileSync(path.join(root, ".dove/research/FRAMEWORK.md"), "# Framework\n\n## 我们的定位\nPOSITIONING\n");
  const cardPath = path.join(root, ".dove/research/IDENTITY.md");
  const original = fs.readFileSync(cardPath, "utf8");
  let reads = 0;
  const fsOps = Object.create(fs);
  for (const method of ["openSync", "readFileSync"]) fsOps[method] = (file, ...args) => {
    if (file === cardPath) reads += 1;
    return fs[method](file, ...args);
  };
  const options = { project: root, home, fsOps, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  const calls = [
    ...["startup", "clear", "compact", "resume"].map((source) => () => sessionStartOutput({ hook_event_name: "SessionStart", source, session_id: source }, null, options)),
    () => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "fixture request", session_id: "prompt" }, { version: "test" }, options),
    () => subagentStartOutput({ hook_event_name: "SubagentStart", agent_type: "dove" }, options)
  ];
  for (const call of calls) {
    reads = 0;
    assert.ok(call().hookSpecificOutput.additionalContext.includes("Core capability: 模型自动排班能力"));
    assert.equal(reads, 1);
  }
  assert.equal(fs.readFileSync(cardPath, "utf8"), original);
});

test("a symlink identity cannot expose an unlisted file through a reused state card", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const cardPath = path.join(root, ".dove/research/IDENTITY.md");
  const privateFile = path.join(root, ".dove/research/unlisted-report.md");
  const marker = "SYNTHETIC_PRIVATE_REPORT_MUST_NOT_APPEAR";
  fs.writeFileSync(privateFile, `Mainline: ${marker}\nCore capability: ${marker}\n`);
  fs.renameSync(cardPath, `${cardPath}.fixture-original`);
  fs.symlinkSync("unlisted-report.md", cardPath);
  let contentReads = 0;
  const fsOps = Object.create(fs);
  for (const method of ["readFileSync", "openSync"]) fsOps[method] = (file, ...args) => {
    if (file === cardPath || file === privateFile) contentReads += 1;
    return fs[method](file, ...args);
  };
  const options = { project: root, home, fsOps, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  const outputs = [
    ...["startup", "clear", "compact", "resume"].map((source) => sessionStartOutput({ hook_event_name: "SessionStart", source }, null, options)),
    userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "fixture" }, { version: "test" }, options),
    ...["dove", "dove-mentor", "dove-check", "dove-dreamer"].map((agent_type) => subagentStartOutput({ hook_event_name: "SubagentStart", agent_type }, options))
  ];
  for (const output of outputs) {
    const text = output.hookSpecificOutput.additionalContext;
    assert.equal(text.includes(marker), false);
    assert.ok(text.includes(".dove/research/IDENTITY.md"));
    assert.ok(contextSize(text, "claude") <= 9000);
  }
  assert.equal(contentReads, 0, "the regular-file/no-symlink boundary applies before record content is read");
});

test("an oversized transcript pointer is included in final fitting, not appended outside the budget", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  for (const host of ["claude", "codex"]) {
    const options = { project: root, host, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
    const transcript_path = `/${"来源".repeat(8000)}.jsonl`;
    const prompt = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "fixture", transcript_path }, { version: "test" }, options).hookSpecificOutput.additionalContext;
    const start = sessionStartOutput({ hook_event_name: "SessionStart", source: "clear", transcript_path }, null, options).hookSpecificOutput.additionalContext;
    for (const text of [prompt, start]) {
      assert.ok(contextSize(text, host) <= 9000);
      assert.ok(text.includes("payload.transcript_path"));
    }
  }
});

test("the living paper argument precedes historical practice corrections at SessionStart and compaction", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, home, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") }, now: Date.parse("2026-12-09T06:00:00Z") };
  const bigPractice = Array.from({ length: 12 }, (_, i) => `- 2026-11-${String(i + 10).padStart(2, "0")} · 历史纠正${i} · 原话：“${"长段历史纠正原文".repeat(40)}” · 错在哪：旧做法 · 以后：直接给结论`).join("\n");
  fs.writeFileSync(path.join(root, ".dove/research/PRACTICE.md"), `${bigPractice}\n`);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(root, { synthesis: "LIVING_PAPER_ARGUMENT_BODY：已有知识推出核心框架与预期。", history: null, experiences: [] }, inventory, options);
  writeDerivedCache(root, "project-history", saved, options);
  for (const source of ["startup", "compact"]) {
    const text = sessionStartOutput({ hook_event_name: "SessionStart", source, session_id: `arg-${source}` }, null, options).hookSpecificOutput.additionalContext;
    assert.ok(text.includes("LIVING_PAPER_ARGUMENT_BODY"), `${source}: paper argument arrives whole`);
    assert.ok(text.indexOf("LIVING_PAPER_ARGUMENT_BODY") < text.indexOf("本项目做法更正"), `${source}: paper argument precedes practice notes`);
  }
});

test("pointer-only material stays distinct from delivered text; only missing records retry", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, home, host: "codex", guidanceVersion: "test", env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  const at = "2026-12-09T01:00:00.000Z";
  const goal = `Mainline: ORIGINAL_GOAL ${"x".repeat(4700)}`;
  const reply = `REPLY_BEGIN ${"y".repeat(4800)} REPLY_END`;
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `${goal}\nTarget tier: ORIGINAL_TIER\nCurrent round: rounds/014-brief.md\nRound status: ongoing\n`);
  fs.writeFileSync(path.join(root, ".dove/research/rounds/014-brief.md"), `对准：TARGET\n## 方法设计\nMETHOD_BODY ${"z".repeat(4500)}\n### 用户答复\n${reply}\n`);
  writeDerivedCache(root, "project-history", { schema: 2, at, checkedAt: at, synthesis: `SYNTHESIS_BODY ${"a".repeat(6000)}` }, options);
  for (const source of ["startup", "compact", "prompt"]) {
    const session_id = `deferred-${source}`;
    const prompt = () => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", session_id, prompt: "继续" }, { version: "test" }, options).hookSpecificOutput.additionalContext;
    const first = source === "prompt" ? prompt() : sessionStartOutput({ source, session_id }, null, options).hookSpecificOutput.additionalContext;
    assert.ok(first.includes(goal) && first.includes("ORIGINAL_TIER"), source);
    assert.ok(first.includes("最后一个用户答复节") && first.includes("的 synthesis"), source);
    assert.doesNotMatch(first, /REPLY_BEGIN|SYNTHESIS_BODY|METHOD_BODY/u);
    const receipt = () => readHookState(root).sessions[`codex:${session_id}`].snapshot;
    assert.equal(receipt().synthesis, "pointer");
    assert.ok(receipt().deferred.length > 0);
    const second = prompt();
    assert.ok(second.includes(reply), source);
    assert.doesNotMatch(second, /ORIGINAL_GOAL|SYNTHESIS_BODY|METHOD_BODY|已载入/u);
    assert.equal(receipt().synthesis, "pointer", "the pointer was not a body receipt");
    const third = prompt();
    assert.doesNotMatch(third, /REPLY_BEGIN|ORIGINAL_GOAL|已载入/u);
    for (const text of [first, second, third]) assert.ok(contextSize(text, "codex") <= 9000);
  }
});

test("the update notice says what changed, and its newest entry is this release", async () => {
  const { GUIDANCE_CHANGES } = await import("../src/core/guidance-changes.mjs");
  assert.equal(GUIDANCE_CHANGES[0].version, PACKAGE_VERSION, "add an entry to guidance-changes.mjs with each release");
  const notice = guidanceUpdateNotice("3.5.69");
  assert.match(notice, /近期变更：\n- /u);
  assert.match(notice, /变更摘要，不是全部历史，也不是并列规则；较新修订取代旧说法/u);
  assert.match(notice, /\.claude\/rules\/dove\.md 的“分工”“七个时刻”/u);
  assert.match(guidanceUpdateNotice("3.5.69", { since: "3.5.67" }), /3\.5\.67 之后的近期变更：\n- [\s\S]*Round status 写 paused/u, "a session hears the available recent changes since it last heard");
  assert.doesNotMatch(guidanceUpdateNotice("3.5.69", { since: "3.5.67" }), /“之前试过”/u, "nothing it already heard");
  assert.equal(guidanceUpdateNotice("3.5.69", { since: "3.5.69" }), "", "a session that has seen everything gets no notice");
});

test("handoff lines yield to the original goal within the Codex byte budget and arrive with the next message", (t) => {
  const root = project(t);
  const home = path.join(root, "home");
  const options = { project: root, host: "codex", guidanceVersion: "test", env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") } };
  // Keep the same space for handoff, regardless of the size of each host reminder.
  const goalFor = (reminder) => `Mainline: GOAL_BEGIN ${"x".repeat(6650 - contextSize(reminder, "codex"))} GOAL_END`;
  const goals = { start: goalFor(renderDoveResearchReanchor()), full: goalFor(renderDoveMessageReminder()) };
  const setup = (goal) => fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), `${goal}\nCurrent round: rounds/014-brief.md\nRound status: ongoing\n`);
  const startup = (session_id) => sessionStartOutput({ hook_event_name: "SessionStart", source: "startup", session_id }, null, options).hookSpecificOutput.additionalContext;
  const prompt = (session_id) => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "继续", session_id }, { version: "test" }, options).hookSpecificOutput.additionalContext;
  const receive = (session) => {
    setup(goals.full);
    const full = prompt(`${session}-full`);
    setup(goals.start);
    return { start: startup(session), full };
  };
  const without = receive("without");
  assert.ok(without.start.includes(goals.start) && without.full.includes(goals.full));
  const entries = Array.from({ length: 6 }, (_, index) => `- 2026-12-10 09:0${index} · Claude（主会话） · HANDOFF_BUDGET_${index}_ ${"换了核心做法，在跑长训练。".repeat(30)} · 下一步：接着做`);
  fs.writeFileSync(path.join(root, HANDOFF_PATH), `${entries.join("\n")}\n`);
  const shown = (text) => [...text.matchAll(/HANDOFF_BUDGET_(\d)_/gu)].map((match) => Number(match[1]));
  const named = `交接记录这次放不下，动手前先读 ${HANDOFF_PATH} 最近 2 行。`;
  const delivered = receive("budget");
  for (const [kind, text] of Object.entries(delivered)) {
    assert.ok(contextSize(text, "codex") <= 9000, kind);
    assert.ok(text.includes(goals[kind]), `${kind}: the original goal takes priority`);
    assert.deepEqual(shown(text), [], kind);
    assert.ok(text.includes(named), `${kind}: the handoff falls back to naming where to read it`);
    assert.ok(without[kind].startsWith(text.slice(0, text.indexOf(`\n\n${named}`))), `${kind}: everything before it is what the session gets without the log`);
  }
  for (const session of ["codex:budget", "codex:budget-full"]) {
    assert.equal(readHookState(root, options).sessions[`handoff:${session}`], undefined, "naming the log does not count as showing its lines");
  }
  const next = prompt("budget");
  assert.ok(contextSize(next, "codex") <= 9000);
  assert.match(next, /记录未变/u);
  assert.deepEqual(shown(next), [4, 5], "the lines arrive with the next message that has room");
  assert.deepEqual(shown(prompt("budget")), []);
});
