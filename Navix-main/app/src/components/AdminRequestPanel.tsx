// Admin's actions on one request, in order: ask providers for their fee, quote the client, nominate one or
// more providers who sent a fee, then the job itself. Also close, move to the bin, restore and delete permanently.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { AdminJobPanel, JOB_STAGES } from "@/components/AdminJobPanel";
import { NomineeSharing } from "@/components/NomineeSharing";
import { FeeTermsPicker, FeeTermsView, feeTermsArgs } from "@/components/FeeTerms";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Loading, Row, Rows, Section, styles, useWide } from "@/components/ui";
import { parseAmount } from "@/lib/checks";
import {
  act, currentRate, describeDistance, pastQuotes, describeUnmatchedPort, feeText, formatMoney, listQuotes, lowestFees, matchProviders, newOfferIds, nominatableIds,
  REPLY_LABEL, requestOffers, timeLeft, unmatchedProviders, unmatchedReasons, type AdminOffer, type FeeTerms, type MatchRow, type Quote, type UnmatchedRow,
} from "@/lib/jobs";
import { formatStamp, purgeRequest } from "@/lib/requests";
import { sessionStorage } from "@/lib/session-storage";
import { quoteMargin, suggestQuote, type PastQuote } from "@/lib/stages";
import { colors, mono, radius, space } from "@/lib/theme";
import { CURRENCIES, type Currency, type RequestRow, type RequestStatus } from "@/lib/types";

const ENQUIRY_OPEN: RequestStatus[] = ["submitted", "offered", "quoted", "quote_declined", "quote_accepted"];
const QUOTABLE: RequestStatus[] = ["submitted", "offered", "quote_declined"];
const NOMINATING: RequestStatus[] = ["quote_accepted", "offered", "nominated"];
const CLOSABLE: RequestStatus[] = ["submitted", "quoted", "quote_declined", "quote_accepted", "offered", "nominated"];

/** `history` is the request's history section: on a wide screen it takes a card in the rows, on a phone it stays last. */
export function AdminRequestPanel({ request, onChanged, history }: { request: RequestRow; onChanged: () => void; history: ReactNode }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [offers, setOffers] = useState<AdminOffer[]>([]);
  const [showFees, setShowFees] = useState(false);
  const wide = useWide();
  const load = useCallback(async () => {
    const [q, o] = await Promise.all([listQuotes(request.id), requestOffers(request.id)]);
    setQuotes(q); setOffers(o);
  }, [request.id]);
  useEffect(() => { load(); }, [load, request.status, request.deleted_at]);

  const refresh = () => { onChanged(); load(); };
  if (!quotes) return <Loading />;
  if (request.deleted_at) return <View style={{ gap: space.md }}><BinPanel request={request} onDone={refresh} />{history}</View>;

  const latest = quotes[0];
  const accepted = quotes.find(q => q.decision === "accepted");
  const nominees = offers.filter(o => o.nominated_at && !o.rejected_by_client);
  const canNominate = Boolean(accepted) && NOMINATING.includes(request.status);
  const job = JOB_STAGES.includes(request.status);

  const quoteList = quotes.length ? (
    <Section title="Quotes to client">
      <Card>
        {quotes.map(q => (
          <View key={q.id} style={{ gap: 2 }}>
            <View style={styles.row}>
              <Text style={{ color: colors.ink, fontWeight: "600" }}>{formatMoney(q.currency, q.amount)}</Text>
              <Text style={{ color: q.decision === "declined" ? colors.crit : q.decision === "accepted" ? colors.good : colors.muted }}>
                {q.decision === "accepted" ? "Accepted" : q.decision === "declined" ? "Declined" : "Waiting"} · {formatStamp(q.sent_at)}
              </Text>
            </View>
            <FeeTermsView includes={q.includes} excludes={q.excludes} notes={q.notes} />
          </View>
        ))}
      </Card>
    </Section>
  ) : null;

  // On a wide screen the quotes and history sit in the rows of cards; on a phone they stay below, as before.
  return (
    <View style={{ gap: space.md }}>
      <Rows>
        {ENQUIRY_OPEN.includes(request.status) ? <EnquiryPanel request={request} offers={offers} onDone={refresh} /> : null}
        {offers.length ? (
          <Section title="Fees from providers">
            {/* Once the job is under way the fees are history: folded until asked for. */}
            {job && !showFees ? <Button label={`Show ${offers.length} provider fee${offers.length === 1 ? "" : "s"}`} kind="plain" onPress={() => setShowFees(true)} />
              : offers.map(o => <OfferRow key={o.offer_id} offer={o} request={request} />)}
          </Section>
        ) : null}

        {QUOTABLE.includes(request.status) && !accepted ? <QuoteForm request={request} previous={latest} offers={offers} onDone={refresh} /> : null}
        {request.status === "quoted" && latest ? <Callout>Quote of {formatMoney(latest.currency, latest.amount)} sent. Waiting for the client to accept or decline.</Callout> : null}

        {canNominate ? <NominatePanel request={request} offers={offers} onDone={refresh} /> : null}
        {request.status === "nominated" ? (
          <Callout>
            Waiting for the client to approve one of {nominees.length === 1 ? "the nominee" : `${nominees.length} nominees`}
            {nominees.length ? ` (${nominees.map(n => n.full_name ?? "Unnamed provider").join(", ")})` : ""}
            {request.approve_by ? `, ${timeLeft(request.approve_by)}` : ""}.
          </Callout>
        ) : null}
        {request.status === "nominated" ? <NomineeSharing providers={nominees.map(n => ({ id: n.provider_id, name: n.full_name }))} /> : null}
        {wide ? quoteList : null}
        {wide && !job ? history : null}
      </Rows>

      {job ? <AdminJobPanel request={request} onChanged={onChanged} history={wide ? history : null} /> : null}
      {wide ? null : quoteList}

      <Rows>
        {CLOSABLE.includes(request.status) ? <CloseRequest request={request} onDone={refresh} /> : null}
        <MoveToBin request={request} onDone={refresh} />
      </Rows>
      {wide ? null : history}
    </View>
  );
}

function EnquiryPanel({ request, offers, onDone }: { request: RequestRow; offers: AdminOffer[]; onDone: () => void }) {
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [unmatched, setUnmatched] = useState<UnmatchedRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    matchProviders(request.id).then(r => { setMatches(r.data); setMatchError(r.error); });
    unmatchedProviders(request.id).then(r => setUnmatched(r.data));
  }, [request.id, offers.length]);

  function toggle(id: string) {
    setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  }

  async function send() {
    const ids = newOfferIds(selected, matches ?? []);
    if (!ids.length) { setError("Choose at least one provider who has not been asked yet."); return; }
    setBusy(true); setError(null);
    const e = await act("admin_offer_job", { p_request_id: request.id, p_provider_ids: ids });
    setBusy(false);
    if (e) setError(e); else { setSelected([]); onDone(); }
  }

  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>{offers.length ? "Ask more providers for their fee" : "Ask providers for their fee"}</Text>
      <Body muted>Approved providers who offer this service and cover this port, or a major port within 1,000 nm. They see the service, port, ETA and ETD only. The vessel name, IMO number, client and agent stay hidden until the client approves them.</Body>
      {matches === null ? <Loading /> : matchError ? <ErrorText>{matchError}</ErrorText> : matches.length === 0 ? (
        <Callout tone="warn">No approved provider covers this port or a major port within 1,000 nm. Mark more major ports, or approve more providers.</Callout>
      ) : matches.map(m => {
        const asked = Boolean(m.offer_reply);
        const checked = asked || selected.includes(m.provider_id);
        return (
          <Pressable key={m.provider_id} onPress={() => !asked && toggle(m.provider_id)} disabled={asked}
            accessibilityRole="checkbox" accessibilityState={{ checked, disabled: asked }} accessibilityLabel={m.full_name ?? "Provider"}
            style={{ flexDirection: "row", gap: space.sm, padding: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: checked && !asked ? colors.navy : colors.line, opacity: asked ? 0.7 : 1 }}>
            <Text style={{ fontSize: 18, color: checked ? colors.navy : colors.muted, width: 20 }}>{checked ? "☑" : "☐"}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.row}>
                <Text style={{ fontWeight: "600", color: colors.ink, flexShrink: 1 }}>{m.full_name ?? "Unnamed provider"}</Text>
                <Text style={{ color: colors.muted }}>{m.avg_rating != null ? `★ ${m.avg_rating} (${m.rating_count})` : "No ratings yet"}</Text>
              </View>
              <Text style={{ color: colors.muted }}>{m.kind === "service_provider" ? "Service provider" : "Inspector"} · {describeDistance(m)}</Text>
              {m.missing_documents.length ? <Text style={{ color: colors.warn }}>Missing or expired by ETA: {m.missing_documents.join(", ")}</Text> : null}
              {asked ? <Text style={{ color: colors.info }}>Already asked · {REPLY_LABEL[m.offer_reply!]}</Text> : null}
            </View>
          </Pressable>
        );
      })}
      {matches !== null && unmatched.length ? <LeftOut rows={unmatched} serviceName={request.service_types?.name ?? ""} /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={selected.length ? `Ask ${selected.length} provider${selected.length === 1 ? "" : "s"} for a fee` : "Ask for fees"} onPress={send} busy={busy} disabled={!selected.length} />
    </Card>
  );
}

/** Providers who cover this port or a port within 1,000 nm but are not in the list above, and why. */
function LeftOut({ rows, serviceName }: { rows: UnmatchedRow[]; serviceName: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={{ fontWeight: "700", color: colors.ink }}>Nearby providers not listed</Text>
      <Body muted>They cover this port or a port within 1,000 nm, but cannot be asked yet. Open a provider to fix it.</Body>
      {rows.map(u => (
        <Pressable key={u.provider_id} onPress={() => router.push({ pathname: "/admin/provider/[id]", params: { id: u.provider_id } })} accessibilityRole="link"
          style={{ gap: 2, padding: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line }}>
          <Text style={{ fontWeight: "600", color: colors.ink }}>{u.full_name ?? "Unnamed provider"}</Text>
          <Text style={{ color: colors.muted }}>{describeUnmatchedPort(u)}</Text>
          {unmatchedReasons(u, serviceName).map(t => <Text key={t} style={{ color: colors.warn }}>• {t}</Text>)}
        </Pressable>
      ))}
    </View>
  );
}

function OfferRow({ offer, request }: { offer: AdminOffer; request: RequestRow }) {
  const left = offer.reply === "awaiting" ? timeLeft(offer.reply_by) : null;
  const status =
    request.nominee_id === offer.provider_id ? "Approved by client"
    : offer.rejected_by_client ? "Rejected by client"
    : offer.nominated_at && request.status === "nominated" ? "Nominated"
    : REPLY_LABEL[offer.reply];
  const tone = request.nominee_id === offer.provider_id || offer.reply === "accepted" ? colors.good : offer.reply === "declined" || offer.rejected_by_client ? colors.crit : colors.warn;
  return (
    <Card>
      <View style={styles.row}>
        <Text style={{ fontWeight: "600", color: colors.ink, flexShrink: 1 }}>{offer.full_name ?? "Unnamed provider"}</Text>
        <Text style={{ color: tone, fontWeight: "600" }}>{status}</Text>
      </View>
      <Text style={{ color: colors.muted }}>
        {offer.reply === "declined" ? "Declined" : feeText(offer.currency, offer.amount)}
        {offer.avg_rating != null ? ` · ★ ${offer.avg_rating}` : ""}{left ? ` · ${left}` : ""}{offer.replied_at ? ` · replied ${formatStamp(offer.replied_at)}` : ""}
      </Text>
      {offer.reply === "accepted" ? <FeeTermsView includes={offer.fee_includes} excludes={offer.fee_excludes} notes={offer.fee_notes} /> : null}
      {offer.rejection_reason ? <Callout tone="warn">Client's reason: {offer.rejection_reason}</Callout> : null}
    </Card>
  );
}

function QuoteForm({ request, previous, offers, onDone }: { request: RequestRow; previous?: Quote; offers: AdminOffer[]; onDone: () => void }) {
  const [currency, setCurrency] = useState<Currency>(previous?.currency ?? "USD");
  const [amount, setAmount] = useState("");
  const [rateNote, setRateNote] = useState<string | null>(null);
  const [ratePrice, setRatePrice] = useState<number | null>(null);
  const [past, setPast] = useState<PastQuote[]>([]);
  const [terms, setTerms] = useState<FeeTerms>({ includes: previous?.includes ?? [], excludes: previous?.excludes ?? [] });
  const [notes, setNotes] = useState(previous?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fees = lowestFees(offers);

  useEffect(() => {
    let live = true;
    currentRate(request.service_type_id, currency).then(r => {
      if (!live) return;
      setRatePrice(r?.client_price ?? null);
      if (r?.client_price != null) { setAmount(String(r.client_price)); setRateNote(`Rate card: ${formatMoney(currency, r.client_price)}`); }
      else { setAmount(""); setRateNote(`No ${currency} client price on the rate card for this service.`); }
    });
    pastQuotes(request.service_type_id, currency, request.id).then(p => { if (live) setPast(p); });
    return () => { live = false; };
  }, [currency, request.service_type_id, request.id]);

  async function send() {
    const n = parseAmount(amount);
    if (n === null || n === "invalid") { setError("Enter an amount above zero, with up to 2 decimals."); return; }
    setBusy(true); setError(null);
    const e = await act("admin_send_quote", { p_request_id: request.id, p_currency: currency, p_amount: n, ...feeTermsArgs(terms, notes, "p_notes") });
    setBusy(false);
    if (e) setError(e); else onDone();
  }

  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>{previous?.decision === "declined" ? "Send a revised quote" : "Quote the client"}</Text>
      {previous?.decision === "declined" ? <Callout tone="warn">The client declined {formatMoney(previous.currency, previous.amount)}.</Callout> : null}
      {fees ? <Body muted>Lowest fee received: {fees}.</Body> : <Body muted>No provider fee has come in yet. You can still quote from the rate card.</Body>}
      <Text style={styles.label}>Currency</Text>
      <Row>{CURRENCIES.map(c => <Choice key={c} label={c} selected={c === currency} onPress={() => setCurrency(c)} />)}</Row>
      <Field label={`Amount (${currency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" hint={rateNote ?? undefined} />
      <QuoteHelper request={request} currency={currency} ratePrice={ratePrice} offers={offers} past={past} onUse={setAmount} />
      <MarginStrip amount={amount} currency={currency} offers={offers} />
      <FeeTermsPicker terms={terms} onChange={setTerms} notes={notes} onNotes={setNotes} notesLabel="Notes for the client (optional)"
        notesHint="The client sees these with the quote, e.g. port charges and launch hire at cost against receipts." />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label="Send quote" onPress={send} busy={busy} />
    </Card>
  );
}

const MARGINS = [10, 15, 20, 25, 30];
const MARGIN_KEY = "navinspect.quoteMargin";

function savedMargin(): number {
  try {
    const n = Number(sessionStorage?.getItem(MARGIN_KEY));
    return MARGINS.includes(n) ? n : 20;
  } catch {
    return 20;
  }
}

/**
 * Admin only: a suggested quote worked out by fixed rules (lowest fee plus the target margin, else the rate card,
 * else what clients accepted before), with the figures behind it. The target margin is kept on this device.
 */
function QuoteHelper({ request, currency, ratePrice, offers, past, onUse }: {
  request: RequestRow; currency: Currency; ratePrice: number | null; offers: AdminOffer[]; past: PastQuote[]; onUse: (amount: string) => void;
}) {
  const [margin, setMargin] = useState(savedMargin);
  const pick = (m: number) => { setMargin(m); try { sessionStorage?.setItem(MARGIN_KEY, String(m)); } catch { /* kept for this visit only */ } };
  const s = suggestQuote({ currency, ratePrice, offers, past, portCode: request.port_code, marginPercent: margin });
  const basis = s.basis === "fee" ? "from the lowest fee" : s.basis === "rate" ? "from the rate card" : s.basis === "past" ? "from quotes accepted before" : "";
  return (
    <View style={{ gap: space.sm, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, backgroundColor: colors.surfaceAlt }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", rowGap: 6, columnGap: space.sm }}>
        <Text style={[styles.label, { marginBottom: 0 }]}>Quote helper</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Target margin" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, alignItems: "center", flexShrink: 1 }}>
          <Text style={{ color: colors.muted, fontSize: 12.5, marginRight: 2 }}>Target margin</Text>
          {MARGINS.map(m => (
            <Pressable key={m} onPress={() => pick(m)} accessibilityRole="radio" accessibilityState={{ checked: m === margin }}
              style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, borderWidth: 1,
                borderColor: m === margin ? colors.primary : colors.line, backgroundColor: m === margin ? colors.primary : colors.surface }}>
              <Text style={{ fontSize: 12.5, fontWeight: "700", color: m === margin ? "#fff" : colors.ink }}>{m}%</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {s.amount != null ? (
        <View style={[styles.row, { flexWrap: "wrap", gap: space.sm }]}>
          <Text style={{ color: colors.ink }}>
            Suggested <Text style={{ fontFamily: mono.bold, fontSize: 17, color: colors.navy }}>{formatMoney(currency, s.amount)}</Text>
            <Text style={{ color: colors.muted }}>  {basis}</Text>
          </Text>
          <Button label="Use suggested" kind="plain" onPress={() => onUse(String(s.amount))} />
        </View>
      ) : <Body muted>Nothing to suggest from yet in {currency}: no fee, rate card price or earlier quote.</Body>}
      {s.lines.map(l => <Text key={l} style={{ color: colors.muted, fontSize: 13 }}>· {l}</Text>)}
      {s.warning ? <Text style={{ color: colors.warn, fontWeight: "600", fontSize: 13 }}>{s.warning}</Text> : null}
      <Text style={{ color: colors.faint, fontSize: 12 }}>Worked out by fixed rules. You decide the amount sent.</Text>
    </View>
  );
}

/** Admin only: the margin on the quote being typed, against the lowest provider fee in the same currency. */
function MarginStrip({ amount, currency, offers }: { amount: string; currency: Currency; offers: AdminOffer[] }) {
  const m = quoteMargin(amount, currency, offers);
  if (!m) {
    const any = offers.some(o => o.reply === "accepted" && o.amount != null);
    return any ? <Body muted>No provider fee in {currency} to compare with.</Body> : null;
  }
  const [fg, bg] = m.margin < 0 ? [colors.crit, colors.critBg] : m.percent < 10 ? [colors.warn, colors.warnBg] : [colors.good, colors.goodBg];
  return (
    <View accessible accessibilityLabel={`Margin ${formatMoney(currency, m.margin)}, ${m.percent} percent`}
      style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: space.sm, backgroundColor: bg, borderRadius: radius.sm, paddingVertical: 10, paddingHorizontal: space.md }}>
      <Text style={{ color: fg, fontWeight: "600" }}>Lowest fee {formatMoney(currency, m.lowest)}</Text>
      <Text style={{ color: fg, fontWeight: "800", fontVariant: ["tabular-nums"] }}>{m.margin < 0 ? "Loss" : "Margin"} {formatMoney(currency, Math.abs(m.margin))} ({m.percent}%)</Text>
    </View>
  );
}

function NominatePanel({ request, offers, onDone }: { request: RequestRow; offers: AdminOffer[]; onDone: () => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = nominatableIds(offers);
  const choices = offers.filter(o => open.includes(o.provider_id));

  function toggle(id: string) {
    setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  }

  async function nominate() {
    if (!selected.length) { setError("Choose at least one provider to nominate."); return; }
    setBusy(true); setError(null);
    const e = await act("admin_nominate", { p_request_id: request.id, p_provider_ids: selected });
    setBusy(false);
    if (e) setError(e); else { setSelected([]); onDone(); }
  }

  if (!choices.length) {
    return request.status === "nominated" ? null : (
      <Callout tone="warn">The client accepted the quote. No provider who sent a fee is left to nominate: ask more providers for their fee above.</Callout>
    );
  }
  return (
    <Card>
      <Text style={{ fontWeight: "700", color: colors.ink }}>{request.status === "nominated" ? "Nominate more providers" : "Nominate to the client"}</Text>
      <Body muted>Choose one or more providers who sent a fee. The client sees their names, rating, and the experience and documents you shared on Provider review (never their fee or contact details), and approves one.</Body>
      {choices.map(o => {
        const checked = selected.includes(o.provider_id);
        return (
          <Pressable key={o.provider_id} onPress={() => toggle(o.provider_id)} accessibilityRole="checkbox" accessibilityState={{ checked }}
            accessibilityLabel={o.full_name ?? "Provider"}
            style={{ flexDirection: "row", gap: space.sm, padding: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: checked ? colors.navy : colors.line }}>
            <Text style={{ fontSize: 18, color: checked ? colors.navy : colors.muted, width: 20 }}>{checked ? "☑" : "☐"}</Text>
            <View style={[styles.row, { flex: 1 }]}>
              <Text style={{ fontWeight: "600", color: colors.ink, flexShrink: 1 }}>{o.full_name ?? "Unnamed provider"}</Text>
              <Text style={{ color: colors.muted }}>{feeText(o.currency, o.amount)}{o.avg_rating != null ? ` · ★ ${o.avg_rating}` : ""}</Text>
            </View>
          </Pressable>
        );
      })}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={selected.length ? `Nominate ${selected.length} to client` : "Nominate"} onPress={nominate} busy={busy} disabled={!selected.length} />
    </Card>
  );
}

function CloseRequest({ request, onDone }: { request: RequestRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function close() {
    setBusy(true); setError(null);
    const e = await act("admin_close_request", { p_request_id: request.id, p_reason: reason.trim() || null });
    setBusy(false);
    if (e) setError(e); else { setOpen(false); onDone(); }
  }

  if (!open) return <Button label="Close request" kind="danger" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <Body>Close {request.ref}? The client sees it as closed, and providers still asked are told it is withdrawn. This cannot be undone.</Body>
      <Field label="Reason (shown to the client)" value={reason} onChangeText={setReason} placeholder="For example: no provider available at this port" multiline />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Row>
        <Button label="Yes, close request" kind="danger" onPress={close} busy={busy} />
        <Button label="Keep it open" kind="plain" onPress={() => setOpen(false)} />
      </Row>
    </Card>
  );
}

function MoveToBin({ request, onDone }: { request: RequestRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function bin() {
    setBusy(true); setError(null);
    const e = await act("admin_delete_request", { p_request_id: request.id, p_reason: reason.trim() || null });
    setBusy(false);
    if (e) setError(e); else { setOpen(false); onDone(); }
  }

  if (!open) return <Button label="Delete request" kind="plain" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <Body>Move {request.ref} to the bin? It disappears at once for the client and every provider, and no step can be taken on it. Nobody is notified. You can restore it from the bin, or delete it permanently there.</Body>
      <Field label="Note for Navium (optional, not shown to the client)" value={reason} onChangeText={setReason} placeholder="For example: duplicate of [NVX-000000]" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Row>
        <Button label="Move to bin" kind="danger" onPress={bin} busy={busy} />
        <Button label="Keep it" kind="plain" onPress={() => setOpen(false)} />
      </Row>
    </Card>
  );
}

function BinPanel({ request, onDone }: { request: RequestRow; onDone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"restore" | "purge" | null>(null);

  async function restore() {
    setBusy("restore"); setError(null);
    const e = await act("admin_restore_request", { p_request_id: request.id });
    setBusy(null);
    if (e) setError(e); else onDone();
  }

  async function purge() {
    setBusy("purge"); setError(null);
    const e = await purgeRequest(request.id);
    setBusy(null);
    if (e) setError(e); else router.replace("/admin/bin");
  }

  return (
    <View style={{ gap: space.md }}>
      <Callout tone="bad">In the bin since {formatStamp(request.deleted_at!)}. The client and providers cannot see it, and no step can be taken on it.</Callout>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {confirm ? (
        <Card>
          <Body>Delete {request.ref} permanently? Its quotes, provider fees, reports and files, rating, invoice status, history and notices are erased. This cannot be undone.</Body>
          <Row>
            <Button label="Yes, delete permanently" kind="danger" onPress={purge} busy={busy === "purge"} disabled={busy !== null} />
            <Button label="Back" kind="plain" onPress={() => setConfirm(false)} />
          </Row>
        </Card>
      ) : (
        <Row>
          <Button label="Restore request" onPress={restore} busy={busy === "restore"} disabled={busy !== null} />
          <Button label="Delete permanently" kind="danger" onPress={() => setConfirm(true)} disabled={busy !== null} />
        </Row>
      )}
    </View>
  );
}
