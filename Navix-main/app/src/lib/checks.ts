// Pure checks shared by the settings and provider screens. Unit-tested in tests/checks.test.mjs.

export interface ServiceRequirement { id: string; name: string; required_documents: string[] }
export interface UploadedDoc { doc_type: string; expires_on: string | null }
export interface ServiceGap { serviceId: string; service: string; missing: string[]; expired: string[] }

/** List numbering an admin may type in front of a document name: "1. ", "2) ", "(3) ". */
const NUMBERING = /^\(?\d{1,2}[.)]\)?\s+/;

/** A document name as shown: single spaces, no list numbering ("2. Auditor Certificate" -> "Auditor Certificate"). */
export const cleanDocName = (s: string) => s.trim().replace(/\s+/g, " ").replace(NUMBERING, "");

/** The key two document names are matched on. The database uses the same rule (public.doc_key). */
const norm = (s: string) => cleanDocName(s).toLowerCase();

/**
 * For each service a provider offers, which required documents are missing or expired.
 * A document counts when its type matches the requirement name (case, spaces and list numbering ignored)
 * and it has no expiry date or expires today or later. `today` is YYYY-MM-DD.
 */
export function documentGaps(services: ServiceRequirement[], offeredIds: string[], docs: UploadedDoc[], today: string): ServiceGap[] {
  return services
    .filter(s => offeredIds.includes(s.id))
    .map(s => {
      const missing: string[] = [];
      const expired: string[] = [];
      for (const req of uniqueDocNames(s.required_documents)) {
        const matches = docs.filter(d => norm(d.doc_type) === norm(req));
        if (!matches.length) missing.push(req);
        else if (!matches.some(d => !d.expires_on || d.expires_on >= today)) expired.push(req);
      }
      return { serviceId: s.id, service: s.name, missing, expired };
    })
    .filter(g => g.missing.length || g.expired.length);
}

/** "" -> null (blank), a positive amount with up to 2 decimals -> number, anything else -> "invalid". */
export function parseAmount(text: string): number | null | "invalid" {
  const t = text.trim().replace(/,/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t) || Number(t) <= 0) return "invalid";
  return Number(t);
}

/** "" -> null, a whole number of hours from 1 to 720 -> number, anything else -> "invalid". */
export function parseHours(text: string): number | null | "invalid" {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return "invalid";
  const n = Number(t);
  return n >= 1 && n <= 720 ? n : "invalid";
}

/** Decimal degrees within range, or "invalid". Both blank -> null. */
export function parseCoordinates(lat: string, lon: string): { lat: number; lon: number } | null | "invalid" {
  const a = lat.trim(), b = lon.trim();
  if (!a && !b) return null;
  const num = /^-?\d{1,3}(\.\d+)?$/;
  if (!num.test(a) || !num.test(b)) return "invalid";
  const la = Number(a), lo = Number(b);
  if (Math.abs(la) > 90 || Math.abs(lo) > 180) return "invalid";
  return { lat: la, lon: lo };
}

/** "YYYY-MM-DD" that is a real date, or null. */
export function parseDate(text: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? text.trim() : null;
}

/** Document names without numbering, blanks or repeats (first spelling kept). */
export function uniqueDocNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const t = cleanDocName(n);
    if (t && !seen.has(norm(t))) { seen.add(norm(t)); out.push(t); }
  }
  return out;
}

/** Required documents, one per line, without numbering, blanks or repeats (first spelling kept). */
export function parseDocumentList(text: string): string[] {
  return uniqueDocNames(text.split(/\r?\n/));
}

/** Document types a provider picks from: CV, then each document their offered services require, once. */
export function documentChoices(services: ServiceRequirement[], offeredIds: string[]): string[] {
  return uniqueDocNames(["CV", ...services.filter(s => offeredIds.includes(s.id)).flatMap(s => s.required_documents)]);
}

/** Names other services already use and this list lacks, so the admin can reuse the same wording. */
export function documentSuggestions(services: ServiceRequirement[], currentId: string, text: string): string[] {
  const have = new Set(parseDocumentList(text).map(norm));
  return uniqueDocNames(services.filter(s => s.id !== currentId).flatMap(s => s.required_documents))
    .filter(n => !have.has(norm(n)))
    .sort((a, b) => a.localeCompare(b));
}

/** A storage-safe file name: letters, digits, dot, dash, underscore; at most 80 characters. */
export function safeFileName(name: string): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[^\w-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  const file = name.split(/[\\/]/).pop() ?? "";
  const dot = file.lastIndexOf(".");
  const ext = dot > 0 ? clean(file.slice(dot + 1)).toLowerCase().slice(0, 8) : "";
  const base = (clean(dot > 0 ? file.slice(0, dot) : file) || "document").slice(0, 70);
  return ext ? `${base}.${ext}` : base;
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export const MAX_REPORT_BYTES = 25 * 1024 * 1024;

/** Reports are a single PDF of up to 25 MB (photos go inside the PDF). Returns an error message, or null. */
export function checkReportFile(file: { mimeType?: string | null; name?: string | null; size?: number | null }): string | null {
  const isPdf = file.mimeType === "application/pdf" || (!file.mimeType && /\.pdf$/i.test(file.name ?? ""));
  if (!isPdf) return "Upload the report as one PDF file.";
  if (file.size != null && file.size > MAX_REPORT_BYTES) return "The PDF is larger than 25 MB. Compress the photos and try again.";
  return null;
}

/** Matches Supabase Auth: minimum length 10, letters and digits required (set in the dashboard). */
export const MIN_PASSWORD = 10;
export const PASSWORD_RULE = "Use at least 10 characters, with letters and numbers.";

/** A phone or WhatsApp number as the database accepts it: digits, spaces, + ( ) . - only, 6 to 32 characters. */
export function phoneProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  return /^[0-9+ ().-]{6,32}$/.test(v) ? null : "Enter the number with digits only, e.g. +65 6123 4567.";
}

/** A new password and its confirmation: null when acceptable, otherwise what to fix. */
export function newPasswordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD) return PASSWORD_RULE;
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) return PASSWORD_RULE;
  if (password !== confirm) return "The two passwords do not match.";
  return null;
}

/** The code from the password reset email: 6 to 10 digits (Supabase's code length setting). */
export function resetCodeProblem(code: string): string | null {
  return /^\d{6,10}$/.test(code.trim()) ? null : "Enter the code from the email, digits only.";
}

/**
 * Contact details a provider may have typed into free text, so admin can remove them before clients see it.
 * A warning only: phone numbers are runs of 9 or more digits with spaces, dots, dashes, brackets or a leading +.
 */
export function contactsInText(text: string): string[] {
  const found: string[] = [];
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) found.push("an email address");
  const runs = text.match(/\+?\(?\d[\d\s().-]{7,}\d/g) ?? [];
  if (runs.some(r => r.replace(/\D/g, "").length >= 9)) found.push("a phone number");
  if (/wa\.me\/|whatsapp|linkedin\.com|www\.|https?:\/\//i.test(text)) found.push("a link or WhatsApp");
  return found;
}
