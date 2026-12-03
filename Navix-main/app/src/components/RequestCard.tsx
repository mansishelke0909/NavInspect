import { Text, View } from "react-native";
import { Tap } from "./motion";
import { router } from "expo-router";
import { StatusChip, styles, TONE_COLORS } from "./ui";
import { colors, font, space } from "@/lib/theme";
import { formatLocal } from "@/lib/requests";
import type { RequestRow } from "@/lib/types";
import { DeadlineRing, StageTrack } from "./progress";
import { requestTone, STAGES, stageOf } from "@/lib/stages";

export function RequestCard({ request, showClient }: { request: RequestRow; showClient?: boolean }) {
  const tone = requestTone(request);
  const [accent] = TONE_COLORS[tone];
  const stage = stageOf(request.status, !!request.disembarked_at);
  // The deadline that matters on this card: the client's approval, or (for admin) the provider's report clock and
  // the report review target.
  const deadline = request.status === "nominated" ? request.approve_by
    : showClient && request.status === "attending" && request.disembarked_at ? request.report_due_at
    : showClient && request.status === "report_under_review" ? request.review_by : null;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`${request.vessel_name}, ${request.service_types?.name ?? ""}, ${request.ref}`}
      onPress={() => router.push({ pathname: "/requests/[id]", params: { id: request.id } })}
      style={({ pressed }) => [styles.card, { overflow: "hidden", paddingLeft: space.lg + 4 }, pressed && styles.pressed]}
    >
      <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, backgroundColor: accent }} />
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text style={{ fontSize: font.title, fontWeight: "700", color: colors.ink }}>{request.vessel_name}</Text>
          <Text style={{ fontWeight: "600", color: colors.steel }}>{request.service_types?.name}</Text>
        </View>
        <StatusChip status={request.status} info={request} />
      </View>
      <StageTrack steps={STAGES} current={stage.current} stopped={stage.stopped} labels={false} compact tone={tone} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, rowGap: 4 }}>
        <Meta label="Port" value={`${request.ports?.name ?? ""} ${request.port_code}`} />
        <Meta label="ETA" value={formatLocal(request.eta_local)} mono />
        {showClient && request.client?.full_name ? <Meta label="Client" value={request.client.full_name} /> : null}
        <Meta label="Ref" value={request.ref} mono />
      </View>
      {deadline ? <DeadlineRing deadline={deadline} size={34} /> : null}
      </View>
    </Tap>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <Text style={{ fontSize: 13, color: colors.ink }}>
      <Text style={{ color: colors.faint, fontWeight: "700", fontSize: 11 }}>{label.toUpperCase()}  </Text>
      <Text style={mono ? styles.mono : undefined}>{value}</Text>
    </Text>
  );
}
