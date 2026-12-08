-- Hub-only workbook archive and working copy.
begin;

insert into storage.buckets (id, name, public)
values ('hub-invoice-archive', 'hub-invoice-archive', false)
on conflict (id) do update set public = false;

drop policy if exists hub_invoice_archive_service_only on storage.objects;
create policy hub_invoice_archive_service_only on storage.objects
    as restrictive for all to anon, authenticated
    using (bucket_id <> 'hub-invoice-archive')
    with check (bucket_id <> 'hub-invoice-archive');


create table if not exists public."HUB_INVOICE_RAW" (
    id uuid primary key,
    session_id text not null unique,
    settlement_month date not null check (extract(day from settlement_month) = 1),
    source_file_name text not null,
    original_storage_path text not null unique,
    file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
    file_size_bytes bigint not null check (file_size_bytes > 0),
    raw_data jsonb not null check (jsonb_typeof(raw_data) = 'object'),
    sheet_count integer not null check (sheet_count > 0),
    raw_row_count integer not null check (raw_row_count >= 0),
    status text not null default 'saved' check (status = 'saved'),
    created_by text not null,
    created_at timestamptz not null default now()
);
create index if not exists hub_invoice_raw_month_idx
    on public."HUB_INVOICE_RAW" (settlement_month, created_at desc, id);
alter table public."HUB_INVOICE_RAW" enable row level security;
revoke all on public."HUB_INVOICE_RAW" from public, anon, authenticated;
grant select on public."HUB_INVOICE_RAW" to service_role;

create or replace function public.hub_invoice_raw_save(
    p_id uuid, p_month date, p_file_name text, p_storage_path text,
    p_sha256 text, p_byte_size bigint, p_raw_data jsonb, p_created_by text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    saved public."HUB_INVOICE_RAW"%rowtype;
    session_name text;
    sheets integer;
    rows_total integer;
    attempt integer;
begin
    if p_id is null or p_month is null or extract(day from p_month) <> 1 then
        raise exception 'Érvénytelen feltöltési azonosító vagy hónap.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
    select * into saved from public."HUB_INVOICE_RAW" where id = p_id;
    if found then
        if saved.file_sha256 <> p_sha256 or saved.settlement_month <> p_month
           or saved.source_file_name <> p_file_name or saved.file_size_bytes <> p_byte_size then
            raise exception 'A kérésazonosító másik feltöltéshez tartozik.' using errcode = '22023';
        end if;
        return to_jsonb(saved) - 'raw_data' - 'original_storage_path';
    end if;
    if jsonb_typeof(p_raw_data->'sheets') is distinct from 'array'
       or jsonb_array_length(p_raw_data->'sheets') = 0 then
        raise exception 'Hiányzik a RAW munkalaplista.';
    end if;
    if p_storage_path not like 'workbooks/' || p_id::text || '/original.%'
       or p_storage_path like '%..%' then
        raise exception 'Érvénytelen fájlelérési út.';
    end if;
    sheets := jsonb_array_length(p_raw_data->'sheets');
    select coalesce(sum(jsonb_array_length(sheet->'rows')), 0)::integer
        into rows_total from jsonb_array_elements(p_raw_data->'sheets') sheet;
    for attempt in 1..30 loop
        session_name := 'HUB_' || to_char(p_month, 'YYYY_MM') || '_' || (100000 + floor(random() * 900000))::integer;
        begin
            insert into public."HUB_INVOICE_RAW" (
                id, session_id, settlement_month, source_file_name, original_storage_path,
                file_sha256, file_size_bytes, raw_data, sheet_count, raw_row_count, created_by
            ) values (
                p_id, session_name, p_month, p_file_name, p_storage_path,
                p_sha256, p_byte_size, p_raw_data, sheets, rows_total, p_created_by
            ) returning * into saved;
            return to_jsonb(saved) - 'raw_data' - 'original_storage_path';
        exception when unique_violation then
            if exists (select 1 from public."HUB_INVOICE_RAW" where id = p_id or original_storage_path = p_storage_path) then
                raise;
            end if;
            -- Human-readable six-digit session collision: choose another number.
        end;
    end loop;
    raise exception 'Nem sikerült egyedi sessionazonosítót létrehozni.';
end;
$$;
revoke all on function public.hub_invoice_raw_save(uuid,date,text,text,text,bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.hub_invoice_raw_save(uuid,date,text,text,text,bigint,jsonb,text) to service_role;

alter table public."HUB_INVOICE_RAW" add column if not exists deleted_at timestamptz;

create table if not exists public."HUB_INVOICE_WORK" (
    settlement_month date primary key check (extract(day from settlement_month) = 1),
    id uuid not null unique,
    session_id text not null unique,
    source_upload_id uuid not null references public."HUB_INVOICE_RAW"(id),
    source_session_id text not null,
    source_file_name text not null,
    file_sha256 text not null,
    raw_data jsonb not null check (jsonb_typeof(raw_data->'sheets') = 'array'),
    sheet_count integer not null,
    raw_row_count integer not null,
    created_by text not null,
    created_at timestamptz not null default now()
);
alter table public."HUB_INVOICE_WORK" enable row level security;
revoke all on public."HUB_INVOICE_WORK" from public, anon, authenticated;
grant select on public."HUB_INVOICE_WORK" to service_role;

create or replace function public.hub_invoice_work_select(
    p_month date, p_source_id uuid, p_request_id uuid, p_expected_id uuid, p_actor text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    source public."HUB_INVOICE_RAW"%rowtype;
    current_work public."HUB_INVOICE_WORK"%rowtype;
begin
    if p_month is null or extract(day from p_month) <> 1 or p_request_id is null then
        raise exception 'Érvénytelen munkamenet.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('hub-invoice-month:' || p_month::text, 0));
    select * into current_work from public."HUB_INVOICE_WORK" where settlement_month = p_month;
    if current_work.id = p_request_id then
        if current_work.source_upload_id <> p_source_id then
            return jsonb_build_object('conflict', true);
        end if;
        return to_jsonb(current_work) - 'raw_data';
    end if;
    -- Compare-and-swap: another admin or browser tab cannot replace a newer selection.
    if current_work.id is distinct from p_expected_id then
        return jsonb_build_object('conflict', true);
    end if;
    select * into source from public."HUB_INVOICE_RAW"
        where id = p_source_id and settlement_month = p_month and deleted_at is null;
    if not found then
        return jsonb_build_object('missing', true);
    end if;
    if current_work.source_upload_id = p_source_id then
        return to_jsonb(current_work) - 'raw_data';
    end if;
    insert into public."HUB_INVOICE_WORK" (
        settlement_month,id,session_id,source_upload_id,source_session_id,source_file_name,
        file_sha256,raw_data,sheet_count,raw_row_count,created_by
    ) values (
        p_month,p_request_id,'HUB_WORK_' || to_char(p_month,'YYYY_MM') || '_' || replace(p_request_id::text,'-',''),
        source.id,source.session_id,source.source_file_name,source.file_sha256,
        source.raw_data,source.sheet_count,source.raw_row_count,p_actor
    ) on conflict (settlement_month) do update set
        id=excluded.id,session_id=excluded.session_id,source_upload_id=excluded.source_upload_id,
        source_session_id=excluded.source_session_id,source_file_name=excluded.source_file_name,
        file_sha256=excluded.file_sha256,raw_data=excluded.raw_data,sheet_count=excluded.sheet_count,
        raw_row_count=excluded.raw_row_count,created_by=excluded.created_by,created_at=now()
    returning * into current_work;
    return to_jsonb(current_work) - 'raw_data';
end;
$$;

create or replace function public.hub_invoice_raw_delete(p_month date, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
    if p_month is null or extract(day from p_month) <> 1 or coalesce(cardinality(p_ids),0) < 1
       or cardinality(p_ids) > 100 then raise exception 'Érvénytelen törlési lista.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('hub-invoice-month:' || p_month::text, 0));
    if exists (select 1 from unnest(p_ids) selected(id) where not exists (
        select 1 from public."HUB_INVOICE_RAW" r where r.id=selected.id and r.settlement_month=p_month
    )) then return jsonb_build_object('missing',true); end if;
    if exists (select 1 from public."HUB_INVOICE_WORK" where settlement_month=p_month and source_upload_id=any(p_ids)) then
        return jsonb_build_object('activeSource',true);
    end if;
    -- Recoverable list deletion. Preserve original files and RAW evidence.
    update public."HUB_INVOICE_RAW" set deleted_at=now()
        where settlement_month=p_month and id=any(p_ids) and deleted_at is null;
    get diagnostics n = row_count;
    return jsonb_build_object('ok',true,'deletedCount',n);
end;
$$;
revoke all on function public.hub_invoice_work_select(date,uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.hub_invoice_raw_delete(date,uuid[]) from public,anon,authenticated;
grant execute on function public.hub_invoice_work_select(date,uuid,uuid,uuid,text) to service_role;
grant execute on function public.hub_invoice_raw_delete(date,uuid[]) to service_role;
notify pgrst, 'reload schema';
commit;
