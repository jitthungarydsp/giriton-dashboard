create table if not exists public.hub_courier_tax_check (
  courier_id text primary key,
  tax_number text not null,
  status text not null check (status in ('valid','invalid','unknown')),
  checked_at timestamptz not null default now()
);
alter table public.hub_courier_tax_check enable row level security;
revoke all on public.hub_courier_tax_check from anon, authenticated;
grant select, insert, update, delete on public.hub_courier_tax_check to service_role;
