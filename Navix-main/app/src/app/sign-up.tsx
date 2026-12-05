import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Link } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { BrandPanel } from "@/components/Brand";
import { Body, Button, Callout, Card, ErrorText, Field, Heading, Screen, styles } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { newPasswordProblem } from "@/lib/checks";
import { colors, radius, shadow, space } from "@/lib/theme";

const PRIVACY_URL = "https://inspect.naviumship.com/privacy.html";

type Choice = "client" | "provider";
const CHOICES: { value: Choice; title: string; text: string }[] = [
  { value: "client", title: "Shipowner or manager", text: "Request inspections and services for your vessels." },
  { value: "provider", title: "Inspector or service provider", text: "Receive job offers after Navium approves your profile." },
];

export default function SignUp() {
  const { signUp } = useAuth();
  const [role, setRole] = useState<Choice>("client");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!fullName.trim()) return setError("Enter your full name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address.");
    const pwProblem = newPasswordProblem(password, password);
    if (pwProblem) return setError(pwProblem);
    setBusy(true);
    const res = await signUp({ email, password, fullName, role });
    setBusy(false);
    if (res.error) return setError(res.error);
    setError(null);
    if (res.needsConfirmation) setSent(true);
  }

  if (sent) {
    return (
      <Screen>
        <Heading>Check your email</Heading>
        <Callout>We sent a confirmation link to {email.trim()}. Open it on this device, then sign in.</Callout>
        <Link href="/sign-in" style={{ color: colors.navy, textDecorationLine: "underline" }}>Back to sign in</Link>
      </Screen>
    );
  }

  return (
    <Screen>
      <BrandPanel title="Create your NavInspect account" subtitle="One account for requesting inspections, or for receiving job offers as an inspector or service provider." />
      <Text style={styles.label}>I am a</Text>
      <View style={{ gap: space.sm }} accessibilityRole="radiogroup">
        {CHOICES.map(c => {
          const on = c.value === role;
          return (
            <Pressable key={c.value} onPress={() => setRole(c.value)} accessibilityRole="radio" accessibilityState={{ checked: on }}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md, borderWidth: 2, borderColor: on ? colors.navy : colors.line, backgroundColor: on ? colors.infoBg : colors.surface, borderRadius: radius.md, padding: space.lg, boxShadow: shadow.card }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? colors.navy : colors.faint, alignItems: "center", justifyContent: "center" }}>
                {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.navy }} /> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontWeight: "700", color: colors.ink, fontSize: 16 }}>{c.title}</Text>
                <Text style={{ color: colors.muted }}>{c.text}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Card>
        <Field label="Full name" value={fullName} onChangeText={setFullName} autoComplete="name" />
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" inputMode="email" />
        <Field label="Password" value={password} onChangeText={setPassword} password autoComplete="new-password" hint="At least 10 characters, with letters and numbers" />
        <Body muted>
          By creating an account you agree that Navium uses your details as set out in the{" "}
          <Text accessibilityRole="link" onPress={() => { WebBrowser.openBrowserAsync(PRIVACY_URL); }} style={{ color: colors.navy, fontWeight: "700", textDecorationLine: "underline" }}>privacy policy</Text>.
        </Body>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button label="Create account" onPress={submit} busy={busy} />
      </Card>
      <Body>
        Already registered? <Link href="/sign-in" style={{ color: colors.navy, fontWeight: "700", textDecorationLine: "underline" }}>Sign in</Link>
      </Body>
    </Screen>
  );
}
