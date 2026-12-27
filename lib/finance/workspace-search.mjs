// Busca e ações do espaço (Ctrl/⌘+K): páginas, ações e registros num só lugar. Puro: recebe o que a pessoa pode fazer e
// devolve listas; quem decide quais registros existem é o servidor (finance-search.mjs), sob a RLS da pessoa.
import { navItems } from './navigation.mjs';
import { parseRecordRef } from './record-links.mjs';
import { SEARCH_KIND_LABELS, WORKSPACE_KIND_LABELS } from './command-center.mjs';
import { SCENARIO_KINDS } from './economic-scenario-kinds.mjs';
import { JOURNEYS } from './economic-investigation-copy.mjs';

export const foldText = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
export const KIND_LABELS = Object.freeze({ ...SEARCH_KIND_LABELS, provider: 'Contraparte', spend: 'Custo financeiro', ...WORKSPACE_KIND_LABELS });
/** Título do grupo na lista: plural, na ordem em que os registros interessam a quem cuida da dívida. */
export const GROUPS = Object.freeze([
  ['recent', 'Abertos há pouco'], ['page', 'Ir para'], ['action', 'Fazer'],
  ['facility', 'Operações de dívida'], ['contract', 'Contratos'], ['covenant', 'Covenants'], ['investigation', 'Investigações'], ['mission', 'Missões'], ['entity', 'Empresas do grupo'],
  ['provider', 'Contrapartes'], ['task', 'Tarefas'], ['document', 'Documentos'], ['rfq', 'Solicitações'], ['proposal', 'Propostas'],
  ['implementation', 'Implantação'], ['performance', 'Performance'], ['spend', 'Custos financeiros']
]);

// `page`: chave do menu a que a ação pertence. Se a página não existe no modo atual, a ação também não aparece.
// `can`: permissão (ou permissões) que a própria tela exige. Aqui ela só evita oferecer o que a tela recusaria.
const ACTIONS = Object.freeze([
  ...JOURNEYS.map((row) => ({ page: 'economicInvestigations', can: 'edit_scenario', title: `Investigar: ${row.title}`, detail: 'Investigação com plano e fontes', path: `/finance/investigations.html?iniciar=${row.id}`, words: `nova analisar ${row.text}` })),
  ...Object.entries(SCENARIO_KINDS).map(([kind, row]) => ({ page: 'economicImpact', title: `Simular: ${row.label}`, detail: 'Cenários', path: `/finance/economic-impact.html?cenario=${kind}`, words: `cenario simulacao choque ${row.about}` })),
  { page: 'economicCenter', title: 'Calendário financeiro', detail: 'Parcelas, covenants, contratos e prazos por mês', path: '/finance/calendar.html', words: 'agenda vencimentos parcelas prazos datas meses' },
  { page: 'economicTwin', title: 'Qualidade dos dados', detail: 'O que falta registrar e onde resolver', path: '/finance/data-quality.html', words: 'cobertura lacunas pendencias saldo cronograma completar cadastro' },
  { page: 'economicCenter', title: 'Montar o relatório executivo', detail: 'Resumo do período para reunião', path: '/finance/executive-report.html', words: 'cfo diretoria exportar' },
  { page: 'portfolio', can: 'edit_profile', title: 'Importar dívidas de uma planilha', detail: 'CSV ou XLSX, com prévia', path: '/finance/portfolio.html?acao=importar-dividas', words: 'excel operacoes facilities saldo' },
  { page: 'portfolio', can: 'edit_profile', title: 'Atualizar saldos das operações', detail: 'Vários saldos em uma tela', path: '/finance/portfolio.html?acao=atualizar-saldos', words: 'extrato saldo devedor limite usado mensal fechamento fotografia' },
  { page: 'portfolio', can: 'edit_profile', title: 'Registrar pagamentos das operações', detail: 'Parcelas vencidas sem lançamento, em uma tela', path: '/finance/portfolio.html?acao=registrar-pagamentos', words: 'extrato parcela paga juros baixa mensal fechamento' },
  { page: 'portfolio', can: 'create_rfq', title: 'Conferir pagamentos lançados pela equipe', detail: 'O que espera a sua conferência, por extrato', path: '/finance/portfolio.html?acao=conferir-pagamentos', words: 'verificar aprovar segregacao comprovante extrato' },
  { page: 'portfolio', can: 'edit_profile', title: 'Importar cronogramas de amortização', detail: 'CSV ou XLSX, com prévia', path: '/finance/portfolio.html?acao=importar-cronogramas', words: 'excel parcelas vencimento' },
  { page: 'portfolio', can: 'edit_profile', title: 'Registrar cronogramas das operações', detail: 'Pelas condições de cada contrato', path: '/finance/portfolio.html?acao=registrar-cronogramas', words: 'parcelas amortizacao sac price vencimento' },
  { page: 'portfolio', can: ['create_rfq', 'edit_profile'], title: 'Registrar contratos das operações em CDI e IPCA', detail: 'Termos que o cálculo do índice usa', path: '/finance/portfolio.html?acao=registrar-contratos', words: 'percentual spread convencao defasagem inflacao aviso previo' },
  { page: 'portfolio', can: 'edit_profile', title: 'Importar pagamentos de uma planilha', detail: 'CSV ou XLSX, com prévia', path: '/finance/portfolio.html?acao=importar-pagamentos', words: 'excel extrato juros principal pago baixa' },
  { page: 'portfolio', can: 'edit_profile', title: 'Registrar operação de dívida', detail: 'Carteira de dívida', path: '/finance/portfolio.html?acao=registrar-facility', words: 'facility emprestimo financiamento' },
  { page: 'contracts', can: 'create_rfq', title: 'Registrar contrato existente', detail: 'Contratos', path: '/finance/contracts.html?acao=registrar-contrato', words: 'cadastrar' },
  { page: 'providers', can: 'create_rfq', title: 'Cadastrar instituição', detail: 'Contrapartes', path: '/finance/providers.html?acao=cadastrar-instituicao', words: 'banco contraparte' },
  { page: 'rfqs', can: 'create_rfq', title: 'Criar solicitação', detail: 'Pedir condições a instituições', path: '/finance/new-rfq.html', words: 'credito adquirencia rfq cotacao' }
]);

/** Páginas e ações disponíveis para esta pessoa, neste modo. */
export function commandItemsFor({ audience, mode, can }) {
  const pages = navItems(audience, mode).map((item) => ({ kind: 'page', title: item.label, detail: item.areaLabel === item.label ? '' : item.areaLabel, path: item.path, icon: item.icon, words: item.hint ?? '' }));
  const keys = new Set(navItems(audience, mode).map((item) => item.key));
  const actions = audience === 'provider' ? [] : ACTIONS.filter((item) => keys.has(item.page) && [item.can ?? []].flat().every(can)).map(({ title, detail, path, words }) => ({ kind: 'action', title, detail, path, words }));
  return [...pages, ...actions];
}

const words = (term) => foldText(term).split(/\s+/).filter(Boolean);
/** 0: o título começa com o termo; 1: o título contém tudo; 2: só o detalhe ou as palavras de apoio; null: não casa. */
export function matchRank(item, term) {
  const parts = words(term);
  const title = foldText(item.title);
  if (title.startsWith(parts.join(' '))) return 0;
  if (parts.every((part) => title.includes(part))) return 1;
  const all = `${title} ${foldText(item.detail)} ${foldText(item.words)} ${foldText(KIND_LABELS[item.kind])}`;
  return parts.every((part) => all.includes(part)) ? 2 : null;
}

/**
 * Lista exibida, já agrupada. Sem termo: recentes, páginas e ações. Com termo: registros primeiro; páginas e ações sobem
 * só quando o nome delas começa com o que foi digitado ("cen" leva a Cenários, não a um registro que cita o termo).
 */
export function commandList({ term, items, recent = [], records = [], limit = 8 }) {
  const order = new Map(GROUPS.map(([kind], index) => [kind, index]));
  if (!words(term).length) return [...recent.map((row) => ({ ...row, group: 'recent' })), ...items.map((row) => ({ ...row, group: row.kind }))];
  const scored = items.map((item) => ({ item, rank: matchRank(item, term) })).filter((row) => row.rank !== null).sort((a, b) => a.rank - b.rank);
  const direct = scored.filter((row) => row.rank === 0).map((row) => row.item);
  const others = ['page', 'action'].flatMap((kind) => scored.filter((row) => row.rank > 0 && row.item.kind === kind).slice(0, limit).map((row) => row.item));
  const found = records.map((row, index) => ({ row, index })).sort((a, b) => (order.get(a.row.kind) ?? 99) - (order.get(b.row.kind) ?? 99) || a.index - b.index).map(({ row }) => row);
  const directSorted = direct.sort((a, b) => order.get(a.kind) - order.get(b.kind));
  // Um grupo aparece uma vez só: páginas e ações que ficaram para o fim não repetem o título das que subiram.
  const late = others.filter((item) => !directSorted.some((row) => row.kind === item.kind));
  const joined = directSorted.flatMap((item, i) => (directSorted[i + 1]?.kind === item.kind ? [item] : [item, ...others.filter((row) => row.kind === item.kind)]));
  return [...joined, ...found, ...late].map((row) => ({ ...row, group: row.kind }));
}

// ───────── Abertos há pouco ─────────
// Fica na aba (sessionStorage), por empresa, e some ao sair. Guarda só o título e o endereço do que a pessoa abriu daqui.
export const RECENT_KEY = 'arandu-recentes';
const RECENT_MAX = 6;
export const pushRecent = (list, row) => [{ kind: row.kind, title: String(row.title).slice(0, 160), detail: String(row.detail ?? '').slice(0, 160), path: row.path, ...(row.record ? { record: row.record } : {}) }, ...list.filter((item) => item.path !== row.path || (item.record ?? null) !== (row.record ?? null))].slice(0, RECENT_MAX);
/** Só entradas bem formadas e endereços do próprio espaço: o conteúdo da aba não decide para onde a busca leva. */
export const readRecent = (raw, organizationId) => {
  try {
    const saved = JSON.parse(raw || 'null');
    if (saved?.org !== organizationId || !Array.isArray(saved.rows)) return [];
    return saved.rows.filter((row) => row && typeof row.title === 'string' && /^\/(finance|provider)\/[a-z-]+\.html(?:[?#][^\s<>"]*)?$/.test(row.path) && (row.kind === 'page' || row.kind === 'action' || Object.hasOwn(KIND_LABELS, row.kind)))
      .map(({ record, ...row }) => (parseRecordRef(record) ? { ...row, record } : row)).slice(0, RECENT_MAX);
  } catch { return []; }
};
