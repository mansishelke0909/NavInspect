// Web: push notifications are for the phone apps. The web dashboard uses the in-app list.
export type PushState = "registered" | "denied" | "unsupported" | "expo-go" | "no-project" | "error";

export async function registerForPush(_ask = true): Promise<{ state: PushState; detail?: string }> {
  return { state: "unsupported" };
}

export async function unregisterPush(): Promise<void> {}

export function listenForTaps(_open: (link: string) => void): () => void {
  return () => {};
}
