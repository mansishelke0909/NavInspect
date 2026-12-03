// Phase 4: reports, review and release, client invoice status, ratings.
import { Linking, Platform } from "react-native";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import type { DocumentPickerAsset } from "expo-document-picker";
import { safeFileName } from "./checks";
import { act } from "./jobs";
import { supabase } from "./supabase";
import type { Currency, RequestStatus } from "./types";

export const REPORTS_BUCKET = "reports";

export type ReportStatus = "under_review" | "returned" | "released";
export type InvoiceStatus = "not_invoiced" | "invoiced" | "paid";

export interface ReportRow {
  id: string;
  request_id: string;
  file_path: string;
  status: ReportStatus;
  admin_comment: string | null;
  provider_note: string | null;
  released_file_path: string | null;
  release_note: string | null;
  /** Checklist items Navium ticked at release (migration 14). */
  checked_items?: string[];
  uploaded_at: string;
  reviewed_at: string | null;
}

export interface ClientReport { report_id: string; file_path: string; released_at: string; release_note: string | null; checked_items?: string[] }

export interface Billing {
  request_id: string;
  client_invoice_status: InvoiceStatus;
  client_invoice_ref: string | null;
  client_invoiced_at: string | null;
  client_paid_at: string | null;
}

export interface BillingItem {
  request_id: string;
  ref: string;
  vessel_name: string;
  client_name: string | null;
  service: string;
  request_status: RequestStatus;
  quote_currency: Currency | null;
  quote_amount: number | null;
  invoice_status: InvoiceStatus;
  invoice_ref: string | null;
  invoiced_at: string | null;
  paid_at: string | null;
}

export const REPORT_LABEL: Record<ReportStatus, string> = { under_review: "Under review by Navium", returned: "Returned for changes", released: "Released to client" };
export const INVOICE_LABEL: Record<InvoiceStatus, string> = { not_invoiced: "Not invoiced", invoiced: "Invoiced", paid: "Paid" };

/** Reports on a request: admin gets every version with notes; a provider gets their own. */
export async function listReports(requestId: string, asAdmin: boolean): Promise<ReportRow[]> {
  if (asAdmin) {
    const { data } = await supabase.rpc("admin_request_reports", { p_request_id: requestId });
    return (data as ReportRow[]) ?? [];
  }
  const { data } = await supabase.from("reports")
    .select("id, request_id, file_path, status, admin_comment, provider_note, released_file_path, release_note, uploaded_at, reviewed_at")
    .eq("request_id", requestId).order("uploaded_at", { ascending: false });
  return (data as ReportRow[]) ?? [];
}

export async function clientReports(requestId: string): Promise<ClientReport[]> {
  const { data } = await supabase.rpc("client_reports", { p_request_id: requestId });
  return (data as ClientReport[]) ?? [];
}

export async function getBilling(requestId: string): Promise<Billing | null> {
  const { data } = await supabase.from("billing").select("request_id, client_invoice_status, client_invoice_ref, client_invoiced_at, client_paid_at").eq("request_id", requestId).maybeSingle();
  return (data as Billing | null) ?? null;
}

export async function billingList(): Promise<{ data: BillingItem[]; error: string | null }> {
  const { data, error } = await supabase.rpc("admin_billing_list");
  return { data: (data as BillingItem[]) ?? [], error: error?.message ?? null };
}

export async function myRating(): Promise<{ avg_rating: number | null; rating_count: number } | null> {
  const { data } = await supabase.rpc("provider_rating_summary");
  return (data as { avg_rating: number | null; rating_count: number }[] | null)?.[0] ?? null;
}

async function uploadFile(path: string, asset: DocumentPickerAsset): Promise<string | null> {
  const body = Platform.OS === "web" && asset.file ? asset.file : await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from(REPORTS_BUCKET).upload(path, body, { contentType: "application/pdf", upsert: false });
  return up.error ? up.error.message : null;
}

/** Provider: upload the PDF into this job's folder, then submit it for Navium's review. */
export async function submitReport(requestId: string, providerId: string, asset: DocumentPickerAsset, note: string): Promise<string | null> {
  const path = `${requestId}/${providerId}/${Date.now()}-${safeFileName(asset.name)}`;
  const upErr = await uploadFile(path, asset);
  if (upErr) return upErr;
  const e = await act("provider_submit_report", { p_request_id: requestId, p_file_path: path, p_note: note.trim() || null });
  if (e) await supabase.storage.from(REPORTS_BUCKET).remove([path]);
  return e;
}

/**
 * Admin: release a report, optionally replacing it with a revised PDF that Navium uploads, with the checklist items
 * ticked. Ticks are sent only when there are some, so release keeps working before migration 14 is applied.
 */
export async function releaseReport(report: ReportRow, revised: DocumentPickerAsset | null, note: string, checked: string[] = []): Promise<string | null> {
  let revisedPath: string | null = null;
  if (revised) {
    revisedPath = `${report.request_id}/navium/${Date.now()}-${safeFileName(revised.name)}`;
    const upErr = await uploadFile(revisedPath, revised);
    if (upErr) return upErr;
  }
  return act("admin_release_report", { p_report_id: report.id, p_revised_path: revisedPath, p_note: note.trim() || null, ...(checked.length ? { p_checked: checked } : {}) });
}

/**
 * Admin: replace the copy the client sees of a released report with an edited PDF (migration 21). The provider's
 * file and earlier Navium copies stay in storage; the client is told a revised report is ready.
 */
export async function replaceReleasedReport(report: ReportRow, edited: DocumentPickerAsset, note: string | null): Promise<string | null> {
  const path = `${report.request_id}/navium/${Date.now()}-${safeFileName(edited.name)}`;
  const upErr = await uploadFile(path, edited);
  if (upErr) return upErr;
  return act("admin_replace_released_report", { p_report_id: report.id, p_path: path, p_note: note === null ? null : note.trim() });
}

/** The provider's report window for a service, in hours; null before migration 21 is applied. */
export async function serviceReportHours(serviceTypeId: string): Promise<number | null> {
  const { data } = await supabase.from("service_types").select("*").eq("id", serviceTypeId).maybeSingle();
  const h = (data as { report_hours?: number } | null)?.report_hours;
  return typeof h === "number" ? h : null;
}

/** The report checklist admin set on a service; empty when none is set or migration 14 is not applied yet. */
export async function reportChecklist(serviceTypeId: string): Promise<string[]> {
  const { data } = await supabase.from("service_types").select("*").eq("id", serviceTypeId).maybeSingle();
  const list = (data as { report_checklist?: string[] } | null)?.report_checklist;
  return Array.isArray(list) ? list : [];
}

/** A link to a report file that works for 5 minutes. */
export async function reportLink(path: string): Promise<{ url: string | null; error: string | null }> {
  const { data, error } = await supabase.storage.from(REPORTS_BUCKET).createSignedUrl(path, 300);
  return data ? { url: data.signedUrl, error: null } : { url: null, error: error?.message ?? "Could not open the report." };
}

/**
 * Saves a copy of a report file on this device, to edit outside the app (for example in a PDF editor). The file
 * name is the uploaded name without the app's time prefix. On phones the system browser downloads it.
 */
export async function downloadReport(path: string): Promise<string | null> {
  const name = path.split("/").pop()?.replace(/^\d+-/, "") || "report.pdf";
  const { data, error } = await supabase.storage.from(REPORTS_BUCKET).createSignedUrl(path, 300, { download: name });
  if (!data) return error?.message ?? "Could not download the report.";
  if (Platform.OS === "web" && typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = data.signedUrl; a.download = name; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    return null;
  }
  await Linking.openURL(data.signedUrl);
  return null;
}

// The viewer's title and notes are kept in this tab, not in the address, so a link made by someone else
// cannot put their own words beside a genuine report.
const reportInfoKey = (path: string) => `navinspect.report.${path}`;
const reportInfoCache = new Map<string, { title: string; notes: string }>();

function rememberReportInfo(path: string, info: { title: string; notes: string }) {
  reportInfoCache.set(path, info);
  try { globalThis.sessionStorage?.setItem(reportInfoKey(path), JSON.stringify(info)); } catch { /* private mode */ }
}

/** The title and notes the app opened this report with; empty when the viewer was opened from a link. */
export function reportInfo(path: string): { title: string; notes: string } {
  const cached = reportInfoCache.get(path);
  if (cached) return cached;
  try {
    const saved = JSON.parse(globalThis.sessionStorage?.getItem(reportInfoKey(path)) ?? "null") as { title?: unknown; notes?: unknown } | null;
    if (saved && typeof saved.title === "string" && typeof saved.notes === "string") return { title: saved.title, notes: saved.notes };
  } catch { /* nothing saved */ }
  return { title: "Report", notes: "" };
}

/**
 * Shows a report inside the app. On the web it opens the report viewer screen, with the PDF beside its notes; on
 * phones it opens the PDF in the in-app browser, which returns to NavInspect when closed.
 */
export async function openReport(path: string, info?: { title?: string; notes?: string }): Promise<string | null> {
  if (Platform.OS === "web") {
    rememberReportInfo(path, { title: info?.title ?? "Report", notes: info?.notes ?? "" });
    router.push({ pathname: "/report", params: { path } });
    return null;
  }
  const { url, error } = await reportLink(path);
  if (!url) return error;
  await WebBrowser.openBrowserAsync(url, { controlsColor: "#FFFFFF", toolbarColor: "#061B31" });
  return null;
}
