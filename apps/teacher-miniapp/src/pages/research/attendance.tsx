import React, { useRef, useState } from "react";
import Taro from "@tarojs/taro";
import { Button, Text, View } from "@tarojs/components";
import { teacherRequest } from "../../api";

type Participant = { teacherId: string; teacher: { name: string }; status: string };
type Props = {
  activity: { id: string; startAt: string; participants: Participant[] };
  onSaved: (result: any) => void;
  onCancel: () => void;
};

export default function Attendance({ activity, onSaved, onCancel }: Props) {
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const enrolled = activity.participants.filter(p => p.status !== "cancelled");
  const present = enrolled.filter(p => marks[p.teacherId] === true);
  const absent = enrolled.filter(p => marks[p.teacherId] === false);
  const remaining = enrolled.length - present.length - absent.length;
  const started = Date.now() >= Date.parse(activity.startAt);

  async function save() {
    if (remaining || !enrolled.length || lock.current || !started) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const confirm = await Taro.showModal({
        title: "确认结束活动？",
        content: `报名 ${enrolled.length} 人，实到 ${present.length} 人，缺席 ${absent.length} 人。保存后不可修改。`,
        confirmText: "确认结束",
      });
      if (!confirm.confirm) return;
      const saved = await teacherRequest(`/teacher/research-activities/${activity.id}/attendance`, {
        method: "PATCH",
        data: { attendedIds: present.map(x => x.teacherId), absentIds: absent.map(x => x.teacherId) },
      });
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "点名未确认，请刷新查看最新活动状态。");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return <View className="research-detail">
    <Text className="research-detail__label">现场点名 · 实到 {present.length} · 缺席 {absent.length} · 待核对 {remaining}</Text>
    {!started && <Text className="research-detail__content">活动尚未开始，请在开始后刷新点名。</Text>}
    {!enrolled.length && <Text className="research-detail__content">暂无报名教师。</Text>}
    {enrolled.map(p => <View key={p.teacherId} className="attendance-row">
      <Text>{p.teacher.name}</Text>
      {[true, false].map(value => (
        <Button key={String(value)} size="mini" disabled={saving || !started}
          className={marks[p.teacherId] === value ? (value ? "attendance-yes" : "attendance-no") : ""}
          onClick={() => setMarks(all => ({ ...all, [p.teacherId]: value }))}>
          {marks[p.teacherId] === value ? "✓ " : ""}{value ? "出席" : "缺席"}
        </Button>
      ))}
    </View>)}
    {error && <Text className="research-feedback research-feedback--error">{error}</Text>}
    <View className="research-card__actions">
      <Button size="mini" className="research-button" disabled={saving} onClick={onCancel}>取消点名</Button>
      <Button size="mini" className="research-button research-button--primary" onClick={save} loading={saving}
        disabled={!enrolled.length || !!remaining || !started || saving}>保存点名并结束活动</Button>
    </View>
  </View>;
}
