import React, { useRef, useState } from "react";
import { Button, Input, Picker, Text, View } from "@tarojs/components";
import Taro, { useDidShow, useLoad, useRouter } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import "./index.scss";

const h = React.createElement;
const statuses: Record<string, string> = {
  active: "在读",
  inactive: "停读",
  graduated: "已毕业",
};
type TeacherClass = { id: string; name: string; campus?: { name: string } };
type Student = {
  id: string;
  name: string;
  gender?: string;
  birthday?: string;
  status: string;
};
const genderLabel = (value?: string) =>
  ({ male: "男", female: "女", M: "男", F: "女" })[value || ""] ||
  value ||
  "未填写";

type TimedEntry = {
  name: string;
  time: string | null;
  detail?: string;
};
type StudentDay = {
  student: { id: string };
  class: { id: string };
  date: string;
  isAbsent: boolean;
  pickup?: {
    events?: { type: string; happenedAt: string; teacher?: { name: string } }[];
  };
  workflow?: {
    steps?: {
      name: string;
      completedAt: string | null;
      status: string;
      teacher?: { name: string };
    }[];
  };
};
function timeline(report: StudentDay) {
  const events: Record<string, string> = {
    picked_up_from_school: "学校接到",
    arrived_at_center: "安全到店",
    left_center: "离店交接",
  };
  const statuses: Record<string, string> = {
    completed: "已完成",
    exception: "异常",
    skipped: "已跳过",
    pending: "待处理",
  };
  const rows: TimedEntry[] = [
    ...(report.pickup?.events || []).map((item) => ({
      name: events[item.type] || "接送记录",
      time: item.happenedAt,
      detail: item.teacher?.name,
    })),
    ...(report.workflow?.steps || []).map((item) => ({
      name: item.name,
      time: item.completedAt,
      detail: [statuses[item.status], item.teacher?.name]
        .filter(Boolean)
        .join(" · "),
    })),
  ];
  rows.sort((a, b) => (a.time || "~").localeCompare(b.time || "~"));
  if (report.isAbsent || !rows.length)
    return h(
      Text,
      null,
      report.isAbsent ? "今日请假 / 缺勤" : "今天暂无接送和流程记录",
    );
  return rows.map((row, index) =>
    h(
      View,
      { className: "roster-event", key: index },
      h(
        Text,
        { className: "roster-time" },
        row.time
          ? new Date(new Date(row.time).getTime() + 28800000)
              .toISOString()
              .slice(11, 16)
          : "—",
      ),
      h(Text, { className: "roster-event-name" }, row.name),
      h(Text, null, row.detail || ""),
    ),
  );
}
export default function RosterPage() {
  const { params } = useRouter();
  const [classes, setClasses] = useState<TeacherClass[]>([]);
  const [classId, setClassId] = useState(params.classId || "");
  const [mode, setMode] = useState(params.mode || "");
  const [students, setStudents] = useState<Student[]>([]);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selectedRef = useRef(params.classId || "");
  const requestRef = useRef(0);

  const [day, setDay] = useState<{
    id: string;
    report?: StudentDay;
    error?: string;
  } | null>(null);
  const dayVersion = useRef(0);
  function closeDay() {
    dayVersion.current++;
    setDay(null);
  }
  async function showDay(id: string) {
    const version = ++dayVersion.current;
    setDay({ id });
    try {
      const report: StudentDay = await teacherRequest(
        "/teacher/students/" + encodeURIComponent(id) + "/daily-report",
      );
      if (version !== dayVersion.current) return;
      if (
        report?.student?.id !== id ||
        report?.class?.id !== selectedRef.current
      )
        throw Error("学生班级已变化，请刷新名册");
      setDay({ id, report });
    } catch (cause) {
      if (version === dayVersion.current)
        setDay({
          id,
          error: cause instanceof Error ? cause.message : "加载失败，请重试",
        });
    }
  }

  useLoad((options) => {
    if (options.classId) {
      selectedRef.current = options.classId;
      setClassId(options.classId);
    }
    if (options.mode) setMode(options.mode);
  });

  async function load() {
    const requestId = ++requestRef.current;
    const previousClass = selectedRef.current;
    setLoading(true);
    setError("");
    setStudents([]);
    setExpanded("");
    closeDay();
    try {
      const list: TeacherClass[] = await teacherRequest("/teacher/classes");
      if (requestId !== requestRef.current) return;
      const selected =
        list.find((item) => item.id === selectedRef.current) || list[0];
      const nextId = selected?.id || "";
      if (selectedRef.current !== nextId) setQuery("");
      selectedRef.current = nextId;
      setClassId(nextId);
      setClasses(list);
      const next: Student[] = selected
        ? await teacherRequest(
            `/teacher/classes/${encodeURIComponent(nextId)}/students`,
          )
        : [];
      if (requestId !== requestRef.current) return;
      setStudents(next);
      // A student may have moved classes while their report was open.
      const restored =
        nextId === previousClass && expanded
          ? next.find((student) => student.id === expanded)
          : undefined;
      if (restored) {
        setExpanded(restored.id);
        if (day?.id === restored.id && restored.status === "active")
          void showDay(restored.id);
      }
    } catch (cause) {
      if (requestId === requestRef.current)
        setError(cause instanceof Error ? cause.message : "班级学生加载失败");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }

  async function changeClass(index: number) {
    const selected = classes[index];
    if (!selected || selected.id === selectedRef.current) return;
    const requestId = ++requestRef.current;
    selectedRef.current = selected.id;
    setClassId(selected.id);
    setStudents([]);
    setExpanded("");
    closeDay();
    setQuery("");
    setLoading(true);
    setError("");
    try {
      const next: Student[] = await teacherRequest(
        `/teacher/classes/${encodeURIComponent(selected.id)}/students`,
      );
      if (requestId === requestRef.current) setStudents(next);
    } catch (cause) {
      if (requestId === requestRef.current)
        setError(cause instanceof Error ? cause.message : "班级学生加载失败");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }

  useDidShow(() => {
    void load();
  });
  const selected = classes.find((item) => item.id === classId);
  const rosterVersion = requestRef.current;
  function openReport(student?: Student) {
    if (
      loading ||
      error ||
      !selected?.id ||
      selected.id !== selectedRef.current ||
      rosterVersion !== requestRef.current ||
      (student && (!student.id || student.status !== "active"))
    )
      return;
    const target = student
      ? "studentId=" + encodeURIComponent(student.id)
      : "filter=all";
    Taro.navigateTo({
      url:
        "/pages/daily-report/index?classId=" +
        encodeURIComponent(selected.id) +
        "&" +
        target,
    });
  }
  const visible = students.filter((student) =>
    student.name.includes(query.trim()),
  );
  const nameCounts = students.reduce<Record<string, number>>(
    (counts, student) => {
      counts[student.name] = (counts[student.name] || 0) + 1;
      return counts;
    },
    {},
  );

  return h(
    View,
    { className: "roster" },
    h(
      View,
      { className: "roster-context" },
      h(
        View,
        { className: "roster-page-heading" },
        h(Text, { className: "roster-eyebrow" }, "锐之博托管企业端"),
        h(
          Text,
          { className: "roster-page-title" },
          mode === "students" ? "学生名册" : "班级与学生",
        ),
      ),
      h(
        View,
        { className: "roster-class-overview" },
        h(
          View,
          { className: "roster-heading" },
          h(
            View,
            { className: "roster-heading-main" },
            h(
              Text,
              { className: "roster-campus" },
              selected?.campus?.name || (loading ? "正在加载校区…" : ""),
            ),
            h(
              Text,
              { className: "roster-title" },
              selected?.name || (loading ? "正在加载班级…" : "暂无负责班级"),
            ),
          ),
          classes.length > 1
            ? h(
                Picker,
                {
                  mode: "selector",
                  range: classes.map(
                    (item) =>
                      `${item.campus?.name || "未填写校区"} · ${item.name}`,
                  ),
                  value: Math.max(
                    0,
                    classes.findIndex((item) => item.id === classId),
                  ),
                  onChange: (event) => {
                    void changeClass(Number(event.detail.value));
                  },
                },
                h(
                  Button,
                  { className: "roster-switch" },
                  "切换班级",
                  h(Text, { className: "roster-switch-arrow" }, "⌄"),
                ),
              )
            : null,
        ),
        h(
          View,
          { className: "roster-summary" },
          h(
            Text,
            { className: "roster-context-count" },
            loading
              ? "正在加载学生…"
              : error
                ? "学生信息暂不可用"
                : selected
                  ? `在读 ${students.filter((student) => student.status === "active").length} 人 · 共 ${students.length} 名学生`
                  : "请联系管理员安排校区和班级",
          ),
          selected && !loading && !error
            ? h(
                Button,
                { className: "roster-alerts", onClick: () => openReport() },
                "班级提醒",
              )
            : null,
        ),
      ),
    ),
    h(Input, {
      className: "roster-search",
      placeholder: "搜索当前班级的学生姓名",
      value: query,
      onInput: (event) => setQuery(event.detail.value),
    }),
    loading
      ? h(Text, { className: "roster-empty" }, "正在加载学生…")
      : error
        ? h(
            View,
            { className: "roster-error" },
            h(Text, null, error),
            h(
              Button,
              {
                className: "roster-retry",
                onClick: () => {
                  void load();
                },
              },
              "重新加载",
            ),
          )
        : selected
          ? h(
              View,
              null,
              h(Text, { className: "roster-list-title" }, "学生列表"),
              h(
                View,
                { className: "roster-class" },
                ...visible.map((student) => {
                  const opened = expanded === student.id;
                  const showTimeline = day?.id === student.id;
                  const duplicate = nameCounts[student.name] > 1;
                  return h(
                    View,
                    { className: "roster-student", key: student.id },
                    h(
                      View,
                      { className: "roster-row" },
                      h(
                        View,
                        { className: "roster-avatar" },
                        h(Text, null, Array.from(student.name || "学")[0]),
                      ),
                      h(
                        View,
                        { className: "roster-student-main" },
                        h(Text, { className: "roster-name" }, student.name),
                        h(
                          Text,
                          {
                            className: `roster-status roster-status--${student.status}`,
                          },
                          statuses[student.status] || "未知状态",
                        ),
                        duplicate
                          ? h(
                              Text,
                              { className: "roster-duplicate" },
                              `同名学生 · ${genderLabel(student.gender)} · 生日 ${student.birthday?.slice(0, 10) || "未填写"}`,
                            )
                          : null,
                      ),
                      h(
                        Button,
                        {
                          className: `roster-detail-button${opened ? " roster-detail-button--open" : ""}`,
                          onClick: () => {
                            closeDay();
                            setExpanded(opened ? "" : student.id);
                          },
                        },
                        opened ? "收起资料" : "查看资料",
                      ),
                    ),
                    opened
                      ? h(
                          View,
                          { className: "roster-details" },
                          h(
                            Text,
                            { className: "roster-details-name" },
                            `${student.name} · 学生资料`,
                          ),
                          h(
                            Text,
                            null,
                            `校区：${selected.campus?.name || "未填写"}`,
                          ),
                          h(Text, null, `班级：${selected.name}`),
                          h(Text, null, `性别：${genderLabel(student.gender)}`),
                          h(
                            Text,
                            null,
                            `生日：${student.birthday?.slice(0, 10) || "未填写"}`,
                          ),
                          h(
                            Text,
                            null,
                            `学籍状态：${statuses[student.status] || "未知状态"}`,
                          ),
                          student.status === "active" &&
                            h(
                              View,
                              { className: "roster-day-actions" },
                              h(
                                Button,
                                {
                                  className: "roster-day",
                                  onClick: showTimeline
                                    ? closeDay
                                    : () => showDay(student.id),
                                },
                                showTimeline ? "收起今日托管" : "查看今日托管",
                              ),
                              h(
                                Button,
                                {
                                  className: "roster-record",
                                  onClick: () => openReport(student),
                                },
                                "完整记录",
                              ),
                            ),
                          showTimeline &&
                            h(
                              View,
                              { className: "roster-timeline" },
                              h(
                                Text,
                                { className: "roster-details-name" },
                                student.name +
                                  " · 今日托管 " +
                                  (day.report?.date || ""),
                              ),
                              day.report
                                ? timeline(day.report)
                                : day.error
                                  ? h(
                                      View,
                                      null,
                                      h(Text, null, day.error),
                                      h(
                                        Button,
                                        {
                                          className: "roster-retry",
                                          onClick: () => showDay(student.id),
                                        },
                                        "重试",
                                      ),
                                    )
                                  : h(Text, null, "正在加载今日记录…"),
                            ),
                        )
                      : null,
                  );
                }),
                !visible.length
                  ? h(
                      Text,
                      { className: "roster-empty" },
                      query.trim() ? "未找到匹配学生" : "这个班级暂无学生",
                    )
                  : null,
              ),
            )
          : h(Text, { className: "roster-empty" }, "暂无负责班级"),
  );
}
