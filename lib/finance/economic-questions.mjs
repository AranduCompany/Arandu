// Perguntas econômicas respondidas sem modelo de IA (ARA-31). A maioria lê economic-twin/structure, a mesma leitura do Digital
// Twin: valores, participações e motivos chegam prontos do servidor, sob o acesso de quem pergunta. Mudanças, pagamentos e missões
// leem as rotas delas e estão em economic-followup-questions.mjs. Função pura.
//
//  - nada é somado entre moedas. A única conta daqui é a parte de cada operação no saldo do próprio índice, em centavos exatos;
//  - o que ficou fora da conta é dito junto da resposta: lista curta nunca parece "é só isso";
//  - seção que não pôde ser lida vira aviso, nunca "não há".
import { centsText } from './debt-concentration.mjs';
import { brDay } from './format.mjs';
import { moneyText, wholeMoney } from './display-text.mjs';
import { outsideTexts } from './group-level-debt.mjs';
import { unavailableText } from './economic-twin-copy.mjs';
import { ENDING_BOUNDARY, endingAmountText, replacementText } from './operation-endings-copy.mjs';
import { covenantOverdue, covenantSituation, covenantValue } from './covenant-panel-copy.mjs';
import { recordPage } from './record-links.mjs';
import { contractHref, dataStep, facilityHref, rootGaps } from './resolution-queue.mjs';
import { FOLLOWUP_ANSWERS } from './economic-followup-questions.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const share = (bps) => (Number.isInteger(bps) ? `${(bps / 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% do saldo` : null);
const join = (...parts) => parts.filter(Boolean).join(' · ');
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const twin = (entity, tab) => `/finance/twin.html?entidade=${encodeURIComponent(entity ?? 'grupo')}#${tab}`;
const NO_OPERATIONS = 'Nenhuma operação ativa registrada neste recorte. Sem registro não há o que responder, e isso não é dívida zero.';

/** O que a soma por moeda não alcança: saldo desconhecido e operação que ainda não começou são coisas diferentes. */
function blindNotes(currencies) {
  return currencies.flatMap((c) => {
    const later = c.operations_not_started ?? 0, blind = (c.operations_without_balance ?? 0) - later;
    return [blind > 0 ? `${c.currency}: ${plural(blind, 'operação sem saldo utilizável não entra', 'operações sem saldo utilizável não entram')} na conta.` : null,
      later > 0 ? `${c.currency}: ${plural(later, 'operação contratada ainda não começou e não entra', 'operações contratadas ainda não começaram e não entram')} na conta.` : null].filter(Boolean);
  });
}

function shares(s, dimension, href) {
  return {
    lead: s.by_currency.map((c) => (c.outstanding === null ? `${c.currency}: nenhuma operação com saldo conhecido.`
      : `Saldo registrado: ${moneyText(c.outstanding, c.currency)} em ${plural(c.operations - (c.operations_without_balance ?? 0), 'operação', 'operações')}.`)),
    rows: s.by_currency.flatMap((c) => (c.dimensions?.[dimension] ?? []).map((item) => ({
      title: `${item.label}: ${moneyText(item.outstanding, c.currency)}`,
      detail: join(share(item.share_bps) && `${share(item.share_bps)} em ${c.currency}`, plural(item.operations, 'operação', 'operações')), href: href(item)
    }))),
    notes: blindNotes(s.by_currency)
  };
}

const cents = (value) => { const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
const partOf = (value, total) => `${(Number((value * 1000n + total / 2n) / total) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const PER_INDEX = 6;
/** Operações com saldo conhecido, juntas pelo índice dentro de cada moeda, do maior saldo para o menor. */
function byIndex(s) {
  const groups = new Map();
  for (const o of s.operations) {
    const value = cents(o.outstanding);
    if (value === null || value === 0n) continue;
    const key = `${o.currency}|${o.indexer ?? ''}`, group = groups.get(key) ?? { currency: o.currency, label: o.indexer ? o.indexer_label : 'Índice não informado', total: 0n, rows: [] };
    group.total += value; group.rows.push({ ...o, value });
    groups.set(key, group);
  }
  const order = s.by_currency.map((c) => c.currency), size = (a, b) => (a === b ? 0 : a > b ? -1 : 1);
  for (const group of groups.values()) group.rows.sort((a, b) => size(a.value, b.value) || a.operation.localeCompare(b.operation, 'pt-BR'));
  return [...groups.values()].sort((a, b) => order.indexOf(a.currency) - order.indexOf(b.currency) || size(a.total, b.total));
}
/** Quantas operações, das maiores, já passam da metade do saldo do índice. */
function halfOf({ rows, total }) {
  let held = 0n, n = 0;
  while (held * 2n <= total) { held += rows[n].value; n += 1; }
  return { n, held };
}

const ANSWERS = {
  ...FOLLOWUP_ANSWERS,

  debt: (data, { entity }) => ({ ...shares(data.structure, 'indexer', () => null),
    source: 'Último saldo registrado de cada operação ativa e indexador do cadastro. O Arandu não verifica os saldos.', more: { label: 'Abrir a estrutura da dívida', href: twin(entity, 'estrutura') } }),

  drivers: (data, { entity, owner }) => {
    const groups = byIndex(data.structure);
    return {
      lead: groups.map((g) => {
        const all = g.rows.length, { n, held } = halfOf(g), total = moneyText(centsText(g.total), g.currency);
        if (all === 1) return `${g.label}: ${total} em 1 operação.`;
        return `${g.label}: ${total} em ${all} operações. ${n === all ? 'O saldo se divide entre todas' : `${n === 1 ? 'Uma delas concentra' : `As ${n} maiores concentram`} ${partOf(held, g.total)}`}.`;
      }),
      rows: groups.flatMap((g) => g.rows.slice(0, PER_INDEX).map((o) => ({ title: `${g.label}: ${o.operation}`, href: facilityHref(o.facility_id),
        detail: join(moneyText(o.outstanding, o.currency), g.rows.length > 1 ? `${partOf(o.value, g.total)} do saldo em ${g.label} (${o.currency})` : null, o.institution, owner(o.entity)) }))),
      notes: [...groups.filter((g) => g.rows.length > PER_INDEX).map((g) => `${g.label}, ${g.currency}: a lista mostra as ${PER_INDEX} maiores de ${g.rows.length}; o total inclui todas.`), ...blindNotes(data.structure.by_currency)],
      source: 'Último saldo registrado de cada operação ativa e indexador do cadastro. Mostra onde está o saldo de cada índice, não o efeito de uma variação dele.',
      empty: 'Nenhuma operação ativa tem saldo conhecido. Sem saldo não dá para dizer qual pesa mais.', more: { label: 'Testar uma variação em Cenários', href: `/finance/economic-impact.html${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}#choques` }
    };
  },

  lenders: (data, { entity }) => ({ ...shares(data.structure, 'institution', (item) => recordPage('instituicao', item.key) ?? twin(entity, 'estrutura')),
    source: 'Último saldo registrado de cada operação ativa e instituição do cadastro. Descreve a concentração; não avalia instituição.', more: { label: 'Abrir a estrutura da dívida', href: twin(entity, 'estrutura') } }),

  due: (data, { entity, owner }) => {
    const s = data.structure, more = { label: 'Abrir a escada de vencimentos', href: twin(entity, 'vencimentos') };
    const source = 'Principal do cronograma registrado, sem juros nem correção. Sem cronograma, o saldo inteiro aparece no vencimento final.';
    if (s.ladder_status !== 'available') return { unread: `Os vencimentos não puderam ser lidos. ${unavailableText(s.ladder_status)}`, more };
    const near = s.by_currency.flatMap((c) => (c.ladder?.buckets ?? []).filter((b) => ['d30', 'd90'].includes(b.key) && b.entries_total).map((b) => ({ ...b, currency: c.currency })));
    const cut = near.filter((b) => b.entries_total > b.entries.length);
    return {
      lead: near.map((b) => `${b.label}: ${moneyText(b.amount, b.currency)} em ${plural(b.entries_total, 'vencimento', 'vencimentos')}.`),
      rows: near.flatMap((b) => b.entries.map((e) => ({ ...e, currency: b.currency }))).sort((a, b) => a.due_on.localeCompare(b.due_on))
        .map((e) => ({ title: `${brDay(e.due_on)}: ${e.operation}`, detail: join(moneyText(e.amount, e.currency), owner(e.entity), e.basis === 'final_maturity' ? 'saldo inteiro no vencimento final, sem cronograma registrado' : null), href: facilityHref(e.facility_id) })),
      notes: [...cut.map((b) => `${b.label}, ${b.currency}: a lista mostra ${b.entries.length} de ${b.entries_total}; o total inclui todos.`),
        ...s.by_currency.filter((c) => c.ladder?.unallocated.length).map((c) => `${moneyText(c.ladder.unallocated_total, c.currency)} em ${plural(new Set(c.ladder.unallocated.map((u) => u.facility_id)).size, 'operação', 'operações')} sem data que se possa usar: esse valor não aparece aqui. Motivo: ${[...new Set(c.ladder.unallocated.map((u) => u.reason).filter(Boolean))].join('; ') || 'não informado'}.`),
        ...blindNotes(s.by_currency)],
      source, empty: 'Nenhum principal com data conhecida vence nos próximos 90 dias.', more
    };
  },

  ending: (data, { entity }) => {
    const e = data.endings;
    if (e?.status !== 'available') return { unread: 'Não foi possível ler quais operações terminam em 90 dias. Isso não indica que nenhuma termine.' };
    return {
      rows: e.items.map((row) => ({ title: row.operation, detail: `${endingAmountText(row)} ${replacementText(row)}`, href: row.state === 'request' ? `/finance/rfq.html?id=${encodeURIComponent(row.request.id)}` : row.contract_id ? contractHref(row.contract_id) : facilityHref(row.facility_id) })),
      notes: e.items.length ? [ENDING_BOUNDARY] : [], source: 'Vencimento final do cadastro, último saldo e solicitações criadas a partir do contrato.',
      empty: 'Nenhuma operação ativa com vencimento final informado termina nos próximos 90 dias.', more: { label: 'Abrir a escada de vencimentos', href: twin(entity, 'vencimentos') }
    };
  },

  covenants: (data, { entity }) => {
    const c = data.covenants, more = { label: 'Abrir covenants no Twin', href: twin(entity, 'covenants') };
    if (c?.status !== 'available') return { unread: `Os covenants não puderam ser lidos. ${unavailableText(c?.reason)}`, more };
    const open = c.items.filter((i) => i.attention !== 'ok'), fine = c.items.length - open.length;
    return {
      rows: open.map((i) => {
        const last = i.last_measurement, limit = i.threshold === null ? 'limite não informado' : `limite ${`${i.operator ?? ''} ${covenantValue(i, i.threshold)}`.trim()}`;
        return { title: i.title, href: recordPage('obrigacao', i.obligation_id) ?? more.href,
          detail: join(covenantSituation(i)[0], i.entity, limit, last ? `última medição ${covenantValue(i, last.value)} em ${brDay(last.period_end)}` : null,
            covenantOverdue(i, brDay), last?.waived_until ? `exceção até ${brDay(last.waived_until)}` : i.next && i.next.due_on !== i.overdue_since ? `próximo prazo ${brDay(i.next.due_on)}` : null) };
      }),
      notes: fine && open.length ? [`${plural(fine, 'outro covenant tem', 'outros covenants têm')} a última medição dentro do limite.`] : [],
      source: 'Cláusulas e medições registradas. Concluir conformidade exige revisão humana, e falta de medição não é conformidade.',
      empty: c.items.length ? `${plural(c.items.length, 'covenant tem', 'covenants têm')} a última medição dentro do limite e nenhum prazo próximo.` : 'Nenhum covenant financeiro ativo registrado neste recorte. Cláusula que não foi registrada não aparece.', more
    };
  },

  gaps: (data, { entity, edits, owner }) => {
    const s = data.structure, known = new Map(s.operations.map((o) => [o.facility_id, o])), by = new Map();
    for (const item of s.coverage) for (const m of item.missing) by.set(m.facility_id, [...(by.get(m.facility_id) ?? []), { ...m, id: item.id }]);
    const cut = s.coverage.filter((item) => item.missing_total > item.missing.length);
    return {
      rows: [...by.values()].map((own) => {
        const gaps = rootGaps(own), step = dataStep(gaps[0].fix ?? gaps[0].id, known.get(gaps[0].facility_id) ?? { facility_id: gaps[0].facility_id }, null, edits);
        return { title: gaps[0].operation, detail: `${join(owner(gaps[0].entity), capital(gaps.map((g) => g.reason).join('; ')))}.`, href: facilityHref(gaps[0].facility_id), step: { label: step.verb, href: step.href } };
      }),
      notes: cut.map((item) => `${item.label}: falta em ${item.missing_total}; a lista mostra ${item.missing.length}.`),
      source: 'Saldo, indexador, contrato, termos, vencimento e cronograma de cada operação ativa.', empty: 'Todas as operações ativas têm saldo, indexador, contrato, termos, vencimento e cronograma.',
      more: { label: 'Abrir a cobertura dos dados', href: twin(entity, 'cobertura') }
    };
  }
};

/** `read`: de onde a resposta vem. Sem ele, a estrutura do Twin, lida uma vez para todas. */
export const ECONOMIC_QUESTIONS = Object.freeze([
  { key: 'debt', group: 'debt', label: 'Quanto devemos e a que índice?' }, { key: 'drivers', group: 'debt', label: 'Quais operações explicam cada índice?' },
  { key: 'lenders', group: 'debt', label: 'Com quem está a dívida?' }, { key: 'changes', group: 'debt', read: 'changes', label: 'O que mudou desde o fim do mês passado?' },
  { key: 'due', group: 'debt', label: 'O que vence nos próximos 90 dias?' }, { key: 'ending', group: 'debt', label: 'Quais operações terminam em 90 dias?' },
  { key: 'payments', group: 'follow', read: 'payments', label: 'Quais pagamentos diferem do cronograma?' }, { key: 'covenants', group: 'follow', label: 'Quais covenants pedem atenção?' },
  { key: 'missions', group: 'follow', read: 'missions', label: 'Quais missões esperam alguém ou nova evidência?' }, { key: 'gaps', group: 'follow', label: 'Que dados faltam para calcular?' }
]);
const OWN_READ = new Set(ECONOMIC_QUESTIONS.filter((q) => q.read).map((q) => q.key));

/**
 * @param {string} key Uma das chaves de ECONOMIC_QUESTIONS.
 * @param {object} data Resposta de economic-twin/structure, ou da rota de `read` da pergunta.
 * @param {{entity?:string|null, edits?:boolean, single?:boolean, entityName?:(id:string)=>string|null, structure?:object|null}} options `entity` nula = visão do grupo; `edits`: quem só consulta chega ao registro. `single`: só há uma
 *   empresa. Com uma empresa só, ou uma escolhida, o nome dela não se repete em cada linha.
 * @returns {{lead:string[], rows:object[], notes:string[], source:string|null, empty:string|null, unread:string|null, more:object|null}}
 */
export function economicAnswer(key, data, { entity = null, edits = false, single = false, entityName = undefined, structure = undefined } = {}) {
  const base = { lead: [], rows: [], notes: [], source: null, empty: null, unread: null, more: null };
  const s = data?.structure;
  // Covenant existe sem operação, e quem tem leitura própria diz o que ficou fora dela; o resto parte das operações ativas.
  const alone = key === 'covenants' || OWN_READ.has(key);
  if (!alone) {
    if (s?.status !== 'available') return { ...base, unread: `A dívida não pôde ser lida. ${unavailableText(s?.reason)}` };
    if (!s.operations_total) return { ...base, empty: NO_OPERATIONS, notes: outsideTexts(s) };
  }
  const out = { ...base, ...ANSWERS[key](data, { entity, edits, entityName, structure, owner: (name) => (entity || single ? null : name) }) };
  const notes = alone || out.unread ? out.notes : [...out.notes, ...outsideTexts(s)];
  const tidy = (row) => ({ ...row, title: wholeMoney(row.title), detail: wholeMoney(row.detail) });
  return { ...out, lead: out.lead.map(wholeMoney), rows: out.rows.map(tidy), notes: notes.map(wholeMoney) };
}
