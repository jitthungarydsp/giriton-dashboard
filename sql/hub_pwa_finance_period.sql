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
notify pgrst,'reload schema';
commit;
