  begin;
  -- Preserve the installed function (including any later production fixes) and only
  -- extend its approval gate for accepted monthly EFO settlements.
  do $$
  declare definition text; revised text;
  old_gate text := $old$    if not exists (select 1 from public.peopleforce_card_statuses
          where courier_id::text = p_courier_id and document_month = p_period_start
          and action_key in ('invoice_check', 'manual_invoice_skip') and status = 'done') then$old$;
  new_gate text := $new$    if not exists (select 1 from public.peopleforce_card_statuses
          where courier_id::text = p_courier_id and document_month = p_period_start
          and action_key in ('invoice_check', 'manual_invoice_skip') and status = 'done')
         and not (
           exists (select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier_id and document_month=p_period_start and action_key='settlement' and status='done')
           and exists (select 1 from public.peopleforce_card_statuses where courier_id::text=p_courier_id and document_month=p_period_start and action_key='tig' and status='done')
           and (exists (select 1 from public.courier_master where courier_id::text=p_courier_id and lower(trim(employment_type))='efo')
             or exists (select 1 from settlement.courier_efo_assignment where courier_id::text=p_courier_id and is_active and deleted_at is null and valid_from <= v_end and (valid_to is null or valid_to >= p_period_start)))
         ) then$new$;
  begin
   select pg_get_functiondef('settlement.pwa_close_monthly_payment(text,date,uuid,text,text,text)'::regprocedure) into definition;
   if position(new_gate in definition)>0 then return; end if;
   if position(old_gate in definition)=0 then raise exception 'A kifizetési függvény eltér a várt változattól; kézi ellenőrzés szükséges.'; end if;
   revised := replace(definition,old_gate,new_gate);
   execute revised;
  end $$;
  notify pgrst,'reload schema';
  commit;
