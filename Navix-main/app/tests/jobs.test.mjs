import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDistance, describeUnmatchedPort, FEE_ITEMS, feeTermsText, feeText, formatMoney, lowestFees, newOfferIds, nominatableIds, timeLeft, toggleFeeItem, unmatchedReasons } from "../src/lib/jobs-format.ts";

test("money is shown with currency, thousands separators and 2 decimals", () => {
  assert.equal(formatMoney("USD", 1500), "USD 1,500.00");
  assert.equal(formatMoney("INR", "125000.5"), "INR 125,000.50");
  assert.equal(formatMoney("SGD", 900), "SGD 900.00");
  assert.equal(formatMoney("EUR", 1234567.891), "EUR 1,234,567.89");
});

test("time left reads in days, hours or minutes, and Closed after the deadline", () => {
  const now = new Date("2026-10-22T00:00:00Z");
  assert.equal(timeLeft("2026-10-22T05:20:00Z", now), "5 h 20 min left");
  assert.equal(timeLeft("2026-10-24T03:00:00Z", now), "2 days 3 h left");
  assert.equal(timeLeft("2026-10-23T00:00:00Z", now), "1 day 0 h left");
  assert.equal(timeLeft("2026-10-22T00:00:20Z", now), "1 min left");
  assert.equal(timeLeft("2026-10-21T23:59:00Z", now), "Closed");
  assert.equal(timeLeft(null, now), null);
  assert.equal(timeLeft("not a date", now), null);
});

test("offers go only to providers not yet offered, without duplicates", () => {
  const matches = [{ provider_id: "a", offer_reply: "accepted" }, { provider_id: "b", offer_reply: null }, { provider_id: "c", offer_reply: null }];
  assert.deepEqual(newOfferIds(["a", "b", "b", "c"], matches), ["b", "c"]);
  assert.deepEqual(newOfferIds(["a"], matches), []);
});

test("distance text distinguishes an exact port from a nearby major port", () => {
  assert.equal(describeDistance({ exact: true, distance_nm: 0, matched_port_name: "Singapore" }), "Covers this port");
  assert.equal(describeDistance({ exact: false, distance_nm: 19, matched_port_name: "Tanjung Pelepas" }), "Covers Tanjung Pelepas, 19 nm away");
});

test("feeText shows the fee or that none has come in", () => {
  assert.equal(feeText("USD", 800), "USD 800.00");
  assert.equal(feeText(null, null), "No fee yet");
});

test("lowestFees takes the lowest fee received in each currency", () => {
  const offers = [
    { provider_id: "a", currency: "USD", amount: 900, reply: "accepted", rejected_by_client: false, nominated_at: null },
    { provider_id: "b", currency: "USD", amount: "800", reply: "accepted", rejected_by_client: false, nominated_at: null },
    { provider_id: "c", currency: "SGD", amount: 1000, reply: "accepted", rejected_by_client: false, nominated_at: null },
    { provider_id: "d", currency: null, amount: null, reply: "awaiting", rejected_by_client: false, nominated_at: null },
    { provider_id: "e", currency: "USD", amount: 100, reply: "declined", rejected_by_client: false, nominated_at: null },
  ];
  assert.equal(lowestFees(offers), "USD 800.00, SGD 1,000.00");
  assert.equal(lowestFees([]), null);
});

test("nominatableIds leaves out providers without a fee, rejected or already nominated", () => {
  const offers = [
    { provider_id: "a", currency: "USD", amount: 900, reply: "accepted", rejected_by_client: false, nominated_at: null },
    { provider_id: "b", currency: "USD", amount: 800, reply: "accepted", rejected_by_client: true, nominated_at: "2026-10-23T10:00:00Z" },
    { provider_id: "c", currency: "USD", amount: 700, reply: "accepted", rejected_by_client: false, nominated_at: "2026-10-23T10:00:00Z" },
    { provider_id: "d", currency: null, amount: null, reply: "awaiting", rejected_by_client: false, nominated_at: null },
  ];
  assert.deepEqual(nominatableIds(offers), ["a"]);
});

test("ticking a fee item on one side takes it off the other", () => {
  let t = { includes: [], excludes: [] };
  t = toggleFeeItem(t, "Airfare", "includes");
  t = toggleFeeItem(t, "Visa", "includes");
  assert.deepEqual(t, { includes: ["Airfare", "Visa"], excludes: [] });
  t = toggleFeeItem(t, "Visa", "excludes");
  assert.deepEqual(t, { includes: ["Airfare"], excludes: ["Visa"] });
  t = toggleFeeItem(t, "Airfare", "includes");
  assert.deepEqual(t, { includes: [], excludes: ["Visa"] });
  assert.ok(FEE_ITEMS.includes("Launch / boat fees"));
});

test("fee inclusions and exclusions read as one line", () => {
  assert.equal(feeTermsText(["Airfare", "Visa"], ["Port and gate pass charges"]), "Includes: Airfare, Visa. Excludes: Port and gate pass charges.");
  assert.equal(feeTermsText([], ["Launch / boat fees"]), "Excludes: Launch / boat fees.");
  assert.equal(feeTermsText([], []), null);
  assert.equal(feeTermsText(null, undefined), null);
});

test("a provider left out of matching is told why, one line per reason", () => {
  const base = { provider_id: "p", full_name: "S", vetting_status: "approved", offers_service: true, port_code: "NLRTM", port_name: "Rotterdam", port_major: false, distance_nm: 0, exact: true };
  assert.deepEqual(unmatchedReasons({ ...base, vetting_status: "pending" }, "Pre PSC Inspection"), ["Waiting for review. Approve the provider again in Vetting."]);
  assert.deepEqual(unmatchedReasons({ ...base, offers_service: false }, "Pre PSC Inspection"), ["Has not ticked Pre PSC Inspection in their services."]);
  const far = { ...base, exact: false, port_code: "NLVLI", port_name: "Vlissingen", distance_nm: 45 };
  assert.deepEqual(unmatchedReasons(far, "Pre PSC Inspection"), ["Nearest port covered is Vlissingen (NLVLI), 45 nm away, which is not marked as a major port."]);
  assert.deepEqual(unmatchedReasons({ ...far, port_major: true, vetting_status: "more_info", offers_service: false }, "").length, 2);
  assert.equal(describeUnmatchedPort(base), "Covers this port");
  assert.equal(describeUnmatchedPort(far), "Covers Vlissingen (NLVLI), 45 nm away");
});
