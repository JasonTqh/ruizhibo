"use strict";

// Inspect the actual WeChat upload directories, without importing or running the bundles.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const projectIds = new Set();
for (const role of ["teacher", "parent"]) {
  const root = path.join(__dirname, "..", "apps", role + "-miniapp");
  const dist = path.join(root, "dist");
  const read = (name) => fs.readFileSync(path.join(dist, name), "utf8");
  const source = JSON.parse(fs.readFileSync(path.join(root, "project.config.json"), "utf8"));
  const project = JSON.parse(read("project.config.json"));
  const { pages, tabBar } = JSON.parse(read("app.json"));
  assert.match(project.appid, /^wx[a-f0-9]{16}$/i);
  assert.equal(project.appid, source.appid, role + " AppID 与项目不符");
  assert(!projectIds.has(project.appid), "教师与家长小程序不可共用 AppID");
  projectIds.add(project.appid);
  assert.equal(project.setting.urlCheck, true, role + " 未开启域名校验");
  assert.equal(project.miniprogramRoot, "./");
  assert(pages.length && tabBar.list.every((t) => pages.includes(t.pagePath)));
  for (const page of pages) {
    for (const ext of [".js", ".json", ".wxml"]) {
      assert(fs.existsSync(path.join(dist, page + ext)), "缺少页面文件 " + page + ext);
    }
  }
  let bytes = 0;
  for (const file of fs.readdirSync(dist, { recursive: true })) {
    const stat = fs.lstatSync(path.join(dist, file));
    assert(!stat.isSymbolicLink(), "构建目录不接受符号链接");
    if (!stat.isFile()) continue;
    bytes += stat.size;
    assert(!/(^|[\\/])\.env|\.map$|project\.private\.config\.json$/i.test(file), "检查多余文件 " + file);
    const code = read(file);
    assert(!/local-trial|LOCAL_TRIAL_KEY|localhost:3000|127\.0\.0\.1|本地验收/.test(code),
      role + " 包含本机验收或开发配置 " + file);
    if (file.endsWith(".js")) new vm.Script(code, { filename: file });
  }
  // Taro 4.2 emits the normalized base URL and the selected AUTH_MODE together.
  // Both login paths remain in the file, so merely finding /auth/wechat-login is insufficient.
  const common = read("common.js");
  assert(/\("https:\/\/api\.ruizhibo\.com\/api"\),[\w$]+="wechat"/.test(common),
    role + " 未识别到正式 API 与微信登录配置，请核对 common.js");
  console.log(role, pages.length + " 页", bytes + " 字节", "微信登录、正式 API、域名校验通过");
}
