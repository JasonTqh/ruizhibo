const LESSON_TAG_PREFIX = "lesson-plan:";

export function visibleTags(tags: string[] = []) {
  return tags.filter((tag) => !tag.trim().startsWith(LESSON_TAG_PREFIX));
}

export function chinaDay(value: string | number | Date = Date.now()) {
  return new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

type Plan = {
  id: string;
  classId: string;
  lessonDate: string;
  status: string;
  taughtAt?: string | null;
  updatedAt?: string;
};

export function lessonQueues<T extends Plan, R extends { lessonPlanId?: string | null }>(
  plans: T[],
  records: R[],
  today = chinaDay(),
) {
  const linked = new Map<string, R>();
  for (const record of records) {
    if (record.lessonPlanId) linked.set(record.lessonPlanId, record);
  }
  const waiting: T[] = [], pending: T[] = [];
  const archived: { plan: T; record?: R }[] = [];
  for (const plan of plans) {
    if (plan.status === "archived") {
      archived.push({ plan, record: linked.get(plan.id) });
      continue;
    }
    if (plan.status !== "published" || linked.has(plan.id)) continue;
    if (plan.taughtAt && chinaDay(plan.lessonDate) <= today) pending.push(plan);
    else waiting.push(plan);
  }
  archived.sort(({ plan: a }, { plan: b }) =>
    (b.updatedAt ?? b.lessonDate).localeCompare(a.updatedAt ?? a.lessonDate),
  );
  return { waiting, pending, archived };
}

export function recordFromLesson(plan: Plan & {theme:string}) {
  return {
    classId: plan.classId,
    date: chinaDay(plan.lessonDate),
    course: plan.theme,
    content: "",
    tags: "",
  };
}
