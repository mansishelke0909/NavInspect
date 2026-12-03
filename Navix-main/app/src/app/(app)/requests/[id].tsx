import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { Body, Button, Card, Detail, DetailGrid, Divider, ErrorText, Heading, Loading, Screen, Section, StatusChip, styles, useWide } from "@/components/ui";
import { NextStepBar, StageTrack } from "@/components/progress";
import { PortMap } from "@/components/PortMap";
import { adminNext, clientNext, requestTone, STAGES, stageOf, utcOffsetLabel } from "@/lib/stages";
import { formatMoney, listQuotes } from "@/lib/jobs";
import { AdminRequestPanel } from "@/components/AdminRequestPanel";
import { ClientRequestPanel } from "@/components/ClientRequestPanel";
import { useAuth } from "@/lib/auth";
import { describeEvent, formatLocal, formatStamp, getRequest } from "@/lib/requests";
import { supabase } from "@/lib/supabase";
import { colors, space } from "@/lib/theme";
import { CANCELLABLE, type RequestEvent, type RequestRow } from "@/lib/types";

export default function RequestDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const [request, setRequest] = useState<RequestRow | null>(null);
  const [events, setEvents] = useState<RequestEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  const [quoteText, setQuoteText] = useState<string | null>(null);
  const wide = useWide();

  const load = useCallback(async () => {
    const r = await getRequest(id);
    setRequest(r.request); setEvents(r.events); setError(r.error); setLoaded(true);
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    if (request?.status !== "quoted") { setQuoteText(null); return; }
    listQuotes(request.id).then(q => setQuoteText(q[0] ? `Quote from Navium: ${formatMoney(q[0].currency, q[0].amount)}.` : null));
  }, [request?.id, request?.status]);

  async function cancel() {
    setBusy(true);
    const { error: e } = await supabase.rpc("cancel_request", { p_request_id: id });
    setBusy(false); setConfirming(false);
    if (e) setError(e.message); else load();
  }

  if (!loaded) return <Loading />;
  if (!request) return <Screen><ErrorText>{error ?? "This request was not found, or you do not have access to it."}</ErrorText></Screen>;

  const isOwner = profile?.id === request.client_id;
  // History shows the latest three entries, with the rest a tap away.
  const shown = allHistory ? events : events.slice(-3);
  const hidden = events.length - shown.length;
  const history = (
    <Section title="History">
      <Card>
        {hidden > 0 ? (
          <Button label={`Show ${hidden} earlier ${hidden === 1 ? "entry" : "entries"}`} kind="plain" onPress={() => setAllHistory(true)} />
        ) : null}
        {shown.map((e, i, list) => (
          <View key={e.id} style={{ flexDirection: "row", gap: space.md }}>
            <View style={{ alignItems: "center", width: 12 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 5, backgroundColor: i === list.length - 1 ? colors.brass : colors.steel, borderWidth: 2, borderColor: colors.surface }} />
              {i < list.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: colors.line, marginTop: 2 }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: i < list.length - 1 ? space.md : 0 }}><Body>{describeEvent(e)}</Body><Text style={styles.mono}>{formatStamp(e.created_at)}</Text></View>
          </View>
        ))}
      </Card>
    </Section>
  );
  const isAdmin = profile?.role === "admin";
  const stage = stageOf(request.status, !!request.disembarked_at);
  const tone = requestTone(request);
  const step = isAdmin ? adminNext(request) : isOwner ? clientNext(request, quoteText) : null;
  const tz = request.ports?.time_zone;
  const etaZone = utcOffsetLabel(tz, request.eta_local);
  const etdZone = utcOffsetLabel(tz, request.etd_local);
  const bar = step && !request.deleted_at ? <NextStepBar step={step} /> : null;
  return (
    <Screen wide footer={wide ? undefined : bar}>
      <Card>
        <View style={[styles.row, { alignItems: "flex-start" }]}>
          <View style={{ flexShrink: 1, gap: 2 }}>
            <Text style={{ color: colors.faint, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 }}>{request.ref}</Text>
            <Heading>{request.vessel_name}</Heading>
            <Text style={{ fontWeight: "600", color: colors.steel }}>{request.service_types?.name}</Text>
          </View>
          <StatusChip status={request.status} info={request} />
        </View>
        <StageTrack steps={STAGES} current={stage.current} stopped={stage.stopped} compact={!wide} tone={tone} />
        <Divider />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg, alignItems: "center" }}>
          <View style={{ flexGrow: 3, flexBasis: 320 }}>
            <DetailGrid>
              <Detail label="IMO" value={request.imo} mono />
              <Detail label="Port" value={`${request.ports?.name ?? ""}, ${request.ports?.country ?? ""} (${request.port_code})`} />
              <Detail label="ETA (local time)" value={`${formatLocal(request.eta_local)}${etaZone ? `  ${etaZone}` : ""}`} mono />
              <Detail label="ETD (local time)" value={`${formatLocal(request.etd_local)}${etdZone ? `  ${etdZone}` : ""}`} mono />
          {isAdmin && request.client?.full_name ? <Detail label="Client" value={request.client.full_name} /> : null}
              {request.agent ? <Detail label="Agent" value={request.agent} /> : null}
            </DetailGrid>
          </View>
          {request.ports?.lat != null ? (
            <View style={{ flexGrow: 1, flexBasis: 220, maxWidth: wide ? 340 : undefined }}>
              <PortMap height={wide ? 130 : 110} focus={request.ports} pins={[{ id: request.id, lat: request.ports.lat, lon: request.ports.lon, label: request.port_code, tone: stage.current >= STAGES.length ? "good" : step?.who === "you" ? "warn" : "info" }]} />
            </View>
          ) : null}
        </View>
        {request.remarks ? <><Divider /><Body muted>{request.remarks}</Body></> : null}
      </Card>
      {wide ? bar : null}

      {error ? <ErrorText>{error}</ErrorText> : null}
      {profile?.role === "admin" ? <AdminRequestPanel request={request} onChanged={load} history={history} /> : null}
      {isOwner ? <ClientRequestPanel request={request} onChanged={load} history={history} /> : null}
      {profile?.role === "admin" || isOwner ? null : history}

      {isOwner && CANCELLABLE.includes(request.status) ? (
        confirming ? (
          <Card>
            <Body>Cancel {request.ref}? This cannot be undone.</Body>
            <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
              <Button label="Yes, cancel request" kind="danger" onPress={cancel} busy={busy} />
              <Button label="Keep it" kind="plain" onPress={() => setConfirming(false)} />
            </View>
          </Card>
        ) : <Button label="Cancel request" kind="danger" onPress={() => setConfirming(true)} />
      ) : null}
    </Screen>
  );
}
