import test from 'node:test';
import assert from 'node:assert/strict';
import { liquidityCommitments } from '../../../lib/finance/liquidity-commitments.mjs';
import { translateFx } from '../../../lib/finance/fx-translation.mjs';
import { covenantEbitdaSensitivity } from '../../../lib/finance/covenant-ebitda-sensitivity.mjs';

// Propriedades dos motores determinísticos sobre entradas sorteadas com semente fixa (reproduzível, sem flakiness).
// Cada propriedade é conferida contra uma referência independente e deliberadamente ingênua (laços simples sobre
// centavos inteiros ou ponto flutuante), nunca contra o código do motor. O que se prova: conservação, isolamento
// de moeda, ausência que não vira zero, invariância de ordem e monotonicidade. Não prova adequação ao mundo real.

function prng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
const int = (rnd, lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const money = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const shuffle = (rnd, list) => { const out = [...list]; for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; };

const ASOF = '2026-12-14';
const monthStart = (offset) => { const d = new Date(Date.UTC(2026, 11 + offset, 1)); return d.toISOString().slice(0, 7); };

// ───────── Liquidez e compromissos ─────────
function randomObligations(rnd) {
  const n = int(rnd, 0, 40);
  return Array.from({ length: n }, (_, i) => {
    const comp = () => (rnd() < 0.35 ? null : money(int(rnd, 0, 5_000_000)));
    return { facility_id: `f${i % 5}`, operation: `Op ${i % 5}`, currency: pick(rnd, ['BRL', 'BRL', 'BRL', 'USD']), nature: pick(rnd, ['declared', 'projected']),
      due_on: `${monthStart(int(rnd, -3, 16))}-${String(int(rnd, 1, 28)).padStart(2, '0')}`, principal: comp(), interest: comp(), monetary_correction: comp() };
  });
}

test('liquidez: o total conhecido por moeda é a soma ingênua dos componentes informados dentro do horizonte', () => {
  const rnd = prng(20261214);
  for (let round = 0; round < 300; round += 1) {
    const obligations = randomObligations(rnd);
    const horizon = int(rnd, 1, 24);
    const r = liquidityCommitments({ asOf: ASOF, horizonMonths: horizon, obligations });
    assert.equal(r.ok, true);
    const first = monthStart(0), last = monthStart(horizon - 1);
    const cents = (t) => Number(t.replace('.', ''));
    const expected = { BRL: 0, USD: 0 }, seen = { BRL: new Set(), USD: new Set() };
    const informed = new Set();
    let past = 0, outside = 0;
    for (const o of obligations) {
      if (o.due_on <= ASOF) { past += 1; continue; }
      const m = o.due_on.slice(0, 7);
      if (m < first || m > last) { outside += 1; continue; }
      seen[o.currency].add(m);
      for (const k of ['principal', 'interest', 'monetary_correction']) {
        if (o[k] === null) continue;
        informed.add(o.currency);
        expected[o.currency] += cents(o[k]);
      }
    }
    assert.deepEqual({ past: r.excluded.past, outside: r.excluded.outside_horizon, invalid: r.excluded.invalid }, { past, outside, invalid: 0 });
    for (const c of r.by_currency) {
      const knownTotal = c.known_total === null ? null : cents(c.known_total);
      assert.equal(knownTotal, informed.has(c.currency) ? expected[c.currency] : null, `${c.currency} rodada ${round}`);
      assert.equal(c.by_month.reduce((s, m) => s + (m.known_total === null ? 0 : cents(m.known_total)), 0), expected[c.currency], 'soma dos meses = total');
      assert.equal(c.by_month.length, horizon);
      assert.equal(c.credit_availability, 'not_assessed');
      assert.equal(c.cash_position.status, 'not_computable', 'sem caixa declarado nunca há saldo');
      assert.equal(c.months_with_commitments, seen[c.currency].size);
    }
    // Moeda sem nenhuma obrigação no horizonte não aparece: ausência não vira uma linha de zero.
    for (const cur of ['BRL', 'USD']) assert.equal(r.by_currency.some((c) => c.currency === cur), seen[cur].size > 0, `${cur} presente só se houver compromisso`);
  }
});

test('liquidez: mês sem lançamento é nulo, componente nunca informado é nulo e a ordem de entrada não muda o resultado', () => {
  const rnd = prng(7);
  for (let round = 0; round < 150; round += 1) {
    const obligations = randomObligations(rnd);
    const a = liquidityCommitments({ asOf: ASOF, horizonMonths: 12, obligations });
    const b = liquidityCommitments({ asOf: ASOF, horizonMonths: 12, obligations: shuffle(rnd, obligations) });
    assert.deepEqual(b, a, 'invariância de ordem');
    for (const c of a.by_currency) for (const m of c.by_month) {
      if (Object.values(m.components).every(component => component.informed_entries === 0)) {
        assert.equal(m.known_total, null, 'mês sem valor informado não é zero');
      }
      for (const comp of Object.values(m.components)) if (comp.informed_entries === 0) assert.equal(comp.total, null, 'componente ausente não é zero');
      assert.equal(m.complete, m.entries > 0 && Object.values(m.components).every((x) => x.entries_without_component === 0));
    }
  }
});

test('liquidez: acrescentar compromissos em outra moeda não altera a moeda original', () => {
  const rnd = prng(99);
  for (let round = 0; round < 100; round += 1) {
    const obligations = randomObligations(rnd).map((o) => ({ ...o, currency: 'BRL' }));
    const extra = randomObligations(rnd).map((o) => ({ ...o, currency: 'USD' }));
    const alone = liquidityCommitments({ asOf: ASOF, horizonMonths: 12, obligations }).by_currency.find((c) => c.currency === 'BRL');
    const mixed = liquidityCommitments({ asOf: ASOF, horizonMonths: 12, obligations: [...obligations, ...extra] }).by_currency.find((c) => c.currency === 'BRL');
    assert.deepEqual(mixed, alone);
  }
});

test('liquidez: saldo declarado bate com a conta corrida ingênua; entrada faltando impede o saldo', () => {
  const rnd = prng(31337);
  for (let round = 0; round < 120; round += 1) {
    const horizon = int(rnd, 1, 8);
    const months = Array.from({ length: horizon }, (_, i) => monthStart(i));
    const obligations = months.filter(() => rnd() < 0.7).map((m, i) => ({ facility_id: `f${i}`, operation: 'Giro', currency: 'BRL', nature: 'declared', due_on: `${m}-${m === monthStart(0) ? '20' : '15'}`, principal: money(int(rnd, 0, 900_000)), interest: money(int(rnd, 0, 90_000)), monetary_correction: '0.00' }));
    const cash = { currency: 'BRL', amount: money(int(rnd, 0, 2_000_000)), as_of: ASOF, source: 'Extrato bancário sintético de teste' };
    const inflows = months.map((m) => ({ currency: 'BRL', month: m, amount: money(int(rnd, 0, 700_000)), source: 'Recebimentos declarados de teste' }));
    const declaredOutflowCoverage = months.map(month => ({ currency: 'BRL', month, source: 'Agenda completa declarada de teste' }));
    const r = liquidityCommitments({ asOf: ASOF, horizonMonths: horizon, obligations, declaredCash: cash, declaredInflows: inflows, declaredOutflowCoverage });
    const brl = r.by_currency.find((c) => c.currency === 'BRL');
    assert.equal(brl.cash_position.status, 'computed_from_declared_premises');
    let balance = Number(cash.amount.replace('.', ''));
    brl.cash_position.path.forEach((p, i) => {
      const out = obligations.filter((o) => o.due_on.startsWith(months[i])).reduce((s, o) => s + Number(o.principal.replace('.', '')) + Number(o.interest.replace('.', '')), 0);
      balance += Number(inflows[i].amount.replace('.', '')) - out;
      assert.equal(p.balance, `${balance < 0 ? '-' : ''}${Math.floor(Math.abs(balance) / 100)}.${String(Math.abs(balance) % 100).padStart(2, '0')}`, `mês ${months[i]}`);
    });
    const missing = liquidityCommitments({ asOf: ASOF, horizonMonths: horizon, obligations, declaredCash: cash, declaredInflows: inflows.slice(1), declaredOutflowCoverage }).by_currency.find((c) => c.currency === 'BRL');
    assert.equal(missing.cash_position.status, 'not_computable');
  }
});

// ───────── Câmbio ─────────
const usd = (rnd, i) => ({ facility_id: `u${i}`, name: `USD ${i}`, institution: 'Banco', currency: 'USD', outstanding: money(int(rnd, 1, 9_000_000_00)), status: 'available', reasons: [],
  cashflows: Array.from({ length: int(rnd, 0, 4) }, () => ({ due_on: `${monthStart(int(rnd, 1, 20))}-15`, principal: int(rnd, 1, 400_000) })) });

test('câmbio: saldo traduzido é saldo × taxa por operação (centavos, meio para cima) e o cenário na taxa-base tem variação zero', () => {
  const rnd = prng(424242);
  for (let round = 0; round < 200; round += 1) {
    const exposures = Array.from({ length: int(rnd, 1, 5) }, (_, i) => usd(rnd, i));
    const rateCents = int(rnd, 100, 1200); // 1,00 a 12,00 BRL/USD
    const rate = `${Math.floor(rateCents / 100)}.${String(rateCents % 100).padStart(2, '0')}0000`;
    const baseRate = '5.000000';
    const r = translateFx({ asOf: ASOF, horizonMonths: 12, baseline: { rate: baseRate, date: '2026-12-10' }, exposures, scenarios: [{ label: 'Base', rate: baseRate }, { label: 'Teste', rate }] });
    assert.equal(r.ok, true);
    // scenarios[0] é a taxa observada; depois vêm os cenários pedidos, na ordem.
    const [observed, atBase, scen] = r.scenarios;
    assert.equal(observed.balance_translation.delta_vs_base_brl, '0.00');
    assert.equal(atBase.balance_translation.delta_vs_base_brl, '0.00', 'taxa igual à base não varia');
    const expected = exposures.reduce((s, e) => s + Math.floor((Number(e.outstanding.replace('.', '')) * Number(rate.replace('.', '')) + 500000) / 1000000), 0);
    assert.equal(Number(scen.balance_translation.brl.replace('.', '')), expected, `rodada ${round}`);
    // Sem soma entre naturezas: o resultado nunca expõe total combinado.
    assert.doesNotMatch(JSON.stringify(scen), /total_combined|grand_total|combined/);
  }
});

test('câmbio: taxa maior nunca reduz o saldo traduzido e a ordem das operações não muda o resultado', () => {
  const rnd = prng(2027);
  for (let round = 0; round < 120; round += 1) {
    const exposures = Array.from({ length: int(rnd, 1, 6) }, (_, i) => usd(rnd, i));
    const rates = [...new Set(Array.from({ length: 4 }, () => int(rnd, 100, 1500)))].sort((a, b) => a - b).map((c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}0000`);
    if (rates.length < 2) continue;
    const r = translateFx({ asOf: ASOF, horizonMonths: 12, baseline: { rate: '5.000000', date: '2026-12-10' }, exposures, scenarios: rates.map((rate) => ({ label: `T${rate}`, rate })) });
    const brl = r.scenarios.slice(1).map((s) => Number(s.balance_translation.brl.replace('.', '')));
    for (let i = 1; i < brl.length; i += 1) assert.ok(brl[i] >= brl[i - 1], 'monotonicidade na taxa');
    const shuffled = translateFx({ asOf: ASOF, horizonMonths: 12, baseline: { rate: '5.000000', date: '2026-12-10' }, exposures: shuffle(rnd, exposures), scenarios: rates.map((rate) => ({ label: `T${rate}`, rate })) });
    assert.deepEqual(shuffled.scenarios.map((s) => s.balance_translation.brl), r.scenarios.map((s) => s.balance_translation.brl));
  }
});

test('câmbio: operação sem saldo utilizável fica de fora e é contada, nunca traduzida como zero', () => {
  const rnd = prng(5);
  for (let round = 0; round < 100; round += 1) {
    const good = Array.from({ length: int(rnd, 1, 3) }, (_, i) => usd(rnd, i));
    const bad = Array.from({ length: int(rnd, 1, 3) }, (_, i) => ({ ...usd(rnd, 10 + i), outstanding: null, status: 'unavailable', reasons: ['balance_missing_or_invalid'], cashflows: [] }));
    const only = translateFx({ asOf: ASOF, horizonMonths: 12, baseline: { rate: '5.000000', date: '2026-12-10' }, exposures: good, scenarios: [{ label: 'T', rate: '6.000000' }] });
    const mixed = translateFx({ asOf: ASOF, horizonMonths: 12, baseline: { rate: '5.000000', date: '2026-12-10' }, exposures: shuffle(rnd, [...good, ...bad]), scenarios: [{ label: 'T', rate: '6.000000' }] });
    assert.equal(mixed.scenarios[1].balance_translation.brl, only.scenarios[1].balance_translation.brl, 'o que não tem saldo não altera o total');
    assert.equal(mixed.scenarios[1].balance_translation.operations, good.length);
    assert.equal(mixed.scenarios[1].balance_translation.operations_without_value, bad.length);
  }
});

// ───────── Covenant × EBITDA ─────────
const covBase = (rnd, form) => ({ covenant: { operator: form === 'ebitda_over_denominator' ? 'ge' : 'le', threshold: (int(rnd, 5, 60) / 10).toFixed(1), unit: 'ratio', title: 'Covenant sintético' }, form,
  ebitda_amount: money(int(rnd, 100_000_00, 9_000_000_00)), ebitda_source: 'Balancete sintético de teste', denominator_amount: money(int(rnd, 100_000_00, 9_000_000_00)), denominator_source: 'Demonstração sintética de teste', shocks_pct: ['-60', '-40', '-20', '-10', '0', '10', '25'] });

test('covenant: o índice acompanha a referência em ponto flutuante e é monótono no choque de EBITDA, nos dois formatos', () => {
  const rnd = prng(8675309);
  for (const form of ['ebitda_over_denominator', 'denominator_over_ebitda']) {
    for (let round = 0; round < 150; round += 1) {
      const input = covBase(rnd, form);
      const r = covenantEbitdaSensitivity(input);
      assert.equal(r.ok, true);
      const e = Number(input.ebitda_amount), d = Number(input.denominator_amount);
      const ratios = r.scenarios.map((s) => ({ shock: Number(s.shock_pct), ratio: Number(s.ratio) }));
      for (const { shock, ratio } of ratios) {
        const shocked = e * (1 + shock / 100);
        const expected = form === 'ebitda_over_denominator' ? shocked / d : d / shocked;
        assert.ok(Math.abs(ratio - expected) < 1e-3 + expected * 1e-9, `${form} ${shock}%: ${ratio} vs ${expected}`);
      }
      const sorted = [...ratios].sort((a, b) => a.shock - b.shock);
      for (let i = 1; i < sorted.length; i += 1) {
        if (form === 'ebitda_over_denominator') assert.ok(sorted[i].ratio >= sorted[i - 1].ratio - 1e-4, 'cobertura cresce com o EBITDA');
        else assert.ok(sorted[i].ratio <= sorted[i - 1].ratio + 1e-4, 'alavancagem cai com o EBITDA');
      }
    }
  }
});

test('covenant: com o EBITDA de equilíbrio devolvido, o índice recalculado encosta no limite', () => {
  const rnd = prng(112358);
  for (const form of ['ebitda_over_denominator', 'denominator_over_ebitda']) {
    for (let round = 0; round < 120; round += 1) {
      const input = covBase(rnd, form);
      const r = covenantEbitdaSensitivity(input);
      const breakEven = r.break_even?.ebitda_at_threshold;
      if (!breakEven) continue;
      const again = covenantEbitdaSensitivity({ ...input, ebitda_amount: breakEven, shocks_pct: ['0'] });
      assert.ok(Math.abs(Number(again.base.ratio) - Number(input.covenant.threshold)) < 2e-3, `${form}: ${again.base.ratio} vs ${input.covenant.threshold}`);
    }
  }
});

// ───────── Custo pago (desempenho financeiro) ─────────
import { realizedPaymentsAnalysis } from '../../../lib/finance/realized-payments.mjs';
import { financialPerformance } from '../../../lib/finance/financial-performance.mjs';

const FAC = ['f1', 'f2', 'f3'].map((id, i) => ({ id, name: `Operação ${i + 1}`, provider_id: 'p1', currency: 'BRL', indexer: i === 1 ? 'pre' : 'cdi' }));
const COST_KEYS = ['interest_amount', 'monetary_correction_amount', 'fees_amount', 'charges_amount'];

function randomPayments(rnd) {
  const n = int(rnd, 0, 30);
  return Array.from({ length: n }, (_, i) => {
    const month = int(rnd, 0, 11);
    const competence = `2026-${String(month + 1).padStart(2, '0')}-01`;
    const row = { id: `p${i}`, facility_id: pick(rnd, FAC).id, entry_kind: 'payment', competence, paid_on: `2026-${String(month + 1).padStart(2, '0')}-15`, currency: 'BRL', verification_status: 'verified', principal_amount: money(int(rnd, 0, 900_000)) };
    for (const key of COST_KEYS) if (rnd() < 0.6) row[key] = money(int(rnd, 0, 90_000));
    return row;
  });
}
const cents = (t) => Number(String(t).replace('.', ''));

test('custo pago: o total informado é a soma ingênua dos componentes lançados e o principal nunca entra', () => {
  const rnd = prng(606);
  for (let round = 0; round < 200; round += 1) {
    const payments = randomPayments(rnd);
    const cur = realizedPaymentsAnalysis({ payments, facilities: FAC, from: '2026-07-01', to: '2026-12-31', asOf: '2026-12-31' });
    const prev = realizedPaymentsAnalysis({ payments, facilities: FAC, from: '2026-01-01', to: '2026-06-30', asOf: '2026-12-31' });
    const r = financialPerformance({ current: cur, previous: prev });
    if (!r.ok || !r.by_currency.length) continue;
    const c = r.by_currency[0];
    const inWindow = payments.filter((p) => p.competence >= '2026-07-01' && p.competence <= '2026-12-31');
    const informedAny = inWindow.some((p) => COST_KEYS.some((k) => p[k] !== undefined));
    const expectedCost = informedAny ? inWindow.reduce((s, p) => s + COST_KEYS.reduce((t, k) => t + (p[k] === undefined ? 0 : cents(p[k])), 0), 0) : null;
    const expectedPrincipal = inWindow.reduce((s, p) => s + cents(p.principal_amount), 0);
    if (expectedCost === null) assert.equal(c.cost_informed_total, null, `rodada ${round}: nenhum custo lançado não é custo zero`);
    else assert.equal(cents(c.cost_informed_total), expectedCost, `rodada ${round}: custo informado`);
    if (inWindow.length) assert.equal(cents(c.principal_amortized.total), expectedPrincipal, `rodada ${round}: principal à parte`);
    for (const comp of c.cost_components) {
      const key = { interest: 'interest_amount', monetary_correction: 'monetary_correction_amount', fees: 'fees_amount', charges: 'charges_amount' }[comp.component];
      const informed = inWindow.filter((p) => p[key] !== undefined);
      if (informed.length === 0) assert.equal(comp.current, null, `${comp.component}: componente nunca lançado é nulo, não zero`);
      else assert.equal(cents(comp.current), informed.reduce((s, p) => s + cents(p[key]), 0), `${comp.component}: soma dos lançados`);
    }
  }
});

test('custo pago: a variação é atual − anterior e a contribuição por operação soma exatamente a variação', () => {
  const rnd = prng(1789);
  let compared = 0;
  for (let round = 0; round < 300; round += 1) {
    const payments = randomPayments(rnd).map((p) => ({ ...p, interest_amount: p.interest_amount ?? money(int(rnd, 0, 90_000)) })); // juros sempre lançado
    const cur = realizedPaymentsAnalysis({ payments, facilities: FAC, from: '2026-07-01', to: '2026-12-31', asOf: '2026-12-31' });
    const prev = realizedPaymentsAnalysis({ payments, facilities: FAC, from: '2026-01-01', to: '2026-06-30', asOf: '2026-12-31' });
    const r = financialPerformance({ current: cur, previous: prev });
    const c = r.by_currency?.[0];
    const interest = c?.cost_components.find((x) => x.component === 'interest');
    if (!interest || interest.comparison?.status === 'not_comparable' || interest.comparison?.delta === undefined) continue;
    compared += 1;
    const sum = (from, to) => payments.filter((p) => p.competence >= from && p.competence <= to).reduce((s, p) => s + cents(p.interest_amount), 0);
    const delta = sum('2026-07-01', '2026-12-31') - sum('2026-01-01', '2026-06-30');
    assert.equal(Math.round(Number(interest.comparison.delta) * 100), delta, `rodada ${round}: delta`);
    const parts = (interest.comparison.contribution_by_operation || []).filter((o) => o.delta !== null && o.delta !== undefined);
    if (parts.length === (interest.comparison.contribution_by_operation || []).length) {
      assert.equal(parts.reduce((s, o) => s + Math.round(Number(o.delta) * 100), 0), delta, `rodada ${round}: contribuições somam a variação`);
    }
    assert.equal(r.drivers_not_inferred, true, 'a aritmética nunca vira causa');
  }
  assert.ok(compared > 50, `poucas comparações exercitadas (${compared})`);
});
