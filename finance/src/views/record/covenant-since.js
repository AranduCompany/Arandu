// O que mudou na dívida registrada desde o fim do período medido. O número medido não muda; a pessoa vê se ele ainda descreve a
// dívida de hoje e testa a cláusula com ela. Só aparece no último período medido, e só quando algo mudou.
import { cutoffToday, el, formatDate, moneyIn, plural, textSpan } from '../../core.js';
import { linkButton, mutedText } from '../../ui.js';
import { lazySection, recordLink } from '../context-panel.js';
import { debtSinceMeasurement, riseAgainstRoom } from '../../../../lib/finance/debt-since-measurement.mjs';
import { debtOfClause, registryOf } from '../../../../lib/finance/registered-debt.mjs';
import { indexMargin } from '../../../../lib/finance/covenant-room.mjs';
import { canSimulateClause, clauseScenarioHref } from '../../../../lib/finance/covenant-scenario-link.mjs';

const SHOWN = 4;
const AGAINST = { beyond: 'a alta é maior do que a folga da medição', level: 'a alta é praticamente igual à folga da medição', within: 'a alta cabe na folga da medição' };
const pct = (value) => `${value < 0.1 ? 'menos de 0,1' : `cerca de ${value.toLocaleString('pt-BR')}`}%`;

function moved(row, from, to) {
  const down = row.delta.startsWith('-'), size = row.delta.replace('-', '');
  return el('p', {}, row.delta === '0.00' ? textSpan(`Na carteira, a dívida é a mesma dos dois dias: ${moneyIn(row.after, row.currency)}.`)
    : [textSpan('Na carteira, a dívida '), el('strong', { text: `${down ? 'caiu' : 'subiu'} ${moneyIn(size, row.currency)}` }), textSpan(`${row.share_pct === null ? '' : ` (${pct(row.share_pct)})`}: de ${moneyIn(row.before, row.currency)} em ${formatDate(from)} para ${moneyIn(row.after, row.currency)} em ${formatDate(to)}.`)]);
}

/** @param {{ period:object, facts:object, readPeriods:() => Promise<{rows:object[]}> }} options @returns seção do painel ou nulo quando a cláusula não mede dívida */
export function sinceMeasurement(ctx, { period, facts, readPeriods }) {
  const limit = facts.has_data && facts.measured_value !== null ? debtOfClause(facts, period.title, period.legal_entity_id ?? null) : null, today = cutoffToday();
  if (!limit || limit.part === 'part' || !(period.period_end < today)) return null;
  const clause = { ...facts, kind: period.kind, title: period.title, obligation_id: period.obligation_id, legal_entity_id: period.legal_entity_id };
  const debt = (on) => ctx.api(`registered-debt?${new URLSearchParams({ organization_id: ctx.organization.id, on, ...(period.legal_entity_id ? { legal_entity_id: period.legal_entity_id } : {}) })}`).then(({ registry }) => registryOf(registry, limit.part));
  return lazySection('Dívida depois da medição', { testid: 'record-since',
    read: async () => {
      const { rows } = await readPeriods();
      // Um período posterior já medido é o que vale: este é histórico.
      if (rows.some((row) => row.period_end > period.period_end && row.facts?.measured_value !== null && row.facts?.measured_value !== undefined)) return null;
      const [before, now] = await Promise.all([debt(period.period_end), debt(today)]);
      return debtSinceMeasurement(before, now);
    },
    render: (change) => {
      if (!change || change.state === 'same' || (change.state === 'partial' && !change.entered.length && !change.left.length)) return null;
      const names = (rows, lead) => (rows.length ? el('li', {}, [textSpan(`${lead}: `), ...rows.slice(0, SHOWN).flatMap((row, i) => [i ? textSpan('; ') : null, recordLink(ctx, 'operacao', row.facility_id, row.operation), row.amount ? textSpan(`, ${moneyIn(row.amount, row.currency)}`) : null]).filter(Boolean), textSpan(rows.length > SHOWN ? `; e mais ${rows.length - SHOWN}.` : '.')]) : null);
      const against = riseAgainstRoom(change, { margin: indexMargin(facts, period.title), net: limit.net });
      return [
        ...change.currencies.filter((row) => row.before !== '0.00' || row.after !== '0.00').map((row) => moved(row, period.period_end, today)),
        change.state === 'partial' ? el('p', { text: `Falta saldo de alguma operação em um dos dois dias. Por isso, não dá para dizer quanto a dívida mudou desde ${formatDate(period.period_end)}.` }) : null,
        change.entered.length || change.left.length ? el('ul', { class: 'impact-list', role: 'list' }, [names(change.entered, plural(change.entered.length, 'dívida que não estava na medição', 'dívidas que não estavam na medição')), names(change.left, plural(change.left.length, 'dívida que saiu', 'dívidas que saíram'))].filter(Boolean)) : null,
        against ? el('p', { class: against.reach === 'within' ? null : 'warn-text', text: `Com o mesmo EBITDA, ${AGAINST[against.reach]}, de ${pct(against.room_pct)}.` }) : null,
        mutedText(`O índice medido não muda. A próxima medição usa a dívida do fim do próximo período.${limit.net ? ' A cláusula usa dívida líquida: o caixa também conta.' : ''}`),
        canSimulateClause(clause) ? el('div', { class: 'context-links' }, linkButton('Testar a cláusula com a dívida de hoje', ctx.href(clauseScenarioHref(clause)), { size: 'sm', variant: 'secondary' })) : null
      ].filter(Boolean);
    } });
}
