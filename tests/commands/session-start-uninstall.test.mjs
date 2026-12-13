import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initializeProjectIntegration } from "../../src/core/project-installation.mjs";
import { HOOK_STATE_PATH, readHookState } from "../../src/core/hook-state.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../../src/core/package-metadata.mjs";
import { collectProjectHistorySources, dailyDreamerContext, prepareProjectHistory, readDailyDreamer, writeDerivedCache } from "../../src/core/project-history.mjs";
import { ACTIVITY_INDEX_PATH, USER_ORIGINALS_PATH, USER_ORIGINALS_INDEX_PATH } from "../../src/core/user-originals.mjs";
import { parseSessionStartPayload, sessionStartOutput, userOriginalSourceContext } from "../../src/core/session-start-hook.mjs";
import { inspectRoundState, methodMaterialParts } from "../../src/core/round-state.mjs";
import { DOVE_AUTHOR_PREFERENCES_MAIN_AGENT_BOOTSTRAP } from "../../src/core/dove-author-preferences.mjs";
import { renderDoveResearchReanchor } from "../../src/core/dove-research-contract.mjs";
import { renderDoveResearchDecisionReminder } from "../../src/core/command-manifest.mjs";
import { identityCardParts } from "../../src/core/identity-card.mjs";
import { contextSize } from "../../src/core/context-budget.mjs";
import { HANDOFF_PATH } from "../../src/core/handoff.mjs";
import { HOST_MIGRATION_PENDING_PATH, renderHostMigrationPending } from "../../src/core/host-migration.mjs";
import { renderUninstallInventory } from "../../src/cli/terminal-output.mjs";

// The hooks consult the user-level hostMigration switch; keep it virtual and absent.
const env = { HOME: "/virtual-home", XDG_CONFIG_HOME: "/virtual-config" };
const enoent = () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); };
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRATCH = path.resolve(process.env.TMPDIR || path.join(ROOT, ".claude/tmp"));
const BINARIES = ["bin/dove.mjs", "bin/dove-package.mjs"];
const OWN_LINE = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} · 本人 · /u;
const INCOMPLETE = /未(?:扫描|整理|完成)|不完整|incomplete|pending|partial/iu;
const userRecord = (timestamp, content, extra = {}) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content }, ...extra });
const ownLine = (timestamp, text) => `- ${timestamp.slice(0, 16).replace("T", " ")} · 本人 · ${text}`;
const ownLines = (text) => text.split("\n").filter((line) => OWN_LINE.test(line));
const context = (output) => output.hookSpecificOutput.additionalContext;

function fixture(t, hosts = ["claude"]) {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const root = fs.mkdtempSync(path.join(SCRATCH, "dove-session-originals-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "synthetic project");
  const home = path.join(root, "home");
  const fixtureEnv = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(root, "config"), npm_config_prefix: path.join(root, "prefix") };
  fs.mkdirSync(project);
  initializeProjectIntegration(project, { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, hosts, env: fixtureEnv });
  // These tests inspect cache consumption, not the detached model producer.
  const at = new Date().toISOString();
  writeDerivedCache(project, "project-history", { schema: 2, promptVersion: 4, checkedAt: at, at, synthesis: null, answer: null, covered: [], complete: true }, { env: fixtureEnv });
  const session = path.join(home, ".claude/projects", project.replace(/[^A-Za-z0-9]/gu, "-"), "session.jsonl");
  fs.mkdirSync(path.dirname(session), { recursive: true });
  fs.writeFileSync(session, "");
  const pointer = path.join(root, "host-source-pointer.jsonl");
  fs.writeFileSync(pointer, `${userRecord("2026-10-16T15:00:00Z", "POINTER_NOT_AN_OWN_QUOTE")}\n`);
  const card = "Current round: rounds/003-brief.md\nRound status: ongoing\nMainline: Synthetic user goal\n";
  for (const [relative, content] of [
    [".dove/research/IDENTITY.md", card],
    [".dove/research/EVAL.md", "SYNTHETIC_RESEARCH_NOT_TO_READ\n"],
    [".dove/research/watch/config.json", '{"enabled":false}\n'],
    [".dove/reviews/synthetic/review.json", '{"private":"SYNTHETIC_REVIEW_NOT_TO_READ"}\n'],
    [".dove/runs/synthetic/run.jsonl", '{"private":"SYNTHETIC_RUN_NOT_TO_READ"}\n'],
    [".dove/install/unrelated.txt", "Preserve unrelated installation files.\n"]
  ]) {
    const target = path.join(project, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return { root, project, home, session, pointer, card, env: fixtureEnv, cachePaths: [USER_ORIGINALS_PATH, USER_ORIGINALS_INDEX_PATH, ACTIVITY_INDEX_PATH].map((relative) => path.join(project, relative)) };
}

function snapshot(root, cachePaths = []) {
  const entries = [];
  const visit = (target) => {
    if (cachePaths.includes(target)) return;
    const stat = fs.lstatSync(target, { bigint: true });
    entries.push({
      path: path.relative(root, target), mode: stat.mode,
      // Atomic cache replacement changes its existing parent directory's mtime.
      // Keep that directory in the inventory; ignore no other paths or mtimes.
      mtime: cachePaths.some((file) => path.dirname(file) === target) ? null : stat.mtimeNs,
      bytes: stat.isFile() ? fs.readFileSync(target) : null,
      link: stat.isSymbolicLink() ? fs.readlinkSync(target) : null
    });
    if (stat.isDirectory()) for (const child of fs.readdirSync(target).sort()) visit(path.join(target, child));
  };
  visit(root);
  return entries;
}

function payloadFor(store, source) {
  return { hook_event_name: "SessionStart", source, cwd: store.project, transcript_path: store.pointer };
}

function reanchor(output, payload = {}) {
  const text = context(output);
  const reminder = renderDoveResearchReanchor();
  assert.ok(text.includes(reminder));
  const suffix = text.slice(text.indexOf(reminder) + reminder.length);
  const pointer = userOriginalSourceContext(payload);
  assert.ok(suffix.endsWith(pointer));
  return (pointer ? suffix.slice(0, -pointer.length) : suffix).trim();
}

function invokeCli(binary, store, source, preload = "") {
  const args = preload ? ["--import", `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const result = spawnSync(process.execPath, [...args, path.join(ROOT, binary), "hook", "session-start", "--project", store.project], {
    cwd: store.project, input: JSON.stringify(payloadFor(store, source)), encoding: "utf8", timeout: 15_000, env: store.env
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
  assert.equal(result.stderr, "");
  const output = JSON.parse(result.stdout);
  assert.equal(output.hookSpecificOutput?.hookEventName, "SessionStart");
  return output;
}

function seedOriginals(store) {
  const entries = [0, 1].map((number) => ({ timestamp: `2026-10-16T10:0${number}:00Z`, text: `EARLIER_OWN_${number}_NOT_IN_LAST_FOUR` }));
  for (const [number, length] of [399, 400, 401, 850].entries()) {
    const timestamp = `2026-10-16T11:0${number}:00Z`;
    const marker = `UNICODE_OWN_${length}_`;
    entries.push({ timestamp, text: marker + "\u{20000}".repeat(length - Array.from(ownLine(timestamp, marker)).length) });
  }
  const noise = [
    userRecord("2026-10-16T12:00:00Z", "主会话 Claude，RELAY_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:00:30Z", "Claude 代用户转达：RELAY_FORMAT_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:00:45Z", "用户 2026-10-16 决定：RELAY_DECISION_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:01:00Z", "META_NOT_AN_OWN_QUOTE", { isMeta: true, cwd: store.project }),
    userRecord("2026-10-16T12:02:00Z", "COMPACT_SUMMARY_NOT_AN_OWN_QUOTE", { isCompactSummary: true, cwd: store.project }),
    userRecord("2026-10-16T12:03:00Z", "SIDECHAIN_NOT_AN_OWN_QUOTE", { isSidechain: true, cwd: store.project }),
    userRecord("2026-10-16T12:04:00Z", "<task-notification>TASK_NOT_AN_OWN_QUOTE</task-notification>", { cwd: store.project }),
    userRecord("2026-10-16T12:04:10Z", "【用户指出资源浪费，需要改】BRACKET_RELAY_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:04:20Z", "用户 2026-10-16 诊断结论与新指令：DATED_RELAY_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:04:30Z", "用户授权 013 重试：AUTHORIZATION_RELAY_NOT_AN_OWN_QUOTE", { cwd: store.project }),
    userRecord("2026-10-16T12:05:00Z", [{ type: "tool_result", tool_use_id: "synthetic", content: "TOOL_NOT_AN_OWN_QUOTE" }], { cwd: store.project }),
    JSON.stringify({ type: "assistant", timestamp: "2026-10-16T12:06:00Z", message: { role: "assistant", content: "ASSISTANT_NOT_AN_OWN_QUOTE" } }),
    userRecord(undefined, "UNDATED_NOT_AN_OWN_QUOTE", { cwd: store.project })
  ];
  fs.writeFileSync(store.session, [...entries.map(({ timestamp, text }) => userRecord(timestamp, [{ type: "text", text }], { cwd: store.project })), ...noise, ""].join("\n"));
  const unrelated = path.join(store.home, ".claude/projects/unrelated-project/session.jsonl");
  const task = path.join(path.dirname(store.session), "session/subagents/agent-task.jsonl");
  for (const file of [unrelated, task]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${userRecord("2026-10-16T13:00:00Z", "OUTSIDE_SESSION_NOT_AN_OWN_QUOTE")}\n`);
  }
  return entries;
}

function assertQuotes(output, entries) {
  const text = context(output);
  const quotes = ownLines(text);
  const expected = entries.slice(-4);
  assert.equal(quotes.length, expected.length, "only the last four dated own entries are injected");
  for (const [index, entry] of expected.entries()) {
    const full = ownLine(entry.timestamp, entry.text);
    const characters = Array.from(quotes[index]);
    assert.ok(characters.length <= 400, "each whole dated quote has at most 400 Unicode characters");
    assert.equal(quotes[index].isWellFormed(), true, "a supplementary Unicode character must not be split");
    if (Array.from(full).length <= 400) assert.equal(quotes[index], full, "quotes at the boundary are retained intact");
    else {
      assert.equal(characters.length, 400);
      assert.deepEqual(characters.slice(0, 399), Array.from(full).slice(0, 399));
    }
  }
  assert.doesNotMatch(text, /NOT_AN_OWN_QUOTE|NOT_IN_LAST_FOUR|SYNTHETIC_(?:RESEARCH|REVIEW|RUN)_NOT_TO_READ/u);
}

function privateTranscriptGuard(store, { failRefresh = false } = {}) {
  return `
    import fs from "node:fs";
    import path from "node:path";
    import { fileURLToPath } from "node:url";
    import { syncBuiltinESMExports } from "node:module";
    const project = ${JSON.stringify(store.project)};
    const session = ${JSON.stringify(store.session)};
    const pointer = ${JSON.stringify(store.pointer)};
    const failRefresh = ${JSON.stringify(failRefresh)};
    const check = (target) => {
      if (typeof target === "number") return;
      const file = path.resolve(target instanceof URL ? fileURLToPath(target) : String(target));
      const relative = path.relative(project, file).split(path.sep).join("/");
      if ((file.endsWith(".jsonl") && file !== session) || file === pointer
        || (relative.startsWith(".dove/research/") && !/^\\.dove\\/research\\/(?:IDENTITY\\.md|EVAL\\.md|MENTOR_NOTES\\.md|rounds\\/\\d+[-_](?:brief|result)\\.md)$/u.test(relative))
        || relative.startsWith(".dove/reviews/") || relative.startsWith(".dove/runs/")) {
        process.stderr.write("Unexpected SessionStart read: " + file + "\\n");
        throw new Error("Unexpected SessionStart read");
      }
      if (failRefresh && file === session) throw new Error("synthetic refresh failure");
    };
    for (const name of ["readFileSync", "openSync", "createReadStream"]) {
      const original = fs[name];
      fs[name] = function(target, ...args) { check(target); return original.call(this, target, ...args); };
    }
    syncBuiltinESMExports();
  `;
}

test("SessionStart startup and clear anchor the canonical bootstrap to the validated project root", () => {
  const project = path.resolve("synthetic project");
  const reference = path.join(project, ".dove/install/AUTHOR_PREFERENCES.md");
  for (const source of ["startup", "clear"]) {
    for (const status of ["current", "needs-update"]) {
      const output = sessionStartOutput({ source, cwd: path.join(project, "nested") }, { status }, { project, env });
      assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
      const context = output.hookSpecificOutput.additionalContext;
      assert.ok(context.includes(`\`${reference}\``));
      assert.ok(context.replace(reference, ".dove/install/AUTHOR_PREFERENCES.md").includes(DOVE_AUTHOR_PREFERENCES_MAIN_AGENT_BOOTSTRAP));
      assert.ok(context.includes(renderDoveResearchReanchor()));
      assert.ok(contextSize(context, "claude") <= 9000);
      assert.match(context, /默认协作偏好.*用户.*优先/u);
      assert.doesNotMatch(context, /offsets|EOF|beginning to end|_FULL\.md|RESEARCH_QUALITY/u);
      assert.equal(Boolean(output.systemMessage), status !== "current");
    }
    for (const project of [undefined, "relative-project"]) {
      assert.throws(() => sessionStartOutput({ source }, null, { project }), /absolute project root/u);
    }
  }
});

test("all main-context session boundaries deliver the current daily fact and host method path", (t) => {
  const store = fixture(t, ["claude", "codex", "pi", "dsh"]);
  const options = { project: store.project, env: store.env, home: store.home, now: new Date(2026, 10, 29, 12).getTime() };
  const sources = ["startup", "clear", "compact", "resume"];
  const deliver = () => {
    for (const host of ["claude", "codex", "pi", "dsh"]) {
      for (const source of sources) {
        const scoped = { ...options, host };
        const payload = { ...payloadFor(store, source), session_id: `daily-${host}` };
        const text = context(sessionStartOutput(payload, { status: "current" }, scoped));
        assert.ok(text.includes(renderDoveResearchDecisionReminder(host)), `${host}/${source}: exact method pointer`);
        assert.ok(text.includes(dailyDreamerContext(store.project, scoped)), `${host}/${source}: current daily state`);
        assert.ok(contextSize(text, host) <= 9000, `${host}/${source}`);
      }
    }
  };
  const cardBefore = fs.readFileSync(path.join(store.project, ".dove/research/IDENTITY.md"));
  deliver();
  assert.equal(readDailyDreamer(store.project, options).due, true, "start/resume/compact do not create completion");
  for (const source of sources) {
    const text = context(sessionStartOutput({ ...payloadFor(store, source), permission_mode: "plan" }, null, options));
    assert.ok(text.includes(dailyDreamerContext(store.project, { ...options, permissionMode: "plan" })));
    assert.equal(readDailyDreamer(store.project, options).due, true);
  }
  const inventory = collectProjectHistorySources(store.project, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(store.project, { synthesis: "Synthetic native core for session delivery.", history: null, experiences: [] }, inventory, options);
  writeDerivedCache(store.project, "project-history", saved, options);
  deliver();
  assert.equal(readDailyDreamer(store.project, options).due, false);
  options.now = new Date(2026, 10, 30, 0, 1).getTime();
  deliver();
  assert.equal(readDailyDreamer(store.project, options).due, true, "same session sees the next local day without a stage change");
  assert.deepEqual(fs.readFileSync(path.join(store.project, ".dove/research/IDENTITY.md")), cardBefore);
});

test("session boundaries deliver the same complete method or exact pointer without changing project records", (t) => {
  const store = fixture(t, ["claude", "codex", "pi", "dsh"]);
  const options = { project: store.project, env: store.env, home: store.home };
  const source = "rounds/002-brief.md";
  const file = path.join(store.project, ".dove/research", source);
  const card = `${store.card}Core capability: COMPLETE_CORE\nUser restrictions: USER_BOUNDARY\nMethod design: ${source}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(store.project, ".dove/research/IDENTITY.md"), card);
  fs.writeFileSync(path.join(store.project, ".dove/research/rounds/003-brief.md"), "对准：LOCAL_WORK\n");
  const result = path.join(store.project, ".dove/research/rounds/003-result.md");
  const measured = "判定：未兑现\n结果证据：真实评测\n实测：RECENT_ACTUAL 26/30";
  fs.writeFileSync(result, `${measured} ${"x".repeat(1600)}\n`);
  fs.writeFileSync(path.join(store.project, ".dove/research/EVAL.md"), "主指标：真实开发集成功率；当前最好：26/30（第 3 轮）\n");
  fs.writeFileSync(path.join(store.project, ".dove/research/PRACTICE.md"), "- 2026-10-18 · 只看真实结果 · 原话：RECENT_CORRECTION · 以后：检查完整输出\n");
  fs.writeFileSync(store.session, `${userRecord("2026-10-18T10:00:00Z", "LATEST_OWN：只看完整任务。", { cwd: store.project })}\n`);
  const method = [
    "METHOD_BEGIN",
    "### 自定的数据流",
    "x → h_θ(x) → decoder(h)",
    "#### 监督与损失",
    "L = Σ_i (ŷ_i - y_i)^2",
    "````md",
    "## 用户答复（示例）",
    "```",
    "## 运行日志（示例）",
    "````",
    "### 对照的训练和推理",
    "EXTERNAL_CONSTRUCTION",
    "METHOD_END"
  ].join("\n");
  const competing = `COMPETING_METHOD_BEGIN\n${"x".repeat(6600)}\nCOMPETING_METHOD_END`;
  for (const body of [method, `UNICODE_METHOD_BEGIN\n${"研".repeat(3300)}\nUNICODE_METHOD_END`, competing]) {
    fs.writeFileSync(file, `## 方法设计\n${body}\n### 用户答复\nOBSOLETE_REPLY\n## 运行日志\nLOG_NOT_METHOD\n## 用户答复（最新）\nLATEST_REPLY\n`);
    const parts = methodMaterialParts(inspectRoundState(store.project, { includeMethodBody: true }).methodDesign);
    const before = snapshot(store.project, store.cachePaths);
    for (const host of ["claude", "codex", "pi", "dsh"]) {
      for (const boundary of ["startup", "clear", "compact", "resume"]) {
        const payload = payloadFor(store, boundary);
        const text = context(sessionStartOutput(payload, null, { ...options, host }));
        const whole = body === method || (body.startsWith("UNICODE") && host !== "codex");
        assert.ok(contextSize(text, host) <= 9000, `${host}/${boundary}`);
        if (whole) {
          assert.equal(text.split(parts[0].text).length, 2, `${host}/${boundary}: shared whole body arrives once`);
          assert.ok(text.indexOf("COMPLETE_CORE") < text.indexOf(parts[0].text));
          assert.ok(text.indexOf("USER_BOUNDARY") < text.indexOf(parts[0].text));
          assert.ok(text.indexOf("LOCAL_WORK") < text.indexOf(parts[0].text));
          assert.ok(text.indexOf(parts[1].text) < text.indexOf(parts[0].text));
        } else {
          assert.ok(text.includes(parts[0].pointer), `${host}/${boundary}: exact method section pointer`);
          assert.equal(text.includes(body.split("\n")[0]), false);
          assert.equal(text.includes(body.split("\n").at(-1)), false);
        }
        if (body === competing) assert.ok(contextSize(parts[0].text, host) < 9000, `${host}: the competing design itself fits`);
        assert.ok(text.includes(parts[1].text), `${host}/${boundary}: latest reply stays independent`);
        assert.ok(text.includes("实测：RECENT_ACTUAL 26/30"), `${host}/${boundary}: retain real new evidence`);
        assert.ok(text.includes("RECENT_CORRECTION"), `${host}/${boundary}: retain the correction`);
        const navigation = `完整做法与依据：.dove/research/${source} 的“## 方法设计”；实证：.dove/research/EVAL.md 所指的实际结果`;
        assert.ok(text.includes(navigation), `${host}/${boundary}: decision sources come from the selected method and evaluation`);
        assert.ok(text.indexOf(parts[1].text) < text.indexOf(navigation));
        assert.ok(text.indexOf(navigation) < text.indexOf("实测：RECENT_ACTUAL 26/30"));
        if (boundary === "compact" || boundary === "resume") {
          assert.match(text, /· 本人 · LATEST_OWN：只看完整任务。/u);
          assert.ok(text.indexOf("LATEST_OWN") < text.indexOf(parts[1].text));
        }
        assert.ok(text.includes(userOriginalSourceContext(payload, { host })), "the user source survives final fitting");
        assert.ok(text.includes(renderDoveResearchDecisionReminder(host)), "the Research entry survives final fitting");
        assert.equal(text.includes("OBSOLETE_REPLY"), false);
        assert.equal(text.includes("LOG_NOT_METHOD"), false);
        assert.deepEqual(snapshot(store.project, store.cachePaths), before, "material delivery writes no project records");
      }
    }
  }
  fs.writeFileSync(result, `${measured} ${"测".repeat(10000)} NOT_SENT_FROM_ACTUAL\n`);
  for (const host of ["claude", "codex"]) {
    const text = context(sessionStartOutput(payloadFor(store, "compact"), null, { ...options, host }));
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.match(text, /实测：RECENT_ACTUAL 26\/30 .*…\n[\s\S]*记录全文：\.dove\/research\/rounds\/003-brief\.md、\.dove\/research\/rounds\/003-result\.md、\.dove\/research\/EVAL\.md/u);
    assert.doesNotMatch(text, /NOT_SENT_FROM_ACTUAL/u);
  }
});

test("compaction anchors an open phase in the goal, recent measured evidence and handoff before the previous synthesis", (t) => {
  const { project, home, env } = fixture(t);
  const options = { project, home, env, now: new Date(2026, 11, 11, 11).getTime() };
  const research = path.join(project, ".dove/research");
  fs.mkdirSync(path.join(research, "rounds"), { recursive: true });
  fs.writeFileSync(path.join(research, "IDENTITY.md"), "Mainline: COMPLETE_GOAL\nTarget tier: TIER_GOAL\nCurrent round: rounds/004-stage4b-brief.md\nRound status: ongoing\n");
  fs.writeFileSync(path.join(research, "rounds/004-stage4b-brief.md"), "对准：B_OPEN\n## 方法设计\nFULL_RATIONALE\n");
  fs.writeFileSync(path.join(research, "rounds/004-result.md"), "判定：兑现\n结果证据：内部检查\n实测：PLAIN_CHECK\n");
  const inventory = collectProjectHistorySources(project, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(project, { synthesis: "PAST_SYNTHESIS", history: null, experiences: [] }, inventory, options);
  writeDerivedCache(project, "project-history", saved, options);
  const restore = (host, source) => context(sessionStartOutput({ source, session_id: `restore-${host}` }, null, { ...options, host }));
  for (const host of ["claude", "codex"]) restore(host, "startup");
  fs.writeFileSync(path.join(research, "rounds/004-stage4a-result.md"), "判定：未兑现\n结果证据：真实评测\n实测：A_FAILED\n实测时间：2026-12-11 10:00\n产物：A_ONLY.csv\n");
  fs.writeFileSync(path.join(project, HANDOFF_PATH), "- 2026-12-11 10:05 · 协作者 · RECENT_HANDOFF\n");
  for (const host of ["claude", "codex"]) {
    const text = restore(host, "compact");
    assert.ok(contextSize(text, host) <= 9000, host);
    assert.match(text, /004-stage4b-brief\.md，进行中/u);
    assert.match(text, /004-stage4a-result\.md[^\n]*未兑现[^\n]*真实评测[^\n]*A_FAILED[^\n]*10:00[^\n]*A_ONLY\.csv/u);
    assert.match(text, /004-result\.md[^\n]*内部检查[^\n]*PLAIN_CHECK/u);
    assert.ok(text.includes(saved.completedAt), "a later result does not erase the saved time");
    assert.ok(text.includes("待更新"));
    for (const marker of ["TIER_GOAL", "B_OPEN", "FULL_RATIONALE", "A_FAILED", "RECENT_HANDOFF"]) {
      assert.ok(text.includes(marker) && text.indexOf(marker) < text.indexOf("PAST_SYNTHESIS"), `${host}: ${marker}`);
    }
    assert.doesNotMatch(restore(host, "resume"), /RECENT_HANDOFF/u, "a delivered handoff is not replayed by the same session");
  }
});

test("session method delivery yields to original goals and never reuses an unselected older design", (t) => {
  const store = fixture(t);
  const options = { project: store.project, env: store.env, home: store.home };
  const source = "rounds/002-brief.md";
  const file = path.join(store.project, ".dove/research", source);
  const card = path.join(store.project, ".dove/research/IDENTITY.md");
  const goal = `Mainline: GOAL_BEGIN ${"x".repeat(6000)} GOAL_END`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `## 方法设计\nUNSELECTED_METHOD_BEGIN ${"x".repeat(4200)} UNSELECTED_METHOD_END\n`);
  fs.writeFileSync(card, `${goal}\nCurrent round: rounds/003-brief.md\nMethod design: ${source}\n`);
  const part = methodMaterialParts(inspectRoundState(store.project, { includeMethodBody: true }).methodDesign)[0];
  for (const host of ["claude", "codex"]) {
    for (const boundary of ["startup", "clear", "compact", "resume"]) {
      const text = context(sessionStartOutput(payloadFor(store, boundary), null, { ...options, host }));
      assert.ok(contextSize(text, host) <= 9000);
      assert.ok(text.includes(goal), `${host}/${boundary}: original goal takes priority`);
      assert.ok(text.includes(part.pointer));
      assert.equal(text.includes("UNSELECTED_METHOD_BEGIN"), false);
    }
  }
  for (const methodField of ["", "Method design: rounds/099-brief.md\n", `Method design: ${source}\nPrevious mainline: 到第2轮，已停\n`]) {
    fs.writeFileSync(card, `${store.card}${methodField}`);
    for (const boundary of ["startup", "clear", "compact", "resume"]) {
      const text = context(sessionStartOutput(payloadFor(store, boundary), null, options));
      assert.equal(text.includes("UNSELECTED_METHOD_BEGIN"), false);
      assert.equal(text.includes(part.pointer), false, "no historical method fallback");
    }
  }
});

test("SessionStart compact and resume refresh isolated user originals with source and packaged CLI parity", (t) => {
  const store = fixture(t);
  const protectedBefore = snapshot(store.project, store.cachePaths);
  const originalRead = fs.readFileSync;
  const fsReads = [];
  const fsOps = Object.create(fs);
  fsOps.readFileSync = (target, ...args) => {
    fsReads.push(path.resolve(String(target)));
    if (path.resolve(String(target)) === store.pointer) assert.fail("SessionStart must not read the transcript_path source pointer");
    return originalRead.call(fs, target, ...args);
  };
  const sourceInvoke = (source) => sessionStartOutput(payloadFor(store, source), { status: "current" }, {
    project: store.project, home: store.home, env: store.env, fsOps
  });

  for (const source of ["startup", "clear"]) {
    const output = sourceInvoke(source);
    assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
    assert.deepEqual(ownLines(context(output)), []);
    assert.deepEqual(snapshot(store.project, store.cachePaths), protectedBefore, "startup and clear do not refresh the derived cache");
  }
  assert.deepEqual(store.cachePaths.filter((target) => fs.existsSync(target)), [], "startup and clear do not create original-user caches");

  const entries = seedOriginals(store);
  const sourceOutput = sourceInvoke("compact");
  assertQuotes(sourceOutput, entries);
  // Relays are left out by how they begin, so the excerpts do not claim to be free of them.
  assert.match(context(sourceOutput), /用户最近原话摘录（带时间；[^）]*）：\n- /u);
  assert.doesNotMatch(context(sourceOutput), /不含转述/u);
  assert.ok(fsReads.includes(path.resolve(store.cachePaths[0])), "the derived summary is read through the supplied fsOps");
  for (const part of identityCardParts(store.project, { cardText: store.card }).filter((item) => item.pointer)) {
    assert.ok(context(sourceOutput).includes(part.text) || context(sourceOutput).includes(part.pointer));
  }
  assert.deepEqual(snapshot(store.project, store.cachePaths), protectedBefore, "compact changes no research, card, or configuration files");

  for (const binary of BINARIES) {
    for (const file of store.cachePaths) fs.rmSync(file);
    const before = snapshot(store.root, store.cachePaths);
    const output = invokeCli(binary, store, "compact", privateTranscriptGuard(store));
    assert.deepEqual(output, sourceOutput, `${binary} refreshes absent caches and matches the source hook output`);
    assertQuotes(output, entries);
    assert.deepEqual(snapshot(store.root, store.cachePaths), before);
  }

  for (const source of ["compact", "resume"]) {
    const priorCaches = store.cachePaths.map((file) => fs.readFileSync(file));
    const priorIndex = JSON.parse(priorCaches[1]).files[store.session];
    assert.equal(priorIndex.offset, fs.statSync(store.session).size);
    const appended = { timestamp: `2026-10-16T14:0${source === "compact" ? 0 : 1}:00Z`, text: `${source === "compact" ? "Claude Code 的钩子请继续修正。" : "我授权继续这次修复。"}APPENDED_OWN_${source}_NEW_REQUEST` };
    fs.appendFileSync(store.session, `${userRecord(appended.timestamp, appended.text, { cwd: store.project })}\n`);
    entries.push(appended);
    const expected = sourceInvoke(source);
    const nextIndex = JSON.parse(fs.readFileSync(store.cachePaths[1], "utf8")).files[store.session];
    assert.equal(nextIndex.offset, fs.statSync(store.session).size);
    assert.deepEqual(nextIndex.entries.slice(0, priorIndex.entries.length), priorIndex.entries);
    assert.equal(nextIndex.entries.length, priorIndex.entries.length + 1, "refresh adds just the appended own entry");
    assertQuotes(expected, entries);
    for (const binary of BINARIES) {
      store.cachePaths.forEach((file, index) => fs.writeFileSync(file, priorCaches[index]));
      const before = snapshot(store.root, store.cachePaths);
      const output = invokeCli(binary, store, source, privateTranscriptGuard(store));
      assert.deepEqual(output, expected, `${binary} incrementally refreshes ${source} from the previous offset`);
      assertQuotes(output, entries);
      assert.deepEqual(JSON.parse(fs.readFileSync(store.cachePaths[1], "utf8")).files[store.session], nextIndex);
      assert.deepEqual(snapshot(store.root, store.cachePaths), before);
    }
    assert.deepEqual(snapshot(store.project, store.cachePaths), protectedBefore, `${source} changes no project-owned research or configuration`);
  }

  fs.appendFileSync(store.session, `${userRecord("2026-10-16T15:02:00Z", "FAILURE_TRIGGER_NOT_EMITTED", { cwd: store.project })}\n`);
  const stale = "# stale cache\n- 2026-10-16 15:00 · 本人 · STALE_QUOTE_MUST_NOT_BE_EMITTED\n";
  fs.writeFileSync(store.cachePaths[0], stale);
  const failingFsOps = Object.create(fs);
  failingFsOps.openSync = () => { throw new Error("synthetic session read failure"); };
  const failed = sessionStartOutput(payloadFor(store, "resume"), { status: "current" }, {
    project: store.project, home: store.home, env: store.env, fsOps: failingFsOps
  });
  const failedContext = reanchor(failed, payloadFor(store, "resume"));
  assert.ok(failedContext.length > 0, "refresh failure still provides the compact/resume explanation");
  assert.doesNotMatch(failedContext, /STALE_QUOTE_MUST_NOT_BE_EMITTED/u);
  assert.deepEqual(ownLines(failedContext), [], "cached stale quotes are not emitted after refresh failure");
});

test("SessionStart marks an unfinished original-user scan as incomplete without reading the source pointer", (t) => {
  const store = fixture(t);
  const records = [0, 1, 2].map((index) => `${userRecord(`2026-10-16T16:0${index}:00Z`, `PENDING_OWN_ENTRY_${index}`, { cwd: store.project })}\n`);
  fs.writeFileSync(store.session, records.join(""));
  const fsOps = Object.create(fs);
  const sessionFds = new Set();
  let now = 10_000;
  let reads = 0;
  t.mock.method(Date, "now", () => now);
  fsOps.openSync = (file, ...args) => {
    const fd = fs.openSync(file, ...args);
    if (file === store.session) sessionFds.add(fd);
    return fd;
  };
  fsOps.closeSync = (fd) => {
    sessionFds.delete(fd);
    return fs.closeSync(fd);
  };
  fsOps.readSync = (fd, buffer, offset, length, position) => {
    if (!sessionFds.has(fd)) return fs.readSync(fd, buffer, offset, length, position);
    const count = fs.readSync(fd, buffer, offset, Math.min(length, Buffer.byteLength(records[reads] ?? "")), position);
    now += reads++ === 0 ? 1499 : 1;
    return count;
  };
  const before = snapshot(store.root, store.cachePaths);
  const output = sessionStartOutput(payloadFor(store, "compact"), { status: "current" }, {
    project: store.project, home: store.home, env: store.env, fsOps, budgetMs: 99_999
  });
  const delivered = reanchor(output, payloadFor(store, "compact"));
  assert.equal(reads, 2, "the hook enforces its 1500 ms scan budget instead of the supplied general budget");
  assert.equal(ownLines(delivered).length, 2);
  assert.match(delivered, INCOMPLETE, "unfinished scan coverage is explicitly marked incomplete");
  assert.deepEqual(snapshot(store.root, store.cachePaths), before);
});

test("user-original source helper returns only a source hint without reading or copying history", (t) => {
  const read = t.mock.method(fs, "readFileSync", () => assert.fail("source hint must not read any file"));
  for (const transcript_path of [undefined, null, "", 42, {}]) {
    assert.equal(userOriginalSourceContext({ transcript_path }), "");
  }
  const transcript_path = '/unread/用户 "source"\n.jsonl';
  const payload = { transcript_path, prompt: "CURRENT_USER_BODY_NOT_TO_COPY", transcript: "PARENT_HISTORY_NOT_TO_COPY" };
  const before = { ...payload };
  const hint = userOriginalSourceContext(payload);
  assert.ok(hint.includes(JSON.stringify(transcript_path)));
  assert.match(hint, /用户原话来源.*请导师时附上/u);
  assert.match(hint, /请导师时附上/u);
  assert.doesNotMatch(hint, /CURRENT_USER_BODY_NOT_TO_COPY|PARENT_HISTORY_NOT_TO_COPY|\d{4}-\d{2}-\d{2}/u);
  assert.deepEqual(payload, before);
  assert.equal(read.mock.callCount(), 0);
});

test("SessionStart startup and clear append the original-user pointer without reading its source", (t) => {
  const read = t.mock.method(fs, "readFileSync", (target) => {
    assert.notEqual(target, "/never-read-transcript", "the payload source pointer is not an instruction to read that file");
    return enoent();
  });
  const project = "/virtual-session-project";
  for (const source of ["startup", "clear"]) {
    const payload = { source, transcript_path: "/never-read-transcript" };
    const base = sessionStartOutput({ source }, { status: "current" }, { project, env });
    const output = sessionStartOutput(payload, { status: "current" }, { project, env });
    assert.ok(context(output).startsWith(context(base)));
    assert.ok(context(output).endsWith(userOriginalSourceContext(payload)));
    assert.ok(contextSize(context(output), "claude") <= 9000);
    assert.equal(output.systemMessage, undefined);
  }
  assert.ok(read.mock.calls.every(({ arguments: [target] }) => target !== "/never-read-transcript"));
});

test("Codex SessionStart uses native event fields, records only main-context bootstraps and leaves forks untouched", (t) => {
  const store = fixture(t, ["claude", "codex"]);
  const native = (source) => ({
    cwd: store.project, session_id: "same-host-session", transcript_path: store.pointer,
    hook_event_name: "SessionStart", model: "gpt-5-codex", source
  });
  for (const source of ["startup", "clear"]) {
    const payload = parseSessionStartPayload(JSON.stringify(native(source)));
    const output = sessionStartOutput(payload, { status: "current" }, {
      project: store.project, host: "codex", guidanceVersion: PACKAGE_VERSION, env: store.env
    });
    assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
    assert.ok(context(output).includes(path.join(store.project, ".dove/install/AUTHOR_PREFERENCES.md")));
    assert.ok(context(output).includes(userOriginalSourceContext(payload, { host: "codex" })));
    assert.equal(readHookState(store.project).sessions["codex:same-host-session"].version, PACKAGE_VERSION);
    assert.equal(readHookState(store.project).sessions["same-host-session"], undefined);
  }
  const before = fs.readFileSync(path.join(store.project, HOOK_STATE_PATH));
  const fsOps = new Proxy({}, { get: (_, operation) => () => assert.fail(`fork must not perform ${String(operation)}`) });
  assert.equal(sessionStartOutput(native("fork"), { status: "needs-update" }, {
    project: store.project, host: "codex", guidanceVersion: "different", fsOps
  }), null);
  assert.deepEqual(fs.readFileSync(path.join(store.project, HOOK_STATE_PATH)), before);
});

test("Codex restored readers use project-scoped original sources, preserve records and leave forks untouched", (t) => {
  const store = fixture(t, ["claude", "codex"]);
  seedOriginals(store);
  fs.writeFileSync(path.join(store.project, ".dove/research/PRACTICE.md"), "- 2026-11-03 · 说人话 · 原话：“合成更正” · 以后：CODEX_SAVED_PRACTICE\n");
  fs.writeFileSync(path.join(store.project, ".dove/research/MENTOR_NOTES.md"), "## 长期意图（2026-11-03）\n### 核心需求\nCODEX_SAVED_NEED\n\n## 2026-11-03\n可迁移：CODEX_SAVED_LESSON\n");
  const at = new Date().toISOString();
  writeDerivedCache(store.project, "project-history", { schema: 2, promptVersion: 4, checkedAt: at, at, synthesis: "CODEX_SAVED_SYNTHESIS", answer: null, complete: true }, { env: store.env });
  const nested = path.join(store.project, "work/subdirectory");
  fs.mkdirSync(nested, { recursive: true });
  const preload = `
    import fs from "node:fs";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    const session = ${JSON.stringify(store.session)};
    const pointer = ${JSON.stringify(store.pointer)};
    for (const name of ["readFileSync", "openSync", "createReadStream", "readdirSync", "statSync", "lstatSync"]) {
      const original = fs[name];
      fs[name] = function(target, ...args) {
        if (typeof target !== "number") {
          const file = path.resolve(String(target));
          if (file === pointer || (file.endsWith(".jsonl") && file !== session)) {
            process.stderr.write("Unexpected out-of-project session read: " + file + "\\n");
            throw new Error("Only the fixture project's matched session may be read");
          }
        }
        return original.call(this, target, ...args);
      };
    }
    syncBuiltinESMExports();
  `;
  // Original-source refresh may update its own derived caches, never the research records.
  const cachePaths = [path.join(store.project, HOOK_STATE_PATH), ...store.cachePaths];
  const before = snapshot(store.root, cachePaths);
  for (const cwd of [store.project, nested]) {
    for (const source of ["compact", "resume", "fork"]) {
      const payload = { cwd, session_id: "native-context", transcript_path: store.pointer, hook_event_name: "SessionStart", model: "gpt-5-codex", source };
      const result = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, path.join(ROOT, "bin/dove.mjs"), "hook", "session-start", "--host", "codex"], {
        cwd: store.root, env: store.env, input: JSON.stringify(payload), encoding: "utf8", timeout: 15_000
      });
      assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
      assert.equal(result.stderr, "");
      if (source === "fork") assert.equal(result.stdout, "");
      else {
        const output = JSON.parse(result.stdout);
        assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
        const text = context(output);
        assert.ok(contextSize(text, "codex") <= 9000);
        assert.ok(text.includes(renderDoveResearchReanchor()));
        for (const part of identityCardParts(store.project, { cardText: store.card }).filter((item) => item.pointer)) assert.ok(text.includes(part.text) || text.includes(part.pointer));
        for (const [value, pointer] of [["CODEX_SAVED_PRACTICE", ".dove/research/PRACTICE.md"], ["CODEX_SAVED_NEED", ".dove/research/MENTOR_NOTES.md"], ["CODEX_SAVED_SYNTHESIS", "project-history"], [store.pointer, "payload.transcript_path"]]) assert.ok(text.includes(value) || text.includes(pointer), value);
        assert.equal(text.includes("CODEX_SAVED_LESSON"), false, "old marked lines do not bypass Dreamer consolidation");
        assert.ok(ownLines(text).length > 0 || text.includes(USER_ORIGINALS_PATH));
        assert.ok(!text.includes("NOT_AN_OWN_QUOTE"));
      }
      assert.deepEqual(snapshot(store.root, cachePaths), before, `${source} must not change research or source records`);
    }
  }
});

test("SessionStart CLIs bring a fresh context the latest handoff lines and a compacted one only the newer lines", (t) => {
  const store = fixture(t);
  const file = path.join(store.project, HANDOFF_PATH);
  const lines = (...numbers) => numbers.map((number) => `- 2026-12-10 10:${String(number).padStart(2, "0")} · GPT（另一窗口） · HANDOFF_${String(number).padStart(2, "0")}_ 换了主线 · 依据：用户 12-10 原话 · 还在跑：无 · 下一步：核实原件\n`).join("");
  const shown = (text) => [...text.matchAll(/HANDOFF_(\d\d)_/gu)].map((match) => Number(match[1]));
  for (const binary of BINARIES) {
    const session_id = `handoff-${path.basename(binary, ".mjs")}`;
    const run = (source) => {
      const result = spawnSync(process.execPath, [path.join(ROOT, binary), "hook", "session-start", "--project", store.project], {
        cwd: store.project, input: JSON.stringify({ ...payloadFor(store, source), session_id }), encoding: "utf8", timeout: 15_000, env: store.env
      });
      assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
      assert.equal(result.stderr, "");
      return context(JSON.parse(result.stdout));
    };
    fs.writeFileSync(file, lines(1, 2, 3, 4, 5, 6));
    const started = run("startup");
    assert.deepEqual(shown(started), [5, 6], binary);
    assert.match(started, /交接记录（\.dove\/research\/HANDOFF\.md，最近 2 行，更早的 4 行见原文件；由各会话追加，不是用户原话）：/u, binary);
    fs.appendFileSync(file, lines(7, 8));
    const compacted = run("compact");
    assert.deepEqual(shown(compacted), [7, 8], binary);
    assert.match(compacted, /交接记录（\.dove\/research\/HANDOFF\.md，自上次以来新增 2 行；由各会话追加，不是用户原话）：/u, binary);
    assert.deepEqual(shown(run("resume")), [], binary);
    fs.appendFileSync(file, lines(9, 10, 11));
    const later = run("compact");
    assert.deepEqual(shown(later), [10, 11], `${binary}: of three new lines the newest two arrive`);
    assert.match(later, /交接记录（\.dove\/research\/HANDOFF\.md，自上次以来新增 3 行，这里是最近 2 行，另 1 行见原文件；/u, binary);
    assert.deepEqual(shown(run("clear")), [10, 11], binary);
    assert.equal(readHookState(store.project).sessions[`handoff:${session_id}`].seen, 11, binary);
  }
});

test("SessionStart CLIs remove a migration notice whose items are all done", (t) => {
  const store = fixture(t);
  const config = path.join(store.env.XDG_CONFIG_HOME, "dove/settings.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ hostMigration: true }));
  fs.writeFileSync(path.join(store.project, HANDOFF_PATH), "- 2026-12-10 18:00 · GPT（另一窗口） · 主线在跑第 3 轮 · 依据：rounds/003-brief.md · 下一步：等评测\n");
  const pending = path.join(store.project, HOST_MIGRATION_PENDING_PATH);
  for (const binary of BINARIES) {
    fs.writeFileSync(pending, renderHostMigrationPending());
    const delivered = context(invokeCli(binary, store, "startup"));
    assert.equal(fs.existsSync(pending), false, binary);
    assert.doesNotMatch(delivered, /宿主迁移待办|Dove 已核对/u, binary);
  }
});

test("uninstall inventory separates deleted files from retained shared configuration edits", () => {
  const preview = {
    action: "uninstall",
    target: path.resolve("synthetic project"),
    removedPaths: [".dove/install/manifest.json"],
    writtenPaths: [".claude/settings.json", ".mcp.json", "shared.json"]
  };
  const output = renderUninstallInventory(preview);
  const deletion = output.slice(output.indexOf("将删除"), output.indexOf("将修改共享配置"));
  assert.match(deletion, /- \.dove\/install\/manifest\.json/u);
  assert.doesNotMatch(deletion, /settings\.json|\.mcp\.json/u);
  assert.match(output, /将修改共享配置（文件保留，仅移除 Dove 片段）\n- \.claude\/settings\.json\n- \.mcp\.json\n- shared\?\.json/u);
  assert.match(output, /取消不会修改任何文件/u);
  assert.match(renderUninstallInventory({ ...preview, writtenPaths: [] }), /将修改共享配置[^\n]*\n- 无/u);
});
