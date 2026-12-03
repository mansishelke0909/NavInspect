// Search: requests (admin and clients) or jobs (providers) by reference, vessel, IMO number, port or client.
// Opened from the search button, the side menu, or Ctrl + K on the web.
import { useEffect, useRef, useState } from "react";
import { Platform, Text, TextInput, View } from "react-native";
import { Icon } from "@/components/icons";
import { JobCard } from "@/components/JobCard";
import { RequestCard } from "@/components/RequestCard";
import { Body, EmptyState, ErrorText, Grid, Screen, SkeletonCards } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { providerJobs, type ProviderJob } from "@/lib/jobs";
import { searchRequests } from "@/lib/requests";
import { matchesQuery } from "@/lib/stages";
import { colors, radius, shadow, space } from "@/lib/theme";
import type { RequestRow } from "@/lib/types";

export default function Search() {
  const { profile } = useAuth();
  const provider = profile?.role === "provider";
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [jobs, setJobs] = useState<ProviderJob[] | null>(null);
  const [allJobs, setAllJobs] = useState<ProviderJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => { if (provider) providerJobs().then(r => { setAllJobs(r.data); setError(r.error); }); }, [provider]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setRows(null); setJobs(null); return; }
    if (provider) {
      setJobs((allJobs ?? []).filter(j => matchesQuery([j.ref, j.service, j.port_name, j.port_code, j.port_country, j.vessel_name, j.imo, j.client_name, j.client_company], term)));
      return;
    }
    // Wait for a pause in typing before asking the database.
    const n = ++seq.current;
    const t = setTimeout(() => {
      setRows(null);
      searchRequests(term).then(r => { if (n === seq.current) { setRows(r.data); setError(r.error); } });
    }, 250);
    return () => clearTimeout(t);
  }, [q, provider, allJobs]);

  const term = q.trim();
  const count = provider ? jobs?.length : rows?.length;
  return (
    <Screen wide>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line,
        borderRadius: radius.md, paddingHorizontal: space.md, boxShadow: shadow.card }}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput value={q} onChangeText={setQ} autoFocus placeholder={provider ? "Search by reference, service, port or vessel" : "Search by NVX reference, vessel, IMO number, port or client"}
          placeholderTextColor={colors.faint} accessibilityLabel="Search" autoCapitalize="none" autoCorrect={false} returnKeyType="search"
          style={[{ flex: 1, paddingVertical: 14, fontSize: 16, color: colors.ink }, Platform.OS === "web" ? ({ outlineWidth: 0 } as object) : null]} />
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {term.length < 2 ? <Body muted>Type at least 2 characters. For example a reference such as NVX-000110, a vessel name, a 7-digit IMO number or a UN/LOCODE such as SGSIN.</Body>
        : count == null ? <SkeletonCards count={2} />
        : count === 0 ? <EmptyState title="No match" text={`Nothing matches "${term}".`} />
        : (
          <>
            <Text style={{ color: colors.muted, fontWeight: "600" }}>{count} found</Text>
            <Grid min={320}>
              {provider ? jobs!.map(j => <JobCard key={j.offer_id} job={j} />) : rows!.map(r => <RequestCard key={r.id} request={r} showClient={profile?.role === "admin"} />)}
            </Grid>
          </>
        )}
    </Screen>
  );
}
