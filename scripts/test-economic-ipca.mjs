// Motor IPCA (canal de transmissão 2): referência independente em ponto flutuante,
// valores calculados à mão e casos adversariais. Sem rede.
import assert from 'node:assert/strict';
import { simulateIpcaCredit, compareIpcaScenarios, resolveIpcaPath, shiftCompetence, IPCA_CONVENTION } from '../lib/finance/ipca-indexed-credit.mjs';

const obs = (competence, value, at = '2026-12-10T00:00:00.000Z') => ({ competence, value, known_at: at, basis: 'observed' });
const base = { balance: '100000.00', firstPaymentCompetence: '2027-01', termMonths: 12, system: 'price', spreadPctYear: '6', lagMonths: 0, negativeAllowed: true };

// Referência independente: ponto flutuante, razão mensal por Math.pow, sem arredondamento por período.
function reference({ balance, n, system, spread, monthlyIpca }) {
  const g = Math.pow(1 + spread / 100, 1 / 12);
  let open = balance, correction = 0, interest = 0, service = 0;
  for (let i = 0; i < n; i++) {
    const updated = open * (1 + monthlyIpca[i] / 100);
    correction += updated - open;
    const k = n - i;
    const int = updated * (g - 1);
    let principal;
    if (k === 1) principal = updated; else if (system === 'bullet') principal = 0; else if (system === 'sac') principal = updated / k;
    else principal = (updated * (g - 1) * Math.pow(g, k)) / (Math.pow(g, k) - 1) - int;
    interest += int; service += int + principal; open = updated - principal;
  }
  return { correction, interest, service };
}
const flat = (n, v) => Array.from({ length: n }, () => v);
const centsToNumber = (c) => Number(c) / 100;
const monthlyFromAnnual = (a) => (Math.pow(1 + a / 100, 1 / 12) - 1) * 100;

// 1. Aderência à referência independente (tolerância: arredondamento por período).
for (const system of ['price', 'sac', 'bullet']) {
  const run = simulateIpcaCredit({ ...base, system, observations: [], assumption: { kind: 'annual_pct', value: '4.5' } });
  assert.ok(run.ok, run.reason);
  const ref = reference({ balance: 100000, n: 12, system, spread: 6, monthlyIpca: flat(12, monthlyFromAnnual(4.5)) });
  for (const key of ['correction', 'interest', 'service']) {
    assert.ok(Math.abs(centsToNumber(run.totals[`${key}_cents`]) - ref[key]) < 0.5, `${system} ${key}: ${centsToNumber(run.totals[`${key}_cents`])} vs ${ref[key]}`);
  }
  assert.equal(run.periods.at(-1).closing_cents, 0n, 'saldo final zera');
  assert.equal(run.initial_balance_cents + run.totals.correction_cents - run.totals.principal_cents, 0n, 'conciliação');
}

// 2. Valor calculado à mão: bullet, 1 período, IPCA 0,50%, spread 12,6825% a.a. (= 1% a.m. exato).
{
  const run = simulateIpcaCredit({ balance: '100000.00', firstPaymentCompetence: '2027-01', termMonths: 1, system: 'bullet', spreadPctYear: '12.6825', lagMonths: 0, negativeAllowed: true, observations: [obs('2027-01', '0.50')] });
  assert.ok(run.ok);
  const p = run.periods[0];
  assert.equal(p.correction_cents, 50000n); // 100000 * 0,5%
  assert.equal(p.interest_cents, 100500n); // 100500 * 1% (≈, 12.6825 ≈ 1% a.m.)
  assert.ok(Math.abs(Number(p.interest_cents) - 100500) <= 5);
  assert.equal(p.principal_cents, 10050000n);
  assert.equal(p.ipca_basis, 'observed');
}

// 3. Defasagem: pagamento em 2027-03 com defasagem 2 usa a competência 2027-01.
{
  assert.equal(shiftCompetence('2027-03', -2), '2027-01');
  assert.equal(shiftCompetence('2027-01', -1), '2026-12');
  const run = simulateIpcaCredit({ ...base, termMonths: 3, system: 'bullet', lagMonths: 2, observations: [obs('2026-11', '0.10'), obs('2026-12', '0.20'), obs('2027-01', '0.30')] });
  assert.ok(run.ok);
  assert.deepEqual(run.periods.map((p) => p.ipca_competence), ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual(run.periods.map((p) => p.ipca_pct), ['0.10', '0.20', '0.30']);
  assert.equal(run.path.projected_competences.length, 0);
}

// 4. Inflação negativa: admitida reduz o saldo; não admitida limita a zero e registra.
{
  const o = [obs('2027-01', '-0.30')];
  const allowed = simulateIpcaCredit({ ...base, termMonths: 1, system: 'bullet', observations: o });
  const floored = simulateIpcaCredit({ ...base, termMonths: 1, system: 'bullet', negativeAllowed: false, observations: o });
  assert.ok(allowed.ok && floored.ok);
  assert.equal(allowed.periods[0].correction_cents, -30000n);
  assert.equal(floored.periods[0].correction_cents, 0n);
  assert.equal(floored.periods[0].floored_to_zero, true);
  assert.equal(floored.path.floored_periods, 1);
  assert.equal(simulateIpcaCredit({ ...base, termMonths: 1, negativeAllowed: undefined, observations: o }).reason, 'negative_policy_missing');
}

// 5. Ausência de observação: competência anterior à última observada e ausente é recusada; depois dela exige hipótese.
{
  const holes = simulateIpcaCredit({ ...base, termMonths: 3, observations: [obs('2027-01', '0.4'), obs('2027-03', '0.3')] });
  assert.equal(holes.ok, false);
  assert.equal(holes.reason, 'observation_missing');
  assert.deepEqual(holes.competences, ['2027-02']);
  const future = simulateIpcaCredit({ ...base, termMonths: 3, observations: [obs('2027-01', '0.4')] });
  assert.equal(future.reason, 'ipca_assumption_required');
  assert.deepEqual(future.competences, ['2027-02', '2027-03']);
}

// 6. Corte: observação conhecida depois do corte é ignorada; revisão usa a última conhecida e sinaliza.
{
  const run = resolveIpcaPath({
    needed: ['2027-01'], cutoff: '2027-02-01T00:00:00.000Z',
    observations: [obs('2027-01', '0.40', '2027-02-10T00:00:00.000Z'), obs('2027-01', '0.45', '2027-01-12T00:00:00.000Z')]
  });
  assert.ok(run.ok);
  assert.equal(run.path[0].value, '0.45');
  assert.equal(run.ignored_after_cutoff, 1);
  const revised = resolveIpcaPath({ needed: ['2027-01'], cutoff: '2027-03-01T00:00:00.000Z', observations: [obs('2027-01', '0.40', '2027-02-10T00:00:00.000Z'), obs('2027-01', '0.45', '2027-01-12T00:00:00.000Z')] });
  assert.equal(revised.path[0].value, '0.40');
  assert.equal(revised.path[0].revised, true);
  // Sem a observação conhecida no corte, a competência cai em hipótese; sem hipótese, é recusada.
  const none = resolveIpcaPath({ needed: ['2027-01'], cutoff: '2027-01-05T00:00:00.000Z', observations: [obs('2027-01', '0.45', '2027-01-12T00:00:00.000Z')] });
  assert.equal(none.reason, 'ipca_assumption_required');
}

// 7. Mensal, 12 meses e anual não se confundem: 6% a.a. ≠ 6% a.m.; hipótese anual vira taxa mensal equivalente.
{
  const annual = simulateIpcaCredit({ ...base, termMonths: 12, system: 'bullet', observations: [], assumption: { kind: 'annual_pct', value: '6' } });
  const monthly = simulateIpcaCredit({ ...base, termMonths: 12, system: 'bullet', observations: [], assumption: { kind: 'monthly_pct', value: '6' } });
  assert.ok(annual.ok && monthly.ok);
  const grown = (r) => centsToNumber(r.totals.correction_cents);
  // 12 meses compostos a 6% a.a. = 6% sobre o principal original; 6% a.m. é ~101%.
  assert.ok(Math.abs(grown(annual) - 6000) < 1, `anual ${grown(annual)}`);
  assert.ok(grown(monthly) > 90000);
  assert.equal(simulateIpcaCredit({ ...base, observations: [], assumption: { kind: 'expectation', value: '4' } }).reason, 'assumption_invalid');
}

// 8. Comparação: só difere a hipótese para competências sem observação; sem competências projetadas, nenhum efeito.
{
  const cmp = compareIpcaScenarios({
    contract: { ...base, termMonths: 6, system: 'sac' }, observations: [obs('2027-01', '0.50'), obs('2027-02', '0.40')],
    scenarios: [{ id: 'base', assumption: { kind: 'annual_pct', value: '4' } }, { id: 'alta', assumption: { kind: 'annual_pct', value: '8' } }]
  });
  assert.ok(cmp.ok);
  assert.deepEqual(cmp.projected_competences, ['2027-03', '2027-04', '2027-05', '2027-06']);
  const d = cmp.scenarios[1].delta_vs_base;
  assert.ok(d.service_cents > 0n && d.correction_cents > 0n);
  assert.equal(cmp.scenarios[1].period_deltas[0].service_cents, 0n, 'períodos observados não mudam');
  assert.equal(cmp.scenarios[1].period_deltas[2].service_cents > 0n, true);
  // Totais: serviço = juros + principal; efeito incremental é a diferença entre cenários.
  for (const s of cmp.scenarios) assert.equal(s.run.totals.service_cents, s.run.totals.interest_cents + s.run.totals.principal_cents);
  const observedOnly = compareIpcaScenarios({
    contract: { ...base, termMonths: 2, system: 'price' }, observations: [obs('2027-01', '0.50'), obs('2027-02', '0.40')],
    scenarios: [{ id: 'a', assumption: { kind: 'annual_pct', value: '4' } }, { id: 'b', assumption: { kind: 'annual_pct', value: '9' } }]
  });
  assert.equal(observedOnly.fully_observed, true);
  assert.equal(observedOnly.scenarios[1].delta_vs_base.service_cents, 0n);
}

// 9. Entradas adversariais.
{
  const bad = (patch) => simulateIpcaCredit({ ...base, observations: [], assumption: { kind: 'annual_pct', value: '4' }, ...patch });
  assert.equal(bad({ balance: '-5' }).reason, 'balance_invalid');
  assert.equal(bad({ balance: '0.00' }).reason, 'balance_invalid');
  assert.equal(bad({ balance: 'NaN' }).reason, 'balance_invalid');
  assert.equal(bad({ system: 'customizada' }).reason, 'system_unsupported');
  assert.equal(bad({ termMonths: 0 }).reason, 'term_invalid');
  assert.equal(bad({ termMonths: 121 }).reason, 'term_invalid');
  assert.equal(bad({ lagMonths: 3 }).reason, 'lag_unsupported');
  assert.equal(bad({ spreadPctYear: '-1' }).reason, 'spread_invalid');
  assert.equal(bad({ spreadPctYear: '1e3' }).reason, 'spread_invalid');
  assert.equal(bad({ firstPaymentCompetence: '2027-13' }).reason, 'first_payment_invalid');
  assert.equal(bad({ observations: [{ competence: '2027-01', value: '1e9' }] }).reason, 'observation_invalid');
  assert.equal(bad({ assumption: { kind: 'annual_pct', value: '-150' } }).reason, 'assumption_invalid');
  assert.equal(compareIpcaScenarios({ contract: base, observations: [], scenarios: [{ id: 'só um' }] }).reason, 'scenarios_invalid');
  assert.equal(IPCA_CONVENTION, 'ipca_monthly_lag_real_12m_v1');
}

console.log('test-economic-ipca: ok (9 grupos de verificação, referência independente)');

// 10. Leitura oficial: normalização, janelas, defasagem de publicação e acumulado de 12 meses.
{
  const { ipcaObservationsFromRows, fetchIpcaObservations, trailing12mPct } = await import('../lib/finance/bcb-sgs-ipca.mjs');
  const at = '2026-12-14T10:00:00.000Z';
  const rows = [{ data: '01/10/2026', valor: '0.30' }, { data: '01/11/2026', valor: '-0.10' }];
  const parsed = ipcaObservationsFromRows(rows, { collectedAt: at });
  assert.deepEqual(parsed.map((p) => [p.competence, p.value, p.basis]), [['2026-10', '0.30', 'observed'], ['2026-11', '-0.10', 'observed']]);
  assert.throws(() => ipcaObservationsFromRows([{ data: '15/10/2026', valor: '0.30' }], { collectedAt: at }), /Competência/);
  assert.throws(() => ipcaObservationsFromRows([{ data: '01/10/2026', valor: '0,30' }], { collectedAt: at }), /inválido/);
  assert.throws(() => ipcaObservationsFromRows([{ data: '01/10/2027', valor: '0.30' }], { collectedAt: at }), /futura/);

  const calls = [];
  const fetcher = async (url) => {
    calls.push(String(url));
    const q = new URL(url).searchParams;
    const [fd, fm, fy] = q.get('dataInicial').split('/').map(Number);
    const [td, tm, ty] = q.get('dataFinal').split('/').map(Number);
    assert.equal(fd, 1); assert.equal(td, 1); // SGS mensal recebe competências no dia 01.
    const out = [];
    for (let y = fy, m = fm; y * 12 + m <= ty * 12 + tm; m === 12 ? (y++, m = 1) : m++) {
      if (y * 12 + m > 2026 * 12 + 11) break; // última competência publicada: 2026-11
      if (new Date(Date.UTC(y, m - 1, 1)) < new Date(Date.UTC(fy, fm - 1, fd))) continue;
      out.push({ data: `01/${String(m).padStart(2, '0')}/${y}`, valor: '0.50' });
    }
    return new Response(JSON.stringify(out), { status: 200 });
  };
  const got = await fetchIpcaObservations({ through: '2026-12-14', fetcher, now: () => new Date(at) });
  assert.equal(calls.length, 2);
  await assert.rejects(fetchIpcaObservations({ through: '2026-12-31', fetcher, now: () => new Date(at) }), /Corte IPCA inválido/);
  await assert.rejects(fetchIpcaObservations({ through: '2026-02-30', fetcher, now: () => new Date(at) }), /Corte IPCA inválido/);
  assert.ok(calls.every((c) => c.startsWith('https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados')));
  assert.equal(got.observations.at(-1).competence, '2026-11');
  assert.ok(got.observations.length >= 20);
  const trailing = trailing12mPct(got.observations);
  assert.equal(trailing.through, '2026-11');
  assert.equal(trailing.from, '2025-12');
  // 12 x 0,50% compostos = 6,1678% (referência: 1.005^12 - 1)
  assert.equal(trailing.value, ((Math.pow(1.005, 12) - 1) * 100).toFixed(4));
  assert.equal(trailing12mPct(parsed), null, 'menos de 12 observações: sem acumulado');
  const gap = got.observations.filter((o) => o.competence !== '2026-05');
  assert.equal(trailing12mPct(gap), null, 'lacuna: sem acumulado');
  // Série mensal faz parte do catálogo capturado.
  const { seriesDefinition } = await import('../lib/finance/bcb-sgs-series.mjs');
  assert.equal(seriesDefinition(433).frequency, 'monthly');
  assert.equal(seriesDefinition(433, { extended: true }).frequency, 'monthly');
}

// 11. Auditoria: spread zero não pode dividir por zero; Price com juros reais zero amortiza em parcelas iguais de principal.
{
  const zero = simulateIpcaCredit({ ...base, spreadPctYear: '0', termMonths: 4, system: 'price', observations: [], assumption: { kind: 'monthly_pct', value: '0' } });
  assert.ok(zero.ok, zero.reason);
  assert.deepEqual(zero.periods.map((p) => p.principal_cents), [2500000n, 2500000n, 2500000n, 2500000n]);
  assert.equal(zero.totals.interest_cents, 0n);
  // SAC e Price com IPCA zero e juros zero coincidem.
  const sac = simulateIpcaCredit({ ...base, spreadPctYear: '0', termMonths: 4, system: 'sac', observations: [], assumption: { kind: 'monthly_pct', value: '0' } });
  assert.equal(sac.totals.service_cents, zero.totals.service_cents);
  // Referência independente de Price com juros reais: parcela constante (±1 centavo por arredondamento) em IPCA zero.
  const price = simulateIpcaCredit({ ...base, termMonths: 6, system: 'price', observations: [], assumption: { kind: 'monthly_pct', value: '0' } });
  const services = price.periods.map((p) => Number(p.service_cents));
  assert.ok(Math.max(...services) - Math.min(...services) <= 2, `parcelas constantes: ${services}`);
  // Sem IPCA, o primeiro período do saldo corrente não tem atualização.
  assert.equal(price.totals.correction_cents, 0n);
}
console.log('test-economic-ipca: leitura oficial ok');
