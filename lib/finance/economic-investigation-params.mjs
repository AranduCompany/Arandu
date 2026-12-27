// Parâmetros das etapas que dependem de valores da pessoa (ARA-31). Espelha os esquemas das ferramentas do servidor:
// não inventa parâmetro, não calcula nada. O navegador só monta os argumentos; o servidor valida e executa.
// Cada campo diz unidade e se é obrigatório. Valores da pessoa entram como hipótese declarada, nunca como observação.
import { SGS_SERIES } from './bcb-sgs-series.mjs';
import { EVENT_NAME } from './economic-event-copy.mjs';
import { FIXED_BASIS_OPTIONS } from './fixed-rate-interest.mjs';
import { moneyInput } from './money-input.mjs';

const SYSTEMS = [['price', 'Price'], ['sac', 'SAC']];
const row = (key, label, unit, extra = {}) => ({ key, label, unit, type: 'text', ...extra });

export const PARAM_FORMS = Object.freeze({
  calculate_cdi_impact: { title: 'Choque no CDI', fields: [row('shock_pp', 'Choque no CDI', 'p.p.', { required: true, hint: 'Ex.: 1 ou -2 ou 0,5' })] },
  get_market_observation: { title: 'Série oficial', submit: 'Registrar observação', intro: 'O servidor lê a última publicação do Banco Central até a data de corte. Você só escolhe a série.', fields: [{ key: 'series_id', label: 'Série do Banco Central', type: 'select', required: true, int: true,
    options: Object.values(SGS_SERIES).map((s) => [String(s.id), `${s.name} (${s.unit})`]) }] },
  trace_economic_impact: { title: 'Caminho de um acontecimento até a dívida', submit: 'Registrar caminho',
    intro: 'O servidor lê a última publicação do Banco Central até a data de corte e segue pelas operações, contratos e parcelas registradas. Você só escolhe o indicador.',
    fields: [{ key: 'indicator', label: 'Indicador', type: 'select', required: true, options: Object.entries(EVENT_NAME) }] },
  compare_cdi_scenarios: { title: 'Cenários de CDI', rows: { min: 2, max: 4, oneOf: ['shock_pp', 'cdi_pct'],
    columns: [row('label', 'Nome do cenário', null, { required: true }), row('shock_pp', 'Choque', 'p.p.'), row('cdi_pct', 'ou nível do CDI', '% a.a.')] } },
  compare_ipca_scenarios: { title: 'Cenários de IPCA', rows: { min: 2, max: 4, oneOf: ['ipca_annual_pct', 'ipca_monthly_pct'],
    columns: [row('label', 'Nome do cenário', null, { required: true }), row('ipca_annual_pct', 'IPCA anual', '%'), row('ipca_monthly_pct', 'ou IPCA mensal', '%')] } },
  compare_fx_scenarios: { title: 'Cenários de USD/BRL', rows: { min: 1, max: 4, oneOf: ['rate', 'shock_pct'],
    columns: [row('label', 'Nome do cenário', null, { required: true }), row('rate', 'Taxa', 'R$ por US$'), row('shock_pct', 'ou variação', '%')] } },
  compare_multifactor_scenarios: { title: 'Cenários combinados de CDI e IPCA', rows: { min: 2, max: 4, oneOf: ['shock_pp', 'cdi_pct', 'ipca_annual_pct', 'ipca_monthly_pct'],
    columns: [row('label', 'Nome do cenário', null, { required: true }), row('shock_pp', 'Choque no CDI', 'p.p.'), row('cdi_pct', 'ou nível do CDI', '% a.a.'), row('ipca_annual_pct', 'IPCA anual', '%')] } },
  compare_covenant_ebitda: { title: 'Sensibilidade do covenant ao EBITDA', fields: [
    row('covenant_title', 'Covenant', null, { required: true }),
    { key: 'form', label: 'Fórmula', type: 'select', required: true, options: [['ebitda_over_denominator', 'EBITDA ÷ denominador'], ['denominator_over_ebitda', 'Denominador ÷ EBITDA']] },
    row('ebitda_brl', 'EBITDA declarado', 'R$', { required: true, number: true }), row('denominator_brl', 'Denominador declarado', 'R$', { required: true, number: true }),
    row('shocks_pct', 'Choques no EBITDA', '% (separe por ;)', { required: true, list: true, hint: 'Ex.: -10; -20' })] },
  project_liquidity_position: { title: 'Calendário de liquidez', fields: [
    { key: 'horizon_months', label: 'Período', type: 'select', int: true, options: [['6', '6 meses'], ['12', '12 meses'], ['24', '24 meses'], ['36', '36 meses']] },
    row('cash_brl', 'Caixa na data de corte', 'R$', { number: true, source: 'cash_source' }), row('cash_source', 'Fonte do caixa', null, { minLength: 10, hint: 'Ex.: saldo consolidado dos bancos.' }),
    row('minimum_cash_brl', 'Caixa mínimo', 'R$', { number: true, hint: 'Mostra o primeiro mês abaixo dele.' }),
    row('inflow_monthly_brl', 'Entrada líquida por mês', 'R$', { number: true, source: 'inflow_source', hint: 'Recebimentos menos despesas da operação, antes da dívida. Vale a partir do mês seguinte.' }), row('inflow_source', 'Fonte da entrada', null, { minLength: 10, hint: 'Ex.: orçamento aprovado.' }),
    row('outflow_source', 'Conferência das saídas', null, { minLength: 10, hint: 'Quem confirma que não há outra saída. Ex.: tesouraria conferiu a lista de dívidas.' }),
    { key: 'fixed_rate_basis', label: 'Juros das prefixadas', type: 'select', options: FIXED_BASIS_OPTIONS, hint: 'Como o contrato conta os juros. Usa a taxa e o cronograma do cadastro.' },
    row('other_interest_monthly_brl', 'Outros juros por mês', 'R$', { number: true, hint: 'Das operações só com cronograma de principal que continuarem sem cálculo.' }),
    row('cdi_shock_pp', 'Choque no CDI', 'p.p.', { hint: 'Compara o saldo com as taxas atuais.' }),
    row('inflow_drop_pct', 'Queda das entradas', '%', { number: true, hint: 'Vale para a entrada mensal, junto com o choque no CDI.' })] },
  compare_proposal_debt_effect: { title: 'Propostas, dívida e covenant', submit: 'Registrar comparação',
    intro: 'Mostra a dívida com cada instituição, hoje e com cada proposta recebida. Para ver também um limite de dívida em covenant, informe o covenant, o EBITDA e a dívida que a cláusula usa.',
    fields: [row('settles_operation', 'Operação quitada', null, { minLength: 3, hint: 'Nome como está no cadastro. Vazio: dívida nova.' }),
      row('covenant_title', 'Covenant', null, { minLength: 3, with: ['ebitda_brl', 'debt_brl'], hint: 'Título como está no cadastro.' }), row('ebitda_brl', 'EBITDA declarado', 'R$', { number: true, with: ['covenant_title'] }),
      row('debt_brl', 'Dívida declarada', 'R$', { number: true, with: ['covenant_title'] }), row('ebitda_drop_pct', 'Queda do EBITDA', '%', { number: true, with: ['ebitda_brl'] })] },
  compare_proposal_interest_coverage: { title: 'Propostas e cobertura de juros', submit: 'Registrar comparação',
    intro: 'Soma à despesa financeira os juros dos primeiros meses de cada proposta recebida e compara com o mínimo do covenant. Use valores do mesmo período, com a definição do contrato.',
    fields: [row('covenant_title', 'Covenant', null, { required: true, minLength: 3, hint: 'Título como está no cadastro.' }), row('ebitda_brl', 'EBITDA do período', 'R$', { required: true, number: true }),
      row('interest_expense_brl', 'Despesa financeira do período', 'R$', { required: true, number: true }), { key: 'period_months', label: 'Período dos dois valores', type: 'select', required: true, int: true, options: [['3', 'Um trimestre'], ['6', 'Um semestre'], ['12', '12 meses']] },
      row('cdi_pct', 'CDI', '% ao ano', { number: true, hint: 'Vale para as propostas em CDI. Sem ele, elas ficam sem conta.' }), row('ebitda_drop_pct', 'Queda do EBITDA', '%', { number: true }),
      row('settles_operation', 'Operação quitada', null, { minLength: 3, hint: 'Nome como está no cadastro. Vazio: dívida nova.' }), row('payoff_interest_brl', 'Juros da operação quitada no período', 'R$', { number: true, with: ['settles_operation'], hint: 'Sem eles, os juros dela continuam na conta.' })] },
  compare_refinancing_alternative: { title: 'Condições de refinanciamento informadas por você', fields: [
    row('current.balance_brl', 'Saldo atual', 'R$', { required: true, number: true }), row('current.monthly_rate_pct', 'Taxa atual', '% a.m.', { required: true, number: true }),
    row('current.remaining_months', 'Prazo restante', 'meses', { required: true, integer: true }), { key: 'current.system', label: 'Sistema atual', type: 'select', required: true, options: SYSTEMS },
    row('alternative.monthly_rate_pct', 'Taxa da alternativa', '% a.m.', { required: true, number: true }), row('alternative.term_months', 'Prazo da alternativa', 'meses', { required: true, integer: true }),
    { key: 'alternative.system', label: 'Sistema da alternativa', type: 'select', required: true, options: SYSTEMS },
    row('alternative.upfront_costs_brl', 'Custos à vista da alternativa', 'R$', { number: true }), row('settlement_fee_brl', 'Custo de liquidação antecipada', 'R$', { number: true })] }
});

export const hasParamForm = (tool) => Object.hasOwn(PARAM_FORMS, tool);

// "1.234,56" ou "1234.56" → 1234.56. Texto que não é número devolve NaN (o servidor recusaria de qualquer forma).
export function parseDecimal(text) {
  const t = String(text ?? '').trim().replace(/\s/g, '');
  if (!/^-?[\d.,]+$/.test(t)) return NaN;
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  return Number(normalized);
}

const setPath = (obj, path, value) => { const parts = path.split('.'); let o = obj; for (const p of parts.slice(0, -1)) o = o[p] ??= {}; o[parts.at(-1)] = value; };

/**
 * Monta os argumentos da etapa a partir do formulário. Devolve { args } ou { errors: [texto] }.
 * Campos vazios opcionais ficam fora (ausência nunca vira zero).
 */
export function buildArgs(tool, values) {
  const form = PARAM_FORMS[tool];
  if (!form) return { errors: ['Esta etapa não recebe parâmetros.'] };
  const errors = [];
  if (form.rows) {
    const rows = (values.rows || []).filter((r) => Object.values(r).some((v) => String(v ?? '').trim()));
    if (rows.length < form.rows.min) errors.push(`Informe ao menos ${form.rows.min} cenário${form.rows.min > 1 ? 's' : ''}.`);
    if (rows.length > form.rows.max) errors.push(`No máximo ${form.rows.max} cenários.`);
    const scenarios = rows.map((r, i) => {
      const out = {};
      for (const c of form.rows.columns) { const v = String(r[c.key] ?? '').trim(); if (v) out[c.key] = v; }
      if (!out.label) errors.push(`Cenário ${i + 1}: falta o nome.`);
      if (!form.rows.oneOf.some((k) => out[k])) errors.push(`Cenário ${i + 1}: informe ${form.rows.columns.filter((c) => form.rows.oneOf.includes(c.key)).map((c) => c.label.replace(/^ou /, '')).join(' ou ')}.`);
      return out;
    });
    return errors.length ? { errors } : { args: { scenarios } };
  }
  const args = {};
  for (const f of form.fields) {
    const raw = String(values[f.key] ?? '').trim();
    if (!raw) { if (f.required) errors.push(`Falta: ${f.label}.`); continue; }
    if (f.minLength && raw.length < f.minLength) { errors.push(`${f.label}: descreva com ao menos ${f.minLength} letras.`); continue; }
    // Valor da pessoa só vale com a fonte dela ao lado.
    if (f.source && !String(values[f.source] ?? '').trim()) errors.push(`${f.label}: informe também a fonte.`);
    for (const other of f.with ?? []) if (!String(values[other] ?? '').trim()) errors.push(`${f.label}: informe também ${form.fields.find((x) => x.key === other).label}.`);
    let value = raw;
    if (f.int) value = Number.parseInt(raw, 10);
    else if (f.integer) { value = Number(raw); if (!Number.isInteger(value)) errors.push(`${f.label}: use um número inteiro.`); }
    else if (f.number) { value = f.unit === 'R$' ? moneyInput(raw) : parseDecimal(raw); if (!Number.isFinite(value)) errors.push(`${f.label}: número inválido.`); }
    else if (f.list) { value = raw.split(';').map(parseDecimal); if (value.some((x) => !Number.isFinite(x))) errors.push(`${f.label}: use números separados por ;.`); }
    setPath(args, f.key, value);
  }
  return errors.length ? { errors } : { args };
}
