import { ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

/** One student may generate several receipts, or none. Keep those counts separate. */
export async function loadNoticeAudience(
  db: Prisma.TransactionClient,
  teacherId: string,
  classId: string,
) {
  const group = await db.class.findFirst({
    where: { id: classId, teacherId },
    select: {
      name: true,
      students: {
        where: { status: "active" },
        orderBy: { id: "asc" },
        select: {
          id: true,
          name: true,
          guardians: {
            where: { status: "active" },
            orderBy: { parentId: "asc" },
            select: {
              parentId: true,
              canReceiveNotice: true,
              parent: { select: { status: true } },
            },
          },
        },
      },
    },
  });
  if (!group)
    throw new ForbiddenException("该班级已不在你的带班范围内，请重新选班");
  const recipients: { studentId: string; parentId: string }[] = [];
  const excluded: { studentId: string; name: string; reason: string }[] = [];
  for (const student of group.students) {
    const active = student.guardians.filter(
      (binding) => binding.parent.status === "active",
    );
    const eligible = active.filter((binding) => binding.canReceiveNotice);
    if (!eligible.length) {
      excluded.push({
        studentId: student.id,
        name: student.name,
        reason: !student.guardians.length
          ? "未绑定家长"
          : !active.length
            ? "家长账号已停用"
            : "未开启通知权限",
      });
    }
    for (const { parentId } of eligible)
      recipients.push({ studentId: student.id, parentId });
  }
  // Compare the actual target roster, even if a recipient changed but the count did not.
  const version = createHash("sha256")
    .update(JSON.stringify([classId, group.name, recipients, excluded]))
    .digest("hex");
  return {
    recipients,
    preview: {
      classId,
      className: group.name,
      version,
      studentCount: group.students.length,
      coveredCount: group.students.length - excluded.length,
      receiptCount: recipients.length,
      excluded,
    },
  };
}
