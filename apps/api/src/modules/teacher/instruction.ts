import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { chinaBusinessDate } from "../common/business-date";
import { CompleteResearchDto } from "./dto/complete-research.dto";
import { CreateTeachingRecordDto } from "./dto/create-teaching-record.dto";

export function checkAttendance(
  registered: string[],
  dto: CompleteResearchDto,
) {
  const submitted = [...dto.attendedIds, ...dto.absentIds];
  const unique = new Set(submitted);
  if (
    !registered.length ||
    submitted.length !== registered.length ||
    unique.size !== registered.length ||
    !registered.every((id) => unique.has(id))
  ) {
    throw new ConflictException("报名名单有变化或点名不完整，请刷新后逐人核对");
  }
}

export function checkTaughtDate(lessonDate: Date, now = new Date()) {
  if (chinaBusinessDate(lessonDate) > chinaBusinessDate(now)) {
    throw new ConflictException("课程日期尚未到，暂不能确认已授课");
  }
}

export async function lockedLesson(
  tx: Prisma.TransactionClient,
  teacherId: string,
  id: string,
) {
  // Row locks serialize confirmation, content edits and two-device retries.
  await tx.$queryRaw`SELECT id FROM "LessonPlan" WHERE id = ${id} AND "teacherId" = ${teacherId} FOR UPDATE`;
  const plan = await tx.lessonPlan.findFirst({
    where: { id, teacherId, class: { teacherId } },
    include: {
      teachingRecord: {
        include: { class: { select: { id: true, name: true } } },
      },
    },
  });
  if (!plan) throw new NotFoundException("教案不存在或已不在负责班级内");
  return plan;
}

export function checkVersion(
  plan: { status: string; updatedAt: Date; lessonDate: Date },
  expected?: string,
) {
  if (
    plan.status !== "published" ||
    !expected ||
    new Date(expected).getTime() !== plan.updatedAt.getTime()
  ) {
    throw new ConflictException("教案已变更，请刷新后重新核对");
  }
  checkTaughtDate(plan.lessonDate);
}

export async function saveRecord(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  teacherId: string,
  dto: CreateTeachingRecordDto,
) {
  if (dto.tags?.some((tag) => tag.trim().startsWith("lesson-plan:"))) {
    throw new BadRequestException("请从新版待补齐列表关联教案");
  }
  if (dto.lessonPlanId) {
    const plan = await lockedLesson(tx, teacherId, dto.lessonPlanId);
    if (plan.classId !== dto.classId)
      throw new ConflictException("教案班级已变更");
    // A lost response must not trigger a second record, even if the plan was archived afterwards.
    if (plan.teachingRecord)
      return { ...plan.teachingRecord, alreadySaved: true };
    checkVersion(plan, dto.planUpdatedAt);
    if (!plan.taughtAt) throw new ConflictException("请先确认已授课");
    if (chinaBusinessDate(new Date(dto.date)) > chinaBusinessDate()) {
      throw new BadRequestException("授课日期不能晚于今天");
    }
  }
  const record = await tx.teachingRecord.create({
    data: {
      teacherId,
      classId: dto.classId,
      lessonPlanId: dto.lessonPlanId ?? null,
      date: new Date(dto.date),
      course: dto.course.trim(),
      content: dto.content.trim(),
      tags: dto.tags ?? [],
    },
    include: { class: { select: { id: true, name: true } } },
  });
  await audit.log(
    {
      userId: teacherId,
      action: "teacher.teachingRecord.create",
      targetType: "TeachingRecord",
      targetId: record.id,
      detail: {
        classId: dto.classId,
        course: dto.course,
        lessonPlanId: record.lessonPlanId,
      },
    },
    tx,
  );
  return record;
}
