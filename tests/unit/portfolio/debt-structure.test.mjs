import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDebtStructure } from '../../../lib/finance/debt-structure.mjs';
import { maturityOnly, nextDue } from '../../../lib/finance/maturity-only.mjs';
import { analyzeDebtConcentration } from '../../../lib/finance/debt-concentration.mjs';
import { declaredDebtSchedule } from '../../../lib/finance/debt-intelligence.mjs';
import { covenantPanel, covenantHeadroom } from '../../../lib/finance/covenant-panel.mjs';
import { covenantOverdue, covenantSituation } from '../../../lib/finance/covenant-panel-copy.mjs';

const AS_OF = '2026-12-23';
const exposure = (id, extra = {}) => ({ facility_id: id, name: `Operação ${id}`, legal_entity_id: 'e1', contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active',
  balance: { as_of: '2026-12-20', outstanding: '100.00', conflict: false }, ...extra });
const names = new Map([['e1', 'Matriz'], ['e2', 'Filial']]);
const cents = (v) => Math.round(Number(v) * 100);
const structure = (exposures, { registry = {}, repayments = [], ...rest } = {}) => {
  const facilities = exposures.filter((e) => e.status === 'active').map((e) => ({ id: e.facility_id, currency: e.currency, status: 'active', schedule_version: registry[e.facility_id]?.schedule_version ?? 0 }));
  const balances = exposures.filter((e) => e.balance?.outstanding).map((e) => ({ facility_id: e.facility_id, as_of: e.balance.as_of, recorded_at: `${e.balance.as_of}T10:00:00Z`, outstanding_amount: e.balance.outstanding }));
  return buildDebtStructure({ asOf: AS_OF, exposures, registry: new Map(Object.entries(registry)), entityNames: names, scheduleItems: declaredDebtSchedule({ facilities, balances, repayments, today: AS_OF }).items, ...rest });
};

test('escada separa cronograma e vencimento final, respeita os limites dos dias e fecha com o saldo conhecido', () => {
  const s = structure([
    exposure('a', { balance: { as_of: '2026-12-20', outstanding: '1000.10', conflict: false } }),
    exposure('b', { balance: { as_of: '2026-12-20', outstanding: '500.00', conflict: false } }),
    exposure('c'), exposure('d')
  ], {
    registry: { a: { schedule_version: 1 }, b: { maturity_on: '2027-06-21' }, c: { maturity_on: '2026-01-01' }, d: {} },
    // 30 dias = 2027-01-22; 31 dias = 2027-01-23.
    repayments: [['2027-01-22', '300.10'], ['2027-01-23', '200.00'], ['2027-12-24', '400.00']].map(([due_on, principal_amount]) => ({ facility_id: 'a', schedule_version: 1, due_on, principal_amount }))
  });
  const [brl] = s.by_currency;
  const amounts = Object.fromEntries(brl.ladder.buckets.map((b) => [b.key, b.amount]));
  assert.deepEqual(amounts, { d30: '300.10', d90: '200.00', d180: '500.00', d365: '0.00', beyond: '400.00' });
  const d180 = brl.ladder.buckets.find((b) => b.key === 'd180');
  assert.equal(d180.final_maturity_balance, '500.00');
  assert.equal(d180.scheduled_principal, '0.00');
  assert.equal(d180.entries[0].basis, 'final_maturity');
  // a: 100,00 sem parcela; c: vencida; d: sem data. Nada some.
  assert.equal(brl.ladder.unallocated_total, '300.00');
  assert.deepEqual(brl.ladder.unallocated.map((u) => u.reason.split(':')[0]), ['saldo sem parcela declarada', 'vencimento final anterior à data de corte', 'sem vencimento final nem cronograma registrado']);
  const placed = brl.ladder.buckets.reduce((n, b) => n + cents(b.amount), 0) + cents(brl.ladder.unallocated_total);
  assert.equal(placed, cents(brl.outstanding));
});

test('cronograma inconsistente não vira estimativa pelo vencimento final', () => {
  const s = structure([exposure('a')], { registry: { a: { schedule_version: 1, maturity_on: '2027-02-01' } },
    repayments: [{ facility_id: 'a', schedule_version: 1, due_on: '2026-12-21', principal_amount: '10.00' }, { facility_id: 'a', schedule_version: 1, due_on: '2027-02-01', principal_amount: '100.00' }] });
  const { ladder } = s.by_currency[0];
  assert.ok(ladder.buckets.every((b) => b.amount === '0.00'));
  assert.equal(ladder.unallocated[0].amount, '100.00');
  assert.match(ladder.unallocated[0].reason, /parcelas vencidas depois do último saldo/);
  assert.equal(s.operations[0].schedule_state, 'inconsistent');
});

test('saldo ausente ou em conflito sai da participação e aparece na cobertura; moedas não se somam', () => {
  const s = structure([
    exposure('a', { contract_id: 'k1' }), exposure('b', { balance: null }), exposure('c', { balance: { as_of: '2026-12-20', outstanding: null, conflict: true } }),
    exposure('u', { currency: 'USD', indexer: 'sofr' }), exposure('m', { status: 'matured' })
  ], { contractVersions: new Map([['k1', 3]]) });
  assert.equal(s.operations_total, 4);
  assert.deepEqual(s.by_currency.map((c) => [c.currency, c.outstanding, c.operations_without_balance, c.contract_share_bps]), [['BRL', '100.00', 2, 10000], ['USD', '100.00', 0, 0]]);
  const balance = s.coverage.find((c) => c.id === 'balance');
  assert.deepEqual([balance.covered, balance.total], [2, 4]);
  assert.deepEqual(balance.missing.map((m) => m.reason).sort(), ['nenhum saldo registrado até a data de corte', 'saldos em conflito no mesmo instante']);
  assert.equal(s.coverage.find((c) => c.id === 'terms').covered, 1);
  assert.equal(s.operations.find((o) => o.facility_id === 'b').outstanding, null);
});

test('só operações sem saldo: total ausente, nunca zero, e sem escada', () => {
  const [brl] = structure([exposure('a', { balance: null })]).by_currency;
  assert.equal(brl.outstanding, null);
  assert.equal(brl.ladder, null);
  assert.deepEqual(brl.dimensions.institution, []);
});

test('participações batem com o motor de concentração existente e o excedente vira Demais', () => {
  const many = Array.from({ length: 11 }, (_, i) => exposure(`f${i}`, { balance: { as_of: '2026-12-20', outstanding: `${1000 - i}.37`, conflict: false }, legal_entity_id: i % 2 ? 'e1' : 'e2', indexer: i % 3 ? 'cdi' : 'ipca' }));
  const registry = Object.fromEntries(many.map((e, i) => [e.facility_id, { provider_id: `p${i}`, provider: `Banco ${i}` }]));
  const s = structure(many, { registry, group: true }).by_currency[0];
  const engine = analyzeDebtConcentration({ exposures: many, registry, asOf: AS_OF }).by_currency[0];
  assert.equal(s.outstanding, engine.outstanding);
  assert.deepEqual(s.dimensions.institution.slice(0, 8).map((i) => [i.label, i.outstanding, i.share_bps]), engine.by_institution.map((i) => [i.label, i.outstanding, i.share_bps]));
  assert.deepEqual(s.dimensions.indexer.map((i) => i.share_bps), engine.by_indexer.map((i) => i.share_bps));
  const others = s.dimensions.institution.at(-1);
  assert.equal(others.label, 'Demais (3)');
  for (const dimension of Object.values(s.dimensions)) assert.equal(dimension.reduce((n, i) => n + cents(i.outstanding), 0), cents(s.outstanding));
  assert.deepEqual(s.dimensions.entity.map((e) => e.label).sort(), ['Filial', 'Matriz']);
});

test('sem cronograma provável não há escada nem cobertura de cronograma', () => {
  const s = buildDebtStructure({ asOf: '2026-01-31', exposures: [exposure('a')], ladderReason: 'historical_cutoff_not_provable' });
  assert.equal(s.ladder_status, 'historical_cutoff_not_provable');
  assert.equal(s.by_currency[0].ladder, null);
  assert.equal(s.coverage.some((c) => c.id === 'schedule'), false);
});

const period = (obligation_id, due_on, facts, extra = {}) => ({ obligation_id, title: `Covenant ${obligation_id}`, legal_entity_id: 'e1', contract_id: 'k1', period_end: due_on, due_on, cancellation_reason: null,
  facts: { status: 'not_due', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5', unit: 'x', has_data: false, measured_value: null, factual_result: null, ...facts }, ...extra });

test('painel de covenants: última medição, folga exata e próximo prazo; falta de medição não é conformidade', () => {
  const p = covenantPanel({ today: AS_OF, entityNames: names, rows: [
    period('ok', '2026-09-30', { status: 'compliant', has_data: true, measured_value: '3.1', factual_result: true }), period('ok', '2026-12-31', { status: 'due_soon' }),
    period('fora', '2026-09-30', { status: 'under_review', has_data: true, measured_value: '3.75', factual_result: false }),
    period('nunca', '2027-03-31', {}), period('atraso', '2026-10-31', { status: 'awaiting_data' }),
    period('cancelado', '2026-10-31', { status: 'not_applicable' }), period('cancelado2', '2026-10-31', {}, { cancellation_reason: 'x' })
  ] });
  assert.deepEqual(p.items.map((i) => [i.obligation_id, i.attention]), [['fora', 'outside_limit'], ['atraso', 'awaiting_data'], ['nunca', 'not_measured'], ['ok', 'due_soon']]);
  const ok = p.items.at(-1);
  assert.equal(ok.last_measurement.headroom, '0.4');
  assert.equal(ok.next.due_on, '2026-12-31');
  assert.equal(p.items[0].last_measurement.headroom, '-0.25');
  assert.equal(p.items[2].last_measurement, null);
  // Período medido com prazo passado não vira próximo prazo; o atrasado, sem medição, continua sendo o prazo a cumprir.
  assert.equal(p.items[0].next, null);
  assert.equal(p.items[1].next.due_on, '2026-10-31');
  assert.deepEqual(p.counts, { total: 4, outside_limit: 1, awaiting_data: 1, not_measured: 2 });
  // O próximo prazo pode ser de outro período: o que já venceu sem medição diz desde quando.
  assert.deepEqual(p.items.map((i) => i.overdue_since), [null, '2026-10-31', null, null]);
  const late = covenantPanel({ today: AS_OF, entityNames: names, rows: [period('a', '2026-10-31', { status: 'awaiting_data' }), period('a', '2026-07-31', { status: 'awaiting_data' }), period('a', '2027-01-31', {})] }).items[0];
  assert.deepEqual([late.next.due_on, late.overdue_since], ['2027-01-31', '2026-07-31']);
  assert.equal(covenantOverdue(late, String), '2 períodos vencidos sem medição registrada, o primeiro desde 2026-07-31');
  assert.equal(covenantOverdue(p.items[1], String), '1 período vencido sem medição registrada, desde 2026-10-31');
  assert.equal(covenantOverdue(p.items[0], String), null);
  // Só o que uma pessoa concluiu na revisão vira conclusão; o resto continua sendo leitura da medição.
  assert.deepEqual(p.items.map((i) => i.last_measurement?.concluded), [null, undefined, undefined, 'compliant']);
  const reviewed = covenantPanel({ today: AS_OF, entityNames: names, rows: [period('fora', '2026-09-30', { status: 'non_compliant', has_data: true, measured_value: '3.75', factual_result: false }), period('ok', '2026-09-30', { status: 'compliant', has_data: true, measured_value: '3.1', factual_result: true })] });
  assert.deepEqual([...reviewed.items, p.items[0]].map(covenantSituation), [['Não conforme após revisão', 'danger'], ['Conforme após revisão', 'neutral'], ['Medição fora do limite', 'danger']]);
});

test('folga por operador', () => {
  assert.equal(covenantHeadroom('1.35', 'ge', '1.2'), '0.15');
  assert.equal(covenantHeadroom('-1', 'ge', '1'), '-2');
  assert.equal(covenantHeadroom('2', 'eq', '2'), null);
  assert.equal(covenantHeadroom(null, 'ge', '2'), null);
});

test('saldo que só tem vencimento final é marcado, salvo quando a operação paga tudo no vencimento', () => {
  const s = structure(['price', 'bullet', 'vazio', 'declarado', 'semdata', 'semsaldo'].map((id) => exposure(id, id === 'semsaldo' ? { balance: null } : {})), {
    registry: { price: { maturity_on: '2029-09-15', amortization: 'price' }, bullet: { maturity_on: '2029-09-15', amortization: 'bullet' }, vazio: { maturity_on: '2027-03-01' },
      declarado: { schedule_version: 1, maturity_on: '2029-09-15' }, semdata: {}, semsaldo: { maturity_on: '2029-09-15' } },
    repayments: [{ facility_id: 'declarado', schedule_version: 1, due_on: '2027-01-22', principal_amount: '100.00' }]
  });
  assert.deepEqual(s.operations.filter((o) => o.maturity_only).map((o) => o.facility_id).sort(), ['price', 'vazio']);
  // Vencimento final dentro do período: o total do período está completo e a operação não entra no aviso.
  assert.deepEqual(maturityOnly(s, '2027-12-31').map((o) => o.facility_id), ['price']);
  assert.deepEqual(maturityOnly(null), []);
});

test('taxa no contrato: só quando percentual e spread do CDI estão declarados, inclusive spread zero', () => {
  const terms = (declared_terms) => structure([exposure('a', { contract_id: 'c', declared_terms })]).operations[0].rate_in_contract;
  assert.deepEqual([terms({ di_percentage: 112.5, spread_pct_year: 0 }), terms({ di_percentage: 112.5, spread_pct_year: null }), terms({ di_percentage: null, spread_pct_year: 2 }), terms(null)], [true, false, false, false]);
});

test('cobertura do cronograma: diz por que não confere e, com o saldo atrasado, manda atualizar o saldo', () => {
  const gap = (balance_as_of, due_on, principal_amount) => structure([exposure('a', { balance: { as_of: balance_as_of, outstanding: '100.00', conflict: false } })],
    { registry: { a: { schedule_version: 1 } }, repayments: [{ facility_id: 'a', schedule_version: 1, due_on, principal_amount }] }).coverage.find((c) => c.id === 'schedule').missing[0];
  assert.deepEqual(gap('2026-11-30', '2026-12-10', '100.00'), { facility_id: 'a', operation: 'Operação a', entity: 'Matriz', reason: 'há parcelas vencidas depois do último saldo: atualize o saldo', fix: 'balance' });
  // Parcelas que somam mais que o saldo não se resolvem só com a data: o passo continua sendo conferir o cronograma.
  assert.deepEqual(gap('2026-12-20', '2027-01-10', '900.00'), { facility_id: 'a', operation: 'Operação a', entity: 'Matriz', reason: 'as parcelas declaradas somam mais que o saldo' });
});

test('próxima parcela: vencimento final não é parcela, e cronograma que não confere não é falta de parcela', () => {
  const op = (over) => ({ outstanding: '100.00', balance_state: 'known', schedule_state: 'declared', schedule_reasons: [], maturity_only: false, maturity_on: '2027-10-15', next_due_on: null, ...over });
  const read = (over) => { const due = nextDue(op(over)); return [due.on, due.text, due.note]; };
  assert.deepEqual(read({ next_due_on: '2027-01-15' }), ['2027-01-15', null, null]);
  assert.deepEqual(read({ next_due_on: '2027-10-15', schedule_state: 'missing', maturity_only: true }), ['2027-10-15', null, 'Vencimento final: falta o cronograma']);
  // Pagamento único declarado: o vencimento final é a parcela, e nada falta.
  assert.deepEqual(read({ next_due_on: '2027-10-15', schedule_state: 'missing' }), ['2027-10-15', null, 'Vencimento final']);
  assert.deepEqual(read({ schedule_state: 'inconsistent', schedule_reasons: ['principal_exceeds_balance'] }), [null, 'Cronograma a conferir', 'as parcelas declaradas somam mais que o saldo']);
  assert.deepEqual(read({ schedule_state: 'inconsistent', schedule_reasons: ['codigo_novo'] }), [null, 'Cronograma a conferir', 'saldo e cronograma não conferem']);
  assert.deepEqual(read({ outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' }), [null, 'Não calculada', 'falta o saldo registrado']);
  assert.deepEqual(read({ outstanding: null, balance_state: 'conflict', schedule_state: 'no_balance' }), [null, 'Não calculada', 'saldos em conflito na mesma data']);
  assert.deepEqual(read({ schedule_state: 'missing', maturity_on: null }), [null, 'Sem data', 'falta o vencimento ou o cronograma']);
  assert.deepEqual(read({ schedule_state: 'missing', maturity_on: '2020-01-01' }), [null, 'Sem data', 'o vencimento final já passou']);
  assert.deepEqual(read({ outstanding: '0.00' }), [null, 'Nada a vencer', null]);
  assert.deepEqual(read({ schedule_state: 'not_verified' }), [null, 'Não verificada', 'o cronograma não pôde ser lido agora']);
});
