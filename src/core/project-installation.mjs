import fs from "node:fs";
import path from "node:path";

import { writeFileSetTransaction } from "./file-set-transaction.mjs";
import { PROJECT_HOST_IDS, normalizeHostSelection } from "./host-registry.mjs";
import { HOST_MIGRATION_PENDING_PATH, HOST_MIGRATION_REGISTERED_PATH, hostMigrationContext, prepareHostMigration } from "./host-migration.mjs";
import { ACTIVITY_INDEX_PATH, USER_ORIGINALS_INDEX_PATH, USER_ORIGINALS_PATH } from "./user-originals.mjs";
import { HOOK_STATE_PATH } from "./hook-state.mjs";
import { FRAMEWORK_PLAIN_PATH } from "./framework-plain.mjs";
import { CROSS_PROJECT_EXPERIENCE_PATH } from "./cross-project.mjs";
import {
  INSTALLATION_MANIFEST_PATH,
  readProjectInstallationManifest
} from "./project-installation-manifest.mjs";
import {
  assertManagedOwnership,
  inspectRegularProjectFile,
  planJsonFragments,
  planTextBlocks,
  planResource,
  preparePlan,
  transactionDelete
} from "./project-installation-plan.mjs";
import { compareManaged } from "./project-installation-resources.mjs";
import { resolveExactInstalledProjectRoot, resolveInstalledProjectRoot, resolveProjectRootForInit } from "./project-root.mjs";
import { prepareResearchDefaults } from "./research-defaults.mjs";
import { archiveOversizedResearchRecords } from "./research-archive.mjs";

function exactTimestamp(value) {
  if (value === undefined) return new Date().toISOString();
  const timestamp = value instanceof Date ? value.toISOString() : value;
  if (typeof timestamp !== "string" || new Date(timestamp).toISOString() !== timestamp) throw new Error("Project integration now must be a Date or exact ISO timestamp.");
  return timestamp;
}

function assertPackageInput(packageName, packageVersion, { required }) {
  if (!required && packageName === undefined && packageVersion === undefined) return;
  if (typeof packageName !== "string" || !packageName || packageName !== packageName.trim() || packageName.includes("\0")) throw new Error("Project integration packageName must be a non-empty trimmed string.");
  if (typeof packageVersion !== "string" || !packageVersion || packageVersion !== packageVersion.trim()) throw new Error("Project integration packageVersion must be a semantic version string.");
}

function normalizeSelectedHosts(raw, { defaultWhenEmpty }) {
  if (Array.isArray(raw) && raw.length === 0) throw new Error("Dove project integration requires at least one host.");
  const hosts = normalizeHostSelection(raw, { defaultWhenEmpty, requireInitializable: true });
  if (hosts.length === 0) throw new Error("Dove project integration requires at least one host.");
  return [...hosts];
}

function resultFromTransaction(status, target, hosts, manifest, transaction, details = {}) {
  return {
    status,
    target,
    hosts: [...hosts],
    writtenPaths: [...transaction.writtenPaths],
    removedPaths: [...transaction.removedPaths],
    changedPaths: [...transaction.changedPaths],
    cleanupWarnings: [...transaction.cleanupWarnings],
    omittedCleanupWarningCount: transaction.omittedCleanupWarningCount,
    skippedLocalEdits: [...(details.skippedLocalEdits ?? [])],
    replacedLocalEdits: [...(details.replacedLocalEdits ?? [])],
    hostMigrationPending: details.hostMigrationPending ?? null,
    manifest
  };
}

function transactionOptions(fsOps, options = {}) {
  return { ...options, fsOps };
}

function appendHostMigration(plan, root, options) {
  const entries = prepareHostMigration(root, options);
  plan.entries.push(...entries);
  const pending = entries.some((entry) => entry.relativePath === HOST_MIGRATION_PENDING_PATH) || hostMigrationContext(root, options);
  plan.hostMigrationPending = pending ? HOST_MIGRATION_PENDING_PATH : null;
}

export function initializeProjectIntegration(rootOrProject, options = {}) {
  const fsOps = options.fsOps ?? fs;
  assertPackageInput(options.packageName, options.packageVersion, { required: true });
  const hosts = normalizeSelectedHosts(options.hosts, { defaultWhenEmpty: true });
  const now = exactTimestamp(options.now);
  const root = resolveProjectRootForInit(rootOrProject, { ...options, fsOps, hostIds: PROJECT_HOST_IDS });
  const plan = preparePlan({ root, hosts, packageName: options.packageName, packageVersion: options.packageVersion, now, fsOps });
  const researchDefaults = prepareResearchDefaults(root, { fsOps });
  plan.entries.push(...researchDefaults.entries);
  appendHostMigration(plan, root, { ...options, fsOps, now });
  const transaction = writeFileSetTransaction(plan.entries, transactionOptions(fsOps));
  if (researchDefaults.bootstrapDirectory) {
    fsOps.mkdirSync(path.join(root, researchDefaults.bootstrapDirectory), { recursive: true });
  }
  return resultFromTransaction(
    "initialized",
    root,
    hosts,
    plan.manifest,
    transaction,
    plan
  );
}

function prepareInstalledPlan(start, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = resolveInstalledProjectRoot(start, { fsOps, hostIds: PROJECT_HOST_IDS });
  const manifest = readProjectInstallationManifest(root, { fsOps, hostIds: PROJECT_HOST_IDS });
  const hosts = options.hosts === undefined ? [...manifest.hosts] : normalizeSelectedHosts(options.hosts, { defaultWhenEmpty: false });
  const packageName = options.packageName ?? manifest.package.name;
  const packageVersion = options.packageVersion ?? manifest.package.version;
  assertPackageInput(packageName, packageVersion, { required: true });
  const plan = preparePlan({ root, hosts, packageName, packageVersion, now: exactTimestamp(options.now), fsOps, manifest, replacementPolicy: options.replacementPolicy ?? "safe" });
  return { fsOps, root, hosts, currentManifest: manifest, ...plan };
}

export function updateProjectIntegration(start, options = {}) {
  const prepared = prepareInstalledPlan(start, { ...options, replacementPolicy: "explicit-update" });
  appendHostMigration(prepared, prepared.root, { ...options, fsOps: prepared.fsOps, packageVersion: prepared.manifest.package.version });
  const transaction = writeFileSetTransaction(
    prepared.entries,
    transactionOptions(prepared.fsOps)
  );
  archiveOversizedResearchRecords(prepared.root, { fsOps: prepared.fsOps, now: options.now ? Date.parse(exactTimestamp(options.now)) : undefined });
  return resultFromTransaction(transaction.changedPaths.length === 0 ? "unchanged" : "updated", prepared.root, prepared.hosts, prepared.manifest, transaction, prepared);
}

// Automatic updates keep each locally edited or removed managed item as the
// user left it and still bring every other managed item current; the manifest
// keeps the old record for preserved items so later updates preserve them too.
export function syncProjectIntegration(start, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = resolveExactInstalledProjectRoot(start, { fsOps, hostIds: PROJECT_HOST_IDS });
  const prepared = prepareInstalledPlan(root, { ...options, fsOps, replacementPolicy: "auto-inspect" });
  appendHostMigration(prepared, root, { ...options, fsOps, packageVersion: prepared.manifest.package.version });
  const transaction = writeFileSetTransaction(prepared.entries, transactionOptions(fsOps));
  // npm's postinstall updates managed integration, not research records.
  if (!options.integrationOnly) {
    archiveOversizedResearchRecords(root, { fsOps, now: options.now ? Date.parse(exactTimestamp(options.now)) : undefined });
  }
  return resultFromTransaction(transaction.changedPaths.length === 0 ? "unchanged" : "updated", root, prepared.hosts, prepared.manifest, transaction, prepared);
}

export function inspectProjectIntegration(start, options = {}) {
  const prepared = prepareInstalledPlan(start, { ...options, replacementPolicy: options.autoSync === true ? "auto-inspect" : "inspect" });
  const writtenPaths = prepared.entries.filter((entry) => entry.delete !== true).map((entry) => entry.relativePath);
  const removedPaths = prepared.entries.filter((entry) => entry.delete === true).map((entry) => entry.relativePath);
  const needsUpdate = prepared.entries.length > 0 || prepared.skippedLocalEdits.length > 0;
  return {
    status: needsUpdate ? "needs-update" : "current",
    target: prepared.root,
    hosts: [...prepared.hosts],
    writtenPaths,
    removedPaths,
    changedPaths: prepared.entries.map((entry) => entry.relativePath),
    skippedLocalEdits: [...prepared.skippedLocalEdits],
    replacedLocalEdits: [...prepared.replacedLocalEdits],
    manifest: prepared.currentManifest
  };
}

function canonicalLifecycleRoot(start, fsOps) {
  const resolved = path.resolve(start ?? process.cwd());
  const stat = fsOps.lstatSync(resolved);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Dove lifecycle project root must be a real directory: ${resolved}.`);
  return typeof fsOps.realpathSync.native === "function" ? fsOps.realpathSync.native(resolved) : fsOps.realpathSync(resolved);
}

function prepareUninstall(start, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const root = canonicalLifecycleRoot(start, fsOps);
  const manifest = readProjectInstallationManifest(root, { fsOps, hostIds: PROJECT_HOST_IDS });
  assertManagedOwnership(manifest);
  const entries = [];
  for (const kind of ["json-fragment", "text-block"]) {
    const sharedPaths = [...new Set(manifest.managed.filter((entry) => entry.kind === kind).map((entry) => entry.path))].sort();
    for (const relativePath of sharedPaths) {
      const planned = (kind === "json-fragment" ? planJsonFragments : planTextBlocks)(
        root,
        relativePath,
        [],
        manifest.managed.filter((entry) => entry.kind === kind && entry.path === relativePath),
        fsOps,
        { replacementPolicy: "safe" }
      );
      if (planned.entry) entries.push(planned.entry);
    }
  }
  for (const entry of manifest.managed.filter((managed) => managed.kind === "exclusive-file").sort(compareManaged)) {
    const planned = planResource(root, null, entry, fsOps);
    if (planned.entry) entries.push(planned.entry);
  }
  // These derived install files are Dove-owned, including retired products;
  // only explicit uninstall removes them, never an ordinary update.
  for (const relativePath of [HOST_MIGRATION_PENDING_PATH, HOST_MIGRATION_REGISTERED_PATH, USER_ORIGINALS_PATH, USER_ORIGINALS_INDEX_PATH, ACTIVITY_INDEX_PATH, HOOK_STATE_PATH, CROSS_PROJECT_EXPERIENCE_PATH, FRAMEWORK_PLAIN_PATH, ".dove/install/dream-save.lock", ".dove/install/dream.lock", ".dove/install/dream-state.json", ".dove/install/practice-digest.md", ".dove/install/research-state-brief.json"]) {
    const observed = inspectRegularProjectFile(root, relativePath, fsOps);
    if (observed.exists) entries.push(transactionDelete(root, { path: relativePath }, observed));
  }
  const manifestObserved = inspectRegularProjectFile(root, INSTALLATION_MANIFEST_PATH, fsOps);
  if (!manifestObserved.exists) throw new Error("Dove uninstall requires the current project installation manifest.");
  entries.push(transactionDelete(root, { path: INSTALLATION_MANIFEST_PATH }, manifestObserved));
  return { fsOps, root, manifest, entries };
}

function uninstallPreview(prepared) {
  const writtenPaths = prepared.entries.filter((entry) => entry.delete !== true).map((entry) => entry.relativePath);
  const removedPaths = prepared.entries.filter((entry) => entry.delete === true).map((entry) => entry.relativePath);
  const preview = {
    status: "ready",
    action: "uninstall",
    target: prepared.root,
    hosts: [...prepared.manifest.hosts],
    writtenPaths,
    removedPaths,
    changedPaths: [...new Set([...writtenPaths, ...removedPaths])],
    preservedPaths: [".dove/research/**", ".dove/reviews/**", ".dove/runs/**", ".dove/install/DOCTOR.md"],
    confirmation: { required: true, default: false }
  };
  Object.defineProperty(preview, "approvalState", {
    value: prepared.entries.map((entry) => ({
      path: entry.relativePath,
      expectedState: entry.expectedState
    })),
    enumerable: false
  });
  return preview;
}

function uninstallPreviewScope(preview) {
  return JSON.stringify({
    target: preview.target,
    hosts: preview.hosts,
    writtenPaths: preview.writtenPaths,
    removedPaths: preview.removedPaths,
    changedPaths: preview.changedPaths,
    preservedPaths: preview.preservedPaths,
    approvalState: preview.approvalState
  });
}

export function previewProjectUninstall(start, options = {}) {
  return uninstallPreview(prepareUninstall(start, options));
}

export function uninstallProjectIntegration(start, options = {}) {
  if (options.confirmed !== true) throw new Error("Dove uninstall requires confirmed: true after displaying the exact removal scope.");
  if (!options.preview || options.preview.action !== "uninstall") throw new Error("Dove uninstall requires the approved uninstall preview.");
  const prepared = prepareUninstall(start, options);
  const currentPreview = uninstallPreview(prepared);
  if (uninstallPreviewScope(currentPreview) !== uninstallPreviewScope(options.preview)) {
    throw new Error("Dove uninstall preview is stale; review the current removal scope and confirm again.");
  }
  const transaction = writeFileSetTransaction(prepared.entries, transactionOptions(prepared.fsOps));
  return {
    status: "uninstalled",
    target: prepared.root,
    hosts: [...prepared.manifest.hosts],
    writtenPaths: [...transaction.writtenPaths],
    removedPaths: [...transaction.removedPaths],
    changedPaths: [...transaction.changedPaths],
    cleanupWarnings: [...transaction.cleanupWarnings],
    omittedCleanupWarningCount: transaction.omittedCleanupWarningCount,
    preservedPaths: [".dove/research/**", ".dove/reviews/**", ".dove/runs/**", ".dove/install/DOCTOR.md"]
  };
}
