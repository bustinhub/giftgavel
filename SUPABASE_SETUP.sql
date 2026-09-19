create table if not exists public.app_state (
  id text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

-- GiftGavel writes through the backend using SUPABASE_SERVICE_ROLE_KEY.
-- Never put that private key in HTML, browser JavaScript, or GitHub.
