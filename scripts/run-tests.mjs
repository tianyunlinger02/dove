#!/usr/bin/env node

// Every tests/**/*.test.mjs, so a new test file is in the check without being listed anywhere.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = fs.readdirSync(path.join(ROOT, "tests"), { recursive: true })
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => path.join("tests", name))
  .sort();

const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...files], {
  cwd: ROOT,
  stdio: "inherit",
  // Keep the developer's real Dove settings (for example hostMigration) out of the tests.
  env: { ...process.env, XDG_CONFIG_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "dove-test-config-")) }
});

if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
