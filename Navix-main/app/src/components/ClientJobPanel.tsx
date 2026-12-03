// The client's side of an approved job: progress, the released report, rating, invoice status.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { CheckedByNavium } from "@/components/ReportParts";
import { Body, Button, Callout, Card, ErrorText, Field, Row, Rows, Section, styles } from "@/components/ui";
import { act } from "@/lib/jobs";
import { formatStamp } from "@/lib/requests";
import { clientReports, getBilling, INVOICE_LABEL, openReport, type Billing, type ClientReport } from "@/lib/reports";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import type { RequestRow } from "@/lib/types";

/** `more` are further sections (the confirmed provider, and the history on a wide screen) laid out in the same rows. */
export function ClientJobPanel({ request, onChanged, more }: { request: RequestRow; onChanged: () => void; more?: ReactNode }) {
  const [reports, setReports] = useState<ClientReport[]>([]);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [rating, setRating] = useState<{ score: number; comment: string | null } | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const released = request.status === "report_released" || request.status === "completed";

  const load = useCallback(async () => {
    const [r, b, rt] = await Promise.all([
      released ? clientReports(request.id) : Promise.resolve([]),
      getBilling(request.id),
      supabase.from("ratings").select("score, comment").eq("request_id", request.id).maybeSingle(),
    ]);
    setReports(r); setBilling(b); setRating((rt.data as { score: number; comment: string | null } | null) ?? null);
  }, [request.id, released]);
  useEffect(() => { load(); }, [load, request.status]);

  return (
    <Rows>
      {request.status === "approved" ? <Callout>Your provider is confirmed. Navium will share the report once it has been reviewed.</Callout> : null}
      {request.status === "attending" ? <Callout>The provider is attending your vessel.</Callout> : null}
      {request.status === "report_under_review" ? <Callout>The report is with Navium for review. You will be able to open it here once it is released.</Callout> : null}

      {released ? (
        <Section title="Report">
          {reports.map(r => (
            <Card key={r.report_id}>
              <Text style={{ fontWeight: "600", color: colors.ink }}>Released {formatStamp(r.released_at)}</Text>
              {r.release_note ? <Body>{r.release_note}</Body> : null}
              <CheckedByNavium items={r.checked_items} />
              <Button label="View report" onPress={async () => setError(await openReport(r.file_path, { title: `${request.vessel_name} report`, notes: [`Released ${formatStamp(r.released_at)}.`, r.release_note ?? "", r.checked_items?.length ? `Checked by Navium: ${r.checked_items.join("; ")}.` : ""].filter(Boolean).join("\n") }))} />
            </Card>
          ))}
          {error ? <ErrorText>{error}</ErrorText> : null}
          {rating === null ? <RateJob request={request} onDone={() => { onChanged(); load(); }} /> : null}
          {rating ? <Body muted>You rated this job {"★".repeat(rating.score)}{"☆".repeat(5 - rating.score)}{rating.comment ? `: "${rating.comment}"` : ""}</Body> : null}
        </Section>
      ) : null}

      {billing ? (
        <Card>
          <View style={styles.row}>
            <Text style={styles.label}>Navium invoice</Text>
            <Text style={{ fontWeight: "600", color: billing.client_invoice_status === "paid" ? colors.good : colors.ink }}>{INVOICE_LABEL[billing.client_invoice_status]}</Text>
          </View>
          {billing.client_invoice_ref ? <Text style={{ color: colors.muted }}>Invoice {billing.client_invoice_ref}{billing.client_invoiced_at ? ` · ${formatStamp(billing.client_invoiced_at)}` : ""}</Text> : null}
        </Card>
      ) : null}
      {more}
    </Rows>
  );
}

function RateJob({ request, onDone }: { request: RequestRow; onDone: () => void }) {
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!score) { setError("Choose 1 to 5 stars."); return; }
    setBusy(true); setError(null);
    const e = await act("client_rate_provider", { p_request_id: request.id, p_score: score, p_comment: comment.trim() || null });
    setBusy(false);
    if (e) setError(e); else onDone();
  }
  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>Rate this job</Text>
      <Body muted>Your rating helps Navium choose providers. The provider sees only their average score, not your comment.</Body>
      <Row wrap={false}>
        {[1, 2, 3, 4, 5].map(n => (
          <Pressable key={n} onPress={() => setScore(n)} accessibilityRole="radio" accessibilityState={{ checked: score === n }} accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`} hitSlop={6}>
            <Text style={{ fontSize: 32, color: n <= score ? colors.brass : colors.line }}>★</Text>
          </Pressable>
        ))}
      </Row>
      <Field label="Comment (optional)" value={comment} onChangeText={setComment} multiline />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label="Send rating" onPress={send} busy={busy} disabled={!score} />
    </Card>
  );
}
