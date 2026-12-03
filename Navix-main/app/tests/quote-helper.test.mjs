import { test } from "node:test";
import assert from "node:assert/strict";
import { roundQuote, suggestQuote } from "../src/lib/stages.ts";

const fee = (currency, amount, reply = "accepted") => ({ currency, amount, reply });
const q = (amount, decision, port = "SGSIN", currency = "USD", sent_at = "2026-10-01T00:00:00Z") => ({ amount, currency, decision, sent_at, port_code: port });
const base = { currency: "USD", ratePrice: null, offers: [], past: [], portCode: "SGSIN", marginPercent: 20 };

test("quotes round up to tidy figures", () => {
  assert.equal(roundQuote(1126.4), 1130);
  assert.equal(roundQuote(1120), 1120);
  assert.equal(roundQuote(212), 215);
  assert.equal(roundQuote(61234), 61250);
});

test("the lowest fee in the quote's currency is grossed up to the target margin", () => {
  const s = suggestQuote({ ...base, ratePrice: 1500, offers: [fee("USD", 900), fee("USD", 1000), fee("SGD", 500), fee("USD", 100, "declined")] });
  assert.equal(s.basis, "fee");
  assert.equal(s.amount, 1130);   // 900 / 0.8 = 1125, rounded up to 10
  assert.equal(s.lines[0], "Lowest fee USD 900 + 20% margin");
  assert.equal(s.lines[1], "Rate card USD 1,500");
  assert.equal(s.warning, null);
});

test("without a fee the rate card is used, then quotes accepted before", () => {
  assert.deepEqual([suggestQuote({ ...base, ratePrice: 1500 }).amount, suggestQuote({ ...base, ratePrice: 1500 }).basis], [1500, "rate"]);
  const past = [q(1200, "accepted"), q(1400, "accepted"), q(2000, "accepted", "NLRTM"), q(900, "declined")];
  const s = suggestQuote({ ...base, past });
  assert.equal(s.basis, "past");
  assert.equal(s.amount, 1300);   // middle of the two accepted at this port
  const other = suggestQuote({ ...base, portCode: "AEJEA", past });
  assert.equal(other.amount, 1400);   // no history at this port: middle of all accepted
  assert.equal(suggestQuote(base).amount, null);
});

test("past quotes are listed and a lower declined quote at this port raises a caution", () => {
  const s = suggestQuote({ ...base, offers: [fee("USD", 1000)], past: [q(1100, "declined"), q(1300, "accepted", "SGSIN", "USD", "2026-10-05T00:00:00Z"), q(1600, "accepted", "NLRTM"), q(5, "accepted", "SGSIN", "EUR")] });
  assert.equal(s.amount, 1250);
  assert.ok(s.lines.includes("Accepted at this port: USD 1,300"));
  assert.ok(s.lines.includes("Accepted at other ports: middle USD 1,600 over 1"));
  assert.equal(s.warning, "A quote of USD 1,100 for this service at this port was declined before.");
  assert.ok(suggestQuote(base).lines.includes("No earlier USD quotes for this service"));
});

test("a zero margin is allowed, and the margin is held below 90%", () => {
  const z = suggestQuote({ ...base, offers: [fee("USD", 900)], marginPercent: 0 });
  assert.equal(z.amount, 900);
  assert.equal(z.warning, "The suggestion leaves no margin over the lowest fee.");
  assert.equal(suggestQuote({ ...base, offers: [fee("USD", 100)], marginPercent: 150 }).amount, 1000);
});
