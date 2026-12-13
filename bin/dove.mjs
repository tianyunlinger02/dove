#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { confirm } from "@inquirer/prompts";

import { parseDoveCli } from "../src/cli/command-parser.mjs";
import { createDashboardActions } from "../src/cli/dashboard-actions.mjs";
import { DEFAULT_DASHBOARD_BIND, DEFAULT_DASHBOARD_PORT, startDashboardServer } from "../src/cli/dashboard-server.mjs";
import { runWatch } from "../src/core/paper-watch.mjs";
import { configureWatchFromMentor } from "../src/core/watch-configure.mjs";
import { startTopicSelection } from "../src/core/topic-selection.mjs";
import { diagnoseFigureApi, figureTools, generateFigure } from "../src/core/figure-generation.mjs";
import { composeFigureProof, composePageOverview } from "../src/core/figure-proof.mjs";
import { prepareColdRead } from "../src/core/cold-read.mjs";
import { otherHookCliNote } from "../src/core/hook-cli.mjs";
import { HOST_MIGRATION_PENDING_PATH, hostMigrationContext, readHostSettings, writeHostSettings } from "../src/core/host-migration.mjs";
import { renderMentorBrief } from "../src/core/mentor-brief.mjs";
import { refreshUserOriginals } from "../src/core/user-originals.mjs";
import { renderDoveDoctor } from "../src/cli/doctor-output.mjs";
import { renderDoveHelp } from "../src/cli/help-output.mjs";
import { runInteractiveDoveSetup } from "../src/cli/interactive-setup.mjs";
import { renderProjectIntegrationResult } from "../src/cli/project-integration-output.mjs";
import {
  isInteractiveTerminal,
  renderDoveHome,
  renderDoveLifecycleResult,
  renderUninstallInventory,
  terminalColorEnabled
} from "../src/cli/terminal-output.mjs";
import { inspectCurrentPromptGuidance, parseUserPromptSubmitPayload, userPromptSubmitAttentionOutput, userPromptSubmitFailureOutput, userPromptSubmitOutput } from "../src/core/user-prompt-submit-hook.mjs";
import { parseSessionStartPayload, sessionStartFailureOutput, sessionStartOutput } from "../src/core/session-start-hook.mjs";
import { renderDoveStatusLine } from "../src/core/statusline.mjs";
import { parseStopPayload, stopOutput } from "../src/core/stop-hook.mjs";
import { parseSubagentStartPayload, subagentStartOutput } from "../src/core/subagent-start-hook.mjs";
import { projectContext } from "../src/core/project-context.mjs";
import { collectDashboard, readProjectDocument } from "../src/core/dashboard-data.mjs";
import { prepareDream, saveDream } from "../src/core/dream.mjs";
import { runPaperSearchServer } from "../src/core/paper-search-runner.mjs";
import { previewUninstallDoveLifecycle, uninstallDoveLifecycle, updateDoveLifecycle } from "../src/core/dove-lifecycle.mjs";
import { PROJECT_HOST_IDS } from "../src/core/host-registry.mjs";
import { importProjectRoots, inspectRegisteredProjects, syncRegisteredProjects } from "../src/core/project-cascade.mjs";
import { changeRegisteredProjects, readLastProjectSync, readRegisteredProjects } from "../src/core/project-registry.mjs";
import { inspectProjectCollaboration, pasteProjectCollaboration } from "../src/core/project-collaboration.mjs";
import { classifyPackageCompatibility, PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { inspectProjectDoctor } from "../src/core/project-doctor.mjs";
import { initializeProjectIntegration, inspectProjectIntegration } from "../src/core/project-installation.mjs";
import { readProjectInstallationManifest } from "../src/core/project-installation-manifest.mjs";
import { resolveExactInstalledProjectRoot, resolveInstalledProjectRoot, resolveProjectRootForInit } from "../src/core/project-root.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_ROOT = path.resolve(__dirname, "..");
const PACKAGE_OPTIONS = { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, packageRoot: PACKAGE_ROOT };

function projectOption(options) {
  return options.project ?? undefined;
}

function selectedHosts(options) {
  return options.host ?? undefined;
}

function writeOut(text) {
  return new Promise((resolve) => (text ? process.stdout.write(text, resolve) : resolve()));
}

function wantsJson(options = {}) {
  return options.json === true || options.format === "json";
}

function integrationResult(result) {
  const { manifest, ...publicFields } = result;
  return publicFields;
}

const DREAM_STATUS = { saved: "已保存", partial: "部分保存", failed: "保存失败", busy: "另一次结果正在保存", conflict: "材料或结果已更新", "not-saved": "未保存", "not-submitted": "本批未提供" };

function renderDreamResult(result) {
  if (result.status === "prepared") return result.body;
  const lines = [`研究整理：${DREAM_STATUS[result.status] ?? result.status}${result.error ? `；${result.error}` : ""}`];
  for (const [name, item] of [["核心理解", result.core], ["近况展示", result.views.current], ["框架与选题展示", result.views.framework]]) {
    lines.push(`${name}：${DREAM_STATUS[item.status] ?? item.status}${item.error ? `；${item.error}` : ""}`);
  }
  if (result.core.sourceChanged) lines.push("准备后材料有变：本批按准备时的来源保存，变化部分待核对。");
  if (result.latest) lines.push(`最新已存理解：\n${JSON.stringify(result.latest, null, 2)}`);
  return lines.join("\n");
}

function writeJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function writeIntegrationResult(command, result, options) {
  if (wantsJson(options)) writeJson(result);
  else console.log(renderProjectIntegrationResult(command, result, { stream: process.stdout, env: process.env }));
}

function writeLifecycleResult(command, result, options) {
  if (wantsJson(options)) writeJson(integrationResult(result));
  else console.log(renderDoveLifecycleResult(command, result, { stream: process.stdout, env: process.env }));
}

function operationalFailure(error, jsonOrOptions = {}) {
  const message = error instanceof Error ? error.message : String(error);
  const jsonRequested = typeof jsonOrOptions === "boolean" ? jsonOrOptions : wantsJson(jsonOrOptions);
  if (jsonRequested) console.error(JSON.stringify({ status: "blocked", message }, null, 2));
  else console.error(`Dove 不能继续：${message}`);
}

function recordLifecycle(result, action) {
  try {
    if (action === "uninstall") changeRegisteredProjects([], [result.target]);
    else changeRegisteredProjects([result.target]);
  } catch (error) {
    throw new Error(`Dove project operation ${action} succeeded at ${result.target}, but user-level project registration failed; future automatic upgrades may not reach this project: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return result;
}

function warnSyncResult(result) {
  for (const project of result.projects ?? []) if (project.hookCli) console.error(`Dove: ${otherHookCliNote(project.target, project.hookCli)}`);
  if (result.reportError) console.error(`Dove: 项目级联结果未能持久保存：${result.reportError}`);
  if (result.status === "partial") console.error("Dove: 部分已登记项目未更新；运行 dove projects status 查看上次保存的结果，或 dove projects sync 重试。");
}

function reportIncompleteCascade() {
  try {
    const last = readLastProjectSync();
    if (last?.packageVersion === PACKAGE_VERSION && last.status === "partial") {
      console.error("Dove: 部分项目自动更新未完成；运行 dove projects status 查看受保护或失败的项目。");
    }
  } catch (error) {
    console.error(`Dove: 无法读取项目级联报告：${error instanceof Error ? error.message : String(error)}`);
  }
}

function inspect(target, options = {}) {
  return inspectProjectDoctor(target, {
    ...PACKAGE_OPTIONS,
    packageRoot: PACKAGE_ROOT,
    executablePath: __filename,
    claudeCommand: process.env.DOVE_CLAUDE_COMMAND || "claude",
    ...options
  });
}

function assertRecognizedHookManifest(manifest, host) {
  const compatibility = classifyPackageCompatibility(manifest.package, { name: PACKAGE_NAME, version: PACKAGE_VERSION });
  if (compatibility === "identity-mismatch") {
    throw new Error("Dove hook 执行需要匹配的 package identity。请先运行 dove doctor --json，再决定是否修改。");
  }
  if (compatibility === "invalid-version") {
    throw new Error("Dove hook 读不懂这个项目集成的版本号。请先运行 dove doctor --json 查看。");
  }
  if (!manifest.hosts.includes(host)) {
    throw new Error(`Dove project hooks 需要 ${host === "claude" ? "Claude" : host} host integration。请在这个项目中运行 dove update --host ${host}。`);
  }
}

// Claude Code passes --project; the other hosts' hooks find the project from the payload's cwd.
function prepareHookProject(project, payload, host) {
  // Hosts other than Claude name the project by the session's directory; a host
  // whose payload has none (dsh's bridge) runs the hook in that directory.
  const sessionDirectory = typeof payload?.cwd === "string" && path.isAbsolute(payload.cwd) && !payload.cwd.includes("\0") ? payload.cwd : process.cwd();
  const target = host !== "claude" && project === undefined
    ? resolveInstalledProjectRoot(sessionDirectory, { hostIds: PROJECT_HOST_IDS })
    : resolveExactInstalledProjectRoot(project, { hostIds: PROJECT_HOST_IDS });
  const manifest = readProjectInstallationManifest(target, { hostIds: PROJECT_HOST_IDS });
  assertRecognizedHookManifest(manifest, host);
  assertHookPayloadProject(payload, target);
  return target;
}

function assertHookPayloadProject(payload, target) {
  if (payload?.cwd === undefined) return;
  if (typeof payload.cwd !== "string" || !payload.cwd.trim() || payload.cwd.includes("\0")) throw new Error("Dove hook cwd 必须指向已初始化项目中的目录。");
  const cwd = fs.realpathSync(payload.cwd);
  const stat = fs.statSync(cwd);
  const relative = path.relative(target, cwd);
  if (!stat.isDirectory() || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("Dove hook cwd 不属于声明的已初始化项目。");
  }
  // A nested package boundary need not be a new Dove project, but an actual
  // nested Dove installation must not borrow its parent's hook guidance.
  let directory = cwd;
  while (directory !== target) {
    if (fs.existsSync(path.join(directory, ".dove/install/manifest.json"))) {
      throw new Error("Dove hook cwd 属于另一个项目集成。");
    }
    directory = path.dirname(directory);
  }
}

async function readStdin() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

let parsed;
try {
  parsed = parseDoveCli(process.argv.slice(2));
} catch (error) {
  operationalFailure(error, error?.jsonRequested === true);
  process.exit(1);
}

function inspectHome(target) {
  return inspect(target);
}

function homeState(inspection) {
  return inspection.setup.mode;
}

const command = parsed.command;
const subcommand = parsed.subcommand;
const options = parsed.options;
if (!command) {
  try {
    if (isInteractiveTerminal(process.stdin) && isInteractiveTerminal(process.stdout)) {
      await runInteractiveDoveSetup({
        target: process.cwd(),
        inspect: inspectHome,
        initialize: (target, lifecycleOptions) => recordLifecycle(initializeProjectIntegration(undefined, { ...PACKAGE_OPTIONS, ...lifecycleOptions, cwd: target }), "init"),
        update: (target, lifecycleOptions) => recordLifecycle(updateDoveLifecycle(target, { ...PACKAGE_OPTIONS, ...lifecycleOptions, inspect }), "update"),
        previewUninstall: (target) => previewUninstallDoveLifecycle(target, PACKAGE_OPTIONS),
        uninstall: (target, lifecycleOptions) => recordLifecycle(uninstallDoveLifecycle(target, { ...PACKAGE_OPTIONS, ...lifecycleOptions }), "uninstall"),
        stream: process.stdout,
        env: process.env
      });
    } else {
      const inspection = inspectHome(process.cwd());
      console.log(renderDoveHome({
        stream: process.stdout,
        env: process.env,
        state: homeState(inspection)
      }));
      reportIncompleteCascade();
    }
    process.exit(0);
  } catch (error) {
    operationalFailure(error, options);
    process.exit(1);
  }
}
if (command === "--help") {
  process.stdout.write(renderDoveHelp());
  process.exit(0);
}
if (command === "--version") {
  console.log(PACKAGE_VERSION);
  process.exit(0);
}

try {
  if (command === "init") {
    const requestedProject = projectOption(options);
    let target;
    try {
      target = resolveProjectRootForInit(requestedProject, { cwd: process.cwd(), hostIds: PROJECT_HOST_IDS });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Dove project integration is already initialized at")) throw error;
      target = resolveInstalledProjectRoot(requestedProject ?? process.cwd());
      const manifest = readProjectInstallationManifest(target, { hostIds: PROJECT_HOST_IDS });
      const requestedHosts = selectedHosts(options);
      if (requestedHosts !== undefined && JSON.stringify([...requestedHosts].sort()) !== JSON.stringify([...manifest.hosts].sort())) {
        throw new Error("Dove 已经用另一组 host 初始化。请使用 dove update --host <host> 修改。");
      }
      inspectProjectIntegration(target, PACKAGE_OPTIONS);
      const result = recordLifecycle({
        status: "already-initialized",
        target,
        hosts: [...manifest.hosts],
        hostMigrationPending: hostMigrationContext(target) ? HOST_MIGRATION_PENDING_PATH : null,
        writtenPaths: [],
        removedPaths: [],
        changedPaths: []
      }, "init");
      writeIntegrationResult("init", result, options);
      process.exit(0);
    }
    const result = recordLifecycle(initializeProjectIntegration(target, { ...PACKAGE_OPTIONS, hosts: selectedHosts(options) }), "init");
    writeIntegrationResult("init", integrationResult(result), options);
    process.exit(0);
  }

  if (command === "update") {
    const target = projectOption(options) ?? process.cwd();
    const result = recordLifecycle(updateDoveLifecycle(target, {
      ...PACKAGE_OPTIONS,
      hosts: selectedHosts(options),
      inspect
    }), "update");
    writeIntegrationResult("update", integrationResult(result), options);
    process.exit(0);
  }

  if (command === "uninstall") {
    const target = path.resolve(projectOption(options) ?? process.cwd());
    const preview = previewUninstallDoveLifecycle(target, PACKAGE_OPTIONS);
    if (wantsJson(options)) {
      writeJson(preview);
      process.exit(0);
    }
    const color = terminalColorEnabled(process.stdout, process.env);
    process.stdout.write(`${renderUninstallInventory(preview, { color })}\n\n`);
    const approved = await confirm({
      message: "确认从当前项目卸载 Dove？研究 Markdown、Review records、run receipts 与 DOCTOR.md 会保留。",
      default: false
    });
    if (!approved) {
      console.log("未修改任何文件。");
      process.exit(0);
    }
    const result = recordLifecycle(uninstallDoveLifecycle(target, { ...PACKAGE_OPTIONS, confirmed: true, preview }), "uninstall");
    writeLifecycleResult("uninstall", result, options);
    process.exit(0);
  }

  if (command === "projects") {
    if (subcommand === "postinstall") {
      if (process.env.npm_config_global !== "true") process.exit(0);
      // A registry problem must never fail the npm install of a fixed version.
      try {
        const result = syncRegisteredProjects({ ...PACKAGE_OPTIONS, integrationOnly: true });
        console.log(JSON.stringify(result));
        warnSyncResult(result);
      } catch (error) {
        console.error(`Dove 已安装，但没能同步登记的项目：${error instanceof Error ? error.message : String(error)}。可稍后运行 dove projects sync。`);
      }
      process.exit(0);
    }
    if (subcommand === "import") {
      const projects = importProjectRoots(options.project ?? [], PACKAGE_OPTIONS);
      const result = options.sync ? syncRegisteredProjects(PACKAGE_OPTIONS) : { status: "registered", projects };
      if (wantsJson(options)) writeJson(result);
      else console.log(JSON.stringify(result, null, 2));
      if (options.sync) warnSyncResult(result);
      process.exit(0);
    }
    const result = subcommand === "sync" ? syncRegisteredProjects(PACKAGE_OPTIONS) : inspectRegisteredProjects(PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else console.log(JSON.stringify(result, null, 2));
    if (subcommand === "sync") warnSyncResult(result);
    process.exit(0);
  }

  if (command === "collaborate") {
    const result = subcommand === "inspect" ? inspectProjectCollaboration(options) : pasteProjectCollaboration(options);
    // Keep the inspect identity reusable as --target-file, also in non-JSON mode.
    writeJson(result);
    process.exit(result.status === "partial" ? 1 : 0);
  }

  if (command === "dashboard") {
    // Read saved explanations and current facts; no model work is scheduled.
    const collect = () => collectDashboard({ ...PACKAGE_OPTIONS, packageVersion: PACKAGE_VERSION });
    if (wantsJson(options)) {
      process.stdout.write(`${JSON.stringify(collect(), null, 2)}\n`, () => process.exit(0));
      await new Promise(() => {});
    }
    const port = options.port === undefined ? DEFAULT_DASHBOARD_PORT : Number(options.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port 需要 1 到 65535 之间的整数：${options.port}`);
    const bind = options.bind ?? DEFAULT_DASHBOARD_BIND;
    let password = null;
    const passwordFile = options.passwordFile === undefined ? null : path.resolve(options.passwordFile);
    if (passwordFile) {
      password = fs.readFileSync(passwordFile, "utf8").trim();
      if (!password) throw new Error(`密码文件为空：${options.passwordFile}`);
    }
    const actions = createDashboardActions({ packageOptions: PACKAGE_OPTIONS, passwordFile });
    await startDashboardServer({ collect, listRoots: () => readRegisteredProjects(PACKAGE_OPTIONS), readDocument: readProjectDocument, password, actions, bind, port });
    actions.startScheduler();
    console.log(`Dove 科研面板（${password ? "需密码登录" : "无密码，只应在本机或 SSH 隧道里打开"}）：http://${bind}:${port}/   Ctrl+C 退出`);
    console.log("论文追踪会在面板运行期间按设置每天自动执行一次。");
    if (bind === DEFAULT_DASHBOARD_BIND) console.log(`从自己电脑打开：ssh -N -L ${port}:127.0.0.1:${port} <服务器>，再访问 http://localhost:${port}/`);
    await new Promise(() => {});
  }

  if (command === "settings") {
    const changes = {
      ...(options.hostMigration === undefined ? {} : { hostMigration: options.hostMigration === "on" })
    };
    const result = Object.keys(changes).length === 0 ? readHostSettings(PACKAGE_OPTIONS) : writeHostSettings(changes, PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else console.log(`宿主迁移：${result.hostMigration ? "打开" : "关闭"}（默认关闭；打开后，更新登记待办，由项目宿主闲下时处理）`);
    process.exit(0);
  }

  if (command === "cold-read") {
    const result = prepareColdRead(path.resolve(options.project ?? process.cwd()), { ...PACKAGE_OPTIONS, ...options });
    if (wantsJson(options)) writeJson(result);
    else process.stdout.write(result.body);
    process.exit(0);
  }

  if (command === "dream") {
    const root = resolveInstalledProjectRoot(options.project ?? process.cwd(), { hostIds: PROJECT_HOST_IDS });
    const dreamOptions = { host: options.host ?? "claude", transcript: options.transcript ? path.resolve(options.transcript) : undefined };
    const result = options.save ? saveDream(root, options.save, dreamOptions) : prepareDream(root, dreamOptions);
    if (wantsJson(options)) writeJson(result);
    else console.log(renderDreamResult(result));
    process.exit(["prepared", "saved"].includes(result.status) ? 0 : 1);
  }

  if (command === "paper-search-server") {
    // An MCP server on this process's stdio: nothing else may be written to stdout.
    process.exit(await runPaperSearchServer());
  }

  if (command === "context") {
    const root = resolveInstalledProjectRoot(options.project ?? process.cwd(), { hostIds: PROJECT_HOST_IDS });
    console.log(projectContext(root, { host: options.host ?? "claude" }));
    process.exit(0);
  }

  if (command === "mentor") {
    const root = path.resolve(options.project ?? process.cwd());
    let userOriginals = null;
    let userOriginalsError = null;
    if (["claude", "codex", "pi"].includes(options.host ?? "claude")) {
      // Claude Code, Codex and pi sessions are collected; dsh uses explicit or already saved material.
      try {
        userOriginals = refreshUserOriginals(root);
      } catch (error) {
        userOriginalsError = error instanceof Error ? error.message : String(error);
      }
    }
    const brief = renderMentorBrief(root, { ...options, userOriginals, userOriginalsError });
    if (wantsJson(options)) writeJson({ brief });
    else console.log(brief);
    process.exit(0);
  }

  if (command === "topic") {
    const root = path.resolve(options.project ?? process.cwd());
    const result = startTopicSelection(root, PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else console.log(`选题目录已就绪：${path.join(root, ".dove/research/topics")}（依据：${result.criteria?.title ?? "选题标准"}${result.criteria?.version ? `，第 ${result.criteria.version} 版` : ""}；已有候选 ${result.cards.length} 个）`);
    process.exit(0);
  }

  if (command === "figure" && options.tools) {
    const tools = figureTools();
    if (wantsJson(options)) writeJson(tools);
    else {
      const show = (value) => value ?? "未找到";
      console.log([
        `图像模型：${tools.imageModel ? `${tools.imageModel.model} @ ${tools.imageModel.baseURL}` : `未配置（在 ${tools.settings} 的 figure 里写 baseURL 和 model）`}`,
        `做 PPT 用的 Python（带 python-pptx）：${show(tools.pptPython)}`,
        `PPTX 转 PDF：${show(tools.exportPdf)}`,
        `PDF 转 PNG：${show(tools.pdfToPng)}`,
        ...(tools.notes ? [`工具说明：${tools.notes}`] : [])
      ].join("\n"));
    }
    process.exit(0);
  }

  if (command === "figure" && options.pages) {
    const result = composePageOverview(path.resolve(options.project ?? process.cwd()), { ...PACKAGE_OPTIONS, ...options });
    if (wantsJson(options)) writeJson(result);
    else {
      const length = result.bodyPages === null ? "没找到参考文献标题，算不出正文页数" : `正文约 ${result.bodyPages.toFixed(1)} 页${result.limit ? `（上限 ${result.limit} 页）` : ""}，参考文献从第 ${result.referencesPage} 页开始`;
      console.log([
        `版面总览：${result.outputPath}（共 ${result.pages} 页，${result.columns === 2 ? "双栏" : "单栏"}；${length}）`,
        ...(result.flags.length ? result.flags.map((flag) => `- ${flag}`) : ["- 没发现空栏、大片空白或只放图表的栏"])
      ].join("\n"));
    }
    process.exit(0);
  }

  if (command === "figure" && (options.compare || options.proof)) {
    const result = composeFigureProof(path.resolve(options.project ?? process.cwd()), { ...PACKAGE_OPTIONS, ...options });
    if (wantsJson(options)) writeJson(result);
    else {
      const soft = result.items.filter((item) => !item.enough);
      console.log([
        `${result.mode === "compare" ? "改前改后对照" : "整套总览"}：${result.outputPath}（按印刷时的实际宽度，${result.dpi} dpi）`,
        ...soft.map((item) => `分辨率不够印刷：${item.label}，原图宽 ${item.sourcePx} 像素，按 300 dpi 需要约 ${item.neededPx} 像素`)
      ].join("\n"));
    }
    process.exit(0);
  }

  if (command === "figure") {
    const result = await generateFigure(path.resolve(options.project ?? process.cwd()), { ...PACKAGE_OPTIONS, ...options });
    if (wantsJson(options)) writeJson(result);
    else console.log(`图像已${result.mode === "edit" ? "编辑" : "生成"}：${result.outputPath}（模型：${result.model}；输入图：${result.inputs} 张）`);
    process.exit(0);
  }

  if (command === "watch" && subcommand === "configure") {
    const result = configureWatchFromMentor(options.project, options.mentor, PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else console.log(`导师追踪建议已保存并回读确认：${result.configPath}\n已替换字段：${result.updatedFields.join("、")}；未提供的字段保持原值。source: mentor 仅表示建议已落盘，不代表用户确认；未执行追踪。`);
    process.exit(0);
  }

  if (command === "watch") {
    const roots = options.project ? [path.resolve(options.project)] : readRegisteredProjects(PACKAGE_OPTIONS).filter((root) => fs.existsSync(root));
    const result = await runWatch(roots, PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else for (const item of result.results) console.log(`${path.basename(item.root)}：${({ done: `新论文 ${item.found} 篇`, unconfigured: "还没设置关键词或作者", disabled: "已关闭追踪", failed: `失败 ${item.error}` })[item.status] ?? item.status}${item.notes?.length ? `（${item.notes.join("；")}）` : ""}`);
    process.exit(0);
  }

  if (command === "doctor") {
    const result = inspect(projectOption(options) ?? process.cwd());
    if (options.figureApi) result.figureApi = await diagnoseFigureApi(PACKAGE_OPTIONS);
    if (wantsJson(options)) writeJson(result);
    else {
      console.log(renderDoveDoctor(result, { stream: process.stdout, env: process.env }));
      reportIncompleteCascade();
    }
    process.exit(result.staticChecksPassed && (!options.figureApi || result.figureApi.status === "expected-rejection") ? 0 : 1);
  }

  if (command === "hook") {
    const hookName = subcommand;
    const host = options.host ?? "claude";
    if (host === "claude" && projectOption(options) === undefined) throw new Error(`dove hook ${hookName} 需要 --project <dir>。`);
    const input = await readStdin();
    let text = "";
    if (hookName === "user-prompt-submit") {
      let payload = null;
      try {
        payload = parseUserPromptSubmitPayload(input);
      } catch (error) {
        text = JSON.stringify(userPromptSubmitFailureOutput(error));
      }
      if (payload) {
        try {
          const target = prepareHookProject(projectOption(options), payload, host);
          const guidance = inspectCurrentPromptGuidance(target, { ...PACKAGE_OPTIONS, host });
          const output = userPromptSubmitOutput(payload, guidance, { project: target, host, packageRoot: PACKAGE_ROOT });
          if (output) text = JSON.stringify(output);
        } catch {
          // Without a readable installation there is no project context to attach.
          text = JSON.stringify(userPromptSubmitAttentionOutput());
        }
      }
    } else if (hookName === "session-start") {
      try {
        const payload = parseSessionStartPayload(input);
        const target = prepareHookProject(projectOption(options), payload, host);
        let result = null;
        let guidanceVersion = null;
        if (host !== "codex" || payload.source !== "fork") {
          try {
            result = inspectProjectIntegration(target, PACKAGE_OPTIONS);
          } catch {
            // An integration check that cannot run must not cost the session its bootstrap or re-anchor.
            result = { status: "unknown" };
          }
          try {
            guidanceVersion = inspectCurrentPromptGuidance(target, { ...PACKAGE_OPTIONS, host }).version;
          } catch {
            guidanceVersion = null;
          }
        }
        const output = sessionStartOutput(payload, result, { project: target, guidanceVersion, host, packageRoot: PACKAGE_ROOT });
        if (output !== null) text = JSON.stringify(output);
      } catch (error) {
        // Both hosts process hook JSON on exit 0. The systemMessage reports
        // failed inspection; only Claude compact/resume refreshes the originals cache.
        text = JSON.stringify(sessionStartFailureOutput(error));
      }
    } else if (hookName === "stop") {
      try {
        const payload = parseStopPayload(input);
        const target = prepareHookProject(projectOption(options), payload, host);
        const output = stopOutput(payload, { project: target, host });
        if (output) text = JSON.stringify(output);
      } catch {
        // Whatever Dove cannot read, the host simply stops as it would without Dove.
      }
    } else if (hookName === "post-tool-use") {
      // Older dsh hook files and sessions not yet restarted still call this
      // after each tool use. There is nothing left to record.
    } else if (hookName === "subagent-start") {
      try {
        const payload = parseSubagentStartPayload(input);
        const target = prepareHookProject(projectOption(options), payload, host);
        const output = subagentStartOutput(payload, { project: target, host });
        if (output) text = JSON.stringify(output);
      } catch {
        // Say so rather than let an empty context read as a project with no history.
        text = JSON.stringify({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: "Dove 项目近况这次没能生成；这不表示项目没有历史问题，需要时直接读 .dove/research/ 下的记录。" } });
      }
    } else if (hookName === "statusline") {
      text = `${renderDoveStatusLine(input, { projectRoot: path.resolve(projectOption(options)) })}\n`;
    } else {
      throw new Error("dove hook only supports session-start, user-prompt-submit, stop, post-tool-use, subagent-start and statusline.");
    }
    // A pipe can take a large write in parts; exit only after stdout has all of it.
    await writeOut(text);
    process.exit(0);
  }
} catch (error) {
  operationalFailure(error, options);
  process.exit(1);
}
