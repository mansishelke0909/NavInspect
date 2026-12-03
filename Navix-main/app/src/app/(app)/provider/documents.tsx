import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Heading, Loading, Row, Screen, SectionTitle, styles } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { documentChoices, documentGaps, parseDate, todayUtc } from "@/lib/checks";
import { checkFile, deleteDocument, loadProvider, openDocument, uploadDocument, type ProviderBundle } from "@/lib/providers";
import { colors, space } from "@/lib/theme";
import type { ProviderDocument } from "@/lib/types";

export default function Documents() {
  const { profile } = useAuth();
  const [b, setB] = useState<ProviderBundle | null>(null);
  const [docType, setDocType] = useState("");
  const [other, setOther] = useState("");
  const [expiry, setExpiry] = useState("");
  const [file, setFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!profile) return;
    const bundle = await loadProvider(profile.id);
    setB(bundle); if (bundle.error) setError(bundle.error);
  }, [profile]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!b || !profile) return <Loading />;
  const today = todayUtc();
  const gaps = documentGaps(b.services, b.offered, b.documents, today);
  // Suggested types: CV and everything the offered services require, each once.
  const required = documentChoices(b.services, b.offered);

  async function pick() {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/jpeg", "image/png"], copyToCacheDirectory: true, multiple: false });
    if (res.canceled) return;
    const asset = res.assets[0];
    const problem = checkFile(asset);
    if (problem) { setError(problem); setFile(null); return; }
    setFile(asset);
  }

  async function upload() {
    const type = docType === "__other" ? other.trim() : docType;
    if (!type) { setError("Choose what this document is."); return; }
    if (!file) { setError("Choose a file to upload."); return; }
    let exp: string | null = null;
    if (expiry.trim()) {
      exp = parseDate(expiry);
      if (!exp) { setError("Write the expiry date as YYYY-MM-DD, for example 2027-03-31."); return; }
      if (exp < today) { setError("This document has already expired. Upload the renewed one."); return; }
    }
    setBusy(true);
    const err = await uploadDocument(profile!.id, file, type, exp);
    setBusy(false);
    if (err) { setError(err); return; }
    setFile(null); setExpiry(""); setDocType(""); setOther(""); setError(null);
    setMessage(b!.provider?.vetting_status === "approved" ? "Uploaded. Your profile has gone back to Navium for review." : "Uploaded.");
    load();
  }

  async function remove(doc: ProviderDocument) {
    const err = await deleteDocument(doc);
    setConfirmDelete(null);
    if (err) setError(err); else load();
  }

  return (
    <Screen>
      <Heading>Documents</Heading>
      <Body muted>Upload your CV and the certificates Navium needs for each service you offer. PDF, JPEG or PNG, up to 10 MB each. Only you and Navium can see them.</Body>

      {gaps.length ? (
        <Callout tone="warn">
          {gaps.map(g => `${g.service}: ${[...g.missing.map(m => `${m} missing`), ...g.expired.map(m => `${m} expired`)].join(", ")}`).join("\n")}
        </Callout>
      ) : b.offered.length ? <Callout>All documents required for your services are uploaded.</Callout> : null}

      <SectionTitle>Add a document</SectionTitle>
      <Card>
        <Text style={styles.label}>What is it?</Text>
        <Row>
          {required.map(r => <Choice key={r} label={r} selected={docType === r} onPress={() => setDocType(r)} />)}
          <Choice label="Other" selected={docType === "__other"} onPress={() => setDocType("__other")} />
        </Row>
        {docType === "__other" ? <Field label="Document name" value={other} onChangeText={setOther} placeholder="e.g. Passport-size photo" /> : null}
        <Field label="Expiry date (if it has one)" value={expiry} onChangeText={setExpiry} placeholder="YYYY-MM-DD" autoCorrect={false} />
        <Row>
          <Button label={file ? "Choose a different file" : "Choose file"} kind="plain" onPress={pick} />
          {file ? <Text style={{ color: colors.ink, flexShrink: 1 }}>{file.name}</Text> : null}
        </Row>
        {error ? <ErrorText>{error}</ErrorText> : null}
        {message ? <Callout>{message}</Callout> : null}
        <Button label="Upload" onPress={upload} busy={busy} disabled={!file} />
      </Card>

      <SectionTitle>Uploaded</SectionTitle>
      {b.documents.length ? b.documents.map(d => {
        const expired = d.expires_on != null && d.expires_on < today;
        return (
          <Card key={d.id}>
            <View style={styles.row}>
              <Text style={{ fontWeight: "700", color: colors.ink, flexShrink: 1 }}>{d.doc_type}</Text>
              {d.expires_on ? <Text style={{ color: expired ? colors.crit : colors.good, fontWeight: "600" }}>{expired ? "Expired " : "Valid to "}{d.expires_on}</Text> : null}
            </View>
            <Text style={styles.mono}>{d.file_path.split("/").pop()}</Text>
            {confirmDelete === d.id ? (
              <Row>
                <Body>Delete this document?</Body>
                <Button label="Delete" kind="danger" onPress={() => remove(d)} />
                <Button label="Keep" kind="plain" onPress={() => setConfirmDelete(null)} />
              </Row>
            ) : (
              <View style={{ flexDirection: "row", gap: space.lg }}>
                <Pressable onPress={async () => { const e = await openDocument(d); if (e) setError(e); }} accessibilityRole="button"><Text style={{ color: colors.navy, fontWeight: "600" }}>Open</Text></Pressable>
                <Pressable onPress={() => setConfirmDelete(d.id)} accessibilityRole="button"><Text style={{ color: colors.crit, fontWeight: "600" }}>Delete</Text></Pressable>
              </View>
            )}
          </Card>
        );
      }) : <Body muted>Nothing uploaded yet.</Body>}
    </Screen>
  );
}
