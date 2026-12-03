// Admin's dense view of requests on the web: one row each, sortable by any column. Tap a row to open it.
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { DeadlineRing, StageTrack } from "./progress";
import { StatusChip } from "./ui";
import { formatLocal } from "@/lib/requests";
import { requestTone, sortRows, STAGES, stageOf, type SortKey } from "@/lib/stages";
import { colors, mono, radius, shadow, space } from "@/lib/theme";
import type { RequestRow } from "@/lib/types";

const COLUMNS: { key: SortKey | null; label: string; width: number; grow?: number }[] = [
  { key: "ref", label: "Ref", width: 108 },
  { key: "vessel", label: "Vessel", width: 160, grow: 2 },
  { key: "service", label: "Service", width: 160, grow: 2 },
  { key: "port", label: "Port", width: 130, grow: 1 },
  { key: "eta", label: "ETA (local)", width: 156 },
  { key: "stage", label: "Stage", width: 190, grow: 1 },
  { key: null, label: "Client", width: 140, grow: 1 },
  { key: null, label: "Due", width: 54 },
];

export function RequestTable({ rows }: { rows: RequestRow[] }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "eta", desc: false });
  const sorted = sortRows(rows, sort.key, sort.desc);
  const cell = (i: number) => ({ width: COLUMNS[i].width, flexGrow: COLUMNS[i].grow ?? 0, paddingHorizontal: 10, justifyContent: "center" as const });
  return (
    <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
      <View accessibilityRole="list" style={{ flexGrow: 1, minWidth: 1080, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, overflow: "hidden", boxShadow: shadow.card }}>
        <View style={{ flexDirection: "row", paddingVertical: 10, backgroundColor: colors.surfaceAlt, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          {COLUMNS.map((c, i) => {
            const on = c.key === sort.key;
            return (
              <Pressable key={c.label} disabled={!c.key} onPress={() => c.key && setSort(s => ({ key: c.key!, desc: s.key === c.key ? !s.desc : false }))}
                accessibilityRole={c.key ? "button" : undefined} accessibilityLabel={c.key ? `Sort by ${c.label}` : c.label} style={cell(i)}>
                <Text style={{ fontSize: 11, fontWeight: "800", letterSpacing: 0.8, textTransform: "uppercase", color: on ? colors.navy : colors.muted }}>
                  {c.label}{on ? (sort.desc ? " ↓" : " ↑") : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {sorted.map((r, n) => {
          const st = stageOf(r.status, !!r.disembarked_at);
          const tone = requestTone(r);
          const due = r.status === "nominated" ? r.approve_by : r.status === "attending" && r.disembarked_at ? r.report_due_at : r.status === "report_under_review" ? r.review_by : null;
          return (
            <Pressable key={r.id} onPress={() => router.push({ pathname: "/requests/[id]", params: { id: r.id } })} accessibilityRole="link"
              accessibilityLabel={`${r.ref}, ${r.vessel_name}`}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                flexDirection: "row", paddingVertical: 10, borderTopWidth: n ? 1 : 0, borderTopColor: colors.line,
                backgroundColor: pressed ? colors.infoBg : hovered ? colors.surfaceAlt : colors.surface,
              })}>
              <View style={cell(0)}><Text style={{ fontFamily: mono.regular, fontSize: 12.5, color: colors.muted }}>{r.ref}</Text></View>
              <View style={cell(1)}><Text numberOfLines={1} style={{ fontWeight: "700", color: colors.ink }}>{r.vessel_name}</Text></View>
              <View style={cell(2)}><Text numberOfLines={1} style={{ color: colors.steel, fontWeight: "600" }}>{r.service_types?.name}</Text></View>
              <View style={cell(3)}><Text numberOfLines={1} style={{ color: colors.ink }}>{r.ports?.name} <Text style={{ fontFamily: mono.regular, color: colors.muted, fontSize: 12 }}>{r.port_code}</Text></Text></View>
              <View style={cell(4)}><Text style={{ fontFamily: mono.regular, fontSize: 12.5, color: colors.ink }}>{formatLocal(r.eta_local)}</Text></View>
              <View style={[cell(5), { gap: 6 }]}>
                <StatusChip status={r.status} info={r} />
                <StageTrack steps={STAGES} current={st.current} stopped={st.stopped} labels={false} compact tone={tone} />
              </View>
              <View style={cell(6)}><Text numberOfLines={1} style={{ color: colors.muted }}>{r.client?.full_name ?? ""}</Text></View>
              <View style={[cell(7), { alignItems: "center" }]}>{due ? <DeadlineRing deadline={due} size={30} /> : null}</View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

/** Two buttons to switch between cards and the table. */
export function ViewSwitch({ table, onChange }: { table: boolean; onChange: (table: boolean) => void }) {
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, overflow: "hidden" }}>
      {[false, true].map(t => (
        <Pressable key={String(t)} onPress={() => onChange(t)} accessibilityRole="radio" accessibilityState={{ checked: table === t }} accessibilityLabel={t ? "Table view" : "Card view"}
          style={{ paddingHorizontal: space.md, paddingVertical: 6, backgroundColor: table === t ? colors.primary : colors.surface }}>
          <Text style={{ color: table === t ? "#fff" : colors.ink, fontWeight: "600", fontSize: 13 }}>{t ? "Table" : "Cards"}</Text>
        </Pressable>
      ))}
    </View>
  );
}
