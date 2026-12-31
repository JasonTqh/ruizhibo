const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const ts = require("typescript");
const { EventEmitter } = require("node:events");
const { clientConfig } = require("./miniapps/build.cjs");
const phone = require("./phone.cjs");

// Supply fake credentials and a memory-only transport. No settings file,
// network interfaces, sockets or PostgreSQL are required by these tests.
const lan = "192.168.10.8";
const host = lan + ":56174";
const origin = "http://" + host;
const key = "a".repeat(64);
const access = { "x-local-trial-key": key };
const image = "/uploads/message/12345678-abcd-4512-affa-123456789012.jpg";
const asset = "/api/files/training/asset_42";
const signed =
  asset + "/content?actorId=teacher&expires=999&nonce=abc&signature=example";
function resolve(url = origin) {
  const source = clientConfig("teacher", { base: url + "/api", key });
  const result = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText,
    { exports: result },
  );
  return result.resolveApiAssetUrl;
}
function proxy(url, method = "GET", headers = {}, response = {}) {
  const result = {};
  const http = {
    createServer: (fn) => fn,
    request(options, callback) {
      result.request = options;
      const upstream = Object.assign(new EventEmitter(), {
        end() {
          callback(
            Object.assign(new EventEmitter(), {
              statusCode: response.status || 200,
              headers: response.headers || {},
              pipe(res) {
                res.end("ok");
              },
            }),
          );
        },
      });
      return upstream;
    },
  };
  const handle = phone(
    lan,
    {
      LOOP: "127.0.0.1",
      PORTS: { api: 56171, lan: 56174 },
      apiEnv: { LOCAL_TRIAL_KEY: key },
    },
    http,
  );
  handle(
    {
      method,
      url,
      headers: { host, ...headers },
      pipe(out) {
        result.bodySent = true;
        out.end();
      },
    },
    Object.assign(new EventEmitter(), {
      writeHead(status, headers) {
        result.status = status;
        result.headers = headers;
      },
      end() {},
    }),
  );
  return result;
}

test("LAN photos use separate read access, scoped to approved uploads and stripped before proxying", () => {
  const absolute = resolve();
  for (const scene of ["care", "workflow", "message", "homework"]) {
    const file = image.replace("message", scene);
    const resolved = absolute(file);
    assert.equal(absolute(origin + file), resolved);
    assert.equal(absolute(resolved), resolved);
    assert(!resolved.includes(key));
    assert(resolved.startsWith(origin + file + "?trialPhoto="));
    for (const method of ["GET", "HEAD"]) {
      const { request, status } = proxy(resolved.slice(origin.length), method);
      assert.equal(status, 200);
      assert.equal(request.path, file);
      assert.equal(request.headers["x-local-trial-key"], undefined);
    }
    assert.equal(proxy(resolved.slice(origin.length), "POST").status, 403);
  }
  assert.equal(proxy(image, "GET", access).status, 403);
  assert.equal(proxy(image + "?trialPhoto=" + key).status, 403);
  const proof = absolute(image).split("?")[1];
  assert.equal(
    proxy(image.replace("message", "training-course") + "?" + proof).status,
    403,
  );
  assert.equal(proxy(image.replace(".jpg", ".pdf") + "?" + proof).status, 403);
  assert.equal(
    proxy("/api/me", "GET", { "x-local-trial-key": proof.split("=")[1] })
      .status,
    403,
  );
});

test("desktop and temporary files remain usable without LAN credentials", () => {
  const desktop = "http://127.0.0.1:56171";
  assert.equal(resolve(desktop)(image), desktop + image);
  const absolute = resolve();
  for (const path of [
    "wxfile://tmp/a",
    "http://tmp/example.jpg",
    "blob:abcdef",
    "data:image/png;base64,abc",
  ])
    assert.equal(absolute(path), path);
  assert.equal(absolute("http://tmp.invalid/x"), "");
  assert.equal(absolute("https://example.test/x"), "");
});

test("training playback preserves the signed URL, byte ranges, upstream errors and response lengths", () => {
  assert.equal(resolve()(signed), origin + signed);
  const headers = {
    "content-type": "video/mp4",
    "content-range": "bytes 50-74/100",
    "content-length": "25",
    "accept-ranges": "bytes",
  };
  const result = proxy(
    signed,
    "GET",
    { range: "bytes=50-74" },
    { status: 206, headers },
  );
  assert.equal(result.status, 206);
  assert.equal(result.request.headers.range, "bytes=50-74");
  assert.equal(result.request.path, signed);
  for (const [name, value] of Object.entries(headers))
    assert.equal(result.headers[name], value);
  assert.equal(proxy(signed, "GET", {}, { status: 403 }).status, 403);
  assert.equal(proxy(asset + "/content").status, 403);
  assert.equal(proxy(signed, "POST", access).status, 403);
  assert.equal(proxy(asset + "/access").status, 403);
  assert.equal(proxy(asset + "/access", "GET", access).status, 200);
});

test("keyed upload, invitation and business routes are distinct from desktop-only access", () => {
  const upload = proxy("/api/files", "POST", {
    ...access,
    "content-type": "application/json",
    "content-length": "512",
    authorization: "Bearer user",
  });
  assert(upload.bodySent);
  assert.equal(upload.request.headers.authorization, "Bearer user");
  assert.equal(upload.request.headers["content-length"], "512");
  assert.equal(upload.request.headers["x-local-trial-forwarded"], "1");
  assert.equal(upload.request.hostname, "127.0.0.1");
  for (const [verb, path] of [
    ["POST", "local-trial/session"],
    ["POST", "files"],
    ["GET", "me"],
    ["GET", "auth/teacher-registration-config"],
    ["POST", "auth/teacher-registration-phone"],
    ["POST", "auth/teacher-register"],
    ["GET", "parent/children"],
    ["PATCH", "teacher/homework-submissions/abc-42"],
    ["PUT", "teacher/students/abc/daily-report-note"],
    ["GET", "teacher/classes?q=%E7%94%B2"],
  ]) {
    assert.equal(proxy("/api/" + path, verb, access).status, 200, path);
    assert.equal(proxy("/api/" + path, verb).status, 403, path);
  }
  for (const path of [
    "admin/teachers",
    "local-trial/status",
    "auth/teacher-register-other",
    "auth/dev-login",
    "teacher/../admin",
    "parent/%2E%2E/admin",
    "files/training",
    "files/training/abc/content",
  ]) {
    for (const verb of ["POST", "GET"])
      assert.equal(proxy("/api/" + path, verb, access).status, 403, path);
  }
  assert.equal(
    proxy("/api/me", "GET", { ...access, host: "example.test" }).status,
    403,
  );
});
