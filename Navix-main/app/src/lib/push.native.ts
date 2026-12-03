// Android and iOS: registers this phone for Navix push notifications and opens the right
// screen when one is tapped. expo-notifications is loaded only where push can work: Expo Go
// on Android has no push support (SDK 53 and later), so it is skipped there.
import { Platform } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { supabase } from "./supabase";
import { safeLink } from "./notify-format";

export type PushState = "registered" | "denied" | "unsupported" | "expo-go" | "no-project" | "error";

type NotificationsModule = typeof import("expo-notifications");

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
let mod: Promise<NotificationsModule | null> | null = null;
let currentToken: string | null = null;

function load(): Promise<NotificationsModule | null> {
  if (inExpoGo && Platform.OS === "android") return Promise.resolve(null);
  mod ??= import("expo-notifications").then(N => {
    N.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    return N;
  }).catch(() => null);
  return mod;
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Asks for permission (when ask is true) and saves this phone's push token for the signed-in user. */
export async function registerForPush(ask = true): Promise<{ state: PushState; detail?: string }> {
  const N = await load();
  if (!N) return { state: inExpoGo ? "expo-go" : "unsupported" };
  const Device = await import("expo-device");
  if (!Device.isDevice) return { state: "unsupported", detail: "Push needs a real phone, not a simulator." };
  const id = projectId();
  if (!id) return { state: "no-project" };
  try {
    // Android 13 and later show the permission prompt only once a channel exists.
    if (Platform.OS === "android") {
      await N.setNotificationChannelAsync("default", { name: "NavInspect updates", importance: N.AndroidImportance.HIGH });
    }
    let { status } = await N.getPermissionsAsync();
    if (status !== "granted" && ask) status = (await N.requestPermissionsAsync()).status;
    if (status !== "granted") return { state: "denied" };
    const token = (await N.getExpoPushTokenAsync({ projectId: id })).data;
    const { error } = await supabase.rpc("register_push_token", { p_token: token, p_platform: Platform.OS });
    if (error) return { state: "error", detail: error.message };
    currentToken = token;
    return { state: "registered" };
  } catch (e) {
    return { state: "error", detail: (e as Error).message };
  }
}

/** Called before sign-out, so the next person on this phone does not get these notifications. */
export async function unregisterPush(): Promise<void> {
  if (!currentToken) return;
  await supabase.rpc("unregister_push_token", { p_token: currentToken });
  currentToken = null;
}

/** Opens the screen a tapped notification points to, including the one that launched the app. */
export function listenForTaps(open: (link: string) => void): () => void {
  let stop = () => {};
  let cancelled = false;
  const seen = new Set<string>();
  const handle = (r: { notification: { request: { identifier: string; content: { data?: Record<string, unknown> } } } } | null) => {
    if (!r || seen.has(r.notification.request.identifier)) return;
    seen.add(r.notification.request.identifier);
    const link = safeLink(r.notification.request.content.data?.link);
    if (link) open(link);
  };
  load().then(async N => {
    if (!N || cancelled) return;
    const sub = N.addNotificationResponseReceivedListener(handle);
    stop = () => sub.remove();
    handle(await N.getLastNotificationResponseAsync());
  });
  return () => { cancelled = true; stop(); };
}
