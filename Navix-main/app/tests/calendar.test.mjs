import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, describeValue, fromValue, monthGrid, toValue } from "../src/lib/calendar.ts";

test("values round-trip", () => {
  const p = fromValue("2026-11-03 06:05");
  assert.deepEqual(p, { y: 2026, mo: 11, d: 3, h: 6, mi: 5 });
  assert.equal(toValue(p), "2026-11-03 06:05");
  assert.equal(fromValue("3 Nov 2026"), null);
});

test("November 2026 starts on a Sunday, so six blank cells lead", () => {
  const weeks = monthGrid(2026, 11);
  assert.deepEqual(weeks[0], [null, null, null, null, null, null, 1]);
  assert.equal(weeks.flat().filter(Boolean).length, 30);
  assert.ok(weeks.every(w => w.length === 7));
});

test("February in a leap year has 29 days", () => {
  assert.equal(monthGrid(2028, 2).flat().filter(Boolean).length, 29);
});

test("months roll over the year", () => {
  assert.deepEqual(addMonths(2026, 12, 1), { y: 2027, mo: 1 });
  assert.deepEqual(addMonths(2026, 1, -1), { y: 2025, mo: 12 });
});

test("a value reads with its weekday", () => {
  assert.equal(describeValue("2026-11-03 06:00"), "Tue 3 Nov 2026, 06:00");
});
