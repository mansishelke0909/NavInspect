// What a fee or quote includes and does not include: tick boxes for common items plus free-text notes.
import { Pressable, Text, View } from "react-native";
import { Body, Field, styles } from "@/components/ui";
import { FEE_ITEMS, feeTermsText, setFeeItem, type FeeTerms } from "@/lib/jobs";
import { colors, radius, space } from "@/lib/theme";

type Side = "includes" | "excludes" | null;
const OPTIONS: { side: Side; label: string }[] = [{ side: "includes", label: "Included" }, { side: "excludes", label: "Not included" }, { side: null, label: "Not stated" }];

export function FeeTermsPicker({ terms, onChange, notes, onNotes, notesLabel, notesHint }: {
  terms: FeeTerms; onChange: (t: FeeTerms) => void; notes: string; onNotes: (s: string) => void; notesLabel: string; notesHint: string;
}) {
  return (
    <>
      <Text style={styles.label}>What the price covers</Text>
      <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, overflow: "hidden" }}>
        {FEE_ITEMS.map((item, n) => {
          const side: Side = terms.includes.includes(item) ? "includes" : terms.excludes.includes(item) ? "excludes" : null;
          return (
            <View key={item} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm,
              paddingVertical: 8, paddingHorizontal: space.md, borderTopWidth: n ? 1 : 0, borderTopColor: colors.line, backgroundColor: side ? colors.surfaceAlt : colors.surface }}>
              <Text style={{ color: colors.ink, fontWeight: side ? "700" : "500", flexShrink: 1 }}>{item}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel={item} style={{ flexDirection: "row", borderWidth: 1, borderColor: colors.line, borderRadius: 8, overflow: "hidden" }}>
                {OPTIONS.map(o => {
                  const on = side === o.side;
                  const bg = !on ? colors.surface : o.side === "includes" ? colors.good : o.side === "excludes" ? colors.crit : colors.line;
                  return (
                    <Pressable key={o.label} onPress={() => onChange(setFeeItem(terms, item, o.side))} accessibilityRole="radio" accessibilityState={{ checked: on }}
                      accessibilityLabel={`${item}: ${o.label}`} hitSlop={4}
                      style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: bg, opacity: pressed ? 0.8 : 1 })}>
                      <Text style={{ fontSize: 12, fontWeight: "700", color: on && o.side ? colors.surface : on ? colors.ink : colors.muted }}>{o.side === null ? "–" : o.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      </View>
      <Field label={notesLabel} value={notes} onChangeText={onNotes} multiline maxLength={2000} hint={notesHint} />
    </>
  );
}

/** "Includes: ... Excludes: ..." and the notes, or nothing when none were given. */
export function FeeTermsView({ includes, excludes, notes }: { includes?: string[] | null; excludes?: string[] | null; notes?: string | null }) {
  const text = feeTermsText(includes, excludes);
  return (
    <>
      {text ? <Body>{text}</Body> : null}
      {notes ? <Body muted>{notes}</Body> : null}
    </>
  );
}

/** The optional database arguments, sent only when filled in. */
export function feeTermsArgs(terms: FeeTerms, notes: string, notesArg: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (terms.includes.length) out.p_includes = terms.includes;
  if (terms.excludes.length) out.p_excludes = terms.excludes;
  if (notes.trim()) out[notesArg] = notes.trim();
  return out;
}
