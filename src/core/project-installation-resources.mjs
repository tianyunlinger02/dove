import { semanticDigest, sha256 } from "./semantic-digest.mjs";

import {
  DOVE_CLAUDE_SESSION_START_HOOK_ENTRY,
  DOVE_CLAUDE_STOP_HOOK_ENTRY, DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY,
  DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_ENTRY,
  DOVE_CLAUDE_SETTINGS_PATH,
  DOVE_CLAUDE_STATUS_LINE,
  renderSharedOperatingManual
} from "./ambient-policy.mjs";
import {
  PAPER_SEARCH_MCP_FRAGMENT,
  PAPER_SEARCH_MCP_PATH,
  PAPER_SEARCH_MCP_SELECTOR
} from "./paper-search-integration.mjs";
import { EXA_MCP_FRAGMENT, EXA_MCP_SELECTOR } from "./web-access-integration.mjs";
import { generatedAdapterEntries, generatedAuthorPreferencesReferenceEntries, generatedClaudeAmbientProjectEntries, generatedCodexNativeEntries, generatedDshNativeEntries, generatedPiNativeEntries, generatedResearchQualityReferenceEntries, generatedSkillHostSharedEntries } from "../../scripts/generate-command-adapters.mjs";
import { CODEX_CONFIG_PATH, CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR, CODEX_HOOKS_PATH, CODEX_INSTRUCTIONS_PATH, CODEX_INSTRUCTIONS_SELECTOR, CODEX_MCP_SELECTORS, CODEX_SESSION_START_HOOK_ENTRY, CODEX_STATUS_LINE_SELECTOR, CODEX_STOP_HOOK_ENTRY, CODEX_SUBAGENT_START_HOOK_ENTRY, CODEX_USER_PROMPT_SUBMIT_HOOK_ENTRY, renderCodexDeveloperInstructionsBlock, renderCodexInstructions, renderCodexMcpBlock, renderCodexStatusLineBlock } from "./codex-integration.mjs";
import { DOVE_INTERNAL_METHOD_PATHS, SKILL_HOST_IDS, SKILL_HOST_SHARED_PATHS } from "./command-manifest.mjs";
import { generatedDoveAgentEntries } from "./dove-agent-definition.mjs";

export const USER_PROMPT_SUBMIT_SELECTOR = "/hooks/UserPromptSubmit[dove-user-prompt-submit]";
export const SESSION_START_SELECTOR = "/hooks/SessionStart[dove-session-start]";
export const STOP_SELECTOR = "/hooks/Stop[dove-stop]";
export const SUBAGENT_START_SELECTOR = "/hooks/SubagentStart[dove-subagent-start]";
export const STATUS_LINE_SELECTOR = "/statusLine[dove-project-directory]";
export const CLAUDE_HOST = "claude";

const FORBIDDEN_RESOURCE_PREFIXES = [".dove/", "bin/", "dist/", "mcp/", "scripts/"];

function normalizedGeneratedContent(content) {
  return `${String(content).trimEnd()}\n`;
}

export function managedKey(entry) {
  return `${entry.path}\0${entry.kind}\0${entry.selector ?? ""}`;
}

export function compareManaged(left, right) {
  return left.path.localeCompare(right.path)
    || left.kind.localeCompare(right.kind)
    || String(left.selector ?? "").localeCompare(String(right.selector ?? ""));
}

export function sameArray(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function samePackage(left, right) {
  return left.name === right.name && left.version === right.version;
}

export function sameManaged(left, right) {
  const sortedLeft = [...left].sort(compareManaged);
  const sortedRight = [...right].sort(compareManaged);
  return sortedLeft.length === sortedRight.length
    && sortedLeft.every((entry, index) => managedKey(entry) === managedKey(sortedRight[index]) && entry.digest === sortedRight[index].digest);
}

function assertManagedResourcePath(relativePath) {
  if ([".dove/install/RESEARCH_QUALITY.md", ".dove/install/COLLABORATOR.md", ".dove/install/TOPIC_CRITERIA.md", ".dove/install/AUTHOR_PREFERENCES.md", ".dove/install/AUTHOR_PREFERENCES_FULL.md", ...SKILL_HOST_SHARED_PATHS, ...Object.values(DOVE_INTERNAL_METHOD_PATHS)].includes(relativePath)) return;
  if (relativePath === ".dove" || relativePath.startsWith(".dove/")) throw new Error(`Project integration resources must not manage Dove workspace state: ${relativePath}.`);
  if (FORBIDDEN_RESOURCE_PREFIXES.some((prefix) => relativePath.startsWith(prefix))) throw new Error(`Project integration resources must not install runtime bundles: ${relativePath}.`);
}

export function claudeResources() {
  const agentEntries = generatedDoveAgentEntries().filter((entry) => entry.relativePath.startsWith(".claude/agents/"));
  const files = [
    ...generatedAdapterEntries().filter((entry) => entry.hostId === CLAUDE_HOST),
    ...generatedClaudeAmbientProjectEntries(),
    ...generatedResearchQualityReferenceEntries(),
    ...generatedAuthorPreferencesReferenceEntries(),
    ...agentEntries
  ].map((entry) => {
    const destinationPath = entry.destinationPath ?? entry.relativePath;
    assertManagedResourcePath(destinationPath);
    const content = normalizedGeneratedContent(entry.content);
    return {
      hostId: CLAUDE_HOST,
      path: destinationPath,
      kind: "exclusive-file",
      selector: null,
      content,
      digest: sha256(content)
    };
  });
  const sessionStartHook = {
    hostId: CLAUDE_HOST,
    path: DOVE_CLAUDE_SETTINGS_PATH,
    kind: "json-fragment",
    selector: SESSION_START_SELECTOR,
    fragment: DOVE_CLAUDE_SESSION_START_HOOK_ENTRY,
    digest: semanticDigest(DOVE_CLAUDE_SESSION_START_HOOK_ENTRY)
  };
  const userPromptSubmitHook = {
    hostId: CLAUDE_HOST,
    path: DOVE_CLAUDE_SETTINGS_PATH,
    kind: "json-fragment",
    selector: USER_PROMPT_SUBMIT_SELECTOR,
    fragment: DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_ENTRY,
    digest: semanticDigest(DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_ENTRY)
  };
  const stopHook = {
    hostId: CLAUDE_HOST,
    path: DOVE_CLAUDE_SETTINGS_PATH,
    kind: "json-fragment",
    selector: STOP_SELECTOR,
    fragment: DOVE_CLAUDE_STOP_HOOK_ENTRY,
    digest: semanticDigest(DOVE_CLAUDE_STOP_HOOK_ENTRY)
  };
  const subagentStartHook = {
    hostId: CLAUDE_HOST,
    path: DOVE_CLAUDE_SETTINGS_PATH,
    kind: "json-fragment",
    selector: SUBAGENT_START_SELECTOR,
    fragment: DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY,
    digest: semanticDigest(DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY)
  };
  const statusLine = {
    hostId: CLAUDE_HOST,
    path: DOVE_CLAUDE_SETTINGS_PATH,
    kind: "json-fragment",
    selector: STATUS_LINE_SELECTOR,
    fragment: DOVE_CLAUDE_STATUS_LINE,
    digest: semanticDigest(DOVE_CLAUDE_STATUS_LINE)
  };
  const paperSearch = {
    hostId: CLAUDE_HOST,
    path: PAPER_SEARCH_MCP_PATH,
    kind: "json-fragment",
    selector: PAPER_SEARCH_MCP_SELECTOR,
    fragment: PAPER_SEARCH_MCP_FRAGMENT,
    digest: semanticDigest(PAPER_SEARCH_MCP_FRAGMENT)
  };
  const exa = {
    hostId: CLAUDE_HOST,
    path: PAPER_SEARCH_MCP_PATH,
    kind: "json-fragment",
    selector: EXA_MCP_SELECTOR,
    fragment: EXA_MCP_FRAGMENT,
    digest: semanticDigest(EXA_MCP_FRAGMENT)
  };
  const resources = [...files, sessionStartHook, userPromptSubmitHook, stopHook, subagentStartHook, statusLine, paperSearch, exa];
  if (new Set(resources.map(managedKey)).size !== resources.length) throw new Error("Generated project integration resources contain duplicate manifest entries.");
  return resources;
}

// Skills and on-demand methods share the existing managed-resource path with
// the manual, agent notes and references; native hooks and settings are added separately.
export function skillHostResources(hostId) {
  return [
    ...generatedAdapterEntries().filter((entry) => entry.hostId === hostId),
    ...generatedSkillHostSharedEntries().filter((entry) => entry.hostId === hostId)
  ].map((entry) => {
    const destinationPath = entry.destinationPath ?? entry.relativePath;
    assertManagedResourcePath(destinationPath);
    const content = normalizedGeneratedContent(entry.content);
    return { hostId, path: destinationPath, kind: "exclusive-file", selector: null, content, digest: sha256(content) };
  });
}

export function codexResources() {
  const files = generatedCodexNativeEntries()
    .filter((entry) => ![CODEX_INSTRUCTIONS_PATH, CODEX_CONFIG_PATH, CODEX_HOOKS_PATH].includes(entry.destinationPath))
    .map((entry) => {
      const content = normalizedGeneratedContent(entry.content);
      return { hostId: "codex", path: entry.destinationPath, kind: "exclusive-file", selector: null, content, digest: sha256(content) };
    });
  const blocks = [
    { path: CODEX_INSTRUCTIONS_PATH, selector: CODEX_INSTRUCTIONS_SELECTOR, content: renderCodexInstructions() },
    { path: CODEX_CONFIG_PATH, selector: CODEX_DEVELOPER_INSTRUCTIONS_SELECTOR, content: renderCodexDeveloperInstructionsBlock(renderSharedOperatingManual()) },
    ...CODEX_MCP_SELECTORS.map((selector) => ({ path: CODEX_CONFIG_PATH, selector, content: renderCodexMcpBlock(selector) })),
    { path: CODEX_CONFIG_PATH, selector: CODEX_STATUS_LINE_SELECTOR, content: renderCodexStatusLineBlock() }
  ].map((entry) => ({ ...entry, hostId: "codex", kind: "text-block", digest: sha256(entry.content) }));
  const hooks = [
    [SESSION_START_SELECTOR, CODEX_SESSION_START_HOOK_ENTRY],
    [USER_PROMPT_SUBMIT_SELECTOR, CODEX_USER_PROMPT_SUBMIT_HOOK_ENTRY],
    [STOP_SELECTOR, CODEX_STOP_HOOK_ENTRY],
    [SUBAGENT_START_SELECTOR, CODEX_SUBAGENT_START_HOOK_ENTRY]
  ].map(([selector, fragment]) => ({ hostId: "codex", path: CODEX_HOOKS_PATH, kind: "json-fragment", selector, fragment, digest: semanticDigest(fragment) }));
  return [...skillHostResources("codex"), ...files, ...blocks, ...hooks];
}

// A host's own whole files (pi's extension, dsh's manual and hooks file) beside its Skills and shared files.
function nativeFileResources(hostId, entries) {
  return [...skillHostResources(hostId), ...entries.map((entry) => {
    assertManagedResourcePath(entry.destinationPath);
    const content = normalizedGeneratedContent(entry.content);
    return { hostId, path: entry.destinationPath, kind: "exclusive-file", selector: null, content, digest: sha256(content) };
  })];
}

export function piResources() {
  return nativeFileResources("pi", generatedPiNativeEntries());
}

export function dshResources() {
  return nativeFileResources("dsh", generatedDshNativeEntries());
}

export function resourcesForHosts(hosts) {
  const selected = [
    ...(hosts.includes(CLAUDE_HOST) ? claudeResources() : []),
    ...(hosts.includes("codex") ? codexResources() : []),
    ...(hosts.includes("pi") ? piResources() : []),
    ...(hosts.includes("dsh") ? dshResources() : []),
    ...SKILL_HOST_IDS.filter((hostId) => !["codex", "pi", "dsh"].includes(hostId) && hosts.includes(hostId)).flatMap(skillHostResources)
  ];
  const resources = new Map();
  for (const entry of selected) {
    const key = managedKey(entry);
    const prior = resources.get(key);
    if (prior && prior.digest !== entry.digest) throw new Error(`Dove hosts disagree on shared integration resource: ${entry.path}.`);
    resources.set(key, entry);
  }
  return [...resources.values()].sort(compareManaged);
}

export function desiredManaged(resources) {
  return resources.map(({ path: relativePath, kind, selector, digest }) => ({ path: relativePath, kind, selector, digest })).sort(compareManaged);
}
