import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { createTempWorkspace, cleanupTempWorkspace } from "../scripts/temp-workspace.mjs";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../src/core/package-metadata.mjs";
import { INSTALLATION_MANIFEST_PATH } from "../src/core/project-installation-manifest.mjs";
import { initializeProjectIntegration, previewProjectUninstall, syncProjectIntegration, uninstallProjectIntegration, updateProjectIntegration } from "../src/core/project-installation.mjs";
import { resourcesForHosts } from "../src/core/project-installation-resources.mjs";
import { sha256 } from "../src/core/semantic-digest.mjs";

const OPTIONS = { packageName: PACKAGE_NAME, packageVersion: PACKAGE_VERSION, now: "2026-11-27T00:00:00.000Z" };
const MAINLINE_METHOD_PATHS = {
  claude: ".claude/commands/dove/mainline-switch.md",
  codex: ".dove/install/MAINLINE_SWITCH.md",
  pi: ".dove/install/MAINLINE_SWITCH.md",
  dsh: ".dsh/skills/dove-mainline-switch/SKILL.md"
};
const communicationResources = (hosts) => resourcesForHosts(hosts).filter(({ path: name }) => /(?:\/(?:communicate|collaborate)\.md|\/dove-(?:communicate|collaborate)\/SKILL\.md|\/(?:COMMUNICATE|COLLABORATE)\.md)$/u.test(name));
// These were public, shared Codex/pi entries in 3.6.22, not paths derived from the new resource list.
const OLD_PUBLIC_METHODS = [
  { path: ".agents/skills/dove-communicate/SKILL.md", content: "---\nname: dove-communicate\ndescription: Understanding and explanation fixture\n---\n\n# Understanding and explanation\n\nPrevious public method fixture.\n" },
  { path: ".agents/skills/dove-collaborate/SKILL.md", content: "---\nname: dove-collaborate\ndescription: Cross-project collaboration fixture\n---\n\n# Cross-project collaboration\n\nPrevious public method fixture.\n" }
];

function project(t, hosts) {
  const root = createTempWorkspace("dove-internal-methods-install-");
  t.after(() => cleanupTempWorkspace(root));
  fs.mkdirSync(path.join(root, ".git"));
  initializeProjectIntegration(root, { ...OPTIONS, hosts });
  fs.writeFileSync(path.join(root, "main.tex"), "user manuscript\n");
  fs.writeFileSync(path.join(root, ".dove/research/IDENTITY.md"), "user research\n");
  return root;
}

function removeCommunicationMethods(root, hosts) {
  const resources = communicationResources(hosts);
  assert.equal(resources.length, 2, "the fixture must remove both methods, not silently match nothing");
  const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  for (const resource of resources) {
    const target = path.join(root, resource.path);
    assert.equal(fs.readFileSync(target, "utf8"), resource.content);
    fs.unlinkSync(target);
  }
  manifest.managed = manifest.managed.filter((entry) => !resources.some((resource) => resource.path === entry.path));
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return resources;
}

function oldPublicInstallation(root) {
  const resources = removeCommunicationMethods(root, ["codex", "pi"]);
  const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.package.version = "3.6.22";
  for (const entry of OLD_PUBLIC_METHODS) {
    const target = path.join(root, entry.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.content);
    manifest.managed.push({ path: entry.path, kind: "exclusive-file", selector: null, digest: sha256(entry.content) });
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return resources;
}

function mainlineResources(hosts) {
  const paths = new Set(hosts.map((host) => MAINLINE_METHOD_PATHS[host]));
  const resources = resourcesForHosts(hosts).filter((entry) => paths.has(entry.path));
  assert.equal(resources.length, paths.size, "the new-method fixture must match every selected host");
  return resources;
}

function installationWithoutMainlineMethod(root, hosts) {
  const resources = mainlineResources(hosts);
  const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  // 3.6.23 owns the two established internal methods, but has no mainline-switch resource.
  for (const resource of resources) {
    const target = path.join(root, resource.path);
    assert.equal(fs.readFileSync(target, "utf8"), resource.content);
    fs.unlinkSync(target);
  }
  manifest.managed = manifest.managed.filter((entry) => !resources.some((resource) => resource.path === entry.path));
  manifest.package.version = "3.6.23";
  for (const resource of communicationResources(hosts)) {
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
    assert.equal(manifest.managed.find((entry) => entry.path === resource.path).digest, resource.digest);
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return resources;
}

function assertResearch(root) {
  assert.equal(fs.readFileSync(path.join(root, "main.tex"), "utf8"), "user manuscript\n");
  assert.equal(fs.readFileSync(path.join(root, ".dove/research/IDENTITY.md"), "utf8"), "user research\n");
}

function assertCommunicationMethods(root, manifest, resources) {
  assert.equal(resources.length, 2);
  for (const resource of resources) {
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
    assert.equal(manifest.managed.filter((entry) => entry.path === resource.path).length, 1);
  }
}

function uninstall(root) {
  const preview = previewProjectUninstall(root);
  return uninstallProjectIntegration(root, { confirmed: true, preview });
}

test("older installations gain complete internal communication methods through the existing update and uninstall lifecycle", (t) => {
  for (const hosts of [["claude"], ["codex"], ["pi"], ["codex", "pi"], ["dsh"]]) {
    const root = project(t, hosts);
    const resources = removeCommunicationMethods(root, hosts);
    const result = syncProjectIntegration(root, OPTIONS);
    for (const resource of resources) assert.ok(result.changedPaths.includes(resource.path));
    assertCommunicationMethods(root, result.manifest, resources);
    assert.equal(updateProjectIntegration(root, OPTIONS).status, "unchanged");
    uninstall(root);
    for (const resource of resources) assert.equal(fs.existsSync(path.join(root, resource.path)), false);
    assertResearch(root);
  }
});

test("Claude and dsh update public methods in place to model-only native Skills", (t) => {
  for (const hosts of [["claude"], ["dsh"]]) {
    const root = project(t, hosts);
    const resources = communicationResources(hosts);
    const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.package.version = "3.6.22";
    for (const resource of resources) {
      assert.match(resource.content, /^user-invocable: false$/mu);
      const oldContent = resource.content.replace("user-invocable: false\n", "");
      fs.writeFileSync(path.join(root, resource.path), oldContent);
      manifest.managed.find((entry) => entry.path === resource.path).digest = sha256(oldContent);
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const result = syncProjectIntegration(root, OPTIONS);
    assertCommunicationMethods(root, result.manifest, resources);
    for (const resource of resources) assert.ok(result.changedPaths.includes(resource.path));
    assert.equal(syncProjectIntegration(root, OPTIONS).status, "unchanged");
    assertResearch(root);
  }
});

test("3.6.22 Codex/pi public methods retire while complete internal methods are installed", (t) => {
  for (const hosts of [["codex"], ["pi"], ["codex", "pi"], ["claude", "codex", "pi", "dsh"]]) {
    const root = project(t, hosts);
    const resources = oldPublicInstallation(root);
    const result = syncProjectIntegration(root, OPTIONS);
    assertCommunicationMethods(root, result.manifest, resources);
    for (const old of OLD_PUBLIC_METHODS) {
      assert.ok(result.removedPaths.includes(old.path));
      assert.equal(fs.existsSync(path.join(root, old.path)), false);
      assert.equal(result.manifest.managed.some((entry) => entry.path === old.path), false);
    }
    assert.equal(syncProjectIntegration(root, OPTIONS).status, "unchanged");
    assert.equal(updateProjectIntegration(root, OPTIONS).status, "unchanged");
    uninstall(root);
    for (const resource of resources) assert.equal(fs.existsSync(path.join(root, resource.path)), false);
    assertResearch(root);
  }
});

test("a 3.6.22 public-method installation can be uninstalled without first upgrading", (t) => {
  const root = project(t, ["codex", "pi"]);
  oldPublicInstallation(root);
  uninstall(root);
  for (const old of OLD_PUBLIC_METHODS) assert.equal(fs.existsSync(path.join(root, old.path)), false);
  assertResearch(root);
});

test("automatic retirement preserves edited and missing old methods until explicit update", (t) => {
  const root = project(t, ["codex", "pi"]);
  const resources = oldPublicInstallation(root);
  const [edited, missing] = OLD_PUBLIC_METHODS;
  fs.writeFileSync(path.join(root, edited.path), "local method instructions\n");
  fs.unlinkSync(path.join(root, missing.path));
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const result = syncProjectIntegration(root, OPTIONS);
    assertCommunicationMethods(root, result.manifest, resources);
    assert.deepEqual(result.skippedLocalEdits.map((entry) => entry.path).sort(), OLD_PUBLIC_METHODS.map((entry) => entry.path).sort());
    for (const old of OLD_PUBLIC_METHODS) assert.equal(result.manifest.managed.find((entry) => entry.path === old.path).digest, sha256(old.content));
    assert.equal(fs.readFileSync(path.join(root, edited.path), "utf8"), "local method instructions\n");
    assert.equal(fs.existsSync(path.join(root, missing.path)), false);
    if (iteration === 1) assert.equal(result.status, "unchanged");
  }
  const updated = updateProjectIntegration(root, OPTIONS);
  assert.deepEqual(updated.replacedLocalEdits.map((entry) => entry.path), [edited.path]);
  for (const old of OLD_PUBLIC_METHODS) {
    assert.equal(fs.existsSync(path.join(root, old.path)), false);
    assert.equal(updated.manifest.managed.some((entry) => entry.path === old.path), false);
  }
  uninstall(root);
  assertResearch(root);
});

test("unowned old public methods are not adopted or deleted by update or uninstall", (t) => {
  const root = project(t, ["codex", "pi"]);
  for (const old of OLD_PUBLIC_METHODS) {
    const target = path.join(root, old.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "user-owned public method\n");
  }
  for (const update of [syncProjectIntegration, updateProjectIntegration]) {
    const result = update(root, OPTIONS);
    for (const old of OLD_PUBLIC_METHODS) assert.equal(result.manifest.managed.some((entry) => entry.path === old.path), false);
  }
  uninstall(root);
  for (const old of OLD_PUBLIC_METHODS) assert.equal(fs.readFileSync(path.join(root, old.path), "utf8"), "user-owned public method\n");
  assertResearch(root);
});

test("unowned internal-method conflicts stop an upgrade before any old public method is removed", (t) => {
  const root = project(t, ["codex", "pi"]);
  const [resource] = oldPublicInstallation(root);
  fs.writeFileSync(path.join(root, resource.path), "local internal method\n");
  const before = fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8");
  for (const update of [syncProjectIntegration, updateProjectIntegration]) {
    assert.throws(() => update(root, OPTIONS), /conflicting content/u);
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), "local internal method\n");
    assert.equal(fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8"), before);
    for (const old of OLD_PUBLIC_METHODS) assert.equal(fs.readFileSync(path.join(root, old.path), "utf8"), old.content);
  }
  assertResearch(root);
});

test("unowned native methods are not replaced when adding model-only Skills", (t) => {
  for (const hosts of [["claude"], ["dsh"]]) {
    const root = project(t, hosts);
    const [resource] = removeCommunicationMethods(root, hosts);
    fs.writeFileSync(path.join(root, resource.path), "local native method\n");
    const before = fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8");
    for (const update of [syncProjectIntegration, updateProjectIntegration]) {
      assert.throws(() => update(root, OPTIONS), /conflicting content/u);
      assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), "local native method\n");
      assert.equal(fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8"), before);
    }
    assertResearch(root);
  }
});

test("Codex and pi retain one identical copy of each internal method when host selection changes", (t) => {
  const root = project(t, ["codex", "pi"]);
  const resources = communicationResources(["codex", "pi"]);
  assert.deepEqual(communicationResources(["codex"]).map(({ path, content }) => ({ path, content })), communicationResources(["pi"]).map(({ path, content }) => ({ path, content })));
  for (const hosts of [["pi"], ["codex"], ["codex", "pi"]]) {
    const result = updateProjectIntegration(root, { ...OPTIONS, hosts });
    assertCommunicationMethods(root, result.manifest, resources);
    assert.deepEqual(result.manifest.hosts, hosts);
    for (const old of OLD_PUBLIC_METHODS) assert.equal(fs.existsSync(path.join(root, old.path)), false);
    assertResearch(root);
  }
});

test("3.6.23 installations gain mainline-switch through automatic and explicit updates", (t) => {
  for (const hosts of [["claude"], ["codex"], ["pi"], ["codex", "pi"], ["dsh"], ["claude", "codex", "pi", "dsh"]]) {
    for (const update of [syncProjectIntegration, updateProjectIntegration]) {
      const root = project(t, hosts);
      const resources = installationWithoutMainlineMethod(root, hosts);
      const result = update(root, OPTIONS);
      for (const resource of resources) {
        assert.ok(result.changedPaths.includes(resource.path));
        assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
        assert.deepEqual(result.manifest.managed.filter((entry) => entry.path === resource.path), [{ path: resource.path, kind: "exclusive-file", selector: null, digest: resource.digest }]);
      }
      for (const resource of communicationResources(hosts)) {
        assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
        assert.equal(result.manifest.managed.find((entry) => entry.path === resource.path).digest, resource.digest);
      }
      assert.equal(fs.existsSync(path.join(root, ".agents/skills/dove-mainline-switch/SKILL.md")), false);
      assert.equal(syncProjectIntegration(root, OPTIONS).status, "unchanged");
      assert.equal(updateProjectIntegration(root, OPTIONS).status, "unchanged");
      uninstall(root);
      for (const resource of resources) assert.equal(fs.existsSync(path.join(root, resource.path)), false);
      assertResearch(root);
    }
  }
});

test("Codex and pi share one mainline-switch method through host changes", (t) => {
  const root = project(t, ["codex", "pi"]);
  const [resource] = mainlineResources(["codex", "pi"]);
  assert.equal(mainlineResources(["codex"])[0].content, mainlineResources(["pi"])[0].content);
  for (const hosts of [["pi"], ["codex"], ["codex", "pi"]]) {
    const result = updateProjectIntegration(root, { ...OPTIONS, hosts });
    assert.equal(result.manifest.managed.filter((entry) => entry.path === resource.path).length, 1);
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
    assert.equal(fs.existsSync(path.join(root, ".agents/skills/dove-mainline-switch/SKILL.md")), false);
    assertResearch(root);
  }
  uninstall(root);
  assert.equal(fs.existsSync(path.join(root, resource.path)), false);
  assertResearch(root);
});

test("unowned mainline-switch files block upgrades without changing existing methods or research", (t) => {
  for (const hosts of [["claude"], ["codex"], ["pi"], ["dsh"]]) {
    const root = project(t, hosts);
    const [resource] = installationWithoutMainlineMethod(root, hosts);
    fs.writeFileSync(path.join(root, resource.path), "user-owned mainline instructions\n");
    const before = fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8");
    for (const update of [syncProjectIntegration, updateProjectIntegration]) {
      assert.throws(() => update(root, OPTIONS), /conflicting content/u);
      assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), "user-owned mainline instructions\n");
      assert.equal(fs.readFileSync(path.join(root, INSTALLATION_MANIFEST_PATH), "utf8"), before);
      for (const existing of communicationResources(hosts)) assert.equal(fs.readFileSync(path.join(root, existing.path), "utf8"), existing.content);
      assertResearch(root);
    }
  }
});

test("mainline-switch local edits follow the existing automatic preservation and explicit update policy", (t) => {
  for (const hosts of [["claude"], ["codex", "pi"]]) {
    const root = project(t, hosts);
    const [resource] = mainlineResources(hosts);
    fs.writeFileSync(path.join(root, resource.path), "local mainline instructions\n");
    const synced = syncProjectIntegration(root, OPTIONS);
    assert.deepEqual(synced.skippedLocalEdits.map((entry) => entry.path), [resource.path]);
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), "local mainline instructions\n");
    assert.equal(synced.manifest.managed.find((entry) => entry.path === resource.path).digest, resource.digest);
    const updated = updateProjectIntegration(root, OPTIONS);
    assert.deepEqual(updated.replacedLocalEdits.map((entry) => entry.path), [resource.path]);
    assert.equal(fs.readFileSync(path.join(root, resource.path), "utf8"), resource.content);
    assertResearch(root);
  }
});

test("retired-method recognition does not permit other paths or ownership by unrelated hosts", (t) => {
  for (const [hosts, unknown] of [[["codex", "pi"], ".agents/skills/dove-other/SKILL.md"], [["codex", "pi"], ".agents/skills/dove-mainline-switch/SKILL.md"], [["claude"], OLD_PUBLIC_METHODS[0].path], [["dsh"], OLD_PUBLIC_METHODS[1].path]]) {
    const root = project(t, hosts);
    const manifestPath = path.join(root, INSTALLATION_MANIFEST_PATH);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.managed.push({ path: unknown, kind: "exclusive-file", selector: null, digest: sha256("unrelated file\n") });
    const before = `${JSON.stringify(manifest, null, 2)}\n`;
    fs.writeFileSync(manifestPath, before);
    for (const update of [syncProjectIntegration, updateProjectIntegration, previewProjectUninstall]) assert.throws(() => update(root, OPTIONS), /unknown ownership/u);
    assert.equal(fs.readFileSync(manifestPath, "utf8"), before);
    assertResearch(root);
  }
});
