const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { Script } = require("node:vm");
const ts = require("typescript");

const settle = () => new Promise((resolve) => setImmediate(resolve));
const text = (node) =>
  node?.children ? node.children.map(text).join("") : String(node ?? "");
const nodes = (node) =>
  node?.children ? [node, ...node.children.flatMap(nodes)] : [];
function find(tree, name) {
  return nodes(tree).filter((n) =>
    n.props.className?.split(" ").includes(name),
  );
}
function button(card, label) {
  const node = nodes(card).find(
    (n) => n.type === "button" && text(n) === label,
  );
  assert.ok(node, "找不到 " + label);
  assert.ok(!node.props.disabled, "按钮不可用 " + label);
  return node.props.onClick;
}

// 使用真实页面及共享模块，在两个标签页间保留状态，模拟 Taro 生命周期。
const compiled = new Map();
function load(file, modules) {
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
    compiled.set(file, new Script(outputText, { filename: file }));
  }
  const exports = {};
  compiled.get(file).runInNewContext({
    exports,
    Error,
    require(name) {
      assert.ok(name in modules, name);
      return modules[name];
    },
  });
  return exports;
}

const students = [
  { id: "a", name: "小禾" },
  { id: "b", name: "小满" },
];
const now = "2026-12-26T09:00:00Z";
function receipt(id, requiresConfirmation, student = students[0]) {
  return {
    id,
    student,
    viewedAt: null,
    confirmedAt: null,
    notice: {
      id: "shared",
      title: "班级通知",
      requiresConfirmation,
      createdAt: now,
    },
  };
}

function mount(receipts, unreadCount = 0) {
  const state = { receipts, unreadCount, posts: [], badges: [], tabs: [] };
  const storage = new Map();
  const taro = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    setTabBarBadge: ({ index, text }) => state.badges.push([index, text]),
    removeTabBarBadge: ({ index }) => state.badges.push([index, null]),
    switchTab: ({ url }) => state.tabs.push(url),
    showToast() {},
  };
  async function parentRequest(path, options = {}) {
    if (path === "/parent/children") return students;
    if (path === "/parent/conversations")
      return [{ unreadCount: state.unreadCount }];
    if (path === "/parent/notices") {
      const snapshot = structuredClone(state.receipts);
      await state.readGate;
      return snapshot;
    }
    if (path.startsWith("/parent/notice-receipts/")) {
      assert.equal(options.method, "POST");
      const [, , , id, action] = path.split("/");
      state.posts.push(id + "/" + action);
      await state.writeGate;
      const row = state.receipts.find((r) => r.id === id);
      if (action === "view") row.viewedAt = now;
      if (action === "confirm") row.confirmedAt = now;
      return { viewedAt: row.viewedAt, confirmedAt: row.confirmedAt };
    }
    return [];
  }
  const api = { parentRequest };
  const communication = load("communication.ts", {
    "@tarojs/taro": taro,
    "./api": api,
  });
  function page(name) {
    let cursor, show, hide;
    const slots = [];
    function slot(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    }
    const react = {
      createElement: (type, props, ...children) => ({
        type,
        props: props || {},
        children: children.flat(Infinity),
      }),
      useState: slot,
      useRef: (initial) => slot({ current: initial })[0],
      useMemo: (fn) => fn(),
    };
    const component = load("pages/" + name + "/index.tsx", {
      react,
      "@tarojs/taro": {
        ...taro,
        useDidShow: (fn) => (show = fn),
        useDidHide: (fn) => (hide = fn),
      },
      "@tarojs/components": {
        View: "view",
        Text: "text",
        Button: "button",
        Image: "image",
      },
      "../../communication": communication,
      "../../api": api,
      "../../config": {},
      "./index.scss": {},
    }).default;
    function render() {
      cursor = 0;
      return component();
    }
    return {
      show: async () => {
        render();
        show();
        await settle();
      },
      hide: () => hide(),
      text: () => text(render()),
      find: (selector) => find(render(), selector),
      card: (i = 0) => find(render(), "parent-notice-card")[i],
    };
  }
  return Object.assign(state, {
    home: page("home"),
    messages: page("messages"),
  });
}

test("普通通知只记录一次查看，复看、切回首页均无待确认，未读消息保留", async () => {
  const { home, messages, badges, posts } = mount([receipt("n", false)], 2);
  await home.show();
  assert.match(home.text(), /未读通知小禾 · 班级通知1 条/);
  assert.doesNotMatch(home.text(), /待确认/);
  assert.deepEqual(badges.at(-1), [2, "3"]);
  home.hide();
  await messages.show();
  assert.match(text(messages.card()), /普通通知未读/);
  const view = button(messages.card(), "查看详情");
  await Promise.all([view(), view()]);
  assert.match(text(messages.card()), /已查看/);
  assert.doesNotMatch(text(messages.card()), /确认/);
  assert.deepEqual(badges.at(-1), [2, "2"]);
  button(messages.card(), "收起")();
  button(messages.card(), "查看详情")();
  assert.deepEqual(posts, ["n/view"]);
  messages.hide();
  await home.show();
  assert.match(home.text(), /没有未读或待确认的通知/);
  assert.deepEqual(badges.at(-1), [2, "2"]);
});

test("重要通知先阅读再确认，失败保留待确认，重试连点只写一次", async () => {
  const state = mount([receipt("important", true)]);
  const { messages, badges, posts } = state;
  await messages.show();
  const summary = () => messages.find("communication-summary__item").map(text);
  assert.deepEqual(summary(), ["1未读通知", "0待确认通知", "0未读消息"]);
  assert.match(text(messages.card()), /重要通知未读/);
  assert.doesNotMatch(text(messages.card()), /确认已知晓/);
  await button(messages.card(), "查看详情")();
  assert.deepEqual(summary(), ["0未读通知", "1待确认通知", "0未读消息"]);
  assert.deepEqual(badges.at(-1), [2, "1"]);
  state.writeGate = Promise.reject(new Error("网络异常"));
  await button(messages.card(), "确认已知晓")();
  assert.match(messages.text(), /网络异常/);
  assert.match(text(messages.card()), /待确认/);
  state.writeGate = null;
  const confirm = button(messages.card(), "确认已知晓");
  await Promise.all([confirm(), confirm()]);
  assert.deepEqual(posts, [
    "important/view",
    "important/confirm",
    "important/confirm",
  ]);
  assert.match(text(messages.card()), /已确认/);
  assert.doesNotMatch(text(messages.card()), /确认已知晓/);
  assert.deepEqual(badges.at(-1), [2, null]);
});

test("旧任务保留截止时间，缺省字段的旧通知同样可以确认知晓", async () => {
  const task = receipt("task");
  Object.assign(task.notice, { kind: "task", dueAt: now });
  const { messages, posts } = mount([
    task,
    { ...receipt("old"), viewedAt: now },
  ]);
  await messages.show();
  await button(messages.card(), "查看详情")();
  assert.match(text(messages.card()), /历史任务.*截止：/);
  assert.doesNotMatch(messages.text(), /确认任务|通知任务/);
  await button(messages.card(), "确认已知晓")();
  button(messages.card(1), "查看详情")();
  await button(messages.card(1), "确认已知晓")();
  assert.deepEqual(posts, ["task/view", "task/confirm", "old/confirm"]);
});

test("多孩同一通知按学生回执分别处理，首页入口切到对应栏，未读超过 99 有上限", async () => {
  const first = { ...receipt("one", true), viewedAt: now };
  const second = receipt("two", true, students[1]);
  const { home, messages, badges, posts, tabs } = mount([first, second], 99);
  await home.show();
  assert.deepEqual(badges.at(-1), [2, "99+"]);
  assert.match(
    home.text(),
    /通知待确认小禾 · 班级通知.*未读通知小满 · 班级通知/,
  );
  await home.find("child-switcher__item")[1].props.onClick();
  assert.match(home.text(), /1未读 · 1待确认/);
  home.find("parent-quick-item")[3].props.onClick();
  home.hide();
  await messages.show();
  assert.match(text(messages.find("communication-tab--active")[0]), /家校会话/);
  messages.hide();
  await home.show();
  home
    .find("reminder-row")
    .find((n) => text(n).startsWith("未读通知"))
    .props.onClick();
  home.hide();
  await messages.show();
  assert.deepEqual(tabs, ["/pages/messages/index", "/pages/messages/index"]);
  assert.equal(
    text(messages.find("communication-tab--active")[0]),
    "家长通知2",
  );
  await button(messages.card(1), "查看详情")();
  await button(messages.card(1), "确认已知晓")();
  assert.match(text(messages.card()), /待确认/);
  assert.equal(
    text(messages.find("communication-tab--active")[0]),
    "家长通知1",
  );
  assert.deepEqual(posts, ["two/view", "two/confirm"]);
});

test("写回执时切换页面，首页读到已提交结果，旧请求不能重置角标", async () => {
  const state = mount([receipt("n", false)]);
  const { home, messages, badges } = state;
  let finishRead, finishWrite;
  state.readGate = new Promise((resolve) => (finishRead = resolve));
  await home.show();
  home.hide();
  state.readGate = null;
  await messages.show();
  state.writeGate = new Promise((resolve) => (finishWrite = resolve));
  const viewing = button(messages.card(), "查看详情")();
  messages.hide();
  await home.show();
  finishWrite();
  await viewing;
  await settle();
  finishRead();
  await settle();
  assert.match(home.text(), /没有未读或待确认的通知/);
  assert.deepEqual(badges, [
    [2, "1"],
    [2, null],
  ]);
});

test("首次拉取通知失败不会误报空列表或清除首页角标，重试后正常显示", async () => {
  const state = mount([receipt("n", false)]);
  const { home, messages, badges } = state;
  await home.show();
  home.hide();
  state.readGate = Promise.reject(new Error("请求失败"));
  await messages.show();
  assert.match(messages.text(), /家长通知加载失败/);
  assert.doesNotMatch(messages.text(), /暂无家长通知/);
  assert.equal(
    text(messages.find("communication-summary__item")[0]),
    "—未读通知",
  );
  assert.deepEqual(badges, [[2, "1"]]);
  state.readGate = null;
  await button(messages.find("communication-feedback--error")[0], "重试")();
  assert.match(text(messages.card()), /普通通知未读/);
  assert.deepEqual(badges.at(-1), [2, "1"]);
});
