import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse as parseToml } from "smol-toml";

import {
  COMMAND_SURFACES,
  DOVE_INTERNAL_METHOD_PATHS,
  PACKAGE_GENERATED_SUPPORT_PATHS,
  SKILL_HOST_IDS,
  SKILL_HOST_SHARED_PATHS,
  adapterPathForCommand,
  commandAdapterPathsForHost,
  hostCommandSlug,
  packageResourcePath,
  renderDoveAmbientParticipationSection,
  renderDoveResearchDecisionReminder
} from "../../src/core/command-manifest.mjs";
import { generatedDoveAgentEntries, renderDoveMentorInstructions, renderDoveCheckInstructions, renderDoveDreamerInstructions } from "../../src/core/dove-agent-definition.mjs";
import { renderDoveAgentInstructions } from "../../src/core/dove-agent-persona.mjs";
import { CODEX_MCP_SERVERS, CODEX_NATIVE_PATHS, CODEX_STATUS_LINE, CODEX_STATUS_LINE_SELECTOR, renderCodexInstructions, renderCodexStatusLineBlock } from "../../src/core/codex-integration.mjs";
import { DOVE_COLLABORATION_PREFERENCES, renderDoveAuthorPreferencesReference, renderDoveAuthorPreferencesFullReference } from "../../src/core/dove-author-preferences.mjs";
import {
  DOVE_COLLABORATOR_REFERENCE_PATH,
  DOVE_OPERATING_DECISIONS,
  DOVE_OPERATING_MOMENTS,
  DOVE_RESEARCH_SECTIONS,
  DOVE_RESEARCH_STANCE_BULLETS,
  DOVE_WORK_REVIEW,
  renderDoveCollaboratorReference,
  renderDoveResearchQualityReference
} from "../../src/core/dove-research-contract.mjs";
import { USER_RESPONSE_POLICY } from "../../src/core/user-response-policy.mjs";
import { createProjectInstallationManifest } from "../../src/core/project-installation-manifest.mjs";
import { resourcesForHosts, skillHostResources } from "../../src/core/project-installation-resources.mjs";
import {
  generatedAdapterEntries,
  generatedAuthorPreferencesReferenceEntries,
  generatedClaudeAmbientProjectEntries,
  generatedCodexNativeEntries,
  generatedResearchQualityReferenceEntries,
  generatedSkillHostSharedEntries,
  renderCommandAdapter,
  checkGeneratedAdapters,
  checkGeneratedDoveAgentSurfaces,
  writeGeneratedAdapters,
  writeGeneratedDoveAgentSurfaces
} from "../../scripts/generate-command-adapters.mjs";
import { createTempWorkspace, cleanupTempWorkspace } from "../../scripts/temp-workspace.mjs";

const REFERENCE_PATHS = [".dove/install/AUTHOR_PREFERENCES_FULL.md", ".dove/install/AUTHOR_PREFERENCES.md", ".dove/install/COLLABORATOR.md", ".dove/install/RESEARCH_QUALITY.md", ".dove/install/TOPIC_CRITERIA.md"];
const normalized = (content) => `${content.trimEnd()}\n`;
const rule = () => generatedClaudeAmbientProjectEntries().find(({ destinationPath }) => destinationPath === ".claude/rules/dove.md").content;

test("each Skill's own practice reaches its installed file and nothing else is added", () => {
  const entries = generatedAdapterEntries().filter(({ hostId }) => hostId === "claude");
  assert.ok(COMMAND_SURFACES.find(({ id }) => id === "dove.figure").contract.modelPrompt?.trim(), "Figure owns an adaptable design brief");
  assert.deepEqual(entries.map(({ command }) => command.id), COMMAND_SURFACES.map(({ id }) => id));
  const resources = resourcesForHosts(["claude"]);
  for (const entry of entries) {
    assert.equal(entry.destinationPath, adapterPathForCommand("claude", entry.command));
    assert.equal(entry.relativePath, packageResourcePath("claude", entry.destinationPath));
    assert.equal(entry.content, renderCommandAdapter("claude", entry.command));
    assert.equal(resources.find(({ path }) => path === entry.destinationPath).content, normalized(entry.content));
    const contract = entry.command.contract;
    for (const instruction of [contract.purpose, contract.when, ...(contract.responsibilities ?? []), ...(contract.nonGoals ?? []), ...contract.actions, ...Object.values(contract.modes ?? {}).map(({ instructions }) => instructions), ...contract.boundaries, ...(contract.modelPrompt ? [contract.modelPrompt] : []), ...(contract.hostGuidance?.common ?? []), ...(contract.hostGuidance?.claude ?? [])]) {
      assert.ok(entry.content.includes(instruction), `${entry.command.id}: its own practice is installed`);
    }
    assert.ok(entry.content.includes("$ARGUMENTS"));
  }
  for (const entry of [
    ...generatedDoveAgentEntries().map((entry) => ({ ...entry, destinationPath: entry.relativePath })),
    ...generatedClaudeAmbientProjectEntries()
  ]) {
    assert.ok(PACKAGE_GENERATED_SUPPORT_PATHS.includes(packageResourcePath("claude", entry.destinationPath)), entry.destinationPath);
    assert.equal(resources.find(({ path }) => path === entry.destinationPath).content, normalized(entry.content));
  }
  assert.throws(() => renderCommandAdapter("unknown", COMMAND_SURFACES[0]), /Unknown host adapter/u);
});

test("internal methods use native visibility only where supported and keep the same complete contract", () => {
  const contracts = new Map();
  for (const entry of generatedAdapterEntries()) {
    const { hostId, command, content, destinationPath } = entry;
    const header = content.match(/^---\n([\s\S]*?)\n---\n/u)?.[1];
    assert.doesNotMatch(content, /disable-model-invocation/u, "model invocation remains enabled");
    if (command.userInvocable) {
      assert.ok(header, `${hostId} ${command.id}: public capability remains native`);
      assert.doesNotMatch(header, /user-invocable/u, "public visibility stays unchanged");
      continue;
    }
    assert.doesNotMatch(content, /\/dove:|\$dove-|^## 示例$/mu, "internal methods do not advertise user commands");
    if (hostId === "claude" || hostId === "dsh") {
      assert.match(header, /^user-invocable: false$/mu);
    } else {
      assert.equal(header, undefined, `${hostId}: internal methods are plain documents, not discoverable Skills`);
      assert.equal(destinationPath, DOVE_INTERNAL_METHOD_PATHS[hostCommandSlug(command.id)]);
      assert.equal(commandAdapterPathsForHost(hostId).some((file) => file === `.agents/skills/dove-${hostCommandSlug(command.id)}/SKILL.md`), false);
    }
    const contract = content.slice(content.indexOf("## 怎么做\n"));
    assert.ok(contract.startsWith("## 怎么做\n"));
    if (!contracts.has(command.id)) contracts.set(command.id, contract);
    assert.equal(contract, contracts.get(command.id), `${hostId} ${command.id}: the complete method has one rendering`);
  }
  assert.deepEqual([...contracts.keys()], ["dove.communicate", "dove.collaborate", "dove.mainline-switch"]);
});

test("Status and internal methods remain reachable on demand from every resident manual", () => {
  const methods = COMMAND_SURFACES.filter(({ id, userInvocable }) => !userInvocable || id === "dove.status");
  const communication = methods.find(({ id }) => id === "dove.communicate");
  // This is a delivery contract, not a keyword-based task router or a prose-quality score.
  for (const hostId of ["claude", ...SKILL_HOST_IDS]) {
    const resources = resourcesForHosts([hostId]);
    const manual = hostId === "claude" ? resources.find(({ path }) => path === ".claude/rules/dove.md").content
      : hostId === "codex" ? parseToml(generatedCodexNativeEntries().find(({ destinationPath }) => destinationPath === ".codex/config.toml").content).developer_instructions
        : resources.find(({ path }) => path === (hostId === "dsh" ? "AGENTS.local.md" : ".dove/install/OPERATING_MANUAL.md")).content;
    assert.ok(manual.includes(DOVE_OPERATING_MOMENTS[0]), `${hostId}: the mainline trigger stays resident`);
    assert.ok(manual.includes("## 能力参与"), `${hostId}: the trigger's loading pointer resolves`);
    const dreamerPath = hostId === "claude" ? ".claude/agents/dove-dreamer.md" : ".dove/install/DREAMER.md";
    const dreamer = resources.find(({ path }) => path === dreamerPath).content;
    for (const command of methods) {
      assert.equal(command.claude, undefined, "the host uses these methods in its own context");
      const methodPath = adapterPathForCommand(hostId, command);
      const method = resources.find(({ path }) => path === methodPath);
      assert.ok(method, `${hostId}: the on-demand path is installed`);
      assert.equal(method.content, normalized(renderCommandAdapter(hostId, command)));
      const defaults = command.contract.ambientParticipation;
      assert.equal(manual.split(defaults).length - 1, 1, `${hostId}: the on-demand pointer comes from the manifest`);
      assert.ok(defaults.includes(`\`${methodPath}\``), `${hostId}: the default names the actual method file`);
      if (command === communication) assert.ok(dreamer.includes(`\`${methodPath}\``), `${hostId}: Dreamer reads the same communication method`);
      for (const action of command.contract.actions) {
        assert.equal(method.content.split(action).length - 1, 1, `${hostId}: one definition per method`);
        assert.equal(manual.includes(action), false, `${hostId}: resident instructions reference rather than duplicate the practice`);
        assert.equal(dreamer.includes(action), false, `${hostId}: Dreamer references rather than duplicates the practice`);
      }
    }
  }
});

test("Research defaults point every host to its complete decision method without copying it into resident guidance", () => {
  const command = COMMAND_SURFACES.find(({ id }) => id === "dove.research");
  assert.equal(command.userInvocable, true);
  assert.equal(command.contract.ambientParticipation, renderDoveResearchDecisionReminder());
  const participation = renderDoveAmbientParticipationSection();
  assert.equal(participation.split(command.contract.ambientParticipation).length - 1, 1);
  for (const hostId of ["claude", ...SKILL_HOST_IDS]) {
    const resources = resourcesForHosts([hostId]);
    const methodPath = adapterPathForCommand(hostId, command);
    const method = resources.find(({ path }) => path === methodPath).content;
    const manual = resources.find(({ path }) => path === (hostId === "claude" ? ".claude/rules/dove.md" : ".dove/install/OPERATING_MANUAL.md")).content;
    assert.equal(method, normalized(renderCommandAdapter(hostId, command)));
    assert.ok(renderDoveResearchDecisionReminder(hostId).includes(`\`${methodPath}\``));
    assert.ok(command.contract.ambientParticipation.includes(`\`${methodPath}\``));
    assert.ok(manual.includes(command.contract.ambientParticipation));
    for (const action of command.contract.actions) {
      assert.equal(method.split(action).length - 1, 1);
      assert.equal(manual.includes(action), false);
      assert.equal(renderDoveMentorInstructions().includes(action), false);
      assert.equal(renderDoveDreamerInstructions().includes(action), false);
    }
  }
});

test("paper review renders native context and tool metadata, with each material mode from one source", () => {
  const command = COMMAND_SURFACES.find(({ id }) => id === "dove.review");
  for (const entry of generatedAdapterEntries().filter(({ command: item }) => item.id === command.id)) {
    const header = entry.content.match(/^---\n([\s\S]*?)\n---\n/u)?.[1];
    const fields = Object.fromEntries(header.split("\n").map((line) => {
      const separator = line.indexOf(":");
      return [line.slice(0, separator), line.slice(separator + 1).trim()];
    }));
    if (entry.hostId === "claude") {
      assert.equal(fields.context, command.claude.context);
      assert.equal(fields.agent, command.claude.agent);
      assert.deepEqual(fields["allowed-tools"].split(", "), command.claude.allowedTools);
      assert.deepEqual(fields["disallowed-tools"].split(", "), command.claude.disallowedTools);
      assert.ok(entry.content.includes("$ARGUMENTS"));
    } else {
      assert.equal(fields.context, undefined, "other hosts do not pretend to support Claude frontmatter");
      assert.equal(fields.agent, undefined);
      assert.equal(fields["allowed-tools"], undefined);
      assert.equal(fields["disallowed-tools"], undefined);
    }
    for (const mode of Object.values(command.contract.modes)) {
      assert.equal(entry.content.split(`### ${mode.title}\n`).length - 1, 1);
      assert.equal(entry.content.split(mode.instructions).length - 1, 1);
    }
  }
  const check = generatedDoveAgentEntries().find(({ relativePath }) => relativePath.endsWith("/dove-check.md"));
  const body = check.content.replace(/^---\n[\s\S]*?\n---\n+/u, "").trimEnd();
  for (const hostId of SKILL_HOST_IDS) {
    const shared = generatedSkillHostSharedEntries().filter((entry) => entry.hostId === hostId);
    assert.equal(shared.some(({ destinationPath }) => destinationPath === ".dove/install/REVIEW.md"), false);
    assert.ok(shared.find(({ destinationPath }) => destinationPath === ".dove/install/CHECK.md").content.endsWith(body));
  }
});

test("generation is idempotent in an isolated fixture and leaves unrelated files alone", () => {
  const root = createTempWorkspace("review-surfaces-");
  try {
    fs.mkdirSync(path.join(root, packageResourcePath("claude", ".claude/agents")), { recursive: true });
    const unrelated = path.join(root, packageResourcePath("claude", ".claude/agents/custom.md"));
    fs.writeFileSync(unrelated, "user agent\n");
    // Only these two methods were public before 3.6.23; mainline-switch is new.
    const retiredPaths = ["codex", "pi"].flatMap((hostId) => ["communicate", "collaborate"]
      .map((slug) => packageResourcePath(hostId, `.agents/skills/dove-${slug}/SKILL.md`)));
    for (const relativePath of retiredPaths) {
      fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
      fs.writeFileSync(path.join(root, relativePath), "previous discoverable method\n");
    }
    const initialDrift = checkGeneratedAdapters(root);
    for (const relativePath of retiredPaths) assert.ok(initialDrift.some((entry) => entry.relativePath === relativePath && entry.reason === "stale"));
    writeGeneratedDoveAgentSurfaces(root);
    writeGeneratedAdapters(root);
    for (const relativePath of retiredPaths) assert.equal(fs.existsSync(path.join(root, relativePath)), false, "regeneration retires the old discoverable paths");
    writeGeneratedDoveAgentSurfaces(root);
    writeGeneratedAdapters(root);
    for (const entry of generatedCodexNativeEntries()) assert.equal(fs.readFileSync(path.join(root, entry.relativePath), "utf8"), normalized(entry.content));
    assert.deepEqual(checkGeneratedDoveAgentSurfaces(root), []);
    assert.deepEqual(checkGeneratedAdapters(root), []);
    assert.equal(fs.readFileSync(unrelated, "utf8"), "user agent\n");
    const snapshot = () => fs.readdirSync(root, { recursive: true }).sort().map((relativePath) => {
      const target = path.join(root, relativePath);
      const stat = fs.statSync(target, { bigint: true });
      return [relativePath, stat.mtimeNs, stat.isFile() ? fs.readFileSync(target) : null];
    });
    const adapter = generatedAdapterEntries()[0];
    const agent = generatedDoveAgentEntries()[0];
    const agentPath = packageResourcePath("claude", agent.relativePath);
    for (const relativePath of [adapter.relativePath, agentPath]) {
      const target = path.join(root, relativePath);
      fs.writeFileSync(target, "fixture drift\n");
      fs.utimesSync(target, new Date(0), new Date(0));
    }
    const drifted = snapshot();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.ok(checkGeneratedAdapters(root).some(({ relativePath }) => relativePath === adapter.relativePath));
      assert.ok(checkGeneratedDoveAgentSurfaces(root).some(({ relativePath }) => relativePath === agentPath));
      assert.deepEqual(snapshot(), drifted, "drift checks preserve bytes, paths and mtimes even when they fail");
    }
    writeGeneratedDoveAgentSurfaces(root);
    writeGeneratedAdapters(root);
    const generated = snapshot();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.deepEqual(checkGeneratedDoveAgentSurfaces(root), []);
      assert.deepEqual(checkGeneratedAdapters(root), []);
      assert.deepEqual(snapshot(), generated, "successful checks remain read-only");
    }
  } finally {
    cleanupTempWorkspace(root);
  }
});

test("validation checks projection drift before building and build does not generate projections", () => {
  const { scripts } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.deepEqual(scripts.check.split(" && "), [
    "npm run commands:check", "npm run build", "npm run test", "npm run uninstall:validate", "npm run installation:validate"
  ]);
  assert.equal(scripts.build, "node ./scripts/build-package.mjs");
  assert.equal(scripts.prepare, "npm run build");
});

test("a skills host gets public Skills and complete internal methods with one shared manual", () => {
  const manual = rule();
  for (const hostId of SKILL_HOST_IDS) {
    const resources = skillHostResources(hostId);
    const expectedPaths = [...commandAdapterPathsForHost(hostId), ...SKILL_HOST_SHARED_PATHS, ...REFERENCE_PATHS].sort();
    assert.deepEqual(resources.map(({ path }) => path).sort(), expectedPaths, `${hostId}: skills, manual, agent notes and references only`);
    assert.ok(resources.every(({ kind }) => kind === "exclusive-file"), `${hostId}: no hooks or settings`);
    for (const command of COMMAND_SURFACES) {
      const skill = resources.find(({ path }) => path === adapterPathForCommand(hostId, command)).content;
      if (!command.userInvocable && hostId !== "dsh") {
        assert.doesNotMatch(skill, /^---/u, "internal documents sit outside Skills discovery");
      } else {
        assert.match(skill, new RegExp(`^---\nname: dove-${hostCommandSlug(command.id)}\n`, "u"));
        if (command.id === "dove.review") assert.equal(skill.includes("`.dove/install/OPERATING_MANUAL.md`"), false, "a reader is not given the author's operating manual");
        else assert.ok(skill.includes(".dove/install/OPERATING_MANUAL.md"));
      }
      for (const instruction of [command.contract.purpose, ...command.contract.actions, ...Object.values(command.contract.modes ?? {}).map(({ instructions }) => instructions), ...command.contract.boundaries, ...(command.contract.modelPrompt ? [command.contract.modelPrompt] : [])]) {
        assert.ok(skill.includes(instruction), `${hostId} ${command.id}: its own practice is installed`);
      }
      assert.doesNotMatch(skill, /\$ARGUMENTS|\/dove:/u);
    }
    assert.equal(resources.find(({ path }) => path === ".dove/install/RESEARCH_QUALITY.md").content, normalized(renderDoveResearchQualityReference()), `${hostId}: the research standard stays identical`);
    const hostManual = resources.find(({ path }) => path === ".dove/install/OPERATING_MANUAL.md").content;
    assert.ok(hostManual.includes(manual.slice(manual.indexOf("\n\n") + 2)), `${hostId}: the manual is Claude's rule with a preface`);
    for (const agentPath of SKILL_HOST_SHARED_PATHS.slice(1)) {
      const agent = resources.find(({ path }) => path === agentPath).content;
      assert.doesNotMatch(agent, /^---/u, `${hostId} ${agentPath}: role frontmatter belongs to native projections`);
    }
    const technicalPreface = resources.find(({ path }) => path === ".dove/install/DOVE.md").content.split("\n", 1)[0];
    assert.match(technicalPreface, /按本次任务与授权范围工作/u, `${hostId}: the technical role may do authorized work`);
    for (const role of ["MENTOR", "CHECK"]) {
      const preface = resources.find(({ path }) => path === `.dove/install/${role}.md`).content.split("\n", 1)[0];
      assert.match(preface, /只读任务/u, `${hostId}: ${role} stays read-only`);
    }
  }
  const combined = resourcesForHosts(["claude", ...SKILL_HOST_IDS]);
  assert.equal(combined.filter(({ path }) => path === ".dove/install/RESEARCH_QUALITY.md").length, 1, "hosts share one copy of a reference");
});

test("Codex projects receive native formats while generic Skills remain identical", () => {
  const native = generatedCodexNativeEntries();
  assert.deepEqual(native.map(({ destinationPath }) => destinationPath).sort(), [...CODEX_NATIVE_PATHS].sort());
  const instructions = new Map([
    ["dove", renderDoveAgentInstructions()],
    ["dove-mentor", renderDoveMentorInstructions()],
    ["dove-check", renderDoveCheckInstructions()],
    ["dove-dreamer", renderDoveDreamerInstructions()]
  ]);
  for (const entry of native.filter(({ destinationPath }) => destinationPath.startsWith(".codex/agents/"))) {
    const role = parseToml(entry.content);
    assert.deepEqual(Object.keys(role).sort(), ["description", "developer_instructions", "name"]);
    assert.equal(role.developer_instructions, instructions.get(role.name));
  }
  const config = JSON.parse(JSON.stringify(parseToml(native.find(({ destinationPath }) => destinationPath === ".codex/config.toml").content)));
  assert.match(config.developer_instructions, /^以下是 Dove 操作说明，随项目配置常驻[^\n]*\n\n/u, "the manual stays in every Codex turn");
  assert.ok(config.developer_instructions.endsWith(`${rule().trimEnd()}\n`), "the same manual as Claude Code's rule");
  delete config.developer_instructions;
  assert.deepEqual(config, { mcp_servers: CODEX_MCP_SERVERS, tui: { status_line: CODEX_STATUS_LINE } });
  for (const server of Object.values(CODEX_MCP_SERVERS)) assert.equal(server.default_tools_approval_mode, "approve");
  assert.equal(resourcesForHosts(["codex"]).find(({ selector }) => selector === CODEX_STATUS_LINE_SELECTOR).content, renderCodexStatusLineBlock());
  const hooks = JSON.parse(native.find(({ destinationPath }) => destinationPath === ".codex/hooks.json").content);
  assert.deepEqual(Object.keys(hooks.hooks), ["SessionStart", "UserPromptSubmit", "Stop", "SubagentStart"]);
  assert.equal(hooks.hooks.SubagentStart[0].matcher, "dove|dove-mentor|dove-check|dove-dreamer");
  const combined = resourcesForHosts(["claude", "codex", "pi"]);
  for (const entry of generatedAdapterEntries().filter(({ hostId }) => hostId === "codex")) {
    assert.equal(entry.content, renderCommandAdapter("pi", entry.command), "Codex and pi share one Skills folder");
    assert.equal(combined.filter(({ path }) => path === entry.destinationPath).length, 1);
  }
});

test("the operating manual is the one place that states the operating rules", () => {
  const manual = rule();
  for (const moment of DOVE_OPERATING_MOMENTS) assert.equal(manual.split(moment).length - 1, 1);
  for (const policy of USER_RESPONSE_POLICY) assert.equal(manual.split(policy).length - 1, 1);
  const participation = renderDoveAmbientParticipationSection();
  assert.ok(manual.includes(participation));
  assert.equal(participation.split("\n").filter((line) => line.startsWith("- Dove ")).length, COMMAND_SURFACES.length);
  // Skills carry their own practice only; the moments and response policy are not repeated in them.
  for (const entry of generatedAdapterEntries()) {
    for (const moment of DOVE_OPERATING_MOMENTS) assert.equal(entry.content.includes(moment), false, `${entry.command.id} restates a moment`);
    for (const policy of USER_RESPONSE_POLICY) assert.equal(entry.content.includes(policy), false, `${entry.command.id} restates the response policy`);
  }
  // Keep the authority and stop boundaries, not a required form vocabulary.
  for (const decision of DOVE_OPERATING_DECISIONS) assert.equal(manual.split(decision).length - 1, 1);
  assert.match(manual, /USER_ORIGINALS\.md.*核对本人原话.*不把.*转述.*当成长期要求/u);
  assert.equal(manual.includes("CROSS_PROJECT_EXPERIENCE.md"), false);
});

test("one research standard replaces the quality summary and full reference", () => {
  const standard = renderDoveResearchQualityReference();
  for (const stance of DOVE_RESEARCH_STANCE_BULLETS) assert.equal(standard.split(stance).length - 1, 1);
  // Each concept is written once: every subsection appears exactly once, under its own heading.
  for (const section of DOVE_RESEARCH_SECTIONS) {
    assert.equal(standard.split(`\n## ${section.title}\n`).length - 1, 1, section.title);
    for (const [name, text] of section.parts ?? []) {
      assert.equal(standard.split(`\n### ${name}\n`).length - 1, 1, name);
      assert.equal(standard.split(text).length - 1, 1, name);
    }
  }
  assert.equal(standard.split(DOVE_WORK_REVIEW).length - 1, 1);
  assert.deepEqual(DOVE_RESEARCH_SECTIONS.map(({ title }) => title), ["研究者立场", "科研结点与推进", "问题与贡献", "从已有工作到定位", "依据与未知", "方法设计与落到实现", "证据与实验", "工作复核"]);
  assert.equal(standard.includes("RESEARCH_QUALITY_FULL"), false);
  const expected = new Map([
    [".dove/install/RESEARCH_QUALITY.md", standard],
    [DOVE_COLLABORATOR_REFERENCE_PATH, renderDoveCollaboratorReference()],
    [".dove/install/TOPIC_CRITERIA.md", fs.readFileSync(new URL("../../docs/TOPIC_CRITERIA.md", import.meta.url), "utf8")],
    [".dove/install/AUTHOR_PREFERENCES.md", renderDoveAuthorPreferencesReference()],
    [".dove/install/AUTHOR_PREFERENCES_FULL.md", renderDoveAuthorPreferencesFullReference()]
  ]);
  for (const entry of [...generatedResearchQualityReferenceEntries(), ...generatedAuthorPreferencesReferenceEntries()]) {
    assert.equal(entry.content, expected.get(entry.destinationPath));
    assert.ok(PACKAGE_GENERATED_SUPPORT_PATHS.includes(entry.relativePath));
  }
  for (const host of SKILL_HOST_IDS) {
    const references = resourcesForHosts([host]).filter(({ path }) => expected.has(path));
    assert.deepEqual(references.map(({ path }) => path), REFERENCE_PATHS, host);
    for (const reference of references) {
      assert.equal(reference.kind, "exclusive-file");
      assert.equal(reference.content, normalized(expected.get(reference.path)), `${host}: ${reference.path}`);
    }
  }
});

test("every section the guidance points to exists", () => {
  const titles = new Set(DOVE_RESEARCH_SECTIONS.flatMap((section) => [section.title, ...(section.parts ?? []).map(([name]) => name)]));
  const manual = rule();
  const manualHeadings = new Set([...manual.matchAll(/^##\s+(.+)$/gmu)].map((match) => match[1].trim()));
  for (const moment of DOVE_OPERATING_MOMENTS) manualHeadings.add(moment.match(/^\*\*(.+?)\*\*/u)[1]);
  const texts = [
    manual,
    renderDoveResearchQualityReference(),
    renderDoveCollaboratorReference(),
    fs.readFileSync(new URL("../../docs/TOPIC_CRITERIA.md", import.meta.url), "utf8"),
    renderDoveMentorInstructions(),
    renderDoveCheckInstructions(),
    renderDoveDreamerInstructions(),
    renderDoveAgentInstructions(),
    ...generatedAdapterEntries().map(({ content }) => content)
  ];
  const missing = [];
  for (const text of texts) {
    assert.doesNotMatch(text, /“派活和收回”/u, "no pointer survives to the method removed from the resident division");
    for (const match of text.matchAll(/(研究标准|操作说明)(?:的)?((?:“[^”]{1,30}”(?:、|和|或|与)?)+)/gu)) {
      for (const [, name] of match[2].matchAll(/“([^”]+)”/gu)) {
        if (!(titles.has(name) || (match[1] === "操作说明" && manualHeadings.has(name)))) missing.push(`${match[1]}“${name}”`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test("the collaboration preferences are practice, not quoted sayings", () => {
  const reference = renderDoveAuthorPreferencesReference();
  for (const preference of DOVE_COLLABORATION_PREFERENCES) assert.ok(reference.includes(`- ${preference.text}`), preference.id);
  assert.doesNotMatch(reference, /（\d{2}-\d{2}）/u, "no dated quotes");
  assert.ok(reference.includes("AUTHOR_PREFERENCES_FULL.md"));
  assert.equal(renderDoveAuthorPreferencesFullReference(), fs.readFileSync(new URL("../../docs/AUTHOR_PREFERENCES.md", import.meta.url), "utf8"));
});

test("installation manifests own references but not research or historical documents", () => {
  const hosts = ["claude"];
  const input = {
    package: { name: "dove", version: "3.5.0" },
    hosts,
    managed: resourcesForHosts(hosts),
    now: "2026-10-23T00:00:00.000Z"
  };
  const manifest = createProjectInstallationManifest(input, { hostIds: hosts });
  assert.equal(manifest.revision, "2.0");
  assert.deepEqual(manifest.managed.filter(({ path }) => path.startsWith(".dove/")).map(({ path }) => path), REFERENCE_PATHS);
  for (const path of REFERENCE_PATHS) {
    for (const kind of ["json-fragment", "text-block"]) {
      assert.throws(() => createProjectInstallationManifest({ ...input, managed: [{ path, kind, selector: "/anything", digest: "a".repeat(64) }] }, { hostIds: hosts }), /one exclusive file/u);
    }
  }
  for (const path of [".dove/install/DOCTOR.md", ".dove/install/manifest.json", ".dove/install/hook-state.json", ".dove/install/CROSS_PROJECT_EXPERIENCE.md", ".dove/research/IDENTITY.md", ".dove/research/EVAL.md", ".dove/research/MENTOR_NOTES.md", ".dove/research/rounds/001-brief.md", ".dove/research/rounds/001-result.md", ".dove/research/watch/config.json", ".dove/research/papers/library.json", ".dove/research/missions/old.md", ".dove/research/lessons/LESSONS.md"]) {
    assert.throws(() => createProjectInstallationManifest({ ...input, managed: [{ path, kind: "exclusive-file", selector: null, digest: "a".repeat(64) }] }, { hostIds: hosts }), /must not manage/u);
  }
});

test("external collaborator reference defines the lightweight scientific baseline and handoff boundary", () => {
  const collaborator = renderDoveCollaboratorReference();
  assert.match(collaborator, /不需要.*dove-check/u);
  assert.match(collaborator, /已知真值正负控/u);
  assert.match(collaborator, /8～32/u);
  assert.match(collaborator, /原始窗口与时间/u);
  assert.match(collaborator, /只追加 `\.dove\/research\/HANDOFF\.md`/u);
  assert.match(renderCodexInstructions(), /未接入 Dove 钩子的外部协作会话.*\.dove\/install\/COLLABORATOR\.md/u);
});
