"""Phase 3 database tests: the full request lifecycle from quote to client approval, across roles.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_phase3_tests.py "<psql connection args>"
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
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB", "pC", "pD", "pE", "pF"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
admin_sql("update public.profiles set phone = '+65 0000 0000' where id = '%s'" % U["client"])
SIRE = admin_sql("update public.service_types set required_documents = array['CV','SIRE 2.0 accreditation'], reply_hours = 12, approval_hours = 24 where name = 'SIRE 2.0 inspection' returning id")
DRAFT = admin_sql("select id from public.service_types where name = 'Draft survey'")
admin_sql("update public.ports set is_major = true where code in ('MYTPP', 'JPYOK', 'SGSIN')")

def provider(key, status, service, port, docs):
    pid = U[key]
    admin_sql(f"insert into public.provider_services values ('{pid}', '{service}')")
    admin_sql(f"insert into public.provider_ports values ('{pid}', '{port}')")
    for d, exp in docs:
        e = "null" if exp is None else f"'{exp}'"
        admin_sql(f"insert into public.provider_documents (provider_id, doc_type, file_path, expires_on) values ('{pid}', '{d}', '{pid}/{d}.pdf', {e})")
    admin_sql(f"update public.providers set vetting_status = '{status}', kind = 'surveyor', experience = 'Master Mariner' where id = '{pid}'")

valid = [("CV", None), ("SIRE 2.0 accreditation", "2030-01-01")]
provider("pA", "approved", SIRE, "SGSIN", valid)                 # exact port, all documents
provider("pB", "approved", SIRE, "MYTPP", valid)                 # nearby major port (~19 nm)
provider("pC", "approved", SIRE, "JPYOK", valid)                 # far away (Japan)
provider("pD", "pending", SIRE, "SGSIN", valid)                  # not approved
provider("pE", "approved", SIRE, "SGSIN", [("CV", None)])        # missing accreditation
provider("pF", "approved", DRAFT, "SGSIN", [("CV", None)])       # other service only
C, C2, ADM = U["client"], U["client2"], U["admin"]
A, B, Cp, D, E, F = U["pA"], U["pB"], U["pC"], U["pD"], U["pE"], U["pF"]

eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
REQ = expect_ok("Client posts a request at Singapore", f"select id from public.post_request('MT Coral Bay', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd}, 'Last inspection 7 months ago')", C)

# --- Enquiry: providers are asked for their fee first ---------------------------------------------
expect_error("Client cannot see the provider matching", f"select * from public.match_providers('{REQ}')", C, "Only Navium admin")
expect_ok("Matching finds 3 providers (exact, nearby, missing documents)", f"select count(*) from public.match_providers('{REQ}')", ADM, 3)
expect_ok("Exact-port providers come first", f"select string_agg(full_name, ',' order by distance_nm, full_name) from public.match_providers('{REQ}')", ADM, "pA,pE,pB")
d = expect_ok("Tanjung Pelepas provider is nearby", f"select distance_nm from public.match_providers('{REQ}') where provider_id = '{B}'", ADM)
check("Nearby distance is about 19 nm", d.isdigit() and 10 <= int(d) <= 30, d)
expect_ok("Missing accreditation is flagged", f"select array_to_string(missing_documents, ',') from public.match_providers('{REQ}') where provider_id = '{E}'", ADM, "SIRE 2.0 accreditation")
expect_ok("Japan, pending and wrong-service providers are left out", f"select count(*) from public.match_providers('{REQ}') where provider_id in ('{Cp}', '{D}', '{F}')", ADM, 0)
expect_ok("Not marking Tanjung Pelepas major removes it from nearby", f"update public.ports set is_major = false where code = 'MYTPP'; select count(*) from public.match_providers('{REQ}')", ADM, 2)
admin_sql("update public.ports set is_major = true where code = 'MYTPP'")

expect_error("Client cannot send an enquiry", f"select public.admin_offer_job('{REQ}', array['{A}']::uuid[])", C, "Only Navium admin")
expect_error("Enquiry to a pending provider is refused", f"select public.admin_offer_job('{REQ}', array['{D}']::uuid[])", ADM, "approved")
expect_error("Enquiry to a provider without the service is refused", f"select public.admin_offer_job('{REQ}', array['{F}']::uuid[])", ADM, "offer this service")
expect_ok("Admin asks 3 providers for their fee, straight after the request", f"select public.admin_offer_job('{REQ}', array['{A}','{B}','{E}']::uuid[])", ADM, 3)
expect_ok("Request is now Offered (fees requested)", f"select status from public.requests where id = '{REQ}'", C, "offered")
expect_ok("Asking the same provider again adds nobody", f"select public.admin_offer_job('{REQ}', array['{A}']::uuid[])", ADM, 0)
expect_ok("Reply window is 12 hours", f"select round(extract(epoch from (reply_by - now())) / 3600) from public.offers where request_id = '{REQ}' and provider_id = '{A}'", ADM, 12)
expect_ok("Provider sees the enquiry with no fee yet", "select coalesce(amount::text, 'none') || '/' || my_status from public.provider_jobs()", A, "none/awaiting")
expect_ok("Provider does not see vessel, IMO or client before approval", "select coalesce(vessel_name, 'hidden') || '/' || coalesce(imo, 'hidden') || '/' || coalesce(client_name, 'hidden') || '/' || coalesce(remarks, 'hidden') from public.provider_jobs()", A, "hidden/hidden/hidden/hidden")
expect_ok("Provider still cannot read requests directly", "select count(*) from public.requests", A, 0)
expect_ok("Provider cannot see the client quote", "select count(*) from public.quotes", A, 0)
expect_ok("A provider who was not asked sees no jobs", "select count(*) from public.provider_jobs()", Cp, 0)
expect_error("Clients have no job list", "select * from public.provider_jobs()", C, "Only providers")

# --- Fees from providers ---------------------------------------------------------------------------
OA = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{A}'", role=None)[1]
OB = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{B}'", role=None)[1]
OE = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{E}'", role=None)[1]
expect_error("A provider cannot answer someone else's enquiry", f"select public.provider_reply_offer('{OA}', true, 'USD', 800)", B, "not found")
expect_error("Accepting without a fee is refused", f"select public.provider_reply_offer('{OA}', true)", A, "Enter your fee")
expect_error("A zero fee is refused", f"select public.provider_reply_offer('{OA}', true, 'USD', 0)", A, "above zero")
expect_error("A fee needs its currency", f"select public.provider_reply_offer('{OA}', true, null, 800)", A, "currency and the amount")
expect_ok("Provider A sends a fee of USD 800", f"select reply || ' ' || currency || ' ' || amount from public.provider_reply_offer('{OA}', true, 'USD', 800)", A, "accepted USD 800.00")
expect_ok("Provider B declines", f"select reply from public.provider_reply_offer('{OB}', false)", B, "declined")
expect_error("Provider A cannot reply twice", f"select public.provider_reply_offer('{OA}', false)", A, "already replied")
admin_sql(f"update public.offers set reply_by = now() - interval '1 minute' where id = '{OE}'")
expect_error("Reply after the window closes is refused", f"select public.provider_reply_offer('{OE}', true, 'USD', 700)", E, "window")
expect_ok("Provider E sees the enquiry as expired", "select my_status from public.provider_jobs()", E, "expired")
expect_ok("Admin sees the fees received", f"select string_agg(full_name || ':' || coalesce(amount::text, '-'), ',' order by full_name) from public.admin_request_offers('{REQ}')", ADM, "pA:800.00,pB:-,pE:-")
expect_ok("Client never sees provider fees", "select count(*) from public.offers", C, 0)

# --- Quote ---------------------------------------------------------------------------------------
expect_error("Client cannot send a quote", f"select public.admin_send_quote('{REQ}', 'USD', 1500)", C, "Only Navium admin")
expect_error("Provider cannot send a quote", f"select public.admin_send_quote('{REQ}', 'USD', 1500)", A, "Only Navium admin")
expect_error("A zero quote is refused", f"select public.admin_send_quote('{REQ}', 'USD', 0)", ADM, "above zero")
expect_error("Admin cannot nominate before a quote is accepted", f"select public.admin_nominate('{REQ}', array['{A}']::uuid[])", ADM, "accept the quote")
expect_ok("Admin quotes USD 1,500", f"select amount from public.admin_send_quote('{REQ}', 'USD', 1500)", ADM, "1500.00")
expect_ok("Request is now Quoted", f"select status from public.requests where id = '{REQ}'", C, "quoted")
expect_ok("Client sees the quote", f"select currency || ' ' || amount from public.quotes where request_id = '{REQ}'", C, "USD 1500.00")
expect_error("Another client cannot accept it", f"select public.client_decide_quote('{REQ}', true)", C2, "not found")
admin_sql(f"update public.offers set reply_by = now() + interval '1 hour' where id = '{OE}'")
expect_ok("Providers can still send a fee while the quote is with the client", f"select reply from public.provider_reply_offer('{OE}', true, 'SGD', 1000)", E, "accepted")
expect_ok("Client accepts the quote", f"select status from public.client_decide_quote('{REQ}', true)", C, "quote_accepted")
expect_error("Admin cannot re-quote an accepted quote", f"select public.admin_send_quote('{REQ}', 'USD', 1400)", ADM, "quote accepted")

# --- Nomination of several, client approves one ----------------------------------------------------
expect_error("A provider who declined cannot be nominated", f"select public.admin_nominate('{REQ}', array['{B}']::uuid[])", ADM, "sent a fee")
expect_error("Client cannot nominate", f"select public.admin_nominate('{REQ}', array['{A}']::uuid[])", C, "Only Navium admin")
expect_error("Nominating nobody is refused", f"select public.admin_nominate('{REQ}', array[]::uuid[])", ADM, "at least one")
expect_ok("Admin nominates providers A and E", f"select status from public.admin_nominate('{REQ}', array['{A}','{E}']::uuid[])", ADM, "nominated")
expect_ok("No nominee is fixed until the client chooses", f"select coalesce(nominee_id::text, 'none') from public.requests where id = '{REQ}'", C, "none")
expect_ok("Approval deadline is 24 hours", f"select round(extract(epoch from (approve_by - now())) / 3600) from public.requests where id = '{REQ}'", C, 24)
expect_ok("Client sees both nominees' credentials", f"select string_agg(full_name || ' ' || jsonb_array_length(documents), ',' order by full_name) from public.client_nominee('{REQ}')", C, "pA 2,pE 1")
expect_ok("Client does not get contact details before approval", f"select count(email) from public.client_nominee('{REQ}')", C, 0)
expect_error("Another client cannot see the nominees", f"select * from public.client_nominee('{REQ}')", C2, "not found")
expect_ok("Nominated provider sees 'nominated'", "select my_status from public.provider_jobs()", A, "nominated")
expect_ok("Nominated provider still does not see the vessel", "select coalesce(vessel_name, 'hidden') || '/' || coalesce(imo, 'hidden') from public.provider_jobs()", A, "hidden/hidden")
expect_error("Old one-step approval asks which nominee", f"select public.client_decide_nominee('{REQ}', true)", C, "Choose which")
expect_error("Rejecting without a reason is refused", f"select public.client_reject_nominees('{REQ}', '')", C, "Give a reason")
expect_ok("Client rejects both nominees with a reason", f"select status from public.client_reject_nominees('{REQ}', 'Prefer a surveyor with LNG experience')", C, "quote_accepted")
expect_ok("Admin sees the reason", f"select rejection_reason from public.admin_request_offers('{REQ}') where provider_id = '{A}'", ADM, "Prefer a surveyor with LNG experience")
expect_ok("Rejected provider sees 'not selected'", "select my_status from public.provider_jobs()", A, "not_selected")
expect_error("A rejected provider cannot be nominated again", f"select public.admin_nominate('{REQ}', array['{A}']::uuid[])", ADM, "not rejected")

expect_ok("Admin asks one more provider (C, far away but approved)", f"select public.admin_offer_job('{REQ}', array['{Cp}']::uuid[])", ADM, 1)
OC = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{Cp}'", role=None)[1]
expect_ok("Provider C sends a fee", f"select reply from public.provider_reply_offer('{OC}', true, 'USD', 950)", Cp, "accepted")
expect_ok("Admin nominates provider C", f"select status from public.admin_nominate('{REQ}', array['{Cp}']::uuid[])", ADM, "nominated")
expect_ok("Client now sees only the new nominee", f"select string_agg(full_name, ',') from public.client_nominee('{REQ}')", C, "pC")
expect_error("Client cannot approve a provider who is not nominated", f"select public.client_choose_nominee('{REQ}', '{A}')", C, "nominated providers")
expect_error("Another client cannot approve", f"select public.client_choose_nominee('{REQ}', '{Cp}')", C2, "not found")
expect_ok("Client approves provider C", f"select status from public.client_choose_nominee('{REQ}', '{Cp}')", C, "approved")
expect_ok("Client sees the approved provider but never their contact details", f"select full_name || '/' || coalesce(email, 'none') || '/' || coalesce(phone, 'none') || '/' || coalesce(whatsapp, 'none') from public.client_nominee('{REQ}')", C, "pC/none/none/none")
expect_ok("Approved provider sees vessel, IMO and client name but no client contact", "select vessel_name || '/' || imo || '/' || client_name || '/' || coalesce(client_email, client_phone, client_whatsapp, 'none') || '/' || my_status from public.provider_jobs()", Cp, "MT Coral Bay/1000017/client/none/confirmed")
expect_ok("Approved provider keeps their own fee", "select currency || ' ' || amount from public.provider_jobs()", Cp, "USD 950.00")
expect_ok("Billing record is opened on approval", f"select count(*) from public.billing where request_id = '{REQ}'", ADM, 1)
expect_ok("Other providers still do not see the vessel", "select coalesce(vessel_name, 'hidden') || '/' || my_status from public.provider_jobs()", E, "hidden/not_selected")
expect_error("An approved request can no longer be cancelled", f"select public.cancel_request('{REQ}')", C, "no longer")

expect_ok("Client's history hides enquiries and provider replies", f"select count(*) from public.request_events where request_id = '{REQ}' and kind in ('offered', 'provider_accepted', 'provider_declined')", C, 0)
expect_ok("Client's history shows quote, nominations and approval", f"select count(*) from public.request_events where request_id = '{REQ}' and kind in ('quoted', 'quote_accepted', 'nominated', 'nominee_rejected', 'approved')", C, 6)
expect_ok("Admin sees the whole history", f"select count(*) > 8 from public.request_events where request_id = '{REQ}'", ADM, "t")

# --- One nominee: the older one-step approval still works --------------------------------------------
REQ1 = expect_ok("Client posts a request for the one-nominee case", f"select id from public.post_request('MT Blue Fin', '1000031', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("Admin quotes before asking providers", f"select amount from public.admin_send_quote('{REQ1}', 'USD', 1500)", ADM, "1500.00")
expect_ok("Client accepts", f"select status from public.client_decide_quote('{REQ1}', true)", C, "quote_accepted")
expect_ok("Admin asks provider A after acceptance", f"select public.admin_offer_job('{REQ1}', array['{A}']::uuid[])", ADM, 1)
expect_ok("Status stays Quote accepted", f"select status from public.requests where id = '{REQ1}'", C, "quote_accepted")
O1 = run(f"select id from public.offers where request_id = '{REQ1}' and provider_id = '{A}'", role=None)[1]
expect_ok("Provider A sends a fee", f"select reply from public.provider_reply_offer('{O1}', true, 'EUR', 700)", A, "accepted")
expect_ok("Admin nominates A", f"select status from public.admin_nominate('{REQ1}', array['{A}']::uuid[])", ADM, "nominated")
expect_ok("One-step approval works with one nominee", f"select status || '/' || (nominee_id = '{A}') from public.client_decide_nominee('{REQ1}', true)", C, "approved/true")

# --- Declined quote and closing --------------------------------------------------------------------------
REQ2 = expect_ok("Client posts a second request", f"select id from public.post_request('MV Northern Light', '1000029', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("Admin quotes in SGD", f"select currency from public.admin_send_quote('{REQ2}', 'SGD', 2000)", ADM, "SGD")
expect_ok("Client declines the quote", f"select status from public.client_decide_quote('{REQ2}', false)", C, "quote_declined")
expect_ok("Admin sends a revised quote", f"select amount from public.admin_send_quote('{REQ2}', 'SGD', 1800)", ADM, "1800.00")
expect_ok("Client sees both quotes, newest decision pending", f"select count(*) || '/' || count(decision) from public.quotes where request_id = '{REQ2}'", C, "2/1")
expect_ok("Admin closes the request", f"select status from public.admin_close_request('{REQ2}', 'Client chose another arrangement')", ADM, "closed")
expect_error("A closed request's quote cannot be accepted", f"select public.client_decide_quote('{REQ2}', true)", C, "closed")

# --- Internal helpers -------------------------------------------------------------------------------------
expect_error("Users cannot write history entries directly", f"select public.log_event('{REQ}', 'fake')", C, "permission denied")
expect_error("Users cannot call internal checks", "select public.require_admin()", C, "permission denied")
expect_ok("Distance Singapore to Tanjung Pelepas", "select round(public.distance_nm(1.2833, 103.85, 1.3667, 103.55))", C, 19)

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
