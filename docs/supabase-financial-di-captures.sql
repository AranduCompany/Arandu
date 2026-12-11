begin;

create table if not exists public.fin_di_captures (
  series_id integer not null default 12 check (series_id = 12),
  requested_from date not null,
  requested_through date not null,
  collected_at timestamptz not null,
  origin_url text not null check (length(origin_url) between 1 and 2048),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 15000),
  content_hash text primary key check (content_hash ~ '^[0-9a-f]{64}$'),
  check (requested_from <= requested_through and requested_through <= (collected_at at time zone 'UTC')::date)
);
create index if not exists fin_di_captures_cutoff on public.fin_di_captures (collected_at desc, content_hash);
alter table public.fin_di_captures enable row level security;
alter table public.fin_di_captures force row level security;
revoke all on public.fin_di_captures from public, anon, authenticated, service_role;
grant select on public.fin_di_captures to authenticated;
grant select, insert on public.fin_di_captures to service_role;

drop policy if exists fin_di_captures_read on public.fin_di_captures;
create policy fin_di_captures_read on public.fin_di_captures for select to authenticated using (
  exists (select 1 from public.fin_organizations o where o.kind = 'BUYER' and public.fin_has_role(o.id))
);

insert into public.fin_settings (key, value) values ('schema_version', 'financial-di-captures-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;
