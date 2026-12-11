begin;

create table if not exists settlement.cfg_jitt_vehicle_rates (
 id uuid primary key default gen_random_uuid(),
 vehicle_band text not null check (vehicle_band in ('kifli','l1_passive','l2_passive','l2_active_small','l2_active_large')),
 route_type text not null check (route_type in ('normal','regional','express')),
 base_amount_huf integer not null check (base_amount_huf >= 0),
 vehicle_fee_huf integer not null check (vehicle_fee_huf >= 0),
 valid_from date not null,
 valid_to date check (valid_to is null or valid_to >= valid_from),
 priority integer not null default 100,
 is_active boolean not null default true,
 note text,
 created_by text not null,
 updated_by text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 deleted_at timestamptz,
 deleted_by text
);
comment on column settlement.cfg_jitt_vehicle_rates.base_amount_huf is 'Nettó bázis alapdíj lojalitás és autóhasználati levonás előtt.';
alter table settlement.cfg_jitt_vehicle_rates enable row level security;
revoke all on settlement.cfg_jitt_vehicle_rates from anon, authenticated;
grant select,insert,update on settlement.cfg_jitt_vehicle_rates to service_role;
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'kifli','normal',9500,6000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='kifli' and route_type='normal' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'kifli','regional',11000,6000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='kifli' and route_type='regional' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'kifli','express',5150,2500,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='kifli' and route_type='express' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l1_passive','normal',9500,5200,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l1_passive' and route_type='normal' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l1_passive','regional',11000,5200,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l1_passive' and route_type='regional' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l1_passive','express',5000,2000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l1_passive' and route_type='express' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_passive','normal',9500,4500,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_passive' and route_type='normal' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_passive','regional',11000,4500,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_passive' and route_type='regional' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_passive','express',5350,2000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_passive' and route_type='express' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_small','normal',10000,5000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_small' and route_type='normal' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_small','regional',11500,5000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_small' and route_type='regional' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_small','express',6350,3000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_small' and route_type='express' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_large','normal',10500,5500,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_large' and route_type='normal' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_large','regional',12000,5500,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_large' and route_type='regional' and valid_from='2026-11-01' and deleted_at is null);
insert into settlement.cfg_jitt_vehicle_rates (vehicle_band,route_type,base_amount_huf,vehicle_fee_huf,valid_from,created_by)
select 'l2_active_large','express',7350,4000,'2026-11-01','hub-parameters-v2'
where not exists(select 1 from settlement.cfg_jitt_vehicle_rates where vehicle_band='l2_active_large' and route_type='express' and valid_from='2026-11-01' and deleted_at is null);

create table if not exists public.hub_finance_workbook (
 id uuid primary key references public."HUB_INVOICE_RAW"(id),
 session_id text not null unique,
 normalization_sha256 text not null check (normalization_sha256 ~ '^[0-9a-f]{64}$'),
 settlement_month date not null,
 source_file_name text not null,
 routes jsonb not null check (jsonb_typeof(routes)='array'),
 adjustments jsonb not null check (jsonb_typeof(adjustments)='array'),
 warnings jsonb not null default '[]'::jsonb,
 created_by text not null,
 created_at timestamptz not null default now()
);
create index if not exists hub_finance_workbook_month_idx on public.hub_finance_workbook(settlement_month,created_at desc,id);
alter table public.hub_finance_workbook enable row level security;
revoke all on public.hub_finance_workbook from anon,authenticated;
grant select,insert on public.hub_finance_workbook to service_role;
commit;
