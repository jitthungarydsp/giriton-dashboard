begin;
create table if not exists settlement.hub_pwa_finance_period (
 period_start date primary key check(extract(day from period_start)=1),
 source_mode text not null default 'excel' check(source_mode in ('excel','api','devtest')),
 visibility_mode text not null default 'hidden' check(visibility_mode in ('hidden','original','settlement_only','settlement_and_tig')),
 updated_by text not null,
 updated_at timestamptz not null default now()
);
alter table settlement.hub_pwa_finance_period enable row level security;
revoke all on settlement.hub_pwa_finance_period from anon,authenticated;
grant select,insert,update on settlement.hub_pwa_finance_period to service_role;
create table if not exists settlement.hub_pwa_finance_courier (
 period_start date not null check(extract(day from period_start)=1),
 courier_id text not null check(courier_id ~ '^[0-9]+$'),
 source_mode text not null check(source_mode in ('excel','api','devtest')),
 visibility_mode text not null default 'hidden' check(visibility_mode in ('hidden','original','settlement_only','settlement_and_tig')),
 updated_by text not null,updated_at timestamptz not null default now(),
 primary key(period_start,courier_id)
);
alter table settlement.hub_pwa_finance_courier enable row level security;
revoke all on settlement.hub_pwa_finance_courier from anon,authenticated;
grant select,insert,update on settlement.hub_pwa_finance_courier to service_role;
notify pgrst,'reload schema';
commit;
