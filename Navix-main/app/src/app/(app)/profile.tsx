import { useEffect, useState } from "react";
import { router } from "expo-router";
import { Body, Button, Callout, Card, Choice, ErrorText, Field, Heading, NavCard, Row, Screen, SectionTitle } from "@/components/ui";
import { useThemeMode, type ThemeChoice } from "@/lib/theme-mode";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { whatsappProblem } from "@/lib/notify-format";
import { newPasswordProblem, phoneProblem } from "@/lib/checks";

const ROLE_LABEL = { client: "Shipowner or manager", provider: "Surveyor or service provider", admin: "Navium admin" } as const;

export default function Profile() {
  const { profile, session, refreshProfile, signOut } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [whatsapp, setWhatsapp] = useState(profile?.whatsapp ?? "");
  const [company, setCompany] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile?.company_id) {
      supabase.from("companies").select("name").eq("id", profile.company_id).maybeSingle()
        .then(({ data }) => setCompany((data as { name: string } | null)?.name ?? ""));
    }
  }, [profile?.company_id]);

  if (!profile) return null;

  async function save() {
    const problem = phoneProblem(phone) ?? whatsappProblem(whatsapp) ?? phoneProblem(whatsapp)
      ?? (fullName.trim().length > 120 ? "Keep the name under 120 characters." : null);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null); setMessage(null);
    const { error: e1 } = await supabase.from("profiles")
      .update({ full_name: fullName.trim() || null, phone: phone.trim() || null, whatsapp: whatsapp.trim() || null })
      .eq("id", profile!.id);
    let e2 = null;
    if (!e1 && profile!.role === "client" && company.trim()) {
      e2 = (await supabase.rpc("set_my_company", { p_name: company.trim() })).error;
    }
    setBusy(false);
    if (e1 || e2) { setError((e1 ?? e2)!.message); return; }
    await refreshProfile();
    setMessage("Saved.");
  }

  return (
    <Screen>
      <Heading>My account</Heading>
      <Body muted>{session?.user.email} · {ROLE_LABEL[profile.role]}</Body>
      <Card>
        <Field label="Full name" value={fullName} onChangeText={setFullName} autoComplete="name" />
        {profile.role === "client" ? <Field label="Shipping company" value={company} onChangeText={setCompany} /> : null}
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" inputMode="tel" hint="Include the country code, e.g. +65 6123 4567" />
        <Field label="WhatsApp number" value={whatsapp} onChangeText={setWhatsapp} keyboardType="phone-pad" inputMode="tel" hint="With country code, e.g. +91 98765 43210. NavInspect can send job updates here." />
        {error ? <ErrorText>{error}</ErrorText> : null}
        {message ? <Callout>{message}</Callout> : null}
        <Button label="Save" onPress={save} busy={busy} />
      </Card>
      <NavCard icon="◔" title="Notifications" detail="Your notices, and how NavInspect reaches you: push, email, WhatsApp" onPress={() => router.push("/notifications")} />
      <Appearance />
      <ChangePassword />
      <Button label="Sign out" kind="plain" onPress={signOut} />
      {profile.role === "admin" ? null : <DeleteAccount />}
    </Screen>
  );
}

const THEME_CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Same as this device" }, { value: "light", label: "Day" }, { value: "dark", label: "Bridge (dark)" },
];

/** Day or Bridge mode, kept on this device only. */
function Appearance() {
  const { choice, setChoice } = useThemeMode();
  return (
    <Card>
      <SectionTitle>Appearance</SectionTitle>
      <Body muted>Bridge mode is a dark display, easier on the eyes at night and on deck.</Body>
      <Row>{THEME_CHOICES.map(c => <Choice key={c.value} label={c.label} selected={choice === c.value} onPress={() => setChoice(c.value)} />)}</Row>
    </Card>
  );
}

function ChangePassword() {
  const { changePassword } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    const problem = newPasswordProblem(password, confirm);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    const e = await changePassword(password);
    setBusy(false);
    if (e) { setError(e); return; }
    setPassword(""); setConfirm(""); setOpen(false); setDone(true);
  }

  if (!open) {
    return (
      <Card>
        <SectionTitle>Password</SectionTitle>
        {done ? <Callout>Password changed.</Callout> : null}
        <Button label="Change password" kind="plain" onPress={() => { setOpen(true); setDone(false); }} />
      </Card>
    );
  }
  return (
    <Card>
      <SectionTitle>Change password</SectionTitle>
      <Field label="New password" value={password} onChangeText={setPassword} password autoComplete="new-password" hint="At least 10 characters, with letters and numbers" />
      <Field label="New password again" value={confirm} onChangeText={setConfirm} password autoComplete="new-password" onSubmitEditing={save} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Row>
        <Button label="Save password" onPress={save} busy={busy} />
        <Button label="Cancel" kind="plain" onPress={() => { setOpen(false); setError(null); }} disabled={busy} />
      </Row>
    </Card>
  );
}

function DeleteAccount() {
  const { deleteAccount } = useAuth();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true); setError(null);
    const e = await deleteAccount();
    setBusy(false);
    if (e) setError(e);
  }

  return (
    <Card>
      <SectionTitle>Delete account</SectionTitle>
      <Body muted>Your sign-in, contact details, notices and notification choices are erased, and for providers the documents, services and ports covered. Navium keeps the records of finished jobs (requests, reports, ratings and invoice status) under the name "Deleted user". You cannot delete the account while a job is in progress.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {confirm ? (
        <>
          <Body>Delete your NavInspect account now? This cannot be undone.</Body>
          <Row>
            <Button label="Yes, delete my account" kind="danger" onPress={remove} busy={busy} />
            <Button label="Back" kind="plain" onPress={() => setConfirm(false)} disabled={busy} />
          </Row>
        </>
      ) : (
        <Button label="Delete my account" kind="danger" onPress={() => setConfirm(true)} />
      )}
    </Card>
  );
}
