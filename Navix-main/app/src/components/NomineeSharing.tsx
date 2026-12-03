// Admin: what the client can see of each nominee's documents and experience (migrations 18 and 19), with a link to
// Provider review where admin shares them. Clients see nothing a document or text admin has not shared.
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { styles } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { colors, space } from "@/lib/theme";

interface Sharing { id: string; name: string; shared: string[]; unshared: string[]; experience: boolean }

export function NomineeSharing({ providers }: { providers: { id: string; name: string | null }[] }) {
  const [rows, setRows] = useState<Sharing[] | null>(null);
  const key = providers.map(p => p.id).join(",");

  useEffect(() => {
    if (!providers.length) { setRows([]); return; }
    const ids = providers.map(p => p.id);
    Promise.all([
      supabase.from("provider_documents").select("*").in("provider_id", ids),
      supabase.from("providers").select("*").in("id", ids),
    ]).then(([d, p]) => {
      const docs = (d.data ?? []) as { provider_id: string; doc_type: string; client_path?: string | null }[];
      const pros = (p.data ?? []) as { id: string; client_experience?: string | null }[];
      if (docs.length && !("client_path" in docs[0])) { setRows([]); return; }   // before migration 18
      setRows(providers.map(pr => ({
        id: pr.id,
        name: pr.name ?? "Unnamed provider",
        shared: docs.filter(x => x.provider_id === pr.id && x.client_path).map(x => x.doc_type),
        unshared: docs.filter(x => x.provider_id === pr.id && !x.client_path).map(x => x.doc_type),
        experience: !!pros.find(x => x.id === pr.id)?.client_experience,
      })));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!rows?.length) return null;
  return (
    <View style={{ gap: space.xs }}>
      {rows.map(r => {
        const gaps = [
          r.unshared.length ? `${r.unshared.join(", ")} not shared` : "",
          r.shared.length + r.unshared.length === 0 ? "no documents uploaded" : "",
          r.experience ? "" : "no experience text saved",
        ].filter(Boolean);
        const [fg, bg] = gaps.length ? [colors.warn, colors.warnBg] : [colors.info, colors.infoBg];
        return (
          <View key={r.id} style={[styles.callout, { backgroundColor: bg, borderLeftColor: fg, gap: 4 }]}>
            <Text style={styles.body}>
              {gaps.length
                ? `What the client sees of ${r.name}: ${gaps.join("; ")}. The client cannot open a document until you share it.`
                : `The client can open ${r.name}'s ${r.shared.join(", ")} and sees the experience text you saved.`}
            </Text>
            <Pressable onPress={() => router.push({ pathname: "/admin/provider/[id]", params: { id: r.id } })} accessibilityRole="link" hitSlop={6}>
              <Text style={{ color: colors.navy, fontWeight: "700" }}>{gaps.length ? "Share on Provider review" : "Open Provider review"}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
