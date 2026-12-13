import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { collectExperiences, CROSS_PROJECT_EXPERIENCE_PATH, readOwnEntries, summarizeCorrections } from "../src/core/cross-project.mjs";
import { collectProjectHistorySources, derivedCacheFile, writeDerivedCache } from "../src/core/project-history.mjs";
import { refreshUserOriginals, USER_ORIGINALS_PATH } from "../src/core/user-originals.mjs";

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-cross-project-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"), TMPDIR: path.join(base, "tmp") };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  const roots = ["alpha", "beta"].map((name) => path.join(base, name));
  for (const root of roots) {
    fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
    fs.mkdirSync(path.join(root, ".dove/install"), { recursive: true });
  }
  return { roots, options: { env, now: Date.parse("2026-11-12T12:00:00Z") } };
}

function publish(root, options, completedAt, experiences, extra = {}) {
  const { recordsKey } = collectProjectHistorySources(root, { ...options, includeTranscripts: false });
  writeDerivedCache(root, "project-history", { schema: 2, checkedAt: completedAt, at: completedAt, completedAt, recordsKey, experiences, ...extra }, options);
}

const insight = (value) => ({ insight: value, conditions: "仅适用于存在跨部件约束的完整输出。", sources: [{ id: "record", path: ".dove/research/rounds/001-result.md" }] });

test("cross-project experiences retain publication order and freshness without regenerating insights", (t) => {
  const { roots, options } = fixture(t);
  const earlier = "2026-11-10T10:00:00.000Z";
  const later = "2026-11-11T10:00:00.000Z";
  const observations = [insight("局部边界正确仍可能破坏完整装配约束。"), insight("绑定关系比独立坐标更能保持跨部件一致。")];
  roots.forEach((root, index) => {
    fs.writeFileSync(path.join(root, ".dove/research/MENTOR_NOTES.md"), "可迁移：未经整理的笔记不出口。\n");
    fs.writeFileSync(path.join(root, CROSS_PROJECT_EXPERIENCE_PATH), "旧共享经验不得读取或覆盖。\n");
    publish(root, options, index ? later : earlier, [observations[index]], index ? { at: "2026-11-12T11:00:00.000Z", pending: true, failed: true, draftExperiences: [insight("半成品不得发布")] } : {});
  });
  const fsOps = Object.create(fs);
  const reads = [];
  const caches = roots.map((root) => derivedCacheFile(root, "project-history", options.env));
  for (const method of ["readFileSync", "openSync", "readdirSync"]) fsOps[method] = (file, ...args) => {
    reads.push(file);
    assert.ok(caches.includes(file) || roots.some((root) => String(file).startsWith(path.join(root, ".dove/research"))), "freshness reads research records, not transcripts or a second experience source");
    return fs[method](file, ...args);
  };
  for (const method of ["writeFileSync", "renameSync"]) fsOps[method] = () => assert.fail("experience aggregation is read-only");
  const requests = t.mock.method(globalThis, "fetch", () => assert.fail("experience reads do not call a model"));
  assert.deepEqual(collectExperiences(roots, { ...options, fsOps }), [
    { root: roots[1], project: "beta", at: later, stale: true, sourceChanged: false, ...observations[1] },
    { root: roots[0], project: "alpha", at: earlier, stale: false, sourceChanged: false, ...observations[0] }
  ]);
  assert.ok(caches.every((file) => reads.includes(file)));
  assert.equal(requests.mock.callCount(), 0);
  for (const root of roots) assert.equal(fs.readFileSync(path.join(root, CROSS_PROJECT_EXPERIENCE_PATH), "utf8"), "旧共享经验不得读取或覆盖。\n");
});

test("changed research and unknown old provenance retain dated experiences with explicit stale flags", (t) => {
  const { roots, options } = fixture(t);
  const [changed, legacy] = roots;
  const at = "2026-11-11T00:00:00.000Z";
  const record = path.join(changed, ".dove/research/EVAL.md");
  fs.writeFileSync(record, "完整约束仍需联合验证。\n");
  const item = insight("独立局部收益不代表完整约束成立。");
  publish(changed, options, at, [item]);
  publish(legacy, options, at, [item], { recordsKey: undefined });
  const before = fs.readFileSync(derivedCacheFile(changed, "project-history", options.env), "utf8");
  assert.equal(collectExperiences([changed], options)[0].stale, false);
  fs.appendFileSync(record, "新增材料推翻了原来的约束前提。\n");
  for (const value of collectExperiences(roots, options)) {
    assert.equal(value.at, at);
    assert.equal(value.stale, true);
    assert.equal(value.sourceChanged, true);
    for (const field of ["insight", "conditions", "sources"]) assert.deepEqual(value[field], item[field]);
  }
  assert.equal(fs.readFileSync(derivedCacheFile(changed, "project-history", options.env), "utf8"), before, "freshness checking must not rewrite the publication");
});

test("unpublished, legacy and completed empty caches do not fabricate experiences", (t) => {
  const { roots, options } = fixture(t);
  assert.deepEqual(collectExperiences(roots, options), []);
  publish(roots[0], options, "2026-11-11T00:00:00.000Z", []);
  writeDerivedCache(roots[1], "project-history", { schema: 2, checkedAt: "2026-11-11T00:00:00.000Z", synthesis: "旧版综合", pending: true, failed: true, draftExperiences: [insight("尚未发布")] }, options);
  assert.deepEqual(collectExperiences(roots, options), []);
});

test("short originals reach the cross-project correction index through normal collection and Markdown", (t) => {
  const { roots, options } = fixture(t);
  const inputs = [["说人话", "继续", "ok"], ["跑偏了", "继续"]];
  for (const [index, root] of roots.entries()) {
    const directory = path.join(options.env.HOME, ".claude/projects", root.replace(/[^A-Za-z0-9]/gu, "-"));
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "aaaaaaaa-originals.jsonl");
    fs.writeFileSync(file, `${inputs[index].map((text, number) => JSON.stringify({ type: "user", cwd: root, uuid: `input-${number}`, timestamp: `2026-11-${11 + index}T10:0${number}:00Z`, message: { role: "user", content: text } })).join("\n")}\n`);
    const before = fs.readFileSync(file, "utf8");
    assert.equal(refreshUserOriginals(root, options).own, inputs[index].length);
    assert.deepEqual(readOwnEntries(root, options).map((entry) => entry.text), inputs[index]);
    const markdown = fs.readFileSync(path.join(root, USER_ORIGINALS_PATH), "utf8");
    for (const text of inputs[index]) assert.equal(markdown.split(`本人 · ${text}`).length - 1, 1);
    refreshUserOriginals(root, options);
    assert.equal(fs.readFileSync(file, "utf8"), before);
  }
  const result = summarizeCorrections(roots, options);
  assert.equal(result.messages, 5, "ordinary short continuations remain messages, not corrections");
  assert.deepEqual(result.topics.map((topic) => [topic.id, topic.count7, topic.count30]).sort(), [["drift", 1, 1], ["plain", 1, 1]]);
  assert.equal(result.topics.find((topic) => topic.id === "plain").recent[0].text, "说人话");
  assert.equal(result.topics.find((topic) => topic.id === "drift").recent[0].text, "跑偏了");
});
