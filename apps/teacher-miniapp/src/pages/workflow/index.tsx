// @ts-nocheck
import { batchRows, classLabel } from "../../operation-summary";
import { workflowClock, workflowSchedule } from "../../workflow-schedule";
import { BatchRoster } from "../batch-roster";
import { identityHints } from "../care/policy";
import React, { useState, useRef } from "react";
import { Button, Image, Text, Textarea, View } from "@tarojs/components";
import Taro, { useDidHide, useDidShow, useUnload } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import { resolveApiAssetUrl } from "../../config";
import "./index.scss";

const h = React.createElement;
const MAX_PHOTO_COUNT = 3;
const MAX_UPLOAD_SIZE = 10 * 1024 * 1024;

function canConfirmArrival(step, student) {
  return (
    step.stepKey === "arrive" &&
    student.effectiveStatus === "exception" &&
    student.pickupStatus === "picked_up" &&
    !student.isAbsent
  );
}

function awaitingArrival(step) {
  return (step.students || []).filter(
    (student) => student.followUp && canConfirmArrival(step, student),
  ).length;
}

export default function WorkflowPage() {
  const [sessions, setSessions] = useState([]);
  const [batchStep, setBatchStep] = useState(null);
  const saving = useRef(false);
  const loadSequence = useRef(0);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [loading, setLoading] = useState(true);
  const [checkingKey, setCheckingKey] = useState("");
  const [selectedPhotos, setSelectedPhotos] = useState({});
  const [studentPanel, setStudentPanel] = useState(null);
  const [expandedStudentKey, setExpandedStudentKey] = useState("");
  const [studentRemarks, setStudentRemarks] = useState({});
  const [error, setError] = useState("");

  const [dayOpen, setDayOpen] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const timer = useRef(null);
  const businessDate = useRef(workflowClock(nowMs).dateKey);
  const classRef = useRef(selectedClassId);
  classRef.current = selectedClassId;

  function ensureToday(session) {
    const today = workflowClock(Date.now()).dateKey;
    if (
      businessDate.current !== today ||
      (session.date && session.date.slice(0, 10) !== today)
    ) {
      throw new Error("流程日期已变化，请刷新今日流程后重新核对。");
    }
  }

  async function load(showLoading = true, targetId = "") {
    const sequence = ++loadSequence.current;
    if (showLoading) setLoading(true);
    setError("");
    try {
      const nextSessions = await teacherRequest("/teacher/workflow/today");
      if (sequence !== loadSequence.current) return;
      nextSessions.forEach(ensureToday);
      setSessions(nextSessions);
      setBatchStep(null);
      const desired = targetId || selectedClassId;
      if (
        desired &&
        !nextSessions.some((session) => session.class.id === desired)
      ) {
        setError("原班级已不可用，请重新选择班级");
      }
      setSelectedClassId(desired || nextSessions[0]?.class.id || "");
      setSelectedPhotos((current) =>
        removeCheckedSelections(current, nextSessions),
      );
      return nextSessions;
    } catch (loadError) {
      if (sequence !== loadSequence.current) return;
      setSessions([]);
      setBatchStep(null);
      setError(errorMessage(loadError, "流程加载失败，请重试。"));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  async function choosePhotos(key) {
    const current = selectedPhotos[key] || [];
    if (current.length >= MAX_PHOTO_COUNT) {
      Taro.showToast({
        title: `最多选择 ${MAX_PHOTO_COUNT} 张照片`,
        icon: "none",
      });
      return;
    }

    try {
      const result = await Taro.chooseMedia({
        count: MAX_PHOTO_COUNT - current.length,
        mediaType: ["image"],
        sourceType: ["album", "camera"],
        sizeType: ["compressed"],
      });
      const files = result.tempFiles || [];
      const oversizedCount = files.filter(
        (file) => Number(file.size || 0) > MAX_UPLOAD_SIZE,
      ).length;
      const paths = files
        .filter((file) => Number(file.size || 0) <= MAX_UPLOAD_SIZE)
        .map((file) => file.tempFilePath)
        .filter(Boolean);
      if (oversizedCount > 0) {
        Taro.showToast({ title: "单张照片不能超过 10 MB", icon: "none" });
      }
      if (!paths.length) return;
      setSelectedPhotos((value) => ({
        ...value,
        [key]: [...(value[key] || []), ...paths].slice(0, MAX_PHOTO_COUNT),
      }));
    } catch (chooseError) {
      if (!String(chooseError?.errMsg || chooseError).includes("cancel")) {
        Taro.showToast({ title: "照片选择失败，请重试", icon: "none" });
      }
    }
  }

  function removePhoto(key, path) {
    setSelectedPhotos((current) => ({
      ...current,
      [key]: (current[key] || []).filter((item) => item !== path),
    }));
  }

  function previewPhotos(paths, currentPath) {
    const urls = paths.map((path) => resolveApiAssetUrl(path));
    Taro.previewImage({
      urls,
      current: resolveApiAssetUrl(currentPath),
    });
  }

  async function batchComplete(session, step, studentIds) {
    if (
      saving.current ||
      step.checked ||
      !studentIds.length ||
      session.class.id !== selectedClassId
    )
      return;
    const key = classPhotoKey(session.id, step.id);
    const localPhotos = selectedPhotos[key] || [];
    if (step.requirePhoto && localPhotos.length === 0) {
      Taro.showToast({ title: "请先上传打卡照片", icon: "none" });
      return;
    }

    saving.current = true;
    setCheckingKey(key);
    setError("");
    try {
      ensureToday(session);
      const photoUrls = [];
      for (const path of localPhotos) {
        try {
          const asset = await uploadWorkflowImage(path);
          photoUrls.push(asset.url);
        } catch (uploadError) {
          throw new Error(
            `照片上传失败：${errorMessage(uploadError, "请检查网络后重试")}`,
          );
        }
      }
      ensureToday(session);
      await teacherRequest(
        `/teacher/workflow/${session.id}/steps/${step.id}/batch-complete`,
        { method: "POST", data: { photoUrls, studentIds } },
      );
      setSelectedPhotos((current) => ({ ...current, [key]: [] }));
      await load(false);
      Taro.showToast({
        title: `已完成 ${studentIds.length} 人`,
        icon: "success",
      });
    } catch (checkError) {
      if ([403, 404, 409].includes(checkError?.statusCode)) await load(false);
      setError(
        errorMessage(checkError, "打卡失败，照片和输入已保留，请重试。"),
      );
    } finally {
      setBatchStep(null);
      saving.current = false;
      setCheckingKey("");
    }
  }

  async function resolveStudent(session, step, student, status) {
    const arrival = status === "confirm-arrival";
    const followUp = status === "follow-up" || arrival;
    if (
      saving.current ||
      session.class.id !== classRef.current ||
      (arrival
        ? !canConfirmArrival(step, student)
        : followUp
          ? student.effectiveStatus !== "exception" || student.followUp
          : student.effectiveStatus !== "pending")
    )
      return;
    const key = studentStepKey(session.id, step.id, student.id);
    const remark = String(studentRemarks[key] || "").trim();
    if (
      (["skip", "exception"].includes(status) ||
        (followUp && !student.followUp)) &&
      !remark
    ) {
      Taro.showToast({
        title: followUp ? "请填写跟进结果" : "请填写处理原因",
        icon: "none",
      });
      return;
    }
    saving.current = true;
    setCheckingKey(key);
    setError("");
    const version = loadSequence.current;
    let sent = false;
    try {
      ensureToday(session);
      if (arrival) {
        const hint = identityHints(step.students).get(student.id);
        const name = [student.name, hint].filter(Boolean).join(" · ");
        const answer = await Taro.showModal({
          title: "已当面核实学生到店？",
          content: `${classLabel(session.class)}\n${name} · 教师接送\n确认后将${student.followUp ? "" : "保存跟进，并"}登记到店和考勤。`,
          cancelText: "返回",
          confirmText: "确认到店",
          confirmColor: "#20694f",
        });
        if (
          !answer.confirm ||
          version !== loadSequence.current ||
          session.class.id !== classRef.current
        )
          return;
      }
      const photoUrls = [];
      for (const path of followUp ? [] : selectedPhotos[key] || []) {
        const asset = await uploadWorkflowImage(path);
        photoUrls.push(asset.url);
      }
      ensureToday(session);
      sent = true;
      await teacherRequest(
        `/teacher/workflow/${session.id}/steps/${step.id}/students/${student.id}/${status}`,
        {
          method: "POST",
          data:
            arrival && student.followUp
              ? {}
              : followUp
                ? { result: remark }
                : { remark: remark || undefined, photoUrls },
        },
      );
      if (version !== loadSequence.current) return;
      setSelectedPhotos((current) => ({ ...current, [key]: [] }));
      setStudentRemarks((current) => ({ ...current, [key]: "" }));
      if (!followUp) setExpandedStudentKey("");
      else
        setStudentPanel({
          ...studentPanel,
          stepId: step.id,
          filter: "exception",
        });
      const latest = await load(false);
      if (latest)
        Taro.showToast({
          title: arrival ? "已确认到店" : followUp ? "跟进已保存" : "处理成功",
          icon: "success",
        });
    } catch (actionError) {
      if (version !== loadSequence.current) return;
      if (followUp && sent) {
        // A lost reply can hide a committed transaction. Re-read without replaying it.
        setStudentPanel({
          ...studentPanel,
          stepId: step.id,
          filter: "exception",
        });
        const latest = await load(false);
        if (!latest) return;
        const updated = latest
          .find((s) => s.id === session.id)
          ?.steps.find((item) => item.id === step.id)
          ?.students.find((item) => item.id === student.id);
        if (!updated) return;
        const arrived = ["in_care", "left"].includes(updated.pickupStatus);
        if (updated.followUp && (!arrival || arrived)) {
          setStudentRemarks((current) => ({ ...current, [key]: "" }));
          Taro.showToast({
            title: arrival ? "已查到到店和跟进记录" : "已查到跟进记录",
            icon: "none",
          });
        } else {
          setError(
            arrival && arrived
              ? "已查到到店记录，跟进尚未保存。请核对后单独保存跟进。"
              : errorMessage(
                  actionError,
                  "未查到本次记录，已刷新名单，请核对后再操作。",
                ),
          );
        }
        return;
      }
      if ([403, 404, 409].includes(actionError?.statusCode)) await load(false);
      setError(errorMessage(actionError, "学生流程处理失败，请重试。"));
    } finally {
      saving.current = false;
      setCheckingKey("");
    }
  }

  function closePanels() {
    setDayOpen(false);
    setStudentPanel(null);
    setExpandedStudentKey("");
    setBatchStep(null);
  }

  function stopClock() {
    clearTimeout(timer.current);
  }

  // Only the label changes at a slot boundary. Keep an open roster tied
  // to the teacher's original step until they cancel or confirm it.
  function updateClock() {
    stopClock();
    const now = Date.now();
    const today = workflowClock(now).dateKey;
    const changed = businessDate.current !== today;
    setNowMs(now);
    if (changed) {
      businessDate.current = today;
      closePanels();
      setSelectedPhotos({});
      setStudentRemarks({});
      setSessions([]);
    }
    timer.current = setTimeout(
      () => {
        if (updateClock()) void load(true, classRef.current);
      },
      60000 - (now % 60000),
    );
    return changed;
  }

  useDidShow(() => {
    updateClock();
    const target = Taro.getStorageSync("teacherWorkflowTarget");
    if (target) Taro.removeStorageSync("teacherWorkflowTarget");
    if (target?.classId) {
      setSelectedClassId(target.classId);
      closePanels();
    }
    void load(true, target?.classId);
  });
  useDidHide(stopClock);
  useUnload(stopClock);

  const selectedSession = sessions.find(
    (session) => session.class.id === selectedClassId,
  );
  const schedule = workflowSchedule(selectedSession?.steps || [], nowMs);
  const checked = schedule.ordered.filter((step) => step.checked).length;
  const needsClass = sessions.length > 0 && !selectedSession;

  function openCare() {
    if (loading || saving.current || needsClass) return;
    const query = selectedClassId
      ? `?classId=${encodeURIComponent(selectedClassId)}`
      : "";
    Taro.navigateTo({ url: "/pages/care/index" + query });
  }

  return h(
    View,
    { className: "workflow-page" },
    h(
      View,
      { className: "workflow-hero" },
      h(
        View,
        { className: "workflow-hero__heading" },
        h(Text, { className: "workflow-title" }, "一日流程"),
        h(Text, { className: "workflow-clock" }, schedule.clock),
      ),
      h(
        View,
        { className: "workflow-hero__meta" },
        h(
          Text,
          null,
          selectedSession ? classLabel(selectedSession.class) : "今日安排",
        ),
        h(
          Text,
          { className: "workflow-date" },
          formatToday(schedule.dateKey) + " · 北京时间",
        ),
      ),
    ),
    h(
      View,
      { className: "workflow-actions" },
      h(
        Text,
        { className: "workflow-progress" },
        !loading && schedule.ordered.length
          ? `本班已完成 ${checked}/${schedule.ordered.length} 项`
          : "",
      ),
      h(
        Button,
        {
          className: "workflow-care-entry",
          size: "mini",
          disabled: loading || Boolean(checkingKey) || needsClass,
          onClick: openCare,
        },
        "记录特殊情况",
      ),
      h(
        Button,
        {
          className: "workflow-refresh",
          size: "mini",
          loading,
          disabled: loading || Boolean(checkingKey),
          onClick: () => load(),
        },
        "刷新",
      ),
    ),
    sessions.length > 0 && (sessions.length > 1 || !selectedSession)
      ? h(
          View,
          { className: "workflow-class-tabs" },
          ...sessions.map((session) =>
            h(
              View,
              {
                className: `workflow-class-tab${session.id === selectedSession?.id ? " workflow-class-tab--active" : ""}`,
                key: session.id,
                onClick: () => {
                  if (saving.current || loading) return;
                  setSelectedClassId(session.class.id);
                  closePanels();
                  setError("");
                },
              },
              h(Text, null, classLabel(session.class)),
            ),
          ),
        )
      : null,
    error
      ? h(
          View,
          { className: "workflow-error" },
          h(Text, { className: "workflow-error__text" }, error),
          h(
            Button,
            {
              size: "mini",
              className: "workflow-error__retry",
              onClick: () => load(),
            },
            "重试",
          ),
        )
      : null,
    batchStep && selectedSession
      ? h(BatchRoster, {
          title: classLabel(selectedSession.class) + " · " + batchStep.name,
          rows: workflowRows(batchStep),
          limit: 100,
          busy: Boolean(checkingKey),
          onClose: () => setBatchStep(null),
          onConfirm: (ids) => batchComplete(selectedSession, batchStep, ids),
        })
      : null,
    loading
      ? h(Text, { className: "workflow-empty" }, "正在加载今日流程…")
      : sessions.length === 0
        ? h(
            View,
            { className: "workflow-empty-card" },
            h(Text, { className: "workflow-empty__icon" }, "日"),
            h(Text, { className: "workflow-empty__title" }, "今日暂无流程安排"),
            h(
              Text,
              { className: "workflow-empty__copy" },
              "请确认班级归属和启用中的流程模板。",
            ),
          )
        : selectedSession &&
          h(SessionCard, {
            key: selectedSession.id,
            session: selectedSession,
            schedule,
            dayOpen,
            onToggleDay: () => {
              if (dayOpen) {
                setStudentPanel(null);
                setExpandedStudentKey("");
              }
              setDayOpen(!dayOpen);
            },
            checkingKey,
            selectedPhotos,
            onChoosePhotos: choosePhotos,
            onRemovePhoto: removePhoto,
            onPreviewPhotos: previewPhotos,
            onBatchComplete: (_, step) => setBatchStep(step),
            onResolveStudent: resolveStudent,
            studentPanel,
            onFilterChange: (stepId, filter, alert = false) => {
              if (saving.current) return;
              setStudentPanel(filter ? { stepId, filter, alert } : null);
              setExpandedStudentKey("");
            },
            expandedStudentKey,
            onToggleStudent: (key) =>
              setExpandedStudentKey((current) => (current === key ? "" : key)),
            studentRemarks,
            onRemarkChange: (key, value) =>
              setStudentRemarks((current) => ({ ...current, [key]: value })),
          }),
  );
}

function SessionCard({
  session,
  schedule,
  dayOpen,
  onToggleDay,
  checkingKey,
  selectedPhotos,
  onChoosePhotos,
  onRemovePhoto,
  onPreviewPhotos,
  onBatchComplete,
  onResolveStudent,
  studentPanel,
  onFilterChange,
  expandedStudentKey,
  onToggleStudent,
  studentRemarks,
  onRemarkChange,
}) {
  const { ordered, current, next, phase, overdue } = schedule;
  if (!ordered.length)
    return h(Text, { className: "workflow-empty" }, "该班级暂无流程步骤");

  function details(step) {
    return h(StudentStepPanel, {
      session,
      step,
      checkingKey,
      selectedPhotos,
      filter: studentPanel.filter,
      onFilterChange: (filter) =>
        onFilterChange(step.id, filter, studentPanel.alert),
      expandedStudentKey,
      onToggleStudent,
      studentRemarks,
      onRemarkChange,
      onChoosePhotos,
      onRemovePhoto,
      onPreviewPhotos,
      onResolveStudent,
    });
  }

  function renderStep(step) {
    const key = classPhotoKey(session.id, step.id);
    const localPhotos = selectedPhotos[key] || [];
    const active = current === step;
    const expanded = studentPanel?.stepId === step.id && !studentPanel.alert;
    const students = step.students || [];
    const pending = students.some((s) => s.effectiveStatus === "pending");
    const rows = workflowRows(step);
    const status = schedule.statusOf(step);
    const stateLabel = step.checked
      ? "已完成" +
        (step.checkedAt ? " " + formatCheckedTime(step.checkedAt) : "")
      : status === "past"
        ? "待补打卡"
        : status === "future"
          ? "未开始"
          : status === "unscheduled"
            ? "未排时段"
            : "待处理";

    return h(
      View,
      {
        className: active
          ? "workflow-step workflow-step--current"
          : "workflow-step",
        key: step.id,
      },
      active
        ? h(
            View,
            { className: "workflow-line" },
            h(Text, { className: "workflow-pill" }, "当前环节"),
            h(Text, { className: "workflow-time" }, step.timeRange),
          )
        : null,
      h(
        View,
        { className: "workflow-line" },
        h(
          View,
          { className: "workflow-step__label" },
          h(Text, { className: "workflow-step-name" }, step.name),
          !active && step.timeRange
            ? h(Text, { className: "workflow-time" }, step.timeRange)
            : null,
        ),
        step.checked || !active
          ? h(
              Text,
              {
                className:
                  "workflow-status" +
                  (step.checked ? " workflow-status--done" : ""),
              },
              stateLabel,
            )
          : null,
      ),
      !step.checked && (active || expanded)
        ? h(Text, { className: "workflow-step__count" }, rosterSummary(rows))
        : null,
      step.requirePhoto && !step.checked
        ? h(PhotoEvidenceEditor, {
            paths: localPhotos,
            disabled: Boolean(checkingKey),
            onChoose: () => onChoosePhotos(key),
            onRemove: (path) => onRemovePhoto(key, path),
            onPreview: (path) => onPreviewPhotos(localPhotos, path),
          })
        : null,
      step.checked && step.photoUrls?.length
        ? h(PhotoEvidencePreview, {
            paths: step.photoUrls,
            onPreview: (path) => onPreviewPhotos(step.photoUrls, path),
          })
        : null,
      students.length
        ? h(
            View,
            { className: "workflow-step__actions" },
            !step.checked
              ? h(
                  Button,
                  {
                    size: "mini",
                    className: "workflow-check-button",
                    disabled:
                      Boolean(checkingKey) ||
                      (step.requirePhoto && localPhotos.length === 0),
                    onClick: () => onBatchComplete(session, step),
                  },
                  checkingKey === key ? "提交中" : "核对名单",
                )
              : null,
            h(
              Button,
              {
                size: "mini",
                className: "workflow-details-toggle",
                disabled: Boolean(checkingKey),
                onClick: () =>
                  onFilterChange(
                    step.id,
                    expanded ? null : pending ? "pending" : "all",
                  ),
              },
              expanded ? "收起明细" : "查看明细",
            ),
          )
        : !active
          ? h(Text, { className: "workflow-step__count" }, "暂无学生")
          : null,
      expanded && students.length ? details(step) : null,
    );
  }

  const alerts = ordered.filter(
    (step) =>
      step.studentSummary?.pendingFollowUps ||
      awaitingArrival(step) ||
      (studentPanel?.alert && studentPanel.stepId === step.id),
  );
  const previous =
    !studentPanel?.alert &&
    ordered.find(
      (step) => step.id === studentPanel?.stepId && step !== current,
    );
  const phaseLabel = {
    before: "尚未开始",
    gap: "环节间歇",
    after: "今日时段已结束",
    unscheduled: "暂无有效时段",
  }[phase];
  const outstanding = ordered.filter((step) => !step.checked).length;
  return h(
    View,
    { className: "workflow-class-card" },
    ...alerts.map((step) => {
      const open = studentPanel?.alert && studentPanel.stepId === step.id;
      const count = step.studentSummary?.pendingFollowUps || 0;
      const waiting = awaitingArrival(step);
      const label = [
        count && `${count} 条异常待跟进`,
        waiting && `${waiting} 人待到店`,
      ]
        .filter(Boolean)
        .join(" · ");
      return h(
        View,
        {
          className: label
            ? "workflow-warning"
            : "workflow-warning workflow-warning--done",
          key: "alert-" + step.id,
        },
        h(
          Button,
          {
            className: label ? "workflow-alert" : "workflow-result",
            disabled: Boolean(checkingKey),
            onClick: () =>
              onFilterChange(step.id, open ? null : "follow", true),
          },
          h(Text, null, step.name + " · " + (label || "异常已跟进")),
          h(Text, { className: "workflow-link" }, open ? "收起 ↑" : "查看 ›"),
        ),
        open ? details(step) : null,
      );
    }),
    current
      ? renderStep(current)
      : h(
          View,
          { className: "workflow-idle" },
          h(Text, { className: "workflow-pill" }, phaseLabel),
          h(
            Text,
            { className: "workflow-step-name" },
            next
              ? `${schedule.startOf(next)} 开始${next.name}`
              : outstanding
                ? `还有 ${outstanding} 个环节待处理`
                : "今日环节已完成",
          ),
          h(
            Text,
            { className: "workflow-step__count" },
            phase === "unscheduled"
              ? "请展开全天安排，按实际情况处理。"
              : phase === "after"
                ? "可在全天安排中核实打卡记录。"
                : "可展开全天安排，提前查看流程。",
          ),
        ),
    current && next
      ? h(
          View,
          { className: "workflow-next" },
          h(
            View,
            { className: "workflow-step__label" },
            h(Text, { className: "workflow-time" }, "下一项"),
            h(Text, { className: "workflow-step-name" }, next.name),
          ),
          h(
            Text,
            { className: "workflow-link" },
            schedule.startOf(next) + " 开始",
          ),
        )
      : null,
    !dayOpen && previous ? renderStep(previous) : null,
    h(
      View,
      { className: "workflow-day" },
      h(
        Button,
        {
          className: "workflow-day-toggle",
          disabled: Boolean(checkingKey),
          onClick: onToggleDay,
        },
        h(Text, null, `全天安排 · ${ordered.length} 个环节`),
        h(
          Text,
          { className: "workflow-overdue" },
          overdue.length ? `${overdue.length} 项待补` : "",
        ),
        h(Text, { className: "workflow-link" }, dayOpen ? "收起 ↑" : "展开 ↓"),
      ),
      dayOpen
        ? ordered.map((step) =>
            step === current
              ? h(
                  View,
                  { className: "workflow-day-current", key: step.id },
                  h(Text, null, `${schedule.startOf(step)} · ${step.name}`),
                  h(Text, { className: "workflow-pill" }, "当前环节"),
                )
              : renderStep(step),
          )
        : null,
    ),
  );
}

function workflowRows(step) {
  return batchRows(
    step.students || [],
    "workflow",
    step.requiresInCare !== false,
  );
}

function rosterSummary(rows) {
  if (!rows.length) return "暂无学生";
  const counts = new Map();
  for (const row of rows) {
    const reason = row.reason || row.manualReason || "可核对";
    counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  const selected = counts.get("可核对") || 0;
  counts.delete("可核对");
  return [
    selected ? `${selected} 人可核对` : "暂无预选学生",
    ...Array.from(counts, ([reason, count]) => `${count} 人${reason}`),
  ].join(" · ");
}

function StudentStepPanel({
  session,
  step,
  checkingKey,
  selectedPhotos,
  filter,
  onFilterChange,
  expandedStudentKey,
  onToggleStudent,
  studentRemarks,
  onRemarkChange,
  onChoosePhotos,
  onRemovePhoto,
  onPreviewPhotos,
  onResolveStudent,
}) {
  const students = step.students || [];
  const waiting = awaitingArrival(step);
  const pending = step.studentSummary?.pendingFollowUps || 0;
  const identities = identityHints(students);
  const filters = [
    ["all", "全部"],
    ["pending", "待处理"],
    [
      "follow",
      waiting
        ? pending
          ? `跟进 / 到店 ${pending + waiting}`
          : `待到店 ${waiting}`
        : `待跟进 ${pending}`,
    ],
    ["completed", "已完成"],
    ["exception", "异常"],
    ["skipped", "跳过"],
  ];
  const visible = students.filter((student) =>
    filter === "follow"
      ? student.effectiveStatus === "exception" &&
        (!student.followUp || canConfirmArrival(step, student))
      : filter === "all" || student.effectiveStatus === filter,
  );
  const summary = step.studentSummary || {};

  return h(
    View,
    { className: "student-workflow" },
    h(
      View,
      { className: "student-workflow__summary" },
      summaryItem("已完成", summary.completed, "completed"),
      summaryItem("待处理", summary.pending, "pending"),
      summaryItem("跳过", summary.skipped, "skipped"),
      summaryItem("异常", summary.exception, "exception"),
      summaryItem("缺勤", summary.absent, "absent"),
    ),
    h(
      View,
      { className: "student-workflow__filters" },
      ...filters.map(([value, label]) =>
        h(
          View,
          {
            className: `student-filter${filter === value ? " student-filter--active" : ""}`,
            key: value,
            onClick: () => onFilterChange(value),
          },
          h(Text, null, label),
        ),
      ),
    ),
    visible.length
      ? visible.map((student) => {
          const key = studentStepKey(session.id, step.id, student.id);
          const expanded = expandedStudentKey === key;
          return h(
            View,
            {
              className: `student-row student-row--${student.effectiveStatus}`,
              key: student.id,
            },
            h(
              View,
              {
                className: "student-row__heading",
                onClick: () => !checkingKey && onToggleStudent(key),
              },
              h(
                Text,
                {
                  className: `student-row__status student-row__status--${student.effectiveStatus}`,
                },
                workflowStatusIcon(student.effectiveStatus),
              ),
              h(
                View,
                { className: "student-row__main" },
                h(Text, { className: "student-row__name" }, student.name),
                identities.has(student.id)
                  ? h(
                      Text,
                      { className: "student-row__pickup" },
                      identities.get(student.id),
                    )
                  : null,
                h(
                  Text,
                  { className: "student-row__pickup" },
                  student.isAbsent
                    ? "今日缺勤"
                    : pickupStatusLabel(student.pickupStatus),
                ),
              ),
              h(
                View,
                { className: "student-row__result" },
                h(
                  Text,
                  { className: "student-row__result-label" },
                  student.effectiveStatus === "exception"
                    ? student.followUp
                      ? "已跟进"
                      : "待跟进"
                    : workflowStatusLabel(student.effectiveStatus),
                ),
                student.completedAt
                  ? h(
                      Text,
                      { className: "student-row__time" },
                      formatCheckedTime(student.completedAt),
                    )
                  : null,
              ),
              h(
                Text,
                { className: "student-row__arrow" },
                expanded ? "⌃" : "›",
              ),
            ),
            expanded
              ? h(StudentDetail, {
                  session,
                  step,
                  student,
                  keyValue: key,
                  checking: checkingKey === key,
                  disabled: Boolean(checkingKey),
                  paths: selectedPhotos[key] || [],
                  remark: studentRemarks[key] || "",
                  onRemarkChange,
                  onChoosePhotos,
                  onRemovePhoto,
                  onPreviewPhotos,
                  onResolveStudent,
                })
              : null,
          );
        })
      : h(Text, { className: "student-workflow__empty" }, "当前筛选下没有学生"),
  );
}

function StudentDetail({
  session,
  step,
  student,
  keyValue,
  checking,
  disabled,
  paths,
  remark,
  onRemarkChange,
  onChoosePhotos,
  onRemovePhoto,
  onPreviewPhotos,
  onResolveStudent,
}) {
  const pending = student.effectiveStatus === "pending";
  const signup =
    step.stepKey === "arrive" && student.effectiveStatus === "exception";
  const canArrive = canConfirmArrival(step, student);
  const timeline = h(StudentTodayTimeline, { session, studentId: student.id });
  return h(
    View,
    { className: "student-detail" },
    h(
      Text,
      { className: "student-detail__title" },
      `${student.name} · 今日托管`,
    ),
    signup ? h(ArrivalTotals, { students: step.students }) : timeline,
    student.remark
      ? h(
          View,
          { className: "student-detail__saved-remark" },
          h(Text, null, `处理说明：${student.remark}`),
        )
      : null,
    student.photoUrls?.length
      ? h(PhotoEvidencePreview, {
          paths: student.photoUrls,
          onPreview: (path) => onPreviewPhotos(student.photoUrls, path),
        })
      : null,
    student.effectiveStatus === "exception"
      ? h(
          View,
          { className: "workflow-follow" },
          h(
            Text,
            { className: "workflow-follow__label" },
            `原异常 · ${formatCheckedTime(student.completedAt)} · ${student.teacher?.name || "教师"}`,
          ),
          student.followUp
            ? h(
                View,
                null,
                h(
                  Text,
                  { className: "workflow-follow__label" },
                  `已跟进 · ${formatCheckedTime(student.followUp.createdAt)} · ${student.followUp.teacherName}`,
                ),
                h(Text, null, student.followUp.result),
              )
            : h(
                View,
                null,
                h(Textarea, {
                  value: remark,
                  placeholder: "补记实际跟进结果，原异常将保留",
                  maxlength: 500,
                  className: "student-detail__remark",
                  disabled,
                  onInput: (event) =>
                    onRemarkChange(keyValue, event.detail.value),
                }),
              ),
          !student.followUp || canArrive
            ? h(
                View,
                { className: "workflow-follow__actions" },
                !student.followUp
                  ? h(
                      Button,
                      {
                        className:
                          "workflow-follow__save" +
                          (canArrive
                            ? " workflow-follow__save--secondary"
                            : ""),
                        disabled: disabled || !remark.trim(),
                        onClick: () =>
                          onResolveStudent(session, step, student, "follow-up"),
                      },
                      canArrive ? "仅保存跟进" : "保存跟进结果",
                    )
                  : null,
                canArrive
                  ? h(
                      Button,
                      {
                        className: "workflow-follow__arrival",
                        disabled:
                          disabled || (!student.followUp && !remark.trim()),
                        onClick: () =>
                          onResolveStudent(
                            session,
                            step,
                            student,
                            "confirm-arrival",
                          ),
                      },
                      student.followUp ? "确认到店" : "到店并保存",
                    )
                  : null,
              )
            : null,
          canArrive
            ? h(
                Text,
                { className: "workflow-follow__tip" },
                student.followUp
                  ? "跟进已保存。请见到学生本人后再确认到店。"
                  : "学生仍在途中时，仅保存跟进。到店后可在此确认。",
              )
            : signup && student.pickupStatus === "in_care" && !student.isAbsent
              ? h(
                  Text,
                  { className: "workflow-follow__tip" },
                  "已到店，其他环节仍需单独核对。",
                )
              : null,
        )
      : null,
    signup ? timeline : null,
    pending
      ? h(
          React.Fragment,
          null,
          h(Textarea, {
            className: "student-detail__remark",
            value: remark,
            maxlength: 500,
            placeholder: "跳过或异常时必须填写原因",
            disabled,
            onInput: (event) => onRemarkChange(keyValue, event.detail.value),
          }),
          h(PhotoEvidenceEditor, {
            paths,
            disabled,
            title: "个人凭证（可选）",
            tip: "仅在需要时为该学生上传",
            onChoose: () => onChoosePhotos(keyValue),
            onRemove: (path) => onRemovePhoto(keyValue, path),
            onPreview: (path) => onPreviewPhotos(paths, path),
          }),
          h(
            View,
            { className: "student-detail__actions" },
            h(
              Button,
              {
                className: "student-action student-action--complete",
                loading: checking,
                disabled,
                onClick: () =>
                  onResolveStudent(session, step, student, "complete"),
              },
              "完成",
            ),
            h(
              Button,
              {
                className: "student-action student-action--skip",
                disabled,
                onClick: () => onResolveStudent(session, step, student, "skip"),
              },
              "跳过",
            ),
            h(
              Button,
              {
                className: "student-action student-action--exception",
                disabled,
                onClick: () =>
                  onResolveStudent(session, step, student, "exception"),
              },
              "异常",
            ),
          ),
        )
      : null,
  );
}

function ArrivalTotals({ students }) {
  const count = (status) =>
    students.filter(
      (student) =>
        (student.isAbsent ? "absent" : student.pickupStatus) === status,
    ).length;
  const figures = [
    ["in_care", "在店"],
    ["picked_up", "在途"],
    ["absent", "请假"],
    ["waiting_pickup", "待接"],
    ["left", "离店"],
  ];
  return h(
    View,
    { className: "workflow-arrival-totals" },
    ...figures.map(([status, label], i) => {
      const value = count(status);
      return value || i < 3
        ? h(Text, { key: status }, `${value} 人${label}`)
        : null;
    }),
  );
}

function StudentTodayTimeline({ session, studentId }) {
  const students = (session.steps || []).map((step) => ({
    step,
    student: (step.students || []).find((item) => item.id === studentId),
  }));
  const selected = students.find((item) => item.student)?.student;
  const rows = [
    {
      id: "pickup-arrival",
      name: "安全到店",
      effectiveStatus:
        selected?.pickupStatus === "in_care" ||
        selected?.pickupStatus === "left"
          ? "completed"
          : selected?.pickupStatus === "absent"
            ? "absent"
            : "pending",
      completedAt: selected?.pickupArrivedAt,
    },
    ...students.map(({ step, student }) => ({
      id: step.id,
      name: step.name,
      effectiveStatus: student?.effectiveStatus || "pending",
      completedAt: student?.completedAt,
    })),
  ];
  return h(
    View,
    { className: "student-timeline" },
    ...rows.map((row) =>
      h(
        View,
        { className: "student-timeline__row", key: row.id },
        h(
          Text,
          {
            className: `student-timeline__icon student-timeline__icon--${row.effectiveStatus}`,
          },
          workflowStatusIcon(row.effectiveStatus),
        ),
        h(Text, { className: "student-timeline__name" }, row.name),
        h(
          Text,
          { className: "student-timeline__value" },
          row.completedAt
            ? formatCheckedTime(row.completedAt)
            : workflowStatusLabel(row.effectiveStatus),
        ),
      ),
    ),
  );
}

function summaryItem(label, value = 0, status) {
  return h(
    View,
    { className: `student-summary student-summary--${status}` },
    h(Text, { className: "student-summary__value" }, String(value || 0)),
    h(Text, { className: "student-summary__label" }, label),
  );
}

function PhotoEvidenceEditor({
  paths,
  disabled,
  title = "打卡凭证",
  tip = "请拍摄现场照片后再打卡",
  onChoose,
  onRemove,
  onPreview,
}) {
  return h(
    View,
    { className: "workflow-photo-panel" },
    h(
      View,
      { className: "workflow-photo-heading" },
      h(Text, { className: "workflow-photo-title" }, title),
      h(Text, { className: "workflow-photo-tip" }, tip),
    ),
    h(
      View,
      { className: "workflow-photo-grid" },
      paths.map((path) =>
        h(
          View,
          { className: "workflow-photo-item", key: path },
          h(Image, {
            className: "workflow-photo-image",
            src: path,
            mode: "aspectFill",
            onClick: () => onPreview(path),
          }),
          h(
            View,
            {
              className: "workflow-photo-remove",
              onClick: () => onRemove(path),
            },
            "×",
          ),
        ),
      ),
      paths.length < MAX_PHOTO_COUNT
        ? h(
            Button,
            {
              className: "workflow-photo-add",
              disabled,
              onClick: onChoose,
            },
            h(Text, { className: "workflow-photo-add__icon" }, "+"),
            h(Text, { className: "workflow-photo-add__text" }, "拍照/相册"),
          )
        : null,
    ),
  );
}

function PhotoEvidencePreview({ paths, onPreview }) {
  return h(
    View,
    { className: "workflow-photo-panel workflow-photo-panel--done" },
    h(
      Text,
      { className: "workflow-photo-title" },
      `已上传凭证 · ${paths.length} 张`,
    ),
    h(
      View,
      { className: "workflow-photo-grid" },
      paths.map((path) =>
        h(Image, {
          className: "workflow-photo-image workflow-photo-image--done",
          key: path,
          src: resolveApiAssetUrl(path),
          mode: "aspectFill",
          onClick: () => onPreview(path),
        }),
      ),
    ),
  );
}

function removeCheckedSelections(current, sessions) {
  const next = { ...current };
  sessions.forEach((session) => {
    (session.steps || []).forEach((step) => {
      if (step.checked) delete next[classPhotoKey(session.id, step.id)];
      (step.students || []).forEach((student) => {
        if (student.effectiveStatus !== "pending") {
          delete next[studentStepKey(session.id, step.id, student.id)];
        }
      });
    });
  });
  return next;
}

function classPhotoKey(sessionId, stepId) {
  return `class:${sessionId}:${stepId}`;
}

function studentStepKey(sessionId, stepId, studentId) {
  return `student:${sessionId}:${stepId}:${studentId}`;
}

function workflowStatusLabel(status) {
  return (
    {
      pending: "待处理",
      completed: "已完成",
      skipped: "已跳过",
      exception: "异常",
      absent: "缺勤",
    }[status] || status
  );
}

function workflowStatusIcon(status) {
  return (
    {
      pending: "○",
      completed: "✓",
      skipped: "—",
      exception: "!",
      absent: "休",
    }[status] || "○"
  );
}

function pickupStatusLabel(status) {
  return (
    {
      waiting_pickup: "等待接送",
      picked_up: "接送途中",
      in_care: "已安全到店",
      left: "已安全离店",
      absent: "今日缺勤",
    }[status] || "接送状态待更新"
  );
}

async function uploadWorkflowImage(path) {
  const base64 = await readFileAsBase64(path);
  const size = base64ByteLength(base64);
  if (size > MAX_UPLOAD_SIZE) {
    throw new Error("单张照片不能超过 10 MB");
  }
  return teacherRequest("/files", {
    method: "POST",
    data: {
      fileName: fileNameFromPath(path),
      mimeType: imageMimeType(base64),
      base64,
      size,
      scene: "workflow",
    },
  });
}

function readFileAsBase64(path) {
  return new Promise((resolve, reject) => {
    Taro.getFileSystemManager().readFile({
      filePath: path,
      encoding: "base64",
      success: (result) => resolve(result.data),
      fail: reject,
    });
  });
}

function fileNameFromPath(path) {
  return path.split(/[\\/]/).pop() || `workflow-${Date.now()}.jpg`;
}

function imageMimeType(base64) {
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("iVBORw0KGgo")) return "image/png";
  if (base64.startsWith("R0lGOD")) return "image/gif";
  if (base64.startsWith("UklGR")) return "image/webp";
  throw new Error("仅支持 JPG、PNG、WebP 或 GIF 图片");
}

function base64ByteLength(base64) {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function formatCheckedTime(value) {
  if (!value) return "刚刚";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "刚刚";
  return workflowClock(date.getTime()).clock;
}

function formatToday(dateKey) {
  const [, month, day] = dateKey.split("-").map(Number);
  return month + "月" + day + "日";
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}
