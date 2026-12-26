// O que o mercado esperava e o que espera (Focus), no painel de um acontecimento e no elo do fato. Tudo vem de
// economic-twin/expectations; aqui só se desenha. Lê depois do resto: nada na tela espera pela fonte.
import { aheadRows, CDI_NOTE, EXPECTATION_BOUNDARY, EXPECTATION_HYPOTHESIS, expectationOperationReason, expectationReason, expectationScenarios, expectedValue, rangeText, resultText, surveyState, surveyText } from '../../../lib/finance/market-expectation-copy.mjs';
import { operationReason } from '../../../lib/finance/economic-event-copy.mjs';
import { signedAmount } from '../../../lib/finance/twin-changes-copy.mjs';
import { el, plural, textSpan } from '../core.js';
import { button, errorState, linkButton, mutedText, skeleton } from '../ui.js';

const small = (text) => mutedText(text, 'span');
const signed = (value) => signedAmount(value, 'BRL').replace('-', '−');

function ifConfirmed(read) {
  const { if_confirmed: impact } = read;
  if (read.kind === 'cdi') return [mutedText(CDI_NOTE)];
  if (impact.status !== 'calculated') return [mutedText(expectationReason(impact.reason))];
  const left = impact.operations.filter((row) => row.flow === null);
  return [
    el('dl', { class: 'chain-amounts' }, el('div', {}, [el('dt', { text: 'Parcelas, se a mediana se confirmar' }), el('dd', {}, [el('strong', { class: 'num', text: signed(impact.flow.delta) }),
      small(`${impact.flow.horizon_months ? `Próximos ${plural(impact.flow.horizon_months, 'mês', 'meses')}` : 'Até o vencimento'}, em relação ao valor publicado`)])])),
    impact.flow.operations > 1 ? el('ul', { class: 'context-amounts', role: 'list' }, impact.operations.filter((row) => row.flow !== null).map((row) => el('li', {}, [textSpan(row.name ?? 'Operação sem nome'), el('strong', { class: 'num', text: signed(row.flow) })]))) : null,
    left.length ? el('ul', { class: 'impact-list', role: 'list' }, left.map((row) => el('li', { text: `Fora do cálculo: ${row.name ?? 'operação sem nome'} (${expectationOperationReason(row.reason) ?? operationReason(row.reason) ?? 'faltam dados'}).` }))) : null,
    mutedText(EXPECTATION_HYPOTHESIS[impact.hypothesis])
  ].filter(Boolean);
}

function content(ctx, read, scope, onRetry) {
  const rows = aheadRows(read), result = resultText(read.kind, read.result), prepared = read.if_confirmed.operations.length && expectationScenarios(read);
  return [
    result ? el('div', { 'data-testid': 'expectation-result' }, [el('p', { text: result }), small(`Mediana antes do resultado. ${surveyText(read.result, read.result.surveyed_on)}`)]) : null,
    read.result === undefined && ['ipca', 'selic'].includes(read.kind) ? mutedText('O que o mercado esperava deste resultado não pôde ser lido agora.') : null,
    rows.length ? el('ul', { class: 'context-amounts', role: 'list', 'data-testid': 'expectation-ahead' }, rows.map((row) => el('li', {}, [
      textSpan(row.label.charAt(0).toUpperCase() + row.label.slice(1)), el('strong', { class: 'num', text: expectedValue(read.surveyed_kind, row.median) }), small(`Mediana, ${rangeText(read.surveyed_kind, row)}`)]))) : null,
    rows.length ? small(surveyText({ respondents: rows.at(-1).respondents }, read.survey.surveyed_on)) : null,
    surveyState(read.survey_state) ? mutedText(surveyState(read.survey_state)) : null,
    read.survey_state === 'unread' ? el('div', { class: 'form-actions' }, button('Tentar novamente', { size: 'sm', onClick: onRetry })) : null,
    ...(read.survey_state === 'current' ? ifConfirmed(read) : []),
    prepared ? el('div', { class: 'form-actions' }, linkButton('Testar como cenário', ctx.href(`/finance/economic-impact.html?${new URLSearchParams({ entidade: scope.legal_entity_id, cenario: read.kind, expectativa: '1' })}#fatores`), { size: 'sm' })) : null,
    el('p', { class: 'muted' }, [textSpan(`${EXPECTATION_BOUNDARY} `), el('a', { href: read.source.page, target: '_blank', rel: 'noopener noreferrer', text: 'Ver a fonte' })])
  ].filter(Boolean);
}

export const readExpectations = (ctx, scope, kind) => ctx.api(`economic-twin/expectations?${new URLSearchParams({ ...scope, event: kind })}`);

/** Bloco que se preenche sozinho. A leitura é uma só por indicador, mesmo que o elo seja redesenhado. */
export function expectationBlock(ctx, { scope, kind }) {
  const node = el('div', { class: 'stack expectation', 'aria-live': 'polite', 'data-testid': 'expectation' });
  async function load() {
    node.replaceChildren(skeleton(2));
    try { node.replaceChildren(...content(ctx, await readExpectations(ctx, scope, kind), scope, load)); }
    catch (error) { node.replaceChildren(errorState({ title: 'As expectativas de mercado não puderam ser lidas', error, onRetry: load })); }
  }
  load();
  return node;
}
