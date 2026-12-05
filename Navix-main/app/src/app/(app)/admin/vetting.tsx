import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Tap } from "@/components/motion";
import { router, useFocusEffect } from "expo-router";
import { Badge, EmptyState, ErrorText, Grid, Heading, initials, Loading, Screen, StatTile, styles, VettingChip } from "@/components/ui";
import { tidyNaviumCopies } from "@/lib/providers";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { VETTING_LABEL, type ProviderListItem, type VettingStatus } from "@/lib/types";

const FILTERS: { label: string; tone: "warn" | "info" | "good" | "bad"; statuses: VettingStatus[] }[] = [
  { label: "To review", tone: "warn", statuses: ["pending"] },
  { label: "Waiting on provider", tone: "info", statuses: ["more_info"] },
  { label: "Approved", tone: "good", statuses: ["approved"] },
  { label: "Rejected", tone: "bad", statuses: ["rejected"] },
];

export default function Vetting() {
  const [rows, setRows] = useState<ProviderListItem[] | null>(null);
  const [filter, setFilter] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    tidyNaviumCopies();   // removes Navium copies of documents the providers have since replaced
    supabase.rpc("admin_list_providers").then(({ data, error: e }) => {
      setRows((data as ProviderListItem[]) ?? []); setError(e?.message ?? null);
    });
  }, []));

  if (!rows) return <Loading />;
  const shown = rows.filter(r => FILTERS[filter].statuses.includes(r.vetting_status));
  const count = (i: number) => rows.filter(r => FILTERS[i].statuses.includes(r.vetting_status)).length;

  return (
    <Screen wide>
      <Heading>Provider vetting</Heading>
      <View accessibilityRole="tablist"><Grid min={150}>
        {FILTERS.map((f, i) => <StatTile key={f.label} label={f.label} tone={f.tone} value={count(i)} selected={i === filter} onPress={() => setFilter(i)} />)}
      </Grid></View>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {shown.length ? <Grid min={320}>{shown.map(p => (
        <Tap key={p.id} onPress={() => router.push({ pathname: "/admin/provider/[id]", params: { id: p.id } })} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
          <View style={styles.row}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 }}>
              <Badge text={initials(p.full_name ?? p.email)} size={36} />
              <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{p.full_name ?? p.email}</Text>
            </View>
            <VettingChip status={p.vetting_status} label={VETTING_LABEL[p.vetting_status]} />
          </View>
          <Text style={{ color: colors.muted }}>{p.email}{p.kind ? ` · ${p.kind === "surveyor" ? "Inspector" : "Service provider"}` : ""}</Text>
          <Text style={{ color: colors.muted }}>{p.service_count} services · {p.port_count} ports · {p.document_count} documents</Text>
        </Tap>
      ))}</Grid> : <EmptyState title="Nobody here" text="No providers in this group." />}
    </Screen>
  );
}
