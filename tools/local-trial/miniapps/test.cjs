const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { settings } = require("./build.cjs");

const base = "http://127.0.0.1:56171/api";
const key = "f".repeat(64);
const code = ts.transpileModule(
  readFileSync(join(__dirname, "api.ts"), "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  },
).outputText;

// Exercise the actual trial transport and session storage without wx credentials.
function app(role = "teacher") {
  const api = {};
  const storage = new Map([["teacherToken:wechat", "unrelated"]]);
  const paths = [];
  const calls = [];
  const pending = [];
  const taro = {
    getStorageSync: (name) => storage.get(name),
    setStorageSync: (name, value) => storage.set(name, value),
    removeStorageSync: (name) => storage.delete(name),
    reLaunch: async ({ url }) => paths.push(url),
    async request(options) {
      calls.push(options);
      assert.equal(options.header["X-Local-Trial-Key"], key);
      assert(options.url.startsWith(base + "/"));
      if (options.url.endsWith("/local-trial/session")) {
        const identity = options.data.identity;
        const data =
          identity === "register"
            ? { invitationToken: "d".repeat(32), bindingToken: "mock-binding" }
            : {
                token: "mock-" + identity,
                user: {
                  role: identity === "parent" ? "parent" : "teacher",
                  name: identity,
                },
              };
        return { statusCode: 201, data: { data } };
      }
      assert(pending.length, "unexpected request");
      return pending.shift();
    },
  };
  vm.runInNewContext(code, {
    exports: api,
    require(id) {
      if (id === "@tarojs/taro") return taro;
      if (id === "./config")
        return { ROLE: role, API_BASE_URL: base, LOCAL_TRIAL_KEY: key };
      throw Error(id);
    },
  });
  return { api, storage, calls, paths, pending };
}

test("local package accepts only loopback or private IPs with an explicit trial key", () => {
  const validate = (url) =>
    settings({ LOCAL_TRIAL_BASE_URL: url, LOCAL_TRIAL_KEY: key });
  for (const invalid of [
    "http://example.org:56171/api",
    "http://127.0.0.1:56171/api?out=1",
    "http://8.8.8.8:56171/api",
    "http://172.32.0.1:56171/api",
    "http://127.0.0.1:56171/",
  ])
    assert.throws(() => validate(invalid));
  for (const valid of [
    base,
    "http://192.168.101.2:56174/api",
    "http://172.16.1.1:56174/api",
  ])
    assert.equal(validate(valid).base, valid);
  assert.throws(() =>
    settings({ LOCAL_TRIAL_BASE_URL: base, LOCAL_TRIAL_KEY: "" }),
  );
});

test("role switching invalidates late responses and clears trial state only", async () => {
  const { api, storage, calls, paths, pending } = app();
  await api.selectIdentity("teacher", "在岗教师");
  storage.set("local-trial:teacher:target", { classId: "old" });
  storage.set("local-trial:teacher:checkout:teacher", ["pending"]);
  let finish;
  pending.push(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const stale = api.teacherRequest("/teacher/dashboard");
  await api.switchIdentity();
  await api.selectIdentity("fresh", "刚入职教师");
  finish({ statusCode: 401, data: {} });
  await assert.rejects(stale, /身份已切换/);
  assert(!storage.has("local-trial:teacher:target"));
  assert(storage.has("local-trial:teacher:checkout:teacher"));
  assert.equal(storage.get("teacherToken:wechat"), "unrelated");
  assert.equal(paths.at(-1), "/pages/home/index");
  pending.push({
    statusCode: 200,
    data: { data: { canAccessBusiness: false } },
  });
  assert.equal(
    (await api.teacherRequest("/teacher/onboarding/me")).canAccessBusiness,
    false,
  );
  assert.equal(calls.at(-1).header.Authorization, "Bearer mock-fresh");
});

test("simulated registration uses binding, invitation and server-issued registration proof", async () => {
  const { api, storage, calls, paths, pending } = app();
  await api.selectIdentity("register", "未注册新员工");
  assert.equal(paths.at(-1), "/pages/login/index");
  assert(api.hasTeacherBindingToken());
  const invitation = storage.get(api.invitationKey);
  pending.push(
    { statusCode: 201, data: { data: { registrationToken: "mock-proof" } } },
    { statusCode: 201, data: { data: { token: "mock-registered" } } },
  );
  await api.registerTeacher("local-trial-phone", invitation, "示例教师");
  assert.equal(calls[1].url, base + "/auth/teacher-registration-phone");
  assert.equal(calls[1].data.bindingToken, "mock-binding");
  assert.equal(calls[2].url, base + "/auth/teacher-register");
  assert.equal(calls[2].data.registrationToken, "mock-proof");
  assert.equal(calls[2].data.invitationToken, invitation);
  assert(!api.hasTeacherBindingToken());
  assert(!storage.has(api.invitationKey));
  assert.equal(storage.get("local-trial:teacher:token"), "mock-registered");
});

test("parent trial refuses teacher token and returns to menu on expired session", async () => {
  const { api, paths, calls, pending, storage } = app("parent");
  await assert.rejects(api.selectIdentity("teacher", "在岗教师"), /不匹配/);
  assert(!storage.has("local-trial:parent:token"));
  await api.selectIdentity("parent", "家长");
  pending.push({ statusCode: 401, data: {} });
  await assert.rejects(api.parentRequest("/parent/children"), /登录已失效/);
  assert.equal(calls.at(-1).header.Authorization, "Bearer mock-parent");
  assert.equal(paths.at(-1), "/pages/local-trial/index");
  assert(!storage.has("local-trial:parent:token"));
  assert(
    !calls.some(
      (c) => c.url.includes("dev-login") || c.url.includes("wechat-login"),
    ),
  );
});

test("network rehearsals preserve unrelated calls and only lose the successful handoff response", async () => {
  const { api, calls, pending } = app();
  await api.selectIdentity("teacher", "teacher");
  api.simulateNetwork("academy");
  await assert.rejects(
    api.teacherRequest("/teacher/training/home"),
    /模拟断网/,
  );
  assert.equal(calls.length, 1);
  pending.push({ statusCode: 200, data: { data: "dashboard" } });
  assert.equal(await api.teacherRequest("/teacher/dashboard"), "dashboard");
  api.simulateNetwork("registration");
  await assert.rejects(api.teacherRegistrationConfig(), /模拟断网/);
  api.simulateNetwork("study");
  await assert.rejects(
    api.teacherRequest("/teacher/training/study/heartbeat"),
    /模拟断网/,
  );
  api.simulateNetwork("checkout");
  pending.push({
    statusCode: 403,
    data: { error: { message: "交接权限不足" } },
  });
  const handoff = () =>
    api.teacherRequest("/teacher/pickup/students/fake/left", {
      method: "POST",
    });
  await assert.rejects(handoff(), /权限不足/);
  pending.push({ statusCode: 201, data: { data: "receipt" } });
  await assert.rejects(handoff(), /回执丢失/);
  assert.equal(calls.length, 4);
  pending.push({ statusCode: 200, data: { data: "confirmed" } });
  assert.equal(
    await api.teacherRequest("/teacher/pickup/students/fake/checkout-result"),
    "confirmed",
  );
  api.simulateNetwork("");
  pending.push({ statusCode: 200, data: { data: "ready" } });
  assert.equal(await api.teacherRequest("/teacher/training/home"), "ready");
});
