import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { Reflector } from "@nestjs/core";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { AuthGuard } from "./auth.guard";
import { canAccessTeacherBusiness } from "./teacher-duty";
import { TrainingTeacherController } from "../training/training-teacher.controller";
import { TeacherController } from "../teacher/teacher.controller";
import { FilesController } from "../files/files.controller";
import { AuthController } from "./auth.controller";
function teacher(overrides: Record<string, unknown> = {}) {
  return {
    id: "teacher",
    role: "teacher",
    name: "Teacher",
    phone: null,
    status: "active",
    employmentStatus: "employed",
    legacyTeacherAccess: false,
    teacherPositions: ["teacher"],
    teachingClasses: [],
    managedCampuses: [],
    onboarding: null,
    placements: [],
    safetyCredentials: [],
    ...overrides,
  } as never;
}
test("missing onboarding fails closed; only explicit historical teachers retain access", () => {
  assert.equal(canAccessTeacherBusiness(teacher()), false);
  assert.equal(
    canAccessTeacherBusiness(teacher({ legacyTeacherAccess: true })),
    true,
  );
  for (const overrides of [
    { status: "disabled" },
    { employmentStatus: "resigned" },
    { employmentStatus: "prehire" },
  ])
    assert.equal(
      canAccessTeacherBusiness(
        teacher({ legacyTeacherAccess: true, ...overrides }),
      ),
      false,
    );
});
test("duty requires seven completed courses, placement and unexpired safety credential", () => {
  const data = {
    onboarding: {
      stage: "on_duty",
      qualifiedAssignment: {
        teacherId: "teacher",
        type: "onboarding",
        status: "completed",
        courses: Array.from({ length: 7 }, () => ({ status: "completed" })),
      },
    },
    placements: [
      {
        startedAt: new Date(0),
        campusId: "campus",
        position: "teacher",
        classIds: ["class"],
      },
    ],
    teachingClasses: [{ id: "class", campusId: "campus" }],
    safetyCredentials: [
      {
        status: "valid",
        validFrom: new Date(0),
        validUntil: new Date("2099-01-01"),
      },
    ],
  };
  assert.equal(canAccessTeacherBusiness(teacher(data)), true);
  for (const overrides of [
    { placements: [] },
    { safetyCredentials: [] },
    { onboarding: null },
    { onboarding: { ...data.onboarding, stage: "qualified" } },
    {
      onboarding: {
        ...data.onboarding,
        qualifiedAssignment: {
          ...data.onboarding.qualifiedAssignment,
          courses: [{ status: "completed" }],
        },
      },
    },
    {
      safetyCredentials: [
        { status: "revoked", validUntil: new Date("2099-01-01") },
      ],
    },
    {
      safetyCredentials: [
        { status: "valid", validFrom: new Date(0), validUntil: new Date(1) },
      ],
    },
  ])
    assert.equal(
      canAccessTeacherBusiness(teacher({ ...data, ...overrides })),
      false,
    );
});
test("real controller metadata restricts prehire access to personal training and identity", async () => {
  let current = teacher({ employmentStatus: "prehire" });
  const guard = new AuthGuard(
    { verify: () => ({ sub: "teacher", role: "teacher" }) } as never,
    { user: { findUnique: async () => current } } as never,
    new Reflector(),
  );
  function context(controller: Function, handler: string) {
    assert.ok(controller.prototype[handler], handler);
    return {
      getClass: () => controller,
      getHandler: () => controller.prototype[handler],
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: "Bearer token" } }),
      }),
    } as never;
  }
  for (const [controller, method] of [
    [TrainingTeacherController, "home"],
    [TrainingTeacherController, "course"],
    [FilesController, "trainingAccess"],
    [AuthController, "me"],
  ] as const)
    assert.equal(await guard.canActivate(context(controller, method)), true);
  for (const [controller, method] of [
    [TeacherController, "dashboard"],
    [FilesController, "upload"],
    [TrainingTeacherController, "practicalPending"],
    [TrainingTeacherController, "practicalSubmit"],
  ] as const)
    await assert.rejects(
      () => guard.canActivate(context(controller, method)),
      ForbiddenException,
    );
  current = teacher({ legacyTeacherAccess: true });
  assert.equal(
    await guard.canActivate(context(TeacherController, "dashboard")),
    true,
  );
  current = teacher({ status: "disabled" });
  await assert.rejects(
    () => guard.canActivate(context(TrainingTeacherController, "home")),
    UnauthorizedException,
  );
});
