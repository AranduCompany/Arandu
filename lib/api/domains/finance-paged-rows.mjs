// Leitura de uma coleção inteira (ARA-34, ARA-44). O PostgREST corta a resposta em `db-max-rows` (1.000 no Supabase por padrão)
// mesmo quando o cliente pede mais, e o total real só vem em Content-Range. Sem buscar as páginas seguintes, uma carteira com
// mais de mil parcelas perderia o cronograma inteiro, e tentar de novo não resolveria.
import { userSupabaseRequest } from '../../supabase.mjs';

// Ordem única por tabela: paginar sem ela repetiria ou pularia linhas. As demais têm `id`.
const UNIQUE_ORDER = {
  fin_contract_versions: ['contract_id', 'version'],
  fin_covenants: ['obligation_id'],
  fin_di_captures: ['content_hash'],
  fin_facility_repayments: ['facility_id', 'schedule_version', 'due_on']
};
const AT_ONCE = 4;
const WITH_TOTAL = 'count=exact', ROWS = 'return=representation';

/** O mesmo recurso, na ordem pedida mais o desempate único, limitado a uma página. */
export function pageResource(resource, offset, size) {
  const cut = resource.indexOf('?'), table = resource.slice(0, cut);
  const parts = resource.slice(cut + 1).split('&').filter((part) => !/^(order|limit|offset)=/.test(part));
  const asked = /[?&]order=([^&]*)/.exec(resource)?.[1].split(',').filter(Boolean) ?? [];
  const named = new Set(asked.map((term) => term.split('.')[0]));
  const order = [...asked, ...(UNIQUE_ORDER[table] ?? ['id']).filter((column) => !named.has(column)).map((column) => `${column}.asc`)];
  return `${table}?${parts.join('&')}&order=${order.join(',')}&limit=${size}&offset=${offset}`;
}

/** Os mesmos filtros, sem ordem e com uma linha só: o que interessa é o total que vem junto. */
const onlyTotal = (resource) => `${resource.replace(/([?&])(?:order|limit|offset)=[^&]*/g, '$1').replace(/&{2,}/g, '&').replace(/\?&/, '?').replace(/&$/, '')}&limit=1`;

/**
 * Lê até `limit` linhas. `count` é o total da fonte; `complete` só é verdadeiro com todas elas em mãos.
 * `rows: null` quando a fonte não respondeu uma lista ou não informou o total.
 * `whole`: quem não aceita leitura parcial não busca páginas de uma coleção que já passou do limite.
 * @returns {Promise<{rows:object[]|null, count:number|null, complete:boolean}>}
 */
export async function pagedRows(token, resource, limit, { whole = false } = {}) {
  const read = (path, prefer = WITH_TOTAL) => userSupabaseRequest(token, path, { prefer, returnMetadata: true });
  // Com filtro em tabela ligada (`!inner`), contar repete a junção e a permissão de cada linha. Logo depois de uma carga em lote, sem
  // estatísticas no banco, uma consulta só passava do tempo limite. O total vai à parte, ao mesmo tempo, com o próprio tempo.
  // De uma operação só, a junção tem uma linha: segue numa ida.
  const apart = resource.includes('!inner(') && !/[?&]facility_id=eq\./.test(resource);
  const [first, total] = apart ? await Promise.all([read(resource, ROWS), read(onlyTotal(resource))]) : await read(resource).then((answer) => [answer, answer]);
  if (!Array.isArray(first?.data) || !total?.countKnown) return { rows: null, count: null, complete: false };
  const { count } = total, target = Math.min(count, limit), size = first.data.length;
  if (size >= target || size === 0 || (whole && count >= limit)) return { rows: first.data, count, complete: size === count };
  // A fonte cortou: a leitura recomeça do início em ordem estável, no tamanho de página que ela aceita.
  const offsets = Array.from({ length: Math.ceil(target / size) }, (_, index) => index * size), pages = [];
  for (let at = 0; at < offsets.length; at += AT_ONCE) {
    const batch = await Promise.all(offsets.slice(at, at + AT_ONCE).map(async (offset) => {
      // Página recusada também cai aqui: a fonte responde 416 quando saíram registros e o deslocamento passou do total.
      const wanted = Math.min(size, target - offset), page = await read(pageResource(resource, offset, wanted), apart ? ROWS : WITH_TOTAL).catch(() => null);
      // Página fora do lugar, menor que o pedido ou com outro total: os registros mudaram no meio, ou a fonte ignorou a página.
      return Array.isArray(page?.data) && page.data.length === wanted && (apart || page.count === count) && page.start === offset ? page.data : null;
    }));
    if (batch.includes(null)) return { rows: first.data, count, complete: false };
    pages.push(...batch);
  }
  // Páginas sem total próprio: o total é conferido de novo no fim.
  if (apart && (await read(onlyTotal(resource)).catch(() => null))?.count !== count) return { rows: first.data, count, complete: false };
  const rows = pages.flat();
  return { rows, count, complete: rows.length === count };
}
