import React from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import "./onboarding.scss";

const h = React.createElement;
type Assignment = {
  id: string;
  scope: string;
  type: string;
  active: boolean;
  status: string;
  courses: { id: string; status: string; snapshot: { courseName: string } }[];
};
type Props = {
  name: string;
  state: {
    onboarding?: { stage: string; qualifiedAssignmentId?: string | null };
    assignments?: Assignment[];
  };
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onOpenAcademy: () => void;
};

export default function OnboardingWelcome({
  name,
  state,
  loading,
  error,
  onRefresh,
  onOpenAcademy,
}: Props) {
  const stage = state.onboarding?.stage;
  const qualified = stage === "qualified";
  const assignments = state.assignments || [];
  const assignment =
    (qualified
      ? assignments.find(
          (item) => item.id === state.onboarding?.qualifiedAssignmentId,
        )
      : assignments.find(
          (item) => item.active && item.type === "onboarding",
        )) ??
    // 旧接口没有 active 和 type，只沿用原有进度显示，不直接启动学习。
    assignments.find(
      (item) =>
        item.active == null &&
        item.type == null &&
        item.status !== "terminated",
    );
  const completed =
    assignment?.courses.filter((course) => course.status === "completed")
      .length || 0;
  const total = assignment?.courses.length || 0;
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const restricted =
    stage === "suspended" || stage === "withdrawn" || stage === "on_duty";
  const frozen = assignment?.status === "frozen";
  const current = assignment?.courses.find(
    (course) => !["completed", "exempted"].includes(course.status),
  );
  const canLearn =
    stage === "training" &&
    assignment?.active &&
    ["pending", "in_progress"].includes(assignment.status) &&
    current &&
    ["available", "in_progress"].includes(current.status);
  const pending =
    !restricted &&
    !frozen &&
    !qualified &&
    (current?.status === "awaiting_practical"
      ? "实操待负责人确认"
      : current?.status === "awaiting_safety"
        ? "待安全确认"
        : null);
  const courseTitle = current?.snapshot?.courseName || "当前课程";
  const learnLabel =
    current?.status === "in_progress"
      ? "继续学习"
      : completed
        ? "开始下一课"
        : "开始第一课";
  const status =
    stage === "on_duty"
      ? "上岗资格待确认"
      : stage === "suspended"
        ? "上岗已暂停"
        : stage === "withdrawn"
          ? "入职已终止"
          : qualified
            ? "培训已合格"
            : frozen
              ? "培训已冻结"
              : assignment
                ? "岗前培训中"
                : "等待培训安排";
  const title = restricted
    ? "请联系管理员确认后续安排"
    : qualified
      ? "准备好，迎接你的新岗位"
      : "从这里开启你的教师之旅";
  const copy =
    stage === "on_duty"
      ? "当前上岗资格需要复核，请联系管理员确认培训或安全资格状态。"
      : restricted
        ? "你可以查看本人的培训记录，后续安排请联系管理员。"
        : qualified
          ? "培训已合格，等待管理员分配校区、班级和岗位。"
          : frozen
            ? "当前培训暂时冻结，请联系管理员确认恢复学习的安排。"
            : assignment
              ? "先完成总部岗前培训，一步步做好上岗准备。"
              : "管理员正在为你安排总部培训，稍后可刷新查看。";
  // 实操穿插在各门课程中，等待第四门实操不代表已完成七门课。
  const currentStep = qualified ? 2 : 0;

  return h(
    View,
    { className: "teacher-home onboarding-home" },
    h(
      View,
      { className: "home-topbar" },
      h(
        View,
        null,
        h(Text, { className: "home-brand" }, "锐之博托管企业端"),
        h(Text, { className: "home-page-title" }, "入职与培训"),
      ),
      h(
        Button,
        {
          className: "onboarding-refresh",
          onClick: onRefresh,
          disabled: loading,
          loading,
        },
        loading ? "刷新中" : "刷新状态",
      ),
    ),
    error
      ? h(
          View,
          { className: "home-error", role: "alert" },
          h(Text, null, error),
          h(
            Text,
            { className: "home-error__retry", onClick: onRefresh },
            "重试",
          ),
        )
      : null,
    h(
      View,
      {
        className: `greeting-card onboarding-hero${restricted ? " onboarding-hero--restricted" : ""}`,
      },
      h(
        View,
        { className: "greeting-card__copy" },
        h(Text, { className: "onboarding-status" }, status),
        h(
          Text,
          { className: "onboarding-greeting" },
          `${name || "老师"}，${restricted ? "你好" : "欢迎加入锐之博"}`,
        ),
        h(Text, { className: "greeting-card__title onboarding-title" }, title),
        h(Text, { className: "onboarding-copy" }, copy),
      ),
      h(Text, { className: "greeting-card__mark" }, "RZB"),
    ),
    h(
      View,
      { className: "onboarding-card onboarding-learning" },
      h(
        View,
        { className: "onboarding-heading" },
        h(Text, { className: "onboarding-heading__title" }, "我的岗前培训"),
        h(
          Text,
          { className: "onboarding-tag" },
          !assignment
            ? "待安排"
            : assignment.scope === "campus"
              ? "校区培训"
              : "总部统一培训",
        ),
      ),
      h(
        View,
        { className: "onboarding-progress-meta" },
        h(
          View,
          null,
          h(
            Text,
            { className: "onboarding-progress-value" },
            total ? String(completed) : "—",
          ),
          h(
            Text,
            { className: "onboarding-progress-unit" },
            total ? ` / ${total} 门已完成` : "等待布置课程",
          ),
        ),
        h(
          Text,
          { className: "onboarding-progress-percent" },
          total ? `${percent}%` : "待安排",
        ),
      ),
      h(
        View,
        { className: "onboarding-progress-track" },
        h(View, {
          className: "onboarding-progress-fill",
          style: { width: `${percent}%` },
        }),
      ),
      h(
        Text,
        { className: "onboarding-learning-copy" },
        qualified
          ? "课程学习已完成，请等待管理员安排岗位。"
          : restricted
            ? "当前记录仅供查看，请联系管理员了解后续安排。"
            : frozen
              ? "培训冻结期间暂不可学习，请联系管理员。"
              : total
                ? "按顺序完成课程学习，并完成相应实操与安全确认。"
                : "培训任务布置后，你可以在这里查看学习进度。",
      ),
      pending
        ? h(
            View,
            { className: "onboarding-pending" },
            h(
              Text,
              { className: "onboarding-pending__title" },
              `${courseTitle} · ${pending}`,
            ),
            h(Text, null, "请等待授权负责人确认，可在教师学院查看检查结果。"),
          )
        : null,
      h(
        Button,
        {
          className: "onboarding-primary",
          onClick: () =>
            canLearn && current
              ? Taro.navigateTo({
                  url: `/pages/training-course/index?id=${encodeURIComponent(current.id)}`,
                })
              : onOpenAcademy(),
        },
        h(
          Text,
          null,
          canLearn
            ? `${learnLabel} · ${courseTitle}`
            : qualified
              ? "查看培训结果"
              : restricted || frozen
                ? "查看培训记录"
                : total
                  ? "进入教师学院"
                  : "查看教师学院",
        ),
        h(Text, { className: "onboarding-primary__arrow" }, "›"),
      ),
    ),
    h(
      View,
      { className: "onboarding-card onboarding-path" },
      h(
        View,
        { className: "onboarding-heading" },
        h(Text, { className: "onboarding-heading__title" }, "你的入职路径"),
        canLearn
          ? h(
              Button,
              { className: "onboarding-academy", onClick: onOpenAcademy },
              "进入教师学院 ›",
            )
          : null,
      ),
      ...[
        [
          assignment?.scope === "campus" ? "校区课程学习" : "总部课程学习",
          "完成七门岗前课程，了解带班与教学要求。",
        ],
        [
          "实操与安全确认",
          pending
            ? `${courseTitle} · ${pending}`
            : "按课程完成实操检查，最后取得安全确认。",
        ],
        ["安排岗位，正式上岗", "管理员分配校区和班级后，开启日常工作。"],
      ].map(([label, description], index) =>
        h(
          View,
          {
            key: label,
            className: `onboarding-step${!restricted && index === currentStep ? " onboarding-step--current" : ""}${!restricted && index < currentStep ? " onboarding-step--done" : ""}`,
          },
          h(
            View,
            { className: "onboarding-step__rail" },
            h(
              Text,
              { className: "onboarding-step__number" },
              !restricted && index < currentStep ? "✓" : String(index + 1),
            ),
            index < 2 ? h(View, { className: "onboarding-step__line" }) : null,
          ),
          h(
            View,
            { className: "onboarding-step__body" },
            h(
              View,
              { className: "onboarding-heading" },
              h(Text, { className: "onboarding-step__title" }, label),
              !restricted && index === currentStep
                ? h(
                    Text,
                    { className: "onboarding-step__status" },
                    qualified
                      ? "待安排"
                      : frozen
                        ? "待恢复"
                        : !total
                          ? "待开始"
                          : pending
                            ? "学习中"
                            : "当前阶段",
                  )
                : null,
            ),
            h(Text, { className: "onboarding-step__copy" }, description),
          ),
        ),
      ),
    ),
    h(
      Text,
      { className: "onboarding-footnote" },
      "当前仅开放本人培训。培训合格并安排岗位后，将解锁工作台。",
    ),
  );
}
