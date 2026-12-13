import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { readRegisteredProjects } from "./project-registry.mjs";

const FORMAT = ["socket_path", "pid", "pane_id", "pane_pid", "pane_current_path", "pane_current_command", "pane_dead", "pane_height"].map((name) => `#{${name}}`).join("\t");
const IDENTITY_KEYS = ["socket", "serverPid", "pane", "panePid", "currentPath", "canonicalPath", "currentCommand", "application", "alive", "projectRoot"];
const MAX_FILE_BYTES = 1 << 20;
const MAX_CAPTURE_BYTES = 64 << 10;
const APPLICATIONS = new Set(["claude", "codex", "pi", "dsh"]);

function requiredText(value, label) {
  if (typeof value !== "string" || !value || /[\x00-\x1f\x7f]/u.test(value)) throw new Error(`${label} 需要不含控制字符的明确值。`);
  return value;
}

function absolutePath(value, label) {
  requiredText(value, label);
  if (!path.isAbsolute(value)) throw new Error(`${label} 必须是绝对路径。`);
  return path.normalize(value);
}

function directory(value, label, options) {
  const fsOps = options.fsOps ?? fs;
  const candidate = path.resolve(options.cwd ?? process.cwd(), requiredText(value, label));
  const canonical = fsOps.realpathSync(candidate);
  if (!fsOps.statSync(canonical).isDirectory()) throw new Error(`${label} 不是目录：${candidate}`);
  return absolutePath(canonical, label);
}

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function application(command) {
  const basename = path.posix.basename(command.replaceAll("\\", "/")).replace(/\.exe$/u, "");
  return APPLICATIONS.has(basename) ? basename : null;
}

function tmux(args, options, input) {
  const result = (options.spawnImpl ?? spawnSync)("tmux", ["-N", ...(options.socket ? ["-S", options.socket] : []), ...args], {
    env: options.env ?? process.env,
    cwd: options.cwd ?? process.cwd(),
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: 5000,
    maxBuffer: 1 << 20,
    shell: false
  });
  if (result.error || result.signal || result.status !== 0) {
    const detail = String(result.error?.message ?? result.stderr ?? result.signal ?? "").trim().slice(0, 600);
    throw new Error(`tmux ${args[0]} 失败${detail ? `：${detail}` : "。"}（未自动重试）`);
  }
  return String(result.stdout ?? "");
}

function panes(options) {
  const output = tmux(["list-panes", "-a", "-F", FORMAT], options);
  if (!output) return [];
  const seen = new Set();
  return output.replace(/\n$/u, "").split("\n").map((line) => {
    const fields = line.split("\t");
    if (fields.length !== 8) throw new Error("tmux pane 元数据格式不明确，不能据此定位目标。");
    const [socket, serverPid, pane, panePid, currentPath, currentCommand, dead, height] = fields;
    if (!/^[1-9]\d*$/u.test(serverPid) || !/^%\d+$/u.test(pane) || !/^[1-9]\d*$/u.test(panePid) || !/^[01]$/u.test(dead) || !/^[1-9]\d*$/u.test(height)) throw new Error("tmux pane 身份或活性元数据无效。");
    const identity = {
      socket: absolutePath(socket, "tmux socket"), serverPid, pane, panePid,
      currentPath: absolutePath(currentPath, "pane 当前路径"),
      currentCommand: requiredText(currentCommand, "pane 当前程序"),
      application: application(currentCommand), alive: dead === "0", paneHeight: Number(height)
    };
    if (options.socket && identity.socket !== options.socket) throw new Error("tmux 返回的 socket 与指定目标不一致。");
    const key = `${identity.socket}\0${pane}`;
    if (seen.has(key)) throw new Error("tmux 返回重复 pane，目标不明确。");
    seen.add(key);
    return identity;
  });
}

function registered(options) {
  try {
    const projects = readRegisteredProjects(options).map((root) => {
      try { return { root, canonicalRoot: directory(root, "登记项目", options), status: "available" }; }
      catch (error) { return { root, canonicalRoot: null, status: "unavailable", error: error.message }; }
    });
    return { status: "ok", projects };
  } catch (error) {
    return { status: "failed", projects: [], error: error.message };
  }
}

function associate(pane, roots, options) {
  try {
    const canonicalPath = directory(pane.currentPath, "pane 当前路径", options);
    const projectRoot = roots.filter((root) => within(root, canonicalPath)).sort((a, b) => b.length - a.length)[0] ?? null;
    return { ...pane, canonicalPath, projectRoot };
  } catch (error) {
    return { ...pane, canonicalPath: null, projectRoot: null, pathError: error.message };
  }
}

function rootsFor(registry, project) {
  return [...new Set([...registry.projects.map((item) => item.canonicalRoot).filter(Boolean), ...(project ? [project] : [])])];
}

function identityOf(pane) {
  return Object.fromEntries(IDENTITY_KEYS.map((key) => [key, pane[key]]));
}

function sameIdentity(expected, actual) {
  return IDENTITY_KEYS.every((key) => expected[key] === actual[key]);
}

function selectedPane(rows, pane) {
  const found = rows.find((item) => item.pane === pane);
  if (!found) throw new Error(`指定 pane ${pane} 不在当前 socket 的列表里；未尝试其他通道。`);
  return found;
}

function boundedCapture(text, lines) {
  const tail = text.replace(/\n$/u, "").split("\n").slice(-lines).join("\n");
  const characters = Array.from(tail);
  let bytes = 0;
  let start = characters.length;
  while (start > 0) {
    const size = Buffer.byteLength(characters[start - 1]);
    if (bytes + size > MAX_CAPTURE_BYTES) break;
    bytes += size;
    start -= 1;
  }
  return { text: characters.slice(start).join(""), lines, maxBytes: MAX_CAPTURE_BYTES, truncated: start > 0 || tail !== text.replace(/\n$/u, "") };
}

/** Reads one existing server only (current/default, or the explicit socket). No project installation is required. */
export function inspectProjectCollaboration(options = {}) {
  const project = options.project === undefined ? null : directory(options.project, "--project", options);
  const socket = options.socket === undefined ? undefined : absolutePath(options.socket, "--socket");
  const pane = options.pane;
  if (pane !== undefined && !/^%\d+$/u.test(pane)) throw new Error("--pane 需要 inspect 列出的 %数字 pane ID。");
  const lines = options.lines === undefined ? 80 : Number(options.lines);
  if (!Number.isInteger(lines) || lines < 1 || lines > 200) throw new Error("--lines 需要 1 到 200 的整数。");
  if (options.lines !== undefined && pane === undefined) throw new Error("--lines 仅用于指定 --pane 的有界回读。");
  const registry = registered(options);
  const roots = rootsFor(registry, project);
  let rows;
  try { rows = panes({ ...options, socket }).map((item) => associate(item, roots, options)); }
  catch (error) {
    return { status: "partial", project, registry, tmux: { status: "failed", socket: socket ?? null, error: error.message }, panes: [], target: null, capture: null };
  }
  const result = { status: registry.status === "ok" ? "inspected" : "partial", project, registry, tmux: { status: "ok", socket: socket ?? rows[0]?.socket ?? null }, panes: project ? rows.filter((item) => item.projectRoot === project) : rows, target: null, capture: null };
  if (pane !== undefined) {
    const target = selectedPane(rows, pane);
    if (project && target.projectRoot !== project) throw new Error("指定 pane 不属于 --project 的精确路径范围（嵌套登记项目单独归属）。");
    result.target = identityOf(target);
    const fixed = { ...options, socket: target.socket };
    try {
      const text = tmux(["capture-pane", "-p", "-t", pane, "-S", String(target.paneHeight - lines), "-E", String(target.paneHeight - 1)], fixed);
      const after = associate(selectedPane(panes(fixed), pane), roots, options);
      if (!sameIdentity(result.target, after)) throw new Error("capture 期间目标身份变化；这次回读不能归属原目标。");
      result.capture = { status: "captured", ...boundedCapture(text, lines) };
    } catch (error) {
      result.status = "partial";
      result.target = null;
      result.capture = { status: "failed", error: error.message };
    }
  }
  return result;
}

function readFile(file, label, options) {
  const fsOps = options.fsOps ?? fs;
  const resolved = path.resolve(options.cwd ?? process.cwd(), requiredText(file, label));
  const stat = fsOps.statSync(resolved);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error(`${label} 需要不超过 1 MiB 的普通文件。`);
  const bytes = fsOps.readFileSync(resolved);
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE_BYTES || !isUtf8(bytes)) throw new Error(`${label} 需要不超过 1 MiB 的 UTF-8 文件。`);
  return bytes;
}

function pasteTarget(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("--target-file 需要 inspect 输出中的明确 target 身份。");
  const target = identityOf(value);
  for (const key of ["socket", "currentPath", "canonicalPath", "projectRoot"]) {
    if (absolutePath(target[key], `target.${key}`) !== target[key]) throw new Error(`target.${key} 需要 inspect 的规范化路径。`);
  }
  if (!/^%\d+$/u.test(target.pane) || !/^[1-9]\d*$/u.test(target.panePid) || !/^[1-9]\d*$/u.test(target.serverPid)) throw new Error("target 的 pane/process 身份不明确。");
  requiredText(target.currentCommand, "target.currentCommand");
  if (target.alive !== true) throw new Error("不能向已退出或活性不明的 pane 粘贴。");
  if (!target.application || target.application !== application(target.currentCommand)) throw new Error("目标不是支持的交互宿主程序；shell、node 或不明应用不能试探粘贴，请由宿主核实真实界面并选择原生入口。");
  return target;
}

/** Mechanical paste only. The caller must inspect the actual UI/draft; metadata is not permission or readiness evidence. */
export function pasteProjectCollaboration(options = {}) {
  if (options.project === undefined) throw new Error("paste 需要明确 --project <dir>。");
  const project = directory(options.project, "--project", options);
  const document = JSON.parse(readFile(options.targetFile, "--target-file", options).toString("utf8"));
  // Only identity fields are consumed. Capture text, titles and UI keywords are not a safety gate.
  const target = pasteTarget(document?.target);
  if (project !== target.projectRoot) throw new Error("--project 与 inspect 的目标项目不一致。");
  const message = readFile(options.messageFile, "--message-file", options);
  if (!message.length || /[\x00-\x08\x0b-\x1f\x7f]/u.test(message.toString("utf8"))) throw new Error("消息不能为空或包含终端控制字符（允许 LF 换行与制表符）。");
  const registry = registered(options);
  if (registry.status !== "ok") throw new Error(`登记项目不可读，无法重核项目归属：${registry.error}`);
  const roots = rootsFor(registry, project);
  const fixed = { ...options, socket: target.socket };
  const recheck = () => {
    if (directory(project, "--project", options) !== project) throw new Error("项目路径身份变化。");
    const actual = associate(selectedPane(panes(fixed), target.pane), roots, options);
    if (!sameIdentity(target, actual)) throw new Error("目标身份、项目路径、当前程序或活性变化；未继续粘贴，请重新 inspect。");
  };
  recheck();
  const buffer = `dove-collaborate-${process.pid}-${randomUUID()}`;
  let pasted = false;
  let failure;
  try {
    // Even a failed load may have created this uniquely named buffer.
    tmux(["load-buffer", "-b", buffer, "-"], fixed, message);
    recheck();
    tmux(["paste-buffer", "-r", "-p", "-d", "-b", buffer, "-t", target.pane], fixed);
    pasted = true;
  } catch (error) {
    failure = error;
  } finally {
    if (!pasted) {
      try { tmux(["delete-buffer", "-b", buffer], fixed); }
      catch (error) { failure = new Error(`${failure.message}；本次 buffer ${buffer} 清理也失败：${error.message}`, { cause: failure }); }
    }
  }
  if (failure) throw new Error(`${failure.message}；若已尝试 paste，结果可能不确定，请先回读，未自动重试或发送 Enter。`, { cause: failure });
  return { status: "pasted", target, messageBytes: message.length, submitted: false, note: "仅完成机械粘贴，未发送 Enter；-p 只在应用请求时启用 bracketed paste。请回读真实界面核实目标和草稿；退出码不证明 UI 就绪、入队或已读。" };
}
