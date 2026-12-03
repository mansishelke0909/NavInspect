#!/bin/sh
# Rebuilds the local test database from scratch: Supabase stand-ins, every migration, seed, ports.
set -e
P="psql ${PGARGS:--h /home/claude/.pgtest -p 54329 -U postgres} -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists navix" -c "create database navix"
$P -d navix -f supabase/tests/local_supabase_shim.sql
$P -d navix -f supabase/tests/local_storage_shim.sql
for f in supabase/migrations/*.sql; do $P -d navix -f "$f"; done
$P -d navix -f supabase/seed.sql
$P -d navix -c "\copy public.ports (code,country_code,country,name,name_ascii,alt_names,subdivision,function,status,lat,lon) from 'supabase/data/ports_unlocode.csv' with (format csv, header true)"
echo "Local database rebuilt."
