"""Migration 12 tests: what a provider's fee includes and excludes, and who sees it.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_fee_terms_tests.py "<psql connection args>"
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

# --- Setup --------------------------------------------------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "admin", "pA", "pB", "pC"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = admin_sql("update public.service_types set required_documents = array['CV'], reply_hours = 12, approval_hours = 24 where name = 'SIRE 2.0 inspection' returning id")
for key in ["pA", "pB", "pC"]:
    pid = U[key]
    admin_sql(f"insert into public.provider_services values ('{pid}', '{SIRE}')")
    admin_sql(f"insert into public.provider_ports values ('{pid}', 'SGSIN')")
    admin_sql(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{pid}', 'CV', '{pid}/CV.pdf')")
    admin_sql(f"update public.providers set vetting_status = 'approved', kind = 'surveyor', experience = 'Master Mariner' where id = '{pid}'")
C, ADM, A, B, PC = U["client"], U["admin"], U["pA"], U["pB"], U["pC"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

REQ = expect_ok("Client posts a request", f"select id from public.post_request('MT Coral Bay', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("Admin asks three providers for their fee", f"select public.admin_offer_job('{REQ}', array['{A}','{B}','{PC}']::uuid[])", ADM, 3)
OA, OB, OC = (run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{p}'", role=None)[1] for p in (A, B, PC))

# --- Sending a fee with inclusions and exclusions -------------------------------------------------
expect_error("An item cannot be both included and excluded",
    f"select public.provider_reply_offer('{OA}', true, 'USD', 900, array['Airfare', 'Visa'], array['visa'])", A, "both included and excluded")
expect_error("Very long items are refused",
    f"select public.provider_reply_offer('{OA}', true, 'USD', 900, array[repeat('x', 81)])", A, "80 characters")
expect_error("Very long notes are refused",
    f"select public.provider_reply_offer('{OA}', true, 'USD', 900, null, null, repeat('x', 2001))", A, "2,000 characters")
expect_ok("Nothing is saved by a refused reply", f"select reply from public.offers where id = '{OA}'", ADM, "awaiting")
expect_ok("Provider A sends a fee with inclusions, exclusions and notes",
    f"select reply from public.provider_reply_offer('{OA}', true, 'USD', 900, array[' Airfare ', 'Taxi  / local transport', 'airfare', '', 'Visa'], array['Launch / boat fees', 'Port charges'], '  Launch fees at cost, receipts provided.  ')", A, "accepted")
expect_ok("Items are trimmed, blanks and repeats dropped, order kept",
    f"select array_to_string(fee_includes, '|') || ' / ' || array_to_string(fee_excludes, '|') from public.offers where id = '{OA}'", ADM,
    "Airfare|Taxi / local transport|Visa / Launch / boat fees|Port charges")
expect_ok("Notes are trimmed", f"select fee_notes from public.offers where id = '{OA}'", ADM, "Launch fees at cost, receipts provided.")
expect_ok("Old call with fee only still works", f"select reply from public.provider_reply_offer('{OB}', true, 'SGD', 1200)", B, "accepted")
expect_ok("Fee only leaves empty lists and no notes",
    f"select cardinality(fee_includes) || '/' || cardinality(fee_excludes) || '/' || coalesce(fee_notes, 'none') from public.offers where id = '{OB}'", ADM, "0/0/none")
expect_ok("Declining stores no inclusions",
    f"select cardinality(fee_includes) from public.provider_reply_offer('{OC}', false, null, null, array['Airfare'])", PC, 0)
expect_error("Provider cannot change inclusions directly", f"update public.offers set fee_includes = array['Hotel'] where id = '{OA}'", A, "permission denied")

# --- Who sees them --------------------------------------------------------------------------------
expect_ok("Provider sees what they sent", "select array_to_string(fee_includes, '|') || ' / ' || fee_notes from public.provider_jobs()", A,
    "Airfare|Taxi / local transport|Visa / Launch fees at cost, receipts provided.")
expect_ok("Another provider does not see them", f"select count(*) from public.offers where id = '{OA}'", B, 0)
expect_ok("Admin sees them when comparing fees",
    f"select array_to_string(fee_excludes, '|') from public.admin_request_offers('{REQ}') where provider_id = '{A}'", ADM, "Launch / boat fees|Port charges")
expect_ok("Client cannot read offers", f"select count(*) from public.offers where request_id = '{REQ}'", C, 0)
expect_error("Client cannot use the admin comparison", f"select * from public.admin_request_offers('{REQ}')", C, "")
# --- Admin's quote to the client -----------------------------------------------------------------
expect_error("Quote refuses an item on both sides",
    f"select public.admin_send_quote('{REQ}', 'USD', 1500, array['Airfare'], array['airfare'])", ADM, "both included and excluded")
expect_ok("Request is not quoted by a refused quote", f"select status from public.requests where id = '{REQ}'", ADM, "offered")
expect_ok("Admin quotes with inclusions, exclusions and notes",
    f"select array_to_string(includes, '|') || ' / ' || array_to_string(excludes, '|') || ' / ' || notes from public.admin_send_quote('{REQ}', 'USD', 1500, array['Airfare', ' Visa'], array['Port and gate pass charges'], ' Port charges at cost. ')", ADM,
    "Airfare|Visa / Port and gate pass charges / Port charges at cost.")
expect_ok("Client sees what the quote includes",
    f"select array_to_string(includes, '|') || ' / ' || array_to_string(excludes, '|') || ' / ' || notes from public.quotes where request_id = '{REQ}'", C,
    "Airfare|Visa / Port and gate pass charges / Port charges at cost.")
expect_ok("Client declines", f"select status from public.client_decide_quote('{REQ}', false)", C, "quote_declined")
expect_ok("Old quote call with amount only still works",
    f"select cardinality(includes) || '/' || cardinality(excludes) || '/' || coalesce(notes, 'none') from public.admin_send_quote('{REQ}', 'USD', 1400)", ADM, "0/0/none")
expect_error("Client cannot change the quote's items", f"update public.quotes set includes = array['Hotel'] where request_id = '{REQ}'", C, "permission denied")

expect_ok("Item helper is not callable from the app", "select has_function_privilege('authenticated', 'public.clean_fee_items(text[])', 'execute') or has_function_privilege('authenticated', 'public.check_fee_terms(text[], text[], text)', 'execute')", ADM, "f")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
