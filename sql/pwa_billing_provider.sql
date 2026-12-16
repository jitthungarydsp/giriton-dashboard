create table if not exists public.pwa_billing_provider (
  courier_id text primary key,
  provider text not null check (provider in ('manual', 'billingo')),
  encrypted_api_key text,
  updated_at timestamptz not null default now()
);
alter table public.pwa_billing_provider enable row level security;
revoke all on public.pwa_billing_provider from anon, authenticated;
grant select, insert, update, delete on public.pwa_billing_provider to service_role;
