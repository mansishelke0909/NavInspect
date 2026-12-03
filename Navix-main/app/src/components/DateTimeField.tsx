// A form field that opens a calendar and a time chooser. The value is port local time, "YYYY-MM-DD HH:MM".
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Button, styles } from "@/components/ui";
import { addMonths, describeValue, fromValue, monthGrid, MONTHS, toValue, WEEKDAYS } from "@/lib/calendar";
import { colors, font, radius, shadow, space } from "@/lib/theme";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const pad = (n: number) => String(n).padStart(2, "0");

function today(): { y: number; mo: number; d: number } {
  const t = new Date();
  return { y: t.getFullYear(), mo: t.getMonth() + 1, d: t.getDate() };
}
const dayKey = (y: number, mo: number, d: number) => y * 10000 + mo * 100 + d;

export function DateTimeField({ label, value, onChange, error, hint, minDate, openAt }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: string;
  /** Earliest day that can be chosen, "YYYY-MM-DD HH:MM" or empty for no limit. */
  minDate?: string;
  /** Value to open the calendar at when this field is still empty. */
  openAt?: string;
}) {
  const [open, setOpen] = useState(false);
  const shown = describeValue(value);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${shown ?? "not set"}`}
        style={({ pressed }) => [styles.input, { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, error ? { borderColor: colors.crit } : null, pressed && styles.inputFocused]}>
        <Text style={{ fontSize: font.body, color: shown ? colors.ink : colors.faint }}>{shown ?? "Choose date and time"}</Text>
        <Text style={{ color: colors.steel, fontWeight: "700" }}>📅</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {open ? <Picker label={label} value={value} minDate={minDate} openAt={openAt} onClose={() => setOpen(false)} onDone={v => { onChange(v); setOpen(false); }} /> : null}
    </View>
  );
}

function Picker({ label, value, minDate, openAt, onClose, onDone }: {
  label: string; value: string; minDate?: string; openAt?: string; onClose: () => void; onDone: (v: string) => void;
}) {
  const start = fromValue(value) ?? fromValue(openAt ?? "");
  const t = today();
  const [month, setMonth] = useState(start ? { y: start.y, mo: start.mo } : { y: t.y, mo: t.mo });
  const [day, setDay] = useState<{ y: number; mo: number; d: number } | null>(fromValue(value) ? { y: start!.y, mo: start!.mo, d: start!.d } : null);
  const [hour, setHour] = useState(start?.h ?? 8);
  const [minute, setMinute] = useState(start ? start.mi - (start.mi % 5) : 0);
  const min = fromValue(minDate ?? "");
  // Port local time can be up to a day behind the device, so yesterday stays selectable.
  const floor = min ? dayKey(min.y, min.mo, min.d) : dayKey(t.y, t.mo, t.d) - 1;
  const isToday = (d: number) => month.y === t.y && month.mo === t.mo && d === t.d;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(6, 27, 49, 0.55)", justifyContent: "center", padding: space.lg }} onPress={onClose} accessibilityLabel="Close">
        <Pressable onPress={() => {}} style={{ backgroundColor: colors.surface, borderRadius: radius.lg, maxWidth: 420, width: "100%", alignSelf: "center", maxHeight: "92%", boxShadow: shadow.raised, overflow: "hidden" }}>
          <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
            <Text style={{ fontSize: font.title, fontWeight: "800", color: colors.ink }}>{label}</Text>

            <View style={styles.row}>
              <NavButton text="‹" label="Previous month" onPress={() => setMonth(addMonths(month.y, month.mo, -1))} />
              <Text style={{ fontWeight: "700", fontSize: font.body, color: colors.ink }}>{MONTHS[month.mo - 1]} {month.y}</Text>
              <NavButton text="›" label="Next month" onPress={() => setMonth(addMonths(month.y, month.mo, 1))} />
            </View>

            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row" }}>
                {WEEKDAYS.map(w => <Text key={w} style={{ flex: 1, textAlign: "center", color: colors.faint, fontSize: 12, fontWeight: "700" }}>{w}</Text>)}
              </View>
              {monthGrid(month.y, month.mo).map((week, i) => (
                <View key={i} style={{ flexDirection: "row" }}>
                  {week.map((d, j) => {
                    if (!d) return <View key={j} style={{ flex: 1, height: 40 }} />;
                    const disabled = dayKey(month.y, month.mo, d) < floor;
                    const on = day?.y === month.y && day.mo === month.mo && day.d === d;
                    return (
                      <Pressable key={j} disabled={disabled} onPress={() => setDay({ y: month.y, mo: month.mo, d })}
                        accessibilityRole="button" accessibilityState={{ selected: on, disabled }} accessibilityLabel={`${d} ${MONTHS[month.mo - 1]} ${month.y}`}
                        style={{ flex: 1, height: 40, padding: 2, alignItems: "center" }}>
                        <View style={{ width: 36, height: 36, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: on ? colors.primary : "transparent", borderWidth: isToday(d) && !on ? 1 : 0, borderColor: colors.brass }}>
                          <Text style={{ color: on ? "#fff" : disabled ? colors.line : colors.ink, fontWeight: on ? "800" : "500" }}>{d}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>

            <Text style={styles.label}>Hour (port local time)</Text>
            <ChipGrid items={HOURS} selected={hour} onPick={setHour} />
            <Text style={styles.label}>Minute</Text>
            <ChipGrid items={MINUTES} selected={minute} onPick={setMinute} />

            <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: space.md }}>
              <Text style={{ color: day ? colors.ink : colors.muted, fontWeight: "700", textAlign: "center" }}>
                {day ? describeValue(toValue({ ...day, h: hour, mi: minute })) : "Choose a day"}
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}><Button label="Cancel" kind="plain" onPress={onClose} /></View>
              <View style={{ flex: 1 }}><Button label="Set" disabled={!day} onPress={() => day && onDone(toValue({ ...day, h: hour, mi: minute }))} /></View>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function NavButton({ text, label, onPress }: { text: string; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? colors.line : colors.bg })}>
      <Text style={{ fontSize: 22, color: colors.navy, fontWeight: "700", marginTop: -2 }}>{text}</Text>
    </Pressable>
  );
}

function ChipGrid({ items, selected, onPick }: { items: number[]; selected: number; onPick: (n: number) => void }) {
  const rows: number[][] = [];
  for (let i = 0; i < items.length; i += 6) rows.push(items.slice(i, i + 6));
  return (
    <View style={{ gap: 6 }} accessibilityRole="radiogroup">
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 6 }}>
          {row.map(n => {
            const on = n === selected;
            return (
              <Pressable key={n} onPress={() => onPick(n)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={pad(n)}
                style={{ flex: 1, paddingVertical: 8, borderRadius: radius.sm, alignItems: "center", borderWidth: 1, borderColor: on ? colors.navy : colors.line, backgroundColor: on ? colors.primary : colors.surface }}>
                <Text style={{ color: on ? "#fff" : colors.ink, fontWeight: "600" }}>{pad(n)}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
