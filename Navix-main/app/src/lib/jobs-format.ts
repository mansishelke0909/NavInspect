// Pure helpers for phase 3 screens (no app imports, so unit tests can load them).

/** 1234.5 -> "USD 1,234.50" */
export function formatMoney(currency: string, amount: number | string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${currency} ${amount}`;
  const [whole, cents] = n.toFixed(2).split(".");
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}`;
}

/** Time left before a deadline, in words: "5 h 20 min left", "2 days 3 h left", "Closed". */
export function timeLeft(deadline: string | null, now: Date = new Date()): string | null {
  if (!deadline) return null;
  const ms = new Date(deadline).getTime() - now.getTime();
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return "Closed";
  const mins = Math.floor(ms / 60000);
  const days = Math.floor(mins / 1440), hours = Math.floor((mins % 1440) / 60), rest = mins % 60;
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} ${hours} h left`;
  if (hours > 0) return `${hours} h ${rest} min left`;
  return `${Math.max(rest, 1)} min left`;
}

/** Offer jobs only to providers who are not already offered it; returns the IDs to send. */
export function newOfferIds(selected: string[], matches: { provider_id: string; offer_reply: string | null }[]): string[] {
  const already = new Set(matches.filter(m => m.offer_reply).map(m => m.provider_id));
  return [...new Set(selected)].filter(id => !already.has(id));
}

export function describeDistance(m: { exact: boolean; distance_nm: number; matched_port_name: string }): string {
  return m.exact ? "Covers this port" : `Covers ${m.matched_port_name}, ${m.distance_nm} nm away`;
}

export type UnmatchedRow = {
  provider_id: string; full_name: string | null; vetting_status: string; offers_service: boolean;
  port_code: string; port_name: string; port_major: boolean; distance_nm: number; exact: boolean;
};

const VETTING_WORDS: Record<string, string> = {
  pending: "Waiting for review. Approve the provider again in Vetting.",
  rejected: "Rejected in vetting.",
  more_info: "Asked for more information in vetting.",
};

/** Why a provider near the port was left out of matching, one line per reason. */
export function unmatchedReasons(u: UnmatchedRow, serviceName: string): string[] {
  const out: string[] = [];
  if (u.vetting_status !== "approved") out.push(VETTING_WORDS[u.vetting_status] ?? `Vetting status: ${u.vetting_status}.`);
  if (!u.offers_service) out.push(`Has not ticked ${serviceName || "this service"} in their services.`);
  if (!u.exact && !u.port_major) out.push(`Nearest port covered is ${u.port_name} (${u.port_code}), ${u.distance_nm} nm away, which is not marked as a major port.`);
  return out;
}

/** Where the provider is, relative to the request's port. */
export function describeUnmatchedPort(u: UnmatchedRow): string {
  return u.exact ? "Covers this port" : `Covers ${u.port_name} (${u.port_code}), ${u.distance_nm} nm away`;
}

type FeeRow = { provider_id: string; currency: string | null; amount: number | string | null; reply: string; rejected_by_client: boolean; nominated_at: string | null };

/** A provider's fee, or a note that none has come in yet. */
export function feeText(currency: string | null, amount: number | string | null): string {
  return currency && amount != null ? formatMoney(currency, amount) : "No fee yet";
}

/** The lowest fee received in each currency, e.g. "USD 800.00, SGD 1,000.00"; null when no fee has come in. */
export function lowestFees(offers: FeeRow[]): string | null {
  const low = new Map<string, number>();
  for (const o of offers) {
    const n = Number(o.amount);
    if (o.reply !== "accepted" || !o.currency || o.amount == null || !Number.isFinite(n)) continue;
    if (!low.has(o.currency) || n < low.get(o.currency)!) low.set(o.currency, n);
  }
  return low.size ? [...low].map(([c, n]) => formatMoney(c, n)).join(", ") : null;
}

/** Providers admin can still nominate: sent a fee, not rejected by the client, not already nominated. */
export function nominatableIds(offers: FeeRow[]): string[] {
  return offers.filter(o => o.reply === "accepted" && !o.rejected_by_client && !o.nominated_at).map(o => o.provider_id);
}

/** Common items a provider can tick as included in, or excluded from, their fee. Anything else goes in the notes. */
export const FEE_ITEMS = [
  "Airfare", "Taxi / local transport", "Hotel", "Meals", "Visa", "Launch / boat fees",
  "Port and gate pass charges", "Agency fees", "Waiting time / overtime", "Report writing",
] as const;

export type FeeTerms = { includes: string[]; excludes: string[] };

/** Ticks or unticks an item on one side; ticking it on one side takes it off the other. */
export function toggleFeeItem(terms: FeeTerms, item: string, side: "includes" | "excludes"): FeeTerms {
  const other = side === "includes" ? "excludes" : "includes";
  const on = terms[side].includes(item);
  return {
    [side]: on ? terms[side].filter(i => i !== item) : [...terms[side], item],
    [other]: terms[other].filter(i => i !== item),
  } as FeeTerms;
}

/** "Includes: Airfare, Visa. Excludes: Port charges." or null when the provider listed nothing. */
export function feeTermsText(includes: string[] | null | undefined, excludes: string[] | null | undefined): string | null {
  const parts = [];
  if (includes?.length) parts.push(`Includes: ${includes.join(", ")}.`);
  if (excludes?.length) parts.push(`Excludes: ${excludes.join(", ")}.`);
  return parts.length ? parts.join(" ") : null;
}

/** Marks an item as included, not included, or neither (null); an item is never on both sides. */
export function setFeeItem(terms: FeeTerms, item: string, side: "includes" | "excludes" | null): FeeTerms {
  const includes = terms.includes.filter(i => i !== item);
  const excludes = terms.excludes.filter(i => i !== item);
  if (side === "includes") includes.push(item);
  if (side === "excludes") excludes.push(item);
  return { includes, excludes };
}
