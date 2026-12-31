/* Exercise the Nest guards, DTOs and real database together on loopback only. */
require("reflect-metadata");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const url = process.env.ENTERPRISE_TEST_DATABASE_URL;
test(
  "teacher workbench, reports, notice coverage and class transfers",
  { skip: !url, timeout: 60000 },
  async (t) => {
    const u = new URL(url);
    assert(["postgresql:", "postgres:"].includes(u.protocol));
    assert.equal(u.hostname, "127.0.0.1");
    assert.equal(u.pathname, "/teacher_review_test");
    assert(!u.search && !u.hash);
    Object.assign(process.env, { DATABASE_URL: url, JWT_SECRET: randomUUID() });
    const { NestFactory } = require("@nestjs/core");
    const { ValidationPipe } = require("@nestjs/common");
    const { AppModule } = require("../dist/modules/app.module");
    const { PrismaService } = require("../dist/modules/prisma/prisma.service");
    const { JwtService } = require("../dist/modules/auth/jwt.service");
    const {
      ApiExceptionFilter,
    } = require("../dist/modules/common/api-exception.filter");
    const app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.listen(0, "127.0.0.1");
    const db = app.get(PrismaService),
      jwt = app.get(JwtService),
      base = await app.getUrl();
    const key = randomUUID();
    const campusId = key + "-campus",
      classId = key + "-class",
      second = key + "-other";
    const people = [
      "teacher",
      "teacher",
      "parent",
      "parent",
      "parent",
      "admin",
      "parent",
    ].map((role, i) => ({
      role,
      id: key + "-user-" + i,
      name: role + i,
      legacyTeacherAccess: role === "teacher",
      status: i === 6 ? "disabled" : "active",
    }));
    const [teacher, other, parent, parent2, alternate, admin, disabled] =
      people;
    const ids = people.map((person) => person.id);
    const students = ["同名", "同名", "未绑定", "已毕业", "停用"].map(
      (name, i) => ({
        name,
        id: key + "-student-" + i,
        classId,
        status: i === 3 ? "graduated" : "active",
      }),
    );
    const [s1, s2, , , s5] = students;
    const fixture = { studentId: { in: students.map((s) => s.id) } };
    const sessionId = key + "-session",
      templateId = key + "-template";
    t.after(async () => {
      try {
        await db.$transaction([
          db.auditLog.deleteMany({ where: { userId: { in: ids } } }),
          db.message.deleteMany({ where: { conversation: fixture } }),
          db.conversation.deleteMany({ where: fixture }),
          db.noticeReceipt.deleteMany({ where: fixture }),
          db.notice.deleteMany({ where: { classId } }),
          db.studentWorkflowFollowUp.deleteMany({
            where: { studentStep: fixture },
          }),
          db.studentWorkflowStep.deleteMany({ where: fixture }),
          db.workflowStep.deleteMany({ where: { sessionId } }),
          db.workflowSession.deleteMany({ where: { id: sessionId } }),
          db.workflowTemplate.deleteMany({ where: { id: templateId } }),
          db.pickupRecord.deleteMany({ where: fixture }),
          db.attendanceEvent.deleteMany({ where: fixture }),
          db.studentGuardian.deleteMany({ where: fixture }),
          db.student.deleteMany({ where: { id: fixture.studentId } }),
          db.class.deleteMany({ where: { campusId } }),
          db.user.deleteMany({ where: { id: { in: ids } } }),
          db.campus.deleteMany({ where: { id: campusId } }),
        ]);
      } finally {
        await app.close();
      }
    });
    const binding = (student, user, canReceiveNotice = true) => ({
      studentId: student.id,
      parentId: user.id,
      canReceiveNotice,
      relation: "家长",
    });
    await db.$transaction([
      db.user.createMany({ data: people }),
      db.campus.create({ data: { id: campusId, name: key } }),
      db.class.createMany({
        data: [classId, second].map((id) => ({
          id,
          campusId,
          teacherId: teacher.id,
          name: id,
        })),
      }),
      db.student.createMany({ data: students }),
      db.studentGuardian.createMany({
        data: [
          binding(s1, parent),
          binding(s1, parent2),
          binding(s2, parent, false),
          binding(s5, disabled),
        ],
      }),
    ]);
    async function req(
      actor,
      path,
      body,
      status = body ? 201 : 200,
      method = body ? "POST" : "GET",
    ) {
      const response = await fetch(base + "/api/" + path, {
        method,
        headers: {
          Authorization:
            "Bearer " + jwt.sign({ sub: actor.id, role: actor.role }),
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      assert.equal(
        response.status,
        status,
        method +
          " " +
          path +
          " " +
          response.status +
          " " +
          (data.message || ""),
      );
      return data.data;
    }
    const audiencePath = "teacher/classes/" + classId + "/notice-audience";
    const reportPath = "teacher/students/" + s2.id + "/daily-report";
    await t.test(
      "08–10, 15 · active student counts, correct report by ID, read-only history and role guards",
      async () => {
        await req(admin, "admin/campuses");
        await req(teacher, "admin/campuses", null, 403);
        await req(parent, "teacher/dashboard", null, 403);
        const dash = await req(teacher, "teacher/dashboard");
        assert.equal(dash.studentCount, 4);
        assert.equal(
          dash.classes.find((c) => c.id === classId)._count.students,
          4,
        );
        assert(dash.classes.every((c) => c.workflow === null));
        const pickup = await req(teacher, "teacher/pickup/today");
        assert.equal(
          pickup.classes.find((c) => c.id === second).students.length,
          0,
        );
        assert.equal(
          pickup.classes.find((c) => c.id === classId).students.length,
          4,
        );
        assert.equal((await req(teacher, reportPath)).student.id, s2.id);
        await req(other, reportPath, null, 404);
        const prior = new Date(Date.now() - 16 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        await req(
          teacher,
          reportPath + "-note",
          { date: prior, comment: "历史", publish: false },
          400,
          "PUT",
        );
      },
    );
    await t.test(
      "13 · teacher-only confirmation validates the draft and updates pickup",
      async () => {
        const {
          chinaBusinessDate,
        } = require("../dist/modules/common/business-date");
        const stepId = key + "-arrival";
        await db.workflowTemplate.create({
          data: { id: templateId, name: key, isActive: false },
        });
        await db.workflowSession.create({
          data: {
            id: sessionId,
            templateId,
            classId,
            teacherId: teacher.id,
            date: chinaBusinessDate(),
            steps: {
              create: {
                id: stepId,
                stepKey: "arrive",
                name: "到校签到",
                timeRange: "16:30-17:00",
                sortOrder: 0,
              },
            },
          },
        });
        const studentPath = `teacher/workflow/${sessionId}/steps/${stepId}/students/${s1.id}`;
        const arrival = studentPath + "/confirm-arrival";
        await req(
          teacher,
          "teacher/pickup/students/" + s1.id + "/picked-up",
          {},
        );
        await req(teacher, studentPath + "/exception", { remark: "在途" });
        const draft = { result: "已当面核实" };
        await req(parent, arrival, draft, 403);
        await req(other, arrival, draft, 403);
        await req(teacher, arrival, { result: null }, 400);
        await req(teacher, arrival, { result: "长".repeat(501) }, 400);
        const saved = await req(teacher, arrival, draft);
        assert.equal(saved.followUp.result, draft.result);
        assert.equal(saved.arrival.studentId, s1.id);
        await req(teacher, arrival, {}, 409);
        const { classes } = await req(teacher, "teacher/pickup/today");
        const rows = classes.find((c) => c.id === classId).students;
        assert.equal(rows.find((s) => s.id === s1.id).status, "in_care");
        assert.equal(rows.find((s) => s.id === s2.id).status, "waiting_pickup");
      },
    );
    await t.test(
      "16 · swapped recipient at unchanged count requires a fresh preview",
      async () => {
        await req(other, audiencePath, null, 403);
        const draft = {
          classId,
          kind: "notice",
          requiresConfirmation: true,
          title: "接送地点调整",
          content: "示例内容",
          dueAt: new Date(Date.now() + 86400000).toISOString(),
        };
        await req(
          teacher,
          "teacher/notices",
          { ...draft, classId: second },
          400,
        );
        const preview = await req(teacher, audiencePath);
        assert.deepEqual(
          [preview.studentCount, preview.coveredCount, preview.receiptCount],
          [4, 1, 2],
        );
        assert.deepEqual(
          preview.excluded.map((x) => x.reason).sort(),
          ["未绑定家长", "未开启通知权限", "家长账号已停用"].sort(),
        );
        await db.studentGuardian.updateMany({
          where: { studentId: s1.id, parentId: parent2.id },
          data: { parentId: alternate.id },
        });
        await req(
          teacher,
          "teacher/notices",
          { ...draft, audienceVersion: preview.version },
          409,
        );
        assert.equal(await db.notice.count({ where: { classId } }), 0);
        const latest = await req(teacher, audiencePath);
        assert.notEqual(latest.version, preview.version);
        assert.equal(latest.receiptCount, preview.receiptCount);
        const notice = await req(teacher, "teacher/notices", {
          ...draft,
          audienceVersion: latest.version,
        });
        assert.equal(notice.requiresConfirmation, true);
        assert.equal(notice.dueAt, draft.dueAt);
        assert.equal(notice.receiptSummary.pendingCount, 2);
        const detail = await req(
          teacher,
          "teacher/notices/" + notice.id + "/receipts",
        );
        assert.equal(detail.notice.requiresConfirmation, true);
        assert.deepEqual(detail.summary, notice.receiptSummary);
        assert.equal(
          (await req(parent, "parent/notices"))[0].notice.requiresConfirmation,
          true,
        );
        const receipts = async () =>
          (await req(teacher, "teacher/notices/" + notice.id + "/receipts"))
            .receipts;
        const pending = await receipts();
        assert.equal(pending.length, 2);
        assert(
          pending.every(
            (r) => r.status === "pending" && r.student.id === s1.id,
          ),
        );
        assert.equal((await req(parent2, "parent/notices")).length, 0);
        const receipt = pending.find((r) => r.parent.id === parent.id);
        const path = "parent/notice-receipts/" + receipt.id;
        await req(parent, path + "/view", {});
        assert.equal(
          (await receipts()).find((r) => r.id === receipt.id).status,
          "viewed",
        );
        const confirmed = await req(parent, path + "/confirm", {});
        const again = await req(parent, path + "/confirm", {});
        assert.ok(confirmed.confirmedAt);
        assert.equal(again.confirmedAt, confirmed.confirmedAt);
        assert.equal(
          await db.auditLog.count({
            where: { action: "parent.notice.confirm", targetId: receipt.id },
          }),
          1,
        );
        const [published] = await req(teacher, "teacher/notices");
        assert.equal(published.requiresConfirmation, true);
        assert.deepEqual(published.receiptSummary, {
          totalCount: 2,
          viewedCount: 1,
          confirmedCount: 1,
          pendingCount: 1,
        });
        assert.deepEqual((await receipts()).map((r) => r.status).sort(), [
          "confirmed",
          "pending",
        ]);
      },
    );
    await t.test(
      "16 · a normal notice can be viewed but never creates a confirmation",
      async () => {
        const { version: audienceVersion } = await req(teacher, audiencePath);
        const draft = {
          classId,
          title: "本周安排",
          content: "本周正常上课",
          audienceVersion,
        };
        for (const invalid of [
          { dueAt: new Date().toISOString() },
          { requiresConfirmation: "false" },
          { requiresConfirmation: null },
          { kind: "task", requiresConfirmation: false },
        ]) {
          await req(teacher, "teacher/notices", { ...draft, ...invalid }, 400);
        }
        const notice = await req(teacher, "teacher/notices", draft);
        assert.equal(notice.kind, "notice");
        assert.equal(notice.requiresConfirmation, false);
        assert.equal(notice.dueAt, null);
        assert.deepEqual(notice.receiptSummary, {
          totalCount: 2,
          viewedCount: 0,
          confirmedCount: 0,
          pendingCount: 0,
        });
        const receipt = (await req(parent, "parent/notices")).find(
          (r) => r.notice.id === notice.id,
        );
        assert.equal(receipt.notice.requiresConfirmation, false);
        assert.equal(receipt.status, "pending");
        const path = "parent/notice-receipts/" + receipt.id;
        await req(alternate, path + "/confirm", {}, 404);
        await req(parent, path + "/confirm", {}, 409);
        const where = { id: receipt.id };
        assert.equal(
          (await db.noticeReceipt.findUniqueOrThrow({ where })).viewedAt,
          null,
        );
        const viewed = await req(parent, path + "/view", {});
        assert.ok(viewed.viewedAt);
        assert.equal(
          (await req(parent, path + "/view", {})).viewedAt,
          viewed.viewedAt,
        );
        await req(parent, path + "/confirm", {}, 409);
        const detail = await req(
          teacher,
          "teacher/notices/" + notice.id + "/receipts",
        );
        assert.equal(detail.notice.requiresConfirmation, false);
        assert.deepEqual(detail.summary, {
          ...notice.receiptSummary,
          viewedCount: 1,
        });
        const row = detail.receipts.find((r) => r.id === receipt.id);
        assert.equal(row.status, "viewed");
        assert.equal(row.confirmedAt, null);
        assert.equal(
          await db.auditLog.count({
            where: { action: "parent.notice.confirm", targetId: receipt.id },
          }),
          0,
        );
        const explicit = await req(teacher, "teacher/notices", {
          ...draft,
          kind: "notice",
          requiresConfirmation: false,
        });
        assert.equal(explicit.requiresConfirmation, false);
        const legacy = await req(teacher, "teacher/notices", {
          ...draft,
          kind: "task",
        });
        assert.equal(legacy.kind, "notice");
        assert.equal(legacy.requiresConfirmation, true);
        assert.equal(legacy.receiptSummary.pendingCount, 2);
      },
    );
    await t.test(
      "17 · teacher and parent lose old conversation on transfer, but retain it across own classes",
      async () => {
        const list = (actor) => req(actor, actor.role + "/conversations");
        const find = async (actor) =>
          (await list(actor)).find(
            (c) => c.studentId === s1.id && c.parentId === parent.id,
          );
        const { id } = await find(teacher);
        const messages = (actor, body, status) =>
          req(
            actor,
            actor.role + "/conversations/" + id + "/messages",
            body,
            status,
          );
        await messages(teacher, { content: "原会话" });
        assert.equal((await messages(parent)).length, 1);
        assert.equal((await find(parent)).unreadCount, 0);
        await db.student.update({
          where: { id: s1.id },
          data: { classId: second },
        });
        assert.equal((await find(teacher)).id, id);
        await messages(parent, { content: "仍在同一教师名下" });
        assert.equal((await find(teacher)).unreadCount, 1);
        await db.class.update({
          where: { id: second },
          data: { teacherId: other.id },
        });
        for (const actor of [teacher, parent]) {
          assert(!(await list(actor)).some((c) => c.id === id));
          await messages(actor, undefined, 404);
          await messages(actor, { content: "不允许发送" }, 404);
        }
        await messages(other, undefined, 404);
        const fresh = await find(other);
        assert.notEqual(fresh.id, id);
        assert.equal(fresh.messages.length, 0);
        assert.equal(
          await db.message.count({ where: { conversationId: id } }),
          2,
        );
        assert.equal(
          await db.message.count({
            where: { conversationId: id, readAt: null },
          }),
          1,
        );
        await db.studentGuardian.updateMany({
          where: { studentId: s1.id, parentId: parent.id },
          data: { status: "inactive" },
        });
        await req(
          other,
          "teacher/conversations/" + fresh.id + "/messages",
          null,
          404,
        );
        await req(
          parent,
          "parent/conversations/" + fresh.id + "/messages",
          { content: "已解绑" },
          404,
        );
      },
    );
  },
);
