import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";

const scratch = process.env.TMPDIR ?? path.resolve(".claude-tmp/dove-settings-test");
fs.mkdirSync(scratch, { recursive: true });
const sandbox = fs.mkdtempSync(path.join(scratch, "dove-settings-"));
after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
for (const [key, directory] of [["HOME", "home"], ["XDG_CONFIG_HOME", "config"], ["TMPDIR", "tmp"]]) {
  process.env[key] = path.join(sandbox, directory);
  fs.mkdirSync(process.env[key], { recursive: true });
}
const { createDashboardActions } = await import("../src/cli/dashboard-actions.mjs");

const FIGURE = { baseURL: "https://images.example.test/v1", model: "fixture-image" };
const KEY = "synthetic-retired-text-key";
function fixture(settings) {
  const root = fs.mkdtempSync(path.join(sandbox, "case-"));
  const env = { HOME: path.join(root, "home"), XDG_CONFIG_HOME: path.join(root, "config"), TMPDIR: path.join(root, "tmp") };
  for (const directory of Object.values(env)) fs.mkdirSync(directory, { recursive: true });
  const directory = path.join(env.XDG_CONFIG_HOME, "dove");
  const file = path.join(directory, "settings.json");
  if (settings !== undefined) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  }
  return { directory, file, actions: createDashboardActions({ env }) };
}

test("dashboard settings expose only the independent image service without creating defaults", (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("reading settings must not request a model"));
  const f = fixture();
  const settings = f.actions.getSettings();
  assert.deepEqual(settings.figureSettings, { baseURL: "", model: "", apiKeySet: false, savedKeySet: false });
  assert.equal(Object.hasOwn(settings, "modelSettings"), false);
  assert.equal(Object.hasOwn(f.actions, "saveModelSettings"), false);
  assert.equal(fs.existsSync(f.file), false);
});

test("dashboard projections and settings saves return no stored secrets or retired text configuration", (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("saving settings must not request a model"));
  const retired = { baseURL: "https://text.example.test/v1", model: "retired-text", privateOption: KEY };
  const f = fixture({ hostMigration: true, unknown: { secret: "synthetic-private-top-level" }, figure: { ...FIGURE, apiKey: "synthetic-private-figure" }, model: retired });
  const retiredKeyFile = path.join(f.directory, "model-api-key");
  fs.writeFileSync(retiredKeyFile, KEY, { mode: 0o600 });
  const check = (value) => {
    const text = JSON.stringify(value);
    for (const secret of [KEY, "synthetic-private-top-level", "synthetic-private-figure", "retired-text", "synthetic-image-key"]) assert.ok(!text.includes(secret));
  };
  check(f.actions.getSettings());
  assert.deepEqual(f.actions.getSettings().hostSettings, { hostMigration: true });
  assert.equal(Object.hasOwn(f.actions.getSettings(), "modelSettings"), false);
  check(f.actions.saveFigureSettings({ settings: { ...FIGURE, apiKey: "synthetic-image-key" } }));
  check(f.actions.saveFigureSettings({ settings: { apiKey: "" } }));
  assert.deepEqual(f.actions.saveHostSettings({ settings: { hostMigration: false } }), { hostMigration: false });
  check(f.actions.saveHostSettings({}));
  const stored = JSON.parse(fs.readFileSync(f.file, "utf8"));
  assert.equal(stored.unknown.secret, "synthetic-private-top-level");
  assert.equal(stored.figure.apiKey, "synthetic-private-figure");
  assert.deepEqual(stored.model, retired);
  assert.equal(fs.readFileSync(retiredKeyFile, "utf8"), KEY);
});
