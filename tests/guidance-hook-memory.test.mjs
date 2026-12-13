import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { PROJECT_HOST_IDS } from "../src/core/host-registry.mjs";
import { identityCardParts } from "../src/core/identity-card.mjs";
import { contextSize } from "../src/core/context-budget.mjs";
import { PAPER_SEARCH_MCP_SELECTOR, PAPER_SEARCH_MCP_SERVER_NAME } from "../src/core/paper-search-integration.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { inspectProjectDoctor } from "../src/core/project-doctor.mjs";
import { inspectProjectIntegration } from "../src/core/project-installation.mjs";
import { dailyDreamerContext, derivedCacheFile } from "../src/core/project-history.mjs";
import { roundSituationAndStage } from "../src/core/session-start-hook.mjs";
import { createProjectInstallationManifest, INSTALLATION_MANIFEST_PATH, serializeProjectInstallationManifest } from "../src/core/project-installation-manifest.mjs";
import { planJsonFragments, preparePlan } from "../src/core/project-installation-plan.mjs";
import { desiredManaged, resourcesForHosts, STATUS_LINE_SELECTOR } from "../src/core/project-installation-resources.mjs";
import { semanticDigest, sha256 } from "../src/core/semantic-digest.mjs";
import { inspectCurrentPromptGuidance, userPromptSubmitAttentionOutput, userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";
import { EXA_MCP_FRAGMENT, EXA_MCP_SELECTOR, EXA_MCP_SERVER_NAME } from "../src/core/web-access-integration.mjs";

const ROOT = "/memory/dove/guidance";
const PACKAGE_ROOT = "/memory/dove/package";
const MANIFEST = path.join(ROOT, INSTALLATION_MANIFEST_PATH);
const SETTINGS = ".claude/settings.json";
const MCP = ".mcp.json";
const event = { hook_event_name: "UserPromptSubmit", prompt: "Do not write files." };
const CURRENT = { version: PACKAGE_VERSION };
// Read on demand by the main context, never by the per-message hook.
const GUIDANCE_FILES = [".claude/rules/dove.md", ".dove/install/AUTHOR_PREFERENCES.md", ".dove/install/RESEARCH_QUALITY.md"];

// Installation bytes exist only in this Map. No lifecycle writes, disk fixtures,
// CLI processes, or real project hooks are used by these tests.
function memoryInstallation(t, hosts = ["claude"]) {
  for (const name of ["readFileSync", "writeFileSync", "appendFileSync", "mkdirSync", "mkdtempSync", "renameSync", "unlinkSync", "rmSync", "statSync", "lstatSync", "realpathSync", "readdirSync", "openSync", "readSync", "closeSync"]) {
    t.mock.method(fs, name, () => assert.fail(`Unexpected disk I/O: ${name}`));
  }
  const files = new Map([[`${PACKAGE_ROOT}/bin/dove-package.mjs`, "memory runtime"]]);
  const reads = [];
  const handles = new Map();
  let nextFd = 1;
  t.after(() => assert.equal(handles.size, 0));
  const absent = (file) => Object.assign(new Error(`No in-memory file: ${file}`), { code: "ENOENT" });
  const stat = (file) => {
    const isFile = files.has(file);
    const isDirectory = [...files.keys()].some((name) => name.startsWith(file.endsWith("/") ? file : `${file}/`));
    if (!isFile && !isDirectory) throw absent(file);
    return { size: isFile ? Buffer.byteLength(files.get(file)) : 0, isFile: () => isFile, isDirectory: () => isDirectory, isSymbolicLink: () => false, mode: isDirectory ? 0o755 : 0o644 };
  };
  const fsOps = {
    lstatSync: stat,
    statSync: stat,
    realpathSync: (file) => { stat(file); return file; },
    readdirSync: (directory) => [...new Set([...files.keys()].filter((file) => file.startsWith(`${directory}/`)).map((file) => file.slice(directory.length + 1).split("/")[0]))],
    readFileSync(file, encoding) {
      reads.push(file);
      if (!files.has(file)) throw absent(file);
      return encoding ? String(files.get(file)) : Buffer.from(files.get(file));
    },
    openSync(file, flags) {
      assert.equal(flags, "r");
      if (!files.has(file)) throw absent(file);
      const fd = nextFd++;
      handles.set(fd, file);
      return fd;
    },
    readSync(fd, buffer, offset, length, position) {
      const file = handles.get(fd);
      assert.ok(file);
      reads.push(file);
      return Buffer.from(files.get(file)).copy(buffer, offset, position, position + length);
    },
    closeSync(fd) { assert.ok(handles.delete(fd)); }
  };
  const resources = resourcesForHosts(hosts);
  for (const resource of resources.filter((entry) => entry.kind === "exclusive-file")) files.set(path.join(ROOT, resource.path), resource.content);
  for (const relativePath of new Set(resources.filter((entry) => entry.kind === "json-fragment").map((entry) => entry.path))) {
    const planned = planJsonFragments(ROOT, relativePath, resources.filter((entry) => entry.path === relativePath), [], fsOps);
    files.set(path.join(ROOT, relativePath), planned.entry.content);
  }
  const manifest = createProjectInstallationManifest({
    hosts, package: { name: PACKAGE_NAME, version: PACKAGE_VERSION }, managed: desiredManaged(resources), now: "2026-01-01T00:00:00.000Z"
  }, { hostIds: PROJECT_HOST_IDS });
  files.set(MANIFEST, serializeProjectInstallationManifest(manifest, { hostIds: PROJECT_HOST_IDS }));
  reads.length = 0;
  return { files, reads, resources, manifest, fsOps, options: { fsOps, env: { HOME: "/memory/dove/home" }, packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION } };
}

function editJson(files, relativePath, edit) {
  const file = path.join(ROOT, relativePath);
  const value = JSON.parse(files.get(file));
  edit(value);
  files.set(file, `${JSON.stringify(value)}\n`);
}

function promptOutput(options, payload = event) {
  try {
    return userPromptSubmitOutput(payload, inspectCurrentPromptGuidance(ROOT, options), { ...options, project: ROOT });
  } catch {
    return userPromptSubmitAttentionOutput();
  }
}

function doctor(options) {
  return inspectProjectDoctor(ROOT, {
    ...options, packageRoot: PACKAGE_ROOT, packageRuntimePaths: ["bin/dove-package.mjs"],
    inspectResearchDocuments: () => ({ healthy: true, state: "memory-only" })
  });
}

test("unchanged current guidance delivers its package version read-only", (t) => {
  const { files, reads, options } = memoryInstallation(t);
  const before = [...files];
  const guidance = inspectCurrentPromptGuidance(ROOT, options);
  assert.deepEqual(guidance, CURRENT);
  assert.deepEqual(new Set(reads), new Set([MANIFEST]), "the version comes from the manifest");
  const expected = userPromptSubmitOutput(event, guidance, { ...options, project: ROOT });
  assert.deepEqual(promptOutput(options), expected);
  assert.ok(expected.hookSpecificOutput.additionalContext.startsWith(`Dove ${PACKAGE_VERSION}\n`));
  assert.equal(inspectProjectIntegration(ROOT, options).status, "current");
  assert.equal(doctor(options).projectIntegration.healthy, true);
  assert.deepEqual([...files], before);
});

for (const state of ["same", "conflicting", "missing"]) {
  test(`unowned ${state} Exa follows the same ownership protocol for init and every update policy`, (t) => {
    const { files, manifest, fsOps, options } = memoryInstallation(t);
    manifest.managed = manifest.managed.filter((entry) => entry.selector !== EXA_MCP_SELECTOR);
    files.set(MANIFEST, serializeProjectInstallationManifest(manifest, { hostIds: PROJECT_HOST_IDS }));
    editJson(files, MCP, (value) => {
      if (state === "missing") delete value.mcpServers[EXA_MCP_SERVER_NAME];
      else value.mcpServers[EXA_MCP_SERVER_NAME] = state === "same"
        ? { type: EXA_MCP_FRAGMENT.type, url: EXA_MCP_FRAGMENT.url }
        : { ...EXA_MCP_FRAGMENT, url: "https://example.invalid/local-exa" };
    });
    const before = [...files];
    for (const source of [null, manifest]) {
      for (const replacementPolicy of ["safe", "explicit-update", "inspect", "auto-inspect"]) {
        const plan = () => preparePlan({ root: ROOT, hosts: ["claude"], ...options, fsOps, manifest: source, replacementPolicy, now: manifest.updatedAt });
        if (state === "conflicting") {
          assert.throws(plan, /cannot claim conflicting content at \.mcp\.json#\/mcpServers\/exa/u);
          continue;
        }
        const planned = plan();
        assert.equal(planned.manifest.managed.some((entry) => entry.selector === EXA_MCP_SELECTOR), state === "missing");
        const mcpWrite = planned.entries.find((entry) => entry.relativePath === MCP);
        if (state === "same") assert.equal(mcpWrite, undefined, "unowned same-value Exa is not rewritten or claimed");
        else assert.deepEqual(JSON.parse(mcpWrite.content).mcpServers[EXA_MCP_SERVER_NAME], EXA_MCP_FRAGMENT);
      }
    }
    if (state === "same") {
      assert.equal(inspectProjectIntegration(ROOT, options).status, "current");
      assert.equal(doctor(options).projectIntegration.healthy, true);
      assert.deepEqual(promptOutput(options), userPromptSubmitOutput(event, CURRENT, { ...options, project: ROOT }));
    }
    assert.deepEqual([...files], before, "planning and guidance remain read-only");
  });
}

const configurationChanges = [
  { name: "statusLine", path: SETTINGS, selector: STATUS_LINE_SELECTOR, change: (value) => { value.statusLine.command = "node /memory/local-statusline.mjs"; } },
  { name: "paper-search MCP", path: MCP, selector: PAPER_SEARCH_MCP_SELECTOR, change: (value) => { value.mcpServers[PAPER_SEARCH_MCP_SERVER_NAME].env = { LOCAL_SEARCH: "preserved" }; } },
  { name: "Exa MCP", path: MCP, selector: "/mcpServers/exa", change: (value) => { value.mcpServers.exa.url = "https://example.invalid/local-exa"; } },
  { name: "hook timeout", path: SETTINGS, selector: "/hooks/UserPromptSubmit[dove-user-prompt-submit]", change: (value) => { value.hooks.UserPromptSubmit[0].hooks[0].timeout = 9; } }
];

for (const changes of [...configurationChanges.map((change) => [change]), configurationChanges.slice(0, 3)]) {
  test(`preserved ${changes.map((change) => change.name).join(" + ")} leaves guidance current and doctor truthful`, (t) => {
    const { files, reads, manifest, options } = memoryInstallation(t);
    const expected = promptOutput(options);
    for (const change of changes) {
      editJson(files, change.path, change.change);
      // A bulk upgrade retains the previous ownership digest, not local bytes
      // and not necessarily the current canonical fragment's digest.
      manifest.managed.find((entry) => entry.path === change.path && entry.selector === change.selector).digest = semanticDigest({ previousOwnedFragment: change.name });
    }
    files.set(MANIFEST, serializeProjectInstallationManifest(manifest, { hostIds: PROJECT_HOST_IDS }));
    const before = [...files];
    reads.length = 0;
    assert.deepEqual(inspectCurrentPromptGuidance(ROOT, options), CURRENT);
    assert.equal(reads.includes(path.join(ROOT, SETTINGS)), false);
    assert.equal(reads.includes(path.join(ROOT, MCP)), false);
    assert.deepEqual(promptOutput(options), expected);
    const inspection = inspectProjectIntegration(ROOT, options);
    assert.equal(inspection.status, "needs-update", "integration must not be relabeled canonical to make guidance work");
    const expectedDrift = changes.map(({ path, selector }) => ({ path, selector }));
    assert.deepEqual(new Set(inspection.skippedLocalEdits.map(JSON.stringify)), new Set(expectedDrift.map(JSON.stringify)));
    const report = doctor(options);
    assert.equal(report.projectIntegration.healthy, false);
    assert.equal(report.projectIntegration.state, "needs-update");
    assert.deepEqual(report.projectIntegration.drifted, inspection.skippedLocalEdits);
    assert.equal(report.staticChecksPassed, false);
    assert.deepEqual([...files], before, "neither guidance verification nor doctor changes retained configuration or ownership");
  });
}

test("missing non-guidance settings and MCP do not masquerade as changed guidance", (t) => {
  const { files, options } = memoryInstallation(t);
  const expected = promptOutput(options);
  for (const resourcePath of [SETTINGS, MCP]) files.delete(path.join(ROOT, resourcePath));
  const before = [...files];
  assert.deepEqual(promptOutput(options), expected);
  const report = doctor(options);
  assert.equal(report.projectIntegration.healthy, false);
  for (const resourcePath of [SETTINGS, MCP]) assert.ok(report.projectIntegration.updatePaths.includes(resourcePath));
  assert.deepEqual([...files], before);
});

for (const state of ["changed", "missing"]) {
  test(`${state} guidance files still get the identity card context`, (t) => {
    const { files, resources, options } = memoryInstallation(t);
    const expected = promptOutput(options);
    for (const resource of resources.filter((entry) => entry.kind === "exclusive-file")) {
      const file = path.join(ROOT, resource.path);
      if (state === "changed") files.set(file, `${resource.content}\nLocal guidance edit\n`);
      else files.delete(file);
      assert.deepEqual(promptOutput(options), expected, resource.path);
      files.set(file, resource.content);
    }
  });
}

test("an older or newer installation still gets its context with one line naming the version gap", (t) => {
  const { files, manifest, options } = memoryInstallation(t);
  for (const version of ["0.0.1", `${Number(PACKAGE_VERSION.split(".")[0]) + 1}.0.0`]) {
    files.set(MANIFEST, serializeProjectInstallationManifest({ ...manifest, package: { name: PACKAGE_NAME, version } }, { hostIds: PROJECT_HOST_IDS }));
    const context = promptOutput(options).hookSpecificOutput.additionalContext;
    assert.ok(context.includes(`项目指导为 ${version}，命令行为 ${PACKAGE_VERSION}`), version);
  }
  files.delete(MANIFEST);
  assert.deepEqual(promptOutput(options), userPromptSubmitAttentionOutput(), "without an installation there is no project context");
});

test("prompt context reads the records, not the guidance files", (t) => {
  const { reads, options } = memoryInstallation(t);
  promptOutput(options);
  for (const resourcePath of GUIDANCE_FILES) assert.equal(reads.includes(path.join(ROOT, resourcePath)), false, resourcePath);
});

test("automatic research pointers require no reads beyond the round snapshot and daily context", (t) => {
  const { files, reads, options } = memoryInstallation(t);
  const projectOptions = { ...options, project: ROOT };
  const research = `${ROOT}/.dove/research`;
  files.set(`${research}/IDENTITY.md`, "Current round: rounds/001-brief.md\nMethod design: rounds/002-brief.md\n");
  files.set(`${research}/rounds/001-brief.md`, "对准：实现\n");
  files.set(`${research}/rounds/001-result.md`, "判定：未兑现\n结果证据：真实评测\n");
  files.set(`${research}/rounds/002-brief.md`, "## 方法设计\n### 要解决什么问题\n新的完整做法\n");
  const before = [...files];
  roundSituationAndStage(ROOT, projectOptions);
  dailyDreamerContext(ROOT, projectOptions);
  const snapshotReads = reads.splice(0);
  const payload = { ...event, prompt: "<agent-message>result ready</agent-message>", transcript_path: "/memory/private-session.jsonl" };
  const { additionalContext } = userPromptSubmitOutput(payload, CURRENT, projectOptions).hookSpecificOutput;
  assert.ok(additionalContext.includes(".dove/research/rounds/001-result.md"));
  assert.ok(additionalContext.includes(".dove/research/rounds/002-brief.md 的“## 方法设计”"));
  assert.deepEqual(reads, snapshotReads);
  assert.deepEqual([...files], before);
});

test("normal turns compare the current and recent projection without probing old records or scanning the inventory", (t) => {
  const { files, reads, fsOps, options } = memoryInstallation(t);
  const research = `${ROOT}/.dove/research`;
  const old = `${research}/rounds/001-result.md`;
  const cache = derivedCacheFile(ROOT, "project-history", options.env);
  const at = "2026-12-10T12:00:00.000Z";
  files.set(cache, JSON.stringify({ schema: 2, recordsKey: "requires-comparison", at, checkedAt: at, synthesis: "SAVED_ARGUMENT" }));
  files.set(`${research}/IDENTITY.md`, "Mainline: FULL_GOAL\nCurrent round: rounds/031-B-brief.md\nRound status: ongoing\n");
  for (let i = 1; i <= 30; ++i) files.set(`${research}/rounds/${String(i).padStart(3, "0")}-result.md`, `实测：RESULT_${i}\n`);
  files.set(`${research}/rounds/031-A-result.md`, "判定：未兑现\n结果证据：真实评测\n实测：PHASE_A\n");
  files.set(`${research}/rounds/031-B-brief.md`, "对准：PHASE_B\n");
  const probes = [];
  for (const name of ["statSync", "lstatSync", "realpathSync", "readdirSync"]) {
    const run = fsOps[name];
    fsOps[name] = (file, ...args) => { probes.push(file); return run(file, ...args); };
  }
  fsOps.mkdirSync = () => {};
  fsOps.writeFileSync = (file, text) => files.set(file, text);
  fsOps.renameSync = (from, to) => { files.set(to, files.get(from)); files.delete(from); };
  const say = () => userPromptSubmitOutput({ ...event, session_id: "bounded" }, { version: "test" }, { ...options, project: ROOT }).hookSpecificOutput.additionalContext;
  const first = say();
  assert.ok(first.includes("PHASE_A") && first.includes("PHASE_B"));
  assert.match(say(), /接续记录未变/u);
  assert.equal(reads.filter((file) => file === cache).length, 2, "one publication read per turn");
  assert.equal(reads.includes(old), false);
  assert.equal(probes.includes(old), false, "even an inventory stat of distant history is out of scope");
  assert.equal(probes.some((file) => file.startsWith(`${research}/reflections`)), false);
});

test("preserved configuration still delivers the identity card and source pointer without reading conversation", (t) => {
  const { files, reads, options } = memoryInstallation(t);
  editJson(files, SETTINGS, configurationChanges[0].change);
  const card = "Mainline: Preserve the confirmed research goal.\nCurrent round: rounds/001-brief.md\nRound status: ongoing\n";
  files.set(`${ROOT}/.dove/research/IDENTITY.md`, card);
  files.set(`${ROOT}/.dove/research/rounds/001-brief.md`, "Author: mentor\n对准：实现\n见分晓：2099-01-02（开始：2099-01-01）\n规模：一次全量。\n");
  const before = [...files];
  const payload = { ...event, prompt: "CURRENT_USER_BODY_NOT_TO_COPY", transcript_path: "/memory/private-session.jsonl", transcript: "HISTORY_NOT_TO_COPY" };
  const output = promptOutput(options, payload);
  const context = output.hookSpecificOutput.additionalContext;
  for (const part of identityCardParts(ROOT, { cardText: card }).filter((item) => item.pointer)) assert.ok(context.includes(part.text) || context.includes(part.pointer));
  assert.equal(reads.filter((file) => file === `${ROOT}/.dove/research/IDENTITY.md`).length, 1, "all field projections reuse the round reader's card");
  assert.ok(contextSize(context, "claude") <= 9000);
  assert.ok(context.includes("本轮：第 1 轮（rounds/001-brief.md，进行中）"), "the round situation is read from the same in-memory records");
  assert.ok(context.includes("对准：实现"));
  assert.ok(context.includes(payload.transcript_path));
  assert.doesNotMatch(context, /CURRENT_USER_BODY_NOT_TO_COPY|HISTORY_NOT_TO_COPY/u);
  assert.equal(reads.includes(payload.transcript_path), false);
  assert.deepEqual([...files], before);
});
