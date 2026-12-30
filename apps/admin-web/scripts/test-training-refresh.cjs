const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const React = require("react");
const ts = require("typescript");

const panel = new vm.Script(ts.transpileModule(
  readFileSync(join(__dirname, "../src/pages/TrainingPanel.tsx"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } },
).outputText);

function mount({ practicalConfirm = true } = {}) {
  // 只触发页头的刷新入口，避免首次挂载的自动加载掩盖刷新失效。
  const refreshRef = React.createRef();
  const slots = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = value; }];
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect() {},
    useMemo: make => make(),
    useImperativeHandle(ref, make) { ref.current = make(); },
  };
  // 只检查 TrainingPanel 传给子组件的数据，无需挂载表格和弹窗。
  const jsx = (type, props) => React.createElement(type ?? "stub", props);
  const deps = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    antd: { Form: Object.assign(() => null, { useForm: () => [{}] }), Typography: {}, Alert: "alert" },
    "./academy-sections": { academySections: [{ key: "safety" }] },
  };
  const exports = {};
  panel.runInNewContext({ exports, require: id => deps[id] ?? {}, AbortController, URLSearchParams });
  const calls = [];
  const rows = { practical: [], safety: [] };
  async function request(path) {
    calls.push(path);
    if (path === "/admin/training/capabilities") return { trainingManage: true, practicalConfirm, safetyConfirm: true };
    if (path === "/admin/training/practical/pending") return rows.practical;
    if (path === "/admin/training/safety/pending") return rows.safety;
    if (path.endsWith("/assignment-subjects")) return { teachers: [], mentors: [], campuses: [] };
    if (path.includes("?")) return { items: [], total: 0 };
    return [];
  }
  function render() {
    cursor = 0;
    const tree = exports.TrainingPanel({ refreshRef, section: "safety", request, teachers: [], campuses: [] });
    const nodes = React.Children.toArray(tree.props.children);
    return {
      queue: nodes.find(n => n.props?.showSafety)?.props,
      error: nodes.find(n => n.type === "alert" && n.props.type === "error")?.props.message,
    };
  }
  render();
  return { rows, calls, render, refresh: () => refreshRef.current() };
}

test("页头刷新重新读取两类待办，已处理的记录随之移除", async () => {
  const { rows, refresh, render } = mount();
  rows.practical = [{ id: 1 }];
  rows.safety = [{ id: 2 }];
  await refresh();
  assert.deepEqual(render().queue.practical, [{ id: 1 }]);
  assert.deepEqual(render().queue.safety, [{ id: 2 }]);
  rows.practical = [];
  rows.safety = [];
  await refresh();
  assert.deepEqual(render().queue.practical, []);
  assert.deepEqual(render().queue.safety, []);
});

test("有培训管理权但无实操确认权时只请求安全待办", async () => {
  const { calls, refresh } = mount({ practicalConfirm: false });
  await refresh();
  assert.deepEqual(calls.filter(path => path.endsWith("/pending")), ["/admin/training/safety/pending"]);
});

for (const [failed, label, other] of [["practical", "实操", "safety"], ["safety", "安全", "practical"]]) {
  test(`${label}待办失败时显示错误，另一队列仍更新`, async () => {
    const { rows, refresh, render } = mount();
    rows[failed] = Promise.reject(new Error("offline"));
    rows[other] = [{ id: 3 }];
    await refresh();
    const { queue, error } = render();
    assert.match(error, new RegExp(label));
    assert.equal(queue[failed], null);
    assert.deepEqual(queue[other], [{ id: 3 }]);
  });
}

test("旧请求晚于新请求返回时不能覆盖最新待办", async () => {
  const { rows, refresh, render } = mount();
  let finish;
  rows.practical = new Promise(resolve => { finish = resolve; });
  const first = refresh();
  await new Promise(resolve => setImmediate(resolve));
  rows.practical = [{ id: 4 }];
  await refresh();
  finish([{ id: 1 }]);
  await first;
  assert.deepEqual(render().queue.practical, [{ id: 4 }]);
});
