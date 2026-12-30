const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  ROOT,
  API,
  LOCAL,
  apiUrl,
  apiEnv,
  cleanEnv,
  run,
} = require("./settings.cjs");
const miniapps = require("./miniapps/build.cjs");
const web = require("./web-build.cjs");
const clients = ["teacher", "parent"];
const project = (app) => path.join(ROOT, "apps", app);
function stamp(name, files, products, build, config = "") {
  const sha = createHash("sha256").update(config).update(process.version);
  function input(file) {
    if (fs.statSync(file).isDirectory()) {
      for (const sub of fs.readdirSync(file).sort())
        input(path.join(file, sub));
    } else sha.update(file).update(fs.readFileSync(file));
  }
  for (const file of [__filename, path.join(ROOT, "pnpm-lock.yaml"), ...files])
    input(file);
  const record = path.join(LOCAL, name + ".sha256"),
    value = sha.digest("hex");
  if (
    fs.existsSync(record) &&
    fs.readFileSync(record, "utf8") === value &&
    products.every((f) => fs.existsSync(f))
  )
    return;
  console.log("正在编译 " + name);
  build();
  fs.writeFileSync(record, value);
}
function backend() {
  stamp(
    "api",
    [
      path.join(API, "src"),
      path.join(API, "prisma/schema.prisma"),
      path.join(API, "tsconfig.json"),
    ],
    [path.join(API, "dist/modules/app.module.js")],
    () => {
      run(
        path.join(API, "node_modules/.bin/prisma"),
        ["generate", "--schema", path.join(API, "prisma/schema.prisma")],
        { env: { ...cleanEnv, DATABASE_URL: apiEnv.DATABASE_URL } },
      );
      run(path.join(API, "node_modules/.bin/nest"), ["build"], { cwd: API });
    },
  );
  const admin = project("admin-web");
  stamp(
    "admin",
    [
      path.join(admin, "src"),
      path.join(admin, "index.html"),
      path.join(admin, "vite.config.ts"),
    ],
    [path.join(LOCAL, "admin/index.html")],
    () => {
      run(
        path.join(admin, "node_modules/.bin/vite"),
        ["build", "--base", "/admin/", "--outDir", path.join(LOCAL, "admin")],
        { cwd: admin, env: { ...cleanEnv, VITE_API_BASE_URL: apiUrl } },
      );
      const page = path.join(LOCAL, "admin/index.html");
      const badge =
        '<div style="z-index:10000;position:fixed;bottom:8px;left:8px;border-radius:6px;padding:5px 9px;background:#195944;color:white;font:12px sans-serif;pointer-events:none">本地验收 · 模拟数据</div>';
      fs.writeFileSync(
        page,
        fs
          .readFileSync(page, "utf8")
          .replace("<title>", "<title>本地验收 · ")
          .replace("</body>", badge + "</body>"),
      );
    },
    apiUrl,
  );
}
function frontend(wxBase = apiUrl) {
  const key = apiEnv.LOCAL_TRIAL_KEY;
  const resources = [
    path.join(__dirname, "miniapps"),
    path.join(__dirname, "phone.cjs"),
    ...clients.flatMap((role) =>
      [
        "src",
        "config",
        "package.json",
        "project.config.json",
        "babel.config.js",
        "tsconfig.json",
      ].map((f) => path.join(project(role + "-miniapp"), f)),
    ),
  ];
  for (const role of clients) {
    const staging = path.join(LOCAL, "web-src-" + role);
    stamp(
      "web-" + role,
      [path.join(__dirname, "web-build.cjs"), ...resources],
      [path.join(LOCAL, "web-" + role, "dist/index.html")],
      () => {
        miniapps.stage(role, staging, { base: apiUrl, key });
        const output = web(role, staging);
        const code = fs
          .readdirSync(output, { recursive: true })
          .filter((f) => f.endsWith(".js"))
          .map((f) => fs.readFileSync(path.join(output, f), "utf8"))
          .join("\n");
        if (
          !code.includes(apiUrl) ||
          !code.includes(key) ||
          code.includes("api.ruizhibo.com")
        )
          throw Error("本地页面 API 校验未通过");
      },
      apiUrl + key,
    );
  }
  stamp(
    "weapp",
    resources,
    clients.map((role) => path.join(LOCAL, role, "dist/app.json")),
    () => {
      const output = run(
        process.execPath,
        [path.join(__dirname, "miniapps/build.cjs")],
        {
          env: {
            ...cleanEnv,
            LOCAL_TRIAL_BASE_URL: wxBase,
            LOCAL_TRIAL_KEY: key,
          },
          timeout: 780000,
        },
      );
      console.log(output.trim());
    },
    wxBase + key,
  );
  for (const role of clients)
    miniapps.verify(path.join(LOCAL, role), { base: wxBase, key });
}
if (require.main === module) {
  backend();
  frontend();
}
module.exports = { backend, frontend };
