import React, { useRef, useState } from "react";
import { View, Button, Text } from "@tarojs/components";
import { ROLE } from "../../config";
import { selectIdentity } from "../../api";
import "./index.scss";

const teacher = ROLE === "teacher";
const groups = teacher
  ? [
      {
        title: "入职与培训",
        rows: [
          ["register", "未注册新员工", "用模拟手机号体验邀请注册", "注册"],
          ["fresh", "刚入职教师", "从第一课开始学习", "0/7"],
          ["practical", "待实操确认", "第四课等待负责人确认", "3/7"],
          ["safety", "待安全确认", "查看最后一课的确认状态", "6/7"],
          ["qualified", "培训已合格", "查看本轮结果及岗位安排", "7/7"],
        ],
      },
      {
        title: "在岗工作",
        rows: [
          ["teacher", "在岗教师", "接送、照护、教学与家校沟通", "带班"],
          ["supervisor", "校区主管", "查看所辖校区的教学记录", "督导"],
        ],
      },
    ]
  : [
      {
        title: "家校联动",
        rows: [
          ["parent", "学生家长", "查看孩子的日报、作业、通知和消息", "家长"],
        ],
      },
    ];

export default function TrialSelector() {
  const lock = useRef(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  async function start(key: string, label: string) {
    if (lock.current) return;
    lock.current = true;
    setError("");
    setPending(key);
    try {
      await selectIdentity(key, label);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "请检查 Mac 上的验收服务和网络，再点击身份重试。",
      );
    } finally {
      lock.current = false;
      setPending("");
    }
  }
  return (
    <View className="trial-page">
      <View className="trial-intro">
        <Text className="trial-brand">
          锐之博 · {teacher ? "企业端" : "家长端"}
        </Text>
        <Text className="trial-badge">本地验收</Text>
      </View>
      <Text className="trial-heading">
        {teacher ? "选择测试身份" : "体验家长端"}
      </Text>
      <Text className="trial-caption">
        {teacher
          ? "进度为初始状态。再次进入会延续上次的操作。"
          : "使用本地模拟家庭，和教师端共享同一批测试数据。"}
      </Text>
      {error ? <Text className="trial-error">{error}</Text> : null}
      {groups.map((group) => (
        <View className="trial-group" key={group.title}>
          <Text className="trial-section">{group.title}</Text>
          <View className="trial-list">
            {group.rows.map(([key, label, hint, badge]) => (
              <Button
                key={key}
                className={"trial-row trial-row--" + key}
                hoverClass="trial-row--tapped"
                disabled={!!pending}
                onClick={() => start(key, label)}
              >
                <Text className="trial-count">{badge}</Text>
                <View className="trial-copy">
                  <Text className="trial-label">{label}</Text>
                  <Text className="trial-hint">
                    {pending === key ? "正在进入…" : hint}
                  </Text>
                </View>
                <Text className="trial-arrow">›</Text>
              </Button>
            ))}
          </View>
        </View>
      ))}
      <Text className="trial-note">
        仅限本地模拟数据，请勿填写真实个人信息。
      </Text>
    </View>
  );
}
