"""Migration 14 tests: report checklist per service, ticked by admin at release, shown to the client.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_report_checklist_tests.py "<psql connection args>"
"""
import subprocess, sys, uuid

PSQL = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres -d navix"
results = []

def run(sql, uid=None, role="authenticated"):
    prefix, claims = "", None
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql], capture_output=True, text=True)
    claims_line = claims if role else None
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims_line]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def admin_sql(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect_ok(name, sql, uid, want=None):
    ok, val, err = run(sql, uid)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

def expect_error(name, sql, uid, contains):
    ok, val, err = run(sql, uid)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

# --- Setup: one request taken through to client approval -------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = admin_sql("update public.service_types set required_documents = array['CV'], report_checklist = array['1. Photos of the cargo holds', 'Draft survey figures', '  photos of the CARGO holds ', ''], reply_hours = 12, approval_hours = 24, review_hours = 48 where name = 'SIRE 2.0 inspection' returning id")
for k in ["pA", "pB"]:
    admin_sql(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    admin_sql(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    admin_sql(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, C2, ADM, A, B = U["client"], U["client2"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def approved_request(vessel):
    rid = run(f"select id from public.post_request('{vessel}', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)[1]
    for sql, who in [(f"select public.admin_send_quote('{rid}', 'USD', 1500)", ADM), (f"select public.client_decide_quote('{rid}', true)", C),
                     (f"select public.admin_offer_job('{rid}', array['{A}','{B}']::uuid[])", ADM)]:
        ok, _, err = run(sql, who)
        if not ok: raise SystemExit("setup failed: " + err)
    for p in (A, B):
        oid = run(f"select id from public.offers where request_id = '{rid}' and provider_id = '{p}'", role=None)[1]
        run(f"select public.provider_reply_offer('{oid}', true, 'USD', 900)", p)
    run(f"select public.admin_nominate('{rid}', array['{A}']::uuid[])", ADM)
    ok, _, err = run(f"select public.client_decide_nominee('{rid}', true)", C)
    if not ok: raise SystemExit("setup failed: " + err)
    return rid


def under_review(vessel):
    rid = approved_request(vessel)
    path = f"{rid}/{A}/1-report.pdf"
    for sql in [f"select public.provider_mark_attending('{rid}')", f"insert into storage.objects (bucket_id, name) values ('reports', '{path}')",
                f"select public.provider_submit_report('{rid}', '{path}')"]:
        ok, _, err = run(sql, A)
        if not ok: raise SystemExit("setup failed: " + err)
    return rid, run(f"select id from public.reports where request_id = '{rid}'", role=None)[1]

expect_ok("Saved checklist is tidied: numbering, spacing, repeats and blanks dropped",
          f"select array_to_string(report_checklist, '|') from public.service_types where id = '{SIRE}'", C, "Photos of the cargo holds|Draft survey figures")
expect_ok("Clients can read the checklist with the service", f"select cardinality(report_checklist) from public.service_types where id = '{SIRE}'", C, 2)
ok, val, err = run(f"update public.service_types set report_checklist = array['x'] where id = '{SIRE}' returning id", C)
check("Clients cannot change the checklist", ok and val == "", err or val)

expect_ok("Admin saves the checklist from the app and it is tidied",
          f"update public.service_types set report_checklist = array['2. Draft survey figures', 'Photos of the cargo holds', 'draft survey figures'] where id = '{SIRE}' returning array_to_string(report_checklist, '|')",
          ADM, "Draft survey figures|Photos of the cargo holds")
R1, RP1 = under_review("MT Coral Bay")
expect_error("An item not on the checklist is refused",
             f"select public.admin_release_report('{RP1}', null, null, array['Hull thickness readings'])", ADM, "not on the report checklist")
expect_error("Provider cannot release with ticks", f"select public.admin_release_report('{RP1}', null, null, array['Draft survey figures'])", A, "Only Navium admin")
expect_ok("Admin releases with two ticks, matched loosely, stored in checklist order and spelling",
          f"select array_to_string(checked_items, '|') from public.admin_release_report('{RP1}', null, 'Reviewed', array['2) photos of the cargo holds', 'draft  survey figures', 'Draft survey figures'])",
          ADM, "Draft survey figures|Photos of the cargo holds")
expect_ok("Client sees the checked items with the report",
          f"select array_to_string(checked_items, '|') || ' / ' || release_note from public.client_reports('{R1}')", C, "Draft survey figures|Photos of the cargo holds / Reviewed")
expect_error("Another client cannot read them", f"select * from public.client_reports('{R1}')", C2, "not found")
expect_ok("Admin sees them on the report list", f"select cardinality(checked_items) from public.admin_request_reports('{R1}')", ADM, 2)

R2, RP2 = under_review("MT Coral Sea")
expect_ok("Release without ticks still works (old three-argument call)", f"select status || ' ' || cardinality(checked_items) from public.admin_release_report('{RP2}')", ADM, "released 0")
expect_ok("Client sees an empty list", f"select cardinality(checked_items) from public.client_reports('{R2}')", C, 0)

R3, RP3 = under_review("MT Coral Reef")
admin_sql(f"update public.service_types set report_checklist = '{{}}' where id = '{SIRE}'")
expect_error("With no checklist on the service, any tick is refused",
             f"select public.admin_release_report('{RP3}', null, null, array['Draft survey figures'])", ADM, "not on the report checklist")
expect_ok("Blank ticks are ignored", f"select cardinality(checked_items) from public.admin_release_report('{RP3}', null, null, array['', '  '])", ADM, 0)
expect_error("Users cannot call the tidy trigger function", "select public.tidy_report_checklist()", ADM, "")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
