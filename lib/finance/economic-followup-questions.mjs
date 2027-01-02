// Perguntas econômicas que olham para o tempo e para o trabalho em curso (ARA-31), sem modelo de IA. Cada uma lê uma rota que
// já existe e escreve o que ela devolve: a comparação do Twin, pago × cronograma e a fila de missões. Funções puras.
//
//  - valores, categorias e motivos chegam prontos do servidor; aqui só se organiza e se escreve;
//  - o que não pôde ser lido vira aviso, nunca "nada mudou", "nenhuma diferença" ou "nenhuma missão";
//  - diferença de pagamento não é cobrança indevida, e mudança registrada não explica a causa.
import { brDay } from './format.mjs';
import { moneyText, pluralText } from './display-text.mjs';
import { outsidePaymentsTexts, outsideTexts } from './group-level-debt.mjs';
import { operationActionHref } from './intent-actions.mjs';
import { missionHref } from './mission-state.mjs';
import { FOLLOW_UP_BOUNDARY, missionFollowUp } from './mission-follow-up.mjs';
import { CHANGE_KIND, changesHeadline, covenantLines, debtGap, debtSide, operationLines, signedAmount, startsEmpty, unreadText } from './twin-changes-copy.mjs';

export const PAYMENT_MONTHS = 6;
const SHOWN = 12;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const join = (...parts) => parts.filter(Boolean).join(' · ');
const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0] ?? '');
const scopeOf = (entity) => encodeURIComponent(entity ?? 'grupo');
const facility = (id) => `/finance/portfolio.html#facility-${encodeURIComponent(id)}`;
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const monthName = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
const cutNote = (shown, total, what) => (total > shown ? [`A lista mostra ${shown} de ${total} ${what}.`] : []);

/** Dívida por moeda nos dois momentos. Sem um dos lados não há diferença a dizer. */
function debtLine(row, first) {
  if (first) return `${row.currency}: ${debtSide(row, 'after')} agora.`;
  if (row.known_before && row.known_after && Number(row.delta) === 0) return `${row.currency}: ${debtSide(row, 'after')}, igual nos dois momentos.`;
  const difference = row.known_before && row.known_after ? ` (${signedAmount(row.delta, row.currency)})` : '';
  return `${row.currency}: antes, ${debtSide(row, 'before')}; agora, ${debtSide(row, 'after')}${difference}.`;
}

export const FOLLOWUP_ANSWERS = {
  // `structure`: a estrutura da mesma empresa, só para dizer a dívida que está fora dela; `null` = não foi lida.
  changes: (data, { entity, structure, owner }) => {
    const c = data?.comparison, day = data?.reference?.day ?? null;
    const more = { label: 'Abrir o que mudou no Twin', href: `/finance/twin.html?entidade=${scopeOf(entity)}${day ? `&desde=${day}` : ''}#mudancas` };
    if (!c) return { unread: 'Os dois momentos não puderam ser comparados. Isso não indica que nada tenha mudado.', more };
    const first = startsEmpty(c), since = day ? `Desde o fim de ${brDay(day)}: ` : '', headline = changesHeadline(c);
    const rows = [
      ...c.operations.map((o) => ({ title: o.operation, detail: join(CHANGE_KIND[o.kind]?.[0], owner(o.entity), operationLines(o).join(' ')), href: facility(o.facility_id) })),
      ...c.covenants.map((row) => ({ title: row.title, detail: join('Covenant', covenantLines(row).join(' ')), href: row.period_id ? `/finance/covenants.html?id=${encodeURIComponent(row.period_id)}` : more.href }))
    ];
    return {
      lead: [`${since}${since ? headline.charAt(0).toLowerCase() + headline.slice(1) : headline}`, ...c.debt.map((row) => debtLine(row, first))],
      rows: rows.slice(0, SHOWN),
      notes: [c.unread.length ? unreadText(c.unread) : null, ...c.debt.map(debtGap), ...cutNote(SHOWN, rows.length, 'mudanças'),
        rows.length && c.unchanged ? `${plural(c.unchanged, 'operação ativa continua', 'operações ativas continuam')} sem mudança.` : null,
        ...(entity && structure === null ? ['Não foi possível verificar se há dívida no nível do grupo ou nas unidades, que fica fora desta comparação.'] : outsideTexts(structure)),
        rows.length ? 'A comparação diz o que foi registrado e quando. Ela não explica a causa.' : null].filter(Boolean),
      // A primeira frase já diz quando nada mudou.
      source: 'Cadastro, saldos, contratos, cronogramas e medições como estavam registrados em cada momento.', more
    };
  },

  payments: (data, { entity, edits }) => {
    const more = { label: 'Abrir pago × cronograma', href: `/finance/spend.html?entidade=${scopeOf(entity)}&meses=${PAYMENT_MONTHS}#cronograma` };
    const plan = data?.plan, outside = outsidePaymentsTexts(data);
    if (!plan) return { unread: 'O cronograma não pôde ser lido, então não há com o que comparar os pagamentos. Isso não indica que não exista diferença.', more };
    const [from, to] = [plan.months[0], plan.months.at(-1)], n = plan.counts;
    const period = `De ${from.slice(0, 4) === to.slice(0, 4) ? monthName(from).split(' ')[0] : monthName(from)} a ${monthName(to)}`;
    const source = 'Pagamentos lançados e parcelas de principal do cronograma registrado. Juros não entram: não há projeção de períodos passados.';
    if (!plan.operations.length) return { source, more, notes: outside, empty: `${period}, nenhuma parcela de principal venceu e nenhum pagamento de principal foi lançado. Sem cronograma ou lançamento, não há o que comparar.` };
    const counted = [n.confirmed_difference ? plural(n.confirmed_difference, 'diferença confirmada', 'diferenças confirmadas') : null,
      n.explainable_difference ? plural(n.explainable_difference, 'diferença explicável', 'diferenças explicáveis') : null,
      n.insufficient_data ? plural(n.insufficient_data, 'parcela sem dado para comparar', 'parcelas sem dado para comparar') : null, n.matched ? plural(n.matched, 'parcela igual ao cronograma', 'parcelas iguais ao cronograma') : null].filter(Boolean);
    // O motivo que se repete em várias parcelas é dito uma vez, embaixo da lista.
    const unpaid = (item) => item.status === 'no_payment_record' && !/estornado/.test(item.reason ?? '');
    const LABEL = { confirmed_difference: 'Diferença confirmada', explainable_difference: 'Diferença explicável', insufficient_data: 'Falta dado' };
    return {
      lead: counted.length ? [`${period}: ${listed(counted)}.`] : [],
      rows: plan.items.slice(0, SHOWN).map((item) => ({
        title: `${item.operation}, ${monthName(item.month)}`,
        detail: join(LABEL[item.category] ?? 'A conferir', item.scheduled_principal ? `parcela de ${moneyText(item.scheduled_principal, item.currency)}` : null, item.realized_principal ? `pago ${moneyText(item.realized_principal, item.currency)}` : null,
          item.difference ? `diferença de ${signedAmount(item.difference, item.currency)}` : null, item.category === 'confirmed_difference' ? null : unpaid(item) ? 'venceu e não tem pagamento lançado' : pluralText(item.explanation ?? item.reason ?? '')),
        href: item.facility_id ? facility(item.facility_id) : more.href,
        ...(edits && item.status === 'no_payment_record' && item.facility_id ? { step: { label: 'Registrar pagamento', href: operationActionHref('registrar-pagamento', item.facility_id) } } : {})
      })),
      notes: [...cutNote(SHOWN, plan.items.length, 'parcelas'), plan.items.some(unpaid) ? 'Parcela vencida sem lançamento não prova inadimplência: pode faltar só o registro.' : null, n.confirmed_difference ? 'A causa não está nos dados: pode ser atraso, alteração contratual, amortização extraordinária ou cronograma desatualizado. Diferença não é, por si, cobrança indevida.' : null, ...outside].filter(Boolean),
      source, empty: counted.length ? 'Nenhuma diferença entre o principal pago e a parcela declarada.' : `${period}, nenhuma parcela de principal já venceu.`, more
    };
  },

  missions: (data, { entityName = () => null }) => {
    const more = { label: 'Abrir missões', href: '/finance/missions.html' };
    if (!Array.isArray(data?.groups?.act_now) || !Array.isArray(data?.gaps)) return { unread: 'As missões não puderam ser lidas. Isso não indica que não existam.', more };
    const { rows, gaps, total, summary, data: { missions } } = missionFollowUp(data);
    const moment = (at) => (missions[at].next_on ? `em ${missions[at].next_on}` : missions[at].since ? `desde ${missions[at].since}` : null);
    return {
      lead: total ? [`${plural(total, 'missão', 'missões')}${summary.length > 1 ? `: ${listed(summary)}` : ` ${summary[0].replace(/^\d+ /, '')}`}.`] : [],
      rows: rows.map((row, at) => ({ title: row.objective, detail: join(row.situation, entityName(row.legal_entity_id), moment(at), row.text), href: missionHref(row) })),
      notes: [...gaps, rows.length ? FOLLOW_UP_BOUNDARY : null].filter(Boolean),
      source: 'Missões registradas, a tarefa de cada uma, as observações guardadas e os registros novos depois da última leitura.',
      empty: gaps.length ? 'Nenhuma missão encontrada no que foi possível ler.' : 'Nenhuma missão espera decisão, execução, revisão ou nova evidência.', more
    };
  }
};
