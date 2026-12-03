// Pure helpers for the progress track, the "next step" bar, deadline rings, quote margin, search, the port map and
// the admin table, and the colour of each request (tone). No app imports, so `node --test` can load this file.

export type Status =
  | "submitted" | "quoted" | "quote_accepted" | "quote_declined" | "offered" | "nominated"
  | "approved" | "attending" | "report_under_review" | "report_released" | "completed"
  | "cancelled" | "closed";

/** The nine steps of a request, as shown on the progress track. */
export const STAGES = ["Submitted", "Fees", "Quote", "Nominee", "Approved", "Attending", "Disembarked", "Report", "Done"] as const;

const STAGE_OF: Record<Status, number> = {
  submitted: 0, offered: 1, quoted: 2, quote_declined: 2, quote_accepted: 3, nominated: 3,
  approved: 4, attending: 5, report_under_review: 7, report_released: 8, completed: 9, cancelled: -1, closed: -1,
};

/**
 * Where a request stands: `current` is the step in hand (0 to 8), or 9 when every step is done.
 * A provider who has disembarked is on the "Disembarked" step (writing the report) while the request is still
 * attending. Cancelled and closed requests have `stopped` set and no current step.
 */
export function stageOf(status: Status, disembarked = false): { current: number; stopped: boolean } {
  const i = STAGE_OF[status];
  if (i < 0) return { current: -1, stopped: true };
  return { current: status === "attending" && disembarked ? 6 : i, stopped: false };
}

/** The provider's own track: from the fee enquiry to the finished job. */
export const JOB_STAGES = ["Fee", "Nominated", "Confirmed", "Attending", "Disembarked", "Report", "Done"] as const;

export type JobStatus = "awaiting" | "accepted" | "declined" | "expired" | "nominated" | "confirmed" | "not_selected" | "cancelled";

/** The provider's step in hand: what they do next (attend, disembark, send the report). */
export function jobStageOf(my: JobStatus, request: Status, disembarked = false): { current: number; stopped: boolean } {
  if (my === "awaiting") return { current: 0, stopped: false };
  if (my === "accepted" || my === "nominated") return { current: 1, stopped: false };
  if (my !== "confirmed") return { current: -1, stopped: true };
  if (request === "attending") return { current: disembarked ? 5 : 4, stopped: false };
  const at: Partial<Record<Status, number>> = { approved: 3, report_under_review: 5, report_released: 6, completed: 7 };
  return { current: at[request] ?? 2, stopped: false };
}

/**
 * The colour family of a request, so the tracker, the card edge and the status pill change colour with the
 * assignment: blue with Navium, amber waiting for the client, teal provider confirmed, violet on board, orange
 * disembarked and writing the report, red overdue or declined, green report released or done, grey stopped.
 */
export type Tone = "navium" | "client" | "confirmed" | "onboard" | "report" | "alert" | "done" | "stopped";

export const TONE_LABEL: Record<Tone, string> = {
  navium: "With Navium", client: "With the client", confirmed: "Provider confirmed", onboard: "On board",
  report: "Report due", alert: "Overdue or declined", done: "Released or done", stopped: "Cancelled or closed",
};

export const TONE_ORDER: Tone[] = ["navium", "client", "confirmed", "onboard", "report", "alert", "done", "stopped"];

export type ToneInfo = { status: Status; disembarked_at?: string | null; report_due_at?: string | null; review_by?: string | null; approve_by?: string | null };

const passed = (iso: string | null | undefined, now: Date) => !!iso && !Number.isNaN(Date.parse(iso)) && Date.parse(iso) <= now.getTime();

/** The tone of a request; deadlines that have passed (approval, report, review) turn it red. */
export function requestTone(r: ToneInfo, now: Date = new Date()): Tone {
  switch (r.status) {
    case "submitted": case "offered": case "quote_accepted": return "navium";
    case "quoted": return "client";
    case "nominated": return passed(r.approve_by, now) ? "alert" : "client";
    case "quote_declined": return "alert";
    case "approved": return "confirmed";
    case "attending":
      if (!r.disembarked_at) return "onboard";
      return passed(r.report_due_at, now) ? "alert" : "report";
    case "report_under_review": return passed(r.review_by, now) ? "alert" : "navium";
    case "report_released": case "completed": return "done";
    case "cancelled": case "closed": return "stopped";
  }
}

/** The tone of a provider's job: their own reply first, then the request once they are confirmed. */
export function jobTone(my: JobStatus, request: Status, clock?: { disembarked_at?: string | null; report_due_at?: string | null } | null, now: Date = new Date()): Tone {
  switch (my) {
    case "awaiting": return "client";
    case "accepted": case "nominated": return "navium";
    case "declined": case "expired": case "not_selected": case "cancelled": return "stopped";
    case "confirmed": return requestTone({ status: request, disembarked_at: clock?.disembarked_at, report_due_at: clock?.report_due_at }, now);
  }
}

/** The status pill text, with the disembarked step and an overdue report shown while the request is attending. */
export function statusLabel(r: ToneInfo, base: string, now: Date = new Date()): string {
  if (r.status !== "attending" || !r.disembarked_at) return base;
  return passed(r.report_due_at, now) ? "Report overdue" : "Disembarked";
}

/** "11 h 20 min left", "45 min left" or "Overdue by 2 h 05 min" until a deadline; null without one. */
export function clockText(due: string | null | undefined, now: Date = new Date()): { text: string; late: boolean } | null {
  if (!due) return null;
  const ms = Date.parse(due) - now.getTime();
  if (Number.isNaN(ms)) return null;
  const mins = Math.floor(Math.abs(ms) / 60000);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  const span = d ? `${d} d ${h} h` : h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
  return ms > 0 ? { text: `${span} left`, late: false } : { text: `Overdue by ${span}`, late: true };
}

export type Who = "you" | "navium" | "client" | "provider" | "none";

/** One line on what happens next and who does it. `deadline` is an ISO time when there is one. */
export type NextStep = { who: Who; title: string; detail?: string; deadline?: string | null; windowHours?: number };

type ReqInfo = { status: Status; approve_by?: string | null; review_by?: string | null; disembarked_at?: string | null; report_due_at?: string | null };

/** What the client sees in the next-step bar on their request. */
export function clientNext(r: ReqInfo, quoteText?: string | null): NextStep {
  switch (r.status) {
    case "submitted": case "offered": return { who: "navium", title: "Navium is preparing your quote", detail: "You will be told as soon as it is ready." };
    case "quoted": return { who: "you", title: "Accept or decline the quote", detail: quoteText ?? undefined };
    case "quote_declined": return { who: "navium", title: "Navium may send a revised quote" };
    case "quote_accepted": return { who: "navium", title: "Navium is choosing surveyors or service providers for you" };
    case "nominated": return { who: "you", title: "Approve one of the nominees", detail: "Their experience, documents and rating are below.", deadline: r.approve_by };
    case "approved": return { who: "provider", title: "Your provider is confirmed and will attend" };
    case "attending": return r.disembarked_at
      ? { who: "provider", title: "The provider has disembarked and is writing the report", detail: "Navium reviews it before you see it." }
      : { who: "provider", title: "The provider is attending your vessel" };
    case "report_under_review": return { who: "navium", title: "Navium is reviewing the report" };
    case "report_released": return { who: "you", title: "Open the report and rate the job" };
    case "completed": return { who: "none", title: "Job completed" };
    case "cancelled": return { who: "none", title: "Request cancelled" };
    case "closed": return { who: "none", title: "Request closed by Navium" };
  }
}

/** What admin sees in the next-step bar on a request. */
export function adminNext(r: ReqInfo): NextStep {
  switch (r.status) {
    case "submitted": return { who: "you", title: "Ask providers for their fee", detail: "Or quote the client straight from the rate card." };
    case "offered": return { who: "you", title: "Quote the client when the fees are in", detail: "You can ask more providers meanwhile." };
    case "quoted": return { who: "client", title: "Waiting for the client to accept or decline the quote" };
    case "quote_declined": return { who: "you", title: "Send a revised quote, or close the request" };
    case "quote_accepted": return { who: "you", title: "Nominate one or more providers to the client" };
    case "nominated": return { who: "client", title: "Waiting for the client to approve a nominee", deadline: r.approve_by };
    case "approved": return { who: "provider", title: "Waiting for the provider to attend" };
    case "attending": return r.disembarked_at
      ? { who: "provider", title: "Provider disembarked; report due", detail: "You can move the deadline below.", deadline: r.report_due_at }
      : { who: "provider", title: "Provider on board; disembarkation to follow" };
    case "report_under_review": return { who: "you", title: "Review the report, then release or return it", deadline: r.review_by };
    case "report_released": return { who: "you", title: "Mark the job completed once nothing is outstanding" };
    case "completed": return { who: "none", title: "Job completed" };
    case "cancelled": return { who: "none", title: "Cancelled by the client" };
    case "closed": return { who: "none", title: "Closed" };
  }
}

/** What the provider sees in the next-step bar on a job. */
export function providerNext(my: JobStatus, request: Status, replyBy?: string | null, clock?: { disembarked_at?: string | null; report_due_at?: string | null; report_hours?: number | null } | null): NextStep {
  switch (my) {
    case "awaiting": return { who: "you", title: "Send your fee", detail: "Or decline if you cannot attend.", deadline: replyBy };
    case "accepted": return { who: "navium", title: "Fee sent. Navium will tell you if you are nominated." };
    case "nominated": return { who: "client", title: "Nominated. Waiting for the client's approval." };
    case "declined": return { who: "none", title: "You declined this enquiry" };
    case "expired": return { who: "none", title: "The reply window closed" };
    case "not_selected": return { who: "none", title: "Another provider was chosen" };
    case "cancelled": return { who: "none", title: "Cancelled or closed" };
    case "confirmed": break;
  }
  switch (request) {
    case "approved": return { who: "you", title: "Attend the vessel, then upload your report", detail: "Mark attending when you board." };
    case "attending":
      // Without a clock (migration 21 not applied) the provider goes straight to the report.
      if (!clock || clock.disembarked_at) return { who: "you", title: "Upload your report", detail: "One PDF, photos included. Navium reviews it first.", deadline: clock?.report_due_at, windowHours: clock?.report_hours ?? undefined };
      return { who: "you", title: "Mark disembarked when you leave the vessel", detail: clock.report_hours ? `Your ${clock.report_hours}-hour report clock starts then.` : "Then upload your report." };
    case "report_under_review": return { who: "navium", title: "Navium is reviewing your report" };
    case "report_released": return { who: "you", title: "Report released. Send your invoice to Navium." };
    case "completed": return { who: "none", title: "Job completed" };
    default: return { who: "none", title: "Confirmed" };
  }
}

export const WHO_LABEL: Record<Who, string> = { you: "Your move", navium: "With Navium", client: "With the client", provider: "With the provider", none: "Status" };

/**
 * How urgent a deadline is: `fraction` of the window left (1 = all of it, 0 = none), and a level for colour.
 * The window defaults to 24 hours; anything further off shows a full ring.
 */
export function deadlineState(deadline: string | null | undefined, now: Date = new Date(), windowHours = 24): { fraction: number; level: "ok" | "soon" | "late"; label: string } | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now.getTime();
  if (Number.isNaN(ms)) return null;
  const hours = ms / 3600000;
  const fraction = Math.max(0, Math.min(1, hours / windowHours));
  const level = hours <= 0 ? "late" : hours < 6 ? "soon" : "ok";
  const label = hours <= 0 ? "Late" : hours >= 48 ? `${Math.floor(hours / 24)}d` : hours >= 1 ? `${Math.floor(hours)}h` : `${Math.max(1, Math.floor(ms / 60000))}m`;
  return { fraction, level, label };
}

type Fee = { currency: string | null; amount: number | string | null; reply: string };

/** Admin's margin on a quote against the lowest provider fee in the same currency; null when it cannot be worked out. */
export function quoteMargin(amount: string | number, currency: string, offers: Fee[]): { lowest: number; margin: number; percent: number } | null {
  const quote = Number(String(amount).replace(/,/g, ""));
  if (!Number.isFinite(quote) || quote <= 0) return null;
  const fees = offers.filter(o => o.reply === "accepted" && o.currency === currency && o.amount != null).map(o => Number(o.amount)).filter(Number.isFinite);
  if (!fees.length) return null;
  const lowest = Math.min(...fees);
  const margin = Math.round((quote - lowest) * 100) / 100;
  return { lowest, margin, percent: Math.round((margin / quote) * 100) };
}

/**
 * "UTC+8", "UTC+5:30" or "UTC" for a port time zone at a given local time; null when the zone is unknown or the
 * device cannot work it out.
 */
export function utcOffsetLabel(timeZone: string | null | undefined, localIso: string): string | null {
  if (!timeZone) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(localIso);
  if (!m) return null;
  try {
    // Treat the local wall time as UTC, see what wall time that instant has in the zone, and take the difference.
    const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(asUtc));
    const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
    const zoned = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
    if (!Number.isFinite(zoned)) return null;
    const mins = Math.round((zoned - asUtc) / 60000);
    if (mins === 0) return "UTC";
    const sign = mins > 0 ? "+" : "-";
    const a = Math.abs(mins);
    return `UTC${sign}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`;
  } catch {
    return null;
  }
}

/** True when every word of the query appears in one of the fields, ignoring case. */
export function matchesQuery(fields: (string | null | undefined)[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

/** Characters PostgREST treats as syntax in a filter value are removed before a search goes to the database. */
export function cleanSearch(query: string): string {
  return query.replace(/[%,.()*\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** The client's vessels from past requests, newest first, one entry per IMO number. */
export function recentVessels(rows: { vessel_name: string; imo: string; created_at: string }[], max = 6): { name: string; imo: string }[] {
  const seen = new Set<string>();
  const out: { name: string; imo: string }[] = [];
  for (const r of [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    if (!r.imo || seen.has(r.imo)) continue;
    seen.add(r.imo);
    out.push({ name: r.vessel_name, imo: r.imo });
    if (out.length >= max) break;
  }
  return out;
}

/** A position on the port map (plate carrée, 0 to 360 by 0 to 152, matching world-land.ts); null without coordinates. */
export function mapPoint(lat: number | null | undefined, lon: number | null | undefined): { x: number; y: number } | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { x: lon + 180, y: 90 - Math.max(-62, Math.min(90, lat)) };
}

export type SortKey = "ref" | "vessel" | "service" | "port" | "eta" | "stage";

type TableRow = { ref: string; vessel_name: string; eta_local: string; port_code: string; status: Status; service_types?: { name: string } | null };

/** Rows of the admin table sorted by a column; the progress order is used for the stage column. */
export function sortRows<T extends TableRow>(rows: T[], key: SortKey, descending = false): T[] {
  const val = (r: T): string | number =>
    key === "ref" ? r.ref : key === "vessel" ? r.vessel_name.toLowerCase() : key === "service" ? (r.service_types?.name ?? "").toLowerCase()
    : key === "port" ? r.port_code : key === "eta" ? r.eta_local : stageOf(r.status).current;
  const out = [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return descending ? out.reverse() : out;
}

export type PastQuote = { amount: number | string; currency: string; decision: "accepted" | "declined" | null; sent_at: string; port_code: string };
export type QuoteSuggestion = {
  /** The suggested amount, or null when there is nothing to go on. */
  amount: number | null;
  /** What the amount is based on. */
  basis: "fee" | "rate" | "past" | null;
  /** Lines admin reads beside the suggestion, in order. */
  lines: string[];
  /** A caution, for example a lower quote declined at this port before. */
  warning: string | null;
};

/** Rounds up to a tidy figure: to 5 under 500, to 10 under 5,000, otherwise to 50. */
export function roundQuote(n: number): number {
  const step = n < 500 ? 5 : n < 5000 ? 10 : 50;
  return Math.ceil(Math.round(n * 100) / 100 / step) * step;
}

const money = (currency: string, n: number) => `${currency} ${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/**
 * A rule-based starting figure for admin's quote (no AI). In order of preference:
 *  1. the lowest provider fee in the quote's currency, grossed up so the margin is `marginPercent` of the quote;
 *  2. the rate card client price;
 *  3. the middle of quotes clients accepted for this service (this port first).
 * Past quotes for the same service, in the same currency, are listed for reference; a lower quote declined at this
 * port before raises a caution. Admin decides the amount.
 */
export function suggestQuote(input: { currency: string; ratePrice: number | null | undefined; offers: Fee[]; past: PastQuote[]; portCode: string; marginPercent: number }): QuoteSuggestion {
  const { currency, offers, portCode } = input;
  const m = Math.min(90, Math.max(0, input.marginPercent));
  const rate = input.ratePrice != null && Number(input.ratePrice) > 0 ? Number(input.ratePrice) : null;
  const fees = offers.filter(o => o.reply === "accepted" && o.currency === currency && o.amount != null).map(o => Number(o.amount)).filter(n => Number.isFinite(n) && n > 0);
  const lowest = fees.length ? Math.min(...fees) : null;
  const past = input.past.filter(q => q.currency === currency && q.decision).sort((a, b) => b.sent_at.localeCompare(a.sent_at));
  const here = past.filter(q => q.port_code === portCode);
  const accepted = (list: PastQuote[]) => list.filter(q => q.decision === "accepted").map(q => Number(q.amount));
  const middle = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

  let amount: number | null = null, basis: QuoteSuggestion["basis"] = null;
  if (lowest != null) { amount = roundQuote(lowest / (1 - m / 100)); basis = "fee"; }
  else if (rate != null) { amount = rate; basis = "rate"; }
  else {
    const acc = accepted(here).length ? accepted(here) : accepted(past);
    if (acc.length) { amount = roundQuote(middle(acc)); basis = "past"; }
  }

  const lines: string[] = [];
  if (lowest != null) lines.push(`Lowest fee ${money(currency, lowest)} + ${m}% margin`);
  else lines.push(`No provider fee in ${currency} yet`);
  lines.push(rate != null ? `Rate card ${money(currency, rate)}` : `No ${currency} price on the rate card`);
  const accHere = here.filter(q => q.decision === "accepted");
  if (accHere.length) lines.push(`Accepted at this port: ${accHere.slice(0, 3).map(q => money(currency, Number(q.amount))).join(", ")}${accHere.length > 3 ? ` (${accHere.length} in all)` : ""}`);
  const accElse = past.filter(q => q.decision === "accepted" && q.port_code !== portCode);
  if (accElse.length) lines.push(`Accepted at other ports: middle ${money(currency, middle(accElse.map(q => Number(q.amount))))} over ${accElse.length}`);
  if (!past.length) lines.push(`No earlier ${currency} quotes for this service`);

  let warning: string | null = null;
  const declinedHere = here.filter(q => q.decision === "declined").map(q => Number(q.amount));
  if (amount != null && declinedHere.length) {
    const low = Math.min(...declinedHere);
    if (low <= amount) warning = `A quote of ${money(currency, low)} for this service at this port was declined before.`;
  }
  if (amount != null && lowest != null && amount <= lowest) warning = "The suggestion leaves no margin over the lowest fee.";
  return { amount, basis, lines, warning };
}
