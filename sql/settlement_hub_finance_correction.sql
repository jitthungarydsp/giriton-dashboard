begin;

create or replace function settlement.save_hub_finance_correction(
    p_courier text, p_month date, p_snapshot uuid, p_id uuid, p_expected timestamptz,
    p_operation uuid, p_type text, p_amount numeric, p_note text, p_actor text
) returns text language plpgsql security invoker set search_path = pg_catalog as $$
declare
    v_end date := (p_month + interval '1 month - 1 day')::date;
    v_snapshot uuid;
    v_old settlement.courier_settlement_adjustment%rowtype;
    v_source text := 'hub_finance:' || p_operation::text;
begin
    if p_month <> date_trunc('month', p_month)::date
       or p_type not in ('correction_income','correction_deduction')
       or p_amount is null or p_amount <= 0 or p_amount > 1000000000
       or p_amount <> trunc(p_amount) or coalesce(length(trim(p_note)),0) not between 1 and 2000 then
        return 'invalid';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('pwa_monthly_payment:' || p_courier || ':' || p_month, 0));
    if p_id is null and exists (
        select 1 from settlement.courier_settlement_adjustment where courier_id=p_courier and source_key=v_source
    ) then return 'saved'; end if;
    select id into v_snapshot from settlement.courier_finance_snapshot
     where courier_id=p_courier and period_start=p_month order by version desc, created_at desc, id desc limit 1;
    if v_snapshot is null or v_snapshot is distinct from p_snapshot then return 'stale'; end if;
    if exists (select 1 from settlement.courier_monthly_closure
                 where courier_id=p_courier and period_start=p_month and status='done')
       or exists (select 1 from public.peopleforce_card_statuses
                   where courier_id::text=p_courier and document_month=p_month and status='done'
                     and action_key in ('settlement','tig','invoice_submit','invoice_check','invoice_payment','manual_invoice_skip'))
       or exists (select 1 from public.peopleforce_documents
                   where courier_id::text=p_courier and document_month=p_month
                     and (document_type in ('invoice','cash_invoice','kp_invoice')
                          or document_type like 'process:kp_invoice_%:invoice')) then return 'locked'; end if;
    if p_id is null then
        insert into settlement.courier_settlement_adjustment
            (courier_id, adjustment_type, amount_huf, note, effective_date, valid_from, valid_to, source_key, created_by)
        values (p_courier,p_type,p_amount,trim(p_note),p_month,p_month,v_end,v_source,p_actor);
    else
        select * into v_old from settlement.courier_settlement_adjustment
         where id=p_id and courier_id=p_courier and adjustment_type=p_type and valid_from=p_month and valid_to=v_end
           and is_active and deleted_at is null and (source_key is null or source_key like 'hub_finance:%')
         for update;
        if not found or v_old.updated_at is distinct from p_expected then return 'stale'; end if;
        update settlement.courier_settlement_adjustment
           set amount_huf=p_amount, note=trim(p_note), updated_at=now() where id=p_id;
    end if;
    insert into settlement.courier_settlement_adjustment_event
        (courier_id,event_type,adjustment_type,amount_huf,note,performed_by,valid_from,valid_to)
    values (p_courier,case when p_id is null then 'created' else 'updated' end,p_type,p_amount,
            case when p_id is null then trim(p_note)
                 else format('Tétel %s · %s Ft → %s Ft · előző indok: %s · új indok: %s',
                             p_id,v_old.amount_huf,p_amount,v_old.note,trim(p_note)) end,
            p_actor,p_month,v_end);
    return 'saved';
end;
$$;

revoke all on function settlement.save_hub_finance_correction(text,date,uuid,uuid,timestamptz,uuid,text,numeric,text,text) from public, anon, authenticated;
grant execute on function settlement.save_hub_finance_correction(text,date,uuid,uuid,timestamptz,uuid,text,numeric,text,text) to service_role;

commit;
