// Detailed meal, water, rest and mood entry can be restored in a future build.
// This controls the teacher UI only. The API still validates every write.
export const detailedCareEnabled = false;

type Student = { id: string; name: string };
type Profile = Student & { gender?: string; birthday?: string; status: string };

function duplicateNames(students: Student[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of students) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}

// Only show roster details when a name alone is ambiguous. Never match by position.
export function identityHints(students: Student[], profiles: Profile[] = []) {
  const duplicates = duplicateNames(students);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const hints = new Map<string, string>();
  for (const student of students) {
    if (!duplicates.has(student.name)) continue;
    const person = byId.get(student.id);
    if (!person || person.status !== "active" || person.name !== student.name)
      continue;
    const sex = person.gender || "";
    const gender =
      (["male", "M"].includes(sex) && "男") ||
      (["female", "F"].includes(sex) && "女") ||
      sex;
    const hint = [gender, person.birthday?.slice(0, 10)]
      .filter(Boolean)
      .join(" · ");
    if (hint) hints.set(student.id, hint);
  }
  const labels = new Map(hints);
  for (const student of students) {
    if (!duplicates.has(student.name)) continue;
    const hint = hints.get(student.id);
    const peers = students.filter(
      (other) => other.name === student.name && other.id !== student.id,
    );
    if (hint && peers.every((other) => hints.get(other.id) !== hint)) continue;
    let length = 5;
    while (
      length < student.id.length &&
      peers.some(
        (other) => other.id.slice(-length) === student.id.slice(-length),
      )
    )
      length++;
    labels.set(
      student.id,
      [hint, "编号 …" + student.id.slice(-length)].filter(Boolean).join(" · "),
    );
  }
  return labels;
}
