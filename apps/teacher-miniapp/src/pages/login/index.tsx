// @ts-nocheck
import React, { useRef, useState } from "react";
import { Button, Input, Text, View } from "@tarojs/components";
import Taro, { useDidShow, useLoad } from "@tarojs/taro";
import {
  bindTeacherWechatPhone,
  registerTeacher,
  teacherRegistrationConfig,
  hasTeacherBindingToken,
  resetTeacherWechatLogin,
  teacherLogin,
} from "../../api";
import "./index.scss";

const h = React.createElement;

export default function TeacherLoginPage() {
  const [bindingRequired, setBindingRequired] = useState(
    hasTeacherBindingToken(),
  );
  const [invitation, setInvitation] = useState(
    Taro.getStorageSync("teacherInvitation") || "",
  );
  const [registration, setRegistration] = useState("loading");
  const checking = useRef(false);
  const [name, setName] = useState("");
  async function checkRegistration() {
    if (checking.current) return;
    checking.current = true;
    setRegistration("loading");
    try {
      const { enabled } = await teacherRegistrationConfig();
      setRegistration(
        enabled === true ? "open" : enabled === false ? "closed" : "failed",
      );
    } catch {
      setRegistration("failed");
    } finally {
      checking.current = false;
    }
  }
  useLoad((query) => {
    let token = query.invite || query.scene || "";
    try {
      token = decodeURIComponent(token);
    } catch {
      token = "";
    }
    if (/^[a-f0-9]{32}$/.test(token)) {
      setInvitation(token);
      Taro.setStorageSync("teacherInvitation", token);
    }
    if (token || invitation) void checkRegistration();
  });
  const registering = !!invitation && registration === "open";
  const waitingForConfig =
    !!invitation && ["loading", "failed"].includes(registration);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function login() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      await teacherLogin();
      await Taro.reLaunch({ url: "/pages/home/index" });
    } catch (loginError) {
      setBindingRequired(hasTeacherBindingToken());
      if (!hasTeacherBindingToken()) setError(errorMessage(loginError));
    } finally {
      setLoading(false);
    }
  }

  async function bindPhone(event) {
    if (loading || waitingForConfig) return;
    if (registering && name.trim().length < 2) {
      setError("请先填写真实姓名");
      return;
    }
    const phoneCode = event.detail?.code;
    if (!phoneCode) {
      setError("需要授权微信绑定手机号后才能进入锐之博托管企业端");
      return;
    }
    setLoading(true);
    setError("");
    try {
      if (registering)
        await registerTeacher(phoneCode, invitation, name.trim());
      else await bindTeacherWechatPhone(phoneCode);
      await Taro.reLaunch({ url: "/pages/home/index" });
    } catch (bindError) {
      setError(errorMessage(bindError, "手机号绑定失败，请重试"));
    } finally {
      setLoading(false);
    }
  }

  async function restartLogin() {
    resetTeacherWechatLogin();
    setBindingRequired(false);
    await login();
  }

  useDidShow(() => {
    if (!hasTeacherBindingToken()) login();
  });

  return h(
    View,
    { className: "auth-page" },
    h(
      View,
      { className: "auth-card" },
      h(Text, { className: "auth-mark" }, "RZB"),
      h(Text, { className: "auth-title" }, "锐之博托管企业端"),
      h(
        Text,
        { className: "auth-description" },
        waitingForConfig
          ? registration === "loading"
            ? "正在核验入职邀请的注册设置…"
            : "入职邀请已保留，请检查网络后重试。"
          : bindingRequired
            ? registering
              ? "欢迎加入锐之博。完成总部岗前培训后，由管理员安排岗位。"
              : "首次使用需要验证管理员预留的教师手机号。"
            : "正在通过微信验证教师身份，请稍候。",
      ),
      invitation && registration === "closed"
        ? h(
            Text,
            { className: "auth-help" },
            "自主注册暂未开放，已有教师可继续绑定手机号。",
          )
        : null,
      registering && bindingRequired
        ? h(Input, {
            className: "auth-name",
            placeholder: "请填写真实姓名",
            value: name,
            maxlength: 40,
            onInput: (event) => setName(event.detail.value),
          })
        : null,
      error ? h(Text, { className: "auth-error" }, error) : null,
      waitingForConfig
        ? registration === "failed"
          ? h(
              View,
              null,
              h(Text, { className: "auth-error" }, "暂时无法读取注册设置"),
              h(
                Button,
                { className: "auth-button", onClick: checkRegistration },
                "重新加载",
              ),
              h(
                Button,
                { className: "auth-retry", onClick: () => setInvitation("") },
                "已有教师账号，使用预留手机号绑定",
              ),
            )
          : null
        : bindingRequired
          ? h(
              Button,
              {
                className: "auth-button",
                type: "primary",
                openType: "getPhoneNumber",
                disabled: loading,
                onGetPhoneNumber: bindPhone,
              },
              loading
                ? "处理中…"
                : registering
                  ? "授权手机号并注册"
                  : "授权手机号并进入",
            )
          : h(
              Button,
              {
                className: "auth-button",
                type: "primary",
                loading,
                disabled: loading,
                onClick: login,
              },
              loading ? "登录中…" : "微信登录",
            ),
      bindingRequired && error && !waitingForConfig
        ? h(
            Button,
            {
              className: "auth-retry",
              disabled: loading,
              onClick: restartLogin,
            },
            "重新获取登录凭证",
          )
        : null,
      !waitingForConfig &&
        h(
          Text,
          { className: "auth-help" },
          error.includes("已绑定家长端")
            ? "小程序内不能切换微信账号。开发者工具请点击右上角账号头像退出，再使用教师微信扫码登录；真机请使用教师微信账号或另一台设备打开。"
            : registering
              ? "注册只获得培训身份，合格并经管理员安排岗位后开放工作台。"
              : "新教师请使用管理员提供的入职二维码；无法登录请联系管理员。",
        ),
    ),
  );
}

function errorMessage(error, fallback = "微信登录失败，请重试") {
  return error instanceof Error && error.message ? error.message : fallback;
}
