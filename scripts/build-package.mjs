#!/usr/bin/env node

// The standalone CLI the package ships: bin/dove.mjs and everything it imports
// in one file. Built by `npm run build` (and `prepare`, on pack and git
// installs); never committed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const OUTPUT = "bin/dove-package.mjs";

const result = await build({
  absWorkingDir: ROOT,
  entryPoints: ["bin/dove.mjs"],
  outfile: path.join(ROOT, OUTPUT),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["node:*"],
  define: {
    __DOVE_PACKAGE_NAME__: JSON.stringify(PACKAGE.name),
    __DOVE_PACKAGE_VERSION__: JSON.stringify(PACKAGE.version)
  },
  banner: { js: "import { createRequire as __doveCreateRequire } from \"node:module\"; const require = __doveCreateRequire(import.meta.url);" },
  metafile: true,
  logLevel: "silent"
});

// The file must run alone: only Node's own modules may stay outside it.
const external = new Set(Object.values(result.metafile.inputs).flatMap((input) => (input.imports ?? []).filter((item) => item.external).map((item) => item.path)));
const foreign = [...external].filter((specifier) => !/^node:/u.test(specifier) && !/^[a-z_]+(?:\/[a-z_]+)?$/u.test(specifier));
if (foreign.length) throw new Error(`${OUTPUT} would import ${foreign.join(", ")} at run time.`);
fs.chmodSync(path.join(ROOT, OUTPUT), 0o755);
console.error(`${OUTPUT}: ${Object.values(result.metafile.outputs)[0].bytes} bytes from ${Object.keys(result.metafile.inputs).length} files.`);
