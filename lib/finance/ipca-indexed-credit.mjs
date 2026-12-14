// Canal de transmissão IPCA: serviço projetado de uma dívida corrigida por inflação (ARA-24/27, onda 3).
//
// Uma única convenção, nomeada e declarada no contrato, nunca uma fórmula universal:
//   ipca_monthly_lag_real_12m_v1
//   * Períodos mensais; pagamento no fim de cada período; sem carência.
//   * No período que termina na competência M, o saldo é atualizado pelo IPCA mensal da
//     competência M - defasagem (0, 1 ou 2 meses, declarada no contrato).
//   * Juros reais: spread anual efetivo composto, convertido em taxa mensal equivalente
//     (raiz 12ª exata por aritmética inteira) e aplicado sobre o saldo já atualizado.
//   * Amortização price, sac ou bullet sobre o saldo atualizado e o número de períodos restantes.
//   * Inflação negativa só reduz o saldo se o contrato admite (ipca_negative_allowed); do contrário
//     a variação é limitada a zero e o fato é registrado.
// Toda a aritmética é inteira (centavos e razões escaladas). Arredondamento: meio para cima, por
// período. Não consulta dados de mercado e não afirma reproduzir um contrato específico: com
// outra convenção, o motor recusa em vez de aproximar.

export const IPCA_CONVENTION = 'ipca_monthly_lag_real_12m_v1';
export const IPCA_METHODOLOGY = 'economic-ipca-service-impact-v1';
export const IPCA_MAX_TERM_MONTHS = 120;
export const IPCA_SYSTEMS = Object.freeze(['price', 'sac', 'bullet']);

const SCALE = 10n ** 15n;
const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const COMPETENCE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PCT = /^-?\d{1,3}(?:\.\d{1,4})?$/;

export const validCompetence = (value) => typeof value === 'string' && COMPETENCE.test(value);
const monthNumber = (competence) => Number(competence.slice(0, 4)) * 12 + Number(competence.slice(5, 7)) - 1;
export const competenceFromNumber = (n) => `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
export const shiftCompetence = (competence, months) => competenceFromNumber(monthNumber(competence) + months);

// Percentual decimal (até 4 casas) em unidades de 1e-6 (fração = unidades / 1e6).
function pctUnits(value) {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !PCT.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, frac = ''] = text.replace('-', '').split('.');
  const units = BigInt(whole) * 10000n + BigInt(frac.padEnd(4, '0'));
  return negative ? -units : units;
}
const fromCents = (cents) => `${cents < 0n ? '-' : ''}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, '0')}`;
export function parseMoneyCents(value) {
  const text = typeof value === 'number' ? value.toFixed(2) : value;
  if (typeof text !== 'string' || !/^\d{1,13}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
}
const roundDiv = (num, den) => {
  const negative = (num < 0n) !== (den < 0n);
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = (2n * n + d) / (2n * d);
  return negative ? -q : q;
};

// Raiz 12ª de (1 + pct/100) escalada em SCALE, por bisseção inteira (piso).
function monthlyFactorFromAnnual(unitsAnnual) {
  const ratioNum = 1000000n + unitsAnnual; // (1 + p/100) = ratioNum / 1e6
  if (ratioNum <= 0n) return null;
  const target = ratioNum * SCALE ** 12n;
  let lo = 0n, hi = 3n * SCALE;
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    if (mid ** 12n * 1000000n <= target) lo = mid; else hi = mid;
  }
  return lo; // fator mensal * SCALE
}

/**
 * Resolve o IPCA mensal de cada competência necessária.
 * @param {object} p
 * @param {string[]} p.needed competências necessárias, em ordem
 * @param {{competence:string,value:string,known_at?:string,basis?:'observed'|'declared'}[]} p.observations
 * @param {string} [p.cutoff] instante UTC: observações conhecidas depois são ignoradas (sem look-ahead)
 * @param {{kind:'annual_pct'|'monthly_pct', value:string}} [p.assumption] só para competências sem observação
 */
export function resolveIpcaPath({ needed, observations = [], cutoff, assumption } = {}) {
  const byCompetence = new Map();
  let ignoredAfterCutoff = 0;
  for (const row of observations) {
    if (!validCompetence(row?.competence) || pctUnits(row.value) === null) return fail('observation_invalid');
    if (cutoff && row.known_at && row.known_at > cutoff) { ignoredAfterCutoff += 1; continue; }
    const list = byCompetence.get(row.competence) ?? [];
    list.push(row);
    byCompetence.set(row.competence, list);
  }
  const known = new Map();
  for (const [competence, list] of byCompetence) {
    const ordered = [...list].sort((a, b) => String(a.known_at ?? '').localeCompare(String(b.known_at ?? '')));
    const latest = ordered.at(-1);
    known.set(competence, { value: latest.value, basis: latest.basis === 'declared' ? 'declared' : 'observed', known_at: latest.known_at ?? null, revised: new Set(list.map((x) => x.value)).size > 1 });
  }
  const lastObserved = [...known.entries()].filter(([, v]) => v.basis === 'observed').map(([k]) => k).sort().at(-1) ?? null;
  const missingObserved = [];
  const needAssumption = [];
  const path = [];
  for (const competence of needed) {
    const hit = known.get(competence);
    if (hit) { path.push({ competence, value: hit.value, units: pctUnits(hit.value), basis: hit.basis, known_at: hit.known_at, revised: hit.revised }); continue; }
    if (lastObserved && competence <= lastObserved) { missingObserved.push(competence); continue; }
    needAssumption.push(competence);
    path.push({ competence, value: null, units: null, basis: 'scenario', known_at: null, revised: false });
  }
  if (missingObserved.length) return fail('observation_missing', { competences: missingObserved, last_observed: lastObserved });
  if (needAssumption.length) {
    if (!assumption) return fail('ipca_assumption_required', { competences: needAssumption, last_observed: lastObserved });
    let units = pctUnits(assumption.value);
    if (units === null || !['annual_pct', 'monthly_pct'].includes(assumption.kind) || units < -1000000n || units > 100000000n) return fail('assumption_invalid');
    // Fator mensal escalado: mensal declarado direto; anual declarado, raiz 12ª.
    const factor = assumption.kind === 'monthly_pct' ? (1000000n + units) * SCALE / 1000000n : monthlyFactorFromAnnual(units);
    if (factor === null || factor <= 0n) return fail('assumption_invalid');
    for (const row of path) if (row.basis === 'scenario') { row.factor = factor; row.value = assumption.kind === 'monthly_pct' ? assumption.value : null; row.assumption_kind = assumption.kind; row.assumption_value = assumption.value; }
  }
  for (const row of path) if (row.factor === undefined) row.factor = (1000000n + row.units) * SCALE / 1000000n;
  return { ok: true, path, last_observed: lastObserved, ignored_after_cutoff: ignoredAfterCutoff, projected_competences: needAssumption };
}

/**
 * @param {object} input
 * @param {string|number} input.balance saldo atualizado conhecido (reais, 2 casas)
 * @param {string} input.firstPaymentCompetence AAAA-MM do primeiro pagamento restante
 * @param {number} input.termMonths períodos restantes (1..120)
 * @param {'price'|'sac'|'bullet'} input.system
 * @param {string} input.spreadPctYear juros reais anuais efetivos (0 a 100, até 4 casas)
 * @param {0|1|2} input.lagMonths
 * @param {boolean} input.negativeAllowed
 * @param {object[]} input.observations
 * @param {{kind:string,value:string}} [input.assumption]
 */
export function simulateIpcaCredit(input = {}) {
  const balance = parseMoneyCents(input.balance);
  if (balance === null || balance <= 0n) return fail('balance_invalid');
  if (!IPCA_SYSTEMS.includes(input.system)) return fail('system_unsupported');
  if (!validCompetence(input.firstPaymentCompetence)) return fail('first_payment_invalid');
  const n = input.termMonths;
  if (!Number.isInteger(n) || n < 1 || n > IPCA_MAX_TERM_MONTHS) return fail('term_invalid');
  if (![0, 1, 2].includes(input.lagMonths)) return fail('lag_unsupported');
  if (typeof input.negativeAllowed !== 'boolean') return fail('negative_policy_missing');
  const spread = pctUnits(input.spreadPctYear);
  if (spread === null || spread < 0n || spread > 100000000n) return fail('spread_invalid');
  const monthly = monthlyFactorFromAnnual(spread); // 1 + taxa mensal real, escalado
  const needed = [];
  const ends = [];
  for (let i = 0; i < n; i++) {
    const end = shiftCompetence(input.firstPaymentCompetence, i);
    ends.push(end);
    needed.push(shiftCompetence(end, -input.lagMonths));
  }
  const resolved = resolveIpcaPath({ needed, observations: input.observations, cutoff: input.cutoff, assumption: input.assumption });
  if (!resolved.ok) return resolved;

  const monthlyPow = (k) => monthly ** BigInt(k);
  const periods = [];
  let opening = balance;
  let floored = 0;
  for (let i = 0; i < n; i++) {
    const remaining = n - i;
    const ipca = resolved.path[i];
    let factor = ipca.factor;
    let flooredHere = false;
    if (factor < SCALE && !input.negativeAllowed) { factor = SCALE; flooredHere = true; floored += 1; }
    const updated = roundDiv(opening * factor, SCALE);
    const correction = updated - opening;
    const interest = roundDiv(updated * (monthly - SCALE), SCALE);
    let principal;
    if (remaining === 1) principal = updated;
    else if (input.system === 'bullet') principal = 0n;
    else if (input.system === 'sac') principal = roundDiv(updated, BigInt(remaining));
    else if (monthly === SCALE) principal = roundDiv(updated, BigInt(remaining)); // spread zero: price equivale a parcelas iguais de principal
    else {
      const gk = monthlyPow(remaining), sk = SCALE ** BigInt(remaining);
      // PMT = U * r * g^k / (g^k - 1), com r = (g - SCALE)/SCALE e tudo em razões inteiras.
      const pmt = roundDiv(updated * (monthly - SCALE) * gk, SCALE * (gk - sk));
      principal = pmt - interest;
      if (principal < 0n) principal = 0n;
      if (principal > updated) principal = updated;
    }
    const closing = updated - principal;
    periods.push({
      period_end: ends[i], ipca_competence: ipca.competence, ipca_pct: ipca.value, ipca_basis: ipca.basis,
      ipca_assumption: ipca.assumption_kind ? { kind: ipca.assumption_kind, value: ipca.assumption_value } : null,
      floored_to_zero: flooredHere,
      opening_cents: opening, correction_cents: correction, interest_cents: interest, principal_cents: principal,
      service_cents: interest + principal, closing_cents: closing
    });
    opening = closing;
  }
  const sum = (key) => periods.reduce((acc, row) => acc + row[key], 0n);
  const totals = {
    correction_cents: sum('correction_cents'), interest_cents: sum('interest_cents'),
    principal_cents: sum('principal_cents'), service_cents: sum('service_cents')
  };
  // Conciliação: saldo inicial + atualização - principal pago = saldo final (zero ao fim do prazo).
  if (balance + totals.correction_cents - totals.principal_cents !== opening || opening !== 0n) return fail('reconciliation_failed');
  return {
    ok: true, methodology: IPCA_METHODOLOGY, convention: IPCA_CONVENTION, system: input.system,
    initial_balance_cents: balance, periods, totals,
    path: { last_observed: resolved.last_observed, projected_competences: resolved.projected_competences, ignored_after_cutoff: resolved.ignored_after_cutoff, floored_periods: floored }
  };
}

export const ipcaMoney = fromCents;

function deltaOf(a, b) { return { correction_cents: b.correction_cents - a.correction_cents, interest_cents: b.interest_cents - a.interest_cents, principal_cents: b.principal_cents - a.principal_cents, service_cents: b.service_cents - a.service_cents }; }

/**
 * Compara cenários de IPCA para o mesmo contrato, mesmas observações e mesmas premissas contratuais.
 * O primeiro cenário é a base. Só difere a hipótese para competências sem observação.
 */
export function compareIpcaScenarios({ contract, observations, cutoff, scenarios } = {}) {
  if (!Array.isArray(scenarios) || scenarios.length < 2 || scenarios.length > 4) return fail('scenarios_invalid');
  const runs = [];
  for (const scenario of scenarios) {
    const run = simulateIpcaCredit({ ...contract, observations, cutoff, assumption: scenario.assumption });
    if (!run.ok) return { ...run, scenario: scenario.id };
    runs.push({ id: scenario.id, label: scenario.label ?? scenario.id, assumption: scenario.assumption ?? null, run });
  }
  const base = runs[0];
  const projected = base.run.path.projected_competences;
  return {
    ok: true, methodology: IPCA_METHODOLOGY, convention: IPCA_CONVENTION,
    projected_competences: projected, fully_observed: projected.length === 0,
    base: base.id,
    scenarios: runs.map((entry, index) => ({
      id: entry.id, label: entry.label, assumption: entry.assumption, run: entry.run,
      delta_vs_base: index === 0 ? null : deltaOf(base.run.totals, entry.run.totals),
      period_deltas: index === 0 ? null : entry.run.periods.map((row, i) => ({ period_end: row.period_end, service_cents: row.service_cents - base.run.periods[i].service_cents }))
    }))
  };
}
