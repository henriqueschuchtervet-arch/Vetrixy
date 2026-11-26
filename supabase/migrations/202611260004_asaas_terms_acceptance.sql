-- Guarda a versão das condições de pagamento aceita antes de abrir o checkout.
-- Datas antigas ficam nulas; não são convertidas em aceite retroativo.
alter table public.asaas_checkouts
  add column if not exists terms_version text,
  add column if not exists terms_accepted_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.asaas_checkouts'::regclass
       and conname = 'asaas_checkouts_terms_acceptance_pair_check'
  ) then
    alter table public.asaas_checkouts
      add constraint asaas_checkouts_terms_acceptance_pair_check
      check (
        (terms_version is null and terms_accepted_at is null)
        or (terms_version is not null and terms_accepted_at is not null)
      );
  end if;
end;
$$;

comment on column public.asaas_checkouts.terms_version is
  'Version of the prepayment/refund terms accepted before creating this Asaas checkout.';
comment on column public.asaas_checkouts.terms_accepted_at is
  'Server timestamp recording the accepted prepayment/refund terms.';

