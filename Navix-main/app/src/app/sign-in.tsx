import { useState } from "react";
import { Link } from "expo-router";
import { BrandPanel } from "@/components/Brand";
import { Body, Button, Card, ErrorText, Field, Screen } from "@/components/ui";
import { colors } from "@/lib/theme";
import { useAuth } from "@/lib/auth";

export default function SignIn() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!email.trim() || !password) { setError("Enter your email and password."); return; }
    setBusy(true);
    setError(await signIn(email, password));
    setBusy(false);
  }

  return (
    <Screen top>
      <BrandPanel title="Sign in to NavInspect" subtitle="Vessel inspections and services at any port, arranged by Navium." />
      <Card>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" inputMode="email" />
        <Field label="Password" value={password} onChangeText={setPassword} password autoComplete="current-password" onSubmitEditing={submit} />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button label="Sign in" onPress={submit} busy={busy} />
        <Link href="/forgot-password" style={{ color: colors.navy, fontWeight: "700", textDecorationLine: "underline", alignSelf: "center" }}>Forgot password?</Link>
      </Card>
      <Body>
        New to NavInspect? <Link href="/sign-up" style={{ color: colors.navy, fontWeight: "700", textDecorationLine: "underline" }}>Create an account</Link>
      </Body>
    </Screen>
  );
}
