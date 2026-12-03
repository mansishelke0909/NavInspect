// The nominated provider's side of an approved job: attending, disembarkation and the report clock, report upload,
// Navium's feedback.
import { useCallback, useEffect, useState } from "react";
import type { DocumentPickerAsset } from "expo-document-picker";
import { DisembarkCard, PdfPicker, ReportEntry } from "@/components/ReportParts";
import { ReportClock } from "@/components/progress";
import { Body, Button, Callout, Card, ErrorText, Field, Section } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { act, type JobClock, type ProviderJob } from "@/lib/jobs";
import { listReports, submitReport, type ReportRow } from "@/lib/reports";

export function ProviderReportPanel({ job, clock, clockReady, onChanged }: { job: ProviderJob; clock: JobClock | null; clockReady: boolean; onChanged: () => void }) {
  const { profile } = useAuth();
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [file, setFile] = useState<DocumentPickerAsset | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setReports(await listReports(job.request_id, false)), [job.request_id]);
  useEffect(() => { load(); }, [load, job.request_status]);

  async function attending() {
    setBusy(true); setError(null);
    const e = await act("provider_mark_attending", { p_request_id: job.request_id });
    setBusy(false);
    if (e) setError(e); else onChanged();
  }

  async function submit() {
    if (!file || !profile) { setError("Choose the report PDF first."); return; }
    setBusy(true); setError(null);
    const e = await submitReport(job.request_id, profile.id, file, note);
    setBusy(false);
    if (e) setError(e); else { setFile(null); setNote(""); onChanged(); load(); }
  }

  const s = job.request_status;
  const returned = reports[0]?.status === "returned" ? reports[0] : null;
  const disembarked = !!clock?.disembarked_at;
  return (
    <Section title="Report">
      {s === "approved" ? (
        <Card>
          <Body>When you board or start the job, mark it as attending so Navium and the client can follow progress.</Body>
          <Button label="Mark attending" kind="plain" onPress={attending} busy={busy} />
        </Card>
      ) : null}
      {s === "attending" && clockReady && !disembarked ? (
        <DisembarkCard requestId={job.request_id} who="provider" reportHours={clock?.report_hours ?? null} onDone={onChanged} />
      ) : null}
      {s === "attending" && disembarked ? (
        <ReportClock disembarkedAt={clock!.disembarked_at!} dueAt={clock!.report_due_at} windowHours={clock!.report_hours} who="provider" />
      ) : null}
      {s === "approved" || s === "attending" ? (
        <Card>
          {returned ? <Callout tone="warn">Navium returned your report: {returned.admin_comment}</Callout> : null}
          <Body>{returned ? "Upload the corrected report." : "Upload your report as one PDF (up to 25 MB, photos included)."} Navium reviews it before the client sees it.</Body>
          <PdfPicker file={file} onPick={setFile} label="Choose report PDF" />
          <Field label="Note to Navium (optional, not shown to the client)" value={note} onChangeText={setNote} multiline />
          <Button label="Submit report" onPress={submit} busy={busy} disabled={!file} />
        </Card>
      ) : null}
      {s === "report_under_review" ? <Callout>Your report is with Navium for review.</Callout> : null}
      {s === "report_released" || s === "completed" ? <Callout>Navium released your report to the client{s === "completed" ? " and closed the job" : ""}. Send your invoice to Navium.</Callout> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {reports.map(r => <ReportEntry key={r.id} report={r} viewer="provider" />)}
    </Section>
  );
}
