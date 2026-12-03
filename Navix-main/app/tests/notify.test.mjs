import { test } from "node:test";
import assert from "node:assert/strict";
import { safeLink, timeAgo, whatsappProblem } from "../src/lib/notify-format.ts";

test("timeAgo", () => {
  const now = new Date("2026-10-23T12:00:00Z");
  assert.equal(timeAgo("2026-10-23T11:59:40Z", now), "just now");
  assert.equal(timeAgo("2026-10-23T11:55:00Z", now), "5 min ago");
  assert.equal(timeAgo("2026-10-23T09:00:00Z", now), "3 h ago");
  assert.equal(timeAgo("2026-10-22T11:00:00Z", now), "1 day ago");
  assert.equal(timeAgo("2026-10-20T11:00:00Z", now), "3 days ago");
  assert.match(timeAgo("2026-09-01T11:00:00Z", now), /^1 Sep 2026$/);
  assert.equal(timeAgo("nonsense", now), "nonsense");
});

test("safeLink opens only the app's own screens", () => {
  const id = "0b8c1a52-2b4e-4f7e-9b1a-3f2d5c6e7a8b";
  assert.equal(safeLink(`/requests/${id}`), `/requests/${id}`);
  assert.equal(safeLink(`/jobs/${id}`), `/jobs/${id}`);
  assert.equal(safeLink("/provider/profile"), "/provider/profile");
  assert.equal(safeLink("https://example.com"), null);
  assert.equal(safeLink(`/requests/${id}/../admin`), null);
  assert.equal(safeLink(null), null);
  assert.equal(safeLink(42), null);
});

test("whatsappProblem wants the country code", () => {
  assert.equal(whatsappProblem(""), null);
  assert.equal(whatsappProblem("+91 83560 98441"), null);
  assert.equal(whatsappProblem("0065 9123 4567"), null);
  assert.match(whatsappProblem("8356098441"), /country code/);
  assert.match(whatsappProblem("+91 123"), /country code/);
  assert.match(whatsappProblem("+91 abc 98441"), /country code/);
});
