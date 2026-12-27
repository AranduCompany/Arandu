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
const GROUP = 100;

/** O mesmo recurso, na ordem pedida mais o desempate único, limitado a uma página. */
export function pageResource(resource, offset, size) {
  const cut = resource.indexOf('?'), table = resource.slice(0, cut);
  const parts = resource.slice(cut + 1).split('&').filter((part) => !/^(order|limit|offset)=/.test(part));
  const asked = /[?&]order=([^&]*)/.exec(resource)?.[1].split(',').filter(Boolean) ?? [];
  const named = new Set(asked.map((term) => term.split('.')[0]));
  const order = [...asked, ...(UNIQUE_ORDER[table] ?? ['id']).filter((column) => !named.has(column)).map((column) => `${column}.asc`)];
  return `${table}?${parts.join('&')}&order=${order.join(',')}&limit=${size}&offset=${offset}`;
}

/** Junta as leituras de cada grupo na ordem que o recurso pede (datas, identificadores e textos simples). */
function inOrder(resource, rows) {
  const terms = (/[?&]order=([^&]*)/.exec(resource)?.[1] ?? '').split(',').filter(Boolean).map((term) => ({ column: term.split('.')[0], sign: term.split('.').includes('desc') ? -1 : 1 }));
  return rows.sort((a, b) => {
    for (const { column, sign } of terms) {
      const [x, y] = [a[column] ?? '', b[column] ?? ''];
      if (x !== y) return x < y ? -sign : sign;
    }
    return 0;
  });
}

/**
 * Lê até `limit` linhas. `count` é o total da fonte; `complete` só é verdadeiro com todas elas em mãos.
 * `rows: null` quando a fonte não respondeu uma lista ou não informou o total.
 * `whole`: quem não aceita leitura parcial não busca páginas de uma coleção que já passou do limite.
 * `facilities` / `contracts`: só as linhas destas operações ou destes contratos, em grupos. `null` não recorta; lista vazia não tem o que ler.
 * Uma lista só não serve: o PostgREST devolve o endereço num cabeçalho, e com cerca de 430 identificadores a resposta passa de 16 KB e
 * falha. Recortar pela empresa com uma junção também não: ela repete a permissão de cada operação para cada pagamento e, logo depois de
 * uma importação, 540 pagamentos levavam 7 s e 1.890 levavam 24 s, contra 0,2 s e 0,6 s pela lista.
 * @returns {Promise<{rows:object[]|null, count:number|null, complete:boolean}>}
 */
export async function pagedRows(token, resource, limit, { whole = false, facilities = null, contracts = null } = {}) {
  if (!facilities && !contracts) return readPages(token, resource, limit, whole);
  const column = facilities ? 'facility_id' : 'contract_id', ids = [...new Set(facilities ?? contracts)], groups = Array.from({ length: Math.ceil(ids.length / GROUP) }, (_, index) => ids.slice(index * GROUP, (index + 1) * GROUP)), reads = [];
  for (let at = 0; at < groups.length; at += AT_ONCE) {
    reads.push(...await Promise.all(groups.slice(at, at + AT_ONCE).map((group) => readPages(token, `${resource}&${column}=in.(${group.join(',')})`, limit, whole))));
  }
  if (reads.some((read) => !read.rows)) return { rows: null, count: null, complete: false };
  if (reads.length === 1) return reads[0];
  const count = reads.reduce((sum, read) => sum + read.count, 0), rows = inOrder(resource, reads.flatMap((read) => read.rows)).slice(0, limit);
  return { rows, count, complete: rows.length === count && reads.every((read) => read.complete) };
}

async function readPages(token, resource, limit, whole) {
  const read = (path) => userSupabaseRequest(token, path, { prefer: 'count=exact', returnMetadata: true });
  const first = await read(resource);
  if (!Array.isArray(first?.data) || !first.countKnown) return { rows: null, count: null, complete: false };
  const { count } = first, target = Math.min(count, limit), size = first.data.length;
  if (size >= target || size === 0 || (whole && count >= limit)) return { rows: first.data, count, complete: size === count };
  // A fonte cortou: a leitura recomeça do início em ordem estável, no tamanho de página que ela aceita.
  const offsets = Array.from({ length: Math.ceil(target / size) }, (_, index) => index * size), pages = [];
  for (let at = 0; at < offsets.length; at += AT_ONCE) {
    const batch = await Promise.all(offsets.slice(at, at + AT_ONCE).map(async (offset) => {
      // Página recusada também cai aqui: a fonte responde 416 quando saíram registros e o deslocamento passou do total.
      const wanted = Math.min(size, target - offset), page = await read(pageResource(resource, offset, wanted)).catch(() => null);
      // Página fora do lugar, menor que o pedido ou com outro total: os registros mudaram no meio, ou a fonte ignorou a página.
      return Array.isArray(page?.data) && page.data.length === wanted && page.count === count && page.start === offset ? page.data : null;
    }));
    if (batch.includes(null)) return { rows: first.data, count, complete: false };
    pages.push(...batch);
  }
  const rows = pages.flat();
  return { rows, count, complete: rows.length === count };
}
