import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "smol-toml";

import { CODEX_HOOKS_PATH } from "./codex-integration.mjs";
import { semanticDigest } from "./semantic-digest.mjs";
import { parseJsonWithoutDuplicateKeys } from "./strict-json.mjs";
import { transcriptFiles } from "./user-originals.mjs";

// Codex owns project trust and hook approvals. Dove only reads them; an
// approval must match the current declaration, independently of enabled.
const HOOK_EVENTS = Object.freeze({ SessionStart: "session_start", UserPromptSubmit: "user_prompt_submit", Stop: "stop", SubagentStart: "subagent_start" });
const COMMAND_FIELDS = ["type", "command", "commandWindows", "command_windows", "timeout", "async", "statusMessage", "additionalContextLimit"];
const table = (value) => value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const onlyKeys = (value, keys) => table(value) && Object.keys(value).every((key) => keys.includes(key));
const text = (value) => typeof value === "string" && value.isWellFormed();
const optionalText = (value) => value == null || text(value);
const optionalUnsigned = (value) => value == null || (Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0));

/**
 * The verified rust-v0.166.0 command subset, not a Codex config interpreter.
 * None fields are omitted as in TOML serialization before canonical JSON.
 * Null means this declaration cannot be faithfully normalized here.
 */
export function codexHookDigest(event, group, hook, { platform = process.platform } = {}) {
  if (!Object.hasOwn(HOOK_EVENTS, event) || !onlyKeys(group, ["matcher", "hooks"]) || !Array.isArray(group.hooks)
    || !optionalText(group.matcher) || !onlyKeys(hook, COMMAND_FIELDS) || hook.type !== "command"
    || ![hook.command, hook.commandWindows, hook.command_windows, hook.statusMessage].every(optionalText)
    || !optionalUnsigned(hook.timeout) || !optionalUnsigned(hook.additionalContextLimit)
    || (Object.hasOwn(hook, "async") && typeof hook.async !== "boolean")
    || (Object.hasOwn(hook, "commandWindows") && Object.hasOwn(hook, "command_windows"))) return null;
  const windows = hook.commandWindows ?? hook.command_windows;
  const command = platform === "win32" ? windows ?? hook.command : hook.command;
  if (!text(command)) return null;
  const handler = { type: "command", command, timeout: Math.max(1, hook.timeout ?? 600), async: hook.async ?? false };
  if (hook.statusMessage != null) handler.statusMessage = hook.statusMessage;
  if (event !== "Stop" && hook.additionalContextLimit != null && hook.additionalContextLimit !== 2500) handler.additionalContextLimit = hook.additionalContextLimit;
  const identity = { event_name: HOOK_EVENTS[event], hooks: [handler] };
  if (["SessionStart", "SubagentStart"].includes(event) && group.matcher != null) identity.matcher = group.matcher;
  return `sha256:${semanticDigest(identity)}`;
}

function codexHome(options) {
  const env = options.env ?? process.env;
  return env.CODEX_HOME || path.join(options.home ?? env.HOME ?? os.homedir(), ".codex");
}

function readUtf8(file, fsOps) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(fsOps.readFileSync(file));
}

function readUserConfig(options, fsOps, issues) {
  try {
    return parse(readUtf8(path.join(codexHome(options), "config.toml"), fsOps));
  } catch {
    issues.push("Codex 用户配置无法读取或解析：无法核验项目信任、钩子批准及启用状态，请检查 CODEX_HOME 下的 config.toml。");
    return null;
  }
}

// Trust is set for a directory and covers what lies below it.
function trustOf(root, projects) {
  if (projects !== undefined && !table(projects)) return null;
  for (let directory = root; ; directory = path.dirname(directory)) {
    const entry = projects?.[directory];
    if (entry !== undefined && !table(entry)) return null;
    const level = entry?.trust_level;
    if (level === "trusted") return true;
    if (level === "untrusted") return false;
    if (level !== undefined) return null;
    if (path.dirname(directory) === directory) return false;
  }
}

function hookApproval(hash, state, key) {
  if (state === null || key === null) return { approval: "unknown", enabled: null };
  const entry = state?.[key];
  if (entry === undefined) return { approval: hash ? "untrusted" : "unknown", enabled: true };
  if (!table(entry)) return { approval: "unknown", enabled: null };
  const enabled = entry.enabled === undefined ? true : typeof entry.enabled === "boolean" ? entry.enabled : null;
  if (!onlyKeys(entry, ["trusted_hash", "enabled"]) || enabled === null || !hash
    || (entry.trusted_hash !== undefined && typeof entry.trusted_hash !== "string")) return { approval: "unknown", enabled };
  return { approval: !entry.trusted_hash ? "untrusted" : entry.trusted_hash === hash ? "trusted" : "modified", enabled };
}

function doveHooks(root, state, options, issues) {
  const fsOps = options.fsOps ?? fs;
  const file = path.join(root, CODEX_HOOKS_PATH);
  let value;
  try {
    const source = readUtf8(file, fsOps);
    value = parseJsonWithoutDuplicateKeys(source);
    // JSON.parse loses integer-vs-float spelling (600.0, 6e2) and can round
    // integers. The verified schema only has unsigned integer number fields.
    const tokens = source.match(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gu) ?? [];
    if (tokens.some((token) => !token.startsWith('"') && (!/^(?:0|[1-9]\d*)$/u.test(token) || !Number.isSafeInteger(Number(token))))) throw new Error("Unverifiable hook number.");
  } catch {
    issues.push("Codex 项目 .codex/hooks.json 无法读取或解析：无法核验 Dove 钩子，请检查文件与 /hooks。");
    return [];
  }
  if (!table(value) || !table(value.hooks)) {
    issues.push("Codex 项目 .codex/hooks.json 结构无法核验，请检查 hooks 声明与 /hooks。");
    return [];
  }
  const knownSchema = onlyKeys(value, ["hooks"]);
  if (!knownSchema) issues.push("Codex 项目 .codex/hooks.json 含未支持的字段，Dove 不推断其批准状态，请在 /hooks 核对。");
  const hooks = [];
  for (const [event, groups] of Object.entries(value.hooks)) {
    const knownEvent = Object.hasOwn(HOOK_EVENTS, event);
    if (!knownEvent) issues.push("Codex 项目 .codex/hooks.json 含未支持的事件，Dove 不推断其批准状态，请在 /hooks 核对。");
    if (!Array.isArray(groups)) {
      issues.push("Codex 项目 .codex/hooks.json 的事件分组无法核验，请检查声明与 /hooks。");
      continue;
    }
    groups.forEach((group, groupIndex) => {
      if (!table(group) || !Array.isArray(group.hooks)) {
        issues.push("Codex 项目 .codex/hooks.json 的 handler 分组无法核验，请检查声明与 /hooks。");
        return;
      }
      group.hooks.forEach((hook, hookIndex) => {
        if (![hook?.command, hook?.commandWindows, hook?.command_windows].some((command) => typeof command === "string" && command.trimStart().startsWith("dove hook "))) return;
        const key = knownEvent ? `${file}:${HOOK_EVENTS[event]}:${groupIndex}:${hookIndex}` : null;
        const hash = knownSchema ? codexHookDigest(event, group, hook, options) : null;
        hooks.push({ event, key, hash, ...hookApproval(hash, state, key) });
      });
    });
  }
  return hooks;
}

/**
 * Host trust is true/false/null. Each Dove hook reports trusted, modified,
 * untrusted or unknown approval, separately from enabled (true/false/null).
 * Only a trusted, enabled hook in a trusted project is ready to run; unreadable
 * or unsupported declarations are diagnostics, never implied approvals.
 */
export function inspectCodexHost(root, hosts, options = {}) {
  const fsOps = options.fsOps ?? fs;
  let sessions = 0;
  try {
    sessions = transcriptFiles(root, { ...options, fsOps }).filter((source) => source.host === "codex" && !source.sub).length;
  } catch {
    sessions = 0;
  }
  const integrated = Array.isArray(hosts) && hosts.includes("codex");
  if (!integrated) return { integrated, sessions };
  const issues = [];
  const config = readUserConfig(options, fsOps, issues);
  const trusted = config ? trustOf(path.resolve(root), config.projects) : null;
  if (config && trusted === null) issues.push("Codex 项目信任配置无法核验，请检查 config.toml 中的 projects 设置。");
  let state = config ? config.hooks?.state : null;
  if (config && ((config.hooks !== undefined && !table(config.hooks)) || (state !== undefined && !table(state)))) {
    state = null;
    issues.push("Codex 钩子批准配置无法核验，请检查 config.toml 中的 hooks.state 与 /hooks。");
  }
  const hooks = doveHooks(path.resolve(root), state, options, issues);
  return { integrated, sessions, trusted, hooks, issues: [...new Set(issues)] };
}

/** Plain lines for doctor; empty when Codex needs nothing from the user. */
export function codexHostLines(codex, target, hosts = []) {
  if (!codex) return [];
  if (!codex.integrated) {
    if (!codex.sessions) return [];
    const selection = [...new Set([...(hosts ?? []), "codex"])].join(",");
    return [`这个项目在 Codex 里开过 ${codex.sessions} 个会话，但没装 Dove 的 Codex 接入，那些会话收不到操作说明、提示和接着做的提醒。需要时运行 dove update --project '${String(target).replace(/'/gu, "'\\''")}' --host ${selection}（--host 是完整的宿主集合）。`];
  }
  const lines = [...(codex.issues ?? [])];
  if (codex.trusted === false) lines.push("Codex 还没信任这个项目：项目配置里的操作说明和检索服务、以及 Dove 的钩子都不生效。在 Codex 里打开项目时选信任。");
  const events = (predicate) => [...new Set((codex.hooks ?? []).filter(predicate).map((hook) => hook.event))].join("、");
  const disabled = events((hook) => hook.enabled === false);
  if (disabled) lines.push(`Codex 里已禁用的 Dove 钩子：${disabled}。这些钩子不会运行；若是主动禁用可保持，需要时在 /hooks 启用。`);
  const modified = events((hook) => hook.enabled !== false && hook.approval === "modified");
  if (modified) lines.push(`Codex 里声明已变更的 Dove 钩子：${modified}。旧批准不匹配当前内容；需要这些提示时，在 /hooks 核对后重新批准。`);
  const waiting = events((hook) => hook.enabled !== false && hook.approval === "untrusted");
  if (waiting) lines.push(`Codex 里还没批准的 Dove 钩子：${waiting}。需要这些提示时，在 /hooks 核对并批准。`);
  const unknown = events((hook) => hook.approval === "unknown" || hook.enabled === null);
  if (unknown) lines.push(`Codex 里无法核验的 Dove 钩子：${unknown}。Dove 未推断它们可运行，请检查声明、用户配置及 /hooks。`);
  return lines;
}
