// Imported only by the desktop teacher preview. Leave the business date,
// request timestamps and the actual device clock untouched.
import { useSyncExternalStore } from "react";
import { workflowClock, workflowSchedule } from "./workflow-schedule";

let override = "";
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function setWorkflowTime(value: string) {
  if (!["", "16:10", "17:10", "18:20", "20:40"].includes(value)) return;
  override = value;
  listeners.forEach((notify) => notify());
}

export function usePreviewSchedule(
  steps: Parameters<typeof workflowSchedule>[0],
  now: number,
) {
  const time = useSyncExternalStore(subscribe, () => override);
  if (!time) return workflowSchedule(steps, now);
  const date = workflowClock(now).dateKey;
  const schedule = workflowSchedule(
    steps,
    Date.parse(date + "T" + time + ":00+08:00"),
  );
  return { ...schedule, clock: "模拟 " + schedule.clock };
}
