  -- Stores explicitly supplied invoice numbers for PDFs in the Hub archive.
  -- No historical values are inferred from filenames.
  begin;
  create table if not exists public.hub_expense_invoice_metadata (
    courier_id text not null,
    period_start date not null,
    storage_file text not null,
    invoice_number text not null check (length(trim(invoice_number)) between 1 and 120),
    updated_by text not null,
    updated_at timestamptz not null default now(),
    primary key (courier_id,period_start,storage_file)
  );
  alter table public.hub_expense_invoice_metadata enable row level security;
  revoke all on public.hub_expense_invoice_metadata from public,anon,authenticated;
  grant select,insert,update on public.hub_expense_invoice_metadata to service_role;
  notify pgrst,'reload schema';
  commit;
  -- A reviewed notice is staged before the transactional payment closure.
  create table if not exists settlement.hub_payment_notice_stage (
   courier_id text not null, period_start date not null, snapshot_id uuid not null,
   payload jsonb not null, created_at timestamptz not null default now(),
   primary key(courier_id,period_start,snapshot_id)
  );
  alter table settlement.hub_payment_notice_stage enable row level security;
  revoke all on settlement.hub_payment_notice_stage from public,anon,authenticated;
  grant select,insert,update on settlement.hub_payment_notice_stage to service_role;
  create or replace function settlement.hub_queue_payment_closed() returns trigger
  language plpgsql security invoker set search_path=pg_catalog as $$
  declare notice jsonb;
  begin
   if new.status='done' and new.closed_by like 'hub-email:%' and (tg_op='INSERT' or old.status is distinct from 'done') then
    select payload into notice from settlement.hub_payment_notice_stage
     where courier_id=new.courier_id and period_start=new.period_start and snapshot_id=(new.snapshot->>'finance_snapshot_id')::uuid;
    if notice is null then raise exception 'Hiányzik az ellenőrzött kifizetési értesítő.'; end if;
    insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
     values('payment:'||new.id::text||':'||new.closed_at::text,new.courier_id,new.courier_name,'invoice_paid',substr(new.closed_by,11),
      notice || jsonb_build_object('payment_date',to_char(new.closed_at at time zone 'Europe/Budapest','YYYY-MM-DD')))
     on conflict(event_key) do nothing;
   end if;
   return new;
  end; $$;
  notify pgrst,'reload schema';
