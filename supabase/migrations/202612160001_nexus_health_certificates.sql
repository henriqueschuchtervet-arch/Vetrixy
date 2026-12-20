-- Apply in Supabase SQL Editor or through the project's migration pipeline.
begin;
create table if not exists public.nexus_health_certificates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 60000)
);
create index if not exists nexus_health_certificates_owner_created
  on public.nexus_health_certificates(user_id, created_at desc);
alter table public.nexus_health_certificates enable row level security;
create or replace function private.nexus_approved_vet()
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists(select 1 from public.veterinarios v
    where v.user_id = auth.uid() and v.aprovado is true);
$$;
revoke all on function private.nexus_approved_vet() from public;
grant execute on function private.nexus_approved_vet() to authenticated;
create or replace function private.nexus_health_certificate_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare professional record;
begin
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception 'Unauthorized';
  end if;
  select nome, crmv into professional from public.veterinarios
    where user_id = auth.uid() and aprovado is true limit 1;
  if not found or coalesce(professional.nome,'') = '' or coalesce(professional.crmv,'') = '' then
    raise exception 'Approved professional with CRMV required';
  end if;
  if coalesce(new.payload->>'examConfirmed','') <> 'on'
    or coalesce(new.payload->>'review','') <> 'on'
    or coalesce(new.payload->>'animalName','') = ''
    or coalesce(new.payload->>'ownerName','') = ''
    or coalesce(new.payload->>'examDate','') = ''
    or coalesce(new.payload->>'conclusion','') = ''
    or coalesce(new.payload->>'conclusionEn','') = '' then
    raise exception 'Clinical confirmation and required fields missing';
  end if;
  new.id := gen_random_uuid();
  new.created_at := now();
  new.payload := jsonb_set(new.payload, '{vetName}', to_jsonb(professional.nome::text));
  new.payload := jsonb_set(new.payload, '{registration}', to_jsonb(professional.crmv::text));
  return new;
end;
$$;
revoke all on function private.nexus_health_certificate_guard() from public;
drop trigger if exists nexus_health_certificate_guard on public.nexus_health_certificates;
create trigger nexus_health_certificate_guard before insert on public.nexus_health_certificates
  for each row execute function private.nexus_health_certificate_guard();
revoke all on public.nexus_health_certificates from anon, authenticated;
grant select, insert on public.nexus_health_certificates to authenticated;
drop policy if exists nexus_health_read on public.nexus_health_certificates;
create policy nexus_health_read on public.nexus_health_certificates for select to authenticated
  using (user_id = auth.uid() and private.nexus_approved_vet());
drop policy if exists nexus_health_insert on public.nexus_health_certificates;
create policy nexus_health_insert on public.nexus_health_certificates for insert to authenticated
  with check (user_id = auth.uid() and private.nexus_approved_vet());
commit;

-- Private storage for externally signed PDFs. The signature is checked externally.
begin;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nexus-health-signed','nexus-health-signed',false,10485760,array['application/pdf'])
on conflict (id) do nothing;
create or replace function private.nexus_can_access_health_pdf(object_name text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.nexus_approved_vet() and exists (
    select 1 from public.nexus_health_certificates c
    where c.user_id = auth.uid() and object_name = auth.uid()::text || '/' || c.id::text || '.pdf'
  );
$$;
revoke all on function private.nexus_can_access_health_pdf(text) from public;
grant execute on function private.nexus_can_access_health_pdf(text) to authenticated;
drop policy if exists nexus_health_pdf_insert on storage.objects;
create policy nexus_health_pdf_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'nexus-health-signed' and private.nexus_can_access_health_pdf(name));
drop policy if exists nexus_health_pdf_read on storage.objects;
create policy nexus_health_pdf_read on storage.objects for select to authenticated
  using (bucket_id = 'nexus-health-signed' and private.nexus_can_access_health_pdf(name));
commit;
