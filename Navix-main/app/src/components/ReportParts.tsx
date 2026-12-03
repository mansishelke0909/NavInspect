// Shared pieces for report screens: picking a PDF, a report's history entry, downloading a report, and recording
// the provider's disembarkation.
import { useState } from "react";
import { Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Icon } from "@/components/icons";
import { Tap } from "@/components/motion";
import { Body, Button, Card, Choice, ErrorText, Row, styles } from "@/components/ui";
import { act } from "@/lib/jobs";
import { checkReportFile } from "@/lib/checks";
import { formatStamp } from "@/lib/requests";
import { downloadReport, openReport, REPORT_LABEL, type ReportRow } from "@/lib/reports";
import { colors, radius, space, themed } from "@/lib/theme";

export function PdfPicker({ file, onPick, label = "Choose PDF" }: { file: DocumentPicker.DocumentPickerAsset | null; onPick: (f: DocumentPicker.DocumentPickerAsset | null) => void; label?: string }) {
  const [error, setError] = useState<string | null>(null);
  async function pick() {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true, multiple: false });
    if (res.canceled) return;
    const asset = res.assets[0];
    const problem = checkReportFile(asset);
    if (problem) { setError(problem); onPick(null); return; }
    onPick(asset);
  }
  return (
    <View style={{ gap: 4 }}>
      <Button label={file ? "Choose a different PDF" : label} kind="plain" onPress={pick} />
      {file ? <Text style={{ color: colors.ink }}>{file.name}{file.size ? ` (${(file.size / 1048576).toFixed(1)} MB)` : ""}</Text> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const TONE: Record<ReportRow["status"], string> = themed(() => ({ under_review: colors.warn, returned: colors.crit, released: colors.good }));

/** One submitted report, as admin or the provider sees it (the client sees released reports only). */
export function ReportEntry({ report, viewer }: { report: ReportRow; viewer: "admin" | "provider" }) {
  const [error, setError] = useState<string | null>(null);
  const notes = [
    `${REPORT_LABEL[report.status]}. Submitted ${formatStamp(report.uploaded_at)}.`,
    report.provider_note ? `${viewer === "provider" ? "Your note to Navium" : "Provider's note"}: ${report.provider_note}` : "",
    report.admin_comment ? `Navium: ${report.admin_comment}` : "",
  ].filter(Boolean).join("\n");
  return (
    <Card style={{ gap: 4 }}>
      <View style={styles.row}>
        <Text style={{ color: colors.ink, fontWeight: "600" }}>Submitted {formatStamp(report.uploaded_at)}</Text>
        <Text style={{ color: TONE[report.status], fontWeight: "600" }}>{REPORT_LABEL[report.status]}</Text>
      </View>
      {report.provider_note ? <Text style={{ color: colors.muted }}>{viewer === "provider" ? "Your note to Navium" : "Provider's note"}: {report.provider_note}</Text> : null}
      {report.status === "returned" && report.admin_comment ? <Text style={{ color: colors.crit }}>Navium: {report.admin_comment}</Text> : null}
      {report.status === "released" && report.released_file_path ? <Text style={{ color: colors.muted }}>Navium released a revised version.</Text> : null}
      {viewer === "admin" && report.status === "released" ? <CheckedByNavium items={report.checked_items} /> : null}
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button label="View submitted report" kind="plain" onPress={async () => setError(await openReport(report.file_path, { title: "Submitted report", notes }))} />
        {viewer === "admin" ? <Button label="Download to edit" kind="plain" onPress={async () => setError(await downloadReport(report.file_path))} /> : null}
        {viewer === "admin" && report.released_file_path ? <Button label="View released report" kind="plain" onPress={async () => setError(await openReport(report.released_file_path!, { title: "Released report", notes }))} /> : null}
        {viewer === "admin" && report.released_file_path ? <Button label="Download released report" kind="plain" onPress={async () => setError(await downloadReport(report.released_file_path!))} /> : null}
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

/** The items Navium checked before releasing a report, with a tick beside each. Nothing when none were ticked. */
export function CheckedByNavium({ items }: { items: string[] | null | undefined }) {
  if (!items?.length) return null;
  return (
    <View accessible accessibilityLabel={`Checked by Navium: ${items.join(", ")}`}
      style={{ gap: 6, backgroundColor: colors.goodBg, borderRadius: radius.sm, paddingVertical: 10, paddingHorizontal: space.md }}>
      <Text style={{ color: colors.good, fontWeight: "800", fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase" }}>Checked by Navium</Text>
      {items.map(i => (
        <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
          <Icon name="check" size={16} color={colors.good} strokeWidth={2.4} />
          <Text style={{ flex: 1, color: colors.ink }}>{i}</Text>
        </View>
      ))}
    </View>
  );
}

/** Admin's tick list for a report under review: one row per checklist item. */
export function ChecklistTicks({ items, ticked, onChange }: { items: string[]; ticked: string[]; onChange: (ticked: string[]) => void }) {
  return (
    <View style={{ gap: 4 }}>
      {items.map(i => {
        const on = ticked.includes(i);
        return (
          <Tap key={i} onPress={() => onChange(on ? ticked.filter(t => t !== i) : [...ticked, i])} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
            accessibilityLabel={i} depth={0.98}
            style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: space.sm, borderRadius: radius.sm,
              backgroundColor: on ? colors.goodBg : "transparent" }}>
            <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: "center", justifyContent: "center",
              borderColor: on ? colors.good : colors.line, backgroundColor: on ? colors.good : colors.surface }}>
              {on ? <Icon name="check" size={15} color="#fff" strokeWidth={2.8} /> : null}
            </View>
            <Text style={{ flex: 1, color: colors.ink }}>{i}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

const AGO: { label: string; minutes: number }[] = [
  { label: "Now", minutes: 0 }, { label: "30 min ago", minutes: 30 }, { label: "1 h ago", minutes: 60 },
  { label: "2 h ago", minutes: 120 }, { label: "4 h ago", minutes: 240 }, { label: "8 h ago", minutes: 480 },
];

/**
 * Records that the provider has left the vessel, which starts the report clock. The provider records it on their
 * job; admin can record it for them (for example after a phone call). An earlier time can be chosen when there was
 * no signal on board.
 */
export function DisembarkCard({ requestId, who, reportHours, onDone }: { requestId: string; who: "provider" | "admin"; reportHours: number | null; onDone: () => void }) {
  const [ago, setAgo] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setError(null);
    const at = ago ? new Date(Date.now() - ago * 60000).toISOString() : null;
    const e = await act(who === "provider" ? "provider_mark_disembarked" : "admin_mark_disembarked", { p_request_id: requestId, p_at: at });
    setBusy(false);
    if (e) setError(e); else onDone();
  }
  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>{who === "provider" ? "Disembarked from the vessel?" : "Provider on board"}</Text>
      <Body muted>
        {who === "provider"
          ? `Mark it when you leave the vessel. Your report clock starts then${reportHours ? `: the report is due within ${reportHours} hours` : ""}.`
          : `Record the disembarkation if the provider tells you they have left the vessel. Their report clock starts then${reportHours ? ` (${reportHours} hours for this service)` : ""}.`}
      </Body>
      <Text style={styles.label}>Time of disembarkation</Text>
      <Row>{AGO.map(a => <Choice key={a.label} label={a.label} selected={a.minutes === ago} onPress={() => setAgo(a.minutes)} />)}</Row>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={who === "provider" ? "Mark disembarked" : "Record disembarkation"} onPress={save} busy={busy} />
    </Card>
  );
}
