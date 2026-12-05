import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Body, Button, Callout, Choice, ErrorText, Field, Heading, Loading, Row, Screen, styles } from "@/components/ui";
import { EditButton, FormActions, InfoGrid, InfoItem, Panel, Pills, StatusPill } from "@/components/ProfileParts";
import { PortCoverage } from "@/components/PortCoverage";
import { useAuth } from "@/lib/auth";
import { loadProvider, type ProviderBundle } from "@/lib/providers";
import { supabase } from "@/lib/supabase";
import { colors, space } from "@/lib/theme";
import { KIND_LABEL, kindLabel, serviceKind, VETTING_LABEL, type ProviderKind, type VettingStatus } from "@/lib/types";

const KINDS: ProviderKind[] = ["surveyor", "service_provider"];
const vettingTint = (v: VettingStatus) => (v === "approved" ? colors.good : v === "rejected" ? colors.crit : v === "more_info" ? colors.warn : colors.brass);

export default function ProviderProfile() {
  const { profile } = useAuth();
  const [b, setB] = useState<ProviderBundle | null>(null);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<ProviderKind | null>(null);
  const [experience, setExperience] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return null;
    const bundle = await loadProvider(profile.id);
    setB(bundle);
    setError(bundle.error);
    return bundle;
  }, [profile]);

  // A new provider starts in the form; a saved profile opens as details with an Edit button.
  useFocusEffect(useCallback(() => {
    load().then(bundle => {
      if (bundle && (!bundle.provider?.kind || !bundle.provider?.experience)) startEdit(bundle);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]));

  function startEdit(bundle: ProviderBundle | null = b) {
    setKind(bundle?.provider?.kind ?? null);
    setExperience(bundle?.provider?.experience ?? "");
    setPicked(bundle?.offered ?? []);
    setMessage(null); setError(null);
    setEditing(true);
  }

  if (!b || !profile) return <Loading />;
  const p = b.provider;
  const approved = p?.vetting_status === "approved";
  const byId = new Map(b.services.map(s => [s.id, s]));
  const offeredNames = b.offered.map(id => byId.get(id)?.name).filter((n): n is string => !!n).sort();
  // Services of the chosen type that clients can request, plus any already ticked.
  const choices = kind ? b.services.filter(s => serviceKind(s) === kind && (s.active || picked.includes(s.id))) : [];

  function chooseKind(k: ProviderKind) {
    setKind(k);
    // Services of the other type cannot be kept (the database removes them too, migration 22).
    setPicked(cur => cur.filter(id => { const s = byId.get(id); return !s || serviceKind(s) === k; }));
  }

  async function save() {
    if (!kind) { setError("Choose Inspector or Service provider."); return; }
    if (!experience.trim()) { setError("Describe your experience."); return; }
    setBusy(true); setError(null);
    const { error: e1 } = await supabase.from("providers").update({ kind, experience: experience.trim() }).eq("id", profile!.id);
    if (e1) { setBusy(false); setError(e1.message); return; }
    // Changing type may already have removed services, so compare with what is saved now.
    const { data: now, error: e2 } = await supabase.from("provider_services").select("service_type_id").eq("provider_id", profile!.id);
    if (e2) { setBusy(false); setError(e2.message); return; }
    const saved = ((now as { service_type_id: string }[]) ?? []).map(r => r.service_type_id);
    const add = picked.filter(id => !saved.includes(id));
    const remove = saved.filter(id => !picked.includes(id));
    const e3 = add.length ? (await supabase.from("provider_services").insert(add.map(id => ({ provider_id: profile!.id, service_type_id: id })))).error : null;
    const e4 = !e3 && remove.length ? (await supabase.from("provider_services").delete().eq("provider_id", profile!.id).in("service_type_id", remove)).error : null;
    setBusy(false);
    if (e3 || e4) { setError((e3 ?? e4)!.message); await load(); return; }
    await load();
    setEditing(false);
    setMessage(approved && (kind !== p?.kind || experience.trim() !== (p?.experience ?? "") || add.length || remove.length)
      ? "Saved. Your profile has gone back to Navium for review."
      : "Saved.");
  }

  const offerWord = kind === "service_provider" ? "services" : "inspections";

  return (
    <Screen>
      <Heading>My profile</Heading>
      {message ? <Callout>{message}</Callout> : null}

      {editing ? (
        <View style={{ gap: space.md }}>
          {approved ? <Callout tone="warn">Your profile is approved. Changing your type, experience or services sends it back to Navium for review. Ports can change freely.</Callout> : null}
          <Panel title="About you" note="Your type decides which jobs you are offered.">
            <View style={{ gap: 8 }}>
              <Text style={styles.label}>I am a</Text>
              <Row>{KINDS.map(k => <Choice key={k} label={KIND_LABEL[k]} selected={kind === k} onPress={() => chooseKind(k)} />)}</Row>
              {p?.kind && kind && kind !== p.kind ? <Body muted>Changing your type removes the services of the other type.</Body> : null}
            </View>
            <Field label="Experience" value={experience} onChangeText={setExperience} multiline placeholder="Qualifications, years of experience, vessel types, recent work"
              hint="Clients see this only after Navium has checked it. Do not include your email, phone or WhatsApp." />
          </Panel>

          <Panel title="Services I offer" note={kind ? `Tick the ${offerWord} you can take on. Each needs the documents Navium lists for it; upload them under Documents.` : undefined}>
            {!kind ? <Body muted>Choose Inspector or Service provider above to see your services.</Body> : choices.length ? (
              <Row>
                {choices.map(s => {
                  const on = picked.includes(s.id);
                  return <Choice key={s.id} role="checkbox" label={s.name} selected={on} onPress={() => setPicked(cur => on ? cur.filter(x => x !== s.id) : [...cur, s.id])} />;
                })}
              </Row>
            ) : <Body muted>Navium has not listed any {offerWord} for this type yet.</Body>}
            {error ? <ErrorText>{error}</ErrorText> : null}
            <FormActions>
              {p?.kind && p?.experience ? <Button label="Cancel" kind="plain" onPress={() => { setEditing(false); setError(null); }} disabled={busy} /> : null}
              <Button label="Save profile" onPress={save} busy={busy} />
            </FormActions>
          </Panel>
        </View>
      ) : (
        <View style={{ gap: space.md }}>
          <Panel title="About you" action={<EditButton onPress={() => startEdit()} />}>
            <InfoGrid>
              <InfoItem label="I am a" value={p?.kind ? <StatusPill text={kindLabel(p.kind)} tint={colors.navy} /> : "Not chosen yet"} />
              <InfoItem label="Profile status" value={p ? <StatusPill text={VETTING_LABEL[p.vetting_status]} tint={vettingTint(p.vetting_status)} /> : "—"} />
              <InfoItem full label="Experience" value={p?.experience || "Not given yet."} muted={!p?.experience} />
            </InfoGrid>
          </Panel>

          <Panel title="Services I offer" note={offeredNames.length ? `${offeredNames.length} ${p?.kind === "service_provider" ? "service" : "inspection"}${offeredNames.length === 1 ? "" : "s"}` : undefined}
            action={<EditButton onPress={() => startEdit()} />}>
            <Pills items={offeredNames} empty="No services chosen yet. Tap Edit to choose them." />
          </Panel>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </View>
      )}

      <Panel title="Ports I cover" note="Jobs are offered at the ports you cover and at nearby major ports. Ports can change at any time.">
        <PortCoverage providerId={profile.id} ports={b.ports}
          onChange={next => { setMessage(null); setB(cur => cur && { ...cur, ports: next.map(x => ({ ...x, is_major: !!x.is_major })) }); }} />
      </Panel>
    </Screen>
  );
}
