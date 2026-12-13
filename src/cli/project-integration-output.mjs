import { dshSetupNote } from "../core/dsh-integration.mjs";
import path from "node:path";

import { HOST_REGISTRY } from "../core/host-registry.mjs";
import {
  isInteractiveTerminal,
  renderDovePixelArt,
  terminalColorEnabled,
  terminalStyle
} from "./terminal-output.mjs";

const INTERNAL_FIELD_NAMES = new Set([
  "writtenPaths",
  "removedPaths",
  "changedPaths",
  "cleanupWarnings",
  "omittedCleanupWarningCount",
  "skippedLocalEdits",
  "replacedLocalEdits",
  "manifest"
]);

function assertIntegrationResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("Dove project integration result must be an object.");
  }
  if (typeof result.status !== "string" || !result.status) {
    throw new Error("Dove project integration result requires status.");
  }
  if (typeof result.target !== "string" || !result.target) {
    throw new Error("Dove project integration result requires target.");
  }
  if (!Array.isArray(result.hosts) || result.hosts.length === 0) {
    throw new Error("Dove project integration result requires at least one host.");
  }
}

function terminalSafeText(value) {
  return String(value).replace(/[\x00-\x1f\x7f-\x9f]/gu, "?");
}

function hostLabels(hosts) {
  return hosts.map((hostId) => HOST_REGISTRY[hostId]?.label ?? terminalSafeText(hostId)).join(", ");
}

function localEditLabel(item) {
  const relativePath = terminalSafeText(item?.path ?? "unknown");
  const selector = item?.selector === null || item?.selector === undefined ? "" : terminalSafeText(item.selector);
  return selector ? `${relativePath}#${selector}` : relativePath;
}

function hostActivationLines(hosts) {
  const lines = [];
  if (hosts.includes("claude")) lines.push("Claude Code：新开会话加载接入，直接说明目标；/dove:* 是可选快捷入口。");
  if (hosts.includes("codex")) lines.push("Codex：进入项目并确认项目信任及 /hooks 审核，直接说明目标；/skills 浏览技能。");
  if (hosts.includes("pi")) lines.push("pi：在项目根目录启动，第一次信任项目（或 /trust）后 Dove 扩展生效，直接说明目标；/skill:dove-research 等是可选快捷入口，四个角色用 dove_agent 工具。");
  if (hosts.includes("dsh")) lines.push(dshSetupNote());
  return lines;
}

function replacedLocalEditNotice(result) {
  const replaced = Array.isArray(result.replacedLocalEdits) ? result.replacedLocalEdits : [];
  if (replaced.length === 0) return [];
  const labels = replaced.slice(0, 6).map(localEditLabel);
  const omitted = replaced.length - labels.length;
  return [`注意：本次显式 update 已覆盖 ${replaced.length} 个 manifest-owned 本地编辑：${labels.join(", ")}${omitted > 0 ? `，另有 ${omitted} 个未列出` : ""}。`];
}

function cleanupWarningNotice(result) {
  const warnings = Array.isArray(result.cleanupWarnings) ? result.cleanupWarnings : [];
  const omitted = Number.isSafeInteger(result.omittedCleanupWarningCount) ? result.omittedCleanupWarningCount : 0;
  if (warnings.length === 0 && omitted <= 0) return [];
  const entries = warnings.slice(0, 6).map((warning) => {
    const pathName = terminalSafeText(warning?.path ?? "unknown");
    const reason = terminalSafeText(warning?.reason ?? "unknown reason");
    return `${pathName}（${reason}）`;
  });
  return [
    `警告：主操作已提交，但事务清理仍有 ${warnings.length + omitted} 项未完成${entries.length > 0 ? `：${entries.join("；")}` : ""}${warnings.length + omitted > entries.length ? "；其余未列出" : ""}。`,
    "请检查并清理上述残留。"
  ];
}

function headingFor(command, status) {
  if (command === "init" && status === "initialized") return "Dove 已在此项目启用";
  if (command === "init" && status === "already-initialized") return "Dove 已经在此项目启用";
  if (command === "update" && status === "unchanged") return "Dove 项目集成已是最新";
  if (command === "update" && status === "updated") return "Dove 项目集成已刷新";
  throw new Error(`Unsupported Dove integration presentation: ${command}/${status}.`);
}

export function renderProjectIntegrationResult(command, result, options = {}) {
  assertIntegrationResult(result);
  if (!new Set(["init", "update"]).has(command)) throw new Error(`Unsupported Dove integration command: ${command}.`);
  for (const field of INTERNAL_FIELD_NAMES) {
    if (Object.hasOwn(options, field)) throw new Error(`Dove integration renderer does not accept internal field option: ${field}.`);
  }

  const stream = options.stream ?? process.stdout;
  const env = options.env ?? process.env;
  const interactive = isInteractiveTerminal(stream);
  const showMascot = options.showMascot !== false;
  const color = terminalColorEnabled(stream, env);
  const heading = headingFor(command, result.status);
  const projectName = terminalSafeText(path.basename(result.target) || result.target);
  const lines = [];

  if (showMascot && command === "init" && ["initialized", "already-initialized"].includes(result.status) && interactive) {
    lines.push(renderDovePixelArt({ color }), "");
  }

  lines.push(terminalStyle(heading, "bold", { color }));
  lines.push("");
  lines.push(`${terminalStyle("项目", "dim", { color })}  ${projectName}`);
  lines.push(`${terminalStyle("宿主", "dim", { color })}  ${hostLabels(result.hosts)}`);
  if (result.changedPaths?.length) lines.push(`${terminalStyle("变更", "dim", { color })}  ${result.changedPaths.length} 个路径`);
  lines.push(...replacedLocalEditNotice(result));
  lines.push(...cleanupWarningNotice(result));
  if (result.hostMigrationPending) lines.push(`宿主迁移待办：${terminalSafeText(result.hostMigrationPending)}。当前工作告一段落且用户允许后处理。`);

  if (result.status === "already-initialized") {
    lines.push("", `${terminalStyle("下一步", "bold", { color })}  dove update`);
  } else if (result.status !== "unchanged") {
    lines.push("", terminalStyle("下一步", "bold", { color }), ...hostActivationLines(result.hosts));
  }
  return lines.join("\n");
}
