import { useCallback, useState } from "react";
import { Text, View, Pressable } from "react-native";
import { Icon, type IconName } from "@/components/icons";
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
            <NavCard icon="✓" title="Provider vetting" detail="Approve inspectors and service providers" badge={toReview ? `${toReview} to review` : undefined} onPress={() => router.push("/admin/vetting")} />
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
  const wide = useWide();

  const [b, setB] = useState<ProviderBundle | null>(null);
  const [jobs, setJobs] = useState<ProviderJob[]>([]);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [clocks, setClocks] = useState<Record<string, JobClock>>({});
  const [selected, setSelected] = useState("enquiries");
  const [showAll, setShowAll] = useState(false);
  const [testNotice, setTestNotice] = useState(false);
  const [selectedJob, setSelectedJob] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let live = true;

    if (profile) {
      loadProvider(profile.id).then(result => {
        if (live) setB(result);
      });
    }

    providerJobs().then(r => {
      if (live) {
        setJobs(r.data);
        setJobsError(r.error);
      }
    });

    providerReportClocks().then(r => {
      if (live) setClocks(r.clocks);
    });

    return () => { live = false; };
  }, [profile]));

  if (!b?.provider) {
    return <Screen wide><SkeletonCards count={3} /></Screen>;
  }

  const p = b.provider;
  const first = firstName(profile?.full_name ?? null);

  const gaps = documentGaps(
    b.services,
    b.offered,
    b.documents,
    todayUtc()
  );

  const missingDocs = gaps.reduce(
    (n, g) => n + g.missing.length + g.expired.length,
    0
  );

  const quoted = jobs.filter(j => j.reply === "accepted");

  const needsReply = jobs.filter(
    j => j.my_status === "awaiting"
  );

  const orders = jobs.filter(
    j => j.my_status === "confirmed"
  );

  const completed = orders.filter(
    j => j.request_status === "completed"
  );

  const inProgress = orders.filter(
    j => !["completed", "cancelled", "closed"].includes(
      j.request_status
    )
  );

  const awaitingApproval = jobs.filter(
    j => j.my_status === "nominated"
  );

  const groups: Record<string, ProviderJob[]> = {
    enquiries: jobs,
    quoted,
    pending: needsReply,
    orders,
    completed,
    progress: inProgress,
    approval: awaitingApproval,
  };

  const tiles: {
    key: string;
    label: string;
    value: string | number;
    icon: IconName;
  }[] = [
    {
      key: "enquiries",
      label: "Enquiries",
      value: jobs.length,
      icon: "requests",
    },
    {
      key: "quoted",
      label: "Quoted enquiries",
      value: quoted.length,
      icon: "docs",
    },
    {
      key: "pending",
      label: "Enquiries to quote",
      value: needsReply.length,
      icon: "services",
    },
    {
      key: "orders",
      label: "Orders",
      value: orders.length,
      icon: "jobs",
    },
    {
      key: "completed",
      label: "Completed orders",
      value: completed.length,
      icon: "vetting",
    },
    {
      key: "progress",
      label: "Orders in progress",
      value: inProgress.length,
      icon: "jobs",
    },
    {
      key: "approval",
      label: "Awaiting client approval",
      value: awaitingApproval.length,
      icon: "docs",
    },
    {
      key: "test",
      label: "Online Test",
      value: "Start Test",
      icon: "vetting",
    },
  ];

  const filtered = groups[selected] ?? jobs;

  const sorted = [...filtered].sort(
    (a, b) =>
      (b.eta_local ?? "").localeCompare(a.eta_local ?? "")
  );

  const visible = showAll ? sorted : sorted.slice(0, 5);

  const panel = {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    padding: 20,
  };

  const startTest = () => {
    setTestNotice(true);
  };

  const formatDate = (value: string) => {
    if (!value) return "—";

    const date = new Date(value);

    return isNaN(date.getTime())
      ? value
      : date.toLocaleDateString("en-GB");
  };

  const jobStatus = (j: ProviderJob) => {
    if (j.request_status === "completed") return "Completed";

    switch (j.my_status) {
      case "awaiting": return "To quote";
      case "accepted": return "Quoted";
      case "nominated": return "Awaiting approval";
      case "confirmed": return "Confirmed";
      case "declined": return "Declined";
      case "expired": return "Expired";
      case "not_selected": return "Not selected";
      case "cancelled": return "Cancelled";
      default: return j.my_status;
    }
  };

  const statusTint = (j: ProviderJob) => {
    if (j.request_status === "completed") return colors.good;

    if (j.my_status === "confirmed") return colors.good;

    if (
      j.my_status === "awaiting" ||
      j.my_status === "nominated"
    ) return colors.brass;

    if (
      j.my_status === "declined" ||
      j.my_status === "cancelled"
    ) return colors.crit;

    return colors.navy;
  };


  return (
    <Screen wide>

      {/* Welcome header */}

      <View style={{
        ...panel,
        padding: wide ? 28 : 20,
        flexDirection: wide ? "row" : "column",
        alignItems: wide ? "center" : "stretch",
        justifyContent: "space-between",
        gap: 20,
      }}>

        <View style={{ flex: 1, gap: 6 }}>

          <Text style={{
            color: colors.navy,
            fontSize: 12,
            fontWeight: "800",
            letterSpacing: 1,
          }}>
            {p.kind === "surveyor" ? "INSPECTOR DASHBOARD" : p.kind === "service_provider" ? "SERVICE PROVIDER DASHBOARD" : "PROVIDER DASHBOARD"}
          </Text>

          <Text style={{
            color: colors.navy,
            fontSize: wide ? 30 : 24,
            fontWeight: "800",
            letterSpacing: -0.3,
          }}>
            {first ? `Hi ${first}, welcome back` : "Welcome back"}
          </Text>

          <Text style={{
            color: colors.muted,
            fontSize: 15,
          }}>
            Manage your enquiries, inspections and professional profile.
          </Text>

          <View style={{ alignSelf: "flex-start", marginTop: 4 }}>
            <VettingChip
              status={p.vetting_status}
              label={VETTING_LABEL[p.vetting_status]}
            />
          </View>

        </View>

        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
        }}>
          <Button
            label="Update profile"
            onPress={() => router.push("/provider/profile")}
          />

          <Button
            label="Take test"
            kind="plain"
            onPress={startTest}
          />
        </View>

      </View>

      {testNotice ? (
        <Callout tone="warn">
          Online Test is not available yet.
        </Callout>
      ) : null}

      {p.vetting_reason ? (
        <Callout tone="warn">
          From Navium: {p.vetting_reason}
        </Callout>
      ) : null}

      {jobsError ? <ErrorText>{jobsError}</ErrorText> : null}

      {/* Eight dashboard cards */}

      {[tiles.slice(0, 4), tiles.slice(4, 8)].map(
        (group, rowIndex) => (
          <View key={rowIndex} style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 14,
          }}>

            {group.map(tile => {
              const active = selected === tile.key;

              return (
                <Pressable
                  key={tile.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    if (tile.key === "test") {
                      startTest();
                    } else {
                      setSelectedJob(null);
                      setSelected(tile.key);
                      setShowAll(false);
                    }
                  }}
                  style={({ pressed }) => ({
                    flex: wide ? 1 : undefined,
                    flexGrow: 1,
                    flexBasis: wide ? 0 : "45%",
                    minWidth: 0,
                    minHeight: 112,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                    padding: 20,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: active
                      ? colors.navy
                      : colors.line,
                    backgroundColor: active
                      ? colors.infoBg
                      : colors.surface,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >

                  <View style={{
                    width: 52,
                    height: 52,
                    borderRadius: 12,
                    backgroundColor: active ? colors.surface : colors.infoBg,
                    alignItems: "center",
                    justifyContent: "center",
                  }}>
                    <Icon
                      name={tile.icon}
                      size={24}
                      color={colors.navy}
                    />
                  </View>

                  <View style={{ flex: 1, gap: 4 }}>

                    <Text numberOfLines={1} style={{
                      color: colors.ink,
                      fontSize: 15,
                      fontWeight: "600",
                    }}>
                      {tile.label}
                    </Text>

                    <Text style={{
                      color: tile.key === "test" ? colors.navy : colors.ink,
                      fontSize: tile.key === "test" ? 24 : 34,
                      fontWeight: "800",
                      letterSpacing: -0.5,
                    }}>
                      {tile.value}
                    </Text>

                  </View>

                </Pressable>
              );
            })}

          </View>
        )
      )}

      {/* Latest enquiries and contact support */}

      <View style={{
        flexDirection: wide ? "row" : "column",
        alignItems: "flex-start",
        gap: 20,
      }}>

        <View style={{
          ...panel,
          flex: wide ? 2.2 : undefined,
          width: wide ? undefined : "100%",
          minWidth: 0,
          gap: 16,
        }}>

          <View style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}>

            <Text style={{
              color: colors.navy,
              fontSize: 22,
              fontWeight: "800",
              flex: 1,
            }}>
              {selected === "enquiries"
                ? "Latest enquiries"
                : tiles.find(t => t.key === selected)?.label}
            </Text>

            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAll(v => !v)}
            >
              <Text style={{
                color: colors.navy,
                fontSize: 14,
                fontWeight: "700",
              }}>
                {showAll ? "Show less" : "View all →"}
              </Text>
            </Pressable>

          </View>

          {wide ? (
            <View style={{
              flexDirection: "row",
              gap: 10,
              borderTopWidth: 1,
              borderBottomWidth: 1,
              borderColor: colors.line,
              paddingVertical: 14,
            }}>

              {[
                ["ENQUIRY", 1.6],
                ["VESSEL", 1],
                ["PORT", 1],
                ["TENTATIVE DATE", 1],
                ["STATUS", 1],
                ["", 0.55],
              ].map(([label, flex], i) => (
                <Text key={i} style={{
                  flex: Number(flex),
                  color: colors.muted,
                  fontSize: 12,
                  fontWeight: "700",
                  letterSpacing: 0.6,
                }}>
                  {label}
                </Text>
              ))}

            </View>
          ) : null}

          {visible.map(j => wide ? (

            <View key={j.offer_id} style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingVertical: 18,
              borderBottomWidth: 1,
              borderColor: colors.line,
            }}>

              <View style={{ flex: 1.6, gap: 4 }}>
                <Text style={{
                  color: colors.navy,
                  fontWeight: "700",
                  fontSize: 15,
                  lineHeight: 21,
                }}>
                  {j.service}
                </Text>

                <Text style={{
                  color: colors.muted,
                  fontSize: 12.5,
                }}>
                  {j.ref}
                </Text>
              </View>

              <Text style={{
                flex: 1,
                color: colors.ink,
                fontSize: 14,
              }}>
                {j.vessel_name || "—"}
              </Text>

              <Text style={{
                flex: 1,
                color: colors.ink,
                fontSize: 14,
              }}>
                {j.port_name}
              </Text>

              <Text style={{
                flex: 1,
                color: colors.ink,
                fontSize: 14,
              }}>
                {formatDate(j.eta_local)}
              </Text>

              <View style={{ flex: 1 }}>
                <View style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: 12,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: statusTint(j),
                  backgroundColor: colors.surfaceAlt,
                }}>
                  <Text style={{
                    color: statusTint(j),
                    fontSize: 12,
                    fontWeight: "700",
                  }}>
                    {jobStatus(j)}
                  </Text>
                </View>
              </View>

              <View style={{ flex: 0.55 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelectedJob(j.offer_id)}
                  style={{
                    paddingVertical: 11,
                    paddingHorizontal: 12,
                    backgroundColor: colors.infoBg,
                    borderRadius: 8,
                    alignItems: "center",
                  }}
                >
                  <Text style={{
                    color: colors.navy,
                    fontSize: 14,
                    fontWeight: "700",
                  }}>
                    View
                  </Text>
                </Pressable>
              </View>

            </View>

          ) : (
            <JobCard
              key={j.offer_id}
              job={j}
              clock={clocks[j.request_id]}
            />
          ))}

          {!visible.length ? (
            <EmptyState
              title="No enquiries found"
              text="There are no jobs in this category."
            />
          ) : null}

          {wide && selectedJob ? (
            <View style={{ gap: 10 }}>
              <Button
                label="Close details"
                kind="plain"
                onPress={() => setSelectedJob(null)}
              />

              {jobs.filter(j => j.offer_id === selectedJob)
                .map(j => (
                  <JobCard
                    key={j.offer_id}
                    job={j}
                    clock={clocks[j.request_id]}
                  />
                ))}
            </View>
          ) : null}

        </View>

        {/* Contact Support */}

        <View style={{
          ...panel,
          flex: wide ? 1 : undefined,
          width: wide ? undefined : "100%",
          gap: 18,
        }}>

          <Text style={{
            color: colors.navy,
            fontSize: 24,
            fontWeight: "800",
          }}>
            Contact Support
          </Text>

          {[
            {
              title: "General enquiries",
              detail: "Contact Navium for enquiry assistance.",
            },
            {
              title: "Portal support",
              detail: "Get help with your provider account.",
            },
            {
              title: "Inspection support",
              detail: "Assistance with inspections and reports.",
            },
          ].map(item => (
            <View key={item.title} style={{
              gap: 6,
              borderBottomWidth: 1,
              borderColor: colors.line,
              paddingBottom: 14,
            }}>

              <Text style={{
                color: colors.muted,
                fontSize: 14,
              }}>
                {item.title}
              </Text>

              <Text style={{
                color: colors.ink,
                fontSize: 15,
                lineHeight: 21,
              }}>
                {item.detail}
              </Text>

            </View>
          ))}

          <Text style={{
            color: colors.faint,
            fontSize: 12,
          }}>
            Official support contact details will be added here.
          </Text>

        </View>

      </View>

      {/* Preserve provider profile and document access */}

      <SectionTitle>Your profile</SectionTitle>

      <Grid min={280}>

        <NavCard
          icon="☺"
          title="My profile"
          detail="Experience, services and ports"
          onPress={() => router.push("/provider/profile")}
        />

        <NavCard
          icon="▤"
          title="Documents"
          detail={
            missingDocs
              ? `${missingDocs} required documents missing or expired`
              : "CV and certificates"
          }
          onPress={() => router.push("/provider/documents")}
        />

      </Grid>

    </Screen>
  );
}