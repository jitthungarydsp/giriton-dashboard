create table if not exists public.hub_invoice_template (
  id uuid primary key,
  name text not null,
  block_name text not null,
  lines jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text not null
);
alter table public.hub_invoice_template add column if not exists block_name text not null default '';
alter table public.hub_invoice_template enable row level security;
revoke all on public.hub_invoice_template from anon, authenticated;
grant select, insert, update, delete on public.hub_invoice_template to service_role;
