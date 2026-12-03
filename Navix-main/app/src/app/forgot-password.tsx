import { useState } from "react";
import { Body, Button, Callout, Card, ErrorText, Field, Heading, Screen } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { newPasswordProblem, resetCodeProblem } from "@/lib/checks";

// Two steps on one screen: email a code, then enter the code with a new password. A code (not a
// link) works the same on phones and on the web dashboard. Once the code is accepted the user is
// signed in and the app moves to the home screen.
export default function ForgotPassword() {
  const { sendResetCode, resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError("Enter the email you signed up with."); return; }
    setBusy(true); setError(null);
    const e = await sendResetCode(email);
    setBusy(false);
    if (e) setError(e); else setSent(true);
  }

  async function reset() {
    const problem = resetCodeProblem(code) ?? newPasswordProblem(password, confirm);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    const e = await resetPassword(email, code, password);
    setBusy(false);
    if (e) setError(e);
  }

  return (
    <Screen top>
      <Heading>Reset your password</Heading>
      {!sent ? (
        <Card>
          <Body muted>Enter the email you signed up with. If it has a NavInspect account, we email it a code.</Body>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" inputMode="email" onSubmitEditing={send} />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button label="Email me a code" onPress={send} busy={busy} />
        </Card>
      ) : (
        <Card>
          <Callout>If {email.trim()} has a NavInspect account, a code is on its way. Check the spam folder if it has not arrived within a few minutes.</Callout>
          <Field label="Code from the email" value={code} onChangeText={setCode} keyboardType="number-pad" inputMode="numeric" autoComplete="one-time-code" maxLength={10} />
          <Field label="New password" value={password} onChangeText={setPassword} password autoComplete="new-password" hint="At least 10 characters, with letters and numbers" />
          <Field label="New password again" value={confirm} onChangeText={setConfirm} password autoComplete="new-password" onSubmitEditing={reset} />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button label="Set new password" onPress={reset} busy={busy} />
          <Button label="Send another code" kind="plain" onPress={() => { setSent(false); setCode(""); setError(null); }} disabled={busy} />
        </Card>
      )}
    </Screen>
  );
}
