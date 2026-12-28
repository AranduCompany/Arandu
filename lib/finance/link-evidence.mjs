// Situação de cada vínculo do mapa de dependências (ARA-44): comprovado, declarado, divergente, incompleto ou não conferido.
// Só relê o que outros módulos já disseram: a comparação entre cadastro e contrato (record-agreement.mjs) e a origem da garantia.
//   * comprovado: cadastro e contrato registrado trazem o mesmo dado, ou o vínculo nasceu do contrato;
//   * declarado: está só no cadastro; divergente: os dois existem e não concordam, e o módulo não escolhe;
//   * incompleto: falta o dado ou os termos do contrato; não conferido: a comparação não foi lida.
// Hipótese não entra no mapa: o que é simulado fica em Cenários.
import { SCENARIO_INDEXERS } from './record-agreement.mjs';
import { agreementLine } from './record-agreement-copy.mjs';
import { covenantLink, reachText } from './covenant-reach.mjs';

export const LINK_STATE = Object.freeze({
  proven: ['Comprovado', 'success'], declared: ['Declarado', 'neutral'], conflict: ['Divergente', 'danger'], incomplete: ['Incompleto', 'warning'], unread: ['Não conferido', 'neutral'], unsupported: ['Não suportado', 'neutral']
});
const COUNT = { proven: ['comprovado', 'comprovados'], declared: ['só declarado', 'só declarados'], conflict: ['divergente', 'divergentes'], incomplete: ['incompleto', 'incompletos'], unread: ['não conferido', 'não conferidos'] };
const SOURCE = { contract: ['proven', 'Registrada a partir do contrato.'], import: ['declared', 'Veio de planilha importada.'], integration: ['declared', 'Veio de integração.'] };
const FIELD = { institution: ['Instituição não informada.', 'O contrato é com a mesma instituição.'], indexer: ['Indexador não informado.', 'Cadastro e contrato trazem o mesmo indexador.'], currency: ['Moeda não informada.', 'Cadastro e contrato trazem a mesma moeda.'] };
const missing = (o, kind) => (kind === 'institution' ? !o.institution_id : kind === 'currency' ? !o.currency : !o.indexer || o.indexer === 'other');

/** Conferência pronta para consulta por operação. `null` quando ela não foi lida. */
export function readEvidence(agreement) {
  if (!Array.isArray(agreement?.links)) return null;
  return { links: new Map(agreement.links.map((row) => [row.facility_id, row])),
    conflicts: new Map((agreement.items ?? []).filter((i) => i.state === 'conflict' && i.facility_id && FIELD[i.field]).map((i) => [`${i.facility_id}:${i.field}`, i])) };
}

/**
 * Situação do vínculo de uma operação com um item do mapa.
 * @param {object} o operação de economic-twin/structure
 * @param {string} kind entity | institution | indexer | currency | covenant | guarantee
 * @param {{evidence:ReturnType<typeof readEvidence>, row?:object|null}} input `row`: covenant ou garantia ligados
 * @returns {{state:string, text:string}}
 */
export function linkState(o, kind, { evidence, row = null }) {
  if (kind === 'covenant') return row && covenantLink(row, o) === 'scope' ? { state: 'declared', text: `${reachText(row)}: a operação entra na conta pelo cadastro, e não pelo contrato dela.` }
    : { state: 'proven', text: 'Registrado no contrato da operação.' };
  if (kind === 'guarantee') { const [state, text] = SOURCE[row?.source] ?? ['declared', 'Declarada pela empresa.']; return { state, text }; }
  if (kind !== 'entity' && missing(o, kind)) return { state: 'incomplete', text: FIELD[kind][0] };
  if (!o.contract_id) return { state: 'declared', text: 'Só no cadastro: a operação não tem contrato vinculado.' };
  if (!evidence) return { state: 'unread', text: 'A comparação com o contrato não foi lida.' };
  const link = evidence.links.get(o.facility_id);
  if (!link) return { state: 'incomplete', text: 'O contrato vinculado não está em vigor ou você não tem acesso a ele.' };
  // O banco só liga operação e contrato da mesma entidade.
  if (kind === 'entity') return { state: 'proven', text: 'O contrato é da mesma entidade.' };
  const conflict = evidence.conflicts.get(`${o.facility_id}:${kind}`);
  if (conflict) return { state: 'conflict', text: `${agreementLine(conflict).replace(/^./, (c) => c.toUpperCase())}.` };
  if (link.agreed.includes(kind)) return { state: 'proven', text: FIELD[kind][1] };
  if (link.shared) return { state: 'incomplete', text: 'O contrato cobre mais de uma operação e não diz a condição de cada uma.' };
  return link.has_terms ? { state: 'declared', text: 'O contrato registrado não informa este dado.' } : { state: 'incomplete', text: 'O contrato vinculado está sem termos registrados.' };
}

/** "5 vínculos: 3 comprovados, 1 só declarado e 1 divergente." */
export function linkCounts(states) {
  const parts = Object.keys(COUNT).map((state) => [state, states.filter((s) => s === state).length]).filter(([, n]) => n).map(([state, n]) => `${n} ${COUNT[state][n === 1 ? 0 : 1]}`);
  return states.length ? `${states.length} ${states.length === 1 ? 'vínculo' : 'vínculos'}: ${new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(parts)}.` : null;
}

/** Indexador flutuante sem cenário parcela a parcela: o vínculo existe, o efeito ainda não é calculado. */
export const unsupportedIndexer = (indexer) => Boolean(indexer) && !['pre', 'unknown', 'other', ...SCENARIO_INDEXERS].includes(indexer);
/** O cenário de câmbio lê a cotação do dólar; outra moeda fica sem efeito calculado. */
export const unsupportedCurrency = (currency) => Boolean(currency) && !['BRL', 'USD'].includes(currency);
/** Destes a Carteira ainda dá a conta linear de uma variação de taxa. */
export const LINEAR_INDEXERS = Object.freeze(['selic', 'sofr']);
