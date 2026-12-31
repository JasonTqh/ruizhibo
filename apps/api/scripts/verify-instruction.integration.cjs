/* Run after API build and migration against the isolated local acceptance database only. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { TeacherService } = require("../dist/modules/teacher/teacher.service");
const {
  SupervisionService,
} = require("../dist/modules/teacher/supervision.service");
const { AuditService } = require("../dist/modules/audit/audit.service");
const { ParentService } = require("../dist/modules/parent/parent.service");

const uri = new URL(
  process.env.INSTRUCTION_TEST_DATABASE_URL || "http://invalid",
);
assert(
  ["postgres:", "postgresql:"].includes(uri.protocol) &&
    uri.hostname === "127.0.0.1" &&
    uri.pathname === "/teacher_review_test" &&
    !uri.search &&
    !uri.hash,
  "INSTRUCTION_TEST_DATABASE_URL must target the loopback teacher_review_test database",
);
const db = new PrismaClient({ datasourceUrl: uri.href });
const audit = new AuditService(db);
const teacher = new TeacherService(db, audit, {});
const supervisor = new SupervisionService(db);
const parent = new ParentService(db, audit, {});
const reject = (job, status) =>
  assert.rejects(job, (e) => e.getStatus?.() === status);
const prefix = "instruction-" + randomUUID();
const users = Array.from({ length: 10 }, (_, i) => prefix + "-user-" + i);
const [author, other] = users;
const lead = users[8],
  guardian = users[9],
  enrolled = users.slice(0, 8);
const campusId = prefix + "-campus",
  classId = prefix + "-class",
  studentId = prefix + "-student";

async function fixtures() {
  await db.$transaction(async (tx) => {
    await tx.campus.create({ data: { id: campusId, name: prefix } });
    await tx.user.createMany({
      data: users.map((id) => ({
        id,
        role: id === guardian ? "parent" : "teacher",
        name: id,
        teacherPositions:
          id === lead ? ["supervisor"] : id === guardian ? [] : ["teacher"],
      })),
    });
    await tx.user.update({
      where: { id: lead },
      data: { managedCampuses: { connect: { id: campusId } } },
    });
    await tx.class.createMany({
      data: enrolled.map((teacherId, i) => ({
        id: i ? classId + i : classId,
        campusId,
        teacherId,
        name: prefix + i,
      })),
    });
    await tx.student.create({
      data: {
        id: studentId,
        name: prefix,
        classId,
        guardians: { create: { parentId: guardian, relation: "parent" } },
      },
    });
  });
}

async function attendance() {
  const opened = (
    await teacher.createResearchActivity(author, {
      title: prefix,
      campusId,
      description: "点名回归",
      location: "教研室",
      type: "discussion",
      startAt: new Date(Date.now() - 60000).toISOString(),
      endAt: new Date(Date.now() + 60000).toISOString(),
      status: "open",
    })
  ).data;
  for (const id of enrolled.slice(1))
    await teacher.updateResearchParticipation(id, opened.id, {
      status: "registered",
    });
  const roll = { attendedIds: enrolled.slice(0, 7), absentIds: [enrolled[7]] };
  await reject(
    teacher.updateResearchParticipation(other, opened.id, {
      status: "attended",
    }),
    403,
  );
  await reject(teacher.completeResearch(other, opened.id, roll), 409);
  await reject(
    teacher.completeResearch(author, opened.id, {
      ...roll,
      absentIds: [author],
    }),
    409,
  );
  await reject(
    teacher.completeResearch(author, opened.id, { ...roll, absentIds: [] }),
    409,
  );
  await reject(
    teacher.updateResearchActivity(author, opened.id, { status: "completed" }),
    409,
  );
  await teacher.completeResearch(author, opened.id, roll);
  const activity = (
    await teacher.researchActivities(author, "all", "mine")
  ).data.find((x) => x.id === opened.id);
  assert.equal(activity.status, "completed");
  assert.equal(activity.participantCount, 8);
  assert.equal(activity.attendedCount, 7);
  assert.equal(activity.absentCount, 1);
  assert(activity.attendanceTakenAt);
  await reject(
    teacher.updateResearchParticipation(other, opened.id, {
      status: "cancelled",
    }),
    409,
  );
  await reject(teacher.completeResearch(author, opened.id, roll), 409);
  console.log(
    "18: organizer-only attendance, stale roster rollback, persisted 8/7/1 OK",
  );
}

async function lessons() {
  const now = new Date().toISOString();
  const plan = {
    classId,
    theme: prefix,
    lessonDate: now,
    durationMinutes: 45,
    objectives: "目标",
    content: "教案内容",
    status: "published",
  };
  const tomorrow = (
    await teacher.createLessonPlan(author, {
      ...plan,
      lessonDate: new Date(Date.now() + 86400000).toISOString(),
    })
  ).data;
  await reject(
    teacher.confirmLesson(author, tomorrow.id, {
      planUpdatedAt: tomorrow.updatedAt.toISOString(),
    }),
    409,
  );
  const saved = (await teacher.createLessonPlan(author, plan)).data;
  const version = { planUpdatedAt: saved.updatedAt.toISOString() };
  const dto = {
    classId,
    lessonPlanId: saved.id,
    course: "课程",
    date: now,
    content: "实际情况",
    ...version,
  };
  await reject(teacher.createTeachingRecord(author, dto), 409);
  await reject(teacher.confirmLesson(other, saved.id, version), 404);
  await reject(
    teacher.confirmLesson(author, saved.id, {
      planUpdatedAt: "2000-01-01T00:00:00Z",
    }),
    409,
  );
  const taught = (await teacher.confirmLesson(author, saved.id, version)).data;
  assert(taught.taughtAt);
  await reject(
    teacher.updateLessonPlan(author, saved.id, { classId: classId + "1" }),
    409,
  );
  dto.planUpdatedAt = taught.updatedAt.toISOString();
  await teacher.updateLessonPlanStatus(author, saved.id, {
    status: "archived",
  });
  const archived = async () =>
    (await teacher.lessonPlans(author, "all")).data.find((p) => p.id === saved.id);
  const linked = async () =>
    (await teacher.teachingRecords(author)).data.filter((r) => r.lessonPlanId === saved.id);
  assert.equal((await archived()).status, "archived");
  assert.equal((await linked()).length, 0);
  await reject(teacher.createTeachingRecord(author, dto), 409);
  await reject(
    teacher.updateLessonPlanStatus(author, saved.id, { status: "draft" }),
    409,
  );
  const restored = (
    await teacher.updateLessonPlanStatus(author, saved.id, {
      status: "published",
    })
  ).data;
  assert.equal(restored.taughtAt.toISOString(), taught.taughtAt.toISOString());
  assert.equal(restored.status, "published");
  dto.planUpdatedAt = restored.updatedAt.toISOString();
  await reject(
    teacher.createTeachingRecord(author, {
      ...dto,
      planUpdatedAt: "2000-01-01T00:00:00Z",
    }),
    409,
  );
  await reject(
    teacher.createTeachingRecord(author, {
      classId,
      date: now,
      course: "x",
      content: "x",
      tags: ["lesson-plan:" + saved.id],
    }),
    400,
  );
  const [one, two] = await Promise.all([
    teacher.createTeachingRecord(author, dto),
    teacher.createTeachingRecord(author, dto),
  ]);
  assert.equal(one.data.id, two.data.id);
  assert.equal([one, two].filter((r) => r.data.alreadySaved).length, 1);
  assert.equal(
    await db.teachingRecord.count({ where: { lessonPlanId: saved.id } }),
    1,
  );
  assert.equal(
    await db.auditLog.count({
      where: { targetId: one.data.id, action: "teacher.teachingRecord.create" },
    }),
    1,
  );
  await teacher.updateLessonPlanStatus(author, saved.id, {
    status: "archived",
  });
  assert.equal(
    (await teacher.createTeachingRecord(author, dto)).data.id,
    one.data.id,
  );
  assert.equal((await archived()).status, "archived");
  assert.deepEqual((await linked()).map((r) => r.id), [one.data.id]);
  const managed = (await supervisor.lessonPlans(lead, {})).data.items;
  assert.equal(managed.find((p) => p.id === saved.id).teachingCompleted, true);
  assert.equal(
    managed.find((p) => p.id === tomorrow.id).teachingCompleted,
    false,
  );
  await reject(teacher.createTeachingRecord(lead, dto), 403);
  console.log(
    "19–20: future and stale plans rejected, parallel saves share one record, read-only supervision OK",
  );
}

async function studentWork() {
  const homework = (
    await teacher.createHomework(author, {
      classId,
      title: prefix,
      subject: "数学",
      content: "认识时钟",
    })
  ).data;
  const id = homework.submissions[0].id;
  const first = (
    await parent.submitHomework(guardian, id, { content: "第一次提交" })
  ).data;
  const second = (
    await parent.submitHomework(guardian, id, { content: "修订答案" })
  ).data;
  assert.equal(second.revision, first.revision + 1);
  const draft = {
    revision: first.revision,
    status: "reviewed",
    remark: "评语草稿",
  };
  await reject(teacher.updateHomeworkSubmission(author, id, draft), 409);
  await reject(
    teacher.updateHomeworkSubmission(other, id, {
      ...draft,
      revision: second.revision,
    }),
    403,
  );
  const latest = (await teacher.homework(author)).data.find(
    (x) => x.id === homework.id,
  ).submissions[0];
  assert.equal(latest.content, "修订答案");
  assert.equal(latest.status, "submitted");
  assert.equal(latest.remark, null);
  const reviewed = (
    await teacher.updateHomeworkSubmission(author, id, {
      ...draft,
      revision: latest.revision,
    })
  ).data;
  assert.equal(reviewed.remark, draft.remark);
  await reject(
    parent.submitHomework(guardian, id, { content: "不可再提交" }),
    409,
  );
  const input = { title: "成长反馈", content: prefix };
  const hidden = (await teacher.createGrowthFeedback(author, studentId, input))
    .data;
  const privateRecord = (
    await teacher.createGrowthFeedback(author, studentId, {
      ...input,
      visibleToParent: false,
    })
  ).data;
  const published = (
    await teacher.createGrowthFeedback(author, studentId, {
      ...input,
      visibleToParent: true,
    })
  ).data;
  assert.equal(hidden.visibleToParent, false);
  await reject(teacher.createGrowthFeedback(other, studentId, input), 403);
  const timeline = (await parent.timeline(guardian, studentId)).data;
  assert(
    !timeline.some(
      (item) => item.id === hidden.id || item.id === privateRecord.id,
    ),
  );
  assert(timeline.some((item) => item.id === published.id));
  console.log(
    "21: resubmission version mismatch, current grade, growth visibility and class scoping OK",
  );
}

async function cleanup() {
  // Use only the random identifiers created above. Never reset unrelated examples.
  await db.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { userId: { in: users } } });
    await tx.growthRecord.deleteMany({ where: { studentId } });
    await tx.homeworkSubmission.deleteMany({ where: { studentId } });
    await tx.homeworkAssignment.deleteMany({ where: { classId } });
    await tx.teachingRecord.deleteMany({ where: { classId } });
    await tx.lessonPlan.deleteMany({ where: { classId } });
    await tx.researchActivity.deleteMany({ where: { campusId } });
    await tx.studentGuardian.deleteMany({ where: { studentId } });
    await tx.student.deleteMany({ where: { id: studentId } });
    await tx.class.deleteMany({ where: { campusId } });
    await tx.user.deleteMany({ where: { id: { in: users } } });
    await tx.campus.deleteMany({ where: { id: campusId } });
  });
}
async function run() {
  await fixtures();
  try {
    await attendance();
    await lessons();
    await studentWork();
  } finally {
    await cleanup();
  }
}
run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
