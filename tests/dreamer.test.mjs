import assert from "node:assert/strict";
import test from "node:test";
import { parse as parseToml } from "smol-toml";

import { DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY } from "../src/core/ambient-policy.mjs";
import { COMMAND_SURFACE_BY_ID, DOVE_INTERNAL_METHOD_PATHS, adapterPathForCommand } from "../src/core/command-manifest.mjs";
import { CODEX_NATIVE_PATHS, CODEX_SUBAGENT_START_HOOK_ENTRY } from "../src/core/codex-integration.mjs";
import { generatedCodexAgentEntries, renderDoveDreamerInstructions } from "../src/core/dove-agent-definition.mjs";
import { DOVE_SYNTHESIS_GUIDE } from "../src/core/dove-research-contract.mjs";
import { PI_ROLES } from "../src/core/pi-integration.mjs";
import { resourcesForHosts } from "../src/core/project-installation-resources.mjs";
import { DOVE_SUBAGENT_ROLES } from "../src/core/subagent-start-hook.mjs";
import { USER_RESPONSE_POLICY } from "../src/core/user-response-policy.mjs";

test("every host gets the same native Dreamer, with writable tools and its project snapshot", () => {
  assert.ok(DOVE_SUBAGENT_ROLES.includes("dove-dreamer"));
  for (const entry of [DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY, CODEX_SUBAGENT_START_HOOK_ENTRY]) assert.ok(entry.matcher.split("|").includes("dove-dreamer"));
  assert.ok(CODEX_NATIVE_PATHS.includes(".codex/agents/dove-dreamer.toml"));
  const codex = generatedCodexAgentEntries().find((entry) => entry.destinationPath === ".codex/agents/dove-dreamer.toml");
  assert.equal(parseToml(codex.content).developer_instructions, renderDoveDreamerInstructions());
  assert.deepEqual(PI_ROLES["dove-dreamer"], { file: ".dove/install/DREAMER.md", tools: "read,bash,edit,write,grep,find,ls", sources: false });
  const communication = COMMAND_SURFACE_BY_ID["dove.communicate"];
  for (const host of ["claude", "codex", "pi", "dsh"]) {
    const resources = resourcesForHosts([host]);
    const rolePath = host === "claude" ? ".claude/agents/dove-dreamer.md" : ".dove/install/DREAMER.md";
    const role = resources.find(({ path }) => path === rolePath).content;
    assert.ok(role.endsWith(`${renderDoveDreamerInstructions()}\n`), host);
    const methodPath = adapterPathForCommand(host, communication);
    assert.ok(role.includes(`\`${methodPath}\``), `${host}: Dreamer can read the shared communication practice`);
    assert.ok(resources.some(({ path }) => path === methodPath), `${host}: the referenced method exists`);
    if (host === "codex" || host === "pi") {
      assert.equal(methodPath, DOVE_INTERNAL_METHOD_PATHS.communicate);
      assert.equal(resources.some(({ path }) => path === ".agents/skills/dove-communicate/SKILL.md"), false);
      assert.doesNotMatch(role, /\.agents\/skills\/dove-communicate/u);
    }
    for (const policy of USER_RESPONSE_POLICY) assert.equal(role.includes(policy), false, "reporting stays in the shared policy");
  }
});

test("Dreamer gives executable material and save paths without embedding the JSON protocol", () => {
  const text = renderDoveDreamerInstructions();
  assert.ok(text.includes(DOVE_SYNTHESIS_GUIDE), "the native role uses the same research argument as format.json");
  assert.match(text, /`materials\.json`.*同目录.*`resultFile`/u);
  assert.doesNotMatch(text, /已读版本|论证表.*(?:推进|格数)/u);
  for (const command of [
    "dove dream --project <项目根目录> --host <宿主名> --json",
    "--transcript <会话文件>",
    "dove dream --project <项目根目录> --host <宿主名> --save <结果.json> --json"
  ]) assert.ok(text.includes(`\`${command}\``), command);
  for (const field of ["materials", "format", "resultFile"]) assert.ok(text.includes(`\`${field}\``), field);
  assert.equal(/```json/u.test(text), false, "the current save contract is read from its attachment");
  for (const path of ["RESEARCH_QUALITY.md", "PROJECT_MAP.md", ".dove/research/archive/", "archive/INDEX.md"]) assert.ok(text.includes(path), path);
});
