// Endereço dos registros que abrem num painel ao lado da tela. Um link leva `data-record`: o clique simples abre o painel; em
// outra aba, ou se o painel não carregar, vale o `href`, que é a página completa. O valor também vai para `?painel=`.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAGES = Object.freeze({
  operacao: (id) => `/finance/portfolio.html#facility-${id}`,
  contrato: (id) => `/finance/contracts.html?abrir=contrato#contract-${id}`,
  // Covenant é um período; obrigação é a cláusula, que tem vários períodos.
  covenant: (id) => `/finance/covenants.html?id=${id}`,
  obrigacao: (id) => `/finance/covenants.html?obligation_id=${id}`,
  instituicao: (id) => `/finance/providers.html?provider_id=${id}`,
  investigacao: (id) => `/finance/investigations.html?investigacao=${id}`,
  missao: (id) => `/finance/missions.html?missao=${id}`,
  documento: () => null
});
export const RECORD_KINDS = Object.freeze(Object.keys(PAGES));

/** Tipo do resultado da busca → tipo do painel. O que não está aqui abre a própria página. */
export const SEARCH_RECORDS = Object.freeze({ facility: 'operacao', contract: 'contrato', covenant: 'obrigacao', provider: 'instituicao', investigation: 'investigacao', mission: 'missao' });

export const recordRef = (kind, id) => (Object.hasOwn(PAGES, kind) && UUID.test(String(id ?? '')) ? `${kind}:${String(id).toLowerCase()}` : null);

export function parseRecordRef(value) {
  const [kind, id, ...rest] = String(value ?? '').split(':');
  const ref = rest.length ? null : recordRef(kind, id);
  return ref ? { kind, id: id.toLowerCase(), ref } : null;
}

export const recordPage = (kind, id) => (recordRef(kind, id) ? PAGES[kind](id) : null);

/** Atributos do link. Sem identificador válido o link continua um link comum. */
export function recordAttrs(kind, id) {
  const ref = recordRef(kind, id);
  return ref ? { 'data-record': ref, 'aria-haspopup': 'dialog' } : {};
}

/** Os mesmos atributos para um registro que a fila já trouxe resolvido (`{ ref }`). */
export const recordRefAttrs = (record) => (record?.ref ? { 'data-record': record.ref, 'aria-haspopup': 'dialog' } : {});

const FROM_PAGE = Object.freeze({ contracts: ['contrato', null, 'contract'], portfolio: ['operacao', null, 'facility'], providers: ['instituicao', 'provider_id'], missions: ['missao', 'missao'], investigations: ['investigacao', 'investigacao'] });

/** Registro a que um endereço do próprio espaço leva, ou null. Endereço com `acao` pede um formulário: continua sendo a página. */
export function refFromHref(href) {
  const match = /^\/finance\/([a-z-]+)\.html(\?[^#]*)?(#.*)?$/.exec(String(href ?? ''));
  if (!match) return null;
  const params = new URLSearchParams(match[2] ?? '');
  if (params.has('acao')) return null;
  if (match[1] === 'covenants') return recordRef('covenant', params.get('id')) ?? recordRef('obrigacao', params.get('obligation_id'));
  const [kind, param, anchor] = FROM_PAGE[match[1]] ?? [];
  if (!kind) return null;
  return recordRef(kind, param ? params.get(param) : new RegExp(`^#${anchor}-(.+)$`).exec(match[3] ?? '')?.[1]);
}

/** Os mesmos atributos a partir do endereço que a tela já monta. */
export function attrsForHref(href) {
  const ref = refFromHref(href);
  return ref ? { 'data-record': ref, 'aria-haspopup': 'dialog' } : {};
}

/** Link para um endereço do espaço: leva à página e, quando ela é de um registro, abre o painel dele no clique simples. */
export const linkAttrs = (ctx, path) => ({ href: ctx.href(path), ...attrsForHref(path) });
