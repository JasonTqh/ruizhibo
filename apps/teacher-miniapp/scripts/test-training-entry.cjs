const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const settle = () => new Promise((resolve) => setImmediate(resolve));
const nodes = (tree) =>
  typeof tree === "object" && tree
    ? [tree, ...tree.children.flatMap(nodes)]
    : [];
function mount(file, api = {}) {
  const slots = [],
    navigation = [],
    storage = new Map();
  let cursor = 0,
    show,
    load;
  function slot(initial) {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [
      slots[index],
      (value) => {
        slots[index] =
          typeof value === "function" ? value(slots[index]) : value;
      },
    ];
  }
  const react = {
    useState: slot,
    useRef: (v) => slot({ current: v })[0],
    useEffect() {},
    createElement(type, props, ...children) {
      if (typeof type === "function") return type(props);
      return {
        type,
        props: props || {},
        children: children
          .flat(Infinity)
          .filter((v) => v != null && v !== false),
      };
    },
  };
  const taro = {
    useRouter: () => ({ params: { id: "a" } }),
    useDidShow: (fn) => {
      show = fn;
    },
    useLoad: (fn) => {
      load = fn;
    },
    usePullDownRefresh() {},
    stopPullDownRefresh() {},
    navigateTo: ({ url }) => navigation.push(url),
    reLaunch: ({ url }) => navigation.push(url),
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
  };
  const exports = {};
  const code = ts.transpileModule(
    readFileSync(join(__dirname, "../src/pages", file + ".tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    Error,
    require(id) {
      if (id === "react") return react;
      if (id === "@tarojs/taro") return taro;
      if (id === "@tarojs/components")
        return new Proxy({}, { get: (_, key) => key });
      if (id === "../../api") return api;
      if (id === "../../config")
        return { resolveApiAssetUrl: (value) => value };
      if (id.endsWith(".scss")) return {};
      throw Error(id);
    },
  });
  let tree;
  return {
    render(props) {
      cursor = 0;
      tree = exports.default(props);
      return JSON.stringify(tree);
    },
    click(label) {
      const button = nodes(tree).find(
        (x) => x.props.onClick && JSON.stringify(x.children).includes(label),
      );
      assert.ok(button, "找不到按钮 " + label);
      return button.props.onClick();
    },
    navigate: navigation,
    storage,
    start: (args) => load(args),
    show: () => show(),
  };
}
function onboarding(done, status = "available", state = "in_progress") {
  const courses = Array.from({ length: 7 }, (_, i) => ({
    id: "id-" + (i + 1),
    status: i < done ? "completed" : i === done ? status : "locked",
    snapshot: {
      courseName: [
        "校区文化",
        "薪资待遇",
        "晋升机制",
        "带班流程",
        "课堂管理",
        "家校沟通",
        "安全管理",
      ][i],
    },
  }));
  return {
    name: "林老师",
    state: {
      onboarding: {
        stage: done === 7 ? "qualified" : "training",
        qualifiedAssignmentId: done === 7 ? "round1" : null,
      },
      assignments: [
        {
          id: "round1",
          active: done < 7,
          type: "onboarding",
          scope: "central",
          status: state,
          courses,
        },
      ],
    },
    onOpenAcademy: () => {},
  };
}
test("首课与续学直达对应任务，未领课及冻结禁止直接学习", () => {
  const view = mount("home/onboarding");
  assert.match(view.render(onboarding(0)), /进入教师学院/);
  view.click("开始第一课 · 校区文化");
  view.render(onboarding(4, "in_progress"));
  view.click("继续学习 · 课堂管理");
  assert.deepEqual(view.navigate, [
    "/pages/training-course/index?id=id-1",
    "/pages/training-course/index?id=id-5",
  ]);
  assert.doesNotMatch(
    view.render(onboarding(0, "available", "frozen")),
    /开始第一课/,
  );
  assert.doesNotMatch(
    view.render({ state: { assignments: [] } }),
    /开始第一课/,
  );
});
test("实操等待不提前打勾，安全确认通过后才显示七门合格", () => {
  const view = mount("home/onboarding");
  let html = view.render(onboarding(3, "awaiting_practical"));
  assert.match(html, /带班流程 · 实操待负责人确认/);
  assert.doesNotMatch(html, /onboarding-step--done|开始下一课/);
  assert.match(view.render(onboarding(4)), /开始下一课 · 课堂管理/);
  html = view.render(onboarding(6, "awaiting_safety", "awaiting_safety"));
  assert.match(html, /安全管理 · 待安全确认/);
  assert.match(html, /86%/);
  assert.match(
    view.render(onboarding(7, "completed", "completed")),
    /查看培训结果/,
  );
});
test("配置超时保留入职码，重试成功才出现注册表单", async () => {
  let offline = true;
  const login = mount("login/index", {
    hasTeacherBindingToken: () => true,
    teacherRegistrationConfig: async () => {
      if (offline) throw Error("timeout");
      return { enabled: true };
    },
  });
  const token = "1".repeat(32);
  login.render();
  login.start({ scene: token });
  const pending = login.render();
  assert.match(pending, /正在核验/);
  assert.doesNotMatch(pending, /暂未开放|getPhoneNumber/);
  await settle();
  assert.doesNotMatch(login.render(), /暂未开放|getPhoneNumber/);
  assert.equal(login.storage.get("teacherInvitation"), token);
  offline = false;
  await login.click("重新加载");
  assert.match(login.render(), /授权手机号并注册/);
});
test("明确关闭注册时保留已有教师绑定", async () => {
  const login = mount("login/index", {
    hasTeacherBindingToken: () => true,
    teacherRegistrationConfig: async () => ({ enabled: false }),
  });
  login.render();
  login.start({ invite: "b".repeat(32) });
  await settle();
  const html = login.render();
  assert.match(html, /自主注册暂未开放/);
  assert.match(html, /授权手机号并进入/);
});
test("学员看本轮合格结果、待安排和锁定原因，带教页按授权加载", async () => {
  let canReview = false;
  const calls = [];
  const view = mount("training/index", {
    teacherRequest: async (path) => {
      calls.push(path);
      if (path.endsWith("/home"))
        return {
          enabled: true,
          canReviewPractical: canReview,
          onboardingResult: {
            roundNumber: 1,
            awaitingPlacement: true,
            courses: onboarding(7).state.assignments[0].courses,
          },
        };
      if (path.endsWith("/library"))
        return [
          {
            id: "a",
            name: "校区文化",
            formalLocked: true,
            lockedReason: "课程未包含在当前培训计划中",
          },
          {
            id: "b",
            name: "课堂管理",
            formalLocked: true,
            lockedReason: "请先完成上一门必修课程",
          },
        ];
      return [];
    },
  });
  view.render();
  view.show();
  await settle();
  const html = view.render();
  assert.match(html, /已完成 7\/7 门/);
  assert.match(html, /等待管理员安排岗位/);
  assert.doesNotMatch(html, /带教/);
  assert.ok(!calls.some((x) => x.includes("practical")));
  view.click("刷新状态");
  assert.deepEqual(view.navigate, ["/pages/home/index"]);
  view.click("资料库");
  const library = view.render();
  assert.match(library, /未包含在当前培训计划/);
  assert.match(library, /请先完成上一门必修课程/);
  canReview = true;
  view.show();
  await settle();
  assert.match(view.render(), /带教 0/);
  assert.ok(calls.some((x) => x.includes("practical")));
});

test("资料库与提醒断线时保留已核实的培训结果，分区提示重试", async () => {
  const view = mount("training/index", {
    teacherRequest: async (path) => {
      if (path.endsWith("/home"))
        return {
          enabled: true,
          onboardingResult: {
            roundNumber: 1,
            awaitingPlacement: true,
            courses: onboarding(7).state.assignments[0].courses,
          },
        };
      throw Error("网络请求超时");
    },
  });
  view.render();
  view.show();
  await settle();
  assert.match(view.render(), /已完成 7\/7 门/);
  view.click("资料库");
  assert.match(view.render(), /网络请求超时/);
  view.click("提醒");
  assert.match(view.render(), /重新加载/);
  view.click("培训结果");
  assert.match(view.render(), /等待管理员安排岗位/);
});

test("资料库重新核验后，失去查阅权限的课程不保留上次内容", async () => {
  let locked = false;
  const view = mount("training-library/index", {
    teacherRequest: async () => [
      {
        id: "a",
        formalLocked: locked,
        name: "校区文化",
        chapters: [{ id: "1", title: "旧正文", media: [] }],
      },
    ],
  });
  view.render();
  view.show();
  await settle();
  assert.match(view.render(), /旧正文/);
  locked = true;
  view.show();
  await settle();
  const html = view.render();
  assert.match(html, /未包含在当前培训计划/);
  assert.doesNotMatch(html, /旧正文/);
});
