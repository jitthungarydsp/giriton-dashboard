-- A reservation is permanent until an operator reconciles it with Billingo.
-- Keeping an uncertain reservation prevents a timeout from issuing twice.
create table if not exists public.hub_billingo_issuance (
  courier_id text not null,
  period_start date not null,
  template_id uuid not null references public.hub_invoice_template(id),
  snapshot_id uuid not null,
  state text not null check (state in ('reserved', 'uncertain', 'issued', 'archived')),
  billingo_document_id bigint,
  requested_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (courier_id, period_start, template_id),
  check ((state not in ('issued', 'archived')) or billingo_document_id is not null)
);
alter table public.hub_billingo_issuance enable row level security;
revoke all on public.hub_billingo_issuance from anon, authenticated;
grant select, insert, update on public.hub_billingo_issuance to service_role;
