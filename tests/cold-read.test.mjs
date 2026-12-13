import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { prepareColdRead } from "../src/core/cold-read.mjs";
import { findExecutable } from "../src/core/figure-generation.mjs";

function project(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dove-cold-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  fs.mkdirSync(root);
  return root;
}

function needsPdfTools(t) {
  if (["pdflatex", "pdftotext", "pdftoppm"].every((name) => findExecutable(name, process.env))) return true;
  t.skip("needs pdflatex and poppler");
  return false;
}

function compilePdf(root, directory, pages) {
  const folder = path.join(root, directory);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "main.tex"), [
    "\\documentclass{article}", "\\begin{document}", pages.join("\n\\newpage\n"), "\\end{document}", ""
  ].join("\n"));
  const build = spawnSync(findExecutable("pdflatex", process.env), ["-interaction=nonstopmode", "-halt-on-error", "main.tex"], { cwd: folder, encoding: "utf8" });
  assert.equal(build.status, 0, build.stdout.slice(-400));
  return path.join(folder, "main.pdf");
}

function snapshot(folder) {
  const files = {};
  const visit = (directory) => {
    for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name);
      const stat = fs.statSync(file);
      if (stat.isDirectory()) visit(file);
      else files[path.relative(folder, file)] = { bytes: fs.readFileSync(file).toString("base64"), mtime: stat.mtimeMs };
    }
  };
  visit(folder);
  return files;
}

test("the cold read hands a fresh reader the compiled pages without changing hook state", (t) => {
  if (!needsPdfTools(t)) return;
  const root = project(t);
  const scratch = path.resolve(root, "../cold");
  compilePdf(root, "paper", [
    "\\section{Introduction}\nWe call the budget 256 setting the interface model.",
    "\\section{Method}\nThe own-image variant is described here."
  ]);
  const options = { pdf: "paper/main.pdf", venue: "CVPR 2026", env: { ...process.env, DOVE_COLD_READ_DIR: scratch } };
  const result = prepareColdRead(root, options);
  assert.equal(result.documents[0].pages, 2);
  assert.ok(result.folder.startsWith(scratch), "materials stay outside the project");
  assert.match(result.body, /^# 冷读/u);
  assert.match(result.body, /投稿目标：CVPR 2026/u);
  assert.match(result.body, /不打开项目里的任何其他文件/u);
  assert.match(result.body, /行话清单/u);
  assert.ok(result.body.includes(result.folder), "the handoff names the exported pages");
  assert.ok(!result.body.includes("main.tex"), "the source is not offered");
  const pages = fs.readdirSync(result.documents[0].folder);
  assert.deepEqual(pages.filter((name) => name.endsWith(".txt")).length, 2);
  assert.deepEqual(pages.filter((name) => name.endsWith(".png")).length, 2);
  assert.match(fs.readFileSync(path.join(result.documents[0].folder, pages.find((name) => name.endsWith("1.txt"))), "utf8"), /budget 256/u);
  assert.ok(fs.existsSync(result.handoff));
  assert.equal(fs.existsSync(path.join(root, ".dove")), false, "preparing pages does not create project installation state");

  const state = path.join(root, ".dove/install/hook-state.json");
  const original = '{ "sessions": {"s": {"version":"old"}}, "asked": {"coldread:last":"unchanged"} }\n';
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, original);
  prepareColdRead(root, options);
  assert.equal(fs.readFileSync(state, "utf8"), original, "existing hook memory is not rewritten by cold-read");
});

test("same-named PDFs and repeated inputs keep their own ordered document identities, text and PNGs", (t) => {
  if (!needsPdfTools(t)) return;
  const root = project(t);
  const scratch = path.resolve(root, "../cold");
  const first = compilePdf(root, "a", ["ALPHAONE", "ALPHATWO"]);
  const second = compilePdf(root, "b", ["BETAONLY"]);
  const result = prepareColdRead(root, { pdf: [first, second, first], env: { ...process.env, DOVE_COLD_READ_DIR: scratch } });
  const json = JSON.parse(JSON.stringify(result));
  assert.deepEqual(json.documents, [
    { id: "doc-01", pdf: first, pages: 2, folder: path.join(result.folder, "doc-01") },
    { id: "doc-02", pdf: second, pages: 1, folder: path.join(result.folder, "doc-02") },
    { id: "doc-03", pdf: first, pages: 2, folder: path.join(result.folder, "doc-03") }
  ]);
  const pngs = [];
  for (const [index, document] of json.documents.entries()) {
    const names = fs.readdirSync(document.folder).sort();
    const texts = names.filter((name) => name.endsWith(".txt"));
    const images = names.filter((name) => name.endsWith(".png"));
    assert.equal(texts.length, document.pages);
    assert.equal(images.length, document.pages);
    const content = texts.map((name) => fs.readFileSync(path.join(document.folder, name), "utf8"));
    if (index === 1) {
      assert.match(content[0], /BETAONLY/u);
      assert.doesNotMatch(content.join("\n"), /ALPHA/u);
    } else {
      assert.match(content[0], /ALPHAONE/u);
      assert.match(content[1], /ALPHATWO/u);
      assert.doesNotMatch(content.join("\n"), /BETA/u);
    }
    pngs.push(images.map((name) => fs.readFileSync(path.join(document.folder, name))));
    assert.ok(result.body.includes(`## 稿件 ${document.id}：main.pdf（共 ${document.pages} 页）`));
    assert.ok(result.body.includes(`${document.folder}/page-*.txt`));
    assert.ok(result.body.includes(`${document.folder}/page-*.png`));
  }
  assert.deepEqual(pngs[0], pngs[2], "repeating an input renders the same pages in a separate directory");
  assert.notDeepEqual(pngs[0][0], pngs[1][0], "different manuscripts must not share a rendered page");
  assert.match(result.body, /注明稿件编号与页码/u);
  assert.match(result.body, /每条给稿件编号、页码/u);
  assert.doesNotMatch(result.body, /主稿|补充稿/u);
  assert.equal(fs.readFileSync(result.handoff, "utf8"), result.body);
  assert.equal(fs.statSync(result.folder).mode & 0o777, 0o700, "each run is private");
});

test("a new cold read cannot replace a prior handoff or its text and images", (t) => {
  if (!needsPdfTools(t)) return;
  const root = project(t);
  const scratch = path.resolve(root, "../cold");
  const pdf = compilePdf(root, "paper", ["ORIGINALONE", "ORIGINALTWO"]);
  const options = { pdf, env: { ...process.env, DOVE_COLD_READ_DIR: scratch } };
  const first = prepareColdRead(root, options);
  const original = snapshot(first.folder);
  compilePdf(root, "paper", ["REVISEDONLY"]);
  const second = prepareColdRead(root, options);
  assert.notEqual(first.folder, second.folder);
  assert.equal(first.documents[0].pages, 2);
  assert.equal(second.documents[0].pages, 1);
  assert.deepEqual(snapshot(first.folder), original, "old page bytes and modification times remain untouched");
  assert.equal(fs.readFileSync(first.handoff, "utf8"), first.body);
  assert.ok(!first.body.includes(second.folder));
  const revised = fs.readFileSync(path.join(second.documents[0].folder, "page-1.txt"), "utf8");
  assert.match(revised, /REVISEDONLY/u);
  assert.doesNotMatch(revised, /ORIGINAL/u);
  assert.equal(fs.readdirSync(second.documents[0].folder).filter((name) => name.endsWith(".png")).length, 1);
});

test("failed text extraction or rendering cleans only the new run, never existing handoff materials", (t) => {
  if (!needsPdfTools(t)) return;
  const root = project(t);
  const scratch = path.resolve(root, "../cold");
  const pdf = compilePdf(root, "paper", ["SAVEDONE", "SAVEDTWO"]);
  const options = { pdf, env: { ...process.env, DOVE_COLD_READ_DIR: scratch } };
  const first = prepareColdRead(root, options);
  const second = prepareColdRead(root, options);
  const saved = snapshot(scratch);
  const broken = path.join(root, "broken.pdf");
  fs.writeFileSync(broken, "This is not a PDF.");
  assert.throws(() => prepareColdRead(root, { ...options, pdf: [pdf, broken] }), /pdftotext could not read/u);
  assert.deepEqual(snapshot(scratch), saved, "failure after the first input must not clean an older run");

  const tools = path.resolve(root, "../failing-tools");
  fs.mkdirSync(tools);
  fs.writeFileSync(path.join(tools, "pdftoppm"), "#!/bin/sh\nexit 42\n", { mode: 0o700 });
  assert.throws(() => prepareColdRead(root, { ...options, env: { ...options.env, PATH: `${tools}${path.delimiter}${process.env.PATH}` } }), /pdftoppm could not render/u);
  assert.deepEqual(snapshot(scratch), saved, "rendering failure leaves every previous run intact");
  assert.equal(fs.readFileSync(first.handoff, "utf8"), first.body);
  assert.equal(fs.readFileSync(second.handoff, "utf8"), second.body);
});
