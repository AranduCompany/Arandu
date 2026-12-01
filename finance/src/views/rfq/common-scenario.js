// Cenário comum de crédito na aba Comparação: as propostas de crédito sob o
// mesmo valor e prazo declarados pela empresa. O cálculo é de
// lib/finance/credit-scenario.mjs (o mesmo motor da comparação). Não há
// destaque de "melhor" nem ordenação: só a diferença factual entre as estimativas.

import { el, money } from '../../core.js';
import { button, field, mutedText } from '../../ui.js';
import { commonCreditScenarios, validateCommonScenario, MAX_COMMON_SCENARIOS, COMMON_SCENARIO_NOTICE } from '../../../../lib/finance/credit-scenario.mjs';

export function commonScenarioPanel(rfq, proposals) {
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
    const row = el('div', { class: 'scenario-grid', dataset: { scenario: String(n) } }, [
      field({ label: 'Nome', control: label }),
      field({ label: 'Valor (R$)', control: amount, required: true }),
      field({ label: 'Prazo (meses)', control: term, required: true })
    ]);
    const item = { label, amount, term, row };
    scenarios.push(item);
    list.append(row);
    if (n > 1) row.append(button('Remover cenário', { size: 'sm', variant: 'ghost', onClick: () => { scenarios.splice(scenarios.indexOf(item), 1); row.remove(); } }));
  };

  const run = () => {
    const parsed = scenarios.map((item) => validateCommonScenario({ label: item.label.value, amount: item.amount.value, term: item.term.value }));
    const bad = parsed.find((entry) => !entry.ok);
    if (bad) { result.replaceChildren(el('p', { class: 'callout callout-error compact', role: 'alert', text: bad.reason })); return; }
    let out;
    try {
      out = commonCreditScenarios('credit', proposals.map((p) => ({ id: p.id, provider_name: p.provider_name, currency: p.currency, terms: p.terms })), parsed.map((entry) => entry.value));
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
      el('td', { class: 'num', dataset: { label: 'Parcela estimada' } }, [row.estimate ? money(row.installment) : mutedText(row.reason, 'span')]),
      el('td', { class: 'num', dataset: { label: 'Custo total estimado' } }, [row.estimate ? money(row.total_cost) : mutedText('—', 'span')])
    ]));
    const spread = scenario.spread
      ? el('p', { class: 'small', text: `Diferença entre a maior e a menor estimativa calculável: ${money(scenario.spread.difference)}.` })
      : mutedText(scenario.estimable_count === 1 ? 'Só uma proposta é calculável neste cenário; não há diferença a comparar.' : 'Nenhuma proposta é calculável neste cenário.', 'p');
    return el('section', { class: 'stack-sm', 'aria-label': `Resultado do ${scenario.label}` }, [
      el('h4', { class: 'small', text: `${scenario.label}: ${money(scenario.offered_amount)} em ${scenario.term_months} meses` }),
      el('table', { class: 'data-table' }, [
        el('thead', {}, el('tr', {}, [el('th', { text: 'Instituição' }), el('th', { class: 'num', text: 'Parcela estimada' }), el('th', { class: 'num', text: 'Custo total estimado' })])),
        el('tbody', {}, rows)
      ]),
      spread
    ]);
  };

  addScenario();
  body.append(el('p', { class: 'small muted', text: 'Use o mesmo valor e prazo para comparar propostas com condições diferentes. A taxa e as tarifas de cada instituição são mantidas.' }), list,
    el('div', { class: 'row-actions' }, [
      button('Adicionar cenário', { size: 'sm', iconName: 'plus', onClick: () => addScenario() }),
      button('Calcular cenário comum', { size: 'sm', variant: 'primary', iconName: 'scale', onClick: run })
    ]), result);
  return details;
}
