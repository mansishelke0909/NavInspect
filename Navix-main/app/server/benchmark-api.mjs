
import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream, watch as fsWatch } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = 4001;
const ROOT = path.resolve(__dirname, "../../benchmark-reports");

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Supabase environment variables are missing.");
}

const CATEGORIES = ["PSC", "SIRE", "RightShip"];

// Chart data: built from the report files by scripts/build_benchmarks.py into benchmark-reports/.data.
const DATA_DIR = path.join(ROOT, ".data");
const BUILDER = path.resolve(__dirname, "../scripts/build_benchmarks.py");
const DATA_FILE = { PSC: "psc.json", SIRE: "sire.json", RightShip: "rightship.json" };
let building = null; // one rebuild at a time

/** Newest change to any report file (added, edited or removed files all change a folder or file time). */
async function newestReportChange() {
  // The reader script counts as well: when it is updated, the data is read again.
  let newest = (await fs.stat(BUILDER)).mtimeMs;
  for (const category of CATEGORIES) {
    const folder = path.join(ROOT, category);
    try {
      newest = Math.max(newest, (await fs.stat(folder)).mtimeMs);
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        if (entry.isFile() && !entry.name.startsWith("~$")) {
          newest = Math.max(newest, (await fs.stat(path.join(folder, entry.name))).mtimeMs);
        }
      }
    } catch {
      // a missing category folder simply has no reports
    }
  }
  return newest;
}

function runBuilder() {
  const candidates = [process.env.PYTHON, "python", "py", "python3"].filter(Boolean);
  return new Promise((resolve, reject) => {
    const attempt = i => {
      if (i >= candidates.length) {
        return reject(new Error("Python was not found. Install Python, then run: pip install openpyxl pdfplumber python-docx"));
      }
      let output = "";
      const child = spawn(candidates[i], [BUILDER, ROOT, DATA_DIR], { windowsHide: true });
      child.stdout.on("data", d => { output += d; });
      child.stderr.on("data", d => { output += d; });
      child.on("error", () => attempt(i + 1)); // this Python command does not exist here
      child.on("close", code => {
        if (code === 0) {
          console.log("Benchmark data rebuilt:\n" + output.trim());
          return resolve();
        }
        reject(new Error(/No module named|Missing package|needs:/.test(output)
          ? "Reading the reports needs: pip install openpyxl pdfplumber python-docx"
          : "Could not read the report files: " + output.trim().split("\n").slice(-1)[0]));
      });
    };
    attempt(0);
  });
}

/** True when a report file (or the reader) is newer than the last build. */
async function isStale() {
  try {
    const builtAt = (await fs.stat(path.join(DATA_DIR, "built.json"))).mtimeMs;
    return builtAt < await newestReportChange();
  } catch {
    return true; // never built
  }
}

let lastError = null;

/** Starts one rebuild (if none is running) and returns it. Only changed files are read again. */
function rebuild() {
  if (!building) {
    building = runBuilder()
      .then(() => { lastError = null; })
      .catch(error => { lastError = error.message; console.error("Benchmark data:", error.message); })
      .finally(() => { building = null; });
  }
  return building;
}

async function rebuildIfStale() {
  if (await isStale()) await rebuild();
}

// Get the data ready as soon as the server starts, and again whenever a report file changes,
// so the pages rarely wait. Changes that come in quick succession are handled together.
let watchTimer = null;
try {
  fsWatch(ROOT, { recursive: true }, (_event, name) => {
    if (name && String(name).startsWith(".data")) return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => { rebuildIfStale().catch(() => {}); }, 2000);
  });
} catch {
  // watching is a convenience; the data is still checked on every page load
}
rebuildIfStale().catch(() => {});

const MIME_TYPES = {
  ".pdf": "application/pdf",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
};

const ALLOWED_ORIGINS = new Set([
  "http://localhost:8081",
  "http://localhost:8082",
  "http://127.0.0.1:8081",
  "http://127.0.0.1:8082",
]);

function json(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

/** 200 for admins; for clients 200 only when clientsAllowed (chart data), else 403. */
async function verifyAccess(req, clientsAllowed) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    return 401;
  }

  const token = authorization.slice(7);

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data: userData, error: userError } =
    await supabase.auth.getUser(token);

  if (userError || !userData.user) {
    return 401;
  }

  const { data, error } = await supabase.rpc("is_admin");

  if (!error && data === true) {
    return 200;
  }

  if (clientsAllowed) {
    const { data: profile } = await supabase
      .from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
    if (profile?.role === "client") return 200;
  }

  return 403;
}

async function getReports(category) {
  const folder = path.join(ROOT, category);

  const rootReal = await fs.realpath(ROOT);
  const folderReal = await fs.realpath(folder);

  if (folderReal !== path.join(rootReal, category)) {
    throw new Error("Invalid report directory");
  }

  const entries = await fs.readdir(folderReal, {
    withFileTypes: true,
  });

  const reports = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith("~$")) continue;

    const extension = path.extname(entry.name).toLowerCase();

    if (!Object.hasOwn(MIME_TYPES, extension)) continue;

    const filePath = path.join(folderReal, entry.name);
    const stat = await fs.lstat(filePath);

    if (!stat.isFile() || stat.isSymbolicLink()) continue;

    reports.push({
      name: entry.name,
      category,
      type: extension.slice(1).toUpperCase(),
      size: stat.size,
      updated_at: stat.mtime.toISOString(),
    });
  }

  return reports.sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return json(res, 403, { error: "Origin not allowed" });
  }

  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Expose-Headers", "X-Benchmark-Updating");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== "GET") {
    return json(res, 405, { error: "Method not allowed" });
  }

  try {
    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/health") {
      return json(res, 200, {
        status: "running",
        service: "NavInspect Benchmark API",
      });
    }

    // Chart data (vessel names already replaced) is for admins and clients; report files only for admins.
    const permission = await verifyAccess(req, url.pathname === "/api/benchmark/data");

    if (permission !== 200) {
      return json(res, permission, {
        error: permission === 401
          ? "Authentication required"
          : "Benchmark access is for Navium admins and clients",
      });
    }

    const category = url.searchParams.get("category");

    if (!CATEGORIES.includes(category)) {
      return json(res, 400, {
        error: "Invalid benchmark category",
      });
    }

    if (url.pathname === "/api/benchmark/data") {
      const file = path.join(DATA_DIR, DATA_FILE[category]);
      const have = await fs.access(file).then(() => true, () => false);
      if (await isStale()) {
        const update = rebuild();
        // With data from an earlier build, answer at once and let the page fetch again when the update is done.
        if (!have) await update;
      }
      if (!have && lastError) return json(res, 500, { error: lastError });
      const data = await fs.readFile(file, "utf8");
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Benchmark-Updating": building ? "1" : "0",
      });
      return res.end(data);
    }

    if (url.pathname === "/api/benchmark/reports") {
      const reports = await getReports(category);

      return json(res, 200, {
        category,
        total: reports.length,
        reports,
      });
    }

    if (url.pathname === "/api/benchmark/file") {
      const name = url.searchParams.get("name");

      if (!name || /[/\\:\x00-\x1f]/.test(name) ||
          name === "." || name === "..") {
        return json(res, 400, {
          error: "Invalid filename",
        });
      }

      const reports = await getReports(category);
      const report = reports.find(item => item.name === name);

      if (!report) {
        return json(res, 404, {
          error: "Report not found",
        });
      }

      const filePath = path.join(ROOT, category, name);
      const extension = path.extname(name).toLowerCase();

      const rootReal = await fs.realpath(ROOT);
      const fileReal = await fs.realpath(filePath);

      if (fileReal !== path.join(rootReal, category, name)) {
        return json(res, 403, {
          error: "Invalid file location",
        });
      }

      const stat = await fs.lstat(filePath);

      if (!stat.isFile() || stat.isSymbolicLink()) {
        return json(res, 403, {
          error: "Invalid file",
        });
      }

      const download = url.searchParams.get("download") === "true";
      const disposition =
        download || extension !== ".pdf"
          ? "attachment"
          : "inline";

      const stream = createReadStream(fileReal);

      stream.on("error", () => {
        res.destroy();
      });

      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extension],
        "Content-Length": stat.size,
        "Content-Disposition":
          `${disposition}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))}`,
      });

      stream.pipe(res);
      return;
    }

    return json(res, 404, {
      error: "Route not found",
    });

  } catch (error) {
    console.error("Benchmark API:", error.code || error.name);

    if (!res.headersSent) {
      return json(res, 500, {
        error: "Unable to process report request",
      });
    }

    res.destroy();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("----------------------------------------");
  console.log("NavInspect Benchmark API is running");
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Report folder: ${ROOT}`);
  console.log("----------------------------------------");
});
