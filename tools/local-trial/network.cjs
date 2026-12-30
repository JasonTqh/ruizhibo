const os = require("node:os");
const net = require("node:net");
const { url, control } = require("./settings.cjs");
function addresses() {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => /^en\d+$/.test(name))
    .flatMap(([, items]) => items)
    .filter(
      (i) =>
        i.family === "IPv4" &&
        !i.internal &&
        /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(i.address),
    )
    .map((i) => i.address);
}
async function query(command) {
  try {
    const r = await fetch(url("home") + "/_" + command, {
      method: "POST",
      headers: { "x-trial-control": control },
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
function available(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}
module.exports = { available, addresses, query };
