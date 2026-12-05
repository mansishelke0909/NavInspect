// Benchmark chart data. None of it is in the app: the benchmark server reads the report files in
// benchmark-reports/<category>, rebuilds the data when a file is added, changed or removed, and
// sends it here (admins only). See benchmark-reports/README.md.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";

export const BENCHMARK_API = process.env.EXPO_PUBLIC_BENCHMARK_API ?? "http://localhost:4001";

export type BenchmarkCategory = "PSC" | "SIRE" | "RightShip";

export type PscRow = { fields: string[]; deficiency: string; action: string };
export type SireRow = { fields: string[]; observation: string; count: number };
export type RightShipRow = { fields: string[]; finding: string; recommendation: string };
export type RightShipData = { rows: RightShipRow[]; questions: Record<string, string> };

type Raw = { rows: string[][]; questions?: Record<string, string> };

export const toPsc = (d: Raw): PscRow[] =>
  d.rows.map(([vessel, category, risk, status, type, date, deficiency, action]) => ({ fields: [vessel, category, risk, status, type, date], deficiency, action }));

export const toSire = (d: Raw): SireRow[] =>
  d.rows.map(([seg, qt, ch, cviq, tool, soc, noc, observation]) => ({ fields: [seg, qt, ch, cviq, tool, soc, noc], observation, count: 1 }));

export const toRightShip = (d: Raw): RightShipData => ({
  rows: d.rows.map(([vessel, section, question, risk, status, type, date, place, finding, recommendation]) => ({ fields: [vessel, section, question, risk, status, type, date, place], finding, recommendation })),
  questions: d.questions ?? {},
});

/** Loads one category's chart data from the benchmark server. */
export function useBenchmarkData<T>(category: BenchmarkCategory, convert: (d: Raw) => T) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!token) return;
    if (timer.current) clearTimeout(timer.current);
    if (!quiet) { setLoading(true); setError(null); }
    try {
      const res = await fetch(`${BENCHMARK_API}/api/benchmark/data?category=${category}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `The benchmark server answered ${res.status}.`);
      setData(convert(body as Raw));
      setError(null);
      // The server answered with the last data while it reads changed reports: check back shortly.
      if (res.headers.get("X-Benchmark-Updating") === "1") timer.current = setTimeout(() => load(true), 5000);
    } catch (e) {
      if (quiet) return; // keep showing the data we have
      setError(e instanceof TypeError
        ? "The benchmark server is not running. In the app folder run: npm run benchmark-server"
        : (e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, token]);

  useEffect(() => {
    load();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [load]);
  return { data, error, loading, reload: () => load() };
}
