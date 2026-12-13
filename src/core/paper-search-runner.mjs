import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { PAPER_SEARCH_PACKAGE, PAPER_SEARCH_PACKAGE_SPECIFIER } from "./paper-search-integration.mjs";

// `dove paper-search-server` starts the same pinned paper-search-mcp through uvx,
// with one difference: Python's network reads and connects give up after a
// minute instead of never. The package calls web services without timeouts;
// when a proxy dropped a connection, a call waited 18 hours with the socket in
// CLOSE-WAIT, and Claude Code's own MCP limit is about a day, so the host's
// subagent sat there. A sitecustomize on PYTHONPATH sets the default socket
// timeout before the server imports anything; calls that time out return an
// error the host can act on (use another source, retry).
export const PAPER_SEARCH_UVX_ARGS = Object.freeze(["--from", PAPER_SEARCH_PACKAGE_SPECIFIER, "--with", "mcp<2", PAPER_SEARCH_PACKAGE]);
export const PAPER_SEARCH_SOCKET_TIMEOUT_SECONDS = 60;

const SITECUSTOMIZE = `# Written by Dove for \`dove paper-search-server\`: network calls without a timeout
# give up after DOVE_MCP_SOCKET_TIMEOUT seconds (default ${PAPER_SEARCH_SOCKET_TIMEOUT_SECONDS}) instead of waiting forever.
import os
import socket

try:
    _seconds = float(os.environ.get("DOVE_MCP_SOCKET_TIMEOUT", "${PAPER_SEARCH_SOCKET_TIMEOUT_SECONDS}"))
except ValueError:
    _seconds = ${PAPER_SEARCH_SOCKET_TIMEOUT_SECONDS}.0
if _seconds > 0 and socket.getdefaulttimeout() is None:
    socket.setdefaulttimeout(_seconds)
`;

function cacheDirectory(env) {
  return path.join(env.XDG_CACHE_HOME || path.join(env.HOME || os.homedir(), ".cache"), "dove", "mcp-python");
}

/** The directory holding Dove's sitecustomize.py, written when missing or different; null if it cannot be written. */
export function ensureSitecustomize(env = process.env, fsOps = fs) {
  const directory = cacheDirectory(env);
  const file = path.join(directory, "sitecustomize.py");
  try {
    if (fsOps.existsSync(file) && fsOps.readFileSync(file, "utf8") === SITECUSTOMIZE) return directory;
    fsOps.mkdirSync(directory, { recursive: true });
    fsOps.writeFileSync(`${file}.${process.pid}.tmp`, SITECUSTOMIZE);
    fsOps.renameSync(`${file}.${process.pid}.tmp`, file);
    return directory;
  } catch {
    return null;
  }
}

/** Run the server in the foreground on this process's stdio; resolves to its exit code. */
export function runPaperSearchServer({ env = process.env, spawnImpl = spawn, fsOps = fs, stderr = process.stderr } = {}) {
  const directory = ensureSitecustomize(env, fsOps);
  const childEnv = directory ? { ...env, PYTHONPATH: [directory, env.PYTHONPATH].filter(Boolean).join(path.delimiter) } : { ...env };
  return new Promise((resolve) => {
    const child = spawnImpl("uvx", [...PAPER_SEARCH_UVX_ARGS], { stdio: "inherit", env: childEnv });
    const forward = (signal) => () => {
      try {
        child.kill(signal);
      } catch {
        // already gone
      }
    };
    const handlers = ["SIGINT", "SIGTERM", "SIGHUP"].map((signal) => [signal, forward(signal)]);
    for (const [signal, handler] of handlers) process.on(signal, handler);
    const done = (code) => {
      for (const [signal, handler] of handlers) process.off(signal, handler);
      resolve(code);
    };
    child.on("error", (error) => {
      stderr.write(`dove paper-search-server: cannot start uvx (${error.message}); install uv or use the host's other search tools.\n`);
      done(127);
    });
    child.on("exit", (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}
