begin;
do $$
begin
  if not has_table_privilege('authenticated', 'public.fin_di_captures', 'SELECT')
     or has_table_privilege('authenticated', 'public.fin_di_captures', 'INSERT')
     or has_table_privilege('anon', 'public.fin_di_captures', 'SELECT')
     or not has_table_privilege('service_role', 'public.fin_di_captures', 'INSERT')
     or has_table_privilege('service_role', 'public.fin_di_captures', 'UPDATE') then
    raise exception 'invalid DI capture grants';
  end if;
end $$;
rollback;
