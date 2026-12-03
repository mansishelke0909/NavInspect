import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { Badge, Body, Button, Callout, Card, EmptyState, ErrorText, GlassStat, Grid, Hero, Loading, NavCard, ProgressBar, Row, Screen, SectionTitle, SkeletonCards, StatTile, styles, ToneLegend, useWide, VettingChip } from "@/components/ui";
import { SearchButton } from "@/components/AppNav";
import { MapLegend, MapTitle, pinsFor, PortMap } from "@/components/PortMap";
import { RequestTable, ViewSwitch } from "@/components/RequestTable";
import { adminNext } from "@/lib/stages";
import { documentGaps, todayUtc } from "@/lib/checks";
import { loadProvider, type ProviderBundle } from "@/lib/providers";
import { VETTING_LABEL, type ProviderListItem } from "@/lib/types";
import { HeaderBrand } from "@/components/Brand";
import { RequestCard } from "@/components/RequestCard";
import { JobCard } from "@/components/JobCard";
import { providerJobs, providerReportClocks, type JobClock, type ProviderJob } from "@/lib/jobs";
import { myRating } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { countRequests, listRequests } from "@/lib/requests";
import { supabase } from "@/lib/supabase";
import { colors, space } from "@/lib/theme";
import type { RequestRow, RequestStatus } from "@/lib/types";

export default function Home() {
  const { profile } = useAuth();
  const wide = useWide();
  return (
    <>
      <Stack.Screen options={{
        headerTitle: wide ? "Dashboard" : () => <HeaderBrand />,
        headerRight: () => <SearchButton />,
      }} />
      {!profile ? <Loading /> : profile.role === "admin" ? <AdminHome name={profile.full_name} /> : profile.role === "provider" ? <ProviderHome /> : <ClientHome name={profile.full_name} />}
    </>
  );
}

function today(): string {
  return new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function firstName(name: string | null): string | null {
  return name?.trim().split(/\s+/)[0] || null;
}

function useRequests(statuses?: RequestStatus[]) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = statuses?.join(",") ?? "";
  useFocusEffect(useCallback(() => {
    let live = true;
    listRequests(statuses).then(r => { if (live) { setRows(r.data); setError(r.error); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]));
  return { rows, error };
}

const CLOSED: RequestStatus[] = ["completed", "cancelled", "closed"];
const CLIENT_DECIDES: RequestStatus[] = ["quoted", "nominated"];

function ClientHome({ name }: { name: string | null }) {
  const { rows, error } = useRequests();
  const all = rows ?? [];
  const open = all.filter(r => !CLOSED.includes(r.status));
  const closed = all.filter(r => CLOSED.includes(r.status));
  const decide = all.filter(r => CLIENT_DECIDES.includes(r.status)).length;
  const first = firstName(name);
  return (
    <Screen wide>
      <Hero eyebrow={today()} title={first ? `Hello, ${first}` : "Your requests"} subtitle="Vessel inspections and services, arranged by Navium.">
        <Row>
          <GlassStat label="Open" value={open.length} tone="info" hint="In progress with Navium" />
          <GlassStat label="Your decision" value={decide} tone={decide ? "warn" : "info"} hint="Quotes and nominees" />
          <GlassStat label="Completed" value={all.filter(r => r.status === "completed").length} tone="good" hint="All time" />
        </Row>
        <View style={{ alignSelf: "flex-start" }}><Button label="+  New request" kind="accent" onPress={() => router.push("/requests/new")} /></View>
      </Hero>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <SectionTitle>Open requests</SectionTitle>
      {open.length ? <ToneLegend /> : null}
      {!rows && !error ? <SkeletonCards count={2} /> : open.length ? <Grid min={320}>{open.map(r => <RequestCard key={r.id} request={r} />)}</Grid>
        : <EmptyState title="No open requests" text="Post one with New request. Navium will send you a quote." />}
      {closed.length ? <><SectionTitle>Closed</SectionTitle><Grid min={320}>{closed.map(r => <RequestCard key={r.id} request={r} />)}</Grid></> : null}
    </Screen>
  );
}

const ADMIN_FILTERS: { label: string; statuses?: RequestStatus[]; tone: "warn" | "info" | "good" | "brass"; hint: string }[] = [
  { label: "Needs action", statuses: ["submitted", "offered", "quote_declined", "quote_accepted", "report_under_review"], tone: "warn", hint: "Ask fees, quote, nominate, review" },
  { label: "In progress", statuses: ["quoted", "nominated", "approved", "attending", "report_released"], tone: "info", hint: "Waiting on others" },
  { label: "Completed", statuses: ["completed"], tone: "good", hint: "Jobs closed out" },
  { label: "All", tone: "brass", hint: "Every request" },
];

const OPEN: RequestStatus[] = ["submitted", "offered", "quoted", "quote_declined", "quote_accepted", "nominated", "approved", "attending", "report_under_review", "report_released"];

function AdminHome({ name }: { name: string | null }) {
  const wide = useWide();
  const [filter, setFilter] = useState(0);
  const [table, setTable] = useState(false);
  const { rows, error } = useRequests(ADMIN_FILTERS[filter].statuses);
  const { rows: open } = useRequests(OPEN);
  const [toReview, setToReview] = useState<number | null>(null);
  const [counts, setCounts] = useState<Partial<Record<RequestStatus, number>>>({});
  useFocusEffect(useCallback(() => {
    supabase.rpc("admin_list_providers").then(({ data }) => setToReview(((data as ProviderListItem[]) ?? []).filter(p => p.vetting_status === "pending").length));
    countRequests().then(setCounts);
  }, []));
  const total = (statuses?: RequestStatus[]) =>
    Object.entries(counts).filter(([s]) => !statuses || statuses.includes(s as RequestStatus)).reduce((n, [, c]) => n + (c ?? 0), 0);
  const first = firstName(name);
  const pins = pinsFor(open ?? [], r => (adminNext(r).who === "you" ? "warn" : "info"));
  const acting = total(ADMIN_FILTERS[0].statuses);
  return (
    <Screen wide>
      <PortMap pins={pins} height={wide ? 280 : 190} onPin={id => router.push({ pathname: "/requests/[id]", params: { id } })}>
        <MapTitle title="Operations" subtitle={`${first ? `Welcome back, ${first}. ` : ""}${today()}`} />
        <View pointerEvents="none" style={{ position: "absolute", left: 14, bottom: 12, right: 14 }}>
          <MapLegend items={[{ tone: "warn", label: `Your move (${acting})` }, { tone: "info", label: `Under way (${total(ADMIN_FILTERS[1].statuses)})` }]} />
        </View>
      </PortMap>
      <View accessibilityRole="tablist"><Grid min={160}>
        {ADMIN_FILTERS.map((f, i) => (
          <StatTile key={f.label} label={f.label} value={total(f.statuses)} tone={f.tone} hint={f.hint} selected={i === filter} onPress={() => setFilter(i)} />
        ))}
      </Grid></View>
      {wide ? null : (
        <>
          <SectionTitle>Manage</SectionTitle>
          <Grid min={240}>
            <NavCard icon="✓" title="Provider vetting" detail="Approve surveyors and service providers" badge={toReview ? `${toReview} to review` : undefined} onPress={() => router.push("/admin/vetting")} />
            <NavCard icon="◎" title="Clients" detail="Registered clients: details, requests, delete" onPress={() => router.push("/admin/clients")} />
            <NavCard icon="≡" title="Services" detail="Documents, time limits, rate card" onPress={() => router.push("/admin/services")} />
            <NavCard icon="⚓" title="Major ports" detail="Mark major ports by country" onPress={() => router.push("/admin/ports")} />
            <NavCard icon="$" title="Billing" detail="Client invoice status for each job" onPress={() => router.push("/admin/billing")} />
            <NavCard icon="◔" title="Notifications" detail="Push, email and WhatsApp; delivery log" onPress={() => router.push("/admin/notifications")} />
            <NavCard icon="⌫" title="Bin" detail="Deleted requests: restore or delete permanently" onPress={() => router.push("/admin/bin")} />
          </Grid>
        </>
      )}
      <SectionTitle right={
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <Text style={{ color: colors.muted, fontWeight: "600" }}>{ADMIN_FILTERS[filter].label}</Text>
          {wide ? <ViewSwitch table={table} onChange={setTable} /> : null}
        </View>
      }>Requests</SectionTitle>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {rows?.length ? <ToneLegend /> : null}
      {!rows ? <SkeletonCards /> : !rows.length ? <EmptyState title="Nothing here" text="No requests in this group." />
        : wide && table ? <RequestTable rows={rows} /> : <Grid min={320}>{rows.map(r => <RequestCard key={r.id} request={r} showClient />)}</Grid>}
    </Screen>
  );
}

function ProviderHome() {
  const { profile } = useAuth();
  const [b, setB] = useState<ProviderBundle | null>(null);
  const [jobs, setJobs] = useState<ProviderJob[]>([]);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [rating, setRating] = useState<{ avg_rating: number | null; rating_count: number } | null>(null);
  const [clocks, setClocks] = useState<Record<string, JobClock>>({});
  useFocusEffect(useCallback(() => {
    if (profile) loadProvider(profile.id).then(setB);
    providerJobs().then(r => { setJobs(r.data); setJobsError(r.error); });
    providerReportClocks().then(r => setClocks(r.clocks));
    myRating().then(setRating);
  }, [profile]));
  if (!b?.provider) return <Screen wide><SkeletonCards count={3} /></Screen>;
  const p = b.provider;
  const gaps = documentGaps(b.services, b.offered, b.documents, todayUtc());
  const steps = [
    { done: Boolean(p.kind && p.experience), text: "Describe yourself and your experience" },
    { done: b.offered.length > 0, text: "Choose the services you offer" },
    { done: b.ports.length > 0, text: "Add the ports you cover" },
    { done: b.offered.length > 0 && gaps.length === 0, text: "Upload the documents each service needs" },
  ];
  const doneSteps = steps.filter(s => s.done).length;
  const status: Record<string, string> = {
    pending: "Navium is reviewing your profile. You will receive job offers once it is approved.",
    approved: "Your profile is approved. Job enquiries from Navium appear below; send your fee for each.",
    rejected: "Navium did not approve your profile.",
    more_info: "Navium needs more information before approving your profile.",
  };
  const needsReply = jobs.filter(j => j.my_status === "awaiting");
  const active = jobs.filter(j => ["accepted", "nominated", "confirmed"].includes(j.my_status) && j.request_status !== "completed");
  const past = jobs.filter(j => !needsReply.includes(j) && !active.includes(j));
  const missingDocs = gaps.reduce((n, g) => n + g.missing.length + g.expired.length, 0);
  const first = firstName(profile?.full_name ?? null);
  return (
    <Screen wide>
      <Hero eyebrow={today()} title={first ? `Hello, ${first}` : "Jobs"} subtitle={status[p.vetting_status]}
        right={<VettingChip status={p.vetting_status} label={VETTING_LABEL[p.vetting_status]} />}>
        <Row>
          <GlassStat label="Fee needed" value={needsReply.length} tone={needsReply.length ? "warn" : "info"} hint="Job enquiries" />
          <GlassStat label="Active jobs" value={active.length} tone="info" hint="Fee sent and confirmed" />
          <GlassStat label="Rating" value={rating?.rating_count ? `★ ${rating.avg_rating}` : "–"} tone="brass"
            hint={rating?.rating_count ? `From ${rating.rating_count} job${rating.rating_count === 1 ? "" : "s"}` : "No ratings yet"} />
          <GlassStat label="Documents" value={missingDocs || "✓"} tone={missingDocs ? "bad" : "good"} hint={missingDocs ? "Missing or expired" : "All in order"} />
        </Row>
      </Hero>
      {p.vetting_reason ? <Callout tone="warn">From Navium: {p.vetting_reason}</Callout> : null}
      {jobsError ? <ErrorText>{jobsError}</ErrorText> : null}
      {needsReply.length ? <><SectionTitle>Send your fee</SectionTitle><Grid min={320}>{needsReply.map(j => <JobCard key={j.offer_id} job={j} />)}</Grid></> : null}
      {active.length ? <><SectionTitle>Fee sent and confirmed</SectionTitle><ToneLegend tones={["client", "navium", "confirmed", "onboard", "report", "alert", "done"]} /><Grid min={320}>{active.map(j => <JobCard key={j.offer_id} job={j} clock={clocks[j.request_id]} />)}</Grid></> : null}
      {!jobs.length && p.vetting_status === "approved" ? <EmptyState title="No job enquiries yet" text="Navium asks for your fee on jobs at the ports you cover, and within 1,000 nm of any major port you cover." /> : null}
      <SectionTitle>Your profile</SectionTitle>
      <Grid min={300}>
        <Card>
          <View style={styles.row}>
            <Text style={styles.label}>Profile set-up</Text>
            <Text style={{ color: colors.muted, fontWeight: "700" }}>{doneSteps} of {steps.length}</Text>
          </View>
          <ProgressBar value={doneSteps / steps.length} />
          <View style={{ gap: space.sm, marginTop: space.xs }}>
            {steps.map(s => (
              <View key={s.text} style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
                <Badge text={s.done ? "✓" : "·"} size={22} fg={s.done ? colors.good : colors.faint} bg={s.done ? colors.goodBg : colors.bg} />
                <Body muted={!s.done}>{s.text}</Body>
              </View>
            ))}
          </View>
        </Card>
        <View style={{ gap: space.md }}>
          <NavCard icon="☺" title="My profile" detail="Experience, services and ports" onPress={() => router.push("/provider/profile")} />
          <NavCard icon="▤" title="Documents" detail={gaps.length ? `${missingDocs} required documents missing or expired` : "CV and certificates"} onPress={() => router.push("/provider/documents")} />
        </View>
      </Grid>
      {past.length ? <><SectionTitle>Completed and past offers</SectionTitle><Grid min={320}>{past.map(j => <JobCard key={j.offer_id} job={j} clock={clocks[j.request_id]} />)}</Grid></> : null}
    </Screen>
  );
}
