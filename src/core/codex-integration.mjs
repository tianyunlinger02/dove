import { parse, stringify } from "smol-toml";

import { PROJECT_HOST_IDS } from "./host-registry.mjs";
import { PAPER_SEARCH_MCP_FRAGMENT, PAPER_SEARCH_MCP_SERVER_NAME } from "./paper-search-integration.mjs";
import { readProjectInstallationManifest } from "./project-installation-manifest.mjs";
import { EXA_MCP_SERVER_NAME, EXA_MCP_URL } from "./web-access-integration.mjs";

export const CODEX_INSTRUCTIONS_PATH = "AGENTS.md";
export const CODEX_CONFIG_PATH = ".codex/config.toml";
export const CODEX_HOOKS_PATH = ".codex/hooks.json";
export const CODEX_INSTRUCTIONS_SELECTOR = "/dove/codex";
export const CODEX_MCP_SELECTORS = Object.freeze([`/mcp_servers/${PAPER_SEARCH_MCP_SERVER_NAME}`, `/mcp_servers/${EXA_MCP_SERVER_NAME}`]);
export const CODEX_STATUS_LINE_SELECTOR = "/tui/status_line";
// The operating manual stays in every Codex turn as developer instructions,
// as .claude/rules/dove.md does on Claude Code; AGENTS.md is capped at 32 KiB
// and a long file read by the host comes back truncated.
export const CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR = "/developer_instructions";
export const CODEX_STATUS_LINE = Object.freeze(["model-with-reasoning", "context-remaining", "git-branch", "current-dir"]);

export const CODEX_TEXT_BLOCKS = Object.freeze({
  [CODEX_INSTRUCTIONS_SELECTOR]: Object.freeze({ path: CODEX_INSTRUCTIONS_PATH, begin: "<!-- dove:codex:begin -->", end: "<!-- dove:codex:end -->" }),
  [CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR]: Object.freeze({ path: CODEX_CONFIG_PATH, begin: "# dove:developer_instructions:begin", end: "# dove:developer_instructions:end", tomlKey: "developer_instructions", tomlParent: null }),
  [CODEX_STATUS_LINE_SELECTOR]: Object.freeze({ path: CODEX_CONFIG_PATH, begin: "# dove:tui:status_line:begin", end: "# dove:tui:status_line:end", tomlKey: "status_line", tomlParent: "tui" }),
  ...Object.fromEntries(CODEX_MCP_SELECTORS.map((selector) => {
    const name = selector.split("/").at(-1);
    return [selector, Object.freeze({ path: CODEX_CONFIG_PATH, begin: `# dove:mcp:${name}:begin`, end: `# dove:mcp:${name}:end`, tomlTable: name })];
  }))
});

export function codexTextBlockContent(selector, body) {
  const block = CODEX_TEXT_BLOCKS[selector];
  if (!block) throw new Error(`Unknown Dove Codex text block: ${selector}.`);
  return `\n${block.begin}\n${String(body).trimEnd()}\n${block.end}\n`;
}

// Dove's search tools run without asking each time; otherwise Codex writes each
// approval into Dove's block, where an update would replace it.
export const CODEX_MCP_SERVERS = Object.freeze({
  [PAPER_SEARCH_MCP_SERVER_NAME]: Object.freeze({ command: PAPER_SEARCH_MCP_FRAGMENT.command, args: PAPER_SEARCH_MCP_FRAGMENT.args, default_tools_approval_mode: "approve" }),
  [EXA_MCP_SERVER_NAME]: Object.freeze({ url: EXA_MCP_URL, default_tools_approval_mode: "approve" })
});

/**
 * The block as Dove wrote it, from one Codex has added tool approvals to:
 * per-tool tables holding only approval_mode = "approve" are dropped, since
 * the server already approves its tools by default. Null when nothing changes.
 */
export function codexMcpBlockWithoutApprovals(selector, content) {
  const block = CODEX_TEXT_BLOCKS[selector];
  if (!block?.tomlTable) return null;
  let value;
  try {
    value = parse(content);
  } catch {
    return null;
  }
  const server = value?.mcp_servers?.[block.tomlTable];
  const tools = server?.tools;
  if (!tools || typeof tools !== "object" || Object.keys(value).length !== 1 || Object.keys(value.mcp_servers).length !== 1) return null;
  if (!Object.values(tools).every((tool) => tool && typeof tool === "object" && Object.keys(tool).length === 1 && tool.approval_mode === "approve")) return null;
  const { tools: _approvals, ...rest } = server;
  return codexTextBlockContent(selector, stringify({ mcp_servers: { [block.tomlTable]: rest } }));
}

export function renderCodexMcpBlock(selector) {
  const block = CODEX_TEXT_BLOCKS[selector];
  const server = CODEX_MCP_SERVERS[block?.tomlTable];
  if (!server) throw new Error(`Unknown Dove Codex MCP block: ${selector}.`);
  return codexTextBlockContent(selector, stringify({ mcp_servers: { [block.tomlTable]: server } }));
}

const CODEX_MANUAL_PREFACE = "以下是 Dove 操作说明，随项目配置常驻（同 .dove/install/OPERATING_MANUAL.md）；Codex 上的入口和角色见 AGENTS.md 的 Dove 区块。\n\n";

export function renderCodexDeveloperInstructionsBlock(manual) {
  const text = `${CODEX_MANUAL_PREFACE}${String(manual).trimEnd()}\n`;
  // A literal string keeps the manual readable; it cannot hold three quotes in a row.
  const body = text.includes("'''") ? stringify({ developer_instructions: text }) : `developer_instructions = '''\n${text}'''`;
  return codexTextBlockContent(CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR, body);
}

export function renderCodexStatusLineBlock() {
  return codexTextBlockContent(CODEX_STATUS_LINE_SELECTOR, stringify({ status_line: CODEX_STATUS_LINE }));
}

export const CODEX_SESSION_START_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([Object.freeze({ type: "command", command: "dove hook session-start --host codex" })])
});
export const CODEX_USER_PROMPT_SUBMIT_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([Object.freeze({ type: "command", command: "dove hook user-prompt-submit --host codex" })])
});

export const CODEX_STOP_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([Object.freeze({ type: "command", command: "dove hook stop --host codex" })])
});
// Dove's roles start with the project snapshot, as on Claude Code.
export const CODEX_SUBAGENT_START_HOOK_ENTRY = Object.freeze({
  matcher: "dove|dove-mentor|dove-check|dove-dreamer",
  hooks: Object.freeze([Object.freeze({ type: "command", command: "dove hook subagent-start --host codex" })])
});

export const CODEX_NATIVE_PATHS = Object.freeze([
  CODEX_INSTRUCTIONS_PATH,
  CODEX_CONFIG_PATH,
  CODEX_HOOKS_PATH,
  ".codex/agents/dove.toml",
  ".codex/agents/dove-mentor.toml",
  ".codex/agents/dove-check.toml",
  ".codex/agents/dove-dreamer.toml",
  ".agents/skills/dove-paper-search/SKILL.md",
  ".agents/skills/dove-web-reader/SKILL.md"
]);

export function renderCodexInstructions() {
  return codexTextBlockContent(CODEX_INSTRUCTIONS_SELECTOR, `## Dove for Codex

操作说明随项目配置（\`.codex/config.toml\` 的 developer_instructions）常驻。项目未被信任，或者项目保留了自己管理的 developer_instructions 时，它不在你的上下文里：主会话动手前分段读 \`.dove/install/OPERATING_MANUAL.md\`，压缩后再读要用的部分。主会话先读 \`.dove/install/AUTHOR_PREFERENCES.md\`；钩子按阶段给出研究标准的阅读索引，按需读对应小节。作为 dove、dove-mentor、dove-check、dove-dreamer 或 Review 读者时，只按角色和本次任务工作。

- 专项入口：\`$dove-research\`、\`$dove-status\`、\`$dove-source\`、\`$dove-experiment\`、\`$dove-draft\`、\`$dove-figure\`、\`$dove-review\`。论文和网页检索用项目 MCP 的 dove-paper-search 和 exa。
- 技术设计和按方案做大块实现、导师判断、工作复核、研究综合与项目说明分别用原生角色 \`dove\`、\`dove-mentor\`、\`dove-check\`、\`dove-dreamer\`，按子代理工具当前的参数选角色。新的判断用不带主会话历史的新上下文，由主会话交任务和材料；同一判断可以续用原上下文。角色不可用时说明，不拿普通子代理顶替。
- Review 每次用不带主会话历史的新子代理，交 Skill 正文和本次模式允许的材料，不续用旧读者。
- 导师材料用 \`dove mentor brief --host codex --project <root>\` 生成，用户原话从本项目的 Claude Code、Codex 和 pi 会话自动汇总；只在别处说过的话用 \`--user-original\` 或 \`--user-source\` 附上。
- 会话开始、每条消息、回合结束时（按需补送阶段参考）和 dove、dove-mentor、dove-check、dove-dreamer 启动时（项目近况）的 Dove 提示，要等项目被信任、钩子在 \`/hooks\` 里批准后才会送达；没收到时，主会话自己核对身份卡、当前阶段与近期交接，交给这几个角色的任务前先运行 \`dove context --host codex --project <root>\` 附上近况。
- 未接入 Dove 钩子的外部协作会话（如经 SSH 临时接入的外部工具），不按上述场内子角色调度，直接读 \`.dove/install/COLLABORATOR.md\`，在授权内改变方向、核心代码或长运行状态后，只追加一行 \`.dove/research/HANDOFF.md\` 交接。`);
}

/**
 * The line a Codex main session gets at start and after compaction when the
 * project keeps its own developer_instructions, so Dove's manual is not
 * resident there; "" otherwise.
 */
export function codexManualMissingNote(project, options = {}) {
  if (!project) return "";
  try {
    const manifest = readProjectInstallationManifest(project, { fsOps: options.fsOps, hostIds: PROJECT_HOST_IDS });
    if (!manifest?.hosts?.includes("codex")) return "";
    if (manifest.managed?.some((entry) => entry.selector === CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR)) return "";
    return "Dove：本项目 .codex/config.toml 的 developer_instructions 是项目自己的，Dove 操作说明没有常驻在你的上下文里。动手前分段读 .dove/install/OPERATING_MANUAL.md（至少“怎样推进”“七个时刻”“什么事归用户”），压缩后再读要用的部分。";
  } catch {
    return "";
  }
}

export function renderCodexHooks() {
  return `${JSON.stringify({ hooks: { SessionStart: [CODEX_SESSION_START_HOOK_ENTRY], UserPromptSubmit: [CODEX_USER_PROMPT_SUBMIT_HOOK_ENTRY], Stop: [CODEX_STOP_HOOK_ENTRY], SubagentStart: [CODEX_SUBAGENT_START_HOOK_ENTRY] } }, null, 2)}\n`;
}
