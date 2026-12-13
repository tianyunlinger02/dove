import { DOVE_RESEARCH_AGENT_NAME, DOVE_RESEARCH_CHECK_AGENT_NAME, DOVE_RESEARCH_DREAMER_NAME, DOVE_RESEARCH_MENTOR_NAME } from "./dove-research-contract.mjs";
import { projectContext } from "./project-context.mjs";

// Only the four author-side roles share project records. Independent paper
// reviewers receive just their assigned materials, never this snapshot or its
// handoff log. Role starts do not use the main session's unread cursor.
export const DOVE_SUBAGENT_ROLES = Object.freeze([DOVE_RESEARCH_AGENT_NAME, DOVE_RESEARCH_MENTOR_NAME, DOVE_RESEARCH_CHECK_AGENT_NAME, DOVE_RESEARCH_DREAMER_NAME]);

export function parseSubagentStartPayload(input) {
  const payload = JSON.parse(input);
  if (payload?.hook_event_name !== "SubagentStart") throw new Error("Dove SubagentStart hook received an unsupported event.");
  return payload;
}

/** The snapshot for one of Dove's roles; null for any other subagent. */
export function subagentStartOutput(payload, options = {}) {
  if (!DOVE_SUBAGENT_ROLES.includes(payload?.agent_type)) return null;
  return { hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: projectContext(options.project, options) } };
}
