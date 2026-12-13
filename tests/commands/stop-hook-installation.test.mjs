import assert from "node:assert/strict";
import test from "node:test";

import { parseDoveCli } from "../../src/cli/command-parser.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../../src/core/package-metadata.mjs";
import { createProjectInstallationManifest } from "../../src/core/project-installation-manifest.mjs";
import { preparePlan } from "../../src/core/project-installation-plan.mjs";
import { resourcesForHosts } from "../../src/core/project-installation-resources.mjs";
import { semanticDigest } from "../../src/core/semantic-digest.mjs";

// Dove's Stop hook delivers a newly entered stage's references; it installs like the other hooks.
const STOP_SELECTOR = "/hooks/Stop[dove-stop]";
const stopHook = { hooks: [{ type: "command", command: 'dove hook stop --project "$CLAUDE_PROJECT_DIR"', timeout: 10 }] };
const foreign = { matcher: "", hooks: [{ type: "command", command: "other stop command" }] };
const owned = { path: ".claude/settings.json", kind: "json-fragment", selector: STOP_SELECTOR, digest: semanticDigest(stopHook) };

function plan(settings = {}, { previous = [], replacementPolicy = "explicit-update" } = {}) {
  const root = "/virtual-project";
  const bytes = Buffer.from(JSON.stringify(settings));
  const fsOps = {
    lstatSync(target) {
      const directory = target === `${root}/.claude`;
      const file = target === `${root}/.claude/settings.json`;
      if (!directory && !file) throw Object.assign(new Error("absent"), { code: "ENOENT" });
      return { isSymbolicLink: () => false, isDirectory: () => directory, isFile: () => file, mode: 0o644 };
    },
    readFileSync: () => bytes
  };
  const now = "2026-10-23T00:00:00.000Z";
  const manifest = previous.length === 0 ? null : createProjectInstallationManifest({
    package: { name: PACKAGE_NAME, version: "0.0.1" }, hosts: ["claude"], managed: previous, now
  }, { hostIds: ["claude"] });
  const result = preparePlan({ root, hosts: ["claude"], packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, now, fsOps, manifest, replacementPolicy });
  const written = result.entries.find((entry) => entry.relativePath === owned.path);
  return { ...result, settings: written ? JSON.parse(written.content) : settings };
}

test("installations add Dove's Stop hook after the user's own Stop hooks", () => {
  assert.ok(resourcesForHosts(["claude"]).some((entry) => entry.selector === STOP_SELECTOR));
  const installed = plan({ hooks: { Stop: [foreign] }, user: true });
  assert.deepEqual(installed.settings.hooks.Stop, [foreign, stopHook]);
  assert.equal(installed.settings.user, true);
  assert.deepEqual(installed.manifest.managed.find((entry) => entry.selector === STOP_SELECTOR), owned);
  assert.deepEqual(parseDoveCli(["hook", "stop", "--project", "/workspace"]), { command: "hook", subcommand: "stop", options: { project: "/workspace" }, passthrough: [] });
  assert.throws(() => parseDoveCli(["settings", "--stop-prompts", "on"]), /Dove 不支持这个参数：--stop-prompts/u);
});

test("an owned, unchanged Stop hook stays as it is and other events are kept", () => {
  const otherEvent = [{ hooks: [{ type: "command", command: "user-pre-tool" }] }];
  const upgraded = plan({ hooks: { Stop: [foreign, stopHook], PreToolUse: otherEvent }, user: true }, { previous: [owned] });
  assert.deepEqual(upgraded.settings.hooks.Stop, [foreign, stopHook]);
  assert.deepEqual(upgraded.settings.hooks.PreToolUse, otherEvent);
  assert.equal(upgraded.settings.user, true);
});

test("an edited Dove Stop hook is reported, not overwritten, by an update", () => {
  const edited = { hooks: [{ ...stopHook.hooks[0], timeout: 20 }] };
  const inspected = plan({ hooks: { Stop: [foreign, edited] } }, { previous: [owned], replacementPolicy: "inspect" });
  assert.deepEqual(inspected.settings.hooks.Stop, [foreign, edited]);
  assert.deepEqual(inspected.skippedLocalEdits, [{ path: owned.path, selector: STOP_SELECTOR }]);
});

test("unknown ownership in the manifest blocks the plan", () => {
  assert.throws(() => plan({}, { previous: [{ ...owned, selector: "/hooks/Stop[unknown]" }] }), /unknown ownership/u);
});
