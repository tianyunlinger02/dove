import { renderDoveAmbientParticipationSection } from "./command-manifest.mjs";
import { USER_RESPONSE_POLICY } from "./user-response-policy.mjs";
import { renderDoveOperatingManual } from "./dove-research-contract.mjs";
import { DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH } from "./dove-author-preferences.mjs";
import { plainObject, sameKeys } from "./util.mjs";

export const DOVE_CLAUDE_SETTINGS_PATH = ".claude/settings.json";
export const DOVE_CLAUDE_AMBIENT_RULE_PATH = ".claude/rules/dove.md";
export const DOVE_CLAUDE_SESSION_START_HOOK_COMMAND = 'dove hook session-start --project "$CLAUDE_PROJECT_DIR"';
export const DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_COMMAND = 'dove hook user-prompt-submit --project "$CLAUDE_PROJECT_DIR"';
export const DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([Object.freeze({ type: "command", command: DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_COMMAND, timeout: 10 })])
});
export const DOVE_CLAUDE_STOP_HOOK_COMMAND = 'dove hook stop --project "$CLAUDE_PROJECT_DIR"';
export const DOVE_CLAUDE_SUBAGENT_START_HOOK_COMMAND = 'dove hook subagent-start --project "$CLAUDE_PROJECT_DIR"';
// Only Dove's own roles get the project snapshot.
export const DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY = Object.freeze({
  matcher: "dove|dove-mentor|dove-check|dove-dreamer",
  hooks: Object.freeze([Object.freeze({ type: "command", command: DOVE_CLAUDE_SUBAGENT_START_HOOK_COMMAND, timeout: 10 })])
});
export const DOVE_CLAUDE_STOP_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([Object.freeze({ type: "command", command: DOVE_CLAUDE_STOP_HOOK_COMMAND, timeout: 10 })])
});
export const DOVE_CLAUDE_STATUS_LINE_COMMAND = 'dove hook statusline --project "$CLAUDE_PROJECT_DIR"';
export const DOVE_CLAUDE_STATUS_LINE = Object.freeze({
  type: "command",
  command: DOVE_CLAUDE_STATUS_LINE_COMMAND
});
export const DOVE_CLAUDE_SESSION_START_HOOK_ENTRY = Object.freeze({
  hooks: Object.freeze([
    Object.freeze({
      type: "command",
      command: DOVE_CLAUDE_SESSION_START_HOOK_COMMAND,
      timeout: 10
    })
  ])
});
function exactManagedHook(value, command, entry) {
  if (!sameKeys(value, Object.keys(entry)) || value.matcher !== entry.matcher || !Array.isArray(value.hooks) || value.hooks.length !== 1) return false;
  const hook = value.hooks[0];
  return sameKeys(hook, ["command", "timeout", "type"])
    && hook.type === "command"
    && hook.command === command
    && hook.timeout === 10;
}

const CLAUDE_HOOKS = Object.freeze({
  SessionStart: Object.freeze({ marker: "dove hook session-start", command: DOVE_CLAUDE_SESSION_START_HOOK_COMMAND, entry: DOVE_CLAUDE_SESSION_START_HOOK_ENTRY }),
  UserPromptSubmit: Object.freeze({ marker: "dove hook user-prompt-submit", command: DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_COMMAND, entry: DOVE_CLAUDE_USER_PROMPT_SUBMIT_HOOK_ENTRY }),
  Stop: Object.freeze({ marker: "dove hook stop", command: DOVE_CLAUDE_STOP_HOOK_COMMAND, entry: DOVE_CLAUDE_STOP_HOOK_ENTRY }),
  SubagentStart: Object.freeze({ marker: "dove hook subagent-start", command: DOVE_CLAUDE_SUBAGENT_START_HOOK_COMMAND, entry: DOVE_CLAUDE_SUBAGENT_START_HOOK_ENTRY })
});

function hookCommandMarkers(eventName) {
  const hook = CLAUDE_HOOKS[eventName];
  if (!hook) throw new Error(`Unsupported Dove Claude hook event: ${eventName}.`);
  return [hook.marker];
}

function referencesManagedHook(value, eventName) {
  if (!plainObject(value) || !Array.isArray(value.hooks)) return false;
  const markers = hookCommandMarkers(eventName);
  return value.hooks.some((hook) => plainObject(hook)
    && typeof hook.command === "string"
    && markers.some((marker) => hook.command.includes(marker)));
}

function mergeManagedHook(entries, eventName, command, managedEntry) {
  const exactEntries = entries.filter((entry) => exactManagedHook(entry, command, managedEntry));
  const conflictingEntries = entries.filter((entry) => referencesManagedHook(entry, eventName) && !exactManagedHook(entry, command, managedEntry));
  if (exactEntries.length > 1 || conflictingEntries.length > 0) {
    throw new Error(`${DOVE_CLAUDE_SETTINGS_PATH} already defines a conflicting Dove-managed ${eventName} hook.`);
  }
  return exactEntries.length === 1 ? { entries, changed: false } : { entries: [...entries, managedEntry], changed: true };
}

function assertClaudeSettingsShape(settings) {
  if (!plainObject(settings)) throw new Error(`${DOVE_CLAUDE_SETTINGS_PATH} must contain a JSON object.`);
  if (settings.hooks !== undefined && !plainObject(settings.hooks)) throw new Error(`${DOVE_CLAUDE_SETTINGS_PATH} hooks must be a JSON object.`);
  return settings.hooks ?? {};
}

/** Add Dove's hook for this event to Claude settings unless the exact entry is already there. */
export function mergeClaudeHookSettings(settings, eventName) {
  const hooks = assertClaudeSettingsShape(settings);
  const entries = hooks[eventName];
  if (entries !== undefined && !Array.isArray(entries)) throw new Error(`${DOVE_CLAUDE_SETTINGS_PATH} hooks.${eventName} must be an array.`);
  const hook = CLAUDE_HOOKS[eventName];
  if (!hook) throw new Error(`Unsupported Dove Claude hook event: ${eventName}.`);
  const merged = mergeManagedHook(entries ?? [], eventName, hook.command, hook.entry);
  if (!merged.changed) return { settings, changed: false };
  return { settings: { ...settings, hooks: { ...hooks, [eventName]: merged.entries } }, changed: true };
}

export function mergeClaudeUserPromptSubmitSettings(settings) {
  return mergeClaudeHookSettings(settings, "UserPromptSubmit");
}

export function renderSharedOperatingManual() {
  return renderDoveOperatingManual({
    responsePolicy: USER_RESPONSE_POLICY,
    participation: renderDoveAmbientParticipationSection(),
    preferencesPath: DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH
  });
}
