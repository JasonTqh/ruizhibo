"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const {
  requireTrialEnvironment,
  localOnly,
  mockRegistrationTransport,
  trialEndpoints,
} = require("./server.cjs");

// Exercise the session routes and real registration credentials without a
// database, HTTP listener, local .env, persisted trial credentials or WeChat.
const api = createRequire(resolve(__dirname, "../../apps/api/package.json"));
api("reflect-metadata");
const { ForbiddenException } = api("@nestjs/common");
const { ConfigService } = api("@nestjs/config");
const { JwtService } = api("./dist/modules/auth/jwt.service");
const { AuthService } = api("./dist/modules/auth/auth.service");
const key = randomBytes(32).toString("hex");
const secret = randomBytes(32).toString("hex");
const jwt = new JwtService(new ConfigService({ JWT_SECRET: secret }));
const host = "127.0.0.1:56171";

test("拒绝外部数据库、非回环地址与不安全密钥", () => {
  const environment = {
    DATABASE_URL: "postgresql://127.0.0.1:55471/rzb_local_trial",
    PORT: "56171",
    LOCAL_TRIAL_KEY: key,
    JWT_SECRET: secret,
  };
  requireTrialEnvironment(environment);
  for (const wrong of [
    { PORT: "3000" },
    { LOCAL_TRIAL_HOST: "0.0.0.0" },
    { JWT_SECRET: key },
    { LOCAL_TRIAL_KEY: "" },
    { DATABASE_URL: environment.DATABASE_URL + "?schema=public" },
    { DATABASE_URL: "postgresql://127.0.0.1:55471/other" },
    { DATABASE_URL: "postgresql://192.0.2.1:55471/rzb_local_trial" },
  ])
    assert.throws(() => requireTrialEnvironment({ ...environment, ...wrong }));
});

function mount() {
  const rows = {};
  const fixtures = {};
  const paths = {};
  const router = { use: register, post: register, get: register };
  function register(path, fn) {
    paths[path] = fn;
  }
  for (const identity of [
    "fresh",
    "practical",
    "safety",
    "qualified",
    "teacher",
    "supervisor",
    "parent",
    "admin",
  ]) {
    const id = "rzb-trial-" + identity;
    const role = ["parent", "admin"].includes(identity) ? identity : "teacher";
    fixtures[identity] = { id, role };
    rows[id] = {
      id,
      role,
      name: identity,
      phone: "10010010010",
      status: "active",
      employmentStatus: "employed",
      passwordHash: "not exported",
    };
  }
  const db = {
    user: {
      findUnique: async ({ where, select }) =>
        Object.fromEntries(
          Object.keys(select).map((field) => [field, rows[where.id][field]]),
        ),
      findFirst: async () => null,
    },
  };
  const onboarding = {
    createInvitation: async (actor, options) => {
      assert.equal(actor, fixtures.admin.id);
      assert.deepEqual(options, { validDays: 1, maxUses: 1 });
      return { data: { token: randomBytes(16).toString("hex") } };
    },
  };
  trialEndpoints(router, { key, db, jwt, fixtures, onboarding });
  const send = async (
    identity,
    headers = {},
    path = "/api/local-trial/session",
  ) => {
    const request = {
      path,
      body: { identity },
      socket: { remoteAddress: "127.0.0.1" },
      headers: { host, "x-local-trial-key": key, ...headers },
    };
    const response = {
      statusCode: 200,
      status(n) {
        this.statusCode = n;
        return this;
      },
      json(body) {
        this.body = body;
      },
      set() {},
    };
    let allowed = false;
    localOnly(request, response, () => {
      allowed = true;
    });
    if (!allowed) return response;
    allowed = false;
    paths["/api/local-trial"](request, response, () => {
      allowed = true;
    });
    if (allowed) await paths[path](request, response);
    return response;
  };
  return { rows, send };
}

test("身份和状态限制为本机固定入口，转发请求不能签发管理令牌", async () => {
  const { send } = mount();
  const nonlocal = { "x-local-trial-forwarded": "1" };
  for (const headers of [
    { host: "example.test" },
    { origin: "https://example.test" },
    { "x-local-trial-key": "bad" },
    { origin: "http://127.0.0.1:56172" },
    nonlocal,
  ])
    assert.equal((await send("admin", headers)).statusCode, 403);
  assert.equal(
    (await send(null, nonlocal, "/api/local-trial/status")).statusCode,
    403,
  );
  assert.equal(
    (await send(null, nonlocal, "/api/admin/teachers")).statusCode,
    403,
  );
  assert.equal((await send("teacher", nonlocal)).statusCode, 200);
  for (const invalid of ["__proto__", "toString", "any", null, ["teacher"]])
    assert.equal((await send(invalid)).statusCode, 400);
  const users = (await send(null, {}, "/api/local-trial/status")).body.data
    .users;
  assert.equal(Object.keys(users).length, 8);
  for (const [identity, row] of Object.entries(users)) {
    assert.deepEqual(Object.keys(row).sort(), [
      "available",
      "id",
      "name",
      "phone",
      "role",
    ]);
    const session = (await send(identity)).body.data;
    const payload = jwt.verify(session.token);
    assert.equal(payload.sub, row.id);
    assert.equal(payload.role, row.role);
    assert.equal(session.user.id, row.id);
  }
});

test("每次签发前复核数据库中的实际角色与账号状态", async () => {
  const { send, rows } = mount();
  rows["rzb-trial-teacher"].employmentStatus = "resigned";
  rows["rzb-trial-parent"].role = "teacher";
  rows["rzb-trial-supervisor"].status = "disabled";
  for (const invalid of ["teacher", "parent", "supervisor"])
    assert.equal((await send(invalid)).statusCode, 403);
});

test("模拟授权只接受本地身份，重复授权复用本人手机号，不触发外部调用", async () => {
  const { send } = mount();
  const auth = Object.create(AuthService.prototype);
  auth.jwtService = jwt;
  mockRegistrationTransport(auth, jwt, ForbiddenException);
  const a = (await send("register")).body.data;
  const b = (await send("register")).body.data;
  assert.match(a.invitationToken, /^[0-9a-f]{32}$/);
  assert.notEqual(a.invitationToken, b.invitationToken);
  const identify = async (token, code = "local-trial-phone") =>
    jwt.verifyTeacherRegistration(
      (await auth.verifyTeacherRegistrationPhone(token, code)).data
        .registrationToken,
    );
  const [first, second, retry] = await Promise.all([
    identify(a.bindingToken),
    identify(b.bindingToken),
    identify(a.bindingToken),
  ]);
  assert.notEqual(first.openid, second.openid);
  assert.match(first.phone, /^100\d{8}$/);
  assert.deepEqual(first, retry);
  await assert.rejects(identify(a.bindingToken, "other"), ForbiddenException);
  await assert.rejects(
    identify(jwt.signWechatBinding({ openid: first.openid, role: "parent" })),
    ForbiddenException,
  );
  await assert.rejects(auth.fetchWechatPhone(), ForbiddenException);
  await assert.rejects(auth.teacherInvitationQr(), ForbiddenException);
});
