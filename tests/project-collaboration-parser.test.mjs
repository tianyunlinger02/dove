import assert from "node:assert/strict";
import test from "node:test";

import { CLI_COMMAND_SPECS, parseDoveCli } from "../src/cli/command-parser.mjs";
import { renderDoveHelp } from "../src/cli/help-output.mjs";

test("collaborate parser exposes only inspect and paste with clear file-based message/identity options", () => {
  assert.deepEqual(Object.keys(CLI_COMMAND_SPECS.collaborate.subcommands), ["inspect", "paste"]);
  assert.deepEqual(parseDoveCli(["collaborate", "inspect"]), { command: "collaborate", subcommand: "inspect", options: {}, passthrough: [] });
  assert.deepEqual(parseDoveCli(["collaborate", "inspect", "--project=/work/a", "--socket", "/sock/a", "--pane=%7", "--lines", "25", "--json"]), {
    command: "collaborate", subcommand: "inspect", options: { project: "/work/a", socket: "/sock/a", pane: "%7", lines: "25", json: true }, passthrough: []
  });
  assert.deepEqual(parseDoveCli(["collaborate", "paste", "--project", "/work/a", "--target-file", "inspect result.json", "--message-file=消息 file.txt", "--format=json"]), {
    command: "collaborate", subcommand: "paste", options: { project: "/work/a", targetFile: "inspect result.json", messageFile: "消息 file.txt", format: "json" }, passthrough: []
  });
  const help = renderDoveHelp();
  assert.match(help, /dove collaborate inspect/u);
  assert.match(help, /dove collaborate paste --project <dir> --target-file <inspect.json> --message-file <text-file>/u);
});

test("collaborate parser rejects implicit submit/retry/UI-permission switches and ambiguous command shapes", () => {
  const invalid = [
    ["collaborate"], ["collaborate", "send"],
    ["collaborate", "inspect", "project-name"],
    ["collaborate", "inspect", "--pane", "%1", "--pane", "%2"],
    ["collaborate", "inspect", "--socket"],
    ["collaborate", "inspect", "--json", "--format=json"],
    ["collaborate", "paste", "--submit"],
    ["collaborate", "paste", "--enter"],
    ["collaborate", "paste", "--retry"],
    ["collaborate", "paste", "--ready"],
    ["collaborate", "paste", "--application=claude"],
    ["collaborate", "paste", "--message=inline body"],
    ["collaborate", "paste", "--socket=/sock"],
    ["collaborate", "paste", "--pane=%1"],
    ["collaborate", "paste", "--message-file", "a", "--message-file", "b"],
    ["collaborate", "paste", "--", "shell", "command"]
  ];
  for (const argv of invalid) assert.throws(() => parseDoveCli(argv), Error, argv.join(" "));
  try { parseDoveCli(["collaborate", "paste", "--enter", "--json"]); }
  catch (error) { assert.equal(error.jsonRequested, true); return; }
  assert.fail("expected parser error");
});
