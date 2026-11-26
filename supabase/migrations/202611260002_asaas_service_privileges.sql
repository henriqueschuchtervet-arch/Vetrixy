-- Restaura explicitamente apenas os acessos de backend necessários ao checkout.
grant all on public.asaas_checkouts to service_role;
grant all on public.asaas_webhook_events to service_role;
grant all on public.asaas_checkout_attempts to service_role;
grant usage, select on sequence public.asaas_checkout_attempts_id_seq to service_role;

revoke all on public.asaas_checkouts from public, anon, authenticated;
revoke all on public.asaas_webhook_events from public, anon, authenticated;
revoke all on public.asaas_checkout_attempts from public, anon, authenticated;
revoke all on sequence public.asaas_checkout_attempts_id_seq from public, anon, authenticated;

