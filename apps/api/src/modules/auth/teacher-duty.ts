import { SetMetadata } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

export const PREHIRE_ACCESS = "teacher:prehire-access";
// Only personal training and identity endpoints may opt out of the duty check.
export const AllowPrehireTeacher = (allowed = true) =>
  SetMetadata(PREHIRE_ACCESS, allowed);

export const teacherDutyInclude = {
  onboarding: {
    include: { qualifiedAssignment: { include: { courses: true } } },
  },
  placements: { where: { endedAt: null } },
  safetyCredentials: true,
  teachingClasses: { select: { id: true, campusId: true } },
  managedCampuses: { select: { id: true } },
} satisfies Prisma.UserInclude;

type DutyUser = Prisma.UserGetPayload<{ include: typeof teacherDutyInclude }>;

export function canAccessTeacherBusiness(
  user: DutyUser,
  now = new Date(),
): boolean {
  if (user.status !== "active" || user.employmentStatus !== "employed")
    return false;
  if (user.legacyTeacherAccess) return true;
  const onboarding = user.onboarding;
  const assignment = onboarding?.qualifiedAssignment;
  const placement = user.placements[0];
  return Boolean(
    onboarding?.stage === "on_duty" &&
    assignment?.teacherId === user.id &&
    assignment.type === "onboarding" &&
    assignment.status === "completed" &&
    assignment.courses.length === 7 &&
    assignment.courses.every((course) => course.status === "completed") &&
    user.placements.length === 1 &&
    placement &&
    placement.startedAt <= now &&
    user.teacherPositions.length === 1 &&
    user.teacherPositions[0] === placement.position &&
    user.teachingClasses.every(
      (c) =>
        c.campusId === placement.campusId && placement.classIds.includes(c.id),
    ) &&
    user.managedCampuses.every((c) => c.id === placement.campusId) &&
    (placement.position === "supervisor"
      ? user.managedCampuses.some((c) => c.id === placement.campusId)
      : user.teachingClasses.length > 0) &&
    user.safetyCredentials.some(
      (credential) =>
        ["valid", "expiring"].includes(credential.status) &&
        credential.validFrom &&
        credential.validFrom <= now &&
        credential.validUntil &&
        credential.validUntil > now,
    ),
  );
}
