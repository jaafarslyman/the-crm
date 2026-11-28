-- Deleting leads from the app + the access the app needs to do it.
-- Run this in the Supabase SQL editor.
--
-- Section 1 empties the leads table (every lead row in this project). It runs
-- with the SQL editor's privileges, so row level security does not get in the
-- way. Headers (lead_columns) are left alone.
--
-- Section 2 is what the app itself needs: without a delete policy on
-- public.leads, a DELETE from the browser matches no rows, PostgREST answers
-- 204 and the row stays in the table — the spreadsheet looks empty until it is
-- reloaded. Section 2 is safe to run any number of times.

-- ---------------------------------------------------------------------------
-- 1. Delete all leads
-- ---------------------------------------------------------------------------

delete from public.leads;

-- ---------------------------------------------------------------------------
-- 2. Let a signed-in user delete their own rows
-- ---------------------------------------------------------------------------

alter table public.leads enable row level security;

drop policy if exists "Users delete own leads" on public.leads;
create policy "Users delete own leads"
  on public.leads for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.leads to authenticated;

-- Same for headers, deleted through delete_lead_column().
drop policy if exists "Users delete own lead columns" on public.lead_columns;
create policy "Users delete own lead columns"
  on public.lead_columns for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.lead_columns to authenticated;
