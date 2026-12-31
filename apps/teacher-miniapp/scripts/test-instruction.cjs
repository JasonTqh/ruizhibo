const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(path, imports = {}) {
  const file = join(__dirname, "../src", path);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require: (name) => {
      if (!imports[name]) throw Error(name);
      return imports[name];
    },
  });
  return exports;
}
const workflow = load("teaching-workflow.ts");
test("only confirmed, unlinked published lessons enter pending, using China business date", () => {
  const plan = {
    classId: "a",
    lessonDate: "2026-12-16T15:59:00Z",
    status: "published",
    taughtAt: null,
  };
  const taught = { ...plan, taughtAt: "2026-12-16T15:59:55Z" };
  const plans = [
    { ...plan, id: "ready" },
    { ...plan, id: "future", lessonDate: "2026-12-16T16:00:00Z" },
    { ...taught, id: "done" },
    { ...taught, id: "taught" },
    { ...taught, id: "old", status: "archived" },
    { ...taught, id: "recent", status: "archived", updatedAt: "2026-12-17T01:00:00Z" },
    { ...plan, id: "draft", status: "draft" },
  ];
  const result = workflow.lessonQueues(
    plans,
    [{ lessonPlanId: "done" }, { tags: ["lesson-plan:taught"] }, { lessonPlanId: "recent" }],
    "2026-12-16",
  );
  assert.equal(result.waiting.map((x) => x.id).join(), "ready,future");
  assert.equal(result.pending.map((x) => x.id).join(), "taught");
  assert.equal(result.archived.map((x) => x.plan.id).join(), "recent,old");
  assert.equal(result.archived[0].record.lessonPlanId, "recent");
  assert.equal(result.archived[1].record, undefined);
  assert.equal(workflow.chinaDay(plans[1].lessonDate), "2026-12-17");
  assert.equal(
    workflow.visibleTags(["lesson-plan:taught", "阅读"]).join(),
    "阅读",
  );
});

function mount(name, request, extra = {}) {
  let cursor = 0,
    pending = [],
    drafts = {};
  const slots = [];
  const react = {
    createElement(type, props, ...children) {
      if (typeof type === "function") return type(props);
      return {
        type,
        props: props || {},
        children: children
          .flat(Infinity)
          .filter((x) => x !== null && x !== undefined && x !== false),
      };
    },
    useEffect(fn, deps) {
      const i = cursor++,
        old = slots[i];
      if (!old || deps.some((v, j) => v !== old.deps[j])) {
        old?.cleanup?.();
        slots[i] = { deps };
        pending.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
    useMemo(fn) {
      return fn();
    },
    useState(value) {
      const i = cursor++;
      if (!(i in slots))
        slots[i] = typeof value === "function" ? value() : value;
      return [
        slots[i],
        (arg) => {
          slots[i] = typeof arg === "function" ? arg(slots[i]) : arg;
        },
      ];
    },
    useRef(value) {
      return (slots[cursor++] ??= { current: value });
    },
  };
  const widgets = "Button Image Input Picker Switch Text Textarea View".split(
    " ",
  );
  const imports = {
    react: react,
    "@tarojs/components": Object.fromEntries(widgets.map((x) => [x, x])),
    "@tarojs/taro": {
      showModal: async () => ({ confirm: true }),
      showToast: () => {},
      pageScrollTo: async () => {},
      useDidShow: (show) => { if (name === "TeachingPage") react.useEffect(show, []); },
    },
    "./index.scss": {},
    "../lesson/index": () => null,
    "./supervision": () => null,
    "./student-work": {},
    "../../api": { teacherRequest: request },
    "../../config": { resolveApiAssetUrl: (v) => v },
    "../../teaching-workflow": workflow,
  };
  const pagePath = {
    Attendance: "pages/research/attendance.tsx",
    LessonPage: "pages/lesson/index.tsx",
    TeachingPage: "pages/teaching/index.tsx",
  }[name];
  const component = pagePath
    ? load(pagePath, imports).default
    : load("pages/teaching/student-work.tsx", imports)[name];
  return () => {
    cursor = 0;
    const page = component({
      classes: [{ id: "a", name: "向日葵" }],
      drafts,
      setDrafts: (cb) => {
        drafts = cb(drafts);
      },
      refreshKey: 0,
      ...extra,
    });
    for (const f of pending) f();
    pending = [];
    return page;
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const nodes = (n) => (n?.children ? [n, ...n.children.flatMap(nodes)] : []);
const text = (n) => (n?.children ? n.children.map(text).join("") : String(n));
const findAll = (n, type) => nodes(n).filter((x) => x.type === type);
function button(n, label) {
  const found = findAll(n, "Button").find((x) => text(x).includes(label));
  assert.ok(found, "missing button " + label);
  return found.props;
}
const val = (value) => ({ detail: { value } });
test("archived taught lessons restore to published without losing confirmation or duplicating completed work", async () => {
  const plan = {
    id: "p",
    classId: "a",
    theme: "阅读",
    lessonDate: "2026-01-02",
    status: "archived",
    taughtAt: "2026-01-02",
  };
  const render = mount("LessonPage", async (path, opt) => {
    if (path === "/teacher/classes") return [{ id: "a", name: "向日葵" }];
    if (path.startsWith("/teacher/lesson-plans?")) return [{ ...plan }];
    assert.equal(path, "/teacher/lesson-plans/p/status");
    assert.equal(opt.method, "PATCH");
    plan.status = opt.data.status;
  });
  render();
  await settle();
  assert.equal(workflow.lessonQueues([plan], []).pending.length, 0);
  assert(!text(render()).includes("转为草稿"));
  await button(render(), "恢复为已发布").onClick();
  assert.equal(plan.status, "published");
  assert(text(render()).includes("已授课"));
  assert.equal(workflow.lessonQueues([plan], []).pending.length, 1);
  assert.equal(
    workflow.lessonQueues([plan], [{ lessonPlanId: "p" }]).pending.length,
    0,
  );
});
async function openArchive({ taught = true, linked = false, onRestore } = {}) {
  const group = { id: "a", name: "向日葵" };
  const date = "2026-01-02T04:00:00Z";
  let plan = {
    id: "p", class: group, classId: group.id, theme: "阅读", lessonDate: date,
    durationMinutes: 45, objectives: "辨认主角", content: "分组朗读",
    status: "archived", taughtAt: taught ? date : null, updatedAt: date,
  };
  const record = { class: group, course: plan.theme, date, tags: [] };
  const records = [{ ...record, id: "other", content: "同名课程", tags: ["lesson-plan:p"] }];
  if (linked) records.push({ ...record, id: "r", lessonPlanId: "p", content: "原始反思" });
  const writes = [];
  const render = mount("TeachingPage", async (path, opt) => {
    if (opt?.method === "PATCH" || opt?.method === "POST") {
      writes.push({ path, ...opt });
      if (path === "/teacher/lesson-plans/p/status") {
        onRestore?.(records);
        plan = { ...plan, status: opt.data.status, updatedAt: "2026-01-03T00:00:00Z" };
        return plan;
      }
      if (path === "/teacher/teaching-records") {
        const saved = { ...record, ...opt.data, id: "new" };
        records.push(saved);
        return saved;
      }
    }
    if (path === "/teacher/classes") return [group];
    if (path === "/teacher/supervision/context") return { isSupervisor: false };
    if (path === "/teacher/teaching-records") return [...records];
    if (path === "/teacher/lesson-plans?scope=all")
      return [plan, { ...plan, id: "draft", status: "draft", theme: "其他草稿" }];
    throw Error(path);
  });
  render();
  await settle();
  const click = async (label) => {
    const action = button(render(), label);
    assert.ok(!action.disabled, "disabled button " + label);
    await action.onClick();
    await settle();
  };
  await click("已归档教案");
  assert.doesNotMatch(text(render()), /其他草稿/);
  assert.match(text(render()), linked ? /已补记/ : taught ? /已授课.*未补记/ : /未授课/);
  return {
    render, click, writes,
    changePlan: (patch) => { plan = { ...plan, ...patch }; },
  };
}

test("restore skips an outdated archive if the plan was changed elsewhere", async () => {
  const { render, click, writes, changePlan } = await openArchive();
  changePlan({ status: "published", updatedAt: "2026-01-05T00:00:00Z" });
  await click("恢复并补记");
  assert.equal(writes.length, 0);
  assert.doesNotMatch(text(render()), /恢复并补记/);
  await click("教学记录");
  assert.match(text(render()), /授课后补齐记录/);
});

test("archive shows the original lesson and its linked record without creating another entry", async () => {
  const { render, click, writes } = await openArchive({ linked: true });
  await click("查看教案");
  assert.match(text(render()), /分组朗读/);
  await click("查看记录");
  assert.match(text(render()), /原始反思/);
  assert.doesNotMatch(text(render()), /同名课程|恢复并补记/);
  await click("教学记录");
  assert.equal(text(render()).match(/原始反思/g)?.length, 1);
  assert.equal(writes.length, 0);
  await click("已归档教案");
  await click("恢复为已发布");
  assert.deepEqual(writes.map((w) => w.data.status), ["published"]);
  assert.doesNotMatch(text(render()), /补齐课后教学记录|授课后补齐记录/);
});

test("untaught archive retries a failed draft restore without creating a record", async () => {
  let fail = true;
  const { render, click, writes } = await openArchive({
    taught: false,
    onRestore() { if (fail) throw Error("offline"); },
  });
  assert.doesNotMatch(text(render()), /查看记录|恢复并补记/);
  await click("恢复为草稿");
  fail = false;
  await click("恢复为草稿");
  assert.deepEqual(writes.map((w) => w.data.status), ["draft", "draft"]);
  assert.doesNotMatch(text(render()), /恢复为草稿|补齐课后教学记录/);
});

test("restore uses the refreshed version and writes only once on explicit save", async () => {
  const { render, click, writes } = await openArchive();
  await click("教学记录");
  await click("新建教学记录");
  await click("已归档教案");
  await click("恢复并补记");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, "PATCH");
  assert.equal(writes[0].data.status, "published");
  assert.match(text(render()), /补齐课后教学记录/);
  findAll(render(), "Textarea")[0].props.onInput(val("踊跃发言"));
  const save = button(render(), "保存课后记录").onClick;
  await Promise.all([save(), save()]);
  await settle();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].method, "POST");
  assert.equal(writes[1].path, "/teacher/teaching-records");
  assert.equal(writes[1].data.lessonPlanId, "p");
  assert.equal(writes[1].data.planUpdatedAt, "2026-01-03T00:00:00Z");
  assert.match(text(render()), /踊跃发言/);
  assert.doesNotMatch(text(render()), /授课后补齐记录/);
});

test("a record linked during restore suppresses the stale completion form", async () => {
  const { render, click, writes } = await openArchive({
    onRestore(records) {
      records.push({ ...records[0], id: "r", lessonPlanId: "p", content: "其他端已补记" });
    },
  });
  await click("恢复并补记");
  assert.equal(writes.length, 1);
  assert.doesNotMatch(text(render()), /补齐课后教学记录|授课后补齐记录/);
});

test("restoring another lesson cannot overwrite an unsaved record", async () => {
  const { render, click, writes } = await openArchive();
  await click("教学记录");
  await click("新建教学记录");
  findAll(render(), "Textarea")[0].props.onInput(val("未保存的反思"));
  await click("已归档教案");
  await click("恢复并补记");
  assert.equal(writes.length, 0);
  await click("教学记录");
  assert.equal(findAll(render(), "Textarea")[0].props.value, "未保存的反思");
});

test("attendance requires explicit marks and submits disjoint sets without cancelled enrollments", async () => {
  const participants = ["a", "b", "c"].map((teacherId) => ({
    teacherId,
    teacher: { name: teacherId },
    status: teacherId === "c" ? "cancelled" : "registered",
  }));
  let body;
  const render = mount(
    "Attendance",
    async (path, opt) => {
      body = opt.data;
      return {};
    },
    {
      activity: { id: "r", startAt: "2020-01-01", participants },
      onSaved: () => {},
    },
  );
  const first = render();
  assert.equal(button(first, "保存点名").disabled, true);
  button(first, "出席").onClick();
  findAll(render(), "Button")
    .filter((x) => text(x) === "缺席")[1]
    .props.onClick();
  assert.equal(button(render(), "保存点名").disabled, false);
  await button(render(), "保存点名").onClick();
  assert.equal(body.attendedIds.join(), "a");
  assert.equal(body.absentIds.join(), "b");
});
test("resubmission keeps review draft but requires reading the newer version", async () => {
  let revision = 1;
  const sent = [];
  const render = mount("HomeworkPanel", async (path, opt) => {
    if (path === "/teacher/homework")
      return [
        {
          id: "h",
          title: "作业",
          class: { name: "一班" },
          submissions: [
            {
              id: "s",
              student: { name: "小禾" },
              fileUrls: [],
              status: "submitted",
              revision,
              content: "作答" + revision,
            },
          ],
        },
      ];
    sent.push(opt.data);
    if (revision === 1) {
      revision = 2;
      throw Object.assign(new Error("作业已重新提交"), { statusCode: 409 });
    }
    return {};
  });
  render();
  await settle();
  button(render(), "查看与批改").onClick();
  findAll(render(), "Textarea")[0].props.onInput(val("我的评语"));
  await button(render(), "提交批改").onClick();
  render();
  await settle();
  const changed = render();
  assert(text(changed).includes("作答2"));
  assert.equal(findAll(changed, "Textarea")[0].props.value, "我的评语");
  assert.equal(button(changed, "提交批改").disabled, true);
  button(changed, "已核对版本 2").onClick();
  await button(render(), "提交批改").onClick();
  assert.deepEqual(
    sent.map((x) => x.revision),
    [1, 2],
  );
  assert.equal(sent[1].remark, "我的评语");
});
test("growth isolates drafts for namesakes and resets permission when changing student", async () => {
  let saved;
  const render = mount("GrowthPanel", async (path, opt) => {
    if (path.endsWith("/students"))
      return [
        { id: "a1", name: "小雨", status: "active" },
        { id: "a2", name: "小雨", status: "active" },
      ];
    if (opt?.method === "POST") saved = { path, ...opt.data };
    return [];
  });
  findAll(render(), "Picker")[0].props.onChange(val(0));
  render();
  await settle();
  assert.equal(findAll(render(), "Textarea")[0].props.disabled, true);
  findAll(render(), "Picker")[1].props.onChange(val(0));
  assert.equal(findAll(render(), "Switch")[0].props.checked, false);
  findAll(render(), "Input")[0].props.onInput(val("阅读"));
  findAll(render(), "Textarea")[0].props.onInput(val("朗读流利"));
  findAll(render(), "Switch")[0].props.onChange(val(true));
  findAll(render(), "Picker")[1].props.onChange(val(1));
  assert.equal(findAll(render(), "Switch")[0].props.checked, false);
  assert.equal(findAll(render(), "Input")[0].props.value, "");
  assert.equal(findAll(render(), "Textarea")[0].props.value, "");
  findAll(render(), "Input")[0].props.onInput(val("节奏"));
  findAll(render(), "Textarea")[0].props.onInput(val("细心"));
  findAll(render(), "Picker")[1].props.onChange(val(0));
  assert.equal(findAll(render(), "Input")[0].props.value, "阅读");
  assert.equal(findAll(render(), "Textarea")[0].props.value, "朗读流利");
  assert.equal(findAll(render(), "Switch")[0].props.checked, false);
  findAll(render(), "Picker")[1].props.onChange(val(1));
  await button(render(), "保存为校内记录").onClick();
  assert.equal(saved.visibleToParent, false);
  assert.equal(saved.path, "/teacher/students/a2/growth-records");
  assert.equal(saved.title, "节奏");
  assert.equal(saved.content, "细心");
  findAll(render(), "Picker")[1].props.onChange(val(1));
  assert.equal(findAll(render(), "Textarea")[0].props.value, "");
  findAll(render(), "Picker")[1].props.onChange(val(0));
  assert.equal(findAll(render(), "Textarea")[0].props.value, "朗读流利");
});
