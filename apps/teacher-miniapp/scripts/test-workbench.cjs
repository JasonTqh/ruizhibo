const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const settle = () => new Promise((resolve) => setImmediate(resolve));
const event = (value) => ({ detail: { value } });
const nodes = (n) =>
  n && typeof n === "object" ? [n, ...n.children.flatMap(nodes)] : [];
const text = (n) =>
  n && typeof n === "object" ? n.children.map(text).join("") : String(n ?? "");
const compiled = new Map();
const today = "2026-12-21";
class TestDate extends Date {
  static now() {
    return Date.parse("2026-12-20T16:05:00Z");
  }
}

// 通过与名册测试一致的简易渲染器执行真实页面、入职卡片和接送统计。
function mount(page, request, params = {}, route = params) {
  const slots = [],
    calls = [],
    navigation = [],
    bars = [],
    titles = [];
  const storage = new Map();
  let cursor = 0,
    onLoad,
    onShow,
    onHide;
  function slot(initial) {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [
      slots[index],
      (next) => {
        slots[index] = typeof next === "function" ? next(slots[index]) : next;
      },
    ];
  }
  const react = {
    Fragment: "Fragment",
    createElement(type, props, ...children) {
      if (typeof type === "function") return type(props);
      return {
        type,
        props: props || {},
        children: children
          .flat(Infinity)
          .filter((x) => x != null && x !== false),
      };
    },
    useState: slot,
    useRef: (initial) => slot({ current: initial })[0],
    useEffect(callback) {
      const [ran, setRan] = slot(false);
      if (!ran) {
        callback();
        setRan(true);
      }
    },
  };
  const navigate = ({ url }) => navigation.push(url);
  const taro = {
    useRouter: () => ({ params }),
    useLoad(fn) {
      onLoad = fn;
    },
    useDidShow(fn) {
      onShow = fn;
    },
    useDidHide(fn) {
      onHide = fn;
    },
    usePullDownRefresh() {},
    stopPullDownRefresh() {},
    hideTabBar: async () => bars.push("hide"),
    showTabBar: async () => bars.push("show"),
    setNavigationBarTitle: async ({ title }) => titles.push(title),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    navigateTo: navigate,
    navigateBack: () => navigation.push("back"),
    redirectTo: navigate,
    switchTab: navigate,
    nextTick: (fn) => fn(),
    showToast() {},
  };
  async function teacherRequest(path, options = {}) {
    calls.push({ path, method: options.method || "GET", data: options.data });
    return request(path, options);
  }
  function load(file) {
    if (!compiled.has(file)) {
      const source = readFileSync(join(__dirname, "../src", file), "utf8");
      const { outputText } = ts.transpileModule(source, {
        fileName: file,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.React,
        },
      });
      compiled.set(file, new vm.Script(outputText, { filename: file }));
    }
    const exports = {};
    compiled.get(file).runInNewContext({
      exports,
      Error,
      Date: TestDate,
      require(name) {
        if (name === "react") return react;
        if (name === "@tarojs/taro") return taro;
        if (name === "@tarojs/components")
          return new Proxy({}, { get: (_, key) => key });
        if (name === "../../api") return { teacherRequest };
        if (name === "../../config")
          return { resolveApiAssetUrl: (url) => url };
        if (name === "../../operation-summary")
          return load("operation-summary.ts");
        if (name === "./onboarding") return load("pages/home/onboarding.tsx");
        if (name.endsWith(".scss")) return {};
        throw Error(name);
      },
    });
    return exports;
  }
  const component = load("pages/" + page + "/index.tsx").default;
  function render() {
    cursor = 0;
    return component();
  }
  const find = (selector) =>
    nodes(render()).filter(
      (node) =>
        node.type === selector ||
        node.props.className?.split(" ").includes(selector),
    );
  const click = (label) => {
    const target = nodes(render()).find(
      (n) => n.props.onClick && text(n) === label,
    );
    assert.ok(target, "找不到操作 " + label);
    assert.ok(!target.props.disabled, "操作被禁用 " + label);
    return target.props.onClick();
  };
  render();
  onLoad?.(route);
  onShow();
  return {
    calls,
    navigation,
    storage,
    bars,
    titles,
    find,
    click,
    show: () => onShow(),
    hide: () => onHide(),
    text: () => text(render()),
    paths: () => calls.map((item) => item.path),
    writes: () => calls.filter((item) => item.method !== "GET"),
  };
}

const gate = "/teacher/onboarding/me";
const classes = [
  {
    id: "a",
    name: "一年级",
    campus: { name: "甲校区" },
    _count: { students: 3 },
  },
  {
    id: "b",
    name: "一年级",
    campus: { name: "乙校区" },
    _count: { students: 13 }, // 名册多一名非在读学生，人数应取当天接送名单。
    workflow: { stepCount: 3, uncheckedStepCount: 0, pendingFollowUps: 1 },
  },
];
const homeData = {
  [gate]: { canAccessBusiness: true },
  "/me": { name: "林老师" },
  "/teacher/dashboard": { date: today, classes },
  "/teacher/conversations": [{ unreadCount: 2 }, { unreadCount: 1 }],
  "/teacher/pickup/today": {
    classes: [
      {
        id: "b",
        students: [
          ...Array.from({ length: 11 }, () => ({ status: "left" })),
          { status: "absent" },
        ],
      },
      {
        id: "a",
        students: [
          { status: "in_care" },
          { status: "waiting_pickup" },
          { status: "picked_up" },
        ],
      },
    ],
  },
  "/teacher/training/home": { enabled: true, libraryCount: 7 },
};
const task = (page, title) =>
  page.find("task-row").find((n) => text(n).startsWith(title));
const shortcut = (page, label) =>
  page.find("home-shortcut").find((n) => text(n).includes(label));

test("身份核实前、核验失败和预入职期间隐藏底栏，未上岗只请求本人的入职与资料", async () => {
  let reject;
  let response = new Promise((_, fail) => {
    reject = fail;
  });
  const page = mount("home", (path) =>
    path === gate ? response : homeData[path],
  );
  assert.deepEqual(page.bars, ["hide"]);
  assert.deepEqual(page.paths(), [gate]);
  reject(Error("身份核验超时"));
  await settle();
  assert.match(page.text(), /身份核验超时/);
  response = {
    canAccessBusiness: false,
    onboarding: { stage: "training" },
    assignments: [],
  };
  await page.click("重新加载");
  assert.match(page.text(), /入职与培训/);
  assert.deepEqual(page.paths(), [gate, gate, "/me"]);
  assert.ok(!page.bars.includes("show"));
  assert.equal(page.find("home-shortcut").length, 0);
});

test("较早的在岗核验迟到时，不能重新打开新员工的底栏或发起业务请求", async () => {
  let resolve;
  let response = new Promise((done) => {
    resolve = done;
  });
  const page = mount("home", (path) =>
    path === gate ? response : homeData[path],
  );
  page.hide();
  response = { canAccessBusiness: false, onboarding: { stage: "qualified" } };
  page.show();
  await settle();
  resolve(homeData[gate]);
  await settle();
  assert.match(page.text(), /培训已合格/);
  assert.deepEqual(page.paths(), [gate, gate, "/me"]);
  assert.ok(!page.bars.includes("show"));
});

test("撤销在岗权限后返回首页，旧的接送结果不能恢复班级入口", async () => {
  let finishPickup;
  const pickup = new Promise((resolve) => {
    finishPickup = resolve;
  });
  let allowed = true;
  const page = mount("home", (path) => {
    if (path === gate) return { canAccessBusiness: allowed };
    if (path === "/teacher/pickup/today") return pickup;
    return homeData[path];
  });
  await settle();
  assert.ok(shortcut(page, "班级名册"));
  const before = page.paths();
  page.hide();
  allowed = false;
  page.show();
  await settle();
  finishPickup(homeData["/teacher/pickup/today"]);
  await settle();
  assert.deepEqual(page.paths(), [...before, gate, "/me"]);
  assert.equal(page.bars.at(-1), "hide");
  assert.match(page.text(), /入职与培训/);
  assert.doesNotMatch(page.text(), /甲校区|安全接送|流程打卡|家长消息/);
  assert.equal(page.find("home-shortcut").length, 0);
  assert.equal(page.find("home-pickup").length, 0);
});

test("学院请求失败时接送仍可进入，重试只请求学院", async () => {
  let failed = true;
  const training = "/teacher/training/home";
  const page = mount("home", (path) => {
    if (path === training && failed) throw Error("培训暂不可用");
    return homeData[path];
  });
  await settle();
  assert.deepEqual(page.bars, ["hide", "show"]);
  assert.match(text(task(page, "教师学院")), /培训暂不可用.*重新加载/);
  page.find("home-pickup")[0].props.onClick();
  assert.deepEqual(page.navigation, ["/pages/pickup/index?classId=a"]);
  const before = page.paths();
  failed = false;
  await task(page, "教师学院").props.onClick();
  assert.deepEqual(page.paths(), [...before, training]);
  assert.equal(page.find("academy-card").length, 1);
});

test("切换同名班级时人数、请假、流程异常及页面入口均跟随班级 ID", async () => {
  const page = mount("home", (path) => homeData[path]);
  await settle();
  const pickupText = () => text(page.find("home-pickup")[0]).replace(/\s/g, "");
  assert.match(page.text(), /甲校区.*本班在读 3 人/);
  assert.equal(page.find("home-pickup").length, 1);
  assert.match(pickupText(), /1在店1在途1待接0请假0离店/);
  assert.match(pickupText(), /安全接送/);
  assert.equal(page.find("home-shortcut").length, 3);
  assert.equal(page.text().match(/家长消息/g)?.length, 1);
  assert.match(text(shortcut(page, "家长消息")), /全部负责班级/);
  assert.deepEqual(page.find("home-unread").map(text), ["3"]);
  const picker = page.find("Picker")[0];
  assert.equal(picker.props.range.join("|"), "甲校区 · 一年级|乙校区 · 一年级");
  picker.props.onChange(event("1"));
  assert.match(page.text(), /乙校区.*本班在读 12 人/);
  assert.match(pickupText(), /0在店0在途0待接1请假11离店/);
  assert.match(pickupText(), /已完成/);
  assert.deepEqual(page.find("home-unread").map(text), ["3"]);
  assert.match(text(task(page, "流程打卡")), /环节已处理.*1 条异常待跟进/);
  task(page, "流程打卡").props.onClick();
  assert.equal(page.storage.get("teacherWorkflowTarget").classId, "b");
  page.find("home-pickup")[0].props.onClick();
  assert.doesNotMatch(page.text(), /生活照护|托管日报/);
  for (const label of ["班级名册", "家长通知", "家长消息"])
    shortcut(page, label).props.onClick();
  assert.deepEqual(page.navigation, [
    "/pages/workflow/index",
    ...["pickup", "roster", "notices"].map(
      (id) => "/pages/" + id + "/index?classId=b",
    ),
    "/pages/messages/index",
  ]);
});

test("接送名单先返回时等待工作台确定首班，不短暂开放另一班的入口", async () => {
  let resolve;
  const delayed = new Promise((done) => {
    resolve = done;
  });
  const page = mount("home", (path) =>
    path === "/teacher/dashboard" ? delayed : homeData[path],
  );
  await settle();
  assert.match(page.text(), /正在加载班级/);
  assert.equal(page.find("home-pickup").length, 0);
  assert.equal(page.find("home-shortcut").length, 0);
  resolve(homeData["/teacher/dashboard"]);
  await settle();
  page.find("home-pickup")[0].props.onClick();
  assert.deepEqual(page.navigation, ["/pages/pickup/index?classId=a"]);
});

test("接送未结异常按事件统计，全日未打卡数与流程待跟进数分开显示", async () => {
  const data = {
    ...homeData,
    "/teacher/dashboard": {
      date: today,
      classes: [
        {
          ...classes[0],
          workflow: {
            stepCount: 5,
            uncheckedStepCount: 4,
            pendingFollowUps: 1,
          },
        },
      ],
    },
    "/teacher/pickup/today": {
      classes: [
        {
          id: "a",
          students: [
            {
              status: "left",
              events: [
                { isException: true, resolution: null },
                { isException: true, resolution: " " },
                { isException: true, resolution: "已处理" },
                { isException: false },
              ],
            },
          ],
        },
      ],
    },
    "/teacher/conversations": [{ unreadCount: 0 }],
  };
  const page = mount("home", (path) => data[path]);
  await settle();
  const pickup = text(page.find("home-pickup")[0]);
  assert.match(pickup, /2 项接送异常待处理/);
  assert.doesNotMatch(pickup, /已完成/);
  const flow = text(task(page, "流程打卡"));
  assert.match(flow, /全天还有 4 个环节未打卡.*1 条异常待跟进/);
  assert.doesNotMatch(flow, /4 个环节待处理/);
  assert.equal(page.find("home-unread").length, 0);
  shortcut(page, "家长消息").props.onClick();
  assert.deepEqual(page.navigation, ["/pages/messages/index"]);
});

test("接送与家长消息加载失败分别重试，不显示虚假的人数或未读数", async () => {
  const pickup = "/teacher/pickup/today";
  const messages = "/teacher/conversations";
  const failed = new Set([pickup, messages]);
  const page = mount("home", (path) => {
    if (failed.has(path)) throw Error("网络异常");
    if (path === messages) return [{ unreadCount: 99 }, { unreadCount: 1 }];
    return homeData[path];
  });
  await settle();
  assert.equal(page.find("home-pickup").length, 0);
  assert.equal(page.find("home-unread").length, 0);
  assert.match(text(task(page, "安全接送")), /重新加载/);
  assert.match(text(shortcut(page, "家长消息")), /重新加载/);
  assert.equal(page.find("academy-card").length, 1);
  page.find("Picker")[0].props.onChange(event("1"));
  const before = page.paths();
  failed.delete(messages);
  await shortcut(page, "家长消息").props.onClick();
  await settle();
  assert.deepEqual(page.paths(), [...before, messages]);
  assert.deepEqual(page.find("home-unread").map(text), ["99+"]);
  assert.deepEqual(page.navigation, []);
  failed.delete(pickup);
  await task(page, "安全接送").props.onClick();
  await settle();
  assert.deepEqual(page.paths(), [...before, messages, pickup]);
  page.find("home-pickup")[0].props.onClick();
  assert.deepEqual(page.navigation, ["/pages/pickup/index?classId=b"]);
});

test("接送名单缺少当前班级时不借用另一班的统计，刷新后再开放接送入口", async () => {
  const pickup = "/teacher/pickup/today";
  let missing = true;
  const page = mount("home", (path) => {
    if (path === pickup && missing)
      return { classes: homeData[pickup].classes.filter((c) => c.id !== "a") };
    return homeData[path];
  });
  await settle();
  assert.match(page.text(), /甲校区.*接送名单与班级不一致/);
  assert.equal(page.find("home-pickup").length, 0);
  missing = false;
  await page.find("home-class__retry")[0].props.onClick();
  page.find("home-pickup")[0].props.onClick();
  assert.deepEqual(page.navigation, ["/pages/pickup/index?classId=a"]);
});

test("没有负责班级时保留个人学院，不用过期接送名单开启本班操作", async () => {
  const page = mount("home", (path) => {
    if (path === "/teacher/dashboard") return { date: today, classes: [] };
    if (path === "/teacher/conversations") return [];
    return homeData[path];
  });
  await settle();
  assert.match(page.text(), /暂无负责班级/);
  assert.doesNotMatch(page.text(), /甲校区|乙校区|班级名册|家长通知/);
  assert.equal(page.find("Picker").length, 0);
  assert.equal(page.find("home-pickup").length, 0);
  assert.equal(task(page, "流程打卡")?.props.onClick, undefined);
  page.find("academy-card")[0].props.onClick();
  assert.deepEqual(page.navigation, ["/pages/training/index"]);
});

function reports(date) {
  return {
    date,
    items: ["示例甲", "示例乙", "示例丙"].map((name, index) => ({
      date,
      student: { id: "s" + index, name },
      class: classes[1],
      status: "in_care",
      statusLabel: "托管中",
      attention: { count: 2 - index, needsAttentionCount: index === 1 ? 1 : 0 },
      notePublished: date !== today,
      teacherNote: { comment: date === today ? "今日草稿" : "昨日寄语" },
      care: {
        exceptions: [
          { category: "other", remark: "水杯遗落", resolution: "已归还" },
        ],
      },
    })),
  };
}
function reportsRequest(path) {
  if (path === "/teacher/classes") return classes;
  const date = new URL(path, "https://example.test").searchParams.get("date");
  const result = reports(date);
  const student = path.match(/students\/(s[0-9]+)\//);
  return student
    ? result.items.find((item) => item.student.id === student[1])
    : result;
}
const changeDate = (page, date) =>
  page
    .find("Picker")
    .find((node) => node.props.mode === "date")
    .props.onChange(event(date));

test("日报全部提醒与优先关注分开计数和筛选名单", async () => {
  const page = mount("daily-report", reportsRequest, { classId: "b" });
  await settle();
  assert.ok(
    page
      .paths()
      .includes("/teacher/daily-reports?date=" + today + "&classId=b"),
  );
  page.click("全部提醒3 条");
  assert.deepEqual(page.find("report-student__name").map(text), [
    "示例甲",
    "示例乙",
  ]);
  page.click("优先关注1 条");
  assert.deepEqual(page.find("report-student__name").map(text), ["示例乙"]);
});

for (const fails of [false, true])
  test(
    "快速切换日期后丢弃旧日报的" +
      (fails ? "错误" : "结果") +
      "，历史只读且能回到今天",
    async () => {
      let finish;
      const old = new Promise((resolve, reject) => {
        finish = () => {
          if (fails) reject(Error("旧请求超时"));
          else resolve({ date: "2026-12-19", items: [] });
        };
      });
      const page = mount(
        "daily-report",
        (path) => (path.includes("2026-12-19") ? old : reportsRequest(path)),
        { classId: "b" },
      );
      await settle();
      changeDate(page, "2026-12-19");
      assert.equal(page.find("report-student").length, 0);
      changeDate(page, "2026-12-20");
      await settle();
      finish();
      await settle();
      assert.doesNotMatch(page.text(), /旧请求超时/);
      assert.equal(page.find("report-student").length, 3);
      await page.find("report-student")[0].props.onClick();
      assert.match(page.text(), /2026-12-20.*示例甲.*水杯遗落.*已归还/);
      assert.doesNotMatch(page.text(), /寄语|草稿|发布/);
      assert.equal(page.find("Textarea").length, 0);
      assert.equal(page.find("report-note-actions").length, 0);
      page.click("回到今天");
      await settle();
      assert.match(page.text(), /2026-12-21.*示例甲/);
      assert.equal(page.find("Textarea").length, 0);
      assert.doesNotMatch(page.text(), /寄语|草稿|发布/);
      page.click("‹ 返回列表");
      await settle();
      assert.equal(page.find("report-student").length, 3);
      assert.deepEqual(page.writes(), []);
    },
  );

test("班级提醒带入实际班级、按事件筛选，换日期重置筛选以免遗漏学生", async () => {
  const page = mount(
    "daily-report",
    reportsRequest,
    {},
    { classId: "b", filter: "all" },
  );
  await settle();
  assert.ok(page.paths().some((path) => path.endsWith("&classId=b")));
  assert.equal(page.find("report-student").length, 2);
  assert.doesNotMatch(page.text(), /寄语|草稿|发布/);
  page.click("优先关注1 条");
  await page.find("report-student")[0].props.onClick();
  assert.match(page.text(), /示例乙的托管记录/);
  page.show();
  await settle();
  assert.match(page.text(), /示例乙的托管记录/);
  page.click("‹ 返回列表");
  await settle();
  assert.equal(page.find("report-student").length, 1);
  page.click("昨天");
  await settle();
  assert.equal(page.find("report-student").length, 3);
  assert.doesNotMatch(page.text(), /寄语|草稿|发布/);
  assert.deepEqual(page.writes(), []);
});

test("没有提醒时可恢复全班学生，提醒数不是待处理人数", async () => {
  const page = mount(
    "daily-report",
    (path) => {
      const result = reportsRequest(path);
      if (result.items)
        for (const row of result.items)
          row.attention = { count: 0, needsAttentionCount: 0 };
      return result;
    },
    { classId: "b", filter: "all" },
  );
  await settle();
  assert.match(page.text(), /暂无此类提醒/);
  assert.doesNotMatch(page.text(), /待处理/);
  page.click("查看全部学生");
  assert.equal(page.find("report-student").length, 3);
});

test("名册完整记录直接查询同一人，历史班级可不同，旧响应不会覆盖今天", async () => {
  let finish;
  const page = mount(
    "daily-report",
    (path) => {
      if (path.includes("2026-12-20"))
        return new Promise((resolve) => {
          finish = () =>
            resolve({ ...reportsRequest(path), class: classes[0] });
        });
      return reportsRequest(path);
    },
    {},
    { classId: "b", studentId: "s1" },
  );
  await settle();
  assert.deepEqual(page.paths(), [
    "/teacher/students/s1/daily-report?date=" + today,
  ]);
  assert.match(page.text(), /示例乙.*特殊情况.*水杯遗落/);
  assert.doesNotMatch(page.text(), /寄语|草稿|饮水|发布/);
  page.click("昨天");
  assert.equal(page.find("report-overview").length, 0);
  finish();
  await settle();
  assert.match(page.text(), /2026-12-20.*示例乙/);
  page.click("回到今天");
  await settle();
  page.click("昨天");
  page.click("回到今天");
  await settle();
  finish();
  await settle();
  assert.match(page.text(), /2026-12-21.*示例乙/);
  assert.doesNotMatch(page.text(), /2026-12-20|寄语|草稿|发布/);
  page.click("‹ 返回名册");
  assert.deepEqual(page.navigation, ["back"]);
  assert.deepEqual(page.writes(), []);
});

test("名册完整记录拦截班级、学生或日期不符的响应，重试不切到其他学生", async () => {
  for (const wrong of [
    { class: classes[0] },
    { student: { id: "s0", name: "错误学生" } },
    { date: "2026-12-20" },
  ]) {
    let retry = false;
    const page = mount(
      "daily-report",
      (path) =>
        retry ? reportsRequest(path) : { ...reportsRequest(path), ...wrong },
      { classId: "b", studentId: "s1" },
    );
    await settle();
    assert.equal(page.find("report-overview").length, 0);
    assert.doesNotMatch(page.text(), /错误学生|示例乙|水杯遗落/);
    retry = true;
    page.click("重试");
    await settle();
    assert.match(page.text(), /示例乙.*水杯遗落/);
    assert.deepEqual(page.writes(), []);
  }
});

function audience(classId, receiptCount = 19) {
  return {
    classId,
    className: "一年级",
    studentCount: 20,
    coveredCount: receiptCount,
    receiptCount,
    version: "version-" + classId,
    excluded: [
      { studentId: "uncovered", name: "示例丁", reason: "已绑定但无通知权限" },
    ],
  };
}
function noticeForm(page) {
  page.find("Input")[0].props.onInput(event("阅读活动"));
  page.find("Textarea")[0].props.onInput(event("请带好图书。"));
}
test("家长通知默认仅查看，关闭确认后重新核对且清除截止时间，普通回执只区分已读和未读", async () => {
  const notice = {
    id: "basic",
    kind: "notice",
    requiresConfirmation: false,
    title: "阅读活动",
  };
  const page = mount(
    "notices",
    (path, opts) => {
      if (path === "/teacher/classes") return classes;
      if (path.endsWith("/notice-audience")) return audience("a");
      if (opts.method === "POST") return {};
      if (path.endsWith("/receipts"))
        return {
          notice,
          summary: {
            totalCount: 2,
            viewedCount: 1,
            confirmedCount: 0,
            pendingCount: 0,
          },
          receipts: [
            { id: "p", status: "pending", student: { name: "学生甲" } },
            {
              id: "v",
              status: "viewed",
              viewedAt: "2026-12-20T16:00:00Z",
              student: { name: "学生乙" },
            },
          ],
        };
      return [{ ...notice, receiptSummary: { totalCount: 2, viewedCount: 0 } }];
    },
    { classId: "a" },
  );
  await settle();
  noticeForm(page);
  const toggle = (checked) =>
    page.find("notice-confirm-switch")[0].props.onChange(event(checked));
  assert.equal(page.find("Switch")[0].props.checked, false);
  assert.match(page.text(), /家长通知.*需要家长确认.*普通通知/);
  assert.doesNotMatch(page.text(), /任务|截止时间|待确认|已确认/);
  await page.click("核对接收范围");
  toggle(true);
  assert.equal(page.find("notice-coverage").length, 0);
  page
    .find("Picker")
    .find((node) => node.props.mode === "date")
    .props.onChange(event("2030-01-01"));
  await page.click("核对接收范围");
  toggle(false);
  assert.equal(page.find("notice-coverage").length, 0);
  assert.equal(page.find("Picker").length, 1);
  await page.click("核对接收范围");
  await page.click("确认范围并发布通知");
  const post = page.writes()[0].data;
  assert.equal(post.kind, "notice");
  assert.equal(post.requiresConfirmation, false);
  assert.ok(!("dueAt" in post));
  assert.match(text(page.find("receipt-summary")[0]), /未查看 2/);
  await page.click("查看回执");
  assert.match(text(page.find("receipt-summary")[0]), /已查看 1未查看 1/);
  assert.doesNotMatch(text(page.find("section")[0]), /确认/);
  assert.deepEqual(page.find("receipt-filter").map(text), [
    "全部 2",
    "未查看 1",
    "已查看 1",
  ]);
  page.click("已查看 1");
  assert.equal(page.find("receipt-row").length, 1);
  assert.match(text(page.find("receipt-row")[0]), /学生乙.*查看于/);
  page.click("未查看 1");
  assert.match(text(page.find("receipt-row")[0]), /学生甲.*等待家长查看/);
  await page.click("收起回执");
  assert.match(text(page.find("receipt-summary")[0]), /已查看 1未查看 1/);
});

test("重要通知先核对覆盖，切班后重新核对，新版本仅提交一次，回执按状态查看", async () => {
  let posted = false;
  const page = mount(
    "notices",
    (path, options) => {
      if (path === "/teacher/classes") return classes;
      if (path.endsWith("/notice-audience"))
        return audience(path.split("/")[3]);
      if (options.method === "POST") {
        posted = true;
        return {};
      }
      if (path.endsWith("/receipts"))
        return {
          notice: { id: "n", requiresConfirmation: true },
          summary: {
            totalCount: 3,
            viewedCount: 2,
            confirmedCount: 1,
            pendingCount: 2,
          },
          receipts: ["pending", "viewed", "confirmed"].map((status, i) => ({
            id: status,
            status,
            student: { name: "学生" + i },
          })),
        };
      return posted
        ? [
            {
              id: "n",
              kind: "notice",
              title: "阅读活动",
              requiresConfirmation: true,
            },
          ]
        : [];
    },
    { classId: "a" },
  );
  await settle();
  noticeForm(page);
  page.find("Switch")[0].props.onChange(event(true));
  assert.match(page.text(), /确认截止时间（可选）/);
  const datePicker = () =>
    page.find("Picker").find((node) => node.props.mode === "date");
  datePicker().props.onChange(event("2026-01-01"));
  await page.click("核对接收范围");
  assert.equal(page.find("notice-coverage").length, 0);
  datePicker().props.onChange(event("2030-01-01"));
  page
    .find("Picker")
    .find((node) => node.props.mode === "time")
    .props.onChange(event("12:30"));
  await page.click("核对接收范围");
  assert.match(
    page.text(),
    /在读 20 人 · 覆盖 19 人.*示例丁.*已绑定但无通知权限/,
  );
  page.find("Picker")[0].props.onChange(event("2"));
  assert.equal(page.find("notice-coverage").length, 0);
  await page.click("核对接收范围");
  assert.deepEqual(page.writes(), []);
  const publish = page
    .find("Button")
    .find((node) => text(node) === "确认范围并发布通知");
  await Promise.all([publish.props.onClick(), publish.props.onClick()]);
  assert.equal(page.writes().length, 1);
  const post = page.writes()[0];
  assert.equal(post.path, "/teacher/notices");
  assert.equal(post.data.classId, "b");
  assert.equal(post.data.kind, "notice");
  assert.equal(post.data.requiresConfirmation, true);
  assert.equal(post.data.dueAt, new Date(2030, 0, 1, 12, 30).toISOString());
  assert.equal(post.data.audienceVersion, "version-b");
  assert.equal(page.find("Switch")[0].props.checked, false);
  assert.equal(datePicker(), undefined);
  await page.click("查看回执");
  assert.match(
    text(page.find("receipt-summary")[0]),
    /已查看 2已确认 1待确认 2/,
  );
  for (const [index, label] of ["未查看", "已查看未确认", "已确认"].entries()) {
    page.click(label + " 1");
    assert.equal(page.find("receipt-row").length, 1);
    assert.ok(text(page.find("receipt-row")[0]).includes("学生" + index));
  }
});

test("旧版任务保留确认回执，只读且不把确认当作完成证明", async () => {
  const notice = {
    id: "old",
    kind: "task",
    title: "旧活动",
    dueAt: "2026-02-01T14:00:00Z",
  };
  const page = mount("notices", (path) => {
    if (path === "/teacher/classes") return classes;
    if (path.endsWith("/receipts"))
      return {
        notice,
        summary: {
          totalCount: 1,
          viewedCount: 1,
          confirmedCount: 1,
          pendingCount: 0,
        },
        receipts: [
          { id: "r", status: "confirmed", confirmedAt: "2026-01-31T14:00:00Z" },
        ],
      };
    return [notice];
  });
  await settle();
  assert.match(page.text(), /历史任务仍需确认.*仅表示家长已知晓.*原截止时间/);
  assert.doesNotMatch(page.text(), /已完成|发布任务/);
  await page.click("查看回执");
  assert.match(text(page.find("receipt-row")[0]), /确认于.*已确认/);
  assert.deepEqual(page.writes(), []);
});

test("无有效接收人时仅允许重新核对，范围发生变化后要求重新预览", async () => {
  let count = 0;
  const page = mount(
    "notices",
    (path, opts) => {
      if (path === "/teacher/classes") return classes;
      if (path.endsWith("/notice-audience")) return audience("a", count);
      if (opts.method === "POST")
        throw Object.assign(Error("接收范围已变化"), { statusCode: 409 });
      return [];
    },
    { classId: "a" },
  );
  await settle();
  noticeForm(page);
  await page.click("核对接收范围");
  assert.match(page.text(), /当前无法发布/);
  count = 19;
  await page.click("重新核对接收范围");
  assert.equal(page.writes().length, 0);
  await page.click("确认范围并发布通知");
  assert.match(page.text(), /接收范围已变化.*核对接收范围/);
  assert.equal(page.find("Input")[0].props.value, "阅读活动");
  await page.click("核对接收范围");
  assert.equal(page.writes().length, 1);
});

for (const action of ["刷新", "发送"])
  test(
    "会话" + action + "返回 404 后清空旧内容并停用文字和图片发送",
    async () => {
      let revoked = false;
      const page = mount(
        "chat",
        (path) => {
          if (path === "/me") return { id: "teacher" };
          if (revoked)
            throw Object.assign(Error("会话不可用"), { statusCode: 404 });
          return [{ id: "m1", senderId: "parent", content: "原会话正文" }];
        },
        { conversationId: "old", title: "原会话标题" },
      );
      await settle();
      assert.match(page.text(), /原会话正文/);
      page.find("Textarea")[0].props.onInput(event("未发送草稿"));
      const staleSend = page.find("chat-send")[0].props.onClick;
      revoked = true;
      await page.click(action);
      assert.match(page.text(), /当前会话已停用/);
      assert.doesNotMatch(page.text(), /原会话正文|未发送草稿/);
      assert.equal(page.titles.at(-1), "家长消息");
      assert.equal(page.find("chat-composer").length, 0);
      const before = page.paths();
      await staleSend();
      page.show();
      await settle();
      assert.deepEqual(page.paths(), before);
      assert.equal(page.writes().length, action === "发送" ? 1 : 0);
      page.click("刷新会话列表");
      assert.deepEqual(page.navigation, ["/pages/messages/index"]);
    },
  );
