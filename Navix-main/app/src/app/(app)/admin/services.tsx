import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { Body, Button, Card, ErrorText, Field, Heading, Loading, NavCard, Screen, SectionTitle } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { ServiceTypeFull } from "@/lib/types";

export default function Services() {
  const [rows, setRows] = useState<ServiceTypeFull[] | null>(null);
  const [rateCounts, setRateCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([
      supabase.from("service_types").select("id, name, required_documents, reply_hours, approval_hours, review_hours, active").order("name"),
      supabase.from("rate_card").select("service_type_id, currency"),
    ]);
    setRows((s.data as ServiceTypeFull[]) ?? []);
    const counts: Record<string, Set<string>> = {};
    for (const x of (r.data as { service_type_id: string; currency: string }[]) ?? []) {
      (counts[x.service_type_id] ??= new Set()).add(x.currency);
    }
    setRateCounts(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v.size])));
    setError(s.error?.message ?? r.error?.message ?? null);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function add() {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) { setError("Enter the name of the inspection or service."); return; }
    setBusy(true);
    const { data, error: e } = await supabase.from("service_types").insert({ name: n }).select("id").single();
    setBusy(false);
    if (e) { setError(/duplicate|unique/i.test(e.message) ? `"${n}" already exists.` : e.message); return; }
    setName(""); setError(null);
    router.push({ pathname: "/admin/service/[id]", params: { id: (data as { id: string }).id } });
  }

  if (!rows) return <Loading />;
  const summary = (s: ServiceTypeFull) => {
    const hours = [s.reply_hours, s.approval_hours, s.review_hours].filter(h => h != null).length;
    return [
      `${s.required_documents.length} required document${s.required_documents.length === 1 ? "" : "s"}`,
      `${hours} of 3 time limits set`,
      `rates in ${rateCounts[s.id] ?? 0} of 4 currencies`,
    ].join(" · ");
  };
  const active = rows.filter(r => r.active);
  const paused = rows.filter(r => !r.active);

  return (
    <Screen>
      <Heading>Services</Heading>
      <Body muted>Each inspection or service has its own required provider documents, time limits and rate card.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <SectionTitle>Offered to clients</SectionTitle>
      {active.map(s => (
        <NavCard key={s.id} title={s.name} detail={summary(s)} onPress={() => router.push({ pathname: "/admin/service/[id]", params: { id: s.id } })} />
      ))}
      {paused.length ? <SectionTitle>Paused</SectionTitle> : null}
      {paused.map(s => (
        <NavCard key={s.id} title={s.name} detail={summary(s)} badge="Paused" onPress={() => router.push({ pathname: "/admin/service/[id]", params: { id: s.id } })} />
      ))}
      <SectionTitle>Add a service</SectionTitle>
      <Card>
        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Cargo hold inspection" />
        <Button label="Add service" onPress={add} busy={busy} />
      </Card>
    </Screen>
  );
}
