const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { LOCAL, PORTS, apiUrl, url, cleanEnv } = require("./settings.cjs");
const { addresses, available, query } = require("./network.cjs");
const db = require("./database.cjs");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = path.join(LOCAL, "services.log");
const action = process.argv[2] || "start";
const lock = path.join(LOCAL, "launch.pid");
async function stop() {
  const state = await query("state");
  if (state?.ready) {
    if (!(await query("stop"))?.ok) throw Error("无法关闭本地服务，请稍候再试");
    for (let i = 0; i < 48 && !(await available(PORTS.api)); i++)
      await wait(250);
  }
  if (!(await available(PORTS.api)))
    throw Error("本机接口端口仍在使用，未停止数据库");
  db.stop();
  console.log("本地验收已停止，模拟数据和验收记录已保留。");
}
function open() {
  console.log("验收工作台  " + url("home"));
  if (!process.argv.includes("--no-open"))
    spawnSync("/usr/bin/open", [url("home")], { stdio: "ignore" });
}
async function healthyToday() {
  try {
    const state = await fetch(url("home") + "/state", {
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    });
    return state.ok && (await state.json()).stale === false;
  } catch {
    return false;
  }
}
async function start() {
  const lan = action === "lan" ? addresses()[0] : "";
  if (lan === undefined)
    throw Error(
      "没有可用的局域网 IPv4 地址。请将 Mac 和手机连接到同一可信 Wi-Fi。",
    );
  const state = await query("state");
  if (
    state?.ready &&
    state.lan === lan &&
    action !== "restart" &&
    (await healthyToday())
  ) {
    open();
    return;
  }
  db.checkRuntime();
  if (state?.ready) await stop();
  for (const name of ["home", "api", "teacher", "parent"])
    if (!(await available(PORTS[name])))
      throw Error("本地端口被占用 " + PORTS[name] + "，未修改现有服务");
  if (lan && !(await available(PORTS.lan, lan)))
    throw Error("手机调试端口已被占用");
  console.log("正在检查本地环境。首次编译可能需要几分钟。");
  const build = require("./build.cjs");
  build.backend();
  await db.prepare();
  console.log("本机测试库已就绪。");
  build.frontend(lan ? "http://" + lan + ":" + PORTS.lan + "/api" : apiUrl);
  const fd = fs.openSync(log, "a", 0o600);
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "services.cjs"), lan],
    { detached: true, env: cleanEnv, cwd: LOCAL, stdio: ["ignore", fd, fd] },
  );
  fs.closeSync(fd);
  child.unref();
  for (let i = 0; i < 250; i++) {
    if (child.exitCode !== null) break;
    if ((await query("state"))?.ready) {
      if (lan)
        console.log(
          "手机测试已开启，地址 " +
            lan +
            "。请只在可信 Wi-Fi 下使用，结束后双击停止。",
        );
      open();
      return;
    }
    await wait(250);
  }
  if (child.exitCode === null) child.kill("SIGTERM");
  throw Error(
    "服务未能启动，详见 " +
      log +
      "\n" +
      fs.readFileSync(log, "utf8").split("\n").slice(-4).join("\n"),
  );
}
async function main() {
  if (!["start", "restart", "stop", "lan"].includes(action))
    throw Error("未知操作");
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, "utf8"));
    if (pid > 0) {
      let active = false;
      try {
        process.kill(pid, 0);
        active = true;
      } catch {}
      if (active) throw Error("已有一次启动或停止正在进行，请等候完成。");
    }
    fs.unlinkSync(lock);
  }
  fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    if (action === "stop") await stop();
    else {
      const alreadyRunning = db.status();
      try {
        await start();
      } catch (error) {
        if (
          !alreadyRunning &&
          (await available(PORTS.api)) &&
          (await available(PORTS.home))
        )
          db.stop();
        throw error;
      }
    }
  } finally {
    fs.unlinkSync(lock);
  }
}
main().catch((error) => {
  console.error(error.message.replace(/[a-f0-9]{64}/g, "[隐藏]"));
  process.exitCode = 1;
});
