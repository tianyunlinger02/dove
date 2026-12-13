import fs from "node:fs";
import path from "node:path";

// Claude Code runs a project's hook commands with the env from its
// .claude/settings.json, so a PATH set there decides which `dove` answers the
// hooks. When that is a copy other than the one being installed — for example
// one the host installed into the project's own node_modules — upgrading Dove
// does not reach the hooks. Without a PATH in the settings the hooks use the
// host's own PATH, which Dove cannot see, and nothing is reported.

function settingsPath(root, fsOps) {
  try {
    const settings = JSON.parse(fsOps.readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
    const value = settings?.env?.PATH;
    return typeof value === "string" && value.trim() ? value : null;
  } catch {
    return null;
  }
}

function realOrNull(fsOps, file) {
  try {
    const real = fsOps.realpathSync(file);
    return fsOps.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

// The version in the package.json of the Dove package that holds `file`.
function packageVersionOf(fsOps, file) {
  let directory = path.dirname(file);
  for (let depth = 0; depth < 4; depth += 1) {
    try {
      const manifest = JSON.parse(fsOps.readFileSync(path.join(directory, "package.json"), "utf8"));
      if (manifest?.name === "dove") return typeof manifest.version === "string" ? manifest.version : null;
    } catch {
      // keep looking upward
    }
    directory = path.dirname(directory);
  }
  return null;
}

/**
 * { path, version } of the `dove` a project's hooks would run when its settings
 * set a PATH and that dove is not part of `packageRoot`; null otherwise.
 */
export function otherHookCli(root, options = {}) {
  if (!options.packageRoot) return null;
  const fsOps = options.fsOps ?? fs;
  const value = settingsPath(root, fsOps);
  if (!value) return null;
  let own;
  try {
    own = fsOps.realpathSync(options.packageRoot);
  } catch {
    own = path.resolve(options.packageRoot);
  }
  for (const directory of value.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(directory, "dove");
    const real = realOrNull(fsOps, candidate);
    if (!real) continue;
    if (real === own || real.startsWith(`${own}${path.sep}`)) return null;
    return { path: candidate, version: packageVersionOf(fsOps, real) };
  }
  return null;
}

/** One line telling the user which copy the project's hooks run and why it does not upgrade. */
export function otherHookCliNote(root, other) {
  return `${root} 的钩子实际调用的是 ${other.path}（Dove ${other.version ?? "版本未知"}），不是这次装的这份，它不会跟着升级。`;
}
