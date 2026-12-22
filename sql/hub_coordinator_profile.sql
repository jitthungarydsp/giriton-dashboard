  begin;
  alter table public.courier_master add column if not exists hub_job_role text not null default 'courier';
  alter table public.courier_master drop constraint if exists courier_master_hub_job_role_check;
  alter table public.courier_master add constraint courier_master_hub_job_role_check check (hub_job_role in ('courier','coordinator'));
  notify pgrst,'reload schema';
  commit;
