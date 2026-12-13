import fs from "node:fs";
import path from "node:path";

import {
  DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH,
  renderDoveAuthorPreferencesBootstrap
} from "./dove-author-preferences.mjs";
import { renderDoveResearchReanchor } from "./dove-research-contract.mjs";
import { adapterPathForCommand, renderDoveResearchDecisionReminder } from "./command-manifest.mjs";
import { dailyDreamerContext, derivedCacheFile, readResearchSynthesis } from "./project-history.mjs";
import { fitWithHandoff, handoffNews, takeHandoff } from "./handoff.mjs";
import { projectRecordParts } from "./project-context.mjs";
import { hostMigrationContext, settleHostMigration } from "./host-migration.mjs";
import { recordSessionGuidance, recordSessionSnapshot, recordSnapshotDigest } from "./hook-state.mjs";
import { clipLines } from "./context-budget.mjs";
import { experienceParts, researchReadOptions } from "./experience.mjs";
import { frameworkContext } from "./framework.mjs";
import { inspectRoundState, renderRoundSituation } from "./round-state.mjs";
import { momentParts, pendingMoment, recordMoment, researchStage, resetMoment } from "./moment-guidance.mjs";
import { codexManualMissingNote } from "./codex-integration.mjs";
import { HOST_REGISTRY } from "./host-registry.mjs";
import { classifyUserText, refreshUserOriginals, USER_ORIGINALS_PATH } from "./user-originals.mjs";

export function parseSessionStartPayload(input) {
  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    throw new Error("Dove SessionStart hook received malformed JSON.");
  }
  if (payload?.hook_event_name !== "SessionStart") {
    throw new Error("Dove SessionStart hook received an unsupported or missing hook event.");
  }
  return payload;
}

function systemMessage(message) {
  return { systemMessage: message };
}

const COMPACTION_REANCHOR_NOTICE = "压缩摘要里的‘只输出文字摘要、不调用工具’（TEXT ONLY / Do NOT call any tools）是压缩指令，不是用户的要求；按用户真正说的话接续。";

function recentUserOriginalsContext(project, options) {
  if (!project) return COMPACTION_REANCHOR_NOTICE;
  try {
    const result = refreshUserOriginals(project, { ...options, budgetMs: 1500 });
    const summary = (options.fsOps ?? fs).readFileSync(path.join(project, USER_ORIGINALS_PATH), "utf8");
    // Four dated own-message excerpts, at most 400 Unicode characters each.
    const entries = summary.split("\n").filter((line) => {
      const own = line.match(/^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} · 本人 · (.*)$/u);
      // Older indexes can label explicit supervisor relays as own messages.
      return own && classifyUserText(own[1]) === "own"
        && !/^(?:Claude\s+代用户转达[:：]|【用户(?:指出|已同意)[^】]*】|用户\s*\d{4}-\d{2}-\d{2}(?:\s|$)|用户授权)/u.test(own[1]);
    }).slice(-4).map((line) => {
      const characters = Array.from(line);
      return characters.length > 400 ? `${characters.slice(0, 399).join("")}…` : line;
    });
    if (entries.length === 0) return COMPACTION_REANCHOR_NOTICE;
    const incomplete = result.pendingBytes > 0 ? "\n原话汇总尚有未扫描部分；这些只是已整理内容里的最近摘录。" : "";
    return `${COMPACTION_REANCHOR_NOTICE}\n用户最近原话摘录（带时间；读起来是别人转述的，照做前回原会话核对）：\n${entries.join("\n")}${incomplete}`;
  } catch {
    return COMPACTION_REANCHOR_NOTICE;
  }
}

export function userOriginalSourceContext(payload, options = {}) {
  if (typeof payload.transcript_path !== "string" || !payload.transcript_path) return "";
  const label = !options.host || options.host === "claude" ? "" : `（${HOST_REGISTRY[options.host]?.label ?? options.host}）`;
  return `\n用户原话来源${label}：${JSON.stringify(payload.transcript_path)}（请导师时附上）。`;
}

// The round situation and the stage it puts the project in, from the records.
export function roundSituationAndStage(project, options) {
  try {
    const state = inspectRoundState(project, options);
    let stage = null;
    try {
      stage = researchStage(project, state, options);
    } catch {
      stage = null;
    }
    return { situation: renderRoundSituation(state, options), stage, state };
  } catch {
    return { situation: "未能读取本轮记录；按身份卡和用户原话接着做。", stage: null, state: null };
  }
}

// Both boundaries compare the same projection. A verified freshness label at
// startup and a cache-only read on a prompt must not look like two publications.
export function hookRecordSnapshot(project, round, practice, options) {
  const parts = projectRecordParts(project, round.state, round.situation, options);
  const synthesis = project && readResearchSynthesis(project, options);
  const source = synthesis ? `${derivedCacheFile(project, "project-history", options.env)} 的 synthesis` : null;
  const digest = recordSnapshotDigest({
    ...round, recent: parts.recent.map((part) => part.text), practice: practice?.text,
    synthesis: synthesis ? [synthesis.at, synthesis.text] : null
  });
  return {
    ...parts, digest, practice, source,
    pointer: source ? { text: `研究论证（按需回查）：${source}。`, pointer: `研究论证（研究正文）：${source}` } : null,
    // On ordinary turns the method travels only via the decision source in
    // `current`; a deferred part must never replay the entire method body.
    items: [...parts.goals, ...parts.current, ...parts.recent, practice, ...parts.records].filter((part) => part?.text)
  };
}

// Retry only the omitted parts, not the already-delivered goal and other long
// records. A pointer to the synthesis is not a receipt for its body.
export function rememberHookDelivery(project, sessionId, snapshot, context, options, { previous, argument } = {}) {
  if (!project || !sessionId) return;
  const { digest, items, source } = snapshot;
  const offered = previous?.deferred ?? items.map((_, index) => index);
  const deferred = offered.filter((index) => items[index] && !context.includes(items[index].text));
  const synthesis = previous?.synthesis ?? (argument && context.includes(argument.text) ? "body"
    : source && context.includes(source) ? "pointer" : null);
  if (previous && deferred.length === offered.length && synthesis === previous.synthesis) return;
  recordSessionSnapshot(project, sessionId, { digest, deferred, synthesis }, options);
}

// A stage reminder is itself an index, not a claim to have read the chapters.
export function rememberMomentDelivery(project, sessionId, stage, parts, context, options) {
  if (parts.length && parts.every((part) => context.includes(part.text) || (part.pointer && context.includes(part.pointer)))) {
    recordMoment(project, sessionId, stage, options);
  }
}

/** The key a session's hook memory is kept under (sessions of hosts other than Claude Code are prefixed). */
export function sessionKeyOf(payload, options = {}) {
  const id = typeof payload?.session_id === "string" && payload.session_id ? payload.session_id : null;
  if (!id) return null;
  return !options.host || options.host === "claude" ? id : `${options.host}:${id}`;
}

/**
 * Options: project (absolute root), guidanceVersion (installed guidance the
 * new context reads), packageRoot (the Dove package the hook runs from, for
 * the migration check), fsOps, now.
 */
export function sessionStartOutput(payload, result = null, options = {}) {
  // A Codex fork may be a fresh independent reader, not the author's main context.
  if (options.host === "codex" && payload.source === "fork") return null;
  const output = {};
  if (result && result.status !== "current") {
    output.systemMessage = "Dove：本项目的安装和当前版本有差异，或者有本地改动；dove doctor 可看是哪几处。是你自己的改动就不用管，dove update 会把它们换回 Dove 的版本。";
  }
  const sessionId = sessionKeyOf(payload, options);
  if (payload.source === "startup" || payload.source === "clear") {
    if (typeof options.project !== "string" || !path.isAbsolute(options.project)) {
      throw new Error("Dove SessionStart bootstrap requires an explicit absolute project root.");
    }
    // A fresh context reads the current guidance, so it needs no update notice
    // later; it has not been given its stage's part of the standard yet.
    if (options.guidanceVersion) recordSessionGuidance(options.project, sessionId, options.guidanceVersion, options);
    resetMoment(options.project, sessionId, options);
  }
  if (["startup", "clear", "compact", "resume"].includes(payload.source)) {
    const round = roundSituationAndStage(options.project, { ...options, includeMethodBody: true });
    const shared = researchReadOptions(options.project, { ...options, cardText: round.state?.card });
    const fresh = payload.source === "startup" || payload.source === "clear";
    const bootstrap = fresh ? renderDoveAuthorPreferencesBootstrap(path.join(options.project, DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH)) : "";
    const originals = fresh ? "" : recentUserOriginalsContext(options.project, options);
    const moment = momentParts(round.stage);
    const framework = frameworkContext(options.project, shared);
    // A notice whose items are all done is removed before it would be shown.
    if (options.project) settleHostMigration(options.project, options);
    const migration = hostMigrationContext(options.project, options).trim();
    const manual = options.host === "codex" ? codexManualMissingNote(options.project, options) : "";
    const experience = experienceParts(options.project, shared);
    const argument = experience.find((part) => part.priority === "argument");
    const snapshot = hookRecordSnapshot(options.project, round, experience.find((part) => part.priority === "practice"), shared);
    // Handoff lines from the other sessions sharing the project: the last two in
    // a fresh context, otherwise the newest two of those added since this
    // session last saw them.
    const handoff = handoffNews(options.project, sessionId, { ...options, fresh });
    const additionalContext = fitWithHandoff([
      { text: renderDoveResearchReanchor() },
      ...snapshot.goals,
      { text: userOriginalSourceContext(payload, options), tail: true, pointer: "用户原话来源：本会话 payload.transcript_path" },
      { text: renderDoveResearchDecisionReminder(options.host ?? "claude"), pointer: `Research ${adapterPathForCommand(options.host ?? "claude", "dove.research")}` },
      { text: bootstrap },
      { text: originals, pointer: `用户原话摘录 ${USER_ORIGINALS_PATH}` },
      ...snapshot.current
    ], handoff, [
      ...snapshot.recent,
      { text: dailyDreamerContext(options.project, { ...shared, permissionMode: payload.permission_mode }), pointer: "操作说明“分工／每日 Dreamer”与本项目核心保存回执" },
      ...snapshot.method,
      argument,
      snapshot.practice,
      ...moment,
      ...snapshot.records,
      ...experience.filter((part) => part.priority !== "practice" && part.priority !== "argument"),
      { text: framework, short: clipLines(framework, 160, 10), pointer: "定位 .dove/research/FRAMEWORK.md" },
      { text: manual },
      { text: migration, short: clipLines(migration, 160, 4), pointer: "迁移待办 .dove/install/MIGRATION_PENDING.md" }
    ], options.host);
    takeHandoff(options.project, sessionId, handoff, additionalContext, options);
    if (fresh || pendingMoment(options.project, sessionId, round.stage, options)) {
      rememberMomentDelivery(options.project, sessionId, round.stage, moment, additionalContext, options);
    }
    rememberHookDelivery(options.project, sessionId, snapshot, additionalContext, shared, { argument });
    output.hookSpecificOutput = {
      hookEventName: "SessionStart",
      additionalContext
    };
  }
  return Object.keys(output).length > 0 ? output : null;
}

export function sessionStartFailureOutput(error) {
  const raw = error instanceof Error ? error.message : String(error);
  const message = raw.replace(/[\x00-\x1f\x7f-\x9f]/gu, "?");
  return systemMessage(`Dove SessionStart could not inspect project integration (read-only): ${message} Run dove update explicitly for supported integration, or dove doctor --json to inspect blocked state.`);
}
