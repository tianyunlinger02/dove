import { isCorrection, readOwnEntries } from "./cross-project.mjs";
import { groupRoundNumbers } from "./round-files.mjs";
import { inspectRoundState, VERDICT_LABELS } from "./round-state.mjs";
import { ACTIVITY_BUCKET_MS, readActivity } from "./user-originals.mjs";
import { clip } from "./util.mjs";

// One time partition and one activity count per number. Measurements and
// judgments belong to individual stages, not the clock or the directory order.
const HOUR_MS = 3600000;
const LEDGER_ROUNDS = 8;

function localMidnight(day) {
  const [year, month, date] = String(day).split("-").map(Number);
  return new Date(year, month - 1, date).getTime();
}

function finite(...values) {
  return values.find((value) => typeof value === "number" && Number.isFinite(value) && value > 0) ?? null;
}

function durationText(milliseconds) {
  const hours = milliseconds / HOUR_MS;
  return hours < 24 ? `${Math.max(1, Math.round(hours))} 小时` : `${Math.round(hours / 2.4) / 10} 天`;
}

function stageFacts({ key, slug, brief, result, briefSources, resultSources }) {
  return {
    key, slug,
    brief: brief?.file ?? null,
    result: result?.file ?? null,
    ...(briefSources ? { briefSources } : {}),
    ...(resultSources ? { resultSources } : {}),
    verdict: result?.verdict ?? null,
    verdictKind: result?.verdictKind ?? null,
    verdictLabel: result ? VERDICT_LABELS[result.verdictKind] ?? (result.verdict ? "其他写法" : "未写判定") : null,
    prediction: brief?.prediction?.text ? clip(brief.prediction.text, 60) : null,
    actual: result?.actual?.text ? clip(result.actual.text, 60) : null
  };
}

/** [start, end) per number. First writes take precedence over file times.
 * Finishing a stage does not stop the clock for another ongoing stage. */
function roundSpans(rounds, marks, now) {
  const groups = groupRoundNumbers(rounds).reverse().map((stages) => {
    const begins = stages.map(({ key, brief }) => brief && finite(marks[`brief:${key}`], brief.createdAt, brief.start ? localMidnight(brief.start) : null)).filter(Boolean);
    const ends = stages.map(({ key, result }) => result && finite(marks[`result:${key}`], result.createdAt, result.mtime)).filter(Boolean);
    const unknown = stages.some((stage) => stage.unreadableBrief || stage.unreadableResult);
    const open = unknown ? null : stages.some((stage) => !stage.result);
    return { stages, open, first: begins.length ? Math.min(...begins) : null, last: ends.length ? Math.max(...ends) : null };
  });
  let previousEnd = null;
  return groups.map(({ stages, open, first, last }, index) => {
    const next = groups[index + 1];
    const boundary = (open === false ? last : null) ?? next?.first ?? next?.last ?? now;
    // Backdated records cannot reopen an interval already counted above.
    const start = previousEnd ?? Math.min(first ?? boundary, boundary);
    const end = Math.max(start, boundary);
    previousEnd = end;
    return { stages, start, end, open, ongoing: open && !next };
  }).reverse();
}

/** Options: fsOps, now, state (an inspectRoundState result to reuse), limit (rounds, default 8). */
export function roundLedger(project, options = {}) {
  const state = options.state ?? inspectRoundState(project, options);
  const now = finite(typeof options.now === "number" ? options.now : options.now?.getTime?.()) ?? Date.now();
  let activity = { buckets: {}, marks: {}, scanned: false };
  try {
    activity = readActivity(project, options);
  } catch {
    // Without activity counts the ledger still shows plans and verdicts.
  }
  let corrections = [];
  try {
    corrections = readOwnEntries(project, options).filter((entry) => Number.isFinite(entry.at) && isCorrection(entry.text));
  } catch {
    corrections = [];
  }
  const buckets = Object.entries(activity.buckets ?? {}).map(([key, counts]) => [(Number(key) + 0.5) * ACTIVITY_BUCKET_MS, counts]);
  const spans = roundSpans(state.rounds, activity.marks ?? {}, now);
  const rows = spans.filter(({ stages }) => stages.some((stage) => stage.brief)).slice(0, options.limit ?? LEDGER_ROUNDS).map(({ stages, start, end, open, ongoing }) => {
    // A bucket belongs to the round its middle falls in. Only the last open
    // interval can extend to include the current, still incomplete bucket.
    const bucketEnd = ongoing ? (Math.floor(now / ACTIVITY_BUCKET_MS) + 1) * ACTIVITY_BUCKET_MS : end;
    const sum = (field) => buckets.reduce((total, [time, counts]) => total + (time >= start && time < bucketEnd ? counts[field] ?? 0 : 0), 0);
    return {
      number: stages[0].number,
      start,
      end,
      duration: end > start ? durationText(end - start) : null,
      open,
      agents: activity.scanned ? sum("agents") : null,
      compactions: activity.scanned ? sum("compactions") : null,
      mentor: activity.scanned ? sum("mentor") : null,
      corrections: corrections.filter((entry) => entry.at >= start && (entry.at < end || (ongoing && entry.at === now))).length,
      ...(stages.length === 1 ? stageFacts(stages[0]) : {
        stages: stages.map(stageFacts), verdict: null, verdictKind: null, verdictLabel: null, prediction: null, actual: null
      })
    };
  });
  const finished = rows.filter((row) => row.open === false);
  const summary = {
    correctionsPerRound: finished.length ? Math.round((10 * finished.reduce((total, row) => total + row.corrections, 0)) / finished.length) / 10 : null
  };
  return { rows, activityScanned: activity.scanned, summary };
}
