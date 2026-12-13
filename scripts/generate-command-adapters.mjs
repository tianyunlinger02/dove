import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { writeFileSetTransaction } from "../src/core/file-set-transaction.mjs";
import {
  DOVE_CLAUDE_AMBIENT_RULE_PATH,
  renderSharedOperatingManual
} from "../src/core/ambient-policy.mjs";
import { DOVE_AGENT_SURFACES, generatedDoveAgentEntries, generatedCodexAgentEntries, renderDoveMentorInstructions, renderDoveCheckInstructions, renderDoveDreamerInstructions } from "../src/core/dove-agent-definition.mjs";
import { CODEX_CONFIG_PATH, CODEX_INSTRUCTIONS_PATH, CODEX_HOOKS_PATH, CODEX_MCP_SELECTORS, renderCodexDeveloperInstructionsBlock, renderCodexInstructions, renderCodexMcpBlock, renderCodexHooks, renderCodexStatusLineBlock } from "../src/core/codex-integration.mjs";
import {
  DOVE_COLLABORATOR_REFERENCE_PATH,
  DOVE_RESEARCH_QUALITY_REFERENCE_PATH,
  renderDoveCollaboratorReference,
  renderDoveResearchQualityReference
} from "../src/core/dove-research-contract.mjs";
import {
  DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH,
  DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH,
  renderDoveAuthorPreferencesReference,
  renderDoveAuthorPreferencesFullReference
} from "../src/core/dove-author-preferences.mjs";
import { DOVE_TOPIC_CRITERIA_REFERENCE_PATH, renderDoveTopicCriteriaReference } from "../src/core/dove-topic-criteria.mjs";
import { renderDoveAgentInstructions } from "../src/core/dove-agent-persona.mjs";
import { PI_EXTENSION_PATH, renderPiExtension } from "../src/core/pi-integration.mjs";
import { DSH_HOOKS_PATH, DSH_INSTRUCTIONS_PATH, renderDshHooks, renderDshInstructions } from "../src/core/dsh-integration.mjs";
import {
  PAPER_SEARCH_SUPPORT_SKILL_PATH,
  renderPaperSearchSupportSkill
} from "../src/core/paper-search-integration.mjs";
import {
  EXA_WEB_SUPPORT_SKILL_PATH,
  renderExaWebSupportSkill
} from "../src/core/web-access-integration.mjs";
import {
  COMMAND_SURFACES,
  PROJECT_HOST_IDS,
  SKILL_HOST_IDS,
  SKILL_HOST_SHARED_PATHS,
  adapterPathForCommand,
  hostCommandSlug,
  packageResourcePath
} from "../src/core/command-manifest.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_ROOT = path.resolve(__dirname, "..");

function yamlString(value) {
  return JSON.stringify(String(value).replace(/\n/g, " "));
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function exampleBullets(command) {
  const examples = command.examples;
  if (!Array.isArray(examples)) return [];
  return examples.map((example) => String(example).trim()).filter(Boolean);
}


function renderBullets(bullets) {
  return bullets.map((bullet) => `- ${bullet}`).join("\n");
}

function renderListSection(title, items) {
  const values = Array.isArray(items) ? items.filter(Boolean) : [];
  return values.length > 0 ? `### ${title}\n\n${renderBullets(values)}` : "";
}

// A long practice list can be split into titled groups; `actions` stays the flat list.
function renderActions(contract) {
  if (Array.isArray(contract.actionGroups) && contract.actionGroups.length > 0) {
    return `### 具体做法\n\n${contract.actionGroups.map((group) => `#### ${group.title}\n\n${renderBullets(group.items)}`).join("\n\n")}`;
  }
  return Array.isArray(contract.actions) && contract.actions.length > 0 ? `### 具体做法\n\n${renderBullets(contract.actions)}` : "";
}

function renderHostGuidance(contract, hostId) {
  const hostGuidance = contract.hostGuidance ?? {};
  const values = unique([
    ...(hostGuidance.common ?? []),
    ...(hostId ? hostGuidance[hostId] ?? [] : [])
  ]);
  return renderListSection("使用宿主工具", values);
}

function renderReturnWith(contract) {
  return renderListSection("交付内容", contract.returnWith);
}

function renderCapabilityContract(command, hostId = null) {
  const contract = command.contract;
  if (!contract) return "";
  const sections = [
    command.claude?.context === "fork"
      ? "## 怎么做\n\n你就是本次独立评价上下文，只完成当前请求指定的模式并返回；材料准备、保存意见和修改由主会话完成。"
      : "## 怎么做\n\n按当前问题使用这些做法。",
    `### 用途\n\n${contract.purpose}`,
    `### 适用情况\n\n${contract.when}`,
    renderListSection("要判断什么", contract.responsibilities),
    renderListSection("工作范围", contract.boundaries),
    renderActions(contract),
    ...Object.values(contract.modes ?? {}).map((mode) => `### ${mode.title}\n\n${mode.instructions}`),
    contract.modelPrompt ? `### 可调整的模型提示\n\n按本次科学内容和参考填入相关项，不把它当固定布局或画风。\n\n\`\`\`text\n${contract.modelPrompt}\n\`\`\`` : "",
    renderListSection("不替代什么", contract.nonGoals),
    renderListSection("什么时候找用户", contract.clarification),
    renderHostGuidance(contract, hostId),
    renderReturnWith(contract)
  ].filter(Boolean);
  return sections.join("\n\n");
}

function renderExamples(command) {
  const examples = exampleBullets(command);
  return examples.length > 0 ? `\n\n## 示例\n\n${examples.map((example) => `- \`${example}\``).join("\n")}` : "";
}

function renderArgumentBlock(hostId) {
  if (hostId !== "claude") return "";
  return "## 当前请求\n\n$ARGUMENTS";
}

// The project rule (operating manual) owns every shared instruction; a Skill
// carries only its own practice, so nothing is stated twice in one context.
function renderBody(command, heading, hostId = null) {
  const purpose = command.summary;
  const args = renderArgumentBlock(hostId);
  const examples = renderExamples(command);
  const contract = renderCapabilityContract(command, hostId);
  return [`# ${heading}`, purpose, args, examples.trim(), contract].filter(Boolean).join("\n\n") + "\n";
}

function renderFrontmatter(command, fields = {}) {
  const lines = ["---"];
  if (fields.name) {
    lines.push(`name: ${fields.name}`);
  }
  lines.push(`description: ${yamlString(command.summary)}`);
  if (fields.argumentHint) {
    lines.push(`argument-hint: ${yamlString(fields.argumentHint)}`);
  }
  if (fields.userInvocable === false) lines.push("user-invocable: false");
  if (fields.execution) {
    lines.push(`context: ${fields.execution.context}`, `agent: ${fields.execution.agent}`);
    lines.push(`allowed-tools: ${fields.execution.allowedTools.join(", ")}`);
    lines.push(`disallowed-tools: ${fields.execution.disallowedTools.join(", ")}`);
  }
  lines.push("---", "");
  return lines.join("\n");
}

function renderMarkdownCommand(command, heading, hostId = null) {
  const argumentHint = command.claude?.context === "fork"
    ? "模式（科学审稿／语言与排版对照审查／冷读）、PDF／页面路径、投稿目标、该模式所需标准与材料；冷读可直接粘贴命令输出正文"
    : "可选：请求、产物路径、投稿目标、约束或后续背景";
  return `${renderFrontmatter(command, { argumentHint, execution: command.claude, userInvocable: command.userInvocable })}\n${renderBody(command, heading, hostId)}`;
}

// Other hosts consume the same practice through Agent Skills folders. Review
// must not send the author's manual or project state into its reader context.
const SKILL_HOST_PREFACE = "这个宿主通过技能文件接入 Dove；钩子、状态栏和子上下文是否可用，以宿主实际能力为准。用这个技能前先读 `.dove/install/OPERATING_MANUAL.md`。";

function renderSkillAdapter(hostId, command) {
  const preface = command.claude?.context === "fork"
    ? "主会话把本 Skill 与本次模式允许的材料交给一个新的独立子上下文；若你已是该上下文，直接完成本次评价，不再委派。不先读作者操作说明或执行记录；宿主没有独立子上下文时说明只能作者自查。"
    : SKILL_HOST_PREFACE;
  const body = [`# ${command.id}`, command.summary, preface, renderCapabilityContract(command, hostId)].filter(Boolean).join("\n\n");
  return `${renderFrontmatter(command, { name: `dove-${hostCommandSlug(command.id)}`, userInvocable: hostId === "dsh" ? command.userInvocable : undefined })}\n${body}\n`;
}

export function renderCommandAdapter(hostId, command) {
  if (hostId === "claude") return renderMarkdownCommand(command, command.id, hostId);
  if ((hostId === "codex" || hostId === "pi") && command.userInvocable === false) {
    return renderBody(command, command.id, hostId);
  }
  if (SKILL_HOST_IDS.includes(hostId)) return renderSkillAdapter(hostId, command);
  throw new Error(`Unknown host adapter: ${hostId}`);
}

const SKILL_HOST_MANUAL_PREFACE = `> 科研规则和 Claude Code 用的是同一份。
> - 钩子：Codex（项目信任、在 \`/hooks\` 批准后）、pi（Dove 扩展，项目信任后）和 dsh（装了钩子桥接插件后）在启动与压缩恢复时给项目近况，普通消息送变化与出处，阶段变化时给按需阅读索引，回合结束时按需提醒。没收到时，主会话自己核对身份卡、当前阶段与最近交接，超时或停滞按下面对应时刻自己判断。
> - 导师材料用 \`dove mentor brief --host <宿主名> --project <项目根目录>\` 生成。用户原话从本项目的 Claude Code、Codex 和 pi 会话自动汇总；在 dsh 里说的话用 \`--user-original\` 或 \`--user-source\` 附上，缺了不代表用户没说过。
> - dove 技术协作者、dove-mentor、dove-check、dove-dreamer：Codex 用同名原生角色，pi 用 Dove 扩展的 \`dove_agent\` 工具；dsh 用宿主的独立子上下文，分别交 \`.dove/install/DOVE.md\`、\`.dove/install/MENTOR.md\`、\`.dove/install/CHECK.md\` 或 \`.dove/install/DREAMER.md\`，再交任务和材料。dsh 派活时用 \`dove context --host dsh --project <项目根目录>\` 生成项目近况，一起交给子上下文。角色不可用时如实说明，主会话在授权内承担技术工作；作者自查不当独立判断，不代作 Dreamer 发布。
> - 论文 Review 由 Skill 在新的独立上下文运行，按模式给材料。

`;

function renderSkillHostAgentFile(body, command, scope = "只读任务") {
  return `> 用宿主的独立子上下文，按本次${scope}工作；做不到就说明。${command}\n\n${body}`;
}

export function skillHostSharedContents() {
  const manual = renderSharedOperatingManual();
  return [
    [SKILL_HOST_SHARED_PATHS[0], `${SKILL_HOST_MANUAL_PREFACE}${manual}`],
    [SKILL_HOST_SHARED_PATHS[1], renderSkillHostAgentFile(renderDoveMentorInstructions(), "导师材料用 `dove mentor brief --host <宿主名> --project <项目根目录>` 生成。")],
    [SKILL_HOST_SHARED_PATHS[2], renderSkillHostAgentFile(renderDoveCheckInstructions(), "交代本次工作段、用户原话和可见工具结果来源、实际产物路径；针对同一发现的修正可以在原上下文续查。")],
    [SKILL_HOST_SHARED_PATHS[3], renderSkillHostAgentFile(renderDoveAgentInstructions(), "交代用户目标和核心原话、相关结果与纠正、当前方法、相关代码和数据路径、实际资源和本次范围。", "任务与授权范围")],
    [SKILL_HOST_SHARED_PATHS[4], `> 用宿主的原生独立子上下文，理解研究并让用户看懂，按需整理项目；不能运行该上下文就说明。宿主交代本次问题、当前主线、现行入口和正在跑的运行；取材料与保存按下面的 dove dream 路径执行，不另调文字 API。\n\n${renderDoveDreamerInstructions()}`]
  ];
}

export function generatedSkillHostSharedEntries() {
  return SKILL_HOST_IDS.flatMap((hostId) => [
    ...skillHostSharedContents(),
    [DOVE_RESEARCH_QUALITY_REFERENCE_PATH, renderDoveResearchQualityReference()],
    [DOVE_COLLABORATOR_REFERENCE_PATH, renderDoveCollaboratorReference()],
    [DOVE_TOPIC_CRITERIA_REFERENCE_PATH, renderDoveTopicCriteriaReference()],
    [DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH, renderDoveAuthorPreferencesReference()],
    [DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH, renderDoveAuthorPreferencesFullReference()]
  ].map(([destinationPath, content]) => ({
    hostId,
    destinationPath,
    relativePath: packageResourcePath(hostId, destinationPath),
    content
  })));
}

export function generatedCodexNativeEntries() {
  return [
    { destinationPath: CODEX_INSTRUCTIONS_PATH, content: renderCodexInstructions() },
    { destinationPath: CODEX_CONFIG_PATH, content: `${renderCodexDeveloperInstructionsBlock(renderSharedOperatingManual())}${CODEX_MCP_SELECTORS.map(renderCodexMcpBlock).join("")}\n[tui]\n${renderCodexStatusLineBlock()}` },
    { destinationPath: CODEX_HOOKS_PATH, content: renderCodexHooks() },
    ...generatedCodexAgentEntries(),
    { destinationPath: ".agents/skills/dove-paper-search/SKILL.md", content: renderPaperSearchSupportSkill({ hostId: "codex" }) },
    { destinationPath: ".agents/skills/dove-web-reader/SKILL.md", content: renderExaWebSupportSkill({ hostId: "codex" }) }
  ].map((entry) => ({ ...entry, hostId: "codex", relativePath: packageResourcePath("codex", entry.destinationPath) }));
}

// pi: the project extension plus the same two source skills Codex installs.
export function generatedPiNativeEntries() {
  return [
    { destinationPath: PI_EXTENSION_PATH, content: renderPiExtension() },
    { destinationPath: ".agents/skills/dove-paper-search/SKILL.md", content: renderPaperSearchSupportSkill({ hostId: "codex" }) },
    { destinationPath: ".agents/skills/dove-web-reader/SKILL.md", content: renderExaWebSupportSkill({ hostId: "codex" }) }
  ].map((entry) => ({ ...entry, hostId: "pi", relativePath: packageResourcePath("pi", entry.destinationPath) }));
}

// dsh: the manual where only dsh reads it, and the hooks file its Claude Code hooks bridge runs.
export function generatedDshNativeEntries() {
  return [
    { destinationPath: DSH_INSTRUCTIONS_PATH, content: renderDshInstructions(skillHostSharedContents()[0][1]) },
    { destinationPath: DSH_HOOKS_PATH, content: renderDshHooks() }
  ].map((entry) => ({ ...entry, hostId: "dsh", relativePath: packageResourcePath("dsh", entry.destinationPath) }));
}

export function generatedHostNativeEntries() {
  return [...generatedCodexNativeEntries(), ...generatedPiNativeEntries(), ...generatedDshNativeEntries()];
}

export function generatedAdapterEntries() {
  return PROJECT_HOST_IDS.flatMap((hostId) => COMMAND_SURFACES.map((command) => ({
    hostId,
    command,
    destinationPath: adapterPathForCommand(hostId, command),
    relativePath: packageResourcePath(hostId, adapterPathForCommand(hostId, command)),
    content: renderCommandAdapter(hostId, command)
  })));
}

function referenceEntries(pairs) {
  return pairs.map(([destinationPath, content]) => ({
    hostId: "claude",
    destinationPath,
    relativePath: packageResourcePath("claude", destinationPath),
    content
  }));
}

export function generatedResearchQualityReferenceEntries() {
  return referenceEntries([
    [DOVE_RESEARCH_QUALITY_REFERENCE_PATH, renderDoveResearchQualityReference()],
    [DOVE_COLLABORATOR_REFERENCE_PATH, renderDoveCollaboratorReference()],
    [DOVE_TOPIC_CRITERIA_REFERENCE_PATH, renderDoveTopicCriteriaReference()]
  ]);
}

export function generatedAuthorPreferencesReferenceEntries() {
  return referenceEntries([
    [DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH, renderDoveAuthorPreferencesReference()],
    [DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH, renderDoveAuthorPreferencesFullReference()]
  ]);
}

export function generatedClaudeAmbientProjectEntries() {
  return [
    { destinationPath: DOVE_CLAUDE_AMBIENT_RULE_PATH, relativePath: packageResourcePath("claude", DOVE_CLAUDE_AMBIENT_RULE_PATH), content: renderSharedOperatingManual() },
    { destinationPath: PAPER_SEARCH_SUPPORT_SKILL_PATH, relativePath: packageResourcePath("claude", PAPER_SEARCH_SUPPORT_SKILL_PATH), content: renderPaperSearchSupportSkill() },
    { destinationPath: EXA_WEB_SUPPORT_SKILL_PATH, relativePath: packageResourcePath("claude", EXA_WEB_SUPPORT_SKILL_PATH), content: renderExaWebSupportSkill() }
  ];
}

export function generatedDoveAgentSurfaceEntries() {
  return generatedDoveAgentEntries().map((entry) => ({
    ...entry,
    destinationPath: entry.relativePath,
    relativePath: packageResourcePath("claude", entry.relativePath)
  }));
}

function existingGeneratedDoveAgentPaths(root) {
  return [
    ...Object.values(DOVE_AGENT_SURFACES).map((relativePath) => packageResourcePath("claude", relativePath))
  ].filter((relativePath) => fs.existsSync(path.join(root, relativePath))).sort();
}

export function writeGeneratedDoveAgentSurfaces(root = PACKAGE_ROOT, options = {}) {
  const entries = generatedDoveAgentSurfaceEntries();
  const expectedPaths = new Set(entries.map((entry) => entry.relativePath));
  const staleEntries = existingGeneratedDoveAgentPaths(root)
    .filter((relativePath) => !expectedPaths.has(relativePath))
    .map((relativePath) => ({ root, relativePath, delete: true, force: true, label: "Stale generated Dove agent surface path" }));
  return writeFileSetTransaction([
    ...entries.map((entry) => ({
      root,
      relativePath: entry.relativePath,
      content: `${entry.content.trimEnd()}\n`,
      encoding: "utf8",
      force: true,
      label: "Generated Dove agent surface path"
    })),
    ...staleEntries
  ], { fsOps: options.fsOps, transactionBase: ".claude/tmp/dove-generated-transactions" });
}

export function checkGeneratedDoveAgentSurfaces(root = PACKAGE_ROOT) {
  const entries = generatedDoveAgentSurfaceEntries();
  const expectedPaths = new Set(entries.map((entry) => entry.relativePath));
  const drift = entries.flatMap((entry) => {
    const absolutePath = path.join(root, entry.relativePath);
    if (!fs.existsSync(absolutePath)) return [{ relativePath: entry.relativePath, reason: "missing" }];
    return fs.readFileSync(absolutePath, "utf8") === `${entry.content.trimEnd()}\n`
      ? []
      : [{ relativePath: entry.relativePath, reason: "content differs" }];
  });
  for (const relativePath of existingGeneratedDoveAgentPaths(root)) {
    if (!expectedPaths.has(relativePath)) drift.push({ relativePath, reason: "stale" });
  }
  return drift;
}

const MAX_GENERATED_CLEANUP_WARNINGS = 20;

export function generatedWriteSummary(...transactions) {
  const reportedCleanupWarnings = transactions.flatMap((transaction) => transaction?.cleanupWarnings ?? []);
  const cleanupWarnings = reportedCleanupWarnings.slice(0, MAX_GENERATED_CLEANUP_WARNINGS);
  const omittedCleanupWarningCount = transactions.reduce(
    (count, transaction) => count + (transaction?.omittedCleanupWarningCount ?? 0),
    reportedCleanupWarnings.length - cleanupWarnings.length
  );
  return {
    written: transactions.flatMap((transaction) => transaction?.writtenPaths ?? []),
    ...(cleanupWarnings.length > 0 || omittedCleanupWarningCount > 0
      ? { cleanupWarnings, omittedCleanupWarningCount }
      : {})
  };
}

function listFiles(root, relativeDir, acceptPath) {
  const absoluteDir = path.join(root, relativeDir);
  if (!fs.existsSync(absoluteDir)) {
    return [];
  }
  const files = [];
  const stack = [relativeDir];
  while (stack.length > 0) {
    const currentDir = stack.pop();
    for (const entry of fs.readdirSync(path.join(root, currentDir), { withFileTypes: true })) {
      const relativePath = path.join(currentDir, entry.name).split(path.sep).join("/");
      if (entry.isDirectory()) {
        stack.push(relativePath);
      } else if (acceptPath(relativePath)) {
        files.push(relativePath);
      }
    }
  }
  return files;
}

// Earlier releases also generated the full quality reference; listing every
// generated directory lets regeneration remove files that are no longer made.
function existingGeneratedAdapterPaths(root) {
  return unique([
    ...listFiles(root, "package-resources/hosts/claude/.dove/install", (relativePath) => relativePath.endsWith(".md")),
    ...SKILL_HOST_IDS.flatMap((hostId) => listFiles(root, `package-resources/hosts/${hostId}`, () => true)),
    ...listFiles(root, "package-resources/hosts/claude/.claude/commands/dove", (relativePath) => /\/dove\/.*\.md$/.test(relativePath)),
    ...listFiles(root, "package-resources/hosts/claude/.claude/rules", (relativePath) => relativePath.endsWith("/.claude/rules/dove.md")),
    ...listFiles(root, "package-resources/hosts/claude/.claude/skills/dove-intake", (relativePath) => relativePath.endsWith("/dove-intake/SKILL.md")),
    ...listFiles(root, "package-resources/hosts/claude/.claude/skills/dove-paper-search", (relativePath) => relativePath.endsWith("/dove-paper-search/SKILL.md")),
    ...listFiles(root, "package-resources/hosts/claude/.claude/skills/dove-web-reader", (relativePath) => relativePath.endsWith("/dove-web-reader/SKILL.md"))
  ]).sort();
}

export function writeGeneratedAdapters(root = PACKAGE_ROOT, options = {}) {
  const entries = [
    ...generatedAdapterEntries().map((entry) => ({ ...entry, label: "Generated command adapter path" })),
    ...generatedResearchQualityReferenceEntries().map((entry) => ({ ...entry, label: "Generated research quality reference path" })),
    ...generatedAuthorPreferencesReferenceEntries().map((entry) => ({ ...entry, label: "Generated author preferences reference path" })),
    ...generatedClaudeAmbientProjectEntries().map((entry) => ({ ...entry, label: "Generated Claude ambient project path" })),
    ...generatedSkillHostSharedEntries().map((entry) => ({ ...entry, label: "Generated skills-host shared path" })),
    ...generatedHostNativeEntries().map((entry) => ({ ...entry, label: `Generated ${entry.hostId} project path` }))
  ];
  const expectedPaths = new Set(entries.map((entry) => entry.relativePath));
  const staleEntries = existingGeneratedAdapterPaths(root)
    .filter((relativePath) => !expectedPaths.has(relativePath))
    .map((relativePath) => ({ root, relativePath, delete: true, force: true, label: "Stale generated adapter path" }));
  return writeFileSetTransaction([
    ...entries.map((entry) => ({
      root,
      relativePath: entry.relativePath,
      content: `${entry.content.trimEnd()}\n`,
      encoding: "utf8",
      force: true,
      label: entry.label
    })),
    ...staleEntries
  ], { fsOps: options.fsOps, transactionBase: ".claude/tmp/dove-generated-transactions" });
}

export function checkGeneratedAdapters(root = PACKAGE_ROOT) {
  const entries = [...generatedAdapterEntries(), ...generatedClaudeAmbientProjectEntries(), ...generatedResearchQualityReferenceEntries(), ...generatedAuthorPreferencesReferenceEntries(), ...generatedSkillHostSharedEntries(), ...generatedHostNativeEntries()];
  const expectedPaths = new Set(entries.map((entry) => entry.relativePath));
  const drift = [];
  for (const entry of entries) {
    const absolutePath = path.join(root, entry.relativePath);
    const expected = `${entry.content.trimEnd()}\n`;
    if (!fs.existsSync(absolutePath)) {
      drift.push({ relativePath: entry.relativePath, reason: "missing" });
      continue;
    }
    const actual = fs.readFileSync(absolutePath, "utf8");
    if (actual !== expected) {
      drift.push({ relativePath: entry.relativePath, reason: "content differs" });
    }
  }
  for (const relativePath of existingGeneratedAdapterPaths(root)) {
    if (!expectedPaths.has(relativePath)) {
      drift.push({ relativePath, reason: "stale" });
    }
  }
  return drift;
}
