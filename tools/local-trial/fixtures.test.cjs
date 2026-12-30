// Requires an API build. Tests use a read-only fake database with no live credentials.
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");
const prepare = require("./fixtures.cjs");
const local = "postgresql://127.0.0.1:55471/rzb_local_trial";
const database = {
  name: "rzb_local_trial",
  schema: "public",
  ip: "127.0.0.1",
  port: 55471,
};
const users = [
  "fresh",
  "practical",
  "safety",
  "qualified",
  "teacher",
  "supervisor",
  "parent",
  "admin",
];
beforeEach((t) => {
  for (const [name, value] of Object.entries({
    DATABASE_URL: local,
    CENTRAL_TRAINING_ENABLED: "true",
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
});

function fakeDatabase(connection = database) {
  return {
    $transaction: (fn) =>
      fn({
        $queryRaw: async () => [connection],
        $executeRaw: async (sql) =>
          assert.match(sql.join(""), /pg_advisory_xact_lock/),
        auditLog: { findUnique: async ({ where: { id } }) => ({ id }) },
        user: {
          findMany: async ({ select, where }) => {
            assert.deepEqual(select, {
              id: true,
              name: true,
              phone: true,
              role: true,
            });
            assert.deepEqual(
              where.id.in,
              users.map((s) => "rzb-trial-" + s),
            );
            return users.map((slug) => ({
              id: "rzb-trial-" + slug,
              name: slug,
              role: ["admin", "parent"].includes(slug) ? slug : "teacher",
              phone: null,
            }));
          },
        },
      }),
  };
}

test("验收地址错误时在建立事务之前拦截，实际连接不符也不写入", async () => {
  for (const url of [
    "",
    local.replace("127.0.0.1", "db.example.org"),
    local.replace("55471", "5432"),
    local.replace("rzb_local_trial", "postgres"),
    local + "?schema=other",
    local + "?host=outside",
  ]) {
    process.env.DATABASE_URL = url;
    await assert.rejects(prepare({}), /仅允许在指定的本地验收数据库/);
  }
  process.env.DATABASE_URL = local;
  for (const bad of [
    { ip: "127.0.0.2" },
    { port: 5432 },
    { schema: "other" },
    { name: "other" },
  ]) {
    await assert.rejects(
      prepare(fakeDatabase({ ...database, ...bad })),
      /连接与本地配置不一致/,
    );
  }
});

test("重复启动不重置进度或业务数据，只返回八个测试身份的公开字段", async () => {
  const result = await prepare(fakeDatabase());
  assert.deepEqual(Object.keys(result), users);
  assert.deepEqual(await prepare(fakeDatabase()), result);
});
