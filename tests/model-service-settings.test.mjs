import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { readHostSettings } from "../src/core/host-migration.mjs";
import { readFigureConfiguration, readFigureSettings, writeFigureSettings } from "../src/core/model-service-settings.mjs";

const ENDPOINT = "https://gateway.example.test/v1";
const MODEL = "synthetic-image-model";

function fixture(t, settings) {
  const scratch = process.env.TMPDIR ?? path.resolve(".claude-tmp/dove-model-service-test");
  fs.mkdirSync(scratch, { recursive: true });
  const base = fs.mkdtempSync(path.join(scratch, "figure-settings-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { HOME: path.join(base, "home"), XDG_CONFIG_HOME: path.join(base, "config"), TMPDIR: path.join(base, "tmp") };
  const directory = path.join(env.XDG_CONFIG_HOME, "dove");
  const file = path.join(directory, "settings.json");
  if (settings !== undefined) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  }
  const keyFile = path.join(directory, "figure-api-key");
  const putKey = (key, target = keyFile) => {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, key, { mode: 0o600 });
  };
  return { base, env, directory, file, keyFile, putKey, options: { env } };
}

test("figure reads are incomplete-safe, normalized, read-only and exactly projected", (t) => {
  const f = fixture(t);
  assert.deepEqual(readFigureConfiguration(f.options), { baseURL: "", model: "", keys: [], file: f.keyFile });
  assert.deepEqual(readFigureSettings(f.options), { baseURL: "", model: "", apiKeySet: false, savedKeySet: false });
  assert.equal(fs.existsSync(f.directory), false);
  fs.mkdirSync(f.directory, { recursive: true });
  fs.writeFileSync(f.file, JSON.stringify({ figure: { baseURL: ` ${ENDPOINT}/// `, model: ` ${MODEL} `, unknown: "private-extra", apiKey: "not-a-supported-key-source" }, unrelated: { keep: true } }));
  const before = fs.readFileSync(f.file, "utf8");
  assert.deepEqual(readFigureConfiguration(f.options), { baseURL: ENDPOINT, model: MODEL, keys: [], file: f.keyFile });
  assert.deepEqual(readFigureSettings(f.options), { baseURL: ENDPOINT, model: MODEL, apiKeySet: false, savedKeySet: false });
  assert.equal(fs.readFileSync(f.file, "utf8"), before);
});

test("figure keys preserve file, named env and same-origin host order with deduplication", (t) => {
  const f = fixture(t, { figure: { baseURL: ENDPOINT, apiKeyEnv: "FIXTURE_FIGURE_KEY" } });
  f.putKey(" file-key \n");
  const env = { ...f.env, FIXTURE_FIGURE_KEY: " named-key ", ANTHROPIC_BASE_URL: "https://gateway.example.test/host-api", ANTHROPIC_AUTH_TOKEN: " host-token ", ANTHROPIC_API_KEY: " host-key " };
  const options = { env };
  assert.deepEqual(readFigureConfiguration(options).keys, ["file-key", "named-key", "host-token", "host-key"]);
  assert.deepEqual(readFigureSettings(options), { baseURL: ENDPOINT, model: "", apiKeySet: true, savedKeySet: true });
  assert.deepEqual(readFigureConfiguration({ env: { ...env, ANTHROPIC_AUTH_TOKEN: "named-key", ANTHROPIC_API_KEY: "file-key" } }).keys, ["file-key", "named-key"]);
  for (const hostURL of ["https://different.example.test/v1", "http://gateway.example.test/v1", "https://gateway.example.test:444/v1", "invalid-host", ""]) {
    assert.deepEqual(readFigureConfiguration({ env: { ...env, ANTHROPIC_BASE_URL: hostURL } }).keys, ["file-key", "named-key"]);
  }
  f.putKey(" \n");
  assert.deepEqual(readFigureSettings(options), { baseURL: ENDPOINT, model: "", apiKeySet: true, savedKeySet: false });
});

test("figure writes merge the nested object, preserve unknowns and never serialize incoming keys", (t) => {
  const old = { baseURL: "https://old.example.test/v1", model: "old", apiKeyEnv: "FIXTURE_KEY", timeoutSeconds: 47, extension: { keep: true }, command: "extension", summary: { keep: true }, dream: "extension" };
  const f = fixture(t, { hostMigration: true, figure: old, unknown: { keep: true } });
  const expected = { ...old, baseURL: ENDPOINT, model: MODEL };
  const result = writeFigureSettings({ baseURL: ` ${ENDPOINT}/// `, model: ` ${MODEL} `, apiKey: " fresh-synthetic-key \n" }, f.options);
  assert.deepEqual(result, { baseURL: ENDPOINT, model: MODEL, apiKeySet: true, savedKeySet: true });
  assert.deepEqual(readHostSettings(f.options), { hostMigration: true, figure: expected, unknown: { keep: true } });
  assert.equal(fs.readFileSync(f.keyFile, "utf8"), "fresh-synthetic-key\n");
  assert.doesNotMatch(fs.readFileSync(f.file, "utf8"), /fresh-synthetic-key|clearApiKey|"apiKey"/u);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-key|apiKeyEnv|timeoutSeconds|extension/u);
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(f.keyFile).mode & 0o777, 0o600);
});

test("figure supports partial edits and omitted or blank keys retain the saved key", (t) => {
  const f = fixture(t);
  assert.deepEqual(writeFigureSettings({ baseURL: `${ENDPOINT}/` }, f.options), { baseURL: ENDPOINT, model: "", apiKeySet: false, savedKeySet: false });
  writeFigureSettings({ apiKey: "original-key" }, f.options);
  for (const value of [{ model: MODEL }, { apiKey: "" }, { apiKey: " \n\t " }, { clearApiKey: false }]) {
    assert.deepEqual(writeFigureSettings(value, f.options), { baseURL: ENDPOINT, model: MODEL, apiKeySet: true, savedKeySet: true });
    assert.equal(fs.readFileSync(f.keyFile, "utf8"), "original-key\n");
  }
  writeFigureSettings({ apiKey: "replacement-key" }, f.options);
  assert.equal(fs.readFileSync(f.keyFile, "utf8"), "replacement-key\n");
  assert.equal(fs.statSync(f.directory).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(f.directory).sort(), ["figure-api-key", "settings.json"]);
});

test("figure clear only removes its selected keyfile and still reports effective environment keys", (t) => {
  const f = fixture(t, {});
  const target = path.join(f.base, "private/custom-key");
  fs.writeFileSync(f.file, JSON.stringify({ figure: { apiKeyEnv: "FIXTURE_KEY", apiKeyFile: target }, keep: "unchanged" }));
  f.putKey("custom-key", target);
  f.putKey("default-key-must-stay");
  const before = fs.readFileSync(f.file, "utf8");
  const options = { env: { ...f.env, FIXTURE_KEY: "env-key" } };
  assert.deepEqual(readFigureConfiguration(options), { baseURL: "", model: "", keys: ["custom-key", "env-key"], file: target });
  assert.deepEqual(writeFigureSettings({ clearApiKey: true, apiKey: " " }, options), { baseURL: "", model: "", apiKeySet: true, savedKeySet: false });
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.readFileSync(f.keyFile, "utf8"), "default-key-must-stay");
  assert.equal(fs.readFileSync(f.file, "utf8"), before);
  assert.deepEqual(writeFigureSettings({ clearApiKey: true }, f.options), { baseURL: "", model: "", apiKeySet: false, savedKeySet: false });
  const empty = fixture(t);
  assert.deepEqual(writeFigureSettings({ clearApiKey: true }, empty.options), { baseURL: "", model: "", apiKeySet: false, savedKeySet: false });
  assert.equal(fs.existsSync(empty.directory), false);
});

test("figure clearing saved keys leaves same-origin host credentials effective", (t) => {
  const f = fixture(t, { figure: { baseURL: ENDPOINT, model: MODEL } });
  f.putKey("saved-key");
  const options = { env: { ...f.env, ANTHROPIC_BASE_URL: "https://gateway.example.test", ANTHROPIC_AUTH_TOKEN: "host-key" } };
  assert.deepEqual(writeFigureSettings({ clearApiKey: true }, options), { baseURL: ENDPOINT, model: MODEL, apiKeySet: true, savedKeySet: false });
});

test("figure rejects all invalid submitted fields before writing settings or keys", (t) => {
  const f = fixture(t, { figure: { baseURL: ENDPOINT, model: MODEL }, untouched: true });
  f.putKey("saved-key");
  const before = fs.readFileSync(f.file, "utf8");
  const invalid = [null, [], "invalid", { unknown: true }, { timeoutSeconds: 1 }, { apiKeyFile: "/not-allowed" }, { apiKeyEnv: "NOT_ALLOWED" }, { baseURL: "" }, { baseURL: " " }, { baseURL: 42 }, { baseURL: undefined }, { model: "" }, { model: "\n" }, { model: null }, { apiKey: null }, { apiKey: 42 }, { clearApiKey: "true" }, { apiKey: "incoming-secret", clearApiKey: true }];
  for (const baseURL of ["not-a-url", "https:gateway.example.test", "ftp://gateway.example.test/v1", "file:///private", "https://user:incoming-secret@gateway.example.test/v1", `${ENDPOINT}?key=incoming-secret`, `${ENDPOINT}#incoming-secret`, `${ENDPOINT}?`, `${ENDPOINT}#`, "https://gate\nway.example.test/v1"]) invalid.push({ baseURL, apiKey: "incoming-secret" });
  for (const value of invalid) {
    assert.throws(() => writeFigureSettings(value, f.options), (error) => {
      assert.equal(error.message.includes("incoming-secret"), false);
      return true;
    });
    assert.equal(fs.readFileSync(f.file, "utf8"), before);
    assert.equal(fs.readFileSync(f.keyFile, "utf8"), "saved-key");
    assert.deepEqual(fs.readdirSync(f.directory).sort(), ["figure-api-key", "settings.json"]);
  }
});

test("figure malformed, duplicate or invalid existing settings never get overwritten by any update", (t) => {
  const f = fixture(t, {});
  f.putKey("saved-key");
  for (const content of ["{", "null", "[]", '{"hostMigration":"on"}', '{"figure":{},"figure":{}}', '{"figure":42}', '{"figure":[]}']) {
    fs.writeFileSync(f.file, content);
    assert.throws(() => readFigureSettings(f.options));
    for (const value of [{ baseURL: ENDPOINT, model: MODEL, apiKey: "new-key" }, { apiKey: "new-key" }, { clearApiKey: true }]) {
      assert.throws(() => writeFigureSettings(value, f.options));
      assert.equal(fs.readFileSync(f.file, "utf8"), content);
      assert.equal(fs.readFileSync(f.keyFile, "utf8"), "saved-key");
    }
  }
});

test("retired text configuration and keys are not used, validated or cleaned up by figure settings", (t) => {
  const f = fixture(t, {});
  const defaultTextKey = path.join(f.directory, "model-api-key");
  const customTextKey = path.join(f.base, "private/text-key");
  f.putKey("retired-default-key", defaultTextKey);
  f.putKey("retired-custom-key", customTextKey);
  const env = { ...f.env, ANTHROPIC_BASE_URL: "also-invalid", ANTHROPIC_API_KEY: "must-not-leak" };
  Object.defineProperty(env, "FIXTURE_TEXT_KEY", { get() { assert.fail("retired text env must not be read"); } });
  const reads = [];
  const options = { env, fsOps: { ...fs, readFileSync(file, ...args) { reads.push(file); return fs.readFileSync(file, ...args); } } };
  for (const retired of [{ baseURL: ENDPOINT, apiKeyFile: customTextKey, apiKeyEnv: "FIXTURE_TEXT_KEY" }, 42, ["invalid-retired-model"]]) {
    fs.writeFileSync(f.file, JSON.stringify({ model: retired, figure: { baseURL: "not-a-url" } }));
    const before = fs.readFileSync(f.file, "utf8");
    assert.deepEqual(readFigureConfiguration(options), { baseURL: "not-a-url", model: "", keys: [], file: f.keyFile });
    assert.equal(fs.readFileSync(f.file, "utf8"), before);
    assert.deepEqual(writeFigureSettings({ baseURL: ENDPOINT, model: MODEL }, options), { baseURL: ENDPOINT, model: MODEL, apiKeySet: false, savedKeySet: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(f.file, "utf8")).model, retired);
    writeFigureSettings({ clearApiKey: true }, options);
  }
  assert.ok(reads.every((file) => file === f.file || file === f.keyFile));
  assert.equal(fs.readFileSync(defaultTextKey, "utf8"), "retired-default-key");
  assert.equal(fs.readFileSync(customTextKey, "utf8"), "retired-custom-key");
});

test("figure settings use injected fsOps for all I/O and atomic private key replacement", (t) => {
  const directory = "/isolated-fixture/config/dove";
  const settingsFile = `${directory}/settings.json`;
  const files = new Map([[settingsFile, JSON.stringify({ figure: { apiKeyEnv: "FIXTURE_KEY", timeoutSeconds: 9 } })]]);
  const operations = [];
  const missing = () => Object.assign(new Error("Synthetic missing file"), { code: "ENOENT" });
  const fsOps = {
    readFileSync(file) { if (!files.has(file)) throw missing(); return files.get(file); },
    mkdirSync(file, options) { operations.push(["mkdir", file, options]); },
    writeFileSync(file, content, options) { operations.push(["write", file, options]); files.set(file, content); },
    renameSync(from, to) { operations.push(["rename", from, to]); files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { operations.push(["unlink", file]); if (!files.delete(file)) throw missing(); }
  };
  for (const method of ["readFileSync", "writeFileSync", "mkdirSync", "renameSync", "unlinkSync"]) t.mock.method(fs, method, () => assert.fail(`Unexpected real filesystem ${method}`));
  const options = { fsOps, env: { HOME: "/isolated-fixture", XDG_CONFIG_HOME: "/isolated-fixture/config", TMPDIR: "/isolated-fixture/tmp", FIXTURE_KEY: "env-key" } };
  assert.deepEqual(writeFigureSettings({ baseURL: "http://127.0.0.1:9999/v1/", model: MODEL, apiKey: "figure-key" }, options), { baseURL: "http://127.0.0.1:9999/v1", model: MODEL, apiKeySet: true, savedKeySet: true });
  const target = `${directory}/figure-api-key`;
  const keyWrite = operations.find(([operation, file]) => operation === "write" && file.startsWith(`${target}.`));
  assert.deepEqual(keyWrite[2], { mode: 0o600, flag: "wx" });
  assert.ok(operations.some(([operation, from, to]) => operation === "rename" && from === keyWrite[1] && to === target));
  assert.ok(operations.filter(([operation]) => operation === "mkdir").every(([, , config]) => config.mode === 0o700));
  const before = files.get(settingsFile);
  operations.length = 0;
  const result = writeFigureSettings({ clearApiKey: true }, options);
  assert.equal(result.savedKeySet, false);
  assert.equal(result.apiKeySet, true);
  assert.equal(files.get(settingsFile), before);
  assert.deepEqual(operations, [["unlink", target]]);
});

test("unreadable figure keyfiles retain env sources but unreadable settings and failed deletes propagate", (t) => {
  const denied = Object.assign(new Error("Synthetic read denied"), { code: "EACCES" });
  const fsOps = { readFileSync(file) { if (file.endsWith("settings.json")) return '{"figure":{"apiKeyEnv":"FIXTURE_KEY"}}'; throw denied; }, unlinkSync() { throw denied; } };
  const options = { fsOps, env: { HOME: "/isolated-fixture", TMPDIR: "/isolated-fixture/tmp", FIXTURE_KEY: "env-key" } };
  assert.deepEqual(readFigureSettings(options), { baseURL: "", model: "", apiKeySet: true, savedKeySet: false });
  assert.throws(() => writeFigureSettings({ clearApiKey: true }, options), (error) => error === denied);
  fsOps.readFileSync = () => { throw denied; };
  assert.throws(() => readFigureSettings(options), (error) => error === denied);
  assert.throws(() => writeFigureSettings({ apiKey: "replacement" }, options), (error) => error === denied);
});
