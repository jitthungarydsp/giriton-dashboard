begin;

alter table public.courier_master
  add column if not exists hub_profile_active boolean not null default true;

create or replace function settlement.hub_set_profile_active(
  p_courier text, p_active boolean, p_expected boolean, p_actor text
) returns boolean language plpgsql security definer
set search_path = pg_catalog, public, settlement as $$
declare previous boolean;
begin
  if p_courier !~ '^\d{1,12}$' or p_active is null or p_expected is null or nullif(btrim(p_actor),'') is null then
    raise exception 'Érvénytelen profilállapot.';
  end if;
  select hub_profile_active into previous from public.courier_master
    where courier_id::text = p_courier for update;
  if not found then raise exception 'A futár adatlapja nem található.'; end if;
  if previous is distinct from p_expected then raise exception 'A profil állapota időközben változott. Töltsd újra az adatlapot.'; end if;
  if previous is distinct from p_active then
    update public.courier_master set hub_profile_active = p_active where courier_id::text = p_courier;
    insert into settlement.courier_profile_change_log(courier_id, changed_fields, changed_by)
      values (p_courier, jsonb_build_object('hub_profile_active', jsonb_build_object('old', previous, 'new', p_active)), p_actor);
  end if;
  return p_active;
end $$;
revoke all on function settlement.hub_set_profile_active(text,boolean,boolean,text) from public, anon, authenticated;
grant execute on function settlement.hub_set_profile_active(text,boolean,boolean,text) to service_role;
commit;
