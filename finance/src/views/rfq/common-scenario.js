// Cenário comum de crédito na aba Comparação: as propostas de crédito sob o
// mesmo valor e prazo declarados pela empresa. O cálculo é de
// lib/finance/credit-scenario.mjs (o mesmo motor da comparação). Não há
// destaque de "melhor" nem ordenação: só a diferença factual entre as estimativas.

import { el, money } from '../../core.js';
import { button, field, mutedText } from '../../ui.js';
import { commonCreditScenarios, validateCommonScenario, MAX_COMMON_SCENARIOS, COMMON_SCENARIO_NOTICE } from '../../../../lib/finance/credit-scenario.mjs';
import { buildAmortizationSchedule, presentValueSchedule } from '../../../../lib/finance/amortization.mjs';
import { estimateEarlySettlement } from '../../../../lib/finance/early-settlement.mjs';
import { structuredSimulator } from './structured-simulator.js';
import { indexedSimulator } from './indexed-simulator.js';

// Parcela exibida: PRICE tem parcela única; SAC começa na maior e termina na menor;
// pagamento único aparece como um só pagamento no vencimento.
function installmentLabel(row) {
  if (row.inputs?.grace) return el('span', { text: `Carência ${money(row.installment)} · última ${money(row.last_installment)}` });
  if (row.system === 'bullet') return el('span', { text: `${money(row.installment)} no vencimento` });
  if (row.system === 'sac') return el('span', { text: `1ª ${money(row.installment)} · última ${money(row.last_installment)}` });
  return el('span', { text: money(row.installment) });
}

// Cronograma montado sob demanda, a partir das mesmas entradas do cálculo.
function scheduleDetails(row) {
  const details = el('details', { class: 'comparison-evidence' });
  details.append(el('summary', { text: 'Ver cronograma' }));
  let built = false;
  details.addEventListener('toggle', () => {
    if (!details.open || built) return;
    built = true;
    const { inputs } = row;
    const schedule = buildAmortizationSchedule({
      system: inputs.amortization,
      principal: inputs.offered_amount,
      monthlyRatePct: inputs.interest_rate_month,
      termMonths: inputs.term_months,
      feesAmount: inputs.fees_amount,
      ...(inputs.grace ? { grace: inputs.grace } : {})
    });
    if (!schedule.ok) {
      details.append(el('p', { class: 'callout callout-error compact', role: 'alert', text: schedule.reason }));
      return;
    }
    const body = schedule.rows.map((line) => el('tr', {}, [
      el('td', { class: 'num', dataset: { label: 'Período' }, text: String(line.period) }),
      el('td', { class: 'num', dataset: { label: 'Saldo inicial' }, text: money(line.opening_balance) }),
      el('td', { class: 'num', dataset: { label: 'Juros' }, text: line.capitalized ? `${money(line.interest)} (capitalizados)` : money(line.interest) }),
      el('td', { class: 'num', dataset: { label: 'Amortização' }, text: money(line.amortization) }),
      el('td', { class: 'num', dataset: { label: 'Parcela' }, text: line.installment ? money(line.installment) : '—' }),
      el('td', { class: 'num', dataset: { label: 'Saldo final' }, text: money(line.closing_balance) })
    ]));
    const referencePeriod = el('input', { class: 'input', type: 'number', min: '0', max: String(inputs.term_months), step: '1' });
    const settlementFee = el('input', { class: 'input', type: 'text', inputmode: 'decimal' });
    const settlementResult = el('div', { 'aria-live': 'polite' });
    const calculateSettlement = () => {
      const feeText = settlementFee.value.trim().replace(',', '.');
      const periodText = referencePeriod.value.trim();
      const value = estimateEarlySettlement({ system: inputs.amortization, principal: inputs.offered_amount, monthlyRatePct: inputs.interest_rate_month, termMonths: inputs.term_months, feesAmount: inputs.fees_amount, ...(inputs.grace ? { grace: inputs.grace } : {}) }, { afterPeriod: periodText === '' ? NaN : Number(periodText), settlementFee: feeText === '' ? NaN : Number(feeText) });
      if (!value.ok) { settlementResult.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: value.reason })); return; }
      settlementResult.replaceChildren(el('p', { text: `Saldo de principal ${money(value.principal_balance)} + custo informado ${money(value.settlement_fee)} = liquidação estimada ${money(value.settlement_total)}. Parcelas futuras ${money(value.remaining_installments)}; diferença nominal ${money(value.nominal_difference)}.` }), el('p', { class: 'small muted', text: value.assumptions.join('. ') + '.' }));
    };
    for (const input of [referencePeriod, settlementFee]) input.addEventListener('input', () => settlementResult.replaceChildren());
    const discount = el('input', { class: 'input', type: 'text', inputmode: 'decimal' });
    const pvResult = el('div', { 'aria-live': 'polite' });
    discount.addEventListener('input', () => pvResult.replaceChildren());
    const calculatePresentValue = () => {
      const value = presentValueSchedule({ system: inputs.amortization, principal: inputs.offered_amount, monthlyRatePct: inputs.interest_rate_month, termMonths: inputs.term_months, feesAmount: inputs.fees_amount, ...(inputs.grace ? { grace: inputs.grace } : {}) }, discount.value.trim().replace(',', '.'));
      if (!value.ok) { pvResult.replaceChildren(el('p', { role: 'alert', class: 'callout callout-error compact', text: value.reason })); return; }
      pvResult.replaceChildren(el('p', { text: `Valor presente estimado: ${money(value.total)} (inclui ${money(value.fees_at_start)} de tarifas à vista). Taxa de desconto: ${value.discount_rate_month_pct}% ao mês.` }),
        el('p', { class: 'small muted', text: 'Cada parcela é descontada até o período inicial e arredondada em centavos, meio para cima; o total soma esses valores e a tarifa à vista. Não é CET nem valor de liquidação antecipada.' }),
        el('div', { class: 'table-scroll' }, [el('table', { class: 'data-table' }, [
          el('thead', {}, el('tr', {}, ['Período', 'Fluxo', 'Valor presente'].map((text) => el('th', { text })))),
          el('tbody', {}, value.rows.map((flow) => el('tr', {}, [el('td', { text: String(flow.period), dataset: { label: 'Período' } }), el('td', { text: money(flow.cash_flow), dataset: { label: 'Fluxo' } }), el('td', { text: money(flow.present_value), dataset: { label: 'Valor presente' } })])))
        ])]));
    };
    details.append(
      el('p', { class: 'small muted', text: `${schedule.label}. ${schedule.rounding}` }),
      el('div', { class: 'table-scroll' }, [el('table', { class: 'data-table' }, [
        el('thead', {}, el('tr', {}, ['Período', 'Saldo inicial', 'Juros', 'Amortização', 'Parcela', 'Saldo final'].map((text) => el('th', { class: 'num', text })))),
        el('tbody', {}, body)
      ])]),
      el('p', { class: 'small muted', text: `Total de juros ${money(schedule.totals.interest)}; total de parcelas ${money(schedule.totals.installments)}${schedule.totals.fees ? `; tarifas ${money(schedule.totals.fees)}` : ''}.` }),
      ...(schedule.residue
        ? [el('p', { class: 'small muted', text: `Resíduo de arredondamento de ${money(schedule.residue)} ${row.system === 'sac' ? 'na última amortização' : 'na última parcela'}, em relação à primeira ${row.inputs?.grace ? 'amortizante' : ''}.`  })]
        : []),
      field({ label: 'Taxa de desconto (% ao mês)', control: discount }),
      button('Calcular valor presente', { size: 'sm', onClick: calculatePresentValue }), pvResult,
      el('h4', { text: 'Liquidação antecipada estimada' }),
      el('p', { class: 'small muted', text: 'Referência logo após o pagamento do período escolhido; informe o custo conhecido de liquidação, inclusive zero se não houver.' }),
      field({ label: 'Após período (zero para início)', control: referencePeriod }),
      field({ label: 'Custo de liquidação (R$)', control: settlementFee }),
      button('Estimar liquidação', { size: 'sm', onClick: calculateSettlement }), settlementResult
    );
  });
  return details;
}

export function commonScenarioPanel(rfq, proposals, ctx) {
  const details = el('details', { class: 'comparison-evidence common-scenario', id: 'common-credit-scenario' });
  details.append(el('summary', { text: 'Cenário comum de crédito (mesmo valor e prazo para todas)' }));
  const body = el('div', { class: 'stack' });
  details.append(body);
  const list = el('div', { class: 'stack-sm' });
  const result = el('div', { class: 'stack', 'aria-live': 'polite' });
  const scenarios = [];

  const addScenario = (seed = {}) => {
    if (scenarios.length >= MAX_COMMON_SCENARIOS) return;
    const n = scenarios.length + 1;
    const label = el('input', { class: 'input', maxlength: '80', value: seed.label || `Cenário ${n}` });
    const amount = el('input', { class: 'input', type: 'text', inputmode: 'decimal', value: seed.amount || '', placeholder: 'Ex.: 100000' });
    const term = el('input', { class: 'input', type: 'number', min: '1', max: '600', step: '1', value: seed.term || '' });
    const grace = el('input', { class: 'input', type: 'number', min: '0', max: '599', step: '1', value: seed.grace || '0' });
    const row = el('div', { class: 'scenario-grid', dataset: { scenario: String(n) } }, [
      field({ label: 'Nome', control: label }),
      field({ label: 'Valor (R$)', control: amount, required: true }),
      field({ label: 'Prazo (meses)', control: term, required: true }),
      field({ label: 'Carência de principal (meses; juros pagos)', control: grace })
    ]);
    const item = { label, amount, term, grace, row };
    scenarios.push(item);
    list.append(row);
    if (n > 1) row.append(button('Remover cenário', { size: 'sm', variant: 'ghost', onClick: () => { scenarios.splice(scenarios.indexOf(item), 1); row.remove(); } }));
  };

  const run = () => {
    const parsed = scenarios.map((item) => validateCommonScenario({ label: item.label.value, amount: item.amount.value, term: item.term.value, graceMonths: item.grace.value }));
    const bad = parsed.find((entry) => !entry.ok);
    if (bad) { result.replaceChildren(el('p', { class: 'callout callout-error compact', role: 'alert', text: bad.reason })); return; }
    let out;
    try {
      // Objetos recebidos inteiros: origin e currency chegam ao motor sem perda.
      out = commonCreditScenarios('credit', proposals, parsed.map((entry) => entry.value));
    } catch (error) {
      result.replaceChildren(el('p', { class: 'callout callout-error compact', role: 'alert', text: error.message }));
      return;
    }
    result.replaceChildren(...out.scenarios.map(scenarioBlock), el('p', { class: 'small muted', text: COMMON_SCENARIO_NOTICE }),
      el('details', { class: 'comparison-evidence' }, [el('summary', { text: 'Premissas do cenário comum' }), el('ul', {}, out.assumptions.map((text) => el('li', { text })))]));
  };

  const scenarioBlock = (scenario) => {
    const rows = scenario.rows.map((row) => el('tr', {}, [
      el('td', { class: 'cell-primary', text: row.provider_name }),
      el('td', { class: 'num', dataset: { label: 'Parcela estimada' } }, [row.estimate ? installmentLabel(row) : mutedText(row.reason, 'span')]),
      el('td', { class: 'num', dataset: { label: 'Custo total estimado' } }, [row.estimate ? money(row.total_cost) : mutedText('—', 'span')]),
      el('td', { dataset: { label: 'Cronograma' } }, [row.estimate ? scheduleDetails(row) : mutedText('—', 'span')])
    ]));
    const spread = scenario.spread
      ? el('p', { class: 'small', text: `Diferença entre a maior e a menor estimativa calculável: ${money(scenario.spread.difference)}.` })
      : mutedText(scenario.estimable_count === 1 ? 'Só uma proposta é calculável neste cenário; não há diferença a comparar.' : 'Nenhuma proposta é calculável neste cenário.', 'p');
    return el('section', { class: 'stack-sm', 'aria-label': `Resultado do ${scenario.label}` }, [
      el('h4', { class: 'small', text: `${scenario.label}: ${money(scenario.offered_amount)} em ${scenario.term_months} meses${scenario.grace_months ? `; ${scenario.grace_months} meses de carência com juros pagos` : ''}` }),
      el('table', { class: 'data-table' }, [
        el('thead', {}, el('tr', {}, [el('th', { text: 'Instituição' }), el('th', { class: 'num', text: 'Parcela estimada' }), el('th', { class: 'num', text: 'Custo total estimado' }), el('th', { text: 'Cronograma' })])),
        el('tbody', {}, rows)
      ]),
      spread
    ]);
  };

  addScenario();
  const form = el('form', { 'aria-label': 'Premissas do cenário comum', class: 'stack' });
  form.addEventListener('submit', event => event.preventDefault());
  form.append(el('p', { class: 'small muted', text: 'Use o mesmo valor e prazo para comparar propostas com condições diferentes. O prazo inclui a carência. A taxa e as tarifas de cada instituição são mantidas. A carência informada é hipótese do cenário, não altera a proposta; juros são pagos durante a carência.' }), list,
    el('div', { class: 'row-actions' }, [
      button('Adicionar cenário', { size: 'sm', iconName: 'plus', onClick: () => addScenario() }),
      button('Calcular cenário comum', { size: 'sm', variant: 'primary', iconName: 'scale', onClick: run })
    ]), result);
  body.append(form, indexedSimulator());
  return el('div', { class: 'stack' }, [details, structuredSimulator(ctx)]);
}
