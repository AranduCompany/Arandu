begin;
drop table if exists public.fin_di_captures;
update public.fin_settings set value = 'financial-award-group-contracts-1' where key = 'schema_version';

commit;
