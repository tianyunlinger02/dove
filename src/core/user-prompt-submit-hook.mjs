import { DOVE_RESEARCH_QUALITY_REFERENCE_PATH, renderDoveMessageReminder } from "./dove-research-contract.mjs";
import { adapterPathForCommand, renderDoveResearchDecisionReminder } from "./command-manifest.mjs";
import { DOVE_CLAUDE_AMBIENT_RULE_PATH } from "./ambient-policy.mjs";
import { clipLines } from "./context-budget.mjs";
import { DOVE_IDENTITY_CARD_PATH } from "./identity-card.mjs";
import { researchReadOptions } from "./experience.mjs";
import { hostMigrationContext, settleHostMigration } from "./host-migration.mjs";
import { recentGuidanceChanges } from "./guidance-changes.mjs";
import { seenGuidanceVersion, seenSessionSnapshot, takeGuidanceUpdateNotice } from "./hook-state.mjs";
import { HOST_REGISTRY, PROJECT_HOST_IDS } from "./host-registry.mjs";
import { PACKAGE_VERSION } from "./package-metadata.mjs";
import { readProjectInstallationManifest } from "./project-installation-manifest.mjs";
import { dailyDreamerContext } from "./project-history.mjs";
import { fitWithHandoff, handoffNews, takeHandoff } from "./handoff.mjs";
import { practiceContext, readPractice } from "./practice.mjs";
import { momentParts, noteBackgroundReturn, pendingMoment } from "./moment-guidance.mjs";
import { roundRecordSources } from "./round-state.mjs";
import { hookRecordSnapshot, rememberHookDelivery, rememberMomentDelivery, roundSituationAndStage, sessionKeyOf, userOriginalSourceContext } from "./session-start-hook.mjs";
import { isDovePush } from "./stop-hook.mjs";

// The installed guidance version comes from the project manifest. An older
// installation still gets the project context, with one line naming the gap.
export function inspectCurrentPromptGuidance(project, options = {}) {
  const manifest = readProjectInstallationManifest(project, { fsOps: options.fsOps, hostIds: PROJECT_HOST_IDS });
  const host = options.host ?? "claude";
  if (!HOST_REGISTRY[host]?.capabilities.projectHooks || !manifest?.hosts?.includes(host)) throw new Error(`Dove prompt guidance requires ${HOST_REGISTRY[host]?.label ?? host} integration.`);
  const guidance = { version: manifest.package.version };
  const cliVersion = options.packageVersion ?? PACKAGE_VERSION;
  if (guidance.version !== cliVersion) guidance.note = `项目指导为 ${guidance.version}，命令行为 ${cliVersion}；方便时用 dove update 同步，不影响当前请求。`;
  return guidance;
}

function currentGuidanceReading(host = "claude") {
  const manual = host === "claude" ? DOVE_CLAUDE_AMBIENT_RULE_PATH : ".dove/install/OPERATING_MANUAL.md";
  return `当前操作说明 ${manual} 的“分工”“七个时刻”，研究标准 ${DOVE_RESEARCH_QUALITY_REFERENCE_PATH} 的“科研结点与推进”“构思和重拟方法”`;
}

/** The notice for a session that last saw `options.since`; "" when no relevant change is listed. */
export function guidanceUpdateNotice(version, options = {}) {
  const changes = recentGuidanceChanges(3, { since: options.since ?? null, version });
  if (!changes) return "";
  const scope = options.since ? `${options.since} 之后的近期变更` : "近期变更";
  return `Dove 指导已更新到 ${version}。${scope}：\n${changes}\n以上是由新到旧的变更摘要，不是全部历史，也不是并列规则；较新修订取代旧说法。实际操作和判断查${currentGuidanceReading(options.host)}。本会话只提示这一次。`;
}

export function parseUserPromptSubmitPayload(input) {
  let payload;
  try {
    payload = JSON.parse(input);
  } catch {
    throw new Error("Dove UserPromptSubmit hook received malformed JSON.");
  }
  if (payload?.hook_event_name !== "UserPromptSubmit" || typeof payload.prompt !== "string") {
    throw new Error("Dove UserPromptSubmit hook received an unsupported or invalid prompt event.");
  }
  return payload;
}

// Notifications, wake-ups, and what subagents or teammates send back are not
// the user speaking: label the source and point to the existing research
// records, without replaying the whole project context.
function automaticPrompt(prompt) {
  return /^<(?:task-notification|scheduled-wakeup|background-task|agent-message|teammate-message)(?:\s|>)/u.test(prompt)
    || /^Another Claude session sent a message/u.test(prompt)
    || /^<system-reminder>\s*\[SYSTEM NOTIFICATION - NOT USER INPUT\]/u.test(prompt)
    || prompt === "[Your previous response had no visible output. Please continue and produce a user-visible response.]";
}

// Background subagents or tasks handing back their results.
function backgroundReturn(prompt) {
  return /^<(?:task-notification|background-task)(?:\s|>)/u.test(prompt);
}

function researchContinuationPart(state) {
  const round = state?.currentRound;
  const method = state?.methodDesign?.source;
  if (!round?.brief && !round?.result && !method) return null;
  const identity = `${DOVE_IDENTITY_CARD_PATH} 的主线、核心能力、完成标准与用户边界`;
  const records = roundRecordSources(state);
  const sources = [identity, records, method && `当前方法：.dove/research/${method} 的“## 方法设计”`].filter(Boolean);
  return {
    text: `研究接续材料（作相关判断前按需读）：${sources.join("；")}。`,
    pointer: `研究接续：${identity}，以及卡片所指的轮次与方法记录`
  };
}

/** Ordinary turns compare the bounded record projection and the saved synthesis,
 * not the entire project inventory. Notifications get pointers only, never a
 * record receipt. The handoff cursor is independent of both paths. */
export function userPromptSubmitOutput(payload, guidance, options = {}) {
  if (payload?.hook_event_name !== "UserPromptSubmit" || typeof payload.prompt !== "string") {
    throw new Error("Dove UserPromptSubmit hook requires a valid prompt event.");
  }
  if (!guidance) throw new Error("Dove UserPromptSubmit hook requires verified project guidance.");
  if (isDovePush(payload.prompt)) return null;
  const sessionId = sessionKeyOf(payload, options);
  const prompt = payload.prompt.trim();
  const automatic = automaticPrompt(prompt);
  const round = roundSituationAndStage(options.project, { ...options, includeMethodBody: !automatic });
  const moment = pendingMoment(options.project, sessionId, round.stage, options) ? momentParts(round.stage) : [];
  const shared = researchReadOptions(options.project, { ...options, verifyRecords: false });
  const research = [
    { text: renderDoveResearchDecisionReminder(options.host ?? "claude"), pointer: `Research ${adapterPathForCommand(options.host ?? "claude", "dove.research")}` },
    { text: dailyDreamerContext(options.project, { ...shared, permissionMode: payload.permission_mode }), pointer: "操作说明“分工／每日 Dreamer”与本项目核心保存回执" }
  ];
  // Handoff lines other sessions added since this one last saw the log; they
  // ride along on every path and are not a record change.
  const handoff = options.project && sessionId ? handoffNews(options.project, sessionId, options) : null;
  if (automatic) {
    const notice = `Dove ${guidance.version} · 自动通知，不是用户的新要求。`;
    const additionalContext = fitWithHandoff([{ text: notice }, ...research, researchContinuationPart(round.state), ...moment], handoff, [], options.host);
    takeHandoff(options.project, sessionId, handoff, additionalContext, options);
    rememberMomentDelivery(options.project, sessionId, round.stage, moment, additionalContext, options);
    // Set this after any stage change: a simultaneous return still earns a nudge.
    if (options.project && sessionId && backgroundReturn(prompt)) noteBackgroundReturn(options.project, sessionId, options);
    return {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext
      }
    };
  }
  const seen = options.project ? seenGuidanceVersion(options.project, sessionId, options) : null;
  const update = options.project && sessionId && seen !== guidance.version
    ? guidanceUpdateNotice(guidance.version, { ...options, since: seen })
    : "";
  const practice = practiceContext(readPractice(options.project, options), 3);
  const snapshot = hookRecordSnapshot(options.project, round, practice ? { text: practice, pointer: "做法更正 .dove/research/PRACTICE.md" } : null, shared);
  const previous = seenSessionSnapshot(options.project, sessionId, options);
  const unchanged = previous?.digest === snapshot.digest;
  const status = unchanged ? " · 接续记录未变，仅给出处的材料按需回查。"
    : previous ? " · 接续材料有变化，以下按原件核实，不一定有新实测。" : "";
  // A notice whose items are all done is removed before it would be shown.
  if (options.project) settleHostMigration(options.project, options);
  const migration = hostMigrationContext(options.project, options).trim();
  const context = fitWithHandoff([
    { text: `Dove ${guidance.version}${status}` },
    ...(!unchanged ? [{ text: renderDoveMessageReminder() }, ...snapshot.goals] : []),
    { text: userOriginalSourceContext(payload, options), tail: true, pointer: "用户原话来源：本会话 payload.transcript_path" },
    ...research,
    ...(!unchanged ? snapshot.current : [])
  ], handoff, [
    ...(unchanged ? previous.deferred.map((index) => snapshot.items[index]) : [...snapshot.recent, snapshot.practice]),
    !unchanged || !previous.synthesis ? snapshot.pointer : null,
    { text: update, pointer: `指导变更摘要未送达；查${currentGuidanceReading(options.host)}` },
    ...moment,
    ...(!unchanged ? snapshot.records : []),
    { text: guidance.note },
    { text: migration, short: clipLines(migration, 160, 4), pointer: "迁移待办 .dove/install/MIGRATION_PENDING.md" }
  ], options.host);
  takeHandoff(options.project, sessionId, handoff, context, options);
  rememberMomentDelivery(options.project, sessionId, round.stage, moment, context, options);
  if (update && context.includes(update)) {
    takeGuidanceUpdateNotice(options.project, sessionId, guidance.version, options);
  }
  rememberHookDelivery(options.project, sessionId, snapshot, context, shared, { previous: unchanged ? previous : null });
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: context
    }
  };
}

export function userPromptSubmitAttentionOutput() {
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: "Dove 未读到本项目安装信息，本轮未附身份卡；dove doctor 可查看原因。仍按用户请求做事。"
    }
  };
}

export function userPromptSubmitFailureOutput(error) {
  const raw = error instanceof Error ? error.message : String(error);
  const message = raw.replace(/[\x00-\x1f\x7f-\x9f]/gu, "?");
  return {
    systemMessage: `Dove UserPromptSubmit could not deliver its read-only guidance: ${message}`
  };
}
