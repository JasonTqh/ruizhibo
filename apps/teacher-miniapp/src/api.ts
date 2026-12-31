// @ts-nocheck
import Taro from "@tarojs/taro";
import { API_BASE_URL, AUTH_MODE } from "./config";

const TOKEN_KEY = `teacherToken:${AUTH_MODE}`;
const BINDING_TOKEN_KEY = "teacherWechatBindingToken";
const LOGIN_PAGE = "pages/login/index";

export async function teacherLogin() {
  if (AUTH_MODE === "dev") return devLogin();

  try {
    return await wechatLogin();
  } catch (error) {
    if (currentRoute() !== LOGIN_PAGE) {
      await Taro.reLaunch({ url: `/${LOGIN_PAGE}` });
    }
    throw error;
  }
}

async function wechatLogin() {
  const login = await Taro.login();
  if (!login.code) throw new Error("未获取到微信登录凭证，请重试");
  const result = await publicRequest("/auth/wechat-login", {
    method: "POST",
    data: { code: login.code, role: "teacher" },
  });
  if (result.status === "authenticated") {
    saveToken(result.token);
    Taro.removeStorageSync(BINDING_TOKEN_KEY);
    Taro.removeStorageSync("teacherRegistrationProof");
    Taro.removeStorageSync("teacherInvitation");
    return result.token;
  }
  if (result.status === "binding_required" && result.bindingToken) {
    Taro.setStorageSync(BINDING_TOKEN_KEY, result.bindingToken);
    throw new Error("请先绑定教师手机号");
  }
  throw new Error("微信登录状态无效，请重试");
}

export async function bindTeacherWechatPhone(phoneCode) {
  const bindingToken = Taro.getStorageSync(BINDING_TOKEN_KEY);
  if (!bindingToken) throw new Error("绑定凭证已失效，请重新登录");
  const result = await publicRequest("/auth/bind-phone", {
    method: "POST",
    data: { bindingToken, phoneCode, role: "teacher" },
  });
  if (result.status !== "authenticated" || !result.token) {
    throw new Error("手机号绑定失败，请重试");
  }
  saveToken(result.token);
  Taro.removeStorageSync(BINDING_TOKEN_KEY);
  Taro.removeStorageSync("teacherRegistrationProof");
  Taro.removeStorageSync("teacherInvitation");
  return result;
}

export async function teacherRegistrationConfig() {
  return publicRequest("/auth/teacher-registration-config", {
    method: "GET",
    timeout: 15000,
  });
}
export async function registerTeacher(phoneCode, invitationToken, name) {
  let registrationToken = Taro.getStorageSync("teacherRegistrationProof");
  if (!registrationToken) {
    const verified = await publicRequest("/auth/teacher-registration-phone", {
      method: "POST",
      data: {
        bindingToken: Taro.getStorageSync(BINDING_TOKEN_KEY),
        phoneCode,
      },
    });
    registrationToken = verified.registrationToken;
    Taro.setStorageSync("teacherRegistrationProof", registrationToken);
  }
  let result;
  try {
    result = await publicRequest("/auth/teacher-register", {
      method: "POST",
      data: { registrationToken, invitationToken, name },
    });
  } catch (error) {
    if (error.statusCode === 401)
      Taro.removeStorageSync("teacherRegistrationProof");
    throw error;
  }
  saveToken(result.token);
  Taro.removeStorageSync(BINDING_TOKEN_KEY);
  Taro.removeStorageSync("teacherRegistrationProof");
  Taro.removeStorageSync("teacherInvitation");
  return result;
}

export function hasTeacherBindingToken() {
  return Boolean(Taro.getStorageSync(BINDING_TOKEN_KEY));
}

export function resetTeacherWechatLogin() {
  Taro.removeStorageSync("teacherRegistrationProof");
  Taro.removeStorageSync(BINDING_TOKEN_KEY);
  Taro.removeStorageSync(TOKEN_KEY);
}

export async function teacherRequest(path, options = {}) {
  let token = Taro.getStorageSync(TOKEN_KEY);
  if (!token) token = await teacherLogin();

  let response = await request(path, options, token);
  if (response.statusCode === 401) {
    Taro.removeStorageSync(TOKEN_KEY);
    token = await teacherLogin();
    response = await request(path, options, token);
  }
  return responseData(response, `请求失败：${response.statusCode}`);
}

async function devLogin() {
  const result = await publicRequest("/auth/dev-login", {
    method: "POST",
    data: { role: "teacher", phone: "13800000001" },
  });
  saveToken(result.token);
  return result.token;
}

async function publicRequest(path, options) {
  const response = await Taro.request({
    url: `${API_BASE_URL}${path}`,
    ...options,
    header: { "Content-Type": "application/json", ...options.header },
  });
  return responseData(response, `登录失败：${response.statusCode}`);
}

function request(path, options, token) {
  return Taro.request({
    url: `${API_BASE_URL}${path}`,
    method: "GET",
    ...options,
    header: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...options.header,
    },
  });
}

function responseData(response, fallback) {
  if (response.statusCode >= 400) {
    const error = new Error(apiErrorMessage(response, fallback));
    error.statusCode = response.statusCode;
    throw error;
  }
  if (!response.data || response.data.data === undefined) {
    throw new Error("接口返回格式不正确");
  }
  return response.data.data;
}

function saveToken(token) {
  if (!token) throw new Error("登录接口未返回访问令牌");
  Taro.setStorageSync(TOKEN_KEY, token);
}

function currentRoute() {
  const pages = Taro.getCurrentPages();
  return pages[pages.length - 1]?.route || "";
}

function apiErrorMessage(response, fallback) {
  const message =
    response &&
    response.data &&
    (response.data.message || response.data.error?.message);
  return Array.isArray(message) ? message.join("；") : message || fallback;
}
