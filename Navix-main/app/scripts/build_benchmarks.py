"""Read the report files in benchmark-reports/ and write the Navium Benchmark chart data next to them.

    benchmark-reports/
      PSC/        Vessel Deficiency Lists (form 10.01.05-02, .xlsx)
      RightShip/  pre-RightShip reports (.pdf, .docx) and Vessel Deficiency Lists (.xlsx)
      SIRE/       the reviewed SIRE 2.0 observation library (.xlsx, sheet "Master Register")
      vessel-ids.json   real vessel name -> "Vessel 001"; kept so a vessel keeps its number

Writes benchmark-reports/.data/psc.json, rightship.json, sire.json and built.json. Nothing is
written into the app's code: the benchmark server (app/server/benchmark-api.mjs) runs this script
by itself when a report file is added, changed or removed, and sends the data to the pages.
Vessel names never leave this folder: the pages only see "Vessel 001".

Run by hand (optional):    python scripts/build_benchmarks.py
Needs:                     pip install openpyxl pdfplumber python-docx
"""
import collections, datetime as dt, glob, json, os, re, sys, warnings

warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.abspath(os.path.join(HERE, "..", "..", "benchmark-reports"))
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(ROOT, ".data")

try:
    import openpyxl
except ImportError:
    sys.exit("Missing package. Run:  pip install openpyxl pdfplumber python-docx")


# --------------------------------------------------------------------------- shared helpers
def clean(t):
    t = re.sub(r"_{3,}", " ", str(t or ""))
    t = re.sub(r"\s+", " ", t).strip()
    return "" if t == "None" else t


def files(folder, *exts):
    out = []
    for f in sorted(glob.glob(os.path.join(ROOT, folder, "*"))):
        name = os.path.basename(f)
        if name.startswith("~$") or not name.lower().endswith(exts):
            continue
        out.append(f)
    return out


ACRONYMS = {"NBA"}  # name parts that stay in capitals


def vessel_name(v):
    """One spelling per vessel, so the same ship gets the same number in every report."""
    v = re.sub(r"^\s*(MV|M/V|M\.V\.)\s+", "", str(v or "").strip(), flags=re.I)
    v = re.sub(r"\s+-\s*$", "", v)
    v = " ".join(w.upper() if w.upper() in ACRONYMS else w.capitalize() if (w.isupper() or w.islower()) else w for w in v.split())
    for a, b in {"Mcclintock": "McClintock", "Galdhoppigen": "Galdhopiggen", "Ben Navis": "Ben Nevis"}.items():
        v = v.replace(a, b)
    return re.sub(r"\+C\d+:C\d+$", "", v).strip()


class VesselIds:
    """Real name -> 'Vessel 001', stored in benchmark-reports/vessel-ids.json (never in the app)."""
    def __init__(self):
        self.path = os.path.join(ROOT, "vessel-ids.json")
        self.ids = json.load(open(self.path, encoding="utf-8")) if os.path.exists(self.path) else {}

    def __call__(self, name):
        # The same ship spelt with different capitals keeps one number.
        name = next((k for k in self.ids if k.lower() == name.lower()), name)
        if name not in self.ids:
            self.ids[name] = f"Vessel {len(self.ids) + 1:03d}"
        return self.ids[name]

    def scrub(self, text):
        """Drop page footers like "FRONTIER HARVEST 7" and write "the vessel" for any vessel name in the text."""
        for name in sorted(self.ids, key=len, reverse=True):
            text = re.sub(r"\b" + re.escape(name) + r"\s+(?:Pre-RightShip Report\s+)?(?:Page\s+)?\d+(?:\s+of\s+\d+)?\b", " ", text, flags=re.I)
            text = re.sub(r"\b(?:MV\s+|M/V\s+)?" + re.escape(name) + r"\b", "the vessel", text, flags=re.I)
        return clean(text)

    def save(self):
        json.dump(dict(sorted(self.ids.items(), key=lambda kv: kv[1])), open(self.path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)


def to_date(s):
    s = str(s or "").strip()
    if re.match(r"\d{4}-\d{2}-\d{2}", s):
        return s[:10]
    for fmt in ("%d-%b-%Y", "%d %b %Y", "%d-%B-%Y", "%d %B %Y"):
        try:
            return dt.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            pass
    return s


# ---- What each report file contained, kept between runs so only new or changed files are read again.
CACHE_FILE = os.path.join(OUT, "file-cache.json")
SCRIPT_STAMP = str(int(os.path.getmtime(os.path.abspath(__file__))))  # a new reader reads everything again
_cache, _used = {}, set()


def load_cache():
    global _cache
    try:
        c = json.load(open(CACHE_FILE, encoding="utf-8"))
        _cache = c["files"] if c.get("reader") == SCRIPT_STAMP else {}
    except (OSError, ValueError, KeyError):
        _cache = {}


def save_cache():
    write_json("file-cache.json", {"reader": SCRIPT_STAMP, "files": {k: v for k, v in _cache.items() if k in _used}})


def cached(read):
    """Remember read(path) by file name, size and time; a file that has not changed is not opened again."""
    def wrapper(path):
        st = os.stat(path)
        key = f"{read.__name__}|{os.path.relpath(path, ROOT)}|{st.st_size}|{int(st.st_mtime)}"
        if key not in _cache:
            _cache[key] = json.loads(json.dumps(read(path), default=str))
        _used.add(key)
        return _cache[key]
    return wrapper


def write_json(name, data):
    os.makedirs(OUT, exist_ok=True)
    tmp = os.path.join(OUT, name + ".tmp")
    json.dump(data, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
    os.replace(tmp, os.path.join(OUT, name))  # the server never reads a half-written file


# --------------------------------------------------------------------------- Vessel Deficiency Lists (PSC and RightShip .xlsx)
@cached
def deficiency_list(path):
    """Rows of the 'Master Deficiency List' sheet with the vessel, inspection type and date from its header."""
    wb = openpyxl.load_workbook(path, data_only=True)
    sheets = [w for w in wb.worksheets if w.title.strip().lower() != "guidelines"]
    out = []
    for ws in sheets:
        rows = list(ws.iter_rows(values_only=True))
        meta, hdr, cols = {}, None, {}
        for i, r in enumerate(rows[:40]):
            for j, c in enumerate(r):
                if isinstance(c, str):
                    k = c.strip().rstrip(":").strip().lower()
                    if k in ("vessel", "type of inspection / audit", "date insp comm'd") and k not in meta:
                        meta[k] = next((x for x in r[j + 1:] if x not in (None, "")), None)
            if any(isinstance(c, str) and "description of deficiency" in c.lower() for c in r):
                hdr = i
                cols = {(c or "").split("\n")[0].strip().lower(): j for j, c in enumerate(r) if isinstance(c, str)}
                break
        if hdr is None:
            continue

        def col(name):
            return next((v for k, v in cols.items() if k.startswith(name)), None)

        cd, cr, cc, cs, crm, cn = col("description of deficiency"), col("risk"), col("deficiency category"), col("status"), col("remarks"), col("date deficiency")
        for r in rows[hdr + 1:]:
            g = lambda c: r[c] if c is not None and c < len(r) else None
            d = g(cd)
            if not d or not str(d).strip():
                continue
            out.append(dict(vessel=meta.get("vessel"), itype=meta.get("type of inspection / audit"),
                            date=str(meta.get("date insp comm'd") or g(cn) or "")[:10],
                            desc=str(d).strip(), risk=g(cr), cat=g(cc), status=g(cs), remarks=g(crm)))
    return out


# --------------------------------------------------------------------------- PSC
PSC_CAT = {1: "Certificates & Documentation", 2: "Structural Condition", 3: "Water/Weathertight Condition", 4: "Emergency Systems",
           5: "Radio Communication", 6: "Cargo Operations", 7: "Fire Safety", 8: "Alarms", 9: "Working & Living Conditions",
           10: "Safety of Navigation", 11: "Life Saving Appliances", 12: "Dangerous Goods", 13: "Propulsion & Auxiliary Machinery",
           14: "Pollution Prevention", 15: "ISM", 16: "ISPS", 18: "MLC", 99: "Other"}


def psc_category(c):
    t = str(c or "").lower()
    # Trust the written name over the number when they disagree (e.g. "12 - Life Saving Appliances").
    for n, name in PSC_CAT.items():
        key = name.lower().split(" ")[0].replace("&", "")
        if n != 99 and key and re.search(r"\b" + re.escape(key), t):
            return f"{n:02d} {name}"
    m = re.match(r"\s*(\d+)", t)
    if not m:
        return "Not specified"
    n = int(m.group(1))
    return f"{n:02d} {PSC_CAT.get(n, 'Other')}"


def psc_type(t):
    t = str(t).lower()
    if "rightship" in t: return "Pre-RightShip"
    if "pre-psc" in t and "audit" in t: return "Pre-PSC + Internal Audit"
    if "pre-psc" in t and ("condition" in t or "technical" in t): return "Pre-PSC + Condition"
    if "pre-psc" in t: return "Pre-PSC"
    if "audit" in t: return "Internal Audit"
    return "Condition / Technical"


def build_psc(ids):
    out, seen, used = [], set(), []
    for f in files("PSC", ".xlsx", ".xlsm"):
        n = 0
        for r in deficiency_list(f):
            name = vessel_name(r["vessel"])
            row = [ids(name), psc_category(r["cat"]), str(r["risk"]).strip(), clean(r["status"]) or "Not specified",
                   psc_type(r["itype"]), r["date"], ids.scrub(clean(r["desc"])), ids.scrub(clean(r["remarks"]))]
            key = (name, row[5], row[6].lower())
            if key in seen:
                continue
            seen.add(key); out.append(row); n += 1
        if n: used.append(f)
    write_json("psc.json", {"source": f"{len(used)} Vessel Deficiency Lists (form 10.01.05-02), PSC categories per the Paris MoU coding",
                            "fields": ["vessel", "category", "risk", "status", "type", "date", "deficiency", "action"], "rows": out})
    return len(out), len(used)


# --------------------------------------------------------------------------- RightShip
RISQ = {"2": "Certification and Personnel Management", "3": "Navigation", "4": "ISM System", "5": "Pollution Prevention and Control",
        "6": "Ship's Structure", "7": "Fuel Management", "8": "Cargo Operation", "9": "Hatch Cover and Lifting Appliances",
        "10": "Mooring Operations", "11": "Radio and Communication", "12": "Security", "13": "Machinery Space",
        "14": "General Appearance - Hull and Superstructure", "15": "Health and Welfare of Seafarers", "16": "Section 16",
        "17": "Ship to Ship Operation"}
PSC_TO_RISQ = {1: "2.", 2: "6.", 3: "14.", 4: "4.", 5: "11.", 6: "8.", 7: "4.", 8: "13.", 9: "4.", 10: "3.", 11: "4.", 12: "8.",
               13: "13.", 14: "5.", 15: "4.", 16: "12.", 18: "15."}


def risq_section(ref):
    m = re.match(r"(\d+)", ref or "")
    return f"{int(m.group(1)):02d} {RISQ[str(int(m.group(1)))]}" if m and str(int(m.group(1))) in RISQ else "Other"


def report_cover(text, filename):
    """Vessel, date and port from a report's cover or title line; the file name is the fallback."""
    vessel = date = place = None
    text = re.sub(r"\b(Sr\.|RISQ|No\.?|Number)(?=\s)", " ", text)  # observation-list column headings
    m = re.search(r"Date of Inspection[:\s|]+(\d{1,2}[- ][A-Za-z]{3,9}[- ]\d{4})", text)
    if m: date = to_date(m.group(1).replace(" ", "-"))
    m = re.search(r"Place of Inspection[:\s|]+([^\n|]+)", text)
    if m: place = clean(m.group(1))
    m = re.search(r"Vessel[’']s name as it appears[^|\n]*[|:]\s*([^|\n]+)", text) or re.search(r"Vessel Name:\s*([^\n]+)", text)
    if m: vessel = clean(m.group(1))
    if not vessel:
        m = re.search(r"Place of Inspection[^\n]*\n\s*\n?\s*([A-Z][A-Z0-9 .'-]{2,40})\s*\n", text)
        if m: vessel = clean(m.group(1))
    m = re.search(r"(?:Observation List:\s*)?([A-Z][\w .'-]+?)\s+(?:Pre-RightShip Inspection\s+)?at\s+([A-Za-z ,]+?)\s+on\s+(\d{1,2}-[A-Za-z]{3}-\d{4})", text)
    if m and not vessel:
        vessel, place, date = clean(m.group(1)), clean(m.group(2)), to_date(m.group(3))
    if not vessel:
        vessel = re.split(r"\s+-\s+|\s+(?:Pre|Obs|Final|at)\b", re.sub(r"^(Final Report|10\.01\.05-02)\s*", "", os.path.splitext(filename)[0]), maxsplit=1)[0]
    return vessel_name(vessel), date or "", place or ""


def full_pdf(path):
    """Full RightShip report: findings are section D (questions answered No), in three columns."""
    import pdfplumber
    rows, qtext = [], {}
    with pdfplumber.open(path) as pdf:
        cover = "\n".join((p.extract_text() or "") for p in pdf.pages[:2])
        on, cur, mode = False, None, "f"

        def flush():
            if cur:
                rows.append((cur["ref"], " ".join(cur["f"]), " ".join(cur["r"])))
                qtext.setdefault(cur["ref"], clean(" ".join(cur["q"])))

        for p in pdf.pages:
            lines = {}
            for w in p.extract_words():
                lines.setdefault(round(w["top"] / 3), []).append(w)
            for k in sorted(lines):
                ws = sorted(lines[k], key=lambda w: w["x0"])
                txt = " ".join(w["text"] for w in ws)
                if re.match(r"D\) ANSWERED NO", txt) and ws[0]["top"] > 100:
                    on = True; continue
                if re.match(r"E\) ANSWERED YES", txt):
                    on = False; flush(); cur = None; break
                if not on or ws[0]["top"] > 770 or ws[0]["top"] < 60 or re.search(r"Page \d+ of \d+", txt):
                    continue
                if txt.startswith("Section ") or txt.startswith("(FINDINGS)"):
                    continue
                if ws[0]["x0"] < 92 and re.match(r"^\d+\.\d+[A-Za-z]?$", ws[0]["text"]):
                    flush(); cur = {"ref": ws[0]["text"], "q": [], "f": [], "r": []}; mode = "f"; ws = ws[1:]
                if not cur or not ws:
                    continue
                if ws[0]["text"].startswith("Recommendation"):
                    mode = "r"
                if mode == "r":
                    cur["r"].append(" ".join(w["text"] for w in ws))
                else:
                    cur["q"].append(" ".join(w["text"] for w in ws if w["x0"] < 320))
                    cur["f"].append(" ".join(w["text"] for w in ws if w["x0"] >= 320))
        flush()
    return cover, rows, qtext


def observation_pdf(path):
    """Observation list: a ruled table of Sr. No, RISQ number and observation + recommendation."""
    import pdfplumber
    items = []
    with pdfplumber.open(path) as pdf:
        cover = pdf.pages[0].extract_text() or ""
        textx = None
        for p in pdf.pages:
            hs = sorted({round(e["top"]) for e in p.edges if e["orientation"] == "h" and e["x1"] - e["x0"] > 200})
            hs = [h for i, h in enumerate(hs) if i == 0 or h - hs[i - 1] > 3]
            words = p.extract_words()
            if textx is None:  # the text column starts where the "Recommendation:" lines start
                recs = [w["x0"] for w in words if w["text"].startswith("Recommendation")]
                textx = (min(recs) - 5) if recs else 93
            for a, b in zip(hs, hs[1:]):
                band = [w for w in words if a <= w["top"] < b]
                mk = [w for w in band if w["x0"] < textx]
                lines = {}
                for w in band:
                    if w["x0"] >= textx:
                        lines.setdefault(round(w["top"] / 3), []).append(w)
                text = " ".join(" ".join(w["text"] for w in sorted(lines[k], key=lambda w: w["x0"])) for k in sorted(lines))
                ref = next((w["text"] for w in sorted(mk, key=lambda w: w["x0"]) if re.match(r"^\d+\.\d+$", w["text"])), None)
                if ref or not items:
                    items.append({"ref": ref, "t": [text]})
                else:
                    items[-1]["t"].append(text)
    rows = []
    for it in items:
        t = " ".join(it["t"])
        if not it["ref"] and ("Observation List" in t or "Inspection at" in t[:200]):
            continue
        parts = re.split(r"Recommendation\s*:", t, maxsplit=1)
        rows.append((it["ref"] or "", re.sub(r"^Observation\s*:", "", parts[0]).strip(), parts[1] if len(parts) > 1 else ""))
    return cover, rows, {}


def word_report(path):
    """Full RightShip report saved as Word: section D tables of question no., question, finding."""
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    d = docx.Document(path)
    rows, qtext, on, cur = [], {}, False, None
    cover = []
    for t in d.tables[:3]:
        for r in t.rows:
            cover.append(" | ".join(dict.fromkeys(c.text.strip() for c in r.cells)))
    cover = "\n".join(p.text for p in d.paragraphs[:30]) + "\n" + "\n".join(cover)

    def flush():
        if cur:
            rows.append((cur["ref"], cur["f"], " ".join(cur["r"])))
            qtext.setdefault(cur["ref"], clean(cur["q"]))

    for el in d.element.body.iterchildren():
        if el.tag.endswith("}p"):
            t = Paragraph(el, d).text.strip()
            if t.startswith("D) ANSWERED NO"): on = True
            if t.startswith("E) ANSWERED YES"): break
        elif el.tag.endswith("}tbl") and on:
            for r in Table(el, d).rows:
                cells = []
                for c in r.cells:
                    tx = c.text.strip()
                    if not cells or tx != cells[-1]:
                        cells.append(tx)
                if cells and re.match(r"^\d+\.\d+$", cells[0]):
                    flush(); cur = {"ref": cells[0], "q": cells[1] if len(cells) > 1 else "", "f": " ".join(cells[2:]), "r": []}
                elif cur and any("Recommendation" in c for c in cells):
                    cur["r"].append(" ".join(c for c in cells if c))
    flush()
    return cover, rows, qtext


@cached
def rightship_report(path):
    """A full report (Word or PDF) or an observation list (PDF): cover text, findings, question wording."""
    if path.lower().endswith(".docx"):
        return word_report(path)
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        first = "\n".join((p.extract_text() or "") for p in pdf.pages[:2])
    return full_pdf(path) if "ANSWERED NO" in first else observation_pdf(path)


def build_rightship(ids):
    out, qtext, used, skipped = [], {}, [], []
    names = [os.path.basename(f).lower() for f in files("RightShip", ".pdf", ".docx", ".xlsx")]
    for f in files("RightShip", ".pdf", ".docx", ".xlsx", ".xlsm"):
        base = os.path.basename(f)
        low = base.lower()
        if "preliminary" in low:  # the final report of the same inspection replaces it
            skipped.append(base + " (preliminary report)"); continue
        n = 0
        if low.endswith((".xlsx", ".xlsm")):
            for r in deficiency_list(f):
                desc = str(r["desc"])
                # The question no. is written many ways: "(RISQ 4.30)", "(RISQ: 4.30)", "(RISQ ref : 2.3)"...
                x = re.search(r"RISQ\s*(?:ref(?:erence)?|Q\.?|question|no\.?)?\s*[:.\-#]?\s*(\d{1,2}\.\d{1,2})", desc, re.I)
                m = re.match(r"\s*(\d+)", str(r["cat"] or ""))
                ref = x.group(1) if x else (PSC_TO_RISQ.get(int(m.group(1)), "") if m else "")
                typ = str(r["itype"] or "").lower()
                typ = "Pre-RightShip + Internal Audit" if "internal audit" in typ else "Pre-RightShip + Pre-PSC" if "pre-psc" in typ else "Pre-RightShip"
                risk = str(r["risk"] or "").strip()
                out.append([ids(vessel_name(r["vessel"])), risq_section(ref), ref if re.match(r"^\d+\.\d+$", ref) else "",
                            risk if risk in ("Detainable", "High", "Medium", "Low") else "Not rated",
                            clean(r["status"]) or "Not specified", typ, r["date"], "", ids.scrub(clean(desc)), ids.scrub(clean(r["remarks"]))])
                n += 1
        else:
            try:
                cover, rows, q = rightship_report(f)
            except ImportError:
                sys.exit("Reading PDF and Word reports needs:  pip install pdfplumber python-docx")
            vessel, date, place = report_cover(cover, base)
            vid = ids(vessel)
            for ref, finding, rec in rows:
                # "Attachment(s)" is a column label in the reports, not part of the finding.
                strip = lambda t: clean(re.sub(r"\bAttachments?\b", "", clean(t)))
                finding, rec = strip(finding), strip(re.sub(r"Recommendation\s*:", "", rec or ""))
                if not finding and not rec:
                    continue
                out.append([vid, risq_section(ref), ref, "Not rated", "Not tracked", "Pre-RightShip", date, place, ids.scrub(finding), ids.scrub(rec)])
                n += 1
            for k, v in q.items():
                if v: qtext.setdefault(k, v)
        (used if n else skipped).append(base if n else base + " (no findings found)")
    qs = dict(sorted(qtext.items(), key=lambda kv: [int(x) for x in re.findall(r"\d+", kv[0])]))
    write_json("rightship.json", {"source": f"{len(used)} pre-RightShip reports and Vessel Deficiency Lists (RISQ 3.2)",
                                  "fields": ["vessel", "section", "question", "risk", "status", "type", "date", "place", "finding", "recommendation"],
                                  "rows": out, "questions": qs})
    return len(out), len(used), skipped


# --------------------------------------------------------------------------- SIRE
@cached
def sire_register(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    return list(wb["Master Register"].iter_rows(values_only=True)) if "Master Register" in wb.sheetnames else None


def build_sire():
    out, used = [], []
    for f in files("SIRE", ".xlsx", ".xlsm"):
        rows = sire_register(f)
        if not rows:
            continue
        head = [str(c or "").strip().lower() for c in rows[0]]
        ix = {k: head.index(k) for k in head}
        want = ["vessel segment", "question type", "sire chapter", "cviq question", "response tool", "soc", "noc"]
        n = 0
        for r in rows[1:]:
            obs = clean(r[ix["observations"]])
            if not obs:
                continue
            vals = [clean(r[ix[k]]) if k in ix else "" for k in want]
            seg = vals[0]  # one spelling per segment: LNG, LPG in capitals, others like "Oil"
            vals[0] = seg.upper() if seg.upper() in ("LNG", "LPG") else seg.capitalize() if seg.isupper() else seg
            out.append([v or "Not specified" for v in vals] + [obs]); n += 1
        if n: used.append(os.path.basename(f))
    if not out:
        write_json("sire.json", {"source": "", "fields": [], "rows": []})
        return 0, used
    write_json("sire.json", {"source": ", ".join(used) + " (Master Register)",
                             "fields": ["segment", "question type", "chapter", "cviq", "tool", "soc", "noc", "observation"], "rows": out})
    return len(out), used


if __name__ == "__main__":
    if not os.path.isdir(ROOT):
        sys.exit(f"Report folder not found: {ROOT}")
    ids = VesselIds()
    load_cache()
    p, pf = build_psc(ids)
    r, rf, skipped = build_rightship(ids)
    s, sf = build_sire()
    ids.save()
    save_cache()
    # Written last: the server compares the report files with this time stamp.
    write_json("built.json", {"built_at": dt.datetime.now(dt.timezone.utc).isoformat(), "psc": p, "rightship": r, "sire": s, "skipped": skipped})
    print(f"PSC:        {p} deficiencies from {pf} files")
    print(f"RightShip:  {r} findings from {rf} files")
    print(f"SIRE:       {s} observations from {len(sf)} file(s)")
    for x in skipped:
        print("  skipped " + x)
    print(f"Wrote data to {OUT}; vessel numbers kept in {ids.path}")
