import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import test from "node:test";

import { createDashboardActions } from "../src/cli/dashboard-actions.mjs";
import { renderDashboardHtml } from "../src/cli/dashboard-server.mjs";
import { parsePaperImpactLine, parsePaperImpacts } from "../src/core/dashboard-data.mjs";
import { exportPaperBibtex, groupPaperLibrary, readPaperLibrary, renderPaperLibrary } from "../src/core/paper-library.mjs";
import {
  arxivIdFromUrl, createWatchFetcher, curlGet, draftWatchConfig, fetchArxiv, fetchHuggingFaceDaily, fetchOpenAlex, fetchSemanticScholar,
  localDate, MIN_RELEVANCE, normalizeGlobalWatchSettings, normalizeWatchConfig, readGlobalWatchState, readWatchDigests, readWatchState,
  runWatch, scorePaper, syncPaperLibrary, watchScanDue
} from "../src/core/paper-watch.mjs";

const ROOT = "/memory/dove/project";
const HOME = "/memory/dove/home";
const WATCH = `${ROOT}/.dove/research/watch`;
const GLOBAL = `${HOME}/.config/dove`;
const NOW = Date.parse("2026-10-15T12:00:00Z");
const env = { HOME };
const entry = (title = "RouteDemo: Transit Route Generation", id = "2610.00001", published = "2026-10-14T00:00:00Z") => `<entry><id>https://arxiv.org/abs/${id}v2</id><title>${title}</title><summary>Timetable reconstruction and transit route generation.</summary><published>${published}</published><author><name>Alice</name></author></entry>`;
const pageFeed = (entries = [], { total = entries.length, start = 0 } = {}) => `<feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total}</opensearch:totalResults><opensearch:startIndex>${start}</opensearch:startIndex><opensearch:itemsPerPage>${entries.length}</opensearch:itemsPerPage>${entries.join("")}</feed>`;
const feed = (...args) => pageFeed([entry(...args)]);
const openAlexWork = (id, extra = {}) => ({
  id: `https://openalex.org/${id}`, title: `Transit route study ${id}`, publication_date: "2026-10-14",
  authorships: [], locations: [], referenced_works: ["https://openalex.org/W123"], cited_by_count: 0, ...extra
});
const openAlexPage = (results = [], meta = {}) => ({ status: 200, body: JSON.stringify({ meta: { count: results.length, per_page: 100, page: 1, ...meta }, results }) });

// All paths below exist only in this Map. Never create a project or fixture directory.
function memoryFiles(t, entries = {}) {
  const files = new Map(Object.entries(entries));
  const handles = new Map();
  let nextFd = 1;
  t.after(() => assert.equal(handles.size, 0));
  const absent = (file) => Object.assign(new Error(`No in-memory file: ${file}`), { code: "ENOENT" });
  const stat = (file) => {
    const isFile = files.has(file);
    const isDirectory = [...files.keys()].some((name) => name.startsWith(`${file}/`));
    if (!isFile && !isDirectory) throw absent(file);
    return { size: isFile ? Buffer.byteLength(files.get(file)) : 0, isFile: () => isFile, isDirectory: () => isDirectory, isSymbolicLink: () => false, uid: process.getuid?.(), mode: 0o700, mtimeMs: NOW };
  };
  for (const name of ["statSync", "lstatSync"]) t.mock.method(fs, name, stat);
  t.mock.method(fs, "realpathSync", (file) => file);
  t.mock.method(fs.realpathSync, "native", (file) => file);
  t.mock.method(fs, "existsSync", (file) => { try { stat(file); return true; } catch { return false; } });
  t.mock.method(fs, "readFileSync", (file, encoding) => {
    if (!files.has(file)) throw absent(file);
    return encoding ? String(files.get(file)) : Buffer.from(files.get(file));
  });
  t.mock.method(fs, "openSync", (file, flags) => {
    assert.equal(flags, "r");
    if (!files.has(file)) throw absent(file);
    const fd = nextFd++;
    handles.set(fd, file);
    return fd;
  });
  t.mock.method(fs, "readSync", (fd, buffer, offset, length, position) => {
    const file = handles.get(fd);
    assert.ok(file);
    return Buffer.from(files.get(file)).copy(buffer, offset, position, position + length);
  });
  t.mock.method(fs, "closeSync", (fd) => { assert.ok(handles.delete(fd)); });
  t.mock.method(fs, "readdirSync", (directory) => [...new Set([...files.keys()].filter((file) => file.startsWith(`${directory}/`)).map((file) => file.slice(directory.length + 1).split("/")[0]))]);
  t.mock.method(fs, "mkdirSync", () => {});
  t.mock.method(fs, "writeFileSync", (file, content) => files.set(file, String(content)));
  t.mock.method(fs, "renameSync", (from, to) => { if (!files.has(from)) throw absent(from); files.set(to, files.get(from)); files.delete(from); });
  return files;
}

function configFiles(config = {}, extra = {}) {
  return {
    [`${WATCH}/config.json`]: JSON.stringify(normalizeWatchConfig({ keywords: ["transit route"], ...config })),
    [`${GLOBAL}/projects.json`]: JSON.stringify({ revision: 1, projects: [ROOT] }),
    [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1 }),
    ...extra
  };
}

function clock() {
  let time = NOW;
  return { clock: () => time, wait: async (ms) => { time += ms; } };
}

function retrieval({ arxiv = { status: 200, body: feed() }, s2 = { status: 429, body: '{"message":"shared quota"}' }, hf = { status: 200, body: "[]" } } = {}) {
  return async (url) => {
    if (url.includes("arxiv.org")) return arxiv;
    if (url.includes("huggingface.co")) return hf;
    if (url.includes("semanticscholar.org")) return s2;
    if (url.includes("openalex.org")) return { status: 503, body: "upstream unavailable" };
    throw new Error(`Unexpected request: ${url}`);
  };
}

test("Semantic Scholar keeps documented JSON format, normalizes ids and includes all 150 candidates", async () => {
  assert.equal(arxivIdFromUrl("https://arxiv.org/pdf/1706.03762v7.pdf"), "1706.03762");
  assert.equal(arxivIdFromUrl("ARXIV:hep-th/9901001v3"), "hep-th/9901001");
  assert.equal(arxivIdFromUrl("https://doi.org/10.48550/arXiv.1706.03762"), "1706.03762");
  assert.equal(arxivIdFromUrl("https://elsewhere.org/1706.03762"), null);
  assert.equal(arxivIdFromUrl("invalid-2610.00001-extra"), null);
  assert.equal(arxivIdFromUrl("2613.00001"), null);
  const ids = Array.from({ length: 150 }, (_, i) => `2610.${String(i + 1).padStart(5, "0")}`);
  let calls = 0;
  const result = await fetchSemanticScholar([...ids, "ARXIV:2610.00001v2", "https://arxiv.org/abs/hep-th/9901001", "W123"], {
    key: "test-key", get: async (url, options) => {
      calls += 1;
      assert.equal(new URL(url).searchParams.get("fields"), "venue,citationCount,externalIds");
      assert.equal(options.headers["content-type"], "application/json");
      assert.equal(options.headers["x-api-key"], "test-key");
      assert.deepEqual(JSON.parse(options.body), { ids: [...ids, "hep-th/9901001"].map((id) => `ARXIV:${id}`) });
      return { status: 200, body: JSON.stringify([null, { externalIds: { ArXiv: "2610.00150v1" }, venue: "CVPR", citationCount: 4 }]) };
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.papers.get("2610.00150").venue, "CVPR");
});

test("Semantic Scholar retains actual 400 body and no-key failure is optional, without retry storms", async () => {
  let calls = 0;
  const result = await fetchSemanticScholar(["ARXIV:1706.03762v2"], { get: async (_url, options) => {
    calls += 1;
    assert.equal(options.headers["x-api-key"], undefined);
    return { status: 400, body: '{"error":"Unrecognized field: example"}' };
  } });
  assert.equal(calls, 1);
  assert.match(result.error, /400.*Unrecognized field: example/u);
  assert.match(result.error, /未设置 key.*仅缺少会议/u);
  assert.equal(result.papers.size, 0);
});

test("arXiv serializes and paces requests, respects numeric/date Retry-After, and combines keyword/author query", async () => {
  const time = clock();
  const calledAt = [];
  let count = 0;
  const get = createWatchFetcher({ ...time, get: async (url) => {
    calledAt.push(time.clock());
    const query = new URL(url).searchParams.get("search_query");
    assert.match(query, /ti:"transit route"/u);
    assert.match(query, /au:"Alice"/u);
    count += 1;
    if (count === 1) return { status: 429, body: "rate limit", headers: { "retry-after": "5" } };
    if (count === 2) return { status: 429, body: "rate limit", headers: { "retry-after": new Date(NOW + 12000).toUTCString() } };
    return { status: 200, body: feed() };
  } });
  const config = normalizeWatchConfig({ keywords: ["transit route"], authors: ["Alice"] });
  const results = await Promise.all([fetchArxiv(config, { get, until: NOW }), fetchArxiv(config, { get, until: NOW })]);
  assert.deepEqual(calledAt.map((time) => time - NOW), [0, 5000, 12000, 15000]);
  assert.ok(results.every((result) => result.items.length === 1));
});

test("recent arXiv freezes a GMT window and retrieves paper 201 through the same paced fetcher", async () => {
  const since = Date.parse("2026-10-01T08:15:30.500Z");
  const until = Date.parse("2026-10-15T12:00:20.500Z");
  const entries = Array.from({ length: 201 }, (_, index) => entry(undefined, `2610.${String(index + 1).padStart(5, "0")}`));
  const time = clock();
  const calls = [];
  const get = createWatchFetcher({ ...time, get: async (url) => {
    const params = new URL(url).searchParams;
    const start = Number(params.get("start"));
    calls.push({ start, at: time.clock(), query: params.get("search_query") });
    assert.equal(params.get("max_results"), "200");
    assert.equal(params.get("sortBy"), "submittedDate");
    return { status: 200, body: pageFeed(entries.slice(start, start + 200), { total: 201, start }) };
  } });
  const result = await fetchArxiv(normalizeWatchConfig({ keywords: ["transit route"] }), { since, until, get });
  assert.equal(result.error, undefined);
  assert.equal(result.items.length, 201);
  assert.equal(result.items.at(-1).id, "2610.00201");
  assert.deepEqual(calls.map(({ start }) => start), [0, 200]);
  assert.deepEqual(calls.map(({ at }) => at - NOW), [0, 3000]);
  assert.equal(new Set(calls.map(({ query }) => query)).size, 1);
  assert.match(calls[0].query, /submittedDate:\[202610010815 TO 202610151201\]/u);
});

test("arXiv offsets count raw entries, deduplicate canonical versions, and filter exact window boundaries", async () => {
  const since = Date.parse("2026-10-01T00:00:30Z");
  const until = NOW;
  const first = Array.from({ length: 198 }, (_, index) => entry(undefined, `2610.${String(index + 1).padStart(5, "0")}`));
  first.push(entry(undefined, "invalid-id"), entry(undefined, "2610.00999", "2026-10-01T00:00:29.999Z"));
  const pages = new Map([
    [0, first],
    [200, [entry(undefined, "2610.00001").replace("v2</id>", "v7</id>"), entry(undefined, "2610.00201", "2026-10-01T00:00:30Z"), entry(undefined, "2610.00998", new Date(until).toISOString())]],
    [203, [entry(undefined, "2610.00204", "2026-10-15T11:59:59.999Z")]]
  ]);
  const starts = [];
  const result = await fetchArxiv(normalizeWatchConfig({ keywords: ["transit route"] }), { since, until, get: async (url) => {
    const start = Number(new URL(url).searchParams.get("start"));
    starts.push(start);
    return { status: 200, body: pageFeed(pages.get(start), { total: 204, start }) };
  } });
  assert.equal(result.error, undefined);
  assert.deepEqual(starts, [0, 200, 203]);
  assert.equal(result.items.length, 200);
  assert.equal(new Set(result.items.map(({ id }) => id)).size, 200);
  assert.ok(result.items.some(({ id }) => id === "2610.00204"));
  assert.ok(result.items.every(({ id }) => !["2610.00998", "2610.00999"].includes(id)));
});

test("arXiv retains prior pages on later failures, empty pages, stalled IDs, invalid metadata and page budget", async () => {
  const first = Array.from({ length: 200 }, (_, index) => entry(undefined, `2610.${String(index + 1).padStart(5, "0")}`));
  const config = normalizeWatchConfig({ keywords: ["transit route"] });
  for (const [later, message] of [
    [{ status: 503, body: "later unavailable" }, /503.*later unavailable/u],
    [{ status: 200, body: pageFeed([], { total: 201, start: 200 }) }, /空页/u],
    [{ status: 200, body: pageFeed([first[0]], { total: 201, start: 200 }) }, /无进展/u],
    [{ status: 200, body: "<feed></feed>" }, /分页元数据/u],
    [{ status: 200, body: pageFeed([entry(undefined, "2610.00201")], { total: 201, start: 0 }) }, /分页元数据/u]
  ]) {
    let calls = 0;
    const result = await fetchArxiv(config, { until: NOW, get: async () => ++calls === 1 ? { status: 200, body: pageFeed(first, { total: 201 }) } : later });
    assert.equal(calls, 2);
    assert.equal(result.items.length, 200);
    assert.match(result.error, message);
  }
  let calls = 0;
  const bounded = await fetchArxiv(config, { until: NOW, get: async (url) => {
    const start = Number(new URL(url).searchParams.get("start"));
    assert.equal(start, calls++);
    return { status: 200, body: pageFeed([entry(undefined, `2610.${String(start + 1).padStart(5, "0")}`)], { total: 100, start }) };
  } });
  assert.equal(calls, 50);
  assert.equal(bounded.items.length, 50);
  assert.match(bounded.error, /50 页预算.*50 \/ 100/u);
});

test("before remains a bounded relevance supplement independent of recent until", async () => {
  let calls = 0;
  const result = await fetchArxiv(normalizeWatchConfig({ keywords: ["transit route"] }), {
    since: Date.parse("2021-10-01T00:00:00Z"), before: Date.parse("2025-10-01T00:00:00Z"), until: NOW,
    get: async (url) => {
      calls += 1;
      const params = new URL(url).searchParams;
      assert.equal(params.get("sortBy"), "relevance");
      assert.equal(params.get("start"), "0");
      assert.match(params.get("search_query"), /TO 202510010000\]/u);
      return { status: 200, body: pageFeed([entry(undefined, "2401.00001", "2024-01-02T00:00:00Z")], { total: 9999 }) };
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.items.map(({ id }) => id), ["2401.00001"]);
});

test("later-page failure stays partial when every fetched paper is seen or below relevance, preserving watermarks", async (t) => {
  for (const mode of ["seen", "irrelevant", "relevant"]) await t.test(mode, async (t) => {
    const lastRun = "2026-10-01T12:00:00Z";
    const entries = Array.from({ length: 200 }, (_, index) => entry(mode === "irrelevant" ? "Robotics control" : undefined, `2610.${String(index + 1).padStart(5, "0")}`));
    const seen = mode === "seen" ? Array.from({ length: 200 }, (_, index) => `2610.${String(index + 1).padStart(5, "0")}`) : [];
    const files = memoryFiles(t, configFiles({}, {
      [`${WATCH}/state.json`]: JSON.stringify({ lastRun, seen }),
      [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun })
    }));
    const get = async (url) => url.includes("arxiv.org")
      ? Number(new URL(url).searchParams.get("start")) === 0 ? { status: 200, body: pageFeed(entries, { total: 201 }) } : { status: 503, body: "later unavailable" }
      : retrieval()(url);
    const result = await runWatch([ROOT], { env, now: NOW, ...clock(), get });
    assert.equal(result.results[0].status, "partial");
    assert.equal(result.results[0].found, mode === "relevant" ? 30 : 0);
    assert.equal(result.lastRun, lastRun);
    assert.equal(readWatchState(ROOT).lastRun, lastRun);
    assert.match(result.results[0].notes.join(" "), /第 2 页.*503.*later unavailable.*三次请求上限/u);
    assert.match(files.get(`${WATCH}/2026-10-15.md`), /检索未完成/u);
    assert.doesNotMatch(files.get(`${WATCH}/2026-10-15.md`), /没有发现新的相关论文/u);
    if (mode === "seen") {
      const recovered = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get: retrieval({ arxiv: { status: 200, body: pageFeed(entries) } }) });
      assert.equal(recovered.results[0].status, "done");
      assert.equal(readWatchState(ROOT).lastRun, new Date(NOW + 3600000).toISOString());
    }
  });
});

test("OpenAlex reaches the unseen older 101st paper before advancing project and global watermarks", async (t) => {
  const lastRun = "2026-10-01T12:00:00.000Z";
  const seen = Array.from({ length: 100 }, (_, index) => `W${1000 + index}`);
  const all = [...seen.map((id) => openAlexWork(id)), openAlexWork("W2000", { publication_date: "2026-10-05" })];
  memoryFiles(t, configFiles({ keywords: [], seedPapers: ["W123"] }, {
    [`${WATCH}/state.json`]: JSON.stringify({ lastRun, status: "partial", seen }),
    [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun })
  }));
  const calls = [];
  const get = async (url) => {
    const request = new URL(url);
    if (request.hostname === "huggingface.co") return { status: 200, body: "[]" };
    assert.equal(request.origin, "https://api.openalex.org");
    assert.equal(request.pathname, "/works");
    const params = request.searchParams;
    assert.match(params.get("filter"), /^cites:W123,/u);
    assert.equal(params.get("per-page"), "100");
    assert.equal(params.get("sort"), "publication_date:desc");
    assert.equal(params.has("cursor"), false);
    assert.equal(params.has("api_key"), false);
    const from = params.get("filter").match(/from_publication_date:([^,]+)/u)[1];
    const to = params.get("filter").match(/to_publication_date:([^,]+)/u)[1];
    const page = Number(params.get("page"));
    const eligible = all.filter((work) => work.publication_date >= from && work.publication_date <= to);
    calls.push({ from, to, page });
    return openAlexPage(eligible.slice((page - 1) * 100, page * 100), { count: eligible.length, page });
  };
  const first = await runWatch([ROOT], { env, now: NOW, ...clock(), get });
  assert.equal(first.status, "done");
  assert.equal(first.results[0].found, 1);
  assert.deepEqual(calls, [1, 2].map((page) => ({ from: localDate(Date.parse(lastRun) - 3 * 86400000), to: localDate(NOW), page })));
  assert.equal(readWatchState(ROOT).lastRun, new Date(NOW).toISOString());
  assert.equal(readGlobalWatchState({ env }).lastRun, new Date(NOW).toISOString());
  assert.deepEqual(readWatchDigests(ROOT)[0].items.map(({ id, published, citedSeeds }) => ({ id, published, citedSeeds })), [{ id: "W2000", published: "2026-10-05", citedSeeds: ["W123"] }]);
  const second = await runWatch([ROOT], { env, now: NOW + 86400000, ...clock(), get });
  assert.equal(second.results[0].status, "done");
  assert.equal(second.results[0].found, 0);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].from, localDate(NOW - 3 * 86400000));
  assert.ok(readWatchState(ROOT).seen.includes("W2000"));
  assert.ok(readWatchDigests(ROOT, Infinity).flatMap(({ items }) => items).some(({ id }) => id === "W2000"));
});

test("both OpenAlex discovery branches page a fixed date window while entity lookups need no meta", async () => {
  const since = Date.parse("2026-10-01T08:15:30.500Z");
  const config = normalizeWatchConfig({ keywords: ["transit route"], seedPapers: ["2306.03642"], institutions: ["Example Lab"] });
  const all = Array.from({ length: 101 }, (_, index) => openAlexWork(`W${1000 + index}`, {
    publication_date: index === 100 ? localDate(since) : localDate(NOW)
  }));
  const calls = [];
  const cache = {};
  const result = await fetchOpenAlex(config, { since, until: NOW, cache, get: async (url) => {
    const request = new URL(url);
    const params = request.searchParams;
    if (params.get("per-page") === "1") {
      assert.equal(params.has("page"), false);
      return { status: 200, body: JSON.stringify({ results: [{ id: `https://openalex.org/${request.pathname === "/institutions" ? "I1" : "W123"}` }] }) };
    }
    const page = Number(params.get("page"));
    const branch = params.has("search") ? "institutions" : "cites";
    const dates = `from_publication_date:${localDate(since)},to_publication_date:${localDate(NOW)}`;
    assert.equal(params.get("filter"), `${branch === "cites" ? "cites:W123" : "authorships.institutions.lineage:I1"},${dates}`);
    if (branch === "institutions") assert.equal(params.get("search"), '"transit route"');
    assert.equal(params.get("per-page"), "100");
    assert.equal(params.get("sort"), "publication_date:desc");
    calls.push({ branch, page });
    // page is optional in responses, but count and per_page are not.
    return openAlexPage(all.slice((page - 1) * 100, page * 100), { count: 101, page: undefined });
  } });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.notes, []);
  assert.equal(result.items.length, 202, "cross-query repeats remain available for the existing merge");
  assert.deepEqual(calls, ["cites", "institutions"].flatMap((branch) => [1, 2].map((page) => ({ branch, page }))));
  assert.deepEqual(result.items[100].citedSeeds, ["2306.03642"]);
  assert.equal(result.items[100].published, localDate(since), "date-only lower boundary is not filtered as an arXiv timestamp");
  assert.equal(result.items[0].published, localDate(NOW));
  assert.deepEqual(result.cache, { seeds: { "2306.03642": "W123" }, institutions: { "Example Lab": "I1" } });
  assert.deepEqual(cache, {}, "caller cache is not mutated");
  assert.deepEqual(Object.keys(result).sort(), ["cache", "errors", "items", "notes"]);
});

test("OpenAlex retains prior pages on malformed responses, early exhaustion and duplicate IDs", async (t) => {
  const first = Array.from({ length: 100 }, (_, index) => openAlexWork(`W${1000 + index}`));
  const next = openAlexWork("W2000");
  const cases = [
    ["HTTP failure", { status: 503, body: "later unavailable" }, /503.*later unavailable/u, 100],
    ["transport failure", () => { throw new Error("connection reset"); }, /connection reset/u, 100],
    ["invalid JSON", { status: 200, body: "{invalid" }, /第 2 页/u, 100],
    ["invalid results", { status: 200, body: '{"meta":{"count":201,"per_page":100},"results":{}}' }, /无效 results/u, 100],
    ["missing meta", { status: 200, body: JSON.stringify({ results: [next] }) }, /分页元数据/u, 100],
    ...[
      { count: null }, { count: "201" }, { count: -1 }, { count: 1.5 }, { count: Number.MAX_SAFE_INTEGER + 1 },
      { per_page: undefined }, { per_page: 0 }, { per_page: 50 }, { per_page: "100" },
      { page: 1 }, { page: "2" }, { page: null }
    ].map((meta) => [`invalid meta ${JSON.stringify(meta)}`, openAlexPage([next], { count: 201, page: 2, ...meta }), /分页元数据/u, 100]),
    ["too many raw results", openAlexPage([...first, next], { count: 201, page: 2 }), /分页元数据/u, 100],
    ["early empty page", openAlexPage([], { count: 201, page: 2 }), /空页/u, 100],
    ["early short page", openAlexPage([next], { count: 201, page: 2 }), /短页/u, 101],
    ["repeated full page", openAlexPage(first, { count: 201, page: 2 }), /无进展/u, 100],
    ["partly repeated final page", openAlexPage([first[0], ...Array.from({ length: 100 }, (_, index) => openAlexWork(`W${2000 + index}`))].slice(0, 100), { count: 200, page: 2 }), /独立 OpenAlex ID/u, 199],
    ["count smaller than results", openAlexPage([next, openAlexWork("W2001")], { count: 101, page: 2 }), /分页元数据/u, 102]
  ];
  for (const [name, response, message, expected] of cases) await t.test(name, async () => {
    let calls = 0;
    const total = name === "partly repeated final page" ? 200 : name === "count smaller than results" ? 101 : 201;
    const result = await fetchOpenAlex(normalizeWatchConfig({ seedPapers: ["W123"] }), { until: NOW, get: async (url) => {
      const page = Number(new URL(url).searchParams.get("page"));
      assert.equal(page, ++calls);
      return page === 1 ? openAlexPage(first, { count: total }) : typeof response === "function" ? response() : response;
    } });
    assert.equal(calls, 2);
    assert.equal(result.items.length, expected);
    assert.deepEqual(result.items.slice(0, 100).map(({ id }) => id), first.map(({ id }) => id.split("/").pop()));
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], message);
  });
});

test("OpenAlex failures preserve success watermarks even for seen, irrelevant or digest-limited pages, then recover", async (t) => {
  for (const mode of ["seen", "irrelevant", "digest-limited"]) await t.test(mode, async (t) => {
    const lastRun = "2026-10-01T12:00:00.000Z";
    const first = Array.from({ length: 100 }, (_, index) => openAlexWork(`W${1000 + index}`, mode === "irrelevant" ? { title: "Robot control", referenced_works: [] } : {}));
    const final = openAlexWork("W2000", { publication_date: "2026-10-05", cited_by_count: 1000 });
    const files = memoryFiles(t, configFiles(mode === "irrelevant" ? { institutions: ["Example Lab"] } : { keywords: [], seedPapers: ["W123"] }, {
      [`${WATCH}/state.json`]: JSON.stringify({ lastRun, seen: mode === "seen" ? first.map(({ id }) => id.split("/").pop()) : [] }),
      [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun, lastRunDate: "2026-10-01" }),
      [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1, maxPerDigest: 5 })
    }));
    let recovering = false;
    const calls = [];
    const get = async (url) => {
      const request = new URL(url);
      if (request.hostname === "export.arxiv.org") return { status: 200, body: pageFeed() };
      if (request.hostname === "huggingface.co") return { status: 200, body: "[]" };
      assert.equal(request.hostname, "api.openalex.org");
      if (request.pathname === "/institutions") return { status: 200, body: '{"results":[{"id":"https://openalex.org/I1"}]}' };
      const params = request.searchParams;
      const page = Number(params.get("page"));
      calls.push({ page, filter: params.get("filter") });
      return page === 1 ? openAlexPage(first, { count: 101 }) : recovering ? openAlexPage([final], { count: 101, page }) : { status: 503, body: "later unavailable" };
    };
    const failed = await runWatch([ROOT], { env, now: NOW, ...clock(), get });
    assert.equal(failed.results[0].status, "partial");
    assert.equal(failed.results[0].found, mode === "digest-limited" ? 5 : 0);
    assert.equal(failed.lastRun, lastRun);
    assert.equal(failed.lastRunDate, null);
    assert.equal(readWatchState(ROOT).lastRun, lastRun);
    assert.equal(readGlobalWatchState({ env }).lastRun, lastRun);
    assert.equal(readWatchState(ROOT).lastAttempt, new Date(NOW).toISOString());
    assert.match(failed.results[0].notes.join(" "), /第 2 页.*503.*later unavailable/u);
    assert.match(files.get(`${WATCH}/2026-10-15.md`), /检索未完成/u);
    assert.doesNotMatch(files.get(`${WATCH}/2026-10-15.md`), /本次没有找到新论文/u);
    recovering = true;
    const recovered = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get });
    assert.equal(recovered.status, "done");
    assert.equal(recovered.results[0].status, "done");
    assert.equal(readWatchState(ROOT).lastRun, new Date(NOW + 3600000).toISOString());
    assert.equal(readGlobalWatchState({ env }).lastRun, new Date(NOW + 3600000).toISOString());
    assert.ok(readWatchState(ROOT).seen.includes("W2000"), "recovery must still reach the old unseen paper");
    assert.ok(readWatchDigests(ROOT)[0].items.some(({ id }) => id === "W2000"));
    assert.deepEqual(calls.map(({ page }) => page), [1, 2, 1, 2]);
    assert.equal(new Set(calls.map(({ filter }) => filter)).size, 1, "a partial run cannot shorten the next attempt's backfill");
  });
});

test("OpenAlex invalid first-page meta fails a sole source without moving either watermark", async (t) => {
  const lastRun = "2026-10-01T12:00:00.000Z";
  memoryFiles(t, configFiles({ keywords: [], seedPapers: ["W123"] }, {
    [`${WATCH}/state.json`]: JSON.stringify({ lastRun }),
    [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun })
  }));
  const result = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => url.includes("openalex.org")
    ? { status: 200, body: JSON.stringify({ results: [openAlexWork("W2000")] }) } : retrieval()(url) });
  assert.equal(result.results[0].status, "failed");
  assert.match(result.results[0].error, /分页元数据/u);
  assert.equal(readWatchState(ROOT).lastRun, lastRun);
  assert.equal(readGlobalWatchState({ env }).lastRun, lastRun);
});

test("OpenAlex's 50-page budget is per query and distinguishes exactly 5000 from an unfinished window", async (t) => {
  for (const total of [5000, 5001]) await t.test(String(total), async (t) => {
    const lastRun = "2026-10-01T12:00:00.000Z";
    memoryFiles(t, configFiles({ keywords: [], seedPapers: ["W123"] }, {
      [`${WATCH}/state.json`]: JSON.stringify({ lastRun }),
      [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun }),
      [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1, maxPerDigest: 5 })
    }));
    const pages = [];
    const result = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => {
      if (!url.includes("openalex.org")) return retrieval()(url);
      const params = new URL(url).searchParams;
      const page = Number(params.get("page"));
      pages.push(page);
      assert.equal(params.get("per-page"), "100");
      assert.equal(params.has("cursor"), false);
      return openAlexPage(Array.from({ length: 100 }, (_, index) => openAlexWork(`W${1000 + (page - 1) * 100 + index}`)), { count: total, page });
    } });
    assert.deepEqual(pages, Array.from({ length: 50 }, (_, index) => index + 1));
    assert.equal(result.results[0].found, 5, "digest limits do not truncate discovery");
    assert.equal(result.results[0].status, total === 5000 ? "done" : "partial");
    const expected = total === 5000 ? new Date(NOW).toISOString() : lastRun;
    assert.equal(readWatchState(ROOT).lastRun, expected);
    assert.equal(readGlobalWatchState({ env }).lastRun, expected);
    if (total === 5001) assert.match(result.results[0].notes.join(" "), /50 页预算.*5000 \/ 5001/u);
  });
});

test("OpenAlex keeps other seed batches and institution queries after resolution or pagination failures", async () => {
  const seeds = Array.from({ length: 41 }, (_, index) => `W${index + 1}`);
  const config = normalizeWatchConfig({ seedPapers: ["2306.03642", ...seeds], keywords: ["transit route"], institutions: ["Unavailable Lab", "Example Lab"] });
  const calls = [];
  const result = await fetchOpenAlex(config, { until: NOW, get: async (url) => {
    const request = new URL(url);
    const params = request.searchParams;
    if (params.get("per-page") === "1") {
      if (request.pathname === "/institutions" && params.get("search") === "Example Lab") return { status: 200, body: '{"results":[{"id":"https://openalex.org/I1"}]}' };
      return { status: 503, body: "resolution unavailable" };
    }
    const page = Number(params.get("page"));
    const filter = params.get("filter");
    calls.push({ filter, page });
    if (filter.startsWith(`cites:${seeds.slice(0, 40).join("|")},`)) return page === 1
      ? openAlexPage(Array.from({ length: 100 }, (_, index) => openAlexWork(`W${1000 + index}`, { referenced_works: ["https://openalex.org/W1"] })), { count: 101 })
      : { status: 503, body: "later unavailable" };
    if (filter.startsWith("cites:W41,")) return openAlexPage([openAlexWork("W2000", { referenced_works: ["https://openalex.org/W41"] })]);
    assert.match(filter, /^authorships.institutions.lineage:I1,/u);
    return openAlexPage([openAlexWork("W3000")]);
  } });
  assert.equal(result.items.length, 102);
  assert.deepEqual(result.items[0].citedSeeds, ["W1"]);
  assert.deepEqual(result.items.find(({ id }) => id === "W2000").citedSeeds, ["W41"]);
  assert.ok(result.items.some(({ id }) => id === "W3000"));
  assert.equal(result.errors.length, 3);
  assert.equal(calls.length, 4);
  assert.equal(calls[2].page, 1, "each seed batch starts its own numbered page sequence");
  assert.match(result.notes.join(" "), /2306\.03642.*Unavailable Lab/u);
});

test("OpenAlex cross-query repeats merge once while retaining cited seeds from separate batches", async (t) => {
  const seeds = Array.from({ length: 41 }, (_, index) => `W${index + 1}`);
  memoryFiles(t, configFiles({ seedPapers: seeds, institutions: ["Example Lab"] }));
  let discoveryCalls = 0;
  const result = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => {
    if (url.includes("export.arxiv.org")) return { status: 200, body: pageFeed() };
    if (!url.includes("openalex.org")) return retrieval()(url);
    const params = new URL(url).searchParams;
    if (params.get("per-page") === "1") return { status: 200, body: '{"results":[{"id":"https://openalex.org/I1"}]}' };
    discoveryCalls += 1;
    const seed = params.get("filter").startsWith("cites:W41,") ? "W41" : "W1";
    return openAlexPage([openAlexWork("W2000", { referenced_works: [`https://openalex.org/${seed}`] })]);
  } });
  assert.equal(result.status, "done");
  assert.equal(result.results[0].found, 1);
  assert.equal(discoveryCalls, 3);
  const items = readWatchDigests(ROOT)[0].items;
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].citedSeeds, ["W1", "W41"]);
});

test("before keeps both OpenAlex branches to one citation-ranked page even with a large count", async () => {
  for (const before of [Date.parse("2025-10-01T00:00:00Z"), 0]) {
    let calls = 0;
    const result = await fetchOpenAlex(normalizeWatchConfig({ keywords: ["transit route"], seedPapers: ["W123"] }), {
      since: before - 365 * 86400000, before, until: NOW, get: async (url) => {
        calls += 1;
        const params = new URL(url).searchParams;
        assert.equal(params.get("sort"), "cited_by_count:desc");
        assert.equal(params.get("page"), "1");
        assert.equal(params.get("per-page"), "100");
        assert.ok(params.get("filter").endsWith(`to_publication_date:${localDate(before - 1)}`));
        return openAlexPage([openAlexWork("W2000", { publication_date: localDate(before - 86400000) })], { count: 99999 });
      }
    });
    assert.equal(calls, 2);
    assert.equal(result.items.length, 2);
    assert.deepEqual(result.errors, []);
  }
});

test("arXiv retry count and excessive Retry-After stay bounded without violating server delay", async () => {
  let calls = 0;
  const get = createWatchFetcher({ ...clock(), get: async () => { calls += 1; return { status: 429, body: "try later" }; } });
  assert.equal((await get("https://export.arxiv.org/api/query")).status, 429);
  assert.equal(calls, 3);
  calls = 0;
  const paused = createWatchFetcher({ ...clock(), get: async () => { calls += 1; return { status: 429, headers: { "retry-after": "3600" }, body: "long pause" }; } });
  await paused("https://export.arxiv.org/api/query?a=1");
  await paused("https://export.arxiv.org/api/query?a=2");
  assert.equal(calls, 1);
  const invalid = await fetchArxiv(normalizeWatchConfig({ keywords: ["timetable"] }), { get: async () => ({ status: 200, body: "<html>upstream error</html>" }) });
  assert.match(invalid.error, /无效 feed/u);
});

test("curl preserves transport exit codes, final headers and stderr without command credentials", async (t) => {
  let attempts = 0;
  const bodies = [];
  t.mock.method(childProcess, "execFile", (command, args, _options, callback) => {
    assert.equal(command, "curl");
    assert.ok(args.includes("--data-binary"));
    assert.ok(args.includes("http://user:proxy-secret@proxy.invalid"));
    attempts += 1;
    if (attempts === 1) callback(Object.assign(new Error("curl -x proxy-secret -H x-api-key: key-secret"), { code: 35 }), "\n000", "curl: (35) unexpected eof while reading\n");
    else callback(null, "HTTP/1.1 100 Continue\r\n\r\nHTTP/2 429\r\nRetry-After: 5\r\nContent-Type: application/json\r\n\r\n{\"message\":\"quota\"}\n429", "");
    return { stdin: { end: (body) => bodies.push(body) } };
  });
  const options = { proxy: "http://user:proxy-secret@proxy.invalid", headers: { "x-api-key": "key-secret" }, body: '{"ids":["ARXIV:1706.03762"]}' };
  const failed = await curlGet("https://example.invalid/batch", options);
  assert.equal(failed.exitCode, 35);
  assert.equal(failed.status, 0);
  assert.match(failed.error, /unexpected eof/u);
  assert.doesNotMatch(JSON.stringify(failed), /proxy-secret|key-secret/u);
  const response = await curlGet("https://example.invalid/batch", options);
  assert.equal(response.status, 429);
  assert.equal(response.exitCode, 0);
  assert.equal(response.headers["retry-after"], "5");
  assert.equal(response.body, '{"message":"quota"}');
  assert.deepEqual(bodies, [options.body, options.body]);
});

const HF_DAILY = "https://huggingface.co/api/daily_papers?date=2026-10-15&limit=100";
const SSL_EOF = { status: 0, body: "", exitCode: 35, error: "curl: (35) OpenSSL: unexpected eof while reading" };

test("HF daily and arXiv recover transient transport and temporary HTTP failures with bounded backoff", async () => {
  for (const url of [HF_DAILY, "https://export.arxiv.org/api/query"]) {
    for (const failure of [
      SSL_EOF,
      { status: 200, body: "partial", exitCode: 28, error: "Operation timed out" },
      { status: 0, body: "", exitCode: 56, error: "Recv failure: Connection reset by peer" },
      { status: 0, body: "", exitCode: 52, error: "Empty reply from server" },
      ...[500, 502, 503, 504].map((status) => ({ status, body: "temporarily unavailable" }))
    ]) {
      const time = clock();
      const calledAt = [];
      const get = createWatchFetcher({ ...time, get: async () => {
        calledAt.push(time.clock());
        return calledAt.length < 3 ? failure : { status: 200, body: "[]" };
      } });
      const response = await get(url);
      assert.deepEqual(calledAt.map((at) => at - NOW), [0, 3000, 9000]);
      assert.equal(response.status, 200);
      assert.equal(response.error, undefined);
      assert.equal(response.retry.reason, "recovered");
      assert.equal(response.retry.attempts, 3);
      assert.deepEqual(response.retry.delaysMs, [3000, 6000]);
      assert.equal(response.retry.failures.length, 2);
    }
  }
});

test("HF daily never retries 400, certificate failures, permanent TLS errors or valid empty responses", async () => {
  for (const response of [
    { status: 400, body: '{"error":"bad date, not a timeout"}', headers: { "retry-after": "5" } },
    { status: 0, body: "", exitCode: 60, error: "SSL certificate problem" },
    { status: 0, body: "", exitCode: 35, error: "certificate verify failed: EOF" },
    { status: 0, body: "", exitCode: 35, error: "unsupported protocol" },
    { status: 501, body: "Not implemented" },
    { status: 200, body: "[]" },
    { status: 200, body: '[{"paper":{"id":"1706.03762","title":"EOF timeout methods"}}]' }
  ]) {
    let calls = 0;
    const get = createWatchFetcher({ ...clock(), wait: async () => assert.fail("permanent response must not wait"), get: async () => { calls += 1; return response; } });
    const result = await fetchHuggingFaceDaily(1, { now: NOW, get });
    assert.equal(calls, 1);
    assert.equal(result.errors.length, response.status === 200 ? 0 : 1);
    if (response.status === 400) assert.match(result.errors[0], /400.*bad date/u);
    if (response.exitCode) assert.match(result.errors[0], new RegExp(`exitCode: ${response.exitCode}`, "u"));
  }
});

test("HF daily honors Retry-After dates and seconds, with a one-minute wait ceiling and host-local cooldown", async () => {
  const time = clock();
  const calledAt = [];
  const get = createWatchFetcher({ ...time, get: async () => {
    calledAt.push(time.clock());
    if (calledAt.length === 1) return { status: 429, body: "quota", headers: { "retry-after": "5" } };
    if (calledAt.length === 2) return { status: 503, body: "busy", headers: { "Retry-After": new Date(NOW + 12000).toUTCString() } };
    return { status: 200, body: "[]" };
  } });
  await get(HF_DAILY);
  assert.deepEqual(calledAt.map((at) => at - NOW), [0, 5000, 12000]);
  for (const header of ["3600", new Date(NOW + 3600000).toUTCString()]) {
    let calls = 0;
    const paused = createWatchFetcher({ ...clock(), wait: async () => assert.fail("do not shorten a long server delay"), get: async (url) => {
      if (!url.includes("huggingface.co")) return { status: 200, body: feed() };
      calls += 1;
      return { status: 429, body: "long pause", headers: { "retry-after": header } };
    } });
    const first = await paused(HF_DAILY);
    const second = await paused(`${HF_DAILY}&other=1`);
    assert.equal(calls, 1);
    assert.equal(first.retry.attempts, 1);
    assert.equal(second.retry.attempts, 0, "a deferred request must not claim it was sent");
    assert.equal(first.retry.reason, "wait-limit");
    assert.equal((await paused("https://export.arxiv.org/api/query")).status, 200);
  }
  for (const [header, expected] of [["60", 60000], ["0", 3000], ["invalid", 3000]]) {
    const time = clock();
    let calls = 0;
    const get = createWatchFetcher({ ...time, get: async () => ++calls === 1
      ? { status: 503, body: "busy", headers: { "retry-after": header } } : { status: 200, body: "[]" } });
    await get(HF_DAILY);
    assert.equal(time.clock() - NOW, expected);
  }
});

test("HF daily exhaustion retains partial days and marks the watch incomplete rather than empty", async (t) => {
  const files = memoryFiles(t, configFiles());
  let calls = 0;
  const failed = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => {
    if (url.includes("huggingface.co")) { calls += 1; return SSL_EOF; }
    return retrieval()(url);
  } });
  assert.equal(calls, 3);
  // Hugging Face supplements arXiv; its failure is kept as a note and the run still completes.
  assert.equal(failed.results[0].status, "done");
  assert.match(failed.hfErrors.join(" "), /exitCode: 35.*unexpected eof.*请求 3 次.*三次请求上限/u);
  assert.match(JSON.parse(files.get(`${WATCH}/2026-10-15.json`)).notes.join(" "), /exitCode: 35/u);
  calls = 0;
  const partial = await fetchHuggingFaceDaily(2, { now: NOW, get: createWatchFetcher({ ...clock(), get: async (url) => {
    calls += 1;
    return url.includes("2026-10-15") ? SSL_EOF : { status: 200, body: '[{"paper":{"id":"1706.03762","title":"Attention Is All You Need"}}]' };
  } }) });
  assert.equal(calls, 4);
  assert.equal(partial.papers.size, 1);
  assert.equal(partial.errors.length, 1);
});

test("recovered HF daily and arXiv retain recovery evidence without leaving a failed watermark", async (t) => {
  const files = memoryFiles(t, configFiles());
  const counts = new Map();
  const recovered = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => {
    const host = new URL(url).hostname;
    const count = (counts.get(host) ?? 0) + 1;
    counts.set(host, count);
    if (count === 1 && ["huggingface.co", "export.arxiv.org"].includes(host)) return SSL_EOF;
    return retrieval()(url);
  } });
  assert.equal(recovered.status, "done");
  assert.equal(recovered.results[0].status, "done");
  assert.deepEqual(recovered.hfErrors, []);
  assert.match(recovered.hfNotes.join(" "), /Hugging Face.*请求 2 次.*unexpected eof.*请求已恢复/u);
  assert.ok(recovered.results[0].notes.some((note) => /arXiv.*unexpected eof.*请求已恢复/u.test(note)));
  assert.equal(readWatchState(ROOT).lastRun, new Date(NOW).toISOString());
  assert.match(files.get(`${WATCH}/2026-10-15.json`), /unexpected eof/u);
  assert.match(files.get(`${GLOBAL}/watch-state.json`), /unexpected eof/u);
  assert.equal(counts.get("api.semanticscholar.org"), 1, "S2 429 remains a single optional request");
});

test("Semantic Scholar stays single-attempt through the watch fetcher and preserves a 429 response", async () => {
  let calls = 0;
  const get = createWatchFetcher({ ...clock(), wait: async () => assert.fail("S2 quota must not be retried"), get: async (_url, options) => {
    calls += 1;
    assert.deepEqual(JSON.parse(options.body), { ids: ["ARXIV:1706.03762"] });
    return { status: 429, body: '{"message":"shared quota"}', headers: { "retry-after": "30" } };
  } });
  const result = await fetchSemanticScholar(["1706.03762"], { get });
  assert.equal(calls, 1);
  assert.equal(result.papers.size, 0);
  assert.match(result.error, /429.*shared quota.*Retry-After: 30.*未设置 key/u);
});

test("a Semantic Scholar key gets paced retries on 429 while the shared quota stays single-attempt", async () => {
  let calls = 0;
  const waits = [];
  const time = clock();
  const get = createWatchFetcher({ clock: time.clock, wait: async (ms) => { waits.push(ms); await time.wait(ms); }, get: async (_url, options) => {
    calls += 1;
    assert.equal(options.headers["x-api-key"], "test-key");
    return calls < 3
      ? { status: 429, body: '{"message":"busy"}', headers: {} }
      : { status: 200, body: JSON.stringify([{ externalIds: { ArXiv: "1706.03762" }, venue: "NeurIPS", citationCount: 5 }]) };
  } });
  const keyed = await fetchSemanticScholar(["1706.03762"], { key: "test-key", get });
  assert.equal(calls, 3);
  assert.equal(waits.length, 2);
  assert.deepEqual(keyed.papers.get("1706.03762"), { venue: "NeurIPS", citations: 5 });
  assert.equal(keyed.error, undefined);
  const before = calls;
  await fetchSemanticScholar(["1706.03762"], { key: "test-key", get });
  assert.ok(waits.at(-1) >= 1100 || calls === before + 1, "keyed requests keep about a second apart");
});

test("topic relevance rejects broad titles and substring accidents but keeps transit-specific positive examples", () => {
  const config = normalizeWatchConfig({ keywords: ["image editing", "single image", "vendor success", "transit route", "timetable", "cart"], authors: ["Alice"], institutions: ["Example Lab"] });
  for (const title of ["EditDemo: Image Editing from a Single Image", "Vendor Success with Image Editing", "Cartesian robot control"]) {
    const scored = scorePaper({ title, abstract: "", authors: ["Alice"], institutions: ["Example Lab"] }, config, { hf: { upvotes: 999 }, s2: { venue: "CVPR", citations: 999 } });
    assert.equal(scored.relevance, 0, title);
  }
  for (const title of ["LineDemo: A Multimodal Foundation Model for Digital Timetables", "RouteDemo: Transit Route Generation"]) {
    assert.ok(scorePaper({ title, abstract: "", authors: [] }, config).relevance >= MIN_RELEVANCE, title);
  }
  assert.equal(scorePaper({ title: "Editing", abstract: "transit route generation", authors: [] }, normalizeWatchConfig({ keywords: ["transit route", "transit route generation"] })).relevance, 1, "overlapping abstract terms are not independent evidence");
  assert.equal(scorePaper({ title: "Other field", authors: ["Alice"] }, normalizeWatchConfig({ authors: ["Alice"] })).relevance, 3, "explicit author-only watches still work");
});

test("adding an overlapping abstract keyword never suppresses a stronger title match", () => {
  const paper = { title: "Timetable reconstruction with stop constraints", abstract: "We study timetable generation.", authors: [] };
  const base = scorePaper(paper, normalizeWatchConfig({ keywords: ["timetable"] }));
  const expanded = scorePaper(paper, normalizeWatchConfig({ keywords: ["timetable", "timetable generation"] }));
  assert.equal(base.relevance, 3);
  assert.equal(expanded.relevance, base.relevance);
  assert.deepEqual(expanded.reasons, ["标题含「timetable」"]);
});

test("community cache preserves author and full-abstract relevance from discovery to Trends", async (t) => {
  memoryFiles(t, configFiles({ keywords: [], authors: ["Alice"] }));
  const papers = [
    { id: "2610.00021", title: "Control policies", summary: "A study.", authors: [{ name: "Alice" }], upvotes: 4 },
    { id: "2610.00022", title: "Planning methods", summary: `${"Context. ".repeat(100)}transit route design with timetable reconstruction.`, authors: [{ name: "Bob" }], upvotes: 3 }
  ];
  await runWatch([ROOT], { env, now: NOW, ...clock(), get: retrieval({ hf: { status: 200, body: JSON.stringify(papers.map((paper) => ({ paper }))) } }) });
  const actions = createDashboardActions({ env });
  assert.deepEqual(actions.readTrends({ now: NOW }).hot.map(({ id }) => id), ["2610.00021"]);
  actions.saveWatchConfig({ root: ROOT, config: { keywords: ["transit route", "timetable reconstruction"], authors: [] } });
  const hot = actions.readTrends({ now: NOW }).hot;
  assert.deepEqual(hot.map(({ id }) => id), ["2610.00022"]);
  assert.ok(hot[0].abstract.length > 600);
  assert.equal(scorePaper(hot[0], normalizeWatchConfig({ keywords: ["transit route", "timetable reconstruction"] })).relevance, 2);
});

test("failed retrieval preserves successful backfill watermark and never writes a no-papers claim", async (t) => {
  const lastRun = "2026-10-01T12:00:00Z";
  const files = memoryFiles(t, configFiles({ source: "draft" }, {
    [`${WATCH}/state.json`]: JSON.stringify({ lastRun, seen: [] }),
    [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastRun, lastRunDate: "2026-10-01" })
  }));
  const failed = await runWatch([ROOT], { env, now: NOW, ...clock(), get: retrieval({ arxiv: { status: 429, body: "arxiv quota" } }) });
  assert.equal(failed.results[0].status, "failed");
  assert.equal(failed.lastRun, lastRun);
  assert.equal(failed.lastRunDate, null);
  assert.equal(readWatchState(ROOT).lastRun, lastRun);
  assert.equal(readWatchState(ROOT).lastAttempt, new Date(NOW).toISOString());
  assert.match(failed.results[0].guidance, /自动初稿/u);
  assert.equal(failed.results[0].drafted, false);
  const markdown = [...files.entries()].find(([name]) => /watch\/\d{4}-\d{2}-\d{2}\.md$/u.test(name))[1];
  assert.match(markdown, /检索未完成/u);
  assert.doesNotMatch(markdown, /今天没有新的相关论文/u);
  const recovered = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get: retrieval({ arxiv: { status: 200, body: feed(undefined, "2610.00002", "2026-10-05T00:00:00Z") } }) });
  assert.equal(recovered.results[0].status, "done");
  assert.equal(recovered.results[0].found, 1, "retry still covers papers older than the ordinary lookback");
  assert.match(recovered.results[0].notes.join(" "), /Semantic Scholar 429.*shared quota/u);
});

test("partial source failure keeps discovered papers but does not mark retrieval complete", async (t) => {
  memoryFiles(t, configFiles({ seedPapers: ["W123"] }));
  const state = await runWatch([ROOT], { env, now: NOW, ...clock(), get: retrieval() });
  assert.equal(state.results[0].status, "partial");
  assert.equal(state.results[0].found, 1);
  assert.equal(readWatchDigests(ROOT)[0].items.length, 1);
  assert.equal(readWatchState(ROOT).lastRun, null);
  assert.match(state.results[0].notes.join(" "), /OpenAlex 503.*upstream unavailable/u);
});

test("watch drafts select recent numbers before reading stage files, excluding the stopped mainline", (t) => {
  const research = `${ROOT}/.dove/research`;
  const files = memoryFiles(t, {
    [`${research}/IDENTITY.md`]: "Previous mainline: 旧主线到第 2 轮\n",
    [`${research}/rounds/002-stage4a-result.md`]: "arXiv:2610.00001",
    [`${research}/rounds/3-brief.md`]: "arXiv:2610.00002",
    [`${research}/rounds/010-stage4b-brief.md`]: "arXiv:2610.00003"
  });
  for (let index = 1; index <= 41; index++) files.set(`${research}/rounds/010-stage4a-${index}-result.md`, "arXiv:2610.00004");
  assert.deepEqual(draftWatchConfig(ROOT).seedPapers.sort(), ["2610.00002", "2610.00003", "2610.00004"]);
  for (let number = 11; number <= 49; number++) files.set(`${research}/rounds/${number}-brief.md`, "new record");
  assert.deepEqual(draftWatchConfig(ROOT).seedPapers.sort(), ["2610.00003", "2610.00004"]);
});

test("impact parsing reads standalone and long historical briefs, with explicit labels rather than reason keywords", (t) => {
  memoryFiles(t, {
    [`${ROOT}/.dove/research/rounds/004-brief.md`]: `${"long old brief\n".repeat(6000)}- 2610.00001 | 撞题 | older judgement\n- 2610.00002 | 无关 | 不是撞题或新基线\n`,
    [`${WATCH}/impact-2026-10-14.md`]: "- 2610.00001 | 新基线 | earlier\n",
    [`${WATCH}/impact-2026-10-15.md`]: "- 2610.00001 | 可借用 | 不算撞题\n| hep-th/9901001 | 无关 | 不是新基线 |\n- W123 | 新基线 | baseline\n"
  });
  const impacts = parsePaperImpacts(ROOT);
  assert.equal(impacts["2610.00001"].impact, "borrow");
  assert.equal(impacts["2610.00001"].file, "watch/impact-2026-10-15.md");
  assert.equal(impacts["2610.00002"].impact, "irrelevant");
  assert.equal(impacts["hep-th/9901001"].impact, "irrelevant");
  assert.equal(impacts.W123.impact, "baseline");
});

test("shared impact line parser accepts only exact labels and preserves links, fullwidth cells and escaped pipes", () => {
  for (const [label, impact] of [["撞题", "overlap"], ["新基线", "baseline"], ["可借用", "borrow"], ["无关", "irrelevant"]]) {
    const parsed = parsePaperImpactLine(`1. | [\`arXiv:2610.00001v3\`](https://arxiv.org/abs/2610.00001) ｜ **${label}** ｜ [理由](https://example.invalid/a) A \\| B ｜ 方向 ｜ 中文一句话 |`);
    assert.equal(parsed.id, "2610.00001");
    assert.equal(parsed.impact, impact);
    assert.equal(parsed.note, "[理由](https://example.invalid/a) A | B");
    assert.equal(parsed.direction, "方向");
    assert.equal(parsed.line, "中文一句话");
    assert.equal(parsePaperImpactLine(`- 2610.00001 | ${label} |`).impact, impact);
    assert.equal(parsePaperImpactLine(`2610.00001 | ${label} | 裸编号正式判断`).impact, impact);
    assert.equal(parsePaperImpactLine(`2610.00001 | ${label}？待核实 | 裸编号待定判断`).impact, null);
    for (const uncertain of [`${label}？待核实`, `${label}?`, `${label}（暂定）`, `${label}/未知`, "未知"]) {
      assert.equal(parsePaperImpactLine(`- 2610.00001 | ${uncertain} | 不应消费为正式判断`).impact, null);
    }
  }
  assert.equal(parsePaperImpactLine("| 编号 | 判断 | 理由 |"), null);
  assert.equal(parsePaperImpactLine("- 2610.00001 | 无关 | 理由\n下一行"), null);
  assert.equal(parsePaperImpactLine(String.raw`- W123 | 可借用 | A \\| 方向 | 一句话`).note, "A \\");
});

test("new uncertain and unknown impact rows reopen older formal judgments as pending", (t) => {
  const entries = configFiles({}, {
    [`${ROOT}/.dove/research/rounds/001-brief.md`]: "- 2610.00001 | 无关 | 旧判断\n- 2610.00002 | 新基线 | 旧判断\n- 2610.00003 | 可借用 | 旧判断\n",
    [`${WATCH}/impact-2026-10-14.md`]: "- 2610.00001 | 撞题 | 中间判断\n",
    [`${WATCH}/impact-2026-10-15.md`]: "2610.00001 | 无关？待核实 | 重新核对\n- 2610.00002 | 未知 | 暂无结论\n- 2610.00003 | 无关 | 已核实\n"
  });
  for (let day = 10; day <= 13; day += 1) entries[`${WATCH}/2026-10-${day}.json`] = JSON.stringify({ date: `2026-10-${day}`, items: [{ id: "2610.00001" }, { id: "2610.00002" }, { id: "2610.00003" }] });
  memoryFiles(t, entries);
  const impacts = parsePaperImpacts(ROOT);
  assert.deepEqual(Object.keys(impacts), ["2610.00003"]);
  assert.equal(impacts["2610.00003"].impact, "irrelevant");
  assert.deepEqual(createDashboardActions({ env }).readWatch({ root: ROOT }).pending.map(({ id }) => id), ["2610.00001", "2610.00002"]);
});

test("Trends excludes irrelevant per project without mixing another project's non-exclusion with relevance", (t) => {
  const other = "/memory/dove/robotics";
  const otherWatch = `${other}/.dove/research/watch`;
  const papers = [
    { id: "2610.00001", title: "Transit route generation", score: 100 },
    { id: "2610.00002", title: "Transit route and robotics", score: 99 },
    { id: "2610.00003", title: "Transit route reconstruction", score: 98 },
    { id: "2610.00004", title: "Transit route and robotics control", score: 97 }
  ];
  memoryFiles(t, configFiles({}, {
    [`${GLOBAL}/projects.json`]: JSON.stringify({ revision: 1, projects: [ROOT, other] }),
    [`${GLOBAL}/watch-hot.json`]: JSON.stringify({ papers }),
    [`${WATCH}/2026-10-15.json`]: JSON.stringify({ date: "2026-10-15", items: papers }),
    [`${WATCH}/impact-2026-10-14.md`]: "- 2610.00003 | 无关 | 旧判断\n",
    [`${WATCH}/impact-2026-10-15.md`]: "- 2610.00001 | 无关 | 本项目无关\n- 2610.00002 | 无关 | 本项目无关\n- 2610.00003 | 无关？待核实 | 重开判断\n- 2610.00004 | 无关 | 双项目无关\n",
    [`${otherWatch}/config.json`]: JSON.stringify(normalizeWatchConfig({ keywords: ["robotics"] })),
    [`${otherWatch}/2026-10-15.json`]: JSON.stringify({ date: "2026-10-15", items: [{ ...papers[1], score: 7 }, papers[3]] }),
    [`${otherWatch}/impact-2026-10-15.md`]: "- 2610.00001 | 可借用 | 不能替代本项目的相关性\n- 2610.00002 | 新基线 | 另一项目可用\n- 2610.00004 | 无关 | 双项目无关\n"
  }));
  const trends = createDashboardActions({ env }).readTrends({ now: NOW });
  assert.deepEqual(trends.hot.map(({ id }) => id), ["2610.00002", "2610.00003"]);
  assert.deepEqual(trends.top.map(({ id }) => id), ["2610.00002", "2610.00003"]);
  assert.deepEqual(trends.top[0].projects, ["robotics"]);
  assert.equal(trends.top[0].score, 7, "the excluded project's higher score must not leak into the retained project");
  assert.deepEqual(trends.top[0].impacts.map(({ project, impact }) => [project, impact]), [["robotics", "baseline"]]);
});

test("panel exposes old unjudged papers, independent scans and persistent draft guidance without rounds", async (t) => {
  const entries = configFiles({ source: "draft" });
  for (let day = 1; day <= 5; day += 1) entries[`${WATCH}/2026-10-0${day}.json`] = JSON.stringify({ date: `2026-10-0${day}`, items: [{ id: `2610.0000${day}` }], notes: [] });
  entries[`${WATCH}/impact-2026-10-06.md`] = "- 2610.00001 | 无关 | unrelated\n";
  entries[`${WATCH}/scan-2026-10-01.md`] = "# standalone scan";
  memoryFiles(t, entries);
  const actions = createDashboardActions({ env, run: async () => {} });
  const view = actions.readWatch({ root: ROOT, now: NOW });
  assert.equal(view.scan.date, "2026-10-01");
  assert.equal(view.scanDue, true);
  assert.deepEqual(view.pending.map((paper) => paper.id), ["2610.00002"]);
  assert.match(view.guidance, /source: mentor/u);
  assert.equal(actions.runWatch({ root: ROOT }).guidance[0].root, ROOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(actions.runWatch().guidance[0].root, ROOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(watchScanDue({ date: "2026-10-14" }, NOW), false);
});

test("community trends use the same substantive relevance threshold", (t) => {
  memoryFiles(t, configFiles({ keywords: ["image editing", "single image", "transit route"] }, {
    [`${GLOBAL}/watch-hot.json`]: JSON.stringify({ papers: [
      { id: "2610.00001", title: "Image Editing from a Single Image", abstract: "", upvotes: 999 },
      { id: "2610.00002", title: "RouteDemo: Transit Route Generation", abstract: "", upvotes: 4 }
    ] })
  }));
  const trends = createDashboardActions({ env }).readTrends({ now: NOW });
  assert.deepEqual(trends.hot.map((paper) => paper.id), ["2610.00002"]);
  assert.equal(trends.scans[0].due, true);
});

test("scheduler retries failed work after an hour, not every tick or as a completed day", async (t) => {
  const current = new Date(2026, 9, 15, 12);
  const files = memoryFiles(t, configFiles({}, {
    [`${GLOBAL}/watch-state.json`]: JSON.stringify({ lastAttempt: new Date(current.getTime() - 1800000).toISOString(), lastRunDate: null }),
    [`${WATCH}/state.json`]: JSON.stringify({ status: "failed", lastRun: null })
  }));
  const calls = [];
  const actions = createDashboardActions({ env, run: async (roots) => calls.push(roots), refreshOriginals: async () => {} });
  clearInterval(actions.startScheduler({ now: () => current, intervalMs: 1e9 }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 0);
  const later = new Date(current.getTime() + 3600000);
  clearInterval(actions.startScheduler({ now: () => later, intervalMs: 1e9 }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [[ROOT]]);
  clearInterval(actions.startScheduler({ now: () => new Date(later.getTime() + 600000), intervalMs: 1e9 }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  files.set(`${WATCH}/state.json`, JSON.stringify({ status: "done", lastRun: later.toISOString() }));
  clearInterval(actions.startScheduler({ now: () => new Date(later.getTime() + 7200000), intervalMs: 1e9 }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
});

test("dashboard browser scripts parse in each mode without writing files", () => {
  for (const options of [{}, { canEdit: true }, { canEdit: true, canSignOut: true }]) {
    const script = renderDashboardHtml(options).split("<script>")[1].split("</script>")[0];
    assert.doesNotThrow(() => new Function(script));
  }
});

const PAPERS = `${ROOT}/.dove/research/papers`;
const selectedPaper = (id, extra = {}) => ({ id, title: `Transit route study ${id}`, abstract: "We reconstruct timetables from transit route logs.", authors: ["Alice Zhang", "Bob Li"], published: "2026-10-14T00:00:00Z", url: `https://arxiv.org/abs/${id}`, ...extra });
const digestText = (items, date = "2026-10-14") => JSON.stringify({ date, items, notes: [], status: "done" });

test("five-column impacts expose authored Chinese lines read-only and keep old three-column judgments", (t) => {
  const summary = "从车辆已经过站的记录预测下一站时刻，并用相近线路的运行时间补足缺报。";
  const files = memoryFiles(t, {
    [`${WATCH}/2026-10-14.json`]: digestText([selectedPaper("2610.00001"), selectedPaper("2610.00002"), selectedPaper("2610.00003")]),
    [`${WATCH}/impact-2026-10-15.md`]: `- 2610.00001v2 | 可借用 | 可复用 A \\| B，但不是撞题或新基线 | 公交到站预测 | ${summary}\n| 2610.00002 | 新基线 | 比较可借用部分 | 时刻表补全 | 用站报补全不规则的时刻表。 |\n- 2610.00003 | 无关 | 提到撞题，但并不相关\n`
  });
  const before = [...files];
  const impacts = parsePaperImpacts(ROOT);
  assert.equal(impacts["2610.00001"].impact, "borrow");
  assert.equal(impacts["2610.00001"].note, "可复用 A | B，但不是撞题或新基线");
  assert.equal(impacts["2610.00001"].direction, "公交到站预测");
  assert.equal(impacts["2610.00001"].line, summary);
  assert.equal(impacts["2610.00002"].impact, "baseline");
  assert.equal(impacts["2610.00002"].line, "用站报补全不规则的时刻表。");
  assert.equal(impacts["2610.00003"].impact, "irrelevant");
  assert.equal(impacts["2610.00003"].line, "");
  assert.equal(readWatchDigests(ROOT)[0].items[0].line, summary);
  assert.equal(readWatchDigests(ROOT)[0].items[2].line, "");
  assert.deepEqual(readPaperLibrary(ROOT), { papers: [] });
  assert.deepEqual([...files], before, "reading must not create a library or rewrite a digest");
});

test("explicit library accumulation groups judgments, deduplicates ids, and leaves cumulative QA untouched", (t) => {
  const qa = "# 逐问阅读\n问题一：损失函数？\n回答：见正文第 3.2 节；以后继续追加。\n";
  const files = memoryFiles(t, {
    [`${PAPERS}/2610.00001.md`]: qa,
    [`${WATCH}/2026-10-13.json`]: digestText([selectedPaper("2610.00001v2")], "2026-10-13"),
    [`${WATCH}/2026-10-14.json`]: digestText([
      selectedPaper("2610.00001"), selectedPaper("2610.00002", { venue: "CVPR", kind: "conference" }),
      selectedPaper("2610.00003"), selectedPaper("2610.00004"), selectedPaper("W5", { authors: [], published: "", url: "https://openalex.org/W5" })
    ]),
    [`${WATCH}/impact-2026-10-15.md`]: "- 2610.00001 | 可借用 | 可复用站报缺失处理 | 公交到站预测 | 从前段站报估计后续站点的到站时刻。\n- 2610.00002 | 新基线 | 同输入协议可比较 | 公交到站预测 | 从计划表和历史间隔估计到站时刻。\n- 2610.00003 | 无关 | 不满足输入限制 | 其它 | 研究不同任务。\n- W5 | 撞题 | 需用正文继续核对\n"
  });
  const library = syncPaperLibrary(ROOT);
  assert.deepEqual(library.papers.map((paper) => paper.id), ["2610.00001", "2610.00002", "W5"]);
  assert.equal(library.papers[0].line, "从前段站报估计后续站点的到站时刻。");
  assert.equal(library.papers[0].arxivId, "2610.00001");
  assert.deepEqual(library.papers[0].authors, ["Alice Zhang", "Bob Li"]);
  assert.equal(library.papers[0].date, "2026-10-14");
  assert.equal(library.papers[1].venue, "CVPR");
  const missing = library.papers[2];
  assert.deepEqual(missing.authors, []);
  for (const field of ["date", "venue", "arxivId"]) assert.equal(missing[field], null);
  assert.equal(missing.line, "");
  assert.equal(missing.direction, "");
  const groups = groupPaperLibrary(library.papers);
  assert.equal(groups.find((group) => group.direction === "公交到站预测").papers.length, 2);
  assert.equal(groups.find((group) => group.direction === "待归类").papers[0].id, "W5");
  const markdown = files.get(`${PAPERS}/library.md`);
  assert.match(markdown, /## 公交到站预测/u);
  assert.match(markdown, /从前段站报估计后续站点的到站时刻。/u);
  assert.match(markdown, /不代表读过全文/u);
  assert.match(markdown, /中文一句话待据摘要补充/u);
  assert.equal(files.get(`${PAPERS}/2610.00001.md`), qa);
  assert.deepEqual(JSON.parse(files.get(`${PAPERS}/library.json`)), library);
  const before = [...files];
  assert.deepEqual(syncPaperLibrary(ROOT), library);
  assert.deepEqual([...files], before, "repeat accumulation is idempotent");
  files.delete(`${WATCH}/2026-10-13.json`);
  files.delete(`${WATCH}/2026-10-14.json`);
  files.set(`${WATCH}/impact-2026-10-16.md`, "- 2610.00001 | 新基线 | 重分类 | 时刻表补全 | 根据班次间隔推算缺失的发车时间。\n- 2610.00002 | 无关 | 只涉及站名翻译\n");
  const later = syncPaperLibrary(ROOT);
  assert.deepEqual(later.papers.map((paper) => paper.id), ["2610.00001", "W5"], "accumulated metadata survives pruned digests; latest exclusions win");
  assert.equal(later.papers[0].direction, "时刻表补全");
  assert.equal(later.papers[0].line, "根据班次间隔推算缺失的发车时间。");
  assert.equal(later.papers[0].impact, "baseline");
  assert.equal(files.get(`${PAPERS}/2610.00001.md`), qa);
});

test("BibTeX and Markdown exports are pure and use only known bibliographic metadata", (t) => {
  const files = memoryFiles(t);
  const papers = [
    { id: "2401.00001", arxivId: "2401.00001", kind: "arxiv", title: "A & B: 50% Route_Study", authors: ["Alice Zhang", "Bob Li"], date: "2024-01-02", url: "https://arxiv.org/abs/2401.00001", direction: "线路", impact: "borrow" },
    { id: "W2", kind: "conference", title: "Conference study", authors: ["Carol"], venue: "ICML 2025", date: null, url: "https://openreview.net/forum?id=example_paper&ref=known", direction: "线路", impact: "baseline" },
    { id: "W3", kind: "journal", title: "Journal study", venue: "Known Journal", date: "2023-05-06", impact: "overlap" },
    { id: "W4", title: "Unknown type", venue: "Known venue", impact: "borrow" },
    { id: "2610.00005", arxivId: "2610.00005", title: "Unknown metadata", authors: [], impact: "borrow" }
  ];
  const before = JSON.stringify(papers);
  const bibtex = exportPaperBibtex([...papers, papers[0]]);
  assert.equal((bibtex.match(/^@/gmu) ?? []).length, 5);
  assert.match(bibtex, /@misc\{dove:2401\.00001/u);
  assert.ok(bibtex.includes("title = {A \\& B: 50\\% Route\\_Study}"));
  assert.match(bibtex, /author = \{Alice Zhang and Bob Li\}/u);
  assert.match(bibtex, /eprint = \{2401\.00001\}/u);
  assert.match(bibtex, /archivePrefix = \{arXiv\}/u);
  assert.ok(bibtex.includes("url = {https://openreview.net/forum?id=example_paper&ref=known}"));
  assert.match(bibtex, /@inproceedings\{dove:W2,[\s\S]*?booktitle = \{ICML 2025\}/u);
  assert.doesNotMatch(bibtex.split("\n\n")[1], /year =/u, "a venue's year is not an independently known publication date");
  assert.match(bibtex, /@article\{dove:W3,[\s\S]*?journal = \{Known Journal\}/u);
  const unknownVenue = bibtex.split("\n\n")[3];
  assert.match(unknownVenue, /@misc/u);
  assert.doesNotMatch(unknownVenue, /author =|year =|booktitle =|journal =/u);
  const unknown = bibtex.split("\n\n")[4];
  assert.doesNotMatch(unknown, /author =|year =|booktitle =|journal =|url =/u);
  groupPaperLibrary(papers);
  renderPaperLibrary(papers);
  assert.equal(JSON.stringify(papers), before);
  assert.equal(files.size, 0);
});

test("next watch run syncs saved impact lines while discovery never manufactures a Chinese summary", async (t) => {
  const files = memoryFiles(t, configFiles());
  const get = retrieval({ s2: { status: 200, body: "[]" } });
  await runWatch([ROOT], { env, now: NOW, ...clock(), get });
  assert.equal(readWatchDigests(ROOT)[0].items[0].line, "");
  assert.equal(files.has(`${PAPERS}/library.json`), false, "unjudged discoveries do not enter the library");
  assert.ok(files.get(`${WATCH}/2026-10-15.md`).includes("- 一句话（据摘要）：未记录"), "the digest reports missing summary data");
  files.set(`${WATCH}/impact-2026-10-15.md`, "- 2610.00001 | 可借用 | 站间用时可借用 | 公交到站预测 | 利用站间耗时估算每一站的到站时刻。\n");
  const before = [...files];
  assert.equal(readWatchDigests(ROOT)[0].items[0].line, "利用站间耗时估算每一站的到站时刻。");
  assert.deepEqual([...files], before);
  const state = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get });
  assert.equal(state.results[0].found, 0);
  assert.equal(readPaperLibrary(ROOT).papers[0].line, "利用站间耗时估算每一站的到站时刻。");
  const digest = JSON.parse(files.get(`${WATCH}/2026-10-15.json`));
  assert.equal(digest.items.length, 1);
  assert.equal(digest.items[0].line, "利用站间耗时估算每一站的到站时刻。");
  assert.match(files.get(`${WATCH}/2026-10-15.md`), /一句话（据摘要）：利用站间耗时估算每一站的到站时刻。/u);
});

test("community discovery does not turn a push date into an unknown publication date", async () => {
  const result = await fetchHuggingFaceDaily(1, { now: NOW, get: async () => ({ status: 200, body: JSON.stringify([{ publishedAt: "2026-10-15", paper: { id: "2610.00001", title: "Transit route reconstruction" } }]) }) });
  assert.equal(result.papers.get("2610.00001").published, "");
});

function olderRetrieval({ count = 8, recent = pageFeed(), olderStatus = 200, openalexStatus = 200, cited = true } = {}) {
  const calls = [];
  const older = Array.from({ length: count }, (_, index) => entry("Transit route reconstruction", `2401.${String(index + 1).padStart(5, "0")}`, "2024-01-02T00:00:00Z"));
  older.push(entry("Unrelated but very famous robotics", "2401.99999", "2024-01-02T00:00:00Z").replace("Timetable reconstruction and transit route generation.", "Robots walk."));
  return { calls, get: async (url, options = {}) => {
    calls.push(url);
    if (url.includes("arxiv.org")) {
      const search = new URL(url).searchParams;
      assert.match(search.get("search_query"), /submittedDate:\[\d{12} TO \d{12}\]/u);
      if (search.get("sortBy") === "relevance") {
        assert.equal(search.get("start"), "0");
        return { status: olderStatus, body: pageFeed(older) };
      }
      assert.equal(search.get("sortBy"), "submittedDate");
      return typeof recent === "string" ? { status: 200, body: recent } : recent;
    }
    if (url.includes("openalex.org")) {
      assert.equal(new URL(url).searchParams.get("sort"), "cited_by_count:desc");
      assert.match(new URL(url).searchParams.get("filter"), /to_publication_date:/u);
      return { ...openAlexPage(), status: openalexStatus };
    }
    if (url.includes("huggingface.co")) return { status: 200, body: "[]" };
    if (url.includes("semanticscholar.org")) return { status: 200, body: JSON.stringify(JSON.parse(options.body).ids.map((id) => ({ externalIds: { ArXiv: id.slice(6) }, citationCount: cited ? 100 : 0 }))) };
    throw new Error(`Unexpected request: ${url}`);
  } };
}

test("older supplement is opt-in, bounded, relevance-gated and deduplicated across runs", async (t) => {
  assert.equal(normalizeGlobalWatchSettings().supplementOlder, false);
  assert.equal(normalizeGlobalWatchSettings({ supplementOlder: "true" }).supplementOlder, false);
  assert.equal(normalizeGlobalWatchSettings({ supplementOlder: true }).supplementOlder, true);
  const files = memoryFiles(t, configFiles());
  const { get, calls } = olderRetrieval();
  const options = { env, now: NOW, ...clock(), get };
  await runWatch([ROOT], options);
  assert.equal(calls.some((url) => url.includes("openalex.org") || url.includes("sortBy=relevance")), false);
  assert.equal(readWatchDigests(ROOT)[0].items.length, 0);
  files.set(`${GLOBAL}/watch.json`, JSON.stringify({ lookbackDays: 1, supplementOlder: true }));
  files.set(`${WATCH}/state.json`, JSON.stringify({ seen: ["2401.00001"] }));
  const filled = await runWatch([ROOT], { ...options, now: NOW + 3600000 });
  assert.equal(filled.results[0].found, 5);
  const items = readWatchDigests(ROOT)[0].items;
  assert.equal(items.length, 5);
  assert.ok(items.every((item) => item.supplement && item.relevance >= MIN_RELEVANCE && item.line === ""));
  assert.ok(items.every((item) => !["2401.00001", "2401.99999"].includes(item.id)));
  assert.equal(new Set(readWatchState(ROOT).seen).size, 6);
  assert.match(files.get(`${WATCH}/2026-10-15.md`), /较早论文补充/u);
  const oldCalls = calls.filter((url) => url.includes("sortBy=relevance")).length;
  await runWatch([ROOT], { ...options, now: NOW + 7200000 });
  assert.equal(calls.filter((url) => url.includes("sortBy=relevance")).length, oldCalls, "one day's supplement stays capped across retries");
  const nextDay = await runWatch([ROOT], { ...options, now: NOW + 86400000 });
  assert.equal(nextDay.results[0].found, 2, "do not fill three slots by weakening relevance or repeating papers");
  assert.ok(readWatchDigests(ROOT)[0].items.every((paper) => !items.some((old) => old.id === paper.id)));
  assert.equal(readWatchState(ROOT).seen.length, 8);
});

test("supplement never substitutes for failed discovery or crowds out new papers", async (t) => {
  const files = memoryFiles(t, configFiles({}, { [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1, supplementOlder: true }) }));
  for (const recent of [{ status: 503, body: "unavailable" }, feed()]) {
    const { calls, get } = olderRetrieval({ recent });
    const state = await runWatch([ROOT], { env, now: NOW, ...clock(), get });
    assert.equal(calls.some((url) => url.includes("sortBy=relevance") || url.includes("openalex.org")), false);
    if (typeof recent !== "string") {
      assert.equal(state.results[0].status, "failed");
      assert.doesNotMatch(files.get(`${WATCH}/2026-10-15.md`), /没有发现新的相关论文/u);
    } else assert.equal(state.results[0].found, 1);
  }
  const { calls, get } = olderRetrieval();
  await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get });
  assert.equal(calls.some((url) => url.includes("sortBy=relevance")), false, "an empty rerun is not an empty day");
});

test("older search failures stay incomplete and uncorroborated old papers do not fill a quota", async (t) => {
  const files = memoryFiles(t, configFiles({}, { [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1, supplementOlder: true }) }));
  const failed = olderRetrieval({ olderStatus: 503, openalexStatus: 503 });
  const state = await runWatch([ROOT], { env, now: NOW, ...clock(), get: failed.get });
  assert.equal(state.results[0].status, "partial");
  assert.equal(state.results[0].found, 0);
  assert.match(files.get(`${WATCH}/2026-10-15.md`), /检索未完成/u);
  assert.doesNotMatch(files.get(`${WATCH}/2026-10-15.md`), /没有发现新的相关论文/u);
  const uncorroborated = olderRetrieval({ cited: false });
  const result = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get: uncorroborated.get });
  assert.equal(result.results[0].status, "done");
  assert.equal(result.results[0].found, 0);
  assert.equal(readWatchState(ROOT).seen.length, 0);
});

test("seen ledger retains earlier pushes beyond the former 5000-item cap", async (t) => {
  const seen = Array.from({ length: 5001 }, (_, index) => `W${index + 1}`);
  memoryFiles(t, configFiles({}, { [`${WATCH}/state.json`]: JSON.stringify({ seen }) }));
  await runWatch([ROOT], { env, now: NOW, ...clock(), get: retrieval() });
  assert.equal(readWatchState(ROOT).seen.length, 5002);
  assert.ok(readWatchState(ROOT).seen.includes("W5001"));
});

test("no executable configured query is not successful empty discovery and cannot trigger supplementation", async (t) => {
  const files = memoryFiles(t, configFiles({ keywords: [], authors: ['"'] }, { [`${GLOBAL}/watch.json`]: JSON.stringify({ lookbackDays: 1, supplementOlder: true }) }));
  const calls = [];
  const state = await runWatch([ROOT], { env, now: NOW, ...clock(), get: async (url) => {
    calls.push(url);
    assert.ok(url.includes("huggingface.co"), "no arXiv query or supplement should run");
    return { status: 200, body: "[]" };
  } });
  assert.equal(state.results[0].status, "failed");
  assert.equal(state.results[0].found, 0);
  assert.equal(calls.length, 1);
  assert.match(files.get(`${WATCH}/2026-10-15.md`), /检索未完成/u);
  assert.doesNotMatch(files.get(`${WATCH}/2026-10-15.md`), /没有发现新的相关论文/u);
});

test("dated old HF picks enter only opted-in supplements, never masquerade as new papers", async (t) => {
  const files = memoryFiles(t, configFiles());
  const older = olderRetrieval({ count: 0 });
  const get = (url, options) => url.includes("huggingface.co")
    ? Promise.resolve({ status: 200, body: JSON.stringify([{ paper: { id: "2402.00001", title: "Transit route reconstruction", publishedAt: "2024-02-02T00:00:00Z", upvotes: 10 } }]) })
    : older.get(url, options);
  await runWatch([ROOT], { env, now: NOW, ...clock(), get });
  assert.equal(readWatchDigests(ROOT)[0].items.length, 0);
  files.set(`${GLOBAL}/watch.json`, JSON.stringify({ lookbackDays: 1, supplementOlder: true }));
  const state = await runWatch([ROOT], { env, now: NOW + 3600000, ...clock(), get });
  assert.equal(state.results[0].found, 1);
  const item = readWatchDigests(ROOT)[0].items[0];
  assert.equal(item.id, "2402.00001");
  assert.equal(item.supplement, true);
  assert.equal(item.published, "2024-02-02T00:00:00Z");
});
