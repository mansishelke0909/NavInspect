import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useFocusEffect } from "expo-router";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { PortCoverage } from "@/components/PortCoverage";
import { useAuth } from "@/lib/auth";
import { loadProvider, type ProviderBundle } from "@/lib/providers";
import { supabase } from "@/lib/supabase";

export default function ProviderProfile() {
  const { profile } = useAuth();
  const [b, setB] = useState<ProviderBundle | null>(null);
  const [kind, setKind] = useState<"surveyor" | "service_provider" | null>(null);
  const [experience, setExperience] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return;
    const bundle = await loadProvider(profile.id);
    setB(bundle);
    setKind(bundle.provider?.kind ?? null);
    setExperience(bundle.provider?.experience ?? "");
    setError(bundle.error);
  }, [profile]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!b || !profile) return <Loading />;
  const approved = b.provider?.vetting_status === "approved";

  async function saveDetails() {
    if (!kind) { setError("Choose surveyor or service provider."); return; }
    if (!experience.trim()) { setError("Describe your experience."); return; }
    setBusy(true);
    const { error: e } = await supabase.from("providers").update({ kind, experience: experience.trim() }).eq("id", profile!.id);
    setBusy(false);
    if (e) { setError(e.message); return; }
    setError(null); setMessage("Saved."); load();
  }

  async function toggleService(id: string, on: boolean) {
    setMessage(null);
    const res = on
      ? await supabase.from("provider_services").delete().eq("provider_id", profile!.id).eq("service_type_id", id)
      : await supabase.from("provider_services").insert({ provider_id: profile!.id, service_type_id: id });
    if (res.error) setError(res.error.message); else load();
  }

  return (
    <Screen>
      <Heading>My profile</Heading>
      {approved ? <Callout tone="warn">Your profile is approved. Changing your details, services or documents sends it back to Navium for review. Ports can change freely.</Callout> : null}

      <SectionTitle>About you</SectionTitle>
      <Card>
        <Text style={styles.label}>I am a</Text>
        <Row>
          <Choice label="Surveyor" selected={kind === "surveyor"} onPress={() => setKind("surveyor")} />
          <Choice label="Service provider" selected={kind === "service_provider"} onPress={() => setKind("service_provider")} />
        </Row>
        <Field label="Experience" value={experience} onChangeText={setExperience} multiline placeholder="Qualifications, years of experience, vessel types, recent work"
          hint="Clients see this only after Navium has checked it. Do not include your email, phone or WhatsApp." />
        <Button label="Save details" onPress={saveDetails} busy={busy} />
      </Card>

      <SectionTitle>Services I offer</SectionTitle>
      <Card>
        <Body muted>Each service needs the documents Navium lists for it. Upload them under Documents.</Body>
        <Row>
          {b.services.map(s => {
            const on = b.offered.includes(s.id);
            return <Choice key={s.id} role="checkbox" label={s.name} selected={on} onPress={() => toggleService(s.id, on)} />;
          })}
        </Row>
      </Card>

      <SectionTitle>Ports I cover</SectionTitle>
      <Card>
        <PortCoverage providerId={profile.id} ports={b.ports}
          onChange={next => { setMessage(null); setB(cur => cur && { ...cur, ports: next.map(p => ({ ...p, is_major: !!p.is_major })) }); }} />
      </Card>

      {error ? <ErrorText>{error}</ErrorText> : null}
      {message ? <Callout>{message}</Callout> : null}
    </Screen>
  );
}
