// Row shapes from the Navix database (see supabase/migrations).
export type Role = "client" | "provider" | "admin";

export type RequestStatus =
  | "submitted" | "quoted" | "quote_accepted" | "quote_declined" | "offered" | "nominated"
  | "approved" | "attending" | "report_under_review" | "report_released" | "completed"
  | "cancelled" | "closed";

export interface Profile {
  id: string;
  role: Role;
  full_name: string | null;
  company_id: string | null;
  phone: string | null;
  whatsapp: string | null;
}

export interface Port {
  code: string;
  country_code: string;
  country: string;
  name: string;
  name_ascii: string;
  time_zone: string | null;
  lat: number | null;
  lon: number | null;
  is_major: boolean;
}

export interface ServiceType {
  id: string;
  name: string;
  /** Migration 22: who carries out the service; missing until it is applied (then treat as surveyor). */
  provider_kind?: ProviderKind;
}

/** Provider types. The database keeps 'surveyor'; on screen it is Inspector (user's term, 4 Dec 2026). */
export type ProviderKind = "surveyor" | "service_provider";
export const KIND_LABEL: Record<ProviderKind, string> = { surveyor: "Inspector", service_provider: "Service provider" };
export const kindLabel = (k: ProviderKind | null | undefined): string => (k ? KIND_LABEL[k] : "Type not given");
/** The type that carries out a service; services from before migration 22 count as inspections. */
export const serviceKind = (s: { provider_kind?: ProviderKind | null }): ProviderKind => s.provider_kind ?? "surveyor";

export interface RequestRow {
  id: string;
  ref: string;
  client_id: string;
  vessel_name: string;
  imo: string;
  service_type_id: string;
  port_code: string;
  eta_local: string;
  etd_local: string;
  remarks: string | null;
  agent: string | null;
  status: RequestStatus;
  created_at: string;
  nominee_id: string | null;
  approve_by: string | null;
  review_by: string | null;
  deleted_at: string | null;   // set while the request is in the admin bin
  disembarked_at?: string | null;  // migration 21: when the provider left the vessel
  report_due_at?: string | null;   // migration 21: the provider's report deadline
  service_types?: { name: string } | null;
  ports?: { name: string; country: string; time_zone?: string | null; lat?: number | null; lon?: number | null } | null;
  client?: { full_name: string | null } | null;
}

export interface RequestEvent {
  id: number;
  kind: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export const STATUS_LABEL: Record<RequestStatus, string> = {
  submitted: "Submitted",
  quoted: "Quoted",
  quote_accepted: "Quote accepted",
  quote_declined: "Quote declined",
  offered: "Finding providers",
  nominated: "Nominated",
  approved: "Approved",
  attending: "Attending",
  report_under_review: "Report under review",
  report_released: "Report released",
  completed: "Completed",
  cancelled: "Cancelled",
  closed: "Closed",
};

export const CANCELLABLE: RequestStatus[] = ["submitted", "quoted", "quote_accepted", "quote_declined", "offered", "nominated"];

export type VettingStatus = "pending" | "approved" | "rejected" | "more_info";
export const CURRENCIES = ["USD", "SGD", "EUR", "INR"] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface ServiceTypeFull {
  id: string;
  name: string;
  required_documents: string[];
  reply_hours: number | null;
  approval_hours: number | null;
  review_hours: number | null;
  active: boolean;
  /** Migration 22: who carries out the service; missing until it is applied. */
  provider_kind?: ProviderKind;
  /** Migration 14; missing until it is applied. */
  report_checklist?: string[];
  /** Migration 21: hours from disembarkation to the provider's report deadline; missing until it is applied. */
  report_hours?: number;
}

export interface RateRow {
  service_type_id: string;
  currency: Currency;
  client_price: number | null;
  provider_rate: number | null;
  valid_from: string;
}

export interface ProviderRow {
  id: string;
  kind: ProviderKind | null;
  experience: string | null;
  /** The experience text admin checked; the only one clients see (migration 19). */
  client_experience?: string | null;
  vetting_status: VettingStatus;
  vetting_reason: string | null;
}

export interface ProviderListItem extends ProviderRow {
  full_name: string | null;
  email: string;
  phone: string | null;
  whatsapp: string | null;
  vetted_at: string | null;
  updated_at: string;
  port_count: number;
  service_count: number;
  document_count: number;
}

export interface ProviderDocument {
  id: string;
  provider_id: string;
  doc_type: string;
  file_path: string;
  expires_on: string | null;
  uploaded_at: string;
  /** What clients see (migration 18): null = not shared, = file_path = shared as it is, navium/... = Navium copy. */
  client_path?: string | null;
  shared_at?: string | null;
}

export const VETTING_LABEL: Record<VettingStatus, string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  more_info: "More information needed",
};
