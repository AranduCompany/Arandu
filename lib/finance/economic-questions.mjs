// Perguntas econômicas respondidas sem modelo de IA (ARA-31). Cada resposta é uma leitura de economic-twin/structure, a mesma
// do Digital Twin: valores, participações e motivos chegam prontos do servidor, sob o acesso de quem pergunta. Função pura.
//
//  - nada é somado entre moedas nem calculado aqui;
//  - o que ficou fora da conta é dito junto da resposta: lista curta nunca parece "é só isso";
//  - seção que não pôde ser lida vira aviso, nunca "não há".
import { brDay } from './format.mjs';
import { moneyText, wholeMoney } from './display-text.mjs';
import { outsideTexts } from './group-level-debt.mjs';
import { unavailableText } from './economic-twin-copy.mjs';
import { ENDING_BOUNDARY, endingAmountText, replacementText } from './operation-endings-copy.mjs';
import { covenantOverdue, covenantSituation, covenantValue } from './covenant-panel-copy.mjs';
import { recordPage } from './record-links.mjs';
import { contractHref, dataStep, facilityHref, rootGaps } from './resolution-queue.mjs';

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

const ANSWERS = {
  debt: (data, { entity }) => ({ ...shares(data.structure, 'indexer', () => null),
    source: 'Último saldo registrado de cada operação ativa e indexador do cadastro. O Arandu não verifica os saldos.', more: { label: 'Abrir a estrutura da dívida', href: twin(entity, 'estrutura') } }),

  lenders: (data, { entity }) => ({ ...shares(data.structure, 'institution', (item) => recordPage('instituicao', item.key) ?? twin(entity, 'estrutura')),
    source: 'Último saldo registrado de cada operação ativa e instituição do cadastro. Descreve a concentração; não avalia instituição.', more: { label: 'Abrir a estrutura da dívida', href: twin(entity, 'estrutura') } }),

  due: (data, { entity }) => {
    const s = data.structure, more = { label: 'Abrir a escada de vencimentos', href: twin(entity, 'vencimentos') };
    const source = 'Principal do cronograma registrado, sem juros nem correção. Sem cronograma, o saldo inteiro aparece no vencimento final.';
    if (s.ladder_status !== 'available') return { unread: `Os vencimentos não puderam ser lidos. ${unavailableText(s.ladder_status)}`, more };
    const near = s.by_currency.flatMap((c) => (c.ladder?.buckets ?? []).filter((b) => ['d30', 'd90'].includes(b.key) && b.entries_total).map((b) => ({ ...b, currency: c.currency })));
    const cut = near.filter((b) => b.entries_total > b.entries.length);
    return {
      lead: near.map((b) => `${b.label}: ${moneyText(b.amount, b.currency)} em ${plural(b.entries_total, 'vencimento', 'vencimentos')}.`),
      rows: near.flatMap((b) => b.entries.map((e) => ({ ...e, currency: b.currency }))).sort((a, b) => a.due_on.localeCompare(b.due_on))
        .map((e) => ({ title: `${brDay(e.due_on)}: ${e.operation}`, detail: join(moneyText(e.amount, e.currency), e.entity, e.basis === 'final_maturity' ? 'saldo inteiro no vencimento final, sem cronograma registrado' : null), href: facilityHref(e.facility_id) })),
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

  gaps: (data, { entity, edits }) => {
    const s = data.structure, known = new Map(s.operations.map((o) => [o.facility_id, o])), by = new Map();
    for (const item of s.coverage) for (const m of item.missing) by.set(m.facility_id, [...(by.get(m.facility_id) ?? []), { ...m, id: item.id }]);
    const cut = s.coverage.filter((item) => item.missing_total > item.missing.length);
    return {
      rows: [...by.values()].map((own) => {
        const gaps = rootGaps(own), step = dataStep(gaps[0].fix ?? gaps[0].id, known.get(gaps[0].facility_id) ?? { facility_id: gaps[0].facility_id }, null, edits);
        return { title: gaps[0].operation, detail: `${join(gaps[0].entity, capital(gaps.map((g) => g.reason).join('; ')))}.`, href: facilityHref(gaps[0].facility_id), step: { label: step.verb, href: step.href } };
      }),
      notes: cut.map((item) => `${item.label}: falta em ${item.missing_total}; a lista mostra ${item.missing.length}.`),
      source: 'Saldo, indexador, contrato, termos, vencimento e cronograma de cada operação ativa.', empty: 'Todas as operações ativas têm saldo, indexador, contrato, termos, vencimento e cronograma.',
      more: { label: 'Abrir a cobertura dos dados', href: twin(entity, 'cobertura') }
    };
  }
};

export const ECONOMIC_QUESTIONS = Object.freeze([
  { key: 'debt', label: 'Quanto devemos e a que índice?' }, { key: 'lenders', label: 'Com quem está a dívida?' },
  { key: 'due', label: 'O que vence nos próximos 90 dias?' }, { key: 'ending', label: 'Quais operações terminam em 90 dias?' },
  { key: 'covenants', label: 'Quais covenants pedem atenção?' }, { key: 'gaps', label: 'Que dados faltam para calcular?' }
]);

/**
 * @param {string} key Uma das chaves de ECONOMIC_QUESTIONS.
 * @param {object} data Resposta de economic-twin/structure.
 * @param {{entity?:string|null, edits?:boolean}} options `entity` nula = visão do grupo; `edits`: quem só consulta chega ao registro.
 * @returns {{lead:string[], rows:object[], notes:string[], source:string|null, empty:string|null, unread:string|null, more:object|null}}
 */
export function economicAnswer(key, data, { entity = null, edits = false } = {}) {
  const base = { lead: [], rows: [], notes: [], source: null, empty: null, unread: null, more: null };
  const s = data?.structure;
  // Covenant existe sem operação; o resto parte das operações ativas.
  if (key !== 'covenants') {
    if (s?.status !== 'available') return { ...base, unread: `A dívida não pôde ser lida. ${unavailableText(s?.reason)}` };
    if (!s.operations_total) return { ...base, empty: NO_OPERATIONS, notes: outsideTexts(s) };
  }
  const out = { ...base, ...ANSWERS[key](data, { entity, edits }) };
  const notes = key === 'covenants' || out.unread ? out.notes : [...out.notes, ...outsideTexts(s)];
  const tidy = (row) => ({ ...row, title: wholeMoney(row.title), detail: wholeMoney(row.detail) });
  return { ...out, lead: out.lead.map(wholeMoney), rows: out.rows.map(tidy), notes: notes.map(wholeMoney) };
}
