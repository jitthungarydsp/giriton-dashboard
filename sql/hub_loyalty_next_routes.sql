begin;
create or replace function settlement.hub_loyalty_next_routes(p_period date, p_courier text default null)
returns table(courier_id text, completed_routes bigint)
language sql stable security invoker set search_path = pg_catalog as $$
  with deduplicated as (
    select s.courier_id::text as courier_id, s.warehouse_id, s.route_id,
      bool_or(s.returned_at is not null) as returned
    from public.courier_hub_route_statistics s
    where s.dsp_id = 8 and s.warehouse_id in (1, 2)
      and s.work_date >= (p_period + interval '1 month')::date
      and s.work_date < (p_period + interval '2 months')::date
      and (p_courier is null or s.courier_id::text = p_courier)
      and s.courier_id is not null and s.route_id is not null
    group by s.courier_id, s.warehouse_id, s.route_id
  )
  select d.courier_id, count(*) filter (where d.returned)
  from deduplicated d group by d.courier_id;
$$;
revoke all on function settlement.hub_loyalty_next_routes(date,text) from public, anon, authenticated;
grant execute on function settlement.hub_loyalty_next_routes(date,text) to service_role;
notify pgrst, 'reload schema';
commit;
