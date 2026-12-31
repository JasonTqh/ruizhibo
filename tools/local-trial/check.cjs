"use strict";
// Run after starting the local trial. Only session issuance uses POST.
// GET workflow/today and conversations can create rows, so don't probe them.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const identities = [
  "fresh",
  "practical",
  "safety",
  "qualified",
  "teacher",
  "supervisor",
  "parent",
  "admin",
];
const foreign = { Origin: "https://example.invalid" };
const forwarded = { "X-Local-Trial-Forwarded": "1" };
let step = "确认已启动本地验收",
  checks = 0;

async function check() {
  // settings creates missing keys during launch. A check must never do so.
  for (const file of [
    "pg.pass",
    "jwt.key",
    "session.key",
    "media.key",
    "control.key",
  ]) {
    assert(
      fs.existsSync(path.resolve(__dirname, "../../.local-trial", file)),
      "请先启动本地验收",
    );
  }
  const { url, apiUrl, apiEnv } = require("./settings.cjs");
  const desk = url("home");
  assert.equal(desk, "http://127.0.0.1:56170");
  assert.equal(apiUrl, "http://127.0.0.1:56171/api");
  const credentials = { "X-Local-Trial-Key": apiEnv.LOCAL_TRIAL_KEY };

  async function get(
    base,
    route,
    { headers = {}, token, expected = 200, identity, html = false } = {},
  ) {
    const method = identity ? "POST" : "GET";
    if (identity)
      assert(
        base === apiUrl &&
          route === "/local-trial/session" &&
          identities.includes(identity),
      );
    const res = await fetch(base + route, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        ...headers,
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(identity ? { "Content-Type": "application/json" } : {}),
      },
      ...(identity ? { body: JSON.stringify({ identity }) } : {}),
    });
    assert.equal(
      res.status,
      expected,
      method + " " + route + " 应返回 " + expected + "，实际 " + res.status,
    );
    checks++;
    if (expected !== 200) {
      await res.body?.cancel();
      return;
    }
    if (html) {
      assert.match(await res.text(), /<html[\s>]/i);
      return;
    }
    const json = await res.json();
    return base === apiUrl ? json.data : json;
  }
  const read = (route, options) => get(apiUrl, route, options);
  step = "检查控制页与本地 API";
  const health = await read("/health");
  assert(
    health?.status === "ok" &&
      health.database === "ok" &&
      health.version === "local-trial" &&
      health.fileStorage === "local",
    "请确认运行本机验收版",
  );
  const state = await get(desk, "/state");
  assert.equal(state.ready, 8, "本地验收身份尚未全部就绪");
  assert.equal(typeof state.tools, "boolean");
  assert.equal(typeof state.lan, "string");
  for (const route of ["/", "/admin/"]) await get(desk, route, { html: true });
  console.log("✓ 本地控制页 56170、API 56171、数据库及文件存储已就绪");
  console.log(
    state.lan ? "  手机调试已手动开启，本次仅检查回环接口" : "  仅本机模式",
    state.tools ? "· 已检测到微信开发者工具" : "· 未检测到微信开发者工具",
  );

  step = "检查访问范围";
  await get(desk, "/state", { headers: foreign, expected: 403 });
  await read("/health", { headers: foreign, expected: 403 });
  await read("/local-trial/status", { expected: 403 });
  await read("/local-trial/status", {
    headers: { ...credentials, ...forwarded },
    expected: 403,
  });
  await read("/me", { expected: 401 });
  const { users } = await read("/local-trial/status", { headers: credentials });
  assert.equal(Object.keys(users).length, 8);
  console.log("✓ 非本机来源、未授权请求与转发的身份查询均被拒绝");

  const expectedPractical = [],
    expectedSafety = [];
  for (const identity of identities) {
    step = "检查身份 " + identity;
    const role = ["parent", "admin"].includes(identity) ? identity : "teacher";
    const { token, user } = await read("/local-trial/session", {
      identity,
      headers: { ...credentials, Origin: desk },
    });
    assert(
      token &&
        user?.id === "rzb-trial-" + identity &&
        users[identity]?.id === user.id &&
        user.role === role,
      "登录角色不匹配",
    );
    const asUser = (route, expected = 200, headers = {}) =>
      read(route, { token, expected, headers });
    const me = await asUser("/me");
    assert(me.id === user.id && me.role === role, "当前账号与选择的身份不一致");
    if (role === "admin") {
      assert(Array.isArray(await asUser("/admin/campuses")));
      assert(Array.isArray(await asUser("/admin/onboarding/teachers")));
      const practical = await asUser("/admin/training/practical/pending");
      const safety = await asUser("/admin/training/safety/pending");
      for (const id of expectedPractical) {
        assert(
          practical.some((item) => item.id === id),
          "总部待实操课程未进入管理员的实操考核列表",
        );
      }
      for (const id of expectedSafety) {
        assert(
          safety.some((item) => item.id === id),
          "总部待安全确认任务未进入管理员的安全认证列表",
        );
      }
      await asUser("/admin/campuses", 403, forwarded);
      await asUser("/teacher/dashboard", 403);
      console.log("✓ 管理员可查看校区与入职名单，转发访问管理接口受限");
      continue;
    }
    await asUser("/admin/campuses", 403);
    if (role === "parent") {
      await asUser("/teacher/dashboard", 403);
      const children = await asUser("/parent/children");
      assert(
        children.some((s) => s.id === "rzb-trial-student-0"),
        "测试学生的家长绑定已改变",
      );
      assert(
        Array.isArray(
          await asUser("/parent/children/rzb-trial-student-0/homework"),
        ),
      );
      const report = await asUser(
        "/parent/students/rzb-trial-student-0/daily-report",
      );
      assert.equal(report.student.id, "rzb-trial-student-0");
      await asUser("/parent/students/rzb-trial-student-20/daily-report", 404);
      console.log(
        "✓ 家长可读取本人孩子的作业和日报，不能访问其他家庭与教师数据",
      );
      continue;
    }

    await asUser("/parent/children", 403);
    const duty = await asUser("/teacher/onboarding/me");
    assert.equal(typeof duty.canAccessBusiness, "boolean");
    const academy = await asUser("/teacher/training/home");
    const current =
      duty.assignments.find((a) => a.type === "onboarding" && a.active) ??
      duty.assignments.find(
        (a) => a.id === duty.onboarding?.qualifiedAssignmentId,
      ) ??
      duty.assignments.find((a) => a.type === "onboarding");
    assert.equal(current?.courses.length, 7, "缺少总部七门岗前课程");
    if (current.active) {
      for (const course of current.courses) {
        if (course.status === "awaiting_practical")
          expectedPractical.push(course.id);
        if (course.status === "awaiting_safety")
          expectedSafety.push(current.id);
      }
    }
    const completed = current.courses.filter(
      (c) => c.status === "completed",
    ).length;
    if (academy.assignment?.id === current.id)
      assert.equal(
        academy.assignment.completedCourses,
        completed,
        "学院进度与入职首页不一致",
      );
    const allowed = duty.canAccessBusiness;
    assert(
      !allowed || (duty.onboarding.stage === "on_duty" && completed === 7),
      "培训或任职未生效时不能开放业务",
    );
    const dashboard = await asUser("/teacher/dashboard", allowed ? 200 : 403);
    if (identity === "teacher" || identity === "supervisor") {
      assert(allowed, "示例在岗身份已暂停或资格已变化");
      const scope = await asUser("/teacher/supervision/context");
      const lead = identity === "supervisor";
      assert.equal(scope.isSupervisor, lead, "主管权限已变化");
      await asUser("/teacher/supervision/lesson-plans", lead ? 200 : 403);
      if (lead) {
        assert(
          scope.campuses.some((c) => c.id === "rzb-trial-campus-1") &&
            !scope.campuses.some((c) => c.id === "rzb-trial-campus-2"),
          "主管授权校区已变化",
        );
      } else {
        assert(
          dashboard.classes.some((c) => c.id === "rzb-trial-class-1"),
          "测试教师带班关系已变化",
        );
        await asUser("/teacher/classes/rzb-trial-class-4/students", 403);
        const pickup = await asUser("/teacher/pickup/today");
        assert.equal(pickup.teacherId, user.id);
        const reports = await asUser(
          "/teacher/daily-reports?classId=rzb-trial-class-1",
        );
        assert(Array.isArray(reports.items));
        assert(Array.isArray(await asUser("/teacher/homework")));
      }
    }
    console.log(
      "✓ " +
        user.name +
        " · " +
        completed +
        "/7 · " +
        (allowed ? "在岗权限已生效" : "只开放个人入职和培训"),
    );
  }
  console.log(
    "通过 " + checks + " 项本机 HTTP 检查。未创建账号、邀请或业务记录。",
  );
}
check().catch((error) => {
  const hint =
    error.code === "ERR_ASSERTION"
      ? error.message
      : "请先启动本地验收，并确认服务可访问";
  console.error("✗ " + step + " 失败。" + hint);
  process.exitCode = 1;
});
