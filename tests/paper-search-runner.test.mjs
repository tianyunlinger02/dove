import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CODEX_MCP_SERVERS } from "../src/core/codex-integration.mjs";
import { PAPER_SEARCH_MCP_FRAGMENT, PAPER_SEARCH_MCP_SERVER_NAME } from "../src/core/paper-search-integration.mjs";
import { PAPER_SEARCH_UVX_ARGS, runPaperSearchServer } from "../src/core/paper-search-runner.mjs";

test("both hosts start paper search through Dove, which runs the pinned package with a network timeout", async (t) => {
  assert.deepEqual({ command: PAPER_SEARCH_MCP_FRAGMENT.command, args: [...PAPER_SEARCH_MCP_FRAGMENT.args] }, { command: "dove", args: ["paper-search-server"] });
  assert.equal(CODEX_MCP_SERVERS[PAPER_SEARCH_MCP_SERVER_NAME].command, "dove");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dove-mcp-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  let started = null;
  const spawnImpl = (command, args, options) => {
    started = { command, args, options };
    const child = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit("exit", 0, null));
    return child;
  };
  const code = await runPaperSearchServer({ env: { HOME: home, PYTHONPATH: "/user/path" }, spawnImpl });
  assert.equal(code, 0);
  assert.equal(started.command, "uvx");
  assert.deepEqual(started.args, [...PAPER_SEARCH_UVX_ARGS]);
  assert.match(started.args.join(" "), /--from paper-search-mcp==0\.1\.4 --with mcp<2 paper-search-mcp/u);
  assert.equal(started.options.stdio, "inherit", "the host talks to the server directly");
  const [dove, user] = started.options.env.PYTHONPATH.split(path.delimiter);
  assert.equal(user, "/user/path", "the user's own PYTHONPATH is kept");
  const site = fs.readFileSync(path.join(dove, "sitecustomize.py"), "utf8");
  assert.match(site, /socket\.setdefaulttimeout\(_seconds\)/u);
  assert.match(site, /DOVE_MCP_SOCKET_TIMEOUT", "60"/u);

  const missing = (command, args, options) => {
    const child = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit("error", Object.assign(new Error("spawn uvx ENOENT"), { code: "ENOENT" })));
    return child;
  };
  let said = "";
  assert.equal(await runPaperSearchServer({ env: { HOME: home }, spawnImpl: missing, stderr: { write: (text) => { said += text; } } }), 127);
  assert.match(said, /cannot start uvx/u, "said on stderr; stdout belongs to the MCP protocol");
});
