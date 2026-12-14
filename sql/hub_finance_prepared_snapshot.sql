begin;
create table if not exists settlement.hub_finance_prepared_snapshot (
 id uuid primary key default gen_random_uuid(),period_start date not null,courier_id text not null,
 source_mode text not null check(source_mode in ('excel','api')),fingerprint text not null,
 snapshot_row jsonb not null,created_by text not null,created_at timestamptz not null default now()
);
create index if not exists hub_finance_prepared_lookup on settlement.hub_finance_prepared_snapshot(period_start,courier_id,created_at desc,id desc);
alter table settlement.hub_finance_prepared_snapshot enable row level security;
revoke all on settlement.hub_finance_prepared_snapshot from public,anon,authenticated;
grant select,insert on settlement.hub_finance_prepared_snapshot to service_role;
create or replace function settlement.hub_prepare_finance_snapshot(p_period date,p_courier text,p_source text,p_actor text,p_row jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare v_latest settlement.hub_finance_prepared_snapshot%rowtype;v_id uuid;v_fp text;
begin
 if p_period is null or p_period<>date_trunc('month',p_period)::date or p_courier is null or p_courier !~ '^[0-9]{1,12}$' or p_source is null or p_source not in ('excel','api') or nullif(trim(p_actor),'') is null or p_row->>'courier_id' is distinct from p_courier or p_row#>>'{metadata,payable_total}' is null or jsonb_typeof(p_row->'items') is distinct from 'array' then raise exception 'Hiányos snapshot adatok.';end if;
 perform pg_advisory_xact_lock(hashtextextended('hub_publish:'||p_period,0));
 perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||p_period,0));
 if exists(select 1 from settlement.hub_finance_draft where period_start=p_period and courier_id=p_courier) then raise exception 'Szerkesztett munkapéldány vár mentésre vagy elvetésre.';end if;
 if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=p_period and status='done') or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=p_period and action_key='invoice_payment' and status='done') then raise exception 'A kifizetés már lezárt.';end if;
 perform settlement.hub_validate_manual_publication(p_period,p_row,true);
 v_fp:=md5(jsonb_build_object('source',p_source,'row',p_row)::text);
 select * into v_latest from settlement.hub_finance_prepared_snapshot where period_start=p_period and courier_id=p_courier order by created_at desc,id desc limit 1;
 if v_latest.fingerprint=v_fp then return jsonb_build_object('saved',0,'unchanged',1,'id',v_latest.id);end if;
 insert into settlement.hub_finance_prepared_snapshot(period_start,courier_id,source_mode,fingerprint,snapshot_row,created_by)
 values(p_period,p_courier,p_source,v_fp,p_row,p_actor) returning id into v_id;
 return jsonb_build_object('saved',1,'unchanged',0,'id',v_id);
end;$$;
revoke all on function settlement.hub_prepare_finance_snapshot(date,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function settlement.hub_prepare_finance_snapshot(date,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
