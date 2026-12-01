-- Sajib Computer & Telecom: run this whole file once in Supabase -> SQL Editor. Safe to run again.

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table if not exists public.orders (
  id            uuid primary key,
  token         integer     not null,
  created_at    timestamptz not null default now(),
  customer_name text        not null default '',
  phone_last4   text        not null default '',
  job_type      text        not null check (job_type in ('id_card', 'document')),
  copies        integer     not null check (copies between 1 and 50),
  color_mode    text        not null check (color_mode in ('color', 'bw')),
  pages         jsonb       not null
);

create table if not exists public.token_counters (
  day        date primary key,
  last_token integer not null
);

alter table public.admins         enable row level security;
alter table public.orders         enable row level security;
alter table public.token_counters enable row level security;

create or replace function public.is_shop_admin()
returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.admins a where a.user_id = auth.uid()) $$;

-- Only the shop admin can see, change or delete orders. Customers get no direct table access.
drop policy if exists "admin reads orders"   on public.orders;
drop policy if exists "admin updates orders" on public.orders;
drop policy if exists "admin deletes orders" on public.orders;
create policy "admin reads orders"   on public.orders for select to authenticated using (public.is_shop_admin());
create policy "admin updates orders" on public.orders for update to authenticated
  using (public.is_shop_admin()) with check (public.is_shop_admin());
create policy "admin deletes orders" on public.orders for delete to authenticated using (public.is_shop_admin());

-- Customers create an order through this function; it validates input and hands out the daily token.
create or replace function public.create_order(
  p_id uuid, p_customer_name text, p_phone_last4 text, p_job_type text,
  p_copies integer, p_color_mode text, p_pages jsonb
) returns integer language plpgsql security definer set search_path = '' as
$$
declare
  v_day   date := (now() at time zone 'Asia/Dhaka')::date;
  v_token integer;
  v_page  jsonb;
  v_path  text;
begin
  -- A retry of the same upload returns the same token.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_id::text));
  select o.token into v_token from public.orders o where o.id = p_id;
  if found then return v_token; end if;

  if p_pages is null or jsonb_typeof(p_pages) <> 'array'
     or jsonb_array_length(p_pages) not between 1 and 20 then
    raise exception 'invalid pages';
  end if;

  for v_page in select * from jsonb_array_elements(p_pages) loop
    v_path := v_page ->> 'path';
    if v_path is null
       or v_path !~ ('^[0-9]{4}-[0-9]{2}-[0-9]{2}/' || p_id::text || '/[0-9]{1,2}-(front|back|page)\.(jpg|pdf)$') then
      raise exception 'invalid file path';
    end if;
    if not exists (select 1 from storage.objects s where s.bucket_id = 'uploads' and s.name = v_path) then
      raise exception 'file was not uploaded';
    end if;
  end loop;

  insert into public.token_counters as c (day, last_token) values (v_day, 101)
  on conflict (day) do update set last_token = c.last_token + 1
  returning c.last_token into v_token;

  -- Abuse guard: at most 900 orders per day.
  if v_token > 1000 then raise exception 'daily limit reached'; end if;

  insert into public.orders (id, token, customer_name, phone_last4, job_type, copies, color_mode, pages)
  values (p_id, v_token,
          left(coalesce(p_customer_name, ''), 60),
          left(regexp_replace(coalesce(p_phone_last4, ''), '[^0-9]', '', 'g'), 4),
          p_job_type, p_copies, p_color_mode, p_pages);
  return v_token;
end
$$;

revoke all on function public.create_order(uuid, text, text, text, integer, text, jsonb) from public;
grant execute on function public.create_order(uuid, text, text, text, integer, text, jsonb) to anon, authenticated;
revoke all on function public.is_shop_admin() from public;
grant execute on function public.is_shop_admin() to anon, authenticated;

-- Private file bucket: 15 MB per file, JPEG and PDF only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uploads', 'uploads', false, 15728640, array['image/jpeg', 'application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "customers upload"   on storage.objects;
drop policy if exists "admin reads files"  on storage.objects;
drop policy if exists "admin deletes files" on storage.objects;
-- Customers can only ADD files; they can never list, read, overwrite or delete them.
create policy "customers upload" on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'uploads'
    and name ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}/[0-9]{1,2}-(front|back|page)\.(jpg|pdf)$'
  );
create policy "admin reads files" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and public.is_shop_admin());
create policy "admin deletes files" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and public.is_shop_admin());

-- Realtime updates for the dashboard.
do $$ begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null;
end $$;
