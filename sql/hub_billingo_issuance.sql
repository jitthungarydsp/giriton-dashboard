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

create table if not exists public.hub_billingo_issuance_history (
  history_id bigint generated always as identity primary key,
  courier_id text not null,
  period_start date not null,
  template_id uuid not null,
  snapshot_id uuid not null,
  state text not null,
  billingo_document_id bigint not null,
  requested_by text not null,
  created_at timestamptz not null,
  archived_at timestamptz not null default now(),
  archived_by text not null
);
alter table public.hub_billingo_issuance_history enable row level security;
revoke all on public.hub_billingo_issuance_history from anon, authenticated;
grant select, insert on public.hub_billingo_issuance_history to service_role;

create or replace function public.hub_billingo_allow_new_invoice(p_courier text, p_period date, p_template uuid, p_document bigint, p_actor text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare existing public.hub_billingo_issuance%rowtype;
begin
  select * into existing from public.hub_billingo_issuance
    where courier_id=p_courier and period_start=p_period and template_id=p_template for update;
  if not found or existing.state not in ('issued','archived') or existing.billingo_document_id is distinct from p_document then return false; end if;
  insert into public.hub_billingo_issuance_history(courier_id,period_start,template_id,snapshot_id,state,billingo_document_id,requested_by,created_at,archived_by)
    values(existing.courier_id,existing.period_start,existing.template_id,existing.snapshot_id,existing.state,existing.billingo_document_id,existing.requested_by,existing.created_at,left(p_actor,100));
  delete from public.hub_billingo_issuance where courier_id=p_courier and period_start=p_period and template_id=p_template;
  return true;
end $$;
revoke all on function public.hub_billingo_allow_new_invoice(text,date,uuid,bigint,text) from public, anon, authenticated;
grant execute on function public.hub_billingo_allow_new_invoice(text,date,uuid,bigint,text) to service_role;
