-- Minimal Supabase-like environment so migrations 001-005 can be executed and
-- RLS-verified against stock Postgres (no Supabase CLI / hosted project needed).

create schema if not exists auth;
create schema if not exists extensions;
create schema if not exists vault;
create schema if not exists net;

-- auth.users + auth.uid() (reads the test.uid GUC).
create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at         timestamptz default now()
);

create or replace function auth.uid()
returns uuid language sql stable as $f$
  select nullif(current_setting('test.uid', true), '')::uuid;
$f$;

-- vault stand-in.
create table if not exists vault.secrets (
  id      uuid primary key default gen_random_uuid(),
  name    text,
  secret  text,
  created_at timestamptz default now()
);

create or replace view vault.decrypted_secrets as
  select id, name, secret as decrypted_secret, created_at from vault.secrets;

create or replace function vault.create_secret(new_secret text, new_name text)
returns uuid language sql as $f$
  insert into vault.secrets (name, secret) values (new_name, new_secret) returning id;
$f$;

-- pg_net stand-in: records calls; raises when the URL contains 'boom' so the
-- "push failure must not block the write" path is testable.
create table if not exists net.calls (
  id         bigserial primary key,
  url        text,
  body       jsonb,
  headers    jsonb,
  created_at timestamptz default now()
);

create or replace function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds int default 5000
) returns bigint language plpgsql as $f$
declare v_id bigint;
begin
  if url like '%boom%' then
    raise exception 'simulated http failure';
  end if;
  insert into net.calls (url, body, headers) values (url, body, headers) returning id into v_id;
  return v_id;
end $f$;

-- Roles Supabase provisions.
do $do$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $do$;

-- Realtime publication (migration 003 adds tables to it).
do $do$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $do$;

grant usage on schema public, auth, vault, net to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
