import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { EditButton } from "@/components/ProfileParts";
import { Body, Button, Chip, Choice, ErrorText, Field, Row, styles } from "./ui";
import { PortPicker } from "./PortPicker";
import { addProviderPorts, loadCountryPorts, removeProviderCountry, removeProviderPorts } from "@/lib/ports";
import { countryInfo, countryOf, findCountries, groupByCountry, portCount, portMatches, sortPorts, type CountryInfo, type PortLite } from "@/lib/port-countries";
import { colors, font, radius, space } from "@/lib/theme";
import type { Port } from "@/lib/types";

const PAGE = 150;        // port rows drawn at a time in a country
const CHIPS = 10;        // ports listed per country in the summary

/**
 * The ports a provider covers: a summary by country, then two ways to add ports.
 * "By country" opens a country's full port list with select all; "Search all ports" finds one port anywhere.
 * Changes are saved straight away; `onChange` receives the new list.
 */
export function PortCoverage({ providerId, ports, onChange }: { providerId: string; ports: PortLite[]; onChange: (next: PortLite[]) => void }) {
  const [mode, setMode] = useState<"country" | "search">("country");
  // The add-ports tools stay closed until asked for, except when no ports are set yet.
  const [adding, setAdding] = useState(ports.length === 0);
  const [country, setCountry] = useState<CountryInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const held = useMemo(() => new Set(ports.map(p => p.code)), [ports]);
  const groups = useMemo(() => groupByCountry(ports), [ports]);

  async function run(key: string, work: () => Promise<string | null>, next: PortLite[]) {
    setBusy(key); setError(null);
    const e = await work();
    setBusy(null);
    if (e) setError(e); else onChange(next);
  }

  const add = (list: PortLite[], key = "add") => {
    const fresh = list.filter(p => !held.has(p.code));
    if (!fresh.length) return;
    return run(key, () => addProviderPorts(providerId, fresh.map(p => p.code)), [...ports, ...fresh]);
  };
  const remove = (codes: string[], key = "remove") => {
    const gone = new Set(codes.filter(c => held.has(c)));
    if (!gone.size) return;
    return run(key, () => removeProviderPorts(providerId, [...gone]), ports.filter(p => !gone.has(p.code)));
  };
  const removeCountry = (cc: string) =>
    run(`clear-${cc}`, () => removeProviderCountry(providerId, cc), ports.filter(p => countryOf(p.code) !== cc));

  function openCountry(cc: string) {
    const info = countryInfo(cc);
    if (!info) return;
    setMode("country"); setCountry(info); setAdding(true);
  }

  return (
    <View style={{ gap: space.md }}>
      {groups.length ? (
        <View style={{ gap: space.sm }}>
          <Body>You cover <Text style={{ fontWeight: "700" }}>{portCount(ports.length)}</Text> in {groups.length} {groups.length === 1 ? "country" : "countries"}.</Body>
          {groups.map(g => {
            const all = g.total > 0 && g.ports.length >= g.total;
            return (
              <View key={g.code} style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, gap: space.sm, backgroundColor: colors.surfaceAlt }}>
                <View style={styles.row}>
                  <View style={{ flexShrink: 1, gap: 2 }}>
                    <Text style={{ fontWeight: "700", color: colors.ink }}>{g.name} <Text style={styles.mono}>{g.code}</Text></Text>
                    <Text style={styles.hint}>{all ? `All ${portCount(g.total)}` : g.total ? `${g.ports.length} of ${portCount(g.total)}` : portCount(g.ports.length)}</Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: space.lg, alignItems: "center" }}>
                    <Link label="Edit" onPress={() => openCountry(g.code)} />
                    {busy === `clear-${g.code}` ? <ActivityIndicator color={colors.crit} /> : <Link label="Remove all" danger onPress={() => removeCountry(g.code)} disabled={!!busy} />}
                  </View>
                </View>
                {all ? null : (
                  <Row>
                    {g.ports.slice(0, CHIPS).map(p => (
                      <Pressable key={p.code} onPress={() => remove([p.code], `x-${p.code}`)} disabled={!!busy}
                        accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}
                        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 10, paddingRight: 8, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }}>
                        <Text style={{ color: colors.ink, fontSize: font.small }}>{p.name}</Text>
                        {busy === `x-${p.code}` ? <ActivityIndicator size="small" color={colors.crit} /> : <Text style={{ color: colors.crit, fontWeight: "700" }}>×</Text>}
                      </Pressable>
                    ))}
                    {g.ports.length > CHIPS ? <Link label={`+${g.ports.length - CHIPS} more`} onPress={() => openCountry(g.code)} /> : null}
                  </Row>
                )}
              </View>
            );
          })}
        </View>
      ) : <Body muted>No ports yet. Jobs are offered by the ports you cover, and nearby major ports.</Body>}

      {adding ? (
      <View style={{ gap: space.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.md }}>
        <View style={styles.row}>
          <Text style={styles.label}>Add ports</Text>
          {groups.length ? <EditButton label="Done" onPress={() => { setAdding(false); setCountry(null); }} /> : null}
        </View>
        <Row>
          <Choice role="tab" label="By country" selected={mode === "country"} onPress={() => setMode("country")} />
          <Choice role="tab" label="Search all ports" selected={mode === "search"} onPress={() => setMode("search")} />
        </Row>
        {mode === "search"
          ? <PortPicker value={null} onChange={p => p && add([p])} label="Port name or UN/LOCODE" />
          : country
            ? <CountryPorts country={country} held={held} busy={busy} onBack={() => setCountry(null)}
                onAdd={add} onRemove={remove} onClear={() => removeCountry(country.code)} />
            : <CountryList groups={groups} onPick={setCountry} />}
      </View>
      ) : (
        <View style={{ flexDirection: "row", justifyContent: "flex-end", borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space.md }}>
          <EditButton label="Add ports" onPress={() => setAdding(true)} />
        </View>
      )}

      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

function Link({ label, onPress, danger, disabled }: { label: string; onPress: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" hitSlop={8}>
      <Text style={{ color: danger ? colors.crit : colors.navy, fontWeight: "600", opacity: disabled ? 0.5 : 1 }}>{label}</Text>
    </Pressable>
  );
}

function Tick({ on }: { on: boolean }) {
  return (
    <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: on ? colors.navy : colors.faint, backgroundColor: on ? colors.primary : colors.surface, alignItems: "center", justifyContent: "center" }}>
      {on ? <Text style={{ color: "#fff", fontWeight: "800", fontSize: 13, lineHeight: 15 }}>✓</Text> : null}
    </View>
  );
}

/** Every country in the port list, searchable, with how many of its ports the provider covers. */
function CountryList({ groups, onPick }: { groups: { code: string; ports: unknown[] }[]; onPick: (c: CountryInfo) => void }) {
  const [query, setQuery] = useState("");
  const covered = useMemo(() => new Map(groups.map(g => [g.code, g.ports.length])), [groups]);
  const list = useMemo(() => findCountries(query), [query]);
  return (
    <View style={{ gap: space.sm }}>
      <Field label="Country" value={query} onChangeText={setQuery} placeholder="Search by country name or code, e.g. India or IN" autoCorrect={false} />
      {list.length ? (
        <ScrollView style={{ maxHeight: 340, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, backgroundColor: colors.surface }}
          nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {list.map((c, i) => {
            const n = covered.get(c.code) ?? 0;
            return (
              <Pressable key={c.code} onPress={() => onPick(c)} accessibilityRole="button" accessibilityLabel={`${c.name}, ${portCount(c.ports)}`}
                style={({ pressed }) => [styles.row, { paddingHorizontal: space.md, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line, backgroundColor: pressed ? colors.bg : colors.surface }]}>
                <Text style={{ color: colors.ink, fontWeight: "600", flexShrink: 1 }}>{c.name} <Text style={styles.mono}>{c.code}</Text></Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                  {n ? <Chip label={n >= c.ports ? "All" : `${n} chosen`} fg={colors.good} bg={colors.goodBg} /> : null}
                  <Text style={styles.hint}>{portCount(c.ports)}</Text>
                  <Text style={{ color: colors.faint, fontSize: 18 }}>›</Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : <Text style={styles.hint}>No country matches “{query.trim()}”.</Text>}
    </View>
  );
}

/** One country's ports with tick boxes, a filter, and select all / clear all. */
function CountryPorts({ country, held, busy, onBack, onAdd, onRemove, onClear }: {
  country: CountryInfo; held: Set<string>; busy: string | null; onBack: () => void;
  onAdd: (ports: PortLite[], key?: string) => void; onRemove: (codes: string[], key?: string) => void; onClear: () => void;
}) {
  const [ports, setPorts] = useState<Port[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [majorOnly, setMajorOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    let live = true;
    setPorts(null); setLoadError(null); setFilter(""); setMajorOnly(false);
    loadCountryPorts(country.code).then(r => { if (live) { setPorts(sortPorts(r.data)); setLoadError(r.error); } });
    return () => { live = false; };
  }, [country.code]);
  useEffect(() => setLimit(PAGE), [filter, majorOnly, country.code]);

  const chosen = ports ? ports.filter(p => held.has(p.code)).length : 0;
  const hasMajor = !!ports?.some(p => p.is_major);
  const shown = useMemo(() => (ports ?? []).filter(p => (!majorOnly || p.is_major) && portMatches(p, filter)), [ports, filter, majorOnly]);
  const narrowed = !!filter.trim() || majorOnly;
  const shownNew = shown.filter(p => !held.has(p.code));
  const shownHeld = shown.filter(p => held.has(p.code));

  return (
    <View style={{ gap: space.sm }}>
      <Link label="‹ All countries" onPress={onBack} />
      <View style={styles.row}>
        <Text style={{ fontSize: font.title, fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{country.name}</Text>
        <Text style={styles.hint}>{chosen} of {portCount(country.ports)} chosen</Text>
      </View>

      {!ports && !loadError ? <ActivityIndicator color={colors.navy} /> : null}
      {loadError ? <ErrorText>{loadError}</ErrorText> : null}

      {ports ? (
        <>
          <Row>
            <Button kind="accent" label={chosen >= ports.length ? `All ${portCount(ports.length)} chosen` : `Select all ${portCount(ports.length)} in ${country.name}`}
              disabled={chosen >= ports.length || !!busy} busy={busy === "all"} onPress={() => onAdd(ports, "all")} />
            {chosen ? <Button kind="danger" label="Clear all" disabled={!!busy} busy={busy === `clear-${country.code}`} onPress={onClear} /> : null}
          </Row>

          <Field label={`Find a port in ${country.name}`} value={filter} onChangeText={setFilter} placeholder="Port name or UN/LOCODE" autoCorrect={false} />
          {hasMajor ? <Row><Choice role="checkbox" label="Major ports only" selected={majorOnly} onPress={() => setMajorOnly(m => !m)} /></Row> : null}

          {narrowed && shown.length > 1 ? (
            <Row>
              {shownNew.length ? <Link label={`Select these ${shownNew.length}`} onPress={() => onAdd(shownNew, "shown")} disabled={!!busy} /> : null}
              {shownHeld.length ? <Link label={`Clear these ${shownHeld.length}`} danger onPress={() => onRemove(shownHeld.map(p => p.code), "shown")} disabled={!!busy} /> : null}
              {busy === "shown" ? <ActivityIndicator color={colors.navy} /> : null}
            </Row>
          ) : null}

          {shown.length ? (
            <ScrollView style={{ maxHeight: 420, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, backgroundColor: colors.surface }}
              nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {shown.slice(0, limit).map((p, i) => {
                const on = held.has(p.code);
                return (
                  <Pressable key={p.code} disabled={!!busy} onPress={() => on ? onRemove([p.code], `x-${p.code}`) : onAdd([p], `x-${p.code}`)}
                    accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${p.name}, ${p.code}`}
                    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line, backgroundColor: pressed ? colors.bg : on ? colors.infoBg : colors.surface })}>
                    {busy === `x-${p.code}` ? <ActivityIndicator style={{ width: 22 }} color={colors.navy} /> : <Tick on={on} />}
                    <View style={{ flexShrink: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: on ? "700" : "500" }}>{p.name}{p.is_major ? "  · major port" : ""}</Text>
                      <Text style={styles.mono}>{p.code}</Text>
                    </View>
                  </Pressable>
                );
              })}
              {shown.length > limit ? (
                <Pressable onPress={() => setLimit(l => l + PAGE)} accessibilityRole="button" style={{ padding: space.md, borderTopWidth: 1, borderTopColor: colors.line, alignItems: "center" }}>
                  <Text style={{ color: colors.navy, fontWeight: "600" }}>Show more ({shown.length - limit} not shown)</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          ) : <Text style={styles.hint}>{filter.trim() ? `No ports in ${country.name} match “${filter.trim()}”.` : "No ports to show."}</Text>}
        </>
      ) : null}
    </View>
  );
}
