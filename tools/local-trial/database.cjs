const fs = require("node:fs");
const path = require("node:path");
const {
  LOCAL,
  API,
  PORTS,
  apiEnv,
  cleanEnv,
  run,
  assertLocalDB,
} = require("./settings.cjs");
const root = path.join(LOCAL, "pgdata");
const paths = [
  path.join(LOCAL, "postgres", "bin"),
  "/opt/homebrew/opt/postgresql@18/bin",
  "/usr/local/opt/postgresql@18/bin",
  "/Applications/Postgres.app/Contents/Versions/18/bin",
];
const binaryDir = paths.find((dir) =>
  ["initdb", "pg_ctl", "postgres"].every((file) =>
    fs.existsSync(path.join(dir, file)),
  ),
);
const pg = (file) => path.join(binaryDir, file);
function checkRuntime() {
  if (
    !binaryDir ||
    !/^postgres \(PostgreSQL\) 18\./.test(run(pg("postgres"), ["--version"]))
  )
    throw Error("需要 PostgreSQL 18 运行文件，详见 docs/local-trial.md");
  if (fs.lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error("验收数据目录不能指向其他目录");
}
function status() {
  if (!fs.existsSync(path.join(root, "PG_VERSION"))) return false;
  checkRuntime();
  try {
    run(pg("pg_ctl"), ["-D", root, "status"]);
    return true;
  } catch {
    return false;
  }
}
function stop() {
  if (status()) run(pg("pg_ctl"), ["-D", root, "-m", "fast", "-w", "stop"]);
}
async function prepare() {
  assertLocalDB();
  checkRuntime();
  if (!fs.existsSync(path.join(root, "PG_VERSION"))) {
    run(pg("initdb"), [
      "-D",
      root,
      "-U",
      "rzbqa",
      "--auth=scram-sha-256",
      "--pwfile=" + path.join(LOCAL, "pg.pass"),
      "--locale=C",
      "--encoding=UTF8",
    ]);
  }
  if (!status()) {
    // macOS socket paths have a small length limit. This cluster only needs TCP loopback.
    run(pg("pg_ctl"), [
      "-D",
      root,
      "-l",
      path.join(LOCAL, "postgres.log"),
      "-o",
      "-h 127.0.0.1 -p " + PORTS.db + " -c unix_socket_directories='' ",
      "-w",
      "start",
    ]);
  }
  const prismaBin = path.join(API, "node_modules/.bin/prisma");
  const schema = path.join(API, "prisma/schema.prisma");
  const env = { ...cleanEnv, DATABASE_URL: apiEnv.DATABASE_URL };
  if (!fs.existsSync(path.join(API, "node_modules/@prisma/client/index.js")))
    throw Error("请先安装项目工作区依赖");
  const { PrismaClient } = require(
    path.join(API, "node_modules/@prisma/client"),
  );
  const db = new PrismaClient({
    datasourceUrl: env.DATABASE_URL.replace(/rzb_local_trial$/, "postgres"),
  });
  try {
    const [row] = await db.$queryRawUnsafe("SHOW data_directory");
    if (fs.realpathSync(row.data_directory) !== fs.realpathSync(root))
      throw Error("连接到非本项目数据库，已停止");
    if (
      !(
        await db.$queryRawUnsafe(
          "SELECT 1 FROM pg_database WHERE datname='rzb_local_trial'",
        )
      ).length
    ) {
      await db.$executeRawUnsafe("CREATE DATABASE rzb_local_trial");
    }
  } finally {
    await db.$disconnect();
  }
  run(prismaBin, ["migrate", "deploy", "--schema", schema], { env });
  const done = path.join(root, "local-sample-v1.ready");
  if (!fs.existsSync(done)) {
    run(
      path.join(API, "node_modules/.bin/tsx"),
      [path.join(API, "prisma/seed.ts")],
      { env, cwd: API },
    );
    fs.writeFileSync(done, new Date().toISOString());
  }
}
if (require.main === module)
  prepare()
    .then(() => console.log("本地数据库已就绪"))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
module.exports = { prepare, stop, status, checkRuntime };
