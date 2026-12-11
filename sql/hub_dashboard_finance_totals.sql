-- Read-only compact projection: the Worker does not load historical payloads or detail rows.
begin;
create or replace function settlement.hub_dashboard_finance_totals(p_period_start date)
returns table(id uuid,courier_id text,courier_name text,warehouse_label text,version integer,created_at timestamptz,metadata jsonb,amounts jsonb)
language sql stable security invoker set search_path=pg_catalog as $$
 with latest as (
  select distinct on (s.courier_id) s.id,s.courier_id,s.courier_name,s.warehouse_label,s.version,s.created_at,
   jsonb_build_object('income_total',s.metadata->'income_total','deduction_total',s.metadata->'deduction_total','payable_total',s.metadata->'payable_total') as metadata
  from settlement.courier_finance_snapshot s where s.period_start=p_period_start
  order by s.courier_id,s.version desc,s.created_at desc,s.id desc
 )
 select s.*,coalesce((select jsonb_object_agg(i.item_key,i.amount_value) from settlement.courier_finance_snapshot_item i
  where i.snapshot_id=s.id and i.section='finance' and i.amount_kind='huf'
   and i.item_key in ('base','tip','delay_bonus','compliance_bonus','address_bonus_kifli','kiflis_bonus_malus','monthly_bonus','monthly_malus','bonus_malus','manual_bonus','manual_malus','customer_rating','loyalty_bonus','correction','correction_income','correction_deduction','atm_effect','other_expense','salary_advance','reserve','insurance_fee','income','deductions','payable')),'{}'::jsonb) as amounts
 from latest s order by s.courier_id;
$$;
revoke all on function settlement.hub_dashboard_finance_totals(date) from public,anon,authenticated;
grant execute on function settlement.hub_dashboard_finance_totals(date) to service_role;
notify pgrst,'reload schema';
commit;
