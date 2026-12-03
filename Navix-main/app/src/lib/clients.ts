import { supabase } from "./supabase";
import type { RequestRow } from "./types";

/** One registered client, as admin_list_clients returns it (migration 20). */
export interface ClientListItem {
  id: string;
  full_name: string | null;
  email: string;
  phone: string | null;
  whatsapp: string | null;
  company: string | null;
  registered_at: string;
  last_sign_in_at: string | null;
  email_confirmed: boolean;
  request_count: number;
  open_count: number;
  last_request_at: string | null;
}

const NEEDS_MIGRATION = "Listing clients needs database migration 20 on Supabase.";
const missing = (m: string) => /function|schema cache/i.test(m);

/** Admin: every registered client that is not deleted, newest first. */
export async function listClients(): Promise<{ data: ClientListItem[]; error: string | null }> {
  const { data, error } = await supabase.rpc("admin_list_clients");
  if (error) return { data: [], error: missing(error.message) ? NEEDS_MIGRATION : error.message };
  return { data: (data as ClientListItem[]) ?? [], error: null };
}

/** Admin: one client's requests (not in the bin), newest first. */
export async function listClientRequests(clientId: string): Promise<{ data: RequestRow[]; error: string | null }> {
  const { data, error } = await supabase.from("requests")
    .select("*, service_types(name), ports(name, country, time_zone, lat, lon)")
    .eq("client_id", clientId).is("deleted_at", null).order("created_at", { ascending: false }).limit(200);
  return { data: (data as unknown as RequestRow[]) ?? [], error: error?.message ?? null };
}

/** Admin: deletes a client and their sign-in. Returns the refs of requests it closed, or an error message. */
export async function adminDeleteClient(id: string): Promise<{ closed: string[]; error: string | null }> {
  const { data, error } = await supabase.rpc("admin_delete_client", { p_client_id: id });
  if (error) return { closed: [], error: missing(error.message) ? "Deleting clients needs database migration 20 on Supabase." : error.message };
  return { closed: (data as string[] | null) ?? [], error: null };
}
