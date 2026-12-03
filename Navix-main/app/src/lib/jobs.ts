// Fee requests to providers, provider fees, quotes, nomination of one or more providers, client approval.
// Every change goes through a database function that checks the role and the request's status.
import { feelDone } from "./haptics";
import { supabase } from "./supabase";
import type { UnmatchedRow } from "./jobs-format";
import type { PastQuote } from "./stages";
import type { Currency, RequestStatus } from "./types";

export interface Quote {
  id: string;
  currency: Currency;
  amount: number;
  sent_at: string;
  decision: "accepted" | "declined" | null;
  decided_at: string | null;
  includes?: string[];         // what the quote covers, and what it does not (migration 12)
  excludes?: string[];
  notes?: string | null;
}

export interface MatchRow {
  provider_id: string;
  full_name: string | null;
  kind: string | null;
  matched_port: string;
  matched_port_name: string;
  distance_nm: number;
  exact: boolean;
  missing_documents: string[];
  avg_rating: number | null;
  rating_count: number;
  offer_reply: OfferReply | null;
}

export type OfferReply = "awaiting" | "accepted" | "declined";

export interface AdminOffer {
  offer_id: string;
  provider_id: string;
  full_name: string | null;
  currency: Currency | null;   // the provider's fee, once they send it
  amount: number | null;
  fee_includes: string[];      // what the provider says the fee covers
  fee_excludes: string[];      // and what it does not
  fee_notes: string | null;
  reply: OfferReply;
  reply_by: string | null;
  replied_at: string | null;
  rejected_by_client: boolean;
  rejection_reason: string | null;
  avg_rating: number | null;
  nominated_at: string | null;
}

export interface Nominee {
  provider_id: string;
  full_name: string | null;
  kind: string | null;
  experience: string | null;
  /** `path` is the file Navium shared with clients (migration 18); null or missing: name only. */
  documents: { id?: string; type: string; expires_on: string | null; path?: string | null }[];
  avg_rating: number | null;
  rating_count: number;
  /** Always empty from migration 18: clients never see a provider's contact details. */
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
}

export type JobStatus = "awaiting" | "accepted" | "declined" | "expired" | "nominated" | "confirmed" | "not_selected" | "cancelled";

export interface ProviderJob {
  offer_id: string;
  request_id: string;
  ref: string;
  service: string;
  port_code: string;
  port_name: string;
  port_country: string;
  eta_local: string;
  etd_local: string;
  currency: Currency | null;   // the provider's own fee, once sent
  amount: number | null;
  fee_includes: string[];
  fee_excludes: string[];
  fee_notes: string | null;
  reply: OfferReply;
  reply_by: string | null;
  reply_window_closed: boolean;
  request_status: RequestStatus;
  my_status: JobStatus;
  vessel_name: string | null;
  imo: string | null;
  remarks: string | null;
  agent: string | null;
  client_name: string | null;
  client_company: string | null;
  client_email: string | null;
  client_phone: string | null;
  client_whatsapp: string | null;
}

export const JOB_LABEL: Record<JobStatus, string> = {
  awaiting: "Fee needed",
  accepted: "Fee sent",
  declined: "You declined",
  expired: "Reply window closed",
  nominated: "Nominated, waiting for client",
  confirmed: "Confirmed",
  not_selected: "Not selected",
  cancelled: "Cancelled",
};

export const REPLY_LABEL: Record<OfferReply, string> = { awaiting: "Waiting for fee", accepted: "Fee received", declined: "Declined" };

/** Run a database action and return its error message, or null when it worked. */
export async function act(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc(fn, args);
  feelDone(!error);
  return error ? error.message : null;
}

export async function listQuotes(requestId: string): Promise<Quote[]> {
  const { data } = await supabase.from("quotes").select("*").eq("request_id", requestId).order("sent_at", { ascending: false });
  return (data as Quote[]) ?? [];
}

export async function currentRate(serviceTypeId: string, currency: Currency): Promise<{ client_price: number | null; provider_rate: number | null } | null> {
  const { data } = await supabase.rpc("current_rate", { p_service_type_id: serviceTypeId, p_currency: currency });
  const row = (data as { client_price: number | null; provider_rate: number | null }[] | null)?.[0];
  return row ?? null;
}

/** Admin: earlier quotes for the same service in one currency, newest first, with their port (for the quote helper). */
export async function pastQuotes(serviceTypeId: string, currency: Currency, excludeRequestId: string): Promise<PastQuote[]> {
  const { data } = await supabase.from("quotes")
    .select("amount, currency, decision, sent_at, requests!inner(service_type_id, port_code)")
    .eq("currency", currency).eq("requests.service_type_id", serviceTypeId).neq("request_id", excludeRequestId).not("decision", "is", null)
    .order("sent_at", { ascending: false }).limit(100);
  type Row = { amount: number; currency: string; decision: "accepted" | "declined"; sent_at: string; requests: { port_code: string } | { port_code: string }[] | null };
  return ((data as Row[] | null) ?? []).map(r => {
    const req = Array.isArray(r.requests) ? r.requests[0] : r.requests;
    return { amount: r.amount, currency: r.currency, decision: r.decision, sent_at: r.sent_at, port_code: req?.port_code ?? "" };
  });
}

export async function matchProviders(requestId: string): Promise<{ data: MatchRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc("match_providers", { p_request_id: requestId });
  return { data: (data as MatchRow[]) ?? [], error: error?.message ?? null };
}

/** Providers who cover the port or a port within 1,000 nm but were left out of matching (migration 13). */
export async function unmatchedProviders(requestId: string): Promise<{ data: UnmatchedRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc("admin_unmatched_providers", { p_request_id: requestId });
  return { data: (data as UnmatchedRow[]) ?? [], error: error?.message ?? null };
}

export async function requestOffers(requestId: string): Promise<AdminOffer[]> {
  const { data } = await supabase.rpc("admin_request_offers", { p_request_id: requestId });
  return (data as AdminOffer[]) ?? [];
}

/** The nominees the client is choosing from, or, once approved, the one provider. Never contact details. */
export async function clientNominees(requestId: string): Promise<Nominee[]> {
  const { data } = await supabase.rpc("client_nominee", { p_request_id: requestId });
  return (data as Nominee[] | null) ?? [];
}

export async function providerJobs(): Promise<{ data: ProviderJob[]; error: string | null }> {
  const { data, error } = await supabase.rpc("provider_jobs");
  return { data: (data as ProviderJob[]) ?? [], error: error?.message ?? null };
}

/** A confirmed job's disembarkation and report deadline (migration 21). */
export interface JobClock { request_id: string; disembarked_at: string | null; report_due_at: string | null; report_hours: number | null }

/**
 * The provider's report clocks, by request id. `available` is false until migration 21 is applied, and the app
 * then hides the disembarkation step.
 */
export async function providerReportClocks(): Promise<{ clocks: Record<string, JobClock>; available: boolean }> {
  const { data, error } = await supabase.rpc("provider_report_clocks");
  if (error) return { clocks: {}, available: false };
  return { clocks: Object.fromEntries(((data as JobClock[]) ?? []).map(c => [c.request_id, c])), available: true };
}

export { formatMoney, timeLeft, newOfferIds, describeDistance, feeText, lowestFees, nominatableIds, FEE_ITEMS, toggleFeeItem, setFeeItem, feeTermsText, unmatchedReasons, describeUnmatchedPort, type FeeTerms, type UnmatchedRow } from "./jobs-format";
