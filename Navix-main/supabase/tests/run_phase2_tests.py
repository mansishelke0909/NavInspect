"""Phase 2 database tests: document storage, provider onboarding, vetting, settings, ports.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_phase2_tests.py "<psql connection args>"
"""
import subprocess, sys, uuid

PSQL = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres -d navix"
results = []

def run(sql, uid=None, role="authenticated"):
    prefix = ""
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql], capture_output=True, text=True)
    out = [l for l in p.stdout.strip().splitlines() if l != ""]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect_ok(name, sql, uid, want=None, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

def expect_error(name, sql, uid, contains, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

ids = {k: str(uuid.uuid4()) for k in ["prov_a", "prov_b", "client", "admin"]}
for k, v in ids.items():
    role = "provider" if k.startswith("prov") else "client"
    run(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')", role=None)
run(f"update public.profiles set role = 'admin' where id = '{ids['admin']}'", role=None)
A, B, C, ADM = ids["prov_a"], ids["prov_b"], ids["client"], ids["admin"]
svc = run("select id from public.service_types where name = 'SIRE 2.0 inspection'", role=None)[1]

# --- Document storage --------------------------------------------------------------
expect_ok("Provider uploads a file to own folder", f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{A}/cv.pdf'); select count(*) from storage.objects", A, 1)
expect_error("Provider cannot upload into another provider's folder", f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{B}/fake.pdf')", A, "row-level security")
expect_error("Client cannot upload provider documents", f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{C}/x.pdf')", C, "row-level security")
expect_ok("Another provider cannot see the file", "select count(*) from storage.objects", B, 0)
expect_ok("Client cannot see the file", "select count(*) from storage.objects", C, 0)
expect_ok("Admin can see the file", "select count(*) from storage.objects", ADM, 1)
expect_ok("Another provider cannot delete the file", f"with d as (delete from storage.objects where name = '{A}/cv.pdf' returning 1) select count(*) from d", B, 0)

# --- Provider profile -------------------------------------------------------------------
expect_ok("Provider records a document in own folder", f"insert into public.provider_documents (provider_id, doc_type, file_path) values (auth.uid(), 'CV', '{A}/cv.pdf'); select count(*) from public.provider_documents", A, 1)
expect_error("Document record pointing at another folder is refused", f"insert into public.provider_documents (provider_id, doc_type, file_path) values (auth.uid(), 'CV', '{B}/cv.pdf')", A, "row-level security")
expect_error("Blank document type is refused", f"insert into public.provider_documents (provider_id, doc_type, file_path) values (auth.uid(), '  ', '{A}/x.pdf')", A, "check constraint")
expect_ok("Provider adds a service offered", f"insert into public.provider_services values (auth.uid(), '{svc}'); select count(*) from public.provider_services", A, 1)
expect_ok("Provider sets kind and experience", "update public.providers set kind = 'surveyor', experience = 'Master Mariner' where id = auth.uid(); select kind from public.providers where id = auth.uid()", A, "surveyor")
expect_error("Unknown provider kind is refused", "update public.providers set kind = 'pilot' where id = auth.uid()", A, "check constraint")

# --- Vetting -----------------------------------------------------------------------------
expect_error("Provider cannot vet itself", f"select public.vet_provider('{A}', 'approved')", A, "Only admin")
expect_error("Rejecting without a reason is refused", f"select public.vet_provider('{A}', 'rejected', ' ')", ADM, "Give a reason")
expect_ok("Admin asks for more information", f"select vetting_status from public.vet_provider('{A}', 'more_info', 'Upload SIRE 2.0 accreditation')", ADM, "more_info")
expect_ok("Provider sees the reason", "select vetting_reason from public.providers where id = auth.uid()", A, "Upload SIRE 2.0 accreditation")
expect_ok("Admin approves; the reason is cleared", f"select coalesce(vetting_reason, 'none') from public.vet_provider('{A}', 'approved')", ADM, "none")
expect_ok("Adding a port after approval keeps approval", "insert into public.provider_ports values (auth.uid(), 'SGSIN'); select vetting_status from public.providers where id = auth.uid()", A, "approved")
expect_ok("Adding a document after approval sends the profile back to review", f"insert into public.provider_documents (provider_id, doc_type, file_path) values (auth.uid(), 'Accreditation', '{A}/acc.pdf'); select vetting_status from public.providers where id = auth.uid()", A, "pending")
run(f"select public.vet_provider('{A}', 'approved')", ADM)
other_svc = run("select id from public.service_types where name = 'CDI inspection'", role=None)[1]
expect_ok("Adding a service after approval sends the profile back to review", f"insert into public.provider_services values (auth.uid(), '{other_svc}'); select vetting_status from public.providers where id = auth.uid()", A, "pending")
expect_ok("Admin edits never reset approval", f"select public.vet_provider('{A}', 'approved'); update public.ports set is_major = true where code = 'SGSIN'; select vetting_status from public.providers where id = '{A}'", ADM, "approved")

# --- Admin provider list ------------------------------------------------------------------------
expect_error("Client cannot list providers", "select * from public.admin_list_providers()", C, "Only admin")
expect_error("Provider cannot list providers", "select * from public.admin_list_providers()", A, "Only admin")
expect_ok("Admin lists providers with email", f"select email from public.admin_list_providers() where id = '{A}'", ADM, "prov_a@example.com")
expect_ok("Admin list shows document count", f"select document_count from public.admin_list_providers() where id = '{A}'", ADM, 2)
expect_ok("Pending providers are listed first", "select vetting_status from public.admin_list_providers() limit 1", ADM, "pending")

# --- Ports settings ------------------------------------------------------------------------
expect_ok("Admin sets a port time zone", "update public.ports set time_zone = 'Asia/Singapore' where code = 'SGSIN'; select time_zone from public.ports where code = 'SGSIN'", ADM, "Asia/Singapore")
expect_error("Unknown time zone is refused", "update public.ports set time_zone = 'Asia/Atlantis' where code = 'SGSIN'", ADM, "Unknown time zone")
expect_ok("Admin coordinates are marked as admin-entered", "update public.ports set lat = 14.5995, lon = 120.9842 where code = 'PHMNL'; select coords_source from public.ports where code = 'PHMNL'", ADM, "admin")
expect_ok("Client cannot set a time zone (no rows changed)", "with u as (update public.ports set time_zone = 'Asia/Tokyo' where code = 'JPTYO' returning 1) select count(*) from u", C, 0)
expect_ok("Country summary covers every country", "select count(*) from public.port_countries()", C, 232)
expect_ok("Country summary counts major ports", "select major_ports from public.port_countries() where country_code = 'SG'", ADM, 1)

# --- Service settings and rate card -----------------------------------------------------------
expect_ok("Admin adds a service with required documents and time limits",
          "insert into public.service_types (name, required_documents, reply_hours, approval_hours, review_hours) values ('Cargo survey', array['CV','Surveyor licence'], 12, 24, 48); select array_length(required_documents, 1) from public.service_types where name = 'Cargo survey'", ADM, 2)
expect_error("Time limits must be positive", "update public.service_types set reply_hours = 0 where name = 'Cargo survey'", ADM, "check constraint")
expect_ok("Admin pauses a service", "update public.service_types set active = false where name = 'Cargo survey'; select active from public.service_types where name = 'Cargo survey'", ADM, "f")
expect_ok("Clients no longer see a paused service", "select count(*) from public.service_types where name = 'Cargo survey'", C, 0)
expect_ok("Admin sets today's rate, then corrects it", f"insert into public.rate_card (service_type_id, currency, client_price, provider_rate) values ('{svc}', 'INR', 120000, 75000) on conflict (service_type_id, currency, valid_from) do update set client_price = excluded.client_price, provider_rate = excluded.provider_rate; insert into public.rate_card (service_type_id, currency, client_price, provider_rate) values ('{svc}', 'INR', 125000, 75000) on conflict (service_type_id, currency, valid_from) do update set client_price = excluded.client_price, provider_rate = excluded.provider_rate; select client_price from public.rate_card where currency = 'INR'", ADM, "125000.00")
expect_error("Negative rate is refused", f"insert into public.rate_card (service_type_id, currency, client_price) values ('{svc}', 'EUR', -5)", ADM, "check constraint")
expect_ok("Providers still cannot see the rate card", "select count(*) from public.rate_card", A, 0)

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
