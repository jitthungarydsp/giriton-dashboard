-- Only events explicitly marked as originating in Hub/PWA are queued. No backfill.
begin;
create table if not exists settlement.hub_courier_email_outbox (
 id uuid primary key default gen_random_uuid(), event_key text not null unique,
 courier_id text not null, courier_name text not null default '', template_key text not null,
 actor text not null, variables jsonb not null default '{}'::jsonb,
 state text not null default 'pending' check(state in ('pending','sending','sent','uncertain','skipped')),
 created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz, error_type text not null default ''
);
alter table settlement.hub_courier_email_outbox enable row level security;
revoke all on settlement.hub_courier_email_outbox from public,anon,authenticated;
grant select,insert,update on settlement.hub_courier_email_outbox to service_role;
create or replace function settlement.hub_queue_complaint_response() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.responded_by like 'hub-email:%' and nullif(trim(new.admin_response),'') is not null
 and (new.responded_at is distinct from old.responded_at or new.admin_response is distinct from old.admin_response) then
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('complaint:'||new.id::text||':'||new.responded_at::text,new.courier_id::text,coalesce(new.courier_name,''),'complaint_response',substr(new.responded_by,11),
   jsonb_build_object('month',to_char(new.document_month,'YYYY-MM'),'admin_message',new.admin_response)) on conflict(event_key) do nothing;
 end if;
 return new;
end; $$;
drop trigger if exists hub_queue_complaint_response on public.peopleforce_complaints;
create trigger hub_queue_complaint_response after update on public.peopleforce_complaints for each row execute function settlement.hub_queue_complaint_response();
create or replace function settlement.hub_queue_payment_closed() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.status='done' and new.closed_by like 'hub-email:%' and (tg_op='INSERT' or old.status is distinct from 'done') then
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('payment:'||new.id::text||':'||new.closed_at::text,new.courier_id,new.courier_name,'invoice_paid',substr(new.closed_by,11),
   jsonb_build_object('month',to_char(new.period_start,'YYYY-MM'),'invoice_number',coalesce(new.invoice_number,''),
    'payment_recipient_name',coalesce(nullif(new.recipient_name,''),new.courier_name),'amount_huf',to_char(new.payable_huf,'FM999G999G999G999')||' Ft',
    'payment_date',to_char(new.closed_at at time zone 'Europe/Budapest','YYYY-MM-DD'))) on conflict(event_key) do nothing;
 end if;
 return new;
end; $$;
drop trigger if exists hub_queue_payment_closed on settlement.courier_monthly_closure;
create trigger hub_queue_payment_closed after insert or update on settlement.courier_monthly_closure for each row execute function settlement.hub_queue_payment_closed();
create or replace function settlement.hub_queue_snapshot_published() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.source='hub_finance' and new.created_by like 'hub-email:%' then
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('snapshot:'||new.id::text,new.courier_id,coalesce(new.courier_name,''),
   case when new.previous_snapshot_id is null then 'new_settlement' else 'finance_snapshot_updated' end,
   substr(new.created_by,11),jsonb_build_object('month',to_char(new.period_start,'YYYY-MM'))) on conflict(event_key) do nothing;
 end if;
 return new;
end; $$;
drop trigger if exists hub_queue_snapshot_published on settlement.courier_finance_snapshot;
create trigger hub_queue_snapshot_published after insert on settlement.courier_finance_snapshot for each row execute function settlement.hub_queue_snapshot_published();
create or replace function settlement.claim_hub_courier_email() returns setof settlement.hub_courier_email_outbox
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 update settlement.hub_courier_email_outbox set state='uncertain',finished_at=now(),error_type='worker_interrupted'
 where state='sending' and started_at < now() - interval '10 minutes';
 return query update settlement.hub_courier_email_outbox set state='sending',started_at=now()
 where id=(select q.id from settlement.hub_courier_email_outbox q where q.state='pending' order by q.created_at for update skip locked limit 1)
 returning *;
end; $$;
revoke all on function settlement.claim_hub_courier_email() from public,anon,authenticated;
grant execute on function settlement.claim_hub_courier_email() to service_role;
create or replace function settlement.hub_enqueue_status_emails(p_batch uuid,p_actor text,p_template text,p_rows jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog as $$
declare r jsonb; inserted integer := 0; n integer;
begin
 if p_batch is null or nullif(trim(p_actor),'') is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>500
 or p_template not in ('status_settlement_missing','status_settlement_acceptance_waiting','status_tig_missing','status_tig_acceptance_waiting','status_invoice_upload_waiting','status_invoice_check_waiting','status_complaint_open','status_salary_advance_open','status_payment_waiting','status_paid','free_text') then raise exception 'Érvénytelen e-mail-kérés.'; end if;
 for r in select * from jsonb_array_elements(p_rows) loop
  if coalesce(r->>'courier_id','') !~ '^\d{1,12}$' then raise exception 'Hibás futárazonosító.'; end if;
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('manual:'||p_batch::text||':'||(r->>'courier_id'),r->>'courier_id',coalesce(r->>'courier_name',''),p_template,p_actor,coalesce(r->'variables','{}'::jsonb)) on conflict(event_key) do nothing;
  get diagnostics n = row_count;inserted:=inserted+n;
 end loop;
 return inserted;
end; $$;
revoke all on function settlement.hub_enqueue_status_emails(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function settlement.hub_enqueue_status_emails(uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
