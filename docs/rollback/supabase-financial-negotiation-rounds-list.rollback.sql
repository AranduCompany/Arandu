-- Rollback da listagem da mesa de negociação (ARA-39). Remove apenas a função aditiva;
-- rodadas, ofertas, eventos e aprovações não são tocados.

begin;

drop function if exists public.fin_negotiation_list(uuid, uuid);

update public.fin_settings set value = 'financial-negotiation-rounds-1', updated_at = now() where key = 'schema_version';

commit;
