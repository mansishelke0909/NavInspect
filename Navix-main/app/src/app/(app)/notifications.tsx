import { useCallback, useState } from "react";
import { Platform, Text, View } from "react-native";
import { FadeIn, PulseDot, Tap } from "@/components/motion";
import { router, useFocusEffect } from "expo-router";
import { Body, Button, Card, Choice, EmptyState, ErrorText, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { CHANNEL_LABEL, channelSwitches, listNotifications, markRead, mySettings, saveMySettings, type ChannelSwitch, type MySettings, type NotificationRow, type NotifyChannel } from "@/lib/notifications";
import { safeLink, timeAgo } from "@/lib/notify-format";
import { registerForPush, type PushState } from "@/lib/push";
import { colors, radius, shadow, space } from "@/lib/theme";

const PUSH_TEXT: Record<PushState, string> = {
  registered: "This phone receives push notifications.",
  denied: "Notifications are blocked for NavInspect in this phone's settings. Allow them there to receive push.",
  unsupported: Platform.OS === "web" ? "Push goes to the NavInspect phone app. On the web, notices appear in this list." : "Push needs a real phone.",
  "expo-go": "Push works in the installed NavInspect app, not in Expo Go. Notices still appear in this list.",
  "no-project": "Push starts with the store build of the NavInspect app. Notices still appear in this list.",
  error: "This phone could not be registered for push.",
};

export default function Notifications() {
  const { profile, session } = useAuth();
  const [rows, setRows] = useState<NotificationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<MySettings | null>(null);
  const [switches, setSwitches] = useState<ChannelSwitch[]>([]);
  const [push, setPush] = useState<{ state: PushState; detail?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const r = await listNotifications();
    setRows(r.data); setError(r.error);
  }, []);

  useFocusEffect(useCallback(() => {
    load();
    if (profile) mySettings(profile.id).then(setSettings);
    channelSwitches().then(setSwitches);
    registerForPush(false).then(setPush);
  }, [load, profile]));

  async function open(n: NotificationRow) {
    if (!n.read_at) {
      setRows(rs => rs?.map(r => r.id === n.id ? { ...r, read_at: new Date().toISOString() } : r) ?? null);
      markRead([n.id]);
    }
    const link = safeLink(n.link);
    if (link) router.push(link as never);
  }

  async function readAll() {
    const e = await markRead();
    if (e) setError(e); else load();
  }

  async function toggle(channel: NotifyChannel) {
    if (!settings) return;
    const next = { ...settings, [channel]: !settings[channel] };
    setSettings(next); setSaving(true);
    const e = await saveMySettings(next);
    setSaving(false);
    if (e) { setError(e); setSettings(settings); }
  }

  async function askPush() {
    setPush(await registerForPush(true));
  }

  if (!rows) return <Loading />;
  const unread = rows.filter(r => !r.read_at).length;
  const on = (c: NotifyChannel) => switches.find(s => s.channel === c)?.enabled ?? false;
  const channelNote: Record<NotifyChannel, string> = {
    push: !on("push") ? "Not in use yet." : push ? PUSH_TEXT[push.state] : "",
    email: !on("email") ? "Not in use yet." : `Sent to ${session?.user.email ?? "your sign-in email"}.`,
    whatsapp: !on("whatsapp") ? "Not in use yet."
      : profile?.whatsapp ? `Sent to ${profile.whatsapp}, for the main steps of each job.` : "Add your WhatsApp number in My account to receive WhatsApp messages.",
  };

  return (
    <Screen>
      <View style={styles.row}>
        <Heading>Notifications</Heading>
        {unread ? <Button label={`Mark all read (${unread})`} kind="plain" onPress={readAll} /> : null}
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {rows.length ? (
        <View style={{ gap: space.sm }}>
          {rows.map((n, i) => <FadeIn key={n.id} delay={Math.min(i, 8) * 50}><NotificationCard n={n} onPress={() => open(n)} /></FadeIn>)}
        </View>
      ) : <EmptyState title="No notifications yet" text="NavInspect tells you here when a request, job or report needs you." />}

      <SectionTitle>How NavInspect reaches you</SectionTitle>
      <Card>
        <Body muted>Every notice appears in this list. Choose where else NavInspect sends it.</Body>
        {settings ? (["push", "email", "whatsapp"] as NotifyChannel[]).map(c => (
          <View key={c} style={{ gap: 4 }}>
            <Row>
              <Choice role="checkbox" label={CHANNEL_LABEL[c]} selected={settings[c] && on(c)} onPress={() => { if (on(c) && !saving) toggle(c); }} />
            </Row>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{channelNote[c]}</Text>
          </View>
        )) : <Loading />}
        {Platform.OS !== "web" && on("push") && push?.state === "denied" ? <Button label="Allow notifications" kind="plain" onPress={askPush} /> : null}
      </Card>
    </Screen>
  );
}

function NotificationCard({ n, onPress }: { n: NotificationRow; onPress: () => void }) {
  const unread = !n.read_at;
  return (
    <Tap onPress={onPress} accessibilityRole="button" accessibilityLabel={`${unread ? "Unread. " : ""}${n.title}. ${n.body}`}
      style={({ pressed }) => [styles.card, { flexDirection: "row", gap: space.md, overflow: "hidden" }, unread && { borderColor: "rgba(56, 214, 245, 0.5)", boxShadow: shadow.glow }, pressed && styles.pressed]}>
      {unread ? <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, backgroundColor: colors.cyan }} /> : null}
      <View style={{ width: 10, paddingTop: 6 }}>
        {unread ? <PulseDot color={colors.cyan} size={8} /> : <View style={{ width: 8, height: 8, borderRadius: radius.pill }} />}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={[styles.row, { alignItems: "flex-start" }]}>
          <Text style={{ flex: 1, color: colors.ink, fontWeight: unread ? "800" : "600", fontSize: 15 }}>{n.title}</Text>
          <Text style={{ color: colors.faint, fontSize: 12 }}>{timeAgo(n.created_at)}</Text>
        </View>
        <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{n.body}</Text>
      </View>
    </Tap>
  );
}
