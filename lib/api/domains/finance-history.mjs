import { HttpError, clean } from '../../api-core.mjs';
import { requireUuid, rest } from './finance-core.mjs';

// Histórico de um registro: quem fez o quê, na ordem em que foi gravado. O identificador da pessoa não sai do servidor.
const PAGE = 50, LAST_OFFSET = 1000;
const OBJECTS = ['rfq', 'proposal', 'approval', 'decision', 'contract', 'task'];

/** Nomes de quem é membro hoje, só dos autores pedidos. Falha devolve nulo: autor não lido é diferente de autor de fora. */
async function memberNames(token, org, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await rest(token, `fin_members?select=user_id,display_name&organization_id=eq.${org}&user_id=in.(${wanted.join(',')})&limit=${wanted.length}`).catch(() => null);
  return rows && new Map(rows.map((row) => [row.user_id, row.display_name || null]));
}

/** `actor`: member (com nome, quando há), outside (quem não é da equipe hoje), automatic (sem autor) ou unread. */
const author = (id, names) => (!id ? { actor: 'automatic', actor_name: null } : !names ? { actor: 'unread', actor_name: null } : names.has(id) ? { actor: 'member', actor_name: names.get(id) } : { actor: 'outside', actor_name: null });

/**
 * Eventos da organização ou de um registro. `event_type` procura um tipo só: o evento que se busca pode ser o mais antigo e
 * ficar fora da primeira página. `trail=1` numa solicitação inclui o que aconteceu nas propostas dela, com a instituição.
 */
export async function readEvents(token, organization, params) {
  const type = clean(params.get('entity_type')), id = clean(params.get('entity_id')), only = clean(params.get('event_type')), offset = Number(params.get('offset') || 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > LAST_OFFSET) throw new HttpError(400, 'Página inválida.', 'invalid_page');
  if (type && !OBJECTS.includes(type)) throw new HttpError(400, 'Objeto inválido.', 'invalid_object');
  if (only && !/^[a-z][a-z0-9_]{2,59}$/.test(only)) throw new HttpError(400, 'Tipo de evento inválido.', 'invalid_event_type');
  const one = type && id ? requireUuid(id, 'entity_id') : null;
  const proposals = one && type === 'rfq' && params.get('trail') === '1' ? await rest(token, `fin_proposals?select=id,provider_id&buyer_organization_id=eq.${organization.id}&rfq_id=eq.${one}&limit=100`) : [];
  const scope = !one ? '' : proposals.length ? `&or=(and(entity_type.eq.rfq,entity_id.eq.${one}),and(entity_type.eq.proposal,entity_id.in.(${proposals.map((row) => row.id).join(',')})))` : `&entity_type=eq.${type}&entity_id=eq.${one}`;
  const rows = await rest(token, `fin_events?select=id,entity_type,entity_id,event_type,happened_at,metadata,actor_id&organization_id=eq.${organization.id}${scope}${only ? `&event_type=eq.${only}` : ''}&order=happened_at.desc,id.desc&limit=${PAGE}&offset=${offset}`);
  const names = await memberNames(token, organization.id, rows.map((row) => row.actor_id)), provider = new Map(proposals.map((row) => [row.id, row.provider_id]));
  return { rows: rows.map(({ actor_id: by, ...row }) => ({ ...row, ...author(by, names), provider_id: provider.get(row.entity_id) ?? row.metadata?.provider_id ?? null })),
    next: rows.length === PAGE && offset + PAGE <= LAST_OFFSET ? offset + PAGE : null };
}

/** Quem publicou cada revisão da solicitação. Só para a empresa: à instituição não vai nem o identificador. */
export async function revisionAuthors(token, organization, rows) {
  const names = await memberNames(token, organization.id, rows.map((row) => row.changed_by));
  return rows.map(({ changed_by: by, ...row }) => ({ ...row, changed_by_name: names?.get(by) ?? null }));
}
