const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "../..");
const LOCAL = path.join(ROOT, ".local-trial");
const API = path.join(ROOT, "apps/api");
const LOOP = "127.0.0.1";
const PORTS = Object.freeze({
  home: 56170,
  api: 56171,
  teacher: 56172,
  parent: 56173,
  lan: 56174,
  db: 55471,
});
const url = (name) => "http://" + LOOP + ":" + PORTS[name];
const apiUrl = url("api") + "/api";
process.umask(0o077);
fs.mkdirSync(LOCAL, { recursive: true, mode: 0o700 });
if (fs.lstatSync(LOCAL).isSymbolicLink())
  throw Error("本地验收目录不应指向其他目录");
fs.chmodSync(LOCAL, 0o700);
function secret(file) {
  const name = path.join(LOCAL, file);
  if (!fs.existsSync(name))
    fs.writeFileSync(name, crypto.randomBytes(32).toString("hex") + "\n", {
      mode: 0o600,
      flag: "wx",
    });
  const value = fs.readFileSync(name, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error("本地密钥文件无效 " + file);
  return value;
}
// Child processes receive no external database, WeChat or object-storage credentials.
const cleanEnv = Object.fromEntries(
  ["HOME", "PATH", "USER", "LANG", "TMPDIR", "SystemRoot"]
    .filter((k) => process.env[k])
    .map((k) => [k, process.env[k]]),
);
Object.assign(cleanEnv, {
  PATH:
    path.dirname(process.execPath) + ":" + (cleanEnv.PATH || "/usr/bin:/bin"),
  CI: "1",
  PRISMA_HIDE_UPDATE_MESSAGE: "1",
  CHECKPOINT_DISABLE: "1",
  NO_UPDATE_NOTIFIER: "1",
});
const control = secret("control.key");
const dbURL =
  "postgresql://rzbqa:" +
  secret("pg.pass") +
  "@" +
  LOOP +
  ":" +
  PORTS.db +
  "/rzb_local_trial";
const apiEnv = {
  ...cleanEnv,
  NODE_ENV: "development",
  DATABASE_URL: dbURL,
  JWT_SECRET: secret("jwt.key"),
  LOCAL_TRIAL_HOST: LOOP,
  PORT: String(PORTS.api),
  LOCAL_TRIAL_KEY: secret("session.key"),
  CENTRAL_TRAINING_ENABLED: "true",
  TEACHER_SELF_REGISTRATION_ENABLED: "true",
  ENABLE_DEV_LOGIN: "false",
  TRAINING_MEDIA_SIGNING_SECRET: secret("media.key"),
  LOCAL_UPLOAD_DIR: path.join(LOCAL, "uploads"),
  FILE_STORAGE_DRIVER: "local",
  APP_VERSION: "local-trial",
};
function run(
  bin,
  args,
  { cwd = LOCAL, env = cleanEnv, input, timeout = 360000 } = {},
) {
  try {
    return execFileSync(bin, args, {
      cwd,
      env,
      input,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
      timeout,
      encoding: "utf8",
    });
  } catch (e) {
    const detail = [e.stdout, e.stderr, e.code]
      .filter(Boolean)
      .join("\n")
      .replace(/[a-f0-9]{64}/g, "[已隐藏]")
      .slice(-1600);
    throw Error(path.basename(bin) + " 执行失败\n" + detail);
  }
}
function assertLocalDB() {
  const u = new URL(apiEnv.DATABASE_URL);
  if (
    u.hostname !== LOOP ||
    u.port !== String(PORTS.db) ||
    u.pathname !== "/rzb_local_trial" ||
    u.search ||
    u.hash ||
    u.protocol !== "postgresql:"
  )
    throw Error("仅允许本地验收数据库");
}
module.exports = {
  ROOT,
  LOCAL,
  API,
  LOOP,
  PORTS,
  url,
  apiUrl,
  apiEnv,
  cleanEnv,
  control,
  run,
  assertLocalDB,
};
