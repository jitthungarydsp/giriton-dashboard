-- Only explicitly marked Hub/PWA interactions generate new mail; no historical backfill.
begin;
create or replace function settlement.hub_queue_admin_document() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.uploaded_by like 'hub-email:%' then
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('admin-document:'||new.id::text,new.courier_id::text,coalesce(new.courier_name,''),'document_uploaded',substr(new.uploaded_by,11),
   jsonb_build_object('month',to_char(new.document_month,'YYYY-MM'),'document_type',coalesce(new.document_type,''),'document_title',coalesce(new.title,''))) on conflict(event_key) do nothing;
 end if;
 return new;
end; $$;
drop trigger if exists hub_queue_admin_document on public.peopleforce_documents;
create trigger hub_queue_admin_document after insert on public.peopleforce_documents for each row execute function settlement.hub_queue_admin_document();
create or replace function settlement.hub_queue_invoice_review() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.action_key='invoice_check' and new.updated_by like 'hub-email:%' and new.status in ('done','open') then
  if tg_op='INSERT' or (new.status,new.status_note,new.updated_by) is distinct from (old.status,old.status_note,old.updated_by) then
   insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
   values('invoice-review:'||new.courier_id::text||':'||new.document_month::text||':'||new.updated_at::text,new.courier_id::text,coalesce(new.courier_name,''),
    case when new.status='done' then 'invoice_review_approved' else 'invoice_review_rejected' end,substr(new.updated_by,11),
    jsonb_build_object('month',to_char(new.document_month,'YYYY-MM'),'status_note',coalesce(new.status_note,''))) on conflict(event_key) do nothing;
  end if;
 end if;
 return new;
end; $$;
drop trigger if exists hub_queue_invoice_review on public.peopleforce_card_statuses;
create trigger hub_queue_invoice_review after insert or update on public.peopleforce_card_statuses for each row execute function settlement.hub_queue_invoice_review();
create or replace function settlement.hub_enqueue_status_emails(p_batch uuid,p_actor text,p_template text,p_rows jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog as $$
declare r jsonb; inserted integer := 0; n integer;
begin
 if p_batch is null or nullif(trim(p_actor),'') is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>500
 or p_template not in ('status_settlement_missing','status_settlement_acceptance_waiting','status_tig_missing','status_tig_acceptance_waiting','status_invoice_upload_waiting','status_invoice_check_waiting','status_complaint_open','status_salary_advance_open','status_payment_waiting','status_paid','free_text','document_uploaded') then raise exception 'Érvénytelen e-mail-kérés.'; end if;
 for r in select * from jsonb_array_elements(p_rows) loop
  if coalesce(r->>'courier_id','') !~ '^\d{1,12}$' then raise exception 'Hibás futárazonosító.'; end if;
  insert into settlement.hub_courier_email_outbox(event_key,courier_id,courier_name,template_key,actor,variables)
  values('manual:'||p_batch::text||':'||(r->>'courier_id'),r->>'courier_id',coalesce(r->>'courier_name',''),p_template,p_actor,coalesce(r->'variables','{}'::jsonb)) on conflict(event_key) do nothing;
  get diagnostics n = row_count;inserted:=inserted+n;
 end loop;
 return inserted;
end; $$;
revoke all on function settlement.hub_enqueue_status_emails(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function settlement.hub_enqueue_status_emails(uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
