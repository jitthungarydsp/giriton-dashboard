create table if not exists public.hub_schedule_month_brief_cache (
    month_start date primary key check (extract(day from month_start) = 1),
    payload jsonb not null,
    generated_at timestamptz not null
);

alter table public.hub_schedule_month_brief_cache enable row level security;
revoke all on public.hub_schedule_month_brief_cache from public, anon, authenticated;
grant select, insert, update on public.hub_schedule_month_brief_cache to service_role;
