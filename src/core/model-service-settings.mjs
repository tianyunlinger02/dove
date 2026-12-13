import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readHostSettings, writeHostSettings } from "./host-migration.mjs";

const INPUT_FIELDS = new Set(["baseURL", "model", "apiKey", "clearApiKey"]);

function figureSettings(settings) {
  const config = settings.figure ?? {};
  if (typeof config !== "object" || Array.isArray(config)) throw new Error("Dove figure settings must be an object.");
  return config;
}

function configDirectory(env) {
  return path.join(env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config"), "dove");
}

function origin(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

function configuration(options) {
  const env = options.env ?? process.env;
  const fsOps = options.fsOps ?? fs;
  const config = figureSettings(readHostSettings(options));
  const baseURL = String(config.baseURL ?? "").trim().replace(/\/+$/u, "");
  const model = String(config.model ?? "").trim();
  const file = config.apiKeyFile ?? path.join(configDirectory(env), "figure-api-key");
  const keys = [];
  let savedKeySet = false;
  try {
    const key = fsOps.readFileSync(file, "utf8").trim();
    if (key) {
      keys.push(key);
      savedKeySet = true;
    }
  } catch {
    // An absent or unreadable key file does not disable the environment sources.
  }
  if (config.apiKeyEnv && env[config.apiKeyEnv]?.trim()) keys.push(env[config.apiKeyEnv].trim());
  const hostOrigin = origin(env.ANTHROPIC_BASE_URL);
  if (hostOrigin && hostOrigin === origin(baseURL)) {
    for (const name of ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"]) {
      if (env[name]?.trim()) keys.push(env[name].trim());
    }
  }
  return { baseURL, model, keys: [...new Set(keys)], file, savedKeySet };
}

function publicSettings({ baseURL, model, keys, savedKeySet }) {
  return { baseURL, model, apiKeySet: keys.length > 0, savedKeySet };
}

// Internal consumers receive credentials, but never the rest of settings.json.
export function readFigureConfiguration(options = {}) {
  const { baseURL, model, keys, file } = configuration(options);
  return { baseURL, model, keys, file };
}

export function readFigureSettings(options = {}) {
  return publicSettings(configuration(options));
}

function submittedSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((field) => !INPUT_FIELDS.has(field))) {
    throw new Error("Figure settings accept only baseURL, model, apiKey and clearApiKey.");
  }
  const patch = {};
  for (const field of ["baseURL", "model"]) {
    if (!Object.hasOwn(value, field)) continue;
    if (typeof value[field] !== "string" || !value[field].trim()) throw new Error(`${field} must be a non-empty string.`);
    patch[field] = value[field].trim();
  }
  if (Object.hasOwn(patch, "baseURL")) {
    patch.baseURL = patch.baseURL.replace(/\/+$/u, "");
    let url;
    try {
      url = new URL(patch.baseURL);
    } catch {
      // Use a fixed error below; submitted values may contain credentials.
    }
    if (!/^https?:\/\//iu.test(patch.baseURL) || /\s/u.test(patch.baseURL)
      || !url || !["http:", "https:"].includes(url.protocol) || !url.hostname
      || url.username || url.password || url.search || url.hash
      || patch.baseURL.includes("?") || patch.baseURL.includes("#")) {
      throw new Error("baseURL must be an HTTP(S) API root without credentials, query or fragment.");
    }
  }
  if (Object.hasOwn(value, "apiKey") && typeof value.apiKey !== "string") throw new Error("apiKey must be a string.");
  if (Object.hasOwn(value, "clearApiKey") && typeof value.clearApiKey !== "boolean") throw new Error("clearApiKey must be a boolean.");
  const apiKey = Object.hasOwn(value, "apiKey") ? value.apiKey.trim() : "";
  const clearApiKey = Object.hasOwn(value, "clearApiKey") && value.clearApiKey === true;
  if (apiKey && clearApiKey) throw new Error("Cannot replace and clear an API key in the same update.");
  return { patch, apiKey, clearApiKey };
}

function replaceKey(file, apiKey, fsOps) {
  fsOps.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let created = false;
  try {
    fsOps.writeFileSync(temporary, `${apiKey}\n`, { mode: 0o600, flag: "wx" });
    created = true;
    fsOps.renameSync(temporary, file);
    created = false;
  } finally {
    if (created) {
      try {
        fsOps.unlinkSync(temporary);
      } catch {
        // Preserve the original write error.
      }
    }
  }
}

export function writeFigureSettings(value, options = {}) {
  const { patch, apiKey, clearApiKey } = submittedSettings(value);
  // Parse the existing file before any write, including key-only updates.
  const config = figureSettings(readHostSettings(options));
  const env = options.env ?? process.env;
  const fsOps = options.fsOps ?? fs;
  const file = config.apiKeyFile ?? path.join(configDirectory(env), "figure-api-key");
  if (typeof file !== "string" || !file.trim()) throw new Error("apiKeyFile must be a non-empty path.");
  // Clearing a key alone must not rewrite or require endpoint/model settings.
  if (!clearApiKey || Object.keys(patch).length) {
    writeHostSettings({ figure: { ...config, ...patch } }, options);
  }
  if (apiKey) replaceKey(file, apiKey, fsOps);
  if (clearApiKey) {
    try {
      fsOps.unlinkSync(file);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return readFigureSettings(options);
}
