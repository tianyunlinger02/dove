import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { experienceParts, researchMaterialParts } from "../src/core/experience.mjs";
import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import { projectContext } from "../src/core/project-context.mjs";
import { collectProjectHistorySources, derivedCacheFile, prepareProjectHistory, researchSynthesisContext, writeDerivedCache } from "../src/core/project-history.mjs";
import { sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";

const AT = "2026-11-12T10:00:00.000Z";
const SYNTHESIS = "站序检查可以发现沿线时刻冲突；一种可能解释是班次归属而非单站误差才是当前瓶颈，仍需实测。";

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dove-experience-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { project: root, now: Date.parse(AT), env: { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") } };
  const originals = new Map([
    ["IDENTITY.md", "Mainline: 学习恢复整张公交时刻表\nResearch state: 原卡只记录局部方法结果，全程时刻能否恢复仍不明确。\n"],
    ["PRACTICE.md", "- 2026-11-11 · 说人话 · 原话：先说结论 · 错在哪：用代码名替代解释 · 以后：先说研究结论再解释细节\n"],
    ["MENTOR_NOTES.md", "## 长期意图（2026-11-11）\n### 核心需求\n从实际站报恢复一张完整公交时刻表。\n### 约束\n保留用户确认的主线。\n"]
  ]);
  for (const [name, text] of originals) {
    const file = path.join(root, ".dove/research", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return { root, options, originals };
}

function save(root, options, synthesis) {
  writeDerivedCache(root, "project-history", { schema: 2, checkedAt: AT, at: AT, synthesis, answer: null, covered: [] }, options);
}

test("session starts, compaction, user messages and mentor materials consume the same research synthesis separately from original corrections", (t) => {
  const { root, options, originals } = project(t);
  save(root, options, SYNTHESIS);
  const legacy = path.join(root, ".dove/install/CROSS_PROJECT_EXPERIENCE.md");
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.writeFileSync(legacy, "- 2026-11-11 · peer（方法质量与可行性）：旧广播不再作为独立推荐。\n");
  const fsOps = Object.create(fs);
  for (const method of ["readFileSync", "openSync"]) fsOps[method] = (file, ...args) => {
    assert.notEqual(file, legacy, "host and mentor must use the synthesis instead of the retired broadcast");
    return fs[method](file, ...args);
  };
  options.fsOps = fsOps;
  const parts = experienceParts(root, options);
  const synthesisPart = parts.find(({ text }) => text.includes(SYNTHESIS));
  const practicePart = parts.find(({ text }) => text.includes("先说研究结论再解释细节"));
  assert.ok(synthesisPart.text.endsWith(SYNTHESIS));
  assert.notEqual(synthesisPart, practicePart);
  assert.ok(practicePart.text.includes("2026-11-11") && practicePart.text.includes("先说结论"));
  assert.ok(parts.indexOf(practicePart) < parts.indexOf(synthesisPart));
  assert.equal(synthesisPart.short, undefined, "the model interpretation cannot lose its provenance through clipping");
  for (const source of ["startup", "compact"]) {
    const text = sessionStartOutput({ hook_event_name: "SessionStart", source }, { status: "current" }, options).hookSpecificOutput.additionalContext;
    assert.ok(text.includes(synthesisPart.text), source);
    assert.ok(text.includes("先说研究结论再解释细节"), source);
  }
  const prompt = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "说人话，继续" }, { version: "test" }, options).hookSpecificOutput.additionalContext;
  assert.ok(prompt.includes(`研究论证（按需回查）：${derivedCacheFile(root, "project-history", options.env)} 的 synthesis。`));
  assert.equal(prompt.includes(synthesisPart.text), false, "ordinary prompts point to the synthesis on demand instead of re-dumping its full prose");
  assert.ok(prompt.includes("先说研究结论再解释细节"));
  const brief = renderMentorBrief(root, options);
  assert.ok(brief.includes(SYNTHESIS));
  assert.ok(brief.includes(`## 研究综合\n\n${synthesisPart.text}`));
  assert.ok(brief.indexOf(SYNTHESIS) > brief.indexOf("## Dove 算出的事实"));
  assert.ok(brief.indexOf(SYNTHESIS) < brief.indexOf("## 宿主记录与目录"));
  assert.ok(brief.includes("先说研究结论再解释细节"));
  for (const [name, text] of originals) assert.equal(fs.readFileSync(path.join(root, ".dove/research", name), "utf8"), text);

  const updated = "新证据表明早高峰的站报覆盖不足；下一步应比较不同线路上的班次归属学习，而不是只修解析器。";
  save(root, options, updated);
  const refreshed = sessionStartOutput({ hook_event_name: "SessionStart", source: "compact" }, { status: "current" }, options).hookSpecificOutput.additionalContext;
  assert.ok(refreshed.includes(updated));
  assert.ok(!refreshed.includes(SYNTHESIS));
  const next = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "继续" }, { version: "test" }, options).hookSpecificOutput.additionalContext;
  assert.ok(next.includes(`研究论证（按需回查）：${derivedCacheFile(root, "project-history", options.env)} 的 synthesis。`));
  assert.ok(!next.includes(SYNTHESIS));
});

test("published experience items retain their complete conditions, source identities and batch provenance", (t) => {
  const { root, options } = project(t);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const sources = inventory.sources.slice(0, 2);
  const item = { insight: "REUSABLE_RELATION\n同名站要用站序区分。", conditions: "CONDITION_BEGIN\n只在站报含有班次标志时成立，跨线路仍需独立判断。\nCONDITION_END", sources: sources.map(({ id }) => id) };
  const published = prepareProjectHistory(root, { synthesis: SYNTHESIS, history: null, experiences: [item] }, inventory, options);
  const draftExperiences = [{ insight: "UNPUBLISHED_DRAFT" }];
  writeDerivedCache(root, "project-history", { ...published, completedAt: null, draftExperiences }, options);
  assert.deepEqual(researchMaterialParts(root, options).map(({ text }) => text), [researchSynthesisContext(root, options)], "an unpublished array is not delivered in place of the synthesis");

  writeDerivedCache(root, "project-history", { ...published, draftExperiences }, options);
  const before = fs.readFileSync(derivedCacheFile(root, "project-history", options.env));
  const [experience, synthesis] = researchMaterialParts(root, options);
  assert.equal(experience.text, `Dreamer 研究经验（批次时间：${AT}；模型提炼，可修正） #1：\n认识：${item.insight}\n适用条件：${item.conditions}\n来源：${sources.map(({ id, path: file }) => `${id} → ${file}`).join("；")}`);
  assert.equal(experience.short, undefined);
  assert.equal(synthesis.text, researchSynthesisContext(root, options));
  assert.ok(synthesis.text.endsWith(SYNTHESIS));
  assert.equal(synthesis.short, undefined);
  assert.ok(experience.pointer.includes(`${derivedCacheFile(root, "project-history", options.env)} 的 experiences`));
  assert.ok(synthesis.pointer.endsWith(" 的 synthesis"));
  assert.deepEqual(fs.readFileSync(derivedCacheFile(root, "project-history", options.env)), before, "rendering does not publish or rewrite a cache");

  fs.appendFileSync(path.join(root, ".dove/research/IDENTITY.md"), "Completion: NEW_RECORD_VERSION\n");
  const stale = researchMaterialParts(root, options);
  assert.equal(stale[0].text, experience.text.replace("可修正）", "可修正，待更新）"));
  assert.equal(stale[0].pointer, experience.pointer.replace("可修正）", "可修正，待更新）"));
  assert.equal(stale[1].text, synthesis.text.replace("可修正）", "可修正，待更新）"));
});

test("all main-context boundaries use the shared research materials without adding experiences to ordinary prompts", (t) => {
  const { root, options } = project(t);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const published = prepareProjectHistory(root, {
    synthesis: SYNTHESIS, history: null,
    experiences: [{ insight: "SESSION_EXPERIENCE", conditions: "SESSION_CONDITIONS", sources: [inventory.sources[0].id] }]
  }, inventory, options);
  writeDerivedCache(root, "project-history", published, options);
  const materials = researchMaterialParts(root, options).map(({ text }) => text);
  for (const source of ["startup", "clear", "compact", "resume"]) {
    const text = sessionStartOutput({ hook_event_name: "SessionStart", source }, { status: "current" }, options).hookSpecificOutput.additionalContext;
    for (const material of materials) assert.ok(text.includes(material), source);
    // The working argument comes before the generic stage references and the experience items.
    assert.ok(text.indexOf(materials.at(-1)) < text.indexOf(materials[0]), `${source}: argument first`);
  }
  for (const prompt of ["继续", "<task-notification>fixture task completed</task-notification>"]) {
    const text = userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt }, { version: "test" }, options).hookSpecificOutput.additionalContext;
    assert.equal(text.includes("SESSION_EXPERIENCE"), false);
    assert.equal(text.includes("SESSION_CONDITIONS"), false);
  }
});

test("each reader fixes one publication, including an observed absence, through all material projections", (t) => {
  const { root, options } = project(t);
  const cache = derivedCacheFile(root, "project-history", options.env);
  const inventory = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  const saved = prepareProjectHistory(root, {
    synthesis: "ONE_BODY", history: null,
    experiences: [{ insight: "ONE_EXPERIENCE", conditions: "ONE_CONDITION", sources: [inventory.sources[0].id] }]
  }, inventory, options);
  const readers = {
    parts: (opts) => researchMaterialParts(root, opts).map((part) => part.text).join("\n"),
    context: (opts) => projectContext(root, opts),
    mentor: (opts) => renderMentorBrief(root, opts),
    startup: (opts) => sessionStartOutput({ source: "startup" }, null, opts).hookSpecificOutput.additionalContext,
    compact: (opts) => sessionStartOutput({ source: "compact" }, null, opts).hookSpecificOutput.additionalContext,
    prompt: (opts) => userPromptSubmitOutput({ hook_event_name: "UserPromptSubmit", prompt: "继续" }, { version: "test" }, opts).hookSpecificOutput.additionalContext
  };
  for (const absent of [false, true]) for (const [reader, render] of Object.entries(readers)) {
    let reads = 0;
    const fsOps = Object.create(fs);
    fsOps.readFileSync = (file, ...args) => {
      if (file !== cache) return fs.readFileSync(file, ...args);
      reads += 1;
      if (reads === 1 && absent) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return JSON.stringify(reads === 1 ? saved : { ...saved, synthesis: "OTHER_BODY" });
    };
    const text = render({ ...options, fsOps, home: options.env.HOME });
    assert.equal(reads, 1, reader);
    assert.doesNotMatch(text, /OTHER_BODY/u);
    if (absent) assert.doesNotMatch(text, /ONE_BODY|ONE_EXPERIENCE|的 synthesis/u);
    else if (reader === "prompt") assert.ok(text.includes(`${cache} 的 synthesis`));
    else assert.ok(text.includes("ONE_BODY") && text.includes("ONE_EXPERIENCE"), reader);
    if (["startup", "compact", "prompt"].includes(reader)) assert.equal(text.includes(AT), !absent, reader);
  }
});

test("without a research synthesis, original practice and mentor intent still reach the host without a fabricated result", (t) => {
  const { root, options } = project(t);
  const parts = experienceParts(root, options);
  assert.ok(parts.some(({ text }) => text.includes("先说研究结论再解释细节")));
  assert.ok(parts.some(({ text }) => text.includes("从实际站报恢复一张完整公交时刻表。")));
  assert.ok(parts.every(({ text }) => !text.includes("研究论证（研究正文")));
});
