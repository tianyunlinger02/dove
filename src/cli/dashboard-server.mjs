import crypto from "node:crypto";
import http from "node:http";
import { DASHBOARD_CSS } from "./dashboard-style.mjs";

// Local web view of registered projects; reads never update research. Binds to loopback by
// default; reach it from another machine with an SSH tunnel, or put it behind
// a public tunnel with a password so every page and API request is checked.
export const DEFAULT_DASHBOARD_PORT = 7788;
export const DEFAULT_DASHBOARD_BIND = "127.0.0.1";
const SESSION_COOKIE = "dove_dashboard";
const SESSION_MAX_AGE = 30 * 24 * 3600;
const MAX_LOGIN_BODY = 4096;

// The session value is derived from the password, so a restart keeps people
// signed in and changing the password signs everyone out.
function sessionValue(password) {
  return crypto.createHmac("sha256", password).update("dove-dashboard-session").digest("base64url");
}

function sameSecret(left, right) {
  const a = crypto.createHash("sha256").update(String(left)).digest();
  const b = crypto.createHash("sha256").update(String(right)).digest();
  return crypto.timingSafeEqual(a, b);
}

function readCookie(request, name) {
  for (const part of String(request.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function cookieAttributes(request, maxAge) {
  const secure = request.headers["x-forwarded-proto"] === "https" || Boolean(request.socket.encrypted);
  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

const MAX_ACTION_BODY = 1024 * 1024;
const SETTINGS_ACTIONS = new Set(["addProject", "removeProject", "syncProjects", "saveWatchConfig", "saveWatchGlobal", "saveS2Key", "runWatch", "draftWatchConfig", "startTopics", "syncPaperLibrary", "saveHostSettings", "saveFigureSettings"]);

function sendJson(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

// Settings changes arrive as one JSON action. They need a signed-in session
// (when a password is set) and the x-dove-request header, which a cross-site
// form cannot send.
export function createDashboardServer({ collect, listRoots, readDocument, password = null, actions = null }) {
  let currentPassword = password || null;
  const session = () => (currentPassword ? sessionValue(currentPassword) : null);
  const signedIn = (request) => !currentPassword || sameSecret(readCookie(request, SESSION_COOKIE) ?? "", session());
  const knownRoot = (root) => typeof root === "string" && (listRoots?.() ?? []).includes(root);
  const handle = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (currentPassword && request.method === "POST" && url.pathname === "/login") {
      let supplied = "";
      try {
        supplied = new URLSearchParams(await readBody(request, MAX_LOGIN_BODY)).get("password") ?? "";
      } catch {
        response.writeHead(413).end();
        return;
      }
      if (sameSecret(supplied, currentPassword)) {
        response.writeHead(303, { location: "/", "set-cookie": `${SESSION_COOKIE}=${session()}; ${cookieAttributes(request, SESSION_MAX_AGE)}` }).end();
      } else {
        setTimeout(() => response.writeHead(303, { location: "/?failed=1" }).end(), 800);
      }
      return;
    }
    if (currentPassword && request.method === "POST" && url.pathname === "/logout") {
      response.writeHead(303, { location: "/", "set-cookie": `${SESSION_COOKIE}=; ${cookieAttributes(request, 0)}` }).end();
      return;
    }
    if (!signedIn(request)) {
      if (request.method === "GET" && url.pathname === "/") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        response.end(renderLoginHtml(url.searchParams.has("failed")));
      } else {
        response.writeHead(401, { "cache-control": "no-store" }).end();
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/action" && actions) {
      if (request.headers["x-dove-request"] !== "1") {
        response.writeHead(403).end();
        return;
      }
      let action;
      try {
        action = JSON.parse(await readBody(request, MAX_ACTION_BODY));
      } catch {
        sendJson(response, 400, { error: "请求格式不对" });
        return;
      }
      if (action?.root !== undefined && !knownRoot(action.root) && action.type !== "addProject") {
        sendJson(response, 404, { error: "未登记的项目" });
        return;
      }
      try {
        if (action?.type === "changePassword") {
          const next = String(action.password ?? "").trim();
          if (next.length < 8) throw new Error("新密码至少 8 位");
          await actions.changePassword(next);
          currentPassword = next;
          response.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": `${SESSION_COOKIE}=${session()}; ${cookieAttributes(request, SESSION_MAX_AGE)}` });
          response.end(JSON.stringify({ ok: true }));
          return;
        }
        if (!SETTINGS_ACTIONS.has(action?.type) || typeof actions[action.type] !== "function") throw new Error("不支持的操作");
        sendJson(response, 200, { ok: true, result: await actions[action.type](action) });
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405, { allow: "GET" }).end();
      return;
    }
    if (url.pathname === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(renderDashboardHtml({ canSignOut: Boolean(currentPassword), canEdit: Boolean(actions) }));
      return;
    }
    try {
      if (url.pathname === "/api/dashboard") {
        // The CLI's --json record inventory is not a browser payload. Send only
        // the dated presentation and the short, typed current-record summary.
        const { generatedAt, version, projects = [] } = collect();
        sendJson(response, 200, { generatedAt, version, projects: projects.map(({ root, name, recordStatus, plain, history, frameworkPlain }) =>
          ({ root, name, recordStatus, plain, history, frameworkPlain })) });
        return;
      }
      if (url.pathname === "/api/settings" && actions) {
        sendJson(response, 200, await actions.getSettings({ passwordSet: Boolean(currentPassword) }));
        return;
      }
      if (url.pathname === "/api/topics" && actions) {
        sendJson(response, 200, await actions.readTopicsOverview());
        return;
      }
      if (url.pathname === "/api/trends" && actions) {
        sendJson(response, 200, await actions.readTrends());
        return;
      }
      if (url.pathname === "/api/experience" && actions) {
        sendJson(response, 200, await actions.readExperience());
        return;
      }
      if (url.pathname === "/api/corrections" && actions) {
        sendJson(response, 200, await actions.readCorrections());
        return;
      }
      if (url.pathname === "/api/library" && actions) {
        const root = url.searchParams.get("project");
        if (!knownRoot(root)) { response.writeHead(404).end(); return; }
        const format = url.searchParams.get("format") || "json";
        if (!["json", "md", "bib"].includes(format)) { sendJson(response, 400, { error: "不支持的文献库格式" }); return; }
        const result = await actions.readLibrary({ root, format });
        if (format === "json") {
          response.setHeader("content-disposition", 'attachment; filename="dove-library.json"');
          sendJson(response, 200, result);
        }
        else {
          response.writeHead(200, { "content-type": `${format === "bib" ? "application/x-bibtex" : "text/markdown"}; charset=utf-8`, "content-disposition": `attachment; filename="dove-library.${format}"`, "cache-control": "no-store" });
          response.end(result);
        }
        return;
      }
      if (url.pathname === "/api/watch" && actions) {
        const root = url.searchParams.get("project");
        if (!knownRoot(root)) {
          response.writeHead(404).end();
          return;
        }
        sendJson(response, 200, await actions.readWatch({ root }));
        return;
      }
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (url.pathname === "/api/doc") {
      const root = url.searchParams.get("project");
      const doc = knownRoot(root) ? readDocument(root, url.searchParams.get("name")) : null;
      if (!doc) {
        response.writeHead(404).end();
        return;
      }
      sendJson(response, 200, doc);
      return;
    }
    response.writeHead(404).end();
  };
  // One malformed request answers 400 instead of taking the dashboard and its scheduler down.
  return http.createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(400, { "cache-control": "no-store" });
      response.end();
    });
  });
}

export function startDashboardServer({ collect, listRoots, readDocument, password = null, actions = null, bind = DEFAULT_DASHBOARD_BIND, port = DEFAULT_DASHBOARD_PORT }) {
  const server = createDashboardServer({ collect, listRoots, readDocument, password, actions });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, bind, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

export function renderPaperCard(it, judge = null) {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const line = judge?.line || it.line;
  const details = [it.id, String(it.published || it.date || "").slice(0, 10), it.venue, (it.authors || []).join("、")].filter(Boolean);
  return '<div class="paper"><a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a><div class="takeaway">' + esc(line || "暂无中文概述，可展开原摘要。") + '</div><div class="why">' + esc(details.join(" · ")) + (it.supplement ? " · 较早论文补充" : "") + (it.code && String(it.code).startsWith("http") ? ' · <a href="' + esc(it.code) + '" target="_blank" rel="noopener">代码/主页</a>' : "") + '</div>' + (judge ? '<div class="judge">影响判断（' + esc(judge.file || judge.round) + '）：' + esc(judge.note) + '</div>' : "") + '<details class="abs"><summary>论文摘要与筛选依据</summary>' + esc(it.abstract || "未取得摘要") + '<div class="why">' + esc((it.reasons || []).join("；")) + '</div></details></div>';
}

export function renderLoginHtml(failed = false) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dove 科研面板</title>
<style>
${DASHBOARD_CSS}
</style>
</head>
<body class="login">
<form class="login-form" method="post" action="/login">
  <h1>🕊 Dove 科研面板</h1>
  <p>请输入访问密码</p>
  <input type="password" name="password" autocomplete="current-password" autofocus required aria-label="访问密码">
  <button type="submit">登录</button>
  ${failed ? '<div class="bad">密码不对，请重试。</div>' : ""}
</form>
</body>
</html>
`;
}

export function renderDashboardHtml({ canSignOut = false, canEdit = false } = {}) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dove 科研面板</title>
<style>
${DASHBOARD_CSS}
</style>
</head>
<body>
<header class="top">
  <span class="brand">🕊 Dove 科研面板</span>
  ${canEdit ? '<nav class="tabsnav" aria-label="面板区域"><button id="navProjects" class="on" type="button">总控首页</button><button id="navTrends" type="button">动态</button><button id="navTopics" type="button">选题</button><button id="navExperience" type="button">经验</button><button id="navCorrections" type="button">纠正</button><button id="navSettings" type="button">设置</button></nav>' : ""}
  <span class="meta" id="meta">加载中…</span>
  <button id="theme" title="切换明暗">明/暗</button>
  <button id="reload">刷新</button>
  ${canSignOut ? '<form method="post" action="/logout" style="margin:0"><button type="submit">退出</button></form>' : ""}
</header>
<select class="mobile" id="picker" aria-label="选择项目"></select>
<div class="layout">
  <aside id="list"></aside>
  <main id="view"><div class="empty">加载中…</div></main>
</div>
<button id="backToTop" type="button" aria-label="回到顶部" title="回到顶部" hidden>↑</button>
<div id="toast"></div>
<script>
const CAN_EDIT = ${canEdit ? "true" : "false"};
const MODES = ["settings", "trends", "topics", "experience", "corrections"];
const hashValue = decodeURIComponent(location.hash.slice(1));
let experience = null;
let corrections = null;
let mode = CAN_EDIT && MODES.includes(hashValue) ? hashValue : hashValue && hashValue !== "overview" ? "projects" : "overview";
let trends = null;
let topics = null;
let topicsRequest = null;
let topicsTimer = null;
let settings = null;
let data = null;
let selected = mode === "projects" ? hashValue || null : null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const FRAMEWORK_ROOTS = ["数据", "输入", "模型", "输出", "训练", "评价"];
const frameworkStates = new Map();
function frameworkKey(path) { return encodeURIComponent(JSON.stringify(path)); }
function frameworkStorageKey(root) { return "dove:framework:" + String(root); }
function readFrameworkState(root) {
  try {
    if (typeof localStorage === "undefined") return null;
    const value = JSON.parse(localStorage.getItem(frameworkStorageKey(root)) || "null");
    return value && typeof value === "object" ? value : null;
  } catch { return null; }
}
function saveFrameworkState(root, state) {
  frameworkStates.set(root, state);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(frameworkStorageKey(root), JSON.stringify(state));
  } catch { /* private mode and blocked storage are still valid dashboard states */ }
}
// A final display-only cleanup for accidental links and file paths in model prose.
// Canonical names and paths remain untouched for interactions.
function plainFrameworkText(text) {
  return String(text ?? "")
    .replace(/\\[([^\\]]+)\\]\\([^)]*\\)/gu, "$1")
    .replace(/\\x60([^\\x60]*)\\x60/gu, (whole, inner) => (/[\\/\\\\]|\\.(?:md|py|json|ya?ml|npz|npy|pt|pth|txt|csv|tex)$/iu.test(inner) ? "" : inner))
    .replace(/(?:\\.{0,2}\\/)?[\\w.-]+(?:\\/[\\w.-]+)*\\.(?:md|py|json|ya?ml|npz|npy|pt|pth|txt|csv|tex)\\b/giu, "")
    .replace(/[（(]\\s*(?:见|出处|来源)?[：:]?\\s*[)）]/gu, "")
    .replace(/[ \\t]{2,}/gu, " ")
    .trim();
}
function frameworkModel(framework) {
  return framework?.systems.length ? framework : { ...framework, systems: [], works: [], missing: true };
}
function nodeAt(tree, path) {
  let nodes = tree;
  let found = null;
  for (const name of path) {
    found = (nodes || []).find((node) => node.name === name);
    if (!found) return null;
    nodes = found.children;
  }
  return found;
}
function pathPrefix(full, prefix) { return prefix.every((item, index) => full[index] === item); }
function commonFrameworkPath(paths) {
  if (!paths.length) return [];
  const first = paths[0];
  let length = first.length;
  for (const path of paths.slice(1)) {
    length = Math.min(length, path.reduce((count, item, index) => count + (index < length && item === first[index] ? 1 : 0), 0));
  }
  return first.slice(0, length);
}
function currentFrameworkTree(model, state) {
  const system = model.systems[state.system] || model.systems[0];
  return { system, tree: state.view === "ours" && system.ours ? system.ours : system.tree };
}
function frameworkStateFor(root, model) {
  if (model.missing) return { system: 0, path: [], view: "existing", work: null, node: null, show: { external: true, candidate: true, ours: true } };
  let state = frameworkStates.get(root) || readFrameworkState(root) || { system: 0, path: [], view: "existing", work: null, node: null, show: { external: true, candidate: true, ours: true } };
  state.show = { external: true, candidate: true, ours: true, ...(state.show || {}) };
  state.system = Number.isInteger(state.system) && state.system >= 0 && state.system < model.systems.length ? state.system : 0;
  const current = currentFrameworkTree(model, state);
  if (state.view === "ours" && !current.system.ours) state.view = "existing";
  if (!Array.isArray(state.path) || !nodeAt(current.tree, state.path) && state.path.length) state.path = [];
  if (state.node && !nodeAt(current.tree, state.node)) state.node = null;
  if (state.work !== null && (!Number.isInteger(state.work) || !model.works[state.work])) state.work = null;
  if (model.stale && state.work !== null && model.works[state.work]?.kind === "ours") state.work = null;
  frameworkStates.set(root, state);
  return state;
}
function frameworkVisibleWorks(model, state, system) {
  return model.works.map((work, index) => ({ work, index })).filter(({ work }) => state.show[work.kind] && (!work.system || work.system === system.name));
}
function frameworkNodeWorks(model, state, node, system) {
  return frameworkVisibleWorks(model, state, system).filter(({ work }) => work.paths?.some((path) => pathPrefix(path, node.path)));
}
function frameworkCount(model, state, node, system, kind) {
  return frameworkNodeWorks(model, state, node, system).filter(({ work }) => work.kind === kind).length;
}
function frameworkPathLabel(system, path) {
  return path.map((name, index) => {
    const prefix = path.slice(0, index + 1);
    const node = nodeAt(system.tree, prefix) || nodeAt(system.ours, prefix);
    return plainFrameworkText(node?.label) || (FRAMEWORK_ROOTS.includes(name) ? name : "未命名部分");
  }).join(" › ");
}
function frameworkRelation(node, system) {
  return node.marker === "reuse" ? "沿用" : node.marker === "change" ? "改" : node.marker === "new" ? "新增" : node.marker === "replace" ? "替代：" + (node.replaces || []).map((path) => frameworkPathLabel(system, path)).join("、") : "";
}
function renderFrameworkNode(node, model, state, system) {
  const works = frameworkNodeWorks(model, state, node, system);
  const direct = works.filter(({ work }) => work.paths?.some((path) => pathPrefix(path, node.path) && path.length === node.path.length));
  const classes = ["framework-node", node.marker === "reuse" ? "reused" : "", node.marker === "change" ? "changed" : "", node.marker === "new" ? "new" : "", node.marker === "replace" ? "replaced" : "", state.node && frameworkKey(state.node) === frameworkKey(node.path) ? "selected" : "", state.work !== null && !works.some(({ index }) => index === state.work) ? "dimmed" : ""].filter(Boolean).join(" ");
  const relation = frameworkRelation(node, system);
  const marks = ["external", "candidate", "ours"].map((kind) => {
    const count = frameworkCount(model, state, node, system, kind);
    if (!count || !state.show[kind]) return "";
    const label = kind === "external" ? "外部 " : kind === "candidate" ? "候选 " : "我们 ";
    return works.filter(({ work }) => work.kind === kind).map(({ work, index }, position) => {
      const inside = work.paths?.some((path) => pathPrefix(path, node.path) && path.length > node.path.length);
      const countLabel = position === 0 ? String(count) : "";
      return '<button type="button" class="framework-mark ' + kind + (inside ? " inside" : "") + (state.work === index ? " highlight" : "") + '" data-fw-work="' + index + '" title="' + esc(plainFrameworkText(work.name)) + '">' + esc(label + countLabel) + (inside ? " · 里面" : "") + "</button>";
    }).join("");
  }).join("");
  const open = ' data-fw-node="' + esc(encodeURIComponent(JSON.stringify(node.path))) + '"';
  const text = plainFrameworkText(node.text) || (node.children.length ? node.children.map((child) => plainFrameworkText(child.label) || "未命名部分").join("、") + "（点开看）" : "");
  const assumption = plainFrameworkText(node.assumption);
  return '<div class="' + classes + '" data-fw-root="' + esc(state.root || "") + '"' + open + '>' +
    '<div class="framework-name">' + esc(plainFrameworkText(node.label) || "未命名部分") + (relation ? '<span class="framework-relation">' + esc(relation) + "</span>" : "") + '</div>' +
    (text ? '<div class="framework-text">' + esc(text) + '</div>' : '') +
    (assumption ? '<div class="note">共同假设：' + esc(assumption) + '</div>' : "") +
    (direct.length || marks ? '<div class="framework-marks">' + marks + '</div>' : "") +
    '</div>';
}
function renderFrameworkDetails(model, state, system, tree) {
  const node = state.node ? nodeAt(tree, state.node) : null;
  const selected = state.work !== null ? model.works[state.work] : null;
  let html = "";
  if (selected) {
    const how = plainFrameworkText(selected.how), result = plainFrameworkText(selected.result);
    html += '<div class="argument"><h3>' + esc(plainFrameworkText(selected.name)) + ' <span class="chip ' + selected.kind + '">' + esc(selected.kind === "external" ? "外部工作" : selected.kind === "candidate" ? "候选" : "我们") + '</span></h3>';
    html += '<div class="framework-work-line"><strong>改在哪</strong>：' + (selected.paths?.length ? selected.paths.map((path) => esc(frameworkPathLabel(system, path))).join("；") : "未写路径") + '</div>';
    if (how) html += '<div class="framework-work-line"><strong>怎么做</strong>：' + esc(how) + '</div>';
    if (result) html += '<div class="framework-work-line"><strong>做到多少</strong>：' + esc(result) + '</div>';
    html += '</div>';
  } else if (node) {
    const assumption = plainFrameworkText(node.assumption);
    html += '<div class="argument"><h3>' + esc(plainFrameworkText(node.label) || "未命名部分") + '</h3><div>' + esc(plainFrameworkText(node.text)) + '</div>' + (assumption ? '<div class="note">共同假设：' + esc(assumption) + '</div>' : "") + '</div>';
    const works = frameworkNodeWorks(model, state, node, system);
    html += '<div class="argument"><h3>挂在这里的工作</h3>' + (works.length ? works.map(({ work, index }) => {
      const how = plainFrameworkText(work.how), result = plainFrameworkText(work.result);
      return '<div class="framework-work-line"><button type="button" class="framework-mark ' + work.kind + '" data-fw-work="' + index + '">' + esc(plainFrameworkText(work.name)) + '</button>' + (how ? '：' + esc(how) : '') + (result ? ' · ' + esc(result) : '') + '</div>';
    }).join("") : '<div class="note">还没有工作挂在这个框或里面。</div>') + '</div>';
  }
  return html ? '<div class="framework-details">' + html + '</div>' : "";
}
function renderFramework(framework, options = {}) {
  if (!framework?.systems?.length) return '';
  const root = options.root || "";
  const model = frameworkModel(framework);
  const state = frameworkStateFor(root, model);
  state.root = root;
  const current = currentFrameworkTree(model, state);
  const system = current.system;
  const tree = current.tree;
  const at = state.path.length ? nodeAt(tree, state.path) : null;
  const level = at?.children || tree;
  const stale = Boolean(framework?.stale);
  let html = '<section class="framework-panel' + (stale ? " stale" : "") + '" data-fw-panel="' + esc(root) + '"><div class="framework-head"><h2>研究框架 <span class="sub">固定骨架 · ' + esc(plainFrameworkText(system.label) || "研究系统") + '</span></h2></div>';
  html += '<div class="framework-toolbar">';
  if (model.systems.length > 1) html += model.systems.map((item, index) => '<button type="button" class="btn' + (state.system === index ? " on" : "") + '" data-fw-system="' + index + '">' + esc(plainFrameworkText(item.label) || "研究系统") + '</button>').join("");
  if (system.ours) html += '<span class="framework-switches"><button type="button" class="btn' + (state.view === "existing" ? " on" : "") + '" data-fw-view="existing">现有做法</button><button type="button" class="btn' + (state.view === "ours" ? " on" : "") + '" data-fw-view="ours">我们的做法</button></span>';
  html += '<span class="framework-switches">' + ["external", "candidate", "ours"].map((kind) => '<button type="button" class="btn' + (state.show[kind] ? " on" : "") + '" data-fw-filter="' + kind + '">' + (kind === "external" ? "外部工作" : kind === "candidate" ? "候选" : "我们") + '</button>').join("") + '</span></div>';
  html += '<div class="framework-path"><span>第 ' + (state.path.length + 1) + ' 层</span><button type="button" data-fw-path="[]">系统</button>' + state.path.map((name, index) => '<span>›</span><button type="button" data-fw-path="' + esc(encodeURIComponent(JSON.stringify(state.path.slice(0, index + 1)))) + '">' + esc(frameworkPathLabel(system, state.path.slice(0, index + 1)).split(' › ').pop()) + '</button>').join("") + '</div>';
  const nodes = level.filter((node) => state.path.length || node.name !== "训练");
  const training = !state.path.length ? level.find((node) => node.name === "训练") : null;
  html += '<div class="framework-flow">';
  if (training) html += '<div class="framework-training"><div class="framework-training-links"><span>数据的标注/监督 → 训练</span><span>输出的预测 → 训练</span><span>训练 → 更新模型</span></div>' + renderFrameworkNode(training, model, state, system) + '</div>';
  html += '<div class="framework-mainline">' + nodes.map((node) => renderFrameworkNode(node, model, state, system)).join("") + '</div></div>';
  html += renderFrameworkDetails(model, state, system, tree);
  html += '</section>';
  return html;
}
function bindFramework(root) {
  if (typeof document.querySelectorAll !== "function") return;
  const panel = [...document.querySelectorAll("[data-fw-panel]")].find((item) => item.dataset.fwPanel === root) || (typeof document.querySelector === "function" ? document.querySelector("[data-fw-panel]") : null);
  if (!panel) return;
  const update = (patch) => { const model = frameworkModel((mode === "topics" ? topics?.projects?.find((item) => item.root === root) : data?.projects?.find((item) => item.root === root))?.frameworkPlain); const state = frameworkStateFor(root, model); saveFrameworkState(root, { ...state, ...patch }); rerender(); };
  panel.querySelectorAll("[data-fw-system]").forEach((button) => button.addEventListener("click", () => update({ system: Number(button.dataset.fwSystem), path: [], node: null, work: null })));
  panel.querySelectorAll("[data-fw-view]").forEach((button) => button.addEventListener("click", () => update({ view: button.dataset.fwView, path: [], node: null, work: null })));
  panel.querySelectorAll("[data-fw-filter]").forEach((button) => button.addEventListener("click", () => { const model = frameworkModel((mode === "topics" ? topics?.projects?.find((item) => item.root === root) : data?.projects?.find((item) => item.root === root))?.frameworkPlain); const state = frameworkStateFor(root, model); update({ show: { ...state.show, [button.dataset.fwFilter]: !state.show[button.dataset.fwFilter] } }); }));
  panel.querySelectorAll("[data-fw-path]").forEach((button) => button.addEventListener("click", () => update({ path: JSON.parse(decodeURIComponent(button.dataset.fwPath)), node: null, work: null })));
  panel.querySelectorAll("[data-fw-node]").forEach((node) => node.addEventListener("click", (event) => { if (event.target.closest("[data-fw-work]")) return; const path = JSON.parse(decodeURIComponent(node.dataset.fwNode)); const model = frameworkModel((mode === "topics" ? topics?.projects?.find((item) => item.root === root) : data?.projects?.find((item) => item.root === root))?.frameworkPlain); const state = frameworkStateFor(root, model); const item = nodeAt(currentFrameworkTree(model, state).tree, path); update({ path: item?.children?.length ? path : path.slice(0, -1), node: path, work: null }); }));
  panel.querySelectorAll("[data-fw-work]").forEach((button) => button.addEventListener("click", () => { const index = Number(button.dataset.fwWork); const model = frameworkModel((mode === "topics" ? topics?.projects?.find((item) => item.root === root) : data?.projects?.find((item) => item.root === root))?.frameworkPlain); const work = model.works[index]; const paths = work?.paths || []; const common = commonFrameworkPath(paths); const path = common.length === (paths[0]?.length || 0) ? common.slice(0, -1) : common; update({ work: index, node: paths[0] || null, path }); }));
}
function ago(ms) {
  if (!ms) return "无记录";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return "刚刚";
  if (s < 3600) return Math.round(s / 60) + " 分钟前";
  if (s < 86400 * 2) return Math.round(s / 3600) + " 小时前";
  return Math.round(s / 86400) + " 天前";
}
function inline(text) {
  return esc(text)
    .replace(/\`([^\`]+)\`/g, "<code>$1</code>")
    .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>")
    .replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, "$1");
}
function closesFence(line, fence) {
  const match = line.match(/^\\s*(\\x60+|~+)\\s*$/);
  return match && match[1][0] === fence[0] && match[1].length >= fence.length;
}
function synthesisParts(text) {
  const lines = String(text || '').split(/\\r?\\n/);
  const headings = [];
  let fence = null;
  lines.forEach((line, index) => {
    if (fence) { if (closesFence(line, fence)) fence = null; return; }
    const start = line.match(/^\\s*(\\x60{3,}|~{3,})/);
    if (start) { fence = start[1]; return; }
    const heading = line.match(/^(#{1,6})\\s+/);
    if (heading) headings.push({ index, level: heading[1].length });
  });
  const counts = headings.reduce((map, heading) => map.set(heading.level, (map.get(heading.level) || 0) + 1), new Map());
  const level = Math.min(...[...counts].filter(([, count]) => count > 1).map(([depth]) => depth));
  const second = headings.filter((heading) => heading.level === level)[1];
  return second ? [lines.slice(0, second.index).join('\\n'), lines.slice(second.index).join('\\n')] : [text, ''];
}
function md(text, reading = false) {
  const lines = String(text || "").split(/\\r?\\n/);
  let html = "", list = null, para = [], i = 0;
  const flush = () => { if (para.length) { html += "<p>" + inline(para.join(" ")) + "</p>"; para = []; } if (list) { html += "</" + list + ">"; list = null; } };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(reading ? /^\\s*(\\x60{3,}|~{3,})/ : /^\\s*(\\x60{3})/);
    if (fence) {
      flush(); const buf = []; i++;
      while (i < lines.length && !(reading ? closesFence(lines[i], fence[1]) : /^\\s*\\x60{3}/.test(lines[i]))) buf.push(lines[i++]);
      html += "<pre><code>" + esc(buf.join("\\n")) + "</code></pre>"; i++; continue;
    }
    if (/^\\s*\\|.*\\|\\s*$/.test(line)) {
      flush(); const rows = [];
      while (i < lines.length && /^\\s*\\|.*\\|\\s*$/.test(lines[i])) rows.push(lines[i++]);
      html += tableHtml(rows.map((r) => r.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map((c) => c.trim())).filter((r) => !r.every((c) => /^:?-+:?$/.test(c))), false, true);
      continue;
    }
    let m;
    if ((m = line.match(/^(#{1,6})\\s+(.*)$/))) { flush(); const tag = reading ? 'h' + Math.max(2, m[1].length) : 'h4'; html += '<' + tag + '>' + inline(m[2]) + '</' + tag + '>'; }
    else if ((m = line.match(/^\\s*[-*+]\\s+(.*)$/))) { if (para.length) { html += "<p>" + inline(para.join(" ")) + "</p>"; para = []; } if (list !== "ul") { if (list) html += "</" + list + ">"; html += "<ul>"; list = "ul"; } html += "<li>" + inline(m[1]) + "</li>"; }
    else if ((m = line.match(/^\\s*\\d+[.)]\\s+(.*)$/))) { if (para.length) { html += "<p>" + inline(para.join(" ")) + "</p>"; para = []; } if (list !== "ol") { if (list) html += "</" + list + ">"; html += "<ol>"; list = "ol"; } html += "<li>" + inline(m[1]) + "</li>"; }
    else if ((m = line.match(/^>\\s?(.*)$/))) { flush(); html += "<blockquote>" + inline(m[1]) + "</blockquote>"; }
    else if (!line.trim()) flush();
    else { if (list) { html += "</" + list + ">"; list = null; } para.push(line.trim()); }
    i++;
  }
  flush();
  return html;
}
function tableHtml(rows, highlightLast, plain) {
  if (!rows.length) return "";
  const [head, ...body] = rows;
  const cell = (c) => '<td class="' + (/^[-+]?[\\d.,%]+\\s*\\S{0,3}$/.test(c) ? "num" : "") + '">' + inline(c) + "</td>";
  const tr = body.map((r, idx) => '<tr class="' + (highlightLast && idx === body.length - 1 ? "latest" : "") + '">' + r.map(cell).join("") + "</tr>").join("");
  const t = "<table><thead><tr>" + head.map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" + tr + "</tbody></table>";
  return plain ? '<div class="tablewrap">' + t + "</div>" : t;
}
function projectsForNavigation() {
  const projects = data?.projects || [];
  if (mode !== "topics") return projects;
  const merged = new Map(projects.map(({ root, name }) => [root, { root, name }]));
  for (const project of topics?.projects || []) merged.set(project.root, project);
  return [...merged.values()];
}
function renderList() {
  const projectList = projectsForNavigation();
  const list = document.getElementById("list");
  const picker = document.getElementById("picker");
  const overviewOn = mode === "overview";
  const overview = '<button class="overview-link' + (overviewOn ? " on" : "") + '" id="overviewLink" type="button">总控首页 <span class="note">' + projectList.length + ' 个项目</span></button>';
  const projects = projectList.map((p) => {
    const plain = p.plain?.answer || {};
    const doing = plain.kind === 'page' ? plain.card?.doing : plain.doing;
    const line = doing ? (priorView(p) ? '上次整理：' : '') + doing : p.recordStatus || '近况尚未发布。';
    return '<button class="project' + ((mode === "projects" || mode === "topics") && p.root === selected ? " active" : "") + '" data-root="' + esc(p.root) + '" type="button">' +
      '<div class="row"><span class="name">' + esc(p.name) + "</span>" + '</div>' +
      '<div class="main">' + esc(line) + "</div>" +
    "</button>";
  }).join("");
  list.innerHTML = overview + (projects || '<div class="empty">目前没有可供导师查看的项目摘要。</div>');
  list.querySelector("#overviewLink")?.addEventListener("click", () => setMode("overview"));
  list.querySelectorAll(".project").forEach((el) => el.addEventListener("click", () => chooseProject(el.dataset.root)));
  picker.innerHTML = '<option value="__overview__"' + (overviewOn ? " selected" : "") + ">总控首页</option>" + projectList.map((p) => '<option value="' + esc(p.root) + '"' + ((mode === "projects" || mode === "topics") && p.root === selected ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
}
function priorView(p) {
  return [p.plain, p.history].some((view) => view?.stale || view?.sourceChanged || view?.pending || view?.failed || view?.complete === false);
}
function researchNote(p, topic = false) {
  const views = [topic && p.frameworkPlain, p.plain, p.history].filter(Boolean);
  if (!views.length) return '';
  const at = views.find((view) => view.at)?.at;
  const history = p.history;
  const retained = history?.synthesis || history?.answer ? '，保留已有内容' : '';
  const state = history?.failed ? '上次整理失败' + retained : history?.pending || history?.complete === false ? '上次整理未完成' + retained : '';
  return [at ? '上次整理于 ' + new Date(at).toLocaleString('zh-CN') : state ? '' : '尚无整理时间',
    state, history?.failed && history.failureReason,
    views.some((view) => view.sourceChanged) ? '材料已变化，待更新' : views.some((view) => view.stale) ? '待更新' : '',
    topic && p.frameworkPlain?.stale && '框架属于上一条主线'
  ].filter(Boolean).join(' · ');
}
function recordLine(p) {
  return p.recordStatus ? '<div class="prose record-status">当前记录：' + esc(p.recordStatus) + '</div>' : '';
}
function projectHeading(p, lead = '') {
  const note = researchNote(p);
  return '<header class="project-heading"><h1 class="title">' + esc(p.name) + '</h1>' + recordLine(p) +
    (note ? '<div class="note">' + esc(note) + (priorView(p) ? ' · 以下是当时的认识和计划' : '') + '</div>' : '') +
    (lead ? '<p class="lead prose">' + esc(lead) + '</p>' : '') + '</header>';
}
function decisionState(p) {
  const answer = p.plain?.answer;
  if (!answer || p.plain.stale !== false || priorView(p)) return null;
  if (answer.decisionState === 'required' && typeof answer.decision === 'string' && answer.decision.trim()) return 'required';
  return ['none', 'unknown'].includes(answer.decisionState) ? answer.decisionState : null;
}
function projectDecision(p) {
  const state = decisionState(p);
  if (state === 'required') return '<section class="project-decision attention" data-decision-state="required"><h2>待你决定</h2><div class="prose plain-decision">' + esc(p.plain.answer.decision) + '</div></section>';
  if (state !== 'unknown') return '';
  const text = p.plain.answer.decision;
  return '<div class="note project-decision" data-decision-state="unknown">待决情况未确认' + (text ? '：' + esc(text) : '。') + '</div>';
}
function plainSection(p) {
  const s = p.plain;
  if (!s) return '<section class="plain-section"><h2>近况</h2><div class="note">近况尚未发布。</div></section>';
  const fields = [['doing', '目标与做法'], ['progress', '进展与认识'], ['next', priorView(p) ? '当时的计划' : '下一步'], ['blocker', '阻碍']];
  return '<section class="plain-section"><h2>' + (priorView(p) ? '上次整理' : '近况') + '</h2><dl class="plain-summary">' + fields.filter(([key]) => s.answer?.[key]).map(([key, label]) => '<dt>' + label + '</dt><dd class="prose plain-' + key + '">' + esc(s.answer[key]) + '</dd>').join('') + '</dl></section>';
}
function historyField(label, text) {
  return text ? '<div class="history-field"><div class="k">' + esc(label) + '</div><div class="prose">' + esc(text) + '</div></div>' : '';
}
const historyExpanded = new Map();
function saveHistoryExpanded(details) {
  const root = details.dataset.historyRoot;
  if (!historyExpanded.has(root)) historyExpanded.set(root, new Map());
  historyExpanded.get(root).set(details.dataset.historyStage, details.open);
}
function rememberHistory(view) {
  view?.querySelectorAll?.('[data-history-root]').forEach(saveHistoryExpanded);
}
function bindHistory(view) {
  view.querySelectorAll('[data-history-root]').forEach((details) => details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    saveHistoryExpanded(details);
    if (!details.open || details.dataset.historyStage !== 'records') return;
    const body = details.querySelector('.details-body');
    if (body.childElementCount) return;
    const p = data.projects.find((project) => project.root === details.dataset.historyRoot);
    if (p) { body.innerHTML = historySection(p, true); bindHistory(body); }
  }));
}
function hasResearchBody(p) { return Boolean(String(p.history?.synthesis || '').trim()); }
function historyStage(p, stage, index) {
  const old = priorView(p);
  const current = stage.current ? '<span class="chip ' + (old ? 'paused' : 'ongoing') + '">' + (old ? '上次整理时的当前方向' : '当前方向') + '</span>' : '';
  const open = historyExpanded.get(p.root)?.get(String(index));
  const methods = (stage.methods || []).map((method) => '<div class="history-method"><h4>' + esc(method.name) + '</h4>' + historyField('改法', method.change) + historyField('效果', method.result) + historyField('代价与局限', method.tradeoff) + historyField('取舍', method.decision) + '</div>').join('');
  return '<li' + (stage.current && !old ? ' class="now"' : '') + '><details class="history-stage" data-history-root="' + esc(p.root) + '" data-history-stage="' + index + '"' + (open ? ' open' : '') + '><summary>' +
    (stage.period ? '<span class="when">' + esc(stage.period) + '</span>' : '') + '<span class="what">' + esc(stage.title) + current + '</span>' +
    (stage.conclusion ? '<span class="res prose">' + esc(stage.conclusion) + '</span>' : '') + '</summary><div class="stage-body reading">' +
    historyField('目标', stage.goal) + historyField('转向依据', stage.changeReason) + (methods ? '<div class="history-methods">' + methods + '</div>' : '') + '</div></details></li>';
}
function historyTimeline(p) {
  const answer = p.history?.answer;
  if (!answer || !(answer.origin || answer.stages?.length)) return '';
  return '<section class="history-timeline"><h2>走过的路</h2>' +
    (answer.origin ? '<p class="history-origin prose">起点：' + esc(answer.origin) + '</p>' : '') +
    (answer.stages?.length ? '<ul class="tl history-stages">' + answer.stages.map((stage, index) => historyStage(p, stage, index)).join('') + '</ul>' : '') + '</section>';
}
function researchBody(p, timeline) {
  const [first, rest] = timeline ? synthesisParts(p.history.synthesis) : [p.history.synthesis, ''];
  return '<article class="research-synthesis"><div class="reading md">' + md(first, true) + '</div>' + timeline +
    (rest ? '<div class="reading md">' + md(rest, true) + '</div>' : '') + '</article>';
}
function historySection(p, afterBody = false) {
  const history = p.history;
  let html = '<section class="research-history">';
  if (!history) return html + '<h2>研究综合</h2><div class="note">尚未形成研究整理。</div></section>';
  const timeline = historyTimeline(p);
  html += hasResearchBody(p) ? (afterBody ? researchBody(p, '') + timeline : researchBody(p, timeline)) : timeline;
  const questions = history.answer?.openQuestions || [];
  if (questions.length) html += '<section class="history-questions"><h2>还没解决的问题</h2><ul>' + questions.map((text) => '<li>' + esc(text) + '</li>').join('') + '</ul></section>';
  if (!hasResearchBody(p) && !timeline && !questions.length && !history.pending && !history.failed) html += '<div class="note">尚无可读的研究正文或历程。</div>';
  return html + '</section>';
}
function pageSection(label, title, body) {
  return '<section class="page-section"><h2><span class="section-label">' + esc(label) + '</span>' + esc(title) + '</h2>' + body + '</section>';
}
function pageGoal(answer) {
  const quotes = answer.quotes?.length ? '<div class="note">' + esc('你的原话') + '</div><ul class="page-quotes">' + answer.quotes.map((quote) =>
    '<li><span class="date">' + esc(quote.date) + '</span><span class="prose">' + esc(quote.text) + '</span></li>').join('') + '</ul>' : '';
  return pageSection('目标', '你要的是什么', '<p class="page-goal prose">' + esc(answer.goal) + '</p>' + quotes);
}
function pagePath(answer, old) {
  const path = answer.path.map((part, index) => '<li' + (!old && index === answer.path.length - 1 ? ' class="now"' : '') + '>' +
    (part.period ? '<span class="when">' + esc(part.period) + '</span>' : '') + '<div class="what">' + esc(part.title) +
    (part.result ? '<span class="page-result">' + esc(part.result) + '</span>' : '') + '</div>' +
    (part.text ? '<p class="res prose">' + esc(part.text) + '</p>' : '') + '</li>').join('');
  return pageSection('经过', '走过的路', '<ul class="tl page-path">' + path + '</ul>');
}
function pageNumbers(numbers) {
  if (!numbers?.length) return '';
  return '<div class="page-numbers">' + numbers.map((number) => '<div class="page-number"><div class="value">' + esc(number.value) +
    '</div><div class="label">' + esc(number.label) + '</div>' + (number.note ? '<div class="note">' + esc(number.note) + '</div>' : '') + '</div>').join('') + '</div>';
}
function pageStuck(answer) {
  if (!answer.stuck?.length) return '';
  const causes = answer.stuck.map((item, index) => '<div class="page-cause"><h3>' + esc((index + 1) + '. ' + item.title) + '</h3>' +
    (item.text ? '<p class="prose">' + esc(item.text) + '</p>' : '') + pageNumbers(item.numbers) + '</div>').join('');
  return pageSection('卡点', '卡在哪', causes);
}
function pageHolds(answer) {
  if (!answer.holds?.length) return '';
  return pageSection('资产', '已经站得住的', '<ul class="page-holds">' + answer.holds.map((item) =>
    '<li><strong>' + esc(item.name) + '</strong> ' + esc(item.text) + '</li>').join('') + '</ul>');
}
function pagePlan(answer, old) {
  if (!answer.plan?.length) return '';
  const steps = answer.plan.map((step) => '<li><div><strong>' + esc(step.title) + '</strong>' +
    (step.text ? '<p class="prose">' + esc(step.text) + '</p>' : '') + (step.branches?.length ? '<div class="page-branches">' +
      step.branches.map((branch) => '<div class="prose">' + esc('如果 ' + branch.if + ' → ' + branch.then) + '</div>').join('') + '</div>' : '') + '</div></li>').join('');
  return pageSection('路线', old ? '当时的计划' : '接下来怎么做', '<ol class="page-steps">' + steps + '</ol>');
}
function pageDecided(answer, unknown, old) {
  if (!answer.decided?.length && !unknown) return '';
  const list = answer.decided?.length ? '<ul class="page-decided">' + answer.decided.map((text) => '<li><span class="check" aria-hidden="true">' +
    esc('✓') + '</span><span>' + esc(text) + '</span></li>').join('') + '</ul>' : '';
  return pageSection('拍板', old ? '当时定下的事' : unknown ? '已定和待定' : '已经定下的事', list + (unknown ? '<p class="note" data-decision-state="unknown">' +
    esc('有没有要你决定的事，记录里看不出来' + (answer.decision ? '。' + answer.decision : '')) + '</p>' : ''));
}
function pageDetails(p) {
  const open = historyExpanded.get(p.root)?.get('records');
  return '<details class="page-details details-panel" data-history-root="' + esc(p.root) + '" data-history-stage="records"' + (open ? ' open' : '') +
    '><summary>' + esc('详细记录：研究正文和完整历程') + '</summary><div class="details-body">' + (open ? historySection(p, true) : '') + '</div></details>';
}
function projectPage(p) {
  const answer = p.plain?.answer;
  if (!answer && hasResearchBody(p)) return '<div class="project-page owner-page">' + projectHeading(p) + plainSection(p) + pageDetails(p) + '</div>';
  if (answer?.kind !== 'page') return '<div class="project-page">' + projectHeading(p) + projectDecision(p) + (hasResearchBody(p) ? '' : plainSection(p)) + historySection(p) + '</div>';
  const state = decisionState(p);
  const old = priorView(p);
  return '<div class="project-page owner-page">' + projectHeading(p, answer.lead) +
    (state === 'required' ? projectDecision(p) : '') + pageGoal(answer) + pagePath(answer, old) +
    pageStuck(answer) + pageHolds(answer) + pagePlan(answer, old) + pageDecided(answer, state === 'unknown', old) + pageDetails(p) + '</div>';
}
function attentionItems() {
  return data.projects.filter((p) => decisionState(p) === "required").map((p) => ({ project: p.name, root: p.root, text: p.plain.answer.decision }));
}
function overviewHeading(p) {
  const stage = p.plain?.answer && p.plain.answer.kind !== 'page' && !priorView(p) && p.history?.answer?.stages?.find((item) => item.current);
  return '<div class="heading"><span class="name">' + esc(p.name) + '</span>' +
    (stage?.title ? '<span class="stage-title">' + esc(stage.title) + '</span>' : '') +
    (decisionState(p) === 'required' ? '<span class="chip user" data-decision-state="required">待你决定</span>' : '') + '</div>';
}
function pageCardLine(label, text) {
  return text ? '<div class="next"><span class="k">' + esc(label) + '</span><div class="v">' + esc(text) + '</div></div>' : '';
}
function overviewProject(p) {
  const plain = p.plain?.answer;
  const card = plain?.kind === 'page' ? plain.card : null;
  const old = priorView(p);
  const note = researchNote(p);
  const heading = '<button class="overview-project' + (card ? ' overview-page' : '') + '" type="button" data-root="' + esc(p.root) + '"><div class="overview-project-main">' +
    overviewHeading(p) + recordLine(p) + (note ? '<div class="note">' + esc(note) + '</div>' : '');
  if (!plain) return heading + '<div class="note">近况尚未发布。' + (p.history ? '可查看已有研究整理。' : '') + '</div></div></button>';
  const nextLabel = old ? '当时计划' : '下一步';
  if (card) return heading + '<div class="doing">' + esc(card.doing) + '</div></div><div class="overview-next">' +
    pageCardLine(old ? '当时判断' : '研究判断', card.latest) + pageCardLine(nextLabel, card.next) + '</div></button>';
  const fields = [['doing', '目标与做法'], ['progress', old ? '当时判断' : '进展与认识']].filter(([key]) => plain[key]).map(([key, label]) => '<div><span class="k">' + label + '</span><div class="' + key + '">' + esc(plain[key]) + '</div></div>').join('');
  return heading + fields + '</div><div class="overview-next">' + pageCardLine(nextLabel, plain.next) +
    (plain.blocker ? '<div class="overview-blocker"><span class="k">阻碍</span>' + esc(plain.blocker) + '</div>' : '') +
    (decisionState(p) === 'unknown' ? '<div class="note" data-decision-state="unknown">待决情况未确认</div>' : '') + '</div></button>';
}
function renderOverview() {
  const view = document.getElementById("view");
  if (!data?.projects?.length) { view.innerHTML = '<div class="empty">尚无登记的科研项目。</div>'; return; }
  const attention = attentionItems();
  const attentionHtml = attention.length ? '<section class="overview-section"><h2>需要你处理</h2><div class="card attention">' + attention.map((item) => '<button type="button" class="attention-item" data-root="' + esc(item.root) + '"><strong>' + esc(item.project) + '</strong><div class="attention-text">' + esc(item.text) + "</div></button>").join("") + '</div></section>' : '';
  const projects = data.projects.map(overviewProject).join('');
  view.innerHTML = '<div class="overview"><h1 class="title">总控首页</h1>' + attentionHtml + '<section class="overview-section"><h2>各项目当前状态 <span class="sub">点击查看正文与走过的路</span></h2><div class="overview-projects">' + projects + '</div></section></div>';
  view.querySelectorAll(".overview-project, .attention-item").forEach((el) => el.addEventListener("click", () => select(el.dataset.root)));
}
function renderView() {
  const view = document.getElementById("view");
  const p = data.projects.find((item) => item.root === selected);
  if (!p) { view.innerHTML = '<div class="empty">从左侧选择一个项目，或打开总控首页。</div>'; return; }
  rememberHistory(view);
  const scroller = document.scrollingElement, scrollTop = scroller?.scrollTop;
  view.innerHTML = projectPage(p);
  bindHistory(view);
  if (scroller) scroller.scrollTop = scrollTop;
}
function rerender() { if (mode === "topics") renderTopics(); else if (mode === "projects") renderView(); else if (mode === "overview") renderOverview(); }
const paperHtml = ${renderPaperCard.toString()};
function renderTrends() {
  const view = document.getElementById("view");
  if (!trends) { view.innerHTML = '<div class="empty">加载中…</div>'; loadTrends(); return; }
  if (trends.error) { view.innerHTML = '<div class="empty">' + esc(trends.error) + "</div>"; return; }
  let html = '<h1 class="title">本周领域动态</h1><div class="path">自 ' + esc(trends.since) + " 起 · 所有项目的追踪结果汇总</div>";
  html += '<section style="margin-top:18px"><h2>各项目最相关的新论文 <span class="sub">导师判过的排在前面</span></h2><div class="card" style="padding:0">';
  html += trends.top.map((it) => '<div class="group">' + esc(it.projects.join("、")) + (it.impacts.length ? " · " + esc(it.impacts.map((x) => x.project + "：" + x.label).join("；")) : "") + '</div>' + paperHtml(it, it.impacts.find((impact) => impact.line))).join("") || '<div class="paper note">这一周还没有追踪结果。</div>';
  html += "</div></section>";
  html += '<section><h2>社区热点里和你方向相关的 <span class="sub">Hugging Face 每日论文榜，通过项目相关性筛选</span></h2><div class="card" style="padding:0">';
  html += trends.hot.map((it) => paperHtml(it)).join("") || '<div class="paper note">暂时没有。</div>';
  html += "</div></section>";
  html += '<section><h2>导师领域扫描 <span class="sub">每周一次，在导师环节用网页和论文检索完成</span></h2>';
  html += trends.scans.map((x) => '<details class="note"><summary>' + esc(x.project) + " · " + esc(x.date || "尚未扫描") + (x.due ? " · 周更已到期" : "") + '</summary><div class="card md">' + (x.text ? md(x.text) : "尚无领域扫描正文；扫描记录位于 watch/scan-YYYY-MM-DD.md，不依赖轮次。") + "</div></details>").join("") || '<div class="card note">还没有扫描记录。</div>';
  html += "</section>";
  view.innerHTML = html;
}
function renderExperience() {
  const view = document.getElementById("view");
  if (!experience) { view.innerHTML = '<div class="empty">加载中…</div>'; loadPage("experience"); return; }
  if (experience.error) { view.innerHTML = '<div class="empty">' + esc(experience.error) + "</div>"; return; }
  let html = '<h1 class="title">跨项目经验</h1>';
  const items = experience.items;
  const meta = (project, hasItems) => {
    let state = project.published ? (hasItems ? '' : '本次未提炼出可复用经验') : '尚未发布经验';
    if (project.failed) state = project.published ? '上次整理失败，保留上次结果' : '上次整理失败，尚未发布';
    else if (project.pending || project.complete === false) state = project.published ? '上次整理未完成，保留上次结果' : '上次整理未完成，尚未发布';
    return [project.project, project.at ? '整理于 ' + new Date(project.at).toLocaleString('zh-CN') : '', state, project.failed ? project.failureReason : '', project.sourceChanged ? '材料已变化，待更新' : project.stale ? '待更新' : ''].filter(Boolean).join(' · ');
  };
  let previousRoot = null;
  html += '<section style="margin-top:18px"><div class="card" style="padding:0">' + (items.length ? items.map((item) => {
    const project = experience.projects.find((entry) => entry.root === item.root);
    const heading = previousRoot !== item.root ? '<div class="why prose">' + esc(meta(project, true)) + '</div>' : '';
    previousRoot = item.root;
    const sources = item.sources.length ? '<details class="note"><summary>来源（' + item.sources.length + '）</summary><ul>' + item.sources.map((source) => '<li class="path">' + esc(source.path || '本地研究记录') + '</li>').join('') + '</ul></details>' : '';
    return '<article class="paper reading">' + heading + '<div class="takeaway prose">' + esc(item.insight) + '</div>' + historyField('适用条件', item.conditions) + sources + '</article>';
  }).join('') : '<div class="paper note">暂无可复用经验。</div>') + '</div></section>';
  const notes = experience.projects.filter((project) => !items.some((item) => item.root === project.root)).map((project) => '<div class="note prose">' + esc(meta(project, false)) + '</div>').join('');
  if (notes) html += '<section>' + notes + '</section>';
  view.innerHTML = html;
}
function renderCorrections() {
  const view = document.getElementById("view");
  if (!corrections) { view.innerHTML = '<div class="empty">加载中…</div>'; loadPage("corrections"); return; }
  if (corrections.error) { view.innerHTML = '<div class="empty">' + esc(corrections.error) + "</div>"; return; }
  let html = '<h1 class="title">反复出现的纠正</h1>';
  html += '<h2 style="margin-top:18px">按关键词统计</h2><div class="path">最近 30 天（自 ' + esc(corrections.since) + " 起）你在各项目里的 " + corrections.messages + " 条原话，按关键词归到主题；只作 Dove 开发的线索，归类可能有误。</div>";
  if (!corrections.topics.length) { view.innerHTML = html + '<div class="card note" style="margin-top:18px">最近 30 天没有归到主题的原话。</div>'; return; }
  html += '<section style="margin-top:18px"><div class="tablewrap">' + tableHtml([["主题", "最近 7 天", "最近 30 天", "各项目"], ...corrections.topics.map((t) => [t.label, String(t.count7), String(t.count30), Object.entries(t.projects).map(([k, v]) => k + " " + v).join("，")])], false) + "</div></section>";
  if (corrections.perRound && corrections.perRound.length) html += '<section><h2>每轮被纠正几次 <span class="sub">按每个项目最近几轮的起止日期统计；验收比的是每轮平均，不是每周</span></h2><div class="tablewrap">' + tableHtml([["项目", "最近几轮（新 → 旧）", "已出结果的轮次平均"], ...corrections.perRound.map((x) => [x.project, x.rounds.map((r) => "第" + r.number + "轮 " + r.corrections).join("，") || "—", x.average == null ? "—" : String(x.average)])], false) + "</div></section>";
  html += "<section><h2>各主题最近的原话</h2>" + corrections.topics.map((t) => '<details class="card" style="margin-bottom:8px"><summary>' + esc(t.label) + " · " + t.count30 + " 条</summary>" + t.recent.map((x) => '<div class="paper"><div class="why">' + esc(x.time + " · " + x.project) + '</div><div class="abs">' + esc(x.text) + "</div></div>").join("") + "</details>").join("") + "</section>";
  view.innerHTML = html;
}
async function loadPage(name) {
  let value;
  try {
    const res = await fetch("/api/" + name, { cache: "no-store" });
    if (res.status === 401) { location.reload(); return; }
    value = res.ok ? await res.json() : { error: "读取失败（" + res.status + "）" };
  } catch (error) {
    value = { error: "读取失败：" + error.message };
  }
  if (name === "experience") experience = value; else corrections = value;
  if (mode === name) (name === "experience" ? renderExperience : renderCorrections)();
}
const candidateExpanded = new Map();
function selectionSection(projection, root) {
  const positioning = plainFrameworkText(projection?.positioning);
  const selection = projection?.selection;
  const candidates = selection?.candidates || [];
  if (!positioning && !selection?.landscape && !selection?.gaps?.length && !candidates.length) return '';
  let html = '<section class="topic-comparison"><h2>方向与贡献</h2>';
  if (positioning) html += '<div class="history-origin research-positioning reading"><h3>研究定位</h3><div class="prose">' + esc(positioning) + '</div></div>';
  if (selection?.landscape) html += '<div class="history-origin reading"><h3>领域格局</h3><div class="prose">' + esc(selection.landscape) + '</div></div>';
  if (selection?.gaps?.length) html += '<div class="history-origin reading"><h3>研究缺口</h3><ul>' + selection.gaps.map((text) => '<li>' + esc(text) + '</li>').join('') + '</ul></div>';
  if (candidates.length) html += '<div class="candidate-comparison">' + candidates.map((candidate) => {
    const key = JSON.stringify([root, candidate.key]);
    return '<article class="candidate-card"><h3>' + esc(candidate.name) + '</h3><p class="prose">' + esc(candidate.idea || '') + '</p>' + historyField('关键差别', candidate.difference) + historyField('依据', candidate.evidence) + historyField('取舍', candidate.verdict) + (candidate.status ? '<div class="note prose">记录状态：' + esc(candidate.status) + '</div>' : '') + (candidate.assumptions || candidate.risk ? '<details data-candidate-key="' + esc(key) + '"' + (candidateExpanded.get(key) ? ' open' : '') + '><summary>前提与风险</summary>' + historyField('前提', candidate.assumptions) + historyField('风险', candidate.risk) + '</details>' : '') + '</article>';
  }).join('') + '</div>';
  return html + '</section>';
}
function renderTopics() {
  const view = document.getElementById("view");
  view.querySelectorAll('[data-candidate-key]').forEach((details) => candidateExpanded.set(details.dataset.candidateKey, details.open));
  const projectList = projectsForNavigation();
  if (topics && !topics.error && !projectList.some((project) => project.root === selected)) selected = projectList[0]?.root ?? null;
  renderList();
  if (!topics) { view.innerHTML = '<div class="empty">加载中…</div>'; loadTopics(); return; }
  if (topics.error) { view.innerHTML = '<div class="empty">' + esc(topics.error) + "</div>"; return; }
  const current = projectList.find((project) => project.root === selected);
  const project = (topics.projects || []).find((x) => x.root === selected);
  const note = project && researchNote(project, true);
  let html = '<div class="project-heading"><h1 class="title">选题' + (current ? ' · ' + esc(current.name) : '') + '</h1>' + (note ? '<div class="note">' + esc(note) + '</div>' : '') + '</div>';
  if (project) {
    html += project.frameworkPlain ? selectionSection(project.frameworkPlain, project.root) : '<div class="note">选题与定位尚未发布。</div>';
    html += renderFramework(project.frameworkPlain, { root: project.root });
    html += data?.projects?.some((item) => item.root === project.root)
      ? '<button class="btn" id="topicProject" type="button">查看这个项目的历程与当前工作</button>'
      : '<div class="note">' + (data ? '这个项目尚无可展示的研究工作与历程，已有选题材料仍可在这里比较。' : '项目工作记录仍在加载；选题比较可先查看。') + '</div>';
  } else html += '<div class="card note">' + (current ? '这个项目的选题材料尚未整理。' : '尚无登记项目可供查看选题。') + '</div>';
  view.innerHTML = html;
  view.querySelectorAll('[data-candidate-key]').forEach((details) => details.addEventListener('toggle', () => {
    if (details.isConnected) candidateExpanded.set(details.dataset.candidateKey, details.open);
  }));
  if (project) {
    bindFramework(project.root);
    view.querySelector('#topicProject')?.addEventListener('click', () => select(project.root));
  }
}

async function loadTopics() {
  if (topicsRequest) return topicsRequest;
  topicsRequest = (async () => {
    try {
      const res = await fetch("/api/topics", { cache: "no-store" });
      if (res.status === 401) { location.reload(); return; }
      topics = res.ok ? await res.json() : { error: "读取失败（" + res.status + "）" };
    } catch (error) {
      topics = { error: "读取失败：" + error.message };
    } finally {
      topicsRequest = null;
    }
    if (mode === "topics") {
      renderTopics();
      clearTimeout(topicsTimer);
      topicsTimer = setTimeout(loadTopics, 30000);
    }
  })();
  return topicsRequest;
}
function stopTopicsPolling() {
  clearTimeout(topicsTimer);
  topicsTimer = null;
}
async function loadTrends() {
  try {
    const res = await fetch("/api/trends", { cache: "no-store" });
    if (res.status === 401) { location.reload(); return; }
    trends = res.ok ? await res.json() : { error: "读取失败（" + res.status + "）" };
  } catch (error) {
    trends = { error: "读取失败：" + error.message };
  }
  if (mode === "trends") renderTrends();
}
function toast(text) {
  const el = document.getElementById("toast");
  el.textContent = text; el.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove("show"), 3200);
}
async function act(type, payload) {
  const res = await fetch("/api/action", { method: "POST", headers: { "content-type": "application/json", "x-dove-request": "1" }, body: JSON.stringify({ type, ...payload }) });
  if (res.status === 401) { location.reload(); throw new Error("请重新登录"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "操作失败（" + res.status + "）");
  return body.result;
}
async function loadSettings() {
  try {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.status === 401) { location.reload(); return; }
    settings = await res.json();
  } catch (error) {
    settings = { error: error.message };
  }
  if (mode === "settings") {
    renderSettings();
    clearTimeout(loadSettings.timer);
    if (settings.watchRunning) loadSettings.timer = setTimeout(loadSettings, 4000);
  }
}
async function startWatchFromPanel(root) {
  const result = await act("runWatch", root ? { root } : {});
  toast(result.started ? "已开始运行，完成后自动刷新" : result.reason);
  await loadSettings();
  if (result.guidance?.length) {
    const note = document.createElement("div");
    note.className = "card note";
    note.textContent = result.guidance.map((item) => item.root.split("/").pop() + "：" + item.message).join("；");
    document.getElementById("view").prepend(note);
  }
}
const lines = (v) => (v || []).join("\\n");
function renderSettings() {
  const view = document.getElementById("view");
  if (!settings) { view.innerHTML = '<div class="empty">加载中…</div>'; loadSettings(); return; }
  if (settings.error) { view.innerHTML = '<div class="empty">' + esc(settings.error) + "</div>"; return; }
  const g = settings.watchGlobal, st = settings.watchState || {};
  const config = settings.figureSettings || {};
  let html = '<h1 class="title">设置</h1><div class="path">保存后从下一次调用生效，不中断当前工作。</div>';
  html += '<section><h2>画图模型</h2><div class="card form">' +
    '<div class="note">用于生成和修改图片，与图像接口诊断共用配置。</div>' +
    '<div class="row2"><label>API 地址<input type="url" id="figureBaseURL" placeholder="https://api.example.com/v1" value="' + esc(config.baseURL) + '"></label>' +
    '<label>模型名称<input type="text" id="figureName" value="' + esc(config.model) + '"></label>' +
    '<label>API Key（' + (config.apiKeySet ? '已设置' : '未设置') + '）<input type="password" id="figureKey" placeholder="留空保留，输入新 Key 替换" autocomplete="new-password"></label></div>' +
    '<div class="note">API 地址填写 OpenAI 兼容服务的根地址，例如 /v1，不含具体接口路径。Key 不回显；清除只删除本地保存值，不改环境配置。' + (config.apiKeySet && !config.savedKeySet ? '当前 Key 由环境配置提供。' : '') + '</div>' +
    '<div class="btns"><button class="btn primary" id="figureSave">保存</button><button class="btn danger" id="figureClear"' + (config.savedKeySet ? '' : ' disabled') + '>清除已保存 Key</button></div></div></section>';
  html += '<section><h2>论文追踪 <span class="sub">每天自动抓 arXiv 新论文，用 Hugging Face 热门榜和 Semantic Scholar 排序</span></h2><div class="card form">' +
    '<div class="row2"><label>每天几点运行（服务器时间）<select id="wHour">' + Array.from({ length: 24 }, (_, h) => '<option value="' + h + '"' + (h === g.dailyHour ? " selected" : "") + ">" + h + ":00</option>").join("") + "</select></label>" +
    '<label>每次回看几天<input type="number" id="wDays" min="1" max="14" value="' + esc(g.lookbackDays) + '"></label>' +
    '<label>每个项目最多保留几篇<input type="number" id="wMax" min="5" max="200" value="' + esc(g.maxPerDigest) + '"></label>' +
    '<label>网络代理（可空）<input type="text" id="wProxy" placeholder="服务器连不上 Hugging Face 时填，例如 http://127.0.0.1:7890" value="' + esc(g.proxy) + '"></label></div>' +
    '<label><span><input type="checkbox" id="wSupplement"' + (g.supplementOlder ? ' checked' : '') + '> 没有新论文时补少量未推过的重要旧文（默认关闭，最多 5 篇，不降低相关性）</span></label>' +
    '<div class="btns"><button class="btn primary" id="wSave">保存</button><button class="btn" id="wRunAll">立即运行全部项目</button><span class="note">' +
    esc(settings.watchRunning ? "正在运行…" : (st.lastAttempt || st.lastRun) ? "上次尝试：" + new Date(st.lastAttempt || st.lastRun).toLocaleString() + " · " + (st.results || []).map((r) => r.root.split("/").pop() + " " + ({ done: (r.found ?? 0) + " 篇", partial: "检索未完成，已找到 " + (r.found ?? 0) + " 篇", unconfigured: "未设关键词", disabled: "已关闭", failed: "检索失败" }[r.status] || r.status)).join("，") : "还没运行过") + "</span></div>" +
    (settings.watchError ? '<div class="note">运行失败：' + esc(settings.watchError) + '</div>' : "") +
    [...(st.hfErrors || []), ...(st.results || []).flatMap((r) => r.notes || (r.error ? [r.error] : []))].map((note) => '<div class="note">' + esc(note) + '</div>').join("") +
    '<div class="btns" style="margin-top:6px"><label style="flex:1 1 260px">Semantic Scholar API key（可选，' + (settings.s2KeySet ? "已设置" : "未设置") + '；没有也能运行）<input type="password" id="s2Key" placeholder="' + (settings.s2KeySet ? "输入新 key 可替换" : "粘贴 key") + '" autocomplete="off"></label><button class="btn" id="s2Save">保存 key</button>' + (settings.s2KeySet ? '<button class="btn danger" id="s2Clear">清除 key</button>' : "") + "</div></div></section>";
  const tc = settings.topicCriteria || {};
  html += '<section><h2>选题标准 <span class="sub">由 Dove 维护，随 Dove 安装到各项目的 .dove/install/TOPIC_CRITERIA.md</span></h2><div class="card note">' + (tc.present ? "当前：" + esc(tc.title || "") + (tc.version ? "（第 " + esc(tc.version) + " 版）" : "") + " · " + Math.round(tc.bytes / 1024) + " KB。修订在 Dove 里完成（参考各项目的实验结果），不在这里编辑；各项目自己的范围、资源和特别要求写在它的 .dove/research/topics/PROJECT.md。" : "未找到 Dove 的选题标准。") + "</div></section>";
  html += '<section><h2>各项目追踪内容 <span class="sub">关键词一行一个，命中标题权重高；关注作者命中会加分</span></h2>';
  if (!settings.projects.length) html += '<div class="card note">还没有带研究记录的已登记项目。</div>';
  html += settings.projects.map((p, i) => '<div class="card form" style="margin-bottom:10px" data-i="' + i + '"><div class="btns"><strong style="flex:1">' + esc(p.name) + '</strong><span class="btns" style="color:var(--ink);font-size:13px"><input type="checkbox" class="wEnabled" id="wEn' + i + '"' + (p.watch.enabled ? " checked" : "") + '><label for="wEn' + i + '" style="display:inline;color:var(--ink)">启用追踪</label></span></div>' +
    '<div class="row2"><label>关键词<textarea class="wKeywords" placeholder="例如：sewing pattern">' + esc(lines(p.watch.keywords)) + "</textarea></label>" +
    '<label>关注作者<textarea class="wAuthors" placeholder="例如：Maria Korosteleva（可空）">' + esc(lines(p.watch.authors)) + "</textarea></label></div>" +
    '<div class="row2"><label>关注会议（一行一个，命中加分）<textarea class="wVenues" placeholder="例如：CVPR">' + esc(lines(p.watch.venues)) + "</textarea></label>" +
    '<label>关注机构（一行一个，经 OpenAlex 匹配）<textarea class="wInsts" placeholder="例如：ETH Zurich">' + esc(lines(p.watch.institutions)) + "</textarea></label></div>" +
    '<label>近邻论文（arXiv 编号或链接，一行一个；追踪新引用它们的论文）<textarea class="wSeeds" placeholder="例如：2306.03642">' + esc(lines(p.watch.seedPapers)) + "</textarea></label>" +
    '<label>arXiv 分类（逗号分隔）<input type="text" class="wCats" value="' + esc(p.watch.categories.join(", ")) + '"></label>' +
    '<div class="btns"><button class="btn primary wSaveP" data-root="' + esc(p.root) + '">保存</button><button class="btn wRunP" data-root="' + esc(p.root) + '">只运行这个项目</button><button class="btn wDraftP" data-root="' + esc(p.root) + '">根据项目资料生成初稿</button>' + (p.watch.source === "draft" ? '<span class="badge-draft">当前是自动初稿</span>' : "") + "</div>" + (p.guidance ? '<div class="note">' + esc(p.guidance) + '</div>' : "") + "</div>").join("");
  html += "</section>";
  html += '<section><h2>宿主设置</h2><div class="card form"><label><span><input type="checkbox" id="hostMigration"' + (settings.hostSettings?.hostMigration ? ' checked' : '') + '> 连带更新时登记迁移待办（默认关闭）</span></label><div class="note">钩子送达待办并核对各项，都做完就自动删掉；项目宿主在当前工作告一段落后整理已有记录，不暂停或重启训练、评测，不改研究结论和用户原话。完成后同一版本不重复。</div><div class="btns"><button class="btn primary" id="hostSave">保存宿主设置</button></div></div></section>';
  html += '<section><h2>项目登记 <span class="sub">登记的项目会随 Dove 升级自动更新，并显示在面板里</span></h2><div class="card">' +
    settings.registered.map((r) => '<div class="reg"><span class="p">' + esc(r.root) + "</span>" + (r.exists ? "" : '<span class="chip none">目录不存在</span>') + '<button class="btn danger regRemove" data-root="' + esc(r.root) + '">移出登记</button></div>').join("") +
    '<div class="reg"><input type="text" id="regPath" placeholder="已安装 Dove 的项目绝对路径" style="flex:1 1 260px;font:inherit;padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)"><button class="btn" id="regAdd">登记</button><button class="btn" id="regSync">把所有项目更新到当前版本</button></div></div></section>';
  if (settings.canChangePassword) html += '<section><h2>面板密码</h2><div class="card form"><div class="row2"><label>新密码（至少 8 位）<input type="password" id="pw1" autocomplete="new-password"></label><label>再输一次<input type="password" id="pw2" autocomplete="new-password"></label></div><div class="btns"><button class="btn primary" id="pwSave">修改密码</button><span class="note">修改后其他设备需要重新登录。</span></div></div></section>';
  view.innerHTML = html;
  const run = (fn) => async (event) => { const b = event.currentTarget; b.disabled = true; try { await fn(b); } catch (error) { toast(error.message); } finally { b.disabled = false; } };
  const byId = (id) => document.getElementById(id);
  byId("figureSave").addEventListener("click", run(async () => { await act("saveFigureSettings", { settings: { baseURL: byId("figureBaseURL").value, model: byId("figureName").value, apiKey: byId("figureKey").value } }); toast("已保存画图模型设置"); await loadSettings(); }));
  byId("figureClear").addEventListener("click", run(async () => { await act("saveFigureSettings", { settings: { clearApiKey: true } }); toast("已清除本地保存的 Key"); await loadSettings(); }));
  byId("wSave").addEventListener("click", run(async () => { await act("saveWatchGlobal", { settings: { dailyHour: Number(byId("wHour").value), lookbackDays: Number(byId("wDays").value), maxPerDigest: Number(byId("wMax").value), proxy: byId("wProxy").value, supplementOlder: byId("wSupplement").checked } }); toast("已保存"); await loadSettings(); }));
  byId("wRunAll").addEventListener("click", run(() => startWatchFromPanel()));
  byId("hostSave").addEventListener("click", run(async () => { await act("saveHostSettings", { settings: { hostMigration: byId("hostMigration").checked } }); toast("已保存宿主设置"); await loadSettings(); }));
  byId("s2Save").addEventListener("click", run(async () => { if (!byId("s2Key").value.trim()) throw new Error("先粘贴 key"); await act("saveS2Key", { key: byId("s2Key").value }); toast("key 已保存"); await loadSettings(); }));
  if (byId("s2Clear")) byId("s2Clear").addEventListener("click", run(async () => { await act("saveS2Key", { key: "" }); toast("key 已清除"); await loadSettings(); }));
  view.querySelectorAll(".wSaveP").forEach((b) => b.addEventListener("click", run(async (btn) => {
    const card = btn.closest(".card");
    await act("saveWatchConfig", { root: btn.dataset.root, config: { enabled: card.querySelector(".wEnabled").checked, keywords: card.querySelector(".wKeywords").value, authors: card.querySelector(".wAuthors").value, venues: card.querySelector(".wVenues").value, institutions: card.querySelector(".wInsts").value, seedPapers: card.querySelector(".wSeeds").value, categories: card.querySelector(".wCats").value, source: "user" } });
    toast("已保存"); await loadSettings();
  })));
  view.querySelectorAll(".wDraftP").forEach((b) => b.addEventListener("click", run(async (btn) => {
    const draft = await act("draftWatchConfig", { root: btn.dataset.root });
    const card = btn.closest(".card");
    card.querySelector(".wKeywords").value = lines(draft.keywords);
    card.querySelector(".wSeeds").value = lines(draft.seedPapers);
    toast("已填入初稿（还没保存），检查后点保存");
  })));
  view.querySelectorAll(".wRunP").forEach((b) => b.addEventListener("click", run((btn) => startWatchFromPanel(btn.dataset.root))));
  view.querySelectorAll(".regRemove").forEach((b) => b.addEventListener("click", run(async (btn) => { await act("removeProject", { root: btn.dataset.root }); toast("已移出登记"); await loadSettings(); load({ afterAction: true }); })));
  byId("regAdd").addEventListener("click", run(async () => { await act("addProject", { path: byId("regPath").value.trim() }); toast("已登记"); await loadSettings(); load({ afterAction: true }); }));
  byId("regSync").addEventListener("click", run(async () => { const r = await act("syncProjects", {}); toast("更新完成：" + (r || []).map((x) => x.target.split("/").pop() + " " + x.status).join("，")); }));
  if (byId("pwSave")) byId("pwSave").addEventListener("click", run(async () => { if (byId("pw1").value !== byId("pw2").value) throw new Error("两次输入不一致"); await act("changePassword", { password: byId("pw1").value }); byId("pw1").value = byId("pw2").value = ""; toast("密码已修改"); }));
}
function setMode(next) {
  rememberHistory(document.getElementById("view"));
  if (next !== "topics") stopTopicsPolling();
  mode = next;
  document.getElementById("navProjects")?.classList.toggle("on", mode === "overview");
  document.getElementById("navTrends")?.classList.toggle("on", mode === "trends");
  document.getElementById("navSettings")?.classList.toggle("on", mode === "settings");
  document.getElementById("navTopics")?.classList.toggle("on", mode === "topics");
  document.getElementById("navExperience")?.classList.toggle("on", mode === "experience");
  document.getElementById("navCorrections")?.classList.toggle("on", mode === "corrections");
  if (mode === "overview") { history.replaceState(null, "", "#overview"); if (data) { renderList(); renderOverview(); } return; }
  if (mode === "topics") { history.replaceState(null, "", "#topics"); topics = null; renderTopics(); return; }
  if (mode === "experience") { history.replaceState(null, "", "#experience"); experience = null; renderExperience(); return; }
  if (mode === "corrections") { history.replaceState(null, "", "#corrections"); corrections = null; renderCorrections(); return; }
  if (mode === "settings") { history.replaceState(null, "", "#settings"); settings = null; renderSettings(); }
  else if (mode === "trends") { history.replaceState(null, "", "#trends"); trends = null; renderTrends(); }
  else { if (selected) history.replaceState(null, "", "#" + encodeURIComponent(selected)); renderList(); renderView(); }
}
function chooseProject(root) {
  if (mode === "topics") { selected = root; renderTopics(); }
  else select(root);
}
function select(root) {
  stopTopicsPolling();
  selected = root;
  mode = "projects";
  document.getElementById("navProjects")?.classList.remove("on");
  for (const id of ["navSettings", "navTrends", "navTopics", "navExperience", "navCorrections"]) document.getElementById(id)?.classList.remove("on");
  history.replaceState(null, "", "#" + encodeURIComponent(root));
  renderList(); renderView();
}
let dashboardRequest = null;
let dashboardTimer = null;
let dashboardDirty = false;
function stopDashboardPolling() {
  clearTimeout(dashboardTimer);
  dashboardTimer = null;
}
function load({ afterAction = false } = {}) {
  // Only a completed mutation needs a request newer than the one already in flight.
  if (afterAction) dashboardDirty = true;
  if (dashboardRequest) return dashboardRequest;
  stopDashboardPolling();
  if (document.hidden) return Promise.resolve();
  dashboardRequest = Promise.resolve().then(async () => {
    try {
      if (document.hidden) return;
      do {
        dashboardDirty = false;
        try {
          const res = await fetch("/api/dashboard", { cache: "no-store" });
          if (res.status === 401) { location.reload(); return; }
          const body = await res.json();
          if (!res.ok) throw new Error(body.error || res.statusText);
          data = body;
          if (mode === "projects" && (!selected || !data.projects.some((p) => p.root === selected))) selected = data.projects[0]?.root ?? null;
          document.getElementById("meta").textContent = (data.version ? "Dove " + data.version + " · " : "") + data.projects.length + " 个项目 · 读取于 " + new Date(data.generatedAt).toLocaleTimeString();
          if (mode === "topics" && topics) renderTopics();
          else {
            renderList();
            if (mode === "projects") renderView();
            else if (mode === "overview") renderOverview();
          }
        } catch (error) {
          document.getElementById("meta").textContent = data
            ? "刷新失败，显示的是 " + new Date(data.generatedAt).toLocaleTimeString() + " 的数据"
            : "读取失败：" + error.message;
        }
      } while (dashboardDirty && !document.hidden);
    } finally {
      dashboardRequest = null;
      if (!document.hidden) dashboardTimer = setTimeout(load, 30000);
    }
  });
  return dashboardRequest;
}
const backToTop = document.getElementById("backToTop");
function updateBackToTop() { backToTop.hidden = window.scrollY < 300; }
window.addEventListener("scroll", updateBackToTop, { passive: true });
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
updateBackToTop();
document.getElementById("reload").addEventListener("click", () => { load(); if (mode === "settings") loadSettings(); if (mode === "trends") loadTrends(); if (mode === "topics") loadTopics(); if (mode === "experience" || mode === "corrections") loadPage(mode); });
document.getElementById("navProjects")?.addEventListener("click", () => setMode("overview"));
document.getElementById("navSettings")?.addEventListener("click", () => setMode("settings"));
document.getElementById("navTrends")?.addEventListener("click", () => setMode("trends"));
document.getElementById("navTopics")?.addEventListener("click", () => setMode("topics"));
document.getElementById("navExperience")?.addEventListener("click", () => setMode("experience"));
document.getElementById("navCorrections")?.addEventListener("click", () => setMode("corrections"));
if (mode !== "projects" && mode !== "overview") setMode(mode);
document.getElementById("picker").addEventListener("change", (e) => {
  if (e.target.value === "__overview__") setMode("overview");
  else chooseProject(e.target.value);
});
document.getElementById("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopDashboardPolling();
  else load();
});
load();
</script>
</body>
</html>
`;
}
