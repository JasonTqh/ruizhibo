"use strict";
const sections = [
  ["入职与培训", 0],
  ["工作台与班级", 7],
  ["接送与照护", 9],
  ["日报与家校沟通", 14],
  ["教研与教学", 17],
];
const cases = [
  [
    "入职首页与第一课",
    "刚入职教师 · 许晨",
    "在企业端选择「刚入职教师」，确认培训进度后，点击「开始第一课」。",
    "首页显示「入职与培训」及 0/7。学员可直接进入第一课，看不到在岗工作台和学生资料。",
  ],
  [
    "新员工邀请注册",
    "未注册新员工",
    "先点下方模拟按钮，再选「未注册新员工」。出现重试提示后恢复连接，点「重新加载」，填写虚构姓名并模拟注册。",
    "网络失败时可以重试，恢复后可继续注册。成功后进入自己的入职页面。每次选择此入口会生成新的本地邀请。",
  ],
  [
    "学习进度与断线",
    "刚入职教师 · 许晨",
    "进入第一课学习，等时间同步后模拟断网，点「完成本节」。恢复连接后重试，返回再进入核对学习时长。",
    "进度以服务端确认为准。断网时保留最后确认值，测验重进后剩余次数正确。",
  ],
  [
    "实操待确认",
    "待实操确认 · 林夏",
    "进入「管理后台 → 教师培训 → 实操考核」。有新申请后留在原页，点右上角「刷新」。若林夏仍待确认，可填写检查并通过，再回教师首页刷新。",
    "待办名单和数量同步更新，无需切换模块。林夏确认前为 3/7，通过后为 4/7，开放第五门。已处理的申请不会再次出现。",
  ],
  [
    "安全确认与进度",
    "待安全确认 · 苏禾",
    "对比入职首页和教师学院的进度。在「管理后台 → 教师培训 → 安全认证」为苏禾模拟确认后刷新。",
    "确认前两处都是 6/7，确认后显示 7/7 和培训合格，仍需安排岗位。",
  ],
  [
    "课程权限与带教",
    "刚入职教师 · 许晨",
    "打开教师学院，检查资料库里的受限课程和带教入口。切换在岗人员对比。",
    "未学完前课与未纳入计划的提示不同。没有带教权限或任务的教师看不到带教入口。",
  ],
  [
    "培训合格与分岗",
    "培训已合格 · 乔安",
    "先核对合格结果。在「管理后台 → 教师入职 → 培训与岗位」给乔安安排云杉校区的教师岗位，选择晨曦班并填写原因。回到首页刷新。",
    "安排之前只能查看个人培训，生效后进入对应班级。此操作会保留，请先查看待安排页面。",
  ],
  [
    "工作台与快捷入口",
    "在岗教师 · 顾言",
    "选择「在岗教师」，点班名切到星光二班。点人数区查看安全接送，再从工作台打开流程打卡、班级名册、家长通知和家长消息。模拟学院加载失败后刷新工作台，恢复连接后单独重试学院。",
    "接送、流程、名册和通知发布均带入所选班级。全天未打卡与异常待跟进分别显示。家长消息只有一个入口，未读数覆盖全部负责班级。学院失败时其他功能仍可用。",
  ],
  [
    "同名学生与时间线",
    "在岗教师 · 顾言",
    "从星光一班的班级名册搜索「叶小雨」，展开其中一人的「今日托管」再收起。",
    "显示所选学生的接送和活动时间，返回后班级与搜索词保持不变。",
  ],
  [
    "切班与接送人数",
    "在岗教师 · 顾言",
    "切换星光一班和星光二班，对比工作台、接送统计与学生名单。",
    "一班初始 20 人，18 人在店，1 人在途，1 人请假。各状态随班级切换，异常未结时不显示完成。",
  ],
  [
    "离店交接回执",
    "在岗教师 · 顾言",
    "从接送页选择在店学生，先不选接送人。再打开下方模拟，手选接送人并确认离店，按提示查询原记录。",
    "只有一位授权人也要手选。回执未明时先查询，已成功的交接不会重复写入。实际离店会改变后续测试人数。",
  ],
  [
    "批量打卡名单",
    "在岗教师 · 顾言",
    "进入「流程」，选星光一班。切换下方模拟时刻，核对当前环节和下一项。在 17:10 点「核对名单」，取消一名学生后查看人数，再点「取消」。",
    "异常独立显示。18:20 切到晚餐休息，结束后保留未打卡项。展开全天安排，一次只看一个环节的明细。仅预选在店且待处理的学生，切换时刻不会提交。",
  ],
  [
    "异常跟进",
    "在岗教师 · 顾言",
    "在「流程」打开星光一班的到校签到异常，点邵清和。填写跟进结果，点「到店并保存」后先选「返回」。再点「仅保存跟进」，收起后从「待到店」重新打开，模拟当面核实后确认到店。",
    "返回不提交。仅保存跟进后仍有 1 人在途。确认后在店人数增加 1 人，接送和考勤同步更新，原异常和跟进结果保留。此操作会改变本地样例人数。",
  ],
  [
    "记录特殊情况",
    "在岗教师 · 顾言",
    "在「流程」选择星光一班，点「记录特殊情况」。搜索「叶小雨」，核对同名信息，选一名在店学生，填写模拟情况并保存。",
    "自动带入班级，今日记录只新增所选学生的一条情况。保存前提示家长可见。正常打卡无需再填用餐、饮水或休息。",
  ],
  [
    "自动汇总与班级提醒",
    "在岗教师 · 顾言",
    "进入「班级名册 → 班级提醒」，切换「全部提醒」和「优先关注」。返回名册，在学生的「查看资料 → 完整记录」中切换昨天和今天。",
    "提醒按事件计数。切换日期仍是同一学生，接送、流程和特殊情况自动汇总，无需填写寄语或提交日报。需要单独沟通时用工作台的「家长消息」。",
  ],
  [
    "家长通知与按需确认",
    "在岗教师 + 学生家长",
    "在「家长通知」选择星光一班，核对接收范围，先发布一条普通通知。再勾选「需要家长确认」发布一条重要通知。切到家长端查看两条通知，确认重要通知后，回到企业端刷新回执。",
    "初始覆盖 19 名学生，可查未覆盖原因。普通通知查看后即结束。重要通知查看后显示待确认，点「确认已知晓」后才显示已确认。教师可筛选回执，历史记录保留。",
  ],
  [
    "转班后的家校消息",
    "在岗教师 + 管理员",
    "先用家长和教师互发消息。最后再由管理员将陈小满调出顾言负责的班级，刷新旧会话。",
    "原教师和家长都不能再在旧会话发送。转到同一教师的另一个班则可继续。建议其他家校项目验收后再转班。",
  ],
  [
    "教研点名",
    "在岗教师 · 顾言",
    "在教研页打开已开始的测试活动，将报名人员中的 7 位记为实到、1 位记为缺席，保存并结束。",
    "报名数保持 8 人，实到和缺席分别为 7 人和 1 人。非组织者不能点名。",
  ],
  [
    "授课与归档",
    "在岗教师 · 顾言",
    "进入「教学 → 教学记录 → 已归档教案」，查看「一张叶子的旅行」。若没有，可先在「备课计划」归档今天这份教案。点「恢复并补记」，保存后再次归档，点「查看记录」。",
    "未到日期不能确认授课。归档后移出待补齐，恢复时保留授课状态。补记保存后可查看原记录，重复归档不会增加教学记录条数。",
  ],
  [
    "同一教案只补记一次",
    "在岗教师 + 校区主管",
    "从待补齐入口保存教学记录，重新打开同一教案。切换校区主管，查看校区教学记录。",
    "相同教案只关联一条记录，主管可查阅且不能代替教师补记。",
  ],
  [
    "作业批改与成长反馈",
    "在岗教师 + 学生家长",
    "教师端打开陈小满的待批改作业并填写评语，先在家长端重交，再尝试按旧版批改。另保存一条仅校内可见的反馈。",
    "教师须核对最新提交，保留的评语可继续使用。家长看不到仅校内可见的成长反馈。",
  ],
];
const $ = (id) => document.getElementById(id);
const networkCases = {
  1: ["registration", "模拟注册设置加载失败"],
  2: ["study", "模拟学习断网"],
  7: ["academy", "模拟学院加载失败"],
  10: ["checkout", "模拟离店回执丢失"],
};
let simulated = false,
  teacherLoaded = false;
function simulate(enable) {
  const item = networkCases[index];
  const button = $("simulate");
  simulated = Boolean(enable && item);
  button.hidden = !item;
  button.setAttribute("aria-pressed", String(simulated));
  button.textContent = simulated
    ? item[0] === "checkout"
      ? "已模拟丢失回执 · 关闭"
      : "模拟断网中 · 恢复连接"
    : item?.[1] || "";
  const frame = $("app-teacher");
  if (teacherLoaded)
    frame.contentWindow.postMessage(
      { type: "trial-network", mode: simulated ? item[0] : "" },
      new URL(frame.src).origin,
    );
}
$("simulate").onclick = () => simulate(!simulated);
const workflowTime = $("workflow-time");
function previewTime() {
  const frame = $("app-teacher");
  if (teacherLoaded)
    frame.contentWindow.postMessage(
      { type: "trial-workflow-time", time: workflowTime.value },
      new URL(frame.src).origin,
    );
}
workflowTime.onchange = previewTime;
$("app-teacher").addEventListener("load", () => {
  teacherLoaded = true;
  simulate(simulated);
  previewTime();
});
const key = "rzb-acceptance-notes-v1";
const pad = (index) => String(index + 1).padStart(2, "0");
const model = JSON.parse(localStorage.getItem(key) || "{}");
const requested = Number(new URLSearchParams(location.search).get("item")) - 1;
let index = Number.isInteger(requested) && cases[requested]
  ? requested
  : cases[model.current] ? model.current : 0;
const section = (i) => sections.findLastIndex(([, start]) => i >= start);
let open = section(index);
function record(i) {
  return model[i] || (model[i] = { note: "", state: "" });
}
const status = (i) =>
  ({ pass: "已通过", issue: "需调整" })[record(i).state] || "待验收";
function save() {
  model.current = index;
  localStorage.setItem(key, JSON.stringify(model));
}
function navigation() {
  const nodes = [];
  let ok = 0,
    issues = 0;
  sections.forEach(([title, start], g) => {
    const end = sections[g + 1]?.[1] ?? cases.length;
    const head = document.createElement("button");
    head.className = "group";
    head.setAttribute("aria-expanded", open === g);
    let done = 0;
    for (let i = start; i < end; i++) {
      const s = record(i).state;
      if (s) done++;
      if (s === "pass") ok++;
      if (s === "issue") issues++;
    }
    head.innerHTML =
      "<b>›</b><span>" +
      title +
      "</span><span>" +
      done +
      " / " +
      (end - start) +
      "</span>";
    head.onclick = () => {
      open = g === open ? -1 : g;
      navigation();
    };
    nodes.push(head);
    if (open !== g) return;
    for (let i = start; i < end; i++) {
      const b = document.createElement("button"),
        s = record(i).state;
      b.className = "item";
      b.setAttribute("aria-current", i === index);
      b.innerHTML =
        "<i>" +
        pad(i) +
        "</i><span>" +
        cases[i][0] +
        '</span><em class="' +
        (s === "pass" ? "pass" : s === "issue" ? "issue" : "") +
        '">' +
        (s === "pass" ? "✓" : s === "issue" ? "!" : "") +
        "</em>";
      b.onclick = () => choose(i);
      nodes.push(b);
    }
  });
  $("steps").replaceChildren(...nodes);
  $("total").textContent = ok + " 项通过 · " + issues + " 项需调整";
  $("pending").textContent = "剩余 " + (cases.length - ok - issues) + " 项";
  $("ok").style.width = (ok / cases.length) * 100 + "%";
  $("review").style.width = (issues / cases.length) * 100 + "%";
}
function choose(i) {
  const changed = index !== i;
  index = i;
  open = section(i);
  simulate(!changed && simulated);
  $("workflow-preview").hidden = i !== 11;
  if (changed) {
    workflowTime.value = "";
    previewTime();
  }
  const [label, role, steps, result] = cases[i];
  $("topic").textContent = label;
  $("number").textContent = "第 " + pad(i) + " 项 / 21";
  $("who").textContent = role;
  $("action").textContent = steps;
  $("expect").textContent = result;
  $("note").value = record(i).note;
  $("state").textContent = status(i);
  $("undo").hidden = !record(i).state;
  $("prev").disabled = i === 0;
  $("next").disabled = i === cases.length - 1;
  save();
  navigation();
  const item = document.querySelector(".item[aria-current=true]");
  if (item) {
    const list = $("steps");
    const delta =
      item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (delta < 0 || delta + 45 > list.clientHeight)
      list.scrollTop += delta - 50;
  }
}
$("prev").onclick = () => choose(index - 1);
$("next").onclick = () => choose(index + 1);
$("note").oninput = (e) => {
  record(index).note = e.target.value;
  save();
};
$("issue").onclick = () => {
  record(index).state = "issue";
  choose(index);
  $("note").focus();
};
$("pass").onclick = () => {
  record(index).state = "pass";
  choose(Math.min(index + 1, cases.length - 1));
};
$("undo").onclick = () => {
  record(index).state = "";
  choose(index);
};
$("export").onclick = () => {
  const content = [
    "# 锐之博企业端验收记录",
    new Date().toLocaleString("zh-CN"),
    $("total").textContent,
    ...cases.map(
      ([name], i) =>
        "## " +
        pad(i) +
        " " +
        name +
        " · " +
        status(i) +
        "\n\n" +
        record(i).note,
    ),
  ].join("\n\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([content], { type: "text/markdown;charset=utf-8" }),
  );
  link.download = "企业端验收记录.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
let active = "teacher";
function client(role, reset = false) {
  active = role;
  for (const side of ["teacher", "parent"]) {
    const selected = side === role;
    $(side).setAttribute("aria-pressed", selected);
    const frame = $("app-" + side);
    frame.hidden = !selected;
    if (selected && (reset || !frame.hasAttribute("src")))
      frame.src =
        "http://127.0.0.1:" + (side === "teacher" ? 56172 : 56173) + "/";
  }
}
$("teacher").onclick = () => client("teacher");
$("parent").onclick = () => client("parent");
$("reset").onclick = () => client(active, true);
$("back").onclick = () => {
  const frame = $("app-" + active);
  frame.contentWindow.postMessage("trial-back", new URL(frame.src).origin);
};
async function check() {
  try {
    const res = await fetch("/state");
    const d = await res.json();
    if (!res.ok) throw Error();
    $("server").textContent = d.stale
      ? "已跨日，请重新双击「启动本地验收」"
      : "本机已连接 · " + d.ready + " 个身份";
    $("server").className = d.stale ? "" : "ready";
    $("mode").textContent = d.lan
      ? "手机同网调试已开启。仅使用可信网络，勿上传测试包。"
      : "当前仅限本机。手机预览请先双击「手机同网调试」。请勿上传测试包。";
  } catch {
    $("server").className = "";
    $("server").textContent = "服务未连接，请启动本地验收";
  }
}
for (const b of document.querySelectorAll("[data-project]"))
  b.onclick = async () => {
    b.disabled = true;
    $("tools-msg").textContent = "正在打开本地项目…";
    try {
      const r = await fetch("/open-" + b.dataset.project, {
        method: "POST",
        headers: { "X-Trial-Desk": "1" },
      });
      const data = await r.json();
      $("tools-msg").textContent = data.ok
        ? "请查看微信开发者工具窗口。"
        : data.error;
    } catch {
      $("tools-msg").textContent = "请检查本地服务是否已启动。";
    } finally {
      b.disabled = false;
    }
  };
choose(index);
check();
setInterval(check, 30000);
