const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const {
  LOCAL,
  LOOP,
  PORTS,
  apiEnv,
  apiUrl,
  url,
  control,
  cleanEnv,
} = require("./settings.cjs");
const wxcli = "/Applications/wechatwebdevtools.app/Contents/MacOS/cli";
const base = path.join(__dirname, "desk");
const servers = [];
const businessDay = () =>
  new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const startedDay = businessDay();
let api,
  stopping = false;
const send = (res, status, msg) => {
  res.writeHead(status, { "Content-Type": "application/json;charset=UTF-8" });
  res.end(JSON.stringify(msg));
};
function finiteFile(root, name, res) {
  const file = path.resolve(root, name);
  if (
    !file.startsWith(root + path.sep) ||
    !fs.existsSync(file) ||
    !fs.statSync(file).isFile() ||
    !fs.realpathSync(file).startsWith(root + path.sep)
  )
    return send(res, 404, { error: "未找到页面" });
  const types = {
    ".css": "text/css",
    ".js": "text/javascript",
    ".html": "text/html",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".ttf": "font/ttf",
  };
  const type = types[path.extname(file)];
  if (!type) return send(res, 404, { error: "资源类型不支持" });
  res.writeHead(200, { "Content-Type": type + ";charset=UTF-8" });
  fs.createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}
function listen(server, port, host = LOOP) {
  servers.push(server);
  return new Promise((resolve, reject) =>
    server.once("error", reject).listen(port, host, resolve),
  );
}
async function trial(pathname, identity) {
  const response = await fetch(apiUrl + "/local-trial/" + pathname, {
    method: identity ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Local-Trial-Key": apiEnv.LOCAL_TRIAL_KEY,
    },
    ...(identity ? { body: JSON.stringify({ identity }) } : {}),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("测试服务不可用");
  return (await response.json()).data;
}
function stop() {
  if (stopping) return;
  stopping = true;
  for (const srv of servers) {
    srv.close();
    srv.closeIdleConnections();
  }
  if (api && api.exitCode === null) api.kill("SIGTERM");
  else process.exit(0);
  setTimeout(() => {
    if (api && api.exitCode === null) api.kill("SIGKILL");
    process.exit(0);
  }, 9000).unref();
}
function ensurePrivate(req, res, port) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "frame-ancestors 'self' " + url("home"),
  );
  const allowed = [url("home"), "http://" + LOOP + ":" + port];
  return (
    req.headers.host === LOOP + ":" + port &&
    (!req.headers.origin || allowed.includes(req.headers.origin)) &&
    req.headers["sec-fetch-site"] !== "cross-site"
  );
}
function localWeb(role, lan) {
  const port = PORTS[role];
  return http.createServer(async (req, res) => {
    try {
      if (!ensurePrivate(req, res, port))
        return send(res, 403, { error: "仅本机可用" });
      const p = decodeURIComponent(new URL(req.url, url(role)).pathname);
      if (role === "home") {
        if (
          req.method === "POST" &&
          req.headers["x-trial-control"] === control
        ) {
          if (p === "/_stop") {
            send(res, 200, { ok: true });
            return setTimeout(stop, 60);
          }
          if (p === "/_state") return send(res, 200, { ready: true, lan });
        }
        if (
          req.method === "POST" &&
          req.headers.origin === url("home") &&
          req.headers["x-trial-desk"] === "1"
        ) {
          if (p === "/admin-session")
            return send(res, 200, {
              token: (await trial("session", "admin")).token,
            });
          if (/^\/open-(teacher|parent)$/.test(p)) {
            const app = p.slice(6),
              dir = path.join(LOCAL, app, "dist");
            if (!fs.existsSync(wxcli))
              return send(res, 503, { error: "请安装微信开发者工具" });
            execFile(
              wxcli,
              ["open", "--project", dir],
              { env: cleanEnv, timeout: 35000 },
              (err) => {
                send(
                  res,
                  err ? 503 : 200,
                  err
                    ? {
                        error:
                          "请在微信开发者工具登录并开启服务端口，或手动导入 " +
                          dir,
                      }
                    : { ok: true },
                );
              },
            );
            return;
          }
        }
        if (req.method !== "GET")
          return send(res, 403, { error: "不支持的操作" });
        if (p === "/state") {
          const { users } = await trial("status");
          return send(res, 200, {
            lan,
            stale: startedDay !== businessDay(),
            ready: Object.values(users).filter((o) => o?.available).length,
            tools: fs.existsSync(wxcli),
          });
        }
        if (p.startsWith("/admin/"))
          return finiteFile(
            path.join(LOCAL, "admin"),
            p.slice(7) || "index.html",
            res,
          );
        return finiteFile(base, p.slice(1) || "index.html", res);
      }
      if (req.method !== "GET") return send(res, 405, { error: "仅可读取" });
      const file = path.extname(p) ? p.slice(1) : "index.html";
      return finiteFile(path.join(LOCAL, "web-" + role, "dist"), file, res);
    } catch {
      if (!res.headersSent)
        send(res, 503, { error: "验收服务暂时不可用，请重新启动" });
    }
  });
}
// The optional phone listener is restricted to the local test client. It never
// serves the desktop dashboard, administrative API or downloadable builds.
const phone = require("./phone.cjs");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const lan = process.argv[2] || "";
  if (lan && !require("./network.cjs").addresses().includes(lan))
    throw Error("请选择 Mac 的局域网地址");
  api = spawn(process.execPath, [path.join(__dirname, "server.cjs")], {
    cwd: LOCAL,
    env: apiEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
  api.on("exit", () => {
    process.exit(stopping ? 0 : 1);
  });
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  let live = false;
  for (let i = 0; i < 160; i++) {
    try {
      await trial("status");
      live = true;
      break;
    } catch {
      await pause(250);
    }
  }
  if (!live) throw Error("本地 API 启动失败");
  if (lan) await listen(phone(lan), PORTS.lan, lan);
  for (const role of ["teacher", "parent", "home"])
    await listen(localWeb(role, lan), PORTS[role]);
  console.log("本地验收已启动 " + url("home"));
}
if (require.main === module)
  main().catch((err) => {
    console.error(err.message);
    stop();
  });
