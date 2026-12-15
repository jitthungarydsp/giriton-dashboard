begin;
create table if not exists public.courier_identity_alias (
  legacy_courier_id text primary key check (legacy_courier_id ~ '^[0-9]{1,12}$'),
  canonical_courier_id text not null check (canonical_courier_id ~ '^[0-9]{1,12}$'),
  effective_from date not null,
  created_at timestamptz not null default now(),
  created_by text not null,
  note text,
  check (legacy_courier_id <> canonical_courier_id)
);
alter table public.courier_identity_alias enable row level security;
revoke all on public.courier_identity_alias from public, anon, authenticated;
grant select,insert,update on public.courier_identity_alias to service_role;
do $$
begin
  if exists (select 1 from public.courier_identity_alias where legacy_courier_id='5836' and canonical_courier_id<>'5838') then
    raise exception 'A 5836-os azonosító már másik futárhoz van kapcsolva.';
  end if;
  insert into public.courier_identity_alias(legacy_courier_id,canonical_courier_id,effective_from,created_by,note)
  values ('5836','5838','2026-11-01','hub-admin','Pardi Ottó: 5838 az elsődleges; 5836 előzmény.')
  on conflict (legacy_courier_id) do nothing;
end $$;
notify pgrst, 'reload schema';
commit;
