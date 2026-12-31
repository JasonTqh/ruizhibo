type ScheduleStep = { timeRange?: string | null; checked?: boolean };
type TimeStatus = "past" | "current" | "future" | "unscheduled";
type SchedulePhase = "before" | "during" | "gap" | "after" | "unscheduled";

const dayMinutes = 24 * 60;

// Workflow templates describe one business day. Only the end may be 24:00.
function parseRange(value: ScheduleStep["timeRange"]) {
  if (typeof value !== "string") return null;
  const match = value
    .trim()
    .match(
      /^([01]?\d|2[0-3])[:：]([0-5]\d)\s*[-－–—~～至]\s*([01]?\d|2[0-4])[:：]([0-5]\d)$/,
    );
  if (!match) return null;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  if (start >= end || end > dayMinutes) return null;
  return { start, end, label: match[1].padStart(2, "0") + ":" + match[2] };
}

export function workflowClock(nowMs: number) {
  // Match the API's China business day even when the device is in another zone.
  const iso = new Date(nowMs + 8 * 60 * 60 * 1000).toISOString();
  return { dateKey: iso.slice(0, 10), clock: iso.slice(11, 16) };
}

export function workflowSchedule<T extends ScheduleStep>(
  steps: readonly T[],
  nowMs: number,
) {
  const { dateKey, clock } = workflowClock(nowMs);
  const [hour, minute] = clock.split(":").map(Number);
  const minutes = hour * 60 + minute;
  const slots = steps
    .map((step, index) => ({ step, index, range: parseRange(step.timeRange) }))
    .sort(
      (a, b) =>
        (a.range?.start ?? dayMinutes) - (b.range?.start ?? dayMinutes) ||
        a.index - b.index,
    );

  const times = new Map<T, { status: TimeStatus; start: string }>();
  const overdue: T[] = [];
  let current: T | null = null;
  let next: T | null = null;
  let hasPast = false;
  for (const { step, range } of slots) {
    if (!range) continue;
    let status: TimeStatus;
    if (minutes >= range.end) {
      status = "past";
      hasPast = true;
      if (!step.checked) overdue.push(step);
    } else if (minutes < range.start) {
      status = "future";
      next ??= step;
    } else {
      // Overlapping slots are both live. Feature the first in schedule order.
      status = "current";
      current ??= step;
    }
    times.set(step, { status, start: range.label });
  }

  let phase: SchedulePhase = "unscheduled";
  if (current) phase = "during";
  else if (next) phase = hasPast ? "gap" : "before";
  else if (hasPast) phase = "after";

  return {
    ordered: slots.map(({ step }) => step),
    current,
    next,
    overdue,
    phase,
    dateKey,
    clock,
    statusOf: (step: T): TimeStatus => times.get(step)?.status ?? "unscheduled",
    startOf: (step: T): string => times.get(step)?.start ?? "",
  };
}
