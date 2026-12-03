import { test } from "node:test";
import assert from "node:assert/strict";
import { emailRequest, sameSecret, httpOutcome, pushOutcome, pushRequest, sendOne, templateText, whatsappRequest } from "../../supabase/functions/send-notifications/index.ts";

const env = vars => name => vars[name];
const d = (channel, addresses) => ({
  delivery_id: 1, channel, kind: "job_offer", title: "New job offer [NVX-000101]",
  body: "SIRE 2.0 inspection at Singapore (SGSIN), ETA 03 Nov 2026 06:00 LT.\nRate USD 900.00.", link: "/jobs/x", addresses,
});

test("push: one message per phone, with the route to open", () => {
  const r = pushRequest(d("push", ["ExponentPushToken[a]", "ExponentPushToken[b]"]), env({}));
  assert.equal(r.body.length, 2);
  assert.equal(r.body[1].to, "ExponentPushToken[b]");
  assert.equal(r.body[0].data.link, "/jobs/x");
  assert.equal(r.headers.authorization, undefined);
  assert.equal(pushRequest(d("push", ["t"]), env({ EXPO_ACCESS_TOKEN: "k" })).headers.authorization, "Bearer k");
});

test("push: sent if any phone took it; uninstalled apps reported", () => {
  const out = pushOutcome(["A", "B"], 200, { data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] });
  assert.deepEqual(out, { ok: true, deadTokens: ["B"] });
  const gone = pushOutcome(["A"], 200, { data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] });
  assert.equal(gone.ok, false); assert.equal(gone.retry, false); assert.deepEqual(gone.deadTokens, ["A"]);
  assert.equal(pushOutcome(["A"], 503, null).retry, true);
  assert.equal(pushOutcome(["A"], 400, { errors: [{ message: "bad" }] }).retry, false);
});

test("email: needs its secrets, then builds a plain and HTML message", () => {
  assert.match(emailRequest(d("email", ["c@example.com"]), env({})), /RESEND_API_KEY/);
  const r = emailRequest(d("email", ["c@example.com"]), env({ RESEND_API_KEY: "k", EMAIL_FROM: "NavInspect <n@[domain]>" }));
  assert.equal(r.body.subject, "NavInspect: New job offer [NVX-000101]");
  assert.deepEqual(r.body.to, ["c@example.com"]);
  assert.match(r.body.text, /Open the NavInspect app/);
  assert.match(r.body.html, /New job offer \[NVX-000101\]/);
});

test("email: HTML is escaped", () => {
  const r = emailRequest({ ...d("email", ["c@example.com"]), body: "<b>x</b> & y" }, env({ RESEND_API_KEY: "k", EMAIL_FROM: "f" }));
  assert.match(r.body.html, /&lt;b&gt;x&lt;\/b&gt; &amp; y/);
});

test("whatsapp: template with title and details, no line breaks", () => {
  assert.match(whatsappRequest(d("whatsapp", ["6591234567"]), env({})), /WHATSAPP_TOKEN/);
  const r = whatsappRequest(d("whatsapp", ["6591234567"]), env({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "123" }));
  assert.equal(r.url, "https://graph.facebook.com/v23.0/123/messages");
  assert.equal(r.body.to, "6591234567");
  assert.equal(r.body.template.name, "navix_update");
  const [p1, p2] = r.body.template.components[0].parameters;
  assert.equal(p1.text, "New job offer [NVX-000101]");
  assert.ok(!p2.text.includes("\n"));
  assert.equal(templateText("a\n\nb     c", 50), "a b c");
  assert.equal(templateText("x".repeat(20), 10).length, 10);
});

test("http outcomes: retry rate limits and server errors only", () => {
  assert.deepEqual(httpOutcome("WhatsApp", 200, {}), { ok: true });
  assert.equal(httpOutcome("WhatsApp", 429, {}).retry, true);
  assert.equal(httpOutcome("WhatsApp", 500, {}).retry, true);
  const bad = httpOutcome("WhatsApp", 400, { error: { message: "Template name does not exist" } });
  assert.equal(bad.retry, false);
  assert.match(bad.error, /Template name does not exist/);
});

test("sendOne: missing secrets are retried, network errors are retried", async () => {
  const missing = await sendOne(d("email", ["c@example.com"]), env({}), async () => { throw new Error("not called"); });
  assert.equal(missing.ok, false); assert.equal(missing.retry, true);
  const offline = await sendOne(d("push", ["t"]), env({}), async () => { throw new Error("offline"); });
  assert.deepEqual(offline, { ok: false, retry: true, error: "Network error: offline" });
  const fine = await sendOne(d("push", ["t"]), env({}), async () => new Response(JSON.stringify({ data: [{ status: "ok" }] }), { status: 200 }));
  assert.equal(fine.ok, true);
});

test("the sender's secret must match exactly", () => {
  assert.equal(sameSecret("abc123", "abc123"), true);
  assert.equal(sameSecret("abc124", "abc123"), false);
  assert.equal(sameSecret("abc12", "abc123"), false);
  assert.equal(sameSecret("abc1234", "abc123"), false);
  assert.equal(sameSecret("", "abc123"), false);
});
