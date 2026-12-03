// Navix sender: delivers queued notifications by push (Expo), email (Resend) and WhatsApp
// (Meta Cloud API). Runs as a Supabase Edge Function, called every minute by Supabase Cron.
//
// The database decides who gets what (migration 6). This function queues deadline reminders,
// claims due deliveries with the service role, sends them and records each outcome.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets). A channel without its secrets
// is retried and then marked failed with a clear message in the admin delivery log.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   provided by Supabase automatically
//   NOTIFY_SECRET            optional; when set, callers must send header x-notify-secret
//   EXPO_ACCESS_TOKEN        optional; only if push security is enabled on the Expo account
//   RESEND_API_KEY, EMAIL_FROM                         email
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID           WhatsApp
//   WHATSAPP_TEMPLATE (default navix_update), WHATSAPP_TEMPLATE_LANG (default en),
//   WHATSAPP_API_VERSION (default v23.0)
//
// Everything above the "Server" section is plain TypeScript so the unit tests can load it.

export type Channel = "push" | "email" | "whatsapp";

export interface Delivery {
  delivery_id: number;
  channel: Channel;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  addresses: string[];
}

export interface Outcome {
  ok: boolean;
  error?: string;
  retry?: boolean;
  deadTokens?: string[];
}

export interface HttpRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

type Env = (name: string) => string | undefined;

const APP_FOOTER = "Open the NavInspect app for details.";

// ---------------------------------------------------------------------------
// Push (Expo push service)
// ---------------------------------------------------------------------------
export function pushRequest(d: Delivery, env: Env): HttpRequest {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  const token = env("EXPO_ACCESS_TOKEN");
  if (token) headers.authorization = `Bearer ${token}`;
  return {
    url: "https://exp.host/--/api/v2/push/send",
    headers,
    body: d.addresses.map(to => ({
      to, title: d.title, body: d.body, sound: "default", channelId: "default",
      data: { link: d.link, kind: d.kind },
    })),
  };
}

/** Reads Expo's push tickets: sent if any phone took it; tokens of uninstalled apps are reported dead. */
export function pushOutcome(tokens: string[], status: number, json: any): Outcome {
  if (status >= 500 || status === 429) return { ok: false, retry: true, error: `Expo push service HTTP ${status}` };
  if (status >= 400) return { ok: false, retry: false, error: `Expo push refused: HTTP ${status} ${firstError(json)}` };
  const tickets: any[] = Array.isArray(json?.data) ? json.data : [];
  const dead: string[] = [];
  const errors: string[] = [];
  let sent = 0;
  tickets.forEach((t, i) => {
    if (t?.status === "ok") sent++;
    else {
      if (t?.details?.error === "DeviceNotRegistered" && tokens[i]) dead.push(tokens[i]);
      errors.push(t?.details?.error ?? t?.message ?? "unknown error");
    }
  });
  if (sent > 0) return { ok: true, deadTokens: dead.length ? dead : undefined };
  return {
    ok: false,
    retry: dead.length < tokens.length && !errors.every(e => e === "DeviceNotRegistered"),
    error: `Push not delivered: ${errors.join(", ") || "no ticket"}`,
    deadTokens: dead.length ? dead : undefined,
  };
}

// ---------------------------------------------------------------------------
// Email (Resend)
// ---------------------------------------------------------------------------
export function emailRequest(d: Delivery, env: Env): HttpRequest | string {
  const key = env("RESEND_API_KEY");
  const from = env("EMAIL_FROM");
  if (!key || !from) return "Email is switched on but RESEND_API_KEY or EMAIL_FROM is not set.";
  return {
    url: "https://api.resend.com/emails",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: {
      from,
      to: d.addresses,
      subject: `NavInspect: ${d.title}`,
      text: `${d.body}\n\n${APP_FOOTER}\n\nNavium Maritime (India) Pvt. Ltd.`,
      html: emailHtml(d),
    },
  };
}

export function emailHtml(d: Delivery): string {
  return `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0b1f33;max-width:560px">`
    + `<p style="font-size:13px;letter-spacing:2px;color:#5a6b7d;margin:0 0 12px">NAVIX</p>`
    + `<h2 style="font-size:18px;margin:0 0 12px">${escapeHtml(d.title)}</h2>`
    + `<p style="line-height:1.5;margin:0 0 16px">${escapeHtml(d.body)}</p>`
    + `<p style="color:#5a6b7d;margin:0 0 4px">${APP_FOOTER}</p>`
    + `<p style="color:#5a6b7d;font-size:12px;margin:16px 0 0">Navium Maritime (India) Pvt. Ltd.</p></div>`;
}

// ---------------------------------------------------------------------------
// WhatsApp (Meta Cloud API, approved utility template)
// The template body is expected to hold two variables: {{1}} the title, {{2}} the details.
// ---------------------------------------------------------------------------
export function whatsappRequest(d: Delivery, env: Env): HttpRequest | string {
  const token = env("WHATSAPP_TOKEN");
  const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !phoneId) return "WhatsApp is switched on but WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not set.";
  const version = env("WHATSAPP_API_VERSION") || "v23.0";
  return {
    url: `https://graph.facebook.com/${version}/${phoneId}/messages`,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: {
      messaging_product: "whatsapp",
      to: d.addresses[0],
      type: "template",
      template: {
        name: env("WHATSAPP_TEMPLATE") || "navix_update",
        language: { code: env("WHATSAPP_TEMPLATE_LANG") || "en" },
        components: [{
          type: "body",
          parameters: [{ type: "text", text: templateText(d.title, 60) }, { type: "text", text: templateText(d.body, 900) }],
        }],
      },
    },
  };
}

/** Meta refuses template values with line breaks, tabs or more than four spaces in a row. */
export function templateText(s: string, max: number): string {
  const flat = s.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------
/** Email and WhatsApp: 2xx is sent; rate limits and server errors are retried; other refusals are final. */
export function httpOutcome(service: string, status: number, json: any): Outcome {
  if (status >= 200 && status < 300) return { ok: true };
  return { ok: false, retry: status === 429 || status >= 500, error: `${service} HTTP ${status} ${firstError(json)}`.trim() };
}

function firstError(json: any): string {
  return String(json?.error?.message ?? json?.message ?? json?.errors?.[0]?.message ?? json?.error ?? "").slice(0, 300);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function sendOne(d: Delivery, env: Env, fetchFn: typeof fetch): Promise<Outcome> {
  const req = d.channel === "push" ? pushRequest(d, env) : d.channel === "email" ? emailRequest(d, env) : whatsappRequest(d, env);
  if (typeof req === "string") return { ok: false, retry: true, error: req };
  try {
    const res = await fetchFn(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body) });
    const json = await res.json().catch(() => null);
    if (d.channel === "push") return pushOutcome(d.addresses, res.status, json);
    return httpOutcome(d.channel === "email" ? "Email service" : "WhatsApp", res.status, json);
  } catch (e) {
    return { ok: false, retry: true, error: `Network error: ${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
async function rpc(env: Env, fn: string, args: Record<string, unknown>): Promise<any> {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.");
  const headers: Record<string, string> = { "content-type": "application/json", apikey: key };
  if (!key.startsWith("sb_")) headers.authorization = `Bearer ${key}`;
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${firstError(json)}`);
  return json;
}

export async function processQueue(env: Env): Promise<{ sent: number; failed: number }> {
  const started = Date.now();
  let sent = 0, failed = 0;
  await rpc(env, "queue_reminders", {});
  // Several small batches, stopping well inside the Edge Function time limit.
  for (let round = 0; round < 10 && Date.now() - started < 40_000; round++) {
    const batch: Delivery[] = await rpc(env, "claim_deliveries", { p_limit: 50 });
    if (!batch?.length) break;
    for (const d of batch) {
      const out = await sendOne(d, env, fetch);
      await rpc(env, "finish_delivery", {
        p_id: d.delivery_id, p_ok: out.ok, p_error: out.error ?? null, p_retry: out.retry ?? true, p_dead_tokens: out.deadTokens ?? null,
      });
      if (out.ok) sent++; else failed++;
    }
  }
  return { sent, failed };
}

/** Compares two secrets in time that does not depend on where they differ. */
export function sameSecret(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  return diff === 0;
}

declare const Deno: any;
if (typeof Deno !== "undefined" && Deno.serve) {
  const env: Env = name => Deno.env.get(name);
  Deno.serve(async (req: Request) => {
    // Fails closed: without the NOTIFY_SECRET secret nobody can run the sender (JWT checking is off for it).
    const secret = env("NOTIFY_SECRET");
    if (!secret) return new Response("Set the NOTIFY_SECRET secret first.", { status: 503 });
    if (!sameSecret(req.headers.get("x-notify-secret") ?? "", secret)) return new Response("Forbidden", { status: 403 });
    try {
      const result = await processQueue(env);
      return Response.json(result);
    } catch (e) {
      console.error(e);
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  });
}
