-- ============================================================================
-- PSEO Agent: full database schema (tables, credit functions, storage bucket).
--
-- Every object is prefixed pseo_ because this database is shared with the
-- RevenueOS app. Consolidated from the old supabase/schema.sql + credits.sql
-- (which used the lpb_ prefix and grew through years of ALTER statements).
--
-- Access model: only the PSEO backend reads and writes these tables, using the
-- service_role key (which bypasses RLS). RLS is enabled on every table with no
-- policies, so the public anon key used by browsers can read or write nothing.
--
-- Safe to re-run: every statement is "if not exists" / "or replace" /
-- "on conflict do nothing".
-- ============================================================================

-- ---- Projects ----------------------------------------------------------------
-- One row per client website. id is a readable slug (e.g. "acme-corp-x7f2").
create table if not exists pseo_projects (
  id text primary key,
  user_id uuid references auth.users(id),
  company_name text not null,
  created_at timestamptz not null default now(),
  -- Legacy website-builder fields (Replit app, GitHub repo, VPS deploy).
  repl_id text,
  github_repo text,
  last_pushed_commit text,
  live_url text,
  subdomain text,
  app_dir text,                       -- '' = repo root
  lead_email text,                    -- where the site's contact-form leads go
  logo_url text,
  -- External-website projects: set when the project was created from a URL.
  source_url text,
  -- Per-project AI choice; null = server default (server/lib/aiProvider.js).
  ai_provider text,
  ai_model text,
  -- Resource-based CTAs: [{ title, url, topic, description }, ...]
  resource_page_url text,
  resource_map jsonb not null default '[]'::jsonb,
  -- e.g. {"images":{"mode":"custom","count":2}} (server/pseo/contentPreferences.js)
  content_preferences jsonb,
  -- Captured header/footer/CSS of the client site (server/pseo/siteShell.js).
  site_shell jsonb,
  -- Set only by Landing Page Builder's own backend; skips credit charging.
  is_lpb_project boolean not null default false
);
create index if not exists pseo_projects_user_id_idx on pseo_projects(user_id);

-- ---- Generations (legacy website-builder pipeline runs) ----------------------
create table if not exists pseo_generations (
  id uuid primary key default gen_random_uuid(),
  project_id text references pseo_projects(id),
  user_id uuid references auth.users(id),
  mode text,                          -- 'create' | 'update'
  user_prompt text not null,
  company_data text,
  final_instruction text,
  bridge_response jsonb,
  status text not null default 'pending',
  scraped_text text,
  theme text,
  media_links jsonb,
  media_instruction text,
  stage text,
  stage_status text,
  error_message text,
  image_manifest jsonb,
  generated_images jsonb,
  validation_result jsonb,
  deploy_result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz default now()
);
create index if not exists pseo_generations_user_id_idx on pseo_generations(user_id);
create index if not exists pseo_generations_project_id_idx on pseo_generations(project_id);

-- ---- Plans (one per planning cycle per project) ------------------------------
create table if not exists pseo_plans (
  id uuid primary key default gen_random_uuid(),
  project_id text references pseo_projects(id),
  user_id uuid references auth.users(id),
  month_index int not null,
  publish_rate int,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);
create index if not exists pseo_plans_project_id_idx on pseo_plans(project_id);
create index if not exists pseo_plans_user_id_idx on pseo_plans(user_id);

-- ---- Publish targets (where pages get published) -----------------------------
-- config holds non-secret details only. encrypted_credentials is AES-256-GCM
-- encrypted with CREDENTIALS_ENCRYPTION_KEY, which never lives in this DB.
-- One row per method per project (e.g. a github source + a vercel deploy).
create table if not exists pseo_publish_targets (
  id uuid primary key default gen_random_uuid(),
  project_id text references pseo_projects(id),
  user_id uuid references auth.users(id),
  method text not null,               -- github | nextjs | vercel | vps | wordpress
  config jsonb not null default '{}'::jsonb,
  encrypted_credentials text,
  status text not null default 'pending',  -- pending | verified | failed
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pseo_publish_targets_project_id_method_key unique (project_id, method)
);
create index if not exists pseo_publish_targets_user_id_idx on pseo_publish_targets(user_id);

-- ---- Entries (one per keyword / page) ----------------------------------------
create table if not exists pseo_entries (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references pseo_plans(id),
  project_id text references pseo_projects(id),
  user_id uuid references auth.users(id),
  keyword text,
  topic text,
  page_type text,
  seo_notes text,
  geo_notes text,
  aeo_notes text,
  status text not null default 'pending',  -- pending | approved | scheduled | published
  scheduled_date date,
  live_url text,
  page_path text,
  -- Saved AI outputs, reused on re-render / re-publish.
  page_blueprint jsonb,
  generated_content jsonb,
  word_count_target jsonb,            -- e.g. {"min": 1800, "max": 2500}
  -- Auto-run progress: idle | queued | generating | generated | publishing |
  -- verifying | committed | verification_failed | live | stopped | failed
  generation_status text not null default 'idle',
  generation_error text,
  stopped_by_user boolean not null default false,
  stopped_at_stage text,
  -- Publishing and live verification.
  publish_target_id uuid references pseo_publish_targets(id) on delete set null,
  site_shell_hash text,
  expected_url text,
  publish_attempted_at timestamptz,
  published_at timestamptz,
  verified_at timestamptz,
  last_edited_at timestamptz,
  credits_used integer,
  created_at timestamptz not null default now()
);
create index if not exists pseo_entries_plan_id_idx on pseo_entries(plan_id);
create index if not exists pseo_entries_project_id_idx on pseo_entries(project_id);
create index if not exists pseo_entries_user_id_idx on pseo_entries(user_id);

-- ---- Auto-publish schedule (one per project) ---------------------------------
create table if not exists pseo_schedule (
  id uuid primary key default gen_random_uuid(),
  project_id text references pseo_projects(id) unique,
  user_id uuid references auth.users(id),
  auto_publish_enabled boolean not null default false,
  pages_per_day int not null default 1,
  publish_hour int not null default 9,
  last_run_date date,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now()
);
create index if not exists pseo_schedule_user_id_idx on pseo_schedule(user_id);

-- ---- Custom domains ----------------------------------------------------------
create table if not exists pseo_custom_domains (
  id uuid primary key default gen_random_uuid(),
  project_id text references pseo_projects(id),
  user_id uuid references auth.users(id),
  domain text unique not null,
  is_apex boolean not null,
  status text not null default 'pending',  -- pending | dns_verified | active | failed
  dns_target text not null,
  last_checked_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists pseo_custom_domains_project_id_idx on pseo_custom_domains(project_id);
create index if not exists pseo_custom_domains_user_id_idx on pseo_custom_domains(user_id);

-- ---- Public "Contact us" form submissions ------------------------------------
create table if not exists pseo_contact_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  company text,
  message text,
  status text not null default 'new',      -- new | contacted | closed
  created_at timestamptz not null default now()
);
create index if not exists pseo_contact_requests_created_at_idx on pseo_contact_requests (created_at desc);

-- ---- Site shell CSS (one row per content-hashed file) ------------------------
create table if not exists pseo_site_shell_css (
  project_id text not null references pseo_projects(id) on delete cascade,
  name text not null,
  css text not null,
  created_at timestamptz not null default now(),
  primary key (project_id, name)
);

-- ============================================================================
-- Credits (see server/billing/creditService.js)
--   reserve: hold credits when a page starts   use: charge the hold
--   return:  release the hold on failure        grant: purchases / admin gifts
--   sweep:   release holds left open by a restart
-- Mode (pseo_credit_settings.mode): off | shadow (record, never block) | enforce
-- ============================================================================

create table if not exists pseo_credit_settings (
  id smallint primary key default 1 check (id = 1),
  component_credits jsonb not null default
    '{"content": 10, "toc": 2, "sticky_cta": 2, "interactive_cta": 5, "image": 5}'::jsonb,
  section_rewrite_credits integer not null default 5 check (section_rewrite_credits >= 0),
  rupees_per_credit numeric(10, 2) not null default 10 check (rupees_per_credit > 0),
  mode text not null default 'shadow' check (mode in ('off', 'shadow', 'enforce')),
  hold_minutes integer not null default 90 check (hold_minutes between 5 and 1440),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into pseo_credit_settings (id) values (1) on conflict (id) do nothing;

create table if not exists pseo_credit_page_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  components jsonb not null,          -- {"toc": true, "sticky_cta": true, "interactive_cta": false, "images": 1}
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
insert into pseo_credit_page_types (name, components, sort_order)
select * from (values
  ('Page type 1', '{"toc": false, "sticky_cta": false, "interactive_cta": false, "images": 0}'::jsonb, 1),
  ('Page type 2', '{"toc": true,  "sticky_cta": false, "interactive_cta": false, "images": 0}'::jsonb, 2),
  ('Page type 3', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 0}'::jsonb, 3),
  ('Page type 4', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 1}'::jsonb, 4),
  ('Page type 5', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 2}'::jsonb, 5)
) as seed(name, components, sort_order)
where not exists (select 1 from pseo_credit_page_types);

create table if not exists pseo_credit_packs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price_inr numeric(10, 2) not null check (price_inr > 0),
  bonus_credits integer not null default 0 check (bonus_credits >= 0),
  validity_months integer not null default 12 check (validity_months > 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
insert into pseo_credit_packs (name, price_inr, sort_order)
select * from (values ('Starter', 1000, 1), ('Growth', 5000, 2), ('Scale', 10000, 3)) as seed(name, price_inr, sort_order)
where not exists (select 1 from pseo_credit_packs);

create table if not exists pseo_credit_accounts (
  user_id uuid primary key references auth.users(id),
  balance integer not null default 0,  -- may go negative in shadow mode
  reserved integer not null default 0 check (reserved >= 0),
  is_internal boolean not null default false,  -- company accounts: never blocked
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists pseo_credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  kind text not null check (kind in ('purchase', 'grant', 'debit', 'adjustment')),
  credits integer not null,           -- signed: + added, - used/removed
  balance_after integer not null,
  entry_id uuid references pseo_entries(id) on delete set null,
  project_id text,
  reservation_id uuid,
  pack_id uuid references pseo_credit_packs(id) on delete set null,
  reason text,
  breakdown jsonb,
  idempotency_key text unique,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists pseo_credit_ledger_user_idx on pseo_credit_ledger (user_id, created_at desc);
create index if not exists pseo_credit_ledger_entry_idx on pseo_credit_ledger (entry_id);

create table if not exists pseo_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  entry_id uuid references pseo_entries(id) on delete set null,
  project_id text,
  operation text not null check (operation in ('page', 'regenerate', 'section_rewrite')),
  credits integer not null check (credits >= 0),
  used_credits integer,
  breakdown jsonb,
  status text not null default 'held' check (status in ('held', 'used', 'returned')),
  return_reason text,
  would_block boolean not null default false,
  idempotency_key text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists pseo_credit_reservations_user_idx on pseo_credit_reservations (user_id, created_at desc);
create index if not exists pseo_credit_reservations_held_idx on pseo_credit_reservations (expires_at) where status = 'held';

-- ---- Credit functions (each locks the account row: no double spending) -------

create or replace function pseo_credit_reserve(
  p_user uuid, p_credits integer, p_key text, p_operation text,
  p_entry uuid default null, p_project text default null, p_breakdown jsonb default null
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_existing pseo_credit_reservations;
  v_acct pseo_credit_accounts;
  v_settings pseo_credit_settings;
  v_available integer;
  v_short boolean;
  v_id uuid;
begin
  if p_credits < 0 then raise exception 'credits must be >= 0'; end if;
  select * into v_existing from pseo_credit_reservations where idempotency_key = p_key;
  if found then
    return jsonb_build_object('ok', true, 'reservation_id', v_existing.id, 'would_block', v_existing.would_block, 'duplicate', true);
  end if;

  select * into v_settings from pseo_credit_settings where id = 1;
  insert into pseo_credit_accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_acct from pseo_credit_accounts where user_id = p_user for update;

  v_available := v_acct.balance - v_acct.reserved;
  v_short := v_available < p_credits and not v_acct.is_internal;
  if v_short and v_settings.mode = 'enforce' then
    return jsonb_build_object('ok', false, 'reason', 'insufficient_credits', 'available', v_available, 'needed', p_credits);
  end if;

  insert into pseo_credit_reservations (user_id, entry_id, project_id, operation, credits, breakdown, would_block, idempotency_key, expires_at)
  values (p_user, p_entry, p_project, p_operation, p_credits, p_breakdown, v_short, p_key, now() + make_interval(mins => v_settings.hold_minutes))
  returning id into v_id;
  update pseo_credit_accounts set reserved = reserved + p_credits, updated_at = now() where user_id = p_user;

  return jsonb_build_object('ok', true, 'reservation_id', v_id, 'would_block', v_short, 'available', v_available);
end $$;

create or replace function pseo_credit_use(p_reservation uuid, p_final_credits integer default null, p_breakdown jsonb default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_res pseo_credit_reservations;
  v_final integer;
  v_balance integer;
begin
  select * into v_res from pseo_credit_reservations where id = p_reservation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_res.status <> 'held' then return jsonb_build_object('ok', true, 'status', v_res.status, 'duplicate', true); end if;

  v_final := least(coalesce(p_final_credits, v_res.credits), v_res.credits);
  if v_final < 0 then v_final := 0; end if;

  perform 1 from pseo_credit_accounts where user_id = v_res.user_id for update;
  update pseo_credit_accounts
     set balance = balance - v_final, reserved = greatest(reserved - v_res.credits, 0), updated_at = now()
   where user_id = v_res.user_id
   returning balance into v_balance;

  update pseo_credit_reservations
     set status = 'used', used_credits = v_final, breakdown = coalesce(p_breakdown, breakdown), settled_at = now()
   where id = v_res.id;

  if v_final > 0 then
    insert into pseo_credit_ledger (user_id, kind, credits, balance_after, entry_id, project_id, reservation_id, breakdown, idempotency_key)
    values (v_res.user_id, 'debit', -v_final, v_balance, v_res.entry_id, v_res.project_id, v_res.id, coalesce(p_breakdown, v_res.breakdown), 'use:' || v_res.id);
    if v_res.entry_id is not null then
      update pseo_entries set credits_used = coalesce(credits_used, 0) + v_final where id = v_res.entry_id;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'status', 'used', 'credits', v_final, 'balance', v_balance);
end $$;

create or replace function pseo_credit_return(p_reservation uuid, p_reason text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_res pseo_credit_reservations;
begin
  select * into v_res from pseo_credit_reservations where id = p_reservation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_res.status <> 'held' then return jsonb_build_object('ok', true, 'status', v_res.status, 'duplicate', true); end if;

  perform 1 from pseo_credit_accounts where user_id = v_res.user_id for update;
  update pseo_credit_accounts set reserved = greatest(reserved - v_res.credits, 0), updated_at = now() where user_id = v_res.user_id;
  update pseo_credit_reservations set status = 'returned', return_reason = p_reason, settled_at = now() where id = v_res.id;
  return jsonb_build_object('ok', true, 'status', 'returned', 'credits', v_res.credits);
end $$;

create or replace function pseo_credit_grant(
  p_user uuid, p_credits integer, p_kind text, p_reason text, p_key text default null,
  p_actor uuid default null, p_pack uuid default null
) returns jsonb language plpgsql set search_path = public as $$
declare
  v_acct pseo_credit_accounts;
  v_balance integer;
begin
  if p_kind not in ('purchase', 'grant', 'adjustment') then raise exception 'invalid kind %', p_kind; end if;
  if p_credits = 0 then return jsonb_build_object('ok', false, 'reason', 'zero_credits'); end if;
  if p_key is not null and exists (select 1 from pseo_credit_ledger where idempotency_key = p_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  insert into pseo_credit_accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_acct from pseo_credit_accounts where user_id = p_user for update;
  if p_credits < 0 and v_acct.balance - v_acct.reserved + p_credits < 0 then
    return jsonb_build_object('ok', false, 'reason', 'would_go_negative', 'available', v_acct.balance - v_acct.reserved);
  end if;

  update pseo_credit_accounts set balance = balance + p_credits, updated_at = now() where user_id = p_user returning balance into v_balance;
  insert into pseo_credit_ledger (user_id, kind, credits, balance_after, pack_id, reason, idempotency_key, created_by)
  values (p_user, p_kind, p_credits, v_balance, p_pack, p_reason, p_key, p_actor);
  return jsonb_build_object('ok', true, 'balance', v_balance);
end $$;

create or replace function pseo_credit_sweep_expired()
returns integer language plpgsql set search_path = public as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in select id from pseo_credit_reservations where status = 'held' and expires_at < now() loop
    perform pseo_credit_return(v_id, 'expired');
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Only the server (service_role) may call the credit functions.
revoke all on function pseo_credit_reserve(uuid, integer, text, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function pseo_credit_use(uuid, integer, jsonb) from public, anon, authenticated;
revoke all on function pseo_credit_return(uuid, text) from public, anon, authenticated;
revoke all on function pseo_credit_grant(uuid, integer, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function pseo_credit_sweep_expired() from public, anon, authenticated;
grant execute on function pseo_credit_reserve(uuid, integer, text, text, uuid, text, jsonb) to service_role;
grant execute on function pseo_credit_use(uuid, integer, jsonb) to service_role;
grant execute on function pseo_credit_return(uuid, text) to service_role;
grant execute on function pseo_credit_grant(uuid, integer, text, text, text, uuid, uuid) to service_role;
grant execute on function pseo_credit_sweep_expired() to service_role;

-- ---- Row level security: server-only access on every table -------------------
alter table pseo_projects            enable row level security;
alter table pseo_generations         enable row level security;
alter table pseo_plans               enable row level security;
alter table pseo_publish_targets     enable row level security;
alter table pseo_entries             enable row level security;
alter table pseo_schedule            enable row level security;
alter table pseo_custom_domains      enable row level security;
alter table pseo_contact_requests    enable row level security;
alter table pseo_site_shell_css      enable row level security;
alter table pseo_credit_settings     enable row level security;
alter table pseo_credit_page_types   enable row level security;
alter table pseo_credit_packs        enable row level security;
alter table pseo_credit_accounts     enable row level security;
alter table pseo_credit_ledger       enable row level security;
alter table pseo_credit_reservations enable row level security;

-- ---- Storage: public bucket for generated page images ------------------------
-- Public read by URL (pages embed these images); uploads use the service role.
insert into storage.buckets (id, name, public)
values ('pseo-images', 'pseo-images', true)
on conflict (id) do nothing;
