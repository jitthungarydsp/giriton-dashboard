-- Preserve subscribers when only sync timestamps changed. Shift blocks are deliberately
-- excluded: their timestamp updates drive the capacity-history trigger.
begin;
create table if not exists public.courier_hub_roster_sync_checkpoint (
  scope_key text primary key,
  dsp_id integer not null,
  start_date date not null,
  end_date date not null,
  warehouse_ids integer[] not null,
  started_at timestamptz not null,
  completed_at timestamptz not null,
  result text not null check (result in ('complete','partial')),
  subscriber_count integer not null check (subscriber_count >= 0),
  failures integer not null check (failures >= 0)
);
alter table public.courier_hub_roster_sync_checkpoint enable row level security;
revoke all on public.courier_hub_roster_sync_checkpoint from public,anon,authenticated;
grant select,insert,update on public.courier_hub_roster_sync_checkpoint to service_role;
create or replace function public.courier_hub_skip_unchanged_roster()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if (to_jsonb(new)-array['fetched_at','updated_at']) is not distinct from
     (to_jsonb(old)-array['fetched_at','updated_at']) then
    return null;
  end if;
  return new;
end $$;
revoke all on function public.courier_hub_skip_unchanged_roster() from public,anon,authenticated;
grant execute on function public.courier_hub_skip_unchanged_roster() to service_role;
drop trigger if exists courier_hub_skip_unchanged_roster on public.courier_hub_roster_shift_subscribers_raw;
create trigger courier_hub_skip_unchanged_roster before update on public.courier_hub_roster_shift_subscribers_raw
for each row execute function public.courier_hub_skip_unchanged_roster();
notify pgrst,'reload schema';
commit;
