/* Build local-only miniapps in isolated Taro roots. The production projects stay untouched. */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { isIPv4 } = require("node:net");
const { photoPath, photoAccess } = require("../phone.cjs");
const root = path.resolve(__dirname, "../../..");
const runtime = path.join(root, ".local-trial");

function settings(env = process.env) {
  const url = new URL(env.LOCAL_TRIAL_BASE_URL);
  const key = env.LOCAL_TRIAL_KEY;
  assert(
    url.protocol === "http:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.port &&
      url.pathname === "/api" &&
      isIPv4(url.hostname) &&
      /^(?:127\.0\.0\.1$|192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(
        url.hostname,
      ),
    "LOCAL_TRIAL_BASE_URL 仅接受本机或私有局域网地址，并须指定端口和 /api",
  );
  assert(/^[a-f0-9]{64}$/i.test(key || ""), "LOCAL_TRIAL_KEY 格式错误");
  return { base: url.href, key };
}

function edit(text, match, replacement) {
  const result = text.replace(match, replacement);
  assert.notEqual(result, text, "验收模板与源页面不匹配，请核对 " + match);
  return result;
}

// Keep the actual invitation, form validation and submission UI. Only local
// challenge delivery and the contact authorization button are simulated.
function localRegistration(text) {
  const login = text.indexOf("  async function login()");
  const bind = text.indexOf("  async function bindPhone(");
  const restart = text.indexOf("  async function restartLogin()");
  const view = text.indexOf("  return h(\n    View,", restart);
  assert(
    login > 0 && bind > login && restart > bind && view > restart,
    "请核对登录页",
  );
  text =
    text.slice(0, login) +
    text.slice(bind, restart) +
    "  useDidShow(() => { if (!hasTeacherBindingToken()) void switchIdentity(); });\n\n" +
    text.slice(view);
  text = edit(
    text,
    /  bindTeacherWechatPhone,/,
    "  switchIdentity,\n  invitationKey,",
  );
  text = edit(text, /  resetTeacherWechatLogin,\s+teacherLogin,/, "");
  text = edit(text, /"teacherInvitation"/g, "invitationKey");
  text = edit(
    text,
    /    const phoneCode = event\.detail[\s\S]*?    setLoading\(true\);/,
    '    if (!registering) return switchIdentity();\n    const phoneCode = "local-trial-phone";\n    setLoading(true);',
  );
  text = edit(
    text,
    /      if \(registering\)\s+await registerTeacher[^;]*;\s+else await bindTeacherWechatPhone[^;]*;/,
    "      await registerTeacher(phoneCode, invitation, name.trim());",
  );
  text = edit(
    text,
    /                openType: "getPhoneNumber",\s+disabled: loading,\s+onGetPhoneNumber: bindPhone,/,
    "                disabled: loading,\n                onClick: bindPhone,",
  );
  text = edit(
    text,
    /    \{ className: "auth-card" \},/,
    '$&\n      h(Button, { className: "auth-retry", disabled: loading, onClick: switchIdentity }, "本地验收 · 返回身份选择"),',
  );
  return text
    .replace(
      /onClick: \(\) => setInvitation\(""\)|onClick: login|onClick: restartLogin/g,
      "onClick: switchIdentity",
    )
    .replace(/请(先)?填写真实姓名/g, "请$1填写模拟姓名")
    .replace("授权手机号并注册", "模拟手机号授权并注册")
    .replace(
      /授权手机号并进入|已有教师账号，使用预留手机号绑定|微信登录"|重新获取登录凭证/g,
      (x) => "返回身份选择" + (x.endsWith('"') ? '"' : ""),
    )
    .replace(
      "自主注册暂未开放，已有教师可继续绑定手机号。",
      "自主注册暂未开放，请返回选择已有测试身份。",
    );
}

function clientConfig(role, { base, key }) {
  const url = new URL(base);
  const photoQuery =
    url.hostname === "127.0.0.1"
      ? ""
      : "?trialPhoto=" + photoAccess(key, url.origin);
  return [
    "export const API_BASE_URL = " + JSON.stringify(base) + ";",
    "export const ROLE: string = " + JSON.stringify(role) + ";",
    "export const LOCAL_TRIAL_KEY = " + JSON.stringify(key) + ";",
    "const origin = API_BASE_URL.slice(0, -4);",
    "const photoQuery = " + JSON.stringify(photoQuery) + ";",
    "export function resolveApiAssetUrl(url: string) {",
    "  if (!url || /^(?:data:|wxfile:|blob:|https?:\\/\\/tmp\\/)/i.test(url)) return url;",
    '  if (/^https?:/i.test(url) && !url.startsWith(origin + "/")) return "";',
    '  const path = url.startsWith(origin + "/") ? url.slice(origin.length) : "/" + url.replace(/^\\/+/, "");',
    "  return origin + path + (" +
      photoPath +
      '.test(path) ? photoQuery : "");',
    "}",
  ].join("\n");
}

function stage(role, target, { base, key }) {
  assert(["teacher", "parent"].includes(role));
  assert.equal(path.dirname(target), runtime);
  fs.mkdirSync(runtime, { mode: 0o700, recursive: true });
  assert.equal(fs.realpathSync(runtime), runtime);
  const app = path.join(root, "apps", role + "-miniapp");
  const teacher = role === "teacher";
  const label = "本地验收 · " + (teacher ? "企业端" : "家长端");
  fs.mkdirSync(target, { mode: 0o700, recursive: true });
  assert.equal(fs.realpathSync(target), target);
  const file = (f) => path.join(target, f);
  const read = (f) => fs.readFileSync(file(f), "utf8");
  const write = (f, value) => fs.writeFileSync(file(f), value, { mode: 0o600 });
  const asset = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
  for (const name of [
    "src",
    "babel.config.js",
    "tsconfig.json",
    "package.json",
    "project.config.json",
    "config",
    "dist",
  ]) {
    assert(
      !fs.lstatSync(file(name), { throwIfNoEntry: false })?.isSymbolicLink(),
      "验收目录中不能包含跳转到其他工程的链接",
    );
  }
  const deps = path.join(app, "node_modules");
  if (!fs.lstatSync(file("node_modules"), { throwIfNoEntry: false }))
    fs.symlinkSync(deps, file("node_modules"), "dir");
  assert.equal(fs.realpathSync(file("node_modules")), fs.realpathSync(deps));
  for (const name of [
    "src",
    "babel.config.js",
    "tsconfig.json",
    "package.json",
    "project.config.json",
    "config",
  ]) {
    fs.cpSync(path.join(app, name), file(name), { recursive: true });
  }
  const project = JSON.parse(read("project.config.json"));
  project.projectname = project.description = label;
  project.setting.urlCheck = false;
  write("project.config.json", JSON.stringify(project, null, 2));
  // Both generated and original roots are two levels below the workspace.
  const cfg = read("config/index.ts");
  const alias = cfg.match(/"(\.\.\/.*?@tarojs\/shared)"/)?.[1];
  assert(
    alias && fs.existsSync(path.resolve(file("config"), alias, "package.json")),
    "Taro shared alias 不存在",
  );
  write(
    "config/index.ts",
    edit(
      edit(
        cfg,
        /const (?:production|default)ApiBaseUrl[\s\S]*?export default/,
        "export default",
      ),
      /  env: \{[\s\S]*?\n  \},/,
      "  env: {},",
    ),
  );
  write("src/config.ts", clientConfig(role, { base, key }));
  write("src/api.ts", asset("api.ts"));
  write("src/TrialBanner.tsx", asset("TrialBanner.tsx"));
  write("src/app.scss", read("src/app.scss") + asset("banner.scss"));
  write(
    "src/app.config.ts",
    edit(
      read("src/app.config.ts"),
      "  pages: [",
      '  pages: [\n    "pages/local-trial/index",',
    ),
  );
  fs.mkdirSync(file("src/pages/local-trial"), { recursive: true });
  write(
    "src/pages/local-trial/index.config.ts",
    "export default definePageConfig({ navigationBarTitleText: " +
      JSON.stringify(label) +
      " });\n",
  );
  write("src/pages/local-trial/index.tsx", asset("selector.tsx"));
  write("src/pages/local-trial/index.scss", asset("selector.scss"));
  for (const page of teacher ? ["index", "onboarding"] : ["index"]) {
    const home = "src/pages/home/" + page + ".tsx";
    const content = edit(
      read(home),
      /^(\s*)\{ className: "(?:teacher-home(?: onboarding-(?:home|loading))?|parent-home)" \},$/gm,
      "$&\n$1h(TrialBanner),",
    );
    write(
      home,
      edit(
        content,
        "import React",
        'import TrialBanner from "../../TrialBanner";\nimport React',
      ),
    );
  }
  const login = "src/pages/login/index.tsx";
  write(
    login,
    teacher
      ? localRegistration(read(login))
      : 'export {default} from "../local-trial/index";\n',
  );
  // Keep the original storage namespace intact. Outstanding handoffs must
  // survive user changes and continue to be scoped to their issuing teacher.
  for (const f of fs
    .readdirSync(file("src/pages"), { recursive: true })
    .filter((f) => f.endsWith(".tsx"))) {
    const source = "src/pages/" + f;
    const code = read(source);
    const local = code
      .replaceAll('"teacherWorkflowTarget"', '"local-trial:teacher:target"')
      .replaceAll('"teacher-checkout:', '"local-trial:teacher:checkout:')
      .replaceAll('"parentActiveChildId"', '"local-trial:parent:child"');
    if (code !== local) write(source, local);
  }
}

function verify(target, { base, key }) {
  const dist = path.join(target, "dist");
  const read = (f) => fs.readFileSync(path.join(dist, f), "utf8");
  const config = JSON.parse(read("app.json"));
  assert.equal(config.pages[0], "pages/local-trial/index");
  for (const p of config.pages)
    for (const ext of [".js", ".wxml", ".json"])
      assert(read(p + ext).length, p);
  const project = JSON.parse(read("project.config.json"));
  assert.equal(project.setting.urlCheck, false);
  assert(project.projectname.includes("本地验收"));
  const code = fs
    .readdirSync(dist, { recursive: true })
    .filter((f) => f.endsWith(".js"))
    .map(read)
    .join("\n");
  assert(
    code.includes(base) &&
      code.includes(key) &&
      code.includes("X-Local-Trial-Key") &&
      code.includes("/local-trial/session"),
    "未正确打包本地接口和测试凭证",
  );
  assert(
    !/api\.ruizhibo\.com|\/auth\/(?:dev-login|wechat-login|bind-phone)/.test(
      code,
    ),
    "测试包包含外部登录或线上地址",
  );
  if (config.pages.includes("pages/training/index"))
    assert(
      code.includes("local-trial-phone") &&
        code.includes("/auth/teacher-register"),
      "本地注册未注入",
    );
  return config.pages.length;
}

function build(role, target, options) {
  stage(role, target, options);
  const child = spawnSync(
    path.join(target, "node_modules/.bin/taro"),
    ["build", "--type", "weapp"],
    {
      cwd: target,
      env: { ...process.env, CI: "1", NODE_ENV: "production" },
      timeout: 360000,
      encoding: "utf8",
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0)
    throw Error(
      [child.stdout, child.stderr]
        .join("\n")
        .replaceAll(options.key, "[hidden]")
        .slice(-2200),
    );
  console.log(
    role + " · 本地小程序构建通过，共 " + verify(target, options) + " 页",
  );
}
if (require.main === module) {
  const options = settings();
  for (const role of ["teacher", "parent"])
    build(role, path.join(runtime, role), options);
}
module.exports = { settings, stage, verify, build, clientConfig };
