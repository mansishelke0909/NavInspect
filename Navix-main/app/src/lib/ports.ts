import { supabase } from "./supabase";
import { chunk } from "./port-countries";
import type { Port } from "./types";

// Supabase returns at most 1,000 rows per call, and some countries have more ports than that.
const PAGE = 1000;

/** Fetches every row of a query, a page at a time. `page` builds the query for one range. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { data: out, error: error.message };
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return { data: out, error: null };
  }
}

/** Every UN/LOCODE port in one country. */
export function loadCountryPorts(countryCode: string) {
  return fetchAll<Port>((from, to) => supabase.from("ports")
    .select("code, country_code, country, name, name_ascii, time_zone, lat, lon, is_major")
    .eq("country_code", countryCode).order("code").range(from, to));
}

/** Adds ports to a provider's coverage. Ports already covered are skipped. */
export async function addProviderPorts(providerId: string, codes: string[]): Promise<string | null> {
  for (const part of chunk(codes, 500)) {
    const { error } = await supabase.from("provider_ports")
      .upsert(part.map(port_code => ({ provider_id: providerId, port_code })), { onConflict: "provider_id,port_code", ignoreDuplicates: true });
    if (error) return error.message;
  }
  return null;
}

/** Removes ports from a provider's coverage. */
export async function removeProviderPorts(providerId: string, codes: string[]): Promise<string | null> {
  for (const part of chunk(codes, 200)) {
    const { error } = await supabase.from("provider_ports").delete().eq("provider_id", providerId).in("port_code", part);
    if (error) return error.message;
  }
  return null;
}

/** Removes every port in one country from a provider's coverage. */
export async function removeProviderCountry(providerId: string, countryCode: string): Promise<string | null> {
  const { error } = await supabase.from("provider_ports").delete().eq("provider_id", providerId).like("port_code", `${countryCode}%`);
  return error?.message ?? null;
}
