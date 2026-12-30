"use strict";
// This entry point is never imported by the deployed Nest application.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { randomInt, randomUUID, timingSafeEqual } = require("node:crypto");

const ids = Object.freeze({
  fresh: "teacher",
  practical: "teacher",
  safety: "teacher",
  qualified: "teacher",
  teacher: "teacher",
  supervisor: "teacher",
  parent: "parent",
  admin: "admin",
});
const host = "127.0.0.1";
const apiPort = 56171;
const home = "http://127.0.0.1:56170";
const origins = [home, "http://127.0.0.1:56172", "http://127.0.0.1:56173"];

function requireTrialEnvironment(env) {
  const u = new URL(env.DATABASE_URL);
  if (
    u.protocol !== "postgresql:" ||
    u.hostname !== host ||
    u.port !== "55471" ||
    u.pathname !== "/rzb_local_trial" ||
    u.search ||
    u.hash ||
    env.DATABASE_URL.includes("?") ||
    env.DATABASE_URL.includes("#") ||
    (env.LOCAL_TRIAL_HOST || host) !== host ||
    env.PORT !== String(apiPort)
  ) {
    throw Error("仅允许本机验收数据库与端口");
  }
  if (
    !/^[0-9a-f]{64}$/.test(env.LOCAL_TRIAL_KEY || "") ||
    !env.JWT_SECRET ||
    env.JWT_SECRET.length < 32 ||
    env.JWT_SECRET === env.LOCAL_TRIAL_KEY
  ) {
    throw Error("验收密钥配置不正确");
  }
}

function sameKey(key, provided) {
  return (
    typeof provided === "string" &&
    /^[0-9a-f]{64}$/.test(provided) &&
    timingSafeEqual(Buffer.from(key), Buffer.from(provided))
  );
}

function refuse(res, status, message) {
  res.status(status).json({ error: { code: "LOCAL_TRIAL", message } });
}

function forwarded(req) {
  return [
    "x-local-trial-forwarded",
    "x-forwarded-for",
    "forwarded",
    "x-real-ip",
  ].some((key) => key in req.headers);
}

function localOnly(req, res, next) {
  if (
    req.socket.remoteAddress !== host ||
    ![`${host}:${apiPort}`, `localhost:${apiPort}`].includes(
      req.headers.host,
    ) ||
    (req.headers.origin && !origins.includes(req.headers.origin))
  ) {
    return refuse(res, 403, "仅允许本机验收入口");
  }
  if (forwarded(req) && /^\/api\/admin(?:\/|$)/i.test(req.path)) {
    return refuse(res, 403, "管理后台仅供本机使用");
  }
  next();
}

// The phone is bound to the signed, local WeChat identity. Repeating a phone
// request for that identity must never select a new number or another teacher.
function mockRegistrationTransport(auth, jwt, ForbiddenException) {
  const blocked = async () => {
    throw new ForbiddenException("本地验收不连接微信服务");
  };
  auth.fetchWechatPhone = blocked;
  auth.fetchWechatOpenid = blocked;
  auth.wechatAccessToken = blocked;
  auth.teacherInvitationQr = blocked;
  const verify = auth.verifyTeacherRegistrationPhone;
  auth.verifyTeacherRegistrationPhone = async (bindingToken, phoneCode) => {
    const { openid, role } = jwt.verifyWechatBinding(bindingToken);
    const match = /^trial-(100\d{8})-[0-9a-f-]{36}$/.exec(openid);
    if (!match || role !== "teacher" || phoneCode !== "local-trial-phone") {
      throw new ForbiddenException("请从本地验收的未注册新员工入口进入");
    }
    // Override only this request's transport. Keep DTO validation, invitation
    // consumption, registration token and all onboarding transactions intact.
    const local = Object.create(auth);
    local.fetchWechatPhone = async () => match[1];
    return verify.call(local, bindingToken, phoneCode);
  };
}

async function registration(db, jwt, onboarding, adminId) {
  let phone;
  do {
    phone = "100" + String(randomInt(100000000)).padStart(8, "0");
  } while (await db.user.findFirst({ where: { phone }, select: { id: true } }));
  const { data } = await onboarding.createInvitation(adminId, {
    validDays: 1,
    maxUses: 1,
  });
  return {
    invitationToken: data.token,
    bindingToken: jwt.signWechatBinding({
      role: "teacher",
      openid: `trial-${phone}-${randomUUID()}`,
    }),
  };
}

function trialEndpoints(router, { db, jwt, onboarding, fixtures, key }) {
  const fields = {
    id: true,
    name: true,
    phone: true,
    role: true,
    status: true,
    employmentStatus: true,
  };
  for (const [identity, role] of Object.entries(ids)) {
    const row = fixtures[identity];
    if (row?.role !== role || row.id !== "rzb-trial-" + identity)
      throw Error("测试身份未初始化");
  }
  async function account(identity) {
    const row = await db.user.findUnique({
      where: { id: fixtures[identity].id },
      select: fields,
    });
    if (!row || row.role !== ids[identity]) return null;
    const { status, employmentStatus, ...profile } = row;
    return {
      ...profile,
      available:
        status === "active" &&
        !(row.role === "teacher" && employmentStatus === "resigned"),
    };
  }
  router.use("/api/local-trial", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!sameKey(key, req.headers["x-local-trial-key"]))
      return refuse(res, 403, "验收凭据无效，请重新打开本地验收入口");
    next();
  });
  router.get("/api/local-trial/status", async (req, res) => {
    if (forwarded(req)) return refuse(res, 403, "仅本机可查看测试账号");
    try {
      const users = Object.fromEntries(
        await Promise.all(
          Object.keys(ids).map(async (id) => [id, await account(id)]),
        ),
      );
      res.json({ data: { users } });
    } catch {
      refuse(res, 503, "暂时无法读取验收身份，请检查本地数据库");
    }
  });
  router.post("/api/local-trial/session", async (req, res) => {
    const identity = req.body?.identity;
    const target = identity === "register" ? "admin" : identity;
    if (typeof target !== "string" || !Object.hasOwn(ids, target))
      return refuse(res, 400, "请选择列表中的测试身份");
    if (
      identity === "admin" &&
      (forwarded(req) || (req.headers.origin && req.headers.origin !== home))
    ) {
      return refuse(res, 403, "管理员身份仅供本机管理后台使用");
    }
    try {
      const current = await account(target);
      if (!current?.available)
        return refuse(res, 403, "该验收身份不存在或已停用");
      const { id, role, name, phone } = current;
      if (identity === "register")
        return res.json({ data: await registration(db, jwt, onboarding, id) });
      const token =
        role === "admin"
          ? jwt.signAdmin({ sub: id, role })
          : jwt.sign({ sub: id, role });
      res.json({ data: { token, user: { id, role, name, phone } } });
    } catch {
      refuse(res, 503, "本地验收登录失败，请检查测试数据");
    }
  });
}

let phase = "核对本地验收设置";
async function start() {
  requireTrialEnvironment(process.env);
  const { LOCAL, API, apiEnv } = require("./settings.cjs");
  // AppModule loads .env files from the current directory. Keep it outside
  // the live project and reject process-level configuration substitutions.
  process.chdir(LOCAL);
  if ([".env", ".env.local"].some((file) => fs.existsSync(file)))
    throw Error("验收目录中不能有环境文件");
  for (const field of ["DATABASE_URL", "JWT_SECRET", "LOCAL_TRIAL_KEY"]) {
    if (apiEnv[field] !== process.env[field])
      throw Error("不允许替换本机验收凭据");
  }
  for (const field of Object.keys(process.env)) {
    if (!Object.hasOwn(apiEnv, field)) delete process.env[field];
  }
  Object.assign(process.env, apiEnv, {
    LOG_LEVEL: "error",
    ENABLE_DEV_LOGIN: "false",
  });
  globalThis.fetch = async () => {
    throw Error("验收后端不发起外部网络请求");
  };
  phase = "加载本地编译的 API";
  const api = createRequire(path.join(API, "package.json"));
  api("reflect-metadata");
  const { NestFactory } = api("@nestjs/core");
  const { ValidationPipe, ForbiddenException } = api("@nestjs/common");
  const { json, urlencoded } = api("express");
  const { AppModule } = api("./dist/modules/app.module");
  const { PrismaService } = api("./dist/modules/prisma/prisma.service");
  const { AuthService } = api("./dist/modules/auth/auth.service");
  const { JwtService } = api("./dist/modules/auth/jwt.service");
  const { OnboardingService } = api(
    "./dist/modules/onboarding/onboarding.service",
  );
  const { ApiExceptionFilter } = api(
    "./dist/modules/common/api-exception.filter",
  );
  const { requestContextMiddleware, REQUEST_ID_HEADER } = api(
    "./dist/modules/common/request-context",
  );
  const app = await NestFactory.create(AppModule, {
    logger: false,
    bodyParser: false,
    abortOnError: false,
  });
  try {
    const db = app.get(PrismaService);
    const jwt = app.get(JwtService);
    const onboarding = app.get(OnboardingService);
    phase = "检查本机 PostgreSQL 数据目录";
    const [info] = await db.$queryRaw`SHOW data_directory`;
    if (
      fs.realpathSync(info.data_directory) !==
      fs.realpathSync(path.join(LOCAL, "pgdata"))
    )
      throw Error("本地数据库实例不匹配");
    phase = "建立本地模拟校区、培训和验收账号";
    const fixtures = await require("./fixtures.cjs")(db);
    mockRegistrationTransport(app.get(AuthService), jwt, ForbiddenException);
    phase = "注册本机验收路由";
    const router = app.getHttpAdapter().getInstance();
    router.disable("x-powered-by");
    app.use(localOnly);
    app.enableCors({ origin: origins, exposedHeaders: [REQUEST_ID_HEADER] });
    app.use(requestContextMiddleware);
    app.use(json({ limit: "15mb" }));
    app.use(urlencoded({ extended: true, limit: "15mb" }));
    app.use("/api/auth", (req, res, next) => {
      if (
        /^\/teacher-(registration-config|registration-phone|register)\/?$/.test(
          req.path,
        )
      )
        return next();
      refuse(res, 403, "本地验收请从身份选择页登录");
    });
    trialEndpoints(router, {
      db,
      jwt,
      onboarding,
      fixtures,
      key: apiEnv.LOCAL_TRIAL_KEY,
    });
    app.setGlobalPrefix("api");
    app.use("/uploads/training-course", (_req, res) => res.status(404).end());
    app.useStaticAssets(apiEnv.LOCAL_UPLOAD_DIR, { prefix: "/uploads/" });
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.enableShutdownHooks(["SIGTERM", "SIGINT"]);
    phase = "监听本地验收端口";
    await app.listen(apiPort, host);
    console.log("本地验收 API 已就绪");
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (require.main === module)
  start().catch((error) => {
    const type = String(error?.code || error?.name || "Error");
    console.error(
      phase + "失败",
      /^[A-Za-z0-9_]{1,48}$/.test(type) ? type : "Error",
    );
    process.exitCode = 1;
  });
module.exports = {
  requireTrialEnvironment,
  localOnly,
  mockRegistrationTransport,
  trialEndpoints,
};
