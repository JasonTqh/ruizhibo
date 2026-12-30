// @ts-nocheck
import React, { useRef, useState } from "react";
import {
  Button,
  Input,
  Picker,
  Switch,
  Text,
  Textarea,
  View,
} from "@tarojs/components";
import Taro, { useDidShow, useLoad, useRouter } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { classLabel } from "../../operation-summary";
import "./index.scss";

const h = React.createElement;

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);

  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function todayValue() {
  const date = new Date();
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toDueAt(dateValue, timeValue) {
  if (!dateValue) return undefined;
  const dateParts = dateValue.split("-").map(Number);
  const timeParts = (timeValue || "20:00").split(":").map(Number);
  return new Date(
    dateParts[0],
    dateParts[1] - 1,
    dateParts[2],
    timeParts[0],
    timeParts[1],
  ).toISOString();
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "请求失败，请稍后重试";
}

function receiptStatus(receipt, needsConfirmation) {
  if (receipt.confirmedAt || receipt.status === "confirmed")
    return needsConfirmation ? "confirmed" : "viewed";
  return receipt.viewedAt || receipt.status === "viewed" ? "viewed" : "pending";
}

function receiptTimeText(receipt, needsConfirmation) {
  if (needsConfirmation && receipt.confirmedAt) {
    return `确认于 ${formatDateTime(receipt.confirmedAt)}`;
  }
  if (receipt.viewedAt) {
    return `查看于 ${formatDateTime(receipt.viewedAt)}`;
  }
  return receipt.status === "pending" ? "等待家长查看" : "";
}

export default function NoticesPage() {
  const [classes, setClasses] = useState([]);
  const [notices, setNotices] = useState([]);
  const [classId, setClassId] = useState(useRouter().params?.classId || "");
  const [audience, setAudience] = useState(null);
  const [receiptFilter, setReceiptFilter] = useState("");
  const publishingRef = useRef(false);
  const requestId = useRef(0);
  const receiptRequest = useRef(0);
  const [requiresConfirmation, setRequiresConfirmation] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("20:00");
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [expandedNoticeId, setExpandedNoticeId] = useState("");
  const [receiptDetail, setReceiptDetail] = useState(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState("");

  useLoad((params) => {
    if (params?.classId) setClassId(params.classId);
  });

  async function load() {
    receiptRequest.current++;
    setReceiptLoading(false);
    const seq = ++requestId.current;
    setAudience(null);
    setLoading(true);
    setError("");
    setExpandedNoticeId("");
    setReceiptDetail(null);
    setReceiptError("");
    try {
      const [nextClasses, nextNotices] = await Promise.all([
        teacherRequest("/teacher/classes"),
        teacherRequest("/teacher/notices"),
      ]);
      if (seq !== requestId.current) return;
      setClasses(nextClasses);
      setNotices(nextNotices);
      setClassId((current) => {
        if (nextClasses.some((item) => item.id === current)) return current;
        if (current) return "";
        return nextClasses.length === 1 ? nextClasses[0].id : "";
      });
    } catch (loadError) {
      if (seq !== requestId.current) return;
      setClasses([]);
      setNotices([]);
      const message = errorMessage(loadError);
      setError(message);
      Taro.showToast({ title: message, icon: "none" });
    } finally {
      if (seq === requestId.current) setLoading(false);
    }
  }

  async function publish() {
    if (publishingRef.current || loading) return;
    const nextTitle = title.trim();
    const nextContent = content.trim();

    if (!classId) {
      Taro.showToast({ title: "请先选择班级", icon: "none" });
      return;
    }
    if (!nextTitle) {
      Taro.showToast({ title: "请输入标题", icon: "none" });
      return;
    }
    if (!nextContent) {
      Taro.showToast({ title: "请输入内容", icon: "none" });
      return;
    }

    const data = {
      classId,
      kind: "notice",
      requiresConfirmation,
      title: nextTitle,
      content: nextContent,
    };
    if (requiresConfirmation && dueDate) {
      data.dueAt = toDueAt(dueDate, dueTime);
      if (Date.parse(data.dueAt) <= Date.now()) {
        Taro.showToast({ title: "确认截止时间须晚于当前时间", icon: "none" });
        return;
      }
    }

    publishingRef.current = true;
    setPublishing(true);
    setError("");
    try {
      if (!audience || audience.classId !== classId || !audience.receiptCount) {
        const seq = requestId.current;
        const result = await teacherRequest(
          "/teacher/classes/" +
            encodeURIComponent(classId) +
            "/notice-audience",
        );
        if (seq !== requestId.current) return;
        if (result?.classId !== classId || !result.version)
          throw Error("接收范围已变化，请重新核对");
        setAudience(result);
        return;
      }
      data.audienceVersion = audience.version;
      await teacherRequest("/teacher/notices", {
        method: "POST",
        data,
      });
      setTitle("");
      setContent("");
      setRequiresConfirmation(false);
      setDueDate("");
      setDueTime("20:00");
      setExpandedNoticeId("");
      setReceiptDetail(null);
      Taro.showToast({ title: "发布成功", icon: "success" });
      await load();
    } catch (publishError) {
      setAudience(null);
      const message = errorMessage(publishError);
      setError(message);
      Taro.showToast({ title: message, icon: "none" });
    } finally {
      publishingRef.current = false;
      setPublishing(false);
    }
  }

  async function loadReceipts(noticeId) {
    const seq = ++receiptRequest.current;
    setReceiptFilter("");
    setReceiptDetail(null);
    setReceiptError("");
    setReceiptLoading(true);
    try {
      const detail = await teacherRequest(
        `/teacher/notices/${noticeId}/receipts`,
      );
      if (receiptRequest.current !== seq) return;
      if (detail?.notice?.id !== noticeId)
        throw Error("通知已变化，请重新加载回执");
      setReceiptDetail(detail);
      setNotices((items) =>
        items.map((item) =>
          item.id === noticeId
            ? {
                ...item,
                requiresConfirmation:
                  detail.notice.requiresConfirmation ??
                  item.requiresConfirmation,
                receiptSummary: detail.summary ?? item.receiptSummary,
              }
            : item,
        ),
      );
    } catch (loadError) {
      if (receiptRequest.current !== seq) return;
      const message = errorMessage(loadError);
      setReceiptError(message);
      Taro.showToast({ title: message, icon: "none" });
    } finally {
      if (receiptRequest.current === seq) setReceiptLoading(false);
    }
  }

  async function toggleReceipts(noticeId) {
    if (expandedNoticeId === noticeId) {
      setExpandedNoticeId("");
      setReceiptDetail(null);
      setReceiptError("");
      return;
    }

    setExpandedNoticeId(noticeId);
    await loadReceipts(noticeId);
  }

  useDidShow(() => {
    load();
  });

  const classNames = ["请选择班级", ...classes.map(classLabel)];
  const selectedClassIndex = Math.max(
    0,
    classes.findIndex((item) => item.id === classId) + 1,
  );

  return h(
    View,
    { className: "page" },
    h(
      View,
      { className: "card notices-card" },
      h(Text, { className: "title" }, "家长通知"),
      h(
        View,
        { className: "form-field" },
        h(
          Text,
          { className: "field-label" },
          "接收班级",
          h(Text, { className: "required-mark" }, " *"),
        ),
        classes.length
          ? h(
              Picker,
              {
                mode: "selector",
                disabled: publishing,
                range: classNames,
                value: selectedClassIndex,
                onChange: (event) => {
                  const selected = classes[Number(event.detail.value) - 1];
                  setAudience(null);
                  setClassId(selected ? selected.id : "");
                },
              },
              h(
                View,
                { className: "picker-field" },
                classNames[selectedClassIndex],
              ),
            )
          : h(
              Text,
              { className: "warning-text" },
              loading
                ? "正在加载班级…"
                : "暂无可发布的班级，请先联系管理员分配班级。",
            ),
      ),
      h(
        View,
        { className: "form-field" },
        h(
          Text,
          { className: "field-label" },
          "标题",
          h(Text, { className: "required-mark" }, " *"),
        ),
        h(Input, {
          className: "form-input",
          disabled: publishing,
          value: title,
          maxlength: 60,
          placeholder: "例如，明日阅读分享活动安排",
          onInput: (event) => setTitle(event.detail.value),
        }),
      ),
      h(
        View,
        { className: "form-field" },
        h(
          Text,
          { className: "field-label" },
          "内容",
          h(Text, { className: "required-mark" }, " *"),
        ),
        h(Textarea, {
          className: "form-textarea",
          disabled: publishing,
          value: content,
          maxlength: 1000,
          autoHeight: false,
          placeholder: "请填写家长需要了解的事项",
          onInput: (event) => setContent(event.detail.value),
        }),
      ),
      h(
        View,
        { className: "notice-confirm-row" },
        h(
          View,
          null,
          h(Text, { className: "notice-confirm-title" }, "需要家长确认"),
          h(
            Text,
            { className: "muted" },
            requiresConfirmation
              ? "重要通知，家长查看后还需确认已知晓。"
              : "普通通知，家长查看即可。",
          ),
        ),
        h(Switch, {
          className: "notice-confirm-switch",
          checked: requiresConfirmation,
          color: "#2f8064",
          disabled: publishing,
          onChange: (event) => {
            if (publishingRef.current) return;
            const enabled = Boolean(event.detail.value);
            setRequiresConfirmation(enabled);
            setAudience(null);
            if (!enabled) {
              setDueDate("");
              setDueTime("20:00");
            }
          },
        }),
      ),
      requiresConfirmation
        ? h(
            View,
            { className: "form-field" },
            h(Text, { className: "field-label" }, "确认截止时间（可选）"),
            h(
              View,
              { className: "deadline-row" },
              h(
                Picker,
                {
                  mode: "date",
                  disabled: publishing,
                  value: dueDate || todayValue(),
                  start: todayValue(),
                  onChange: (event) => setDueDate(event.detail.value),
                },
                h(
                  View,
                  {
                    className: `picker-field ${dueDate ? "" : "picker-field-placeholder"}`,
                  },
                  dueDate || "选择日期",
                ),
              ),
              h(
                Picker,
                {
                  mode: "time",
                  disabled: publishing || !dueDate,
                  value: dueTime,
                  onChange: (event) => setDueTime(event.detail.value),
                },
                h(
                  View,
                  {
                    className: dueDate
                      ? "picker-field"
                      : "picker-field picker-field-placeholder",
                  },
                  dueDate ? dueTime : "选择时间",
                ),
              ),
            ),
          )
        : null,
      error ? h(Text, { className: "error-text" }, error) : null,
      h(
        View,
        { className: "form-actions" },
        requiresConfirmation && dueDate
          ? h(
              Button,
              {
                className: "secondary-button",
                disabled: publishing,
                onClick: () => setDueDate(""),
              },
              "清除确认截止时间",
            )
          : null,
        audience && audience.classId === classId
          ? h(
              View,
              { className: "notice-coverage" },
              h(
                Text,
                { className: "subtitle" },
                audience.className + " · 发布范围",
              ),
              h(
                Text,
                { className: "notice-delivery-mode" },
                requiresConfirmation
                  ? "重要通知 · 需家长确认"
                  : "普通通知 · 家长查看即可",
              ),
              h(
                Text,
                null,
                `在读 ${audience.studentCount} 人 · 覆盖 ${audience.coveredCount} 人 · ${audience.receiptCount} 份回执`,
              ),
              audience.excluded.length
                ? h(
                    View,
                    null,
                    h(
                      Text,
                      { className: "warning-text" },
                      `${audience.excluded.length} 名学生没有接收人`,
                    ),
                    ...audience.excluded.map((item) =>
                      h(
                        View,
                        { key: item.studentId, className: "coverage-detail" },
                        h(Text, null, item.name),
                        h(Text, null, item.reason),
                      ),
                    ),
                  )
                : h(Text, null, "所有在读学生都有接收人"),
              !audience.receiptCount
                ? h(
                    Text,
                    null,
                    "当前无法发布，请联系管理员核对家长绑定和权限。",
                  )
                : null,
            )
          : null,
        h(
          Button,
          {
            className: "notice-publish",
            disabled: loading || publishing || !classes.length,
            onClick: publish,
          },
          publishing
            ? "处理中…"
            : !audience
              ? "核对接收范围"
              : !audience.receiptCount
                ? "重新核对接收范围"
                : "确认范围并发布通知",
        ),
      ),
    ),
    h(
      View,
      { className: "card notices-card" },
      h(
        View,
        { className: "row" },
        h(Text, { className: "title" }, "已发布"),
        h(
          Button,
          {
            className: "notice-refresh",
            size: "mini",
            disabled: loading || publishing,
            onClick: load,
          },
          loading ? "加载中" : "刷新",
        ),
      ),
      loading && notices.length === 0
        ? h(Text, { className: "empty-state" }, "正在加载家长通知…")
        : null,
      !loading && !error && notices.length === 0
        ? h(Text, { className: "empty-state" }, "还没有发布家长通知")
        : null,
      notices.map((notice) => {
        const summary = notice.receiptSummary || {};
        const isExpanded = expandedNoticeId === notice.id;
        const hasMatchingDetail =
          isExpanded &&
          receiptDetail &&
          receiptDetail.notice &&
          receiptDetail.notice.id === notice.id;
        // 旧版通知和任务都需要确认。只有明确标记为 false 才按普通通知展示。
        const needsConfirmation = notice.requiresConfirmation !== false;
        const labels = needsConfirmation
          ? { pending: "未查看", viewed: "已查看未确认", confirmed: "已确认" }
          : { pending: "未查看", viewed: "已查看" };
        const receipts = (
          hasMatchingDetail ? receiptDetail.receipts || [] : []
        ).map((receipt) => ({
          ...receipt,
          status: receiptStatus(receipt, needsConfirmation),
        }));
        const filtered = receiptFilter
          ? receipts.filter((r) => r.status === receiptFilter)
          : receipts;
        const total = summary.totalCount || 0;
        const viewed = summary.viewedCount || 0;
        const metrics = [
          ["接收", total],
          ["已查看", viewed],
          ...(needsConfirmation
            ? [
                ["已确认", summary.confirmedCount || 0],
                ["待确认", summary.pendingCount || 0],
              ]
            : [["未查看", Math.max(0, total - viewed)]]),
        ];

        return h(
          View,
          { className: "section", key: notice.id },
          h(
            View,
            { className: "notice-heading" },
            h(
              View,
              { className: "notice-heading-main" },
              h(Text, { className: "subtitle" }, notice.title),
              h(
                Text,
                { className: "notice-meta" },
                `${notice.class ? notice.class.name : "未命名班级"} · ${formatDateTime(notice.createdAt)}`,
              ),
            ),
            h(
              Text,
              {
                className: `notice-kind-badge ${needsConfirmation ? "notice-kind-important" : "notice-kind-notice"}`,
              },
              notice.kind === "task"
                ? "历史任务"
                : needsConfirmation
                  ? "重要通知"
                  : "普通通知",
            ),
          ),
          h(Text, { className: "notice-content" }, notice.content),
          notice.kind === "task"
            ? h(
                Text,
                { className: "notice-meta" },
                "历史任务仍需确认。确认仅表示家长已知晓。",
              )
            : null,
          needsConfirmation && notice.dueAt
            ? h(
                Text,
                { className: "notice-meta" },
                `${notice.kind === "task" ? "原截止时间" : "确认截止时间"} · ${formatDateTime(notice.dueAt)}`,
              )
            : null,
          h(
            View,
            {
              className: needsConfirmation
                ? "receipt-summary with-confirmation"
                : "receipt-summary",
            },
            metrics.map(([label, count]) =>
              h(
                Text,
                { key: label, className: "receipt-summary-text" },
                `${label} ${count}`,
              ),
            ),
          ),
          notice.unboundStudentCount > 0
            ? h(
                Text,
                { className: "warning-text" },
                `${notice.unboundStudentCount} 名学生无有效接收人，未生成回执。`,
              )
            : null,
          h(
            View,
            { className: "notice-card-actions" },
            h(
              Button,
              {
                className: "secondary-button",
                size: "mini",
                disabled: receiptLoading,
                onClick: () => toggleReceipts(notice.id),
              },
              isExpanded ? "收起回执" : "查看回执",
            ),
          ),
          isExpanded
            ? h(
                View,
                { className: "receipt-panel" },
                receiptLoading
                  ? h(Text, { className: "empty-state" }, "正在加载回执…")
                  : null,
                receiptError
                  ? h(
                      View,
                      null,
                      h(Text, { className: "error-text" }, receiptError),
                      h(
                        Button,
                        {
                          className: "secondary-button",
                          size: "mini",
                          onClick: () => loadReceipts(notice.id),
                        },
                        "重新加载",
                      ),
                    )
                  : null,
                !receiptLoading && !receiptError && hasMatchingDetail
                  ? h(
                      View,
                      null,
                      needsConfirmation
                        ? h(
                            Text,
                            { className: "muted" },
                            "待确认包括未查看和已查看未确认的家长。",
                          )
                        : null,
                      h(
                        View,
                        {
                          className: needsConfirmation
                            ? "receipt-filters with-confirmation"
                            : "receipt-filters",
                        },
                        [["", "全部"], ...Object.entries(labels)].map(
                          ([value, label]) =>
                            h(
                              Text,
                              {
                                key: label,
                                className:
                                  value === receiptFilter
                                    ? "receipt-filter selected"
                                    : "receipt-filter",
                                onClick: () => setReceiptFilter(value),
                              },
                              label +
                                " " +
                                (value
                                  ? receipts.filter((r) => r.status === value)
                                      .length
                                  : receipts.length),
                            ),
                        ),
                      ),
                      filtered.length === 0
                        ? h(Text, { className: "empty-state" }, "暂无家长回执")
                        : filtered.map((receipt) =>
                            h(
                              View,
                              { className: "receipt-row", key: receipt.id },
                              h(
                                View,
                                { className: "receipt-person" },
                                h(
                                  Text,
                                  { className: "receipt-person-name" },
                                  `${receipt.student ? receipt.student.name : "学生"} · ${receipt.parent ? receipt.parent.name : "家长"}`,
                                ),
                                h(
                                  Text,
                                  { className: "receipt-time" },
                                  receiptTimeText(receipt, needsConfirmation),
                                ),
                              ),
                              h(
                                Text,
                                {
                                  className: `receipt-status receipt-status-${receipt.status || "pending"}`,
                                },
                                labels[receipt.status],
                              ),
                            ),
                          ),
                    )
                  : null,
              )
            : null,
        );
      }),
    ),
  );
}
