import { AppState, Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";
import { sessionStorage } from "./session-storage";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const isConfigured = Boolean(url && key);

// The publishable key is safe in the app: row-level security in the database decides
// what each signed-in user can read or change.
export const supabase = createClient(url ?? "http://localhost", key ?? "not-configured", {
  auth: {
    storage: sessionStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
  },
});

// On phones, refresh the session only while the app is in the foreground.
if (Platform.OS !== "web") {
  AppState.addEventListener("change", state => {
    if (state === "active") supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
