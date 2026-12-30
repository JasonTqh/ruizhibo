const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");
const classes = [
  { id: "a", name: "一年级", campus: { name: "甲校区" } },
  { id: "b", name: "一年级", campus: { name: "乙校区" } },
];
const students = {
  a: [
    { id: "a1", name: "示例甲", gender: "male", status: "active" },
    { id: "a2", name: "示例甲", gender: "female", status: "inactive" },
  ],
  b: [{ id: "b1", name: "示例乙", status: "active" }],
};
const code = ts.transpileModule(
  readFileSync(join(__dirname, "../src/pages/roster/index.tsx"), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2020,
    },
  },
).outputText;
function mount(options = {}) {
  const slots = [],
    navigation = [],
    calls = [];
  let cursor = 0,
    onLoad,
    onShow;
  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children
        .flat(Infinity)
        .filter((x) => x !== null && x !== undefined && x !== false),
    }),
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
  };
  const taro = {
    navigateTo: ({ url }) => navigation.push(url),
    useRouter: () => ({ params: options.params || {} }),
    useLoad: (callback) => {
      onLoad = callback;
    },
    useDidShow: (callback) => {
      onShow = callback;
    },
  };
  const request = async (path) => {
    calls.push(path);
    if (path.endsWith("/daily-report")) return options.day(path);
    if (path === "/teacher/classes") return options.list || classes;
    const id = /\/classes\/(.*?)\/students/.exec(path)?.[1];
    if (options.request) return options.request(id);
    return students[id] || [];
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) => {
      if (name === "react") return react;
      if (name === "@tarojs/taro") return taro;
      if (name === "@tarojs/components")
        return Object.fromEntries(
          ["Button", "Input", "Picker", "Text", "View"].map((name) => [
            name,
            name,
          ]),
        );
      if (name === "../../api") return { teacherRequest: request };
      if (name.endsWith(".scss")) return {};
      throw Error(name);
    },
  });
  const render = () => {
    cursor = 0;
    return exports.default();
  };
  render();
  onLoad(options.route || options.params || {});
  onShow();
  return { render, calls, navigation, show: () => onShow() };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const nodes = (n) =>
  n && typeof n === "object" ? [n, ...(n.children || []).flatMap(nodes)] : [];
const text = (n) =>
  n && typeof n === "object"
    ? (n.children || []).map(text).join("")
    : String(n ?? "");
const cls = (page, name) =>
  nodes(page.render()).filter((n) =>
    n.props.className?.split(" ").includes(name),
  );
const picker = (page) => nodes(page.render()).find((n) => n.type === "Picker");
const switchTo = (page, index) =>
  picker(page).props.onChange({ detail: { value: String(index) } });

test("default selects one class, counts active students and requests no other students", async () => {
  const page = mount();
  await settle();
  assert.equal(cls(page, "roster-name").length, 2);
  assert.equal(
    text(cls(page, "roster-context-count")[0]),
    "在读 1 人 · 共 2 名学生",
  );
  assert(!page.calls.includes("/teacher/classes/b/students"));
  assert(!text(page.render()).includes("全部班级"));
  assert.equal(
    picker(page).props.range.join("|"),
    "甲校区 · 一年级|乙校区 · 一年级",
  );
});
test("late route class selects the requested authorized class; invalid route falls back", async () => {
  const page = mount({ route: { classId: "b" } });
  await settle();
  assert.equal(text(cls(page, "roster-name")[0]), "示例乙");
  assert(!page.calls.includes("/teacher/classes/a/students"));
  const invalid = mount({ route: { classId: "unauthorized" } });
  await settle();
  assert.equal(text(cls(invalid, "roster-campus")[0]), "甲校区");
  assert(!invalid.calls.some((path) => path.includes("unauthorized")));
});
test("one assigned class has no switcher; no assigned class makes no student request", async () => {
  const page = mount({ list: classes.slice(0, 1) });
  await settle();
  assert.equal(picker(page), undefined);
  const empty = mount({ list: [] });
  await settle();
  assert.equal(empty.calls.length, 1);
  assert(text(empty.render()).includes("暂无负责班级"));
  assert.equal(cls(empty, "roster-alerts").length, 0);
});
test("class reminders and active student records use the selected IDs only", async () => {
  const page = mount();
  await settle();
  const alerts = cls(page, "roster-alerts")[0];
  alerts.props.onClick();
  cls(page, "roster-detail-button")[1].props.onClick();
  assert.equal(cls(page, "roster-record").length, 0);
  cls(page, "roster-detail-button")[0].props.onClick();
  const record = cls(page, "roster-record")[0];
  record.props.onClick();
  switchTo(page, 1);
  assert.equal(cls(page, "roster-alerts").length, 0);
  alerts.props.onClick();
  record.props.onClick();
  await settle();
  cls(page, "roster-alerts")[0].props.onClick();
  cls(page, "roster-detail-button")[0].props.onClick();
  cls(page, "roster-record")[0].props.onClick();
  assert.deepEqual(page.navigation, [
    "/pages/daily-report/index?classId=a&filter=all",
    "/pages/daily-report/index?classId=a&studentId=a1",
    "/pages/daily-report/index?classId=b&filter=all",
    "/pages/daily-report/index?classId=b&studentId=b1",
  ]);
});
test("returning from records keeps the selected student and updates their timeline until transfer", async () => {
  const list = [{ id: "b&c", name: "二班" }];
  let assigned = true;
  let refreshes = 0;
  const page = mount({
    list,
    request: () => (assigned ? [{ ...students.b[0], id: "b/1" }] : []),
    day: () => ({
      student: { id: "b/1" },
      class: list[0],
      date: "2026-12-28",
      isAbsent: ++refreshes > 1,
    }),
  });
  await settle();
  cls(page, "roster-search")[0].props.onInput({ detail: { value: "示例乙" } });
  cls(page, "roster-detail-button")[0].props.onClick();
  await cls(page, "roster-day")[0].props.onClick();
  cls(page, "roster-record")[0].props.onClick();
  assert.deepEqual(page.navigation, [
    "/pages/daily-report/index?classId=b%26c&studentId=b%2F1",
  ]);
  page.show();
  await settle();
  assert.equal(cls(page, "roster-search")[0].props.value, "示例乙");
  assert.match(text(cls(page, "roster-timeline")[0]), /今日请假/);
  assigned = false;
  page.show();
  await settle();
  assert.equal(cls(page, "roster-details").length, 0);
  assert.equal(refreshes, 2);
});
test("only dedicated button opens details and same-name students get identifying fields", async () => {
  const page = mount();
  await settle();
  assert.equal(cls(page, "roster-details").length, 0);
  assert(cls(page, "roster-row").every((n) => !n.props.onClick));
  assert(cls(page, "roster-name").every((n) => !n.props.onClick));
  assert.equal(cls(page, "roster-duplicate").length, 2);
  cls(page, "roster-detail-button")[0].props.onClick();
  assert.equal(cls(page, "roster-details").length, 1);
  assert(text(cls(page, "roster-details")[0]).includes("甲校区"));
  cls(page, "roster-detail-button")[0].props.onClick();
  assert.equal(cls(page, "roster-details").length, 0);
});
test("switching class clears prior student details and search", async () => {
  const page = mount();
  await settle();
  cls(page, "roster-detail-button")[0].props.onClick();
  nodes(page.render())
    .find((n) => n.type === "Input")
    .props.onInput({ detail: { value: "示例甲" } });
  switchTo(page, 1);
  assert.equal(cls(page, "roster-name").length, 0);
  await settle();
  assert.equal(text(cls(page, "roster-name")[0]), "示例乙");
  assert.equal(cls(page, "roster-details").length, 0);
  assert.equal(
    nodes(page.render()).find((n) => n.type === "Input").props.value,
    "",
  );
});
for (const failLate of [false, true])
  test(`late ${failLate ? "failure" : "response"} cannot mix one class students into another`, async () => {
    let resolveB, rejectB;
    const late = new Promise((resolve, reject) => {
      resolveB = resolve;
      rejectB = reject;
    });
    const page = mount({ request: (id) => (id === "b" ? late : students.a) });
    await settle();
    switchTo(page, 1);
    switchTo(page, 0);
    await settle();
    if (failLate) rejectB(Error("旧班级请求失败"));
    else resolveB(students.b);
    await settle();
    assert.equal(text(cls(page, "roster-campus")[0]), "甲校区");
    assert.equal(cls(page, "roster-name").length, 2);
    assert(!text(page.render()).includes("示例乙"));
    assert.equal(cls(page, "roster-error").length, 0);
  });
test("failed class load leaves no previous class student data and retry recovers", async () => {
  let failing = true;
  const page = mount({
    request: (id) => {
      if (id === "b" && failing) throw Error("网络异常");
      return students[id];
    },
  });
  await settle();
  switchTo(page, 1);
  await settle();
  assert.equal(cls(page, "roster-name").length, 0);
  assert.equal(cls(page, "roster-error").length, 1);
  assert.equal(cls(page, "roster-alerts").length, 0);
  failing = false;
  cls(page, "roster-retry")[0].props.onClick();
  await settle();
  assert.equal(text(cls(page, "roster-campus")[0]), "乙校区");
  assert.equal(text(cls(page, "roster-name")[0]), "示例乙");
});
test("today uses ID, preserves search, and ignores late replies after class switch", async () => {
  let late;
  const page = mount({
    day: async (path) => {
      assert.equal(path, "/teacher/students/a1/daily-report");
      if (late) return late;
      return {
        student: { id: "a1" },
        class: { id: "a" },
        date: "2026-12-21",
        pickup: {
          events: [{ type: "left_center", happenedAt: "2026-12-21T11:00:00Z" }],
        },
        workflow: {
          steps: [
            {
              status: "completed",
              name: "整理",
              completedAt: "2026-12-21T09:00:00Z",
            },
          ],
        },
      };
    },
  });
  await settle();
  cls(page, "roster-search")[0].props.onInput({ detail: { value: "示例甲" } });
  cls(page, "roster-detail-button")[0].props.onClick();
  await cls(page, "roster-day")[0].props.onClick();
  const content = text(cls(page, "roster-timeline")[0]);
  assert.match(content, /17:00整理.*19:00离店/);
  cls(page, "roster-day")[0].props.onClick();
  assert.equal(cls(page, "roster-search")[0].props.value, "示例甲");
  let resolve;
  late = new Promise((done) => {
    resolve = done;
  });
  const pending = cls(page, "roster-day")[0].props.onClick();
  switchTo(page, 1);
  resolve({ student: { id: "a1" }, class: { id: "a" } });
  await pending;
  await settle();
  assert.equal(cls(page, "roster-timeline").length, 0);
});
