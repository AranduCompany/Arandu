import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantRoom, impactTransmission, sawChange, TRANSMISSION_STAGES } from '../../../lib/finance/impact-transmission.mjs';
import { flowBars, gapText, roomText, STAGE, STAGE_STATE, stageFinding, transmissionHeadline } from '../../../lib/finance/impact-transmission-copy.mjs';
import { fxDueDeltas, translateFx } from '../../../lib/finance/fx-translation.mjs';
import { dependencyMap, mapPath } from '../../../lib/finance/economic-dependency-map.mjs';
import { transmissionFingerprint } from '../../../lib/finance/indicator-mission-plan.mjs';

// ARA-44: do acontecimento à decisão. O motor só liga leituras; as referências abaixo foram feitas à mão.
const row = (over = {}) => ({ facility_id: 'f1', name: 'Empréstimo em dólar', contract_id: 'c1', currency: 'USD', outstanding: '500000.00', balance_as_of: '2026-12-01', evidence: { basis: 'contract', contract_version: 2 }, ...over });
const exposure = (over = {}) => ({ direct: [], related: [], undetermined: [], unsupported: [], active: 3, ...over });
const fx = (over = {}) => ({ id: 'fx:2026-12', kind: 'fx', nature: 'fact', state: 'changed', before: { date: '2026-11-23', value: '5.0000' }, after: { date: '2026-12-23', value: '5.5000' }, change: { unit: 'pct', value: '10.00' },
  first_read: { at: '2026-12-24T11:00:00.000Z', exact: true }, read_at: '2026-12-24T11:00:00.000Z', exposure: exposure({ direct: [row()] }), limit: { state: 'no_limit', limit: null }, investigation: null,
  impact: { status: 'calculated', reason: null, methodology: 'fx-translation-v1', hypothesis: 'fx_constant', stock: { delta: '250000.00', operations: 1 }, flow: { delta: '40000.00', operations: 1, horizon_months: 12 },
    operations: [{ facility_id: 'f1', stock: '250000.00', flow: '40000.00', reason: null, dues: [{ due_on: '2027-03-15', delta: '15000.00' }, { due_on: '2027-09-15', delta: '25000.00' }] }] }, ...over });
const covenant = (over = {}) => ({ obligation_id: 'o1', title: 'Dívida líquida / EBITDA', contract_id: 'c1', operator: '≤', threshold: '3.5', unit: 'ratio', currency: null, attention: 'ok', last_measurement: { value: '3.2', period_end: '2026-09-30', within_limit: true }, next: { due_on: '2027-01-31' }, ...over });
const plan = (over = {}) => ({ id: 'p1', title: 'Plano de caixa', saved_at: '2026-12-24T12:00:00.000Z', lowest: { month: '2027-04', balance: '100000.00' }, minimum_cash: null, ...over });
const chain = (over = {}) => impactTransmission({ event: fx(), structure: { operations: [{ facility_id: 'f1', institution: 'Banco Alfa', maturity_on: '2028-01-31', next_due_on: '2027-03-15' }] }, covenants: [], plan: null, saved: [], renegotiations: [], missions: [], ...over });
const states = (data) => Object.fromEntries(data.stages.map((stage) => [stage.key, stage.state]));

test('cadeia completa: oito elos na ordem, valores do motor e nenhum somatório entre parcelas e saldo', () => {
  const data = chain({ covenants: [covenant()], plan: plan(), saved: [{ id: 's1', saved_at: '2026-12-24T12:00:00.000Z' }] });
  assert.deepEqual(data.stages.map((stage) => stage.key), [...TRANSMISSION_STAGES]);
  assert.deepEqual(states(data), { event: 'done', exposure: 'done', contract: 'done', operation: 'done', flow: 'done', risk: 'done', alternative: 'done', decision: 'todo' });
  assert.deepEqual([data.flow.total, data.flow.stock], ['40000.00', '250000.00']);
  assert.deepEqual(data.flow.months, [{ month: '2027-03', delta: '15000.00' }, { month: '2027-09', delta: '25000.00' }]);
  assert.deepEqual(data.flow.peak, { month: '2027-09', delta: '25000.00' });
  assert.equal(data.operations[0].institution, 'Banco Alfa');
  assert.deepEqual(data.next, { kind: 'investigate' });
  assert.equal(JSON.stringify(data).includes('290000'), false, 'parcelas e saldo nunca se somam');
});

test('meses que não fecham com o total do motor não aparecem; o total continua', () => {
  const event = fx();
  event.impact.operations[0].dues[1].delta = '25000.01';
  const data = chain({ event });
  assert.equal(data.flow.months, null);
  assert.equal(data.flow.total, '40000.00');
  assert.equal(chain({ event, plan: plan() }).risk.liquidity.effect_until_lowest, null, 'sem meses não há acumulado até o pior mês');
});

test('duas operações: o mês soma as parcelas das duas e quem ficou fora do cálculo é contado', () => {
  const event = fx({ exposure: exposure({ direct: [row(), row({ facility_id: 'f2', name: 'Segunda', outstanding: null }), row({ facility_id: 'f3', name: 'Terceira' })] }) });
  event.impact = { ...event.impact, flow: { delta: '39000.00', operations: 2, horizon_months: 12 }, operations: [...event.impact.operations, { facility_id: 'f2', stock: null, flow: null, reason: 'balance_missing' }, { facility_id: 'f3', stock: null, flow: '-1000.00', reason: null, dues: [{ due_on: '2027-03-20', delta: '-1000.00' }] }] };
  const data = chain({ event });
  assert.deepEqual(data.flow.months, [{ month: '2027-03', delta: '14000.00' }, { month: '2027-09', delta: '25000.00' }]);
  assert.equal(data.flow.not_counted, 1);
  assert.deepEqual([states(data).operation, states(data).flow], ['partial', 'partial']);
  assert.deepEqual(data.exposed, [{ currency: 'USD', operations: 3, without_balance: 1, outstanding: '1000000.00' }]);
  assert.deepEqual(data.gaps.filter((gap) => gap.facility_id === 'f2').map((gap) => gap.code), ['balance_missing'], 'a mesma falta não aparece duas vezes');
});

test('não lido é diferente de não existe, em cada elo', () => {
  const read = chain({ covenants: undefined, plan: undefined, saved: undefined, renegotiations: undefined, missions: undefined, event: fx({ investigation: undefined }) });
  assert.deepEqual([states(read).risk, states(read).alternative, states(read).decision, read.next.kind], ['unread', 'unread', 'unread', 'unread']);
  assert.equal(read.gaps.some((gap) => gap.code === 'plan_missing'), false, 'plano não lido não vira plano que falta');
  const none = chain();
  assert.deepEqual([states(none).risk, states(none).alternative, states(none).decision], ['partial', 'todo', 'todo']);
  assert.ok(none.gaps.some((gap) => gap.code === 'plan_missing'));
});

test('Selic com operação em CDI é hipótese: nenhum valor, nenhum elo adiante e nenhuma lacuna de cálculo inventada', () => {
  const data = chain({ event: { ...fx(), id: 'selic:2026-12-10', kind: 'selic', before: { date: '2026-12-09', value: '14.00' }, after: { date: '2026-12-24', value: '13.75' }, change: { unit: 'pp', value: '-0.25' }, exposure: exposure({ related: [row({ currency: 'BRL', name: 'Giro CDI' })] }),
    impact: { status: 'not_calculated', reason: 'selic_not_cdi', stock: null, flow: null, operations: [] } } });
  assert.equal(states(data).exposure, 'hypothesis');
  for (const key of ['contract', 'operation', 'flow', 'risk', 'alternative', 'decision']) assert.equal(states(data)[key], 'na');
  assert.equal(data.operations[0].link, 'indirect');
  assert.deepEqual([data.operations[0].flow, data.operations[0].contract_basis, data.gaps], [null, null, []]);
  assert.match(transmissionHeadline(data), /Relação indireta com 1 operação em CDI nesta entidade\. Nenhum valor é atribuído/);
});

test('sem operação ligada a cadeia para na exposição; indexador não informado vira o que falta, com onde completar', () => {
  const empty = chain({ event: fx({ exposure: exposure(), impact: { status: 'not_calculated', reason: 'no_exposure', stock: null, flow: null, operations: [] } }) });
  assert.deepEqual([states(empty).exposure, empty.stops_at, empty.next.kind], ['empty', 'exposure', 'none']);
  const unknown = chain({ event: { ...fx(), kind: 'ipca', id: 'ipca:2026-11', exposure: exposure({ undetermined: [row({ name: 'Sem indexador' })] }), impact: { status: 'not_calculated', reason: 'no_exposure', stock: null, flow: null, operations: [] } } });
  assert.deepEqual([states(unknown).exposure, unknown.gaps.map((gap) => gap.code)], ['missing', ['indexer_missing']]);
  assert.deepEqual(gapText(unknown.gaps[0]), { text: 'Sem indexador: sem indexador, não dá para dizer se ela depende disto.', fix: 'indexer' });
});

test('indicador que não mudou: efeito ocioso, sem lacuna de cálculo; motor sem resposta: lacuna com o motivo', () => {
  const still = chain({ event: fx({ state: 'steady', impact: { status: 'not_calculated', reason: 'no_change', stock: null, flow: null, operations: [] } }) });
  assert.deepEqual([states(still).flow, still.stops_at, still.gaps.some((gap) => gap.stage === 'flow')], ['idle', 'flow', false]);
  const refused = chain({ event: fx({ impact: { status: 'not_calculated', reason: 'baseline_unavailable', stock: null, flow: null, operations: [] } }) });
  assert.deepEqual([states(refused).flow, refused.gaps.filter((gap) => gap.stage === 'flow').map((gap) => gap.code)], ['missing', ['engine_unavailable']]);
});

test('covenant: só os contratos do caminho, folga medida em relação ao índice e o lado como hipótese', () => {
  assert.equal(covenantRoom('3.2', '≤', '3.5'), '9.4');
  assert.equal(covenantRoom('3.8', '≤', '3.5'), '-7.9');
  assert.equal(covenantRoom('2.0', '≥', '1.5'), '25.0');
  assert.equal(covenantRoom('3.5', '≤', '3.5'), '0.0');
  assert.equal(covenantRoom('2.0', '=', '2.0'), null, 'igualdade não tem folga');
  assert.equal(covenantRoom('-1', '≤', '3.5'), null, 'índice negativo não tem folga em %');
  const items = [covenant(), covenant({ obligation_id: 'o2', contract_id: 'c9' }), covenant({ obligation_id: 'o3', unit: 'amount' })];
  const up = chain({ covenants: items });
  assert.deepEqual(up.risk.covenants.map((item) => [item.obligation_id, item.push]), [['o1', 'toward'], ['o3', null]]);
  const down = fx(); down.impact.flow.delta = '-40000.00'; down.impact.operations[0] = { facility_id: 'f1', stock: null, flow: '-40000.00', reason: null, dues: [{ due_on: '2027-03-15', delta: '-40000.00' }] };
  assert.equal(chain({ event: down, covenants: items }).risk.covenants[0].push, 'away');
  assert.equal(roomText('9.4'), 'Pode variar 9,4% até o limite');
  assert.equal(roomText('-7.9'), 'Passou do limite em 7,9% do valor medido');
});

test('plano de caixa: diz se já conhecia a mudança e quanto as parcelas acumulam até o pior mês', () => {
  const ipca = (over = {}) => ({ ...fx(over), kind: 'ipca', id: 'ipca:2026-11' });
  assert.equal(chain({ event: ipca(), plan: plan() }).risk.liquidity.change, 'included');
  assert.equal(chain({ event: ipca(), plan: plan() }).risk.liquidity.effect_until_lowest, '15000.00', 'setembro fica depois do pior mês');
  const before = chain({ event: ipca(), plan: plan({ saved_at: '2026-12-20T12:00:00.000Z' }) });
  assert.deepEqual([before.risk.liquidity.change, states(before).risk, before.gaps.some((gap) => gap.code === 'plan_before_change')], ['before', 'partial', true]);
  assert.equal(chain({ event: ipca({ first_read: { at: '2026-12-24T11:00:00.000Z', exact: false } }), plan: plan({ saved_at: '2026-12-20T12:00:00.000Z' }) }).risk.liquidity.change, 'unknown', 'a primeira leitura é só um limite');
  assert.equal(chain({ plan: plan() }).risk.liquidity.change, 'outside', 'o plano não soma parcelas em dólar');
  assert.equal(sawChange({ state: 'steady' }, '2026-12-20T12:00:00.000Z'), null);
});

test('decisão: missão que espera vem antes; investigação em curso continua; cenário antigo não conta como alternativa estudada', () => {
  const mission = (over) => ({ id: 'm1', state: 'proposed', relation: 'investigation', ...over });
  assert.deepEqual(chain({ event: fx({ investigation: { id: 'i1', active: true } }), missions: [mission({ id: 'm0', relation: 'same_indicator' }), mission()] }).next, { kind: 'mission', mission_id: 'm1' });
  assert.deepEqual(chain({ event: fx({ investigation: { id: 'i1', active: true } }), missions: [mission({ state: 'completed' })] }).next, { kind: 'continue', investigation_id: 'i1' });
  assert.equal(chain({ event: fx({ investigation: { id: 'i1', active: false } }) }).next.kind, 'investigate', 'encerrada, a mudança pode ser investigada de novo');
  const old = chain({ saved: [{ id: 's1', saved_at: '2026-12-01T12:00:00.000Z' }] });
  assert.deepEqual([states(old).alternative, old.alternatives.saved[0].saw_change], ['partial', false]);
});

test('parcelas em dólar por data: a soma é a do motor ao centavo, mesmo com arredondamento', () => {
  const cashflows = ['2027-02-10', '2027-05-10', '2027-08-10'].map((due_on) => ({ due_on, principal: '33333.33' }));
  const args = { asOf: '2026-12-24', before: '5.0001', after: '5.4999' };
  const dues = fxDueDeltas({ ...args, status: 'available', cashflows: [...cashflows, { due_on: '2028-02-10', principal: '99999.00' }] });
  assert.deepEqual(dues.map((due) => due.due_on), cashflows.map((c) => c.due_on), 'fora do horizonte não entra');
  const sum = dues.reduce((total, due) => total + BigInt(due.delta.replace('.', '')), 0n);
  assert.equal(fxDueDeltas({ ...args, status: 'unavailable', cashflows }), null);
  const engine = translateFx({ asOf: args.asOf, horizonMonths: 12, baseline: { rate: args.before, date: '2026-11-23' }, scenarios: [{ label: 'Atual', rate: args.after }],
    exposures: [{ facility_id: 'f1', name: 'Dólar', currency: 'USD', outstanding: '99999.99', status: 'available', cashflows }] });
  assert.equal(engine.scenarios[1].by_operation[0].principal_cash_translation.delta_vs_base_brl, '49980.00');
  // 99.999,99 × 5,4999 = 549.989,95 (549989,945001) e 99.999,99 × 5,0001 = 500.009,95 (500009,949999): diferença 49.980,00.
  assert.equal(sum, 4998000n);
});

test('texto: cada elo tem nome, estado em palavra e o que achou, sem identificador interno', () => {
  const data = chain({ covenants: [covenant()], plan: plan(), missions: [{ id: 'm1', state: 'proposed', relation: 'investigation' }] });
  assert.equal(transmissionHeadline(data).replace(/\u00a0/g, ' '), '1 operação ligada. +R$ 40.000,00 nas parcelas dos próximos 12 meses, com o maior mês em set de 2027. +R$ 250.000,00 no saldo convertido a reais.');
  const found = data.stages.map((stage) => stageFinding(data, stage).replace(/\u00a0/g, ' '));
  assert.deepEqual(found, ['Dólar de R$ 5,0000 para R$ 5,5000, +10,00%', '1 operação em dólar', 'Vínculo confirmado em contrato', 'US$ 500.000,00', '+R$ 40.000,00 nas parcelas', '1 covenant ligado, plano de caixa guardado', 'Nenhuma estudada ainda', 'Missão: aguardando aprovação']);
  assert.ok(data.stages.every((stage) => STAGE[stage.key] && STAGE_STATE[stage.state]));
  for (const gap of data.gaps) assert.doesNotMatch(gapText(gap).text, /undefined|null|_/);
});

test('barras: até doze meses mês a mês; acima disso por ano, com a mesma soma', () => {
  assert.deepEqual(flowBars([{ month: '2027-03', delta: '15000.00' }, { month: '2027-09', delta: '-30000.00' }]).bars.map((bar) => [bar.label, bar.share, bar.sign]), [['mar de 2027', 50, 'up'], ['set de 2027', 100, 'down']]);
  const long = Array.from({ length: 14 }, (_, i) => ({ month: `${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, delta: '0.10' }));
  assert.deepEqual(flowBars(long), { by: 'year', bars: [{ key: '2027', label: '2027', delta: '1.20', share: 100, sign: 'up' }, { key: '2028', label: '2028', delta: '0.20', share: 16.6, sign: 'up' }] });
  assert.deepEqual(flowBars(null).bars, []);
});

test('mapa: acende o caminho de um conjunto de operações; operação fora do mapa não acende nada', () => {
  const operation = (n) => ({ facility_id: `f${n}`, operation: `Op ${n}`, legal_entity_id: 'e1', entity: 'Entidade', institution: `Banco ${n}`, provider_id: `b${n}`, indexer: 'cdi', indexer_label: 'CDI', currency: 'BRL', outstanding: '10.00', contract_id: null });
  const map = dependencyMap({ structure: { status: 'available', operations: [operation(1), operation(2)], by_currency: [] }, covenants: { status: 'available', items: [] } });
  const path = mapPath(map, ['f1']);
  assert.deepEqual(path.operations.map((o) => o.id), ['f1']);
  assert.ok(path.keys.size >= 3);
  assert.equal(mapPath(map, ['fora']), null);
});

test('covenant que mede a dívida da empresa ou do grupo entra na cadeia mesmo fora do contrato, contado à parte; o de outra empresa, não', () => {
  const reach = (entities, counts = 'debt') => ({ counts, entities });
  const items = [covenant({ obligation_id: 'grupo', contract_id: 'c9', reach: reach(null), attention: 'awaiting_data', overdue_periods: 1, overdue_since: '2026-12-03' }),
    covenant({ obligation_id: 'empresa', contract_id: null, entity: 'Vitta', reach: reach(['e1', 'u1'], 'interest') }), covenant({ obligation_id: 'outra', contract_id: null, reach: reach(['e2']) }), covenant({ obligation_id: 'sem-formula', contract_id: 'c9', reach: null }), covenant({ reach: reach(null) })];
  const data = chain({ entity: 'e1', covenants: items, plan: plan() });
  assert.deepEqual(data.risk.covenants.map((row) => [row.obligation_id, row.link]), [['o1', 'contract'], ['grupo', 'scope'], ['empresa', 'scope']], 'o do contrato vem primeiro');
  assert.deepEqual(data.risk.covenants[1].links, [{ facility_id: 'f1', link: 'scope' }]);
  assert.equal(stageFinding(data, { key: 'risk', state: 'partial' }), '1 covenant ligado e 2 que incluem esta dívida na conta, plano de caixa guardado');
  assert.equal(states(data).risk, 'partial', 'medição vencida é lacuna do elo');
  assert.deepEqual(data.gaps.filter((gap) => gap.code === 'covenant_unmeasured').map((gap) => gapText(gap).text), ['Dívida líquida / EBITDA: há medição vencida. A folga conhecida é a da última medida.']);
  assert.match(gapText({ code: 'covenant_unmeasured', name: 'Cláusula', measured: false }).text, /sem medição registrada, não há folga/);
  const only = (rows) => stageFinding(chain({ entity: 'e1', covenants: rows }), { key: 'risk', state: 'partial' });
  assert.equal(only([items[0]]), '1 covenant inclui esta dívida na conta, sem plano de caixa');
  assert.equal(only([items[2], items[3]]), 'Nenhum covenant ligado, sem plano de caixa');
  // O vínculo é do cadastro: não entra no cálculo nem na conferência de uma missão gravada.
  const seal = (over) => transmissionFingerprint(chain(over), { organizationId: 'o', entityId: 'e1', asOf: '2026-12-24' });
  assert.equal(seal({ entity: 'e1', covenants: items }), seal({ covenants: [] }));
});
