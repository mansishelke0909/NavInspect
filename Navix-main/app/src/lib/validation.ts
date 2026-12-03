// Checks for the "Post a request" form (Spec B). The database repeats the same checks,
// so these exist to give the client clear messages before anything is sent.

export interface RequestDraft {
  vesselName: string;
  imo: string;
  serviceTypeId: string;
  portCode: string;
  eta: string; // "YYYY-MM-DD HH:MM", port local time
  etd: string;
  remarks: string;
  agent?: string; // optional: the vessel's agent at the port of call
}

export type DraftErrors = Partial<Record<keyof RequestDraft, string>>;

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/;

/** Parses "YYYY-MM-DD HH:MM" into comparable parts, or null if it is not a real date. */
export function parseLocal(value: string): { iso: string; key: number } | null {
  const m = DATE_TIME.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59) {
    return null;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return { iso: `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00`, key: probe.getTime() };
}

/** Earliest local wall-clock time anywhere right now (UTC-12), as a comparable key. */
export function earliestLocalNowKey(now: Date = new Date()): number {
  return now.getTime() - 12 * 3600 * 1000;
}

export function validateRequest(draft: RequestDraft, now: Date = new Date()): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.vesselName.trim()) errors.vesselName = "Enter the vessel name.";
  if (!/^\d{7}$/.test(draft.imo.trim())) errors.imo = "IMO number must be exactly 7 digits.";
  if (!draft.serviceTypeId) errors.serviceTypeId = "Choose the inspection or service.";
  if (!draft.portCode) errors.portCode = "Choose the port of call.";

  const eta = parseLocal(draft.eta);
  const etd = parseLocal(draft.etd);
  if (!draft.eta.trim()) errors.eta = "Choose the ETA.";
  else if (!eta) errors.eta = "Choose the ETA date and time again.";
  else if (eta.key <= earliestLocalNowKey(now)) errors.eta = "ETA must be in the future.";

  if (!draft.etd.trim()) errors.etd = "Choose the ETD.";
  else if (!etd) errors.etd = "Choose the ETD date and time again.";
  else if (eta && etd.key <= eta.key) errors.etd = "ETD must be after the ETA.";

  if ((draft.agent ?? "").trim().length > 500) errors.agent = "Keep the agent details under 500 characters.";

  return errors;
}

/** Characters allowed in a port search, so the text is safe inside a PostgREST filter. */
export function cleanPortQuery(q: string): string {
  return q.replace(/[^\p{L}\p{N} .'-]/gu, "").trim().slice(0, 40);
}
