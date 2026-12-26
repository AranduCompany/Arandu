// Cada estrutura de uma operação contra um covenant de EBITDA (ARA-51). Pura, em centavos inteiros.
//
// A cláusula (métrica, operador, limite) vem do registro. EBITDA, dívida e despesa são os que a pessoa informa, na definição do
// contrato: nenhum é estimado nem lido da carteira. O índice e a folga são os de covenant-room-v1; as parcelas, as da comparação
// (debt-alternatives.mjs). O que cada estrutura muda do outro lado da conta:
//
//   * dívida bruta: só a amortização muda, na data de corte. Prazo, sistema e taxa não alteram o saldo de hoje;
//   * dívida líquida: amortizar com o caixa baixa a dívida e o caixa no mesmo valor; só o custo da mudança aumenta a dívida líquida;
//   * despesa de juros: sai da despesa informada o juro desta operação no período e entra o da estrutura. O custo da mudança fica
//     fora, porque é o contrato que diz se ele é despesa financeira;
//   * operação em IPCA não tem conta de despesa: se a correção entra depende da definição do contrato;
//   * a ordem é a recebida. Nada aqui conclui conformidade nem escolhe estrutura.
import { cents, debtLimit, ebitdaBases, money, ratioText, readingsOf, validEbitdaDrop } from './covenant-proposals.mjs';
import { COVERAGE_PERIODS, coverageLimit } from './coverage-proposals.mjs';
import { OPERATORS } from './covenants.mjs';
import { brl, isCalendarDay } from './economic-impact-copy.mjs';
import { moneyInput, moneyTyped, rateInput } from './money-input.mjs';

export const STRUCTURE_COVENANT_METHODOLOGY = 'structure-covenant-v1';
const KEYS = ['covenant_title', 'ebitda_brl', 'debt_brl', 'interest_expense_brl', 'period_months', 'ebitda_drop_pct'];
const text4 = (value) => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const lower = (text) => text.charAt(0).toLocaleLowerCase('pt-BR') + text.slice(1);
const size = (value) => brl(String(value).replace('-', ''));
const day = (iso) => (isCalendarDay(iso) ? iso.split('-').reverse().join('/') : 'sem data');

/** O que a cláusula limita: a dívida, a despesa de juros ou nada que esta conta saiba ler. Dívida de curto prazo é outra conta. */
export function structureClause(facts, title = null) {
  const debt = debtLimit(facts, title);
  if (debt) return /curto prazo/i.test(`${facts.metric ?? ''} ${title ?? ''}`) ? null : { kind: 'debt', ...debt };
  const expense = coverageLimit(facts, title);
  return expense ? { kind: 'coverage', name: expense.name, net: false } : null;
}
export const limitText = (facts) => `${OPERATORS[facts.operator]} ${text4(facts.threshold)}x`;

/** Título, EBITDA e um dos dois lados: a dívida, ou a despesa com o período. */
export function validCovenantStudy(v) {
  const amount = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1e13, has = (key) => Object.hasOwn(v, key);
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((key) => KEYS.includes(key)) && typeof v.covenant_title === 'string' && v.covenant_title.trim().length >= 3 && v.covenant_title.length <= 200
    && amount(v.ebitda_brl) && v.ebitda_brl > 0 && (!has('ebitda_drop_pct') || validEbitdaDrop(v.ebitda_drop_pct))
    && (has('debt_brl') ? amount(v.debt_brl) && !has('interest_expense_brl') && !has('period_months') : amount(v.interest_expense_brl) && Object.hasOwn(COVERAGE_PERIODS, v.period_months));
}
/** Números que a pessoa precisa ter escrito; o período é conferido à parte, porque também vale por extenso. */
export const covenantNumbers = (v) => [v.ebitda_brl, v.debt_brl, v.interest_expense_brl, v.ebitda_drop_pct].filter((x) => x !== undefined && x !== 0);

const REASONS = Object.freeze({
  covenant_not_supported: 'Esta cláusula não é um limite de dívida sobre EBITDA nem uma cobertura de juros. A conta não sabe lê-la.',
  covenant_side_mismatch: 'A cláusula escolhida pede outro valor: limite de dívida usa a dívida; cobertura usa a despesa e o período.',
  covenant_values_invalid: 'Confira o EBITDA e a dívida ou despesa do covenant.',
  covenant_ipca_expense: 'Operação em IPCA: a cobertura de juros fica sem conta, porque o contrato é que diz se a correção da dívida é despesa financeira.',
  covenant_debt_below_prepayment: 'A amortização é maior que a dívida informada para o covenant. Confira os dois valores.',
  covenant_expense_short: 'A despesa informada é menor que a redução de juros da estrutura. Confira o valor e o período.'
});
export const structureCovenantReasonText = (reason) => REASONS[reason] ?? null;

/**
 * @param {{ facts:object, title:string, values:object, study:object }} input
 *   `values`: o que a pessoa informou (validCovenantStudy); `study`: resultado da comparação, com `period_interest` quando a cláusula é de cobertura
 * @returns {object} `rows` traz a estrutura de hoje e, depois, cada alternativa na ordem recebida
 */
export function structureCovenant({ facts, title, values, study }) {
  const fail = (reason) => ({ ok: false, reason }), clause = structureClause(facts, title);
  if (!clause) return fail('covenant_not_supported');
  const debt = clause.kind === 'debt';
  if (debt !== (values.debt_brl !== undefined)) return fail('covenant_side_mismatch');
  if (!debt && study.current.rate.kind === 'ipca') return fail('covenant_ipca_expense');
  const E = cents(values.ebitda_brl.toFixed(2)), X = cents((debt ? values.debt_brl : values.interest_expense_brl).toFixed(2)), drop = values.ebitda_drop_pct ?? null;
  const bases = E && X !== null ? ebitdaBases(E, drop) : null;
  if (!bases || !debt && !study.period_interest) return fail('covenant_values_invalid');
  const interest = debt ? null : study.period_interest.amounts.map((value) => cents(value));
  const change = (row, index) => (!debt ? interest[index + 1] - interest[0] : clause.net ? cents(row.cost_brl) : -cents(row.prepayment_brl));
  const line = (label, added) => ({ label, change: money(added), after: money(X + added), cases: readingsOf(bases, { facts, title }, X + added) });
  const rows = [line('Hoje', 0n)];
  for (const [index, row] of study.alternatives.entries()) {
    const added = change(row, index);
    if (X + added < 0n) return fail(debt ? 'covenant_debt_below_prepayment' : 'covenant_expense_short');
    rows.push(line(row.label, added));
  }
  const [now] = rows[0].cases;
  return { ok: true, methodology: STRUCTURE_COVENANT_METHODOLOGY, nature: 'simulated', kind: clause.kind, net: clause.net, title, measured: clause.name, limit: limitText(facts), threshold: String(facts.threshold),
    declared: { ebitda: money(E), value: money(X), ...(debt ? {} : { months: values.period_months, through: study.period_interest.through }) }, bases: bases.map((base) => ({ ...base, ebitda: money(base.ebitda) })), rows,
    // Quanto a dívida bruta teria de cair para o índice chegar ao limite, e se o saldo desta operação alcança. Só um fato da conta.
    to_limit: debt && !clause.net && !now.within ? { amount: now.room.replace('-', ''), within_balance: cents(now.room.replace('-', '')) <= cents(study.current.outstanding_brl) } : null };
}

const caseText = (reading, study) => {
  const debt = study.kind === 'debt', what = debt ? '' : ' de despesa';
  if (reading.ratio === null) return debt ? 'Sem dívida' : 'Sem despesa';
  const ratio = ratioText(reading.ratio, study.threshold);
  if (!reading.within) return debt ? `${ratio}, acima do limite em ${size(reading.room)}` : `${ratio}, abaixo do mínimo: ${size(reading.room)} de despesa a mais do que ele permite`;
  return Number(reading.room) === 0 ? `${ratio}, no limite` : `${ratio}, folga de ${size(reading.room)}${what}`;
};
const baseText = (base) => (base.key === 'stress' ? `EBITDA ${text4(base.drop_pct)}% menor` : 'EBITDA informado');

/** O índice em cada estrutura, em texto: linhas do quadro, do cenário guardado e do agente. */
export const covenantCells = (study) => study.rows.map((row) => ({ label: row.label, after: brl(row.after), cases: row.cases.map((reading) => caseText(reading, study)) }));

/** "Alavancagem máxima, limite ≤ 3x". */
export const covenantLimit = ({ title, kind, limit }) => `${title}, ${kind === 'debt' ? 'limite' : 'mínimo'} ${limit}`;

/** O que a conta supõe e o que ela não diz. */
export function covenantNote(study) {
  const { kind, net, declared, to_limit: short } = study, name = lower(study.measured);
  return [`EBITDA de ${brl(declared.ebitda)} e ${name} de ${brl(declared.value)}${kind === 'debt' ? '' : ` em ${COVERAGE_PERIODS[declared.months]}`}, informados por você.`,
    kind === 'coverage' ? `Troca, nessa despesa, os juros desta operação até ${day(declared.through)} pelos de cada estrutura. O custo da mudança fica fora.`
      : net ? 'Amortizar com o caixa não muda a dívida líquida; o custo da mudança aumenta.' : 'Só a amortização muda a dívida na data de corte. Prazo, sistema e taxa não mudam.',
    short ? `Para chegar ao limite, a ${name} precisa cair ${brl(short.amount)}${short.within_balance ? '' : ', mais do que o saldo desta operação'}.` : null,
    'Não confirma conformidade nem prevê EBITDA.'].filter(Boolean).join(' ');
}

export function covenantBlocks(study, tool) {
  return [{ type: 'table', title: covenantLimit(study), basis: 'simulated', tool,
    columns: [{ key: 'structure', label: 'Estrutura' }, { key: 'after', label: study.measured, align: 'end' }, ...study.bases.map((base, i) => ({ key: `c${i}`, label: baseText(base), align: 'end' }))],
    rows: covenantCells(study).map((row) => ({ structure: row.label, after: row.after, ...Object.fromEntries(row.cases.map((text, i) => [`c${i}`, text])) })) },
  { type: 'callout', tone: 'warning', text: covenantNote(study), tool }];
}

/** Campos da tela → argumento. Sem cláusula escolhida não há estudo; escolhida, todos os valores são obrigatórios. */
export function covenantFromForm({ clause = null, ebitda = '', value = '', months = '', drop = '' } = {}) {
  if (!clause) return {};
  const errors = [], read = (text, message, positive = false) => { const n = moneyInput(text); if (Number.isNaN(n) || n < 0 || positive && !n) errors.push(message); return n; };
  const debt = clause.kind === 'debt', name = lower(clause.name);
  const out = { covenant_title: clause.title, ebitda_brl: read(ebitda, 'Covenant: informe o EBITDA, acima de zero.', true), [debt ? 'debt_brl' : 'interest_expense_brl']: read(value, `Covenant: informe a ${name}. Se não houver, escreva 0.`) };
  if (!debt) { out.period_months = Number(months); if (!COVERAGE_PERIODS[out.period_months]) errors.push('Covenant: escolha o período do EBITDA e da despesa.'); }
  if (String(drop).trim()) { out.ebitda_drop_pct = rateInput(drop); if (!validEbitdaDrop(out.ebitda_drop_pct)) errors.push('Covenant: a queda do EBITDA fica entre 0 e 100%, com até duas casas.'); }
  return errors.length ? { errors } : { covenant: out };
}
/** Argumento guardado → campos da tela. */
export const formFromCovenant = (v) => (v ? { title: v.covenant_title, ebitda: moneyTyped(v.ebitda_brl), value: moneyTyped(v.debt_brl ?? v.interest_expense_brl), months: v.period_months ? String(v.period_months) : '', drop: v.ebitda_drop_pct === undefined ? '' : String(v.ebitda_drop_pct).replace('.', ',') } : null);
/** As premissas do covenant em um cenário guardado. */
export const covenantAssumptions = (v) => [`EBITDA de ${brl(v.ebitda_brl.toFixed(2))}`, v.debt_brl !== undefined ? `dívida do covenant de ${brl(v.debt_brl.toFixed(2))}` : `despesa de ${brl(v.interest_expense_brl.toFixed(2))} em ${COVERAGE_PERIODS[v.period_months]}`,
  v.ebitda_drop_pct === undefined ? null : `EBITDA ${text4(v.ebitda_drop_pct)}% menor`].filter(Boolean);
