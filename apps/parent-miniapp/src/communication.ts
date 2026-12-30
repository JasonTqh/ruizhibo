import Taro from "@tarojs/taro";
import { parentRequest } from "./api";

type Receipt = {
  notice?: { requiresConfirmation?: boolean };
  viewedAt?: string | null;
  confirmedAt?: string | null;
};
type Conversation = { unreadCount?: number };
type Section = "notices" | "conversations";

export function needsConfirmation(receipt: Receipt) {
  // 旧通知和历史任务没有此字段，仍沿用原来的确认流程。
  return receipt.notice?.requiresConfirmation !== false;
}

export function noticeState(receipt: Receipt) {
  if (receipt.confirmedAt)
    return needsConfirmation(receipt) ? "confirmed" : "viewed";
  if (!receipt.viewedAt) return "unread";
  return needsConfirmation(receipt) ? "pending" : "viewed";
}

export function communicationSummary<T extends Receipt>(
  notices: T[],
  conversations: Conversation[],
) {
  // 同一份回执只计一次，重要通知查看后才从未读转入待确认。
  const unread = notices.filter((item) => noticeState(item) === "unread");
  const pending = notices.filter((item) => noticeState(item) === "pending");
  const unreadMessages = conversations.reduce(
    (total, item) => total + Number(item.unreadCount || 0),
    0,
  );
  return { unread, pending, unreadMessages };
}

export function syncCommunicationBadge(
  notices: Receipt[],
  conversations: Conversation[],
) {
  const { unread, pending, unreadMessages } = communicationSummary(
    notices,
    conversations,
  );
  const total = unread.length + pending.length + unreadMessages;
  const task = total
    ? Taro.setTabBarBadge({
        index: 2,
        text: total > 99 ? "99+" : String(total),
      })
    : Taro.removeTabBarBadge({ index: 2 });
  Promise.resolve(task).catch(() => undefined);
}

// switchTab 不支持 URL 参数。仅从首页点击入口时指定一次目标栏。
let nextSection: Section | undefined;

export function openCommunication(section: Section) {
  nextSection = section;
  Taro.switchTab({
    url: "/pages/messages/index",
    fail: () => {
      nextSection = undefined;
    },
  });
}

export function takeCommunicationSection() {
  const section = nextSection;
  nextSection = undefined;
  return section;
}

// 家长可能在回执写入期间切回首页。两个页面都等写入结束再取最新列表。
let receiptWrite: Promise<unknown> | undefined;

export async function saveReceipt(id: string, action: "view" | "confirm") {
  const request = parentRequest(`/parent/notice-receipts/${id}/${action}`, {
    method: "POST",
  });
  receiptWrite = request;
  try {
    return await request;
  } finally {
    if (receiptWrite === request) receiptWrite = undefined;
  }
}

export async function loadNotices() {
  await receiptWrite?.catch(() => undefined);
  return parentRequest("/parent/notices");
}
