"use strict";

// Only loaded by the offline trial launcher. The production seed never imports this file.
const {
  chinaBusinessDate,
  businessDateKey,
  chinaDayInstantRange,
} = require("../../apps/api/dist/modules/common/business-date");
const {
  TrainingAssignmentService,
} = require("../../apps/api/dist/modules/training/training-assignment.service");
const {
  TrainingPracticalService,
} = require("../../apps/api/dist/modules/training/training-practical.service");
const {
  TrainingLifecycleService,
} = require("../../apps/api/dist/modules/training/training-lifecycle.service");
const {
  TrainingCourseService,
} = require("../../apps/api/dist/modules/training/training-course.service");
const {
  TrainingSafetyService,
  SAFETY_DECLARATION,
} = require("../../apps/api/dist/modules/training/training-safety.service");
const {
  TrainingAccessService,
} = require("../../apps/api/dist/modules/training/training-access.service");
const {
  TrainingAuditService,
} = require("../../apps/api/dist/modules/training/training-audit.service");
const {
  OnboardingService,
} = require("../../apps/api/dist/modules/onboarding/onboarding.service");
const {
  PickupService,
} = require("../../apps/api/dist/modules/pickup/pickup.service");
const {
  StudentWorkflowService,
} = require("../../apps/api/dist/modules/workflow/student-workflow.service");
const {
  AuditService,
} = require("../../apps/api/dist/modules/audit/audit.service");
const {
  CareService,
} = require("../../apps/api/dist/modules/care/care.service");
const {
  TeacherService,
} = require("../../apps/api/dist/modules/teacher/teacher.service");

const key = (s) => "rzb-trial-" + s;
const roles = {
  fresh: ["许晨", "teacher"],
  practical: ["林夏", "teacher"],
  safety: ["苏禾", "teacher"],
  qualified: ["乔安", "teacher"],
  teacher: ["顾言", "teacher"],
  supervisor: ["宋宁", "teacher"],
  parent: ["陈小满妈妈", "parent"],
  admin: ["培训管理员", "admin"],
};
const teacherId = key("teacher"),
  parentId = key("parent"),
  adminId = key("admin");
const campusId = key("campus-1"),
  otherCampusId = key("campus-2");
const [classId, classB, vacant, otherClass] = [1, 2, 3, 4].map((i) =>
  key("class-" + i),
);
const guestNames = ["方远", "黄思雨", "王衡", "谢楠", "赵松", "韩青"];
const guestIds = guestNames.map((_, i) => key("attendee-" + i));

function checkTrialSettings() {
  const url = URL.parse(process.env.DATABASE_URL || "");
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.port !== "55471" ||
    url.pathname !== "/rzb_local_trial" ||
    !["", "?schema=public"].includes(url.search) ||
    url.hash
  )
    throw Error("仅允许在指定的本地验收数据库初始化模拟数据");
  if (process.env.CENTRAL_TRAINING_ENABLED !== "true")
    throw Error("本地验收须启用总部培训");
}

// Check the actual connection too, even if Prisma was constructed with an explicit datasourceUrl.
async function checkLocalDatabase(db) {
  const [dbInfo] =
    await db.$queryRaw`SELECT current_database() AS name, current_schema() AS schema,
    host(inet_server_addr()) AS ip, inet_server_port() AS port`;
  if (
    dbInfo?.name !== "rzb_local_trial" ||
    dbInfo.schema !== "public" ||
    dbInfo.ip !== "127.0.0.1" ||
    dbInfo.port !== 55471
  )
    throw Error("验收数据库连接与本地配置不一致，已停止");
}

// Keep seeding, nested service calls and the completion marker in a single transaction.
function serviceClient(tx) {
  return new Proxy(tx, {
    get(target, k) {
      if (k === "$transaction")
        return (ops) =>
          typeof ops === "function" ? ops(tx) : Promise.all(ops);
      return target[k];
    },
  });
}

async function addTraining(db) {
  const audit = new TrainingAuditService(db),
    access = new TrainingAccessService(db);
  const lifecycle = new TrainingLifecycleService(db, audit);
  const courses = new TrainingCourseService(db, access, audit);
  const assignments = new TrainingAssignmentService(
    db,
    access,
    audit,
    courses,
    lifecycle,
  );
  const practical = new TrainingPracticalService(db, access, audit, lifecycle);
  const safety = new TrainingSafetyService(db, access, audit);
  const onboarding = new OnboardingService(db, assignments);
  const courseIds = Array.from(
    { length: 7 },
    (_, i) => "seed-training-course-0" + (i + 1),
  );
  // The schema bootstrap installs draft courses. Only the seven seeded courses
  // are published in this dedicated database. Use 1-minute chapters for testing.
  const enabled = await db.trainingCourse.updateMany({
    where: { id: { in: courseIds } },
    data: { status: "enabled", minimumMinutes: 1, expectedMinutes: 2 },
  });
  if (enabled.count !== 7) throw Error("请先初始化本地示例培训计划");
  const jobs = [
    ["fresh", 0],
    ["practical", 3],
    ["safety", 6],
    ["qualified", 7],
    [
      "teacher",
      7,
      { campusId, position: "teacher", classIds: [classId, classB] },
    ],
    ["supervisor", 7, { campusId, position: "supervisor", classIds: [] }],
    [
      "other",
      7,
      { campusId: otherCampusId, position: "teacher", classIds: [otherClass] },
    ],
  ];
  for (const [person, completed, placement] of jobs) {
    const id = key(person);
    await db.teacherOnboarding.create({
      data: { teacherId: id, source: "admin" },
    });
    const assignment = await assignments.createCentralOnboardingInTransaction(
      db,
      id,
      adminId,
    );
    if (!completed) continue;
    await db.trainingAssignment.update({
      where: { id: assignment.id },
      data: { status: "in_progress", startedAt: new Date() },
    });
    const plan = await db.trainingAssignmentCourse.findMany({
      where: { assignmentId: assignment.id },
      include: { snapshot: true, attempts: true },
      orderBy: { sortOrder: "asc" },
    });
    // Seed learning facts only; let the same lifecycle, reviews and placement
    // services used by the app determine access, progress, and qualifications.
    for (const course of plan) {
      const attempt = course.attempts[0],
        payload = course.snapshot.payload;
      await db.trainingCourseAttempt.update({
        where: { id: attempt.id },
        data: {
          startedAt: new Date(),
          accumulatedSeconds: payload.course.minimumMinutes * 60,
          chapterProgress: {
            create: payload.chapters.map((c) => ({
              chapterKey: c.key,
              completedAt: new Date(),
            })),
          },
          ...(payload.quiz
            ? {
                quizAttempts: {
                  create: {
                    attemptNumber: 1,
                    score: 100,
                    passed: true,
                    answers: payload.quiz.questions.map((q) => ({
                      questionId: q.id,
                      answerIds: q.correctAnswers,
                    })),
                  },
                },
              }
            : {}),
        },
      });
      await lifecycle.recomputeAttempt(attempt.id);
      if (completed === 3 && course.sortOrder === 4) break;
      if (payload.course.requiresPractical)
        await practical.submit(adminId, course.id, {
          snapshotId: course.snapshotId,
          conclusion: "passed",
          checklist: payload.practicalItems.map((item) => ({
            itemId: item.id,
            passed: true,
          })),
          comment: "模拟带教检查通过",
        });
    }
    if (completed === 7)
      await safety.confirm(adminId, assignment.id, {
        snapshotId: plan[6].snapshotId,
        declarationAccepted: true,
        declaration: SAFETY_DECLARATION,
        note: "本地验收样例",
      });
    if (placement)
      await onboarding.place(adminId, id, {
        ...placement,
        reason: "本地模拟岗位",
      });
  }
}

async function addPeople(db) {
  const accounts = [...Object.entries(roles), ["other", ["温晓", "teacher"]]];
  await db.user.createMany({
    data: accounts.map(([id, [name, role]], i) => ({
      id: key(id),
      role,
      name,
      phone: "1390000500" + i,
      ...(role === "teacher" ? { employmentStatus: "prehire" } : {}),
    })),
  });
  await db.trainingPermissionGrant.createMany({
    data: ["training_manage", "practical_confirm", "safety_confirm"].map(
      (permission) => ({
        userId: adminId,
        createdById: adminId,
        scopeKey: "GLOBAL",
        permission,
      }),
    ),
  });
  await db.campus.createMany({
    data: [
      { id: campusId, name: "云杉校区" },
      { id: otherCampusId, name: "春溪校区" },
    ],
  });
  await db.trainingFeatureFlag.createMany({
    data: [campusId, otherCampusId].map((id) => ({
      campusId: id,
      enabled: true,
      updatedById: adminId,
      reason: "本地验收",
    })),
  });
  const rooms = [classId, classB, vacant, otherClass];
  const names = ["星光一班", "星光二班", "晨曦班（待分配）", "青禾班"];
  const now = Date.now();
  await db.class.createMany({
    data: rooms.map((id, i) => ({
      id,
      name: names[i],
      campusId: i === 3 ? otherCampusId : campusId,
      createdAt: new Date(now - 10000 + 100 * i),
    })),
  });
  await addTraining(db);
  // Guest speakers have no login or class. They make an eight-person attendance exercise.
  await db.user.createMany({
    data: guestNames.map((name, i) => ({
      id: guestIds[i],
      role: "teacher",
      name,
    })),
  });
  const surname = "陈许林刘周沈张何顾苏邹吴赵李谢郭程陆邵王";
  const given = [
    "小满",
    "一诺",
    "书言",
    "嘉禾",
    "星遥",
    "之航",
    "知秋",
    "桐桐",
    "可欣",
    "安安",
    "言希",
    "宇凡",
    "欣语",
    "明朗",
    "佳怡",
    "思齐",
    "景然",
    "星宇",
    "清和",
    "乐乐",
  ];
  const students = Array.from({ length: 80 }, (_, i) => ({
    id: key("student-" + i),
    classId: rooms[Math.floor(i / 20)],
    name:
      i === 5 || i === 6
        ? "叶小雨"
        : surname[i % 20] + given[(i + Math.floor(i / 20) * 3) % 20],
    gender: i % 2 ? "男" : "女",
    birthday: new Date(Date.UTC(2017 + (i % 2), i % 12, 1 + (i % 24))),
    createdAt: new Date(now - 9000 + i * 20),
  }));
  const guardians = students.map((s, i) => ({
    id: key("guardian-" + i),
    studentId: s.id,
    parentId: i === 0 ? parentId : key("parent-" + i),
    isPrimary: true,
    canReceiveNotice: i !== 19,
    canPickup: true,
    relation: i % 2 ? "爸爸" : "妈妈",
  }));
  await db.user.createMany({
    data: guardians.slice(1).map((g, i) => ({
      id: g.parentId,
      role: "parent",
      name: students[i + 1].name + g.relation,
      phone: "139000051" + String(i + 1).padStart(2, "0"),
    })),
  });
  await db.student.createMany({ data: students });
  await db.studentGuardian.createMany({ data: guardians });
  await db.authorizedPickupPerson.create({
    data: {
      studentId: students[1].id,
      name: "许爷爷",
      phone: "13900005999",
      relationship: "grandfather",
    },
  });
  await db.conversation.create({
    data: {
      studentId: students[0].id,
      parentId,
      teacherId,
      messages: {
        create: {
          senderId: parentId,
          content: "顾老师好，今天我来接小满，阅读记录已提交，麻烦您看看。",
        },
      },
    },
  });
}

async function addTeaching(db, teacher, today) {
  const now = new Date(),
    tomorrow = new Date(today.getTime() + 86400000);
  const titleDay = businessDateKey(today).slice(5);
  const activity = await teacher.createResearchActivity(teacherId, {
    campusId,
    type: "discussion",
    title: titleDay + " 阅读分享课复盘",
    description: "各组分享一次课堂提问和学生回应，讨论下一次如何调整。",
    location: "云杉校区 · 研讨室",
    startAt: new Date(+now - 60000).toISOString(),
    endAt: chinaDayInstantRange(today).lt.toISOString(),
    status: "open",
  });
  await db.researchParticipant.createMany({
    data: [key("supervisor"), ...guestIds].map((id) => ({
      activityId: activity.data.id,
      teacherId: id,
    })),
  });
  await db.lessonPlan.createMany({
    data: ["明日观察课", "阅读圈分享", "一张叶子的旅行"].map((theme, i) => ({
      teacherId,
      classId,
      status: "published",
      theme: theme + " · " + titleDay,
      lessonDate: i === 0 ? tomorrow : today,
      durationMinutes: 40,
      objectives: "能轮流发言，并用自己的话复述一段故事。",
      content: "小组读故事，画出三个关键场景，交换画作复述故事。",
      publishedAt: now,
      taughtAt: i === 2 ? now : null,
    })),
  });
  const homework = (
    await teacher.createHomework(teacherId, {
      classId,
      title: titleDay + " 阅读记录",
      subject: "语文",
      content: "读一个短故事，用两句话描述你最喜欢的片段。",
      dueAt: new Date(+now + 86400000).toISOString(),
    })
  ).data;
  const first = homework.submissions.find(
    (s) => s.studentId === key("student-0"),
  );
  if (first) {
    await db.homeworkSubmission.update({
      where: { id: first.id },
      data: {
        content: "小松鼠把最后一颗松果分给了刺猬。我喜欢他们一起分享的样子。",
        submittedAt: now,
        status: "submitted",
        revision: 1,
      },
    });
  }
  const preview = (await teacher.noticeAudience(teacherId, classId)).data;
  if (!preview.receiptCount) return;
  const notice = (
    await teacher.createNotice(teacherId, {
      classId,
      kind: "notice",
      requiresConfirmation: true,
      title: titleDay + " 接送地点调整",
      content: "明天请在东门接孩子，看到后请确认已知晓。",
      audienceVersion: preview.version,
    })
  ).data;
  for (const index of [1, 2]) {
    await db.noticeReceipt.updateMany({
      where: { noticeId: notice.id, studentId: key("student-" + index) },
      data: {
        viewedAt: now,
        confirmedAt: index === 1 ? now : null,
      },
    });
  }
}

async function addDay(db, today) {
  // Never backfill an already used day, or reassign a class if it has changed.
  const group = await db.class.findFirst({
    where: { id: classId, teacherId },
    include: {
      students: { where: { status: "active" }, select: { id: true } },
    },
  });
  const ids = Array.from({ length: 20 }, (_, i) => key("student-" + i));
  if (!group || !ids.every((id) => group.students.some((s) => s.id === id)))
    return;
  const studentId = { in: ids };
  if (
    (await db.attendanceEvent.count({
      where: { studentId, happenedAt: chinaDayInstantRange(today) },
    })) ||
    (await db.pickupRecord.count({
      where: { studentId, serviceDate: today },
    })) ||
    (await db.workflowSession.count({ where: { date: today, classId } })) ||
    (await db.studentCareRecord.count({
      where: { studentId, serviceDate: today },
    }))
  )
    return;
  const audit = new AuditService(db),
    pickup = new PickupService(db, audit),
    care = new CareService(db, audit);
  const workflow = new StudentWorkflowService(db, audit),
    teacher = new TeacherService(db, audit, workflow);
  const present = ids.slice(0, 18),
    transit = ids[18],
    absent = ids[19];
  await db.attendanceEvent.create({
    data: {
      studentId: absent,
      teacherId,
      type: "absence",
      happenedAt: new Date(),
      remark: "家长已请假",
    },
  });
  await pickup.batchPickedUpFromSchool(teacherId, {
    studentIds: [...present, transit],
  });
  await pickup.batchArrivedAtCenter(teacherId, { studentIds: present });
  for (const id of present.slice(0, 2))
    await care.createRest(teacherId, id, {
      value: "slept",
      durationMinutes: 30,
    });
  await care.createException(teacherId, present[0], {
    remark: "水杯遗落，离店前提醒家长带走。",
    category: "other",
    needsAttention: true,
  });
  await care.createException(teacherId, present[1], {
    remark: "跳绳遗落在教室。",
    resolution: "已找到并归还。",
    category: "other",
    needsAttention: false,
  });
  const session = (await workflow.teacherToday(teacherId)).data.find(
    (s) => s.classId === classId,
  );
  const step = session.steps.find((s) => s.stepKey === "arrive");
  if (step && !step.requirePhoto) {
    await workflow.batchComplete(teacherId, session.id, step.id, {
      studentIds: present,
    });
    await workflow.markStudentException(
      teacherId,
      session.id,
      step.id,
      transit,
      { remark: "学生还在接送途中，待到店后复核。" },
    );
  }
  await addTeaching(db, teacher, today);
}

module.exports = async function prepareFixtures(db) {
  checkTrialSettings();
  return db.$transaction(
    async (tx) => {
      await checkLocalDatabase(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('rzb-local-trial.fixtures'))`;
      const client = serviceClient(tx);
      const today = chinaBusinessDate();
      for (const [id, init] of [
        ["base", addPeople],
        [businessDateKey(today), addDay],
      ]) {
        const marker = key("fixtures-" + id);
        if (
          await tx.auditLog.findUnique({
            where: { id: marker },
            select: { id: true },
          })
        )
          continue;
        await init(client, today);
        if (+today !== +chinaBusinessDate())
          throw Error("业务日期发生变化，请再次启动本地验收");
        await tx.auditLog.create({
          data: {
            id: marker,
            action: "local.trial.initialized",
            targetType: "LocalTrial",
            targetId: id,
          },
        });
      }
      const users = await tx.user.findMany({
        where: { id: { in: Object.keys(roles).map(key) } },
        select: { id: true, name: true, role: true, phone: true },
      });
      return Object.fromEntries(
        Object.entries(roles).map(([slug, [, role]]) => {
          const user = users.find(
            (item) => item.id === key(slug) && item.role === role,
          );
          if (!user) throw Error("未找到对应的本地身份：" + slug);
          return [slug, user];
        }),
      );
    },
    { timeout: 60000, maxWait: 10000 },
  );
};
