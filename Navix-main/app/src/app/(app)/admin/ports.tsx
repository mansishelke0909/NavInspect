import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Tap } from "@/components/motion";
import { useFocusEffect } from "expo-router";
import { Body, Button, Card, Choice, ErrorText, Field, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { parseCoordinates } from "@/lib/checks";
import { supabase } from "@/lib/supabase";
import { colors, radius, space } from "@/lib/theme";
import { cleanPortQuery } from "@/lib/validation";
import type { Port } from "@/lib/types";

interface CountryRow { country_code: string; country: string; ports: number; major_ports: number; without_coordinates: number }

export default function MajorPorts() {
  const [countries, setCountries] = useState<CountryRow[] | null>(null);
  const [country, setCountry] = useState<CountryRow | null>(null);
  const [filter, setFilter] = useState("");

  const loadCountries = useCallback(async () => {
    const { data } = await supabase.rpc("port_countries");
    setCountries((data as CountryRow[]) ?? []);
  }, []);
  useFocusEffect(useCallback(() => { loadCountries(); }, [loadCountries]));

  if (!countries) return <Loading />;
  if (country) return <CountryPorts country={country} onBack={() => { setCountry(null); loadCountries(); }} />;

  const q = filter.trim().toLowerCase();
  const shown = countries.filter(c => !q || c.country.toLowerCase().includes(q) || c.country_code.toLowerCase() === q);
  return (
    <Screen>
      <Heading>Major ports</Heading>
      <Body muted>Mark each country's major ports. A major port within 1,000 nautical miles of the port of call counts as nearby when jobs are offered. Major ports need coordinates for that distance check.</Body>
      <Field label="Find a country" value={filter} onChangeText={setFilter} placeholder="e.g. Singapore or SG" autoCorrect={false} />
      {shown.map(c => (
        <Tap key={c.country_code} onPress={() => setCountry(c)} accessibilityRole="button"
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
          <View style={styles.row}>
            <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{c.country} <Text style={styles.mono}>{c.country_code}</Text></Text>
            <Text style={{ color: c.major_ports ? colors.good : colors.muted, fontWeight: "600" }}>{c.major_ports} major</Text>
          </View>
          <Text style={{ color: colors.muted }}>{c.ports.toLocaleString()} ports · {c.without_coordinates.toLocaleString()} without coordinates</Text>
        </Tap>
      ))}
    </Screen>
  );
}

function CountryPorts({ country, onBack }: { country: CountryRow; onBack: () => void }) {
  const [text, setText] = useState("");
  const [majorOnly, setMajorOnly] = useState(country.major_ports > 0);
  const [rows, setRows] = useState<Port[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => cleanPortQuery(text), [text]);
  const load = useCallback(async () => {
    let q = supabase.from("ports").select("code, country_code, country, name, name_ascii, time_zone, lat, lon, is_major")
      .eq("country_code", country.country_code).order("is_major", { ascending: false }).order("name_ascii").limit(60);
    if (majorOnly) q = q.eq("is_major", true);
    if (query.length >= 2) q = q.or(`name_ascii.ilike.*${query}*,code.ilike.*${query.toUpperCase()}*`);
    const { data, error: e } = await q;
    setRows((data as Port[]) ?? []); setError(e?.message ?? null);
  }, [country.country_code, majorOnly, query]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  async function toggleMajor(p: Port) {
    setRows(rs => rs?.map(r => (r.code === p.code ? { ...r, is_major: !p.is_major } : r)) ?? null);
    const { error: e } = await supabase.from("ports").update({ is_major: !p.is_major }).eq("code", p.code);
    if (e) { setError(e.message); load(); }
  }

  return (
    <Screen>
      <Row><Button label="‹ All countries" kind="plain" onPress={onBack} /></Row>
      <Heading>{country.country}</Heading>
      <Field label="Search ports" value={text} onChangeText={setText} placeholder="Port name or UN/LOCODE" autoCorrect={false} />
      <Row>
        <Choice label="Major ports" role="tab" selected={majorOnly} onPress={() => setMajorOnly(true)} />
        <Choice label="All ports" role="tab" selected={!majorOnly} onPress={() => setMajorOnly(false)} />
      </Row>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {!rows ? <ActivityIndicator color={colors.navy} /> : rows.length ? rows.map(p => (
        <View key={p.code} style={styles.card}>
          <View style={styles.row}>
            <Pressable onPress={() => setOpen(open === p.code ? null : p.code)} style={{ flexShrink: 1 }} accessibilityRole="button" accessibilityLabel={`Edit ${p.name}`}>
              <Text style={{ fontWeight: "700", color: colors.ink }}>{p.name} <Text style={styles.mono}>{p.code}</Text></Text>
              <Text style={{ color: p.lat == null ? colors.crit : colors.muted, fontSize: 13 }}>
                {p.lat == null ? "No coordinates" : `${p.lat}, ${p.lon}`}{p.time_zone ? ` · ${p.time_zone}` : " · time zone not set"}
              </Text>
            </Pressable>
            <Pressable onPress={() => toggleMajor(p)} accessibilityRole="switch" accessibilityState={{ checked: p.is_major }} accessibilityLabel={`${p.name} is a major port`}
              style={{ paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, borderWidth: 1, borderColor: p.is_major ? colors.good : colors.line, backgroundColor: p.is_major ? colors.goodBg : colors.surface }}>
              <Text style={{ color: p.is_major ? colors.good : colors.muted, fontWeight: "700" }}>{p.is_major ? "Major" : "Not major"}</Text>
            </Pressable>
          </View>
          {open === p.code ? <PortEditor port={p} onSaved={() => { setOpen(null); load(); }} /> : null}
        </View>
      )) : <Body muted>{majorOnly ? "No major ports marked yet. Switch to All ports to mark some." : "No ports match."}</Body>}
      {rows && rows.length === 60 ? <Body muted>Showing the first 60. Search to narrow the list.</Body> : null}
    </Screen>
  );
}

function PortEditor({ port, onSaved }: { port: Port; onSaved: () => void }) {
  const [lat, setLat] = useState(port.lat == null ? "" : String(port.lat));
  const [lon, setLon] = useState(port.lon == null ? "" : String(port.lon));
  const [tz, setTz] = useState(port.time_zone ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const c = parseCoordinates(lat, lon);
    if (c === "invalid") { setError("Use decimal degrees: latitude -90 to 90, longitude -180 to 180, e.g. 14.5995 and 120.9842."); return; }
    setBusy(true);
    const { error: e } = await supabase.from("ports").update({ lat: c?.lat ?? null, lon: c?.lon ?? null, time_zone: tz.trim() || null }).eq("code", port.code);
    setBusy(false);
    if (e) { setError(e.message); return; }
    onSaved();
  }

  return (
    <Card style={{ backgroundColor: colors.bg }}>
      <Row wrap={false}>
        <View style={{ flex: 1 }}><Field label="Latitude" value={lat} onChangeText={setLat} inputMode="decimal" placeholder="e.g. 1.2644" /></View>
        <View style={{ flex: 1 }}><Field label="Longitude" value={lon} onChangeText={setLon} inputMode="decimal" placeholder="e.g. 103.8222" /></View>
      </Row>
      <Field label="Time zone" value={tz} onChangeText={setTz} autoCapitalize="none" autoCorrect={false} placeholder="e.g. Asia/Singapore" hint="Used to check that a request's ETA is in the future at this port" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label="Save port" onPress={save} busy={busy} />
    </Card>
  );
}
