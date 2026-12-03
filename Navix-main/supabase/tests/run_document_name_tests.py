"""Migration 11 tests: one name per document type (list numbering, case and spacing ignored).
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_document_name_tests.py "<psql connection args>"
"""
import subprocess, sys, uuid

PSQL = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres -d navix"
MIGRATION = "supabase/migrations/20261029000011_document_names.sql"
results = []

def run(sql, uid=None, role="authenticated"):
    prefix, claims = "", None
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql], capture_output=True, text=True)
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def admin_sql(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect(name, sql, want, uid=None, role=None):
    ok, val, err = run(sql, uid, role)
    check(name, ok and val == str(want), err or f"got {val!r}, want {want!r}")

# --- Names --------------------------------------------------------------------------------------
expect("Numbering and spaces are taken off", "select public.doc_name('  2.  Auditor   Certificate ')", "Auditor Certificate")
expect("Other numbering styles", "select public.doc_name('3) Passport') || '|' || public.doc_name('(1) CV')", "Passport|CV")
expect("Numbers that are part of the name stay", "select public.doc_name('SIRE 2.0 accreditation') || '|' || public.doc_name('3.2 RightShip')", "SIRE 2.0 accreditation|3.2 RightShip")
expect("Key ignores capital letters", "select public.doc_key('1. CV') = public.doc_key('cv')", "t")

# --- Saved data is tidied -----------------------------------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
admin_sql("update public.profiles set phone = '+65 0000 0000' where id = '%s'" % U["client"])
SIRE = admin_sql("update public.service_types set required_documents = array['1. CV', '2. Auditor Certificate', 'cv', '  '], reply_hours = 12, approval_hours = 24 where name = 'SIRE 2.0 inspection' returning id")
DRAFT = admin_sql("update public.service_types set required_documents = array['Auditor  Certificate', 'CV'] where name = 'Draft survey' returning id")
for key, docs in [("pA", ["CV", "Auditor Certificate"]), ("pB", ["1. CV"])]:
    pid = U[key]
    admin_sql(f"insert into public.provider_services values ('{pid}', '{SIRE}')")
    admin_sql(f"insert into public.provider_ports values ('{pid}', 'SGSIN')")
    for d in docs:
        admin_sql(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{pid}', '{d}', '{pid}/{uuid.uuid4()}.pdf')")
    admin_sql(f"update public.providers set vetting_status = 'approved', kind = 'surveyor', experience = 'Master Mariner' where id = '{pid}'")

# Matching before the tidy-up already treats "1. CV" and "CV" as the same document.
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
ok, REQ, err = run(f"select id from public.post_request('MT Coral Bay', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd}, null)", U["client"])
if not ok: raise SystemExit("setup failed: " + err)
ADM = U["admin"]
expect("A provider with CV and Auditor Certificate lacks nothing", f"select coalesce(array_to_string(missing_documents, ','), '') from public.match_providers('{REQ}') where provider_id = '{U['pA']}'", "", ADM, "authenticated")
expect("Missing documents are named once, without numbering", f"select array_to_string(missing_documents, ',') from public.match_providers('{REQ}') where provider_id = '{U['pB']}'", "Auditor Certificate", ADM, "authenticated")

p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", MIGRATION], capture_output=True, text=True)
check("Migration runs on existing data", p.returncode == 0, p.stderr)
expect("Service list loses numbering, repeats and blanks", f"select array_to_string(required_documents, '|') from public.service_types where id = '{SIRE}'", "CV|Auditor Certificate")
expect("Spacing is tidied on the other service", f"select array_to_string(required_documents, '|') from public.service_types where id = '{DRAFT}'", "Auditor Certificate|CV")
expect("Uploaded document type loses its numbering", f"select doc_type from public.provider_documents where provider_id = '{U['pB']}'", "CV")
expect("Matching unchanged after the tidy-up", f"select array_to_string(missing_documents, ',') from public.match_providers('{REQ}') where provider_id = '{U['pB']}'", "Auditor Certificate", ADM, "authenticated")
expect("Name helpers are not callable from the app", "select has_function_privilege('authenticated', 'public.doc_key(text)', 'execute')", "f")

print(f"\n{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
