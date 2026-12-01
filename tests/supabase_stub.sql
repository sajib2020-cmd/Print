-- Minimal stand-ins for the parts of Supabase that schema.sql relies on (plain PostgreSQL test only).
create role anon nologin; create role authenticated nologin;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(bucket_id text, name text);
alter table storage.objects enable row level security;
create publication supabase_realtime;
grant usage on schema public, auth, storage to anon, authenticated;
grant select, insert, delete on storage.objects to anon, authenticated;
-- Supabase grants table access by default and relies on row level security.
alter default privileges in schema public grant all on tables to anon, authenticated;
