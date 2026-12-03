import { Children, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type TextInputProps, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, font, maxWidth, mono, radius, shadow, space, themed } from "@/lib/theme";
import { STATUS_LABEL, type RequestStatus } from "@/lib/types";
import { requestTone, statusLabel, TONE_LABEL, TONE_ORDER, type Tone, type ToneInfo } from "@/lib/stages";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";
import { CountUp, FadeIn, PulseDot, Radar, RadarLoader, ScanLine, Shimmer, Tap } from "./motion";
import { Icon } from "./icons";
import { feelTick } from "@/lib/haptics";
import { decorative } from "@/lib/a11y";

export function Screen({ children, scroll = true, wide, top, footer }: { children: ReactNode; scroll?: boolean; wide?: boolean; top?: boolean; footer?: ReactNode }) {
  // Each section of the screen fades in a moment after the one above it.
  let n = 0;
  const staged = Children.map(children, c => (c == null || typeof c === "boolean" ? c : <FadeIn delay={Math.min(n++, 8) * 70}>{c}</FadeIn>));
  const body = <View style={[styles.content, { maxWidth: wide ? maxWidth.dashboard : maxWidth.form }]}>{staged}</View>;
  return (
    <SafeAreaView style={styles.screen} edges={top ? ["top", "left", "right", "bottom"] : ["left", "right", "bottom"]}>
      {wide ? <ChartGrid /> : null}
      {scroll ? <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">{body}</ScrollView> : body}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

/** A faint chart grid behind dashboards, like the graticule of a nautical chart. Decorative only. */
export function ChartGrid() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} {...decorative}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="navgrid" width={48} height={48} patternUnits="userSpaceOnUse">
            <Path d="M48 0H0V48" stroke={colors.grid} strokeWidth={1} fill="none" />
          </Pattern>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#navgrid)" />
      </Svg>
    </View>
  );
}

/** Grey placeholder cards in the shape of request cards, shown while a list loads. */
export function SkeletonCards({ count = 4, min = 320 }: { count?: number; min?: number }) {
  return (
    <View accessibilityLabel="Loading" accessibilityRole="progressbar">
      <Grid min={min}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[styles.card, { gap: 10 }]}>
            <View style={styles.row}><Shimmer width="55%" height={18} /><Shimmer width={80} height={20} radius={10} /></View>
            <Shimmer width="40%" />
            <Shimmer height={4} />
            <Shimmer width="80%" height={12} />
          </View>
        ))}
      </Grid>
    </View>
  );
}

/** A section that folds to one line: tap the header to open or close it. */
export function Collapsible({ title, summary, children, open: initiallyOpen = false }: { title: string; summary?: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={{ gap: space.sm }}>
      <Pressable onPress={() => setOpen(o => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}${open ? ", open" : ", folded"}`}
        style={({ pressed }) => [styles.row, { paddingVertical: 4, opacity: pressed ? 0.7 : 1 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexShrink: 1 }}>
          <View style={styles.sectionBar} />
          <Text style={styles.section} accessibilityRole="header">{title}</Text>
          {!open && summary ? <Text style={{ color: colors.muted, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>{summary}</Text> : null}
        </View>
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}><Icon name="chevron" size={18} color={colors.muted} /></View>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

// Where a Card sits: on the screen, as one card in a row of Rows (it fills the row's height), or inside such a card (drawn flat).
type CardPlace = "screen" | "cell" | "inset";
const CardPlaceContext = createContext<CardPlace>("screen");

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const place = useContext(CardPlaceContext);
  if (place === "screen") return <View style={[styles.card, style]}>{children}</View>;
  return (
    <View style={[styles.card, place === "cell" ? { flexGrow: 1 } : styles.inset, style]}>
      <CardPlaceContext.Provider value="inset">{children}</CardPlaceContext.Provider>
    </View>
  );
}

/** True on the web and tablets, where sections sit side by side in Rows. */
export function useWide(): boolean {
  return useWindowDimensions().width >= 960;
}

/**
 * Sections of a detail screen. On a wide screen they become rows of cards, two side by side; on a phone they stay
 * one under another, as before.
 */
export function Rows({ children }: { children: ReactNode }) {
  const wide = useWide();
  const items = Children.toArray(children);
  if (!items.length) return null;
  if (!wide) return <View style={{ gap: space.md }}>{items}</View>;
  return (
    <CardPlaceContext.Provider value="cell">
      <Grid min={440}>{items.map(c => <View style={{ flexGrow: 1 }}>{c}</View>)}</Grid>
    </CardPlaceContext.Provider>
  );
}

/** A titled section: on a phone, the title above its content; in Rows on a wide screen, one card holding both. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const place = useContext(CardPlaceContext);
  if (place !== "cell") return <View style={{ gap: space.md }}><SectionTitle>{title}</SectionTitle>{children}</View>;
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: 4 }}>
        <View style={styles.sectionBar} />
        <Text style={styles.section} accessibilityRole="header">{title}</Text>
      </View>
      {children}
    </Card>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text style={styles.heading} accessibilityRole="header">{children}</Text>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={[styles.row, { marginTop: space.md }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexShrink: 1 }}>
        <View style={styles.sectionBar} />
        <Text style={styles.section} accessibilityRole="header">{children}</Text>
      </View>
      {right}
    </View>
  );
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <Text style={[styles.body, muted && { color: colors.muted }]}>{children}</Text>;
}

export function Button({ label, onPress, kind = "primary", disabled, busy }: {
  label: string; onPress: () => void; kind?: "primary" | "plain" | "danger" | "accent"; disabled?: boolean; busy?: boolean;
}) {
  const filled = kind === "primary" || kind === "accent";
  const look = kind === "primary" ? styles.buttonPrimary : kind === "accent" ? styles.buttonAccent : kind === "danger" ? styles.buttonDanger : styles.buttonPlain;
  const text = kind === "primary" ? "#fff" : kind === "accent" ? colors.navyDeep : kind === "danger" ? colors.crit : colors.navy;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy }}
      onPress={onPress}
      disabled={disabled || busy}
      depth={0.96}
      style={({ pressed }) => [styles.button, look, (disabled || busy) && { opacity: 0.5 }, pressed && { opacity: 0.9 }]}
    >
      {busy ? <ActivityIndicator color={filled ? text : colors.navy} /> : <Text style={[styles.buttonText, { color: text }]}>{label}</Text>}
    </Tap>
  );
}

/** A labelled text input. With `password`, the text is hidden and an eye button shows or hides it. */
export function Field({ label, error, hint, password, ...input }: TextInputProps & { label: string; error?: string; hint?: string; password?: boolean }) {
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput
          placeholderTextColor={colors.faint}
          accessibilityLabel={label}
          {...input}
          secureTextEntry={password ? !shown : input.secureTextEntry}
          autoCapitalize={password ? "none" : input.autoCapitalize}
          autoCorrect={password ? false : input.autoCorrect}
          onFocus={e => { setFocused(true); input.onFocus?.(e); }}
          onBlur={e => { setFocused(false); input.onBlur?.(e); }}
          style={[
            styles.input,
            focused ? styles.inputFocused : null,
            error ? { borderColor: colors.crit } : null,
            input.multiline ? { minHeight: 88, textAlignVertical: "top" } : null,
            password ? { paddingRight: 48 } : null,
          ]}
        />
        {password ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? "Hide password" : "Show password"}
            onPress={() => setShown(v => !v)}
            hitSlop={8}
            style={({ pressed }) => [styles.eyeButton, pressed && { opacity: 0.6 }]}
          >
            <EyeIcon crossed={!shown} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** An eye drawn with plain views (no icon package); crossed out while the password is hidden. */
function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <View style={styles.eye}>
      <View style={styles.eyeOutline} />
      <View style={styles.eyePupil} />
      {crossed ? <View style={styles.eyeSlash} /> : null}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return <Text style={styles.error} accessibilityRole="alert">{children}</Text>;
}

export function Callout({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "bad" }) {
  const [fg, bg] = tone === "warn" ? [colors.warn, colors.warnBg] : tone === "bad" ? [colors.crit, colors.critBg] : [colors.info, colors.infoBg];
  return <View style={[styles.callout, { backgroundColor: bg, borderLeftColor: fg }]}><Text style={styles.body}>{children}</Text></View>;
}

/** A small coloured pill with a dot, used for every status in the app. */
export function Chip({ label, fg, bg }: { label: string; fg: string; bg: string }) {
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      {fg === colors.warn ? <PulseDot color={fg} size={6} /> : <View style={[styles.chipDot, { backgroundColor: fg }]} />}
      <Text style={[styles.chipText, { color: fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** Pill and edge colours for each tone (see `requestTone` in stages.ts): [text, background]. */
export const TONE_COLORS: Record<Tone, [string, string]> = themed(() => ({
  navium: [colors.info, colors.infoBg],
  client: [colors.warn, colors.warnBg],
  confirmed: [colors.teal, colors.tealBg],
  onboard: [colors.violet, colors.violetBg],
  report: [colors.orange, colors.orangeBg],
  alert: [colors.crit, colors.critBg],
  done: [colors.good, colors.goodBg],
  stopped: [colors.muted, colors.surfaceAlt],
}));

/** The colours of a request from its status alone (no deadlines). */
export function statusTone(status: RequestStatus): [string, string] {
  return TONE_COLORS[requestTone({ status })];
}

/**
 * A request's status pill. Pass the request's times (`info`) so the pill shows the disembarked step and turns red
 * when a deadline has passed.
 */
export function StatusChip({ status, info }: { status: RequestStatus; info?: Omit<ToneInfo, "status"> }) {
  const full = { ...info, status };
  const [fg, bg] = TONE_COLORS[requestTone(full)];
  return <Chip label={statusLabel(full, STATUS_LABEL[status])} fg={fg} bg={bg} />;
}

/** A small key to the tracker colours. */
export function ToneLegend({ tones = TONE_ORDER }: { tones?: Tone[] }) {
  return (
    <View accessible accessibilityLabel={`Colour key: ${tones.map(t => TONE_LABEL[t]).join(", ")}`}
      style={{ flexDirection: "row", flexWrap: "wrap", columnGap: space.md, rowGap: 4 }}>
      {tones.map(t => (
        <View key={t} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: TONE_COLORS[t][0] }} />
          <Text style={{ fontSize: 11.5, color: colors.muted }}>{TONE_LABEL[t]}</Text>
        </View>
      ))}
    </View>
  );
}

export function Loading() {
  return <RadarLoader />;
}

export const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, paddingBottom: space.xxl },
  footer: { paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.sm, backgroundColor: colors.bg, borderTopWidth: 1, borderTopColor: colors.line },
  content: { padding: space.lg, gap: space.md, width: "100%", alignSelf: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  card: { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, borderRadius: radius.md, padding: space.lg, gap: space.sm, boxShadow: shadow.card },
  inset: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: space.md, boxShadow: "none" },
  heading: { fontSize: font.heading, fontWeight: "700", color: colors.ink, letterSpacing: -0.3 },
  section: { fontSize: font.small, fontWeight: "700", color: colors.navy, letterSpacing: 1.2, textTransform: "uppercase" },
  sectionBar: { width: 3, height: 14, borderRadius: 2, backgroundColor: colors.brass },
  body: { fontSize: font.body, color: colors.ink, lineHeight: 22 },
  button: { borderRadius: radius.sm, paddingVertical: 13, paddingHorizontal: space.xl, alignItems: "center", justifyContent: "center", borderWidth: 1, minHeight: 48 },
  buttonPrimary: { backgroundColor: colors.primary, borderColor: colors.primary, boxShadow: shadow.card },
  buttonAccent: { backgroundColor: colors.brass, borderColor: colors.brass, boxShadow: shadow.card },
  buttonPlain: { backgroundColor: colors.surface, borderColor: colors.line },
  buttonDanger: { backgroundColor: colors.surface, borderColor: colors.critBg },
  buttonText: { fontSize: font.body, fontWeight: "700", letterSpacing: 0.2 },
  field: { gap: 6 },
  label: { fontSize: font.small, fontWeight: "600", color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 12, fontSize: font.body, color: colors.ink },
  inputFocused: { borderColor: colors.steel, backgroundColor: colors.surface },
  eyeButton: { position: "absolute", right: 0, top: 0, bottom: 0, width: 44, alignItems: "center", justifyContent: "center" },
  eye: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  eyeOutline: { position: "absolute", width: 20, height: 12, borderRadius: 10, borderWidth: 2, borderColor: colors.muted },
  eyePupil: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.muted },
  eyeSlash: { position: "absolute", width: 24, height: 2, borderRadius: 1, backgroundColor: colors.muted, transform: [{ rotate: "-45deg" }] },
  hint: { fontSize: 12, color: colors.muted },
  error: { fontSize: 13, color: colors.crit },
  callout: { borderRadius: radius.sm, padding: space.md, borderLeftWidth: 4 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: "flex-start", flexShrink: 0 },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  mono: { fontFamily: mono.regular, fontSize: 12.5, color: colors.muted, fontVariant: ["tabular-nums"] },
  pressed: { borderColor: colors.steel, boxShadow: shadow.raised },
}));

/** A pill that can be switched on and off, used for choices and filters. */
export function Choice({ label, selected, onPress, role = "radio" }: { label: string; selected: boolean; onPress: () => void; role?: "radio" | "checkbox" | "tab" }) {
  return (
    <Tap onPress={() => { feelTick(); onPress(); }} accessibilityRole={role} accessibilityState={role === "tab" ? { selected } : { checked: selected }} depth={0.94}
      style={({ pressed }) => ({
        paddingHorizontal: space.lg, paddingVertical: 9, borderRadius: radius.pill, borderWidth: 1,
        borderColor: selected ? colors.primary : colors.line, backgroundColor: selected ? colors.primary : colors.surface,
        opacity: pressed ? 0.85 : 1, boxShadow: selected ? shadow.glow : undefined,
      })}>
      <Text style={{ color: selected ? "#fff" : colors.ink, fontWeight: "600", fontSize: 14 }}>{label}</Text>
    </Tap>
  );
}

export function Row({ children, wrap = true }: { children: ReactNode; wrap?: boolean }) {
  return <View style={{ flexDirection: "row", flexWrap: wrap ? "wrap" : "nowrap", gap: space.sm, alignItems: "center" }}>{children}</View>;
}

/** Lays children out in columns that wrap: one column on a phone, more on a tablet or the web. */
export function Grid({ children, min = 240 }: { children: ReactNode; min?: number }) {
  const items = Array.isArray(children) ? children.flat() : [children];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
      {items.filter(Boolean).map((c, i) => <FadeIn key={i} delay={Math.min(i, 10) * 55} style={{ flexGrow: 1, flexBasis: min, minWidth: 0, maxWidth: "100%" }}>{c}</FadeIn>)}
    </View>
  );
}

/** A rounded square with initials or a symbol, used as an icon on cards. */
export function Badge({ text, fg = colors.navy, bg = colors.infoBg, size = 40 }: { text: string; fg?: string; bg?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: fg, fontWeight: "800", fontSize: size * 0.38 }}>{text}</Text>
    </View>
  );
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "N";
}

/** A tappable card that leads to another screen. */
export function NavCard({ title, detail, onPress, badge, icon }: { title: string; detail?: string; onPress: () => void; badge?: string; icon?: string }) {
  return (
    <Tap onPress={onPress} accessibilityRole="button" accessibilityLabel={title}
      style={({ pressed }) => [styles.card, { flexDirection: "row", alignItems: "center", gap: space.md }, pressed && styles.pressed]}>
      {icon ? <Badge text={icon} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: font.body, fontWeight: "700", color: colors.ink }}>{title}</Text>
        {detail ? <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{detail}</Text> : null}
        {badge ? <View style={{ marginTop: 4 }}><Chip label={badge} fg={colors.warn} bg={colors.warnBg} /></View> : null}
      </View>
      <Text style={{ color: colors.faint, fontSize: 22 }}>›</Text>
    </Tap>
  );
}

const VET_CHIP: Record<string, [string, string]> = themed(() => ({
  pending: [colors.warn, colors.warnBg],
  more_info: [colors.warn, colors.warnBg],
  approved: [colors.good, colors.goodBg],
  rejected: [colors.crit, colors.critBg],
}));
export function VettingChip({ status, label }: { status: string; label: string }) {
  const [fg, bg] = VET_CHIP[status] ?? [colors.info, colors.infoBg];
  return <Chip label={label} fg={fg} bg={bg} />;
}

/** The dark banner at the top of each dashboard. */
export function Hero({ eyebrow, title, subtitle, right, children }: { eyebrow?: string; title: string; subtitle?: string; right?: ReactNode; children?: ReactNode }) {
  return (
    <View style={heroStyles.hero}>
      <View style={heroStyles.glow} />
      <Radar size={300} style={heroStyles.radar} />
      <ScanLine />
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        <View style={{ flex: 1, gap: 4 }}>
          {eyebrow ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <PulseDot />
              <Text style={heroStyles.eyebrow}>{eyebrow}</Text>
            </View>
          ) : null}
          <Text style={heroStyles.title} accessibilityRole="header">{title}</Text>
          {subtitle ? <Text style={heroStyles.subtitle}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

const heroStyles = themed(() => StyleSheet.create({
  hero: { backgroundColor: colors.navyDeep, borderRadius: radius.lg, padding: space.xl, gap: space.lg, overflow: "hidden", boxShadow: shadow.raised, borderWidth: 1, borderColor: "rgba(56, 214, 245, 0.25)" },
  glow: { position: "absolute", right: -60, top: -110, width: 300, height: 300, borderRadius: 150, backgroundColor: "#2E5C7A", opacity: 0.3 },
  radar: { position: "absolute", right: -120, top: -120, opacity: 0.65 },
  eyebrow: { color: colors.brass, fontSize: font.tiny, fontWeight: "800", letterSpacing: 1.6, textTransform: "uppercase" },
  title: { color: colors.onDark, fontSize: font.display, fontWeight: "800", letterSpacing: -0.5 },
  subtitle: { color: colors.onDarkMuted, fontSize: font.body, lineHeight: 21 },
}));

/** One number on a dashboard, such as "Needs action: 3". Tapping it can filter the list below. */
export function StatTile({ label, value, tone = "info", hint, selected, onPress }: {
  label: string; value: string | number; tone?: "info" | "good" | "warn" | "bad" | "brass"; hint?: string; selected?: boolean; onPress?: () => void;
}) {
  const accent = { info: colors.steel, good: colors.good, warn: colors.warn, bad: colors.crit, brass: colors.brass }[tone];
  const inner = (
    <>
      <View style={[statStyles.bar, { backgroundColor: accent }]} />
      <Text style={statStyles.label} numberOfLines={1}>{label}</Text>
      {typeof value === "number"
        ? <CountUp value={value} style={[statStyles.value, { color: selected ? colors.navy : colors.ink }]} />
        : <Text style={[statStyles.value, { color: selected ? colors.navy : colors.ink }]}>{value}</Text>}
      {hint ? <Text style={statStyles.hint} numberOfLines={1}>{hint}</Text> : null}
    </>
  );
  const look = [styles.card, statStyles.tile, selected && { borderColor: colors.navy, borderWidth: 2, padding: space.lg - 1, boxShadow: shadow.glow }];
  if (!onPress) return <View style={look}>{inner}</View>;
  return (
    <Tap onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => [...look, pressed && styles.pressed]}>
      {inner}
    </Tap>
  );
}

const statStyles = themed(() => StyleSheet.create({
  tile: { gap: 2, overflow: "hidden", minHeight: 104 },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 4 },
  label: { color: colors.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" },
  value: { fontSize: 32, fontWeight: "800", letterSpacing: -0.5, fontVariant: ["tabular-nums"] },
  hint: { color: colors.faint, fontSize: 12 },
}));

/** A numbered section of a form, such as "1 Vessel". Panels sit side by side inside a Grid on wider screens. */
export function Panel({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    // flexGrow, not height "100%": panels side by side still share the row's height on wide screens, while on
    // phones (Android/iOS layout engine) a percentage height inside a scrolling list grew the first panel
    // without limit and pushed the rest of the form out of reach.
    <View style={[styles.card, { flexGrow: 1 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 4 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: "#fff", fontWeight: "800", fontSize: 13 }}>{n}</Text>
        </View>
        <Text style={{ fontWeight: "800", color: colors.navy, letterSpacing: 1.2, fontSize: 13, textTransform: "uppercase", flexShrink: 1 }} accessibilityRole="header">{title}</Text>
      </View>
      {children}
    </View>
  );
}

/** Fields side by side that wrap onto separate lines when there is no room. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>{children}</View>;
}

/** Label and value pairs on a detail screen. */
export function Detail({ label, value, mono: fixed }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 180, gap: 2, paddingVertical: 4 }}>
      <Text style={{ color: colors.faint, fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" }}>{label}</Text>
      <Text style={[{ color: colors.ink, fontSize: font.body, fontWeight: "600" }, fixed && { fontFamily: mono.regular, fontWeight: "500", fontVariant: ["tabular-nums"] }]}>{value}</Text>
    </View>
  );
}

export function DetailGrid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, rowGap: space.xs }}>{children}</View>;
}

export function Divider() {
  return <View style={{ height: 1, backgroundColor: colors.line, marginVertical: space.xs }} />;
}

export function EmptyState({ title, text }: { title: string; text?: string }) {
  return (
    <View style={{ borderWidth: 1, borderStyle: "dashed", borderColor: colors.line, borderRadius: radius.md, padding: space.xl, alignItems: "center", gap: 4, backgroundColor: colors.surface }}>
      <Text style={{ color: colors.ink, fontWeight: "700" }}>{title}</Text>
      {text ? <Text style={{ color: colors.muted, textAlign: "center", lineHeight: 20 }}>{text}</Text> : null}
    </View>
  );
}

export function ProgressBar({ value, tone = colors.good }: { value: number; tone?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const fill = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fill, { toValue: pct, duration: 900, delay: 200, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [fill, pct]);
  const width = fill.interpolate({ inputRange: [0, 100], outputRange: ["0%", "100%"] });
  return (
    <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.bg, overflow: "hidden" }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}>
      <Animated.View style={{ width, height: "100%", backgroundColor: tone, borderRadius: 4 }} />
    </View>
  );
}

/** A frosted panel with one figure, for the dark banner at the top of a dashboard. */
export function GlassStat({ label, value, hint, tone = "info" }: { label: string; value: string | number; hint?: string; tone?: "info" | "good" | "warn" | "bad" | "brass" }) {
  const accent = { info: colors.cyan, good: "#5BC98F", warn: "#E0B060", bad: "#F08A86", brass: colors.brass }[tone];
  return (
    <View style={{ flexGrow: 1, flexBasis: 130, padding: space.md, borderRadius: radius.md, backgroundColor: "rgba(255,255,255,0.06)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", gap: 2 }}
      accessible accessibilityLabel={`${label}: ${value}${hint ? `, ${hint}` : ""}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: accent }} />
        <Text style={{ color: colors.onDarkMuted, fontSize: 11, fontWeight: "700", letterSpacing: 1, textTransform: "uppercase" }} numberOfLines={1}>{label}</Text>
      </View>
      {typeof value === "number"
        ? <CountUp value={value} style={{ color: "#fff", fontSize: 28, fontWeight: "800", fontVariant: ["tabular-nums"] }} />
        : <Text style={{ color: "#fff", fontSize: 28, fontWeight: "800" }}>{value}</Text>}
      {hint ? <Text style={{ color: colors.onDarkMuted, fontSize: 12 }} numberOfLines={1}>{hint}</Text> : null}
    </View>
  );
}
