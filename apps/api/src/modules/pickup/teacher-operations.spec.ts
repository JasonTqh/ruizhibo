import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { businessDateKey, chinaBusinessDate } from "../common/business-date";
import { CareService } from "../care/care.service";
import {
  requiresInCare,
  StudentWorkflowService,
} from "../workflow/student-workflow.service";
import { PickupService } from "./pickup.service";

const teacherId = "teacher";
const classId = "class";
const campusId = "campus";
const serviceDate = chinaBusinessDate();
const date = businessDateKey(serviceDate);
const context = { classId, date, operationId: "leave_20261202_001" };
const checkout = {
  ...context,
  status: "normal",
  pickupPersonType: "guardian",
  pickupPersonId: "guardian",
} as const;
const student = { id: "student", classId, class: { campusId } };
type PickupEvent = {
  studentId: string;
  classId: string;
  campusId?: string;
  type: string;
  happenedAt: Date;
};
const arrival = (studentId: string): PickupEvent => ({
  studentId,
  classId,
  campusId,
  type: "arrived_at_center",
  happenedAt: new Date(0),
});

function fixture<T extends object>(data: T) {
  const auditEntries: unknown[] = [];
  const db = {
    ...data,
    $executeRaw: async () => 1,
    $transaction: async (run: (tx: object) => unknown) => run(db),
  };
  const audit = {
    log: async (entry: unknown) => {
      auditEntries.push(entry);
    },
  };
  return {
    db,
    auditEntries,
    pickup: new PickupService(db as never, audit as never),
    workflow: new StudentWorkflowService(db as never, audit as never),
    care: new CareService(db as never, audit as never),
  };
}

function checkoutFixture() {
  const facts: Record<string, unknown>[] = [arrival(student.id)];
  const attendance: unknown[] = [];
  let authorized = true;
  const store = fixture({
    $queryRaw: async () => [{ id: student.id, campusId }],
    student: {
      findFirst: async ({
        where,
      }: {
        where: { class: { teacherId: string } };
      }) => (where.class.teacherId === teacherId ? student : null),
    },
    studentGuardian: {
      findFirst: async () =>
        authorized
          ? {
              id: "guardian",
              relation: "mother",
              parent: { name: "林女士", phone: "13000001234" },
            }
          : null,
    },
    attendanceEvent: {
      findFirst: async () => null,
      create: async ({ data }: { data: object }) => {
        attendance.push(data);
        return { id: "leave" };
      },
    },
    pickupRecord: {
      findMany: async ({ where }: { where: { serviceDate: Date } }) => {
        assert.deepEqual(where.serviceDate, serviceDate);
        return facts;
      },
      create: async ({ data }: { data: object }) => {
        const record = {
          ...data,
          id: "receipt",
          teacher: { id: teacherId, name: "张老师" },
        };
        facts.push(record);
        return record;
      },
      update: async () => ({}),
      findUniqueOrThrow: async () => facts.at(-1),
      findFirst: async ({
        where,
        select,
      }: {
        where: Record<string, unknown>;
        select: Record<string, unknown>;
      }) => {
        assert.equal(where.studentId, student.id);
        assert.equal(where.classId, classId);
        assert.equal(where.type, "left_center");
        const record = facts.find((item) => item.type === where.type);
        return (
          record &&
          Object.fromEntries(
            Object.keys(select).map((key) => [key, record[key]]),
          )
        );
      },
    },
  });
  return {
    ...store,
    facts,
    attendance,
    revoke: () => {
      authorized = false;
    },
  };
}

test("checkout retry and receipt lookup never create a second leave, attendance event or audit", async () => {
  const { pickup, facts, attendance, auditEntries } = checkoutFixture();
  const result = () => pickup.checkoutResult(teacherId, student.id, context);
  assert.equal((await result()).data.status, "missing");
  const first = await pickup.leftCenter(teacherId, student.id, checkout);
  const retry = await pickup.leftCenter(teacherId, student.id, checkout);
  assert.equal(first.data.id, retry.data.id);
  const receipt = (await result()).data;
  assert.equal(receipt.status, "confirmed");
  assert.equal(receipt.record?.id, first.data.id);
  assert.equal(receipt.record?.pickupPersonNameSnapshot, "林女士");
  assert(!("checkoutOperationId" in receipt.record!));
  assert(!("phoneSnapshot" in receipt.record!));
  const other = { ...checkout, operationId: "leave_20261202_002" };
  assert.equal(
    (await pickup.checkoutResult(teacherId, student.id, other)).data.status,
    "other",
  );
  await assert.rejects(
    pickup.leftCenter(teacherId, student.id, other),
    ConflictException,
  );
  await assert.rejects(
    pickup.leftCenter(teacherId, student.id, {
      ...checkout,
      pickupPersonId: "different",
    }),
    ConflictException,
  );
  assert.equal(facts.length, 2);
  assert.equal(attendance.length, 1);
  assert.equal(auditEntries.length, 1);
});

test("checkout rejects missing authority, stale context, invalid dates and inaccessible receipts", async () => {
  const { pickup, facts, revoke } = checkoutFixture();
  const submit = (
    changes: Partial<typeof checkout> | { date?: string; classId?: string },
  ) => pickup.leftCenter(teacherId, student.id, { ...checkout, ...changes });
  await assert.rejects(submit({ date: undefined }), BadRequestException);
  await assert.rejects(submit({ date: "2000-01-01" }), ConflictException);
  await assert.rejects(submit({ classId: "different" }), ConflictException);
  await assert.rejects(
    pickup.leftCenter(teacherId, student.id, { ...context, status: "normal" }),
    BadRequestException,
  );
  revoke();
  await assert.rejects(submit({}), BadRequestException);
  await assert.rejects(
    pickup.checkoutResult("foreign", student.id, context),
    NotFoundException,
  );
  await assert.rejects(
    pickup.checkoutResult(teacherId, student.id, {
      ...context,
      classId: "different",
    }),
    NotFoundException,
  );
  await assert.rejects(
    pickup.checkoutResult(teacherId, student.id, {
      ...context,
      date: "2026-02-31",
    }),
    BadRequestException,
  );
  assert.equal(facts.length, 1);
});

test("after a same-campus transfer only the current class can check out the student", async () => {
  const { pickup, facts, attendance, auditEntries } = checkoutFixture();
  facts[0].classId = "previous";
  await assert.rejects(
    pickup.leftCenter(teacherId, student.id, {
      ...checkout,
      classId: "previous",
    }),
    ConflictException,
  );
  const { data } = await pickup.leftCenter(teacherId, student.id, checkout);
  assert.equal(data.classId, classId);
  assert.equal(data.campusId, campusId);
  assert.equal(facts[0].classId, "previous");
  assert.equal(facts.length, 2);
  assert.equal(attendance.length, 1);
  assert.equal(auditEntries.length, 1);
});

test("checkout requires evidence of arrival at the current campus", async () => {
  for (const previousCampus of [undefined, "other-campus"]) {
    const { pickup, facts, attendance, auditEntries } = checkoutFixture();
    facts[0].classId = "previous";
    facts[0].campusId = previousCampus;
    await assert.rejects(
      pickup.leftCenter(teacherId, student.id, checkout),
      BadRequestException,
    );
    assert.equal(facts.length, 1);
    assert.deepEqual(attendance, []);
    assert.deepEqual(auditEntries, []);
  }
});

function workflowFixture(ids: string[], events: PickupEvent[]) {
  const rows = ids.map((id) => ({ id, classId }));
  const completed: string[] = [];
  const absent: string[] = [];
  const step = {
    id: "step",
    stepKey: "dinner",
    name: "晚餐",
    requirePhoto: false,
  };
  const session = {
    id: "session",
    classId,
    date: serviceDate,
    class: { teacherId },
    steps: [step],
  };
  const original = {
    id: "row",
    status: "exception",
    teacherId: "first",
    completedAt: serviceDate,
    remark: "原异常",
  };
  let followUp: object | null = null;
  const store = fixture({
    $queryRaw: async () =>
      rows
        .filter((row) => row.classId === session.classId)
        .map(({ id }) => ({ id, campusId })),
    workflowSession: {
      findUnique: async () => session,
      findMany: async () => [],
    },
    workflowStep: {
      findUnique: async () => ({ id: step.id, session }),
      update: async ({ data }: { data: object }) => data,
    },
    student: { findMany: async () => rows, findFirst: async () => rows[0] },
    pickupRecord: {
      findMany: async ({ where }: { where: { serviceDate: Date } }) => {
        assert.deepEqual(where.serviceDate, serviceDate);
        return events;
      },
    },
    attendanceEvent: {
      findMany: async () => absent.map((studentId) => ({ studentId })),
    },
    studentWorkflowStep: {
      createMany: async () => ({ count: 0 }),
      findUnique: async () => ({ ...original, followUp }),
      findMany: async () =>
        completed.map((studentId) => ({
          studentId,
          status: "completed",
          teacherId,
          completedAt: serviceDate,
        })),
      updateMany: async ({
        where,
      }: {
        where: { status: string; studentId: { in: string[] } };
      }) => {
        assert.equal(where.status, "pending");
        const pending = where.studentId.in.filter(
          (id) => !completed.includes(id),
        );
        completed.push(...pending);
        return { count: pending.length };
      },
    },
    user: { findUniqueOrThrow: async () => ({ name: "第二位老师" }) },
    studentWorkflowFollowUp: {
      create: async ({ data }: { data: object }) => {
        followUp = { ...data, createdAt: new Date() };
        return followUp;
      },
    },
  });
  return { ...store, completed, absent, original, session };
}

test("same-campus arrival follows the student to the current class for on-site batches", async () => {
  const studentIds = ["a", "b"];
  const { workflow, session, completed, auditEntries } = workflowFixture(
    studentIds,
    [arrival("a"), { ...arrival("b"), classId: "previous" }],
  );
  const submit = () =>
    workflow.batchComplete(teacherId, "session", "step", { studentIds });
  session.classId = "previous";
  await assert.rejects(submit(), ConflictException);
  assert.deepEqual(completed, []);
  assert.deepEqual(auditEntries, []);
  session.classId = classId;
  await submit();
  assert.deepEqual(completed, studentIds);
  assert.equal(auditEntries.length, 1);
});

test("on-site batch locks and checks arrival, campus, departure and absence before writing", async () => {
  assert.equal(requiresInCare({ stepKey: "arrive" }), false);
  assert.equal(requiresInCare({ stepKey: "custom-meal" }), true);
  const ids = ["a", "b"];
  for (const events of [
    [arrival("a")],
    [
      arrival("a"),
      { ...arrival("b"), classId: "previous", campusId: undefined },
    ],
    [
      arrival("a"),
      { ...arrival("b"), classId: "previous", campusId: "other-campus" },
    ],
    [...ids.map(arrival), { ...arrival("b"), type: "left_center" }],
    [
      arrival("a"),
      { ...arrival("b"), happenedAt: new Date(Date.now() + 60_000) },
    ],
  ]) {
    const { workflow, completed, auditEntries } = workflowFixture(ids, events);
    await assert.rejects(
      workflow.batchComplete(teacherId, "session", "step", { studentIds: ids }),
      ConflictException,
    );
    assert.deepEqual(completed, []);
    assert.deepEqual(auditEntries, []);
  }
  const { workflow, completed, absent } = workflowFixture(
    ids,
    ids.map(arrival),
  );
  absent.push("b");
  await assert.rejects(
    workflow.batchComplete(teacherId, "session", "step", { studentIds: ids }),
    ConflictException,
  );
  assert.deepEqual(completed, []);
  await assert.rejects(
    workflow.batchComplete(teacherId, "session", "step", {
      studentIds: ["a", "a"],
    }),
    BadRequestException,
  );
  absent.pop();
  await workflow.batchComplete(teacherId, "session", "step", {
    studentIds: ids,
  });
  assert.deepEqual(completed, ids);
  await assert.rejects(
    workflow.batchComplete(teacherId, "session", "step", { studentIds: ids }),
    ConflictException,
  );
});

test("legacy workflow batch with no list handles only eligible pending students", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => String(i));
  const { workflow, completed, absent } = workflowFixture(
    ids,
    ids.slice(2).map(arrival),
  );
  absent.push(ids[0]);
  await workflow.batchComplete(teacherId, "session", "step", {});
  assert.deepEqual(completed, ids.slice(2));
});

test("an exception accepts one attributed follow-up and keeps the original facts", async () => {
  const { workflow, original, auditEntries } = workflowFixture(
    [student.id],
    [],
  );
  const before = { ...original };
  const save = (result: string, actor = teacherId) =>
    workflow.followUp(actor, "session", "step", student.id, result);
  await assert.rejects(save("   "), BadRequestException);
  await assert.rejects(save("替代记录", "foreign"), ForbiddenException);
  original.status = "completed";
  await assert.rejects(save("无异常"), ConflictException);
  original.status = "exception";
  const { data } = await save("  家长确认  ");
  assert.equal(data.studentStepId, original.id);
  assert.equal(data.result, "家长确认");
  assert.equal(data.teacherId, teacherId);
  assert.equal(data.teacherName, "第二位老师");
  assert(data.createdAt instanceof Date);
  await assert.rejects(save("重复"), ConflictException);
  assert.deepEqual(original, before);
  assert.equal(auditEntries.length, 1);
});

function careFixture(ids: string[]) {
  const rows = ids.map((id) => ({ id }));
  const events = ids.map(arrival);
  const absent: string[] = [];
  const created: string[] = [];
  const locked = rows.map(({ id }) => ({ id, campusId }));
  const store = fixture({
    $queryRaw: async () => locked,
    class: { findFirst: async () => ({ id: classId }) },
    student: { findMany: async () => rows },
    pickupRecord: { findMany: async () => events },
    attendanceEvent: {
      findMany: async () => absent.map((studentId) => ({ studentId })),
    },
    studentCareRecord: {
      findMany: async () =>
        [...ids.slice(0, 2), ...created].map((studentId) => ({ studentId })),
      createMany: async ({ data }: { data: { studentId: string }[] }) => {
        created.push(...data.map((entry) => entry.studentId));
      },
    },
  });
  return { ...store, events, absent, created, locked };
}
test("rest and dinner fill sixteen gaps only; a repeat preserves all eighteen records", async () => {
  const studentIds = Array.from({ length: 18 }, (_, i) => String(i + 2));
  const selection = { studentIds, classId, date };
  for (const type of ["meal", "rest"]) {
    const { care, created } = careFixture(studentIds);
    const save = () =>
      type === "rest"
        ? care.batchRest(teacherId, { ...selection, value: "rested" })
        : care.batchMeal(teacherId, {
            ...selection,
            value: "normal",
            slot: "dinner",
          });
    assert.deepEqual((await save()).data, {
      requested: 18,
      created: 16,
      preserved: 2,
    });
    assert.deepEqual((await save()).data, {
      requested: 18,
      created: 0,
      preserved: 18,
    });
    assert.deepEqual(created, studentIds.slice(2));
  }
});
test("batch care accepts a previous class arrival only on the current campus", async () => {
  const studentIds = ["a", "b"];
  const { care, events, created, auditEntries } = careFixture(studentIds);
  const save = () => care.batchWater(teacherId, { classId, date, studentIds });
  events[1].classId = "previous";
  events[1].campusId = "other-campus";
  await assert.rejects(save(), ConflictException);
  assert.deepEqual(created, []);
  assert.deepEqual(auditEntries, []);
  events[1].campusId = campusId;
  await save();
  assert.deepEqual(created, studentIds);
  assert.equal(auditEntries.length, 1);
});

test("care is atomic when a student leaves, transfers, is absent or the day changes", async () => {
  const studentIds = ["a", "b"];
  const { care, created, events, absent, locked } = careFixture(studentIds);
  const save = (day = date) =>
    care.batchWater(teacherId, { classId, date: day, studentIds });
  await assert.rejects(save("2000-01-01"), ConflictException);
  events.push({ ...arrival("b"), type: "left_center" });
  await assert.rejects(save(), ConflictException);
  events.pop();
  absent.push("b");
  await assert.rejects(save(), ConflictException);
  absent.pop();
  locked.pop();
  await assert.rejects(save(), ConflictException);
  assert.deepEqual(created, []);
});
