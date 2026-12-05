import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import { Body, Button, Card, Choice, ErrorText, Field, FieldRow, Grid, Heading, Panel, Screen, styles } from "@/components/ui";
import { DateTimeField } from "@/components/DateTimeField";
import { PortPicker } from "@/components/PortPicker";
import { supabase } from "@/lib/supabase";
import { feelDone } from "@/lib/haptics";
import { formatLocal, listRequests } from "@/lib/requests";
import { recentVessels, utcOffsetLabel } from "@/lib/stages";
import { colors, space } from "@/lib/theme";
import { serviceKind, type Port, type ProviderKind, type ServiceType } from "@/lib/types";
import { parseLocal, validateRequest, type DraftErrors, type RequestDraft } from "@/lib/validation";

export default function NewRequest() {
  const [services, setServices] = useState<ServiceType[]>([]);
  // Step 2 shows inspections or services, one group at a time.
  const [kind, setKind] = useState<ProviderKind>("surveyor");
  const [port, setPort] = useState<Port | null>(null);
  const [draft, setDraft] = useState<Omit<RequestDraft, "portCode">>({ vesselName: "", imo: "", serviceTypeId: "", eta: "", etd: "", remarks: "", agent: "" });
  const [errors, setErrors] = useState<DraftErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [vessels, setVessels] = useState<{ name: string; imo: string }[]>([]);

  useEffect(() => {
    // Vessels from the client's earlier requests, so a repeat request needs one tap for name and IMO number.
    listRequests().then(r => setVessels(recentVessels(r.data)));
  }, []);

  useEffect(() => {
    supabase.from("service_types").select("*").eq("active", true).order("name")
      .then(({ data }) => setServices((data as ServiceType[]) ?? []));
  }, []);

  const set = (k: keyof typeof draft) => (v: string) => setDraft(d => ({ ...d, [k]: v }));

  async function submit() {
    const full: RequestDraft = { ...draft, portCode: port?.code ?? "" };
    const e = validateRequest(full);
    setErrors(e);
    setServerError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("post_request", {
      p_vessel_name: full.vesselName.trim(),
      p_imo: full.imo.trim(),
      p_service_type_id: full.serviceTypeId,
      p_port_code: full.portCode,
      p_eta_local: parseLocal(full.eta)!.iso,
      p_etd_local: parseLocal(full.etd)!.iso,
      p_remarks: full.remarks.trim() || null,
      p_agent: full.agent?.trim() || null,
    });
    setBusy(false);
    feelDone(!error);
    if (error) { setServerError(error.message); return; }
    const created = data as { id: string } | null;
    if (created?.id) router.replace({ pathname: "/requests/[id]", params: { id: created.id } });
  }

  const zone = utcOffsetLabel(port?.time_zone, parseLocal(draft.eta)?.iso ?? new Date().toISOString());
  const service = services.find(x => x.id === draft.serviceTypeId)?.name;
  const summary = [
    draft.vesselName.trim(),
    service,
    port ? `${port.name} ${port.code}` : "",
    parseLocal(draft.eta) ? `ETA ${formatLocal(draft.eta)}` : "",
    parseLocal(draft.etd) ? `ETD ${formatLocal(draft.etd)}` : "",
  ].filter(Boolean).join(" · ");

  return (
    <Screen wide>
      <Heading>New inspection or service request</Heading>
      <Body muted>Navium reviews your request and sends a quote. ETA and ETD are in the port's local time.</Body>
      <Grid min={420}>
        <Panel n={1} title="Vessel">
          {vessels.length ? (
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Your recent vessels</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                {vessels.map(v => (
                  <Choice key={v.imo} label={`${v.name} · ${v.imo}`} selected={draft.imo === v.imo && draft.vesselName === v.name}
                    onPress={() => setDraft(d => ({ ...d, vesselName: v.name, imo: v.imo }))} />
                ))}
              </View>
            </View>
          ) : null}
          <FieldRow>
            <View style={{ flexGrow: 2, flexBasis: 200 }}>
              <Field label="Vessel name" value={draft.vesselName} onChangeText={set("vesselName")} error={errors.vesselName} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 140 }}>
              <Field label="IMO number" value={draft.imo} onChangeText={v => set("imo")(v.replace(/\D/g, "").slice(0, 7))} keyboardType="number-pad" inputMode="numeric" maxLength={7} hint="7 digits" error={errors.imo} />
            </View>
          </FieldRow>
        </Panel>

        <Panel n={2} title="Inspection or service">
          <View style={{ flexDirection: "row", gap: space.sm, alignSelf: "flex-start", padding: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.line }} accessibilityRole="tablist">
            {(["surveyor", "service_provider"] as ProviderKind[]).map(k => (
              <Choice key={k} role="tab" label={k === "surveyor" ? "Inspection" : "Service"} selected={kind === k}
                onPress={() => {
                  if (k === kind) return;
                  setKind(k);
                  // A choice from the other tab would be hidden, so it is cleared.
                  const chosen = services.find(x => x.id === draft.serviceTypeId);
                  if (chosen && serviceKind(chosen) !== k) set("serviceTypeId")("");
                }} />
            ))}
          </View>
          <Text style={styles.hint}>{kind === "surveyor" ? "Carried out by an inspector." : "Carried out by a service provider."}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }} accessibilityRole="radiogroup" accessibilityLabel={kind === "surveyor" ? "Inspection" : "Service"}>
            {services.filter(x => serviceKind(x) === kind).map(x => <Choice key={x.id} label={x.name} selected={x.id === draft.serviceTypeId} onPress={() => set("serviceTypeId")(x.id)} />)}
            {services.length && !services.some(x => serviceKind(x) === kind) ? <Text style={styles.hint}>None offered yet.</Text> : null}
          </View>
          {errors.serviceTypeId ? <Text style={styles.error}>{errors.serviceTypeId}</Text> : null}
        </Panel>

        <Panel n={3} title="Port call">
          <PortPicker value={port} onChange={setPort} error={errors.portCode} />
          <Field label="Agent (optional)" value={draft.agent} onChangeText={set("agent")} multiline maxLength={500}
            placeholder="Agency name, contact person, phone or email" hint="The vessel's agent at the port of call. Shared with the inspector or service provider once you approve them." error={errors.agent} />
        </Panel>

        <Panel n={4} title="Schedule (port local time)">
          <FieldRow>
            <View style={{ flexGrow: 1, flexBasis: 200 }}>
              <DateTimeField label="ETA" value={draft.eta} onChange={set("eta")} error={errors.eta} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 200 }}>
              <DateTimeField label="ETD" value={draft.etd} onChange={set("etd")} error={errors.etd} minDate={draft.eta} openAt={draft.eta} />
            </View>
          </FieldRow>
          {port?.time_zone ? (
            <Text style={styles.hint}>
              Times at {port.name} ({port.time_zone.replace(/_/g, " ")}{zone ? `, ${zone}` : ""}).
            </Text>
          ) : null}
        </Panel>
      </Grid>

      <Card>
        <Field label="Remarks (optional)" value={draft.remarks} onChangeText={set("remarks")} multiline />
        {serverError ? <ErrorText>{serverError}</ErrorText> : null}
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          <Text style={{ color: colors.muted, flexShrink: 1, flexBasis: 240, flexGrow: 1 }}>{summary || "Fill in the four sections above."}</Text>
          <View style={{ minWidth: 220, flexGrow: 1, maxWidth: 320 }}><Button label="Submit to Navium" onPress={submit} busy={busy} /></View>
        </View>
      </Card>
    </Screen>
  );
}
