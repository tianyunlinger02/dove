export const PAPER_SEARCH_MCP_SERVER_NAME = "dove-paper-search";
export const PAPER_SEARCH_MCP_PATH = ".mcp.json";
export const PAPER_SEARCH_MCP_SELECTOR = `/mcpServers/${PAPER_SEARCH_MCP_SERVER_NAME}`;
export const PAPER_SEARCH_PACKAGE = "paper-search-mcp";
export const PAPER_SEARCH_PACKAGE_VERSION = "0.1.4";
export const PAPER_SEARCH_PACKAGE_SPECIFIER = `${PAPER_SEARCH_PACKAGE}==${PAPER_SEARCH_PACKAGE_VERSION}`;
export const PAPER_SEARCH_SUPPORT_SKILL_PATH = ".claude/skills/dove-paper-search/SKILL.md";

// Started through Dove, which runs the pinned package with uvx and gives its
// network calls a timeout (see paper-search-runner.mjs).
export const PAPER_SEARCH_MCP_FRAGMENT = Object.freeze({
  type: "stdio",
  command: "dove",
  args: Object.freeze(["paper-search-server"])
});

export function renderPaperSearchSupportSkill({ hostId = "claude" } = {}) {
  return `---
name: dove-paper-search
description: 当前工作需要论文时，用 dove-paper-search 检索、核对、下载并读正文。
${hostId === "claude" ? "user-invocable: false\n" : ""}---

# Dove 论文检索

用 \`dove-paper-search\` 找论文、核对信息和读正文：Claude Code 和 Codex 里是 MCP 服务器，pi 里是 Dove 扩展的 \`dove_paper_search\` 工具（先用 tool=\"list\" 看有哪些工具）。

- 按问题选来源，不遍历所有索引。
- 需要 DOI 时先用 \`get_crossref_paper_by_doi\`，再模糊搜标题；核对标题、作者、年份和版本。
- 元数据不等于论文。判断某篇支持主张前读实际正文，说清读了全文、摘要还是元数据。
- 优先用来源自身的开放下载；需要 \`download_with_fallback\` 时传 \`use_scihub: false\`。
- 工具不可用就用 arXiv／Crossref API、出版方、OpenReview 或 \`curl\` 下载 PDF 后读，不把检索故障当作没有论文。
`;
}
