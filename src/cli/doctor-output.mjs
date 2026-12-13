import { codexHostLines } from "../core/codex-host-state.mjs";
import { terminalColorEnabled, terminalStyle } from "./terminal-output.mjs";

function softwareLine(result, color) {
  const software = result.userCli;
  const version = software?.package?.version ? ` ${software.package.version}` : "";
  const text = software?.healthy ? `Dove${version} 可用` : `Dove${version} 需要修复`;
  return `${terminalStyle("软件", "dim", { color })}  ${text}`;
}

function projectLine(result, color) {
  const manifest = result.projectIntegration?.manifest;
  const version = manifest?.package?.version;
  const recordedVersion = typeof version === "string" && version.trim() ? version : "未知";
  const label = `${terminalStyle("项目接入", "dim", { color })}  manifest 版本 ${recordedVersion}；`;
  const state = result.projectIntegration?.state;
  const skipped = result.projectIntegration?.skippedLocalEdits?.length ?? 0;
  const text = state === "current" ? "当前" : state === "needs-update" && skipped > 0 ? `需要更新；${skipped} 个 manifest-owned 本地编辑可由显式 dove update 替换` : state === "needs-update" ? "需要更新" : state === "uninitialized" ? "尚未配置" : "需要人工处理";
  const updateCount = result.projectIntegration?.updatePaths?.length ?? 0;
  return `${label}${text}${updateCount > 0 ? `；${updateCount} 个待更新路径` : ""}`;
}

function researchLine(result, color) {
  const research = result.workspaceState;
  const text = research?.state === "absent"
    ? "研究文档尚未建立"
    : research?.healthy
      ? "Markdown 外层可读"
      : "Markdown 外层无法安全读取";
  return `${terminalStyle("研究文档", "dim", { color })}  ${text}`;
}

export function recommendedDoveAction(result) {
  const first = result.actions?.[0];
  if (first) {
    const messages = {
      update: "刷新 Dove 管理的项目接入。",
      init: "为当前项目启用 Dove 接入。",
      inspect: "查看 JSON 诊断中的未通过项。"
    };
    return { ...first, message: messages[first.kind] ?? "按提示处理当前 Dove 状态。" };
  }
  if (!result.staticChecksPassed) {
    const target = typeof result.target === "string" && result.target ? ` --project '${result.target.replace(/'/gu, "'\\''")}'` : "";
    return { kind: "inspect", command: `dove doctor --json${target}`, message: "查看 JSON 诊断中的未通过项。" };
  }
  if (result.figureApi && result.figureApi.status !== "expected-rejection") {
    return { kind: "inspect-figure-api", command: "检查图像服务配置与服务状态", message: "按上面的 HTTP／网络结果核对端点地址和服务状态。" };
  }
  if (codexHostLines(result.codex, result.target, result.projectIntegration?.manifest?.hosts).length) {
    return { kind: "inspect-codex", command: "核对上面的 Codex 宿主提示", message: "" };
  }
  return { kind: "static-checks-passed", command: "无需处理", message: "" };
}

function figureApiLines(figureApi, color) {
  if (!figureApi) return [];
  const states = { responded: "收到预期拒绝", rejected: "未符合探测预期", unknown: "无法判断" };
  return [
    "",
    `${terminalStyle("图像接口", "bold", { color })}  ${figureApi.status === "expected-rejection" ? "拒绝测试符合预期" : "探测未通过"}`,
    Object.keys(figureApi.endpoints).length ? "探测方式：非法 JSON POST。" : "配置不可用，未发送诊断请求。",
    ...(figureApi.error ? [figureApi.error] : []),
    ...Object.values(figureApi.endpoints).map((endpoint) => `  ${endpoint.path}：${endpoint.httpStatus === undefined ? endpoint.error : `HTTP ${endpoint.httpStatus}`}；${states[endpoint.state] ?? "无法判断"}`)
  ];
}

export function renderDoveDoctor(result, options = {}) {
  const stream = options.stream ?? process.stdout;
  const env = options.env ?? process.env;
  const color = terminalColorEnabled(stream, env);
  const action = recommendedDoveAction(result);
  return [
    terminalStyle("Dove 静态检查", "bold", { color }),
    "",
    softwareLine(result, color),
    projectLine(result, color),
    researchLine(result, color),
    ...(result.hookCli ? [`${terminalStyle("钩子调用", "dim", { color })}  ${result.hookCli.path}（Dove ${result.hookCli.version ?? "版本未知"}）；请同步更新该独立 CLI。`] : []),
    ...codexHostLines(result.codex, result.target, result.projectIntegration?.manifest?.hosts).map((line) => `${terminalStyle("Codex", "dim", { color })}  ${line}`),
    ...figureApiLines(result.figureApi, color),
    "",
    `${terminalStyle("下一步", "bold", { color })}  ${action.command}`,
    ...(action.message ? [action.message] : [])
  ].join("\n");
}
