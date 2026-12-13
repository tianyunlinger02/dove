import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";

import { CODEX_CONFIG_PATH, CODEX_STATUS_LINE_SELECTOR, CODEX_TEXT_BLOCKS } from "./codex-integration.mjs";

function plainTable(value) {
  return value !== null && typeof value === "object"
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function codexTextBlockDefinition(resource) {
  const definition = CODEX_TEXT_BLOCKS[resource.selector];
  if (!definition || definition.path !== resource.path) {
    throw new Error(`Unsupported Dove text block: ${resource.path}#${resource.selector}.`);
  }
  return definition;
}

function markerLines(text, marker) {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return [...text.matchAll(new RegExp(`^${escaped}\\r?$`, "gmu"))]
    .filter((match) => match.index === 0 || text[match.index - 1] === "\n");
}

export function findCodexTextBlock(text, resource) {
  const definition = codexTextBlockDefinition(resource);
  const begins = markerLines(text, definition.begin);
  const ends = markerLines(text, definition.end);
  if (begins.length === 0 && ends.length === 0) return null;
  if (begins.length !== 1 || ends.length !== 1 || begins[0].index >= ends[0].index) {
    throw new Error(`Ambiguous Dove text block markers at ${resource.path}#${resource.selector}.`);
  }
  // The separator LF and the END line's LF belong to Dove, not to adjacent user text.
  const start = begins[0].index > 0 ? begins[0].index - 1 : 0;
  const afterMarker = ends[0].index + ends[0][0].length;
  const end = afterMarker + (text[afterMarker] === "\n" ? 1 : 0);
  return { start, end, content: text.slice(start, end), definition };
}

function parseConfig(text, relativePath) {
  try {
    return parse(text, { integersAsBigInt: "asNeeded" });
  } catch (error) {
    throw new Error(`Invalid TOML at ${relativePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function withoutOwnedConfig(value, definitions, removeOwned = true) {
  const next = { ...value };
  if (removeOwned) for (const definition of definitions) if (definition.tomlKey && !definition.tomlParent) delete next[definition.tomlKey];
  const serverNames = definitions.map((definition) => definition.tomlTable).filter(Boolean);
  if (plainTable(next.mcp_servers)) {
    const servers = { ...next.mcp_servers };
    if (removeOwned) for (const name of serverNames) delete servers[name];
    if (Object.keys(servers).length > 0) next.mcp_servers = servers;
    else delete next.mcp_servers;
  }
  if (definitions.some((definition) => definition.tomlParent === "tui") && plainTable(next.tui)) {
    const tui = { ...next.tui };
    if (removeOwned) for (const definition of definitions) if (definition.tomlParent === "tui") delete tui[definition.tomlKey];
    if (Object.keys(tui).length > 0) next.tui = tui;
    else delete next.tui;
  }
  return next;
}

function removeBlocks(text, blocks) {
  let next = text;
  for (const block of [...blocks].sort((left, right) => right.start - left.start)) {
    next = next.slice(0, block.start) + next.slice(block.end);
  }
  return next;
}

export function inspectCodexTextDocument(text, relativePath) {
  const definitions = Object.entries(CODEX_TEXT_BLOCKS).filter(([, definition]) => definition.path === relativePath);
  if (definitions.length === 0) throw new Error(`Unsupported Dove shared text file: ${relativePath}.`);
  const blocks = new Map(definitions.map(([selector]) => [selector, findCodexTextBlock(text, { path: relativePath, selector })]));
  const present = [...blocks.values()].filter(Boolean).sort((left, right) => left.start - right.start);
  for (let index = 1; index < present.length; index += 1) {
    if (present[index].start < present[index - 1].end) throw new Error(`Overlapping Dove text blocks at ${relativePath}.`);
  }
  if (relativePath !== CODEX_CONFIG_PATH) return { text, blocks, value: null };

  const value = parseConfig(text, relativePath);
  if (value.mcp_servers !== undefined && !plainTable(value.mcp_servers)) throw new Error(`${relativePath} mcp_servers must be a TOML table.`);
  if (value.tui !== undefined && !plainTable(value.tui)) throw new Error(`${relativePath} tui must be a TOML table.`);
  for (const block of present) {
    const key = block.definition.tomlKey;
    if (key) {
      const parent = block.definition.tomlParent;
      const label = parent ? `${parent}.${key}` : key;
      const independent = parseConfig(block.content, `${relativePath} Dove ${label} block`);
      if (Object.keys(independent).length !== 1 || !Object.hasOwn(independent, key)) {
        throw new Error(`${relativePath} Dove ${label} block must contain only its own key.`);
      }
      const holder = parent ? value[parent] ?? {} : value;
      if (!Object.hasOwn(holder, key) || !isDeepStrictEqual(holder[key], independent[key])) {
        throw new Error(`${relativePath} Dove ${label} crosses its text block boundary.`);
      }
      continue;
    }
    const name = block.definition.tomlTable;
    const independent = parseConfig(block.content, `${relativePath} Dove MCP block ${name}`);
    if (Object.keys(independent).length !== 1 || !plainTable(independent.mcp_servers)
      || Object.keys(independent.mcp_servers).length !== 1 || !Object.hasOwn(independent.mcp_servers, name)
      || !plainTable(independent.mcp_servers[name])) {
      throw new Error(`${relativePath} Dove MCP block ${name} must contain only its own mcp_servers table.`);
    }
    if (!isDeepStrictEqual(value.mcp_servers?.[name], independent.mcp_servers[name])) {
      throw new Error(`${relativePath} Dove MCP table ${name} crosses its text block boundary; keep all server keys inside the markers.`);
    }
  }
  const owned = present.map((block) => block.definition);
  const outside = parseConfig(removeBlocks(text, present), `${relativePath} outside Dove blocks`);
  if (!isDeepStrictEqual(withoutOwnedConfig(value, owned), withoutOwnedConfig(outside, owned, false))) {
    throw new Error(`${relativePath} Dove text block boundaries change user TOML semantics.`);
  }
  return { text, blocks, value };
}

// How tools are approved is the user's choice on a server they declared
// themselves; the same server is the same command, arguments or URL.
const APPROVAL_KEYS = new Set(["default_tools_approval_mode", "tools"]);
const serverIdentity = (server) => Object.fromEntries(Object.entries(server).filter(([key]) => !APPROVAL_KEYS.has(key)));

export function codexMcpServerState(document, resource, expectedServer) {
  const definition = codexTextBlockDefinition(resource);
  if (!definition.tomlTable) return { exists: false, matches: false };
  const servers = document.value.mcp_servers ?? {};
  const exists = Object.hasOwn(servers, definition.tomlTable);
  const server = servers[definition.tomlTable];
  return { exists, matches: exists && plainTable(server) && isDeepStrictEqual(serverIdentity({ ...server }), serverIdentity(expectedServer)) };
}

export function codexStatusLineState(document) {
  return codexKeyState(document, CODEX_TEXT_BLOCKS[CODEX_STATUS_LINE_SELECTOR]);
}

/** Whether the config already sets the key a Dove block would own, anywhere. */
export function codexKeyState(document, definition) {
  const holder = definition.tomlParent ? document.value[definition.tomlParent] : document.value;
  return { exists: plainTable(holder) && Object.hasOwn(holder, definition.tomlKey) };
}

function insertCodexKey(text, resource, content) {
  const definition = codexTextBlockDefinition(resource);
  const parent = definition.tomlParent;
  const document = inspectCodexTextDocument(text, resource.path);
  const expected = document.value;
  const holder = parent ? (expected[parent] ??= Object.create(Object.getPrototypeOf(expected))) : expected;
  holder[definition.tomlKey] = parseConfig(content, `${resource.path} Dove ${definition.tomlKey}`)[definition.tomlKey];
  const matches = (candidate) => {
    try {
      return isDeepStrictEqual(parseConfig(candidate, resource.path), expected);
    } catch {
      return false;
    }
  };
  // Let TOML, not a second parser, decide which line boundaries are inside the table.
  // Avoid inserting inside another owned block even if its marker is a comment.
  // A table key goes at the first legal place; a top-level key at the last one,
  // just before the first table, so the user's own opening lines stay first.
  const positions = [...new Set([0, ...[...text.matchAll(/\n/gu)].map((match) => match.index + 1), text.length])];
  if (!parent) positions.reverse();
  const blocks = [...document.blocks.values()].filter(Boolean);
  for (const position of positions) {
    if (blocks.some((block) => position > block.start && position < block.end)) continue;
    const candidate = text.slice(0, position) + content + text.slice(position);
    if (matches(candidate)) return candidate;
  }
  if (parent) {
    const appended = `${text}\n[${parent}]\n${content}`;
    if (matches(appended)) return appended;
  }
  throw new Error(`Dove project integration cannot claim conflicting content at ${resource.path}#${resource.selector}; no legal TOML insertion for ${parent ? `${parent}.` : ""}${definition.tomlKey}.`);
}

export function replaceCodexTextBlock(text, resource, content) {
  const block = findCodexTextBlock(text, resource);
  if (!block) {
    if (content === null) return text;
    return codexTextBlockDefinition(resource).tomlKey ? insertCodexKey(text, resource, content) : text + content;
  }
  return text.slice(0, block.start) + (content ?? "") + text.slice(block.end);
}

export function assertCodexTextChange(original, candidate, relativePath) {
  const next = inspectCodexTextDocument(candidate, relativePath);
  if (relativePath === CODEX_CONFIG_PATH) {
    const owned = [...original.blocks.values(), ...next.blocks.values()].filter(Boolean).map((block) => block.definition);
    if (!isDeepStrictEqual(withoutOwnedConfig(original.value, owned), withoutOwnedConfig(next.value, owned))) {
      throw new Error(`${relativePath} Dove text block changes would alter user TOML semantics.`);
    }
  }
  return next;
}
