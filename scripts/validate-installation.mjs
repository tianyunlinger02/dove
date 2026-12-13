#!/usr/bin/env node

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";

import { DOVE_CLAUDE_STATUS_LINE } from "../src/core/ambient-policy.mjs";
import { CODEX_CONFIG_PATH, CODEX_HOOKS_PATH, CODEX_INSTRUCTIONS_PATH, CODEX_INSTRUCTIONS_SELECTOR, CODEX_MCP_SERVERS, CODEX_STATUS_LINE, CODEX_STATUS_LINE_SELECTOR, CODEX_TEXT_BLOCKS } from "../src/core/codex-integration.mjs";
import { findCodexTextBlock, replaceCodexTextBlock } from "../src/core/project-installation-text-blocks.mjs";
import {
  renderDoveAuthorPreferencesBootstrap,
  renderDoveAuthorPreferencesReference
} from "../src/core/dove-author-preferences.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { initializeProjectIntegration, inspectProjectIntegration, syncProjectIntegration, updateProjectIntegration, previewProjectUninstall } from "../src/core/project-installation.mjs";
import { planTextBlocks } from "../src/core/project-installation-plan.mjs";
import { INSTALLATION_MANIFEST_PATH, validateProjectInstallationManifest } from "../src/core/project-installation-manifest.mjs";
import { resourcesForHosts, STATUS_LINE_SELECTOR } from "../src/core/project-installation-resources.mjs";
import { prepareResearchDefaults } from "../src/core/research-defaults.mjs";
import { contextSize } from "../src/core/context-budget.mjs";
import { inspectProjectDoctor } from "../src/core/project-doctor.mjs";
import { updateDoveLifecycle } from "../src/core/dove-lifecycle.mjs";
import { renderDoveCollaboratorReference, renderDoveResearchReanchor, renderDoveResearchQualityReference } from "../src/core/dove-research-contract.mjs";
import { writeDerivedCache } from "../src/core/project-history.mjs";
import { resolveTempWorkspaceBase } from "./temp-workspace.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRATCH_ROOT = process.env.TMPDIR ? path.resolve(process.env.TMPDIR) : resolveTempWorkspaceBase();
const CLI_ENV = {
  ...process.env,
  HOME: path.join(SCRATCH_ROOT, "installation-home"),
  XDG_CONFIG_HOME: path.join(SCRATCH_ROOT, "installation-config"),
  npm_config_prefix: path.join(SCRATCH_ROOT, "installation-prefix")
};
const REFERENCES = [
  [".dove/install/AUTHOR_PREFERENCES.md", renderDoveAuthorPreferencesReference()],
  [".dove/install/AUTHOR_PREFERENCES_FULL.md", fs.readFileSync(path.join(ROOT, "docs/AUTHOR_PREFERENCES.md"), "utf8")],
  [".dove/install/COLLABORATOR.md", renderDoveCollaboratorReference()],
  [".dove/install/RESEARCH_QUALITY.md", renderDoveResearchQualityReference()],
  [".dove/install/TOPIC_CRITERIA.md", fs.readFileSync(path.join(ROOT, "docs/TOPIC_CRITERIA.md"), "utf8")]
].map(([relativePath, content]) => ({ path: relativePath, content: `${content.trimEnd()}\n` })).sort((left, right) => left.path.localeCompare(right.path));
const PACKAGE_OPTIONS = { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION };
fs.mkdirSync(SCRATCH_ROOT, { recursive: true });

function writeJson(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
}

function makeProject() {
  const root = fs.mkdtempSync(path.join(SCRATCH_ROOT, "dove-installation-"));
  fs.mkdirSync(path.join(root, ".git"));
  initializeProjectIntegration(root, { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, now: "2026-08-22T00:00:00.000Z" });
  return root;
}

function writeFile(root, relativePath, content) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function readJson(target) {
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

function cliDove(args, options = {}) {
  return spawnSync(process.execPath, [path.join(ROOT, "bin", "dove.mjs"), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    ...options,
    env: { ...CLI_ENV, ...options.env }
  });
}

function cliHook(root, name, payload) {
  return cliDove(["hook", name, "--project", root], { input: JSON.stringify(payload) });
}

function treeSnapshot(root, excluded = []) {
  const excludedPaths = new Set(excluded.map((relativePath) => path.normalize(relativePath)));
  const excludedParents = new Set(excluded.map((relativePath) => path.dirname(path.normalize(relativePath))));
  const entries = [];
  const visit = (relativePath) => {
    const normalized = path.normalize(relativePath);
    if (excludedPaths.has(normalized)) return;
    const target = path.join(root, relativePath);
    const stat = fs.lstatSync(target, { bigint: true });
    entries.push({
      path: relativePath,
      mtime: excludedParents.has(normalized) ? null : stat.mtimeNs,
      bytes: stat.isFile() ? fs.readFileSync(target) : null,
      link: stat.isSymbolicLink() ? fs.readlinkSync(target) : null
    });
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(target).sort()) visit(path.join(relativePath, child));
    }
  };
  visit(".");
  return entries;
}

function assertDoctorReadOnly(root, cliPath = path.join(ROOT, "bin", "dove.mjs")) {
  const before = treeSnapshot(root);
  const invoke = (args) => spawnSync(process.execPath, [cliPath, "doctor", "--project", root, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...CLI_ENV, NO_COLOR: "1" }
  });
  const json = invoke(["--json"]);
  const human = invoke([]);
  assert.equal(json.stderr, "");
  assert.equal(human.stderr, "");
  const result = JSON.parse(json.stdout);
  assert.equal(json.status, result.staticChecksPassed ? 0 : 1);
  assert.equal(human.status, json.status);
  assert.deepEqual(treeSnapshot(root), before, "human and JSON Doctor must preserve all fixture bytes, paths, and mtimes");
  assert.match(human.stdout, /软件\s+Dove/u);
  assert.equal(human.stdout.includes(`Dove ${result.userCli.package.version}`), true);
  const recordedVersion = result.projectIntegration.manifest?.package.version;
  assert.equal(human.stdout.includes(`项目接入  manifest 版本 ${recordedVersion ?? "未知"}；`), true);
  assert.match(human.stdout, /静态检查/u);
  assert.doesNotMatch(json.stdout, /"(?:digest|sha256)"|[a-f0-9]{64}/u);
  assert.doesNotMatch(json.stdout, /"unrecognizedPaths"/u);
  return { ...result, human: human.stdout };
}

function validateDoctorVersions(root, cliPath, resourcePath = ".claude/agents/dove.md") {
  const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
  const manifest = readJson(manifestPath);
  const current = assertDoctorReadOnly(root, cliPath);
  assert.equal(current.projectIntegration.state, "current");

  const missingVersion = structuredClone(manifest);
  delete missingVersion.package.version;
  writeJson(manifestPath, missingVersion);
  const missing = assertDoctorReadOnly(root, cliPath);
  assert.equal(missing.staticChecksPassed, false);
  assert.equal(missing.projectIntegration.manifest, null);
  assert.match(missing.human, /项目接入\s+manifest 版本 未知/u);

  const original = fs.readFileSync(path.join(root, resourcePath));
  const oldContent = "Synthetic older managed agent resource at the same package version.\n";
  const oldManifest = structuredClone(manifest);
  oldManifest.managed.find((entry) => entry.path === resourcePath).digest = crypto.createHash("sha256").update(oldContent).digest("hex");
  writeJson(manifestPath, oldManifest);
  writeFile(root, resourcePath, oldContent);
  const sameVersion = assertDoctorReadOnly(root, cliPath);
  assert.equal(sameVersion.projectIntegration.manifest.package.version, sameVersion.userCli.package.version);
  assert.equal(sameVersion.projectIntegration.state, "needs-update", "same package version must not suppress managed resource differences");
  assert.equal(sameVersion.projectIntegration.updatePaths.includes(resourcePath), true);
  assert.deepEqual(sameVersion.projectIntegration.skippedLocalEdits, []);
  assert.match(sameVersion.human, /需要更新.*待更新路径/u);

  writeFile(root, resourcePath, `${oldContent}User modification.\n`);
  const locallyEdited = assertDoctorReadOnly(root, cliPath);
  assert.equal(locallyEdited.projectIntegration.state, "needs-update");
  assert.deepEqual(locallyEdited.projectIntegration.skippedLocalEdits, [{ path: resourcePath, selector: null }]);
  assert.deepEqual(locallyEdited.projectIntegration.replacedLocalEdits, []);
  assert.equal(locallyEdited.projectIntegration.updatePaths.includes(resourcePath), false);
  assert.match(locallyEdited.human, /本地编辑.*显式 dove update/u);

  writeFile(root, resourcePath, original);
  const staleManifest = assertDoctorReadOnly(root, cliPath);
  assert.equal(staleManifest.projectIntegration.state, "needs-update", "canonical disk bytes do not make stale managed manifest entries current");
  assert.deepEqual(staleManifest.projectIntegration.updatePaths, [INSTALLATION_MANIFEST_PATH]);
  assert.deepEqual(staleManifest.projectIntegration.skippedLocalEdits, []);
  writeJson(manifestPath, manifest);
}

function validateSessionFacts(root, executable) {
  const cardPath = path.join(root, ".dove/research/IDENTITY.md");
  const secret = "SYNTHETIC_PRIVATE_REPORT_MUST_NOT_APPEAR";
  // This fixture checks synchronous cache consumption, not a detached research run.
  writeDerivedCache(root, "project-history", { schema: 2, promptVersion: 4, checkedAt: new Date().toISOString(), synthesis: null, answer: null, covered: [] }, { env: CLI_ENV });
  const cachePaths = [".dove/install/USER_ORIGINALS.md", ".dove/install/user-originals-index.json", ".dove/install/activity-index.json"];
  const readGuard = (allowCacheWrites) => `
    import fs from "node:fs";
    import path from "node:path";
    import { fileURLToPath } from "node:url";
    import { syncBuiltinESMExports } from "node:module";
    import { parseRoundFileName } from ${JSON.stringify(new URL("../src/core/round-files.mjs", import.meta.url).href)};
    const root = ${JSON.stringify(root)};
    function guard(target) {
      const file = target instanceof URL ? fileURLToPath(target) : String(target);
      const relative = path.relative(root, path.resolve(file)).split(path.sep).join("/");
      // Read the handoff itself, not any files mentioned in its prose.
      const record = /^\\.dove\\/research\\/(?:IDENTITY\\.md|EVAL\\.md|MENTOR_NOTES\\.md|HANDOFF\\.md)$/u.test(relative)
        || (path.posix.dirname(relative) === ".dove/research/rounds" && parseRoundFileName(path.posix.basename(relative)));
      if ((relative.startsWith(".dove/research/") && !record)
        || relative.startsWith(".dove/reviews/") || relative.startsWith(".dove/runs/")
        || relative === "synthetic-transcript.jsonl" || relative === "unlisted-report.md") {
        process.stderr.write("Forbidden SessionStart read: " + relative + "\\n");
        throw new Error("Forbidden SessionStart read");
      }
    }
    for (const name of ["readFileSync", "readFile", "openSync", "open", "createReadStream"]) {
      const original = fs[name];
      fs[name] = function(target, ...args) { guard(target); return original.call(this, target, ...args); };
    }
    for (const name of ["readFile", "open"]) {
      const original = fs.promises[name];
      fs.promises[name] = function(target, ...args) { guard(target); return original.call(this, target, ...args); };
    }
    const allowCacheWrites = ${JSON.stringify(allowCacheWrites)};
    const caches = ${JSON.stringify(cachePaths)}.map((relative) => path.join(root, relative));
    const cacheWrite = (target) => allowCacheWrites && typeof target !== "number" && caches.some((file) =>
      String(target) === file || String(target) === file + "." + process.pid + ".tmp");
    const cacheDescriptors = new Set();
    function rejectWrite() { process.stderr.write("Forbidden SessionStart write\\n"); throw new Error("Forbidden SessionStart write"); }
    for (const name of ["writeFileSync", "appendFileSync", "mkdirSync", "renameSync", "unlinkSync", "rmSync", "rmdirSync", "chmodSync", "utimesSync", "writeSync", "createWriteStream"]) {
      const original = fs[name];
      fs[name] = function(target, ...args) {
        if (name === "mkdirSync") {
          if (!allowCacheWrites || String(target) !== path.join(root, ".dove/install") || !fs.statSync(target).isDirectory()) rejectWrite();
        } else if (name === "renameSync") {
          if (!allowCacheWrites || !caches.includes(String(args[0])) || String(target) !== String(args[0]) + "." + process.pid + ".tmp") rejectWrite();
        } else if (typeof target === "number") {
          if (!cacheDescriptors.has(target)) rejectWrite();
        } else if (!cacheWrite(target)) rejectWrite();
        return original.call(this, target, ...args);
      };
    }
    for (const name of ["writeFile", "appendFile", "mkdir", "rename", "unlink", "rm", "rmdir", "chmod", "utimes"]) fs.promises[name] = rejectWrite;
    const openSync = fs.openSync;
    fs.openSync = function(target, flags, ...args) {
      const writing = typeof flags === "string" ? /[wa+]/u.test(flags) : (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT)) !== 0;
      if (writing && !cacheWrite(target)) rejectWrite();
      const fd = openSync.call(this, target, flags, ...args);
      if (writing) cacheDescriptors.add(fd);
      return fd;
    };
    const closeSync = fs.closeSync;
    fs.closeSync = function(fd) { cacheDescriptors.delete(fd); return closeSync.call(this, fd); };
    syncBuiltinESMExports();
  `;
  const invoke = (source, overrides = {}, rawInput = null) => {
    const allowCacheWrites = source === "compact" || source === "resume";
    const excluded = allowCacheWrites ? cachePaths : [];
    const before = treeSnapshot(root, excluded);
    const result = spawnSync(process.execPath, [
      "--import", `data:text/javascript,${encodeURIComponent(readGuard(allowCacheWrites))}`,
      executable, "hook", "session-start", "--project", root
    ], {
      cwd: ROOT,
      input: rawInput ?? JSON.stringify({ hook_event_name: "SessionStart", source, cwd: root, transcript_path: path.join(root, "synthetic-transcript.jsonl"), ...overrides }),
      encoding: "utf8", timeout: 15000, env: CLI_ENV
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, "", "SessionStart must not attempt forbidden reads or writes, even when errors are caught.");
    assert.deepEqual(treeSnapshot(root, excluded), before, "SessionStart preserves all fixture files except the derived originals and activity caches; only their existing parent directory mtime may change.");
    return result.stdout ? JSON.parse(result.stdout) : null;
  };
  const bootstrap = renderDoveAuthorPreferencesBootstrap(path.join(root, ".dove/install/AUTHOR_PREFERENCES.md"));
  const check = (card = null) => {
    for (const source of ["startup", "clear", "compact", "resume"]) {
      const output = invoke(source);
      assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
      const delivered = output.hookSpecificOutput.additionalContext;
      const sourceMarker = `\n用户原话来源：${JSON.stringify(path.join(root, "synthetic-transcript.jsonl"))}（请导师时附上）。`;
      assert.ok(delivered.includes(sourceMarker), "SessionStart appends the user-original source pointer without reading its contents");
      const context = delivered.slice(0, delivered.indexOf(sourceMarker));
      assert.ok(context.includes(renderDoveResearchReanchor()), `${source}: the common stance actually arrives`);
      assert.ok(contextSize(delivered, "claude") <= 9000, `${source}: the complete output fits its host`);
      if (card === null) {
        assert.match(context, /未读到身份卡 \.dove\/research\/IDENTITY\.md/u);
      } else {
        const mainline = card.split("\n").find((line) => line.startsWith("Mainline:"));
        assert.ok(context.includes(mainline), `${source}: the current mainline is delivered`);
        if (card.includes("075-stage4b")) {
          assert.match(context, /075-stage4b-brief\.md，进行中/u);
          assert.match(context, /075-stage4a-result\.md[^\n]*SYNTHETIC_A_MEASUREMENT/u);
          assert.ok(context.includes("SYNTHETIC_B_HANDOFF"), `${source}: recent handoff is delivered`);
        }
      }
      if (source === "startup" || source === "clear") assert.ok(context.includes(bootstrap), `${source}: the preference bootstrap is retained`);
      assert.equal(delivered.includes(REFERENCES[0].content.slice(0, 500)), false, "do not embed author-preference body");
      assert.doesNotMatch(delivered, /SYNTHETIC_PRIVATE_REPORT_MUST_NOT_APPEAR|Latest Review:|Latest Run:|RESEARCH\.md: exists=/u);
    }
  };

  // All materials are synthetic and local to the fixture; no absent area is bootstrapped.
  if (fs.existsSync(path.join(root, ".dove/research"))) {
    fs.renameSync(path.join(root, ".dove/research"), path.join(SCRATCH_ROOT, `${path.basename(root)}-initial-research`));
  }
  check();
  assert.equal(fs.existsSync(path.join(root, ".dove/research")), false);
  const card = "Mainline: User-confirmed synthetic research goal\nCurrent round: rounds/075-stage4b-brief.md\nRound status: ongoing\nRejected approach: CPU by default\nNext core action: run GPU comparison\n";
  writeFile(root, ".dove/research/IDENTITY.md", card);
  writeFile(root, ".dove/research/rounds/075-stage4b-brief.md", "对准：SYNTHETIC_B_TARGET\n");
  writeFile(root, ".dove/research/rounds/075-stage4a-result.md", "判定：未兑现\n结果证据：真实评测\n实测：SYNTHETIC_A_MEASUREMENT\n");
  writeFile(root, ".dove/research/HANDOFF.md", "- 2026-12-10 · SYNTHETIC_B_HANDOFF · [未核的引用](../../unlisted-report.md)\n");
  writeFile(root, ".dove/research/RESEARCH.md", `Mainline: Wrong old goal\n${secret}\n`);
  writeFile(root, "unlisted-report.md", secret);
  writeFile(root, "synthetic-transcript.jsonl", secret);
  writeFile(root, ".dove/reviews/a-latest/review.json", secret);
  writeFile(root, ".dove/runs/a-latest/run.jsonl", secret);
  check(card);
  fs.writeFileSync(cardPath, "Mainline: Revised synthetic user goal\nNext core action: implement core route\n");
  check("Mainline: Revised synthetic user goal\nNext core action: implement core route\n");
  const oversizedCard = "Mainline: Oversized\n" + "x".repeat(4096);
  fs.writeFileSync(cardPath, oversizedCard);
  check(oversizedCard);
  fs.rmSync(cardPath);
  fs.symlinkSync(path.join(root, "unlisted-report.md"), cardPath);
  check();
  fs.rmSync(cardPath);
  check();
  writeFile(root, ".dove/research/IDENTITY.md", card);

  fs.appendFileSync(path.join(root, ".claude/commands/dove/research.md"), "local edit\n");
  for (const source of ["startup", "clear", "compact", "resume"]) {
    const output = invoke(source);
    assert.ok(output.systemMessage?.includes("dove update"), "integration drift requests an explicit update instead of changing configuration");
    assert.equal(Object.hasOwn(output, "hookSpecificOutput"), true);
  }
  const agentPath = path.join(root, ".claude/agents/dove.md");
  const savedAgentPath = path.join(SCRATCH_ROOT, `${path.basename(root)}-saved-agent.md`);
  fs.renameSync(agentPath, savedAgentPath);
  assert.ok(invoke("compact").systemMessage?.includes("dove update"));
  fs.renameSync(savedAgentPath, agentPath);
  const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
  const manifest = readJson(manifestPath);
  writeJson(manifestPath, { ...manifest, package: { ...manifest.package, version: "0.0.1" } });
  assert.ok(invoke("compact").systemMessage?.includes("dove update"));
  writeJson(manifestPath, { ...manifest, package: { ...manifest.package, version: "99.0.0" } });
  const newer = invoke("compact");
  assert.ok(newer.systemMessage?.includes("dove doctor"), "a newer installation is noted");
  assert.equal(Object.hasOwn(newer, "hookSpecificOutput"), true, "a newer installation keeps the re-anchor");
  writeJson(manifestPath, manifest);
  const settingsPath = path.join(root, ".claude/settings.json");
  const settings = fs.readFileSync(settingsPath);
  fs.writeFileSync(settingsPath, "{broken");
  const brokenSettings = invoke("compact");
  assert.ok(brokenSettings.systemMessage?.includes("dove doctor"), "a failed integration check is noted");
  assert.equal(Object.hasOwn(brokenSettings, "hookSpecificOutput"), true, "the re-anchor still arrives when the integration check fails");
  fs.writeFileSync(settingsPath, settings);
  const malformedEvent = invoke("compact", { hook_event_name: "OtherEvent" });
  assert.match(malformedEvent.systemMessage, /unsupported or missing hook event/u);
  assert.equal(Object.hasOwn(malformedEvent, "hookSpecificOutput"), false);
  assert.match(invoke("compact", {}, "{broken").systemMessage, /malformed JSON/u);
}


const roots = [];
function scratch() {
  const root = fs.mkdtempSync(path.join(SCRATCH_ROOT, "dove-installation-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".git"));
  return root;
}
function researchReadGuard(root) {
  const forbidden = [];
  const fsOps = Object.create(fs);
  for (const name of ["readFileSync", "readdirSync", "openSync"]) {
    fsOps[name] = (target, ...args) => {
      const relative = typeof target === "number" ? "" : path.relative(root, String(target)).split(path.sep).join("/");
      if (relative === ".dove/research" || relative.startsWith(".dove/research/")) {
        forbidden.push(relative);
        throw new Error("Research bootstrap must not read existing research.");
      }
      return fs[name](target, ...args);
    };
  }
  return { fsOps, forbidden };
}

// Run the source CLI only. Retain uniquely named scratch for inspection.
const homeInitRoot = scratch();
const homeInitChild = path.join(homeInitRoot, "child");
fs.mkdirSync(homeInitChild);
const homeInitEnv = { HOME: homeInitRoot, XDG_CONFIG_HOME: path.join(homeInitRoot, ".config") };
for (const cwd of [homeInitRoot, homeInitChild]) {
  for (const flags of [[], ["--json"], ["--format", "json"]]) {
    const before = treeSnapshot(homeInitRoot);
    const result = cliDove(["init", ...flags], { cwd, env: homeInitEnv });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /不会隐式在 HOME 初始化/u);
    assert.deepEqual(treeSnapshot(homeInitRoot), before);
  }
}
const explicitHome = cliDove(["init", "--project", homeInitRoot, "--host", "claude", "--json"], { cwd: homeInitRoot, env: homeInitEnv });
assert.equal(explicitHome.status, 0, explicitHome.stderr);
assert.equal(JSON.parse(explicitHome.stdout).target, homeInitRoot);

const pendingRoot = scratch();
writeJson(path.join(homeInitEnv.XDG_CONFIG_HOME, "dove/settings.json"), { hostMigration: true });
const pendingInit = cliDove(["init", "--project", pendingRoot, "--host", "claude", "--json"], { env: homeInitEnv });
assert.equal(pendingInit.status, 0, pendingInit.stderr);
assert.equal(JSON.parse(pendingInit.stdout).hostMigrationPending, ".dove/install/MIGRATION_PENDING.md");
for (const command of ["init", "update"]) {
  const result = cliDove([command, "--project", pendingRoot, "--json"], { env: homeInitEnv });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.status, command === "init" ? "already-initialized" : "unchanged");
  assert.equal(data.hostMigrationPending, ".dove/install/MIGRATION_PENDING.md");
  const human = cliDove([command, "--project", pendingRoot], { env: homeInitEnv });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /宿主迁移待办：\.dove\/install\/MIGRATION_PENDING\.md/u);
}
writeJson(path.join(homeInitEnv.XDG_CONFIG_HOME, "dove/settings.json"), { hostMigration: false });
const pendingOff = cliDove(["update", "--project", pendingRoot, "--json"], { env: homeInitEnv });
assert.equal(pendingOff.status, 0, pendingOff.stderr);
assert.equal(JSON.parse(pendingOff.stdout).hostMigrationPending, null);

const factsRoot = makeProject();
roots.push(factsRoot);
validateSessionFacts(factsRoot, path.join(ROOT, "bin/dove.mjs"));
const doctorRoot = makeProject();
roots.push(doctorRoot);
validateDoctorVersions(doctorRoot, path.join(ROOT, "bin/dove.mjs"));
for (const hosts of [["claude"]]) {
  const root = scratch();
  const initialized = initializeProjectIntegration(root, { ...PACKAGE_OPTIONS, hosts });
  assert.deepEqual(fs.readdirSync(path.join(root, ".dove/research")), []);
  assert.deepEqual(initialized.manifest.managed, resourcesForHosts(hosts).map(({ path, kind, selector, digest }) => ({ path, kind, selector, digest })));
  const references = initialized.manifest.managed.filter((entry) => entry.path.startsWith(".dove/"));
  assert.deepEqual(references, REFERENCES.map(({ path: relativePath, content }) => ({
    path: relativePath, kind: "exclusive-file", selector: null,
    digest: crypto.createHash("sha256").update(content).digest("hex")
  })));
  for (const reference of REFERENCES) {
    assert.equal(fs.readFileSync(path.join(root, reference.path), "utf8"), reference.content);
  }
  const before = treeSnapshot(root);
  assert.equal(updateProjectIntegration(root, PACKAGE_OPTIONS).status, "unchanged");
  assert.deepEqual(treeSnapshot(root), before);
  for (const reference of REFERENCES) {
    fs.rmSync(path.join(root, reference.path));
    const missing = assertDoctorReadOnly(root);
    assert.equal(missing.setup.mode, "needs-update");
    assert.equal(missing.projectIntegration.updatePaths.includes(reference.path), true);
    assert.deepEqual(missing.projectIntegration.skippedLocalEdits, []);
    const restored = updateProjectIntegration(root, PACKAGE_OPTIONS);
    assert.equal(restored.writtenPaths.includes(reference.path), true);
    assert.deepEqual(restored.replacedLocalEdits, []);
    assert.equal(fs.readFileSync(path.join(root, reference.path), "utf8"), reference.content);

    // An earlier valid revision-2 inventory may not yet include this reference.
    const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
    const manifest = readJson(manifestPath);
    manifest.managed = manifest.managed.filter((entry) => entry.path !== reference.path);
    writeJson(manifestPath, manifest);
    writeFile(root, reference.path, "unowned reference customization\n");
    const conflictBefore = treeSnapshot(root);
    assert.equal(assertDoctorReadOnly(root).setup.mode, "blocked");
    assert.throws(() => updateProjectIntegration(root, PACKAGE_OPTIONS), /conflicting content/u);
    assert.deepEqual(treeSnapshot(root), conflictBefore, "Missing ownership must not authorize replacing a local reference.");
    fs.rmSync(path.join(root, reference.path));
    assert.equal(assertDoctorReadOnly(root).projectIntegration.updatePaths.includes(reference.path), true);
    const added = updateProjectIntegration(root, PACKAGE_OPTIONS);
    assert.deepEqual(added.manifest.managed.find((entry) => entry.path === reference.path), references.find((entry) => entry.path === reference.path));
    assert.equal(fs.readFileSync(path.join(root, reference.path), "utf8"), reference.content);
  }
  assert.equal(inspectProjectDoctor(root, PACKAGE_OPTIONS).setup.mode, "current");
}

const userStatusLineRoot = scratch();
writeFile(userStatusLineRoot, ".claude/settings.json", `${JSON.stringify({
  statusLine: { type: "command", command: "custom-statusline" },
  enabledPlugins: { demo: true }
}, null, 2)}\n`);
const userStatusLineInit = initializeProjectIntegration(userStatusLineRoot, { ...PACKAGE_OPTIONS, hosts: ["claude"] });
assert.equal(userStatusLineInit.manifest.managed.some((entry) => entry.selector === STATUS_LINE_SELECTOR), false);
assert.deepEqual(readJson(path.join(userStatusLineRoot, ".claude/settings.json")).statusLine, { type: "command", command: "custom-statusline" });
assert.equal(readJson(path.join(userStatusLineRoot, ".claude/settings.json")).enabledPlugins.demo, true);
assert.equal(updateProjectIntegration(userStatusLineRoot, PACKAGE_OPTIONS).status, "unchanged");
assert.deepEqual(updateProjectIntegration(userStatusLineRoot, PACKAGE_OPTIONS).changedPaths, []);
assert.deepEqual(readJson(path.join(userStatusLineRoot, ".claude/settings.json")).statusLine, { type: "command", command: "custom-statusline" });
fs.rmSync(path.join(userStatusLineRoot, ".claude/settings.json"));
const installFreedStatusLine = inspectProjectIntegration(userStatusLineRoot, PACKAGE_OPTIONS);
assert.equal(installFreedStatusLine.status, "needs-update");
updateProjectIntegration(userStatusLineRoot, PACKAGE_OPTIONS);
assert.deepEqual(readJson(path.join(userStatusLineRoot, ".claude/settings.json")).statusLine, DOVE_CLAUDE_STATUS_LINE);
assert.equal(readJson(path.join(userStatusLineRoot, INSTALLATION_MANIFEST_PATH)).managed.some((entry) => entry.selector === STATUS_LINE_SELECTOR), true);

for (const contents of [null, Buffer.from([0xff, 0x00])]) {
  const root = scratch();
  fs.mkdirSync(path.join(root, ".dove/research"), { recursive: true });
  if (contents) {
    writeFile(root, ".dove/research/RESEARCH.md", contents);
    writeFile(root, ".dove/research/lessons/unknown.bin", contents);
  }
  const before = treeSnapshot(path.join(root, ".dove/research"));
  const guarded = researchReadGuard(root);
  assert.deepEqual(prepareResearchDefaults(root, guarded).entries, []);
  initializeProjectIntegration(root, { ...PACKAGE_OPTIONS, fsOps: guarded.fsOps });
  updateProjectIntegration(root, { ...PACKAGE_OPTIONS, fsOps: guarded.fsOps });
  assert.equal(updateProjectIntegration(root, { ...PACKAGE_OPTIONS, fsOps: guarded.fsOps }).status, "unchanged");
  assert.deepEqual(guarded.forbidden, []);
  assert.deepEqual(treeSnapshot(path.join(root, ".dove/research")), before);
  assert.equal(inspectProjectDoctor(root, PACKAGE_OPTIONS).setup.mode, "current", "Research readability must not determine integration setup actions.");
}
const absent = scratch();
assert.equal(inspectProjectDoctor(absent, PACKAGE_OPTIONS).setup.mode, "uninitialized");
writeFile(absent, ".dove/manifest.json", '{"schemaVersion":9,"manifestVersion":1}\n');
writeFile(absent, ".dove/research/RESEARCH.md", "# Preserved\n");
let before = treeSnapshot(absent);
assert.throws(() => updateDoveLifecycle(absent, PACKAGE_OPTIONS), /not initialized/u);
assert.deepEqual(treeSnapshot(absent), before, "An old marker does not authorize adoption or cleanup.");
assert.equal(inspectProjectDoctor(absent, PACKAGE_OPTIONS).setup.mode, "uninitialized");

const preservedRoot = scratch();
initializeProjectIntegration(preservedRoot, PACKAGE_OPTIONS);
const unknownPaths = [".dove/install/unknown.bin", ".dove/install/DOCTOR.md", ".dove/manifest.json", ".dove/research/RESEARCH.md", ".dove/reviews/preserved/review.json", ".dove/runs/preserved/run.jsonl", "scripts/old-runtime.mjs"];
for (const relativePath of unknownPaths) writeFile(preservedRoot, relativePath, "preserve unknown bytes\n");
const preserved = unknownPaths.map((relativePath) => [relativePath, fs.readFileSync(path.join(preservedRoot, relativePath))]);
const assertPreserved = () => {
  for (const [relativePath, bytes] of preserved) assert.deepEqual(fs.readFileSync(path.join(preservedRoot, relativePath)), bytes);
};
const qualityPath = ".dove/install/RESEARCH_QUALITY.md";
for (const reference of REFERENCES) {
  fs.appendFileSync(path.join(preservedRoot, reference.path), "local edit\n");
  const edited = assertDoctorReadOnly(preservedRoot);
  assert.deepEqual(edited.projectIntegration.drifted, [{ path: reference.path, selector: null }]);
  const update = updateProjectIntegration(preservedRoot, PACKAGE_OPTIONS);
  assert.deepEqual(update.replacedLocalEdits, [{ path: reference.path, selector: null }]);
  assert.equal(fs.readFileSync(path.join(preservedRoot, reference.path), "utf8"), reference.content);
  assertPreserved();
  for (const missing of [false, true]) {
    if (missing) fs.rmSync(path.join(preservedRoot, reference.path));
    else fs.appendFileSync(path.join(preservedRoot, reference.path), "local edit\n");
    const before = treeSnapshot(preservedRoot);
    const inspected = inspectProjectIntegration(preservedRoot, PACKAGE_OPTIONS);
    assert.equal(inspected.status, "needs-update");
    assert.deepEqual(treeSnapshot(preservedRoot), before, "Inspection must not write before explicit update.");
    const restored = updateProjectIntegration(preservedRoot, PACKAGE_OPTIONS);
    assert.deepEqual(restored.removedPaths, []);
    assert.deepEqual(restored.writtenPaths.sort(), [reference.path, INSTALLATION_MANIFEST_PATH].sort());
    assert.deepEqual(restored.replacedLocalEdits, missing ? [] : [{ path: reference.path, selector: null }]);
    assert.equal(fs.readFileSync(path.join(preservedRoot, reference.path), "utf8"), reference.content);
    assert.equal(inspectProjectDoctor(preservedRoot, PACKAGE_OPTIONS).setup.mode, "current");
    assertPreserved();
  }
}

const manifestPath = path.join(preservedRoot, INSTALLATION_MANIFEST_PATH);
const manifest = readJson(manifestPath);
for (const relativePath of [".dove/research/RESEARCH.md", ".dove/install/DOCTOR.md", ".dove/install/unknown.md", ".dove/install/manifest.json", ".dove/reviews/review.json", ".dove/runs/run.jsonl", ".dove", ".dove/install", ...REFERENCES.flatMap((entry) => [`${entry.path}/extra`, `${entry.path}.bak`, entry.path.toLowerCase()])]) {
  const invalid = structuredClone(manifest);
  invalid.managed.push({ path: relativePath, kind: "exclusive-file", selector: null, digest: "a".repeat(64) });
  assert.throws(() => validateProjectInstallationManifest(invalid, { hostIds: ["claude"] }), /must not manage/u);
}
for (const reference of REFERENCES) {
  for (const kind of ["json-fragment", "text-block", "exclusive-file"]) {
    const fragmented = structuredClone(manifest);
    Object.assign(fragmented.managed.find((entry) => entry.path === reference.path), { kind, selector: "/anything" });
    assert.throws(() => validateProjectInstallationManifest(fragmented, { hostIds: ["claude"] }), /one exclusive file/u);
  }
  const duplicated = structuredClone(manifest);
  duplicated.managed.push(structuredClone(duplicated.managed.find((entry) => entry.path === reference.path)));
  assert.throws(() => validateProjectInstallationManifest(duplicated, { hostIds: ["claude"] }), /must be unique/u);
  const root = scratch();
  writeFile(root, reference.path, "unowned reference customization\n");
  const before = treeSnapshot(root);
  assert.throws(() => initializeProjectIntegration(root, PACKAGE_OPTIONS), /installation directory is incomplete/u);
  assert.deepEqual(treeSnapshot(root), before, "Init must not claim or overwrite an incomplete installation's reference bytes.");
}
for (const modify of [
  (value) => { value.revision = "1.0"; },
  (value) => { value.revision = "3.0"; },
  (value) => { value.package.name = "foreign"; },
  (value) => { value.package.version = "99.0.0"; },
  (value) => { value.managed.push({ path: "scripts/old-runtime.mjs", kind: "exclusive-file", selector: null, digest: "a".repeat(64) }); },
  (value) => { value.managed.push({ path: ".claude/settings.json", kind: "json-fragment", selector: "/unknown", digest: "a".repeat(64) }); }
]) {
  const invalid = structuredClone(manifest);
  modify(invalid);
  writeJson(manifestPath, invalid);
  before = treeSnapshot(preservedRoot);
  assert.equal(inspectProjectDoctor(preservedRoot, PACKAGE_OPTIONS).projectIntegration.state, "blocked");
  assert.equal(inspectProjectDoctor(preservedRoot, PACKAGE_OPTIONS).setup.mode, "blocked");
  assert.throws(() => updateDoveLifecycle(preservedRoot, PACKAGE_OPTIONS));
  for (const source of ["startup", "clear", "compact", "resume"]) {
    const hook = cliHook(preservedRoot, "session-start", { hook_event_name: "SessionStart", source, cwd: preservedRoot });
    assert.equal(hook.status, 0, hook.stderr);
    // An unreadable manifest is reported read-only; a readable one with unknown entries keeps the context and adds a note.
    assert.match(JSON.parse(hook.stdout).systemMessage, /read-only|dove doctor/u);
  }
  // Compact and resume may refresh the derived user-originals summary; nothing else changes.
  const derived = /^\.dove\/install(?:$|\/USER_ORIGINALS\.md$|\/user-originals-index\.json$|\/activity-index\.json$|\/hook-state\.json$)/u;
  assert.deepEqual(treeSnapshot(preservedRoot).filter((entry) => !derived.test(entry.path)), before.filter((entry) => !derived.test(entry.path)));
}
writeJson(manifestPath, manifest);
const unknownOwnership = structuredClone(manifest);
unknownOwnership.managed.push({ path: "scripts/old-runtime.mjs", kind: "exclusive-file", selector: null, digest: "a".repeat(64) });
writeJson(manifestPath, unknownOwnership);
assert.throws(() => previewProjectUninstall(preservedRoot), /unknown ownership/u);
writeJson(manifestPath, manifest);
const hookRoot = scratch();
initializeProjectIntegration(hookRoot, PACKAGE_OPTIONS);
const other = scratch();
initializeProjectIntegration(other, PACKAGE_OPTIONS);
const mismatch = cliHook(hookRoot, "session-start", { hook_event_name: "SessionStart", cwd: other });
assert.match(JSON.parse(mismatch.stdout).systemMessage, /不属于声明的已初始化项目/u);

const missingResearch = scratch();
initializeProjectIntegration(missingResearch, PACKAGE_OPTIONS);
if (fs.existsSync(path.join(missingResearch, ".dove/research"))) {
  fs.renameSync(path.join(missingResearch, ".dove/research"), path.join(SCRATCH_ROOT, `${path.basename(missingResearch)}-preserved-research`));
}
updateProjectIntegration(missingResearch, PACKAGE_OPTIONS);
assert.equal(updateProjectIntegration(missingResearch, PACKAGE_OPTIONS).status, "unchanged");
assert.equal(fs.existsSync(path.join(missingResearch, ".dove/research")), false, "Only init may bootstrap research.");
const symlinkRoot = scratch();
const outside = scratch();
writeFile(outside, "quality.md", "unowned external material\n");
fs.mkdirSync(path.join(symlinkRoot, ".dove/install"), { recursive: true });
fs.symlinkSync(path.join(outside, "quality.md"), path.join(symlinkRoot, qualityPath));
before = treeSnapshot(symlinkRoot);
assert.throws(() => initializeProjectIntegration(symlinkRoot, PACKAGE_OPTIONS));
assert.deepEqual(treeSnapshot(symlinkRoot), before);
assert.equal(fs.readFileSync(path.join(outside, "quality.md"), "utf8"), "unowned external material\n");
const conflictRoot = scratch();
writeFile(conflictRoot, ".claude/agents/dove.md", "unowned customization\n");
before = treeSnapshot(conflictRoot);
assert.throws(() => initializeProjectIntegration(conflictRoot, PACKAGE_OPTIONS), /conflicting content/u);
assert.deepEqual(treeSnapshot(conflictRoot), before);
const malformedRoot = scratch();
writeFile(malformedRoot, INSTALLATION_MANIFEST_PATH, "{broken");
before = treeSnapshot(malformedRoot);
assert.equal(inspectProjectDoctor(malformedRoot, PACKAGE_OPTIONS).setup.mode, "blocked");
assert.throws(() => updateDoveLifecycle(malformedRoot, PACKAGE_OPTIONS));
assert.deepEqual(treeSnapshot(malformedRoot), before);
const driftDoctor = inspectProjectDoctor(doctorRoot, {
  ...PACKAGE_OPTIONS,
  inspectCurrentIntegration: () => { throw new Error("ownership drift"); }
});
assert.equal(driftDoctor.projectIntegration.state, "blocked");
assert.equal(driftDoctor.setup.mode, "blocked");

// Native Codex uses the same lifecycle and transaction planner, but owns only
// delimited text inside its shared instructions/TOML and its two hook entries.
const codexOptions = { ...PACKAGE_OPTIONS, env: CLI_ENV };
const codexRoot = scratch();
const codexUserInstructions = "# Project instructions\r\n保留用户正文和原来的末尾字节";
const codexUserConfig = '# User configuration stays byte-for-byte\nmodel = "user-model"\n\n[profiles.research]\nmodel = "profile-model"\n\n[mcp_servers.other]\ncommand = "user-server"';
const codexUserHook = { hooks: [{ type: "command", command: "user-hook" }] };
const codexUserHooks = { hooks: { SessionStart: [codexUserHook], UserPromptSubmit: [{ hooks: [{ type: "command", command: "dove hook user-prompt-submit --host claude" }] }], Stop: [codexUserHook], PostToolUse: [codexUserHook] }, userSetting: true };
writeFile(codexRoot, CODEX_INSTRUCTIONS_PATH, codexUserInstructions);
writeFile(codexRoot, CODEX_CONFIG_PATH, codexUserConfig);
writeJson(path.join(codexRoot, CODEX_HOOKS_PATH), codexUserHooks);
const codexInit = initializeProjectIntegration(codexRoot, { ...codexOptions, hosts: ["codex"] });
assert.equal(codexInit.manifest.revision, "2.0");
assert.equal(codexInit.manifest.managed.filter((entry) => entry.kind === "text-block").length, 5);
assert.equal(codexInit.writtenPaths.filter((file) => file === CODEX_CONFIG_PATH).length, 1, "two MCP blocks and the status line share one file transaction");
assert.deepEqual(parseToml(fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8")).tui.status_line, CODEX_STATUS_LINE);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH), "utf8").startsWith(codexUserInstructions), true);
{
  // The resident manual must sit before the first table; everything else of the user's stays byte-for-byte.
  const installed = fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8");
  assert.equal(installed.startsWith('# User configuration stays byte-for-byte\nmodel = "user-model"\n\n'), true);
  assert.equal(installed.indexOf("# dove:developer_instructions:begin") < installed.indexOf("[profiles.research]"), true);
  let stripped = installed;
  for (const entry of codexInit.manifest.managed.filter((item) => item.kind === "text-block" && item.path === CODEX_CONFIG_PATH)) stripped = replaceCodexTextBlock(stripped, entry, null);
  // The [tui] header Dove adds for its status line when the user has none sits outside the block.
  assert.equal(stripped, `${codexUserConfig}\n[tui]\n`);
  assert.equal(parseToml(installed).model, "user-model");
  assert.match(parseToml(installed).developer_instructions, /# Dove 操作说明/u);
}
const codexResources = resourcesForHosts(["codex"]);
for (const resource of codexResources.filter((entry) => entry.kind === "text-block")) {
  assert.equal(resource.content.startsWith("\n"), true);
  assert.equal(codexInit.manifest.managed.find((entry) => entry.selector === resource.selector).digest, crypto.createHash("sha256").update(resource.content).digest("hex"));
}
const installedCodexHooks = readJson(path.join(codexRoot, CODEX_HOOKS_PATH));
assert.deepEqual(installedCodexHooks.hooks.PostToolUse, codexUserHooks.hooks.PostToolUse);
for (const event of ["SessionStart", "UserPromptSubmit", "Stop"]) {
  assert.deepEqual(installedCodexHooks.hooks[event].slice(0, -1), codexUserHooks.hooks[event]);
  assert.equal(installedCodexHooks.hooks[event].at(-1).hooks[0].command.endsWith(" --host codex"), true);
  assert.equal(Object.hasOwn(installedCodexHooks.hooks[event].at(-1).hooks[0], "timeout"), false);
}
let codexBefore = treeSnapshot(codexRoot);
assert.equal(inspectProjectIntegration(codexRoot, codexOptions).status, "current");
assert.equal(updateProjectIntegration(codexRoot, codexOptions).status, "unchanged");
assert.deepEqual(updateProjectIntegration(codexRoot, codexOptions).changedPaths, []);
assert.deepEqual(treeSnapshot(codexRoot), codexBefore, "repeated update leaves all shared bytes and mtimes unchanged");

const codexInstructions = codexResources.find((entry) => entry.selector === CODEX_INSTRUCTIONS_SELECTOR);
const codexStatusLine = codexResources.find((entry) => entry.selector === CODEX_STATUS_LINE_SELECTOR);
for (const originalConfig of [
  '[tui]\nnotifications = false\n[profiles.user]\nmodel = "keep"\n',
  'model = "keep"\n["tui"] # quoted table, no final newline\nnotifications = false'
]) {
  const root = scratch();
  writeFile(root, CODEX_CONFIG_PATH, originalConfig);
  const initialized = initializeProjectIntegration(root, { ...codexOptions, hosts: ["codex"] });
  const installed = fs.readFileSync(path.join(root, CODEX_CONFIG_PATH), "utf8");
  assert.equal(parseToml(installed).tui.notifications, false, "status line installation keeps neighboring tui keys");
  assert.deepEqual(parseToml(installed).tui.status_line, CODEX_STATUS_LINE);
  assert.equal(findCodexTextBlock(installed, codexStatusLine).content, codexStatusLine.content);
  assert.equal(initialized.manifest.managed.find((entry) => entry.selector === CODEX_STATUS_LINE_SELECTOR).digest, codexStatusLine.digest, "all insertion positions own the same canonical bytes and digest");
  assert.equal(initialized.writtenPaths.filter((file) => file === CODEX_CONFIG_PATH).length, 1);
  let outside = installed;
  for (const resource of codexResources.filter((entry) => entry.path === CODEX_CONFIG_PATH)) outside = replaceCodexTextBlock(outside, resource, null);
  assert.equal(outside, originalConfig, "only delimited blocks change an existing tui document");
}
for (const originalConfig of ['tui = { notifications = false }\n', 'tui.notifications = false\n']) {
  const root = scratch();
  writeFile(root, CODEX_CONFIG_PATH, originalConfig);
  const before = treeSnapshot(root);
  assert.throws(() => initializeProjectIntegration(root, { ...codexOptions, hosts: ["codex"] }), /conflicting content.*no legal TOML insertion/u);
  assert.deepEqual(treeSnapshot(root), before, "inline and root-dotted tui without a legal key-only insertion reject the entire transaction");
}
for (const statusLine of ['"custom-user-value"', "[]", JSON.stringify(CODEX_STATUS_LINE)]) {
  const root = scratch();
  const originalConfig = `[tui]\nnotifications = false\nstatus_line = ${statusLine}\n`;
  writeFile(root, CODEX_CONFIG_PATH, originalConfig);
  const initialized = initializeProjectIntegration(root, { ...codexOptions, hosts: ["codex"] });
  assert.equal(initialized.manifest.managed.some((entry) => entry.selector === CODEX_STATUS_LINE_SELECTOR), false, "any preexisting status_line stays unowned, including [] and Dove's exact default");
  const installed = fs.readFileSync(path.join(root, CODEX_CONFIG_PATH), "utf8");
  let outside = installed;
  for (const resource of codexResources.filter((entry) => entry.path === CODEX_CONFIG_PATH)) outside = replaceCodexTextBlock(outside, resource, null);
  assert.equal(outside, originalConfig, "the user's own lines stay byte-for-byte around Dove's blocks");
  assert.deepEqual(parseToml(installed).tui, parseToml(originalConfig).tui);
  assert.equal(updateProjectIntegration(root, codexOptions).status, "unchanged");
  assert.deepEqual(updateProjectIntegration(root, codexOptions).changedPaths, []);
  assert.equal(fs.readFileSync(path.join(root, CODEX_CONFIG_PATH), "utf8"), installed);
}
const codexExa = codexResources.find((entry) => entry.kind === "text-block" && CODEX_TEXT_BLOCKS[entry.selector].tomlTable === "exa");
const codexCanonicalInstructions = fs.readFileSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH), "utf8");
const codexCanonicalConfig = fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8");
writeFile(codexRoot, CODEX_INSTRUCTIONS_PATH, codexCanonicalInstructions.replace(CODEX_TEXT_BLOCKS[CODEX_INSTRUCTIONS_SELECTOR].end, `Local guidance edit\n${CODEX_TEXT_BLOCKS[CODEX_INSTRUCTIONS_SELECTOR].end}`));
writeFile(codexRoot, CODEX_CONFIG_PATH, codexCanonicalConfig
  .replace(codexExa.content, codexExa.content.replace(JSON.stringify(CODEX_MCP_SERVERS.exa.url), '"https://local.invalid/mcp"'))
  .replace(codexStatusLine.content, codexStatusLine.content.replace('"current-dir"', '"version"')));
codexBefore = treeSnapshot(codexRoot);
const codexEdits = [{ path: CODEX_CONFIG_PATH, selector: codexExa.selector }, { path: CODEX_CONFIG_PATH, selector: CODEX_STATUS_LINE_SELECTOR }, { path: CODEX_INSTRUCTIONS_PATH, selector: CODEX_INSTRUCTIONS_SELECTOR }];
assert.deepEqual(inspectProjectIntegration(codexRoot, codexOptions).skippedLocalEdits, codexEdits);
assert.deepEqual(syncProjectIntegration(codexRoot, codexOptions).skippedLocalEdits, codexEdits);
assert.deepEqual(treeSnapshot(codexRoot), codexBefore, "automatic sync keeps locally edited blocks and their old ownership digests");
assert.throws(() => previewProjectUninstall(codexRoot), /ownership drift/u);
assert.deepEqual(updateProjectIntegration(codexRoot, codexOptions).replacedLocalEdits, codexEdits);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH), "utf8"), codexCanonicalInstructions);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8"), codexCanonicalConfig);
fs.rmSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH));
assert.deepEqual(syncProjectIntegration(codexRoot, codexOptions).skippedLocalEdits, [codexEdits.at(-1)]);
assert.equal(fs.existsSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH)), false);
updateProjectIntegration(codexRoot, codexOptions);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_INSTRUCTIONS_PATH), "utf8"), codexInstructions.content, "explicit update restores the missing block without recreating deleted user prose");

for (const unsafeConfig of [
  codexCanonicalConfig.replace(codexExa.content, `${codexExa.content}user_tail_key = "belongs to user, not Dove"\n`),
  codexCanonicalConfig.replace(CODEX_TEXT_BLOCKS[codexExa.selector].end, `[profiles.outside]\nmodel = "user"\n${CODEX_TEXT_BLOCKS[codexExa.selector].end}`),
  codexCanonicalConfig.replace(CODEX_TEXT_BLOCKS[CODEX_STATUS_LINE_SELECTOR].end, `notifications = false\n${CODEX_TEXT_BLOCKS[CODEX_STATUS_LINE_SELECTOR].end}`)
]) {
  writeFile(codexRoot, CODEX_CONFIG_PATH, unsafeConfig);
  codexBefore = treeSnapshot(codexRoot);
  for (const operation of [
    () => inspectProjectIntegration(codexRoot, codexOptions),
    () => updateProjectIntegration(codexRoot, codexOptions),
    () => previewProjectUninstall(codexRoot)
  ]) assert.throws(operation, /block boundary|only its own|boundaries/u);
  assert.deepEqual(treeSnapshot(codexRoot), codexBefore, "unsafe TOML ownership boundaries never authorize a write");
}
const codexMissingStatusLine = replaceCodexTextBlock(codexCanonicalConfig, codexStatusLine, null);
writeFile(codexRoot, CODEX_CONFIG_PATH, codexMissingStatusLine);
assert.deepEqual(syncProjectIntegration(codexRoot, codexOptions).skippedLocalEdits, [{ path: CODEX_CONFIG_PATH, selector: CODEX_STATUS_LINE_SELECTOR }]);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8"), codexMissingStatusLine, "automatic sync keeps an intentionally removed owned status line missing");
updateProjectIntegration(codexRoot, codexOptions);
assert.equal(fs.readFileSync(path.join(codexRoot, CODEX_CONFIG_PATH), "utf8"), codexCanonicalConfig, "explicit update restores the missing status line with the same canonical block");
const changedInstructions = { ...codexInstructions, content: codexInstructions.content.replace(CODEX_TEXT_BLOCKS[CODEX_INSTRUCTIONS_SELECTOR].end, `Updated package guidance\n${CODEX_TEXT_BLOCKS[CODEX_INSTRUCTIONS_SELECTOR].end}`) };
changedInstructions.digest = crypto.createHash("sha256").update(changedInstructions.content).digest("hex");
const textUpgrade = planTextBlocks(codexRoot, CODEX_INSTRUCTIONS_PATH, [changedInstructions], [codexInstructions]);
assert.equal(textUpgrade.entry.content, changedInstructions.content);
assert.equal(textUpgrade.entry.expectedState.sha256, codexInstructions.digest, "shared text plans use existing whole-file optimistic concurrency checks");

const unownedCodexRoot = scratch();
const [searchName] = Object.keys(CODEX_MCP_SERVERS);
const codexUnownedConfig = `# Same servers and an explicit empty status line; not Dove-owned\nmodel = "keep"\ntui.status_line = []\nmcp_servers."${searchName}".command = ${JSON.stringify(CODEX_MCP_SERVERS[searchName].command)}\nmcp_servers."${searchName}".args = ${JSON.stringify(CODEX_MCP_SERVERS[searchName].args)}\nmcp_servers.exa.url = ${JSON.stringify(CODEX_MCP_SERVERS.exa.url)}\n`;
writeFile(unownedCodexRoot, CODEX_CONFIG_PATH, codexUnownedConfig);
const unownedCodexInit = initializeProjectIntegration(unownedCodexRoot, { ...codexOptions, hosts: ["codex"] });
// The servers and status line stay the user's; only the resident manual, which the user does not set, becomes Dove's.
assert.deepEqual(unownedCodexInit.manifest.managed.filter((entry) => entry.path === CODEX_CONFIG_PATH).map((entry) => entry.selector), ["/developer_instructions"]);
assert.equal(updateProjectIntegration(unownedCodexRoot, codexOptions).status, "unchanged");
assert.equal(updateProjectIntegration(unownedCodexRoot, codexOptions).changedPaths.includes(CODEX_CONFIG_PATH), false);
{
  const installed = fs.readFileSync(path.join(unownedCodexRoot, CODEX_CONFIG_PATH), "utf8");
  const developer = codexResources.find((entry) => entry.selector === "/developer_instructions");
  assert.equal(replaceCodexTextBlock(installed, developer, null), codexUnownedConfig);
  assert.deepEqual(parseToml(installed).mcp_servers, parseToml(codexUnownedConfig).mcp_servers);
}

for (const originalConfig of [
  '[mcp_servers."exa"]\nurl = "https://different.invalid"\n',
  'mcp_servers."exa".url = "https://different.invalid"\n',
  '[mcp_servers]\nexa = { url = "https://different.invalid" }\n',
  '[mcp_servers.exa]\nurl = "a"\n[mcp_servers."exa"]\nurl = "b"\n'
]) {
  const root = scratch();
  writeFile(root, CODEX_CONFIG_PATH, originalConfig);
  const before = treeSnapshot(root);
  assert.throws(() => initializeProjectIntegration(root, { ...codexOptions, hosts: ["codex"] }), /conflicting content|Invalid TOML/u);
  assert.deepEqual(treeSnapshot(root), before, "quoted/dotted same-name servers and ambiguous TOML are never bypassed by marker insertion");
}

console.log(JSON.stringify({ status: "passed", scratch: SCRATCH_ROOT, retainedFixtures: roots, sessionFactsCli: "bin/dove.mjs", checks: ["read-only SessionStart", "doctor/setup states", "explicit lifecycle", "opaque research bootstrap", "exact quality and author preferences ownership", "legacy and unknown preservation", "Codex shared-text/hooks lifecycle", "Codex TOML ownership and semantic boundaries"] }, null, 2));
