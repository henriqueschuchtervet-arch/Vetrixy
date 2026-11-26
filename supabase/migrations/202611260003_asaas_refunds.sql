-- Liga checkout pago ao registro da triagem e registra execução do atendimento/estorno.
alter table public.asaas_checkouts
  add column if not exists request_id uuid unique references public.solicitacoes_atendimento(id) on delete restrict,
  add column if not exists asaas_payment_id text unique,
  add column if not exists service_status text not null default 'scheduled'
    check (service_status in ('scheduled','completed','not_attended')),
  add column if not exists service_marked_by uuid references auth.users(id),
  add column if not exists service_marked_at timestamptz,
  add column if not exists refund_status text not null default 'not_requested'
    check (refund_status in ('not_requested','processing','requested','refunded','failed','manual_review')),
  add column if not exists refund_requested_at timestamptz,
  add column if not exists refund_completed_at timestamptz,
  add column if not exists refund_error_code text;

alter table public.asaas_webhook_events
  add column if not exists payment_id text;

revoke all on public.asaas_checkouts from public, anon, authenticated;
grant all on public.asaas_checkouts to service_role;
revoke all on public.asaas_webhook_events from public, anon, authenticated;
grant all on public.asaas_webhook_events to service_role;

create or replace function public.submit_asaas_paid_intake(
  p_reference uuid,
  p_intake jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_status text;
  v_request_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_reference is null or jsonb_typeof(p_intake) <> 'object' then
    raise exception 'invalid intake';
  end if;

  select status, request_id
    into v_status, v_request_id
    from public.asaas_checkouts
   where external_reference = p_reference
   for update;

  if not found or v_status <> 'paid' then
    raise exception 'payment not confirmed';
  end if;
  if v_request_id is not null then
    return v_request_id;
  end if;

  insert into public.solicitacoes_atendimento (
    status, fluxo, data_preferida, horario_preferido, tipo_atendimento,
    tutor_nome, tutor_telefone, pet_nome, pet_especie, pet_raca, pet_idade,
    pet_peso, motivo, rpvar_status, rpvar_verified
  ) values (
    'recebida',
    'agendado',
    nullif(left(trim(coalesce(p_intake->>'data_preferida','')), 40), ''),
    nullif(left(trim(coalesce(p_intake->>'horario_preferido','')), 20), ''),
    nullif(left(trim(coalesce(p_intake->>'tipo_atendimento','')), 120), ''),
    left(trim(coalesce(p_intake->>'tutor_nome','')), 160),
    left(trim(coalesce(p_intake->>'tutor_telefone','')), 30),
    left(coalesce(nullif(trim(p_intake->>'pet_nome'), ''), 'Não informado'), 120),
    left(coalesce(nullif(trim(p_intake->>'pet_especie'), ''), 'Não informada'), 120),
    nullif(left(trim(coalesce(p_intake->>'pet_raca','')), 160), ''),
    nullif(left(trim(coalesce(p_intake->>'pet_idade','')), 80), ''),
    nullif(left(trim(coalesce(p_intake->>'pet_peso','')), 80), ''),
    left(coalesce(nullif(trim(p_intake->>'motivo'), ''), 'Motivo não informado'), 5000),
    'nao_informada',
    false
  )
  returning id into v_request_id;

  update public.asaas_checkouts
     set request_id = v_request_id, updated_at = now()
   where external_reference = p_reference;

  return v_request_id;
end;
$$;

revoke all on function public.submit_asaas_paid_intake(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.submit_asaas_paid_intake(uuid,jsonb) to service_role;

create or replace function public.mark_asaas_checkout_not_attended(
  p_reference uuid,
  p_user_id uuid,
  p_payment_id text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_reference is null or p_user_id is null or p_payment_id is null or length(p_payment_id) not between 1 and 100 then
    raise exception 'invalid refund request';
  end if;

  update public.asaas_checkouts
     set service_status = 'not_attended',
         service_marked_by = p_user_id,
         service_marked_at = now(),
         asaas_payment_id = p_payment_id,
         refund_status = 'processing',
         refund_requested_at = now(),
         refund_error_code = null,
         updated_at = now()
   where external_reference = p_reference
     and status = 'paid'
     and request_id is not null
     and (
       (service_status = 'scheduled' and refund_status = 'not_requested')
       or (service_status = 'not_attended' and refund_status = 'failed')
     );

  if found then return 'claimed'; end if;
  return 'not_eligible';
end;
$$;

revoke all on function public.mark_asaas_checkout_not_attended(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.mark_asaas_checkout_not_attended(uuid,uuid,text) to service_role;

create or replace function public.mark_asaas_checkout_manual_review(
  p_reference uuid,
  p_user_id uuid,
  p_payment_id text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;

  update public.asaas_checkouts
     set service_status = 'not_attended',
         service_marked_by = p_user_id,
         service_marked_at = now(),
         asaas_payment_id = p_payment_id,
         refund_status = 'manual_review',
         refund_error_code = 'existing_refund_or_payment_state',
         updated_at = now()
   where external_reference = p_reference
     and status = 'paid'
     and request_id is not null
     and service_status = 'scheduled'
     and refund_status = 'not_requested';

  if found then return 'review_required'; end if;
  return 'not_eligible';
end;
$$;

revoke all on function public.mark_asaas_checkout_manual_review(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.mark_asaas_checkout_manual_review(uuid,uuid,text) to service_role;

create or replace function public.set_asaas_refund_state(
  p_reference uuid,
  p_status text,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_status not in ('requested','failed') then
    raise exception 'invalid refund state';
  end if;

  update public.asaas_checkouts
     set refund_status = p_status,
         refund_error_code = case when p_status = 'failed' then left(coalesce(p_error_code,'asaas_error'), 80) else null end,
         updated_at = now()
   where external_reference = p_reference
     and refund_status = 'processing';
  return found;
end;
$$;

revoke all on function public.set_asaas_refund_state(uuid,text,text) from public, anon, authenticated;
grant execute on function public.set_asaas_refund_state(uuid,text,text) to service_role;

create or replace function public.process_asaas_payment_refund_event(
  p_event_id text,
  p_event_type text,
  p_payment_id text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_checkout_id text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;
  if p_event_id is null or length(p_event_id) not between 1 and 255
     or p_payment_id is null or length(p_payment_id) not between 1 and 100 then
    raise exception 'invalid event';
  end if;
  if p_event_type not in ('PAYMENT_REFUND_IN_PROGRESS','PAYMENT_REFUNDED','PAYMENT_PARTIALLY_REFUNDED','PAYMENT_REFUND_DENIED') then
    return 'ignored';
  end if;
  if exists (select 1 from public.asaas_webhook_events where event_id = p_event_id) then
    return 'duplicate';
  end if;

  select asaas_checkout_id into v_checkout_id
    from public.asaas_checkouts
   where asaas_payment_id = p_payment_id;
  if not found or v_checkout_id is null then
    return 'payment_not_found';
  end if;

  update public.asaas_checkouts
     set refund_status = case p_event_type
           when 'PAYMENT_REFUNDED' then 'refunded'
           when 'PAYMENT_PARTIALLY_REFUNDED' then 'manual_review'
           when 'PAYMENT_REFUND_DENIED' then 'failed'
           else 'processing'
         end,
         refund_completed_at = case when p_event_type = 'PAYMENT_REFUNDED' then coalesce(refund_completed_at, now()) else refund_completed_at end,
         refund_error_code = case
           when p_event_type = 'PAYMENT_PARTIALLY_REFUNDED' then 'partial_refund_requires_review'
           when p_event_type = 'PAYMENT_REFUND_DENIED' then 'asaas_refund_denied'
           else null
         end,
         updated_at = now()
   where asaas_payment_id = p_payment_id;

  insert into public.asaas_webhook_events (event_id, event_type, checkout_id, payment_id)
  values (p_event_id, p_event_type, v_checkout_id, p_payment_id)
  on conflict (event_id) do nothing;

  return 'processed';
end;
$$;

revoke all on function public.process_asaas_payment_refund_event(text,text,text) from public, anon, authenticated;
grant execute on function public.process_asaas_payment_refund_event(text,text,text) to service_role;

