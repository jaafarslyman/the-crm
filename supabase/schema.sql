-- Leads CRM schema
-- Paste this whole file into the Supabase SQL editor and run it once.

create extension if not exists pgcrypto;

-- Headers of the leads table. One row per column.
create table if not exists public.lead_columns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  is_required boolean not null default false,
  type text not null default 'text' check (type in ('text', 'checkbox')),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

-- One row per lead. `values` maps lead_columns.id -> cell text.
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  values jsonb not null default '{}'::jsonb check (jsonb_typeof(values) = 'object'),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists lead_columns_user_position_idx
  on public.lead_columns (user_id, position);

create index if not exists leads_user_position_idx
  on public.leads (user_id, position);

-- Keeps page-by-page loading ordered and fast on very large tables.
create index if not exists leads_user_position_created_idx
  on public.leads (user_id, position, created_at, id);

-- Keep updated_at fresh.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists leads_touch_updated_at on public.leads;
create trigger leads_touch_updated_at
  before update on public.leads
  for each row execute function public.touch_updated_at();

-- Row level security: every row belongs to one auth user.
alter table public.lead_columns enable row level security;
alter table public.leads enable row level security;

drop policy if exists "Users select own lead columns" on public.lead_columns;
create policy "Users select own lead columns"
  on public.lead_columns for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users insert own lead columns" on public.lead_columns;
create policy "Users insert own lead columns"
  on public.lead_columns for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users update own lead columns" on public.lead_columns;
create policy "Users update own lead columns"
  on public.lead_columns for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users delete own lead columns" on public.lead_columns;
create policy "Users delete own lead columns"
  on public.lead_columns for delete
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users select own leads" on public.leads;
create policy "Users select own leads"
  on public.leads for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users insert own leads" on public.leads;
create policy "Users insert own leads"
  on public.leads for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users update own leads" on public.leads;
create policy "Users update own leads"
  on public.leads for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users delete own leads" on public.leads;
create policy "Users delete own leads"
  on public.leads for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Deleting a header also removes its cell from every lead.
create or replace function public.delete_lead_column(p_column_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  update public.leads
     set values = values - p_column_id::text
   where user_id = v_user
     and values ? p_column_id::text;

  delete from public.lead_columns
   where id = p_column_id
     and user_id = v_user;
end;
$$;

grant execute on function public.delete_lead_column(uuid) to authenticated;

-- Table privileges. RLS policies decide which rows the signed-in user sees;
-- these grants let the authenticated role touch the tables at all.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.lead_columns to authenticated;
grant select, insert, update, delete on table public.leads to authenticated;
