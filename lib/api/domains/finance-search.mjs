import { HttpError, json, clean } from '../../api-core.mjs';
import { memberOrganization, query, rest, rpc } from './finance-core.mjs';
import { SEARCH_KINDS, WORKSPACE_KINDS } from '../../finance/command-center.mjs';

// Busca do espaço da empresa. A função fin_search cobre contratação, contratos, tarefas e covenants. Operações, entidades,
// investigações, missões e documentos são lidos das próprias tabelas com o token da pessoa: quem decide o que aparece é a
// RLS de cada uma. A resposta traz só navegação (título, situação, instituição); nunca valor, taxa, nota ou premissa.
const PAGE = 20;
const PER_KIND = 6;
const PROVIDERS = 50;
const term4like = (term) => term.replace(/[\\%_]/g, '\\$&').replaceAll('*', '_');
const pattern = (term) => `"*${term4like(term).replace(/["\\]/g, '\\$&')}*"`;
const like = (columns, term) => `or=${encodeURIComponent(`(${columns.map((column) => `${column}.ilike.${pattern(term)}`).join(',')})`)}`;

// Guardado no Arandu (arquivo com versões) e referência externa são o mesmo tipo para quem busca: "Documentos".
const STORED_AT = { rfq: (r) => `/finance/rfq.html?id=${r.entity_id}#documentos`, proposal: (r) => (r.rfq_id ? `/finance/rfq.html?id=${r.rfq_id}#propostas` : ''),
  contract: (r) => `/finance/contracts.html?abrir=contrato#contract-${r.entity_id}`, profile: () => '/finance/passport.html' };
const SOURCES = Object.freeze({
  stored: { kind: 'document', scope: 'buyer_organization_id', table: 'fin_private_documents', select: 'id,title,entity_type,entity_id,rfq_id', columns: ['title'], order: 'created_at.desc,id.asc', where: 'removed_at=is.null&current_version=gt.0',
    row: (r) => ({ title: r.title, detail: '', status: null, stored: true, href: STORED_AT[r.entity_type]?.(r) ?? '' }) },
  facility: { table: 'fin_facilities', select: 'id,name,status,provider:fin_providers(name)', columns: ['name', 'source_reference'], order: 'maturity_on.asc.nullslast,id.asc',
    row: (r) => ({ title: r.name, detail: r.provider?.name ?? '', status: r.status, href: `/finance/portfolio.html#facility-${r.id}` }) },
  entity: { table: 'fin_legal_entities', select: 'id,legal_name,short_name,kind', columns: ['legal_name', 'short_name'], order: 'legal_name.asc,id.asc', where: 'status=eq.active',
    row: (r) => ({ title: r.short_name || r.legal_name, detail: r.short_name ? r.legal_name : '', status: null, href: `/finance/twin.html?entidade=${r.id}` }) },
  investigation: { table: 'fin_economic_investigations', select: 'id,title,state,as_of,legal_entity_id', columns: ['title'], order: 'updated_at.desc,id.asc',
    row: (r) => ({ title: r.title, detail: r.as_of, status: r.state, href: `/finance/investigations.html?entidade=${r.legal_entity_id}&investigacao=${r.id}` }) },
  mission: { table: 'fin_economic_missions', select: 'id,objective,state,as_of,legal_entity_id', columns: ['objective'], order: 'updated_at.desc,id.asc',
    row: (r) => ({ title: r.objective, detail: r.as_of, status: r.state, href: `/finance/missions.html?entidade=${r.legal_entity_id}&missao=${r.id}` }) },
  document: { table: 'fin_documents', select: 'id,title,entity_type,entity_id', columns: ['title'], order: 'created_at.desc,id.asc', where: 'entity_type=in.(rfq,contract,provider)',
    row: (r) => ({ title: r.title, detail: '', status: null, href: { rfq: `/finance/rfq.html?id=${r.entity_id}#documentos`, contract: `/finance/contracts.html?abrir=contrato#contract-${r.entity_id}`, provider: `/finance/providers.html?provider_id=${r.entity_id}` }[r.entity_type] }) }
});

// Contrato é procurado pelo título e pela instituição, e aparece com os dois: a função do banco só olha e só mostra a instituição.
async function contracts(token, org, term, limit, offset = 0) {
  const providers = await rest(token, `fin_providers?select=id&organization_id=eq.${org}&${like(['name'], term)}&order=id.asc&limit=${PROVIDERS}`);
  const match = [`title.ilike.${pattern(term)}`, ...(providers.length ? [`provider_id.in.(${providers.map((row) => row.id).join(',')})`] : [])];
  const rows = await rest(token, `fin_contracts?select=${encodeURIComponent('id,title,ends_on,provider:fin_providers(name)')}&organization_id=eq.${org}&or=${encodeURIComponent(`(${match.join(',')})`)}&order=ends_on.asc.nullslast,id.asc&limit=${limit}&offset=${offset}`);
  return rows.map((r) => ({ kind: 'contract', id: r.id, title: r.title || `Contrato com ${r.provider?.name ?? 'instituição não informada'}`, detail: r.ends_on ?? '', provider: r.provider?.name ?? '', href: '/finance/contracts.html' }));
}
async function source(token, org, kind, term, limit, offset = 0) {
  const { table, select, columns, order, where, row, kind: shown = kind, scope = 'organization_id' } = SOURCES[kind];
  const rows = await rest(token, `${table}?select=${encodeURIComponent(select)}&${scope}=eq.${org}${where ? `&${where}` : ''}&${like(columns, term)}&order=${order}&limit=${limit}&offset=${offset}`);
  return rows.map((r) => ({ kind: shown, id: r.id, ...row(r) }));
}
// Só documentos: as duas fontes em uma lista, com a mesma página do pedido.
async function documents(token, org, term, offset) {
  const pages = await Promise.all(['stored', 'document'].map((name) => source(token, org, name, term, offset + PAGE + 1)));
  return pages.flat().slice(offset);
}

export async function handleFinanceSearch(req, res, { token, headers }) {
  const params = query(req);
  const { id: org } = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const term = clean(params.get('q')), kind = clean(params.get('type')) || null, offset = Number(params.get('offset') || 0);
  if (term.length < 2 || term.length > 100 || !Number.isInteger(offset) || offset < 0 || offset > 1000 || (kind && !SEARCH_KINDS.includes(kind) && !WORKSPACE_KINDS.includes(kind))) {
    throw new HttpError(400, 'Informe uma busca de 2 a 100 caracteres e um filtro válido.', 'invalid_search');
  }
  const canonical = () => rpc(token, 'fin_search', { p_org: org, p_query: term, p_kind: kind, p_limit: PAGE + 1, p_offset: offset });
  if (kind) {
    const rows = kind === 'document' ? await documents(token, org, term, offset) : kind === 'contract' ? await contracts(token, org, term, PAGE + 1, offset) : WORKSPACE_KINDS.includes(kind) ? await source(token, org, kind, term, PAGE + 1, offset) : await canonical() || [];
    json(res, 200, { ok: true, rows: rows.slice(0, PAGE), has_more: rows.length > PAGE, unavailable: [] }, headers);
    return true;
  }
  // Páginas seguintes continuam só a lista do banco: as outras fontes já foram mostradas na primeira.
  if (offset) {
    const rows = await canonical() || [];
    json(res, 200, { ok: true, rows: rows.slice(0, PAGE), has_more: rows.length > PAGE, unavailable: [] }, headers);
    return true;
  }
  const names = ['document', ...WORKSPACE_KINDS, 'contract'];
  const [main, ...extra] = await Promise.allSettled([canonical(), ...['stored', ...WORKSPACE_KINDS].map((name) => source(token, org, name, term, PER_KIND + 1)), contracts(token, org, term, PER_KIND + 1)]);
  if (main.status === 'rejected') throw main.reason;
  const rows = main.value || [];
  let more = rows.length > PAGE;
  const unavailable = [], found = [];
  extra.forEach((result, i) => {
    // Sessão vencida ou acesso revogado não vira "fonte indisponível".
    if (result.status === 'rejected') { if (result.reason?.status === 401) throw result.reason; if (!unavailable.includes(names[i])) unavailable.push(names[i]); return; }
    if (result.value.length > PER_KIND) more = true;
    found.push(...result.value.slice(0, PER_KIND));
  });
  const seen = new Set();
  const merged = [...found, ...rows.slice(0, PAGE)].filter((row) => { const key = `${row.kind}:${row.id}`; if (seen.has(key)) return false; seen.add(key); return true; });
  json(res, 200, { ok: true, rows: merged, has_more: more, unavailable }, headers);
  return true;
}
