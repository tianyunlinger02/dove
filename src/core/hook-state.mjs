import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Small per-project memory of which guidance version and record digest each
// session has seen. Losing it only repeats a notice or snapshot once; it never
// holds research content.
export const HOOK_STATE_PATH = ".dove/install/hook-state.json";
const MAX_SESSIONS = 200;

export function readHookState(project, options = {}) {
  const fsOps = options.fsOps ?? fs;
  try {
    const value = JSON.parse(fsOps.readFileSync(path.join(project, HOOK_STATE_PATH), "utf8"));
    return {
      sessions: value?.sessions && typeof value.sessions === "object" && !Array.isArray(value.sessions) ? value.sessions : {}
    };
  } catch {
    return { sessions: {} };
  }
}

function newest(entries, limit, time) {
  return Object.fromEntries(Object.entries(entries).sort((left, right) => String(time(right[1])).localeCompare(String(time(left[1])))).slice(0, limit));
}

// Read, change and write back in one step; a failed write is ignored.
export function updateHookState(project, change, options = {}) {
  const fsOps = options.fsOps ?? fs;
  const state = readHookState(project, options);
  change(state);
  const next = {
    sessions: newest(state.sessions, MAX_SESSIONS, (entry) => entry?.at ?? "")
  };
  const file = path.join(project, HOOK_STATE_PATH);
  try {
    fsOps.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fsOps.writeFileSync(temporary, `${JSON.stringify(next)}\n`);
    fsOps.renameSync(temporary, file);
  } catch {
    // The hooks still answer; at worst a notice repeats once.
  }
  return next;
}

/** Remember that this session read the guidance of this version (at startup or /clear). */
export function recordSessionGuidance(project, sessionId, version, options = {}) {
  if (!project || typeof sessionId !== "string" || !sessionId) return;
  updateHookState(project, (state) => {
    const previous = state.sessions[sessionId];
    const base = previous && typeof previous === "object" ? previous : {};
    state.sessions[sessionId] = { ...base, version, at: new Date(options.now ?? Date.now()).toISOString() };
  }, options);
}

/** The guidance version this session was last told about, or null. */
export function seenGuidanceVersion(project, sessionId, options = {}) {
  if (!project || typeof sessionId !== "string" || !sessionId) return null;
  const seen = readHookState(project, options).sessions[sessionId]?.version;
  return typeof seen === "string" && seen ? seen : null;
}

export function takeGuidanceUpdateNotice(project, sessionId, version, options = {}) {
  if (!project || typeof sessionId !== "string" || !sessionId) return false;
  const seen = readHookState(project, options).sessions[sessionId]?.version;
  if (seen === version) return false;
  recordSessionGuidance(project, sessionId, version, options);
  return true;
}

/** Hash the complete selected records, not a prefix, a file clock or a history scan. */
export function recordSnapshotDigest({ state, stage, situation, recent, practice, synthesis } = {}) {
  const payload = JSON.stringify([
    state?.card, stage, situation, state?.currentRound, recent ?? state?.rounds,
    state?.methodDesign, state?.methodSource, state?.methodError, state?.methodReplyStatus, state?.nextAction,
    state?.evaluationFile, state?.mainMetric, state?.pending, practice, synthesis
  ], (key, value) => key === "mtime" || key === "createdAt" ? undefined : value);
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function seenSessionSnapshot(project, sessionId, options = {}) {
  if (!project || typeof sessionId !== "string" || !sessionId) return null;
  const seen = readHookState(project, options).sessions[sessionId]?.snapshot;
  return typeof seen?.digest === "string" && Array.isArray(seen.deferred) ? seen : null;
}

/** The digest identifies the projection. Deferred indexes and a separate
 * synthesis receipt distinguish delivered text from an on-demand pointer. */
export function recordSessionSnapshot(project, sessionId, snapshot, options = {}) {
  if (!project || typeof sessionId !== "string" || !sessionId || !snapshot?.digest) return;
  updateHookState(project, (state) => {
    const previous = state.sessions[sessionId];
    const base = previous && typeof previous === "object" ? previous : {};
    state.sessions[sessionId] = { ...base, snapshot, at: new Date(options.now ?? Date.now()).toISOString() };
  }, options);
}
