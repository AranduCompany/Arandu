import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDataQuality } from '../../../lib/finance/data-quality.mjs';
import { readyText, unsureText } from '../../../lib/finance/data-quality-copy.mjs';
import { buildPaymentHistory } from '../../../lib/finance/payment-history.mjs';

const today = '2026-12-23';
const op = (id, more = {}) => ({ facility_id: id, operation: `Operação ${id}`, legal_entity_id: 'e', entity: 'Matriz', institution: 'Banco', contract_id: 'c', contract_version: 1, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI',
  outstanding: '1000.10', balance_state: 'known', balance_as_of: '2026-12-01T10:00:00Z', maturity_on: '2028-01-01', schedule_state: 'declared', ...more });
const facility = (id, more = {}) => ({ id, rate_pct_year: null, spread_pct_year: 2.1, verified_at: '2026-12-01T10:00:00Z', review_after_days: 90, ...more });
const structure = (operations, more = {}) => ({ operations, ladder_status: 'available', ...more });
const payment = (id, facility_id, month, more = {}) => ({ id, facility_id, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'verified', principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...more });
const due = (facility_id, month) => ({ facility_id, schedule_version: 1, due_on: `${month}-15`, principal_amount: '100.00' });
const history = (ids, payments, repayments = []) => buildPaymentHistory({ asOf: today, months: 3, payments, repayments, facilities: ids.map((id) => ({ id, name: `Operação ${id}`, currency: 'BRL', indexer: 'cdi' })), fees: [] });
const build = (operations, { payments = [], repayments = [], facilities = operations.map((o) => facility(o.facility_id)), ...more } = {}) =>
  buildDataQuality({ today, structure: structure(operations), facilities, history: history(operations.map((o) => o.facility_id), payments, repayments), payments, covenants: [], contracts: [], guarantees: [], facts: [], sources: [], ...more });
const cells = (result, id = 'a') => result.operations.find((o) => o.facility_id === id).cells;

test('operação completa conta como em dia; o saldo por moeda não se mistura nem vira zero', () => {
  const result = build([op('a'), op('b', { outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' }), op('c', { currency: 'USD', outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' })]);
  assert.deepEqual([result.operations_ready, result.operations_total], [1, 3]);
  assert.deepEqual(result.by_currency, [{ currency: 'BRL', operations: 2, ready: 1, unsure: 0, without_balance: 1, not_started: 0, outstanding: '1000.10', outstanding_ready: '1000.10' }, { currency: 'USD', operations: 1, ready: 0, unsure: 0, without_balance: 1, not_started: 0, outstanding: null, outstanding_ready: null }]);
  // Sem saldo, o cronograma espera: uma pendência só, não duas.
  assert.equal(cells(result, 'b').schedule.state, 'waits');
  assert.equal(result.operations.find((o) => o.facility_id === 'b').gaps, 1);
});

test('cada dado que falta diz o motivo e o campo que o resolve', () => {
  const result = build([op('a', { indexer: 'pre' }), op('b', { indexer: null, maturity_on: null, contract_id: null, contract_version: null, schedule_state: 'inconsistent' }), op('c', { balance_state: 'conflict', outstanding: null, contract_version: null, schedule_state: 'missing' })],
    { facilities: [facility('a'), facility('b'), facility('c', { spread_pct_year: null })] });
  assert.deepEqual([cells(result).rate.state, cells(result).rate.field], ['gap', 'rate_pct_year']);
  assert.deepEqual(['rate', 'maturity', 'contract', 'schedule'].map((key) => [cells(result, 'b')[key].state, cells(result, 'b')[key].field ?? cells(result, 'b')[key].action]), [['gap', 'indexer'], ['gap', 'maturity_on'], ['gap', 'contract_id'], ['gap', 'schedule']]);
  assert.match(cells(result, 'c').balance.text, /Nenhum foi escolhido/);
  assert.equal(cells(result, 'c').rate.field, 'spread_pct_year');
  assert.equal(cells(result, 'c').contract.action, 'terms');
  assert.equal(result.operations[0].facility_id, 'b', 'quem tem mais lacunas vem primeiro');
});

test('a mesma dívida registrada duas vezes: só a mais recente pergunta, vem primeiro e diz o que ela dobra', () => {
  const twin = (id, created_at, more = {}) => facility(id, { name: 'Giro', status: 'active', provider_id: 'p', kind: 'term_loan', currency: 'BRL', principal_amount: '1000.00', maturity_on: '2028-01-01', created_at, ...more });
  const run = (more) => build([op('a'), op('b'), op('c', { maturity_on: null })], { facilities: [twin('a', '2026-12-01T10:00:00Z'), twin('b', '2026-12-02T10:00:00Z', more), facility('c')] });
  const result = run({});
  assert.deepEqual(result.operations.map((row) => [row.facility_id, row.repeated]), [['b', true], ['c', false], ['a', false]], 'a repetida vem antes de quem tem lacuna');
  assert.deepEqual([cells(result, 'b').review.state, cells(result, 'b').review.action, cells(result, 'b').review.first], ['check', 'repeated', 'a']);
  assert.match(cells(result, 'b').review.effect, /em dobro/);
  assert.equal(cells(result).review.state, 'ok');
  // Referências diferentes, ou a outra já encerrada: nada a perguntar.
  assert.equal(run({ status: 'cancelled' }).operations.some((row) => row.repeated), false);
  assert.equal(build([op('a'), op('b')], { facilities: [twin('a', '1', { source_reference: 'CCB 1' }), twin('b', '2', { source_reference: 'CCB 2' })] }).operations.some((row) => row.repeated), false);
  // Garantia repetida aparece no grupo de garantias, uma vez.
  const pledge = (id, created_at) => ({ id, description: 'Recebíveis', kind: 'receivables', currency: 'BRL', committed_amount: '100.00', facility_id: 'a', ends_on: '2028-01-01', created_at });
  const items = build([op('a')], { guarantees: [pledge('g1', '2026-12-01'), pledge('g2', '2026-12-02')] }).outside.find((group) => group.key === 'guarantees').items.filter((item) => /em dobro/.test(item.text));
  assert.deepEqual(items.map((item) => [item.id, item.action]), [['g2', 'Conferir garantia']]);
});

test('CDI: a taxa declarada no contrato conta, mesmo sem spread no cadastro da operação', () => {
  const run = (more) => cells(build([op('a', more)], { facilities: [facility('a', { spread_pct_year: null })] })).rate;
  assert.deepEqual([run({ rate_in_contract: true }).state, run({ rate_in_contract: false }).state, run({}).state], ['ok', 'gap', 'gap']);
  // Prefixada continua pedindo a taxa: os termos do CDI não respondem por ela.
  assert.equal(run({ rate_in_contract: true, indexer: 'pre' }).state, 'gap');
});

test('registro em conjunto: só para cronograma inexistente e para contrato de operação em CDI ou IPCA', () => {
  const batch = (more, key) => cells(build([op('a', more)]))[key].batch;
  assert.deepEqual([batch({ schedule_state: 'missing' }, 'schedule'), batch({ schedule_state: 'inconsistent' }, 'schedule'), batch({ contract_id: null, contract_version: null }, 'contract'), batch({ contract_id: null, contract_version: null, indexer: 'ipca' }, 'contract'), batch({ contract_id: null, contract_version: null, indexer: 'pre' }, 'contract'), batch({ contract_version: null }, 'contract')],
    ['registrar-cronogramas', undefined, 'registrar-contratos', 'registrar-contratos', undefined, undefined]);
  // Saldo que falta, que envelheceu ou que trava o cronograma se resolve nos extratos do mês; o em dia não pede nada.
  assert.deepEqual([batch({ outstanding: null, balance_state: 'missing', schedule_state: 'no_balance' }, 'balance'), batch({ balance_as_of: '2025-01-01T10:00:00Z' }, 'balance'), batch({ schedule_state: 'inconsistent', schedule_reasons: ['payments_since_balance_unknown'] }, 'schedule'), batch({}, 'balance')],
    ['atualizar-saldos', 'atualizar-saldos', 'atualizar-saldos', undefined]);
});

test('parcela sem nenhum lançamento entra no registro em conjunto; pagamento sem o principal se completa na operação', () => {
  const cell = (payments) => cells(build([op('a')], { payments, repayments: [due('a', '2026-11')] })).payments;
  assert.deepEqual([cell([]).text, cell([]).batch], ['1 parcela vencida sem pagamento lançado.', 'registrar-pagamentos']);
  const partial = cell([payment('p', 'a', '2026-11', { principal_amount: null })]);
  assert.deepEqual([partial.state, partial.batch], ['gap', undefined]);
});

test('cronograma que existe e não confere: diz o motivo e abre o registro que resolve', () => {
  const run = (schedule_reasons, schedule_state = 'inconsistent') => { const [o] = build([op('a', { schedule_state, schedule_reasons })], { facilities: [facility('a')] }).operations; return [o.cells.schedule.text, o.cells.schedule.action, o.mismatches, o.gaps]; };
  assert.deepEqual(run(['principal_exceeds_balance']), ['O cronograma registrado não confere: as parcelas declaradas somam mais que o saldo.', 'schedule', 1, 1]);
  // Parcela venceu depois do último saldo: quem está velho é o saldo, não o cronograma.
  assert.deepEqual(run(['payments_since_balance_unknown']), ['O cronograma registrado não confere: há parcelas vencidas depois do último saldo: atualize o saldo.', 'balance', 1, 1]);
  assert.deepEqual(run([]), ['O cronograma registrado não confere: saldo e cronograma não conferem.', 'schedule', 1, 1]);
  assert.deepEqual(run([], 'missing'), ['Nenhum cronograma de principal registrado.', 'schedule', 0, 1]);
});

test('prazo de revisão é o declarado na operação, para o saldo e para o cadastro', () => {
  const old = { balance_as_of: '2026-10-01T10:00:00Z' };
  const run = (days) => cells(build([op('a', old)], { facilities: [facility('a', { review_after_days: days, verified_at: '2026-10-01T10:00:00Z' })] }));
  assert.deepEqual([run(90).balance.state, run(90).review.state], ['ok', 'ok']);
  assert.deepEqual([run(60).balance.state, run(60).review.state, run(60).balance.on], ['check', 'check', '2026-10-01']);
  assert.equal(cells(build([op('a')], { facilities: [facility('a', { verified_at: null })] })).review.action, 'confirm');
});

test('valores da mesma operação que não cabem juntos pedem conferência, com os dois valores e sem escolher um', () => {
  const run = (o, f) => { const c = cells(build([op('a', o)], { facilities: [facility('a', f)] })); return { balance: c.balance, review: c.review }; };
  // "400.000" gravado como 400: a dívida já amortizada para 350 mil continua muito acima do principal.
  const principal = run({ outstanding: '350000.00' }, { principal_amount: '400.00', approved_limit: null });
  assert.deepEqual([principal.review.state, principal.review.action, principal.review.field, principal.balance.state], ['check', 'correct', 'principal_amount', 'ok']);
  assert.equal(principal.review.text, 'O principal contratado, R$ 400,00, é muito menor que o saldo, R$ 350.000,00. Confira no documento se algum foi gravado sem os milhares.');
  assert.equal(run({ outstanding: '1.50' }, { principal_amount: '1.50', approved_limit: '1500000.00' }).review.field, 'principal_amount');
  assert.equal(run({ outstanding: '350000.00' }, { principal_amount: null, approved_limit: '500.00' }).review.field, 'approved_limit');
  assert.equal(run({ outstanding: '1000.00' }, { principal_amount: '400000.00', approved_limit: '400.00' }).review.field, 'approved_limit');
  // Saldo muito baixo pode ser fim de contrato: o cronograma que confere com ele encerra a dúvida; sem cronograma, alguém confere.
  const low = { outstanding: '350.00' }, contracted = { principal_amount: '400000.00', approved_limit: '400000.00' };
  assert.equal(run(low, contracted).balance.state, 'ok');
  const alone = run({ ...low, schedule_state: 'missing' }, contracted).balance;
  assert.deepEqual([alone.state, alone.action, alone.on], ['check', 'balance', '2026-12-01']);
  assert.match(alone.effect, /como está/);
});

test('diferença comum entre principal, limite e saldo não vira pendência', () => {
  const run = (o, f) => { const c = cells(build([op('a', { schedule_state: 'missing', ...o })], { facilities: [facility('a', f)] })); return [c.balance.state, c.review.state]; };
  for (const [outstanding, principal_amount, approved_limit] of [['4600000.00', '4200000.00', null], ['12000.00', '400000.00', '400000.00'], ['0.00', '400000.00', null], ['5000.00', null, '10000000.00'], [null, null, null]]) {
    const o = outstanding === null ? { outstanding, balance_state: 'missing', schedule_state: 'no_balance' } : { outstanding };
    assert.deepEqual(run(o, { principal_amount, approved_limit }), [outstanding === null ? 'gap' : 'ok', 'ok'], `${outstanding} ${principal_amount} ${approved_limit}`);
  }
});

test('pagamentos: parcela sem lançamento, sem conferência, sem juros e nada a registrar são situações diferentes', () => {
  const months = ['2026-10', '2026-11'];
  const run = (payments, repayments = months.map((month) => due('a', month))) => cells(build([op('a')], { payments, repayments })).payments;
  assert.deepEqual([run([payment('1', 'a', '2026-10')]).text, run([payment('1', 'a', '2026-10')]).months], ['1 parcela vencida sem pagamento lançado.', [{ month: '2026-11', principal: '100.00' }]]);
  const both = months.map((month, i) => payment(String(i), 'a', month));
  assert.equal(run(both).state, 'ok');
  const waiting = run([both[0], { ...both[1], verification_status: 'unverified' }]);
  assert.deepEqual([waiting.action, waiting.batch], ['verify', 'conferir-pagamentos']);
  assert.match(run(both.map((row) => ({ ...row, interest_amount: null }))).text, /sem os juros informados/);
  assert.equal(run([], []).state, 'none');
  // Lançamento estornado não fica à espera de conferência.
  const wrong = payment('9', 'a', '2026-11', { verification_status: 'unverified' });
  assert.equal(run([...both, wrong, { ...wrong, id: '10', entry_kind: 'reversal', reverses_payment_id: '9' }]).state, 'ok');
});

test('operação sem falta conhecida e com dado não lido não é completa nem incompleta; a que tem falta segue contada', () => {
  // Pagamentos não lidos: "a" não tem falta no que foi lido; "b" tem, e a leitura que falhou não a esconde.
  const result = build([op('a'), op('b', { maturity_on: null })], { history: null });
  assert.deepEqual([result.operations_ready, result.operations_unsure, result.operations_total], [0, 1, 2]);
  assert.deepEqual([result.by_currency[0].unsure, result.by_currency[0].outstanding, result.by_currency[0].outstanding_ready], [1, '2000.20', null]);
  assert.equal(readyText(result), 'Não conferido');
  assert.equal(unsureText(result.operations_unsure), '1 operação não pôde ser conferida por inteiro agora');
  // Com tudo lido e nada completo, zero é um fato.
  const read = build([op('b', { maturity_on: null })]);
  assert.deepEqual([readyText(read), unsureText(read.operations_unsure), read.by_currency[0].outstanding_ready], ['0 de 1', null, '0.00']);
});

test('fonte não lida nunca conta como em dia', () => {
  const result = buildDataQuality({ today, structure: structure([op('a', { schedule_state: 'not_verified' })], { ladder_status: 'source_unavailable' }), facts: null });
  assert.deepEqual(Object.entries(cells(result)).filter(([, cell]) => cell.state === 'unread').map(([key]) => key), ['rate', 'schedule', 'payments', 'review']);
  assert.equal(result.operations_ready, 0);
  assert.ok(result.outside.every((group) => group.read === false && group.total === null));
  assert.equal(result.sources, null);
});

test('garantia vencida e ainda ativa pede renovação ou baixa, e diz junto o que mais falta', () => {
  const row = (id, more) => ({ id, description: id, committed_amount: '10.00', facility_id: 'a', ends_on: '2030-01-01', ...more });
  const { outside } = build([op('a')], { guarantees: [row('em dia', {}), row('vencida', { ends_on: '2020-01-31' }), row('vencida sem valor', { ends_on: '2020-01-31', committed_amount: null })] });
  const items = outside.find((group) => group.key === 'guarantees').items;
  assert.deepEqual(items.map((item) => [item.id, item.action, item.late, item.on]), [['vencida', 'Atualizar garantia', true, '2020-01-31'], ['vencida sem valor', 'Atualizar garantia', true, '2020-01-31']]);
  assert.match(items[0].text, /^A data de término já passou e ela continua ativa\. Informe a renovação/);
  assert.match(items[1].text, /Falta informar: valor\./);
});

test('fora das operações: covenant por fazer, contrato sem término, garantia incompleta e documento por conferir', () => {
  const period = (id, obligation_id, facts) => ({ id, obligation_id, title: obligation_id, due_on: '2026-12-03', period_start: '2026-09-01', period_end: '2026-11-30', facts });
  const result = build([op('a')], {
    covenants: [period('p1', 'Alavancagem', { status: 'awaiting_data', metric: 'x', has_data: false }), period('p2', 'Cobertura', { status: 'compliant', metric: 'x', has_data: true, review_id: 'r' })],
    contracts: [{ id: 'k1', title: null, ends_on: null }, { id: 'k2', title: 'Mútuo', ends_on: '2028-01-01' }],
    guarantees: [{ id: 'g', description: 'Aval', committed_amount: null, facility_id: null, ends_on: '2027-01-01' }],
    facts: [{ extraction_id: 'x', title: 'Cédula', status: 'needs_review' }, { extraction_id: 'x', title: 'Cédula', status: 'extracted' }, { extraction_id: 'y', title: 'Aditivo', status: 'confirmed' }] });
  assert.deepEqual(result.outside.map((group) => [group.key, group.items.length, group.total]), [['covenants', 1, 2], ['contracts', 1, 2], ['guarantees', 1, 1], ['documents', 1, 2]]);
  assert.deepEqual([result.outside[0].items[0].action, result.outside[0].items[0].late], ['Registrar medição', true]);
  assert.equal(result.outside[2].items[0].text, 'Falta informar: valor, operação.');
  assert.equal(result.outside[3].items[0].text, '2 dados esperam confirmação.');
  // No recorte de uma entidade, documento não entra: ele não tem entidade.
  assert.equal(build([op('a')], { facts: undefined }).outside.some((group) => group.key === 'documents'), false);
});

test('contrato de crédito vigente sem operação ativa é dito, com o caminho de registrar; carteira não lida não vira pendência', () => {
  const contracts = [{ id: 'k1', title: null, provider_name: 'Banco Novo', product: 'credit', ends_on: '2028-01-01' }, { id: 'k2', title: 'Giro', product: 'credit', ends_on: '2028-01-01' }, { id: 'k3', title: 'Maquininhas', product: 'acquiring', ends_on: '2028-01-01' }];
  const group = (input) => build([op('a')], { contracts, ...input }).outside.find((row) => row.key === 'contracts');
  const items = group({ facilities: [{ id: 'a', contract_id: 'k2' }] }).items;
  assert.deepEqual(items.map((row) => [row.id, row.title, row.register]), [['k1', 'Contrato com Banco Novo', true]]);
  assert.match(items[0].text, /sem operação ativa na carteira.*encerre o contrato/);
  assert.deepEqual(group({ facilities: null }).items, []);
});
