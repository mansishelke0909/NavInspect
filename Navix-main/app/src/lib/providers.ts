import { Linking, Platform } from "react-native";
import type { DocumentPickerAsset } from "expo-document-picker";
import { supabase } from "./supabase";
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES, safeFileName } from "./checks";
import { fetchAll } from "./ports";
import type { ProviderDocument, ProviderRow, ServiceTypeFull } from "./types";

export const BUCKET = "provider-documents";

export interface ProviderBundle {
  provider: ProviderRow | null;
  services: ServiceTypeFull[];          // every service the viewer can see
  offered: string[];                    // ids of services this provider offers
  ports: { code: string; name: string; country: string; is_major: boolean }[];
  documents: ProviderDocument[];
  error: string | null;
}

type PortJoin = { port_code: string; ports: { name: string; country: string; is_major: boolean } | null };

export async function loadProvider(id: string): Promise<ProviderBundle> {
  const [p, s, o, pp, d] = await Promise.all([
    supabase.from("providers").select("*").eq("id", id).maybeSingle(),
    supabase.from("service_types").select("id, name, required_documents, reply_hours, approval_hours, review_hours, active").order("name"),
    supabase.from("provider_services").select("service_type_id").eq("provider_id", id),
    fetchAll<PortJoin>((from, to) => supabase.from("provider_ports").select("port_code, ports(name, country, is_major)").eq("provider_id", id).order("port_code").range(from, to)),
    supabase.from("provider_documents").select("*").eq("provider_id", id).order("uploaded_at", { ascending: false }),
  ]);
  return {
    provider: (p.data as ProviderRow | null) ?? null,
    services: (s.data as ServiceTypeFull[]) ?? [],
    offered: ((o.data as { service_type_id: string }[]) ?? []).map(x => x.service_type_id),
    ports: pp.data.map(x => ({ code: x.port_code, name: x.ports?.name ?? x.port_code, country: x.ports?.country ?? "", is_major: x.ports?.is_major ?? false })),
    documents: (d.data as ProviderDocument[]) ?? [],
    error: p.error?.message ?? s.error?.message ?? o.error?.message ?? pp.error ?? d.error?.message ?? null,
  };
}

/** Checks a picked file before upload. Returns an error message, or null when it is fine. */
export function checkFile(asset: DocumentPickerAsset): string | null {
  const type = asset.mimeType ?? "";
  if (!ALLOWED_TYPES.includes(type)) return "Upload a PDF, JPEG or PNG file.";
  if (asset.size != null && asset.size > MAX_UPLOAD_BYTES) return "The file is larger than 10 MB. Upload a smaller scan.";
  return null;
}

/** Uploads a file into the provider's own folder and records it. Removes the file again if recording fails. */
export async function uploadDocument(providerId: string, asset: DocumentPickerAsset, docType: string, expiresOn: string | null): Promise<string | null> {
  const path = `${providerId}/${Date.now()}-${safeFileName(asset.name)}`;
  const body = Platform.OS === "web" && asset.file ? asset.file : await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from(BUCKET).upload(path, body, { contentType: asset.mimeType, upsert: false });
  if (up.error) return up.error.message;
  const ins = await supabase.from("provider_documents").insert({ provider_id: providerId, doc_type: docType.trim(), file_path: path, expires_on: expiresOn });
  if (ins.error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return ins.error.message;
  }
  return null;
}

export async function deleteDocument(doc: ProviderDocument): Promise<string | null> {
  const del = await supabase.from("provider_documents").delete().eq("id", doc.id);
  if (del.error) return del.error.message;
  await supabase.storage.from(BUCKET).remove([doc.file_path]);
  return null;
}

/** Opens a document through a link that works for 5 minutes. With `download`, the browser saves the file instead. */
export async function openDocument(doc: ProviderDocument, download = false): Promise<string | null> {
  return openFile(doc.file_path, download);
}

/** Opens any file in the provider-documents bucket the signed-in user may read (a client: only files Navium shared). */
export async function openFile(path: string, download = false): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300, download ? { download: true } : undefined);
  if (error || !data) return "Could not open the document. Ask Navium if this keeps happening.";
  await Linking.openURL(data.signedUrl);
  return null;
}

/** Folder for the copies admin uploads; providers and clients cannot write there. */
export const naviumCopyFolder = (providerId: string) => `navium/${providerId}/`;
export const isNaviumCopy = (doc: ProviderDocument) => !!doc.client_path && doc.client_path !== doc.file_path;

async function share(doc: ProviderDocument, clientPath: string | null): Promise<string | null> {
  const { error } = await supabase.rpc("admin_share_document", { p_document_id: doc.id, p_client_path: clientPath });
  if (error) return /function|schema cache/i.test(error.message) ? "Document sharing needs database migration 18 on Supabase." : error.message;
  // The Navium copy this replaced is no longer needed.
  if (isNaviumCopy(doc) && doc.client_path !== clientPath) await supabase.storage.from(BUCKET).remove([doc.client_path!]).catch(() => {});
  return null;
}

/** Admin: lets clients open the provider's own file. */
export const shareOriginal = (doc: ProviderDocument) => share(doc, doc.file_path);
/** Admin: clients no longer see the file (the name stays listed). */
export const stopSharing = (doc: ProviderDocument) => share(doc, null);

/** Admin: uploads a Navium copy (for example a CV with contact details removed) and shares it instead of the original. */
export async function shareNaviumCopy(doc: ProviderDocument, asset: DocumentPickerAsset): Promise<string | null> {
  const path = `${naviumCopyFolder(doc.provider_id)}${Date.now()}-${safeFileName(asset.name)}`;
  const body = Platform.OS === "web" && asset.file ? asset.file : await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from(BUCKET).upload(path, body, { contentType: asset.mimeType, upsert: false });
  if (up.error) return up.error.message;
  const e = await share(doc, path);
  if (e) await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
  return e;
}

/** Admin: saves the experience text clients see (blank: clients see none). */
export async function setClientExperience(providerId: string, text: string): Promise<string | null> {
  const { error } = await supabase.rpc("admin_set_client_experience", { p_provider_id: providerId, p_text: text.trim() || null });
  if (!error) return null;
  return /function|schema cache/i.test(error.message) ? "This needs database migration 19 on Supabase." : error.message;
}

/** Admin: removes Navium copies no document uses any more (provider replaced the document, or was deleted). */
export async function tidyNaviumCopies(): Promise<void> {
  const { data, error } = await supabase.rpc("admin_unused_document_copies");
  if (error || !Array.isArray(data) || !data.length) return;   // before migration 18 the function does not exist
  await supabase.storage.from(BUCKET).remove(data as string[]).catch(() => {});
}

/** Admin: deletes a provider and their sign-in, then removes their document files. Returns an error message or null. */
export async function adminDeleteProvider(id: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("admin_delete_provider", { p_provider_id: id });
  if (error) return error.message;
  const paths = (data as string[] | null) ?? [];
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths).catch(() => {});
  return null;
}
