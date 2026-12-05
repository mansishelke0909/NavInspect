import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { Text } from "react-native";
import { Body, Button, Card, Choice, ErrorText, Field, Heading, Loading, NavCard, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { serviceKind, type ProviderKind, type ServiceTypeFull } from "@/lib/types";

const GROUPS: { kind: ProviderKind; title: string; button: string }[] = [
  { kind: "surveyor", title: "Inspections · carried out by inspectors", button: "Inspectors" },
  { kind: "service_provider", title: "Services · carried out by service providers", button: "Service providers" },
];

export default function Services() {
  const [rows, setRows] = useState<ServiceTypeFull[] | null>(null);
  const [rateCounts, setRateCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [newKind, setNewKind] = useState<ProviderKind>("surveyor");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([
      supabase.from("service_types").select("*").order("name"), // * so provider_kind (migration 22) comes when applied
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
    // Before migration 22 the column is missing, so the type is only sent when the list has it.
    const hasKind = rows?.some(r => r.provider_kind !== undefined);
    const { data, error: e } = await supabase.from("service_types").insert(hasKind ? { name: n, provider_kind: newKind } : { name: n }).select("id").single();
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
  const paused = rows.filter(r => !r.active);
  const hasKind = rows.some(r => r.provider_kind !== undefined);
  const open = (s: ServiceTypeFull) => router.push({ pathname: "/admin/service/[id]", params: { id: s.id } });

  return (
    <Screen>
      <Heading>Services</Heading>
      <Body muted>Each inspection or service has its own required provider documents, time limits and rate card. Inspections go to inspectors, services to service providers.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {(hasKind ? GROUPS : [{ kind: "surveyor" as ProviderKind, title: "Offered to clients", button: "" }]).map(g => {
        const list = rows.filter(r => r.active && (!hasKind || serviceKind(r) === g.kind));
        return [
          <SectionTitle key={g.kind}>{g.title} ({list.length})</SectionTitle>,
          ...list.map(s => <NavCard key={s.id} title={s.name} detail={summary(s)} onPress={() => open(s)} />),
        ];
      })}
      {paused.length ? <SectionTitle>Paused</SectionTitle> : null}
      {paused.map(s => (
        <NavCard key={s.id} title={s.name} detail={(hasKind ? (serviceKind(s) === "surveyor" ? "Inspectors · " : "Service providers · ") : "") + summary(s)} badge="Paused" onPress={() => open(s)} />
      ))}
      <SectionTitle>Add a service</SectionTitle>
      <Card>
        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Cargo hold inspection" />
        {hasKind ? (
          <>
            <Text style={styles.label}>Carried out by</Text>
            <Row>{GROUPS.map(g => <Choice key={g.kind} label={g.button} selected={newKind === g.kind} onPress={() => setNewKind(g.kind)} />)}</Row>
          </>
        ) : null}
        <Button label="Add service" onPress={add} busy={busy} />
      </Card>
    </Screen>
  );
}
