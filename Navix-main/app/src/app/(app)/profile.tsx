import { useEffect, useState } from "react";
import { router } from "expo-router";
import { Body, Button, Callout, Choice, ErrorText, Field, Heading, NavCard, Row, Screen } from "@/components/ui";
import { EditButton, FieldGrid, FormActions, InfoGrid, InfoItem, Panel } from "@/components/ProfileParts";
import { useThemeMode, type ThemeChoice } from "@/lib/theme-mode";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { whatsappProblem } from "@/lib/notify-format";
import { newPasswordProblem, phoneProblem } from "@/lib/checks";
import { kindLabel, type ProviderKind } from "@/lib/types";

const ROLE_LABEL = { client: "Shipowner or manager", provider: "Inspector or service provider", admin: "Navium admin" } as const;

export default function Profile() {
  const { profile, session, refreshProfile, signOut } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [whatsapp, setWhatsapp] = useState(profile?.whatsapp ?? "");
  const [company, setCompany] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<ProviderKind | null>(null);

  // Providers see their own type (Inspector or Service provider) under the heading.
  useEffect(() => {
    if (profile?.role === "provider") {
      supabase.from("providers").select("kind").eq("id", profile.id).maybeSingle()
        .then(({ data }) => setKind((data as { kind: ProviderKind | null } | null)?.kind ?? null));
    }
  }, [profile?.id, profile?.role]);

  useEffect(() => {
    if (profile?.company_id) {
      supabase.from("companies").select("name").eq("id", profile.company_id).maybeSingle()
        .then(({ data }) => setCompany((data as { name: string } | null)?.name ?? ""));
    }
  }, [profile?.company_id]);

  if (!profile) return null;

  function startEdit() {
    setFullName(profile!.full_name ?? ""); setPhone(profile!.phone ?? ""); setWhatsapp(profile!.whatsapp ?? "");
    setError(null); setMessage(null); setEditing(true);
  }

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
    setEditing(false);
    setMessage("Saved.");
  }

  return (
    <Screen>
      <Heading>My account</Heading>
      <Body muted>{session?.user.email} · {profile.role === "provider" && kind ? kindLabel(kind) : ROLE_LABEL[profile.role]}</Body>
      {message ? <Callout>{message}</Callout> : null}
      {editing ? (
        <Panel title="Edit your details" note="Phone and WhatsApp with the country code.">
          <FieldGrid>
            <Field label="Full name" value={fullName} onChangeText={setFullName} autoComplete="name" />
            {profile.role === "client" ? <Field label="Shipping company" value={company} onChangeText={setCompany} /> : null}
            <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" inputMode="tel" hint="e.g. +65 6123 4567" />
            <Field label="WhatsApp number" value={whatsapp} onChangeText={setWhatsapp} keyboardType="phone-pad" inputMode="tel" hint="e.g. +91 98765 43210. NavInspect can send job updates here." />
          </FieldGrid>
          {error ? <ErrorText>{error}</ErrorText> : null}
          <FormActions>
            <Button label="Cancel" kind="plain" onPress={() => { setEditing(false); setError(null); }} disabled={busy} />
            <Button label="Save details" onPress={save} busy={busy} />
          </FormActions>
        </Panel>
      ) : (
        <Panel title="Your details" action={<EditButton onPress={startEdit} />}>
          <InfoGrid>
            <InfoItem label="Full name" value={profile.full_name || "Not given"} muted={!profile.full_name} />
            <InfoItem label="Sign-in email" value={session?.user.email ?? "—"} />
            {profile.role === "client" ? <InfoItem label="Shipping company" value={company || "Not given"} muted={!company} /> : null}
            <InfoItem label="Phone" value={profile.phone || "Not given"} fixed={!!profile.phone} muted={!profile.phone} />
            <InfoItem label="WhatsApp" value={profile.whatsapp || "Not given"} fixed={!!profile.whatsapp} muted={!profile.whatsapp} />
          </InfoGrid>
        </Panel>
      )}
      <NavCard icon="◔" title="Notifications" detail="Your notices, and how NavInspect reaches you: push, email, WhatsApp" onPress={() => router.push("/notifications")} />
      <Appearance />
      <ChangePassword />
      <Panel title="Sign out" note="Sign out of NavInspect on this device." action={<EditButton label="Sign out" onPress={signOut} />} />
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
    <Panel title="Appearance" note="Bridge mode is a dark display, easier on the eyes at night and on deck.">
      <Row>{THEME_CHOICES.map(c => <Choice key={c.value} label={c.label} selected={choice === c.value} onPress={() => setChoice(c.value)} />)}</Row>
    </Panel>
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
      <Panel title="Password" note="At least 10 characters, with letters and numbers." action={<EditButton label="Change" onPress={() => { setOpen(true); setDone(false); }} />}>
        {done ? <Callout>Password changed.</Callout> : null}
      </Panel>
    );
  }
  return (
    <Panel title="Change password" note="At least 10 characters, with letters and numbers.">
      <FieldGrid>
        <Field label="New password" value={password} onChangeText={setPassword} password autoComplete="new-password" />
        <Field label="New password again" value={confirm} onChangeText={setConfirm} password autoComplete="new-password" onSubmitEditing={save} />
      </FieldGrid>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <FormActions>
        <Button label="Cancel" kind="plain" onPress={() => { setOpen(false); setError(null); }} disabled={busy} />
        <Button label="Save password" onPress={save} busy={busy} />
      </FormActions>
    </Panel>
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
    <Panel title="Delete account">
      <Body muted>Your sign-in, contact details, notices and notification choices are erased, and for providers the documents, services and ports covered. Navium keeps the records of finished jobs (requests, reports, ratings and invoice status) under the name "Deleted user". You cannot delete the account while a job is in progress.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {confirm ? <Body>Delete your NavInspect account now? This cannot be undone.</Body> : null}
      <FormActions>
        {confirm ? (
          <>
            <Button label="Back" kind="plain" onPress={() => setConfirm(false)} disabled={busy} />
            <Button label="Yes, delete my account" kind="danger" onPress={remove} busy={busy} />
          </>
        ) : <Button label="Delete my account" kind="danger" onPress={() => setConfirm(true)} />}
      </FormActions>
    </Panel>
  );
}
