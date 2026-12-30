import assert from "node:assert/strict";
import test from "node:test";
import { AuthService } from "./auth.service";

test("trial and development codes work before a formal page release and retain the response MIME", async () => {
  const originalFetch = globalThis.fetch;
  const originalVersion = process.env.WECHAT_TEACHER_CODE_ENV;
  const service = new AuthService({} as never, {} as never, {} as never, {} as never);
  (service as unknown as { wechatAccessToken: () => Promise<string> }).wechatAccessToken = async () => "test-token";
  let payload: Record<string, unknown> = {};
  globalThis.fetch = async (_url, init) => {
    payload = JSON.parse(String(init?.body));
    return new Response(new Uint8Array([255, 216, 255, 217]), { headers: { "content-type": "image/jpeg" } });
  };
  try {
    for (const version of ["trial", "develop"]) {
      process.env.WECHAT_TEACHER_CODE_ENV = version;
      const image = await service.teacherInvitationQr("a".repeat(32));
      assert.equal(payload.check_path, false);
      assert.equal(payload.env_version, version);
      assert.equal(payload.page, "pages/login/index");
      assert.equal(image, "data:image/jpeg;base64,/9j/2Q==");
    }
    process.env.WECHAT_TEACHER_CODE_ENV = "release";
    await service.teacherInvitationQr("a".repeat(32));
    assert.equal(payload.check_path, true);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalVersion === undefined) delete process.env.WECHAT_TEACHER_CODE_ENV;
    else process.env.WECHAT_TEACHER_CODE_ENV = originalVersion;
  }
});
