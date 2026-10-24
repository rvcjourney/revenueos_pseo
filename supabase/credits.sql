-- ============================================================================
-- PSEO Agent credit system — run once in the Supabase SQL editor.
--
-- Additive only: new tables + functions, and one nullable column on
-- lpb_pseo_entries. Nothing existing is dropped or rewritten, and the app
-- behaves exactly as before until the server code that uses this ships.
-- Safe to re-run (every statement is "if not exists" / "or replace" /
-- "on conflict do nothing").
--
-- How it works (see server/billing/creditService.js):
--   reserve  — credits are HELD for a page when generation starts
--   use      — when the page's content is created, the held credits are
--              deducted (any unused part of the hold, e.g. an image that
--              failed, is released)
--   return   — when generation fails before content exists, the hold is
--              released; the balance never changed
--   grant    — purchases and admin "give credits" add to the balance
--   sweep    — holds older than their expiry (server restart mid-job) are
--              released automatically
-- Every balance change is one row in lpb_credit_ledger (append-only).
--
-- Mode (lpb_credit_settings.mode):
--   'shadow'  — record everything, never block (balance may go negative;
--               would_block marks a page that would have been refused)
--   'enforce' — customers without enough credits cannot start a page
--   'off'     — the server skips credits entirely
-- Internal (company) accounts are recorded the same way but never blocked.
--
-- Only the server (service role) can call these functions or read these
-- tables; browsers never talk to them directly.
-- ============================================================================

-- ---- Settings (single row) -------------------------------------------------
create table if not exists lpb_credit_settings (
  id smallint primary key default 1 check (id = 1),
  -- Credits per page component. image = credits per image (max 2 for now).
  component_credits jsonb not null default
    '{"content": 10, "toc": 2, "sticky_cta": 2, "interactive_cta": 5, "image": 5}'::jsonb,
  section_rewrite_credits integer not null default 5 check (section_rewrite_credits >= 0),
  -- Internal reference only — used to turn a pack's ₹ price into credits.
  -- Never shown to customers.
  rupees_per_credit numeric(10, 2) not null default 10 check (rupees_per_credit > 0),
  mode text not null default 'shadow' check (mode in ('off', 'shadow', 'enforce')),
  -- How long a hold may stay open before the sweeper releases it.
  hold_minutes integer not null default 90 check (hold_minutes between 5 and 1440),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into lpb_credit_settings (id) values (1) on conflict (id) do nothing;

-- ---- Page type presets (the 1/0 grid) --------------------------------------
create table if not exists lpb_credit_page_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- e.g. {"toc": true, "sticky_cta": true, "interactive_cta": false, "images": 1}
  components jsonb not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
insert into lpb_credit_page_types (name, components, sort_order)
select * from (values
  ('Page type 1', '{"toc": false, "sticky_cta": false, "interactive_cta": false, "images": 0}'::jsonb, 1),
  ('Page type 2', '{"toc": true,  "sticky_cta": false, "interactive_cta": false, "images": 0}'::jsonb, 2),
  ('Page type 3', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 0}'::jsonb, 3),
  ('Page type 4', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 1}'::jsonb, 4),
  ('Page type 5', '{"toc": true,  "sticky_cta": true,  "interactive_cta": false, "images": 2}'::jsonb, 5)
) as seed(name, components, sort_order)
where not exists (select 1 from lpb_credit_page_types);

-- ---- Credit packs ------------------------------------------------------------
create table if not exists lpb_credit_packs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price_inr numeric(10, 2) not null check (price_inr > 0),
  bonus_credits integer not null default 0 check (bonus_credits >= 0),
  validity_months integer not null default 12 check (validity_months > 0),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
insert into lpb_credit_packs (name, price_inr, sort_order)
select * from (values ('Starter', 1000, 1), ('Growth', 5000, 2), ('Scale', 10000, 3)) as seed(name, price_inr, sort_order)
where not exists (select 1 from lpb_credit_packs);

-- ---- Accounts ----------------------------------------------------------------
create table if not exists lpb_credit_accounts (
  user_id uuid primary key references auth.users(id),
  -- Not constrained to >= 0: in shadow mode usage is still recorded when the
  -- balance runs out. Enforce mode refuses the hold instead.
  balance integer not null default 0,
  reserved integer not null default 0 check (reserved >= 0),
  is_internal boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Every user who already owns a project is the company team today: start
-- them as internal accounts so nobody is ever blocked.
insert into lpb_credit_accounts (user_id, is_internal)
select distinct user_id, true from lpb_projects where user_id is not null
on conflict (user_id) do nothing;

-- ---- Ledger (append-only; one row per balance change) ----------------------
create table if not exists lpb_credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  -- purchase | grant (admin give/remove) | debit (credits used) | adjustment
  kind text not null check (kind in ('purchase', 'grant', 'debit', 'adjustment')),
  credits integer not null,           -- signed: + added, − used/removed
  balance_after integer not null,
  entry_id uuid references lpb_pseo_entries(id) on delete set null,
  project_id text,
  reservation_id uuid,
  pack_id uuid references lpb_credit_packs(id) on delete set null,
  reason text,
  breakdown jsonb,                    -- e.g. [{"component":"content","credits":10}, ...]
  idempotency_key text unique,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists lpb_credit_ledger_user_idx on lpb_credit_ledger (user_id, created_at desc);
create index if not exists lpb_credit_ledger_entry_idx on lpb_credit_ledger (entry_id);

-- ---- Holds -------------------------------------------------------------------
create table if not exists lpb_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  entry_id uuid references lpb_pseo_entries(id) on delete set null,
  project_id text,
  operation text not null check (operation in ('page', 'regenerate', 'section_rewrite')),
  credits integer not null check (credits >= 0),
  used_credits integer,
  breakdown jsonb,
  status text not null default 'held' check (status in ('held', 'used', 'returned')),
  return_reason text,
  would_block boolean not null default false,   -- shadow mode: balance was too low
  idempotency_key text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists lpb_credit_reservations_user_idx on lpb_credit_reservations (user_id, created_at desc);
create index if not exists lpb_credit_reservations_held_idx on lpb_credit_reservations (expires_at) where status = 'held';

-- Credits charged for each generated page (sum of everything used on it).
alter table lpb_pseo_entries add column if not exists credits_used integer;

-- Server-only access.
alter table lpb_credit_settings enable row level security;
alter table lpb_credit_page_types enable row level security;
alter table lpb_credit_packs enable row level security;
alter table lpb_credit_accounts enable row level security;
alter table lpb_credit_ledger enable row level security;
alter table lpb_credit_reservations enable row level security;

-- ============================================================================
-- Functions. Each runs in one transaction and locks the account row, so two
-- jobs at the same moment can never spend the same credits twice.
-- ============================================================================

-- Hold credits for one operation. Idempotent: the same key returns the same
-- hold. Returns {ok, reservation_id, would_block, available, reason}.
create or replace function credit_reserve(
  p_user uuid, p_credits integer, p_key text, p_operation text,
  p_entry uuid default null, p_project text default null, p_breakdown jsonb default null
) returns jsonb language plpgsql as $$
declare
  v_existing lpb_credit_reservations;
  v_acct lpb_credit_accounts;
  v_settings lpb_credit_settings;
  v_available integer;
  v_short boolean;
  v_id uuid;
begin
  if p_credits < 0 then raise exception 'credits must be >= 0'; end if;
  select * into v_existing from lpb_credit_reservations where idempotency_key = p_key;
  if found then
    return jsonb_build_object('ok', true, 'reservation_id', v_existing.id, 'would_block', v_existing.would_block, 'duplicate', true);
  end if;

  select * into v_settings from lpb_credit_settings where id = 1;
  insert into lpb_credit_accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_acct from lpb_credit_accounts where user_id = p_user for update;

  v_available := v_acct.balance - v_acct.reserved;
  v_short := v_available < p_credits and not v_acct.is_internal;
  if v_short and v_settings.mode = 'enforce' then
    return jsonb_build_object('ok', false, 'reason', 'insufficient_credits', 'available', v_available, 'needed', p_credits);
  end if;

  insert into lpb_credit_reservations (user_id, entry_id, project_id, operation, credits, breakdown, would_block, idempotency_key, expires_at)
  values (p_user, p_entry, p_project, p_operation, p_credits, p_breakdown, v_short, p_key, now() + make_interval(mins => v_settings.hold_minutes))
  returning id into v_id;
  update lpb_credit_accounts set reserved = reserved + p_credits, updated_at = now() where user_id = p_user;

  return jsonb_build_object('ok', true, 'reservation_id', v_id, 'would_block', v_short, 'available', v_available);
end $$;

-- Deduct a hold. p_final_credits <= held credits (the rest is released, e.g.
-- an image that failed). Idempotent: a hold is only ever used once.
create or replace function credit_use(p_reservation uuid, p_final_credits integer default null, p_breakdown jsonb default null)
returns jsonb language plpgsql as $$
declare
  v_res lpb_credit_reservations;
  v_final integer;
  v_balance integer;
begin
  select * into v_res from lpb_credit_reservations where id = p_reservation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_res.status <> 'held' then return jsonb_build_object('ok', true, 'status', v_res.status, 'duplicate', true); end if;

  v_final := least(coalesce(p_final_credits, v_res.credits), v_res.credits);
  if v_final < 0 then v_final := 0; end if;

  perform 1 from lpb_credit_accounts where user_id = v_res.user_id for update;
  update lpb_credit_accounts
     set balance = balance - v_final, reserved = greatest(reserved - v_res.credits, 0), updated_at = now()
   where user_id = v_res.user_id
   returning balance into v_balance;

  update lpb_credit_reservations
     set status = 'used', used_credits = v_final, breakdown = coalesce(p_breakdown, breakdown), settled_at = now()
   where id = v_res.id;

  if v_final > 0 then
    insert into lpb_credit_ledger (user_id, kind, credits, balance_after, entry_id, project_id, reservation_id, breakdown, idempotency_key)
    values (v_res.user_id, 'debit', -v_final, v_balance, v_res.entry_id, v_res.project_id, v_res.id, coalesce(p_breakdown, v_res.breakdown), 'use:' || v_res.id);
    if v_res.entry_id is not null then
      update lpb_pseo_entries set credits_used = coalesce(credits_used, 0) + v_final where id = v_res.entry_id;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'status', 'used', 'credits', v_final, 'balance', v_balance);
end $$;

-- Release a hold without charging (generation failed, quality check failed,
-- or the hold expired). Idempotent.
create or replace function credit_return(p_reservation uuid, p_reason text default null)
returns jsonb language plpgsql as $$
declare
  v_res lpb_credit_reservations;
begin
  select * into v_res from lpb_credit_reservations where id = p_reservation for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_res.status <> 'held' then return jsonb_build_object('ok', true, 'status', v_res.status, 'duplicate', true); end if;

  perform 1 from lpb_credit_accounts where user_id = v_res.user_id for update;
  update lpb_credit_accounts set reserved = greatest(reserved - v_res.credits, 0), updated_at = now() where user_id = v_res.user_id;
  update lpb_credit_reservations set status = 'returned', return_reason = p_reason, settled_at = now() where id = v_res.id;
  return jsonb_build_object('ok', true, 'status', 'returned', 'credits', v_res.credits);
end $$;

-- Add (or remove, with a negative number) credits: purchases and admin
-- "give credits". Removal never takes the available balance below zero.
-- Idempotent on p_key (a payment confirmation delivered twice adds once).
create or replace function credit_grant(
  p_user uuid, p_credits integer, p_kind text, p_reason text, p_key text default null,
  p_actor uuid default null, p_pack uuid default null
) returns jsonb language plpgsql as $$
declare
  v_acct lpb_credit_accounts;
  v_balance integer;
begin
  if p_kind not in ('purchase', 'grant', 'adjustment') then raise exception 'invalid kind %', p_kind; end if;
  if p_credits = 0 then return jsonb_build_object('ok', false, 'reason', 'zero_credits'); end if;
  if p_key is not null and exists (select 1 from lpb_credit_ledger where idempotency_key = p_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  insert into lpb_credit_accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_acct from lpb_credit_accounts where user_id = p_user for update;
  if p_credits < 0 and v_acct.balance - v_acct.reserved + p_credits < 0 then
    return jsonb_build_object('ok', false, 'reason', 'would_go_negative', 'available', v_acct.balance - v_acct.reserved);
  end if;

  update lpb_credit_accounts set balance = balance + p_credits, updated_at = now() where user_id = p_user returning balance into v_balance;
  insert into lpb_credit_ledger (user_id, kind, credits, balance_after, pack_id, reason, idempotency_key, created_by)
  values (p_user, p_kind, p_credits, v_balance, p_pack, p_reason, p_key, p_actor);
  return jsonb_build_object('ok', true, 'balance', v_balance);
end $$;

-- Release every hold past its expiry (e.g. the server restarted mid-page).
create or replace function credit_sweep_expired()
returns integer language plpgsql as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in select id from lpb_credit_reservations where status = 'held' and expires_at < now() loop
    perform credit_return(v_id, 'expired');
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Only the server may call these.
revoke all on function credit_reserve(uuid, integer, text, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function credit_use(uuid, integer, jsonb) from public, anon, authenticated;
revoke all on function credit_return(uuid, text) from public, anon, authenticated;
revoke all on function credit_grant(uuid, integer, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function credit_sweep_expired() from public, anon, authenticated;
grant execute on function credit_reserve(uuid, integer, text, text, uuid, text, jsonb) to service_role;
grant execute on function credit_use(uuid, integer, jsonb) to service_role;
grant execute on function credit_return(uuid, text) to service_role;
grant execute on function credit_grant(uuid, integer, text, text, text, uuid, uuid) to service_role;
grant execute on function credit_sweep_expired() to service_role;
