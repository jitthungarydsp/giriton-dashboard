begin;

create or replace function settlement.manage_hub_salary_advance(
    p_request uuid, p_courier text, p_expected timestamptz, p_action text, p_actor text,
    p_note text default '', p_amount integer default null, p_months integer default null,
    p_start date default null
) returns text
language plpgsql
set search_path = ''
as $$
declare
    r settlement.courier_salary_advance_request%rowtype;
    process_key text;
    month_start date;
    original_month date;
    target_plan uuid;
    done_count integer := 0;
    done_amount numeric := 0;
    last_done date;
    remaining integer;
    parts integer;
    now_at timestamptz := clock_timestamp();
begin
    select * into r from settlement.courier_salary_advance_request
    where id=p_request and courier_id=p_courier for update;
    if not found or p_expected is null or r.updated_at is distinct from p_expected then
        return 'stale';
    end if;
    if nullif(trim(p_actor),'') is null then return 'invalid'; end if;
    original_month := date_trunc('month',r.start_date)::date;
    month_start := original_month;
    process_key := coalesce(nullif(trim(r.process_id),''), 'eloleg-' || r.courier_id || '-' ||
        to_char(r.start_date,'YYYYMM') || '-' || left(r.id::text,8));
    target_plan := r.plan_id;
    if target_plan is not null then
        perform 1 from settlement.courier_salary_advance_plan
        where id=target_plan and courier_id=p_courier for update;
        if not found then return 'invalid'; end if;
        perform 1 from settlement.courier_salary_advance_installment where plan_id=target_plan for update;
    end if;

    if p_action='approve' and r.status='requested' and r.paid_at is null then
        update settlement.courier_salary_advance_request set status='approved', process_id=process_key,
            approved_by=p_actor,approved_at=now_at,updated_at=now_at where id=r.id;
        insert into public.peopleforce_card_statuses
            (courier_id,courier_name,document_month,action_key,status,status_note,updated_by,updated_at)
        select p_courier,r.courier_name,month_start,'process:'||process_key||':'||action,status,note,p_actor,now_at
        from (values
            ('settlement','done','Fizetési előleg jóváhagyva.'),
            ('tig','done','Fizetési előleghez teljesítés-összesítő nem szükséges.'),
            ('invoice_submit','open','Fizetési előleg jóváhagyva, számlafeltöltésre vár.')
        ) v(action,status,note)
        on conflict (courier_id,document_month,action_key) do nothing;
    elsif p_action='reject' and r.status in ('requested','approved') and r.paid_at is null then
        update settlement.courier_salary_advance_request set status='rejected',updated_at=now_at,
            note=concat_ws(E'\n\n',nullif(r.note,''),'Elutasítás ('||p_actor||'): '||p_note) where id=r.id;
        delete from public.peopleforce_card_statuses where courier_id=p_courier
            and left(action_key,length('process:'||process_key||':'))='process:'||process_key||':';
        update settlement.courier_salary_advance_installment set status='cancelled',closed_at=now_at,
            closed_by=p_actor,updated_at=now_at where plan_id=target_plan and status='open';
        update settlement.courier_salary_advance_plan set status='cancelled',closed_at=now_at,
            closed_by=p_actor,updated_at=now_at where id=target_plan;
    elsif p_action='close' and r.status='approved' and r.paid_at is null then
        if r.requested_amount_huf<=0 or r.requested_amount_huf>10000000 or r.installment_months not between 1 and 60 then
            return 'invalid';
        end if;
        if target_plan is null then
            insert into settlement.courier_salary_advance_plan (
                courier_id,courier_name,requested_amount_huf,installment_months,monthly_amount_huf,start_date,note,created_by
            ) values (p_courier,r.courier_name,r.requested_amount_huf,r.installment_months,
                floor(r.requested_amount_huf/r.installment_months),month_start,r.note,p_actor)
            returning id into target_plan;
            remaining := round(r.requested_amount_huf)::integer;
            parts := r.installment_months;
        end if;
        insert into public.peopleforce_card_statuses
            (courier_id,courier_name,document_month,action_key,status,status_note,updated_by,updated_at)
        values (p_courier,r.courier_name,month_start,'process:'||process_key||':invoice_payment','done',
            'Fizetési előleg kifizetve és lezárva.',p_actor,now_at)
        on conflict (courier_id,document_month,action_key) do update
        set status=excluded.status,status_note=excluded.status_note,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
        update settlement.courier_salary_advance_request set status='closed',process_id=process_key,
            plan_id=target_plan,paid_by=p_actor,paid_at=now_at,updated_at=now_at where id=r.id;
    elsif p_action='schedule' and r.status in ('requested','approved','paid','closed') then
        if p_amount is null or p_amount not between 1 and 10000000 or
            p_months is null or p_months not between 1 and 60 or p_start is null then return 'invalid'; end if;
        month_start := date_trunc('month',p_start)::date;
        if target_plan is not null then
            select count(*),coalesce(sum(amount_huf),0),max(period_start)
            into done_count,done_amount,last_done
            from settlement.courier_salary_advance_installment where plan_id=target_plan and status='done';
            if p_amount<done_amount then return 'below_paid'; end if;
            remaining := p_amount-round(done_amount)::integer;
            parts := case when remaining>0 then greatest(1,p_months-done_count) else 0 end;
            month_start := greatest(month_start,(last_done+interval '1 month')::date);
            delete from settlement.courier_salary_advance_installment where plan_id=target_plan and status<>'done';
            update settlement.courier_salary_advance_plan set requested_amount_huf=p_amount,
                installment_months=greatest(1,done_count+parts),
                monthly_amount_huf=case when parts>0 then remaining/parts else 0 end,
                start_date=month_start,status=case when parts>0 then 'open' else 'done' end,
                closed_at=case when parts=0 then now_at end,closed_by=case when parts=0 then p_actor end,updated_at=now_at
            where id=target_plan and status in ('open','done');
        elsif r.status='approved' and month_start<>original_month then
            return 'active_month';
        end if;
        update settlement.courier_salary_advance_request set requested_amount_huf=p_amount,
            installment_months=p_months,monthly_amount_huf=p_amount/p_months,start_date=month_start,updated_at=now_at,
            note=concat_ws(E'\n\n',nullif(r.note,''),format('Előleg módosítva (%s): %s Ft, %s, %s hónap. %s',
                p_actor,p_amount,to_char(month_start,'YYYY-MM'),p_months,p_note)) where id=r.id;
    else
        return 'invalid';
    end if;

    if parts>0 then
        insert into settlement.courier_salary_advance_installment (
            plan_id,courier_id,courier_name,period_start,period_end,installment_no,installment_count,amount_huf
        )
        select target_plan,p_courier,r.courier_name,(month_start+make_interval(months=>n-1))::date,
            (month_start+make_interval(months=>n)-interval '1 day')::date,
            done_count+n,done_count+parts,remaining/parts+case when n=parts then remaining%parts else 0 end
        from generate_series(1,parts) n;
    end if;
    return 'saved';
end;
$$;

revoke all on function settlement.manage_hub_salary_advance(uuid,text,timestamptz,text,text,text,integer,integer,date) from public, anon, authenticated;
grant execute on function settlement.manage_hub_salary_advance(uuid,text,timestamptz,text,text,text,integer,integer,date) to service_role;
notify pgrst, 'reload schema';
commit;
