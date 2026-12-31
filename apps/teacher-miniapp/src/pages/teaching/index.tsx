// @ts-nocheck
import React, { useMemo, useRef, useState } from "react";
import {
  Button,
  Input,
  Picker,
  Text,
  Textarea,
  View,
} from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { teacherRequest } from "../../api";
import LessonPage from "../lesson/index";
import SupervisionPanel from "./supervision";
import { GrowthPanel, HomeworkPanel } from "./student-work";
import {
  chinaDay,
  lessonQueues,
  recordFromLesson,
  visibleTags,
} from "../../teaching-workflow";
import "./index.scss";

const h = React.createElement;

export default function TeachingPage() {
  const [viewScope, setViewScope] = useState("mine");
  const [supervision, setSupervision] = useState(null);
  const [supervisionRefresh, setSupervisionRefresh] = useState(0);
  const [activeTab, setActiveTab] = useState("records");
  const [showArchive, setShowArchive] = useState(false);
  const [archiveDetail, setArchiveDetail] = useState(null);
  const [classes, setClasses] = useState([]);
  const [teachingRecords, setTeachingRecords] = useState([]);
  const [lessonPlans, setLessonPlans] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [drafts, setDrafts] = useState({});
  const [sourcePlan, setSourcePlan] = useState(null);
  const [formVisible, setFormVisible] = useState(false);
  const saveLock = useRef(false);
  const loadVersion = useRef(0);
  const [teachingForm, setTeachingForm] = useState({
    classId: "",
    date: todayValue(),
    course: "",
    content: "",
    tags: "",
  });
  const [loading, setLoading] = useState(true);
  const [savingRecord, setSavingRecord] = useState(false);
  const [error, setError] = useState("");

  async function load(showLoading = true) {
    const version = ++loadVersion.current;
    if (showLoading) setLoading(true);
    setError("");
    try {
      const [nextClasses, nextRecords, nextPlans, nextSupervision] =
        await Promise.all([
          teacherRequest("/teacher/classes"),
          teacherRequest("/teacher/teaching-records"),
          teacherRequest("/teacher/lesson-plans?scope=all"),
          teacherRequest("/teacher/supervision/context"),
        ]);
      if (version !== loadVersion.current) return;
      const defaultClassId = teachingForm.classId || nextClasses[0]?.id || "";
      setSupervision(nextSupervision);
      setClasses(nextClasses);
      setTeachingRecords(nextRecords);
      setLessonPlans(nextPlans);
      setSourcePlan((current) => {
        if (!current) return current;
        // Archiving then restoring a locked lesson changes its version, but keeps
        // the confirmed lesson and the teacher's unsaved reflection intact.
        const restored = nextPlans.find((plan) =>
          plan.id === current.id && plan.status === "published" &&
          plan.taughtAt === current.taughtAt && plan.classId === current.classId &&
          plan.theme === current.theme && plan.lessonDate === current.lessonDate &&
          plan.objectives === current.objectives && plan.content === current.content,
        );
        return restored || current;
      });
      setTeachingForm((current) => ({
        ...current,
        classId: current.classId || defaultClassId,
      }));
      return { plans: nextPlans, records: nextRecords };
    } catch (loadError) {
      if (version !== loadVersion.current) return;
      setError(
        errorMessage(loadError, "教学中心加载失败，请确认 API 已启动。"),
      );
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  async function saveTeachingRecord() {
    if (saveLock.current) return;
    const course = teachingForm.course.trim();
    const content = teachingForm.content.trim();
    if (!teachingForm.classId || !teachingForm.date || !course || !content) {
      Taro.showToast({
        title: "请填写班级、日期、课程主题和教学内容",
        icon: "none",
      });
      return;
    }

    saveLock.current = true;
    setSavingRecord(true);
    setError("");
    try {
      const saved = await teacherRequest("/teacher/teaching-records", {
        method: "POST",
        data: {
          classId: teachingForm.classId,
          date: new Date(`${teachingForm.date}T12:00:00+08:00`).toISOString(),
          course,
          content: sourcePlan
            ? `【备课目标】\n${sourcePlan.objectives}\n\n【备课内容】\n${sourcePlan.content}\n\n【课后教学记录】\n${content}`
            : content,
          tags: visibleTags(splitTags(teachingForm.tags)),
          ...(sourcePlan ? { lessonPlanId: sourcePlan.id, planUpdatedAt: sourcePlan.updatedAt } : {}),
        },
      });
      setTeachingForm((current) => ({
        ...current,
        course: "",
        content: "",
        tags: "",
      }));
      setSourcePlan(null);
      setFormVisible(false);
      await load(false);
      Taro.showToast({ title: saved.alreadySaved ? "已找回原记录，未重复保存" : "教学记录已保存", icon: "success" });
    } catch (saveError) {
      setError(errorMessage(saveError, "教学记录保存失败，请重试。"));
    } finally {
      saveLock.current = false;
      setSavingRecord(false);
    }
  }

  async function confirmLesson(plan) {
    if (saveLock.current || chinaDay(plan.lessonDate) > chinaDay()) return;
    saveLock.current = true;
    setSavingRecord(true);
    setError("");
    try {
      const result = await Taro.showModal({
        title: "确认已授课？",
        content: `${plan.class?.name} · ${plan.theme}。确认后教案将锁定，并移到待补齐列表。`,
        confirmText: "已授课",
      });
      if (!result.confirm) return;
      await teacherRequest(`/teacher/lesson-plans/${plan.id}/taught`, {
        method: "PATCH", data: { planUpdatedAt: plan.updatedAt },
      });
      setRefreshKey(key => key + 1);
      await load(false);
      Taro.showToast({ title: "已移至待补齐", icon: "success" });
    } catch (e) {
      setError(errorMessage(e, "请刷新核对授课状态"));
    } finally {
      saveLock.current = false;
      setSavingRecord(false);
    }
  }

  function openReflection(plan) {
    setShowArchive(false);
    setSourcePlan(plan);
    if (sourcePlan?.id !== plan.id) {
      setFormVisible(true);
      setTeachingForm(recordFromLesson(plan));
    }
    Taro.pageScrollTo({ scrollTop: 0, duration: 160 });
  }

  function canOpenReflection(plan) {
    if (!formVisible || sourcePlan?.id === plan.id) return true;
    if (!sourcePlan && !teachingForm.course && !teachingForm.content && !teachingForm.tags) return true;
    Taro.showToast({ title: "请先保存或取消正在填写的记录", icon: "none" });
    return false;
  }

  function completeLesson(plan) {
    if (!saveLock.current && canOpenReflection(plan)) openReflection(plan);
  }

  async function restoreLesson({ plan, record }) {
    if (loading || saveLock.current) return;
    const needsRecord = plan.taughtAt && !record;
    if (needsRecord && !canOpenReflection(plan)) return;
    const status = plan.taughtAt || record ? "published" : "draft";
    const hint = record ? "原教学记录会保留。" : needsRecord
      ? "保留已授课状态，接下来填写课后记录。"
      : "恢复后可在「备课计划 → 草稿」继续编辑。";
    saveLock.current = true;
    setSavingRecord(true);
    setError("");
    try {
      const result = await Taro.showModal({
        title: "恢复这份教案？",
        content: `${plan.class?.name || "班级"} · ${plan.theme}\n${hint}`,
        confirmText: "恢复",
      });
      if (!result.confirm) return;
      // A different device may have restored or edited this plan in the meantime.
      const plans = await teacherRequest("/teacher/lesson-plans?scope=all");
      const latest = plans.find((item) => item.id === plan.id);
      if (latest?.status !== "archived" || latest.updatedAt !== plan.updatedAt) {
        await load();
        Taro.showToast({ title: "教案已变化，请核对最新状态", icon: "none" });
        return;
      }
      await teacherRequest(`/teacher/lesson-plans/${plan.id}/status`, {
        method: "PATCH", data: { status },
      });
      setArchiveDetail(null);
      setRefreshKey(key => key + 1);
      const fresh = await load();
      if (!fresh) {
        if (needsRecord) setShowArchive(false);
        Taro.showToast({ title: "教案已恢复，请刷新列表", icon: "none" });
        return;
      }
      // Only open a new form if the restored version is still awaiting a record.
      if (needsRecord) {
        const { pending } = lessonQueues(fresh.plans, fresh.records);
        const restored = pending.find((item) => item.id === plan.id);
        if (restored) return openReflection(restored);
      }
      const hasRecord = fresh.records.some((item) => item.lessonPlanId === plan.id);
      Taro.showToast({
        title: hasRecord ? "已恢复，原记录已保留" : status === "draft" ? "已恢复到草稿箱" : "请核对最新授课状态",
        icon: "none",
      });
    } catch (e) {
      setError(errorMessage(e, "恢复失败，请刷新后重试。"));
    } finally {
      saveLock.current = false;
      setSavingRecord(false);
    }
  }

  function selectTab(tab) {
    if (saveLock.current) return;
    setActiveTab(tab);
    if (tab === "records") load();
  }

  useDidShow(() => {
    setSupervisionRefresh((value) => value + 1);
    load();
  });

  const scopeSwitch = supervision?.isSupervisor
    ? h(
        View,
        { className: "supervision-scope" },
        ...[
          ["mine", "我的教学"],
          ["campus", "校区教学"],
        ].map(([key, label]) =>
          h(
            Button,
            {
              key,
              className: viewScope === key ? "supervision-scope-active" : "",
              disabled: savingRecord,
              onClick: () => {
                setViewScope(key);
                if (key === "mine") load(false);
              },
            },
            label,
          ),
        ),
      )
    : null;
  const showCampus = viewScope === "campus" && supervision?.isSupervisor;

  const today = chinaDay();
  const { waiting: waitingPlans, pending: pendingPlans, archived } = useMemo(
    () => lessonQueues(lessonPlans, teachingRecords, today),
    [lessonPlans, teachingRecords, today],
  );

  return h(
    View,
    { className: "teaching-page" },
    h(
      View,
      { className: "teaching-header" },
      h(
        View,
        null,
        h(Text, { className: "teaching-header__eyebrow" }, "教师工作"),
        h(Text, { className: "teaching-header__title" }, "教学中心"),
      ),
      h(
        View,
        { className: "teaching-refresh", onClick: () => {
          if (saveLock.current) return;
          setRefreshKey(k => k + 1);
          load();
        } },
        h(Text, null, loading ? "加载中" : "↻ 刷新"),
      ),
    ),
    scopeSwitch,
    showCampus
      ? h(SupervisionPanel, {
          onContext: setSupervision,
          refreshKey: supervisionRefresh,
        })
      : null,
    h(
      View,
      { style: { display: showCampus ? "none" : "block" } },
      error
        ? h(
            View,
            { className: "teaching-error" },
            h(Text, null, error),
            h(
              Text,
              { className: "teaching-error__retry", onClick: () => load() },
              "重试",
            ),
          )
        : null,
      h(
        View,
        { className: "teaching-tabs" },
        topTab("lesson", "备课计划", "准备课程", activeTab, selectTab),
        topTab(
          "records",
          "教学记录",
          `${pendingPlans.length} 条待补齐`,
          activeTab,
          selectTab,
        ),
        topTab("homework", "作业", "发布与批改", activeTab, selectTab),
        topTab("growth", "成长", "观察与反馈", activeTab, selectTab),
      ),
      activeTab === "homework" && !showCampus ? h(HomeworkPanel, { classes, refreshKey, drafts, setDrafts }) : null,
      activeTab === "growth" && !showCampus ? h(GrowthPanel, { classes, refreshKey }) : null,
      activeTab === "records"
        ? h(View, { className: "record-mode-switch" },
            ...[[false, "教学记录", teachingRecords.length], [true, "已归档教案", archived.length]].map(([archive, label, count]) =>
              h(Button, {
                key: label,
                className: "record-mode-tab" + (showArchive === archive ? " record-mode-tab--active" : ""),
                disabled: savingRecord,
                onClick: () => setShowArchive(archive),
              }, loading ? label : `${label}  ${count}`),
            ),
          )
        : null,
      activeTab === "records" && showArchive
        ? renderArchive(archived, archiveDetail, setArchiveDetail, restoreLesson, loading, savingRecord)
        : null,
      activeTab === "records" && !showArchive
        ? renderRecordCenter({
            pendingPlans, waitingPlans, confirmLesson,
            sourcePlan,
            formVisible,
            openForm: () => setFormVisible(true),
            completeLesson,
            cancelLesson: () => {
              setSourcePlan(null);
              setFormVisible(false);
              setTeachingForm((current) => ({
                ...current,
                course: "",
                content: "",
                tags: "",
              }));
            },
            classes,
            teachingRecords,
            teachingForm,
            setTeachingForm,
            saveTeachingRecord,
            savingRecord,
            loading,
          })
        : null,
      h(
        View,
        { style: { display: activeTab === "lesson" ? "block" : "none" } },
        h(LessonPage, { embedded: true, refreshKey }),
      ),
    ),
  );
}

function renderArchive(archived, detail, setDetail, restore, loading, saving) {
  if (loading || !archived.length) {
    return h(View, { className: "teaching-card" },
      h(Text, { className: "teaching-empty" },
        loading ? "正在同步教案…" : "暂无归档教案。在备课计划中归档后，可在这里找回。"),
    );
  }
  return h(View, { className: "archive-list" },
    ...archived.map(({ plan, record }) => {
      const open = detail?.id === plan.id ? detail.section : "";
      const toggle = (section) =>
        setDetail(section === open ? null : { id: plan.id, section });
      const state = record ? "done" : plan.taughtAt ? "pending" : "untaught";
      return h(View, { key: plan.id, className: "teaching-card archive-card" },
        h(View, { className: "teaching-record__heading" },
          h(View, { className: "teaching-record__heading-main" },
            h(Text, { className: "teaching-record__course" }, plan.theme),
            h(Text, { className: "teaching-record__meta" },
              `${plan.class?.name || "班级"} · ${chinaDay(plan.lessonDate)} · ${plan.durationMinutes} 分钟`),
          ),
          h(Text, { className: `teaching-record__badge archive-state--${state}` },
            record ? "已补记" : plan.taughtAt ? "已授课 · 未补记" : "未授课"),
        ),
        h(View, { className: "archive-actions" },
          h(Button, { size: "mini", onClick: () => toggle("plan") },
            open === "plan" ? "收起教案" : "查看教案"),
          record && h(Button, { size: "mini", onClick: () => toggle("record") },
            open === "record" ? "收起记录" : "查看记录"),
          h(Button, {
            className: "archive-restore", size: "mini", disabled: saving,
            onClick: () => restore({ plan, record }),
          }, record ? "恢复为已发布" : plan.taughtAt ? "恢复并补记" : "恢复为草稿"),
        ),
        open === "plan" && h(View, { className: "archive-detail" },
          h(Text, { className: "archive-label" }, "教学目标"),
          h(Text, { className: "teaching-record__content" }, plan.objectives),
          h(Text, { className: "archive-label" }, "教学内容与步骤"),
          h(Text, { className: "teaching-record__content" }, plan.content),
        ),
        open === "record" && record && renderTeachingRecord(record),
      );
    }),
  );
}

function renderRecordCenter(props) {
  const {
    pendingPlans, waitingPlans, confirmLesson,
    sourcePlan,
    formVisible,
    openForm,
    completeLesson,
    cancelLesson,
    classes,
    teachingRecords,
    teachingForm,
    setTeachingForm,
    saveTeachingRecord,
    savingRecord,
    loading,
  } = props;
  const teachingClassIndex = selectedIndex(classes, teachingForm.classId);
  const sourceUnavailable = sourcePlan && !pendingPlans.some((plan) => plan.id === sourcePlan.id);

  return h(
    React.Fragment,
    null,
    !formVisible
      ? h(
          Button,
          { className: "teaching-primary-button new-record-button", onClick: openForm },
          "+ 新建教学记录",
        )
      : null,
    formVisible
      ? h(
          View,
          { className: "teaching-card teaching-form-card" },
          cardHeading(
            sourcePlan ? "补齐课后教学记录" : "新建教学记录",
            sourcePlan
              ? "备课信息已带入，请在授课结束后填写实际课堂情况"
              : "可从下方待补齐列表选择教案，也可直接记录课程",
          ),
          sourcePlan
            ? h(
                View,
                { className: "lesson-source" },
                h(
                  Text,
                  { className: "lesson-source__title" },
                  `${sourcePlan.class?.name || "班级"} · ${sourcePlan.theme}`,
                ),
                h(Text, null, `教学目标：${sourcePlan.objectives}`),
                h(
                  Text,
                  { className: "lesson-source__content" },
                  `备课内容：${sourcePlan.content}`,
                ),
                h(
                  Button,
                  {
                    size: "mini",
                    disabled: savingRecord,
                    onClick: cancelLesson,
                  },
                  "取消补齐",
                ),
              )
            : null,
          !sourcePlan
            ? pickerField(
                "班级 *",
                classes,
                teachingClassIndex,
                classes[teachingClassIndex]?.name || "暂无可用班级",
                (item) =>
                  setTeachingForm((current) => ({
                    ...current,
                    classId: item.id,
                  })),
              )
            : null,
          h(
            View,
            { className: "form-field" },
            h(Text, { className: "field-label" }, "日期 *"),
            h(
              Picker,
              {
                mode: "date",
                end: chinaDay(),
                value: teachingForm.date,
                onChange: (event) =>
                  setTeachingForm((current) => ({
                    ...current,
                    date: event.detail.value,
                  })),
              },
              h(View, { className: "picker-field" }, teachingForm.date),
            ),
          ),
          formInput(
            "课程主题 *",
            teachingForm.course,
            "例如：绘本精读《好饿的毛毛虫》",
            (value) =>
              setTeachingForm((current) => ({
                ...current,
                course: value,
              })),
          ),
          textareaField(
            sourcePlan ? "实际课堂情况与课后反思 *" : "教学内容 *",
            teachingForm.content,
            "填写实际完成内容、学生表现、教学效果和后续跟进事项",
            (value) =>
              setTeachingForm((current) => ({
                ...current,
                content: value,
              })),
          ),
          formInput(
            "标签（可选）",
            teachingForm.tags,
            "使用逗号分隔，例如：阅读,表达",
            (value) =>
              setTeachingForm((current) => ({ ...current, tags: value })),
          ),
          !loading && sourceUnavailable && h(Text, { className: "pending-lesson__status" },
            "教案已移出待补齐。请核对历史记录，或在「已归档教案」中恢复后继续填写。"),
          h(
            Button,
            {
              className: "teaching-primary-button",
              loading: savingRecord,
              disabled: loading || savingRecord || !!sourceUnavailable || classes.length === 0,
              onClick: saveTeachingRecord,
            },
            savingRecord
              ? "保存中…"
              : sourcePlan
                ? "保存课后记录"
                : "保存教学记录",
          ),
          !sourcePlan && h(Button, {
            className: "cancel-new-record", disabled: savingRecord, onClick: cancelLesson,
          }, "取消新建"),
        )
      : null,
    h(
      View,
      { className: "teaching-card" },
      cardHeading("待补齐", "已确认授课，请补充实际课堂情况"),
      loading
        ? h(Text, { className: "teaching-empty" }, "正在同步教案…")
        : pendingPlans.length
          ? pendingPlans.map((plan) =>
              h(
                View,
                { className: "pending-lesson", key: plan.id },
                h(Text, { className: "teaching-record__course" }, plan.theme),
                h(
                  Text,
                  { className: "teaching-record__meta" },
                  `${plan.class?.name || "班级"} · ${formatDay(plan.lessonDate)} · ${plan.durationMinutes} 分钟`,
                ),
                h(
                  Text,
                  { className: "pending-lesson__status" },
                  "已授课 · 待补齐",
                ),
                h(
                  Button,
                  {
                    className: "teaching-primary-button",
                    size: "mini",
                    disabled: savingRecord,
                    onClick: () => completeLesson(plan),
                  },
                  "授课后补齐记录",
                ),
              ),
            )
          : h(
              Text,
              { className: "teaching-empty" },
              "暂无待补齐记录，确认授课后会显示在这里",
            ),
    ),
    h(
      View,
      { className: "teaching-card" },
      cardHeading("待授课", "请在实际授课后确认"),
      loading ? h(Text, { className: "teaching-empty" }, "正在加载…")
        : !waitingPlans.length ? h(Text, { className: "teaching-empty" }, "暂无待授课教案")
        : waitingPlans.map(plan =>
            h(View, { className: "pending-lesson", key: plan.id },
              h(Text, { className: "teaching-record__course" }, plan.theme),
              h(Text, { className: "teaching-record__meta" }, `${plan.class?.name || "班级"} · ${chinaDay(plan.lessonDate)} · ${plan.durationMinutes} 分钟`),
              chinaDay(plan.lessonDate) > chinaDay()
                ? h(Text, { className: "pending-lesson__status" }, "授课日期未到")
                : h(Button, { className: "teaching-primary-button", size:"mini", disabled: savingRecord, onClick: () => confirmLesson(plan) }, "确认已授课"),
            ),
          ),
    ),
    h(
      View,
      { className: "teaching-card record-list-card" },
      cardHeading(
        "历史教学记录",
        teachingRecords.length ? `共 ${teachingRecords.length} 条` : "暂无记录",
      ),
      loading
        ? h(Text, { className: "teaching-empty" }, "正在加载教学记录…")
        : teachingRecords.length
          ? teachingRecords.map((record) => renderTeachingRecord(record))
          : h(
              Text,
              { className: "teaching-empty" },
              "保存第一条教学记录后会显示在这里",
            ),
    ),
  );
}

function topTab(key, title, meta, activeTab, setActiveTab) {
  return h(
    View,
    {
      className: `teaching-tab${activeTab === key ? " teaching-tab--active" : ""}`,
      onClick: () => setActiveTab(key),
    },
    h(Text, { className: "teaching-tab__title" }, title),
    h(Text, { className: "teaching-tab__meta" }, meta),
  );
}

function cardHeading(title, hint) {
  return h(
    View,
    { className: "teaching-card-heading" },
    h(Text, { className: "teaching-card-heading__title" }, title),
    h(Text, { className: "teaching-card-heading__hint" }, hint),
  );
}

function pickerField(label, items, index, display, onSelect) {
  return h(
    View,
    { className: "form-field" },
    h(Text, { className: "field-label" }, label),
    h(
      Picker,
      {
        range: items.map((item) => item.name),
        value: index,
        disabled: items.length === 0,
        onChange: (event) => {
          const item = items[Number(event.detail.value)];
          if (item) onSelect(item);
        },
      },
      h(
        View,
        {
          className: `picker-field${items.length ? "" : " picker-field-placeholder"}`,
        },
        display,
      ),
    ),
  );
}

function formInput(label, value, placeholder, onChange) {
  return h(
    View,
    { className: "form-field" },
    h(Text, { className: "field-label" }, label),
    h(Input, {
      className: "form-input",
      value,
      placeholder,
      onInput: (event) => onChange(event.detail.value),
    }),
  );
}

function textareaField(label, value, placeholder, onChange) {
  return h(
    View,
    { className: "form-field" },
    h(Text, { className: "field-label" }, label),
    h(Textarea, {
      className: "form-textarea",
      value,
      maxlength: 1000,
      placeholder,
      onInput: (event) => onChange(event.detail.value),
    }),
  );
}

function renderTeachingRecord(record) {
  return h(
    View,
    { className: "teaching-record", key: record.id },
    h(
      View,
      { className: "teaching-record__heading" },
      h(
        View,
        { className: "teaching-record__heading-main" },
        h(Text, { className: "teaching-record__course" }, record.course),
        h(
          Text,
          { className: "teaching-record__meta" },
          `${record.class.name} · ${formatDay(record.date)}`,
        ),
      ),
      h(Text, { className: "teaching-record__badge" }, record.lessonPlanId ? "已补齐" : "已完成"),
    ),
    record.lessonPlanId ? h(Text, { className: "teaching-record__meta" }, `教案编号 ${record.lessonPlanId} · 记录编号 ${record.id}`) : null,
    h(Text, { className: "teaching-record__content" }, record.content),
    visibleTags(record.tags).length
      ? h(
          View,
          { className: "teaching-record__tags" },
          ...visibleTags(record.tags).map((tag) =>
            h(Text, { className: "teaching-record__tag", key: tag }, tag),
          ),
        )
      : null,
  );
}

function selectedIndex(items, id) {
  return Math.max(
    0,
    items.findIndex((item) => item.id === id),
  );
}

function splitTags(value) {
  return Array.from(
    new Set(
      value
        .split(/[,，、]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 10);
}

function todayValue() {
  const date = new Date();
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDay(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "--";
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}
