// Loads the UN/LOCODE port list into the Navix ports table.
//
// Usage (from the app folder, after the migrations have run):
//   SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> node scripts/import-ports.mjs
//   node scripts/import-ports.mjs --dry-run      (reads and checks the file, sends nothing)
//
// Safe to run again after a new UN/LOCODE release: it updates names and codes but never
// overwrites what admin has set (major-port flags, time zones, or coordinates admin entered).
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const dryRun = process.argv.includes("--dry-run");
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!dryRun && (!url || !key)) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const parseArray = s => (s === "{}" || !s ? [] : s.slice(1, -1).match(/"((?:[^"\\]|\\.)*)"/g).map(x => JSON.parse(x)));

const [header, ...lines] = parseCsv(readFileSync(new URL("../../supabase/data/ports_unlocode.csv", import.meta.url), "utf8"));
const ix = Object.fromEntries(header.map((h, i) => [h, i]));
const ports = lines.filter(l => l.length === header.length).map(l => ({
  code: l[ix.code],
  country_code: l[ix.country_code],
  country: l[ix.country],
  name: l[ix.name],
  name_ascii: l[ix.name_ascii],
  alt_names: parseArray(l[ix.alt_names]),
  subdivision: l[ix.subdivision] || null,
  function: l[ix.function],
  status: l[ix.status] || null,
  lat: l[ix.lat] === "" ? null : Number(l[ix.lat]),
  lon: l[ix.lon] === "" ? null : Number(l[ix.lon]),
}));

if (dryRun) {
  const withXY = ports.filter(p => p.lat !== null).length;
  const bad = ports.filter(p => !/^[A-Z]{2}[A-Z2-9]{3}$/.test(p.code) || (p.lat === null) !== (p.lon === null));
  console.log(`${ports.length} ports, ${new Set(ports.map(p => p.country_code)).size} countries, ${withXY} with coordinates, ${bad.length} invalid rows.`);
  console.log("Sample:", JSON.stringify(ports.find(p => p.code === "BEBRU")));
  process.exit(bad.length ? 1 : 0);
}
const db = createClient(url, key, { auth: { persistSession: false } });

// Keep admin's coordinates: only send UN/LOCODE coordinates for ports admin has not edited.
const { data: adminEdited, error: readErr } = await db.from("ports").select("code").eq("coords_source", "admin");
if (readErr) { console.error(readErr.message); process.exit(1); }
const keep = new Set((adminEdited || []).map(p => p.code));

let done = 0;
for (let i = 0; i < ports.length; i += 1000) {
  const batch = ports.slice(i, i + 1000).map(p => {
    if (!keep.has(p.code)) return p;
    const { lat, lon, ...rest } = p;
    return rest;
  });
  const { error } = await db.from("ports").upsert(batch, { onConflict: "code", ignoreDuplicates: false });
  if (error) { console.error(`Batch starting at row ${i + 1}: ${error.message}`); process.exit(1); }
  done += batch.length;
  process.stdout.write(`\r${done} / ${ports.length} ports`);
}
console.log("\nDone.");
