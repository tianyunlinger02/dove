import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { diagnoseFigureApi, figureTools, generateFigure } from "../src/core/figure-generation.mjs";
import { parseDoveCli } from "../src/cli/command-parser.mjs";
import { recommendedDoveAction, renderDoveDoctor } from "../src/cli/doctor-output.mjs";
import { writeHostSettings } from "../src/core/host-migration.mjs";
import { writeFigureSettings } from "../src/core/model-service-settings.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8n8AAAAASUVORK5CYII=", "base64");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const CONFIG = { baseURL: "https://images.example.test/v1/", model: "configured-image-model", apiKeyEnv: "DOVE_FIXTURE_IMAGE_KEY" };
const KEY = "synthetic-key-not-a-credential";
const PROMPT = "Draw the mechanism. Image 1 is the edit target; image 2 is a style reference. Preserve the scientific relationships.";
const CLI_ENTRIES = [
  ["source", fileURLToPath(new URL("../bin/dove.mjs", import.meta.url))],
  ["bundled", fileURLToPath(new URL("../bin/dove-package.mjs", import.meta.url))]
];

function fixture(t, config = CONFIG) {
  const scratch = process.env.TMPDIR ?? process.env.DOVE_TEMP_ROOT ?? path.resolve(".claude-tmp/dove-figure-test");
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "dove-figure-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  const home = path.join(base, "home");
  const env = { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), DOVE_FIXTURE_IMAGE_KEY: KEY, PATH: "" };
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(root, "prompt.txt"), PROMPT);
  fs.writeFileSync(path.join(root, "target.png"), PNG);
  fs.writeFileSync(path.join(root, "style.png"), PNG);
  if (config !== null) writeHostSettings({ figure: config }, { env });
  const requests = [];
  return {
    base, root, home, env, requests,
    options: {
      env, promptFile: "prompt.txt", output: "figures/result.png", sleep: async () => {},
      fetch: async (url, init) => {
        requests.push({ url, ...init });
        return Response.json({ data: [{ b64_json: PNG.toString("base64") }] });
      }
    }
  };
}

function cli(entry, args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (data) => { stdout += data; });
    child.stderr.setEncoding("utf8").on("data", (data) => { stderr += data; });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function fakeApi(t, reply = (request, response) => {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }));
}) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks) });
    reply(request, response);
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return { requests, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

test("generation sends the prompt and requested options to the configured model and writes the image", async (t) => {
  const f = fixture(t);
  const result = await generateFigure(f.root, { ...f.options, size: "1536x1024", quality: "high", background: "transparent" });
  assert.deepEqual(result, { status: "generated", mode: "generate", model: CONFIG.model, outputPath: path.join(f.root, "figures/result.png"), inputs: 0 });
  assert.deepEqual(fs.readFileSync(result.outputPath), PNG);
  assert.equal(f.requests.length, 1);
  const request = f.requests[0];
  assert.equal(request.url, "https://images.example.test/v1/images/generations");
  assert.equal(request.headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(JSON.parse(request.body), { model: CONFIG.model, prompt: PROMPT, size: "1536x1024", quality: "high", background: "transparent" });
  const inline = await generateFigure(f.root, { ...f.options, promptFile: undefined, prompt: "Inline prompt", output: "inline.png" });
  assert.equal(JSON.parse(f.requests[1].body).prompt, "Inline prompt");
  assert.equal(inline.outputPath, path.join(f.root, "inline.png"));
});

test("editing sends ordered images from anywhere on disk as multipart", async (t) => {
  const f = fixture(t);
  const elsewhere = path.join(f.base, "references");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "paper-figure.jpg"), JPEG);
  const result = await generateFigure(f.root, { ...f.options, image: ["target.png", path.join(elsewhere, "paper-figure.jpg")], output: path.join(f.base, "out/edited.png") });
  assert.equal(result.mode, "edit");
  assert.equal(result.outputPath, path.join(f.base, "out/edited.png"));
  const request = f.requests[0];
  assert.equal(request.url, "https://images.example.test/v1/images/edits");
  assert.ok(request.body instanceof FormData);
  assert.equal(Object.hasOwn(request.headers, "Content-Type"), false, "fetch owns the multipart boundary");
  assert.equal(request.body.get("model"), CONFIG.model);
  assert.equal(request.body.get("prompt"), PROMPT);
  assert.deepEqual(request.body.getAll("image[]").map((image) => [image.name, image.type]), [["target.png", "image/png"], ["paper-figure.jpg", "image/jpeg"]]);
});

test("image requests isolate JSON and multipart fields from text reasoning settings", async (t) => {
  const textSettings = { reasoning: { effort: "xhigh" }, reasoning_effort: "xhigh", reasoningEffort: "xhigh", effort: "xhigh", headless: { model: "text-model", effort: "xhigh" } };
  const f = fixture(t, { ...CONFIG, ...textSettings });
  writeHostSettings(textSettings, { env: f.env });
  const env = { ...f.env, ANTHROPIC_DEFAULT_OPUS_MODEL: "text-model", CLAUDE_CODE_EFFORT_LEVEL: "xhigh" };
  for (const image of [[], ["target.png"]]) {
    await generateFigure(f.root, { ...f.options, env, ...textSettings, image, size: "1024x1024", quality: "high", background: "transparent" });
  }
  assert.deepEqual(JSON.parse(f.requests[0].body), { model: CONFIG.model, prompt: PROMPT, size: "1024x1024", quality: "high", background: "transparent" });
  const form = f.requests[1].body;
  assert.deepEqual([...form.keys()], ["model", "prompt", "image[]", "size", "quality", "background"]);
  assert.equal(form.get("model"), CONFIG.model);
  assert.equal(form.get("prompt"), PROMPT);
});

test("the key comes from Dove's key file, the named variable, or the host gateway it already uses", async (t) => {
  const f = fixture(t, { baseURL: "http://127.0.0.1:8317/v1", model: CONFIG.model });
  await assert.rejects(generateFigure(f.root, f.options), /No key for the image API: write it to .*figure-api-key/u);
  assert.equal(f.requests.length, 0);
  const gatewayEnv = { ...f.env, ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_AUTH_TOKEN: "host-token" };
  await generateFigure(f.root, { ...f.options, env: gatewayEnv });
  assert.equal(f.requests[0].headers.Authorization, "Bearer host-token");
  fs.writeFileSync(path.join(f.env.XDG_CONFIG_HOME, "dove/figure-api-key"), "file-key\n");
  await generateFigure(f.root, { ...f.options, env: gatewayEnv });
  assert.equal(f.requests[1].headers.Authorization, "Bearer file-key");
  const otherGateway = { ...gatewayEnv, ANTHROPIC_BASE_URL: "https://elsewhere.example.test" };
  fs.rmSync(path.join(f.env.XDG_CONFIG_HOME, "dove/figure-api-key"));
  await assert.rejects(generateFigure(f.root, { ...f.options, env: otherGateway }), /No key for the image API/u, "a key for another gateway is never sent here");
});

test("figure settings feed image generation and diagnostics without using retired text credentials", async (t) => {
  const f = fixture(t, null);
  const directory = path.join(f.env.XDG_CONFIG_HOME, "dove");
  const retired = { baseURL: "https://text.example.test/v1", model: "text-model" };
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "settings.json"), JSON.stringify({ model: retired }));
  fs.writeFileSync(path.join(directory, "model-api-key"), "text-only-key\n");
  writeFigureSettings({ baseURL: ` ${CONFIG.baseURL}/ `, model: ` ${CONFIG.model} `, apiKey: "figure-only-key" }, { env: f.env });
  await generateFigure(f.root, f.options);
  const requests = [];
  const result = await diagnoseFigureApi({ ...f.options, fetch: async (url, init) => {
    requests.push({ url, ...init });
    return new Response(null, { status: 400 });
  } });
  assert.equal(result.status, "expected-rejection");
  for (const request of [...f.requests, ...requests]) {
    assert.ok(request.url.startsWith("https://images.example.test/v1/images/"));
    assert.equal(request.headers.Authorization, "Bearer figure-only-key");
  }
  assert.equal(JSON.parse(f.requests[0].body).model, CONFIG.model);
  const cleared = writeFigureSettings({ clearApiKey: true }, { env: f.env });
  assert.equal(cleared.apiKeySet, false);
  await assert.rejects(generateFigure(f.root, f.options), /No key for the image API/u);
  assert.equal((await diagnoseFigureApi({ ...f.options, fetch: () => assert.fail("no figure key") })).status, "missing-configuration");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "settings.json"), "utf8")).model, retired);
  assert.equal(fs.readFileSync(path.join(directory, "model-api-key"), "utf8"), "text-only-key\n");
});

test("image generation and diagnostics read configuration and selected keyfile through injected fsOps", async (t) => {
  const f = fixture(t, null);
  const settingsFile = path.join(f.env.XDG_CONFIG_HOME, "dove/settings.json");
  const keyFile = path.join(f.base, "virtual/selected-figure-key");
  const reads = [];
  const fsOps = { readFileSync(file) {
    reads.push(file);
    if (file === settingsFile) return JSON.stringify({ figure: { baseURL: CONFIG.baseURL, model: CONFIG.model, apiKeyFile: keyFile } });
    assert.equal(file, keyFile);
    return "injected-figure-key\n";
  } };
  const options = { ...f.options, fsOps };
  await generateFigure(f.root, options);
  const headers = [];
  const result = await diagnoseFigureApi({ ...options, fetch: async (url, init) => {
    headers.push(init.headers.Authorization);
    return new Response(null, { status: 400 });
  } });
  assert.equal(result.status, "expected-rejection");
  assert.equal(f.requests[0].headers.Authorization, "Bearer injected-figure-key");
  assert.deepEqual(headers, ["Bearer injected-figure-key", "Bearer injected-figure-key"]);
  assert.deepEqual(reads, [settingsFile, keyFile, settingsFile, keyFile]);
  assert.equal(fs.existsSync(settingsFile), false);
  assert.equal(fs.existsSync(keyFile), false);
});

test("a rejected key falls through to the next one, and transient failures retry", async (t) => {
  const f = fixture(t, { baseURL: "http://127.0.0.1:8317/v1", model: CONFIG.model, apiKeyEnv: "DOVE_FIXTURE_IMAGE_KEY" });
  const env = { ...f.env, ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_API_KEY: "host-api-key" };
  const replies = [new Response(`invalid key ${KEY}`, { status: 401 }), new Response("upstream busy", { status: 503 }), new Response("slow down", { status: 429 })];
  const seen = [];
  const result = await generateFigure(f.root, {
    ...f.options, env,
    fetch: async (url, init) => {
      seen.push(init.headers.Authorization);
      return replies.shift() ?? Response.json({ data: [{ b64_json: PNG.toString("base64") }] });
    }
  });
  assert.equal(result.status, "generated");
  assert.deepEqual(seen, [`Bearer ${KEY}`, "Bearer host-api-key", "Bearer host-api-key", "Bearer host-api-key"]);
  await assert.rejects(generateFigure(f.root, {
    ...f.options, env, output: "never.png",
    fetch: async () => new Response(`model not found for ${KEY}`, { status: 404 })
  }), (error) => {
    assert.match(error.message, /HTTP 404: model not found for <key>/u);
    return true;
  });
  assert.equal(fs.existsSync(path.join(f.root, "never.png")), false);
});

test("URL and JPEG results are saved under a free name with the matching extension", async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, "figures"));
  fs.writeFileSync(path.join(f.root, "figures/result.jpg"), "earlier iteration");
  const result = await generateFigure(f.root, {
    ...f.options,
    fetch: async (url) => (url === "https://cdn.example.test/out.jpg" ? new Response(JPEG) : Response.json({ data: [{ url: "https://cdn.example.test/out.jpg" }] }))
  });
  assert.equal(result.outputPath, path.join(f.root, "figures/result-2.jpg"));
  assert.deepEqual(fs.readFileSync(result.outputPath), JPEG);
  assert.equal(fs.readFileSync(path.join(f.root, "figures/result.jpg"), "utf8"), "earlier iteration");
});

test("missing configuration, prompt or output is reported before any request", async (t) => {
  for (const [config, options, pattern] of [
    [null, {}, /No image model configured/u],
    [{ ...CONFIG, model: "" }, {}, /No image model configured/u],
    [{ ...CONFIG, baseURL: "not a URL" }, {}, /not a URL/u],
    [CONFIG, { promptFile: undefined }, /--prompt <text> or --prompt-file/u],
    [CONFIG, { output: undefined }, /--output/u],
    [CONFIG, { image: ["prompt.txt"] }, /not PNG, JPEG or WebP/u]
  ]) {
    const f = fixture(t, config);
    await assert.rejects(generateFigure(f.root, { ...f.options, ...options }), pattern);
    assert.equal(f.requests.length, 0);
  }
});

test("figure tools reports this machine's PPT authoring and export commands", (t) => {
  const f = fixture(t);
  const tools = path.join(f.home, ".local/share/dove/figure-tools");
  fs.mkdirSync(path.join(tools, "venv/bin"), { recursive: true });
  fs.mkdirSync(path.join(tools, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(tools, "venv/bin/python"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(tools, "scripts/export-pdf"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(tools, "README.md"), "notes");
  const bin = path.join(f.base, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "pdftoppm"), "#!/bin/sh\n", { mode: 0o755 });
  const probes = path.join(f.base, "system-python.log");
  fs.writeFileSync(path.join(bin, "python3"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(probes)}\n`, { mode: 0o755 });
  const found = figureTools({ env: { ...f.env, PATH: bin } });
  assert.deepEqual(found.imageModel, { baseURL: CONFIG.baseURL, model: CONFIG.model });
  assert.equal(found.pptPython, path.join(tools, "venv/bin/python"));
  assert.equal(found.exportPdf, `${path.join(tools, "scripts/export-pdf")} INPUT.pptx OUTPUT.pdf`);
  assert.equal(found.pdfToPng, `${path.join(bin, "pdftoppm")} -png -r 300 -singlefile INPUT.pdf OUTPUT`);
  assert.equal(found.notes, path.join(tools, "README.md"));
  const none = figureTools({ env: { ...f.env, HOME: f.base } });
  assert.deepEqual([none.pptPython, none.exportPdf, none.pdfToPng], [null, null, null]);
  const configuredPython = path.join(bin, "configured-python");
  fs.writeFileSync(configuredPython, "#!/bin/sh\n", { mode: 0o755 });
  writeHostSettings({ figure: { ...CONFIG, pptPython: configuredPython } }, { env: f.env });
  assert.equal(figureTools({ env: { ...f.env, PATH: bin } }).pptPython, configuredPython);
  assert.equal(fs.existsSync(probes), false, "configured and dedicated Python never import system pptx");
});

test("figure API diagnostics only send invalid JSON and do not generate or write state", async (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base, { recursive: true });
  const requests = [];
  const result = await diagnoseFigureApi({ ...f.options, fetch: async (url, init) => {
    requests.push({ url, ...init });
    return new Response("private body must not be read", { status: url.endsWith("generations") ? 400 : 422 });
  } });
  assert.equal(result.status, "expected-rejection");
  assert.equal(result.probeKind, "invalid-json-post");
  assert.equal(result.modelVerified, false);
  assert.deepEqual(result.endpoints, {
    generations: { path: "/images/generations", state: "responded", httpStatus: 400 },
    edits: { path: "/images/edits", state: "responded", httpStatus: 422 }
  });
  assert.deepEqual(requests.map(({ url }) => url), ["https://images.example.test/v1/images/generations", "https://images.example.test/v1/images/edits"]);
  for (const request of requests) {
    assert.equal(request.method, "POST");
    assert.equal(request.body, "{");
    assert.throws(() => JSON.parse(request.body));
    assert.equal(request.redirect, "manual");
    assert.ok(request.signal instanceof AbortSignal);
    assert.deepEqual(request.headers, { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" });
  }
  assert.deepEqual(fs.readdirSync(f.base, { recursive: true }), before);
});

for (const [status, state] of [[200, "unknown"], [204, "unknown"], [302, "unknown"], [400, "responded"], [422, "responded"], [401, "rejected"], [403, "rejected"], [404, "rejected"], [405, "rejected"], [429, "rejected"], [500, "rejected"], [503, "rejected"], [418, "unknown"]]) {
  test(`figure API diagnostic classifies HTTP ${status} without transient retries or response disclosure`, async (t) => {
    const f = fixture(t);
    let count = 0;
    const result = await diagnoseFigureApi({ ...f.options, sleep: () => assert.fail("probe must not retry"), fetch: async () => {
      count += 1;
      return new Response(status === 204 ? null : `${KEY} https://user:password@example.test/v1?token=private`, { status });
    } });
    assert.equal(count, 2);
    for (const endpoint of Object.values(result.endpoints)) {
      assert.equal(endpoint.state, state);
      assert.equal(endpoint.httpStatus, status);
    }
    assert.equal(result.status, state === "responded" ? "expected-rejection" : "probe-failed");
    assert.doesNotMatch(JSON.stringify(result), /synthetic-key|password|token=private/u);
    assert.equal(result.modelVerified, false);
  });
}

test("diagnostics rotate existing keys only on authentication rejection and never cache failure", async (t) => {
  const f = fixture(t, { ...CONFIG, baseURL: "http://127.0.0.1:8317/v1" });
  const env = { ...f.env, ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_API_KEY: "other-synthetic-key" };
  const seen = [];
  const options = { ...f.options, env, fetch: async (url, init) => {
    seen.push(init.headers.Authorization);
    return new Response(null, { status: init.headers.Authorization === `Bearer ${KEY}` ? 403 : 400 });
  } };
  assert.equal((await diagnoseFigureApi(options)).status, "expected-rejection");
  assert.deepEqual(seen, [`Bearer ${KEY}`, "Bearer other-synthetic-key", `Bearer ${KEY}`, "Bearer other-synthetic-key"]);
  const failed = await diagnoseFigureApi({ ...options, fetch: async () => new Response(null, { status: 404 }) });
  assert.equal(failed.status, "probe-failed");
  assert.equal((await diagnoseFigureApi(options)).status, "expected-rejection", "a fixed service can be explicitly probed again");
});

test("diagnostics report missing, invalid and unreadable configuration without requesting or exposing it", async (t) => {
  for (const config of [null, { ...CONFIG, model: " " }, { ...CONFIG, baseURL: "private-invalid-url" }, { baseURL: CONFIG.baseURL, model: CONFIG.model }]) {
    const f = fixture(t, config);
    const result = await diagnoseFigureApi({ env: f.env, fetch: () => assert.fail("unconfigured probe must not send requests") });
    assert.equal(result.status, "missing-configuration");
    assert.deepEqual(result.endpoints, {});
    assert.doesNotMatch(JSON.stringify(result), /private-invalid-url/u);
  }
  const f = fixture(t);
  fs.writeFileSync(path.join(f.env.XDG_CONFIG_HOME, "dove/settings.json"), `{"private": "${KEY}`);
  const result = await diagnoseFigureApi({ env: f.env, fetch: () => assert.fail("unreadable configuration") });
  assert.equal(result.status, "missing-configuration");
  assert.equal(JSON.stringify(result).includes(KEY), false);
});

test("diagnostics bound slow headers, cancel slow bodies and never follow redirects", { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const api = await fakeApi(t, (request, response) => {
    if (request.url.endsWith("generations")) return;
    response.writeHead(400);
    response.flushHeaders();
    response.write("unfinished service body");
  });
  writeHostSettings({ figure: { ...CONFIG, baseURL: api.baseURL } }, { env: f.env });
  const result = await diagnoseFigureApi({ env: f.env, figureApiTimeoutMs: 100 });
  assert.match(result.endpoints.generations.error, /timeout after 100 ms/u);
  assert.equal(result.endpoints.edits.httpStatus, 400);
  assert.equal(result.status, "probe-failed");
  const redirect = await fakeApi(t, (request, response) => {
    response.writeHead(307, { Location: `${api.baseURL}/must-not-follow` });
    response.end();
  });
  writeHostSettings({ figure: { ...CONFIG, baseURL: redirect.baseURL } }, { env: f.env });
  const redirected = await diagnoseFigureApi({ env: f.env });
  assert.equal(redirected.endpoints.generations.httpStatus, 307);
  assert.equal(redirected.endpoints.edits.state, "unknown");
  assert.equal(api.requests.length, 2);
});

test("network exceptions never disclose echoed keys or configured credentials and URLs", async (t) => {
  const f = fixture(t, { ...CONFIG, baseURL: "https://user:private-password@images.example.test/v1" });
  let count = 0;
  const result = await diagnoseFigureApi({ ...f.options, fetch: async () => {
    count += 1;
    throw new Error(`${KEY} https://user:private-password@images.example.test/v1?api_key=private-query`);
  } });
  assert.equal(count, 2);
  assert.equal(result.endpoints.generations.state, "unknown");
  assert.doesNotMatch(JSON.stringify(result), /synthetic-key|private-password|private-query|images.example/u);
});

test("doctor parser and output distinguish the optional probe from offline static checks", () => {
  assert.deepEqual(parseDoveCli(["doctor", "--project", "/fixture", "--figure-api", "--json"]).options, { project: "/fixture", figureApi: true, json: true });
  assert.throws(() => parseDoveCli(["doctor", "--figure-api=true"]));
  const result = { staticChecksPassed: true, actions: [], target: "/fixture" };
  const offline = renderDoveDoctor(result, { env: {}, stream: { isTTY: false } });
  assert.equal(offline.includes("invalid-json-post"), false);
  const figureApi = { status: "probe-failed", probeKind: "invalid-json-post", modelVerified: false, endpoints: { generations: { path: "/images/generations", httpStatus: 404, state: "rejected" }, edits: { path: "/images/edits", state: "unknown", error: "timeout after 5000 ms" } } };
  const output = renderDoveDoctor({ ...result, figureApi }, { env: {}, stream: { isTTY: false } });
  assert.match(output, /HTTP 404/u);
  assert.match(output, /timeout after 5000 ms/u);
  assert.equal(output.includes("无需处理"), false);
  assert.equal(recommendedDoveAction({ ...result, figureApi }).kind, "inspect-figure-api");
  assert.equal(recommendedDoveAction({ ...result, actions: [{ kind: "update", command: "dove update" }], figureApi }).kind, "update");
  const missing = renderDoveDoctor({ ...result, figureApi: { status: "missing-configuration", endpoints: {}, modelVerified: false, error: "Check configuration." } }, { env: {}, stream: { isTTY: false } });
  assert.match(missing, /未发送诊断请求/u);
  assert.equal(missing.includes("已尝试"), false);
});

for (const [kind, CLI] of CLI_ENTRIES) test(`${kind} CLI doctor keeps default checks and tools offline and exposes a limited explicit probe`, { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  let status = 400;
  const api = await fakeApi(t, (request, response) => { response.writeHead(status); response.end(KEY); });
  writeHostSettings({ figure: { ...CONFIG, baseURL: api.baseURL } }, { env: f.env });
  const initialized = await cli(CLI, ["init", "--project", f.root, "--json"], f.env, f.base);
  assert.equal(initialized.code, 0, initialized.stderr);
  const snapshot = () => fs.readdirSync(f.root, { recursive: true }).filter((file) => fs.statSync(path.join(f.root, file)).isFile()).map((file) => [file, fs.readFileSync(path.join(f.root, file)).toString("base64")]);
  const before = snapshot();
  const offline = await cli(CLI, ["doctor", "--project", f.root, "--json"], f.env, f.base);
  assert.equal(offline.code, 0, offline.stderr);
  assert.equal(JSON.parse(offline.stdout).staticChecksPassed, true);
  assert.equal(Object.hasOwn(JSON.parse(offline.stdout), "figureApi"), false);
  const tools = await cli(CLI, ["figure", "--tools", "--json"], f.env, f.base);
  assert.equal(tools.code, 0, tools.stderr);
  assert.equal(api.requests.length, 0);
  const args = ["doctor", "--project", f.root, "--figure-api"];
  const good = await cli(CLI, [...args, "--json"], f.env, f.base);
  assert.equal(good.code, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).figureApi.status, "expected-rejection");
  status = 404;
  const bad = await cli(CLI, [...args, "--format", "json"], f.env, f.base);
  assert.equal(bad.code, 1, bad.stderr);
  assert.equal(JSON.parse(bad.stdout).staticChecksPassed, true, "probe failure must not redefine static checks");
  assert.equal(JSON.parse(bad.stdout).figureApi.status, "probe-failed");
  const text = await cli(CLI, args, f.env, f.base);
  assert.equal(text.code, 1);
  assert.match(text.stdout, /HTTP 404/u);
  assert.equal(text.stdout.includes("无需处理"), false);
  assert.equal((good.stdout + good.stderr + bad.stdout + bad.stderr + text.stdout + text.stderr).includes(KEY), false);
  status = 422;
  const staticBad = await cli(CLI, ["doctor", "--project", f.base, "--figure-api", "--json"], f.env, f.base);
  assert.equal(staticBad.code, 1);
  assert.equal(JSON.parse(staticBad.stdout).staticChecksPassed, false);
  assert.equal(JSON.parse(staticBad.stdout).figureApi.status, "expected-rejection");
  assert.equal(api.requests.length, 8);
  assert.ok(api.requests.every(({ method, body }) => method === "POST" && body.toString() === "{"));
  assert.deepEqual(snapshot(), before, "doctor writes no images or project state");
});

for (const [kind, CLI] of CLI_ENTRIES) test(`${kind} CLI generates and edits against an isolated local fake Images API`, { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  const api = await fakeApi(t);
  writeHostSettings({ figure: { ...CONFIG, baseURL: api.baseURL } }, { env: f.env });
  const args = ["figure", "--project", f.root, "--prompt-file", "prompt.txt"];
  const generated = await cli(CLI, [...args, "--output", "generated.png", "--json"], f.env, f.base);
  assert.equal(generated.code, 0, generated.stderr);
  assert.deepEqual(JSON.parse(generated.stdout), { status: "generated", mode: "generate", model: CONFIG.model, outputPath: path.join(f.root, "generated.png"), inputs: 0 });
  const edited = await cli(CLI, [...args, "--image", "generated.png", "--image", "style.png", "--output", "generated.png", "--size", "1536x1024", "--quality", "high", "--format", "json"], f.env, f.base);
  assert.equal(edited.code, 0, edited.stderr);
  assert.equal(JSON.parse(edited.stdout).outputPath, path.join(f.root, "generated-2.png"), "an existing output is never overwritten");
  assert.equal(api.requests.length, 2);
  const edit = api.requests[1];
  assert.equal(edit.url, "/v1/images/edits");
  assert.equal(edit.headers.authorization, `Bearer ${KEY}`);
  const form = await new Response(edit.body, { headers: { "Content-Type": edit.headers["content-type"] } }).formData();
  assert.equal(form.get("quality"), "high");
  assert.deepEqual(form.getAll("image[]").map((image) => image.name), ["generated.png", "style.png"]);
  const inline = await cli(CLI, ["figure", "--project", f.root, "--prompt", "Inline", "--output", "inline.png", "--json"], f.env, f.base);
  assert.equal(inline.code, 0, inline.stderr);
  const tools = await cli(CLI, ["figure", "--tools", "--json"], f.env, f.base);
  assert.equal(tools.code, 0, tools.stderr);
  assert.equal(JSON.parse(tools.stdout).imageModel.model, CONFIG.model);
  const missing = await cli(CLI, ["figure", "--project", f.root, "--output", "x.png", "--json"], f.env, f.base);
  assert.equal(missing.code, 1);
  assert.match(JSON.parse(missing.stderr).message, /--prompt/u);
  assert.equal((generated.stdout + generated.stderr + edited.stdout + edited.stderr).includes(KEY), false);
});
