const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const fixture = {
  assignmentStatus: "in_progress",
  course: {
    status: "available",
    snapshot: {
      course: { name: "校区文化", category: "校区文化", minimumMinutes: 5 },
      chapters: [
        {
          key: "intro",
          title: "认识校区",
          contentHtml: "<p>课程正文</p>",
          media: [],
        },
      ],
      quiz: null,
    },
    attempt: { chapterProgress: [], accumulatedSeconds: 0 },
  },
};

function mount({
  id = "course-1",
  fail = false,
  detail = fixture,
  heartbeat,
} = {}) {
  const slots = [];
  const calls = [];
  let cursor = 0;
  let onLoad, onShow;
  let interval;
  let failing = fail;
  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter((x) => x != null && x !== false),
    }),
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [
        slots[index],
        (value) => {
          slots[index] =
            typeof value === "function" ? value(slots[index]) : value;
        },
      ];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(callback) {
      if (!interval) callback();
    },
  };
  const taro = {
    useRouter: () => ({ params: {} }), // ID arrives through onLoad after the first render.
    useLoad: (callback) => {
      onLoad = callback;
    },
    useDidShow: (callback) => {
      onShow = callback;
    },
    useDidHide() {},
    useUnload() {},
    usePullDownRefresh() {},
    stopPullDownRefresh() {},
    showToast() {},
    getCurrentInstance() {
      throw Error("Do not read the global page instance during render");
    },
  };
  const request = async (path, options) => {
    calls.push({ path, options });
    if (failing) throw new Error("网络请求超时");
    if (path.endsWith("/study/start")) return { id: "session-1" };
    if (path.endsWith("/study/heartbeat") && heartbeat)
      return heartbeat(options.data);
    return detail;
  };
  const exports = {};
  const code = ts.transpileModule(
    readFileSync(
      join(__dirname, "../src/pages/training-course/index.tsx"),
      "utf8",
    ),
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
    Date,
    Set,
    Error,
    setInterval: (fn) => {
      interval = fn;
    },
    require(path) {
      if (path === "react") return react;
      if (path === "@tarojs/taro") return taro;
      if (path === "@tarojs/components")
        return Object.fromEntries(
          ["Button", "Image", "RichText", "Text", "Video", "View"].map(
            (name) => [name, name],
          ),
        );
      if (path === "../../api") return { teacherRequest: request };
      if (path === "../../config") return { resolveApiAssetUrl: (url) => url };
      if (path.endsWith(".scss")) return {};
      throw Error(path);
    },
  });
  const render = () => {
    cursor = 0;
    return exports.default();
  };
  render();
  onLoad(id ? { id } : {});
  onShow();
  return {
    render,
    calls,
    tick: () => interval(),
    recover: () => {
      failing = false;
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const nodes = (node) =>
  typeof node === "object"
    ? [node, ...(node.children || []).flatMap(nodes)]
    : [];

test("late route ID loads and renders campus culture once, then starts study", async () => {
  const page = mount();
  await settle();
  const rendered = JSON.stringify(page.render());
  assert.ok(rendered.includes("校区文化"));
  assert.ok(rendered.includes("可学习"));
  assert.ok(!rendered.includes("正在加载课程"));
  assert.equal(
    page.calls.filter(
      (call) => call.path === "/teacher/training/courses/course-1",
    ).length,
    1,
  );
  assert.ok(
    page.calls.some((call) => call.path.endsWith("/course-1/study/start")),
  );
  assert.equal(page.calls[0].options.timeout, 15000);
});

test("missing ID exits loading with an actionable error", async () => {
  const page = mount({ id: "" });
  await settle();
  const rendered = JSON.stringify(page.render());
  assert.ok(rendered.includes("缺少课程信息"));
  assert.ok(!rendered.includes("正在加载课程"));
  assert.equal(page.calls.length, 0);
});

test("request failure displays retry and successfully recovers", async () => {
  const page = mount({ fail: true });
  await settle();
  const tree = page.render();
  assert.ok(JSON.stringify(tree).includes("网络请求超时"));
  const retry = nodes(tree).find((node) => node.type === "Button");
  assert.ok(retry);
  page.recover();
  retry.props.onClick();
  await settle();
  const rendered = JSON.stringify(page.render());
  assert.ok(rendered.includes("校区文化"));
  assert.ok(!rendered.includes("网络请求超时"));
});

function videoFixture() {
  const detail = structuredClone(fixture);
  detail.course.status = "in_progress";
  detail.course.attempt.attemptNumber = 1;
  detail.course.snapshot.chapters[0].media = [
    {
      id: "intro-video",
      type: "video",
      durationSeconds: 600,
      fileAssetId: "video-1",
    },
  ];
  detail.course.attempt.chapterProgress = [
    { chapterKey: "intro", videoPositionSeconds: 450, watchedPercent: 75 },
  ];
  return detail;
}
const hasClass = (page, name) =>
  nodes(page.render()).find((node) => node.props?.className === name);
const progressReceipt = (seconds) => ({
  progress: {
    attemptNumber: 1,
    assignmentCourse: { status: "in_progress" },
    accumulatedSeconds: seconds,
    chapterProgress: [
      { chapterKey: "intro", videoPositionSeconds: 540, watchedPercent: 90 },
    ],
  },
});

test("offline playback retains the last receipt and only the confirmed range is advanced", async () => {
  const sent = [];
  let finish;
  const page = mount({
    detail: videoFixture(),
    heartbeat(data) {
      sent.push(data);
      if (sent.length === 1) throw Error("offline");
      if (sent.length === 2)
        return new Promise((resolve) => {
          finish = resolve;
        });
      return progressReceipt(542);
    },
  });
  await settle();
  const video = hasClass(page, "course-video");
  video.props.onTimeUpdate({ detail: { currentTime: 540, duration: 600 } });
  page.tick();
  await settle();
  assert.match(JSON.stringify(page.render()), /进度待同步/);
  assert.equal(
    hasClass(page, "course-video-progress").children.join("").includes("75%"),
    true,
  );
  assert.equal(hasClass(page, "course-complete-button").props.disabled, true);
  nodes(page.render())
    .find((n) => n.type === "Button" && n.children.includes("重新同步"))
    .props.onClick();
  video.props.onTimeUpdate({ detail: { currentTime: 542, duration: 600 } });
  page.tick();
  assert.equal(sent.length, 2);
  finish(progressReceipt(540));
  await settle();
  assert.match(JSON.stringify(page.render()), /学习进度已同步/);
  assert.match(
    hasClass(page, "course-video-progress").children.join(""),
    /有效观看 90%/,
  );
  assert.deepEqual(hasClass(page, "course-time__value").children, ["9分0秒"]);
  page.tick();
  await settle();
  assert.deepEqual(
    sent.map((s) => s.watchedFrom),
    [450, 450, 540],
  );
});

for (const [count, passed, label, disabled] of [
  [1, false, "本轮测验剩余 2 次", false],
  [3, false, "次数已用尽", true],
  [1, true, "测验已通过", true],
]) {
  test(
    "on re-entry displays quiz status and prevents invalid resubmission: " +
      label,
    async () => {
      const detail = structuredClone(fixture);
      detail.course.snapshot.quiz = {
        questions: [],
        maxAttempts: 3,
        passScore: 80,
      };
      detail.course.attempt = {
        ...detail.course.attempt,
        chapterProgress: [{ chapterKey: "intro", completedAt: "2026-12-02" }],
        quizAttemptCount: count,
        quizPassed: passed,
        attemptsRemaining: 3 - count,
      };
      const page = mount({ detail });
      await settle();
      assert.ok(JSON.stringify(page.render()).includes(label));
      const submit = hasClass(page, "course-quiz-submit");
      assert.equal(submit.props.disabled, disabled);
      if (disabled) {
        await submit.props.onClick();
        assert.ok(!page.calls.some((x) => x.path.endsWith("/quiz")));
      }
    },
  );
}
