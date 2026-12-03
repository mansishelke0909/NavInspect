import { Fragment, useEffect } from "react";
import { Platform } from "react-native";
import { useFonts } from "expo-font";
import { IBMPlexMono_500Medium, IBMPlexMono_600SemiBold } from "@expo-google-fonts/ibm-plex-mono";
import { ThemeModeProvider, useThemeMode } from "@/lib/theme-mode";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/lib/auth";
import { isConfigured } from "@/lib/supabase";
import { screenAnimation } from "@/components/motion";
import { colors } from "@/lib/theme";
import { Body, Heading, Loading, Screen } from "@/components/ui";

// Keep the splash screen up until the saved sign-in has been checked, so the app opens straight
// to the right screen instead of flashing the loader.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 300, fade: true });

// Another site could show NavInspect inside a hidden frame and trick a signed-in user into clicking
// (clickjacking). Static hosting cannot send the header that forbids this, so the web app refuses to
// run inside a frame and asks the user to open it directly.
const framed = Platform.OS === "web" && typeof window !== "undefined" && window.top !== window.self;

export default function RootLayout() {
  return (
    <ThemeModeProvider>
      <SafeAreaProvider>
        {framed ? <Framed /> : (
          <AuthProvider>
            <Themed />
          </AuthProvider>
        )}
      </SafeAreaProvider>
    </ThemeModeProvider>
  );
}

/** Redraws every screen when the theme changes, so styles pick up the new palette. */
function Themed() {
  const { version } = useThemeMode();
  // The fixed-width figures face; if it fails to load, the platform's own face is used.
  const [fontsLoaded, fontError] = useFonts({ IBMPlexMono_500Medium, IBMPlexMono_600SemiBold });
  return (
    <Fragment key={version}>
      <StatusBar style="light" />
      <RootStack ready={fontsLoaded || Boolean(fontError)} />
    </Fragment>
  );
}

function RootStack({ ready }: { ready: boolean }) {
  const { session, loading } = useAuth();
  useEffect(() => {
    if ((!loading && ready) || !isConfigured) SplashScreen.hide();
  }, [loading, ready]);
  if (!isConfigured) return <NotConfigured />;
  if (loading || !ready) return <Loading />;
  const signedIn = Boolean(session);
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.navyDeep }, headerTintColor: "#fff", headerTitleStyle: { fontWeight: "700" }, headerShadowVisible: false, animation: screenAnimation, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" options={{ title: "NavInspect", headerShown: false }} />
        <Stack.Screen name="sign-up" options={{ title: "Create account" }} />
        <Stack.Screen name="forgot-password" options={{ title: "Forgot password" }} />
      </Stack.Protected>
    </Stack>
  );
}

function Framed() {
  return (
    <Screen>
      <Heading>Open NavInspect in its own window</Heading>
      <Body>For your security, NavInspect does not run inside another website. Go to https://inspect.naviumship.com directly.</Body>
    </Screen>
  );
}

function NotConfigured() {
  return (
    <Screen>
      <Heading>NavInspect is not connected yet</Heading>
      <Body>Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in the .env file, then restart the app. The README explains where to find both values.</Body>
    </Screen>
  );
}
