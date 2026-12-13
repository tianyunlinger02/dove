// Hosts cut long hook output. Claude Code shows only a 2KB preview of an
// injection past 10,000 characters and saves the rest to a file; Codex keeps
// the start and end of one past about 10,000 bytes and drops the middle. Hosts
// rarely open the saved file, so what is cut is simply not received. Dove fits
// each injection into the host's budget: parts go in most important first,
// whole if they fit, shortened if not, and otherwise only named with where to
// read them.

const BUDGETS = Object.freeze({ claude: { size: 9000, bytes: false }, codex: { size: 9000, bytes: true } });
const SEPARATOR = "\n\n";

function budgetOf(host) {
  return BUDGETS[host] ?? BUDGETS.claude;
}

/** The size of `text` as the host counts it: characters for Claude, bytes for Codex. */
export function contextSize(text, host) {
  const value = String(text ?? "");
  return budgetOf(host).bytes ? Buffer.byteLength(value) : value.length;
}

/** Each line cut to `perLine` characters, at most `maxLines` lines. */
export function clipLines(text, perLine = 160, maxLines = Infinity) {
  const lines = String(text ?? "").split("\n").slice(0, maxLines);
  return lines.map((line) => {
    const characters = Array.from(line);
    return characters.length > perLine ? `${characters.slice(0, perLine - 1).join("")}…` : line;
  }).join("\n");
}

/**
 * Join `parts` ({ text, short?, pointer?, tail? }, most important first) within
 * the host's budget, leaving `reserve` for text the caller appends. `tail`
 * changes display position, not selection priority or size accounting. Parts
 * that do not fit even shortened are listed by their pointer.
 */
export function fitContext(parts, host, options = {}) {
  const budget = Math.max(0, (options.budget ?? budgetOf(host).size) - (options.reserve ?? 0));
  const entries = parts.filter((part) => part && (part.text || part.short)).map((part) => ({
    part,
    candidates: [...new Set([part.text, part.short].filter(Boolean))],
    selected: -1
  }));
  let compactNotice = false;
  const render = () => {
    const selected = entries.filter((entry) => entry.selected >= 0);
    const chosen = selected.filter((entry) => !entry.part.tail).map((entry) => entry.candidates[entry.selected]);
    const omitted = [...new Set(entries.filter((entry) => entry.selected < 0 && entry.part.pointer).map((entry) => entry.part.pointer))];
    if (omitted.length) chosen.push(compactNotice
      ? `部分材料和出处未送达；相关决定前先读原始记录全文。`
      : `这次放不下、需要时读全文：${omitted.join("；")}。`);
    chosen.push(...selected.filter((entry) => entry.part.tail).map((entry) => entry.candidates[entry.selected]));
    return chosen.join(SEPARATOR);
  };
  // A short field can cost less than the notice of its omission. Don't reserve
  // that larger notice at the expense of earlier goals, results or handoffs.
  // Shared collection pointers are charged once, not once per item.
  const counts = new Map();
  for (const { part } of entries) if (part.pointer) counts.set(part.pointer, (counts.get(part.pointer) ?? 0) + 1);
  for (const entry of entries) {
    if (counts.get(entry.part.pointer) !== 1) continue;
    const costs = entry.candidates.map((text) => contextSize(text, host));
    const cheapest = Math.min(...costs);
    if (cheapest + contextSize(SEPARATOR, host) <= contextSize(entry.part.pointer, host)) entry.selected = costs.indexOf(cheapest);
  }
  // A single number can have many phases. If even the minimum representation
  // cannot fit, keep priority material rather than returning only a file count.
  if (contextSize(render(), host) > budget) {
    compactNotice = true;
    for (const entry of entries) entry.selected = -1;
  }
  // Count the real omission notice, not a fixed allowance: its Chinese text,
  // field names and source paths can cost much more than 400 bytes on Codex.
  for (const entry of entries) {
    const initial = entry.selected;
    for (let index = 0; index < entry.candidates.length; index += 1) {
      entry.selected = index;
      if (contextSize(render(), host) <= budget) break;
      entry.selected = initial;
    }
  }
  let result = render();
  if (contextSize(result, host) <= budget) return result;
  // Even the pointers alone can exceed an explicitly tiny caller budget. Keep
  // this a notice of nondelivery, never a clipped fragment of a source field.
  const notice = `这次有 ${entries.length} 项上下文未送达；相关决定前先读原始记录全文。`;
  return contextSize(notice, host) <= budget ? notice : "";
}
