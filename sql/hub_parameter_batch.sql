-- Atomic parameter changes and durable recalculation progress. Installation publishes nothing.
begin;
create table if not exists settlement.hub_parameter_recalculation (
 id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),created_by text not null,
 changes jsonb not null,session_status text not null default 'pending',hub_status text not null default 'pending',
 session_started_at timestamptz,hub_started_at timestamptz,session_finished_at timestamptz,hub_finished_at timestamptz,
 session_error text,hub_error text,
 hub_completed_periods jsonb not null default '[]',
 check(session_status in ('pending','running','done','error')),check(hub_status in ('pending','running','done','error'))
);
alter table settlement.hub_parameter_recalculation enable row level security;
revoke all on settlement.hub_parameter_recalculation from anon,authenticated;
grant select,insert,update on settlement.hub_parameter_recalculation to service_role;
create or replace function settlement.hub_save_parameter_batch(p_changes jsonb,p_actor text,p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare change jsonb;old_row jsonb;new_row jsonb;v_table text;field text;assignments text;v_changes jsonb:='[]';v_existing settlement.hub_parameter_recalculation%rowtype;
begin
 if nullif(trim(p_actor),'') is null or p_request_id is null or jsonb_typeof(p_changes)<>'array' or jsonb_array_length(p_changes) not between 1 and 200 then raise exception 'Érvénytelen paramétermentés.';end if;
 perform pg_advisory_xact_lock(hashtextextended('hub_parameter_batch',0));
 select * into v_existing from settlement.hub_parameter_recalculation where id=p_request_id;
 if found then
  if v_existing.created_by<>p_actor or (select jsonb_agg(x->'request') from jsonb_array_elements(v_existing.changes) x) is distinct from p_changes then raise exception 'Eltérő kérésazonosító.';end if;
  return jsonb_build_object('ok',true,'jobId',p_request_id,'saved',jsonb_array_length(p_changes),'unchanged',true);
 end if;
 if (select count(*) from (select distinct x->>'table',x->>'id' from jsonb_array_elements(p_changes) x) q)<>jsonb_array_length(p_changes) then raise exception 'Ismétlődő paramétersor.';end if;
 for change in select value from jsonb_array_elements(p_changes) loop
  v_table:=case change->>'table' when 'vehicle' then 'cfg_jitt_vehicle_rates' when 'base' then 'cfg_jitt_base_rates' when 'delay' then 'cfg_jitt_delay_bonus_rules' when 'compliance' then 'cfg_jitt_compliance_bonus_rules' when 'days' then 'cfg_jitt_day_definitions' when 'rating' then 'cfg_jitt_customer_rating_rules' when 'periodic' then 'cfg_jitt_periodic_fees' end;
  if v_table is null or jsonb_typeof(change->'values')<>'object' then raise exception 'Ismeretlen paramétertábla.';end if;
  execute format('select to_jsonb(t) from settlement.%I t where id=$1 and deleted_at is null for update',v_table) into old_row using (change->>'id')::uuid;
  if old_row is null or (old_row->>'updated_at')::timestamptz is distinct from (change->>'expected_updated_at')::timestamptz then raise exception 'A paramétert közben módosították. Töltsd újra a listát.';end if;
  assignments:='';
  for field in select jsonb_object_keys(change->'values') loop
   if field not in ('valid_from','valid_to','priority','is_active','note','courier_amount_huf','company_amount_huf','base_amount_huf','vehicle_fee_huf','threshold_min','threshold_max','threshold_min_inclusive','threshold_max_inclusive','rating_min_percent','rating_max_percent') or not old_row ? field then raise exception 'Nem szerkeszthető paramétermező.';end if;
   assignments:=assignments||format('%I=(jsonb_populate_record(null::settlement.%I,$2)).%I,',field,v_table,field);
  end loop;
  if assignments='' then raise exception 'Nincs módosított mező.';end if;
  execute format('update settlement.%I set %s updated_by=$3,updated_at=clock_timestamp() where id=$1 returning to_jsonb(%I.*)',v_table,assignments,v_table)
   into new_row using (change->>'id')::uuid,change->'values',p_actor;
  if (new_row->>'valid_to')::date<(new_row->>'valid_from')::date then raise exception 'Érvénytelen dátumtartomány.';end if;
  v_changes:=v_changes||jsonb_build_array(jsonb_build_object('request',change,'before',old_row,'after',new_row));
 end loop;
 insert into settlement.hub_parameter_recalculation(id,created_by,changes) values(p_request_id,p_actor,v_changes);
 return jsonb_build_object('ok',true,'jobId',p_request_id,'saved',jsonb_array_length(p_changes));
end;$$;
create or replace function settlement.hub_claim_parameter_recalculation(p_id uuid,p_stage text)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare claimed uuid;
begin
 if p_stage not in ('session','hub') then raise exception 'Ismeretlen újraszámítás.';end if;
 execute format('update settlement.hub_parameter_recalculation set %1$I=''running'',%2$I=now(),%3$I=null where id=$1 and (%1$I in (''pending'',''error'') or (%1$I=''running'' and %2$I<now()-interval ''30 minutes'')) returning id',p_stage||'_status',p_stage||'_started_at',p_stage||'_error') into claimed using p_id;
 return claimed is not null;
end;$$;
revoke all on function settlement.hub_save_parameter_batch(jsonb,text,uuid),settlement.hub_claim_parameter_recalculation(uuid,text) from public,anon,authenticated;
grant execute on function settlement.hub_save_parameter_batch(jsonb,text,uuid),settlement.hub_claim_parameter_recalculation(uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
