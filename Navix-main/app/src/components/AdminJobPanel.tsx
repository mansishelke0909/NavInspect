// Admin's side of an approved job: disembarkation and the report clock, report review and release (with Navium's
// edited copy, before or after release), client invoice status, completion.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { DocumentPickerAsset } from "expo-document-picker";
import { ChecklistTicks, DisembarkCard, PdfPicker, ReportEntry } from "@/components/ReportParts";
import { ReportClock } from "@/components/progress";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Row, Rows, Section, styles } from "@/components/ui";
import { act, timeLeft } from "@/lib/jobs";
import { formatStamp } from "@/lib/requests";
import { downloadReport, getBilling, INVOICE_LABEL, listReports, releaseReport, replaceReleasedReport, reportChecklist, serviceReportHours, type Billing, type InvoiceStatus, type ReportRow } from "@/lib/reports";
import { colors } from "@/lib/theme";
import type { RequestRow, RequestStatus } from "@/lib/types";

export const JOB_STAGES: RequestStatus[] = ["approved", "attending", "report_under_review", "report_released", "completed"];

export function AdminJobPanel({ request, onChanged, history }: { request: RequestRow; onChanged: () => void; history?: ReactNode }) {
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [reportHours, setReportHours] = useState<number | null>(null);
  const load = useCallback(async () => {
    const [r, b, h] = await Promise.all([listReports(request.id, true), getBilling(request.id), serviceReportHours(request.service_type_id)]);
    setReports(r); setBilling(b); setReportHours(h);
  }, [request.id, request.service_type_id]);
  useEffect(() => { load(); }, [load, request.status]);
  const refresh = () => { onChanged(); load(); };

  const pending = request.status === "report_under_review" ? reports.find(r => r.status === "under_review") : undefined;
  const released = request.status === "report_released" || request.status === "completed" ? reports.find(r => r.status === "released") : undefined;
  // Migration 21 adds disembarked_at to requests; until then the step is not offered.
  const clockReady = "disembarked_at" in request;
  const returned = reports[0]?.status === "returned";
  return (
    <Rows>
      {request.status === "approved" ? <Callout>Approved. Waiting for the provider to attend and upload the report.</Callout> : null}
      {request.status === "attending" && !request.disembarked_at ? <Callout>The provider is on board{returned ? " and correcting the returned report" : ""}.</Callout> : null}
      {request.status === "attending" && !request.disembarked_at && clockReady ? <DisembarkCard requestId={request.id} who="admin" reportHours={reportHours} onDone={refresh} /> : null}
      {request.status === "attending" && request.disembarked_at ? (
        <View style={{ gap: 8 }}>
          {returned ? <Callout tone="warn">You returned the report. The provider has a fresh window to send the corrected one.</Callout> : null}
          <ReportDeadline request={request} reportHours={reportHours} onDone={refresh} />
        </View>
      ) : null}
      {pending ? <ReviewCard report={pending} serviceTypeId={request.service_type_id} reviewBy={request.review_by} onDone={refresh} /> : null}
      {request.status === "report_released" ? <CompleteJob request={request} onDone={refresh} /> : null}
      {released && clockReady ? <ReplaceReleased report={released} onDone={refresh} /> : null}

      {reports.length ? <Section title="Reports">{reports.map(r => <ReportEntry key={r.id} report={r} viewer="admin" />)}</Section> : null}

      <Section title="Client invoice"><InvoiceCard request={request} billing={billing} onDone={refresh} /></Section>
      {history}
    </Rows>
  );
}

function ReviewCard({ report, serviceTypeId, reviewBy, onDone }: { report: ReportRow; serviceTypeId: string; reviewBy: string | null; onDone: () => void }) {
  const [mode, setMode] = useState<"choose" | "release" | "return">("choose");
  const [revised, setRevised] = useState<DocumentPickerAsset | null>(null);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const left = timeLeft(reviewBy);
  useEffect(() => { let live = true; reportChecklist(serviceTypeId).then(l => { if (live) setChecklist(l); }); return () => { live = false; }; }, [serviceTypeId]);

  async function release() {
    setBusy(true); setError(null);
    const e = await releaseReport(report, revised, note, ticked);
    setBusy(false);
    if (e) setError(e); else onDone();
  }
  async function giveBack() {
    if (!comment.trim()) { setError("Tell the provider what to correct."); return; }
    setBusy(true); setError(null);
    const e = await act("admin_return_report", { p_report_id: report.id, p_comment: comment.trim() });
    setBusy(false);
    if (e) setError(e); else onDone();
  }

  return (
    <Card>
      <View style={styles.row}>
        <Text style={{ fontWeight: "700", color: colors.ink }}>Report to review</Text>
        {left ? <Text style={{ color: left === "Closed" ? colors.crit : colors.warn, fontWeight: "600" }}>{left === "Closed" ? "Review target passed" : left}</Text> : null}
      </View>
      <Body muted>Open the submitted PDF below, then release it to the client or return it to the provider. The client sees nothing until you release.</Body>
      {mode === "choose" ? (
        <Row>
          <Button label="Release to client" onPress={() => setMode("release")} />
          <Button label="Return to provider" kind="plain" onPress={() => setMode("return")} />
        </Row>
      ) : mode === "release" ? (
        <>
          <Text style={styles.label}>Edited version (optional)</Text>
          <Body muted>To edit the report: download it, make your changes in a PDF editor, then upload the edited PDF here. The client then gets that version instead of the provider's file.</Body>
          <Row>
            <Button label="Download to edit" kind="plain" onPress={async () => setError(await downloadReport(report.file_path))} />
          </Row>
          <PdfPicker file={revised} onPick={setRevised} label="Upload edited PDF" />
          {checklist.length ? (
            <>
              <Text style={styles.label}>Report checklist</Text>
              <Body muted>Tick each item you checked in the report. The client sees the ticked items as "Checked by Navium".</Body>
              <ChecklistTicks items={checklist} ticked={ticked} onChange={setTicked} />
              {ticked.length < checklist.length ? <Text style={{ color: colors.warn, fontWeight: "600" }}>{checklist.length - ticked.length} of {checklist.length} not ticked. Unticked items are not shown to the client.</Text> : null}
            </>
          ) : null}
          <Field label="Note to the client (optional)" value={note} onChangeText={setNote} multiline />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Row>
            <Button label={revised ? "Release edited version" : "Release report"} onPress={release} busy={busy} />
            <Button label="Back" kind="plain" onPress={() => { setMode("choose"); setError(null); }} />
          </Row>
        </>
      ) : (
        <>
          <Field label="What should the provider correct?" value={comment} onChangeText={setComment} multiline placeholder="For example: add photos of the pump room" />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Row>
            <Button label="Return report" kind="danger" onPress={giveBack} busy={busy} />
            <Button label="Back" kind="plain" onPress={() => { setMode("choose"); setError(null); }} />
          </Row>
        </>
      )}
    </Card>
  );
}

const MOVE_HOURS = [6, 12, 24, 48];

/** The provider's report clock, with a form to move the deadline. */
function ReportDeadline({ request, reportHours, onDone }: { request: RequestRow; reportHours: number | null; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(24);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const due = request.report_due_at ? new Date(request.report_due_at) : null;
  // From the current deadline, or from now once it has passed.
  const base = due && due.getTime() > Date.now() ? due : new Date();
  const next = new Date(base.getTime() + hours * 3600000);
  async function save() {
    setBusy(true); setError(null);
    const e = await act("admin_set_report_due", { p_request_id: request.id, p_due: next.toISOString(), p_reason: reason.trim() || null });
    setBusy(false);
    if (e) setError(e); else { setOpen(false); setReason(""); onDone(); }
  }
  return (
    <View style={{ gap: 8 }}>
      <ReportClock disembarkedAt={request.disembarked_at!} dueAt={request.report_due_at} windowHours={reportHours} who="admin">
        {!open ? <Button label="Change deadline" kind="plain" onPress={() => setOpen(true)} /> : null}
      </ReportClock>
      {open ? (
        <Card>
          <Text style={styles.label}>Give the provider more time</Text>
          <Row>{MOVE_HOURS.map(h => <Choice key={h} label={`+${h} h`} selected={h === hours} onPress={() => setHours(h)} />)}</Row>
          <Body muted>New deadline {formatStamp(next.toISOString())}{due && due.getTime() <= Date.now() ? " (counted from now, as the deadline has passed)" : ""}. The provider is told.</Body>
          <Field label="Reason (optional, the provider sees it)" value={reason} onChangeText={setReason} placeholder="For example: waiting for laboratory results" />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Row>
            <Button label="Save deadline" onPress={save} busy={busy} />
            <Button label="Back" kind="plain" onPress={() => { setOpen(false); setError(null); }} />
          </Row>
        </Card>
      ) : null}
    </View>
  );
}

/** After release: download the report, edit it outside the app and upload the edited copy for the client. */
function ReplaceReleased({ report, onDone }: { report: ReportRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<DocumentPickerAsset | null>(null);
  const [note, setNote] = useState(report.release_note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = report.released_file_path ?? report.file_path;
  async function save() {
    if (!file) { setError("Upload the edited PDF first."); return; }
    setBusy(true); setError(null);
    const e = await replaceReleasedReport(report, file, note);
    setBusy(false);
    if (e) setError(e); else { setOpen(false); setFile(null); onDone(); }
  }
  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>Edit the released report</Text>
      <Body muted>Download the copy the client has, edit it in a PDF editor, then upload the edited PDF. It replaces the client's copy and the client is told a revised report is ready. Earlier versions are kept.</Body>
      <Row>
        <Button label="Download client's copy" kind="plain" onPress={async () => setError(await downloadReport(current))} />
        {!open ? <Button label="Upload edited PDF" kind="plain" onPress={() => setOpen(true)} /> : null}
      </Row>
      {open ? (
        <>
          <PdfPicker file={file} onPick={setFile} label="Choose edited PDF" />
          <Field label="Note to the client" value={note} onChangeText={setNote} multiline hint="Shown with the report. For example: figures in section 4 corrected." />
          <Row>
            <Button label="Release edited copy" onPress={save} busy={busy} disabled={!file} />
            <Button label="Back" kind="plain" onPress={() => { setOpen(false); setError(null); }} />
          </Row>
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

function CompleteJob({ request, onDone }: { request: RequestRow; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function complete() {
    setBusy(true); setError(null);
    const e = await act("admin_complete_request", { p_request_id: request.id });
    setBusy(false);
    if (e) setError(e); else onDone();
  }
  return (
    <Card>
      <Body>The report is with the client. Mark the job completed once nothing else is outstanding.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label="Mark job completed" kind="plain" onPress={complete} busy={busy} />
    </Card>
  );
}

const STATUSES: InvoiceStatus[] = ["not_invoiced", "invoiced", "paid"];

function InvoiceCard({ request, billing, onDone }: { request: RequestRow; billing: Billing | null; onDone: () => void }) {
  const [status, setStatus] = useState<InvoiceStatus>(billing?.client_invoice_status ?? "not_invoiced");
  const [ref, setRef] = useState(billing?.client_invoice_ref ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setStatus(billing?.client_invoice_status ?? "not_invoiced"); setRef(billing?.client_invoice_ref ?? ""); }, [billing]);

  async function save() {
    if (status !== "not_invoiced" && !ref.trim()) { setError("Enter the invoice number."); return; }
    setBusy(true); setError(null); setSaved(false);
    const e = await act("admin_set_client_invoice", { p_request_id: request.id, p_status: status, p_ref: ref.trim() || null });
    setBusy(false);
    if (e) setError(e); else { setSaved(true); onDone(); }
  }
  const changed = status !== (billing?.client_invoice_status ?? "not_invoiced") || ref.trim() !== (billing?.client_invoice_ref ?? "");
  return (
    <Card>
      <Body muted>The invoice itself is made outside NavInspect. Record its status here; the client sees it on their request.</Body>
      <Row>{STATUSES.map(s => <Choice key={s} label={INVOICE_LABEL[s]} selected={s === status} onPress={() => { setStatus(s); setSaved(false); }} />)}</Row>
      {status !== "not_invoiced" ? <Field label="Invoice number" value={ref} onChangeText={t => { setRef(t); setSaved(false); }} /> : null}
      {billing?.client_invoiced_at ? <Text style={{ color: colors.muted }}>Invoiced {formatStamp(billing.client_invoiced_at)}{billing.client_paid_at ? ` · paid ${formatStamp(billing.client_paid_at)}` : ""}</Text> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {saved ? <Text style={{ color: colors.good }}>Saved.</Text> : null}
      <Button label="Save invoice status" onPress={save} busy={busy} disabled={!changed} />
    </Card>
  );
}
