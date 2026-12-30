import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
type Campus = { id: string; name: string };
type Class = { id: string; name: string; campusId: string; teacherId?: string };
const stages: Record<string, string> = {
  training: "培训中",
  qualified: "培训合格，待安排",
  on_duty: "正式上岗",
  suspended: "暂停上岗",
  withdrawn: "已终止",
};
const trainingLabels: Record<string, string> = { pending: "待开始", in_progress: "培训中", awaiting_safety: "待安全确认", completed: "已完成", frozen: "已冻结", terminated: "已终止" };
export function OnboardingPanel({
  request,
  campuses,
  classes,
  refreshAll,
}: {
  request: Request;
  campuses: Campus[];
  classes: Class[];
  refreshAll: () => Promise<void>;
}) {
  const [teachers, setTeachers] = useState<any[]>([]),
    [invitations, setInvitations] = useState<any[]>([]);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<any>(null),
    [history, setHistory] = useState<any[] | null>(null);
  const [invitation, setInvitation] = useState<any>(null),
    [image, setImage] = useState("");
  const [inviteForm] = Form.useForm(),
    [placementForm] = Form.useForm();
  const campusId = Form.useWatch("campusId", placementForm);
  async function load() {
    setLoading(true);
    setError("");
    try {
      const [t, i] = await Promise.all([
        request<any[]>("/admin/onboarding/teachers"),
        request<any[]>("/admin/onboarding/invitations"),
      ]);
      setTeachers(t);
      setInvitations(i);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      await refreshAll();
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "操作失败";
      setError(message);
      Modal.error({ title: "操作失败", content: message });
      return false;
    } finally {
      setBusy(false);
    }
  }
  function reasonAction(row: any, action: string, title: string) {
    let reason = "";
    Modal.confirm({
      title,
      content: (
        <Input.TextArea
          placeholder="请填写原因"
          onChange={(e) => {
            reason = e.target.value;
          }}
        />
      ),
      onOk: async () => {
        if (reason.trim().length < 2) throw new Error("请填写至少两个字的原因");
        if (
          !(await act(() =>
            request(`/admin/onboarding/teachers/${row.id}/${action}`, {
              method: "POST",
              body: JSON.stringify({ reason }),
            }),
          ))
        )
          throw new Error("操作失败");
      },
    });
  }
  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Typography.Title level={3}>教师入职管理</Typography.Title>
      <Alert
        type="info"
        showIcon
        message="扫码只建立基础教师身份。完成七门培训、实操及安全确认后，由管理员安排校区和班级；推荐校区不会赋予业务权限。"
      />
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          closable
          onClose={() => setError("")}
        />
      )}
      <Button onClick={() => void load()} loading={loading}>
        刷新
      </Button>
      <Tabs
        items={[
          {
            key: "teachers",
            label: "培训与岗位",
            children: (
              <Table
                rowKey="id"
                dataSource={teachers}
                loading={loading}
                scroll={{ x: 1000 }}
                pagination={{ pageSize: 20 }}
                columns={[
                  {
                    title: "教师",
                    render: (_, r) => (
                      <>
                        {r.name}
                        <br />
                        {r.phone}
                      </>
                    ),
                  },
                  {
                    title: "入职阶段",
                    render: (_, r) => (
                      <Tag>{stages[r.onboarding?.stage] || "待初始化"}</Tag>
                    ),
                  },
                  {
                    title: "培训",
                    render: (_, r) =>
                      r.trainingAssignments[0]
                        ? `${r.trainingAssignments[0].scope === "central" ? "总部" : "校区"} · ${trainingLabels[r.trainingAssignments[0].status] || "待确认"}`
                        : "未布置",
                  },
                  {
                    title: "安全资格",
                    render: (_, r) =>
                      r.safetyCredentials[0]?.validUntil
                        ? new Date(
                            r.safetyCredentials[0].validUntil,
                          ).toLocaleDateString()
                        : "尚未取得",
                  },
                  {
                    title: "当前校区",
                    render: (_, r) => r.placements[0]?.campus?.name || "未分配",
                  },
                  {
                    title: "操作",
                    render: (_, r) => (
                      <Space wrap>
                        {!r.trainingAssignments.length &&
                          r.onboarding?.stage === "training" && (
                            <Button
                              disabled={busy}
                              onClick={() =>
                                void act(() =>
                                  request(
                                    `/admin/onboarding/teachers/${r.id}/training`,
                                    { method: "POST" },
                                  ),
                                )
                              }
                            >
                              初始化总部培训
                            </Button>
                          )}
                        {["qualified", "on_duty", "suspended"].includes(
                          r.onboarding?.stage,
                        ) && (
                          <Button
                            disabled={busy}
                            onClick={() => {
                              placementForm.resetFields();
                              setTarget(r);
                            }}
                          >
                            安排/调整岗位
                          </Button>
                        )}
                        {r.onboarding?.stage !== "withdrawn" && (
                          <Button
                            disabled={busy}
                            onClick={() =>
                              reasonAction(
                                r,
                                "suspend",
                                "暂停上岗并撤销当前岗位",
                              )
                            }
                          >
                            暂停
                          </Button>
                        )}
                        {r.onboarding?.stage !== "withdrawn" && (
                          <Button
                            danger
                            disabled={busy}
                            onClick={() =>
                              reasonAction(r, "withdraw", "终止入职并撤销岗位")
                            }
                          >
                            终止
                          </Button>
                        )}
                        <Button
                          onClick={() =>
                            void act(async () =>
                              setHistory(
                                await request<any[]>(
                                  `/admin/onboarding/teachers/${r.id}/history`,
                                ),
                              ),
                            )
                          }
                        >
                          任职历史
                        </Button>
                      </Space>
                    ),
                  },
                ]}
              />
            ),
          },
          {
            key: "invitations",
            label: "入职二维码",
            children: (
              <Space direction="vertical" style={{ width: "100%" }}>
                <Card title="生成入职邀请">
                  <Form
                    form={inviteForm}
                    layout="inline"
                    initialValues={{ validDays: 7, maxUses: 50 }}
                    onFinish={(values) =>
                      void act(async () => {
                        const result = await request<any>(
                          "/admin/onboarding/invitations",
                          { method: "POST", body: JSON.stringify(values) },
                        );
                        setInvitation(result);
                        setImage("");
                      })
                    }
                  >
                    <Form.Item name="sourceCampusId" label="推荐校区">
                      <Select
                        allowClear
                        placeholder="总部统一"
                        style={{ width: 180 }}
                        options={campuses.map((c) => ({
                          label: c.name,
                          value: c.id,
                        }))}
                      />
                    </Form.Item>
                    <Form.Item
                      name="validDays"
                      label="有效天数"
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={1} max={30} />
                    </Form.Item>
                    <Form.Item
                      name="maxUses"
                      label="名额"
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={1} max={500} />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" loading={busy}>
                      生成邀请
                    </Button>
                  </Form>
                </Card>
                <Table
                  rowKey="id"
                  dataSource={invitations}
                  columns={[
                    {
                      title: "来源",
                      render: (_, r) => r.sourceCampus?.name || "总部",
                    },
                    {
                      title: "使用人数",
                      render: (_, r) => `${r.usedCount}/${r.maxUses}`,
                    },
                    {
                      title: "到期时间",
                      render: (_, r) => new Date(r.expiresAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }),
                    },
                    {
                      title: "状态",
                      render: (_, r) =>
                        r.revokedAt
                          ? "已撤销"
                          : new Date(r.expiresAt) < new Date()
                            ? "已过期"
                            : r.usedCount >= r.maxUses ? "名额已满" : "有效",
                    },
                    {
                      title: "操作",
                      render: (_, r) =>
                        !r.revokedAt && (
                          <Popconfirm
                            title="撤销后停止新报名，已注册教师不受影响"
                            onConfirm={() =>
                              act(() =>
                                request(
                                  `/admin/onboarding/invitations/${r.id}/revoke`,
                                  { method: "POST" },
                                ),
                              ).then(() => {})
                            }
                          >
                            <Button danger disabled={busy}>
                              撤销
                            </Button>
                          </Popconfirm>
                        ),
                    },
                  ]}
                />
              </Space>
            ),
          },
        ]}
      />
      <Modal
        title={`安排岗位 · ${target?.name || ""}`}
        open={!!target}
        onCancel={() => setTarget(null)}
        onOk={() => placementForm.submit()}
        confirmLoading={busy}
      >
        <Alert
          type="info"
          message="系统会重新核验培训、安全资格及班级归属。已由其他教师负责的班级不能直接覆盖。"
        />
        <Form
          form={placementForm}
          layout="vertical"
          onFinish={(values) =>
            void act(async () => {
              await request(
                `/admin/onboarding/teachers/${target.id}/placement`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    ...values,
                    classIds: values.classIds || [],
                  }),
                },
              );
              setTarget(null);
            })
          }
        >
          <Form.Item
            name="campusId"
            label="任职校区"
            rules={[{ required: true }]}
          >
            <Select
              options={campuses.map((c) => ({ label: c.name, value: c.id }))}
              onChange={() => placementForm.setFieldValue("classIds", [])}
            />
          </Form.Item>
          <Form.Item name="position" label="岗位" rules={[{ required: true }]}>
            <Select
              options={[
                { label: "教师", value: "teacher" },
                { label: "校区主管", value: "supervisor" },
              ]}
            />
          </Form.Item>
          <Form.Item name="classIds" label="负责班级">
            <Select
              mode="multiple"
              options={classes
                .filter((c) => c.campusId === campusId)
                .map((c) => ({
                  value: c.id,
                  label: c.name,
                  disabled: !!c.teacherId && c.teacherId !== target?.id,
                }))}
            />
          </Form.Item>
          <Form.Item
            name="reason"
            label="安排原因"
            rules={[{ required: true, min: 2 }]}
          >
            <Input.TextArea maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title="保存入职邀请"
        open={!!invitation}
        footer={null}
        onCancel={() => setInvitation(null)}
      >
        <Alert
          type="warning"
          message="邀请凭证仅在本次显示，请保存二维码。关闭后可撤销并重新生成。"
        />
        <Typography.Paragraph copyable>{invitation?.path}</Typography.Paragraph>
        <Button
          loading={busy}
          onClick={() =>
            void act(async () => {
              const qr = await request<any>(
                `/admin/onboarding/invitations/${invitation.id}/qrcode`,
                {
                  method: "POST",
                  body: JSON.stringify({ token: invitation.token }),
                },
              );
              setImage(qr.image);
            })
          }
        >
          生成微信小程序码
        </Button>
        {image && (
          <div>
            <img alt="教师入职小程序码" src={image} width={260} />
            <a href={image} download="教师入职码.png">
              保存二维码
            </a>
          </div>
        )}
      </Modal>
      <Modal
        title="任职历史"
        open={history !== null}
        footer={null}
        onCancel={() => setHistory(null)}
      >
        <Table
          rowKey="id"
          dataSource={history || []}
          columns={[
            { title: "校区", render: (_, r) => r.campus.name },
            {
              title: "开始",
              render: (_, r) => new Date(r.startedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }),
            },
            {
              title: "结束",
              render: (_, r) =>
                r.endedAt ? new Date(r.endedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "当前任职",
            },
          ]}
        />
      </Modal>
    </Space>
  );
}
