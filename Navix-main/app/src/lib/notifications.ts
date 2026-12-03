import { supabase } from "./supabase";
import type { Role } from "./types";

export type NotifyChannel = "push" | "email" | "whatsapp";

export interface NotificationRow {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

export interface MySettings { push: boolean; email: boolean; whatsapp: boolean }

export interface ChannelSwitch { channel: NotifyChannel; enabled: boolean }

export interface NotifyKind { kind: string; audience: Role; label: string; whatsapp: boolean; sort: number }

export interface DeliveryLogRow {
  delivery_id: number; created_at: string; channel: NotifyChannel; status: "pending" | "sending" | "sent" | "failed" | "skipped";
  attempts: number; last_error: string | null; sent_at: string | null; recipient: string | null; title: string;
}

export const CHANNEL_LABEL: Record<NotifyChannel, string> = { push: "Push", email: "Email", whatsapp: "WhatsApp" };

export async function listNotifications(limit = 100): Promise<{ data: NotificationRow[]; error: string | null }> {
  const { data, error } = await supabase.from("notifications")
    .select("id, kind, title, body, link, created_at, read_at")
    .order("created_at", { ascending: false }).limit(limit);
  return { data: (data as NotificationRow[]) ?? [], error: error?.message ?? null };
}

export async function unreadCount(): Promise<number> {
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  return count ?? 0;
}

export async function markRead(ids?: number[]): Promise<string | null> {
  const { error } = await supabase.rpc("mark_notifications_read", { p_ids: ids ?? null });
  return error?.message ?? null;
}

export async function mySettings(userId: string): Promise<MySettings> {
  const { data } = await supabase.from("notification_settings").select("push, email, whatsapp").eq("user_id", userId).maybeSingle();
  return (data as MySettings | null) ?? { push: true, email: true, whatsapp: true };
}

export async function saveMySettings(s: MySettings): Promise<string | null> {
  const { error } = await supabase.rpc("set_my_notification_settings", { p_push: s.push, p_email: s.email, p_whatsapp: s.whatsapp });
  return error?.message ?? null;
}

export async function channelSwitches(): Promise<ChannelSwitch[]> {
  const { data } = await supabase.from("notify_channels").select("channel, enabled");
  const order: NotifyChannel[] = ["push", "email", "whatsapp"];
  return ((data as ChannelSwitch[]) ?? []).sort((a, b) => order.indexOf(a.channel) - order.indexOf(b.channel));
}

export async function setChannel(channel: NotifyChannel, enabled: boolean): Promise<string | null> {
  const { error } = await supabase.from("notify_channels").update({ enabled, updated_at: new Date().toISOString() }).eq("channel", channel);
  return error?.message ?? null;
}

export async function notifyKinds(): Promise<NotifyKind[]> {
  const { data } = await supabase.from("notify_kinds").select("kind, audience, label, whatsapp, sort").order("sort");
  return (data as NotifyKind[]) ?? [];
}

export async function setKindWhatsapp(kind: string, whatsapp: boolean): Promise<string | null> {
  const { error } = await supabase.from("notify_kinds").update({ whatsapp }).eq("kind", kind);
  return error?.message ?? null;
}

export async function deliveryLog(limit = 100): Promise<{ data: DeliveryLogRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc("admin_notification_log", { p_limit: limit });
  return { data: (data as DeliveryLogRow[]) ?? [], error: error?.message ?? null };
}
