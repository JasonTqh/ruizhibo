// @ts-nocheck
import React, { useRef, useState } from "react";
import { Button, Picker, Text, View } from "@tarojs/components";
import Taro, { useDidHide, useDidShow } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { classLabel, summarizePickup } from "../../operation-summary";
import "./index.scss";
import OnboardingWelcome from "./onboarding";

const h = React.createElement;

const endpoints = {
  dashboard: "/teacher/dashboard",
  profile: "/me",
  conversations: "/teacher/conversations",
  pickup: "/teacher/pickup/today",
  training: "/teacher/training/home",
};

export default function HomePage() {
  const [onboarding, setOnboarding] = useState(null);
  const [sections, setSections] = useState({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [chosenClass, setChosenClass] = useState("");
  const generation = useRef(0);

  async function loadPart(key, version) {
    const update = (value) => {
      if (version === generation.current)
        setSections((previous) => ({ ...previous, [key]: value }));
    };
    update({ pending: true });
    try {
      const data = await teacherRequest(endpoints[key], { timeout: 15000 });
      update({ data });
    } catch (cause) {
      update({
        error: cause instanceof Error ? cause.message : "暂时无法加载",
      });
    }
  }

  async function load() {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    setOnboarding(null);
    setSections({});
    Taro.hideTabBar().catch(() => {});
    Taro.setNavigationBarTitle({ title: "正在确认身份" }).catch(() => {});
    try {
      const state = await teacherRequest("/teacher/onboarding/me", {
        timeout: 15000,
      });
      if (generation.current !== version) return;
      if (typeof state?.canAccessBusiness !== "boolean")
        throw Error("身份信息不完整，请重试");
      setOnboarding(state);
      Taro.setNavigationBarTitle({
        title: state.canAccessBusiness ? "工作台" : "入职与培训",
      }).catch(() => {});
      if (!state.canAccessBusiness) {
        setChosenClass("");
        await loadPart("profile", version);
        return;
      }
      Taro.showTabBar().catch(() => {});
      await Promise.all(
        Object.keys(endpoints).map((key) => loadPart(key, version)),
      );
    } catch (err) {
      if (generation.current === version)
        setError(err instanceof Error ? err.message : "身份核验失败");
    } finally {
      if (generation.current === version) setLoading(false);
    }
  }

  useDidShow(() => {
    void load();
  });
  useDidHide(() => {
    generation.current++;
  });
  const { dashboard, profile, conversations, pickup, training } =
    Object.fromEntries(
      Object.keys(endpoints).map((key) => [key, sections[key]?.data]),
    );
  const teacherName = profile?.name || "老师";
  const date = formatDate(dashboard?.date || pickup?.date);
  // 接送接口可能先返回，不能短暂按它的排序选中另一班。
  const classSource = dashboard ?? (sections.dashboard?.error ? pickup : null);
  const classes = classSource?.classes ?? [];
  const selected =
    classes.find((item) => item.id === chosenClass) ?? classes[0];
  const classId = selected?.id || "";
  const roster = pickup?.classes?.find((item) => item.id === classId);
  const summary = Array.isArray(roster?.students)
    ? summarizePickup(roster.students)
    : null;
  const workflow = selected?.workflow;
  // 会话按教师汇总。切班时不筛选未读数，也不向会话页传班级。
  const unread = (conversations || []).reduce(
    (n, item) => n + Number(item.unreadCount || 0),
    0,
  );
  function open(page) {
    if (!classId && page !== "messages") return;
    const suffix =
      page !== "messages" ? "?classId=" + encodeURIComponent(classId) : "";
    return Taro.navigateTo({ url: "/pages/" + page + "/index" + suffix });
  }
  function moduleStatus(key, label) {
    const part = sections[key];
    if (part?.error)
      return taskRow(label, part.error, "重新加载", "warning", () =>
        loadPart(key, generation.current),
      );
    if (!part || part.pending)
      return taskRow(label, "正在加载…", "", "info", undefined);
    return null;
  }
  function openWorkflow() {
    if (!classId) return;
    Taro.setStorageSync("teacherWorkflowTarget", { classId });
    Taro.switchTab({ url: "/pages/workflow/index" });
  }
  if (onboarding && !onboarding.canAccessBusiness) {
    return h(OnboardingWelcome, {
      name: teacherName,
      state: onboarding,
      loading,
      error: sections.profile?.error || error,
      onRefresh: load,
      onOpenAcademy: () => Taro.navigateTo({ url: "/pages/training/index" }),
    });
  }

  if (!onboarding) {
    return h(
      View,
      { className: "teacher-home onboarding-loading" },
      h(Text, { className: "home-brand" }, "锐之博托管企业端"),
      h(
        Text,
        { className: "home-page-title" },
        loading ? "正在确认你的身份…" : "暂时无法加载",
      ),
      h(
        Text,
        { className: "onboarding-footnote" },
        loading
          ? "正在获取入职与培训安排，请稍候。"
          : error || "请检查网络后重试。",
      ),
      !loading
        ? h(
            Button,
            { className: "onboarding-primary", onClick: load },
            "重新加载",
          )
        : null,
    );
  }

  const studentCount = summary?.total ?? selected?._count?.students;
  const className = selected
    ? selected.name
    : classSource
      ? "暂无负责班级"
      : sections.dashboard?.error && sections.pickup?.error
        ? "班级加载失败"
        : "正在加载班级…";
  const classTitle = h(
    Text,
    { className: "home-class__name" },
    className,
    classes.length > 1 ? " ▾" : "",
  );
  const messageError = sections.conversations?.error;
  const followUps = workflow?.pendingFollowUps || 0;
  const statuses = [
    moduleStatus("profile", "个人信息"),
    moduleStatus("pickup", "安全接送"),
    moduleStatus("dashboard", "班级与流程") ||
      (selected &&
        taskRow(
          "流程打卡",
          workflowDescription(workflow),
          followUps ? followUps + " 条异常待跟进" : "查看流程",
          followUps ? "warning" : "info",
          openWorkflow,
        )),
  ].filter(Boolean);
  const academyStatus = moduleStatus("training", "教师学院");

  return h(
    View,
    { className: "teacher-home" },
    h(
      View,
      { className: "home-topbar" },
      h(
        View,
        null,
        h(Text, { className: "home-brand" }, "锐之博托管企业端"),
        h(Text, { className: "home-page-title" }, "工作台"),
      ),
      h(
        View,
        {
          className: `refresh-chip${loading ? " refresh-chip--loading" : ""}`,
          role: "button",
          onClick: () => !loading && load(),
        },
        h(Text, { className: "refresh-chip__icon" }, "↻"),
        h(Text, null, loading ? "加载中" : "刷新"),
      ),
    ),
    h(
      View,
      { className: "home-class" },
      h(
        View,
        { className: "home-class__line" },
        h(
          Text,
          { className: "home-class__teacher" },
          [teacherName, selected?.campus?.name].filter(Boolean).join(" · "),
        ),
        h(Text, { className: "home-class__date" }, date),
      ),
      h(
        View,
        { className: "home-class__line home-class__heading" },
        classes.length > 1
          ? h(
              Picker,
              {
                className: "home-class__picker",
                mode: "selector",
                range: classes.map(classLabel),
                value: classes.indexOf(selected),
                onChange: (event) => {
                  const next = classes[Number(event.detail.value)];
                  if (next) setChosenClass(next.id);
                },
              },
              classTitle,
            )
          : classTitle,
        studentCount != null
          ? h(
              Text,
              { className: "home-class__size" },
              "本班在读 " + studentCount + " 人",
            )
          : null,
      ),
      summary
        ? pickupStrip(summary, () => open("pickup"))
        : selected && pickup
          ? h(
              View,
              { className: "home-class__retry", role: "button", onClick: load },
              "接送名单与班级不一致，点此刷新",
            )
          : null,
    ),
    statuses.length ? h(View, { className: "task-card" }, ...statuses) : null,
    selected
      ? h(
          View,
          { className: "home-tools" },
          h(Text, { className: "home-section-heading" }, "常用功能"),
          h(
            View,
            { className: "home-shortcuts" },
            shortcut("roster", "班级名册", "本班 · 含提醒", () =>
              open("roster"),
            ),
            shortcut("notices", "家长通知", "本班发布", () => open("notices")),
            shortcut(
              "messages",
              "家长消息",
              messageError
                ? "加载失败 · 重新加载"
                : conversations
                  ? "全部负责班级"
                  : "正在加载…",
              messageError
                ? () => loadPart("conversations", generation.current)
                : () => open("messages"),
              unread,
            ),
          ),
        )
      : null,
    academyStatus ? h(View, { className: "task-card" }, academyStatus) : null,
    training?.enabled
      ? h(
          View,
          {
            className: "academy-card",
            role: "button",
            onClick: () => Taro.navigateTo({ url: "/pages/training/index" }),
          },
          homeIcon("training"),
          h(
            View,
            { className: "academy-card__main" },
            h(Text, { className: "academy-card__title" }, "教师学院"),
            h(
              Text,
              { className: "academy-card__meta" },
              training.assignment
                ? training.assignment.currentCourse?.name || "查看我的培训"
                : "进入课程资料库",
              training.assignment
                ? ` · ${training.assignment.completedCourses}/${training.assignment.totalCourses} 门 · ${training.assignment.progressPercent}%${training.assignment.deadlineStatus === "overdue" ? " · 已逾期" : training.assignment.deadlineStatus === "due_soon" ? " · 即将到期" : ""}`
                : ` · ${training.libraryCount || 0} 门课程可查阅`,
            ),
          ),
          training.unreadNotifications
            ? h(
                Text,
                { className: "academy-card__badge" },
                training.unreadNotifications,
              )
            : h(Text, { className: "academy-card__arrow" }, "›"),
        )
      : null,
  );
}

function pickupStrip(summary, onClick) {
  const counters = [
    ["在店", summary.inCare],
    ["在途", summary.pickedUp],
    ["待接", summary.waiting],
    ["请假", summary.absent],
    ["离店", summary.left],
  ];
  return h(
    View,
    { className: "home-pickup", role: "button", onClick },
    h(
      View,
      { className: "home-pickup__row" },
      ...counters.map(([label, value]) =>
        h(
          View,
          { key: label, className: "home-pickup__stat" },
          h(Text, { className: "home-pickup__value" }, value),
          h(Text, { className: "home-pickup__label" }, label),
        ),
      ),
      h(Text, { className: "home-pickup__link" }, "安全接送 ›"),
    ),
    summary.unresolved
      ? h(
          Text,
          { className: "home-pickup__alert" },
          summary.unresolved + " 项接送异常待处理 ›",
        )
      : summary.complete
        ? h(Text, { className: "home-pickup__note" }, "今日接送已完成")
        : !summary.total
          ? h(Text, { className: "home-pickup__note" }, "班内暂无在读学生")
          : null,
  );
}

function workflowDescription(workflow) {
  if (!workflow) return "今日流程尚未开始";
  if (!workflow.stepCount) return "暂无流程安排";
  // 首页接口只提供全天的环节数，不能据此推断当前时段。
  return workflow.uncheckedStepCount
    ? "全天还有 " + workflow.uncheckedStepCount + " 个环节未打卡"
    : "全天环节已处理";
}

function homeIcon(name) {
  return h(View, { className: "home-icon home-icon--" + name });
}

function shortcut(name, title, scope, onClick, unread = 0) {
  return h(
    View,
    { className: "home-shortcut", role: "button", onClick },
    h(
      View,
      { className: "home-shortcut__icon" },
      homeIcon(name),
      unread > 0
        ? h(Text, { className: "home-unread" }, unread > 99 ? "99+" : unread)
        : null,
    ),
    h(Text, { className: "home-shortcut__title" }, title),
    h(Text, { className: "home-shortcut__scope" }, scope),
  );
}

function taskRow(title, description, status, tone, onClick) {
  return h(
    View,
    {
      key: title,
      className: "task-row",
      role: onClick ? "button" : undefined,
      onClick,
    },
    homeIcon(
      tone === "warning" ? "warning" : title === "流程打卡" ? "flow" : "sync",
    ),
    h(
      View,
      { className: "task-row__main" },
      h(Text, { className: "task-row__title" }, title),
      h(Text, { className: "task-row__description" }, description),
    ),
    status
      ? h(
          Text,
          { className: "task-row__status task-row__status--" + tone },
          status + " ›",
        )
      : null,
  );
}

function formatDate(value) {
  const date = value ? new Date(value) : new Date(Date.now() + 8 * 3600000);
  const weekdays = "日一二三四五六";
  return `${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日 · 周${weekdays[date.getUTCDay()]}`;
}
