const test = require("node:test");
const assert = require("node:assert/strict");
const { getDueDoseOccurrences } = require("./reminders");

test("uses Cairo time and each schedule's configured lead", () => {
  const due = getDueDoseOccurrences(
    { times: ["08:00"], lead: 10 },
    new Date("2026-01-15T05:50:00Z"),
    30,
    "schedule-1"
  );

  assert.deepEqual(due, [{ doseDate: "2026-01-15", doseTime: "08:00" }]);
});

test("uses the admin default when a schedule has no reminder lead", () => {
  const due = getDueDoseOccurrences(
    { times: ["08:00"] },
    new Date("2026-01-15T05:50:00Z"),
    10,
    "schedule-default"
  );

  assert.deepEqual(due, [{ doseDate: "2026-01-15", doseTime: "08:00" }]);
});

test("moves a reminder before midnight to the next dose date", () => {
  const due = getDueDoseOccurrences(
    { times: ["00:05"], lead: 10 },
    new Date("2026-01-14T21:55:00Z"),
    10,
    "schedule-2"
  );

  assert.deepEqual(due, [{ doseDate: "2026-01-15", doseTime: "00:05" }]);
});

test("respects schedule start and end dates", () => {
  const now = new Date("2026-01-15T05:50:00Z");
  const beforeStart = getDueDoseOccurrences(
    { times: ["08:00"], lead: 10, startDate: "2026-01-16" },
    now,
    10,
    "schedule-3"
  );
  const afterEnd = getDueDoseOccurrences(
    { times: ["08:00"], lead: 10, endDate: "2026-01-14" },
    now,
    10,
    "schedule-4"
  );

  assert.deepEqual(beforeStart, []);
  assert.deepEqual(afterEnd, []);
});
