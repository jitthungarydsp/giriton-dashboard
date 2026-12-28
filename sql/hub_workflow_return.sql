-- Explicit, audited return of an unclosed monthly workflow. Installing this script changes no workflow rows.
begin;
create table if not exists settlement.hub_workflow_return_audit (
 id uuid primary key default gen_random_uuid(), courier_id text not null, period_start date not null,
 snapshot_id uuid not null, target text not null, reason text not null, actor text not null,
 previous_states jsonb not null, created_at timestamptz not null default now()
);
alter table settlement.hub_workflow_return_audit enable row level security;
revoke all on settlement.hub_workflow_return_audit from public,anon,authenticated;
grant select,insert on settlement.hub_workflow_return_audit to service_role;
create or replace function settlement.hub_return_monthly_workflow(p_courier text,p_period date,p_snapshot uuid,p_target text,p_reason text,p_actor text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare actions text[]:=array['settlement','tig','invoice_submit','invoice_check','invoice_payment'];
 target_index integer; current_id uuid; courier_name text; previous_states jsonb; action text; prerequisite text;
begin
 target_index:=array_position(actions,p_target);
 if p_courier !~ '^\d{1,12}$' or p_period<>date_trunc('month',p_period)::date or target_index is null
   or nullif(trim(p_actor),'') is null or nullif(trim(p_reason),'') is null or length(p_reason)>1000 then
  raise exception 'Hibás visszaállítási adatok.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:'||p_courier||':'||p_period,0));
 select id,s.courier_name into current_id,courier_name from settlement.courier_finance_snapshot s
  where courier_id=p_courier and period_start=p_period order by version desc,created_at desc limit 1 for update;
 if current_id is distinct from p_snapshot then raise exception 'Az elszámolás megváltozott. Frissítsd az ablakot.'; end if;
 if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=p_period and status='done')
  or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=p_period and action_key='invoice_payment' and status='done') then
  raise exception 'Előbb külön nyisd vissza a lezárt kifizetést.';
 end if;
 if exists(select 1 from settlement.hub_finance_draft where courier_id=p_courier and period_start=p_period) then
  raise exception 'Előbb publikáld vagy vesd el a munkapéldányt.';
 end if;
 if target_index>1 then
  foreach prerequisite in array actions[1:target_index-1] loop
   if not exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=p_period and action_key=prerequisite and status='done') then
    raise exception 'A korábbi folyamatlépések nem teljesek; válassz korábbi státuszt.';
   end if;
  end loop;
 end if;
 select coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) into previous_states from public.peopleforce_card_statuses s
  where courier_id::text=p_courier and document_month=p_period and (action_key=any(actions) or action_key='manual_invoice_skip' or action_key like 'process:kp_invoice_%:invoice_check');
 insert into settlement.hub_workflow_return_audit(courier_id,period_start,snapshot_id,target,reason,actor,previous_states)
 values(p_courier,p_period,p_snapshot,p_target,trim(p_reason),p_actor,previous_states);
 foreach action in array actions[target_index:5] loop
  insert into public.peopleforce_card_statuses(courier_id,courier_name,document_month,action_key,status,status_note,updated_by,updated_at)
  values(p_courier,courier_name,p_period,action,'open','Admin visszaállítás: '||trim(p_reason),p_actor,now())
  on conflict (courier_id,document_month,action_key) do update set status=excluded.status,status_note=excluded.status_note,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 end loop;
 if target_index<=4 then
  update public.peopleforce_card_statuses set status='open',status_note='Admin visszaállítás: '||trim(p_reason),updated_by=p_actor,updated_at=now()
   where courier_id::text=p_courier and document_month=p_period and (action_key='manual_invoice_skip' or action_key like 'process:kp_invoice_%:invoice_check');
 end if;
 return jsonb_build_object('ok',true);
end; $$;
revoke all on function settlement.hub_return_monthly_workflow(text,date,uuid,text,text,text) from public,anon,authenticated;
grant execute on function settlement.hub_return_monthly_workflow(text,date,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
