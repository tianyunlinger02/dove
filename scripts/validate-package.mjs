#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { MANAGED_PACKAGE_PATHS, PACKAGE_BRAND_PATHS, PACKAGE_LEGAL_PATHS } from "../src/core/command-manifest.mjs";
import { parse as parseToml } from "smol-toml";
import { CODEX_MCP_SERVERS, CODEX_STATUS_LINE } from "../src/core/codex-integration.mjs";
import { resourcesForHosts } from "../src/core/project-installation-resources.mjs";
import { renderDoveCollaboratorReference, renderDoveResearchQualityReference } from "../src/core/dove-research-contract.mjs";
import { renderDoveAuthorPreferencesReference } from "../src/core/dove-author-preferences.mjs";
import { resolveTempWorkspaceBase } from "./temp-workspace.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const { values } = parseArgs({ options: { "output-dir": { type: "string", multiple: true } } });
const directories = values["output-dir"];
assert.ok(directories === undefined || (directories.length === 1 && directories[0].trim()), "Use --output-dir once with a nonempty directory.");
const outputDir = directories ? path.resolve(directories[0]) : null;
if (outputDir) {
  if (fs.existsSync(outputDir)) assert.ok(fs.statSync(outputDir).isDirectory(), "--output-dir must be a directory.");
  assert.equal(fs.existsSync(path.join(outputDir, `${packageJson.name}-${packageJson.version}.tgz`)), false, "The output package already exists; choose a new output directory.");
}
let validationEnv = process.env;

function spawnChecked(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...options, env: { ...validationEnv, ...options.env } });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result;
}

function realPackagePack(tempRoot) {
  const packed = spawnChecked("npm", ["pack", ROOT, "--json", "--ignore-scripts"], { cwd: tempRoot });
  const parsed = JSON.parse(packed.stdout);
  assert.equal(Array.isArray(parsed), true, "npm pack --json must return an array");
  assert.equal(parsed.length, 1, "npm pack must produce exactly one tarball");
  const pack = parsed[0];
  const tarball = path.join(tempRoot, pack.filename);
  assert.equal(fs.existsSync(tarball), true, `real npm pack tarball missing: ${tarball}`);
  assert.equal(path.dirname(fs.realpathSync.native(tarball)), fs.realpathSync.native(tempRoot), "npm pack tarball must stay in its validation workspace");
  return { pack, tarball };
}

function assertPackedFiles(pack) {
  assert.equal(pack.name, packageJson.name);
  assert.equal(pack.version, packageJson.version);
  assert.equal(pack.filename, `${packageJson.name}-${packageJson.version}.tgz`);
  const expectedFiles = [...MANAGED_PACKAGE_PATHS, ...PACKAGE_LEGAL_PATHS, "package.json"].sort();
  assert.deepEqual(pack.files.map((file) => file.path).sort(), expectedFiles);
}

function initInstallProject(projectRoot) {
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, "package.json"), JSON.stringify({ private: true, type: "module" }, null, 2));
}

function installPackedPackage(tarball, installRoot) {
  initInstallProject(installRoot);
  spawnChecked("npm", ["install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", tarball], { cwd: installRoot });
  const installedPackageJsonPath = path.join(installRoot, "node_modules", packageJson.name, "package.json");
  const installedPackageJson = JSON.parse(fs.readFileSync(installedPackageJsonPath, "utf8"));
  assert.equal(installedPackageJson.name, packageJson.name);
  assert.equal(installedPackageJson.version, packageJson.version);
  const installedPackageRoot = path.dirname(installedPackageJsonPath);
  for (const relativePath of [...PACKAGE_LEGAL_PATHS, ...PACKAGE_BRAND_PATHS]) {
    assert.equal(digestFile(path.join(installedPackageRoot, relativePath)), digestFile(path.join(ROOT, relativePath)), `installed package file must match source: ${relativePath}`);
  }
  for (const packageName of ["@inquirer", "esbuild"]) {
    assert.equal(fs.existsSync(path.join(installRoot, "node_modules", packageName)), false, `--omit=dev install must not install ${packageName}`);
  }
  const installedPackageNames = fs.readdirSync(path.join(installRoot, "node_modules")).filter((entry) => !entry.startsWith("."));
  assert.deepEqual(installedPackageNames, [packageJson.name], "--omit=dev install must install only the package itself");
  return path.join(installRoot, "node_modules", ".bin", process.platform === "win32" ? "dove.cmd" : "dove");
}

function assertInstalledCli(installedBin, cwd) {
  const version = spawnChecked(installedBin, ["--version"], { cwd });
  assert.equal(version.stdout.trim(), packageJson.version);
  const help = spawnChecked(installedBin, ["--help"], { cwd });
  assert.match(help.stdout, /^dove\n/u);
  assert.match(help.stdout, /dove --version/u);
  assert.match(help.stdout, /dove init \[--project <dir>\]/u);
  assert.match(help.stdout, /CLI 管理项目接入、诊断、面板和论文追踪/u);
}

function expectedReferences() {
  return [
    [".dove/install/AUTHOR_PREFERENCES.md", renderDoveAuthorPreferencesReference()],
    [".dove/install/AUTHOR_PREFERENCES_FULL.md", fs.readFileSync(path.join(ROOT, "docs/AUTHOR_PREFERENCES.md"), "utf8")],
    [".dove/install/COLLABORATOR.md", renderDoveCollaboratorReference()],
    [".dove/install/RESEARCH_QUALITY.md", renderDoveResearchQualityReference()],
    [".dove/install/TOPIC_CRITERIA.md", fs.readFileSync(path.join(ROOT, "docs/TOPIC_CRITERIA.md"), "utf8")]
  ].map(([relativePath, content]) => ({ path: relativePath, content: `${content.trimEnd()}\n` })).sort((left, right) => left.path.localeCompare(right.path));
}

function assertPackagedReferences(packageRoot) {
  assert.deepEqual(fs.readFileSync(path.join(packageRoot, "docs/AUTHOR_PREFERENCES.md")), fs.readFileSync(path.join(ROOT, "docs/AUTHOR_PREFERENCES.md")));
  for (const host of ["claude", "codex"]) {
    for (const reference of expectedReferences()) {
      assert.equal(fs.readFileSync(path.join(packageRoot, "package-resources/hosts", host, reference.path), "utf8"), reference.content, `Packed ${host} reference must preserve its canonical summary or full text: ${reference.path}`);
    }
  }
}

function assertReferenceInstallation(executable, projectRoot, hosts) {
  initInstallProject(projectRoot);
  fs.mkdirSync(path.join(projectRoot, ".git"));
  const initialized = spawnChecked(process.execPath, [executable, "init", "--project", projectRoot, "--host", hosts.join(","), "--json"], { cwd: projectRoot });
  assert.equal(JSON.parse(initialized.stdout).status, "initialized");
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, ".dove/install/manifest.json"), "utf8"));
  assert.deepEqual(manifest.hosts, hosts);
  const references = expectedReferences();
  assert.deepEqual(manifest.managed.filter((entry) => references.some((reference) => reference.path === entry.path)), references.map((reference) => ({
    path: reference.path, kind: "exclusive-file", selector: null,
    digest: crypto.createHash("sha256").update(reference.content).digest("hex")
  })));
  for (const resource of resourcesForHosts(hosts).filter((entry) => entry.kind === "exclusive-file")) {
    assert.equal(fs.readFileSync(path.join(projectRoot, resource.path), "utf8"), resource.content, `Installed ${hosts.join(",")} resource must match its canonical renderer: ${resource.path}`);
  }
  const before = snapshotDirectory(projectRoot);
  const updated = spawnChecked(process.execPath, [executable, "update", "--project", projectRoot, "--json"], { cwd: projectRoot });
  assert.equal(JSON.parse(updated.stdout).status, "unchanged");
  assert.deepEqual(snapshotDirectory(projectRoot), before, "Current installed references must not need an update.");
}

function assertCodexConsumer(executable, projectRoot) {
  initInstallProject(projectRoot);
  fs.mkdirSync(path.join(projectRoot, ".git"));
  fs.mkdirSync(path.join(projectRoot, ".codex"));
  const instructions = "# Project instructions\nKeep the existing research intact.\n";
  const config = 'model_reasoning_effort = "high"\n\n[mcp_servers.custom]\ncommand = "custom-server"\n';
  const userHooks = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "custom-context" }] }] } };
  fs.writeFileSync(path.join(projectRoot, "AGENTS.md"), instructions);
  fs.writeFileSync(path.join(projectRoot, ".codex/config.toml"), config);
  fs.writeFileSync(path.join(projectRoot, ".codex/hooks.json"), JSON.stringify(userHooks));
  const cli = (command, args = []) => JSON.parse(spawnChecked(process.execPath, [executable, command, "--project", projectRoot, ...args, "--json"], { cwd: projectRoot }).stdout);
  assert.equal(cli("init", ["--host", "codex"]).status, "initialized");
  const installedConfig = JSON.parse(JSON.stringify(parseToml(fs.readFileSync(path.join(projectRoot, ".codex/config.toml"), "utf8"))));
  assert.match(installedConfig.developer_instructions, /# Dove 操作说明/u, "the bundled package carries the resident manual");
  delete installedConfig.developer_instructions;
  assert.deepEqual(installedConfig, { model_reasoning_effort: "high", mcp_servers: { custom: { command: "custom-server" }, ...CODEX_MCP_SERVERS }, tui: { status_line: CODEX_STATUS_LINE } });
  for (const name of ["dove", "dove-mentor", "dove-check", "dove-dreamer"]) {
    assert.equal(parseToml(fs.readFileSync(path.join(projectRoot, `.codex/agents/${name}.toml`), "utf8")).name, name);
  }
  const skill = path.join(projectRoot, ".agents/skills/dove-review/SKILL.md");
  const skillBytes = fs.readFileSync(skill);
  assert.equal(cli("update").status, "unchanged");
  assert.equal(cli("update", ["--host", "pi"]).status, "updated");
  assert.equal(fs.readFileSync(path.join(projectRoot, "AGENTS.md"), "utf8"), instructions);
  assert.equal(fs.readFileSync(path.join(projectRoot, ".codex/config.toml"), "utf8"), `${config}\n[tui]\n`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(projectRoot, ".codex/hooks.json"), "utf8")), userHooks);
  assert.deepEqual(fs.readFileSync(skill), skillBytes, "switching from Codex to pi keeps their shared Skill");
  assert.equal(fs.existsSync(path.join(projectRoot, ".pi/extensions/dove/index.ts")), true, "pi gets its Dove extension");
  assert.equal(cli("update", ["--host", "codex,pi"]).status, "updated");
  const research = path.join(projectRoot, ".dove/research/IDENTITY.md");
  fs.mkdirSync(path.dirname(research), { recursive: true });
  fs.writeFileSync(research, "Mainline: preserve researcher record across uninstall\n");
  const researchBytes = fs.readFileSync(research);
  assert.equal(cli("uninstall").action, "uninstall", "JSON uninstall only previews the consumer's owned resources");
  assert.equal(fs.existsSync(path.join(projectRoot, ".dove/install/manifest.json")), true);
  runPtyCommand(executable, projectRoot, "uninstall");
  assert.equal(fs.existsSync(path.join(projectRoot, ".dove/install/manifest.json")), false);
  assert.equal(fs.existsSync(skill), false);
  assert.equal(fs.existsSync(path.join(projectRoot, ".codex/agents/dove.toml")), false);
  assert.equal(fs.readFileSync(path.join(projectRoot, "AGENTS.md"), "utf8"), instructions);
  assert.equal(fs.readFileSync(path.join(projectRoot, ".codex/config.toml"), "utf8"), `${config}\n[tui]\n`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(projectRoot, ".codex/hooks.json"), "utf8")), userHooks);
  assert.deepEqual(fs.readFileSync(research), researchBytes);
}

function digestFile(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function snapshotDirectory(root) {
  const entries = [];
  function visit(directory, prefix) {
    for (const dirent of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const relativePath = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      const absolutePath = path.join(directory, dirent.name);
      if (dirent.isSymbolicLink()) {
        entries.push({ path: relativePath, type: "symlink", target: fs.readlinkSync(absolutePath) });
      } else if (dirent.isDirectory()) {
        entries.push({ path: relativePath, type: "directory" });
        visit(absolutePath, relativePath);
      } else if (dirent.isFile()) {
        const stat = fs.statSync(absolutePath);
        entries.push({ path: relativePath, type: "file", mode: stat.mode & 0o7777, size: stat.size, sha256: digestFile(absolutePath) });
      } else {
        entries.push({ path: relativePath, type: "other" });
      }
    }
  }
  visit(root, "");
  return entries;
}

function runPtyCommand(installedBin, projectRoot, command = "") {
  const script = String.raw`
import json
import os
import pty
import select
import signal
import sys
import time

installed_bin = sys.argv[1]
project_root = sys.argv[2]
command = sys.argv[3]
node = sys.argv[4]
keys = b"y\r" if command else b"\x1b[B\x1b[B\r"
ready = "确认从当前项目卸载 Dove".encode("utf-8") if command else "退出".encode("utf-8")
env = os.environ.copy()
env["NO_COLOR"] = "1"
env["TERM"] = env.get("TERM") or "xterm-256color"

pid, fd = pty.fork()
if pid == 0:
    os.chdir(project_root)
    os.execvpe(node, [node, installed_bin] + ([command, "--project", project_root] if command else []), env)

output = b""
sent = False
exit_code = None
deadline = time.time() + 15
try:
    while time.time() < deadline:
        readable, _, _ = select.select([fd], [], [], 0.05)
        if readable:
            try:
                chunk = os.read(fd, 8192)
            except OSError:
                chunk = b""
            if chunk:
                output += chunk
                if (not sent) and ready in output:
                    time.sleep(0.1)
                    os.write(fd, keys)
                    sent = True
            else:
                break
        child, status = os.waitpid(pid, os.WNOHANG)
        if child == pid:
            exit_code = os.waitstatus_to_exitcode(status)
            break
    if exit_code is None and not sent:
        os.write(fd, keys)
        sent = True
        wait_deadline = time.time() + 5
        while time.time() < wait_deadline:
            readable, _, _ = select.select([fd], [], [], 0.05)
            if readable:
                try:
                    chunk = os.read(fd, 8192)
                except OSError:
                    chunk = b""
                if chunk:
                    output += chunk
            child, status = os.waitpid(pid, os.WNOHANG)
            if child == pid:
                exit_code = os.waitstatus_to_exitcode(status)
                break
    if exit_code is None:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        time.sleep(0.2)
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            _, status = os.waitpid(pid, 0)
            exit_code = os.waitstatus_to_exitcode(status)
        except ChildProcessError:
            exit_code = 124
finally:
    try:
        os.close(fd)
    except OSError:
        pass

print(json.dumps({"exitCode": exit_code, "sentExitKeys": sent, "output": output.decode("utf-8", "replace")}))
`;
  const result = spawnChecked("python3", ["-I", "-c", script, installedBin, projectRoot, command, process.execPath], { cwd: projectRoot, timeout: 30000 });
  const smoke = JSON.parse(result.stdout);
  assert.equal(smoke.sentExitKeys, true, "PTY smoke did not send the bare menu exit selection");
  assert.equal(smoke.exitCode, 0, smoke.output);
  if (!command) {
    assert.match(smoke.output, /退出/u, "PTY smoke must render the exit choice");
    assert.match(smoke.output, /未修改任何文件/u, "PTY smoke must exit without modifying files");
  }
  return smoke;
}

function assertPtyBareMenuExit(installedBin, projectRoot) {
  fs.mkdirSync(projectRoot, { recursive: true });
  const before = snapshotDirectory(projectRoot);
  const smoke = runPtyCommand(installedBin, projectRoot);
  const after = snapshotDirectory(projectRoot);
  assert.deepEqual(after, before, "bare dove PTY menu exit must not write to the synthetic project");
  return smoke;
}

// The installed CLI's doctor finds its own package, not its parent or the target project, and writes nothing.
function assertInstalledDoctor(executable, project, packageRoot) {
  const before = snapshotDirectory(project);
  const result = spawnSync(process.execPath, [executable, "doctor", "--json", "--project", project], { encoding: "utf8", cwd: project, env: validationEnv });
  const doctor = JSON.parse(result.stdout);
  assert.equal(fs.realpathSync(doctor.userCli.package.root), fs.realpathSync(packageRoot));
  assert.equal(doctor.userCli.healthy, true);
  assert.deepEqual(doctor.userCli.missing, []);
  assert.deepEqual(snapshotDirectory(project), before, "Doctor must remain read-only");
}

const tempBase = resolveTempWorkspaceBase();
fs.mkdirSync(tempBase, { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(tempBase, "run-"));
validationEnv = {
  ...process.env,
  HOME: path.join(tempRoot, "home"),
  XDG_CONFIG_HOME: path.join(tempRoot, "config"),
  npm_config_prefix: path.join(tempRoot, "prefix"),
  npm_config_cache: path.join(tempRoot, "cache"),
  npm_config_userconfig: path.join(tempRoot, "npmrc"),
  npm_config_globalconfig: path.join(tempRoot, "global-npmrc")
};
let report;
let exportedPath = null;
try {
  try {
    if (outputDir) {
      const relative = path.relative(tempRoot, outputDir);
      assert.ok(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "--output-dir must be outside the temporary validation workspace.");
    }
    const { pack, tarball } = realPackagePack(tempRoot);
    assertPackedFiles(pack);
    const installRoot = path.join(tempRoot, "install-project");
    const installedBin = installPackedPackage(tarball, installRoot);
    assertInstalledCli(installedBin, installRoot);
    const syntheticProject = path.join(tempRoot, "synthetic-project");
    fs.mkdirSync(path.join(syntheticProject, ".git"), { recursive: true });
    const smoke = assertPtyBareMenuExit(installedBin, syntheticProject);
    const installedRoot = path.join(installRoot, "node_modules", packageJson.name);
    assertInstalledDoctor(path.join(installedRoot, "bin/dove-package.mjs"), syntheticProject, installedRoot);
    assertPackagedReferences(installedRoot);
    const standaloneRoot = path.join(tempRoot, "standalone");
    fs.mkdirSync(standaloneRoot);
    const standaloneBin = path.join(standaloneRoot, "dove-package.mjs");
    fs.copyFileSync(path.join(installedRoot, "bin/dove-package.mjs"), standaloneBin);
    assert.deepEqual(fs.readdirSync(standaloneRoot), ["dove-package.mjs"], "Standalone init must work without docs, package resources, or source modules alongside the bundle.");
    for (const hosts of [["claude"], ["codex"], ["pi"], ["dsh"]]) {
      assertReferenceInstallation(path.join(installedRoot, "bin/dove-package.mjs"), path.join(tempRoot, `packed-${hosts.join("-")}`), hosts);
      assertReferenceInstallation(standaloneBin, path.join(tempRoot, `standalone-${hosts.join("-")}`), hosts);
    }
    assertCodexConsumer(path.join(installedRoot, "bin/dove-package.mjs"), path.join(tempRoot, "packed-codex-lifecycle"));
    assertCodexConsumer(standaloneBin, path.join(tempRoot, "standalone-codex-lifecycle"));
    report = { status: "passed", codexConsumers: "tarball and standalone init/update/switch/uninstall", packed: pack.filename, installedVersion: packageJson.version, references: "full canonical resources for Claude, Codex, pi and dsh from tarball and standalone init/update", ptyBareMenuExit: { exitCode: smoke.exitCode, zeroProjectWrites: true } };
    if (outputDir) {
      fs.mkdirSync(outputDir, { recursive: true });
      const destination = path.join(outputDir, pack.filename);
      fs.copyFileSync(tarball, destination, fs.constants.COPYFILE_EXCL);
      exportedPath = destination;
      const sha256 = digestFile(tarball);
      assert.equal(digestFile(destination), sha256, "The retained package must match the validated tarball.");
      report.artifact = { path: destination, sha256 };
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
} catch (error) {
  if (exportedPath) fs.rmSync(exportedPath);
  throw error;
}
console.log(JSON.stringify(report, null, 2));
