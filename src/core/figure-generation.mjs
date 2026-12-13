import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readHostSettings } from "./host-migration.mjs";
import { readFigureConfiguration } from "./model-service-settings.mjs";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Gateway hiccups and rate limits usually clear within seconds.
const RETRY_DELAYS_MS = [2000, 6000];

function imageKind(bytes) {
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return { type: "image/png", extension: ".png" };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: "image/jpeg", extension: ".jpg" };
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { type: "image/webp", extension: ".webp" };
  return null;
}

function origin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function configuredFigure(options) {
  const { baseURL, model, keys, file } = readFigureConfiguration(options);
  if (!baseURL || !model) {
    throw new Error("No image model configured: set figure.baseURL (the image API root, for example the local model gateway's /v1) and figure.model in Dove's settings.json.");
  }
  if (!origin(baseURL)) throw new Error("figure.baseURL is not a URL.");
  if (!keys.length) throw new Error(`No key for the image API: write it to ${file}, or name an environment variable that holds it in figure.apiKeyEnv.`);
  return { baseURL, model, keys };
}

function freeOutputPath(file) {
  if (!fs.existsSync(file)) return file;
  const extension = path.extname(file);
  const stem = file.slice(0, file.length - extension.length);
  for (let index = 2; ; index += 1) {
    const candidate = `${stem}-${index}${extension}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
}

function outputPathFor(file, kind) {
  const extension = path.extname(file).toLowerCase();
  const matches = extension === kind.extension || (kind.extension === ".jpg" && extension === ".jpeg");
  return freeOutputPath(matches ? file : `${file.slice(0, file.length - path.extname(file).length)}${kind.extension}`);
}

function redact(text, keys) {
  let result = String(text);
  for (const key of keys) result = result.split(key).join("<key>");
  return result.replace(/\s+/gu, " ").trim().slice(0, 300);
}

function probeState(status) {
  if (status === 400 || status === 422) return "responded";
  if ([401, 403, 404, 405, 429].includes(status) || status >= 500) return "rejected";
  return "unknown";
}

async function probeFigureEndpoint(baseURL, endpoint, keys, options) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.figureApiTimeoutMs ?? 5000;
  const endpointPath = `/images/${endpoint}`;
  for (let index = 0; index < keys.length; index += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${baseURL}${endpointPath}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${keys[index]}`, "Content-Type": "application/json" },
        body: "{",
        redirect: "manual",
        signal: controller.signal
      });
      // Status alone is enough for this probe. Do not read arbitrary service
      // bodies: they may stream forever or echo credentials and private URLs.
      response.body?.cancel().catch(() => {});
      if ([401, 403].includes(response.status) && index + 1 < keys.length) continue;
      return { path: endpointPath, state: probeState(response.status), httpStatus: response.status };
    } catch {
      return {
        path: endpointPath,
        state: "unknown",
        error: controller.signal.aborted ? `timeout after ${timeoutMs} ms` : "Network request failed; no response status available."
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function diagnoseFigureApi(options = {}) {
  const base = { probeKind: "invalid-json-post", modelVerified: false, endpoints: {} };
  let setup;
  try {
    setup = configuredFigure(options);
  } catch {
    return { ...base, status: "missing-configuration", error: "Image API configuration is incomplete or unreadable; check figure.baseURL, figure.model and the configured key source in Dove's settings." };
  }
  const endpoints = {};
  for (const endpoint of ["generations", "edits"]) endpoints[endpoint] = await probeFigureEndpoint(setup.baseURL, endpoint, setup.keys, options);
  const status = Object.values(endpoints).every((entry) => entry.state === "responded") ? "expected-rejection" : "probe-failed";
  return { ...base, status, endpoints };
}

async function requestImage(url, body, json, keys, options) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let last = "no response";
  for (const key of keys) {
    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await fetchImpl(url, { method: "POST", headers: { Authorization: `Bearer ${key}`, ...(json ? { "Content-Type": "application/json" } : {}) }, body });
      } catch (error) {
        const cause = error?.cause ? ` (${[error.cause.code, error.cause.message].filter(Boolean).join(" ")})` : "";
        last = redact(`network error: ${error?.message ?? error}${cause}`, keys);
        if (attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw new Error(`Image API request failed (${last}).`);
      }
      if (response.ok) return response;
      const detail = redact(await response.text().catch(() => ""), keys);
      last = `HTTP ${response.status}${detail ? `: ${detail}` : ""}`;
      if (response.status === 401 || response.status === 403) break;
      if ((response.status === 429 || response.status >= 500) && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new Error(`Image API request failed (${last}).`);
    }
  }
  throw new Error(`Image API rejected the available keys (${last}); check Dove's figure-api-key file or figure.apiKeyEnv.`);
}

async function imageBytes(result, fetchImpl) {
  const item = result?.data?.[0];
  if (typeof item?.b64_json === "string" && item.b64_json) return Buffer.from(item.b64_json, "base64");
  if (typeof item?.url === "string" && item.url.startsWith("data:")) return Buffer.from(item.url.slice(item.url.indexOf(",") + 1), "base64");
  if (typeof item?.url === "string" && /^https?:\/\//u.test(item.url)) {
    const response = await fetchImpl(item.url);
    if (!response.ok) throw new Error(`Downloading the generated image failed (HTTP ${response.status}).`);
    return Buffer.from(await response.arrayBuffer());
  }
  throw new Error("Image API returned no image (expected data[0].b64_json or data[0].url).");
}

export async function generateFigure(projectRoot, options = {}) {
  const { baseURL, model, keys } = configuredFigure(options);
  const root = path.resolve(projectRoot);
  const prompt = String(options.prompt ?? (options.promptFile ? fs.readFileSync(path.resolve(root, options.promptFile), "utf8") : "")).trim();
  if (!prompt) throw new Error("Give the image prompt with --prompt <text> or --prompt-file <file>.");
  if (!options.output) throw new Error("--output <file> is required.");
  const inputs = [].concat(options.image ?? []).map((image) => {
    const file = path.resolve(root, image);
    const bytes = fs.readFileSync(file);
    const kind = imageKind(bytes);
    if (!kind) throw new Error(`Input image is not PNG, JPEG or WebP: ${file}`);
    return { name: path.basename(file), bytes, type: kind.type };
  });
  const extra = Object.fromEntries(["size", "quality", "background"].filter((name) => options[name] !== undefined).map((name) => [name, String(options[name])]));
  let body;
  if (inputs.length) {
    body = new FormData();
    body.append("model", model);
    body.append("prompt", prompt);
    for (const image of inputs) body.append("image[]", new Blob([image.bytes], { type: image.type }), image.name);
    for (const [name, value] of Object.entries(extra)) body.append(name, value);
  } else {
    body = JSON.stringify({ model, prompt, ...extra });
  }
  const response = await requestImage(`${baseURL}/images/${inputs.length ? "edits" : "generations"}`, body, !inputs.length, keys, options);
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Image API returned a response that is not JSON.");
  }
  const bytes = await imageBytes(result, options.fetch ?? globalThis.fetch);
  const kind = imageKind(bytes);
  if (!kind) throw new Error("Image API returned data that is not a PNG, JPEG or WebP image.");
  const output = outputPathFor(path.resolve(root, options.output), kind);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, bytes, { flag: "wx" });
  return { status: "generated", mode: inputs.length ? "edit" : "generate", model, outputPath: output, inputs: inputs.length };
}

export function findExecutable(name, env = process.env) {
  return onPath(name, env);
}

function onPath(name, env) {
  for (const directory of String(env.PATH ?? "").split(path.delimiter)) {
    if (!directory) continue;
    const candidate = path.join(directory, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Not in this directory.
    }
  }
  return null;
}

// What this machine has for composing and exporting PPT figures.
export function figureTools(options = {}) {
  const env = options.env ?? process.env;
  const config = readHostSettings(options).figure ?? {};
  const directory = config.pptTools ?? path.join(env.HOME || os.homedir(), ".local/share/dove/figure-tools");
  const existing = (file) => (fs.existsSync(file) ? file : null);
  const exportScript = existing(path.join(directory, "scripts/export-pdf"));
  const soffice = onPath("soffice", env) ?? onPath("libreoffice", env);
  const pdftoppm = onPath("pdftoppm", env);
  let pptPython = config.pptPython ?? existing(path.join(directory, "venv/bin/python"));
  if (pptPython === null) {
    const python3 = onPath("python3", env);
    if (python3 && spawnSync(python3, ["-c", "import pptx"], { stdio: "ignore", timeout: 10000 }).status === 0) pptPython = python3;
  }
  return {
    settings: path.join(env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config"), "dove/settings.json"),
    imageModel: config.baseURL && config.model ? { baseURL: config.baseURL, model: config.model } : null,
    pptPython,
    exportPdf: exportScript ? `${exportScript} INPUT.pptx OUTPUT.pdf` : soffice ? `${soffice} --headless --convert-to pdf --outdir DIR INPUT.pptx` : null,
    pdfToPng: pdftoppm ? `${pdftoppm} -png -r 300 -singlefile INPUT.pdf OUTPUT` : null,
    notes: existing(path.join(directory, "README.md"))
  };
}
