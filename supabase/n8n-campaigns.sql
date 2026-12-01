-- ---------------------------------------------------------------------------
-- n8n campaigns
--
-- The app no longer calls a model provider itself: campaigns are handed to an
-- n8n webhook, so each campaign keeps the exact instruction that tells n8n
-- where its results belong ("in a new column named …" / "overwrite the column
-- named …" / "in the column named …").
-- ---------------------------------------------------------------------------

alter table public.filtration_campaigns
  add column if not exists output_instruction text;

-- The AI provider settings are unused now that the work happens in n8n.
-- Only run these if you do not want to keep the old key and model list:
-- drop table if exists public.ai_models;
-- drop table if exists public.ai_settings;
