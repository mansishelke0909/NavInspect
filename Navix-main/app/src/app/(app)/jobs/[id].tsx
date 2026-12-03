import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { FeeTermsPicker, FeeTermsView, feeTermsArgs } from "@/components/FeeTerms";
import { JobChip } from "@/components/JobCard";
import { ProviderReportPanel } from "@/components/ProviderReportPanel";
import { Body, Button, Callout, Card, Choice, Detail, DetailGrid, Divider, ErrorText, Field, Heading, Loading, Row, Rows, Screen, Section, styles, useWide } from "@/components/ui";
import { NextStepBar, StageTrack } from "@/components/progress";
import { PortMap } from "@/components/PortMap";
import { JOB_STAGES, jobStageOf, jobTone, providerNext, utcOffsetLabel } from "@/lib/stages";
import { supabase } from "@/lib/supabase";
import { parseAmount } from "@/lib/checks";
import { act, formatMoney, providerJobs, providerReportClocks, timeLeft, type FeeTerms, type JobClock, type ProviderJob } from "@/lib/jobs";
import { CURRENCIES, type Currency } from "@/lib/types";
import { formatLocal, formatStamp } from "@/lib/requests";
import { colors, space } from "@/lib/theme";

export default function JobDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [job, setJob] = useState<ProviderJob | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [currency, setCurrency] = useState<Currency>("USD");
  const [fee, setFee] = useState("");
  const [terms, setTerms] = useState<FeeTerms>({ includes: [], excludes: [] });
  const [notes, setNotes] = useState("");
  // The report clock (migration 21); `clockReady` is false until the migration is applied.
  const [clock, setClock] = useState<JobClock | null>(null);
  const [clockReady, setClockReady] = useState(false);
  const [port, setPort] = useState<{ lat: number | null; lon: number | null; time_zone: string | null } | null>(null);
  const wide = useWide();

  const load = useCallback(async () => {
    const [r, c] = await Promise.all([providerJobs(), providerReportClocks()]);
    const found = r.data.find(j => j.offer_id === id) ?? null;
    setJob(found); setError(r.error);
    setClock(found ? c.clocks[found.request_id] ?? null : null); setClockReady(c.available);
    setLoaded(true);
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    if (!job?.port_code) return;
    supabase.from("ports").select("lat, lon, time_zone").eq("code", job.port_code).maybeSingle().then(({ data }) => setPort(data as typeof port));
  }, [job?.port_code]);

  async function reply(accept: boolean) {
    const amount = accept ? parseAmount(fee) : null;
    if (accept && (amount === null || amount === "invalid")) { setError("Enter your fee above zero, with up to 2 decimals."); return; }
    setBusy(accept ? "accept" : "decline"); setError(null);
    const e = await act("provider_reply_offer", accept
      ? { p_offer_id: id, p_accept: true, p_currency: currency, p_amount: amount, ...feeTermsArgs(terms, notes, "p_fee_notes") }
      : { p_offer_id: id, p_accept: false });
    setBusy(null); setConfirmDecline(false);
    if (e) setError(e);
    load();
  }

  if (!loaded) return <Loading />;
  if (!job) return <Screen><ErrorText>{error ?? "This job offer was not found."}</ErrorText></Screen>;
  const left = timeLeft(job.reply_by);
  const stage = jobStageOf(job.my_status, job.request_status, !!clock?.disembarked_at);
  const step = providerNext(job.my_status, job.request_status, job.reply_by, clockReady ? clock : null);
  const tone = jobTone(job.my_status, job.request_status, clock);
  const etaZone = utcOffsetLabel(port?.time_zone, job.eta_local);
  const etdZone = utcOffsetLabel(port?.time_zone, job.etd_local);
  const bar = <NextStepBar step={step} />;

  return (
    <Screen wide footer={wide ? undefined : bar}>
      <Card>
        <View style={[styles.row, { alignItems: "flex-start" }]}>
          <View style={{ flexShrink: 1, gap: 2 }}>
            <Text style={{ color: colors.faint, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 }}>{job.ref}</Text>
            <Heading>{job.service}</Heading>
          </View>
          <JobChip status={job.my_status} job={job} clock={clock} />
        </View>
        <StageTrack steps={JOB_STAGES} current={stage.current} stopped={stage.stopped} compact={!wide} tone={tone} />
        <Divider />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg, alignItems: "center" }}>
          <View style={{ flexGrow: 3, flexBasis: 320 }}>
            <DetailGrid>
              <Detail label="Port" value={`${job.port_name}, ${job.port_country} (${job.port_code})`} />
              <Detail label="ETA (local time)" value={`${formatLocal(job.eta_local)}${etaZone ? `  ${etaZone}` : ""}`} mono />
              <Detail label="ETD (local time)" value={`${formatLocal(job.etd_local)}${etdZone ? `  ${etdZone}` : ""}`} mono />
            </DetailGrid>
          </View>
          {port?.lat != null ? (
            <View style={{ flexGrow: 1, flexBasis: 220, maxWidth: wide ? 340 : undefined }}>
              <PortMap height={wide ? 130 : 110} focus={port} pins={[{ id: job.offer_id, lat: port.lat, lon: port.lon, label: job.port_code, tone: step.who === "you" ? "warn" : "info" }]} />
            </View>
          ) : null}
        </View>
        {job.currency && job.amount != null ? (
          <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 14, gap: 4, marginTop: 4 }}>
            <Text style={{ color: colors.faint, fontSize: 11, fontWeight: "800", letterSpacing: 1.2 }}>YOUR FEE</Text>
            <Text style={{ fontSize: 28, fontWeight: "800", color: colors.navy, fontVariant: ["tabular-nums"] }}>{formatMoney(job.currency, job.amount)}</Text>
            <FeeTermsView includes={job.fee_includes} excludes={job.fee_excludes} notes={job.fee_notes} />
            <Body muted>Your fee to Navium. If the client approves you, you invoice Navium after the job; Navium pays you.</Body>
          </View>
        ) : null}
      </Card>
      {wide ? bar : null}

      {error ? <ErrorText>{error}</ErrorText> : null}

      {job.my_status === "awaiting" ? (
        <View style={{ gap: space.md }}>
          <Callout tone="warn">Navium asks for your fee for this job. Reply {left && left !== "Closed" ? `within ${left.replace(" left", "")}` : "soon"}{job.reply_by ? ` (by ${formatStamp(job.reply_by)})` : ""}. The vessel name, IMO number and client details are shared once the client approves you.</Callout>
          {confirmDecline ? (
            <Card>
              <Body>Decline this job? You cannot change your reply afterwards.</Body>
              <Row>
                <Button label="Yes, decline" kind="danger" onPress={() => reply(false)} busy={busy === "decline"} />
                <Button label="Back" kind="plain" onPress={() => setConfirmDecline(false)} />
              </Row>
            </Card>
          ) : (
            <Card>
              <Text style={{ fontWeight: "700", color: colors.ink }}>Your fee</Text>
              <Text style={styles.label}>Currency</Text>
              <Row>{CURRENCIES.map(c => <Choice key={c} label={c} selected={c === currency} onPress={() => setCurrency(c)} />)}</Row>
              <Field label={`Fee (${currency})`} value={fee} onChangeText={setFee} keyboardType="decimal-pad" hint="Your total fee for this job. You cannot change it after sending." />
              <FeeTermsPicker terms={terms} onChange={setTerms} notes={notes} onNotes={setNotes} notesLabel="Details of your fee (optional)"
                notesHint="Anything else Navium should know, e.g. launch fees at cost against receipts, or hotel for one night only." />
              <Row>
                <Button label="Send fee" onPress={() => reply(true)} busy={busy === "accept"} disabled={busy !== null} />
                <Button label="Decline" kind="plain" onPress={() => setConfirmDecline(true)} disabled={busy !== null} />
              </Row>
            </Card>
          )}
        </View>
      ) : null}
      {job.my_status === "expired" ? <Callout>The reply window closed before you answered.</Callout> : null}
      {job.my_status === "accepted" ? <Callout>Fee sent. Navium will tell you if you are nominated to the client.</Callout> : null}
      {job.my_status === "nominated" ? <Callout>Navium nominated you. Waiting for the client's approval.</Callout> : null}
      {job.my_status === "not_selected" ? <Callout>Another provider was chosen for this job.</Callout> : null}
      {job.my_status === "cancelled" ? <Callout tone="bad">This request was cancelled or closed.</Callout> : null}

      {job.my_status === "confirmed" ? (
        <Rows>
          <Section title="Vessel">
            <Card>
              <DetailGrid>
                <Detail label="Vessel" value={job.vessel_name ?? ""} />
                <Detail label="IMO" value={job.imo ?? ""} mono />
                {job.agent ? <Detail label="Agent" value={job.agent} /> : null}
              </DetailGrid>
              {job.remarks ? <Body>{job.remarks}</Body> : null}
            </Card>
          </Section>
          <Section title="Client">
            <Card>
              <DetailGrid>
                <Detail label="Name" value={job.client_name ?? ""} />
                {job.client_company ? <Detail label="Company" value={job.client_company} /> : null}
              </DetailGrid>
              <Body muted>Navium coordinates with the client. For anything about this job, contact Navium.</Body>
            </Card>
          </Section>
          <ProviderReportPanel job={job} clock={clock} clockReady={clockReady} onChanged={load} />
        </Rows>
      ) : null}
    </Screen>
  );
}
