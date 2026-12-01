-- Lead groups, AI filtration campaigns and the OpenRouter model chain.
-- Paste this whole file into the Supabase SQL editor and run it once.
-- It is idempotent: running it again only re-creates what is missing.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Lead groups
-- ---------------------------------------------------------------------------

-- A named collection of leads. Creating one turns the leads page into a grid
-- of group cards; the full table is still reachable from the page header.
create table if not exists public.lead_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  is_pinned boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

-- A lead can be in any number of groups, so membership is its own table.
create table if not exists public.lead_group_members (
  group_id uuid not null references public.lead_groups (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, lead_id)
);

create index if not exists lead_groups_user_created_idx
  on public.lead_groups (user_id, is_pinned desc, created_at);

create index if not exists lead_group_members_lead_idx
  on public.lead_group_members (user_id, lead_id);

create index if not exists lead_group_members_group_idx
  on public.lead_group_members (group_id);

-- ---------------------------------------------------------------------------
-- OpenRouter configuration
-- ---------------------------------------------------------------------------

-- One OpenRouter API key per user.
create table if not exists public.ai_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  api_key text not null default '',
  updated_at timestamptz not null default now()
);

-- The model chain: position 0 is the primary model, 1.. are the fallbacks in
-- the order they are tried. `unavailable_until` is set when a model runs out
-- of context, tokens or quota; it comes back at the next midnight.
create table if not exists public.ai_models (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  model_id text not null check (char_length(trim(model_id)) between 1 and 200),
  label text,
  position integer not null default 0,
  unavailable_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (user_id, model_id)
);

create index if not exists ai_models_user_position_idx
  on public.ai_models (user_id, position);

-- ---------------------------------------------------------------------------
-- Filtration campaigns
-- ---------------------------------------------------------------------------

create table if not exists public.filtration_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  group_id uuid references public.lead_groups (id) on delete set null,
  prompt text not null check (char_length(trim(prompt)) between 1 and 8000),
  column_ids uuid[] not null default '{}',
  output_column_id uuid references public.lead_columns (id) on delete set null,
  saved_group_id uuid references public.lead_groups (id) on delete set null,
  status text not null default 'running'
    check (status in ('running', 'paused', 'done', 'failed')),
  total integer not null default 0,
  processed integer not null default 0,
  failed integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per lead in the campaign, worked through in `position` order.
-- `input` keeps the labelled values that were sent, so the result list is
-- readable even after the lead itself changes later.
create table if not exists public.filtration_items (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.filtration_campaigns (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lead_id uuid references public.leads (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'done', 'failed')),
  input jsonb not null default '{}'::jsonb,
  result text,
  error text,
  model text,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists filtration_campaigns_user_created_idx
  on public.filtration_campaigns (user_id, created_at desc);

create index if not exists filtration_items_campaign_status_idx
  on public.filtration_items (campaign_id, status, position);

-- ---------------------------------------------------------------------------
-- updated_at triggers (touch_updated_at comes from supabase/schema.sql)
-- ---------------------------------------------------------------------------

drop trigger if exists filtration_campaigns_touch_updated_at on public.filtration_campaigns;
create trigger filtration_campaigns_touch_updated_at
  before update on public.filtration_campaigns
  for each row execute function public.touch_updated_at();

drop trigger if exists filtration_items_touch_updated_at on public.filtration_items;
create trigger filtration_items_touch_updated_at
  before update on public.filtration_items
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.lead_groups enable row level security;
alter table public.lead_group_members enable row level security;
alter table public.ai_settings enable row level security;
alter table public.ai_models enable row level security;
alter table public.filtration_campaigns enable row level security;
alter table public.filtration_items enable row level security;

-- lead_groups
drop policy if exists "Users select own lead groups" on public.lead_groups;
create policy "Users select own lead groups"
  on public.lead_groups for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own lead groups" on public.lead_groups;
create policy "Users insert own lead groups"
  on public.lead_groups for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own lead groups" on public.lead_groups;
create policy "Users update own lead groups"
  on public.lead_groups for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own lead groups" on public.lead_groups;
create policy "Users delete own lead groups"
  on public.lead_groups for delete to authenticated
  using ((select auth.uid()) = user_id);

-- lead_group_members
drop policy if exists "Users select own lead group members" on public.lead_group_members;
create policy "Users select own lead group members"
  on public.lead_group_members for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own lead group members" on public.lead_group_members;
create policy "Users insert own lead group members"
  on public.lead_group_members for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own lead group members" on public.lead_group_members;
create policy "Users delete own lead group members"
  on public.lead_group_members for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ai_settings
drop policy if exists "Users select own ai settings" on public.ai_settings;
create policy "Users select own ai settings"
  on public.ai_settings for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own ai settings" on public.ai_settings;
create policy "Users insert own ai settings"
  on public.ai_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own ai settings" on public.ai_settings;
create policy "Users update own ai settings"
  on public.ai_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ai_models
drop policy if exists "Users select own ai models" on public.ai_models;
create policy "Users select own ai models"
  on public.ai_models for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own ai models" on public.ai_models;
create policy "Users insert own ai models"
  on public.ai_models for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own ai models" on public.ai_models;
create policy "Users update own ai models"
  on public.ai_models for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own ai models" on public.ai_models;
create policy "Users delete own ai models"
  on public.ai_models for delete to authenticated
  using ((select auth.uid()) = user_id);

-- filtration_campaigns
drop policy if exists "Users select own filtration campaigns" on public.filtration_campaigns;
create policy "Users select own filtration campaigns"
  on public.filtration_campaigns for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own filtration campaigns" on public.filtration_campaigns;
create policy "Users insert own filtration campaigns"
  on public.filtration_campaigns for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own filtration campaigns" on public.filtration_campaigns;
create policy "Users update own filtration campaigns"
  on public.filtration_campaigns for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own filtration campaigns" on public.filtration_campaigns;
create policy "Users delete own filtration campaigns"
  on public.filtration_campaigns for delete to authenticated
  using ((select auth.uid()) = user_id);

-- filtration_items
drop policy if exists "Users select own filtration items" on public.filtration_items;
create policy "Users select own filtration items"
  on public.filtration_items for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users insert own filtration items" on public.filtration_items;
create policy "Users insert own filtration items"
  on public.filtration_items for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users update own filtration items" on public.filtration_items;
create policy "Users update own filtration items"
  on public.filtration_items for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users delete own filtration items" on public.filtration_items;
create policy "Users delete own filtration items"
  on public.filtration_items for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Grants (RLS still decides which rows the signed-in user sees)
-- ---------------------------------------------------------------------------

grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on table public.lead_groups to authenticated;
grant select, insert, delete on table public.lead_group_members to authenticated;
grant select, insert, update on table public.ai_settings to authenticated;
grant select, insert, update, delete on table public.ai_models to authenticated;
grant select, insert, update, delete on table public.filtration_campaigns to authenticated;
grant select, insert, update, delete on table public.filtration_items to authenticated;