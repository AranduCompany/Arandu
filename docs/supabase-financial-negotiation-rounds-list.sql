-- Mesa de negociação (ARA-39): listagem das rodadas de uma solicitação visíveis ao ator.
-- Migration ADITIVA: não altera tabelas, políticas nem funções existentes.
-- Reutiliza fin_negotiation_read, que já aplica o isolamento por papel: rodada em rascunho ou
-- instituição não convidada resulta em visible=false e é descartada aqui, sem vazar o id.
-- Sem p_provider, a instituição do próprio ator (se convidada) é resolvida no servidor: a
-- tela da instituição não precisa conhecer o id interno da instituição na rodada.
-- Rollback: docs/rollback/supabase-financial-negotiation-rounds-list.rollback.sql

begin;

create or replace function public.fin_negotiation_list(p_rfq uuid, p_provider uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_pid uuid; v jsonb; v_out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  for r in select * from public.fin_negotiation_rounds where rfq_id = p_rfq order by number loop
    v_pid := p_provider;
    if v_pid is null then
      -- Ator da organização de uma instituição convidada: essa instituição. Empresa: nenhuma (visão completa).
      select i.pid into v_pid
        from (select unnest(r.institutions) as pid) i
       where public.fin_negotiation_provider_org(r.id, i.pid) is not null
         and public.fin_has_role(public.fin_negotiation_provider_org(r.id, i.pid), array['admin','provider_user'])
       limit 1;
    end if;
    v := public.fin_negotiation_read(r.id, v_pid);
    if (v->>'visible')::boolean is true then
      -- Id da PRÓPRIA instituição, necessário para agir (a tela não o exibe). Empresa: sem id.
      if v_pid is not null then
        v := v || jsonb_build_object('provider_id', v_pid);
      end if;
      v_out := v_out || jsonb_build_array(v);
    end if;
  end loop;
  return v_out;
end $$;

revoke all on function public.fin_negotiation_list(uuid, uuid) from public, anon;
grant execute on function public.fin_negotiation_list(uuid, uuid) to authenticated, service_role;

insert into public.fin_settings (key, value) values ('schema_version', 'financial-negotiation-rounds-list-1')
  on conflict (key) do update set value = excluded.value, updated_at = now();

commit;
