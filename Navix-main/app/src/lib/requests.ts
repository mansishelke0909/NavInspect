import { formatMoney } from "./jobs-format";
import { cleanSearch, matchesQuery } from "./stages";
import { supabase } from "./supabase";
import type { RequestEvent, RequestRow, RequestStatus } from "./types";

// Every request column (so disembarked_at and report_due_at arrive once migration 21 is applied, and nothing
// breaks before), with the service, port and client name.
const REQUEST_FIELDS =
  "*, service_types(name), ports(name, country, time_zone, lat, lon), client:profiles!requests_client_id_fkey(full_name)";

/** Requests the caller can see, leaving out those in the admin bin. */
export async function listRequests(statuses?: RequestStatus[]): Promise<{ data: RequestRow[]; error: string | null }> {
  let q = supabase.from("requests").select(REQUEST_FIELDS).is("deleted_at", null).order("created_at", { ascending: false }).limit(200);
  if (statuses?.length) q = q.in("status", statuses);
  const { data, error } = await q;
  return { data: (data as unknown as RequestRow[]) ?? [], error: error?.message ?? null };
}

/** How many requests the caller can see in each status, for dashboard totals. */
export async function countRequests(): Promise<Partial<Record<RequestStatus, number>>> {
  const { data } = await supabase.from("requests").select("status").is("deleted_at", null);
  const counts: Partial<Record<RequestStatus, number>> = {};
  for (const r of (data as { status: RequestStatus }[]) ?? []) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}

/** Admin: requests in the bin, most recently binned first. */
export async function listBinned(): Promise<{ data: RequestRow[]; error: string | null }> {
  const { data, error } = await supabase.from("requests").select(REQUEST_FIELDS).not("deleted_at", "is", null).order("deleted_at", { ascending: false }).limit(200);
  return { data: (data as unknown as RequestRow[]) ?? [], error: error?.message ?? null };
}

/** Admin: erase a binned request for good, then remove its report files from storage. */
export async function purgeRequest(id: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("admin_purge_request", { p_request_id: id });
  if (error) return error.message;
  const files = (data as string[] | null) ?? [];
  if (files.length) {
    const { error: e } = await supabase.storage.from("reports").remove(files);
    if (e) return `The request was deleted, but its report files could not be removed from storage: ${e.message}`;
  }
  return null;
}

export async function getRequest(id: string): Promise<{ request: RequestRow | null; events: RequestEvent[]; error: string | null }> {
  const [r, e] = await Promise.all([
    supabase.from("requests").select(REQUEST_FIELDS).eq("id", id).maybeSingle(),
    supabase.from("request_events").select("id, kind, detail, created_at").eq("request_id", id).order("created_at"),
  ]);
  return {
    request: (r.data as unknown as RequestRow) ?? null,
    events: (e.data as RequestEvent[]) ?? [],
    error: r.error?.message ?? e.error?.message ?? null,
  };
}

/** "2026-11-03T06:00:00" -> "3 Nov 2026 06:00" */
export function formatLocal(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value);
  if (!m) return value;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]} ${m[4]}:${m[5]}`;
}

export function formatStamp(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const EVENT_TEXT: Record<string, string> = {
  submitted: "Request submitted",
  cancelled: "Request cancelled by client",
  quoted: "Quote sent by Navium",
  quote_accepted: "Quote accepted by client",
  quote_declined: "Quote declined by client",
  offered: "Fee requested from providers",
  provider_accepted: "A provider sent a fee",
  provider_declined: "A provider declined the enquiry",
  nominated: "Nominated by Navium",
  nominee_rejected: "Nominees rejected by client",
  approved: "Provider approved by client",
  deleted: "Moved to the bin by Navium",
  restored: "Restored from the bin",
  closed: "Request closed by Navium",
  attending: "Provider attending",
  disembarked: "Provider disembarked from the vessel",
  report_due_changed: "Report deadline changed",
  report_revised: "Navium released a revised report",
  report_submitted: "Report submitted to Navium",
  report_returned: "Report returned to provider",
  report_released: "Report released to client",
  completed: "Job completed",
  rated: "Client rated the job",
  invoice_not_invoiced: "Invoice status reset",
  invoice_invoiced: "Client invoiced",
  invoice_paid: "Client invoice paid",
};
export function describeEvent(e: RequestEvent): string {
  const base = EVENT_TEXT[e.kind] ?? e.kind.replace(/_/g, " ");
  const d = e.detail ?? {};
  if (e.kind === "quoted" && d.currency && d.amount != null) return `${base}: ${formatMoney(String(d.currency), d.amount as number)}`;
  if (e.kind === "offered" && typeof d.providers === "number") return `${base} (${d.providers})`;
  if (e.kind === "nominated" && Array.isArray(d.providers)) return `${base}: ${d.providers.length} provider${d.providers.length === 1 ? "" : "s"}`;
  if (e.kind === "provider_accepted" && d.currency && d.amount != null) return `${base}: ${formatMoney(String(d.currency), d.amount as number)}`;
  if (e.kind === "disembarked" && typeof d.at === "string") return `${base} at ${formatStamp(d.at)}${d.by === "navium" ? " (recorded by Navium)" : ""}`;
  if (e.kind === "report_due_changed" && typeof d.due === "string") return `${base}: due by ${formatStamp(d.due)}${typeof d.reason === "string" && d.reason ? ` (${d.reason})` : ""}`;
  if (e.kind.startsWith("invoice_") && typeof d.ref === "string" && d.ref) return `${base}: ${d.ref}`;
  if ((e.kind === "closed" || e.kind === "deleted" || e.kind === "nominee_rejected" || e.kind === "report_returned") && typeof (d.reason ?? d.comment) === "string" && (d.reason ?? d.comment)) return `${base}: ${String(d.reason ?? d.comment)}`;
  return base;
}

/**
 * Requests matching a search, newest first: by reference, vessel name, IMO number or port code in the database,
 * plus port, service and client names among the latest 200. The caller's access rules still apply.
 */
export async function searchRequests(query: string): Promise<{ data: RequestRow[]; error: string | null }> {
  const q = cleanSearch(query);
  if (!q) return { data: [], error: null };
  const like = `%${q}%`;
  const [byField, recent] = await Promise.all([
    supabase.from("requests").select(REQUEST_FIELDS).is("deleted_at", null)
      .or(`ref.ilike.${like},vessel_name.ilike.${like},imo.ilike.${like},port_code.ilike.${like}`)
      .order("created_at", { ascending: false }).limit(50),
    listRequests(),
  ]);
  const found = new Map<string, RequestRow>();
  for (const r of (byField.data as unknown as RequestRow[]) ?? []) found.set(r.id, r);
  for (const r of recent.data) {
    if (!found.has(r.id) && matchesQuery([r.ref, r.vessel_name, r.imo, r.port_code, r.ports?.name, r.ports?.country, r.service_types?.name, r.client?.full_name], q)) found.set(r.id, r);
  }
  return { data: [...found.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)), error: byField.error?.message ?? recent.error };
}
