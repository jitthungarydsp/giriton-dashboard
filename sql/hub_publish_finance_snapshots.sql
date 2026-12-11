-- Shared snapshot storage already used by DevTest and PWA.
-- Run settlement_courier_finance_snapshot.sql and hub_pwa_finance_period.sql first.
begin;
drop function if exists settlement.hub_publish_finance_snapshots(date,text,text,text,jsonb,boolean);
create or replace function settlement.hub_publish_finance_snapshots(
 p_period date,p_source text,p_phase text,p_actor text,p_rows jsonb,p_refresh boolean default false,p_courier text default null
) returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare
 v_config record;
 v_row jsonb; v_latest settlement.courier_finance_snapshot%rowtype;
 v_id uuid; v_fp text; v_version integer; v_count integer:=0; v_same integer:=0;
 v_courier text; v_action text;
begin
 if p_period<>date_trunc('month',p_period)::date or p_source not in ('excel','api','devtest')
   or p_phase not in ('hidden','original','settlement_only','settlement_and_tig') or nullif(trim(p_actor),'') is null
   or jsonb_typeof(p_rows)<>'array' then raise exception 'Érvénytelen publikálási adatok.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('hub_publish:'||p_period,0));
 if p_courier is not null then
  if p_courier!~'^[0-9]+$' then raise exception 'Érvénytelen futár.';end if;
  select period_start,source_mode,visibility_mode into v_config from settlement.hub_pwa_finance_courier where period_start=p_period and courier_id=p_courier for update;
 else
  select period_start,source_mode,visibility_mode into v_config from settlement.hub_pwa_finance_period where period_start=p_period for update;
 end if;
 if p_refresh and (v_config.period_start is null or v_config.source_mode<>p_source or v_config.visibility_mode<>p_phase or p_phase='hidden') then
  return jsonb_build_object('ok',true,'skipped',true);
 end if;
 if p_source<>'devtest' and p_phase<>'hidden' and jsonb_array_length(p_rows)=0 and (p_courier is not null or not exists(select 1 from settlement.hub_pwa_finance_courier where period_start=p_period)) then raise exception 'Nincs publikálható elszámolás.'; end if;
 for v_row in select value from jsonb_array_elements(p_rows) loop
  v_courier:=v_row->>'courier_id';
  if p_courier is not null and v_courier<>p_courier then raise exception 'Eltérő futár a publikálásban.';end if;
  if v_courier!~'^[0-9]+$' or v_row#>>'{metadata,payable_total}' is null or jsonb_typeof(v_row->'items')<>'array' then
   raise exception 'Hiányos elszámolás: %',v_courier;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||v_courier||':'||p_period,0));
  -- The workbench migration adds a ledger guard. An older in-flight refresh
  -- must not overwrite newly published manual items.
  if to_regprocedure('settlement.hub_validate_manual_publication(date,jsonb,boolean)') is not null then
   perform settlement.hub_validate_manual_publication(p_period,v_row,p_refresh);
  end if;
  select * into v_latest from settlement.courier_finance_snapshot
   where period_start=p_period and courier_id=v_courier order by version desc limit 1;
  v_fp:=md5(jsonb_build_object('items',v_row->'items','metadata',v_row->'metadata','mode',p_source)::text);
  if v_latest.source='hub_finance' and v_latest.fingerprint=v_fp then v_same:=v_same+1;continue;end if;
  -- Never silently rewrite an already paid month.
  if exists(select 1 from settlement.courier_monthly_closure where courier_id=v_courier and period_start=p_period and status='done')
    or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=v_courier and document_month=p_period and action_key='invoice_payment' and status='done') then
    if p_refresh then continue;else raise exception 'Lezárt elszámolás: %. Előbb nyisd vissza a kifizetést.',v_courier;end if;
  end if;
  v_id:=gen_random_uuid();v_version:=coalesce(v_latest.version,0)+1;
  insert into settlement.courier_finance_snapshot
   (id,period_start,courier_id,courier_name,version,source,calculation_mode,warehouse_label,session_id,fingerprint,metadata,previous_snapshot_id,previous_fingerprint,changed_from_previous,created_by)
  values(v_id,p_period,v_courier,v_row->>'courier_name',v_version,'hub_finance',case p_source when 'excel' then 'Excel' else 'API' end,'Összes',
   coalesce(v_row#>>'{metadata,session_id}',''),v_fp,v_row->'metadata',v_latest.id,v_latest.fingerprint,true,p_actor);
  insert into settlement.courier_finance_snapshot_item(snapshot_id,section,item_key,item_label,amount_value,amount_kind,display_order)
   select v_id,x.section,x.item_key,x.item_label,x.amount_value,x.amount_kind,x.display_order
   from jsonb_to_recordset(v_row->'items') as x(section text,item_key text,item_label text,amount_value numeric,amount_kind text,display_order integer);
  insert into settlement.courier_finance_snapshot_source(snapshot_id,source_key,source_table,payload,row_count)
   values(v_id,'hub_finance_row','public.hub_finance_workbook',v_row#>'{metadata,hub_row}',1);
  insert into settlement.courier_finance_snapshot_source(snapshot_id,source_key,source_table,payload,row_count)
   values(v_id,'card_drilldowns','public.hub_finance_workbook',coalesce(v_row#>'{metadata,card_drilldowns}','{}'::jsonb),1);

  -- Same five-step reset as the existing DevTest snapshot logic, in the same transaction.
  foreach v_action in array array['settlement','tig','invoice_submit','invoice_check','invoice_payment'] loop
   insert into public.peopleforce_card_statuses(courier_id,courier_name,document_month,action_key,status,status_note,updated_by,updated_at)
   values(v_courier,v_row->>'courier_name',p_period,v_action,'open',
    case when v_action='settlement' then 'Új pénzügyi snapshot érkezett ('||left(v_id::text,8)||'); az elszámolást ismét át kell tekinteni és el kell fogadni.'
    else 'Új elszámolási verzió miatt ismét az elszámolás elfogadására vár.' end,p_actor,now())
   on conflict(courier_id,document_month,action_key) do update set status=excluded.status,status_note=excluded.status_note,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
  end loop;
  delete from public.peopleforce_documents where courier_id::text=v_courier and document_month=p_period and document_type='tig'
   and coalesce(note,'') like '%Automatikus Teljesítés-összesítő generálás elszámolás elfogadása után.%'
   and coalesce(note,'') not ilike '%Folyamat azonosító:%';
  v_count:=v_count+1;
 end loop;
 if not p_refresh and p_courier is not null then
  insert into settlement.hub_pwa_finance_courier(period_start,courier_id,source_mode,visibility_mode,updated_by,updated_at)
   values(p_period,p_courier,p_source,p_phase,p_actor,now()) on conflict(period_start,courier_id) do update
   set source_mode=excluded.source_mode,visibility_mode=excluded.visibility_mode,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 elsif not p_refresh then
  insert into settlement.hub_pwa_finance_period(period_start,source_mode,visibility_mode,updated_by,updated_at)
   values(p_period,p_source,p_phase,p_actor,now()) on conflict(period_start) do update
   set source_mode=excluded.source_mode,visibility_mode=excluded.visibility_mode,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 end if;
 return jsonb_build_object('ok',true,'saved',v_count,'unchanged',v_same);
end;
$$;
revoke all on function settlement.hub_publish_finance_snapshots(date,text,text,text,jsonb,boolean,text) from public,anon,authenticated;
grant execute on function settlement.hub_publish_finance_snapshots(date,text,text,text,jsonb,boolean,text) to service_role;
notify pgrst,'reload schema';
commit;
