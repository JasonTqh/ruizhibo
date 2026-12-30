"use strict";

// 从仓库根目录运行 node tools/local-trial/review.cjs 12 [--verify] [--preview]
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const [item, ...flags] = process.argv.slice(2);
if (
  !/^(0?[1-9]|1\d|2[01])$/.test(item) ||
  flags.some((f) => !["--verify", "--preview"].includes(f))
) {
  console.error(
    "用法 node tools/local-trial/review.cjs 01-21 [--verify] [--preview]",
  );
  process.exit(2);
}
const code = item.padStart(2, "0");
const node = process.execPath;
const env = {
  ...process.env,
  PATH: path.dirname(node) + path.delimiter + process.env.PATH,
};
const git = spawnSync("git", ["status", "-sb"], {
  cwd: root,
  encoding: "utf8",
});
if (git.status !== 0) throw Error("无法读取项目 Git 状态");
const [branch, ...changes] = git.stdout.trimEnd().split("\n");
console.log(branch, "· 工作区变动", changes.length, "项");
const output = path.join(root, "outputs");
const folder =
  fs.existsSync(output) &&
  fs
    .readdirSync(output)
    .filter((name) => /^企业端验收反馈-\d{4}-\d{2}-\d{2}$/.test(name))
    .sort()
    .reverse()
    .find((name) =>
      fs.existsSync(path.join(output, name, "企业端验收记录.md")),
    );
function section(file) {
  if (!folder) return "";
  const full = path.join(output, folder, file);
  if (!fs.existsSync(full)) return "";
  return (
    fs
      .readFileSync(full, "utf8")
      .split(/^## /m)
      .slice(1)
      .find((s) => s.startsWith(code + " "))
      ?.trim() || ""
  );
}
const original = section("企业端验收记录.md");
const latest = section("二轮复验记录.md");
console.log(
  (latest || original || code + " 未找到本地验收记录").split("\n")[0],
  "· http://127.0.0.1:56170/?item=" + Number(item),
);
if (!flags.length) {
  const feedback = original.split("\n").slice(1).join(" ").trim();
  if (feedback) console.log("原反馈", feedback.slice(0, 240));
  const summary = latest
    .split("\n")
    .slice(1)
    .find((line) => line.trim() && !line.startsWith("原反馈"));
  if (summary) console.log("复验摘要", summary.slice(0, 140));
  process.exit(0);
}

process.umask(0o077);
const local = path.join(root, ".local-trial");
fs.mkdirSync(local, { recursive: true });
if (fs.lstatSync(local).isSymbolicLink())
  throw Error("本地验收目录不能是符号链接");
const logs = fs.mkdtempSync(path.join(local, "review-" + code + "-"));
console.log("本次日志", path.relative(root, logs));
function run(label, cmd, args, cwd = root) {
  const log = path.join(logs, label + ".log");
  const fd = fs.openSync(log, "wx");
  let result;
  try {
    result = spawnSync(cmd, args, { cwd, env, stdio: ["ignore", fd, fd] });
  } finally {
    fs.closeSync(fd);
  }
  const text = fs
    .readFileSync(log, "utf8")
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  if (result.status !== 0) {
    console.error(
      label,
      "失败",
      result.error?.message || result.signal || result.status,
      "\n",
      text.trim().slice(-550),
    );
    process.exit(1);
  }
  const count = text.match(/(?:#|ℹ) pass (\d+)|通过 (\d+) 项本机 HTTP/);
  console.log("✓", label, count ? count[1] || count[2] : "");
}
if (flags.includes("--verify")) {
  run("变更格式", "git", ["diff", "--check", "HEAD"]);
  const apps = ["teacher", "parent"].map((role) =>
    path.join(root, "apps", role + "-miniapp"),
  );
  for (const dir of apps) {
    const tests = fs
      .readdirSync(path.join(dir, "scripts"))
      .filter((f) => /^test-.*\.cjs$/.test(f))
      .sort();
    if (!tests.length) throw Error("未找到小程序测试");
    run(
      path.basename(dir) + "-test",
      node,
      ["--test", "--test-reporter=tap", ...tests.map((f) => "scripts/" + f)],
      dir,
    );
    run(
      path.basename(dir) + "-typecheck",
      "./node_modules/.bin/tsc",
      ["-p", "tsconfig.json", "--noEmit"],
      dir,
    );
  }
  run(
    "本地验收工具",
    node,
    [
      "--test",
      "--test-reporter=tap",
      "api-test.cjs",
      "fixtures.test.cjs",
      "phone.test.cjs",
      "miniapps/test.cjs",
    ],
    __dirname,
  );
  for (const dir of apps)
    run(
      path.basename(dir) + "-build",
      "./node_modules/.bin/taro",
      ["build", "--type", "weapp", "--env", "production"],
      dir,
    );
}
if (flags.includes("--preview")) {
  run("本地验收重启", node, [
    "tools/local-trial/start.cjs",
    "restart",
    "--no-open",
  ]);
  run("本机检查", node, ["tools/local-trial/check.cjs"]);
}
