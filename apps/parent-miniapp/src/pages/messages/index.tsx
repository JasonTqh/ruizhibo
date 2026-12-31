// @ts-nocheck
import React, { useMemo, useRef, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro, { useDidHide, useDidShow } from "@tarojs/taro";
import { parentRequest } from "../../api";
import {
  communicationSummary,
  loadNotices,
  needsConfirmation,
  noticeState,
  saveReceipt,
  syncCommunicationBadge,
  takeCommunicationSection,
} from "../../communication";
import "./index.scss";

const h = React.createElement;

export default function MessagesPage() {
  const [activeSection, setActiveSection] = useState("notices");
  const [notices, setNotices] = useState(null);
  const [conversations, setConversations] = useState(null);
  const [expandedReceiptIds, setExpandedReceiptIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] = useState("");
  const busy = useRef(false);
  const pageVersion = useRef(0);

  async function load() {
    if (busy.current) return;
    const version = pageVersion.current;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const [noticeResult, conversationResult] = await Promise.allSettled([
        loadNotices(),
        parentRequest("/parent/conversations"),
      ]);

      if (version !== pageVersion.current) return;
      const failedSections = [];
      let nextNotices = notices;
      let nextConversations = conversations;
      if (noticeResult.status === "fulfilled") {
        nextNotices = noticeResult.value;
        setNotices(nextNotices);
      } else {
        failedSections.push("家长通知");
      }
      if (conversationResult.status === "fulfilled") {
        nextConversations = conversationResult.value;
        setConversations(nextConversations);
      } else {
        failedSections.push("家校会话");
      }
      if (failedSections.length) {
        setError(`${failedSections.join("、")}加载失败，请重试。`);
      } else {
        syncCommunicationBadge(nextNotices, nextConversations);
      }
    } finally {
      if (version === pageVersion.current) {
        setLoading(false);
        busy.current = false;
      }
    }
  }

  useDidShow(() => {
    const target = takeCommunicationSection();
    if (target) setActiveSection(target);
    load();
  });
  useDidHide(() => {
    pageVersion.current++;
    busy.current = false;
    setPendingAction("");
  });

  const { unread, pending, unreadMessages } = useMemo(
    () => communicationSummary(notices ?? [], conversations ?? []),
    [notices, conversations],
  );

  async function recordReceipt(receipt, action) {
    if (busy.current) return;
    if (action === "confirm" && noticeState(receipt) !== "pending") return;
    const version = pageVersion.current;
    busy.current = true;
    setPendingAction(`${receipt.id}:${action}`);
    setError("");
    try {
      const updated = await saveReceipt(receipt.id, action);
      if (version !== pageVersion.current) return;
      const next = notices.map((item) =>
        item.id === receipt.id
          ? {
              ...item,
              viewedAt: updated.viewedAt,
              confirmedAt: updated.confirmedAt,
              status: updated.confirmedAt ? "confirmed" : "viewed",
            }
          : item,
      );
      setNotices(next);
      if (conversations) syncCommunicationBadge(next, conversations);
      if (action === "view") {
        setExpandedReceiptIds((current) => [...current, receipt.id]);
      } else {
        Taro.showToast({ title: "已确认知晓", icon: "success" });
      }
    } catch (error) {
      if (version === pageVersion.current) {
        setError(errorMessage(error, action === "view" ? "查看失败，请重试。" : "确认失败，请重试。"));
      }
    } finally {
      if (version === pageVersion.current) {
        setPendingAction("");
        busy.current = false;
      }
    }
  }

  function toggleNotice(receipt) {
    if (busy.current) return;
    if (noticeState(receipt) === "unread") return recordReceipt(receipt, "view");
    setExpandedReceiptIds((current) =>
      current.includes(receipt.id)
        ? current.filter((id) => id !== receipt.id)
        : [...current, receipt.id],
    );
  }

  function openConversation(conversation) {
    const title = `${conversation.student?.name || "孩子"} · ${conversation.teacher?.name || "老师"}`;
    Taro.navigateTo({
      url: `/pages/chat/index?conversationId=${conversation.id}&title=${encodeURIComponent(title)}`,
    });
  }

  return h(
    View,
    { className: "parent-messages-page" },
    h(
      View,
      { className: "communication-hero" },
      h(Text, { className: "communication-eyebrow" }, "家校协同"),
      h(Text, { className: "communication-title" }, "通知与沟通"),
      h(Text, { className: "communication-description" }, "普通通知查看即可。重要通知请在阅读后确认，确认仅代表已知晓。"),
      h(
        View,
        { className: "communication-summary" },
        summaryItem(notices ? String(unread.length) : "—", "未读通知"),
        h(View, { className: "communication-summary__divider" }),
        summaryItem(notices ? String(pending.length) : "—", "待确认通知"),
        h(View, { className: "communication-summary__divider" }),
        summaryItem(conversations ? String(unreadMessages) : "—", "未读消息"),
      ),
    ),
    h(
      View,
      { className: "communication-tabs" },
      sectionButton("notices", "家长通知", unread.length + pending.length, activeSection, setActiveSection),
      sectionButton("conversations", "家校会话", unreadMessages, activeSection, setActiveSection),
    ),
    h(
      View,
      { className: "communication-toolbar" },
      h(
        Text,
        { className: "communication-toolbar__hint" },
        loading ? "正在同步…" : error ? "同步未完成" : "进入页面已自动刷新",
      ),
      h(
        Button,
        {
          className: "communication-refresh",
          size: "mini",
          loading,
          disabled: loading || Boolean(pendingAction),
          onClick: () => load(),
        },
        "刷新",
      ),
    ),
    error
      ? h(
          View,
          { className: "communication-feedback communication-feedback--error" },
          h(Text, null, error),
          h(Button, { size: "mini", onClick: () => load() }, "重试"),
        )
      : null,
    activeSection === "notices"
      ? h(
          View,
          { className: "notice-list" },
          loading && !notices?.length
            ? h(Text, { className: "communication-feedback" }, "正在加载家长通知…")
            : null,
          !loading && notices?.length === 0
            ? emptyState("通", "暂无家长通知", "老师发布的新通知会显示在这里。")
            : null,
          notices?.map((receipt) =>
            renderNotice(receipt, {
              expanded: Boolean(receipt.viewedAt) && expandedReceiptIds.includes(receipt.id),
              loading,
              pendingAction,
              onToggle: toggleNotice,
              onConfirm: (item) => recordReceipt(item, "confirm"),
            }),
          ),
        )
      : h(
          View,
          { className: "parent-conversation-list" },
          loading && !conversations?.length
            ? h(Text, { className: "communication-feedback" }, "正在加载家校会话…")
            : null,
          !loading && conversations?.length === 0
            ? emptyState("聊", "暂无家校会话", "完成孩子绑定后，可在这里联系班级老师。")
            : null,
          conversations?.map((conversation) =>
            renderConversation(conversation, () => openConversation(conversation)),
          ),
        ),
  );
}

function summaryItem(value, label) {
  return h(
    View,
    { className: "communication-summary__item" },
    h(Text, { className: "communication-summary__value" }, value),
    h(Text, { className: "communication-summary__label" }, label),
  );
}

function sectionButton(key, label, count, activeSection, setActiveSection) {
  const active = activeSection === key;
  return h(
    View,
    {
      className: `communication-tab${active ? " communication-tab--active" : ""}`,
      onClick: () => setActiveSection(key),
    },
    h(Text, { className: "communication-tab__label" }, label),
    count
      ? h(Text, { className: "communication-tab__count" }, count > 99 ? "99+" : String(count))
      : null,
  );
}

function renderNotice(receipt, actions) {
  const notice = receipt.notice || {};
  const important = needsConfirmation(receipt);
  const kind = notice.kind === "task" ? "历史任务" : important ? "重要通知" : "普通通知";
  const state = noticeState(receipt);
  const status = { unread: "未读", pending: "待确认", viewed: "已查看", confirmed: "已确认" }[state];
  const tone = state === "unread" ? "new" : state === "pending" ? "pending" : "done";
  const viewing = actions.pendingAction === `${receipt.id}:view`;
  const confirming = actions.pendingAction === `${receipt.id}:confirm`;
  return h(
    View,
    {
      className: `parent-notice-card${tone === "done" ? " parent-notice-card--done" : ""}`,
      key: receipt.id,
    },
    h(
      View,
      { className: "parent-notice-card__top" },
      h(Text, { className: `parent-notice-kind${important ? " parent-notice-kind--important" : ""}` }, kind),
      h(Text, { className: `parent-notice-status parent-notice-status--${tone}` }, status),
    ),
    h(Text, { className: "parent-notice-title" }, notice.title || "未命名通知"),
    h(
      Text,
      { className: "parent-notice-source" },
      `${receipt.student?.name || "孩子"} · ${notice.class?.name || "班级"} · ${notice.teacher?.name || "老师"}`,
    ),
    actions.expanded
      ? h(
          View,
          { className: "parent-notice-detail" },
          h(Text, { className: "parent-notice-content" }, notice.content || "暂无详细内容"),
          notice.dueAt
            ? h(Text, { className: "parent-notice-deadline" }, `截止：${formatDate(notice.dueAt)}`)
            : null,
          h(Text, { className: "parent-notice-time" }, `发布：${formatDate(notice.createdAt)}`),
        )
      : h(
          Text,
          { className: "parent-notice-preview" },
          notice.content || "点击查看详情",
        ),
    h(
      View,
      { className: "parent-notice-actions" },
      h(
        Button,
        {
          className: "parent-notice-button",
          size: "mini",
          loading: viewing,
          disabled: actions.loading || Boolean(actions.pendingAction),
          onClick: () => actions.onToggle(receipt),
        },
        actions.expanded ? "收起" : "查看详情",
      ),
      actions.expanded && state === "pending"
        ? h(
            Button,
            {
              className: "parent-notice-button parent-notice-button--primary",
              size: "mini",
              loading: confirming,
              disabled: actions.loading || Boolean(actions.pendingAction),
              onClick: () => actions.onConfirm(receipt),
            },
            "确认已知晓",
          )
        : null,
    ),
  );
}

function renderConversation(conversation, onOpen) {
  const lastMessage = conversation.messages?.[0];
  const unread = Number(conversation.unreadCount || 0);
  const studentName = conversation.student?.name || "孩子";
  const teacherName = conversation.teacher?.name || "老师";
  return h(
    View,
    {
      className: `parent-conversation${unread ? " parent-conversation--unread" : ""}`,
      key: conversation.id,
      onClick: onOpen,
    },
    h(View, { className: "parent-conversation__avatar" }, h(Text, null, teacherName.slice(0, 1))),
    h(
      View,
      { className: "parent-conversation__body" },
      h(
        View,
        { className: "parent-conversation__top" },
        h(Text, { className: "parent-conversation__name" }, `${studentName} · ${teacherName}`),
        h(Text, { className: "parent-conversation__time" }, lastMessage ? formatShortDate(lastMessage.createdAt) : ""),
      ),
      h(
        View,
        { className: "parent-conversation__bottom" },
        h(Text, { className: "parent-conversation__preview" }, lastMessage ? lastMessage.content : "暂无消息，点击开始沟通"),
        unread
          ? h(Text, { className: "parent-conversation__unread" }, unread > 99 ? "99+" : String(unread))
          : h(Text, { className: "parent-conversation__arrow" }, "›"),
      ),
    ),
  );
}

function emptyState(icon, title, description) {
  return h(
    View,
    { className: "communication-empty" },
    h(Text, { className: "communication-empty__icon" }, icon),
    h(Text, { className: "communication-empty__title" }, title),
    h(Text, { className: "communication-empty__text" }, description),
  );
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "--";
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatShortDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const pad = (part) => String(part).padStart(2, "0");
  if (date.toDateString() === now.toDateString()) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function errorMessage(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}
