const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const ts = require("typescript");

const source = readFileSync(
  join(__dirname, "../src/workflow-schedule.ts"),
  "utf8",
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
});
const api = {};
new Function("exports", output.outputText)(api);
const { workflowSchedule, workflowClock } = api;

const arrival = Object.freeze({ timeRange: "16:30-17:00", checked: false });
const study = Object.freeze({ timeRange: "17:00-18:20", checked: true });
const dinner = Object.freeze({ timeRange: "18:30-19:00", checked: false });
const steps = Object.freeze([study, dinner, arrival]);
const at = (clock, rows = steps) =>
  workflowSchedule(rows, Date.parse("2026-12-29T" + clock + "+08:00"));

test("相邻环节左闭右开，已完成的当前和下个环节都按时间显示", () => {
  const before = at("16:29:59");
  assert.equal(before.phase, "before");
  assert.equal(before.current, null);
  assert.equal(before.next, arrival);
  assert.deepEqual(before.overdue, []);
  assert.equal(at("16:30").current, arrival);
  const end = at("16:59:59.999");
  assert.equal(end.current, arrival);
  assert.equal(end.next, study);
  assert.deepEqual(end.overdue, []);
  const start = at("17:00");
  assert.equal(start.phase, "during");
  assert.equal(start.current, study);
  assert.equal(start.next, dinner);
  assert.deepEqual(start.overdue, [arrival]);
  assert.deepEqual(start.ordered.map(start.statusOf), [
    "past",
    "current",
    "future",
  ]);
});

test("空档和结束后均无当前环节，只提醒已结束且未勾选的环节", () => {
  const gap = at("18:20");
  assert.equal(gap.phase, "gap");
  assert.equal(gap.current, null);
  assert.equal(gap.next, dinner);
  assert.deepEqual(gap.overdue, [arrival]);
  const after = at("19:00");
  assert.equal(after.phase, "after");
  assert.equal(after.current, null);
  assert.equal(after.next, null);
  assert.deepEqual(after.overdue, [arrival, dinner]);
});

test("全已完成仍能区分当前、空档和结束", () => {
  const all = steps.map((step) => ({ ...step, checked: true }));
  assert.equal(at("17:10", all).current, all[0]);
  assert.equal(at("17:10", all).next, all[1]);
  assert.equal(at("18:25", all).phase, "gap");
  assert.equal(at("20:00", all).phase, "after");
  assert.deepEqual(at("20:00", all).overdue, []);
});

test("同一开始时间保留模板顺序，重叠期间优先显示首个，保留原对象", () => {
  const same = Object.freeze({ timeRange: "16:30-17:30" });
  const invalid = Object.freeze({ timeRange: "" });
  const rows = Object.freeze([invalid, dinner, arrival, study, same]);
  const result = at("16:45", rows);
  const expected = [arrival, same, study, dinner, invalid];
  assert.equal(result.ordered.length, expected.length);
  expected.forEach((step, index) => assert.equal(result.ordered[index], step));
  assert.equal(result.current, arrival);
  assert.equal(result.statusOf(same), "current");
  assert.equal(result.next, study);
  assert.equal(at("17:00", rows).current, same);
  assert.equal(at("17:30", rows).current, study);
});

test("支持一位小时、空格和常见中英文分隔符", () => {
  for (const separator of ["-", "－", "–", "—", "~", "～", "至"]) {
    const step = { timeRange: " 9：05 " + separator + " 10:00 " };
    assert.equal(at("09:05", [step]).current, step);
    assert.equal(at("09:05", [step]).startOf(step), "09:05");
  }
});

test("无效和缺失时段放在末尾，不占当前、下个或逾期位置", () => {
  const invalid = [
    {},
    ...[
      null,
      "",
      "全天",
      "16:60-18:00",
      "17:00-17:00",
      "19:00-16:00",
      "23:00-00:10",
      "16:00-24:01",
      "16:00-25:00",
      "x16:00-18:00",
      "16:00-18:00?",
    ].map((timeRange) => ({ timeRange })),
  ];
  for (const rows of [[], invalid]) {
    const result = at("17:00", rows);
    assert.equal(result.phase, "unscheduled");
    assert.equal(result.current, null);
    assert.equal(result.next, null);
    assert.deepEqual(result.overdue, []);
    assert.deepEqual(result.ordered, rows);
    rows.forEach((step) => assert.equal(result.statusOf(step), "unscheduled"));
    rows.forEach((step) => assert.equal(result.startOf(step), ""));
  }
  const mixed = at("17:00", [...invalid, dinner, arrival]);
  assert.deepEqual(mixed.ordered, [arrival, dinner, ...invalid]);
  assert.equal(mixed.phase, "gap");
  assert.equal(mixed.next, dinner);
  assert.deepEqual(mixed.overdue, [arrival]);
});

test("设备时区不影响北京时间、业务日期和 24:00 的日界线", () => {
  const original = process.env.TZ;
  const late = { timeRange: "23:00-24:00" };
  const early = { timeRange: "00:00-01:00" };
  const midnight = Date.parse("2026-12-31T16:00:00Z");
  try {
    for (const zone of [
      "America/Los_Angeles",
      "Asia/Shanghai",
      "Pacific/Auckland",
    ]) {
      process.env.TZ = zone;
      assert.deepEqual(workflowClock(midnight), {
        dateKey: "2027-01-01",
        clock: "00:00",
      });
      const last = workflowSchedule([early, late], midnight - 1);
      assert.equal(last.dateKey, "2026-12-31");
      assert.equal(last.clock, "23:59");
      assert.equal(last.current, late);
      const first = workflowSchedule([early, late], midnight);
      assert.equal(first.dateKey, "2027-01-01");
      assert.equal(first.clock, "00:00");
      assert.equal(first.current, early);
      assert.deepEqual(first.overdue, []);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
