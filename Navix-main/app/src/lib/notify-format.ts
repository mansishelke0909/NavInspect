// Pure helpers for the notifications screens. No app imports, so node --test can load this file.

/** "just now", "5 min ago", "3 h ago", "2 days ago", then the date. */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return iso;
  const mins = Math.floor((now.getTime() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date(t);
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

const ROUTE = /^\/(requests|jobs)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^\/provider\/profile$/;

/** Only the app's own screens can be opened from a notification. */
export function safeLink(link: unknown): string | null {
  return typeof link === "string" && ROUTE.test(link) ? link : null;
}

/** A WhatsApp number must include the country code: 8 to 15 digits once spaces and signs are removed. */
export function whatsappProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const digits = v.replace(/[^0-9]/g, "");
  if (/[^0-9+\s().-]/.test(v) || digits.length < 8 || digits.length > 15) return "Enter the number with its country code, e.g. +91 98765 43210.";
  if (!v.startsWith("+") && !v.startsWith("00")) return "Start with + and the country code, e.g. +91 98765 43210.";
  return null;
}
