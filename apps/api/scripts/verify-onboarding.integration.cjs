require("reflect-metadata");
const assert = require("node:assert/strict"),
  { test } = require("node:test");
const url = process.env.ONBOARDING_TEST_DATABASE_URL;
test(
  "isolated PostgreSQL registration, training and placement",
  { skip: !url, timeout: 120000 },
  async (t) => {
    const u = new URL(url);
    assert.equal(u.hostname, "127.0.0.1");
    assert.equal(u.port, "55439");
    assert.equal(u.pathname, "/onboarding_test");
    Object.assign(process.env, {
      DATABASE_URL: url,
      JWT_SECRET: "isolated-local-test-secret",
      CENTRAL_TRAINING_ENABLED: "true",
      TEACHER_SELF_REGISTRATION_ENABLED: "true",
    });
    const { NestFactory } = require("@nestjs/core"),
      { ValidationPipe } = require("@nestjs/common");
    const { AppModule } = require("../dist/modules/app.module");
    const { PrismaService } = require("../dist/modules/prisma/prisma.service");
    const { AuthService } = require("../dist/modules/auth/auth.service"),
      { JwtService } = require("../dist/modules/auth/jwt.service");
    const {
      TrainingAssignmentService,
    } = require("../dist/modules/training/training-assignment.service");
    const {
      TrainingLifecycleService,
    } = require("../dist/modules/training/training-lifecycle.service");
    const {
      TrainingPracticalService,
    } = require("../dist/modules/training/training-practical.service");
    const {
      TrainingSafetyService,
      SAFETY_DECLARATION,
    } = require("../dist/modules/training/training-safety.service");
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
    t.after(() => app.close());
    const base = await app.getUrl(),
      db = app.get(PrismaService),
      jwt = app.get(JwtService),
      auth = app.get(AuthService);
    // Only external WeChat transport is mocked. Time/quiz fixtures accelerate the existing learning engine below.
    auth.fetchWechatPhone = async (code) => code;
    await db.trainingCourse.updateMany({ data: { status: "enabled" } }); // Explicit test fixture publication only.
    const run = String(Date.now()).slice(-6);
    let seq = 0;
    const phone = () => "139" + run + String(++seq).padStart(2, "0");
    const admin = await db.user.create({
      data: { role: "admin", name: "Integration admin" },
    });
    const token = jwt.sign({ sub: admin.id, role: "admin" });
    for (const permission of [
      "training_manage",
      "practical_confirm",
      "safety_confirm",
    ])
      await db.trainingPermissionGrant.create({
        data: { userId: admin.id, permission, scopeKey: "GLOBAL" },
      });
    async function req(path, bearer, data, expected = 200) {
      const response = await fetch(base + "/api" + path, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      const body = await response.json();
      assert.equal(response.status, expected, JSON.stringify(body));
      return body.data;
    }
    const invite = async (maxUses) =>
      req("/admin/onboarding/invitations", token, { maxUses }, 201);
    await t.test("manual teacher creation initializes central training without a campus or mentor", async () => {
    const result = await req("/admin/teachers", token, { name: "Manual central teacher", phone: phone(), status: "active", assignTraining: true }, 201);
    const assignment = await db.trainingAssignment.findFirst({ where: { teacherId: result.id }, include: { courses: true } });
    assert.equal(assignment.scope, "central"); assert.equal(assignment.campusId, null); assert.equal(assignment.courses.length, 7);
  });
  const invitation = await invite(50),
      mobile = phone(),
      openid = "wx-" + run;
    const parent = await db.user.create({
      data: {
        role: "parent",
        name: "Parent",
        phone: mobile,
        wechatOpenid: openid,
      },
    });
    const proof = (
      await req(
        "/auth/teacher-registration-phone",
        null,
        {
          bindingToken: jwt.signWechatBinding({ role: "teacher", openid }),
          phoneCode: mobile,
        },
        201,
      )
    ).registrationToken;
    const payload = {
      name: "New teacher",
      invitationToken: invitation.token,
      registrationToken: proof,
    };
    let user;
    await t.test(
      "concurrent retries consume one invitation and reuse the teacher identity",
      async () => {
        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            req("/auth/teacher-register", null, payload, 201),
          ),
        );
        user = results[0];
        assert.equal(new Set(results.map((r) => r.user.id)).size, 1);
        assert.notEqual(user.user.id, parent.id);
        assert.equal(
          (
            await db.teacherInvitation.findUnique({
              where: { id: invitation.id },
            })
          ).usedCount,
          1,
        );
        assert.equal(
          await db.trainingAssignment.count({
            where: { teacherId: user.user.id },
          }),
          1,
        );
        const a = await db.trainingAssignment.findFirst({
          where: { teacherId: user.user.id },
          include: { courses: true },
        });
        assert.equal(a.scope, "central");
        assert.equal(a.campusId, null);
        assert.equal(a.courses.length, 7);
      },
    );
    await t.test(
      "business and admin APIs deny prehire; personal learning is accessible",
      async () => {
        for (const path of [
          "/teacher/dashboard",
          "/teacher/classes",
          "/teacher/workflow/today",
          "/teacher/conversations",
          "/teacher/pickup/today",
          "/admin/onboarding/teachers",
        ])
          await req(path, user.token, undefined, 403);
        await req("/files", user.token, { scene: "test" }, 403);
        assert.equal(
          (await req("/teacher/training/home", user.token)).enabled,
          true,
        );
        assert.equal(
          (await req("/teacher/onboarding/me", user.token)).canAccessBusiness,
          false,
        );
        await req(
          "/admin/onboarding/invitations",
          jwt.sign({ sub: parent.id, role: "parent" }),
          undefined,
          403,
        );
      },
    );
    await t.test(
      "disabled registration, wrong token type and parent binding are rejected",
      async () => {
        process.env.TEACHER_SELF_REGISTRATION_ENABLED = "false";
        await req("/auth/teacher-register", null, payload, 403);
        process.env.TEACHER_SELF_REGISTRATION_ENABLED = "true";
        await req(
          "/auth/teacher-register",
          null,
          { ...payload, registrationToken: user.token },
          401,
        );
        await req(
          "/auth/teacher-registration-phone",
          null,
          {
            bindingToken: jwt.signWechatBinding({ role: "parent", openid }),
            phoneCode: mobile,
          },
          403,
        );
      },
    );
    await t.test(
      "concurrent candidates cannot oversubscribe one invitation slot",
      async () => {
        const limited = await invite(1);
        const bodies = [1, 2, 3].map((i) => ({
          name: "Parallel teacher",
          invitationToken: limited.token,
          registrationToken: jwt.signTeacherRegistration({
            openid: `wx-limit-${run}-${i}`,
            phone: phone(),
          }),
        }));
        const results = await Promise.all(
          bodies.map((body) =>
            fetch(base + "/api/auth/teacher-register", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
          ),
        );
        assert.equal(results.filter((r) => r.status === 201).length, 1);
        assert.equal(results.filter((r) => r.status === 400).length, 2);
        assert.equal(
          (await db.teacherInvitation.findUnique({ where: { id: limited.id } }))
            .usedCount,
          1,
        );
      },
    );
    await t.test(
      "training initialization failure rolls back the entire registration",
      async () => {
        const invitation = await invite(10),
          mobile = phone(),
          service = app.get(TrainingAssignmentService),
          original = service.createCentralOnboardingInTransaction;
        service.createCentralOnboardingInTransaction = async () => {
          throw new Error("injected initialization failure");
        };
        try {
          await req(
            "/auth/teacher-register",
            null,
            {
              name: "Rollback teacher",
              invitationToken: invitation.token,
              registrationToken: jwt.signTeacherRegistration({
                openid: "wx-rollback-" + run,
                phone: mobile,
              }),
            },
            500,
          );
        } finally {
          service.createCentralOnboardingInTransaction = original;
        }
        assert.equal(
          await db.user.count({ where: { role: "teacher", phone: mobile } }),
          0,
        );
        assert.equal(
          (
            await db.teacherInvitation.findUnique({
              where: { id: invitation.id },
            })
          ).usedCount,
          0,
        );
        assert.equal(
          await db.teacherInvitationUse.count({
            where: { invitationId: invitation.id },
          }),
          0,
        );
      },
    );
    await t.test("expired and revoked invitations cannot create teachers", async () => {
    for (const revoked of [true, false]) {
      const invitation = await invite(10), mobile = phone();
      if (revoked) await req(`/admin/onboarding/invitations/${invitation.id}/revoke`, token, {}, 201);
      else await db.teacherInvitation.update({ where: { id: invitation.id }, data: { expiresAt: new Date(0) } });
      await req("/auth/teacher-register", null, { name: "Invalid invite", invitationToken: invitation.token, registrationToken: jwt.signTeacherRegistration({ openid: "wx-invalid-" + mobile, phone: mobile }) }, 400);
      assert.equal(await db.user.count({ where: { role: "teacher", phone: mobile } }), 0);
    }
  });
  await t.test("historical teachers reuse identity without consuming invitations or recreating training", async () => {
    const mobile = phone(), openid = "wx-existing-" + run;
    const existing = await db.user.create({ data: { role: "teacher", name: "Historical teacher", phone: mobile, legacyTeacherAccess: true } });
    const result = await req("/auth/teacher-register", null, { name: "Ignored replacement", invitationToken: "0".repeat(32), registrationToken: jwt.signTeacherRegistration({ openid, phone: mobile }) }, 201);
    assert.equal(result.user.id, existing.id);
    assert.equal(await db.teacherInvitationUse.count({ where: { teacherId: existing.id } }), 0);
    assert.equal(await db.trainingAssignment.count({ where: { teacherId: existing.id } }), 0);
    assert.equal((await db.user.findUnique({ where: { id: existing.id } })).name, "Historical teacher");
    await req("/teacher/dashboard", result.token);
    assert.equal(JSON.stringify(await db.auditLog.findMany({ where: { action: { startsWith: "teacher." } } })).includes(invitation.token), false);
  });
  const campus = await db.campus.create({
        data: { name: "Placement campus" },
      }),
      klass = await db.class.create({
        data: { campusId: campus.id, name: "Placement class" },
      });
    const placement = {
      campusId: campus.id,
      position: "teacher",
      classIds: [klass.id],
      reason: "Integration placement",
    };
    await t.test("placement is denied before qualification", async () => {
      await req(
        `/admin/onboarding/teachers/${user.user.id}/placement`,
        token,
        placement,
        409,
      );
    });
    await t.test(
      "seven course engine, practical and safety confirmation qualify a teacher without a campus",
      async () => {
        const a = await db.trainingAssignment.findFirst({
          where: { teacherId: user.user.id },
          include: {
            courses: {
              orderBy: { sortOrder: "asc" },
              include: { snapshot: true, attempts: true },
            },
          },
        });
        for (const course of a.courses) {
          const attempt = course.attempts[0],
            content = course.snapshot.payload;
          await db.trainingCourseAttempt.update({
            where: { id: attempt.id },
            data: { accumulatedSeconds: content.course.minimumMinutes * 60 },
          });
          for (const chapter of content.chapters)
            await db.trainingChapterProgress.create({
              data: {
                courseAttemptId: attempt.id,
                chapterKey: chapter.key,
                completedAt: new Date(),
              },
            });
          if (content.quiz)
            await db.trainingQuizAttempt.create({
              data: {
                courseAttemptId: attempt.id,
                attemptNumber: 1,
                answers: {},
                score: 100,
                passed: true,
              },
            });
          await db.$transaction((tx) =>
            app
              .get(TrainingLifecycleService)
              .recomputeAttemptInTransaction(tx, attempt.id),
          );
          if (content.course.requiresPractical)
            await app
              .get(TrainingPracticalService)
              .submit(admin.id, course.id, {
                snapshotId: course.snapshotId,
                conclusion: "passed",
                checklist: content.practicalItems.map((i) => ({
                  itemId: i.id,
                  passed: true,
                })),
                comment: "Practical pass",
              });
        }
        await app
          .get(TrainingSafetyService)
          .confirm(admin.id, a.id, {
            declarationAccepted: true,
            declaration: SAFETY_DECLARATION,
          });
        assert.equal(
          (
            await db.teacherOnboarding.findUnique({
              where: { teacherId: user.user.id },
            })
          ).stage,
          "qualified",
        );
        await req("/teacher/dashboard", user.token, undefined, 403);
        assert.equal(
          (await req("/teacher/training/home", user.token)).enabled,
          true,
        );
      },
    );
    await t.test("central safety revocation and relearning preserve scope and require requalification", async () => {
    const assignment = await db.trainingAssignment.findFirst({ where: { teacherId: user.user.id }, include: { courses: { include: { snapshot: true } } } });
    const safety = app.get(TrainingSafetyService);
    await safety.revoke(admin.id, assignment.id, "Safety revocation test");
    assert.equal((await db.teacherOnboarding.findUnique({ where: { teacherId: user.user.id } })).stage, "suspended");
    await safety.confirm(admin.id, assignment.id, { declarationAccepted: true, declaration: SAFETY_DECLARATION });
    const course = assignment.courses.find(c => c.snapshot.isSafety);
    await app.get(TrainingAssignmentService).relearnCourse(admin.id, course.id, "Relearn safety test");
    assert.equal((await db.trainingSafetyCredential.findUnique({ where: { teacherId: user.user.id } })).scope, "central");
    const attempt = await db.trainingCourseAttempt.findFirst({ where: { assignmentCourseId: course.id }, orderBy: { attemptNumber: "desc" } }), content = course.snapshot.payload;
    await db.trainingCourseAttempt.update({ where: { id: attempt.id }, data: { accumulatedSeconds: content.course.minimumMinutes * 60 } });
    for (const chapter of content.chapters) await db.trainingChapterProgress.create({ data: { courseAttemptId: attempt.id, chapterKey: chapter.key, completedAt: new Date() } });
    if (content.quiz) await db.trainingQuizAttempt.create({ data: { courseAttemptId: attempt.id, attemptNumber: 1, answers: {}, score: 100, passed: true } });
    await db.$transaction(tx => app.get(TrainingLifecycleService).recomputeAttemptInTransaction(tx, attempt.id));
    if (content.course.requiresPractical) await app.get(TrainingPracticalService).submit(admin.id, course.id, { snapshotId: course.snapshotId, conclusion: "passed", checklist: content.practicalItems.map(i => ({ itemId: i.id, passed: true })), comment: "Practical recheck" });
    await safety.confirm(admin.id, assignment.id, { declarationAccepted: true, declaration: SAFETY_DECLARATION });
    assert.equal((await db.teacherOnboarding.findUnique({ where: { teacherId: user.user.id } })).stage, "qualified");
    await req("/teacher/dashboard", user.token, undefined, 403);
  });
  await t.test(
      "parallel placement is idempotent and validates campus and class ownership",
      async () => {
        const results = await Promise.all(
          [1, 2].map(() =>
            req(
              `/admin/onboarding/teachers/${user.user.id}/placement`,
              token,
              placement,
              201,
            ),
          ),
        );
        assert.equal(results[0].id, results[1].id);
        assert.equal(
          await db.teacherPlacement.count({
            where: { teacherId: user.user.id, endedAt: null },
          }),
          1,
        );
        assert.equal(
          (await db.class.findUnique({ where: { id: klass.id } })).teacherId,
          user.user.id,
        );
        await req("/teacher/dashboard", user.token);
        const other = await db.class.create({
          data: { name: "Other campus", campusId: "seed-campus-main" },
        });
        await req(
          `/admin/onboarding/teachers/${user.user.id}/placement`,
          token,
          { ...placement, classIds: [other.id] },
          409,
        );
      },
    );
    await t.test("transfer updates actual authorization and guards against old-route assignment bypass", async () => {
    const next = await db.campus.create({ data: { name: "Transfer campus" } });
    const target = await db.class.create({ data: { name: "Transfer class", campusId: next.id } });
    await req(`/admin/onboarding/teachers/${user.user.id}/placement`, token, { campusId: next.id, position: "teacher", classIds: [target.id], reason: "Transfer test" }, 201);
    assert.equal((await db.class.findUnique({ where: { id: klass.id } })).teacherId, null);
    assert.equal((await db.class.findUnique({ where: { id: target.id } })).teacherId, user.user.id);
    assert.equal(await db.teacherPlacement.count({ where: { teacherId: user.user.id, endedAt: { not: null } } }), 1);
    await req(`/teacher/classes/${klass.id}/students`, user.token, undefined, 403);
    await db.class.update({ where: { id: klass.id }, data: { teacherId: user.user.id } });
    await req("/teacher/dashboard", user.token, undefined, 403);
    await db.class.update({ where: { id: klass.id }, data: { teacherId: null } });
    await req("/teacher/dashboard", user.token);
  });
  await t.test(
      "safety expiry, suspension and withdrawal revoke old token access",
      async () => {
        await db.trainingSafetyCredential.update({
          where: { teacherId: user.user.id },
          data: { validUntil: new Date(0) },
        });
        await req("/teacher/dashboard", user.token, undefined, 403);
        await req(
          `/admin/onboarding/teachers/${user.user.id}/placement`,
          token,
          placement,
          409,
        );
        await req(
          `/admin/onboarding/teachers/${user.user.id}/suspend`,
          token,
          { reason: "Suspension test" },
          201,
        );
        assert.equal(
          (await db.class.findUnique({ where: { id: klass.id } })).teacherId,
          null,
        );
        await req(
          `/admin/onboarding/teachers/${user.user.id}/withdraw`,
          token,
          { reason: "Withdrawal test" },
          201,
        );
        await req("/teacher/dashboard", user.token, undefined, 403);
      },
    );
  },
);
