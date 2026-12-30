const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const ts = require("typescript");

// Render the page and its nested components, including the actual batch picker.
const compiled = new Map();
function component(file, imports = {}) {
  if (!compiled.has(file)) {
    const code = ts.transpileModule(
      readFileSync(join(__dirname, "../src", file), "utf8"),
      {
        fileName: file,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText;
    compiled.set(file, new Function("require", "exports", code));
  }
  const exports = {};
  compiled.get(file)((name) => {
    if (name.endsWith(".scss")) return {};
    if (name in imports) return imports[name];
    throw new Error(name);
  }, exports);
  return exports;
}
const summary = component("operation-summary.ts");
const schedule = component("workflow-schedule.ts");
const policy = component("pages/care/policy.ts");
const flatten = (n) =>
  n && typeof n === "object" ? [n, ...n.children.flatMap(flatten)] : [];
const text = (n) =>
  n && typeof n === "object" ? n.children.map(text).join("") : String(n ?? "");
const settle = () => new Promise((resolve) => setImmediate(resolve));
async function mount(
  name,
  request,
  storage = new Map(),
  params = {},
  carePolicy = policy,
) {
  const navigation = [];
  const modal = { confirm: true, prompts: [] };
  let show,
    hide,
    unload,
    onLoad,
    cursor,
    slots = [];
  const react = {
    createElement(type, props, ...children) {
      if (typeof type === "function") return type(props);
      return {
        type,
        props: props || {},
        children: children
          .flat(Infinity)
          .filter((c) => c !== null && c !== false && c !== undefined),
      };
    },
    useRef(initial) {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useState(initial) {
      const i = cursor++;
      if (!(i in slots))
        slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
  };
  const imports = {
    react,
    "@tarojs/components": Object.fromEntries(
      [
        "View",
        "Text",
        "Input",
        "Button",
        "Textarea",
        "ScrollView",
        "Image",
        "Switch",
        "Picker",
      ].map((k) => [k, k]),
    ),
    "@tarojs/taro": {
      navigateTo: ({ url }) => navigation.push(url),
      pageScrollTo: async () => {},
      useRouter: () => ({ params: {} }),
      useLoad: (f) => {
        onLoad = f;
      },
      useDidShow: (f) => {
        show = f;
      },
      useDidHide: (f) => {
        hide = f;
      },
      useUnload: (f) => {
        unload = f;
      },
      usePullDownRefresh() {},
      stopPullDownRefresh() {},
      showToast() {},
      async showModal(options) {
        modal.prompts.push(options);
        return { confirm: modal.confirm, cancel: !modal.confirm };
      },
      getStorageSync: (key) => storage.get(key),
      setStorageSync: (key, val) => storage.set(key, val),
      removeStorageSync: (key) => storage.delete(key),
    },
    "../../operation-summary": summary,
    "../../workflow-schedule": schedule,
    "./policy": carePolicy,
    "../care/policy": carePolicy,
    "../../config": { resolveApiAssetUrl: (url) => url },
    "../../api": { teacherRequest: request },
  };
  imports["../batch-roster"] = component("pages/batch-roster.tsx", imports);
  const renderPage = component("pages/" + name + "/index.tsx", imports).default;
  const render = () => {
    cursor = 0;
    const tree = renderPage();
    slots.length = cursor;
    return tree;
  };
  const cls = (name) =>
    flatten(render()).filter((n) =>
      n.props.className?.split(" ").includes(name),
    );
  const click = (label) => {
    const node = flatten(render()).find(
      (n) => n.props.onClick && text(n) === label,
    );
    assert(node, "No action " + label);
    assert(!node.props.disabled, "Disabled action " + label);
    return node.props.onClick();
  };
  render();
  onLoad?.(params);
  show();
  await settle();
  return {
    cls,
    click,
    render,
    navigation,
    modal,
    show: () => show(),
    hide: () => hide(),
    unload: () => unload(),
  };
}

const date = "2026-12-02";
const inCare = {
  id: "s",
  name: "晓明",
  status: "in_care",
  pickupPeople: [
    {
      id: "p",
      type: "guardian",
      relationship: "mother",
      name: "李女士",
      phone: "13600001234",
    },
  ],
};
const done = Array.from({ length: 12 }, (_, i) => ({
  id: "s" + i,
  name: "同学" + i,
  status: i ? "left" : "absent",
}));
const pickupData = {
  teacherId: "t",
  date,
  classes: [
    { id: "a", name: "一班", students: done },
    { id: "b", name: "二班", students: [inCare] },
  ],
};
const candidates = Array.from({ length: 20 }, (_, i) => ({
  id: "s" + i,
  name: "同学" + i,
  pickupStatus: i === 0 ? "absent" : i === 1 ? "picked_up" : "in_care",
  effectiveStatus: i === 0 ? "absent" : "pending",
  care:
    i === 2 || i === 3
      ? { rest: { value: "slept" }, meal: { dinner: { value: "refused" } } }
      : {},
}));

test("class totals match the visible roster, with absence and unresolved exceptions counted separately", async () => {
  const page = await mount("pickup", async () => pickupData, new Map(), {
    classId: "b",
  });
  assert.equal(page.cls("pickup-student").length, 1);
  assert.equal(
    text(page.cls("pickup-summary")[0]),
    "0待接0已接到1托管中0已离店0请假",
  );
  page.click("一班");
  assert.equal(page.cls("pickup-student").length, 12);
  assert.match(text(page.render()), /12 人 · 今日交接完成/);
  assert.equal(
    text(page.cls("pickup-summary")[0]),
    "0待接0已接到0托管中11已离店1请假",
  );
  assert.equal(summary.summarizePickup([]).complete, false);
  for (const resolution of ["", "已核验"]) {
    const rows = [{ ...done[1], events: [{ isException: true, resolution }] }];
    assert.equal(summary.summarizePickup(rows).complete, !!resolution);
  }
});

test("checkout needs an explicit choice, saves no contact data, and recovers a lost response after restart", async () => {
  const storage = new Map();
  let writes = 0,
    op,
    saved = false;
  const request = async (path, options) => {
    if (path.endsWith("/today"))
      return saved
        ? {
            ...pickupData,
            classes: [
              {
                ...pickupData.classes[1],
                students: [{ ...inCare, status: "left" }],
              },
            ],
          }
        : pickupData;
    if (path.endsWith("/left")) {
      writes++;
      saved = true;
      op = options.data;
      throw new Error("timeout");
    }
    const url = new URL(path, "https://example.invalid");
    assert.equal(url.pathname, "/teacher/pickup/students/s/checkout-result");
    for (const key of ["operationId", "date", "classId"])
      assert.equal(url.searchParams.get(key), op[key]);
    return {
      status: "confirmed",
      record: {
        id: "record",
        teacher: { name: "王老师" },
        pickupPersonNameSnapshot: "李女士",
        relationshipSnapshot: "mother",
        happenedAt: date,
      },
    };
  };
  const page = await mount("pickup", request, storage, { classId: "b" });
  page.click("办理离店");
  assert.equal(page.cls("checkout-person--active").length, 0);
  assert.match(text(page.render()), /手机尾号 1234/);
  page.click("请选择现场接送人");
  assert.equal(writes, 0);
  page.cls("checkout-person")[0].props.onClick();
  const confirm = page.cls("checkout-submit")[0].props.onClick;
  await Promise.all([confirm(), confirm()]);
  assert.equal(op.pickupPersonId, "p");
  assert.equal(op.classId, "b");
  assert.equal(op.date, date);
  assert.match(op.operationId, /^[a-zA-Z0-9_-]{16,80}$/);
  assert.deepEqual(storage.get("teacher-checkout:t"), [
    { studentId: "s", classId: "b", date, operationId: op.operationId },
  ]);
  assert.doesNotMatch(text(page.render()), /办理离店/);
  const reopened = await mount("pickup", request, storage, { classId: "b" });
  await reopened.click("查询交接结果");
  assert.match(text(reopened.render()), /已确认离店.*晓明.*李女士.*王老师/);
  assert.equal(writes, 1);
  assert.equal(storage.get("teacher-checkout:t").length, 0);
});

test("a query failure keeps the checkout locked; only a missing result allows fresh verification", async () => {
  const storage = new Map([
    [
      "teacher-checkout:t",
      [{ studentId: "s", classId: "b", operationId: "leave_1234567890", date }],
    ],
  ]);
  let missing = false;
  const page = await mount(
    "pickup",
    async (path) => {
      if (path.endsWith("/today")) return pickupData;
      if (!missing) throw new Error("timeout");
      return { status: "missing", record: null };
    },
    storage,
    { classId: "b" },
  );
  await page.click("查询交接结果");
  assert.doesNotMatch(text(page.render()), /办理离店/);
  missing = true;
  await page.click("查询交接结果");
  assert.match(text(page.render()), /未查到离店记录/);
  page.click("办理离店");
  assert.equal(page.cls("checkout-person--active").length, 0);
});

test("an unavailable route class does not silently operate on another class", async () => {
  for (const name of ["care", "pickup"]) {
    const page = await mount(name, async () => pickupData, new Map(), {
      classId: "old",
    });
    assert.match(text(page.render()), /原班级已不可用/);
    assert.equal(page.cls(name + "-student").length, 0);
    assert.equal(page.cls("care-choice-student").length, 0);
    assert.equal(page.cls(name + "-class-tab").length, 2);
  }
});

// Keep each page's minute timer local to its test, including off-hours cases.
function mockClock(t, time = "18:19:59") {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.parse(date + "T" + time + "+08:00"),
  });
  return t.mock.timers;
}

const sessions = (
  students = candidates,
  checked = false,
  pendingFollowUps = 0,
) => [
  { id: "other", class: { id: "a", name: "一班" }, steps: [] },
  {
    id: "session",
    class: { id: "b", name: "二班" },
    studentSummary: { pendingFollowUps },
    steps: [
      {
        id: "step",
        stepKey: "dinner",
        name: "晚餐",
        requiresInCare: true,
        checked,
        studentSummary: { pendingFollowUps },
        students,
      },
    ],
  },
];
test("workflow consumes targeted class once and submits only confirmed on-site pending students", async (t) => {
  mockClock(t);
  const storage = new Map([["teacherWorkflowTarget", { classId: "b" }]]);
  const writes = [];
  const page = await mount(
    "workflow",
    async (path, options) => {
      if (!options) return sessions();
      writes.push([path, options.data]);
    },
    storage,
  );
  assert.equal(storage.has("teacherWorkflowTarget"), false);
  assert.match(text(page.render()), /二班/);
  assert.equal(page.cls("student-row__heading").length, 0);
  page.click("记录特殊情况");
  assert.deepEqual(page.navigation, ["/pages/care/index?classId=b"]);
  assert.equal(page.cls("workflow-step--current").length, 0);
  assert.equal(page.cls("workflow-details-toggle").length, 0);
  page.cls("workflow-day-toggle")[0].props.onClick();
  assert.equal(page.cls("student-row__heading").length, 0);
  page.click("查看明细");
  assert.ok(page.cls("student-row__heading").length > 0);
  page.click("收起明细");
  assert.equal(page.cls("student-row__heading").length, 0);
  page.click("核对名单");
  assert.match(text(page.render()), /选中 18 人 · 排除 2 人/);
  assert.equal(writes.length, 0);
  page.click("同学2✓ 已选");
  await page.click("确认记录 17 人");
  assert.deepEqual(writes, [
    [
      "/teacher/workflow/session/steps/step/batch-complete",
      { studentIds: candidates.slice(3).map((s) => s.id), photoUrls: [] },
    ],
  ]);
  storage.set("teacherWorkflowTarget", { classId: "removed" });
  page.show();
  await settle();
  assert.match(text(page.render()), /原班级已不可用/);
  assert.equal(page.cls("workflow-class-card").length, 0);
  assert.ok(page.cls("workflow-care-entry")[0].props.disabled);
  page.cls("workflow-care-entry")[0].props.onClick();
  assert.equal(page.navigation.length, 1);
});

test("workflow opens one roster at a time and clears details on class change", async (t) => {
  mockClock(t);
  const data = sessions();
  data[1].class.id = "b&c";
  data[1].steps.push({
    ...data[1].steps[0],
    id: "second",
    name: "复习整理",
    students: [candidates[5]],
  });
  const page = await mount("workflow", async () => data);
  page.click("二班");
  page.click("记录特殊情况");
  assert.deepEqual(page.navigation, ["/pages/care/index?classId=b%26c"]);
  page.cls("workflow-day-toggle")[0].props.onClick();
  page.cls("workflow-details-toggle")[0].props.onClick();
  page.cls("workflow-details-toggle")[1].props.onClick();
  assert.deepEqual(page.cls("workflow-details-toggle").map(text), [
    "查看明细",
    "收起明细",
  ]);
  assert.equal(page.cls("student-row__heading").length, 1);
  page.click("核对名单");
  assert.equal(page.cls("operation-mask").length, 1);
  page.click("一班");
  page.click("二班");
  assert.equal(page.cls("operation-mask").length, 0);
  assert.equal(page.cls("workflow-details-toggle").length, 0);
  page.cls("workflow-day-toggle")[0].props.onClick();
  assert.equal(page.cls("student-row__heading").length, 0);
});

test("care is reachable without an assigned workflow", async (t) => {
  mockClock(t);
  const page = await mount("workflow", async () => []);
  page.click("记录特殊情况");
  assert.deepEqual(page.navigation, ["/pages/care/index"]);
});

function eveningSession() {
  const session = sessions()[1];
  const dinner = session.steps[0];
  dinner.timeRange = "18:20-19:00";
  const study = {
    ...dinner,
    id: "study",
    stepKey: "study",
    name: "作业辅导",
    timeRange: "17:00-18:20",
  };
  session.steps = [study, dinner];
  return session;
}

test("a time boundary changes the featured step but never submits or retargets an open roster", async (t) => {
  const clock = mockClock(t);
  const writes = [];
  const page = await mount("workflow", async (path, options) => {
    if (!options) return [eveningSession()];
    writes.push([path, options.data]);
  });
  assert.match(text(page.render()), /18:19/);
  assert.match(text(page.cls("workflow-step--current")[0]), /作业辅导/);
  assert.match(text(page.cls("workflow-next")[0]), /晚餐/);
  assert.equal(page.cls("workflow-details-toggle").length, 1);
  assert.equal(page.cls("student-row__heading").length, 0);
  page.click("核对名单");
  page.click("同学2✓ 已选");
  clock.tick(1000);
  assert.equal(page.cls("workflow-step--current").length, 1);
  assert.match(text(page.cls("workflow-step--current")[0]), /晚餐/);
  assert.match(text(page.cls("operation-title")[0]), /二班 · 作业辅导/);
  assert.match(text(page.render()), /选中 17 人 · 排除 3 人/);
  assert.deepEqual(writes, []);
  await page.click("确认记录 17 人");
  assert.deepEqual(writes, [
    [
      "/teacher/workflow/session/steps/study/batch-complete",
      { studentIds: candidates.slice(3).map((s) => s.id), photoUrls: [] },
    ],
  ]);
});

test("a completed current step stays visible and the clock only advances while shown", async (t) => {
  const clock = mockClock(t);
  const session = eveningSession();
  const study = session.steps[0];
  study.checked = true;
  study.students = [{ ...candidates[3], effectiveStatus: "completed" }];
  const page = await mount("workflow", async () => [session]);
  assert.match(text(page.cls("workflow-step--current")[0]), /作业辅导/);
  assert.match(text(page.cls("workflow-next")[0]), /晚餐/);
  page.hide();
  clock.tick(1000);
  assert.match(text(page.cls("workflow-step--current")[0]), /作业辅导/);
  page.show();
  await settle();
  assert.match(text(page.cls("workflow-step--current")[0]), /晚餐/);
  page.unload();
  clock.tick(40 * 60_000);
  assert.match(text(page.cls("workflow-step--current")[0]), /晚餐/);
});

test("after hours the day list still offers manual check-in and enforces required photos", async (t) => {
  mockClock(t, "19:01:00");
  const session = eveningSession();
  session.steps[0].requirePhoto = true;
  const page = await mount("workflow", async () => [session]);
  assert.equal(page.cls("workflow-step--current").length, 0);
  assert.equal(page.cls("workflow-details-toggle").length, 0);
  page.cls("workflow-day-toggle")[0].props.onClick();
  assert.equal(page.cls("student-row__heading").length, 0);
  const [study, dinner] = page.cls("workflow-check-button");
  assert.ok(study.props.disabled);
  assert.ok(!dinner.props.disabled);
  dinner.props.onClick();
  assert.match(text(page.cls("operation-title")[0]), /二班 · 晚餐/);
});

test("non-site steps allow manual inclusion of students in transit without preselecting them", async (t) => {
  mockClock(t);
  const session = eveningSession();
  const study = session.steps[0];
  study.requiresInCare = false;
  study.students = candidates.slice(1, 3);
  const writes = [];
  const page = await mount("workflow", async (path, options) => {
    if (!options) return [session];
    writes.push(options.data.studentIds);
  });
  page.click("核对名单");
  assert.match(text(page.render()), /选中 1 人 · 排除 1 人/);
  page.click("取消全选");
  page.click("全选在店学生");
  assert.match(text(page.render()), /选中 1 人 · 排除 1 人/);
  assert.match(text(page.render()), /同学2✓ 已选/);
  const inTransit = page
    .cls("operation-line")
    .find((row) => text(row).includes("同学1"));
  inTransit.props.onClick();
  assert.deepEqual(writes, []);
  await page.click("确认记录 2 人");
  assert.deepEqual(writes, [["s1", "s2"]]);
});

test("Beijing midnight dismisses the previous day's roster and fetches the new schedule", async (t) => {
  const clock = mockClock(t, "23:59:59");
  const requests = [];
  let finish;
  const page = await mount("workflow", async (path) => {
    requests.push(path);
    if (requests.length === 1) return [eveningSession()];
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  page.cls("workflow-day-toggle")[0].props.onClick();
  page.click("核对名单");
  assert.equal(page.cls("operation-mask").length, 1);
  clock.tick(1000);
  await settle();
  assert.deepEqual(requests, [
    "/teacher/workflow/today",
    "/teacher/workflow/today",
  ]);
  assert.equal(page.cls("operation-mask").length, 0);
  finish([]);
  await settle();
  assert.equal(page.cls("workflow-class-card").length, 0);
});

test("a checked step retains exception details and can record a follow-up independently", async (t) => {
  mockClock(t);
  let followUp = null;
  const page = await mount(
    "workflow",
    async (path, options) => {
      if (!options) {
        const data = sessions(
          [
            {
              ...candidates[4],
              effectiveStatus: "exception",
              remark: "原记录",
              teacher: { name: "李老师" },
              completedAt: date,
              followUp,
            },
            { ...candidates[5], effectiveStatus: "completed" },
          ],
          true,
          followUp ? 0 : 1,
        );
        const past = data[1].steps[0];
        past.name = "签到";
        past.timeRange = "16:30-17:00";
        data[1].steps.push(eveningSession().steps[0]);
        return data;
      }
      assert.equal(
        path,
        "/teacher/workflow/session/steps/step/students/s4/follow-up",
      );
      assert.deepEqual(options.data, { result: "已联系家长" });
      followUp = { ...options.data, teacherName: "赵老师", createdAt: date };
    },
    new Map([["teacherWorkflowTarget", { classId: "b" }]]),
  );
  assert.match(text(page.cls("workflow-step--current")[0]), /作业辅导/);
  assert.match(text(page.render()), /1 条异常待跟进/);
  assert.match(text(page.cls("workflow-alert")[0]), /签到/);
  assert.equal(page.cls("student-row__heading").length, 0);
  page.cls("workflow-alert")[0].props.onClick();
  assert.match(text(page.cls("student-filter--active")[0]), /待跟进 1/);
  assert.equal(page.cls("student-row__heading").length, 1);
  page.cls("student-row__heading")[0].props.onClick();
  page
    .cls("student-detail__remark")[0]
    .props.onInput({ detail: { value: " 已联系家长 " } });
  await page.click("保存跟进结果");
  assert.match(
    text(page.render()),
    /原记录.*原异常.*李老师.*已跟进.*赵老师.*已联系家长/,
  );
  assert.equal(page.cls("workflow-follow__save").length, 0);
  assert.equal(page.cls("workflow-alert").length, 0);
});

const arrivalPath = "/teacher/workflow/session/steps/step/students/s1/";
async function signInCase({
  stepKey = "arrive",
  lostReply = false,
  ...values
} = {}) {
  const student = {
    ...candidates[1],
    effectiveStatus: "exception",
    remark: "原签到异常",
    teacher: { name: "李老师" },
    completedAt: date,
    ...values,
  };
  const writes = [];
  const page = await mount("workflow", async (path, options) => {
    if (options?.method === "POST") {
      writes.push([path, options.data]);
      if (options.data.result)
        student.followUp = {
          result: options.data.result,
          teacherName: "赵老师",
          createdAt: date,
        };
      if (path.endsWith("/confirm-arrival")) student.pickupStatus = "in_care";
      if (lostReply) throw new Error("回执丢失");
      return;
    }
    const namesake = {
      ...candidates[2],
      name: student.name,
      effectiveStatus: "completed",
    };
    const session = sessions(
      [{ ...student }, namesake],
      true,
      student.followUp ? 0 : 1,
    )[1];
    Object.assign(session.steps[0], { name: "到校签到", stepKey });
    return [session];
  });
  function open() {
    page.cls("workflow-alert")[0].props.onClick();
    page.cls("student-row__heading")[0].props.onClick();
  }
  open();
  page
    .cls("student-detail__remark")[0]
    .props.onInput({ detail: { value: " 已联系接送老师 " } });
  return { page, open, writes };
}

test("combined arrival requires explicit confirmation for the right namesake and ignores double taps", async (t) => {
  mockClock(t);
  const { page, writes } = await signInCase();
  page.modal.confirm = false;
  await page.click("到店并保存");
  const prompt = page.modal.prompts[0];
  assert.equal(prompt.confirmText, "确认到店");
  assert.match(prompt.content, /二班.*同学1.*编号 …s1.*教师接送.*考勤/s);
  assert.deepEqual(writes, []);
  assert.equal(
    page.cls("student-detail__remark")[0].props.value.trim(),
    "已联系接送老师",
  );
  page.modal.confirm = true;
  const tap = flatten(page.render()).find(
    (n) => n.props.onClick && text(n) === "到店并保存",
  ).props.onClick;
  await Promise.all([tap(), tap()]);
  assert.equal(page.modal.prompts.length, 2);
  assert.deepEqual(writes, [
    [arrivalPath + "confirm-arrival", { result: "已联系接送老师" }],
  ]);
  assert.match(text(page.render()), /原签到异常.*赵老师.*已联系接送老师/);
  assert.equal(
    text(page.cls("workflow-arrival-totals")[0]),
    "2 人在店0 人在途0 人请假",
  );
  assert.equal(page.cls("workflow-alert").length, 0);
  assert.deepEqual(page.navigation, []);
});

test("refreshing during an arrival prompt invalidates the old confirmation", async (t) => {
  mockClock(t);
  const { page, writes } = await signInCase();
  const pending = page.click("到店并保存");
  assert.equal(page.modal.prompts.length, 1);
  page.show();
  await pending;
  await settle();
  assert.deepEqual(writes, []);
  assert.match(text(page.render()), /1 条异常待跟进/);
});

test("follow-up alone leaves a visible arrival reminder and later check-in keeps the existing record", async (t) => {
  mockClock(t);
  const { page, open, writes } = await signInCase();
  await page.click("仅保存跟进");
  assert.equal(page.modal.prompts.length, 0);
  assert.deepEqual(writes, [
    [arrivalPath + "follow-up", { result: "已联系接送老师" }],
  ]);
  assert.match(text(page.cls("workflow-alert")[0]), /1 人待到店/);
  assert.equal(
    text(page.cls("workflow-arrival-totals")[0]),
    "1 人在店1 人在途0 人请假",
  );
  page.cls("workflow-alert")[0].props.onClick();
  assert.equal(page.cls("student-row__heading").length, 0);
  open();
  assert.equal(page.cls("student-detail__remark").length, 0);
  await page.click("确认到店");
  assert.equal(page.modal.prompts.length, 1);
  assert.deepEqual(writes.slice(1), [[arrivalPath + "confirm-arrival", {}]]);
  assert.match(
    text(page.render()),
    /原签到异常.*李老师.*赵老师.*已联系接送老师/,
  );
  assert.equal(page.cls("workflow-alert").length, 0);
});

test("a lost arrival reply refreshes the committed result without repeating the write", async (t) => {
  mockClock(t);
  const { page, writes } = await signInCase({ lostReply: true });
  await page.click("到店并保存");
  assert.equal(writes.length, 1);
  assert.equal(page.cls("workflow-alert").length, 0);
  assert.match(text(page.render()), /已联系接送老师/);
  assert.doesNotMatch(text(page.render()), /回执丢失|确认到店|到店并保存/);
});

test("arrival is unavailable outside sign-in, without teacher pickup, or with an absence", async (t) => {
  mockClock(t);
  for (const values of [
    { stepKey: "dinner" },
    { isAbsent: true },
    { pickupStatus: "absent" },
    { pickupStatus: "waiting_pickup" },
    { pickupStatus: "left" },
    { pickupStatus: "in_care" },
  ]) {
    const { page } = await signInCase(values);
    assert.match(text(page.render()), /保存跟进结果/);
    assert.doesNotMatch(text(page.render()), /到店并保存|确认到店/);
    page.unload();
  }
});

const careData = (students) => ({
  date,
  classes: [
    { id: "a", name: "一班", students: [] },
    { id: "b", name: "二班", students },
  ],
});

test("basic care only writes one explicit exception, even on a double tap", async () => {
  const writes = [];
  const students = [
    ...candidates,
    { id: "left", name: "已离开", pickupStatus: "left" },
  ];
  const page = await mount(
    "care",
    async (path, options) => {
      if (path === "/teacher/care/today") return careData(students);
      writes.push([path, options.method, options.data]);
      students[4] = {
        ...students[4],
        care: {
          exceptions: [
            {
              ...options.data,
              id: "r",
              happenedAt: date + "T08:30:00.000Z",
              teacher: { name: "王老师" },
            },
          ],
        },
      };
    },
    new Map(),
    { classId: "b", mode: "detailed" },
  );
  assert.doesNotMatch(text(page.render()), /晚餐正常|饮水|已休息|批量记录/);
  assert.equal(page.cls("care-choice-student--off").length, 2);
  for (const off of page.cls("care-choice-student--off")) off.props.onClick();
  assert.equal(page.cls("care-editor").length, 0);
  page.cls("care-search")[0].props.onInput({ detail: { value: "同学4" } });
  assert.equal(page.cls("care-choice-student").length, 1);
  page.cls("care-choice-student")[0].props.onClick();
  assert.match(text(page.render()), /同学4 · 特殊情况.*二班.*保存后家长可见/);
  assert.equal(page.cls("care-type-tabs").length, 0);
  await page.click("保存并让家长查看");
  assert.equal(writes.length, 0);
  page
    .cls("care-editor__textarea")[0]
    .props.onInput({ detail: { value: " 晚餐吃得较少 " } });
  page
    .cls("care-editor__textarea")[1]
    .props.onInput({ detail: { value: " 已联系家长 " } });
  flatten(page.render())
    .find((n) => n.type === "Switch")
    .props.onChange({ detail: { value: false } });
  const save = page.cls("care-editor__submit")[0].props.onClick;
  await Promise.all([save(), save()]);
  assert.deepEqual(writes, [
    [
      "/teacher/students/s4/care-records/exception",
      "POST",
      {
        category: "other",
        needsAttention: false,
        remark: "晚餐吃得较少",
        resolution: "已联系家长",
        photoUrls: [],
      },
    ],
  ]);
  assert.match(
    text(page.render()),
    /今日记录 · 1 条.*同学4.*16:30.*王老师.*晚餐吃得较少.*已联系家长/,
  );
  assert.equal(page.cls("care-editor").length, 0);
  page.cls("care-summary__heading")[0].props.onClick();
  assert.equal(page.cls("care-log").length, 0);
});

test("basic care requires a class and never reuses a stale class roster for namesakes", async () => {
  let finish;
  const students = candidates
    .slice(3, 5)
    .map((s) => ({ ...s, name: "叶小雨" }));
  const page = await mount("care", async (path) => {
    if (path === "/teacher/care/today") return careData(students);
    if (path === "/teacher/classes/b/students")
      return new Promise((resolve) => {
        finish = resolve;
      });
    throw new Error(path);
  });
  assert.match(text(page.render()), /请先选择班级/);
  page.click("二班");
  assert.match(text(page.render()), /编号 …s3.*编号 …s4/);
  page.cls("care-search")[0].props.onInput({ detail: { value: "小雨" } });
  page.click("一班");
  finish(students.map((s) => ({ ...s, status: "active", gender: "female" })));
  await settle();
  assert.equal(page.cls("care-search")[0].props.value, "");
  assert.doesNotMatch(text(page.render()), /叶小雨|女/);
  page.click("二班");
  finish(
    students
      .map((s, i) => ({
        ...s,
        status: "active",
        gender: i ? "female" : "male",
      }))
      .reverse(),
  );
  await settle();
  assert.deepEqual(page.cls("care-choice-student__hint").map(text), [
    "男",
    "女",
  ]);
  page.cls("care-choice-student")[0].props.onClick();
  assert.match(text(page.render()), /同名学生，请核对.*男/);
});

test("matching profile details and ID suffixes still get distinct labels", () => {
  const students = ["a12345", "b12345"].map((id) => ({
    id,
    name: "同名",
    gender: "female",
    status: "active",
  }));
  const labels = policy.identityHints(students, students);
  assert.notEqual(labels.get(students[0].id), labels.get(students[1].id));
});

test("a lost exception response opens today's records without automatically resubmitting", async () => {
  let reads = 0,
    writes = 0;
  const page = await mount(
    "care",
    async (path, options) => {
      if (!options) {
        reads++;
        return careData([candidates[4]]);
      }
      writes++;
      throw new Error("timeout");
    },
    new Map(),
    { classId: "b" },
  );
  page.cls("care-choice-student")[0].props.onClick();
  page
    .cls("care-editor__textarea")[0]
    .props.onInput({ detail: { value: "测试记录" } });
  await page.click("保存并让家长查看");
  assert.match(text(page.render()), /未收到保存结果/);
  assert.equal(page.cls("care-editor").length, 0);
  assert.equal(writes, 1);
  assert.equal(reads, 2);
});

for (const [label, type, fields, count] of [
  ["已休息", "rest", { value: "rested" }, 16],
  ["晚餐正常", "meal", { slot: "dinner", value: "normal" }, 16],
  ["在店饮水 +1", "water", {}, 18],
]) {
  test(
    "care preview for " +
      type +
      " excludes ineligible students and preserves the actual selection",
    async () => {
      const writes = [];
      const page = await mount(
        "care",
        async (path, options) => {
          if (!options)
            return {
              date,
              classes: [
                { id: "a", name: "一班", students: [] },
                { id: "b", name: "二班", students: candidates },
              ],
            };
          writes.push([path, options.data]);
          return { created: count - 1 };
        },
        new Map(),
        { classId: "b" },
        { ...policy, detailedCareEnabled: true },
      );
      page.click(label);
      assert.equal(writes.length, 0);
      assert.equal(page.cls("operation-line--off").length, 20 - count);
      page.click("同学19✓ 已选");
      await page.click("确认记录 " + (count - 1) + " 人");
      assert.deepEqual(writes, [
        [
          "/teacher/care/" + type + "/batch",
          {
            date,
            classId: "b",
            studentIds: candidates.slice(20 - count, 19).map((s) => s.id),
            ...fields,
          },
        ],
      ]);
    },
  );
}

test("a confirmed checkout survives a failing roster refresh and is never resubmitted", async () => {
  let posts = 0,
    refreshFails = false;
  const storage = new Map();
  const receipt = {
    id: "receipt",
    teacher: { name: "王老师" },
    pickupPersonNameSnapshot: "李女士",
    relationshipSnapshot: "mother",
    happenedAt: date,
  };
  const page = await mount(
    "pickup",
    async (path, options) => {
      if (path.endsWith("/today")) {
        if (refreshFails) throw new Error("名单加载失败");
        return posts
          ? {
              ...pickupData,
              classes: [
                {
                  ...pickupData.classes[1],
                  students: [{ ...inCare, status: "left" }],
                },
              ],
            }
          : pickupData;
      }
      if (options?.method === "POST") {
        posts++;
        refreshFails = true;
        return receipt;
      }
      return { status: "confirmed", record: receipt };
    },
    storage,
    { classId: "b" },
  );
  page.click("办理离店");
  page.cls("checkout-person")[0].props.onClick();
  await page.click("确认离店");
  assert.match(text(page.render()), /已确认离店.*晓明.*名单待刷新/);
  assert.doesNotMatch(text(page.render()), /办理离店/);
  refreshFails = false;
  await page.click("刷新名单");
  await page.click("查询交接结果");
  assert.equal(posts, 1);
  assert.equal(storage.get("teacher-checkout:t").length, 0);
});

test("basic care refreshes a conflicting departure and blocks further entry", async () => {
  let saved = 0;
  const page = await mount(
    "care",
    async (path, options) => {
      if (options?.method === "POST") {
        saved++;
        throw Object.assign(new Error("学生已经离店"), { statusCode: 409 });
      }
      return careData([
        { ...candidates[4], pickupStatus: saved ? "left" : "in_care" },
      ]);
    },
    new Map(),
    { classId: "b" },
  );
  page.cls("care-choice-student")[0].props.onClick();
  page
    .cls("care-editor__textarea")[0]
    .props.onInput({ detail: { value: "测试记录" } });
  await page.click("保存并让家长查看");
  assert.match(text(page.render()), /学生已经离店/);
  page.cls("care-choice-student--off")[0].props.onClick();
  assert.equal(page.cls("care-editor").length, 0);
  assert.equal(saved, 1);
});

test("stale care submission refreshes the roster and requires a new selection", async () => {
  let saved = 0;
  const page = await mount(
    "care",
    async (path, options) => {
      if (options?.method === "POST") {
        saved++;
        throw Object.assign(new Error("学生已经离店"), { statusCode: 409 });
      }
      const students = candidates.map((s, i) =>
        i === 4 && saved ? { ...s, pickupStatus: "left" } : s,
      );
      return { date, classes: [{ id: "b", name: "二班", students }] };
    },
    new Map(),
    {},
    { ...policy, detailedCareEnabled: true },
  );
  page.click("已休息");
  await page.click("确认记录 16 人");
  assert.equal(saved, 1);
  assert.match(text(page.render()), /学生已经离店/);
  assert.equal(page.cls("operation-mask").length, 0);
  page.click("已休息");
  assert.match(text(page.render()), /选中 15 人 · 排除 5 人/);
  page.click("取消全选");
  assert.match(text(page.render()), /选中 0 人 · 排除 20 人/);
  const submit = flatten(page.render()).find(
    (n) => n.type === "Button" && text(n) === "确认记录 0 人",
  );
  assert.equal(submit.props.disabled, true);
  submit.props.onClick();
  assert.equal(saved, 1);
});
