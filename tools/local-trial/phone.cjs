// The optional phone listener never serves the dashboard, admin API or builds.
// Native Image and Video requests cannot add headers. Keep ordinary photo
// access separate from API sessions and from protected training signatures.
const http = require("node:http");
const { createHmac, timingSafeEqual } = require("node:crypto");

const photoPath =
  /^\/uploads\/(?:care|workflow|message|homework)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpe?g|gif|webp|png)$/i;
const trainingPath = /^\/api\/files\/training\/[a-zA-Z0-9_-]+\/content$/;

function photoAccess(key, origin) {
  return createHmac("sha256", key)
    .update("local-trial/photo-read/v1\n" + origin)
    .digest("base64url");
}

function same(expected, value) {
  if (typeof value !== "string" || value.length !== expected.length)
    return false;
  const bytes = Buffer.from(value);
  return (
    bytes.length === Buffer.byteLength(expected) &&
    timingSafeEqual(bytes, Buffer.from(expected))
  );
}

function permitsApi(method, path) {
  if (/^\/api\/(?:teacher|parent)(?:\/[a-zA-Z0-9_-]+)+$/.test(path))
    return ["GET", "POST", "PUT", "PATCH"].includes(method);
  if (method === "GET")
    return (
      path === "/api/me" ||
      path === "/api/auth/teacher-registration-config" ||
      /^\/api\/files\/training\/[a-zA-Z0-9_-]+\/access$/.test(path)
    );
  return (
    method === "POST" &&
    [
      "/api/local-trial/session",
      "/api/files",
      "/api/auth/teacher-registration-phone",
      "/api/auth/teacher-register",
    ].includes(path)
  );
}

function route(req, key, photo) {
  const [path] = req.url.split("?", 1);
  if (req.method === "GET" || req.method === "HEAD") {
    const query = req.url.slice(path.length + 1);
    if (photoPath.test(path)) {
      // Strip the trial-only credential before proxying to static storage.
      return same("trialPhoto=" + photo, query) ? { path, media: true } : null;
    }
    if (trainingPath.test(path)) {
      // Exact content route only. Keep the signed URL untouched, and let the
      // API validate actor, expiry, nonce and signature as it normally does.
      const params = new URLSearchParams(query);
      if (
        params.size !== 4 ||
        !["actorId", "expires", "nonce", "signature"].every((name) =>
          params.get(name),
        )
      )
        return null;
      return { path: req.url, media: true };
    }
  }
  if (
    !same(key, req.headers["x-local-trial-key"]) ||
    !permitsApi(req.method, path)
  )
    return null;
  return { path: req.url, media: false };
}

function failure(res, status) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end("{}");
}

function phone(lan, settings = require("./settings.cjs"), transport = http) {
  const { LOOP, PORTS, apiEnv } = settings;
  const host = lan + ":" + PORTS.lan;
  const key = apiEnv.LOCAL_TRIAL_KEY;
  const photo = photoAccess(key, "http://" + host);
  return transport.createServer((req, res) => {
    const target = req.headers.host === host && route(req, key, photo);
    if (!target) return failure(res, 403);
    const headers = { "x-local-trial-forwarded": "1" };
    if (!target.media) headers["x-local-trial-key"] = key;
    for (const h of target.media
      ? ["range"]
      : ["content-type", "content-length", "authorization"])
      if (req.headers[h]) headers[h] = req.headers[h];
    const upstream = transport.request(
      {
        hostname: LOOP,
        port: PORTS.api,
        method: req.method,
        path: target.path,
        headers,
      },
      (from) => {
        const responseHeaders = {
          "content-type": from.headers["content-type"] || "application/json",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        };
        for (const h of [
          "content-length",
          "accept-ranges",
          "content-range",
          "content-disposition",
        ])
          if (from.headers[h]) responseHeaders[h] = from.headers[h];
        res.writeHead(from.statusCode, responseHeaders);
        from.on("error", () => res.destroy());
        from.pipe(res);
      },
    );
    upstream.on("error", () => failure(res, 503));
    res.once("close", () => upstream.destroy());
    if (target.media) upstream.end();
    else req.pipe(upstream);
  });
}

module.exports = phone;
module.exports.photoPath = photoPath;
module.exports.photoAccess = photoAccess;
