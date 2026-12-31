// @ts-nocheck
import React, { useRef, useState } from "react";
import { Image, Picker, Text, View } from "@tarojs/components";
import Taro, {
  useDidShow,
  useLoad,
  usePullDownRefresh,
  useRouter,
} from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { resolveApiAssetUrl } from "../../config";
import { classLabel } from "../../operation-summary";
import "./index.scss";

const h = React.createElement;
const statusFilters = [
  ["", "全部状态"],
  ["waiting_pickup", "待接"],
  ["picked_up", "已接到"],
  ["in_care", "托管中"],
  ["left", "已离店"],
  ["absence", "请假 / 缺勤"],
];

export default function DailyReportPage() {
  const { params } = useRouter();
  const directStudent = useRef(params?.studentId || "");
  const [view, setView] = useState({
    date: todayKey(),
    classId: params?.classId || "",
    status: "",
    studentId: directStudent.current,
  });
  const viewRef = useRef(view);
  const { date, classId, status, studentId } = view;
  const [result, setResult] = useState({ items: [] });
  const [classOptions, setClassOptions] = useState([]);
  const [needsAttention, setNeedsAttention] = useState(
    params?.filter === "all" ? "all" : "",
  );
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latestRequest = useRef(0);
  const classesRequest = useRef(0);

  // Taro may deliver route parameters after the initial render.
  useLoad((options) => {
    if (options?.studentId) directStudent.current = options.studentId;
    if (options?.filter === "all") setNeedsAttention("all");
    viewRef.current = {
      ...viewRef.current,
      classId: options?.classId || viewRef.current.classId,
      studentId: directStudent.current,
    };
    setView(viewRef.current);
  });

  async function load(overrides = {}) {
    const request = ++latestRequest.current;
    const next = { ...viewRef.current, ...overrides };
    viewRef.current = next;
    setView(next);
    setLoading(true);
    setError("");
    setResult({ items: [] });
    setDetail(null);
    try {
      const query = ["date=" + encodeURIComponent(next.date)];
      if (next.studentId) {
        const report = await teacherRequest(
          "/teacher/students/" +
            encodeURIComponent(next.studentId) +
            "/daily-report?" +
            query[0],
        );
        if (request !== latestRequest.current) return;
        if (report?.student?.id !== next.studentId || report.date !== next.date)
          throw Error("学生或日期已变化，请刷新记录");
        // A past report can legitimately belong to the student's previous class.
        if (
          next.date === todayKey() &&
          next.classId &&
          report.class?.id !== next.classId
        )
          throw Error("学生班级已变化，请返回名册重新选择");
        setDetail(report);
      } else {
        if (next.classId)
          query.push("classId=" + encodeURIComponent(next.classId));
        if (next.status)
          query.push("status=" + encodeURIComponent(next.status));
        const data = await teacherRequest(
          "/teacher/daily-reports?" + query.join("&"),
        );
        if (request !== latestRequest.current) return;
        if (data.date !== next.date) throw Error("记录日期已变化，请刷新");
        setResult(data);
      }
    } catch (cause) {
      if (request === latestRequest.current)
        setError(errorMessage(cause, "托管记录加载失败"));
    } finally {
      if (request === latestRequest.current) {
        setLoading(false);
        Taro.stopPullDownRefresh();
      }
    }
  }

  useDidShow(() => {
    if (!directStudent.current) {
      const request = ++classesRequest.current;
      void teacherRequest("/teacher/classes")
        .then((items) => {
          if (classesRequest.current === request) setClassOptions(items);
        })
        .catch(() => {
          if (classesRequest.current === request) setClassOptions([]);
        });
    }
    void load();
  });
  usePullDownRefresh(() => load());

  function changeDate(value) {
    if (value === date) return;
    setNeedsAttention("");
    void load({ date: value, status: "" });
  }

  function back() {
    if (directStudent.current) {
      Taro.navigateBack();
      return;
    }
    void load({ studentId: "" });
  }

  const dateBar = h(
    View,
    { className: "report-datebar" },
    h(
      Picker,
      {
        className: "report-date-picker",
        mode: "date",
        value: date,
        start: todayKey(-31),
        end: todayKey(),
        onChange: (event) => changeDate(event.detail.value),
      },
      filterChip(date),
    ),
    h(
      Text,
      {
        className:
          "report-date-link" + (date === todayKey(-1) ? " is-active" : ""),
        onClick: () => changeDate(todayKey(-1)),
      },
      "昨天",
    ),
    h(
      Text,
      {
        className:
          "report-date-link" + (date === todayKey() ? " is-active" : ""),
        onClick: () => changeDate(todayKey()),
      },
      date === todayKey() ? "今天" : "回到今天",
    ),
  );
  const feedback = error
    ? errorCard(error, () => load())
    : loading
      ? h(View, { className: "report-empty" }, "正在加载托管记录…")
      : null;

  if (studentId) {
    return h(
      View,
      { className: "daily-report-page" },
      h(
        View,
        { className: "report-detail-top" },
        h(
          Text,
          { className: "report-back", onClick: back },
          directStudent.current ? "‹ 返回名册" : "‹ 返回列表",
        ),
        h(
          Text,
          { className: "report-refresh", onClick: () => !loading && load() },
          "刷新",
        ),
      ),
      dateBar,
      feedback || (detail && fullReport(detail)),
    );
  }
  const classes = classOptions.length
    ? classOptions
    : uniqueClasses(result.items);
  const withAlerts = result.items.filter((item) => item.attention?.count > 0);
  const priority = withAlerts.filter(
    (item) => item.attention.needsAttentionCount > 0,
  );
  const visible =
    needsAttention === "priority"
      ? priority
      : needsAttention === "all"
        ? withAlerts
        : result.items;
  const alertCount = (key) =>
    result.items.reduce((sum, item) => sum + (item.attention?.[key] || 0), 0);
  return h(
    View,
    { className: "daily-report-page" },
    h(
      View,
      { className: "report-hero" },
      h(
        View,
        null,

        h(Text, { className: "report-hero__title" }, "班级提醒"),
        h(
          Text,
          { className: "report-hero__hint" },
          "按事件统计，含已处理的提醒",
        ),
      ),
      h(
        Text,
        {
          className: "report-hero__refresh",
          onClick: () => !loading && load(),
        },
        loading ? "加载中" : "刷新",
      ),
    ),
    dateBar,
    h(
      View,
      { className: "report-filter-card" },
      classes.length > 1 || classId
        ? h(
            Picker,
            {
              mode: "selector",
              range: ["全部班级", ...classes.map(classLabel)],
              value: classes.findIndex((item) => item.id === classId) + 1,
              onChange: (event) => {
                const index = Number(event.detail.value);
                const value = index ? classes[index - 1].id : "";
                load({ classId: value });
              },
            },
            filterChip(
              classId
                ? classLabel(
                    classes.find((item) => item.id === classId) || {
                      name: "切换班级",
                    },
                  )
                : "全部班级",
            ),
          )
        : null,
      h(
        Picker,
        {
          mode: "selector",
          range: statusFilters.map((item) => item[1]),
          value: statusFilters.findIndex(([key]) => key === status),
          onChange: (event) => {
            const value = statusFilters[Number(event.detail.value)][0];
            load({ status: value });
          },
        },
        filterChip(
          statusFilters.find((item) => item[0] === status)?.[1] || "全部状态",
        ),
      ),
    ),
    h(
      View,
      { className: "report-alerts" },
      ...[
        ["", "全部学生", result.items.length + " 人"],
        ["all", "全部提醒", alertCount("count") + " 条"],
        ["priority", "优先关注", alertCount("needsAttentionCount") + " 条"],
      ].map(([value, label, count]) =>
        h(
          View,
          {
            key: label,
            className:
              "report-alert-tab" +
              (needsAttention === value ? " is-active" : ""),
            onClick: () => setNeedsAttention(value),
          },
          h(Text, null, label),
          h(Text, { className: "alert-total" }, loading || error ? "—" : count),
        ),
      ),
    ),
    h(
      View,
      { className: "report-list-heading" },
      h(
        Text,
        { className: "report-list-title" },
        needsAttention ? "有提醒的学生" : "托管记录",
      ),
      h(
        Text,
        { className: "report-list-count" },
        loading || error ? "—" : `${visible.length} 名学生`,
      ),
    ),
    feedback ||
      (visible.length
        ? h(
            View,
            { className: "report-student-list" },
            ...visible.map((item) =>
              summaryCard(item, () => load({ studentId: item.student.id })),
            ),
          )
        : h(
            View,
            { className: "report-empty" },
            h(
              Text,
              null,
              needsAttention ? "当前范围内暂无此类提醒" : "当前范围内暂无学生",
            ),
            needsAttention || status
              ? h(
                  Text,
                  {
                    className: "report-view-all",
                    onClick: () => {
                      setNeedsAttention("");
                      if (status) void load({ status: "" });
                    },
                  },
                  "查看全部学生",
                )
              : null,
          )),
  );
}

function summaryCard(report, onClick) {
  const workflow = report.workflow?.summary;
  return h(
    View,
    {
      className: `report-student report-student--${report.status}${report.attention?.count ? " report-student--attention" : ""}`,
      onClick,
    },
    h(
      View,
      { className: "report-student__avatar" },
      h(Text, null, report.student.name.slice(0, 1)),
    ),
    h(
      View,
      { className: "report-student__main" },
      h(
        View,
        { className: "report-student__title-row" },
        h(Text, { className: "report-student__name" }, report.student.name),
        h(
          Text,
          { className: `report-status report-status--${report.status}` },
          report.statusLabel,
        ),
      ),
      h(Text, { className: "report-student__class" }, report.class.name),
      report.isAbsent
        ? h(
            Text,
            { className: "report-student__facts" },
            report.absence?.remark || "当日无托管记录",
          )
        : h(
            Text,
            { className: "report-student__facts" },
            workflow
              ? `流程 ${workflow.processed}/${workflow.total} 已处理`
              : "暂无流程记录",
            report.care?.summary?.water?.hasRecord
              ? ` · 饮水 ${report.care.summary.water.count} 次`
              : "",
          ),
      report.attention?.count
        ? h(
            Text,
            { className: "report-student__warning" },
            `${report.attention.count} 条提醒 · ${report.attention.needsAttentionCount} 条优先`,
          )
        : h(Text, { className: "report-student__ok" }, "无已记录异常"),
    ),
    h(
      View,
      { className: "report-student__side" },
      h(Text, { className: "report-student__link" }, "查看记录 ›"),
    ),
  );
}

function fullReport(report) {
  if (report.isAbsent) {
    return h(
      React.Fragment,
      null,
      reportHeader(report),
      h(
        View,
        { className: "report-section report-absence" },
        h(Text, { className: "report-section-title" }, "当日无托管记录"),
        h(
          Text,
          { className: "report-absence__text" },
          report.absence?.remark || "已登记请假 / 缺勤",
        ),
        report.absence?.teacher?.name
          ? h(
              Text,
              { className: "report-muted" },
              `登记：${report.absence.teacher.name}`,
            )
          : null,
      ),
    );
  }
  return h(
    React.Fragment,
    null,
    reportHeader(report),
    report.attention?.items?.length
      ? reportSection(
          "全部提醒",
          report.attention.items.map((item) =>
            factRow(
              item.label,
              `${item.level === "high" ? "优先关注" : levelText(item.level)}${item.happenedAt ? ` · ${timeText(item.happenedAt)}` : ""}`,
              "danger",
            ),
          ),
        )
      : reportSection("全部提醒", [
          factRow(
            "暂无已记录异常",
            "普通待处理和暂无记录不会被标记为异常",
            "ok",
          ),
        ]),
    reportSection(
      "安全接送",
      report.pickup?.events?.length
        ? report.pickup.events.map((item) =>
            factRow(
              pickupTypeText(item.type),
              `${timeText(item.happenedAt)} · 经办：${item.teacher?.name || "未记录"}${item.pickupPersonName ? ` · ${item.pickupPersonName}` : ""}`,
              item.isException || item.status !== "normal" ? "danger" : "",
            ),
          )
        : [emptyRow("暂无接送记录")],
    ),
    reportSection(
      "托管流程",
      report.workflow?.steps?.length
        ? report.workflow.steps.map((item) => detailWorkflowRow(item))
        : [emptyRow("暂无流程记录")],
      report.workflow?.summary
        ? `${report.workflow.summary.processed}/${report.workflow.summary.total} 已处理`
        : "",
    ),
    reportSection("生活照护", careRows(report.care)),
    reportSection(
      "作业",
      report.homework?.items?.length
        ? report.homework.items.map((item) =>
            factRow(
              item.title,
              `${homeworkStatusText(item.status)}${item.remark ? ` · ${item.remark}` : ""}`,
            ),
          )
        : [emptyRow("暂无作业记录")],
    ),
    reportSection(
      "成长与反馈",
      report.growth?.items?.length
        ? report.growth.items.map((item) => factRow(item.title, item.content))
        : [emptyRow("暂无成长反馈")],
    ),
    report.workflow?.summary?.pending && report.status === "left"
      ? h(
          View,
          { className: "report-inline-warning" },
          h(
            Text,
            null,
            `已离店，仍有 ${report.workflow.summary.pending} 个环节未处理。`,
          ),
        )
      : null,
  );
}

function reportHeader(report) {
  return h(
    View,
    { className: `report-overview report-overview--${report.status}` },
    h(
      Text,
      { className: "report-overview__eyebrow" },
      `${report.class.name} · ${report.date}`,
    ),
    h(
      Text,
      { className: "report-overview__name" },
      `${report.student.name}的托管记录`,
    ),
    h(Text, { className: "report-overview__status" }, report.statusLabel),
    h(
      Text,
      { className: "report-overview__meta" },
      report.attention?.count
        ? `${report.attention.count} 条提醒 · ${report.attention.needsAttentionCount} 条优先`
        : "暂无已记录异常",
    ),
  );
}

function reportSection(title, rows, badge = "") {
  return h(
    View,
    { className: "report-section" },
    h(
      View,
      { className: "report-section-heading" },
      h(Text, { className: "report-section-title" }, title),
      badge ? h(Text, { className: "report-section-badge" }, badge) : null,
    ),
    ...rows,
  );
}

function detailWorkflowRow(item) {
  return h(
    View,
    { className: "report-fact", key: `workflow:${item.stepKey}` },
    h(
      View,
      { className: "report-fact__main" },
      h(Text, { className: "report-fact__title" }, item.name),
      h(
        Text,
        { className: "report-fact__copy" },
        `${workflowStatusText(item.status)}${item.remark ? ` · ${item.remark}` : ""}${item.teacher?.name ? ` · ${item.teacher.name}` : ""}`,
      ),
      item.photoUrls?.length
        ? h(
            View,
            { className: "report-photo-list" },
            ...item.photoUrls.map((url) => reportPhoto(url, item.photoUrls)),
          )
        : null,
    ),
    h(
      Text,
      { className: "report-fact__time" },
      item.completedAt ? timeText(item.completedAt) : item.timeRange,
    ),
  );
}

function careRows(care) {
  const rows = [];
  if (care?.meal?.snack)
    rows.push(factRow("点心", careValueText(care.meal.snack.value)));
  if (care?.meal?.dinner)
    rows.push(factRow("晚餐", careValueText(care.meal.dinner.value)));
  if (care?.water?.hasRecord)
    rows.push(factRow("饮水", `${care.water.count} 次`));
  if (care?.rest) rows.push(factRow("休息", restText(care.rest)));
  if (care?.mood) rows.push(factRow("情绪", careValueText(care.mood.value)));
  (care?.exceptions || []).forEach((item) => {
    rows.push(
      h(
        View,
        {
          className: "report-fact report-fact--danger",
          key: `care:exception:${item.happenedAt}`,
        },
        h(
          View,
          { className: "report-fact__main" },
          h(
            Text,
            { className: "report-fact__title" },
            `特殊情况 · ${careExceptionCategoryText(item.category)}`,
          ),
          h(
            Text,
            { className: "report-fact__copy" },
            `${item.remark || "已记录"}${item.resolution ? ` · 处理：${item.resolution}` : ""}${item.teacher?.name ? ` · ${item.teacher.name}` : ""}`,
          ),
          item.photoUrls?.length
            ? h(
                View,
                { className: "report-photo-list" },
                ...item.photoUrls.map((url) =>
                  reportPhoto(url, item.photoUrls),
                ),
              )
            : null,
        ),
        h(Text, { className: "report-fact__time" }, timeText(item.happenedAt)),
      ),
    );
  });
  return rows.length ? rows : [emptyRow("暂无照护记录")];
}

function factRow(title, copy, tone = "") {
  return h(
    View,
    {
      className: `report-fact${tone ? ` report-fact--${tone}` : ""}`,
      key: `${title}:${copy}`,
    },
    h(
      View,
      { className: "report-fact__main" },
      h(Text, { className: "report-fact__title" }, title),
      h(Text, { className: "report-fact__copy" }, copy),
    ),
  );
}
function emptyRow(copy) {
  return factRow("暂无记录", copy, "empty");
}
function filterChip(text) {
  return h(
    View,
    { className: "report-filter-chip" },
    h(Text, null, `${text} ▾`),
  );
}
function errorCard(message, retry) {
  return h(
    View,
    { className: "report-error" },
    h(Text, null, message),
    h(Text, { className: "report-error__retry", onClick: retry }, "重试"),
  );
}
function reportPhoto(url, urls) {
  const resolved = resolveApiAssetUrl(url);
  return h(Image, {
    className: "report-photo",
    key: url,
    src: resolved,
    mode: "aspectFill",
    lazyLoad: true,
    onError: () => Taro.showToast({ title: "图片加载失败", icon: "none" }),
    onClick: () =>
      Taro.previewImage({
        current: resolved,
        urls: urls.map(resolveApiAssetUrl),
      }),
  });
}
function uniqueClasses(items) {
  const map = new Map();
  items.forEach((item) => map.set(item.class.id, item.class));
  return Array.from(map.values());
}
function todayKey(offset = 0) {
  const value = new Date(Date.now() + (8 + offset * 24) * 60 * 60 * 1000);
  return value.toISOString().slice(0, 10);
}
function timeText(value) {
  if (!value) return "";
  const date = new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000);
  return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`;
}
function pickupTypeText(type) {
  return (
    {
      picked_up_from_school: "学校接到",
      arrived_at_center: "安全到店",
      left_center: "离店交接",
    }[type] || type
  );
}
function workflowStatusText(status) {
  return (
    {
      completed: "已完成",
      skipped: "已跳过",
      exception: "异常",
      pending: "待处理 / 未记录完成",
    }[status] || status
  );
}
function homeworkStatusText(status) {
  return (
    {
      pending: "待完成",
      submitted: "已提交",
      reviewed: "已批阅",
      overdue: "逾期",
    }[status] || status
  );
}
function careValueText(value) {
  return (
    {
      good: "良好",
      normal: "正常 / 平稳",
      little: "吃得较少",
      refused: "未进食",
      slept: "已睡眠",
      rested: "已休息",
      no_rest: "未休息",
      low: "低落",
      upset: "明显不开心",
    }[value] ||
    value ||
    "已记录"
  );
}

function careExceptionCategoryText(value) {
  return (
    {
      physical: "身体不适",
      emotional: "情绪异常",
      injury: "受伤",
      behavior: "行为异常",
      other: "其他",
    }[value] ||
    value ||
    "其他"
  );
}
function restText(record) {
  const base = careValueText(record.value);
  return record.durationMinutes
    ? `${base} ${record.durationMinutes} 分钟`
    : base;
}
function levelText(level) {
  return (
    { high: "优先关注", medium: "请留意", low: "普通提醒" }[level] || "请留意"
  );
}
function errorMessage(error, fallback) {
  return error instanceof Error ? error.message : fallback;
}
