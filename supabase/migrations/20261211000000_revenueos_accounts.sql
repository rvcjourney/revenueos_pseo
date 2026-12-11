-- RevenueOS integration: maps a RevenueOS project (client_reference) to the
-- pSEO tool's Supabase auth user. Mirrors the Landing Page tool's
-- landingpage_accounts. auth.users is shared across this project's tools, so
-- the user_id here is the same auth user the project uses elsewhere; pSEO data
-- (pseo_projects / pseo_plans / pseo_entries) is all keyed by that user_id, so
-- once linked, reads and writes are naturally scoped.
create table if not exists pseo_accounts (
  client_reference text primary key,
  user_id uuid not null references auth.users(id),
  email text,
  created_at timestamptz not null default now()
);

-- One client_reference per account (and vice-versa): a given auth user is only
-- ever linked to a single RevenueOS project.
create unique index if not exists pseo_accounts_user_id_key on pseo_accounts (user_id);

alter table pseo_accounts enable row level security;
-- No policies: only the service-role client (the integration router) touches it.
