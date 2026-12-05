// Building blocks for the account and provider profile pages: a card with a header row,
// an even two-column grid of saved details, and a right-aligned row of form buttons.
import { Children, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Card, useWide } from "@/components/ui";
import { colors, font, mono, radius, space } from "@/lib/theme";

/** A card with its title (and optional note) on the left and an action, such as Edit, on the right. */
export function Panel({ title, note, action, children }: { title: string; note?: string; action?: ReactNode; children?: ReactNode }) {
  const body = Children.toArray(children).length > 0;
  return (
    <Card>
      <View style={[{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md }, body && { paddingBottom: space.md, borderBottomWidth: 1, borderColor: colors.line }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: font.title, fontWeight: "800" }}>{title}</Text>
          {note ? <Text style={{ color: colors.muted, fontSize: font.small }}>{note}</Text> : null}
        </View>
        {action}
      </View>
      {body ? <View style={{ gap: space.lg, paddingTop: space.xs }}>{children}</View> : null}
    </Card>
  );
}

/** Small outlined button that sits in a Panel header. */
export function EditButton({ onPress, label = "Edit" }: { onPress: () => void; label?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ hovered, pressed }: any) => ({ height: 36, minWidth: 76, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, borderWidth: 1, borderColor: colors.navy, backgroundColor: hovered || pressed ? colors.infoBg : "transparent" })}>
      <Text style={{ color: colors.navy, fontSize: font.small, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );
}

/** Saved details in two equal columns on wide screens, one column on phones. */
export function InfoGrid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: space.lg, columnGap: space.xl }}>{children}</View>;
}

export function InfoItem({ label, value, fixed, full, muted }: { label: string; value: ReactNode; fixed?: boolean; full?: boolean; muted?: boolean }) {
  const wide = useWide();
  return (
    <View style={{ width: wide && !full ? "47%" : "100%", gap: 4 }}>
      <Text style={{ color: colors.faint, fontSize: font.tiny, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" }}>{label}</Text>
      {typeof value === "string"
        ? <Text selectable style={[{ color: muted ? colors.muted : colors.ink, fontSize: font.body, fontWeight: "600", lineHeight: 22 }, fixed && { fontFamily: mono.regular, fontWeight: "500" }]}>{value}</Text>
        : value}
    </View>
  );
}

/** Form fields side by side on wide screens (two per row), stacked on phones. */
export function FieldGrid({ children }: { children: ReactNode }) {
  const wide = useWide();
  return <View style={{ flexDirection: wide ? "row" : "column", flexWrap: "wrap", columnGap: space.xl }}>{
    (Array.isArray(children) ? children : [children]).filter(Boolean).map((c, i) => <View key={i} style={{ width: wide ? "47%" : "100%" }}>{c}</View>)
  }</View>;
}

/** Cancel and Save at the bottom right of a form. */
export function FormActions({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: space.md, paddingTop: space.lg, borderTopWidth: 1, borderColor: colors.line }}>{children}</View>;
}

/** Read-only list of names as even pills. */
export function Pills({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <Text style={{ color: colors.muted, fontSize: font.body }}>{empty}</Text>;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
      {items.map(n => (
        <View key={n} style={{ paddingHorizontal: 14, height: 36, justifyContent: "center", borderRadius: radius.pill, backgroundColor: colors.infoBg, borderWidth: 1, borderColor: colors.line }}>
          <Text style={{ color: colors.navy, fontSize: font.small, fontWeight: "600" }}>{n}</Text>
        </View>
      ))}
    </View>
  );
}

/** A coloured status pill, e.g. the provider's type or vetting status. */
export function StatusPill({ text, tint }: { text: string; tint: string }) {
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, height: 30, borderRadius: radius.pill, borderWidth: 1, borderColor: tint }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tint }} />
      <Text style={{ color: tint, fontSize: font.small, fontWeight: "700" }}>{text}</Text>
    </View>
  );
}
