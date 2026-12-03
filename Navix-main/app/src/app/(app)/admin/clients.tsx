import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Tap } from "@/components/motion";
import { Badge, Body, EmptyState, ErrorText, Field, Grid, Heading, initials, Loading, Screen, StatTile, styles } from "@/components/ui";
import { listClients, type ClientListItem } from "@/lib/clients";
import { formatStamp } from "@/lib/requests";
import { matchesQuery } from "@/lib/stages";
import { colors } from "@/lib/theme";

const FILTERS: { label: string; tone: "info" | "warn" | "good"; keep: (c: ClientListItem) => boolean }[] = [
  { label: "All clients", tone: "info", keep: () => true },
  { label: "With open requests", tone: "warn", keep: c => c.open_count > 0 },
  { label: "No requests yet", tone: "good", keep: c => c.request_count === 0 },
];

export default function Clients() {
  const [rows, setRows] = useState<ClientListItem[] | null>(null);
  const [filter, setFilter] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    listClients().then(r => { setRows(r.data); setError(r.error); });
  }, []));

  if (!rows) return <Loading />;
  const shown = rows
    .filter(FILTERS[filter].keep)
    .filter(c => !query.trim() || matchesQuery([c.full_name, c.email, c.company, c.phone], query));

  return (
    <Screen wide>
      <Heading>Clients</Heading>
      <Body muted>Everyone registered as a client. Open one to see their details and requests, or to delete the account.</Body>
      <View accessibilityRole="tablist"><Grid min={150}>
        {FILTERS.map((f, i) => <StatTile key={f.label} label={f.label} tone={f.tone} value={rows.filter(f.keep).length} selected={i === filter} onPress={() => setFilter(i)} />)}
      </Grid></View>
      <Field label="Search by name, email, company or phone" value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {shown.length ? <Grid min={320}>{shown.map(c => (
        <Tap key={c.id} onPress={() => router.push({ pathname: "/admin/client/[id]", params: { id: c.id } })} accessibilityRole="button"
          accessibilityLabel={c.full_name ?? c.email}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Badge text={initials(c.full_name ?? c.email)} size={36} />
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontWeight: "700", color: colors.ink }}>{c.full_name ?? c.email}</Text>
              {c.company ? <Text style={{ color: colors.muted }}>{c.company}</Text> : null}
            </View>
          </View>
          <Text style={{ color: colors.muted }}>{c.email}{c.email_confirmed ? "" : " · email not confirmed"}</Text>
          <Text style={{ color: colors.muted }}>
            {c.request_count} {c.request_count === 1 ? "request" : "requests"}{c.open_count ? ` · ${c.open_count} open` : ""} · registered {formatStamp(c.registered_at)}
          </Text>
        </Tap>
      ))}</Grid> : <EmptyState title="Nobody here" text={query.trim() ? "No client matches this search." : "No clients in this group."} />}
    </Screen>
  );
}
