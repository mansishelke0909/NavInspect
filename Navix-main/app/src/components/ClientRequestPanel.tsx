// The client's decisions on one request: accept or decline the quote, approve one of the nominees or reject them all.
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { ClientJobPanel } from "@/components/ClientJobPanel";
import { FeeTermsView } from "@/components/FeeTerms";
import { Body, Button, Callout, Card, ErrorText, Field, Loading, Row, Rows, Section, styles, useWide } from "@/components/ui";
import { act, clientNominees, formatMoney, listQuotes, timeLeft, type Nominee, type Quote } from "@/lib/jobs";
import { openFile } from "@/lib/providers";
import { colors, space } from "@/lib/theme";
import type { RequestRow, RequestStatus } from "@/lib/types";

const AFTER_APPROVAL: RequestStatus[] = ["approved", "attending", "report_under_review", "report_released", "completed"];

/** `history` is the request's history section: on a wide screen it takes a card in the rows, on a phone it stays last. */
export function ClientRequestPanel({ request, onChanged, history }: { request: RequestRow; onChanged: () => void; history: ReactNode }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [nominees, setNominees] = useState<Nominee[]>([]);
  const showNominee = request.status === "nominated" || AFTER_APPROVAL.includes(request.status);
  const wide = useWide();

  const load = useCallback(async () => {
    const [q, n] = await Promise.all([listQuotes(request.id), showNominee ? clientNominees(request.id) : Promise.resolve([])]);
    setQuotes(q); setNominees(n);
  }, [request.id, showNominee]);
  useEffect(() => { load(); }, [load, request.status]);

  if (!quotes) return <Loading />;
  const latest = quotes[0];
  const accepted = quotes.find(q => q.decision === "accepted");
  const job = AFTER_APPROVAL.includes(request.status);
  const nominee = job ? nominees[0] : undefined;

  return (
    <View style={{ gap: space.md }}>
      <Rows>
        {request.status === "submitted" || request.status === "offered" ? <Callout>Navium is preparing a quote for this request.</Callout> : null}
        {request.status === "quote_declined" ? <Callout>You declined the quote. Navium may send a revised one.</Callout> : null}
        {request.status === "quoted" && latest ? <QuoteDecision request={request} quote={latest} onDone={onChanged} /> : null}
        {request.status === "quote_accepted" ? (
          <Callout>Quote accepted{accepted ? ` (${formatMoney(accepted.currency, accepted.amount)})` : ""}. Navium will nominate one or more surveyors or service providers for you to choose from.</Callout>
        ) : null}
        {request.status === "nominated" && nominees.length ? <NomineeDecision request={request} nominees={nominees} onDone={onChanged} /> : null}
        {wide && !job ? history : null}
      </Rows>
      {job ? <ClientJobPanel request={request} onChanged={onChanged} more={[
        nominee ? <ConfirmedProvider key="provider" nominee={nominee} quote={accepted} /> : null,
        wide ? <Fragment key="history">{history}</Fragment> : null,
      ]} /> : null}
      {wide ? null : history}
    </View>
  );
}

function QuoteDecision({ request, quote, onDone }: { request: RequestRow; quote: Quote; onDone: () => void }) {
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function decide(accept: boolean) {
    setBusy(accept ? "accept" : "decline"); setError(null);
    const e = await act("client_decide_quote", { p_request_id: request.id, p_accept: accept });
    setBusy(null);
    if (e) setError(e); else onDone();
  }
  return (
    <Card>
      <Text style={styles.label}>Quote from Navium</Text>
      <Text style={{ fontSize: 30, fontWeight: "800", color: colors.navy }}>{formatMoney(quote.currency, quote.amount)}</Text>
      <Body muted>For {request.service_types?.name ?? "this service"} at {request.ports?.name ?? request.port_code}. Navium invoices you after the job.</Body>
      <FeeTermsView includes={quote.includes} excludes={quote.excludes} notes={quote.notes} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Row>
        <Button label="Accept quote" onPress={() => decide(true)} busy={busy === "accept"} disabled={busy !== null} />
        <Button label="Decline" kind="plain" onPress={() => decide(false)} busy={busy === "decline"} disabled={busy !== null} />
      </Row>
    </Card>
  );
}

function NomineeDecision({ request, nominees, onDone }: { request: RequestRow; nominees: Nominee[]; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const left = timeLeft(request.approve_by);
  const several = nominees.length > 1;

  async function approve(providerId: string) {
    setBusy(providerId); setError(null);
    const e = await act("client_choose_nominee", { p_request_id: request.id, p_provider_id: providerId });
    setBusy(null);
    if (e) setError(e); else onDone();
  }

  async function reject() {
    if (!reason.trim()) { setError("Tell Navium why, so they can nominate someone better suited."); return; }
    setBusy("reject"); setError(null);
    const e = await act("client_reject_nominees", { p_request_id: request.id, p_reason: reason.trim() });
    setBusy(null);
    if (e) setError(e); else { setRejecting(false); onDone(); }
  }

  return (
    <Section title={several ? `Nominated by Navium: choose one of ${nominees.length}` : "Nominated by Navium"}>
      {left ? <Body muted>Please decide {left === "Closed" ? "as soon as possible; the approval deadline has passed." : `within ${left.replace(" left", "")}.`}</Body> : null}
      {nominees.map(n => (
        <ProviderCard key={n.provider_id} nominee={n}>
          <View style={{ marginTop: space.xs }}>
            <Button label={several ? `Approve ${n.full_name ?? "this provider"}` : "Approve"} onPress={() => approve(n.provider_id)}
              busy={busy === n.provider_id} disabled={busy !== null} />
          </View>
        </ProviderCard>
      ))}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {rejecting ? (
        <Card>
          <Field label={several ? "Why are none of these suitable?" : "Why are you rejecting this nominee?"} value={reason} onChangeText={setReason} multiline placeholder="For example: we need LNG carrier experience" />
          <Row>
            <Button label={several ? "Reject all nominees" : "Reject nominee"} kind="danger" onPress={reject} busy={busy === "reject"} />
            <Button label="Back" kind="plain" onPress={() => { setRejecting(false); setError(null); }} />
          </Row>
        </Card>
      ) : (
        <Button label={several ? "None of these" : "Reject"} kind="plain" onPress={() => setRejecting(true)} disabled={busy !== null} />
      )}
    </Section>
  );
}

function ConfirmedProvider({ nominee, quote }: { nominee: Nominee; quote?: Quote }) {
  return (
    <Section title="Your surveyor or service provider">
      <ProviderCard nominee={nominee} />
      <Body muted>Navium coordinates the attendance with them. For anything about this job, contact Navium.</Body>
      {quote ? <Body muted>Agreed price: {formatMoney(quote.currency, quote.amount)}. Navium will invoice you.</Body> : null}
      {quote ? <FeeTermsView includes={quote.includes} excludes={quote.excludes} notes={quote.notes} /> : null}
    </Section>
  );
}

function ProviderCard({ nominee, children }: { nominee: Nominee; children?: React.ReactNode }) {
  return (
    <Card>
      <View style={styles.row}>
        <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{nominee.full_name ?? "Provider"}</Text>
        <Text style={{ color: colors.muted }}>{nominee.avg_rating != null ? `★ ${nominee.avg_rating} (${nominee.rating_count})` : "No ratings yet"}</Text>
      </View>
      <Text style={{ color: colors.muted }}>{nominee.kind === "service_provider" ? "Service provider" : "Surveyor"}</Text>
      {nominee.experience ? <Body>{nominee.experience}</Body> : null}
      {nominee.documents?.length ? <NomineeDocuments documents={nominee.documents} /> : null}
      {children}
    </Card>
  );
}

/** The provider's documents: Navium-checked files open, the rest are listed by name. */
function NomineeDocuments({ documents }: { documents: Nominee["documents"] }) {
  const [error, setError] = useState<string | null>(null);
  const valid = (d: Nominee["documents"][number]) => (d.expires_on ? ` (valid to ${d.expires_on})` : "");
  const open = documents.filter(d => d.path);
  const named = documents.filter(d => !d.path);
  return (
    <View style={{ gap: 2, marginTop: space.xs }}>
      {open.length ? <Text style={styles.label}>Documents checked by Navium</Text> : null}
      {open.map(d => (
        <Pressable key={d.id ?? d.path!} accessibilityRole="button" hitSlop={6}
          onPress={async () => { setError(null); const e = await openFile(d.path!); if (e) setError(e); }}>
          <Text style={{ color: colors.navy, fontWeight: "600" }}>Open {d.type}{valid(d)}</Text>
        </Pressable>
      ))}
      {named.length ? <Text style={{ color: colors.muted }}>Being checked by Navium, not yet available to open: {named.map(d => d.type + valid(d)).join(", ")}</Text> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}
