import { ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { businessDateKey, chinaBusinessDate } from "../common/business-date";

// Match the absence/pickup trigger lock. Use one query in stable order for a class.
export async function lockStudentDay(
  tx: Prisma.TransactionClient,
  studentIds: string[],
  date: Date,
) {
  if (studentIds.length) {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended("id" || ':' || ${businessDateKey(date)}, 0))
      FROM "Student" WHERE "id" IN (${Prisma.join(studentIds)}) ORDER BY "id"
    `;
  }
  if (chinaBusinessDate().getTime() !== date.getTime()) {
    throw new ConflictException("业务日期已变化，请刷新今日名单后重新核对");
  }
}

// Hold current class membership until commit. A changed class or permission
// invalidates the entire selection instead of silently processing a subset.
export async function assertCurrentClass(
  tx: Prisma.TransactionClient,
  teacherId: string,
  classId: string,
  ids: string[],
) {
  if (!ids.length) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT s."id" FROM "Student" s JOIN "Class" c ON c."id" = s."classId"
    WHERE s."classId" = ${classId} AND c."teacherId" = ${teacherId}
      AND s."status" = 'active' AND s."id" IN (${Prisma.join(ids)})
    ORDER BY s."id" FOR SHARE OF s, c
  `;
  if (rows.length !== ids.length) {
    throw new ConflictException("带班关系或学生名单已变化，请刷新后重新核对");
  }
}

export async function inCareIds(
  tx: Prisma.TransactionClient,
  studentIds: string[],
  classId: string,
  serviceDate: Date,
  at: Date,
) {
  const events = await tx.pickupRecord.findMany({
    where: {
      studentId: { in: studentIds },
      serviceDate,
      type: { in: ["arrived_at_center", "left_center"] },
    },
    select: { studentId: true, classId: true, type: true, happenedAt: true },
  });
  const present = new Set(
    events
      .filter(
        (e) =>
          e.type === "arrived_at_center" &&
          e.classId === classId &&
          e.happenedAt <= at,
      )
      .map((e) => e.studentId),
  );
  for (const e of events)
    if (e.type === "left_center") present.delete(e.studentId);
  return present;
}
