// Host transcript formats only: provenance is not research intent or consent.
// Consumers choose which kinds to retain; tool bodies and rendered attachments
// are never used as a substitute for actual message text.
const AUTOMATIC = /^(?:<(?:system-reminder|task-notification|environment_context)(?:\s|>)|\[Image|\[Your previous response|\[Request interrupted|Base directory for this skill|Stop hook feedback|Caveat:|# AGENTS\.md|Another Claude session sent)/u;
const DELEGATED = /^<(?:agent-message|teammate-message|cross-session-message)(?:\s|>)/u;
const SUMMARY = /^(?:This session is being continued|Continue the conversation from where)/u;
const TOOL_BLOCKS = new Set(["tool_result", "tool_use", "toolCall"]);

function textsOf(content, types) {
  if (typeof content === "string") return [content];
  return Array.isArray(content) ? content.filter((block) => types.includes(block?.type) && typeof block.text === "string").map((block) => block.text) : [];
}

/**
 * Actual text blocks with their transport role and provenance kind:
 * human, assistant, delegated, automatic, tool, summary or unknown.
 * A normal host user-message is human unless its source metadata says otherwise.
 * Only the verified queued human shape is human; queue lifecycle records are not
 * messages. eventIds identify delivery copies, never equal-looking message text.
 */
export function sessionMessages(record, source = {}) {
  if (!record || typeof record !== "object") return [];
  const host = source.host ?? "claude";
  let role;
  let content;
  let types = ["text"];
  let origin = record.origin;
  let queued = false;
  let human = false;
  let time = record.timestamp;
  if (host === "claude") {
    if (record.type === "attachment" && record.attachment?.type === "queued_command") {
      const attachment = record.attachment;
      queued = true;
      role = "user";
      content = attachment.prompt;
      origin = attachment.origin;
      human = origin?.kind === "human" && attachment.humanTurn === true && attachment.commandMode === "prompt";
      time ??= attachment.timestamp;
    } else if (["user", "assistant"].includes(record.type)) {
      role = record.message?.role ?? record.type;
      content = record.message?.content;
      human = role === "user" && record.type === "user";
      if (role !== record.type) return [];
    } else return [];
  } else if (host === "codex") {
    if (record.type !== "response_item" || record.payload?.type !== "message") return [];
    role = record.payload.role;
    content = record.payload.content;
    origin = record.payload.origin ?? origin;
    human = role === "user";
    types = ["text", "input_text", "output_text"];
  } else if (host === "pi") {
    if (record.type === "custom_message") {
      role = "system";
      content = record.content;
    } else if (record.type === "message") {
      role = record.message?.role;
      content = record.message?.content;
      origin = record.message?.origin ?? origin;
      human = role === "user";
    } else return [];
  } else return [];

  const hasTool = Array.isArray(content) && content.some((block) => TOOL_BLOCKS.has(block?.type));
  let kind = role === "assistant" ? "assistant" : human ? "human" : "unknown";
  if (role === "tool" || role === "toolResult" || (role === "user" && hasTool)) kind = "tool";
  else if (record.isCompactSummary) kind = "summary";
  else if (record.isMeta || role === "system" || record.humanTurn === false) kind = "automatic";
  else if (source.sub || record.isSidechain) kind = "delegated";
  else if (role === "user" && origin != null && origin.kind !== "human") kind = "unknown";

  const eventIds = [];
  const event = host === "pi" ? record.id : record.uuid;
  if (typeof event === "string" && event) eventIds.push(`event:${event}`);
  if (host === "claude" && kind === "human") {
    const attachment = queued ? record.attachment : null;
    const input = attachment?.source_uuid ?? record.uuid;
    if (typeof input === "string" && input) eventIds.push(`input:${input}`);
    if (typeof attachment?.delivery_id === "string" && attachment.delivery_id) eventIds.push(`delivery:${attachment.delivery_id}`);
  }
  return textsOf(content, types).filter((body) => body.trim()).map((text) => {
    let partKind = kind;
    if (role === "user" && kind === "human" && !queued) {
      const body = text.trim();
      if (SUMMARY.test(body)) partKind = "summary";
      else if (DELEGATED.test(body)) partKind = "delegated";
      else if (AUTOMATIC.test(body)) partKind = "automatic";
      else if (host === "claude" && body.startsWith("<local-command-stdout>") && body.endsWith("</local-command-stdout>")) partKind = "automatic";
    }
    return { role, kind: partKind, text, time: typeof time === "string" ? time : "", eventIds };
  });
}

/** Deduplicate one record's selected blocks together, including queue aliases. */
export function dedupeSessionMessages(messages, seen) {
  if (!messages.length) return messages;
  const ids = messages[0].eventIds;
  const duplicate = ids.some((id) => seen.has(id));
  for (const id of ids) seen.add(id);
  return duplicate ? [] : messages;
}
