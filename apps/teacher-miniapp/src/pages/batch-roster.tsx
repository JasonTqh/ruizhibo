import React, { useState } from "react";
import { View, Text, Button, ScrollView } from "@tarojs/components";
import type { BatchRow } from "../operation-summary";
import "./batch-roster.scss";

type Props = {
  title: string;
  rows: BatchRow[];
  busy: boolean;
  limit: number;
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
};

export function BatchRoster({
  title,
  rows,
  busy,
  limit,
  onClose,
  onConfirm,
}: Props) {
  const available = rows.filter((s) => !s.reason);
  const excluded = rows.filter((s) => s.reason);
  const defaults = available.filter((s) => !s.manualReason).map((s) => s.id);
  const [picked, setPicked] = useState(defaults);
  const selected = available
    .filter((s) => picked.includes(s.id))
    .map((s) => s.id);
  const all =
    selected.length > 0 && defaults.every((id) => picked.includes(id));
  const disabled = busy || !selected.length || selected.length > limit;
  const toggle = (id: string) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((v) => v !== id) : [...current, id],
    );
  return (
    <View className="operation-mask">
      <View className="operation-sheet">
        <Text className="operation-title">{title}</Text>
        <View className="operation-line">
          <Text>
            选中 {selected.length} 人 · 排除 {rows.length - selected.length} 人
          </Text>
          {(defaults.length > 0 || all) && (
            <Text
              className="operation-toggle"
              onClick={() =>
                !busy &&
                setPicked(all ? [] : [...new Set([...picked, ...defaults])])
              }
            >
              {all
                ? "取消全选"
                : defaults.length < available.length
                  ? "全选在店学生"
                  : "全选可选学生"}
            </Text>
          )}
        </View>
        <Text className="operation-caption">
          {!available.length
            ? "当前没有符合条件的学生。"
            : selected.length > limit
              ? `单次最多 ${limit} 人，请分批选择`
              : defaults.length < available.length
                ? "仅预选在店学生，其他可选学生请逐人核实后勾选。"
                : "请按实际参与情况核对，可点选取消。"}
        </Text>
        <ScrollView className="operation-list" scrollY>
          {excluded.map((s) => (
            <View key={s.id} className="operation-line operation-line--off">
              <Text>{s.name}</Text>
              <Text>{s.reason}</Text>
            </View>
          ))}
          {available.map((s) => (
            <View
              key={s.id}
              className="operation-line"
              onClick={() => !busy && toggle(s.id)}
            >
              <Text>
                {s.manualReason ? s.name + " · " + s.manualReason : s.name}
              </Text>
              <Text className="operation-toggle">
                {picked.includes(s.id) ? "✓ 已选" : "○ 未选"}
              </Text>
            </View>
          ))}
        </ScrollView>
        <View className="operation-confirm">
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            loading={busy}
            disabled={disabled}
            onClick={() => !disabled && onConfirm(selected)}
          >
            确认记录 {selected.length} 人
          </Button>
        </View>
      </View>
    </View>
  );
}
