import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readHandoffEntries } from "./handoff.mjs";
import { otherHookCli } from "./hook-cli.mjs";
import { cardBlocks, DOVE_IDENTITY_CARD_PATH } from "./identity-card.mjs";
import { PACKAGE_VERSION } from "./package-metadata.mjs";
import { openRootedFilesystem } from "./rooted-filesystem.mjs";
import { parseJsonWithoutDuplicateKeys } from "./strict-json.mjs";

export const HOST_MIGRATION_PENDING_PATH = ".dove/install/MIGRATION_PENDING.md";
export const HOST_MIGRATION_REGISTERED_PATH = ".dove/install/migration-registered.json";
const HEADING = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/u;

// The card still keeps Recent corrections: a field of that name, or a heading naming it.
function keepsRecentCorrections(card) {
  return cardBlocks(card).some((block) => /^Recent corrections$/iu.test(block.name ?? ""))
    || card.split(/\r?\n/u).some((line) => HEADING.test(line) && /Recent corrections/iu.test(line));
}

// Every Round status field holds its value on its own line: what follows it, up
// to a blank line, the next field or a heading, is empty.
function roundStatusOnOneLine(card) {
  return cardBlocks(card).filter((block) => /^Round status$/iu.test(block.name ?? "")).every((block) => {
    const next = block.text.split("\n")[1];
    return next === undefined || !next.trim() || HEADING.test(next);
  });
}

// What a running project changes once to use this release's records, each item
// with how Dove tells from the records that it is done; Dove removes the notice
// once they all are. A new task replaces an unfinished earlier notice, so items
// still worth doing from the previous task are carried in it.
// Leave the items empty in a release that has no host-side migration work.
const MIGRATION_PREAMBLE = "已有研究记录用于接续实际方法，不为整理格式另开工作；只在需要时补已有材料，不重跑、不改结论和用户原话，旧轮次不回改。";
const MIGRATION_ITEMS = Object.freeze([
  {
    text: "身份卡不再有 Recent corrections 一栏：里面的纠正 PRACTICE.md 里还没有的，补成一行（有原话照抄原话和日期），然后删掉这一栏。",
    done: (records) => !records.card || !keepsRecentCorrections(records.card)
  },
  {
    text: `身份卡只记当前状态：\`Round status\` 压成一行（状态加一句在做什么或在等什么），原来写在里面的过程、证据和链接挪进当前轮次文件，不删内容。`,
    done: (records) => !records.card || roundStatusOnOneLine(records.card)
  },
  {
    text: `没有 \`.dove/research/HANDOFF.md\` 就新建，写第一行：\`- YYYY-MM-DD HH:MM · 谁（工具／会话／模型） · 现状（主线、当前轮次、在跑什么） · 依据 · 下一步\`；以后按操作说明“交接”，只在换方向、换核心做法或主线状态变化时追加一行白话。已有的旧行不用改。`,
    done: (records) => records.handoff.length > 0
  }
]);

export const HOST_MIGRATION_TASK = MIGRATION_ITEMS.length
  ? `${MIGRATION_PREAMBLE}\n\n${MIGRATION_ITEMS.map((item, index) => `${index + 1}. ${item.text}`).join("\n")}`
  : "";

function settingsPath(options) {
  const env = options.env ?? process.env;
  const base = env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), ".config");
  if (!path.isAbsolute(base)) throw new Error("Dove user configuration root must be absolute.");
  return path.join(base, "dove/settings.json");
}

function hostSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || (value.hostMigration !== undefined && typeof value.hostMigration !== "boolean")) {
    throw new Error("Dove host settings require boolean hostMigration values.");
  }
  const settings = { ...value };
  delete settings.stopPrompts;
  return { ...settings, hostMigration: value.hostMigration ?? false };
}

export function readHostSettings(options = {}) {
  const fsOps = options.fsOps ?? fs;
  try {
    return hostSettings(parseJsonWithoutDuplicateKeys(fsOps.readFileSync(settingsPath(options), "utf8"), "Dove host settings"));
  } catch (error) {
    if (error?.code === "ENOENT") return { hostMigration: false };
    throw error;
  }
}

export function writeHostSettings(value, options = {}) {
  hostSettings(value);
  const settings = hostSettings({ ...readHostSettings(options), ...value });
  const fsOps = options.fsOps ?? fs;
  const file = settingsPath(options);
  fsOps.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fsOps.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  fsOps.renameSync(temporary, file);
  return settings;
}

function migrationFile(project, relativePath, options) {
  const root = openRootedFilesystem(project, options);
  if (!root.exists(relativePath)) return null;
  return root.readFile(relativePath).toString("utf8");
}

// A record the checks read, following links like the other record readers:
// null when it does not exist; one that exists but cannot be read throws, so
// nothing is decided from it.
function recordText(project, relativePath, options) {
  const fsOps = options.fsOps ?? fs;
  const file = path.join(project, relativePath);
  let stat;
  try {
    stat = fsOps.statSync(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  if (!stat.isFile()) throw new Error(`Dove cannot read ${relativePath} as a file.`);
  return fsOps.readFileSync(file, "utf8");
}

// What only this project needs and the installer cannot do itself.
export function projectMigrationItems(project, options = {}) {
  const items = [];
  const other = otherHookCli(project, options);
  if (other) {
    items.push(`刚装的是 Dove ${options.packageVersion ?? PACKAGE_VERSION}，但这个项目的钩子实际调用的是 ${other.path}（Dove ${other.version ?? "版本未知"}），新版没送到这里。查清是什么让钩子找到它，改成调用新装的这份；改不了就告诉用户。`);
  }
  return items;
}

// The numbers of the current task's items not yet done and how many of this
// project's own items are still open, from the records as they are now (the
// whole card, not the hooks' shortened read). Throws when a record cannot be read.
function openMigrationItems(project, options) {
  const records = {
    card: recordText(project, DOVE_IDENTITY_CARD_PATH, options),
    handoff: readHandoffEntries(project, options)
  };
  return {
    remaining: MIGRATION_ITEMS.flatMap((item, index) => (item.done(records) ? [] : [index + 1])),
    projectItems: projectMigrationItems(project, options).length
  };
}

export function renderHostMigrationPending(version = PACKAGE_VERSION, now = new Date(), body = HOST_MIGRATION_TASK) {
  const timestamp = new Date(now).toISOString();
  return `# Dove ${version} 宿主迁移待办\n\n登记时间：${timestamp}\n\nDove 已更新到 ${version}。迁移只改记录，什么时候做，看现在做会不会打断手上的事：正在等训练或评测结果，就在等的时候做；正在写代码、改稿或做一次实验的中途，做完手上这一步（这一版跑通、这一版编译完）再做；用户正在等你回答问题或做具体任务，先答完、做完再做；正在写决定备忘或回应 Dove 的追问，交出去之后再做。别的情况也按会不会打断手上的事来定。不打断当前在跑的任务，不暂停或重启训练/评测，不改动研究结论和用户原话，不重算任何结果。Dove 每次会自己核对各项，都做完就删掉这份待办，不用手动删；做了什么在回复里说一句。此待办不取代用户当前请求或其写入限制。\n\n${body}\n`;
}

export function prepareHostMigration(project, options = {}) {
  const version = options.packageVersion ?? PACKAGE_VERSION;
  if (version !== PACKAGE_VERSION || !migrationEnabled(options)) return [];
  const registered = migrationFile(project, HOST_MIGRATION_REGISTERED_PATH, options);
  const prior = registered ? parseJsonWithoutDuplicateKeys(registered, HOST_MIGRATION_REGISTERED_PATH) : null;
  // Register only when the migration content itself changed; a release that
  // keeps the same task leaves completed projects alone. Records written
  // before the task was stored compare by version, as they did then.
  const taskDone = !HOST_MIGRATION_TASK || Boolean(prior && (prior.task === undefined ? prior.version === version : prior.task === HOST_MIGRATION_TASK));
  // This project's own items (for example hooks that run another copy of Dove)
  // are registered once each and dropped when the problem is gone.
  const items = projectMigrationItems(project, options);
  const itemsText = items.join("\n");
  if (taskDone && itemsText === (prior?.items ?? "")) return [];
  const record = { root: project, relativePath: HOST_MIGRATION_REGISTERED_PATH, content: `${JSON.stringify({ version, task: HOST_MIGRATION_TASK, ...(itemsText ? { items: itemsText } : {}) })}\n`, force: true };
  if (taskDone && !items.length) return [record];
  // The current task already contains every earlier item, so it replaces any
  // unfinished notice instead of stacking another copy after it; an unfinished
  // notice that still holds the release task keeps it.
  const unfinished = migrationFile(project, HOST_MIGRATION_PENDING_PATH, options);
  const withTask = Boolean(HOST_MIGRATION_TASK) && (!taskDone || Boolean(unfinished?.includes(HOST_MIGRATION_TASK)));
  const body = [withTask ? HOST_MIGRATION_TASK : "", items.length ? `这个项目另有一项：\n${items.map((item) => `- ${item}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
  return [{ root: project, relativePath: HOST_MIGRATION_PENDING_PATH, content: renderHostMigrationPending(version, options.now, body), force: true }, record];
}

// A settings file that does not parse (for example after a hand edit) turns
// migration off instead of taking install or the hooks down.
function migrationEnabled(options) {
  try {
    return readHostSettings(options).hostMigration === true;
  } catch {
    return false;
  }
}

/**
 * Dove's own check of a pending notice, for the hooks. The current task carries
 * every earlier item still worth doing, so its items decide even for an older
 * notice: when they and this project's own items are all done, the notice is
 * removed (the registration record stays, so the same task is not registered
 * again). Returns { removed: true }, { removed: false, remaining (item numbers),
 * projectItems (count) }, or null when migration is off, nothing is pending or
 * something cannot be read or removed. Never throws.
 */
export function settleHostMigration(project, options = {}) {
  try {
    if (!project || !migrationEnabled(options)) return null;
    const root = openRootedFilesystem(project, options);
    if (!root.exists(HOST_MIGRATION_PENDING_PATH)) return null;
    const open = openMigrationItems(project, options);
    if (open.remaining.length || open.projectItems) return { removed: false, ...open };
    root.unlink(HOST_MIGRATION_PENDING_PATH);
    return { removed: true };
  } catch {
    return null;
  }
}

// One line after the notice naming what Dove's check found still open; "" when
// nothing is open or the records cannot be read. Open items the notice does not
// show (an earlier notice, or one written for this project's own item) follow
// in full.
function checkedNote(pending, project, options) {
  let open;
  try {
    open = openMigrationItems(project, options);
  } catch {
    return "";
  }
  const left = [open.remaining.length ? `第 ${open.remaining.join("、")} 项` : "", open.projectItems ? "这个项目另有的一项" : ""].filter(Boolean);
  if (!left.length) return "";
  const line = `Dove 已核对：还差${left.join("、")}；都做完后这份待办会自动删掉。`;
  const unseen = open.remaining.filter((number) => !pending.includes(MIGRATION_ITEMS[number - 1].text));
  if (!unseen.length) return line;
  return `${line}第 ${unseen.join("、")} 项按现在的要求做：\n${unseen.map((number) => `${number}. ${MIGRATION_ITEMS[number - 1].text}`).join("\n")}`;
}

/** The pending notice and what is still open, for the hooks; "" when none or migration is off. Only reads. */
export function hostMigrationContext(project, options = {}) {
  if (!project || !migrationEnabled(options)) return "";
  const pending = migrationFile(project, HOST_MIGRATION_PENDING_PATH, options)?.trim();
  if (!pending) return "";
  const checked = checkedNote(pending, project, options);
  return `\n\n${pending}${checked ? `\n\n${checked}` : ""}`;
}
