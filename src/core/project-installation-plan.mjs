import fs from "node:fs";
import path from "node:path";

import {
  DOVE_CLAUDE_SETTINGS_PATH,
  DOVE_CLAUDE_STATUS_LINE,
  mergeClaudeHookSettings
} from "./ambient-policy.mjs";
import {
  PAPER_SEARCH_MCP_PATH,
  PAPER_SEARCH_MCP_SELECTOR,
  PAPER_SEARCH_MCP_SERVER_NAME
} from "./paper-search-integration.mjs";
import {
  EXA_MCP_SELECTOR,
  EXA_MCP_SERVER_NAME,
  WEB_FETCH_DENY_SELECTOR,
  mergeWebFetchDenyPermission,
  removeWebFetchDenyPermission,
  webFetchDenyFragmentState as inspectWebFetchDenyFragmentState
} from "./web-access-integration.mjs";
import { classifyPackageCompatibility } from "./package-metadata.mjs";
import { PROJECT_HOST_IDS } from "./host-registry.mjs";
import {
  INSTALLATION_MANIFEST_PATH,
  createProjectInstallationManifest,
  serializeProjectInstallationManifest
} from "./project-installation-manifest.mjs";
import {
  SESSION_START_SELECTOR,
  STATUS_LINE_SELECTOR,
  STOP_SELECTOR,
  SUBAGENT_START_SELECTOR,
  USER_PROMPT_SUBMIT_SELECTOR,
  compareManaged,
  desiredManaged,
  managedKey,
  resourcesForHosts,
  sameArray,
  sameManaged,
  samePackage
} from "./project-installation-resources.mjs";
import { canonicalJson, semanticDigest, sha256 } from "./semantic-digest.mjs";
import { parseJsonWithoutDuplicateKeys } from "./strict-json.mjs";
import { CODEX_HOOKS_PATH, CODEX_MCP_SERVERS, CODEX_TEXT_BLOCKS, codexMcpBlockWithoutApprovals } from "./codex-integration.mjs";
import {
  assertCodexTextChange,
  codexMcpServerState,
  codexKeyState,
  codexTextBlockDefinition,
  inspectCodexTextDocument,
  replaceCodexTextBlock
} from "./project-installation-text-blocks.mjs";
import { plainObject, lstatOrNull, sameKeys } from "./util.mjs";

export function inspectRegularProjectFile(root, relativePath, fsOps = fs) {
  let current = root;
  const components = relativePath.split("/");
  for (const [index, component] of components.entries()) {
    current = path.join(current, component);
    const stat = lstatOrNull(fsOps, current);
    if (stat === null) return { exists: false, bytes: null, digest: null, mode: null, type: "absent" };
    if (stat.isSymbolicLink()) throw new Error(`Dove project integration path must not be a symbolic link: ${relativePath}.`);
    if (index < components.length - 1) {
      if (!stat.isDirectory()) throw new Error(`Dove project integration parent must be a directory: ${relativePath}.`);
      continue;
    }
    if (!stat.isFile()) throw new Error(`Dove project integration path must be absent or a regular file: ${relativePath}.`);
    const bytes = fsOps.readFileSync(current);
    return { exists: true, bytes, digest: sha256(bytes), mode: stat.mode & 0o7777, type: "file" };
  }
  throw new Error(`Invalid Dove project integration path: ${relativePath}.`);
}

function expectedFileState(state) {
  return state.exists
    ? { exists: true, type: "file", sha256: state.digest, mode: state.mode }
    : { exists: false, type: "absent", sha256: null, mode: null };
}

function transactionWrite(root, resource, content, observed) {
  return {
    root,
    relativePath: resource.path,
    content,
    encoding: "utf8",
    force: true,
    expectedState: expectedFileState(observed),
    label: `Dove project integration resource ${resource.path}`
  };
}

export function transactionDelete(root, resource, observed) {
  return {
    root,
    relativePath: resource.path,
    delete: true,
    force: true,
    expectedState: expectedFileState(observed),
    label: `Dove project integration resource ${resource.path}`
  };
}

function parseSharedJson(state, relativePath) {
  if (!state.exists) return {};
  const value = parseJsonWithoutDuplicateKeys(state.bytes.toString("utf8"), relativePath);
  if (!plainObject(value)) throw new Error(`${relativePath} must contain a JSON object.`);
  return value;
}

function serializeSharedJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function hookCommandMarkers(eventName, relativePath) {
  const hostSuffix = relativePath === CODEX_HOOKS_PATH ? " --host codex" : "";
  if (eventName === "SessionStart") return [`dove hook session-start${hostSuffix}`];
  if (eventName === "UserPromptSubmit") return [`dove hook user-prompt-submit${hostSuffix}`];
  if (eventName === "Stop") return [`dove hook stop${hostSuffix}`];
  if (eventName === "SubagentStart") return [`dove hook subagent-start${hostSuffix}`];
  throw new Error(`Unsupported Dove hook event at ${relativePath}: ${eventName}.`);
}

function referencesDoveHook(entry, eventName, relativePath) {
  if (!plainObject(entry) || !Array.isArray(entry.hooks)) return false;
  const markers = hookCommandMarkers(eventName, relativePath);
  return entry.hooks.some((hook) => plainObject(hook)
    && typeof hook.command === "string"
    && markers.some((marker) => {
      if (relativePath === CODEX_HOOKS_PATH) {
        const command = hook.command.trim();
        return command.startsWith(marker) && /^(?:\s|$)/u.test(command.slice(marker.length));
      }
      return hook.command.includes(marker);
    }));
}

function hookFragmentState(settings, eventName, relativePath = DOVE_CLAUDE_SETTINGS_PATH) {
  if (settings.hooks !== undefined && !plainObject(settings.hooks)) throw new Error(`${relativePath} hooks must be a JSON object.`);
  const entries = settings.hooks?.[eventName];
  if (entries !== undefined && !Array.isArray(entries)) {
    throw new Error(`${relativePath} hooks.${eventName} must be an array.`);
  }
  const candidates = (entries ?? []).map((entry, index) => ({ entry, index })).filter(({ entry }) => referencesDoveHook(entry, eventName, relativePath));
  if (candidates.length > 1) throw new Error(`${relativePath} defines multiple Dove ${eventName} hooks.`);
  if (candidates.length === 0) return { exists: false, digest: null, index: -1, fragment: null };
  const fragment = candidates[0].entry;
  return { exists: true, digest: semanticDigest(fragment), index: candidates[0].index, fragment };
}

function settingsWithHookEntries(settings, eventName, entries) {
  const hooks = { ...settings.hooks };
  if (entries.length > 0) hooks[eventName] = entries;
  else delete hooks[eventName];
  const next = { ...settings };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

function namedMcpFragmentState(config, serverName) {
  if (config.mcpServers !== undefined && !plainObject(config.mcpServers)) throw new Error(`${PAPER_SEARCH_MCP_PATH} mcpServers must be a JSON object.`);
  if (!Object.hasOwn(config.mcpServers ?? {}, serverName)) return { exists: false, digest: null, fragment: null };
  const fragment = config.mcpServers[serverName];
  return { exists: true, digest: semanticDigest(fragment), fragment };
}

function paperSearchMcpFragmentState(config) {
  return namedMcpFragmentState(config, PAPER_SEARCH_MCP_SERVER_NAME);
}

function exaMcpFragmentState(config) {
  return namedMcpFragmentState(config, EXA_MCP_SERVER_NAME);
}

function webFetchDenyFragmentState(settings) {
  const state = inspectWebFetchDenyFragmentState(settings);
  return state.exists ? { ...state, digest: semanticDigest(state.fragment) } : state;
}

function statusLineState(value) {
  if (value.statusLine === undefined) return { exists: false, digest: null, index: -1, fragment: null };
  return { exists: true, digest: semanticDigest(value.statusLine), index: -1, fragment: value.statusLine };
}

function codexHookEvent(resource) {
  if (resource.selector === USER_PROMPT_SUBMIT_SELECTOR) return "UserPromptSubmit";
  if (resource.selector === SESSION_START_SELECTOR) return "SessionStart";
  if (resource.selector === STOP_SELECTOR) return "Stop";
  if (resource.selector === SUBAGENT_START_SELECTOR) return "SubagentStart";
  throw new Error(`Unsupported Dove Codex hook selector: ${resource.selector}.`);
}

function fragmentState(resource, value) {
  if (resource.path === CODEX_HOOKS_PATH) return hookFragmentState(value, codexHookEvent(resource), resource.path);
  if (resource.selector === USER_PROMPT_SUBMIT_SELECTOR) return hookFragmentState(value, "UserPromptSubmit");
  if (resource.selector === SESSION_START_SELECTOR) return hookFragmentState(value, "SessionStart");
  if (resource.selector === STOP_SELECTOR) return hookFragmentState(value, "Stop");
  if (resource.selector === SUBAGENT_START_SELECTOR) return hookFragmentState(value, "SubagentStart");
  if (resource.selector === STATUS_LINE_SELECTOR) return statusLineState(value);
  if (resource.selector === WEB_FETCH_DENY_SELECTOR) return webFetchDenyFragmentState(value);
  if (resource.selector === PAPER_SEARCH_MCP_SELECTOR) return paperSearchMcpFragmentState(value);
  if (resource.selector === EXA_MCP_SELECTOR) return exaMcpFragmentState(value);
  throw new Error(`Unsupported Dove project integration selector: ${resource.selector}.`);
}

function removeHookFragment(value, eventName, relativePath = DOVE_CLAUDE_SETTINGS_PATH) {
  const state = hookFragmentState(value, eventName, relativePath);
  if (!state.exists) return value;
  return settingsWithHookEntries(value, eventName, value.hooks[eventName].filter((_, index) => index !== state.index));
}

function removeFragment(resource, value, current, options = {}) {
  if (resource.path === CODEX_HOOKS_PATH) return removeHookFragment(value, codexHookEvent(resource), resource.path);
  if (resource.selector === USER_PROMPT_SUBMIT_SELECTOR) return removeHookFragment(value, "UserPromptSubmit");
  if (resource.selector === SESSION_START_SELECTOR) return removeHookFragment(value, "SessionStart");
  if (resource.selector === STOP_SELECTOR) return removeHookFragment(value, "Stop");
  if (resource.selector === SUBAGENT_START_SELECTOR) return removeHookFragment(value, "SubagentStart");
  if (resource.selector === STATUS_LINE_SELECTOR) {
    const next = { ...value };
    if (options.force === true || JSON.stringify(next.statusLine) === JSON.stringify(DOVE_CLAUDE_STATUS_LINE)) delete next.statusLine;
    return next;
  }
  if (resource.selector === WEB_FETCH_DENY_SELECTOR) {
    return removeWebFetchDenyPermission(value).settings;
  }
  if (resource.selector === PAPER_SEARCH_MCP_SELECTOR) {
    const servers = { ...value.mcpServers };
    delete servers[PAPER_SEARCH_MCP_SERVER_NAME];
    return { ...value, mcpServers: servers };
  }
  if (resource.selector === EXA_MCP_SELECTOR) {
    const servers = { ...value.mcpServers };
    delete servers[EXA_MCP_SERVER_NAME];
    return { ...value, mcpServers: servers };
  }
  throw new Error(`Unsupported Dove project integration selector: ${resource.selector}.`);
}

function emptySharedJsonShell(resource, value) {
  if (resource.selector === PAPER_SEARCH_MCP_SELECTOR || resource.selector === EXA_MCP_SELECTOR) {
    return Object.keys(value).length === 1 && plainObject(value.mcpServers) && Object.keys(value.mcpServers).length === 0;
  }
  return false;
}

function driftError(resource, currentDigest) {
  return new Error(`Dove project integration ownership drift at ${resource.path}${resource.selector ? `#${resource.selector}` : ""}; current digest ${currentDigest ?? "absent"} matches neither the manifest nor the expected resource.`);
}

function conflictError(resource) {
  return new Error(`Dove project integration cannot claim conflicting content at ${resource.path}${resource.selector ? `#${resource.selector}` : ""}.`);
}

function localEditRecord(resource) {
  return { path: resource.path, selector: resource.selector ?? null };
}

function shouldReplaceLocalEdit(options) {
  return options.replacementPolicy === "explicit-update";
}

function shouldSkipLocalEdit(options) {
  return options.replacementPolicy === "inspect" || options.replacementPolicy === "auto-inspect";
}

function shouldPreserveMissing(options) {
  return options.replacementPolicy === "auto-inspect" || options.replacementPolicy === "auto-safe";
}

function emptyPlanResult(entry = null, changed = false) {
  return { entry, changed, skippedLocalEdits: [], replacedLocalEdits: [], retainedManaged: [], omittedManagedKeys: [] };
}

function planExclusive(root, desired, oldEntry, fsOps, options = {}) {
  const resource = desired ?? oldEntry;
  const replaceDrift = shouldReplaceLocalEdit(options);
  const skipDrift = shouldSkipLocalEdit(options);
  const observed = inspectRegularProjectFile(root, resource.path, fsOps);
  if (!oldEntry) {
    if (!observed.exists) return emptyPlanResult(transactionWrite(root, desired, desired.content, observed), true);
    if (observed.digest === desired.digest) return emptyPlanResult(null, false);
    throw conflictError(desired);
  }
  if (desired) {
    if (!observed.exists) {
      if (shouldPreserveMissing(options)) {
        if (skipDrift) return { ...emptyPlanResult(null, false), skippedLocalEdits: [localEditRecord(resource)], retainedManaged: [oldEntry], omittedManagedKeys: [managedKey(resource)] };
        throw driftError(resource, null);
      }
      return emptyPlanResult(transactionWrite(root, desired, desired.content, observed), true);
    }
    const drifted = observed.digest !== oldEntry.digest && observed.digest !== desired.digest;
    if (drifted && !replaceDrift) {
      if (skipDrift) return { ...emptyPlanResult(null, false), skippedLocalEdits: [localEditRecord(resource)], retainedManaged: [oldEntry], omittedManagedKeys: [managedKey(resource)] };
      throw driftError(resource, observed.digest);
    }
    if (observed.digest === desired.digest) return emptyPlanResult(null, oldEntry.digest !== desired.digest);
    return {
      ...emptyPlanResult(transactionWrite(root, desired, desired.content, observed), true),
      replacedLocalEdits: drifted && replaceDrift ? [localEditRecord(resource)] : []
    };
  }
  if (!observed.exists) {
    if (shouldPreserveMissing(options)) {
      if (skipDrift) return { ...emptyPlanResult(null, false), skippedLocalEdits: [localEditRecord(resource)], retainedManaged: [oldEntry], omittedManagedKeys: [managedKey(resource)] };
      throw driftError(resource, null);
    }
    return emptyPlanResult(null, true);
  }
  const drifted = observed.digest !== oldEntry.digest;
  if (drifted && !replaceDrift) {
    if (skipDrift) return { ...emptyPlanResult(null, false), skippedLocalEdits: [localEditRecord(resource)], retainedManaged: [oldEntry], omittedManagedKeys: [managedKey(resource)] };
    throw driftError(resource, observed.digest);
  }
  return {
    ...emptyPlanResult(transactionDelete(root, resource, observed), true),
    replacedLocalEdits: drifted && replaceDrift ? [localEditRecord(resource)] : []
  };
}

function addFragment(resource, value) {
  if (resource.path === CODEX_HOOKS_PATH) {
    const eventName = codexHookEvent(resource);
    return settingsWithHookEntries(value, eventName, [...(value.hooks?.[eventName] ?? []), resource.fragment]);
  }
  if (resource.selector === USER_PROMPT_SUBMIT_SELECTOR) return mergeClaudeHookSettings(value, "UserPromptSubmit").settings;
  if (resource.selector === SESSION_START_SELECTOR) return mergeClaudeHookSettings(value, "SessionStart").settings;
  if (resource.selector === STOP_SELECTOR) return mergeClaudeHookSettings(value, "Stop").settings;
  if (resource.selector === SUBAGENT_START_SELECTOR) return mergeClaudeHookSettings(value, "SubagentStart").settings;
  if (resource.selector === STATUS_LINE_SELECTOR) return { ...value, statusLine: resource.fragment };
  if (resource.selector === WEB_FETCH_DENY_SELECTOR) return mergeWebFetchDenyPermission(value).settings;
  if (resource.selector === PAPER_SEARCH_MCP_SELECTOR) {
    return {
      ...value,
      mcpServers: {
        ...(value.mcpServers ?? {}),
        [PAPER_SEARCH_MCP_SERVER_NAME]: resource.fragment
      }
    };
  }
  if (resource.selector === EXA_MCP_SELECTOR) {
    return {
      ...value,
      mcpServers: {
        ...(value.mcpServers ?? {}),
        [EXA_MCP_SERVER_NAME]: resource.fragment
      }
    };
  }
  throw new Error(`Dove does not install unsupported project-local fragment ${resource.path}#${resource.selector}.`);
}

export function planJsonFragments(root, relativePath, desiredEntries, oldEntries, fsOps = fs, options = {}) {
  const replaceDrift = shouldReplaceLocalEdit(options);
  const skipDrift = shouldSkipLocalEdit(options);
  const observed = inspectRegularProjectFile(root, relativePath, fsOps);
  const original = parseSharedJson(observed, relativePath);
  const desiredByKey = new Map(desiredEntries.map((entry) => [managedKey(entry), entry]));
  const oldByKey = new Map(oldEntries.map((entry) => [managedKey(entry), entry]));
  const skippedLocalEdits = [];
  const replacedLocalEdits = [];
  const retainedManaged = [];
  const omittedManagedKeys = [];
  let next = original;
  let changed = false;
  const retainSkipped = (resource, oldEntry) => {
    skippedLocalEdits.push(localEditRecord(resource));
    if (oldEntry) retainedManaged.push(oldEntry);
    omittedManagedKeys.push(managedKey(resource));
  };

  for (const key of [...new Set([...oldByKey.keys(), ...desiredByKey.keys()])].sort()) {
    const desired = desiredByKey.get(key) ?? null;
    const oldEntry = oldByKey.get(key) ?? null;
    const resource = desired ?? oldEntry;
    const current = fragmentState(resource, next);

    if (oldEntry && !desired && relativePath === DOVE_CLAUDE_SETTINGS_PATH && resource.selector === USER_PROMPT_SUBMIT_SELECTOR) {
      if (!current.exists && shouldPreserveMissing(options)) {
        if (skipDrift) {
          retainSkipped(resource, oldEntry);
          continue;
        }
        throw driftError(resource, null);
      }
      if (current.exists && current.digest === oldEntry.digest) {
        next = removeFragment(resource, next, current, { force: true });
      }
      changed = true;
      continue;
    }

    if (oldEntry && !desired && resource.selector === STATUS_LINE_SELECTOR) {
      if (!current.exists && shouldPreserveMissing(options)) {
        if (skipDrift) {
          retainSkipped(resource, oldEntry);
          continue;
        }
        throw driftError(resource, null);
      }
      if (current.exists && current.digest === oldEntry.digest) {
        next = removeFragment(resource, next, current, { force: true });
      }
      changed = true;
      continue;
    }

    if (!oldEntry) {
      if (current.exists && current.digest === desired.digest) continue;
      if (current.exists) throw conflictError(desired);
      next = addFragment(desired, next);
      changed = true;
      continue;
    }

    if (desired) {
      if (!current.exists) {
        if (shouldPreserveMissing(options)) {
          if (skipDrift) {
            retainSkipped(resource, oldEntry);
            continue;
          }
          throw driftError(resource, null);
        }
        next = addFragment(desired, next);
        changed = true;
        continue;
      }
      const drifted = current.digest !== oldEntry.digest && current.digest !== desired.digest;
      if (drifted && !replaceDrift) {
        if (skipDrift) {
          retainSkipped(resource, oldEntry);
          continue;
        }
        throw driftError(resource, current.digest);
      }
      if (current.digest === desired.digest) {
        if (oldEntry.digest !== desired.digest) changed = true;
        continue;
      }
      next = addFragment(desired, removeFragment(desired, next, current, { force: replaceDrift }));
      changed = true;
      if (drifted && replaceDrift) replacedLocalEdits.push(localEditRecord(resource));
      continue;
    }

    if (!current.exists) {
      if (shouldPreserveMissing(options)) {
        if (skipDrift) {
          retainSkipped(resource, oldEntry);
          continue;
        }
        throw driftError(resource, null);
      }
      changed = true;
      continue;
    }
    const drifted = current.digest !== oldEntry.digest;
    if (drifted && !replaceDrift) {
      if (skipDrift) {
        retainSkipped(resource, oldEntry);
        continue;
      }
      throw driftError(resource, current.digest);
    }
    next = removeFragment(resource, next, current, { force: replaceDrift });
    changed = true;
    if (drifted && replaceDrift) replacedLocalEdits.push(localEditRecord(resource));
  }

  if (canonicalJson(next) === canonicalJson(original)) {
    return { entry: null, changed, skippedLocalEdits, replacedLocalEdits, retainedManaged, omittedManagedKeys };
  }
  const resource = desiredEntries[0] ?? oldEntries[0];
  return {
    entry: emptySharedJsonShell(resource, next)
      ? transactionDelete(root, resource, observed)
      : transactionWrite(root, resource, serializeSharedJson(next), observed),
    changed: true,
    skippedLocalEdits,
    replacedLocalEdits,
    retainedManaged,
    omittedManagedKeys
  };
}

export function planTextBlocks(root, relativePath, desiredEntries, oldEntries, fsOps = fs, options = {}) {
  const replaceDrift = shouldReplaceLocalEdit(options);
  const skipDrift = shouldSkipLocalEdit(options);
  const observed = inspectRegularProjectFile(root, relativePath, fsOps);
  const original = observed.exists ? observed.bytes.toString("utf8") : "";
  if (observed.exists && !Buffer.from(original, "utf8").equals(observed.bytes)) throw new Error(`${relativePath} must contain valid UTF-8 text.`);
  const document = inspectCodexTextDocument(original, relativePath);
  const desiredByKey = new Map(desiredEntries.map((entry) => [managedKey(entry), entry]));
  const oldByKey = new Map(oldEntries.map((entry) => [managedKey(entry), entry]));
  const skippedLocalEdits = [];
  const replacedLocalEdits = [];
  const retainedManaged = [];
  const omittedManagedKeys = [];
  const retainSkipped = (resource, oldEntry) => {
    skippedLocalEdits.push(localEditRecord(resource));
    retainedManaged.push(oldEntry);
    omittedManagedKeys.push(managedKey(resource));
  };
  let next = original;
  let changed = false;

  for (const key of [...new Set([...oldByKey.keys(), ...desiredByKey.keys()])].sort()) {
    const desired = desiredByKey.get(key) ?? null;
    const oldEntry = oldByKey.get(key) ?? null;
    const resource = desired ?? oldEntry;
    const definition = codexTextBlockDefinition(resource);
    const current = document.blocks.get(resource.selector);
    let digest = current ? sha256(current.content) : null;
    // Tool approvals Codex added inside Dove's server block are not a local edit.
    if (current && oldEntry && digest !== oldEntry.digest) {
      const own = codexMcpBlockWithoutApprovals(resource.selector, current.content);
      if (own && [oldEntry.digest, desired?.digest].includes(sha256(own))) digest = oldEntry.digest;
    }

    if (oldEntry && !current && shouldPreserveMissing(options)) {
      if (skipDrift) {
        retainSkipped(resource, oldEntry);
        continue;
      }
      throw driftError(resource, null);
    }
    // A key the user already sets outside Dove's markers stays theirs.
    if (desired && definition.tomlKey && (!oldEntry || !current) && codexKeyState(document, definition).exists) {
      omittedManagedKeys.push(key);
      if (oldEntry) changed = true;
      continue;
    }
    // A server outside owned markers remains user-owned, even when its value
    // already equals Dove's. Never duplicate it or turn equality into ownership.
    if (desired && definition.tomlTable && (!oldEntry || !current)) {
      const server = codexMcpServerState(document, desired, CODEX_MCP_SERVERS[definition.tomlTable]);
      if (server.exists) {
        if (!server.matches) throw conflictError(desired);
        omittedManagedKeys.push(key);
        if (oldEntry) changed = true;
        continue;
      }
    }
    if (!oldEntry) {
      if (current && digest !== desired.digest) throw conflictError(desired);
      if (!current) {
        next = replaceCodexTextBlock(next, desired, desired.content);
        changed = true;
      }
      continue;
    }
    if (desired) {
      if (!current) {
        next = replaceCodexTextBlock(next, desired, desired.content);
        changed = true;
        continue;
      }
      const drifted = digest !== oldEntry.digest && digest !== desired.digest;
      if (drifted && !replaceDrift) {
        if (skipDrift) {
          retainSkipped(resource, oldEntry);
          continue;
        }
        throw driftError(resource, digest);
      }
      if (digest === desired.digest) {
        if (oldEntry.digest !== desired.digest) changed = true;
        continue;
      }
      next = replaceCodexTextBlock(next, desired, desired.content);
      changed = true;
      if (drifted && replaceDrift) replacedLocalEdits.push(localEditRecord(resource));
      continue;
    }
    if (!current) {
      changed = true;
      continue;
    }
    const drifted = digest !== oldEntry.digest;
    if (drifted && !replaceDrift) {
      if (skipDrift) {
        retainSkipped(resource, oldEntry);
        continue;
      }
      throw driftError(resource, digest);
    }
    next = replaceCodexTextBlock(next, resource, null);
    changed = true;
    if (drifted && replaceDrift) replacedLocalEdits.push(localEditRecord(resource));
  }
  assertCodexTextChange(document, next, relativePath);
  return {
    entry: next === original ? null : transactionWrite(root, desiredEntries[0] ?? oldEntries[0], next, observed),
    changed,
    skippedLocalEdits,
    replacedLocalEdits,
    retainedManaged,
    omittedManagedKeys
  };
}

export function planResource(root, desired, oldEntry, fsOps = fs, options = {}) {
  const kind = desired?.kind ?? oldEntry.kind;
  if (kind === "exclusive-file") return planExclusive(root, desired, oldEntry, fsOps, options);
  throw new Error(`Unsupported project integration resource kind: ${kind}.`);
}

export function assertManagedOwnership(manifest) {
  const hosts = manifest?.hosts ?? [];
  const knownKeys = new Set(resourcesForHosts(hosts).filter((entry) => entry.kind === "exclusive-file").map(managedKey));
  if (hosts.includes("codex") || hosts.includes("pi")) {
    // Recognize retired public entries so the existing transaction can remove them.
    for (const name of ["communicate", "collaborate"]) {
      knownKeys.add(managedKey({ path: `.agents/skills/dove-${name}/SKILL.md`, kind: "exclusive-file", selector: null }));
    }
  }
  if (hosts.includes("claude")) {
    // Every fragment a host can own, whether or not this installation still wants it.
    for (const selector of [SESSION_START_SELECTOR, USER_PROMPT_SUBMIT_SELECTOR, STOP_SELECTOR, SUBAGENT_START_SELECTOR, STATUS_LINE_SELECTOR, WEB_FETCH_DENY_SELECTOR]) {
      knownKeys.add(managedKey({ path: DOVE_CLAUDE_SETTINGS_PATH, kind: "json-fragment", selector }));
    }
    for (const selector of [PAPER_SEARCH_MCP_SELECTOR, EXA_MCP_SELECTOR]) {
      knownKeys.add(managedKey({ path: PAPER_SEARCH_MCP_PATH, kind: "json-fragment", selector }));
    }
  }
  if (hosts.includes("codex")) {
    for (const [selector, block] of Object.entries(CODEX_TEXT_BLOCKS)) {
      knownKeys.add(managedKey({ path: block.path, kind: "text-block", selector }));
    }
    for (const selector of [SESSION_START_SELECTOR, USER_PROMPT_SUBMIT_SELECTOR, STOP_SELECTOR, SUBAGENT_START_SELECTOR]) {
      knownKeys.add(managedKey({ path: CODEX_HOOKS_PATH, kind: "json-fragment", selector }));
    }
  }
  for (const entry of manifest?.managed ?? []) {
    if (!knownKeys.has(managedKey(entry))) {
      throw new Error(`Dove project integration contains unknown ownership: ${entry.path}${entry.selector ? `#${entry.selector}` : ""}.`);
    }
  }
}

export function preparePlan({ root, hosts, packageName, packageVersion, now, fsOps = fs, manifest = null, replacementPolicy = "safe" }) {
  if (manifest && ["identity-mismatch", "invalid-version", "newer"].includes(classifyPackageCompatibility(manifest.package, { name: packageName, version: packageVersion }))) {
    throw new Error("Dove project integration package is incompatible with the running CLI.");
  }
  assertManagedOwnership(manifest);
  const oldByKey = new Map((manifest?.managed ?? []).map((entry) => [managedKey(entry), entry]));
  const skippedLocalEdits = [];
  const replacedLocalEdits = [];
  const retainedManagedByKey = new Map();
  const omittedManagedKeys = new Set();
  const desiredResources = resourcesForHosts(hosts).filter((entry) => {
    if (oldByKey.has(managedKey(entry))) return true;
    if (entry.selector === STATUS_LINE_SELECTOR) {
      const observed = inspectRegularProjectFile(root, entry.path, fsOps);
      return !observed.exists || !statusLineState(parseSharedJson(observed, entry.path)).exists;
    }
    if (entry.kind === "text-block" && CODEX_TEXT_BLOCKS[entry.selector]?.tomlKey) {
      const observed = inspectRegularProjectFile(root, entry.path, fsOps);
      return !observed.exists || !codexKeyState(inspectCodexTextDocument(observed.bytes.toString("utf8"), entry.path), CODEX_TEXT_BLOCKS[entry.selector]).exists;
    }
    if (entry.selector === WEB_FETCH_DENY_SELECTOR) {
      const observed = inspectRegularProjectFile(root, entry.path, fsOps);
      return !observed.exists || !inspectWebFetchDenyFragmentState(parseSharedJson(observed, entry.path)).exists;
    }
    if (entry.selector === EXA_MCP_SELECTOR) {
      const observed = inspectRegularProjectFile(root, entry.path, fsOps);
      const current = exaMcpFragmentState(parseSharedJson(observed, entry.path));
      if (current.exists && current.digest !== entry.digest) throw conflictError(entry);
      return !current.exists;
    }
    return true;
  });
  const desiredByKey = new Map(desiredResources.map((entry) => [managedKey(entry), entry]));
  const entries = [];
  let resourcesChanged = false;
  for (const kind of ["json-fragment", "text-block"]) {
    const sharedPaths = [...new Set([
      ...desiredResources.filter((entry) => entry.kind === kind).map((entry) => entry.path),
      ...(manifest?.managed ?? []).filter((entry) => entry.kind === kind).map((entry) => entry.path)
    ])].sort();
    for (const relativePath of sharedPaths) {
      const planned = (kind === "json-fragment" ? planJsonFragments : planTextBlocks)(
        root,
        relativePath,
        desiredResources.filter((entry) => entry.kind === kind && entry.path === relativePath),
        (manifest?.managed ?? []).filter((entry) => entry.kind === kind && entry.path === relativePath),
        fsOps,
        { replacementPolicy }
      );
      if (planned.entry) entries.push(planned.entry);
      if (planned.changed) resourcesChanged = true;
      for (const item of planned.skippedLocalEdits ?? []) skippedLocalEdits.push(item);
      for (const item of planned.replacedLocalEdits ?? []) replacedLocalEdits.push(item);
      for (const item of planned.retainedManaged ?? []) retainedManagedByKey.set(managedKey(item), item);
      for (const key of planned.omittedManagedKeys ?? []) omittedManagedKeys.add(key);
    }
  }
  const keys = [...new Set([...oldByKey.keys(), ...desiredByKey.keys()])]
    .filter((key) => (desiredByKey.get(key) ?? oldByKey.get(key)).kind === "exclusive-file")
    .sort();
  for (const key of keys) {
    const planned = planResource(root, desiredByKey.get(key) ?? null, oldByKey.get(key) ?? null, fsOps, { replacementPolicy });
    if (planned.entry) entries.push(planned.entry);
    if (planned.changed) resourcesChanged = true;
    for (const item of planned.skippedLocalEdits ?? []) skippedLocalEdits.push(item);
    for (const item of planned.replacedLocalEdits ?? []) replacedLocalEdits.push(item);
    for (const item of planned.retainedManaged ?? []) retainedManagedByKey.set(managedKey(item), item);
    for (const omittedKey of planned.omittedManagedKeys ?? []) omittedManagedKeys.add(omittedKey);
  }
  const managed = [
    ...desiredManaged(desiredResources).filter((entry) => !omittedManagedKeys.has(managedKey(entry))),
    ...[...retainedManagedByKey.values()]
  ].sort(compareManaged);
  const packageInfo = { name: packageName, version: packageVersion };
  const manifestChanged = manifest === null
    || resourcesChanged
    || !sameArray(manifest.hosts, hosts)
    || !samePackage(manifest.package, packageInfo)
    || !sameManaged(manifest.managed, managed);
  const nextManifest = manifestChanged
    ? createProjectInstallationManifest({
      package: packageInfo,
      hosts,
      managed,
      createdAt: manifest?.createdAt ?? now,
      updatedAt: now
    }, { hostIds: PROJECT_HOST_IDS })
    : manifest;
  if (manifestChanged) {
    const observed = inspectRegularProjectFile(root, INSTALLATION_MANIFEST_PATH, fsOps);
    entries.push(transactionWrite(root, { path: INSTALLATION_MANIFEST_PATH }, serializeProjectInstallationManifest(nextManifest, { hostIds: PROJECT_HOST_IDS }), observed));
  }
  return { entries, manifest: nextManifest, manifestChanged, skippedLocalEdits, replacedLocalEdits };
}
