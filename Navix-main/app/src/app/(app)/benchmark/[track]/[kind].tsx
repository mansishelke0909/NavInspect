import { SireBenchmark } from "@/components/SireBenchmark";
import { PscBenchmark } from "@/components/PscBenchmark";
import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Icon, type IconName } from "@/components/icons";
import { Card, EmptyState, Grid, Screen, styles } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { TRACKS } from "@/lib/benchmark-kinds";
import { colors, font, radius, space } from "@/lib/theme";

const SECTIONS: { title: string; detail: string; icon: IconName; pending: string }[] = [
  { title: "Inspection Reports", detail: "View historical inspection reports", icon: "docs", pending: "Report integration is pending. No benchmark reports have been connected yet." },
  { title: "Report Comparison", detail: "Compare previous and latest vessel reports", icon: "table", pending: "Comparable reports and approved finding definitions are required before comparisons can be calculated." },
  { title: "Benchmark Analytics", detail: "Analyse inspection findings", icon: "benchmark", pending: "Analytics will be available after category-specific metrics and report data are configured." },
  { title: "Performance Trends", detail: "Track vessel performance over time", icon: "vetting", pending: "Historical comparable inspection data is required to calculate trends." },
];

export default function BenchmarkCategoryScreen() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const { profile } = useAuth();
  const [active, setActive] = useState<string | null>(null);
  const category = TRACKS.navium.kinds.find(k => k.code === kind);
  const section = SECTIONS.find(s => s.title === active);
  if (profile?.role !== "admin" && profile?.role !== "client") return <Screen><EmptyState title="Benchmark unavailable" text="This section is available to administrators and clients." /></Screen>;
  if (!category) return <Screen><EmptyState title="Category not found" text="Return to Navium Benchmark and choose an inspection category." /></Screen>;
  return <>
    <Stack.Screen options={{ title: `${category.name} Benchmark` }} />
    <Screen wide>
      <View style={{ gap: 6, marginBottom: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={section ? `Back to ${category.name} Benchmark` : "Back to Navium Benchmark"} onPress={() => section ? setActive(null) : router.replace({ pathname: "/benchmark/[track]", params: { track: "navium" } })} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}>
            <View style={{ transform: [{ rotate: "180deg" }] }}><Icon name="chevron" size={14} color={colors.muted} /></View>
            <Text style={{ color: colors.muted, fontSize: font.small, fontWeight: "600" }}>{section ? `${category.name} Benchmark` : "Navium Benchmark"}</Text>
          </Pressable>
          <Text style={{ color: colors.faint, fontSize: font.small }}>/</Text>
          <Text style={{ color: colors.ink, fontSize: font.small, fontWeight: "600" }}>{section?.title ?? category.name}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: 12, rowGap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: 24, fontWeight: "800" }}>{section?.title ?? `${category.name} Benchmark`}</Text>
          <Text style={{ color: colors.muted, fontSize: font.small }}>{profile.role === "admin" ? "Company inspection insights" : "Your authorised vessel inspection insights"}</Text>
        </View>
      </View>
      {kind === "SI" ? (profile.role === "admin" ? <SireBenchmark /> : <Card><EmptyState title="SIRE data access pending" text="Company benchmark data requires approved client access and server-side permissions." /></Card>) : kind === "PSC" ? (profile.role === "admin" ? <PscBenchmark /> : <Card><EmptyState title="PSC data access pending" text="Company benchmark data requires approved client access and server-side permissions." /></Card>) : section ? <Card><EmptyState title="Data integration pending" text={section.pending} /></Card> : <Grid min={220}>
        {SECTIONS.map(s => <Pressable key={s.title} accessibilityRole="button" accessibilityLabel={s.title} onPress={() => setActive(s.title)} style={({ pressed }) => [styles.card, { padding: space.lg, gap: 12, height: 220 }, pressed && styles.pressed]}>
          <View style={{ width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.infoBg, alignItems: "center", justifyContent: "center" }}><Icon name={s.icon} size={26} color={colors.navy} /></View>
          <Text style={{ color: colors.ink, fontSize: font.title, fontWeight: "700", minHeight: 44 }}>{s.title}</Text>
          <Text style={{ color: colors.muted, fontSize: font.small, lineHeight: 19, flex: 1 }}>{s.detail}</Text>
          <View style={{ alignItems: "flex-end" }}><Icon name="chevron" color={colors.faint} size={18} /></View>
        </Pressable>)}
      </Grid>}
    </Screen>
  </>;
}
