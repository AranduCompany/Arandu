// Registros só de acréscimo que o service role não apaga, nem num banco marcado como demonstração: proposta externa
// (sem privilégio de exclusão) e contrato por grupos (guarda que sempre recusa). Enquanto o banco não abrir essa exceção,
// o reset precisa saber deles ANTES de apagar a primeira linha.
export const LOCAL_DB_CONTAINER = 'arandu-pilot-local-db-1';
/** Tabelas que só saem pelo contêiner local, das filhas para as mães. */
export const APPEND_ONLY_TABLES = Object.freeze(['fin_external_proposal_reviews', 'fin_external_proposal_versions', 'fin_external_proposals', 'fin_award_lines', 'fin_award_groups']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Motivo para o reset não começar, ou `null`. Contagem ilegível também impede: melhor parar do que apagar pela metade. */
export function resetBlockedMessage({ externalProposals, awardGroups }) {
  if (![externalProposals, awardGroups].every(Number.isInteger)) return 'Reset não iniciado: não foi possível conferir propostas externas e contratos por grupos. Nada foi apagado.';
  const parts = [externalProposals && plural(externalProposals, 'registro de proposta externa', 'registros de propostas externas'), awardGroups && plural(awardGroups, 'contrato por grupos', 'contratos por grupos')].filter(Boolean);
  return parts.length ? `Reset não iniciado: há ${parts.join(' e ')} nesta demonstração, e o banco ainda não permite que o reset os remova. Nada foi apagado.` : null;
}

/**
 * SQL da limpeza local, restrito às organizações informadas e ao banco marcado como demonstração. Só roda como superusuário
 * dentro do contêiner descartável da máquina; os avisos de registro saem junto para a conferência seguinte bater com o banco.
 */
export function appendOnlyPurgeSql(organizationIds) {
  if (!organizationIds.length || !organizationIds.every((id) => UUID.test(id))) throw new Error('escopo de organizações inválido');
  const scope = `organization_id in (${organizationIds.map((id) => `'${id}'`).join(',')})`;
  return ["do $$ begin if not exists (select 1 from public.fin_settings where key = 'deployment_environment' and value = 'demo') then raise exception 'banco sem marcador de demonstração'; end if; end $$;",
    'set local session_replication_role = replica;', ...APPEND_ONLY_TABLES.map((table) => `delete from public.${table} where ${scope};`),
    `delete from public.fin_events where ${scope} and event_type = 'external_proposal_recorded';`, ''].join('\n');
}
