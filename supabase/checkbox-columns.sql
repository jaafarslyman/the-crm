-- Column types (text / checkbox) + faster paging for large lead tables.
-- Run this once in the Supabase SQL editor on a database created before these
-- features existed. Databases created with schema.sql already have them.

alter table public.lead_columns
  add column if not exists type text not null default 'text';

alter table public.lead_columns
  drop constraint if exists lead_columns_type_check;

alter table public.lead_columns
  add constraint lead_columns_type_check
  check (type in ('text', 'checkbox'));

create index if not exists leads_user_position_created_idx
  on public.leads (user_id, position, created_at, id);