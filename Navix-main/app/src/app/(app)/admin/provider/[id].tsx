import { useCallback, useState } from "react";
import * as DocumentPicker from "expo-document-picker";
import { Pressable, Text, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Body, Button, Callout, Card, ErrorText, Field, Heading, Loading, Row, Screen, SectionTitle, styles, VettingChip } from "@/components/ui";
import { contactsInText, documentGaps, todayUtc } from "@/lib/checks";
import { coverageLine, groupByCountry } from "@/lib/port-countries";
import { adminDeleteProvider, checkFile, isNaviumCopy, loadProvider, openDocument, openFile, setClientExperience, shareNaviumCopy, shareOriginal, stopSharing, type ProviderBundle } from "@/lib/providers";
import { supabase } from "@/lib/supabase";
import { colors, space } from "@/lib/theme";
import { VETTING_LABEL, type ProviderDocument, type ProviderListItem, type VettingStatus } from "@/lib/types";

export default function ProviderReview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [b, setB] = useState<ProviderBundle | null>(null);
  const [who, setWho] = useState<ProviderListItem | null>(null);
  const [reason, setReason] = useState("");
  const [deciding, setDeciding] = useState<VettingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [bundle, list] = await Promise.all([loadProvider(id), supabase.rpc("admin_list_providers")]);
    setB(bundle);
    setWho(((list.data as ProviderListItem[]) ?? []).find(p => p.id === id) ?? null);
    setError(bundle.error ?? list.error?.message ?? null);
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function decide(status: VettingStatus) {
    if (status !== "approved" && !reason.trim()) { setError("Give a reason so the provider knows what to fix."); return; }
    setBusy(true);
    const { error: e } = await supabase.rpc("vet_provider", { p_provider_id: id, p_status: status, p_reason: status === "approved" ? null : reason.trim() });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setDeciding(null); setReason(""); setError(null);
    setMessage(`Marked as ${VETTING_LABEL[status].toLowerCase()}.`);
    load();
  }

  if (!b || !b.provider) return b ? <Screen><ErrorText>Provider not found.</ErrorText></Screen> : <Loading />;
  const p = b.provider;
  const today = todayUtc();
  const gaps = documentGaps(b.services, b.offered, b.documents, today);
  const offeredNames = b.services.filter(s => b.offered.includes(s.id)).map(s => s.name);

  return (
    <Screen>
      <Stack.Screen options={{ title: "Provider review" }} />
      <Card>
        <View style={styles.row}>
          <Heading>{who?.full_name ?? "Provider"}</Heading>
          <VettingChip status={p.vetting_status} label={VETTING_LABEL[p.vetting_status]} />
        </View>
        <Text style={{ color: colors.muted }}>{who?.email}{who?.phone ? ` · ${who.phone}` : ""}{who?.whatsapp ? ` · WhatsApp ${who.whatsapp}` : ""}</Text>
        <Body>{p.kind === "surveyor" ? "Inspector" : p.kind === "service_provider" ? "Service provider" : "Type not given"}</Body>
        <Body muted>{p.experience || "No experience written yet."}</Body>
        {p.vetting_reason ? <Callout tone="warn">Last message to provider: {p.vetting_reason}</Callout> : null}
      </Card>

      <ClientExperience id={id} own={p.experience} saved={p.client_experience} supported={"client_experience" in p} onSaved={load} />

      <SectionTitle>Services offered</SectionTitle>
      <Card>
        <Body>{offeredNames.length ? offeredNames.join(", ") : "None chosen yet."}</Body>
        {gaps.length ? (
          <Callout tone="bad">{gaps.map(g => `${g.service}: ${[...g.missing.map(m => `${m} missing`), ...g.expired.map(m => `${m} expired`)].join(", ")}`).join("\n")}</Callout>
        ) : offeredNames.length ? <Callout>Every required document is uploaded and in date.</Callout> : null}
      </Card>

      <SectionTitle>Ports covered</SectionTitle>
      <Card>
        {b.ports.length ? groupByCountry(b.ports).map(g => <Body key={g.code}>{coverageLine(g)}</Body>) : <Body>None yet.</Body>}
      </Card>

      <SectionTitle>Documents</SectionTitle>
      {b.documents.length ? (
        <Body muted>Clients never see the provider's email, phone or WhatsApp. They see a document only after you share it, while this provider is nominated for or working on their job. If a file shows contact details, download it, remove them and upload the cleaned file as the Navium copy.</Body>
      ) : null}
      {b.documents.length ? b.documents.map(d => (
        <DocumentCard key={d.id} doc={d} today={today} onChanged={load} onError={setError} />
      )) : <Body muted>No documents uploaded.</Body>}

      <SectionTitle>Decision</SectionTitle>
      <Card>
        {deciding && deciding !== "approved" ? (
          <>
            <Field label={deciding === "rejected" ? "Reason for rejecting" : "What the provider needs to add or fix"} value={reason} onChangeText={setReason} multiline />
            <Row>
              <Button label={deciding === "rejected" ? "Reject provider" : "Send request"} kind={deciding === "rejected" ? "danger" : "primary"} onPress={() => decide(deciding)} busy={busy} />
              <Button label="Back" kind="plain" onPress={() => { setDeciding(null); setError(null); }} />
            </Row>
          </>
        ) : (
          <View style={{ gap: space.sm }}>
            {gaps.length && p.vetting_status !== "approved" ? <Body muted>Some required documents are missing or expired. You can still approve if you have checked them another way.</Body> : null}
            <Row>
              {p.vetting_status !== "approved" ? <Button label="Approve" onPress={() => decide("approved")} busy={busy} /> : null}
              <Button label="Ask for more information" kind="plain" onPress={() => setDeciding("more_info")} />
              {p.vetting_status !== "rejected" ? <Button label="Reject" kind="danger" onPress={() => setDeciding("rejected")} /> : null}
            </Row>
          </View>
        )}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {message ? <Callout>{message}</Callout> : null}
      </Card>

      <DeleteProvider id={id} name={who?.full_name ?? "this provider"} />
    </Screen>
  );
}

/** The experience text clients see: admin copies the provider's own text, removes contact details and saves it. */
function ClientExperience({ id, own, saved, supported, onSaved }: { id: string; own: string | null; saved?: string | null; supported: boolean; onSaved: () => void }) {
  const [text, setText] = useState(saved ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const ownFlags = contactsInText(own ?? "");
  const flags = contactsInText(text);

  async function save() {
    setBusy(true); setError(null); setMessage(null);
    const e = await setClientExperience(id, text);
    setBusy(false);
    if (e) { setError(e); return; }
    setMessage(text.trim() ? "Saved. Clients see this text when this provider is nominated." : "Cleared. Clients see no experience text.");
    onSaved();
  }

  return (
    <>
      <SectionTitle>Experience shown to clients</SectionTitle>
      <Card>
        {supported ? (
          <>
            <Body muted>Clients never see the provider's own text. Copy it, remove any contact details and save. Until you save, clients see no experience text.</Body>
            {ownFlags.length ? <Callout tone="warn">The provider's text seems to contain {ownFlags.join(" and ")}.</Callout> : null}
            <Field label="Text for clients" value={text} onChangeText={setText} multiline maxLength={4000} />
            {flags.length ? <Callout tone="warn">This text seems to contain {flags.join(" and ")}. Remove it before saving.</Callout> : null}
            {(saved ?? "") !== text.trim() && saved ? <Body muted>Not saved yet. Clients still see the earlier text.</Body> : null}
            <Row>
              <Button label="Save" onPress={save} busy={busy} disabled={busy || (saved ?? "") === text.trim()} />
              {own ? <Button label="Copy provider's text" kind="plain" onPress={() => setText(own)} disabled={busy} /> : null}
            </Row>
          </>
        ) : <Body muted>Choosing the experience text clients see needs database migration 19 on Supabase.</Body>}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {message ? <Callout>{message}</Callout> : null}
      </Card>
    </>
  );
}

/** One provider document: open or download it, and choose what clients see (migration 18). */
function DocumentCard({ doc: d, today, onChanged, onError }: { doc: ProviderDocument; today: string; onChanged: () => void; onError: (e: string | null) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expired = d.expires_on != null && d.expires_on < today;
  const copy = isNaviumCopy(d);
  const shared = d.client_path != null;
  const supported = "client_path" in d;   // false until migration 18 is applied

  async function run(what: string, fn: () => Promise<string | null>) {
    setBusy(what); setError(null); onError(null);
    const e = await fn();
    setBusy(null);
    if (e) setError(e); else onChanged();
  }

  async function pickCopy() {
    const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/jpeg", "image/png"], copyToCacheDirectory: true, multiple: false });
    if (res.canceled) return;
    const asset = res.assets[0];
    const problem = checkFile(asset);
    if (problem) { setError(problem); return; }
    await run("copy", () => shareNaviumCopy(d, asset));
  }

  const link = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={6}>
      <Text style={{ color: colors.navy, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  return (
    <Card>
      <View style={styles.row}>
        <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{d.doc_type}</Text>
        {d.expires_on ? <Text style={{ color: expired ? colors.crit : colors.good, fontWeight: "600" }}>{expired ? "Expired " : "Valid to "}{d.expires_on}</Text> : <Text style={{ color: colors.muted }}>No expiry</Text>}
      </View>
      <Row>
        {link(`Open ${d.file_path.split("/").pop()}`, async () => { const e = await openDocument(d); if (e) setError(e); })}
        {link("Download", async () => { const e = await openDocument(d, true); if (e) setError(e); })}
      </Row>
      {supported ? (
        <>
          <Text style={{ color: shared ? colors.good : colors.muted, fontWeight: "600" }}>
            {copy ? `Clients see the Navium copy${d.shared_at ? ` (shared ${d.shared_at.slice(0, 10)})` : ""}` : shared ? "Clients see the provider's file as it is" : "Not shared: clients see the name only"}
          </Text>
          {copy ? <Row>{link("Open Navium copy", async () => { const e = await openFile(d.client_path!); if (e) setError(e); })}</Row> : null}
          <Row>
            <Button label={copy ? "Replace Navium copy" : "Upload Navium copy"} kind={copy ? "plain" : "primary"} onPress={pickCopy} busy={busy === "copy"} disabled={busy !== null} />
            {shared && !copy ? null : <Button label="Share as it is" kind="plain" onPress={() => run("original", () => shareOriginal(d))} busy={busy === "original"} disabled={busy !== null} />}
            {shared ? <Button label="Stop sharing" kind="plain" onPress={() => run("stop", () => stopSharing(d))} busy={busy === "stop"} disabled={busy !== null} /> : null}
          </Row>
        </>
      ) : <Body muted>Sharing documents with clients needs database migration 18 on Supabase.</Body>}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

function DeleteProvider({ id, name }: { id: string; name: string }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true); setError(null);
    const e = await adminDeleteProvider(id);
    setBusy(false);
    if (e) { setError(e); return; }
    router.replace("/admin/vetting");
  }

  return (
    <>
      <SectionTitle>Delete provider</SectionTitle>
      <Card>
        <Body muted>Removes the provider from NavInspect: their sign-in, contact details, documents, services and ports are erased, and fees not yet chosen are withdrawn from open enquiries. Finished jobs stay in the records under "Deleted user". Not possible while they are nominated for, or working on, a job.</Body>
        {error ? <ErrorText>{error}</ErrorText> : null}
        {confirm ? (
          <>
            <Body>Delete {name} permanently? This cannot be undone.</Body>
            <Row>
              <Button label="Yes, delete provider" kind="danger" onPress={remove} busy={busy} />
              <Button label="Back" kind="plain" onPress={() => setConfirm(false)} disabled={busy} />
            </Row>
          </>
        ) : (
          <Button label="Delete provider" kind="danger" onPress={() => setConfirm(true)} />
        )}
      </Card>
    </>
  );
}
