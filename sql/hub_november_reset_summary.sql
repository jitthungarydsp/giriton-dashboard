-- Explicit admin reset; installation alone changes no workflow data.
begin;
create table if not exists settlement.hub_november_reset_audit (
 id uuid primary key default gen_random_uuid(), courier_id text not null,
 period_start date not null, snapshot_id text not null, actor text not null,
 note text not null, previous_states jsonb not null, created_at timestamptz not null default now()
);
alter table settlement.hub_november_reset_audit enable row level security;
revoke all on settlement.hub_november_reset_audit from public, anon, authenticated;
grant select, insert on settlement.hub_november_reset_audit to service_role;
create or replace function settlement.hub_reset_november_summary(p_courier text, p_snapshot text, p_actor text, p_note text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare v_name text; v_snapshot text; v_states jsonb; v_action text;
begin
 if p_courier !~ '^\d{1,12}$' or nullif(trim(p_snapshot),'') is null or nullif(trim(p_actor),'') is null or nullif(trim(p_note),'') is null or length(p_note)>1000 then
   raise exception 'Hibás futár, elszámolás vagy indok.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:' || p_courier || ':2026-11-01', 0));
 select id::text,courier_name into v_snapshot,v_name from settlement.courier_finance_snapshot
 where courier_id=p_courier and period_start=date '2026-11-01' order by version desc limit 1;
 if v_snapshot is distinct from p_snapshot then raise exception 'Az elszámolás időközben megváltozott.'; end if;
 if exists(select 1 from settlement.courier_monthly_closure where courier_id=p_courier and period_start=date '2026-11-01' and status='done')
 or exists(select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier and document_month=date '2026-11-01' and action_key='invoice_payment' and status='done') then
  raise exception 'A kifizetés már lezárt; előbb a kifizetést kell visszanyitni.';
 end if;
 if exists(select 1 from settlement.hub_finance_draft where courier_id=p_courier and period_start=date '2026-11-01') then
  raise exception 'Előbb publikáld vagy vesd el a munkapéldányt.';
 end if;
 select coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) into v_states from public.peopleforce_card_statuses s
 where courier_id::text=p_courier and document_month=date '2026-11-01' and action_key in ('settlement','tig','invoice_submit','invoice_check','invoice_payment');
 insert into settlement.hub_november_reset_audit(courier_id,period_start,snapshot_id,actor,note,previous_states)
 values(p_courier,date '2026-11-01',p_snapshot,p_actor,p_note,v_states);
 foreach v_action in array array['settlement','tig','invoice_submit','invoice_check','invoice_payment'] loop
  insert into public.peopleforce_card_statuses(courier_id,courier_name,document_month,action_key,status,status_note,updated_by,updated_at)
  values(p_courier,v_name,date '2026-11-01',v_action,'open','Admin visszaállítás: ' || p_note,p_actor,now())
  on conflict (courier_id,document_month,action_key) do update set status=excluded.status,status_note=excluded.status_note,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 end loop;
 return jsonb_build_object('ok',true);
end; $$;
revoke all on function settlement.hub_reset_november_summary(text,text,text,text) from public, anon, authenticated;
grant execute on function settlement.hub_reset_november_summary(text,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
