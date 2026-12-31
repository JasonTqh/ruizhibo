// 此模块只注入独立的验收副本。切换账号时不触碰真实微信登录、邀请和离店缓存。
import Taro from "@tarojs/taro";
import { API_BASE_URL, LOCAL_TRIAL_KEY, ROLE } from "./config";

const prefix = "local-trial:" + ROLE + ":";
const tokenKey = prefix + "token";
const bindingKey = prefix + "binding";
const labelKey = prefix + "label";
const proofKey = prefix + "proof";
export const invitationKey = prefix + "invite";
const home = "/pages/home/index";
const selector = "/pages/local-trial/index";
let generation = 0;
let returning = false;
// Only the desktop trial dashboard can arm one of these scenarios.
let scenario = "";
export function simulateNetwork(mode: string) {
  scenario = mode;
}

export function currentLabel() {
  return Taro.getStorageSync(labelKey) || "测试账号";
}

function clearSession() {
  ++generation;
  for (const key of [
    tokenKey,
    bindingKey,
    invitationKey,
    proofKey,
    labelKey,
    prefix + "target",
    prefix + "child",
  ])
    Taro.removeStorageSync(key);
}

export async function switchIdentity() {
  if (returning) return;
  returning = true;
  try {
    clearSession();
    await Taro.reLaunch({ url: selector });
  } finally {
    returning = false;
  }
}

type Options = Partial<
  Pick<Taro.request.Option, "timeout" | "method" | "data" | "header">
>;

async function call(path: string, options: Options = {}, token?: string) {
  if (!path.startsWith("/") || path.includes("://"))
    throw Error("本地测试路径无效");
  const previous = generation;
  const mode = scenario;
  if (
    (mode === "registration" && path === "/auth/teacher-registration-config") ||
    (mode === "study" && path.startsWith("/teacher/training/")) ||
    (mode === "academy" && path === "/teacher/training/home")
  ) {
    throw Error("本地模拟断网，请在验收清单恢复连接后重试");
  }
  const result = await Taro.request({
    method: options.method ?? "GET",
    timeout: options.timeout ?? 15000,
    data: options.data,
    url: API_BASE_URL + path,
    header: {
      "Content-Type": "application/json",
      ...options.header,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      "X-Local-Trial-Key": LOCAL_TRIAL_KEY,
    },
  });
  if (previous !== generation) throw Error("测试身份已切换");
  if (result.statusCode === 401 && token) {
    if (Taro.getStorageSync(tokenKey) === token) await switchIdentity();
    throw Error("登录已失效，请重新选择身份");
  }
  if (
    result.statusCode < 200 ||
    result.statusCode >= 300 ||
    result.data?.data === undefined
  ) {
    const message = result.data?.error?.message || result.data?.message;
    const error = new Error(
      Array.isArray(message)
        ? message.join("；")
        : message || "本地请求失败，请确认服务已启动",
    );
    throw Object.assign(error, { statusCode: result.statusCode });
  }
  if (
    mode === "checkout" &&
    options.method === "POST" &&
    /^\/teacher\/pickup\/students\/[^/]+\/left$/.test(path)
  ) {
    // The local API committed the handoff. Drop only the response to the client.
    throw Error("模拟离店回执丢失");
  }
  return result.data.data;
}

export async function selectIdentity(identity: string, label: string) {
  clearSession();
  const result = await call("/local-trial/session", {
    method: "POST",
    data: { identity },
  });
  if (identity === "register" && ROLE === "teacher") {
    if (!result.bindingToken || !/^[a-f0-9]{32}$/.test(result.invitationToken))
      throw Error("测试邀请无效，请重新选择");
    Taro.setStorageSync(bindingKey, result.bindingToken);
    Taro.setStorageSync(invitationKey, result.invitationToken);
    await Taro.reLaunch({ url: "/pages/login/index" });
    return;
  }
  if (!result.token || result.user?.role !== ROLE)
    throw Error("账号与当前测试端不匹配");
  Taro.setStorageSync(labelKey, result.user.name || label);
  Taro.setStorageSync(tokenKey, result.token);
  await Taro.reLaunch({ url: home });
}

async function request(path: string, options?: Options) {
  const token = Taro.getStorageSync(tokenKey);
  if (!token) {
    await switchIdentity();
    throw Error("请先选择测试身份");
  }
  return call(path, options, token);
}

export { request as teacherRequest, request as parentRequest };

export function hasTeacherBindingToken() {
  return Boolean(Taro.getStorageSync(bindingKey));
}

export function teacherRegistrationConfig() {
  return call("/auth/teacher-registration-config");
}

export async function registerTeacher(
  phoneCode: string,
  invitationToken: string,
  name: string,
) {
  if (
    !hasTeacherBindingToken() ||
    invitationToken !== Taro.getStorageSync(invitationKey)
  )
    throw Error("请先选择未注册新员工");
  let registrationToken = Taro.getStorageSync(proofKey);
  if (!registrationToken) {
    const verified = await call("/auth/teacher-registration-phone", {
      method: "POST",
      data: { bindingToken: Taro.getStorageSync(bindingKey), phoneCode },
    });
    registrationToken = verified.registrationToken;
    if (!registrationToken) throw Error("未取得本地注册凭证");
    Taro.setStorageSync(proofKey, registrationToken);
  }
  try {
    const result = await call("/auth/teacher-register", {
      method: "POST",
      data: { registrationToken, invitationToken, name },
    });
    if (!result.token) throw Error("未取得本地教师登录凭证");
    clearSession();
    Taro.setStorageSync(labelKey, name);
    Taro.setStorageSync(tokenKey, result.token);
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 401)
      Taro.removeStorageSync(proofKey);
    throw error;
  }
}
