import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Body, Callout, Card, Chip, Choice, EmptyState, ErrorText, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { CHANNEL_LABEL, channelSwitches, deliveryLog, notifyKinds, setChannel, setKindWhatsapp, type ChannelSwitch, type DeliveryLogRow, type NotifyKind } from "@/lib/notifications";
import { formatStamp } from "@/lib/requests";
import { colors, space, themed } from "@/lib/theme";

const CHANNEL_HINT = {
  push: "Free. Reaches the NavInspect phone app once it is installed from the store.",
  email: "Needs the email service set up first (see the setup guide).",
  whatsapp: "Sent from the Navium WhatsApp number. Meta charges per message. Needs the WhatsApp setup and an approved template first.",
} as const;

const AUDIENCE = { admin: "To Navium admin", client: "To clients", provider: "To providers" } as const;

const STATUS_TONE: Record<DeliveryLogRow["status"], [string, string]> = themed(() => ({
  sent: [colors.good, colors.goodBg],
  pending: [colors.info, colors.infoBg],
  sending: [colors.info, colors.infoBg],
  failed: [colors.crit, colors.critBg],
  skipped: [colors.muted, colors.bg],
}));

export default function NotificationSettings() {
  const [switches, setSwitches] = useState<ChannelSwitch[] | null>(null);
  const [kinds, setKinds] = useState<NotifyKind[]>([]);
  const [log, setLog] = useState<DeliveryLogRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, k, l] = await Promise.all([channelSwitches(), notifyKinds(), deliveryLog(50)]);
    setSwitches(s); setKinds(k); setLog(l.data); setError(l.error);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function flipChannel(c: ChannelSwitch) {
    setSwitches(ss => ss?.map(s => s.channel === c.channel ? { ...s, enabled: !c.enabled } : s) ?? null);
    const e = await setChannel(c.channel, !c.enabled);
    if (e) { setError(e); load(); }
  }

  async function flipKind(k: NotifyKind) {
    setKinds(ks => ks.map(x => x.kind === k.kind ? { ...x, whatsapp: !k.whatsapp } : x));
    const e = await setKindWhatsapp(k.kind, !k.whatsapp);
    if (e) { setError(e); load(); }
  }

  if (!switches) return <Loading />;
  const waOn = switches.find(s => s.channel === "whatsapp")?.enabled ?? false;

  return (
    <Screen wide>
      <Heading>Notification settings</Heading>
      <Body muted>Every step in a job creates a notice in the app for the people concerned. Choose which channels also carry it. Each user can switch channels off for themselves.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}

      <SectionTitle>Channels</SectionTitle>
      <View style={{ gap: space.md }}>
        {switches.map(c => (
          <Card key={c.channel}>
            <View style={styles.row}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: colors.ink }}>{CHANNEL_LABEL[c.channel]}</Text>
              <Choice role="checkbox" label={c.enabled ? "On" : "Off"} selected={c.enabled} onPress={() => flipChannel(c)} />
            </View>
            <Body muted>{CHANNEL_HINT[c.channel]}</Body>
          </Card>
        ))}
      </View>

      <SectionTitle>Sent by WhatsApp</SectionTitle>
      {!waOn ? <Callout>WhatsApp is off. These choices apply once it is switched on.</Callout> : null}
      <Body muted>Each WhatsApp message is charged by Meta. Pick the notices worth a WhatsApp; the rest still go by push and email.</Body>
      {(["client", "provider", "admin"] as const).map(a => (
        <Card key={a}>
          <Text style={styles.label}>{AUDIENCE[a]}</Text>
          <Row>
            {kinds.filter(k => k.audience === a).map(k => (
              <Choice key={k.kind} role="checkbox" label={k.label} selected={k.whatsapp} onPress={() => flipKind(k)} />
            ))}
          </Row>
        </Card>
      ))}

      <SectionTitle>Recent deliveries</SectionTitle>
      {log.length ? (
        <Card>
          {log.map((d, i) => {
            const [fg, bg] = STATUS_TONE[d.status];
            return (
              <View key={d.delivery_id} style={{ gap: 2, paddingVertical: space.sm, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
                <View style={styles.row}>
                  <Text style={{ flex: 1, color: colors.ink, fontWeight: "600" }} numberOfLines={1}>{d.title}</Text>
                  <Chip label={d.status} fg={fg} bg={bg} />
                </View>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {CHANNEL_LABEL[d.channel]} to {d.recipient ?? "user"} · {formatStamp(d.created_at)}{d.attempts > 1 ? ` · ${d.attempts} attempts` : ""}
                </Text>
                {d.last_error && d.status !== "sent" ? <Text style={{ color: colors.crit, fontSize: 13 }}>{d.last_error}</Text> : null}
              </View>
            );
          })}
        </Card>
      ) : <EmptyState title="Nothing sent yet" text="Push, email and WhatsApp deliveries appear here with their outcome." />}
    </Screen>
  );
}
