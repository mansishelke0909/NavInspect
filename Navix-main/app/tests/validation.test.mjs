import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRequest, parseLocal, cleanPortQuery } from "../src/lib/validation.ts";

const now = new Date("2026-10-22T10:00:00Z");
const good = { vesselName: "MT Coral Bay", imo: "1000017", serviceTypeId: "svc", portCode: "SGSIN", eta: "2026-10-25 06:00", etd: "2026-10-27 18:00", remarks: "" };

test("a complete, valid request has no errors", () => {
  assert.deepEqual(validateRequest(good, now), {});
});

test("IMO must be exactly 7 digits", () => {
  assert.equal(validateRequest({ ...good, imo: "123456" }, now).imo, "IMO number must be exactly 7 digits.");
  assert.equal(validateRequest({ ...good, imo: "12345678" }, now).imo, "IMO number must be exactly 7 digits.");
  assert.equal(validateRequest({ ...good, imo: "12345a7" }, now).imo, "IMO number must be exactly 7 digits.");
});

test("ETD must be after ETA", () => {
  assert.equal(validateRequest({ ...good, etd: "2026-10-25 06:00" }, now).etd, "ETD must be after the ETA.");
  assert.equal(validateRequest({ ...good, etd: "2026-10-24 06:00" }, now).etd, "ETD must be after the ETA.");
});

test("ETA in the past is refused; a few hours ahead in any time zone is allowed", () => {
  assert.equal(validateRequest({ ...good, eta: "2026-10-20 06:00" }, now).eta, "ETA must be in the future.");
  assert.equal(validateRequest({ ...good, eta: "2026-10-22 08:00", etd: "2026-10-23 08:00" }, now).eta, undefined);
});

test("impossible dates and bad formats are refused", () => {
  assert.equal(parseLocal("2026-02-30 10:00"), null);
  assert.equal(parseLocal("2026-10-25 25:00"), null);
  assert.equal(parseLocal("25/10/2026 06:00"), null);
  assert.equal(validateRequest({ ...good, eta: "25/10/2026" }, now).eta, "Choose the ETA date and time again.");
  assert.equal(parseLocal("2026-10-25T06:00")?.iso, "2026-10-25T06:00:00");
});

test("agent is optional but limited to 500 characters", () => {
  assert.deepEqual(validateRequest({ ...good, agent: "" }, now), {});
  assert.deepEqual(validateRequest({ ...good, agent: "[Agency name], [phone]" }, now), {});
  assert.equal(validateRequest({ ...good, agent: "x".repeat(501) }, now).agent, "Keep the agent details under 500 characters.");
});

test("missing fields are each reported", () => {
  const e = validateRequest({ vesselName: " ", imo: "", serviceTypeId: "", portCode: "", eta: "", etd: "", remarks: "" }, now);
  assert.deepEqual(Object.keys(e).sort(), ["eta", "etd", "imo", "portCode", "serviceTypeId", "vesselName"]);
});

test("port search text is cleaned for the database filter", () => {
  assert.equal(cleanPortQuery("Singa,pore)"), "Singapore");
  assert.equal(cleanPortQuery("  Ho Chi Minh "), "Ho Chi Minh");
  assert.equal(cleanPortQuery("Saint-Nazaire"), "Saint-Nazaire");
  assert.equal(cleanPortQuery("Москва"), "Москва");
});
