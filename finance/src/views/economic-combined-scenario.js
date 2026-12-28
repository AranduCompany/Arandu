// Cenário combinado (ARA-51): juros, inflação, câmbio e EBITDA no mesmo pedido. A pessoa declara as hipóteses, o servidor
// roda um motor por fator e devolve um quadro; esta tela só desenha. Fator sem registro na entidade não aparece no formulário.
import { el, icon, textSpan } from '../core.js';
import { field, tag } from '../ui.js';
import { renderBlock, basisTag } from './economic-blocks.js';
import { FORMULA_HINT, clausesSayFormula, followClause } from './economic-param-form.js';
import { outsideOperations } from './scenario-outside.js';
import { gapText } from '../../../lib/finance/economic-investigation-copy.mjs';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { withoutGenericGaps } from '../../../lib/finance/scenario-outside.mjs';
import { scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { COVERAGE_PERIODS } from '../../../lib/finance/coverage-proposals.mjs';
import { COMBINED_MAX_ALTERNATIVES, COMBINED_NOTE_COPY, COMBINED_ROW_COPY, COMBINED_STEPS, combinedCalls, combinedTitle, covenantAllNature } from '../../../lib/finance/economic-combined-scenario.mjs';

const input = (name) => el('input', { class: 'input', name, type: 'text', autocomplete: 'off' });
const select = (name, options) => el('select', { class: 'input', name }, [el('option', { value: '', text: 'Escolha' }), ...options.map(([value, text]) => el('option', { value, text }))]);
/** O número que a cláusula lê: dívida (onde o dólar entra) ou despesa financeira (onde o CDI entra). */
const DENOMINATOR = { fx: 'A dívida que a cláusula lê.', cdi: 'A despesa financeira que a cláusula lê.', unknown: 'A dívida ou a despesa financeira que a cláusula lê.' };
const ABSENT = { cdi: 'juros (nenhuma operação em CDI)', ipca: 'inflação (nenhuma operação em IPCA)', usd: 'câmbio (nenhuma operação em dólar)', covenants: 'EBITDA (nenhum covenant financeiro ativo)' };

/** @param {object|null} factors o que está registrado; null = ainda não consultado (mostra todos os fatores). `debtOf`: como em paramFields. */
export function combinedForm(factors, { debtOf = null } = {}) {
  const has = (key) => { const value = factors?.[key]; return value === null || value === undefined ? true : Array.isArray(value) ? value.length > 0 : value > 0; };
  // Fator que só as outras empresas ou as unidades desta têm: entra no formulário por causa do covenant que as soma.
  const elsewhere = (key) => !has(key) && (factors?.group?.[key] > 0 || factors?.units?.[key] > 0);
  const asked = (key) => has(key) || elsewhere(key);
  const controls = {};
  const add = (name, label, control, extra = {}) => { controls[name] = control; return field({ label, control, optionalLabel: false, ...extra }); };
  const alternatives = Array.from({ length: COMBINED_MAX_ALTERNATIVES }, (_, i) => {
    const key = (name) => `alternatives.${i}.${name}`;
    const nodes = [
      add(key('label'), 'Nome do cenário', input(key('label'))),
      asked('cdi') && add(key('shock_pp'), 'Choque no CDI (p.p.)', input(key('shock_pp'))),
      asked('cdi') && add(key('cdi_pct'), 'ou nível do CDI (% a.a.)', input(key('cdi_pct'))),
      has('ipca') && add(key('ipca_annual_pct'), 'IPCA anual (%)', input(key('ipca_annual_pct'))),
      asked('usd') && add(key('rate'), 'Dólar (R$ por US$)', input(key('rate'))),
      asked('usd') && add(key('shock_pct'), 'ou variação do dólar (%)', input(key('shock_pct'))),
      has('covenants') && add(key('ebitda_pct'), 'Variação do EBITDA (%)', input(key('ebitda_pct')))
    ].filter(Boolean);
    controls[key('label')].value = `Alternativa ${i + 1}`;
    return el('fieldset', { class: 'eco-param-row' }, [el('legend', { text: `Alternativa ${i + 1}${i ? ' (opcional)' : ''}` }), ...nodes]);
  });
  const base = el('fieldset', { class: 'eco-param-row' }, [el('legend', { text: 'Base' }),
    el('p', { class: 'muted', text: 'Usa o CDI e o dólar publicados pelo Banco Central até a data de corte. Preencha só o que você quer variar.' }),
    has('ipca') && add('base.ipca_annual_pct', 'IPCA anual da base (%)', input('base.ipca_annual_pct'), { hint: 'Necessário só se alguma alternativa mudar o IPCA.' })].filter(Boolean));
  const covenants = factors?.covenants;
  let amountField, periodField;
  const covenant = has('covenants') ? el('fieldset', { class: 'eco-param-row impact-wide' }, [el('legend', { text: 'Covenant (opcional)' }),
    el('p', { class: 'muted impact-wide', text: 'Mostra o índice com o EBITDA do cenário. O dólar também muda o índice de dívida, e o CDI, o índice de juros.' }),
    add('covenant.covenant_title', 'Covenant', Array.isArray(covenants) ? select('covenant.covenant_title', covenants.map((title) => [title, title])) : input('covenant.covenant_title')),
    add('covenant.form', 'Fórmula', select('covenant.form', [['denominator_over_ebitda', 'Denominador ÷ EBITDA'], ['ebitda_over_denominator', 'EBITDA ÷ denominador']]), clausesSayFormula(factors?.clauses) ? { hint: FORMULA_HINT } : {}),
    add('covenant.ebitda_brl', 'EBITDA declarado (R$)', input('covenant.ebitda_brl')),
    amountField = add('covenant.denominator_brl', 'Denominador declarado (R$)', input('covenant.denominator_brl'), { hint: DENOMINATOR.unknown }),
    periodField = add('covenant.denominator_months', 'Período da despesa', select('covenant.denominator_months', Object.entries(COVERAGE_PERIODS)), { hint: 'Só para covenant de juros. Leva o CDI do cenário ao índice.' })]) : null;
  const title = controls['covenant.covenant_title'], amount = controls['covenant.denominator_brl'];
  followClause(title, controls['covenant.form'], factors?.clauses);
  // Cláusula registrada de dívida não tem período de despesa: o campo sai, e o que sobrou nele não vai no pedido.
  const fitClause = () => {
    if (!covenant) return;
    const factor = factors?.clauses?.find((row) => row.title === title.value)?.factor;
    periodField.hidden = factor === 'fx';
    amountField.querySelector('.field-hint').textContent = DENOMINATOR[factor] ?? DENOMINATOR.unknown;
  };
  title?.addEventListener('change', fitClause);
  const known = covenant && debtOf ? debtOf({ title, control: amount, clauses: () => factors?.clauses, next: controls['covenant.ebitda_brl'] }) : null;
  if (known) covenant.append(known.node);
  const left = Object.keys(ABSENT).filter((key) => !asked(key));
  const lent = ['cdi', 'usd'].filter(elsewhere), borrowed = lent.map((key) => ({ cdi: 'em CDI', usd: 'em dólar' })[key]).join(' nem ');
  const from = (who) => lent.some((key) => factors[who]?.[key] > 0);
  const lender = [from('units') ? 'no covenant da empresa, que soma as unidades dela' : null, from('group') ? 'no covenant do grupo, que soma as outras empresas' : null].filter(Boolean).join(', e ');
  return {
    nodes: [base, borrowed ? el('p', { class: 'muted impact-wide', text: `Esta empresa não tem operação ${borrowed}. O campo entra só ${lender}.` }) : null, ...alternatives, covenant, left.length ? el('p', { class: 'muted impact-wide', text: `Fora deste cenário, por falta de registro: ${left.map((key) => ABSENT[key]).join('; ')}.` }) : null].filter(Boolean),
    refresh: () => { fitClause(); known?.refresh(); },
    /** { args } para a rota combinada ou { errors } em texto. */
    read() {
      const scenario = { alternatives: Array.from({ length: COMBINED_MAX_ALTERNATIVES }, () => ({})) };
      for (const [name, control] of Object.entries(controls)) {
        const value = control.value.trim();
        if (!value || name === 'covenant.denominator_months' && periodField.hidden) continue;
        const [group, a, b] = name.split('.');
        if (group === 'alternatives') scenario.alternatives[Number(a)][b] = value;
        else (scenario[group] ??= {})[a] = value;
      }
      scenario.alternatives = scenario.alternatives.filter((row) => Object.keys(row).some((key) => key !== 'label'));
      const plan = combinedCalls(scenario);
      return plan.errors ? { errors: plan.errors } : { args: scenario };
    }
  };
}

const OPERATOR = { lt: 'menor que', le: 'até', eq: 'igual a', ge: 'pelo menos', gt: 'maior que' };
const times = (value) => `${Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}x`;
const signed = (value) => (Number(value) === 0 ? 'Sem variação' : `${value.startsWith('-') ? '−' : '+'}${brl(value.replace('-', ''))}`);

const RATIO_STATUS = { within: ['Dentro do limite', 'success'], beyond: ['Além do limite', 'warning'], partial: ['Conta parcial', 'neutral'], not_comparable: ['Não comparável', 'neutral'] };

/** Limite do covenant em texto. */
export const limitText = (row) => `Limite: ${OPERATOR[row.operator] ?? ''} ${times(row.threshold)}`;

/** Valor de uma célula do quadro: base e saldo em reais, variação com sinal, índice com a situação frente ao limite. */
export function scenarioCell(cell) {
  if (cell.kind === 'text') return textSpan(cell.value ?? 'Não calculado');
  if (cell.kind === 'unread') return textSpan('Taxa oficial não lida');
  if (cell.kind === 'total' && cell.value !== null) return el('span', {}, [textSpan(brl(cell.value)), el('small', { class: 'muted', text: ' valor, sem variação' })]);
  if (cell.kind === 'money') return cell.value === null ? textSpan('Não calculado') : el('span', {}, [textSpan(brl(cell.value)), cell.month ? el('small', { class: 'muted', text: ` em ${displayPeriod(cell.month)}` }) : null].filter(Boolean));
  if (cell.kind === 'ratio') {
    if (cell.value === null) return textSpan('Não calculado');
    return el('span', {}, [textSpan(times(cell.value)), ' ', tag(...(RATIO_STATUS[cell.status] ?? RATIO_STATUS.not_comparable)),
      ...(cell.denominator ? [el('br'), el('small', { class: 'muted', text: `${cell.denominator_kind === 'debt' ? 'dívida' : 'despesa'} de ${brl(cell.denominator)}` })] : [])]);
  }
  if (cell.value === null || cell.value === undefined) return textSpan(cell.kind === 'base' ? 'Referência' : 'Não calculado');
  return textSpan(cell.kind === 'base' ? brl(cell.value) : signed(cell.value));
}

const outside = (count) => `${count} ${count === 1 ? 'operação ficou' : 'operações ficaram'} fora`;

/** De onde vem a variação somada no covenant do grupo ou de uma empresa com unidades, uma a uma. */
function companyTable(row, scenarios) {
  const heads = scenarios.slice(1).map((label) => `${label} (variação)`);
  const title = row.denominator_kind === 'debt' ? 'Variação da dívida por empresa' : 'Variação da despesa por empresa';
  return el('details', { class: 'eco-details' }, [el('summary', { text: `${row.title}: ${title.toLowerCase()}` }),
    el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': title }, [
      el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Empresa' }), ...heads.map((text) => el('th', { scope: 'col', class: 'num', text }))])),
      el('tbody', {}, row.companies.map((company) => el('tr', {}, [
        el('td', { class: 'cell-primary' }, [company.id ? el('a', { href: `/finance/economic-impact.html?entidade=${encodeURIComponent(company.id)}`, text: company.name }) : textSpan(company.name), ...(company.partial ? [el('br'), el('small', { class: 'muted', text: outside(company.partial) })] : [])]),
        ...heads.map((head, index) => el('td', { class: 'num', 'data-label': head, text: company.added ? signed(company.added[index + 1]) : 'Não calculado' }))])))
    ])),
    row.unassigned ? el('p', { class: 'muted small', text: `${outside(row.unassigned)}: sem empresa definida no cadastro, ou de empresa que não foi lida.` }) : null
  ].filter(Boolean));
}

function summaryTable({ scenarios, rows, notes = [] }) {
  const heads = scenarios.map((label, index) => (index === 0 ? `${label} (valor)` : `${label} (variação)`));
  return el('section', { class: 'eco-block' }, [
    el('header', { class: 'eco-block-head' }, [el('h4', { text: 'O que muda em cada cenário' }), basisTag('simulated')]),
    el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': 'O que muda em cada cenário' }, [
      el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Efeito' }), ...heads.map((text) => el('th', { scope: 'col', class: 'num', text }))])),
      el('tbody', {}, rows.map((row) => {
        const copy = COMBINED_ROW_COPY[row.id];
        const label = row.title ? combinedTitle(row.id, row.title) : copy.label;
        const nature = row.id === 'covenant_all' ? `${covenantAllNature(row)}. ${limitText(row)}` : row.months ? `${copy.nature} (${displayPeriod(row.months.from)} a ${displayPeriod(row.months.through)})`
          : row.threshold ? `${copy.nature}. ${limitText(row)}` : copy.nature;
        return el('tr', {}, [el('td', { class: 'cell-primary' }, [el('strong', { text: label }), el('br'), el('small', { class: 'muted', text: nature })]),
          ...row.cells.map((cell, index) => el('td', { class: 'num', 'data-label': heads[index] }, scenarioCell(cell)))]);
      }))
    ])),
    ...notes.map((note) => el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(COMBINED_NOTE_COPY[note] ?? COMBINED_NOTE_COPY.denominator_not_read)])),
    el('p', { class: 'muted small', text: 'Cada linha é uma natureza diferente e as linhas não se somam. A coluna Base mostra o valor de partida; as outras, a diferença. No covenant, todas mostram o índice.' })
  ]);
}

/** Quadro e detalhe por fator. */
export function renderCombined(result, { ctx, entity }) {
  const failed = result.steps.filter((step) => step.status !== 'calculated');
  const done = result.steps.filter((step) => step.status === 'calculated');
  const name = (step) => COMBINED_STEPS[step.step]?.label ?? 'Fator';
  // A mesma operação pode sair de dois fatores: cada linha diz de qual. Lacuna já dita na lista não se repete no detalhe.
  const left = result.steps.flatMap((step) => step.outside ?? []), said = new Set(left.map((row) => row.gap));
  const others = (step) => step.coverage_gaps.filter((gap) => !said.has(gap));
  // Quando nenhum canal pôde ser calculado, o motor diz o motivo de cada um; as operações vêm na lista logo abaixo.
  const why = (step) => {
    const reasons = others(step);
    if (step.reason !== 'no_calculable_channel' || !step.coverage_gaps.length) return scenarioRefusalText(step.reason);
    if (!reasons.length) return 'Nenhuma operação tem os dados que a conta pede. O que falta em cada uma está abaixo.';
    return reasons.length === 1 ? reasons[0].replace(/^(?:CDI|IPCA): /, '') : reasons.map(gapText).join(' ');
  };
  return [
    ...failed.map((step) => el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(`${name(step)}: ${why(step)}`)])),
    result.summary.rows.length ? summaryTable(result.summary) : null,
    outsideOperations(ctx, left, { asOf: result.as_of, entity, factor: true }),
    ...result.summary.rows.filter((row) => row.companies).map((row) => companyTable(row, result.summary.scenarios)),
    ...done.map((step) => el('details', { class: 'eco-details' }, [
      el('summary', { text: `${name(step)}: como foi calculado` }), ...step.blocks.map((block) => renderBlock(block.type === 'callout' && step.outside?.length ? { ...block, text: withoutGenericGaps(block.text) } : block)),
      others(step).length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'O que ficou fora' }, others(step).map((gap) => el('li', { text: gapText(gap) }))) : null,
      step.sources.length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'Fontes' }, step.sources.slice(0, 8).map((x) => el('li', {}, [basisTag(x.basis), ' ', x.href?.startsWith('/finance/') ? el('a', { href: x.href, text: x.label }) : textSpan(x.label)]))) : null
    ].filter(Boolean)))
  ].filter(Boolean);
}
