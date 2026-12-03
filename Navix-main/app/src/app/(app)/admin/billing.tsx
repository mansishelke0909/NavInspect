import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Tap } from "@/components/motion";
import { router, useFocusEffect } from "expo-router";
import { Body, EmptyState, ErrorText, Grid, Loading, Screen, StatTile, StatusChip, styles } from "@/components/ui";
import { formatMoney } from "@/lib/jobs";
import { billingList, INVOICE_LABEL, type BillingItem, type InvoiceStatus } from "@/lib/reports";
import { colors } from "@/lib/theme";

const FILTERS: { label: string; tone: "warn" | "info" | "good" | "brass"; match: (s: InvoiceStatus) => boolean }[] = [
  { label: "To invoice", tone: "warn", match: s => s === "not_invoiced" },
  { label: "Awaiting payment", tone: "info", match: s => s === "invoiced" },
  { label: "Paid", tone: "good", match: s => s === "paid" },
  { label: "All", tone: "brass", match: () => true },
];

export default function BillingScreen() {
  const [rows, setRows] = useState<BillingItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState(0);
  useFocusEffect(useCallback(() => { billingList().then(r => { setRows(r.data); setError(r.error); }); }, []));
  if (!rows && !error) return <Loading />;
  const shown = (rows ?? []).filter(r => FILTERS[filter].match(r.invoice_status));
  return (
    <Screen wide>
      <Body muted>Every job the client approved, with the quoted price and the status of Navium's invoice to the client. Open a job to update its invoice status.</Body>
      <View accessibilityRole="tablist"><Grid min={150}>
        {FILTERS.map((f, i) => <StatTile key={f.label} label={f.label} tone={f.tone} value={(rows ?? []).filter(r => f.match(r.invoice_status)).length} selected={i === filter} onPress={() => setFilter(i)} />)}
      </Grid></View>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {shown.length ? <Grid min={320}>{shown.map(r => (
        <Tap key={r.request_id} onPress={() => router.push({ pathname: "/requests/[id]", params: { id: r.request_id } })} accessibilityRole="button" accessibilityLabel={`${r.ref} ${r.vessel_name}`}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
          <View style={styles.row}>
            <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{r.vessel_name}</Text>
            <StatusChip status={r.request_status} />
          </View>
          <Text style={{ color: colors.muted }}>{r.ref} · {r.service} · {r.client_name ?? "Client"}</Text>
          <View style={styles.row}>
            <Text style={{ fontWeight: "600", color: colors.navy }}>{r.quote_currency && r.quote_amount != null ? formatMoney(r.quote_currency, r.quote_amount) : "No accepted quote"}</Text>
            <Text style={{ fontWeight: "600", color: r.invoice_status === "paid" ? colors.good : r.invoice_status === "invoiced" ? colors.warn : colors.ink }}>
              {INVOICE_LABEL[r.invoice_status]}{r.invoice_ref ? ` · ${r.invoice_ref}` : ""}
            </Text>
          </View>
        </Tap>
      ))}</Grid> : <EmptyState title="Nothing here" text="No jobs in this group." />}
    </Screen>
  );
}
