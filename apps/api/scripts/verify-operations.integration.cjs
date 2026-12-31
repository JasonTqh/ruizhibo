/* Run after API build and migration against an isolated local acceptance database. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { AuditService } = require("../dist/modules/audit/audit.service");
const { PickupService } = require("../dist/modules/pickup/pickup.service");
const { CareService } = require("../dist/modules/care/care.service");
const {
  StudentWorkflowService,
} = require("../dist/modules/workflow/student-workflow.service");
const {
  chinaBusinessDate,
  businessDateKey,
} = require("../dist/modules/common/business-date");

const uri = new URL(
  process.env.OPERATIONS_TEST_DATABASE_URL || "http://invalid",
);
assert(
  ["postgres:", "postgresql:"].includes(uri.protocol) &&
    uri.hostname === "127.0.0.1" &&
    uri.pathname === "/teacher_review_test" &&
    !uri.search &&
    !uri.hash,
  "OPERATIONS_TEST_DATABASE_URL must target the loopback teacher_review_test database",
);
const db = new PrismaClient({ datasourceUrl: uri.href });
const audit = new AuditService(db);
const pickup = new PickupService(db, audit);
const care = new CareService(db, audit);
const workflow = new StudentWorkflowService(db, audit);
const { TeacherService } = require("../dist/modules/teacher/teacher.service");
const workbench = new TeacherService(db, audit, workflow);
async function pendingFor(actor) {
  const { data } = await workbench.dashboard(actor);
  return data.classes.find((c) => c.id === classId)?.workflow?.pendingFollowUps;
}
const prefix = "operations-" + randomUUID();
const teacherId = prefix + "-teacher",
  other = prefix + "-other",
  parentId = prefix + "-parent";
const users = [teacherId, other, parentId];
const campusId = prefix + "-campus",
  classId = prefix + "-class",
  parallelClass = prefix + "-parallel",
  guardianId = prefix + "-guardian";
const templateId = prefix + "-template",
  sessionId = prefix + "-session",
  arrival = prefix + "-arrival",
  dinner = prefix + "-dinner",
  review = prefix + "-review";
const ids = Array.from({ length: 20 }, (_, i) => prefix + "-student-" + i);
const [absent, transit, ...present] = ids;
const [studentId, partner, untouched] = present;
const serviceDate = chinaBusinessDate(),
  date = businessDateKey(serviceDate);
const reject = (p, status) =>
  assert.rejects(p, (e) => e.getStatus?.() === status);
async function oneWinner(jobs) {
  const results = await Promise.allSettled(jobs);
  assert.equal(
    results.filter((r) => r.status === "fulfilled").length,
    1,
    "Expected one successful write",
  );
  const failures = results.filter((r) => r.status === "rejected");
  assert.equal(
    failures[0].reason.getStatus?.(),
    409,
    String(failures[0].reason),
  );
}
async function fixtures() {
  await db.$transaction(async (tx) => {
    await tx.campus.create({ data: { id: campusId, name: prefix } });
    await tx.user.createMany({
      data: users.map((id) => ({
        id,
        name: id,
        role: id === parentId ? "parent" : "teacher",
      })),
    });
    await tx.class.create({
      data: { id: classId, teacherId, campusId, name: prefix },
    });
    await tx.student.createMany({
      data: ids.map((id) => ({ id, name: id, classId })),
    });
    await tx.studentGuardian.create({
      data: {
        id: guardianId,
        studentId,
        parentId,
        relation: "mother",
        canPickup: true,
      },
    });
    await tx.attendanceEvent.create({
      data: {
        teacherId,
        studentId: absent,
        type: "absence",
        happenedAt: new Date(),
      },
    });
    // Pre-create this class's session so the test is independent of seed data.
    const active = await tx.workflowTemplate.findFirst({
      where: { isActive: true },
      select: { id: true },
    });
    await tx.workflowTemplate.create({
      data: { id: templateId, name: prefix, isActive: !active },
    });
    await tx.workflowSession.create({
      data: {
        id: sessionId,
        teacherId,
        classId,
        date: serviceDate,
        templateId,
        steps: {
          create: [
            {
              id: arrival,
              stepKey: "arrive",
              name: "到校签到",
              timeRange: "16:30-17:00",
              sortOrder: 0,
            },
            {
              id: dinner,
              stepKey: "dinner",
              name: "晚餐",
              timeRange: "18:00-18:30",
              sortOrder: 1,
            },
            {
              id: review,
              stepKey: "review",
              name: "复习",
              timeRange: "18:30-19:00",
              sortOrder: 2,
            },
          ],
        },
      },
    });
  });
}
async function arrivals() {
  await pickup.batchPickedUpFromSchool(teacherId, { studentIds: ids.slice(1) });
  await pickup.batchArrivedAtCenter(teacherId, { studentIds: present });
  const data = (await pickup.teacherToday(teacherId, classId)).data;
  assert.equal(data.teacherId, teacherId);
  assert.equal(data.summary.absent, 1);
  assert.equal(data.summary.pickedUp, 1);
  assert.equal(data.summary.inCare, 18);
  console.log("10: current class contains 1 absence, 1 in transit, 18 in care");
}
async function concurrentCare() {
  for (const id of present.slice(0, 2))
    await care.createRest(teacherId, id, {
      value: "slept",
      durationMinutes: 40,
    });
  const query = {
    where: { studentId: { in: present }, type: "rest" },
    orderBy: { studentId: "asc" },
  };
  const before = await db.studentCareRecord.findMany(query);
  const rest = (studentIds) =>
    care.batchRest(teacherId, { studentIds, classId, date, value: "rested" });
  await reject(rest([untouched, transit]), 409);
  await reject(rest([untouched, absent]), 409);
  assert.equal(await db.studentCareRecord.count({ where: query.where }), 2);
  const results = await Promise.all([
    rest(present),
    rest([...present].reverse()),
  ]);
  assert.deepEqual(
    results.map((r) => r.data.created).sort((a, b) => a - b),
    [0, 16],
  );
  const after = await db.studentCareRecord.findMany(query);
  assert.equal(after.length, 18);
  assert.deepEqual(
    after.filter((r) => [studentId, partner].includes(r.studentId)),
    before,
  );
  console.log(
    "14: overlapping rest batches added 16 rows and preserved 2 existing records",
  );
}
const batch = (stepId, studentIds) =>
  workflow.batchComplete(teacherId, sessionId, stepId, { studentIds });
async function currentDinner(actor) {
  const session = (await workflow.teacherToday(actor)).data.find(
    (s) => s.id === sessionId,
  );
  return session.steps.find((s) => s.id === dinner);
}
async function concurrentWorkflow() {
  const initial = await currentDinner(teacherId);
  assert.equal(initial.requiresInCare, true);
  assert.equal(
    initial.students.filter(
      (s) => s.pickupStatus === "in_care" && s.effectiveStatus === "pending",
    ).length,
    18,
  );
  await reject(batch(dinner, [studentId, transit]), 409);
  await reject(batch(dinner, [studentId, absent]), 409);
  await oneWinner([
    batch(dinner, present),
    batch(dinner, [...present].reverse()),
  ]);
  const after = await currentDinner(teacherId);
  assert.equal(after.studentSummary.completed, 18);
  assert.equal(after.studentSummary.pending, 1);
  // A stale multi-student selection must roll back even its still-pending rows.
  await workflow.completeStudent(teacherId, sessionId, review, partner, {});
  await reject(batch(review, [partner, untouched]), 409);
  assert.equal(
    await db.studentWorkflowStep.count({
      where: { workflowStepId: review, status: "completed" },
    }),
    1,
  );
  console.log(
    "12: overlapping check-ins processed 18 eligible students once and rolled back stale lists",
  );
}
async function followUp() {
  const original = (
    await workflow.markStudentException(teacherId, sessionId, dinner, transit, {
      remark: "在途未参加晚餐",
    })
  ).data;
  const before = await currentDinner(teacherId);
  assert.equal(before.checked, true);
  assert.equal(before.studentSummary.pendingFollowUps, 1);
  const save = (actor, result) =>
    workflow.followUp(actor, sessionId, dinner, transit, result);
  await reject(save(other, "未授权"), 403);
  await db.class.update({ where: { id: classId }, data: { teacherId: other } });
  await reject(save(teacherId, "已换班"), 403);
  // Before the new teacher opens the workflow page, the stored session still names the former one.
  assert.equal(await pendingFor(teacherId), undefined);
  assert.equal(await pendingFor(other), 1);
  await oneWinner([save(other, "已通知家长"), save(other, "重复提交")]);
  assert.equal(await pendingFor(other), 0);
  const after = await currentDinner(other);
  assert.equal(after.checked, true);
  assert.equal(after.studentSummary.pendingFollowUps, 0);
  assert.equal(after.studentSummary.exception, 1);
  const row = after.students.find((s) => s.id === transit);
  assert.equal(row.teacher.id, teacherId);
  assert.equal(row.remark, original.remark);
  assert.deepEqual(row.completedAt, original.completedAt);
  assert.equal(row.followUp.teacherId, other);
  assert.equal(row.followUp.teacherName, other);
  assert(row.followUp.createdAt instanceof Date);
  assert.equal(
    await db.studentWorkflowFollowUp.count({
      where: { studentStepId: original.id },
    }),
    1,
  );
  assert.equal(
    await db.auditLog.count({
      where: {
        targetId: original.id,
        action: "teacher.studentWorkflow.followUp",
      },
    }),
    1,
  );
  await db.class.update({ where: { id: classId }, data: { teacherId } });
  console.log(
    "13: follow-up retained both handlers and the original exception after class reassignment",
  );
}
async function assertArrivalOnce(id, original, expected) {
  const record = await db.studentWorkflowStep.findUniqueOrThrow({
    where: { id: original.id },
    include: { followUp: true },
  });
  assert.equal(record.status, "exception");
  assert.equal(record.remark, original.remark);
  assert.equal(record.teacherId, original.teacherId);
  assert.deepEqual(record.completedAt, original.completedAt);
  assert.equal(record.followUp.result, expected);
  const arrivals = await db.pickupRecord.findMany({
    where: { studentId: id, type: "arrived_at_center" },
  });
  const events = await db.attendanceEvent.findMany({
    where: { studentId: id, type: "arrive" },
  });
  assert.equal(arrivals.length, 1);
  assert.equal(events.length, 1);
  assert.equal(arrivals[0].arrivalMethod, "teacher_pickup");
  assert.equal(arrivals[0].attendanceEventId, events[0].id);
  for (const [targetId, action] of [
    [original.id, "teacher.studentWorkflow.followUp"],
    [arrivals[0].id, "teacher.pickup.arrived_at_center"],
  ]) {
    assert.equal(await db.auditLog.count({ where: { targetId, action } }), 1);
  }
  // Arrival must never mark another workflow step as completed.
  const pending = await db.studentWorkflowStep.findUniqueOrThrow({
    where: {
      workflowStepId_studentId: { workflowStepId: review, studentId: id },
    },
  });
  assert.equal(pending.status, "pending");
}
async function confirmArrival() {
  const note = "已当面核实";
  const report = async (id) =>
    (
      await workflow.markStudentException(teacherId, sessionId, arrival, id, {
        remark: "尚未到店",
      })
    ).data;
  const confirm = (id, result) =>
    workflow.confirmArrival(teacherId, sessionId, arrival, id, result);

  // A follow-up for dinner is not a sign-in. A normal sign-in is not an exception.
  await reject(
    workflow.confirmArrival(teacherId, sessionId, dinner, transit),
    409,
  );
  await reject(confirm(transit, note), 409);
  await batch(arrival, present);
  const original = await report(transit);
  assert.equal(
    (await db.workflowStep.findUniqueOrThrow({ where: { id: arrival } }))
      .checked,
    true,
  );
  await reject(
    workflow.confirmArrival(other, sessionId, arrival, transit, note),
    403,
  );
  // Even a teacher assigned to both classes must not use a stale roster.
  await db.class.create({
    data: { id: parallelClass, teacherId, campusId, name: parallelClass },
  });
  const move = (classId) =>
    db.student.update({ where: { id: transit }, data: { classId } });
  await move(parallelClass);
  await reject(confirm(transit, note), 403);
  await move(classId);
  await db.class.delete({ where: { id: parallelClass } });
  await reject(confirm(transit), 400);
  await reject(confirm(transit, "   "), 400);
  await reject(confirm(transit, "长".repeat(501)), 400);
  const setDate = (date) =>
    db.workflowSession.update({ where: { id: sessionId }, data: { date } });
  await setDate(new Date(serviceDate.getTime() - 86400000));
  await reject(confirm(transit, note), 409);
  await setDate(serviceDate);

  // Fail after both audits were written, so a partial commit cannot pass unnoticed.
  const auditsBefore = await db.auditLog.count({
    where: { userId: teacherId },
  });
  const failing = new StudentWorkflowService(db, {
    async log(input, tx) {
      const entry = await audit.log(input, tx);
      if (input.action === "teacher.pickup.arrived_at_center")
        throw Error("simulated arrival audit failure");
      return entry;
    },
  });
  await assert.rejects(
    failing.confirmArrival(teacherId, sessionId, arrival, transit, note),
    /simulated arrival audit failure/,
  );
  assert.equal(
    await db.auditLog.count({ where: { userId: teacherId } }),
    auditsBefore,
  );
  assert.equal(
    await db.studentWorkflowFollowUp.count({
      where: { studentStepId: original.id },
    }),
    0,
  );
  assert.equal(
    await db.pickupRecord.count({
      where: { studentId: transit, type: "arrived_at_center" },
    }),
    0,
  );
  assert.equal(
    await db.attendanceEvent.count({
      where: { studentId: transit, type: "arrive" },
    }),
    0,
  );
  await oneWinner([confirm(transit, note), confirm(transit, note)]);
  await reject(confirm(transit, note), 409);
  await assertArrivalOnce(transit, original, note);
  const { summary } = (await pickup.teacherToday(teacherId, classId)).data;
  assert.deepEqual(
    [summary.inCare, summary.pickedUp, summary.absent],
    [19, 0, 1],
  );

  // A subsequent absence must block an existing sign-in exception.
  const late = prefix + "-late";
  const excused = prefix + "-excused";
  ids.push(late, excused);
  await db.student.createMany({
    data: [late, excused].map((id) => ({ id, name: id, classId })),
  });
  const excusedReport = await report(excused);
  await db.attendanceEvent.create({
    data: {
      teacherId,
      studentId: excused,
      type: "absence",
      happenedAt: new Date(),
    },
  });
  await reject(confirm(excused, note), 409);
  assert.equal(
    await db.studentWorkflowFollowUp.count({
      where: { studentStepId: excusedReport.id },
    }),
    0,
  );

  const prior = await report(late);
  await reject(confirm(late, note), 409);
  await pickup.pickedUpFromSchool(teacherId, late, {});
  const saved = (
    await workflow.followUp(
      teacherId,
      sessionId,
      arrival,
      late,
      "已联系接送老师",
    )
  ).data;
  await reject(confirm(late, "覆盖原结果"), 409);
  assert.equal(
    await db.pickupRecord.count({
      where: { studentId: late, type: "arrived_at_center" },
    }),
    0,
  );
  await confirm(late);
  await reject(confirm(late), 409);
  await assertArrivalOnce(late, prior, saved.result);
  assert.deepEqual(
    await db.studentWorkflowFollowUp.findUnique({
      where: { studentStepId: prior.id },
    }),
    saved,
  );
  console.log(
    "13: combined and deferred arrival preserved sign-in evidence and recorded attendance once",
  );
}
async function checkout() {
  const context = { classId, date, operationId: randomUUID() };
  const request = {
    ...context,
    status: "normal",
    pickupPersonType: "guardian",
    pickupPersonId: guardianId,
  };
  const result = async () =>
    (await pickup.checkoutResult(teacherId, studentId, context)).data;
  assert.equal((await result()).status, "missing");
  await db.studentGuardian.update({
    where: { id: guardianId },
    data: { canPickup: false },
  });
  await reject(pickup.leftCenter(teacherId, studentId, request), 400);
  await db.studentGuardian.update({
    where: { id: guardianId },
    data: { canPickup: true },
  });
  const submit = () => pickup.leftCenter(teacherId, studentId, request);
  const [first, retry] = await Promise.all([submit(), submit()]);
  assert.equal(first.data.id, retry.data.id);
  const receipt = await result();
  assert.equal(receipt.status, "confirmed");
  assert.equal(receipt.record.id, first.data.id);
  assert(!("checkoutOperationId" in receipt.record));
  await reject(pickup.checkoutResult(other, studentId, context), 404);
  const different = { ...request, operationId: randomUUID() };
  assert.equal(
    (await pickup.checkoutResult(teacherId, studentId, different)).data.status,
    "other",
  );
  await reject(pickup.leftCenter(teacherId, studentId, different), 409);
  assert.equal(
    await db.pickupRecord.count({ where: { studentId, type: "left_center" } }),
    1,
  );
  assert.equal(
    await db.attendanceEvent.count({ where: { studentId, type: "leave" } }),
    1,
  );
  assert.equal(
    await db.auditLog.count({
      where: { targetId: first.data.id, action: "teacher.pickup.left_center" },
    }),
    1,
  );
  const events = (await pickup.parentToday(parentId, studentId)).data.events;
  assert(events.every((e) => !("checkoutOperationId" in e)));
  await reject(batch(review, [studentId, untouched]), 409);
  await reject(
    care.batchWater(teacherId, {
      date,
      classId,
      studentIds: [untouched, studentId],
    }),
    409,
  );
  assert.equal(
    await db.studentCareRecord.count({
      where: { studentId: untouched, type: "water" },
    }),
    0,
  );
  console.log(
    "11: concurrent retries share one receipt, attendance and audit; stale batch after departure rejected",
  );
}
async function transferAfterArrival() {
  // Use a student who arrived in the original class and has not checked out.
  const id = untouched;
  const guardian = await db.studentGuardian.create({
    data: { studentId: id, parentId, relation: "mother", canPickup: true },
  });
  await db.class.create({
    data: { id: parallelClass, name: parallelClass, campusId, teacherId: other },
  });
  await db.student.update({ where: { id }, data: { classId: parallelClass } });
  const roster = (await pickup.teacherToday(other, parallelClass)).data;
  assert.equal(roster.summary.inCare, 1);
  const handoff = {
    classId: parallelClass, date, operationId: randomUUID(),
    status: "normal", pickupPersonType: "guardian", pickupPersonId: guardian.id,
  };
  await reject(pickup.leftCenter(teacherId, id, { ...handoff, classId }), 404);
  await reject(pickup.leftCenter(other, id, { ...handoff, classId }), 409);
  const water = () => care.batchWater(other, { date, classId: parallelClass, studentIds: [id] });
  assert.equal((await water()).data.created, 1);
  const leave = () => pickup.leftCenter(other, id, handoff);
  const [first, retry] = await Promise.all([leave(), leave()]);
  assert.equal(first.data.id, retry.data.id);
  assert.equal(first.data.classId, parallelClass);
  assert.equal(first.data.teacherId, other);
  const original = await db.pickupRecord.findFirstOrThrow({
    where: { studentId: id, serviceDate, type: "arrived_at_center" },
  });
  assert.equal(original.classId, classId);
  assert.equal(original.teacherId, teacherId);
  await reject(water(), 409);
  console.log("same-campus transfer: current roster, care and checkout preserve arrival history");
}
async function cleanup() {
  const owned = { studentId: { in: ids } };
  await db.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { userId: { in: users } } });
    await tx.studentWorkflowFollowUp.deleteMany({
      where: { studentStep: owned },
    });
    await tx.studentWorkflowStep.deleteMany({ where: owned });
    await tx.workflowStep.deleteMany({ where: { sessionId } });
    await tx.workflowSession.deleteMany({ where: { id: sessionId } });
    await tx.workflowTemplate.deleteMany({ where: { id: templateId } });
    await tx.studentCareRecord.deleteMany({ where: owned });
    await tx.pickupRecord.deleteMany({ where: owned });
    await tx.attendanceEvent.deleteMany({ where: owned });
    await tx.studentGuardian.deleteMany({ where: owned });
    await tx.student.deleteMany({ where: { id: { in: ids } } });
    await tx.class.deleteMany({
      where: { id: { in: [classId, parallelClass] } },
    });
    await tx.user.deleteMany({ where: { id: { in: users } } });
    await tx.campus.deleteMany({ where: { id: campusId } });
  });
}
async function run() {
  await fixtures();
  try {
    await arrivals();
    await concurrentCare();
    await concurrentWorkflow();
    await followUp();
    await confirmArrival();
    await checkout();
    await transferAfterArrival();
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
