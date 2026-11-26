-- Estado mínimo do checkout. Não armazena dados do tutor nem informações clínicas.
create table if not exists public.asaas_checkouts (
  id uuid primary key default gen_random_uuid(),
  external_reference uuid not null unique,
  asaas_checkout_id text unique,
  checkout_url text,
  amount numeric(10,2) not null default 49.90 check (amount = 49.90),
  status text not null default 'creating'
    check (status in ('creating','pending','paid','canceled','expired','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists asaas_checkouts_status_created_idx
  on public.asaas_checkouts (status, created_at desc);

create table if not exists public.asaas_webhook_events (
  event_id text primary key,
  event_type text not null,
  checkout_id text not null,
  received_at timestamptz not null default now()
);

create table if not exists public.asaas_checkout_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index if not exists asaas_checkout_attempts_ip_created_idx
  on public.asaas_checkout_attempts (ip_hash, created_at desc);

alter table public.asaas_checkouts enable row level security;
alter table public.asaas_webhook_events enable row level security;
alter table public.asaas_checkout_attempts enable row level security;

revoke all on public.asaas_checkouts from public, anon, authenticated;
revoke all on public.asaas_webhook_events from public, anon, authenticated;
revoke all on public.asaas_checkout_attempts from public, anon, authenticated;
grant all on public.asaas_checkouts to service_role;
grant all on public.asaas_webhook_events to service_role;
grant all on public.asaas_checkout_attempts to service_role;
revoke all on sequence public.asaas_checkout_attempts_id_seq from public, anon, authenticated;
grant usage, select on sequence public.asaas_checkout_attempts_id_seq to service_role;

create or replace function public.reserve_asaas_checkout_attempt(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid fingerprint';
  end if;

  delete from public.asaas_checkout_attempts
  where created_at < now() - interval '24 hours';

  select count(*) into v_count
  from public.asaas_checkout_attempts
  where ip_hash = p_ip_hash
    and created_at >= now() - interval '1 hour';

  if v_count >= 5 then
    return false;
  end if;

  insert into public.asaas_checkout_attempts (ip_hash) values (p_ip_hash);
  return true;
end;
$$;

revoke all on function public.reserve_asaas_checkout_attempt(text) from public, anon, authenticated;
grant execute on function public.reserve_asaas_checkout_attempt(text) to service_role;

create or replace function public.process_asaas_checkout_event(
  p_event_id text,
  p_event_type text,
  p_checkout_id text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_event_id is null or length(p_event_id) not between 1 and 255
     or p_checkout_id is null or length(p_checkout_id) not between 1 and 200 then
    raise exception 'invalid event';
  end if;
  if p_event_type not in ('CHECKOUT_CREATED','CHECKOUT_PAID','CHECKOUT_CANCELED','CHECKOUT_EXPIRED') then
    return 'ignored';
  end if;
  if exists (select 1 from public.asaas_webhook_events where event_id = p_event_id) then
    return 'duplicate';
  end if;

  update public.asaas_checkouts
  set status = case
        when p_event_type = 'CHECKOUT_PAID' then 'paid'
        when status in ('paid','canceled','expired') then status
        when p_event_type = 'CHECKOUT_CANCELED' then 'canceled'
        when p_event_type = 'CHECKOUT_EXPIRED' then 'expired'
        else 'pending'
      end,
      paid_at = case
        when p_event_type = 'CHECKOUT_PAID' then coalesce(paid_at, now())
        else paid_at
      end,
      updated_at = now()
  where asaas_checkout_id = p_checkout_id;

  if not found then
    return 'checkout_not_found';
  end if;

  insert into public.asaas_webhook_events (event_id, event_type, checkout_id)
  values (p_event_id, p_event_type, p_checkout_id)
  on conflict (event_id) do nothing;
  return 'processed';
end;
$$;

revoke all on function public.process_asaas_checkout_event(text,text,text) from public, anon, authenticated;
grant execute on function public.process_asaas_checkout_event(text,text,text) to service_role;

