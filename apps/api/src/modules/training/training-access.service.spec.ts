import assert from "node:assert/strict";
import test from "node:test";
import { TrainingPermission } from "@prisma/client";
import { TrainingAccessService } from "./training-access.service";
import { TrainingPracticalService } from "./training-practical.service";

test("global practical reviewers see central tasks, other reviewers stay scoped", async () => {
  let scope: string[] | null = null;
  let directAssignments = 0;
  let assignmentFilter: unknown;
  const service = new TrainingPracticalService(
    {
      trainingAssignmentCourse: {
        findMany: async ({
          where,
        }: {
          where: { status: string; assignment?: unknown };
        }) => {
          assert.equal(where.status, "awaiting_practical");
          assignmentFilter = where.assignment;
          return [];
        },
      },
      trainingAssignment: {
        count: async ({ where }: { where: unknown }) => {
          assert.deepEqual(where, { mentorId: "reviewer", scope: "campus" });
          return directAssignments;
        },
      },
    } as never,
    {
      campusScope: async (id: string, permission: TrainingPermission) => {
        assert.equal(id, "reviewer");
        assert.equal(permission, TrainingPermission.practical_confirm);
        return scope;
      },
    } as never,
    {} as never,
    {} as never,
  );
  await service.pending("reviewer");
  assert.equal(assignmentFilter, undefined);
  const mentor = { mentorId: "reviewer", scope: "campus" };
  scope = ["campus-a", "campus-a"];
  await service.pending("reviewer");
  assert.deepEqual(assignmentFilter, {
    OR: [mentor, { campusId: { in: ["campus-a"] } }],
  });
  scope = [];
  await assert.rejects(service.pending("reviewer"), /没有实操确认权限/);
  directAssignments = 1;
  await service.pending("reviewer");
  assert.deepEqual(assignmentFilter, { OR: [mentor] });
});

test("campus permission accepts only the requested campus or global scope", async () => {
  let receivedWhere: unknown;
  const service = new TrainingAccessService({
    trainingPermissionGrant: {
      findFirst: async (query: { where: unknown }) => {
        receivedWhere = query.where;
        return { id: "grant" };
      },
    },
  } as never);

  await service.assertPermission(
    "admin-a",
    TrainingPermission.training_manage,
    "campus-a",
  );
  assert.deepEqual(receivedWhere, {
    userId: "admin-a",
    permission: TrainingPermission.training_manage,
    isActive: true,
    scopeKey: { in: ["GLOBAL", "campus-a"] },
  });
});

test("missing scoped permission is rejected at the service boundary", async () => {
  const service = new TrainingAccessService({
    trainingPermissionGrant: { findFirst: async () => null },
  } as never);

  await assert.rejects(
    () =>
      service.assertPermission(
        "admin-b",
        TrainingPermission.safety_confirm,
        "campus-b",
      ),
    /没有相应的培训权限或校区数据权限/,
  );
});

test("campus scope distinguishes global and campus-only grants", async () => {
  const globalService = new TrainingAccessService({
    trainingPermissionGrant: {
      findMany: async () => [{ campusId: null, scopeKey: "GLOBAL" }],
    },
  } as never);
  assert.equal(
    await globalService.campusScope(
      "admin-global",
      TrainingPermission.training_manage,
    ),
    null,
  );

  const scopedService = new TrainingAccessService({
    trainingPermissionGrant: {
      findMany: async () => [
        { campusId: "campus-a", scopeKey: "campus-a" },
        { campusId: "campus-b", scopeKey: "campus-b" },
      ],
    },
  } as never);
  assert.deepEqual(
    await scopedService.campusScope(
      "admin-scoped",
      TrainingPermission.training_manage,
    ),
    ["campus-a", "campus-b"],
  );
});

test("teacher campus membership includes classes and prior training rounds", async () => {
  let receivedWhere: unknown;
  const service = new TrainingAccessService({
    user: {
      findFirst: async (query: { where: unknown }) => {
        receivedWhere = query.where;
        return { id: "teacher-a" };
      },
    },
  } as never);

  await service.assertTeacherInCampus("teacher-a", "campus-a");
  assert.deepEqual(receivedWhere, {
    id: "teacher-a",
    role: "teacher",
    OR: [
      { teachingClasses: { some: { campusId: "campus-a" } } },
      { trainingAssignments: { some: { campusId: "campus-a" } } },
    ],
  });
});

test("practical review requires the explicit permission unless actor is the mentor", async () => {
  let receivedWhere: unknown;
  const service = new TrainingAccessService({
    trainingPermissionGrant: {
      findFirst: async (query: { where: unknown }) => {
        receivedWhere = query.where;
        return { id: "practical-grant" };
      },
    },
  } as never);

  await service.assertPracticalReviewer({
    actorId: "admin-practical",
    campusId: "campus-a",
    mentorId: "mentor-a",
  });
  assert.deepEqual(receivedWhere, {
    userId: "admin-practical",
    permission: TrainingPermission.practical_confirm,
    isActive: true,
    scopeKey: { in: ["GLOBAL", "campus-a"] },
  });

  let queried = false;
  const mentorService = new TrainingAccessService({
    trainingPermissionGrant: {
      findFirst: async () => {
        queried = true;
        return null;
      },
    },
  } as never);
  await mentorService.assertPracticalReviewer({
    actorId: "mentor-a",
    campusId: "campus-a",
    mentorId: "mentor-a",
  });
  assert.equal(queried, false);
});

test("central review accepts only a GLOBAL grant, including when actor is the mentor", async () => {
  let where: unknown;
  const service = new TrainingAccessService({
    trainingPermissionGrant: {
      findFirst: async (query: { where: unknown }) => {
        where = query.where;
        return null;
      },
    },
  } as never);
  await assert.rejects(() =>
    service.assertPracticalReviewer({
      actorId: "mentor",
      mentorId: "mentor",
      campusId: null,
    }),
  );
  assert.deepEqual(where, {
    userId: "mentor",
    permission: TrainingPermission.practical_confirm,
    isActive: true,
    scopeKey: "GLOBAL",
  });
});

test("central training defaults off independently of campus flags", async () => {
  const previous = process.env.CENTRAL_TRAINING_ENABLED;
  try {
    delete process.env.CENTRAL_TRAINING_ENABLED;
    const service = new TrainingAccessService({} as never);
    assert.equal(await service.isCampusEnabled(null), false);
    process.env.CENTRAL_TRAINING_ENABLED = "true";
    assert.equal(await service.isCampusEnabled(null), true);
  } finally {
    if (previous === undefined) delete process.env.CENTRAL_TRAINING_ENABLED;
    else process.env.CENTRAL_TRAINING_ENABLED = previous;
  }
});
