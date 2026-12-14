-- Read only the selected courier's workbook rows and the matching archived rows.
begin;
create or replace function public.hub_finance_workbook_courier(p_period date, p_courier text default null)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare b public.hub_finance_workbook%rowtype; r jsonb; route_ids text[]; selected_routes jsonb; selected_adjustments jsonb; archive jsonb; sheets jsonb;
begin
  if p_period is null or p_period <> date_trunc('month',p_period)::date or
    (p_courier is not null and p_courier !~ '^[0-9]{1,12}$') then raise exception 'Érvénytelen időszak vagy futár.'; end if;
  select w.* into b from public.hub_finance_workbook w join public."HUB_INVOICE_RAW" a on a.id=w.id
    where w.settlement_month=p_period and a.deleted_at is null order by w.created_at desc,w.id desc limit 1;
  if not found then return null; end if;
  if p_courier is null then
    return jsonb_build_object('session_id',b.session_id,'couriers',coalesce((select jsonb_agg(x.courier order by x.courier) from
      (select distinct item->>'courierId' as courier from jsonb_array_elements(b.routes) item
       where item->>'courierId' ~ '^[0-9]{1,12}$') x),'[]'::jsonb));
  end if;
  select coalesce(jsonb_agg(item),'[]'::jsonb), array_agg(item->>'routeId') into selected_routes,route_ids
    from jsonb_array_elements(b.routes) item where item->>'courierId'=p_courier;
  select coalesce(jsonb_agg(item),'[]'::jsonb) into selected_adjustments from jsonb_array_elements(b.adjustments) item
    where item->>'courierId'=p_courier;
  if exists(select 1 from jsonb_array_elements(selected_routes) x where x->>'sourceVehicleUsageFeeHuf' is null or x->>'sourceDeviceFeeHuf' is null) then
    select raw_data::jsonb into archive from public."HUB_INVOICE_RAW" where id=b.id and deleted_at is null;
    select coalesce(jsonb_agg(jsonb_build_object('name',s.sheet->'name','rows',coalesce((
      select jsonb_agg(row_data.row order by row_data.pos) from jsonb_array_elements(coalesce(s.sheet->'rows','[]'::jsonb)) with ordinality row_data(row,pos)
      where exists(select 1 from jsonb_array_elements(coalesce(row_data.row->'cells','[]'::jsonb)) c(cell)
        where regexp_replace(lower(coalesce(c.cell->>'value',c.cell->>'cachedValue','')),'[^a-z0-9]','','g')='routeuniqueid'
          or btrim(coalesce(case when c.cell->>'type'='f' then c.cell->>'cachedValue' else c.cell->>'value' end,''))=any(route_ids))
    ),'[]'::jsonb)) order by s.pos),'[]'::jsonb) into sheets
    from jsonb_array_elements(coalesce(archive->'sheets','[]'::jsonb)) with ordinality s(sheet,pos);
  end if;
  return jsonb_build_object('id',b.id,'session_id',b.session_id,'source_file_name',b.source_file_name,
    'created_at',b.created_at,'routes',selected_routes,'adjustments',selected_adjustments,'warnings',b.warnings,
    'filtered_archive',case when sheets is null then null else jsonb_build_object('sheets',sheets) end);
end $$;
revoke all on function public.hub_finance_workbook_courier(date,text) from public,anon,authenticated;
grant execute on function public.hub_finance_workbook_courier(date,text) to service_role;
notify pgrst,'reload schema';
commit;
