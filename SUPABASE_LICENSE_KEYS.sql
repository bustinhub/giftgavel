-- GiftGavel V39 paid licensing
-- Safe to run after the older V36 license SQL. It keeps existing keys/activations.
-- Run this whole file in Supabase SQL Editor before enabling license enforcement.

create extension if not exists pgcrypto;

create table if not exists public.license_keys (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique,
  key_prefix text not null,
  plan text not null default 'standard',
  status text not null default 'active' check (status in ('active','revoked','disabled')),
  max_accounts integer not null default 1 check (max_accounts >= 1 and max_accounts <= 1000),
  expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.license_keys add column if not exists purchase_source text not null default 'manual';
alter table public.license_keys add column if not exists stripe_checkout_session_id text;
alter table public.license_keys add column if not exists stripe_customer_id text;
alter table public.license_keys add column if not exists stripe_payment_intent_id text;

create unique index if not exists license_unique_stripe_checkout
  on public.license_keys(stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;

create table if not exists public.license_activations (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.license_keys(id) on delete cascade,
  account_id text not null,
  activated_at timestamptz not null default now(),
  revoked_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);

create unique index if not exists license_one_active_per_account
  on public.license_activations(account_id)
  where revoked_at is null;

create index if not exists license_active_by_key
  on public.license_activations(license_id)
  where revoked_at is null;

create table if not exists public.license_payments (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'stripe',
  provider_event_id text,
  checkout_session_id text not null unique,
  account_id text not null,
  license_id uuid references public.license_keys(id) on delete set null,
  status text not null default 'paid',
  amount_total bigint not null default 0,
  currency text not null default 'usd',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists license_payment_unique_event
  on public.license_payments(provider_event_id)
  where provider_event_id is not null;

alter table public.license_keys enable row level security;
alter table public.license_activations enable row level security;
alter table public.license_payments enable row level security;

-- Browsers never receive direct access to license/payment tables.
revoke all on public.license_keys from anon, authenticated;
revoke all on public.license_activations from anon, authenticated;
revoke all on public.license_payments from anon, authenticated;

-- Manual key redemption. Locks the key row so a one-seat key cannot be claimed twice.
create or replace function public.redeem_giftgavel_license(
  p_account_id text,
  p_key_hash text
)
returns table (
  ok boolean,
  code text,
  plan text,
  key_prefix text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.license_keys%rowtype;
  v_existing public.license_activations%rowtype;
  v_existing_key public.license_keys%rowtype;
  v_active_count integer;
begin
  if coalesce(trim(p_account_id), '') = '' or coalesce(trim(p_key_hash), '') = '' then
    return query select false, 'invalid_key'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  select * into v_key
  from public.license_keys
  where key_hash = p_key_hash
  for update;

  if not found then
    return query select false, 'invalid_key'::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_key.status <> 'active' then
    return query select false, v_key.status::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
    return;
  end if;

  if v_key.expires_at is not null and v_key.expires_at <= now() then
    return query select false, 'expired'::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
    return;
  end if;

  select * into v_existing
  from public.license_activations
  where account_id = p_account_id and revoked_at is null
  limit 1;

  if found then
    if v_existing.license_id = v_key.id then
      return query select true, 'already_activated'::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
      return;
    end if;

    -- A revoked/disabled/expired license must not permanently trap the account.
    -- Keep the activation row while its key can still be re-enabled, but once the
    -- customer redeems a replacement key, retire the stale activation atomically.
    select * into v_existing_key
    from public.license_keys
    where id = v_existing.license_id;

    if found
       and v_existing_key.status = 'active'
       and (v_existing_key.expires_at is null or v_existing_key.expires_at > now()) then
      return query select false, 'account_has_license'::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
      return;
    end if;

    update public.license_activations
    set revoked_at = now()
    where id = v_existing.id and revoked_at is null;
  end if;

  select count(*)::integer into v_active_count
  from public.license_activations
  where license_id = v_key.id and revoked_at is null;

  if v_active_count >= v_key.max_accounts then
    return query select false, 'fully_activated'::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
    return;
  end if;

  insert into public.license_activations (license_id, account_id)
  values (v_key.id, p_account_id);

  update public.license_keys set updated_at = now() where id = v_key.id;

  return query select true, 'activated'::text, v_key.plan, v_key.key_prefix, v_key.expires_at;
end;
$$;

-- Stripe purchase fulfillment. Idempotent by checkout_session_id.
-- The server generates a random key, stores only its HMAC hash, then this function
-- creates the paid license and attaches it to the checkout's GiftGavel account.
create or replace function public.grant_giftgavel_paid_license(
  p_account_id text,
  p_key_hash text,
  p_key_prefix text,
  p_plan text,
  p_checkout_session_id text,
  p_customer_id text,
  p_payment_intent_id text,
  p_amount_total bigint,
  p_currency text,
  p_metadata jsonb
)
returns table (
  ok boolean,
  license_id uuid,
  code text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_license_id uuid;
  v_existing_activation public.license_activations%rowtype;
  v_existing_key public.license_keys%rowtype;
  v_assigned boolean := false;
begin
  if coalesce(trim(p_account_id), '') = '' or coalesce(trim(p_checkout_session_id), '') = '' then
    raise exception 'Missing account or checkout session.';
  end if;

  select id into v_license_id
  from public.license_keys
  where stripe_checkout_session_id = p_checkout_session_id
  for update;

  if found then
    return query select true, v_license_id, 'already_processed'::text;
    return;
  end if;

  insert into public.license_keys (
    key_hash, key_prefix, plan, status, max_accounts,
    purchase_source, stripe_checkout_session_id, stripe_customer_id,
    stripe_payment_intent_id, metadata
  ) values (
    p_key_hash, p_key_prefix, coalesce(nullif(trim(p_plan), ''), 'standard'), 'active', 1,
    'stripe', p_checkout_session_id, nullif(p_customer_id, ''),
    nullif(p_payment_intent_id, ''), coalesce(p_metadata, '{}'::jsonb)
  ) returning id into v_license_id;

  select * into v_existing_activation
  from public.license_activations
  where account_id = p_account_id and revoked_at is null
  limit 1;

  if found then
    select * into v_existing_key
    from public.license_keys
    where id = v_existing_activation.license_id;

    -- If the prior entitlement is no longer usable, retire that activation and
    -- attach this paid license. This lets refunded/revoked/expired customers buy again.
    if not found
       or v_existing_key.status <> 'active'
       or (v_existing_key.expires_at is not null and v_existing_key.expires_at <= now()) then
      update public.license_activations
      set revoked_at = now()
      where id = v_existing_activation.id and revoked_at is null;

      insert into public.license_activations (license_id, account_id, metadata)
      values (v_license_id, p_account_id, jsonb_build_object('source', 'stripe'));
      v_assigned := true;
    end if;
  else
    insert into public.license_activations (license_id, account_id, metadata)
    values (v_license_id, p_account_id, jsonb_build_object('source', 'stripe'));
    v_assigned := true;
  end if;

  insert into public.license_payments (
    provider, provider_event_id, checkout_session_id, account_id,
    license_id, status, amount_total, currency, metadata
  ) values (
    'stripe', nullif(coalesce(p_metadata->>'stripe_event_id',''), ''),
    p_checkout_session_id, p_account_id, v_license_id, 'paid',
    greatest(coalesce(p_amount_total,0),0), coalesce(nullif(trim(p_currency),''),'usd'),
    coalesce(p_metadata,'{}'::jsonb)
  ) on conflict (checkout_session_id) do nothing;

  if v_assigned then
    return query select true, v_license_id, 'activated'::text;
  else
    return query select true, v_license_id, 'created_unassigned_account_already_licensed'::text;
  end if;
end;
$$;

revoke all on function public.redeem_giftgavel_license(text, text) from public, anon, authenticated;
grant execute on function public.redeem_giftgavel_license(text, text) to service_role;

revoke all on function public.grant_giftgavel_paid_license(text,text,text,text,text,text,text,bigint,text,jsonb) from public, anon, authenticated;
grant execute on function public.grant_giftgavel_paid_license(text,text,text,text,text,text,text,bigint,text,jsonb) to service_role;
