begin;
create or replace function settlement.hub_set_courier_classification(p_courier text,p_classification text,p_effective date,p_actor text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare n integer; first_rate date; person_name text;
begin
 if p_courier !~ '^[0-9]{1,12}$' or p_classification not in ('efo','alanyi','afas') or nullif(trim(p_actor),'') is null then raise exception 'Érvénytelen besorolás.';end if;
 perform pg_advisory_xact_lock(hashtextextended('hub_efo:'||p_courier,0));
 select courier_name into person_name from public.courier_master where courier_id::text=p_courier for update;
 if not found then raise exception 'A futár nem található.';end if;
 if p_classification='efo' then
  if p_effective is null then raise exception 'Az EFO kezdetét meg kell adni.';end if;
  select min(valid_from) into first_rate from settlement.hub_efo_daily_parameter where valid_from<=p_effective;
  if first_rate is null then raise exception 'Az EFO kezdetéhez nincs érvényes napi díj.';end if;
  select count(*) into n from settlement.courier_efo_assignment where courier_id=p_courier and is_active and deleted_at is null and (valid_to is null or valid_to>=p_effective);
  if n>1 then raise exception 'Átfedő EFO-időszakok; előbb rendezni kell őket.';end if;
  if n=0 then
   insert into settlement.courier_efo_assignment(courier_id,courier_name,valid_from,daily_deduction_huf,is_active,created_by)
   values(p_courier,person_name,p_effective,0,true,p_actor);
  elsif not exists(select 1 from settlement.courier_efo_assignment where courier_id=p_courier and is_active and deleted_at is null and valid_from<=p_effective and (valid_to is null or valid_to>=p_effective)) then
   raise exception 'A meglévő EFO-időszak később kezdődik; előbb ellenőrizd az időszakot.';
  end if;
  update public.courier_master set employment_type='efo' where courier_id::text=p_courier;
 else
  if exists(select 1 from settlement.courier_efo_assignment where courier_id=p_courier and is_active and deleted_at is null and (valid_to is null or valid_to>=current_date)) then raise exception 'Aktív EFO-időszak van. A besorolás váltása előtt zárd le az időszakot.';end if;
  update public.courier_master set employment_type='egyeni_vallalkozo',vat_status=case p_classification when 'alanyi' then 'Alanyi adómentes' else 'ÁFA-alany' end where courier_id::text=p_courier;
 end if;
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function settlement.hub_set_courier_classification(text,text,date,text) from public,anon,authenticated;
grant execute on function settlement.hub_set_courier_classification(text,text,date,text) to service_role;
notify pgrst,'reload schema';
commit;
