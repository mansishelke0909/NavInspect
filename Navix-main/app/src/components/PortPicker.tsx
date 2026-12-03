import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Field, styles } from "./ui";
import { supabase } from "@/lib/supabase";
import { cleanPortQuery } from "@/lib/validation";
import { colors, radius, space } from "@/lib/theme";
import type { Port } from "@/lib/types";

/** Search the worldwide UN/LOCODE port list by name or code. Major ports are listed first. */
export function PortPicker({ value, onChange, error, label = "Port of call" }: { value: Port | null; onChange: (p: Port | null) => void; error?: string; label?: string }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<Port[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = cleanPortQuery(text);
    if (q.length < 2) { setResults([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      setBusy(true);
      const isCode = /^[A-Za-z]{2}[A-Za-z2-9]{0,3}$/.test(q) && q.length >= 3;
      const filter = isCode ? `code.ilike.${q.toUpperCase()}*,name_ascii.ilike.*${q}*` : `name_ascii.ilike.*${q}*,name.ilike.*${q}*`;
      const { data } = await supabase.from("ports")
        .select("code, country_code, country, name, name_ascii, time_zone, lat, lon, is_major")
        .or(filter).order("is_major", { ascending: false }).order("name_ascii").limit(20);
      if (live) { setResults((data as Port[]) ?? []); setBusy(false); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [text]);

  if (value) {
    return (
      <View style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <View style={[styles.card, styles.row]}>
          <View style={{ flexShrink: 1 }}>
            <Text style={{ fontWeight: "700", color: colors.ink }}>{value.name}</Text>
            <Text style={{ color: colors.muted }}>{value.country} · <Text style={styles.mono}>{value.code}</Text></Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => { onChange(null); setText(""); }}>
            <Text style={{ color: colors.navy, fontWeight: "600" }}>Change</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: space.xs }}>
      <Field label={label} value={text} onChangeText={setText} placeholder="Search by port name or UN/LOCODE, e.g. Singapore or SGSIN" autoCorrect={false} error={error} />
      {busy ? <ActivityIndicator color={colors.navy} /> : null}
      {results.length ? (
        <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, backgroundColor: colors.surface }}>
          {results.map((p, i) => (
            <Pressable key={p.code} accessibilityRole="button" onPress={() => { onChange(p); setText(""); }}
              style={({ pressed }) => ({ padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line, backgroundColor: pressed ? colors.bg : colors.surface })}>
              <Text style={{ color: colors.ink, fontWeight: "600" }}>{p.name}{p.is_major ? "  · major port" : ""}</Text>
              <Text style={{ color: colors.muted }}>{p.country} · <Text style={styles.mono}>{p.code}</Text></Text>
            </Pressable>
          ))}
        </View>
      ) : cleanPortQuery(text).length >= 2 && !busy ? <Text style={styles.hint}>No ports match “{text.trim()}”.</Text> : null}
    </View>
  );
}
