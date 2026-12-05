import { useCallback, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { documentSuggestions, parseAmount, parseDocumentList, parseHours, todayUtc, type ServiceRequirement } from "@/lib/checks";
import { supabase } from "@/lib/supabase";
import { colors, radius, space } from "@/lib/theme";
import { CURRENCIES, KIND_LABEL, type Currency, type ProviderKind, type RateRow, type ServiceTypeFull } from "@/lib/types";

type RateText = Record<Currency, { client: string; provider: string }>;
const blankRates = (): RateText => Object.fromEntries(CURRENCIES.map(c => [c, { client: "", provider: "" }])) as RateText;
const show = (n: number | null | undefined) => (n == null ? "" : String(Number(n)));

export default function ServiceSettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [active, setActive] = useState(true);
  const [providerKind, setProviderKind] = useState<ProviderKind | null>(null); // null until migration 22 is applied
  const [docs, setDocs] = useState("");
  const [checklist, setChecklist] = useState("");
  const [hasChecklist, setHasChecklist] = useState(false);
  const [allServices, setAllServices] = useState<ServiceRequirement[]>([]);
  const [hours, setHours] = useState({ reply: "", approval: "", review: "", report: "" });
  const [hasReportHours, setHasReportHours] = useState(false);
  const [rates, setRates] = useState<RateText>(blankRates());
  const [current, setCurrent] = useState<Partial<Record<Currency, RateRow>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, r, all] = await Promise.all([
      // "*" so the screen still opens before migration 14 (report checklist) is applied.
      supabase.from("service_types").select("*").eq("id", id).maybeSingle(),
      supabase.from("rate_card").select("service_type_id, currency, client_price, provider_rate, valid_from").eq("service_type_id", id).order("valid_from", { ascending: false }),
      supabase.from("service_types").select("id, name, required_documents"),
    ]);
    setAllServices((all.data as ServiceRequirement[]) ?? []);
    const svc = s.data as ServiceTypeFull | null;
    if (svc) {
      setName(svc.name); setActive(svc.active); setDocs(svc.required_documents.join("\n"));
      setProviderKind(svc.provider_kind ?? null);
      setHasChecklist(Array.isArray(svc.report_checklist)); setChecklist((svc.report_checklist ?? []).join("\n"));
      setHours({ reply: show(svc.reply_hours), approval: show(svc.approval_hours), review: show(svc.review_hours), report: show(svc.report_hours) });
      setHasReportHours(typeof svc.report_hours === "number");
    }
    // Latest rate per currency is the one in force.
    const latest: Partial<Record<Currency, RateRow>> = {};
    for (const row of (r.data as RateRow[]) ?? []) if (!latest[row.currency]) latest[row.currency] = row;
    setCurrent(latest);
    const t = blankRates();
    for (const c of CURRENCIES) t[c] = { client: show(latest[c]?.client_price), provider: show(latest[c]?.provider_rate) };
    setRates(t);
    setLoaded(true);
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function save() {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Enter a name.";
    const h = { reply: parseHours(hours.reply), approval: parseHours(hours.approval), review: parseHours(hours.review), report: parseHours(hours.report) };
    for (const k of ["reply", "approval", "review"] as const) if (h[k] === "invalid") e[k] = "Whole hours, 1 to 720.";
    if (hasReportHours && (h.report === "invalid" || h.report === null)) e.report = "Whole hours, 1 to 720.";
    const parsed: Partial<Record<Currency, { client: number | null; provider: number | null }>> = {};
    for (const c of CURRENCIES) {
      const cp = parseAmount(rates[c].client), pr = parseAmount(rates[c].provider);
      if (cp === "invalid" || pr === "invalid") { e.rates = "Rates must be positive amounts with up to 2 decimals."; continue; }
      parsed[c] = { client: cp, provider: pr };
    }
    setErrors(e); setMessage(null);
    if (Object.keys(e).length) return;

    setBusy(true);
    const { error: se } = await supabase.from("service_types").update({
      name: name.trim().replace(/\s+/g, " "),
      active,
      ...(providerKind ? { provider_kind: providerKind } : {}),
      required_documents: parseDocumentList(docs),
      ...(hasChecklist ? { report_checklist: parseDocumentList(checklist) } : {}),
      reply_hours: h.reply, approval_hours: h.approval, review_hours: h.review,
      ...(hasReportHours ? { report_hours: h.report } : {}),
    }).eq("id", id);
    if (se) { setBusy(false); setErrors({ save: /duplicate|unique/i.test(se.message) ? "Another service already has this name." : se.message }); return; }

    // Only currencies whose figures changed get a new rate-card line, dated today.
    const today = todayUtc();
    const changed = CURRENCIES.filter(c => {
      const p = parsed[c]!, cur = current[c];
      const before = { client: cur?.client_price == null ? null : Number(cur.client_price), provider: cur?.provider_rate == null ? null : Number(cur.provider_rate) };
      if (!cur && p.client == null && p.provider == null) return false;
      return before.client !== p.client || before.provider !== p.provider;
    }).map(c => ({ service_type_id: id, currency: c, client_price: parsed[c]!.client, provider_rate: parsed[c]!.provider, valid_from: today }));
    if (changed.length) {
      const { error: re } = await supabase.from("rate_card").upsert(changed, { onConflict: "service_type_id,currency,valid_from" });
      if (re) { setBusy(false); setErrors({ save: re.message }); return; }
    }
    setBusy(false);
    setMessage(changed.length ? `Saved. New rates apply from ${today} to quotes created from now on.` : "Saved.");
    load();
  }

  if (!loaded) return <Loading />;
  const suggestions = documentSuggestions(allServices, id, docs);
  const setRate = (c: Currency, side: "client" | "provider") => (v: string) => setRates(r => ({ ...r, [c]: { ...r[c], [side]: v } }));

  return (
    <Screen>
      <Stack.Screen options={{ title: "Service settings" }} />
      <Heading>{name || "Service"}</Heading>
      <Card>
        <Field label="Name" value={name} onChangeText={setName} error={errors.name} />
        <Text style={styles.label}>Offered to clients</Text>
        <Row>
          <Choice label="Offered" selected={active} onPress={() => setActive(true)} />
          <Choice label="Paused" selected={!active} onPress={() => setActive(false)} />
        </Row>
        {providerKind ? (
          <>
            <Text style={styles.label}>Carried out by</Text>
            <Row>{(["surveyor", "service_provider"] as const).map(k => <Choice key={k} label={k === "surveyor" ? "Inspectors" : "Service providers"} selected={providerKind === k} onPress={() => setProviderKind(k)} />)}</Row>
            <Body muted>Only {KIND_LABEL[providerKind] === "Inspector" ? "inspectors" : "service providers"} can offer this service and receive its enquiries. Providers of the other type who ticked it before keep it until they edit their profile.</Body>
          </>
        ) : null}
      </Card>

      <SectionTitle>Documents a provider must upload</SectionTitle>
      <Card>
        <Field label="One document per line" value={docs} onChangeText={setDocs} multiline placeholder={"CV\n[accreditation certificate]"}
          hint="Providers see this list and upload a file for each line. Use the same name on every service, so one upload covers them all. Capital letters and list numbers (1., 2.) are ignored." />
        {suggestions.length ? (
          <>
            <Text style={styles.label}>Already used on other services (tap to add)</Text>
            <Row>
              {suggestions.map(n => (
                <Choice key={n} label={`+ ${n}`} selected={false} role="checkbox"
                  onPress={() => setDocs(d => (d.trim() ? `${d.replace(/\s+$/, "")}\n${n}` : n))} />
              ))}
            </Row>
          </>
        ) : null}
      </Card>

      {hasChecklist ? (
        <>
          <SectionTitle>Report checklist</SectionTitle>
          <Card>
            <Field label="One item per line" value={checklist} onChangeText={setChecklist} multiline
              placeholder={"Photos of [area]\n[figures or readings]\nObservations with recommended action"}
              hint="Before releasing a report, Navium ticks the items checked. The client sees the ticked items as “Checked by Navium” with the report." />
          </Card>
        </>
      ) : null}

      <SectionTitle>Time limits (hours)</SectionTitle>
      <Card>
        <Field label="Provider reply window" value={hours.reply} onChangeText={v => setHours(s => ({ ...s, reply: v }))} keyboardType="number-pad" inputMode="numeric" hint="From job offer to the provider's reply" error={errors.reply} />
        <Field label="Client approval deadline" value={hours.approval} onChangeText={v => setHours(s => ({ ...s, approval: v }))} keyboardType="number-pad" inputMode="numeric" hint="From nomination to the client's decision" error={errors.approval} />
        <Field label="Report review target" value={hours.review} onChangeText={v => setHours(s => ({ ...s, review: v }))} keyboardType="number-pad" inputMode="numeric" hint="From report upload to Navium's release" error={errors.review} />
        {hasReportHours ? (
          <Field label="Provider report deadline" value={hours.report} onChangeText={v => setHours(s => ({ ...s, report: v }))} keyboardType="number-pad" inputMode="numeric"
            hint="From the provider's disembarkation to their report. The provider sees a countdown; you are told if it passes." error={errors.report} />
        ) : null}
      </Card>

      <SectionTitle>Rate card</SectionTitle>
      <Card>
        <Body muted>Pre-fills quotes and offers. Clients see only their price; providers see only their rate.</Body>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Text style={[styles.label, { width: 48 }]}> </Text>
          <Text style={[styles.label, { flex: 1 }]}>Client price</Text>
          <Text style={[styles.label, { flex: 1 }]}>Provider rate</Text>
        </View>
        {CURRENCIES.map(c => (
          <View key={c} style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
            <Text style={[styles.mono, { width: 48, color: colors.ink }]}>{c}</Text>
            <TextInput value={rates[c].client} onChangeText={setRate(c, "client")} placeholder="—" inputMode="decimal" keyboardType="decimal-pad" accessibilityLabel={`${c} client price`} style={[styles.input, { flex: 1 }]} placeholderTextColor={colors.muted} />
            <TextInput value={rates[c].provider} onChangeText={setRate(c, "provider")} placeholder="—" inputMode="decimal" keyboardType="decimal-pad" accessibilityLabel={`${c} provider rate`} style={[styles.input, { flex: 1 }]} placeholderTextColor={colors.muted} />
          </View>
        ))}
        {errors.rates ? <ErrorText>{errors.rates}</ErrorText> : null}
        {Object.values(current).some(r => r) ? (
          <Text style={styles.hint}>Rates in force since {Object.values(current).map(r => r!.valid_from).sort().pop()}. Earlier rates are kept for jobs already quoted.</Text>
        ) : null}
      </Card>

      {errors.save ? <ErrorText>{errors.save}</ErrorText> : null}
      {message ? <Callout>{message}</Callout> : null}
      <Button label="Save" onPress={save} busy={busy} />
      <View style={{ height: space.lg, borderRadius: radius.sm }} />
    </Screen>
  );
}
