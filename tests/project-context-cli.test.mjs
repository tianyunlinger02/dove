import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createTempWorkspace, cleanupTempWorkspace } from "../scripts/temp-workspace.mjs";
import { parseDoveCli } from "../src/cli/command-parser.mjs";
import { renderCodexInstructions } from "../src/core/codex-integration.mjs";
import { renderDoveAgentInstructions } from "../src/core/dove-agent-persona.mjs";
import { renderDoveMentorInstructions, renderDoveCheckInstructions, renderDoveDreamerInstructions } from "../src/core/dove-agent-definition.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { initializeProjectIntegration } from "../src/core/project-installation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("context accepts one host; collaborators request missing snapshots and Dreamer prepares its own materials", () => {
  assert.equal(parseDoveCli(["context", "--host", "codex"]).options.host, "codex");
  assert.throws(() => parseDoveCli(["context", "--host", "unknown"]));
  assert.ok(renderCodexInstructions().includes("dove context --host codex"));
  for (const text of [renderDoveAgentInstructions(), renderDoveMentorInstructions(), renderDoveCheckInstructions()]) {
    assert.match(text, /没收到时请宿主[^。\n]*`dove context --host <宿主名>`/u);
  }
  assert.ok(renderDoveDreamerInstructions().includes("`dove dream --project <项目根目录> --host <宿主名> --json`"));
});

test("source and packaged context CLI apply Codex's byte budget to complete multibyte fields", (t) => {
  const root = createTempWorkspace("dove-context-cli-");
  t.after(() => cleanupTempWorkspace(root));
  const env = { ...process.env, HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config") };
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, ".git"), { recursive: true });
  initializeProjectIntegration(project, { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, hosts: ["codex"], env });
  const mainline = "中文目标".repeat(600);
  const capability = "完整能力".repeat(450);
  fs.writeFileSync(path.join(project, ".dove/research/IDENTITY.md"), `Mainline: ${mainline}\nCore capability: ${capability}\nUser restrictions: USER_BOUNDARY_MARKER\n`);
  for (const entry of ["bin/dove.mjs", "bin/dove-package.mjs"]) {
    const result = spawnSync(process.execPath, [path.join(ROOT, entry), "context", "--project", project, "--host", "codex"], { env, encoding: "utf8", timeout: 20_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.ok(Buffer.byteLength(result.stdout, "utf8") <= 9000, entry);
    assert.ok(result.stdout.includes("USER_BOUNDARY_MARKER"));
    assert.ok(!result.stdout.includes(capability), "the oversized whole field is not silently clipped");
    assert.ok(result.stdout.includes("Core capability") && result.stdout.includes(".dove/research/IDENTITY.md"), "omitted capability has a field name and source pointer");
  }
});
