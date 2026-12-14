-- Run after hub_publish_finance_snapshots.sql. Admin drafts stay separate from PWA snapshots.
begin;
create sequence if not exists settlement.hub_finance_draft_revision_seq as integer;
grant usage on sequence settlement.hub_finance_draft_revision_seq to service_role;
create table if not exists settlement.hub_finance_draft (
 id uuid primary key default gen_random_uuid(),period_start date not null,courier_id text not null,
 source_mode text not null,base_row jsonb not null,base_snapshot_id uuid,
 revision integer not null default 0,updated_by text not null,updated_at timestamptz not null default now(),
 unique(period_start,courier_id),check(source_mode in ('excel','api','devtest'))
);
create table if not exists settlement.hub_finance_card_item (
 id uuid primary key default gen_random_uuid(),courier_id text not null,card_key text not null,
 amount numeric not null,note text not null check(length(trim(note)) between 1 and 2000),valid_from date not null,valid_to date not null,
 draft_id uuid references settlement.hub_finance_draft(id) on delete cascade,
 published boolean not null default false,created_by text not null,created_at timestamptz not null default now(),
 check(valid_to>=valid_from),check(amount::text not in ('NaN','Infinity','-Infinity')),check(not published or draft_id is null)
);
-- Published items remain untouched until the replacing draft is published.
create table if not exists settlement.hub_finance_card_item_replacement (
 original_id uuid primary key references settlement.hub_finance_card_item(id) on delete cascade,
 draft_id uuid not null references settlement.hub_finance_draft(id) on delete cascade
);
alter table settlement.hub_finance_card_item_replacement enable row level security;
revoke all on settlement.hub_finance_card_item_replacement from public,anon,authenticated;
grant select,insert,delete on settlement.hub_finance_card_item_replacement to service_role;
create index if not exists hub_finance_card_item_published_idx on settlement.hub_finance_card_item(courier_id,valid_from,valid_to) where published;
create index if not exists hub_finance_card_item_draft_idx on settlement.hub_finance_card_item(draft_id);
alter table settlement.hub_finance_draft enable row level security;
alter table settlement.hub_finance_card_item enable row level security;
revoke all on settlement.hub_finance_draft,settlement.hub_finance_card_item from anon,authenticated;
grant select,insert,update,delete on settlement.hub_finance_draft,settlement.hub_finance_card_item to service_role;
create or replace function settlement.hub_guard_draft_closure() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.status='done' then
  perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||new.courier_id||':'||new.period_start,0));
  if exists(select 1 from settlement.hub_finance_draft where courier_id=new.courier_id and period_start=new.period_start) then
   raise exception 'Előbb publikáld vagy vesd el a munkapéldány módosításait.';
  end if;
 end if;
 return new;
end;$$;
revoke all on function settlement.hub_guard_draft_closure() from public,anon,authenticated;
grant execute on function settlement.hub_guard_draft_closure() to service_role;
drop trigger if exists hub_guard_draft_closure on settlement.courier_monthly_closure;
create trigger hub_guard_draft_closure before insert or update on settlement.courier_monthly_closure for each row execute function settlement.hub_guard_draft_closure();
create or replace function settlement.hub_apply_card_items(p_period date,p_courier text,p_base jsonb,p_draft uuid default null)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
 r record; result jsonb:=p_base-'manualCardItems'-'manualBaseRow'; v_field text; v_delta numeric:=0; v_sign integer; v_count boolean;
 mapping jsonb:='{"base":"baseFeeHuf","tip":"tipHuf","delay_bonus":"delayBonusHuf","compliance_bonus":"complianceBonusHuf","address_bonus_kifli":"extraBonusHuf","customer_rating":"customerRatingBonusHuf","loyalty_bonus":"loyaltyBonusHuf","vehicle_fee":"vehicleUsageFeeHuf","device_fee":"deviceFeeHuf","salary_advance":"activeAdvanceHuf","bonus":"bonus","malus":"malus","bonus_malus":"bonus","kiflis_bonus_malus":"importedBonusMalusHuf","correction_income":"correctionIncomeHuf","correction_deduction":"correctionDeductionHuf","atm_effect":"atmEffectHuf","other":"otherEffectHuf","payable":"correctionIncomeHuf","reserve":"targetReserveHuf","insurance_fee":"insuranceFeeHuf","previous_excel_balance":"previousBalanceHuf","reserve_status":"reserveStatus"}';
 counts jsonb:='{"orders":"orders","routes":"routes","normal_routes":"normal","highlighted_routes":"highlighted","express_normal_routes":"expressNormal","express_highlighted_routes":"expressHighlighted"}';
 details jsonb:='[]';
begin
 p_base:=p_base-'bonusUpdatedAt'-'manualCardItems'-'manualBaseRow';
 result:=p_base;
 for r in select * from settlement.hub_finance_card_item where courier_id=p_courier
  and (published or draft_id=p_draft)
  and not exists(select 1 from settlement.hub_finance_card_item_replacement x where x.original_id=hub_finance_card_item.id and x.draft_id=p_draft)
  and valid_from<(p_period+interval '1 month')::date and valid_to>=p_period order by created_at,id loop
  v_count:=counts ? r.card_key;v_field:=coalesce(mapping->>r.card_key,counts->>r.card_key);
  if v_field is null then raise exception 'Ismeretlen kártya: %',r.card_key;end if;
  v_sign:=case when r.card_key in ('vehicle_fee','device_fee','salary_advance','malus','correction_deduction','reserve','insurance_fee') then -1 else 1 end;
  if v_count then
   if r.amount<>trunc(r.amount) then raise exception 'A darabszám egész szám legyen.';end if;
   result:=jsonb_set(result,'{usageDetails}',coalesce(result->'usageDetails','{}'),true);
   result:=jsonb_set(result,'{usageDetails,counts}',coalesce(result#>'{usageDetails,counts}','{}'),true);
   result:=jsonb_set(result,array['usageDetails','counts',v_field],to_jsonb(coalesce((result#>>array['usageDetails','counts',v_field])::numeric,case when v_field='routes' then (result->>'total')::numeric end,0)+r.amount),true);
   if (result#>>array['usageDetails','counts',v_field])::numeric<0 then raise exception 'A darabszám nem lehet negatív.';end if;
  elsif r.card_key='reserve_status' then
   result:=jsonb_set(result,array[v_field],to_jsonb(r.note),true);
  else
   result:=jsonb_set(result,array[v_field],to_jsonb(coalesce((result->>v_field)::numeric,0)+r.amount),true);
   if v_sign=-1 and (result->>v_field)::numeric<0 then raise exception 'A levonás összege nem lehet negatív.';end if;
   v_delta:=v_delta+r.amount*v_sign;
   if r.card_key in ('correction_income','payable','correction_deduction') then
    result:=jsonb_set(result,'{otherEffectHuf}',to_jsonb(coalesce((result->>'otherEffectHuf')::numeric,0)+r.amount*v_sign),true);
   end if;
  end if;
  details:=details||jsonb_build_array(jsonb_build_object('id',r.id,'key',r.card_key,'label',r.note,'note','Érvényes: '||r.valid_from||' – '||r.valid_to,'amount',case when v_count then null else r.amount*v_sign end,'amountKind',case when v_count then 'count' else 'huf' end,'quantity',case when v_count then r.amount else null end,'unit',case when v_count then 'db' else '' end));
 end loop;
 if details='[]'::jsonb then return p_base;end if;
 result:=jsonb_set(result,'{manualCardItems}',details,true);
 result:=jsonb_set(result,'{manualBaseRow}',p_base,true);
 if p_base->>'finalAmountHuf' is not null then result:=jsonb_set(result,'{finalAmountHuf}',to_jsonb((p_base->>'finalAmountHuf')::numeric+v_delta),true);end if;
 if result->>'baseFeeHuf' is not null and result->>'vehicleUsageFeeHuf' is not null then
  result:=jsonb_set(result,'{netBaseFeeHuf}',to_jsonb((result->>'baseFeeHuf')::numeric-(result->>'vehicleUsageFeeHuf')::numeric),true);
 end if;
 return result;
end;$$;
create or replace view settlement.hub_finance_draft_preview as
 select d.*,settlement.hub_apply_card_items(d.period_start,d.courier_id,d.base_row,d.id) as preview_row,
 (select count(*) from settlement.hub_finance_card_item i where i.draft_id=d.id) as item_count
 from settlement.hub_finance_draft d;
revoke all on settlement.hub_finance_draft_preview from anon,authenticated;
grant select on settlement.hub_finance_draft_preview to service_role;
create or replace function settlement.hub_apply_published_rows(p_period date,p_rows jsonb) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(settlement.hub_apply_card_items(p_period,r->>'courierId',r)), '[]') from jsonb_array_elements(p_rows) r;
$$;
create or replace function settlement.hub_validate_manual_publication(p_period date,p_row jsonb,p_refresh boolean)
returns void language plpgsql stable security invoker set search_path=pg_catalog as $$
declare v_row jsonb:=p_row#>'{metadata,hub_row}';v_base jsonb;v_courier text:=p_row->>'courier_id';
begin
 v_base:=v_row->'manualBaseRow';
 if v_base is null and not exists(select 1 from settlement.hub_finance_card_item where courier_id=v_courier and published and valid_from<(p_period+interval '1 month')::date and valid_to>=p_period) then return;end if;
 if v_base is not null and v_row=settlement.hub_apply_card_items(p_period,v_courier,v_base) then return;end if;
 if not p_refresh and exists(select 1 from settlement.hub_finance_draft_preview where period_start=p_period and courier_id=v_courier and preview_row=v_row) then return;end if;
 raise exception 'A kézi tételek megváltoztak. Számold újra az elszámolást.';
end;$$;
create or replace function settlement.hub_edit_finance_draft(p_period date,p_courier text,p_action text,p_actor text,p_revision integer default null,p_base jsonb default null,p_source text default 'excel',p_item jsonb default null,p_rows jsonb default null,p_phase text default 'hidden')
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare d settlement.hub_finance_draft%rowtype;v_snapshot uuid;v_result jsonb;v_key text;v_installments integer;v_amount numeric;v_start date;v_index integer;v_part numeric;v_original settlement.hub_finance_card_item%rowtype;v_month date;
begin
 if p_period is null or p_courier is null or p_courier!~'^[0-9]+$' or p_period<>date_trunc('month',p_period)::date or nullif(trim(p_actor),'') is null then raise exception 'Érvénytelen adatok.';end if;
 perform pg_advisory_xact_lock(hashtextextended('hub_publish:'||p_period,0));
 perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||p_period,0));
 select * into d from settlement.hub_finance_draft where period_start=p_period and courier_id=p_courier for update;
 if d.id is not null and p_revision is distinct from d.revision then raise exception 'A munkapéldány megváltozott. Töltsd újra.';end if;
 if p_action='discard' then
  delete from settlement.hub_finance_draft where id=d.id;return jsonb_build_object('ok',true,'discarded',true);
 end if;
 if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=p_period and status='done') or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=p_period and action_key='invoice_payment' and status='done') then raise exception 'Lezárt elszámolás nem szerkeszthető.';end if;
 if d.id is null then
  if p_source not in ('excel','api') then raise exception 'A munkapéldány a Hub Excel és API elszámolásához használható.';end if;
  if p_base is null or p_base->>'courierId' is distinct from p_courier then raise exception 'Hiányzó számítási alap.';end if;
  select id into v_snapshot from settlement.courier_finance_snapshot where courier_id=p_courier and period_start=p_period order by version desc limit 1;
  insert into settlement.hub_finance_draft(period_start,courier_id,source_mode,base_row,base_snapshot_id,updated_by)
   values(p_period,p_courier,p_source,p_base-'bonusUpdatedAt',v_snapshot,p_actor) returning * into d;
 end if;
 if p_action='add' then
  v_key:=p_item->>'key';
  if v_key is null or v_key not in ('base','tip','delay_bonus','compliance_bonus','address_bonus_kifli','customer_rating','loyalty_bonus','vehicle_fee','device_fee','salary_advance','bonus','malus','bonus_malus','kiflis_bonus_malus','correction_income','correction_deduction','atm_effect','other','payable','reserve','insurance_fee','previous_excel_balance','reserve_status','orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes') then raise exception 'Ismeretlen kártya.';end if;
  if v_key in ('orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes') and (p_item->>'amount')::numeric<>trunc((p_item->>'amount')::numeric) then raise exception 'A darabszám egész szám legyen.';end if;
  if p_item ? 'installments' then
   if v_key in ('orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes','reserve_status') then raise exception 'Csak pénzbeli tétel bontható havi részletekre.';end if;
   if coalesce(p_item->>'installments','') !~ '^(?:[2-9]|1[0-9]|2[0-4])$' then raise exception 'A részletek száma 2 és 24 között lehet.';end if;
   v_installments:=(p_item->>'installments')::integer;v_amount:=(p_item->>'amount')::numeric;
   if v_amount is null or v_amount<=0 or v_amount<>trunc(v_amount) then raise exception 'A bontandó összeg pozitív egész forint legyen.';end if;
   v_start:=date_trunc('month',(p_item->>'validFrom')::date)::date;
   if v_start<p_period then raise exception 'A bontás kezdete nem lehet korábbi az elszámolási hónapnál.';end if;
   for v_index in 0..v_installments-1 loop
    perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||(v_start+make_interval(months=>v_index))::date,0));
    if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=(v_start+make_interval(months=>v_index))::date and status='done') or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=(v_start+make_interval(months=>v_index))::date and action_key='invoice_payment' and status='done') then raise exception 'Lezárt hónapra nem tehető részlet.';end if;
    v_part:=floor(v_amount/v_installments)+case when v_index < mod(v_amount,v_installments) then 1 else 0 end;
    insert into settlement.hub_finance_card_item(courier_id,card_key,amount,note,valid_from,valid_to,draft_id,created_by)
     values(p_courier,v_key,v_part,left(trim(p_item->>'note')||' | '||(v_index+1)||'/'||v_installments||'. havi részlet',2000),
      (v_start+make_interval(months=>v_index))::date,(v_start+make_interval(months=>v_index+1)-interval '1 day')::date,d.id,p_actor);
   end loop;
  else
   insert into settlement.hub_finance_card_item(courier_id,card_key,amount,note,valid_from,valid_to,draft_id,created_by)
    values(p_courier,v_key,(p_item->>'amount')::numeric,p_item->>'note',(p_item->>'validFrom')::date,(p_item->>'validTo')::date,d.id,p_actor);
  end if;
 elsif p_action='remove_existing' then
  if coalesce(p_item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Érvénytelen tétel.';end if;
  select * into v_original from settlement.hub_finance_card_item where id=(p_item->>'id')::uuid and courier_id=p_courier and (published or draft_id=d.id) for update;
  if v_original.id is null or exists(select 1 from settlement.hub_finance_card_item_replacement where original_id=v_original.id) then raise exception 'A tétel megváltozott. Frissítsd az oldalt.';end if;
  if v_original.card_key is distinct from p_item->>'key' or v_original.valid_from<p_period or v_original.valid_to >= (p_period+interval '1 month')::date then raise exception 'Csak az erre a hónapra érvényes kézi tétel törölhető.';end if;
  if v_original.published then
   insert into settlement.hub_finance_card_item_replacement(original_id,draft_id) values(v_original.id,d.id);
  else delete from settlement.hub_finance_card_item where id=v_original.id and draft_id=d.id;end if;
 elsif p_action='split_existing' then
  if coalesce(p_item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Érvénytelen tétel.';end if;
  select * into v_original from settlement.hub_finance_card_item where id=(p_item->>'id')::uuid and courier_id=p_courier and (published or draft_id=d.id) for update;
  if v_original.id is null or exists(select 1 from settlement.hub_finance_card_item_replacement where original_id=v_original.id) then raise exception 'A tétel megváltozott vagy már bontás alatt áll. Frissítsd az oldalt.';end if;
  if v_original.card_key is distinct from p_item->>'key' or v_original.card_key in ('orders','routes','normal_routes','highlighted_routes','express_normal_routes','express_highlighted_routes','reserve_status') then raise exception 'Csak a kiválasztott pénzbeli kézi tétel bontható.';end if;
  if v_original.valid_from<p_period or v_original.valid_to >= (p_period+interval '1 month')::date then raise exception 'Csak kizárólag erre a hónapra érvényes tétel bontható.';end if;
  if coalesce(p_item->>'installments','') !~ '^(?:[2-9]|1[0-9]|2[0-4])$' then raise exception 'A részletek száma 2 és 24 között lehet.';end if;
  v_installments:=(p_item->>'installments')::integer;v_amount:=v_original.amount;
  if v_amount<=0 or v_amount<>trunc(v_amount) then raise exception 'A bontandó összeg pozitív egész forint legyen.';end if;
  v_start:=date_trunc('month',(p_item->>'validFrom')::date)::date;
  if v_start is distinct from p_period then raise exception 'A meglévő tétel bontása ebben az elszámolási hónapban kezdődjön.';end if;
  for v_index in 0..v_installments-1 loop
   v_month:=(v_start+make_interval(months=>v_index))::date;
   perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||v_month,0));
   if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=v_month and status='done') or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=v_month and action_key='invoice_payment' and status='done') then raise exception 'Lezárt hónapra nem tehető részlet.';end if;
   v_part:=floor(v_amount/v_installments)+case when v_index<mod(v_amount,v_installments) then 1 else 0 end;
   insert into settlement.hub_finance_card_item(courier_id,card_key,amount,note,valid_from,valid_to,draft_id,created_by)
    values(p_courier,v_original.card_key,v_part,left(v_original.note||' | '||(v_index+1)||'/'||v_installments||'. havi részlet',2000),v_month,(v_month+interval '1 month - 1 day')::date,d.id,p_actor);
  end loop;
  if v_original.published then
   insert into settlement.hub_finance_card_item_replacement(original_id,draft_id) values(v_original.id,d.id);
  else delete from settlement.hub_finance_card_item where id=v_original.id and draft_id=d.id;end if;
 elsif p_action='recalculate' then
  if p_base is null or p_base->>'courierId' is distinct from p_courier or p_source is distinct from d.source_mode then raise exception 'Hiányzó új számítás.';end if;
  select id into v_snapshot from settlement.courier_finance_snapshot where courier_id=p_courier and period_start=p_period order by version desc limit 1;
  update settlement.hub_finance_draft set base_row=p_base-'bonusUpdatedAt',base_snapshot_id=v_snapshot where id=d.id;
 elsif p_action='publish' then
  select id into v_snapshot from settlement.courier_finance_snapshot where courier_id=p_courier and period_start=p_period order by version desc limit 1;
  if v_snapshot is distinct from d.base_snapshot_id then raise exception 'Új snapshot érkezett. Előbb számold újra a munkapéldányt.';end if;
  if p_phase='hidden' then raise exception 'Válassz megjelenítési fázist a publikáláshoz.';end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)<>1 or p_rows->0->>'courier_id'<>p_courier or p_rows#>'{0,metadata,hub_row}' is distinct from settlement.hub_apply_card_items(p_period,p_courier,d.base_row,d.id) then raise exception 'A munkapéldány és a publikálás eltér.';end if;
  -- Check every affected month again at publication: it may have closed while the draft was open.
  for v_month in select distinct generate_series(date_trunc('month',valid_from),date_trunc('month',valid_to),interval '1 month')::date from settlement.hub_finance_card_item where draft_id=d.id order by 1 loop
   perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||v_month,0));
   if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=v_month and status='done') or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=v_month and action_key='invoice_payment' and status='done') then raise exception 'Lezárt hónapra nem tehető részlet.';end if;
  end loop;
  v_result:=settlement.hub_publish_finance_snapshots(p_period,d.source_mode,p_phase,p_actor,p_rows,false,p_courier);
  delete from settlement.hub_finance_card_item where id in (select original_id from settlement.hub_finance_card_item_replacement where draft_id=d.id);
  update settlement.hub_finance_card_item set published=true,draft_id=null where draft_id=d.id;
  delete from settlement.hub_finance_draft where id=d.id;
  return v_result;
 else raise exception 'Ismeretlen művelet.';
 end if;
 perform settlement.hub_apply_card_items(p_period,p_courier,(select base_row from settlement.hub_finance_draft where id=d.id),d.id);
 update settlement.hub_finance_draft set revision=nextval('settlement.hub_finance_draft_revision_seq'),updated_by=p_actor,updated_at=now() where id=d.id;
 return jsonb_build_object('ok',true);
end;$$;
revoke all on function settlement.hub_validate_manual_publication(date,jsonb,boolean),settlement.hub_apply_card_items(date,text,jsonb,uuid),settlement.hub_apply_published_rows(date,jsonb),settlement.hub_edit_finance_draft(date,text,text,text,integer,jsonb,text,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function settlement.hub_validate_manual_publication(date,jsonb,boolean),settlement.hub_apply_card_items(date,text,jsonb,uuid),settlement.hub_apply_published_rows(date,jsonb),settlement.hub_edit_finance_draft(date,text,text,text,integer,jsonb,text,jsonb,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;
