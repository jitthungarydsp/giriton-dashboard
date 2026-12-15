begin;
create table if not exists settlement.hub_efo_daily_parameter (
 valid_from date primary key,
 amount_huf integer not null check(amount_huf>=0),
 updated_by text not null,
 updated_at timestamptz not null default now()
);
alter table settlement.hub_efo_daily_parameter enable row level security;
revoke all on settlement.hub_efo_daily_parameter from public,anon,authenticated;
grant select,insert,update on settlement.hub_efo_daily_parameter to service_role;
insert into settlement.hub_efo_daily_parameter(valid_from,amount_huf,updated_by)
values ('2026-12-01',5590,'initial-parameter') on conflict(valid_from) do nothing;
notify pgrst,'reload schema';
commit;
