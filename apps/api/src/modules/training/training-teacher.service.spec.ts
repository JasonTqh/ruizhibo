import assert from "node:assert/strict";
import test from "node:test";
import { TrainingTeacherService } from "./training-teacher.service";

function teacherService(db: unknown, recompute = async () => {}) {
  return new TrainingTeacherService(
    db as never,
    {
      assertCampusEnabled: async () => {},
      isCampusEnabled: async () => true,
    } as never,
    {} as never,
    { recomputeAttemptInTransaction: recompute } as never,
  );
}

const course = {
  id: "course",
  assignment: { teacherId: "teacher", status: "in_progress" },
  currentAttemptNumber: 1,
  snapshotId: "snapshot",
  status: "in_progress",
  snapshot: {
    id: "snapshot",
    courseName: "安全管理",
    payload: {
      course: { minimumMinutes: 5 },
      chapters: [{ key: "start" }],
      quiz: {
        maxAttempts: 3,
        passScore: 90,
        questions: [{ id: "q", correctAnswers: ["a"], score: 10 }],
      },
    },
  },
  attempts: [
    {
      id: "attempt",
      status: "in_progress",
      attemptNumber: 1,
      accumulatedSeconds: 90,
      chapterProgress: [{ chapterKey: "start", completedAt: new Date() }],
      quizAttempts: [{ passed: true }],
      practicalChecks: [],
    },
  ],
};

test("安全确认前只计六门，重进课程时可核对测验结果和剩余次数", async () => {
  const courses = Array.from({ length: 7 }, (_, i) => ({
    ...course,
    id: String(i),
    status: i === 6 ? "awaiting_safety" : "completed",
  }));
  const service = teacherService({
    trainingAssignment: {
      findFirst: async () => ({ courses, dueAt: new Date() }),
    },
  });
  const { data } = await service.currentPlan("teacher");
  assert.equal(data.completedCourses, 6);
  assert.equal(data.progressPercent, 86);
  assert.equal(data.currentCourse?.status, "awaiting_safety");
  assert.equal(data.courses[6].attempt?.attemptsRemaining, 2);
  assert.equal(data.courses[6].attempt?.quizPassed, true);
  courses[6].status = "completed";
  assert.equal((await service.currentPlan("teacher")).data.completedCourses, 7);
  courses[6].status = "exempted";
  assert.equal((await service.currentPlan("teacher")).data.completedCourses, 6);
});

test("未纳入计划、未解锁和已冻结课程不返回章节内容，并说明各自原因", async () => {
  const assignment = {
    status: "in_progress",
    courses: [
      { originalCourseId: "one", id: "a", status: "available" },
      { originalCourseId: "two", id: "b", status: "locked" },
    ],
  };
  const service = teacherService({
    trainingAssignment: { findFirst: async () => assignment },
    trainingCourse: {
      findMany: async () =>
        ["one", "two", "three"].map((id) => ({ id, chapters: ["chapter"] })),
    },
  });
  const { data } = await service.library("teacher");
  assert.equal(data[0].formalLocked, false);
  assert.deepEqual(data[0].chapters, ["chapter"]);
  assert.match(data[1].lockedReason!, /上一门/);
  assert.match(data[2].lockedReason!, /未包含/);
  assert.deepEqual(data[1].chapters, []);
  assert.deepEqual(data[2].chapters, []);
  assignment.status = "frozen";
  const frozen = (await service.library("teacher")).data[0];
  assert.match(frozen.lockedReason!, /冻结/);
  assert.deepEqual(frozen.chapters, []);
});

test("培训任务释放后返回本人合格记录，在岗且具有带教授权或任务时才显示带教", async () => {
  const reviewer = {
    status: "active",
    employmentStatus: "employed",
    legacyTeacherAccess: true,
  };
  let stage = "qualified";
  let authorized = false;
  const service = teacherService({
    class: { findMany: async () => [{ campusId: "campus" }] },
    trainingAssignment: {
      findMany: async () => [],
      findFirst: async ({
        where,
      }: {
        where: { teacherId: string; qualifiedOnboardings?: unknown };
      }) => {
        assert.equal(where.teacherId, "teacher");
        if (!where.qualifiedOnboardings) return null;
        return {
          id: "onboarding",
          roundNumber: 1,
          qualifiedOnboardings: [{ stage }],
          courses: Array.from({ length: 7 }, () => ({ status: "completed" })),
        };
      },
    },
    trainingFeatureFlag: { findMany: async () => [{ campusId: "campus" }] },
    trainingSafetyCredential: { findUnique: async () => null },
    trainingNotification: { count: async () => 0 },
    trainingCourse: { count: async () => 7 },
    user: {
      findFirst: async ({ where }: { where: { OR: unknown } }) => {
        assert.deepEqual(where.OR, [
          {
            trainingGrants: {
              some: { isActive: true, permission: "practical_confirm" },
            },
          },
          {
            mentoredAssignments: {
              some: { scope: "campus", activeSlot: { not: null } },
            },
          },
        ]);
        return authorized ? reviewer : null;
      },
    },
  });
  const { data } = await service.home("teacher");
  assert.equal(data.assignment, null);
  assert.equal(data.onboardingResult?.id, "onboarding");
  assert.equal(data.onboardingResult?.awaitingPlacement, true);
  assert.equal(data.canReviewPractical, false);
  authorized = true;
  stage = "on_duty";
  const placed = (await service.home("teacher")).data;
  assert.equal(placed.onboardingResult?.awaitingPlacement, false);
  assert.equal(placed.canReviewPractical, true);
  reviewer.status = "disabled";
  assert.equal((await service.home("teacher")).data.canReviewPractical, false);
});

test("心跳使用事务中重算后的课程进度，结束会话重试不返回原始课程快照", async () => {
  const session = {
    id: "session",
    isActive: true,
    kind: "content",
    chapterKey: "start",
    lastHeartbeatAt: new Date(),
    courseAttemptId: "attempt",
    courseAttempt: { ...course.attempts[0], assignmentCourse: course },
  };
  let recalculated = false;
  const progress = {
    accumulatedSeconds: 300,
    assignmentCourse: { status: "awaiting_practical" },
    chapterProgress: course.attempts[0].chapterProgress,
    attemptNumber: 1,
  };
  const tx = {
    $executeRaw: async () => {},
    trainingAssignmentCourse: { findUnique: async () => course },
    trainingStudySession: {
      findUniqueOrThrow: async () => session,
      update: async () => ({ id: session.id }),
    },
    trainingCourseAttempt: {
      findUniqueOrThrow: async () => {
        assert.equal(recalculated, true);
        return progress;
      },
    },
  };
  const service = teacherService(
    {
      trainingStudySession: { findUnique: async () => session },
      $transaction: async (run: (db: unknown) => unknown) => run(tx),
    },
    async () => {
      recalculated = true;
    },
  );
  const request = {
    clientSessionId: "session-01",
    active: false,
    visible: true,
  };
  await assert.rejects(service.heartbeat("other", request), /其他教师/);
  const { data } = await service.heartbeat("teacher", request);
  assert.equal(data.creditedSeconds, 0);
  assert.ok("progress" in data);
  assert.deepEqual(data.progress, progress);
  session.isActive = false;
  const retried = (await service.heartbeat("teacher", request)).data;
  assert.equal("courseAttempt" in retried.updatedSession, false);
  assert.equal("progress" in retried, false);
});

test("课程计时未结束时，事务内再次校验测验是否已通过或已达上限", async () => {
  let previous = [{ passed: true }];
  const tx = {
    $executeRaw: async () => {},
    trainingAssignmentCourse: { findUnique: async () => course },
    trainingQuizAttempt: { findMany: async () => previous },
  };
  const service = teacherService({
    trainingAssignmentCourse: tx.trainingAssignmentCourse,
    trainingQuizAttempt: { count: async () => 0 },
    $transaction: async (run: (db: unknown) => unknown) => run(tx),
  });
  const request = { answers: [{ questionId: "q", answerIds: ["a"] }] };
  await assert.rejects(
    service.submitQuiz("teacher", "course", request),
    /已通过/,
  );
  previous = Array.from({ length: 3 }, () => ({ passed: false }));
  await assert.rejects(
    service.submitQuiz("teacher", "course", request),
    /次数已用完/,
  );
});
