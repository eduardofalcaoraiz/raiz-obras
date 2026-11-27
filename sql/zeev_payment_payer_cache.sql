begin;
create table if not exists public.zeev_payment_payer_cache (
  ticket_raiz bigint primary key,
  raw_fields jsonb not null check (jsonb_typeof(raw_fields) = 'array'),
  conferido_em timestamptz not null default now()
);
alter table public.zeev_payment_payer_cache enable row level security;
revoke all on public.zeev_payment_payer_cache from public, anon, authenticated;
grant select on public.zeev_payment_payer_cache to authenticated;
grant all on public.zeev_payment_payer_cache to service_role;
drop policy if exists zeev_payment_payer_cache_owner_read on public.zeev_payment_payer_cache;
create policy zeev_payment_payer_cache_owner_read on public.zeev_payment_payer_cache
  for select to authenticated using (public.real_estate_pending_owner());
notify pgrst, 'reload schema';
commit;
