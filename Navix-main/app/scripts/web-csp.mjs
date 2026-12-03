// Runs after `expo export --platform web`: narrows the security policy in dist/index.html from any
// Supabase project (*.supabase.co) to this project's own address, taken from EXPO_PUBLIC_SUPABASE_URL.
// Without the variable the file is left as it is, which is still safe.
//   node scripts/web-csp.mjs [dist]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function narrowCsp(html, supabaseUrl) {
  let origin;
  try { origin = new URL(supabaseUrl).origin; } catch { return html; }
  if (!origin.startsWith("https://")) return html;
  const host = origin.slice("https://".length);
  return html
    .replaceAll("wss://*.supabase.co", `wss://${host}`)
    .replaceAll("https://*.supabase.co", origin);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const file = join(process.argv[2] ?? "dist", "index.html");
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!url) {
    console.log("web-csp: EXPO_PUBLIC_SUPABASE_URL not set; policy left allowing *.supabase.co.");
  } else {
    const before = readFileSync(file, "utf8");
    const after = narrowCsp(before, url);
    writeFileSync(file, after);
    console.log(after === before ? "web-csp: nothing to change." : `web-csp: policy narrowed to ${new URL(url).origin}.`);
  }
}
