import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  Image,
  Input,
  Picker,
  Switch,
  Text,
  Textarea,
  View,
} from "@tarojs/components";
import Taro from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { resolveApiAssetUrl } from "../../config";
import { chinaDay } from "../../teaching-workflow";

type Named = { id: string; name: string };
type ClassRow = Named & { campus?: Named };
type Props = { classes: ClassRow[]; refreshKey: number };
type Student = Named & { status: string; class?: Named };
type Submission = {
  id: string;
  student: Named;
  revision: number;
  content: string | null;
  fileUrls: string[];
  remark: string | null;
  status: "pending" | "submitted" | "reviewed" | "overdue";
};
type Assignment = {
  id: string;
  class: Named;
  title: string;
  subject: string;
  content: string;
  dueAt?: string;
  submissions: Submission[];
};
type Feedback = {
  id: string;
  title: string;
  content: string;
  visibleToParent: boolean;
  student: Student;
  happenedAt: string;
};
type ReviewDraft = { revision: number; remark: string; blocked?: boolean };
export type ReviewDrafts = Record<string, ReviewDraft>;

function message(e: unknown, fallback: string) {
  return e instanceof Error && e.message ? e.message : fallback;
}

function useList<T>(path: string, refreshKey: number) {
  const [version, setVersion] = useState(0);
  const [list, setList] = useState<{ path: string; items: T[] }>({
    path: "",
    items: [],
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const reload = () => setVersion((n) => n + 1);
  useEffect(() => {
    let current = true;
    setError("");
    setLoading(!!path);
    if (path) {
      teacherRequest(path)
        .then((items) => {
          if (current) setList({ path, items });
        })
        .catch((e) => {
          if (current) setError(message(e, "加载失败，请重试。"));
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    }
    return () => {
      current = false;
    };
  }, [path, refreshKey, version]);
  return {
    items: !error && list.path === path ? list.items : [],
    error,
    loading,
    reload,
  };
}

function ListState({
  list,
  empty,
}: {
  list: ReturnType<typeof useList>;
  empty: string;
}) {
  return list.error ? (
    <View className="teaching-error">
      <Text>{list.error}</Text>
      <Text className="teaching-error__retry" onClick={list.reload}>
        重试
      </Text>
    </View>
  ) : list.loading ? (
    <Text className="teaching-empty">正在加载…</Text>
  ) : !list.items.length ? (
    <Text className="teaching-empty">{empty}</Text>
  ) : null;
}

function ClassPicker({
  classes,
  id,
  onChange,
  disabled,
}: {
  classes: ClassRow[];
  id: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const names = classes.map((c) =>
    [c.campus?.name, c.name].filter(Boolean).join(" · "),
  );
  const selected = classes.findIndex((c) => c.id === id);
  return (
    <Picker
      range={names}
      value={Math.max(0, selected)}
      disabled={disabled || !classes.length}
      onChange={(e) => onChange(classes[Number(e.detail.value)].id)}
    >
      <View className="picker-field">
        {names[selected] || (classes.length ? "选择班级" : "暂无负责班级")} ▾
      </View>
    </Picker>
  );
}

const statusLabels = {
  pending: "待提交",
  submitted: "待批改",
  reviewed: "已批改",
  overdue: "已逾期",
};

export function HomeworkPanel({
  classes,
  refreshKey,
  drafts,
  setDrafts,
}: Props & {
  drafts: ReviewDrafts;
  setDrafts: React.Dispatch<React.SetStateAction<ReviewDrafts>>;
}) {
  const list = useList<Assignment>("/teacher/homework", refreshKey);
  const [expanded, setExpanded] = useState("");
  const [writing, setWriting] = useState(false);
  const [classId, setClassId] = useState("");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("20:00");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);

  async function publish() {
    if (lock.current) return;
    const klass = classes.find((c) => c.id === classId);
    if (!klass || !title.trim() || !subject.trim() || !content.trim()) {
      setError("请先选择班级并填好科目、标题和作业内容。");
      return;
    }
    const due = day ? new Date(`${day}T${time}:00+08:00`) : null;
    if (due && !(due.getTime() > Date.now())) {
      setError("截止时间需要晚于现在。");
      return;
    }
    lock.current = true;
    setBusy("publish");
    setError("");
    try {
      const result = await Taro.showModal({
        title: "确认发布作业？",
        content: `向${klass.campus?.name || ""}${klass.name}全体在读学生发布《${title.trim()}》。${due ? `截止至 ${day} ${time}。` : "无截止时间。"}`,
      });
      if (!result.confirm) return;
      const saved = await teacherRequest("/teacher/homework", {
        method: "POST",
        data: {
          classId,
          title: title.trim(),
          subject: subject.trim(),
          content: content.trim(),
          dueAt: due?.toISOString(),
        },
      });
      setTitle("");
      setSubject("");
      setContent("");
      setDay("");
      setTime("20:00");
      setWriting(false);
      setExpanded(saved.id);
      list.reload();
      Taro.showToast({ title: "作业已发布", icon: "success" });
    } catch (e) {
      setError(message(e, "发布失败，内容已保留。"));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  function draftFor(row: Submission) {
    return drafts[row.id] || { revision: row.revision, remark: "" };
  }

  function draft(row: Submission, values: Partial<ReviewDraft>) {
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        ...(prev[row.id] || { revision: row.revision, remark: "" }),
        ...values,
      },
    }));
  }

  async function review(row: Submission) {
    const d = draftFor(row);
    if (
      lock.current ||
      row.status !== "submitted" ||
      d.revision !== row.revision ||
      d.blocked
    )
      return;
    lock.current = true;
    setBusy(row.id);
    setError("");
    try {
      const result = await Taro.showModal({
        title: "确认批改？",
        content: `${row.student.name} · 版本 ${row.revision}。保存后家长可见批改结果。`,
      });
      if (!result.confirm) return;
      await teacherRequest(
        `/teacher/homework-submissions/${encodeURIComponent(row.id)}`,
        {
          method: "PATCH",
          data: {
            status: "reviewed",
            remark: d.remark.trim(),
            revision: d.revision,
          },
        },
      );
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      list.reload();
      Taro.showToast({ title: "批改已保存", icon: "success" });
    } catch (e) {
      if ((e as { statusCode?: number })?.statusCode === 409) {
        draft(row, { blocked: true });
        list.reload();
      }
      setError(message(e, "批改失败，评语草稿已保留。"));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  function submission(row: Submission) {
    const d = draftFor(row);
    const changed = d.blocked || d.revision !== row.revision;
    const urls = row.fileUrls.map((url) => resolveApiAssetUrl(url));
    return (
      <View key={row.id} className="submission-card">
        <View className="submission-heading">
          <Text className="submission-name">
            {row.student.name} {row.revision ? `· 版本 ${row.revision}` : ""}
          </Text>
          <Text className={`homework-status homework-status-${row.status}`}>
            {statusLabels[row.status]}
          </Text>
        </View>
        {row.content && (
          <Text className="submission-content">{row.content}</Text>
        )}
        {!!urls.length && (
          <View className="homework-images">
            {urls.map((url) => (
              <Image
                src={url}
                key={url}
                mode="aspectFill"
                className="homework-image"
                onClick={() => Taro.previewImage({ current: url, urls })}
              />
            ))}
          </View>
        )}
        {row.status === "reviewed" && (
          <Text className="submission-content">
            评语：{row.remark || "已批改"}
          </Text>
        )}
        {row.status === "submitted" && (
          <View className="review-box">
            {changed && (
              <View className="lesson-source">
                <Text>
                  提交内容已更新，保留上次评语草稿。请核对上方最新作业后再批改。
                </Text>
                <Button
                  size="mini"
                  disabled={!!busy || list.loading}
                  onClick={() =>
                    draft(row, { revision: row.revision, blocked: false })
                  }
                >
                  已核对版本 {row.revision}
                </Button>
              </View>
            )}
            <Textarea
              className="form-textarea review-textarea"
              value={d.remark}
              maxlength={500}
              disabled={!!busy}
              placeholder="填写评语（选填）"
              onInput={(e) => draft(row, { remark: e.detail.value })}
            />
            <Button
              className="teaching-primary-button review-button"
              disabled={!!changed || !!busy || list.loading}
              loading={busy === row.id}
              onClick={() => review(row)}
            >
              提交批改
            </Button>
          </View>
        )}
      </View>
    );
  }

  return (
    <View>
      <Button
        className="teaching-primary-button"
        disabled={!!busy}
        onClick={() => {
          setWriting(!writing);
          setError("");
        }}
      >
        {writing ? "收起发布表单" : "＋ 发布作业"}
      </Button>
      {writing && (
        <View className="teaching-card student-form">
          <ClassPicker
            classes={classes}
            id={classId}
            onChange={setClassId}
            disabled={!!busy}
          />
          <Input
            className="form-input"
            value={subject}
            maxlength={30}
            disabled={!!busy}
            placeholder="科目"
            onInput={(e) => setSubject(e.detail.value)}
          />
          <Input
            className="form-input"
            value={title}
            maxlength={80}
            disabled={!!busy}
            placeholder="作业标题"
            onInput={(e) => setTitle(e.detail.value)}
          />
          <Textarea
            className="form-textarea"
            value={content}
            maxlength={2000}
            disabled={!!busy}
            placeholder="作业内容和提交要求"
            onInput={(e) => setContent(e.detail.value)}
          />
          <View className="deadline-row">
            <Picker
              mode="date"
              value={day || chinaDay()}
              start={chinaDay()}
              disabled={!!busy}
              onChange={(e) => setDay(e.detail.value)}
            >
              <View className="picker-field">{day || "截止日期（选填）"}</View>
            </Picker>
            <Picker
              mode="time"
              disabled={!day || !!busy}
              value={time}
              onChange={(e) => setTime(e.detail.value)}
            >
              <View className="picker-field">{day ? time : "不限时"}</View>
            </Picker>
          </View>
          {!!day && (
            <Text className="teaching-error__retry" onClick={() => setDay("")}>
              清除截止时间
            </Text>
          )}
          <Button
            className="teaching-primary-button"
            disabled={!!busy}
            loading={busy === "publish"}
            onClick={publish}
          >
            核对并发布
          </Button>
        </View>
      )}
      {error && <View className="teaching-error">{error}</View>}
      <View className="teaching-card student-list">
        <Text className="teaching-card-heading__title">已发布作业</Text>
        <ListState list={list} empty="暂无作业，发布后可查看学生提交情况。" />
        {list.items.map((a) => (
          <View key={a.id} className="homework-card">
            <View className="homework-heading">
              <Text className="subtitle">
                {a.subject} · {a.title}
              </Text>
              <Text className="homework-count">
                待批改{" "}
                {a.submissions.filter((s) => s.status === "submitted").length}
              </Text>
            </View>
            <Text className="muted">
              {a.class.name} ·{" "}
              {a.dueAt
                ? `截止 ${new Date(a.dueAt).toLocaleString()}`
                : "无截止时间"}
            </Text>
            <Text className="homework-content">{a.content}</Text>
            <Button
              size="mini"
              disabled={!!busy}
              onClick={() => setExpanded(expanded === a.id ? "" : a.id)}
            >
              {expanded === a.id ? "收起" : "查看与批改"} ·{" "}
              {a.submissions.length} 人
            </Button>
            {expanded === a.id && a.submissions.map(submission)}
          </View>
        ))}
      </View>
    </View>
  );
}

export function GrowthPanel({ classes, refreshKey }: Props) {
  const [classId, setClassId] = useState("");
  const [selected, setSelected] = useState("");
  const [drafts, setDrafts] = useState<
    Record<string, { title: string; content: string }>
  >({});
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const list = useList<Feedback>("/teacher/growth-records", refreshKey);
  const klass = classes.find((c) => c.id === classId);
  const roster = useList<Student>(
    klass ? `/teacher/classes/${encodeURIComponent(klass.id)}/students` : "",
    refreshKey,
  );
  const eligible = roster.items.filter((s) => s.status === "active");
  const names = eligible.map((s) =>
    eligible.some((other) => s.id !== other.id && s.name === other.name)
      ? `${s.name} · 编号尾号 ${s.id.slice(-6)}`
      : s.name,
  );
  const index = eligible.findIndex((s) => s.id === selected);
  const draftKey = index < 0 ? "" : JSON.stringify([classId, selected]);
  const { title, content } = drafts[draftKey] || { title: "", content: "" };

  function writeDraft(field: "title" | "content", value: string) {
    if (!draftKey || lock.current) return;
    setDrafts((previous) => ({
      ...previous,
      [draftKey]: {
        ...(previous[draftKey] || { title: "", content: "" }),
        [field]: value,
      },
    }));
  }

  function selectStudent(id: string) {
    setSelected(id);
    // A previous decision to share must never carry over to another child.
    setVisible(false);
    setError("");
  }

  async function save() {
    if (lock.current) return;
    if (!klass || index < 0 || !title.trim() || !content.trim()) {
      setError("请选择班级和学生，填写标题和反馈内容。");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await Taro.showModal({
        title: visible ? "确认家长可见？" : "确认仅校内可见？",
        content: `${klass.name} · ${names[index]} · ${title.trim()}。将${visible ? "向有权限的家长展示" : "仅保存为校内记录"}。`,
      });
      if (!result.confirm) return;
      await teacherRequest(
        `/teacher/students/${encodeURIComponent(selected)}/growth-records`,
        {
          method: "POST",
          data: {
            title: title.trim(),
            content: content.trim(),
            visibleToParent: visible,
          },
        },
      );
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[draftKey];
        return next;
      });
      selectStudent("");
      list.reload();
      Taro.showToast({ title: "成长反馈已保存", icon: "success" });
    } catch (e) {
      setError(message(e, "保存失败，内容已保留。"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <View>
      <View className="teaching-card student-form">
        <Text className="teaching-card-heading__title">成长反馈</Text>
        <ClassPicker
          classes={classes}
          id={classId}
          disabled={busy}
          onChange={(id) => {
            setClassId(id);
            selectStudent("");
          }}
        />
        {klass && <ListState list={roster} empty="本班暂无在读学生。" />}
        {eligible.length > 0 && (
          <Picker
            range={names}
            value={Math.max(0, index)}
            disabled={busy || roster.loading}
            onChange={(e) =>
              selectStudent(eligible[Number(e.detail.value)]?.id || "")
            }
          >
            <View className="picker-field">{names[index] || "选择学生"} ▾</View>
          </Picker>
        )}
        <Input
          key={`title-${draftKey}`}
          className="form-input"
          maxlength={80}
          disabled={busy || !draftKey}
          value={title}
          placeholder="反馈标题"
          onInput={(e) => writeDraft("title", e.detail.value)}
        />
        <Textarea
          key={`content-${draftKey}`}
          className="form-textarea"
          maxlength={1500}
          disabled={busy || !draftKey}
          value={content}
          placeholder="填写具体观察和成长反馈"
          onInput={(e) => writeDraft("content", e.detail.value)}
        />
        <View className="visibility-row">
          <View className="visibility-row__main">
            <Text className="visibility-row__title">
              {visible ? "家长也可见" : "仅校内可见"}
            </Text>
            <Text className="visibility-row__hint">
              {visible ? "有成长查看权限的家长可见" : "不会显示在家长端"}
            </Text>
          </View>
          <Switch
            checked={visible}
            color="#2f8064"
            disabled={busy || index < 0}
            onChange={(e) => setVisible(e.detail.value)}
          />
        </View>
        {error && <Text className="teaching-error">{error}</Text>}
        <Button
          className="teaching-primary-button"
          loading={busy}
          disabled={busy || index < 0 || roster.loading}
          onClick={save}
        >
          {visible ? "确认向家长展示" : "保存为校内记录"}
        </Button>
      </View>
      <View className="teaching-card student-list">
        <Text className="teaching-card-heading__title">近期反馈</Text>
        <ListState list={list} empty="暂无成长反馈。" />
        {list.items.map((x) => (
          <View className="growth-feedback-record" key={x.id}>
            <View className="growth-feedback-record__heading">
              <Text className="growth-feedback-record__title">
                {x.student.name} · {x.title}
              </Text>
              <Text
                className={`growth-feedback-record__visibility growth-feedback-record__visibility--${x.visibleToParent ? "parent" : "internal"}`}
              >
                {x.visibleToParent ? "家长可见" : "仅校内"}
              </Text>
            </View>
            <Text className="growth-feedback-record__meta">
              {x.student.class?.name} · {chinaDay(x.happenedAt)}
            </Text>
            <Text className="growth-feedback-record__content">{x.content}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
