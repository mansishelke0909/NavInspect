import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adminNext, cleanSearch, clientNext, clockText, deadlineState, jobStageOf, jobTone, requestTone, statusLabel, TONE_LABEL, TONE_ORDER, mapPoint, matchesQuery, providerNext, quoteMargin, recentVessels, sortRows, STAGES, stageOf, utcOffsetLabel,
} from "../src/lib/stages.ts";
import { setFeeItem } from "../src/lib/jobs-format.ts";

test("every request status sits on the nine-step track, with disembarkation after attending", () => {
  assert.equal(STAGES.length, 9);
  assert.equal(STAGES[6], "Disembarked");
  assert.deepEqual(stageOf("submitted"), { current: 0, stopped: false });
  assert.deepEqual(stageOf("offered"), { current: 1, stopped: false });
  assert.deepEqual(stageOf("quote_declined"), { current: 2, stopped: false });
  assert.deepEqual(stageOf("quote_accepted"), { current: 3, stopped: false });
  assert.deepEqual(stageOf("attending"), { current: 5, stopped: false });
  assert.deepEqual(stageOf("attending", true), { current: 6, stopped: false });
  assert.deepEqual(stageOf("approved", true), { current: 4, stopped: false });
  assert.deepEqual(stageOf("report_under_review", true), { current: 7, stopped: false });
  assert.deepEqual(stageOf("report_released"), { current: 8, stopped: false });
  assert.deepEqual(stageOf("completed"), { current: 9, stopped: false });
  assert.deepEqual(stageOf("cancelled"), { current: -1, stopped: true });
});

test("the provider's track follows their reply, then the job, with disembarkation", () => {
  assert.equal(jobStageOf("awaiting", "offered").current, 0);
  assert.equal(jobStageOf("nominated", "nominated").current, 1);
  assert.equal(jobStageOf("confirmed", "approved").current, 3);
  assert.equal(jobStageOf("confirmed", "attending").current, 4);
  assert.equal(jobStageOf("confirmed", "attending", true).current, 5);
  assert.equal(jobStageOf("confirmed", "report_under_review", true).current, 5);
  assert.equal(jobStageOf("confirmed", "completed").current, 7);
  assert.equal(jobStageOf("not_selected", "approved").stopped, true);
});

test("each assignment status has its own tracker colour; passed deadlines turn red", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  const before = "2026-11-05T11:00:00Z", after = "2026-11-05T18:00:00Z";
  assert.equal(requestTone({ status: "submitted" }, now), "navium");
  assert.equal(requestTone({ status: "quoted" }, now), "client");
  assert.equal(requestTone({ status: "nominated", approve_by: after }, now), "client");
  assert.equal(requestTone({ status: "nominated", approve_by: before }, now), "alert");
  assert.equal(requestTone({ status: "quote_declined" }, now), "alert");
  assert.equal(requestTone({ status: "approved" }, now), "confirmed");
  assert.equal(requestTone({ status: "attending" }, now), "onboard");
  assert.equal(requestTone({ status: "attending", disembarked_at: before, report_due_at: after }, now), "report");
  assert.equal(requestTone({ status: "attending", disembarked_at: before, report_due_at: before }, now), "alert");
  assert.equal(requestTone({ status: "report_under_review", review_by: after }, now), "navium");
  assert.equal(requestTone({ status: "report_under_review", review_by: before }, now), "alert");
  assert.equal(requestTone({ status: "report_released" }, now), "done");
  assert.equal(requestTone({ status: "closed" }, now), "stopped");
  assert.equal(jobTone("awaiting", "offered", null, now), "client");
  assert.equal(jobTone("not_selected", "approved", null, now), "stopped");
  assert.equal(jobTone("confirmed", "attending", { disembarked_at: before, report_due_at: after }, now), "report");
  assert.deepEqual(TONE_ORDER.slice().sort(), Object.keys(TONE_LABEL).sort());
  assert.equal(statusLabel({ status: "attending", disembarked_at: before, report_due_at: after }, "Attending", now), "Disembarked");
  assert.equal(statusLabel({ status: "attending", disembarked_at: before, report_due_at: before }, "Attending", now), "Report overdue");
  assert.equal(statusLabel({ status: "attending" }, "Attending", now), "Attending");
});

test("the report clock counts down, then counts the time overdue", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  assert.deepEqual(clockText("2026-11-05T23:20:00Z", now), { text: "11 h 20 min left", late: false });
  assert.deepEqual(clockText("2026-11-05T12:45:30Z", now), { text: "45 min left", late: false });
  assert.deepEqual(clockText("2026-11-07T15:00:00Z", now), { text: "2 d 3 h left", late: false });
  assert.deepEqual(clockText("2026-11-05T09:55:00Z", now), { text: "Overdue by 2 h 05 min", late: true });
  assert.equal(clockText(null, now), null);
  assert.equal(clockText("not a time", now), null);
});

test("the next step names who acts, with the deadline that applies", () => {
  assert.equal(clientNext({ status: "quoted" }, "USD 1,200.00").who, "you");
  assert.equal(clientNext({ status: "nominated", approve_by: "2026-11-02T00:00:00Z" }).deadline, "2026-11-02T00:00:00Z");
  assert.equal(clientNext({ status: "offered" }).who, "navium");
  assert.equal(adminNext({ status: "quote_accepted" }).who, "you");
  assert.equal(adminNext({ status: "quoted" }).who, "client");
  assert.equal(adminNext({ status: "report_under_review", review_by: "x" }).deadline, "x");
  assert.equal(providerNext("awaiting", "offered", "r").deadline, "r");
  assert.equal(providerNext("confirmed", "attending").title, "Upload your report");
  assert.equal(providerNext("confirmed", "attending", null, { disembarked_at: null, report_due_at: null, report_hours: 24 }).title, "Mark disembarked when you leave the vessel");
  const clock = providerNext("confirmed", "attending", null, { disembarked_at: "a", report_due_at: "d", report_hours: 12 });
  assert.equal(clock.deadline, "d");
  assert.equal(clock.windowHours, 12);
  assert.equal(adminNext({ status: "attending", disembarked_at: "a", report_due_at: "d" }).deadline, "d");
  assert.equal(adminNext({ status: "attending" }).title, "Provider on board; disembarkation to follow");
  assert.equal(clientNext({ status: "attending", disembarked_at: "a", report_due_at: "d" }).deadline, undefined);
  assert.equal(providerNext("expired", "offered").who, "none");
});

test("deadline rings empty over the window and turn amber, then red", () => {
  const now = new Date("2026-11-01T00:00:00Z");
  assert.deepEqual(deadlineState("2026-11-01T12:00:00Z", now), { fraction: 0.5, level: "ok", label: "12h" });
  assert.equal(deadlineState("2026-11-01T03:00:00Z", now).level, "soon");
  assert.equal(deadlineState("2026-10-31T23:00:00Z", now).label, "Late");
  assert.equal(deadlineState("2026-11-04T00:00:00Z", now).label, "3d");
  assert.equal(deadlineState("2026-11-01T00:20:00Z", now).label, "20m");
  assert.equal(deadlineState(null, now), null);
});

test("margin is worked out against the lowest fee in the quote's currency only", () => {
  const offers = [
    { currency: "USD", amount: 900, reply: "accepted" }, { currency: "USD", amount: "850", reply: "accepted" },
    { currency: "EUR", amount: 500, reply: "accepted" }, { currency: "USD", amount: 100, reply: "declined" },
  ];
  assert.deepEqual(quoteMargin("1200", "USD", offers), { lowest: 850, margin: 350, percent: 29 });
  assert.deepEqual(quoteMargin("1,000", "EUR", offers), { lowest: 500, margin: 500, percent: 50 });
  assert.equal(quoteMargin("800", "USD", offers).margin, -50);
  assert.equal(quoteMargin("1200", "SGD", offers), null);
  assert.equal(quoteMargin("", "USD", offers), null);
});

test("UTC offsets follow the port time zone, including half hours and summer time", () => {
  assert.equal(utcOffsetLabel("Asia/Singapore", "2026-11-03T06:00:00"), "UTC+8");
  assert.equal(utcOffsetLabel("Asia/Kolkata", "2026-11-03T06:00"), "UTC+5:30");
  assert.equal(utcOffsetLabel("Europe/Amsterdam", "2026-07-01T12:00"), "UTC+2");
  assert.equal(utcOffsetLabel("Europe/Amsterdam", "2026-12-01T12:00"), "UTC+1");
  assert.equal(utcOffsetLabel("America/Houston", "2026-12-01T12:00"), null);
  assert.equal(utcOffsetLabel("America/Chicago", "2026-12-01T12:00"), "UTC-6");
  assert.equal(utcOffsetLabel(null, "2026-12-01T12:00"), null);
});

test("search matches every word, and strips characters the database treats as syntax", () => {
  assert.equal(matchesQuery(["NVX-000110", "Ocean Star", "SGSIN"], "ocean sgsin"), true);
  assert.equal(matchesQuery(["NVX-000110", "Ocean Star"], "ocean rotterdam"), false);
  assert.equal(matchesQuery(["x"], "  "), false);
  assert.equal(cleanSearch("St. John's (NB), 100%"), "St John s NB 100");
});

test("recent vessels are newest first, one per IMO number", () => {
  const rows = [
    { vessel_name: "A", imo: "1111111", created_at: "2026-10-01" },
    { vessel_name: "B", imo: "2222222", created_at: "2026-10-05" },
    { vessel_name: "A (renamed)", imo: "1111111", created_at: "2026-10-09" },
  ];
  assert.deepEqual(recentVessels(rows), [{ name: "A (renamed)", imo: "1111111" }, { name: "B", imo: "2222222" }]);
});

test("map points use longitude + 180 and 90 - latitude", () => {
  assert.deepEqual(mapPoint(1.29, 103.85), { x: 283.85, y: 88.71 });
  assert.equal(mapPoint(null, 4), null);
});

test("the admin table sorts by column, and by progress for the stage column", () => {
  const rows = [
    { ref: "NVX-2", vessel_name: "b", eta_local: "2026-11-05", port_code: "SGSIN", status: "completed" },
    { ref: "NVX-1", vessel_name: "A", eta_local: "2026-11-09", port_code: "NLRTM", status: "submitted" },
  ];
  assert.deepEqual(sortRows(rows, "vessel").map(r => r.ref), ["NVX-1", "NVX-2"]);
  assert.deepEqual(sortRows(rows, "eta").map(r => r.ref), ["NVX-2", "NVX-1"]);
  assert.deepEqual(sortRows(rows, "stage", true).map(r => r.ref), ["NVX-2", "NVX-1"]);
});

test("a fee item is included, not included, or neither, never both", () => {
  const t = { includes: ["Hotel"], excludes: ["Visa"] };
  assert.deepEqual(setFeeItem(t, "Visa", "includes"), { includes: ["Hotel", "Visa"], excludes: [] });
  assert.deepEqual(setFeeItem(t, "Hotel", null), { includes: [], excludes: ["Visa"] });
  assert.deepEqual(setFeeItem(t, "Meals", "excludes"), { includes: ["Hotel"], excludes: ["Visa", "Meals"] });
});
