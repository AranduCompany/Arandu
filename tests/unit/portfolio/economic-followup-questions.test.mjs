import test from 'node:test';
import assert from 'node:assert/strict';
import { ECONOMIC_QUESTIONS, economicAnswer } from '../../../lib/finance/economic-questions.mjs';
import { buildOperationsQueue } from '../../../lib/finance/economic-operations-queue.mjs';
import { buildPaymentHistory } from '../../../lib/finance/payment-history.mjs';
import { twinChanges } from '../../../lib/finance/twin-changes.mjs';
import { lastMonthEnd } from '../../../lib/finance/twin-changes-copy.mjs';

// Perguntas sobre mudanças, pagamentos e missões (ARA-31). A entrada é a saída dos motores reais: se o contrato deles mudar, falha aqui.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ENT = id(1), GIRO = id(11), PONTE = id(12), DOLAR = id(13), ORDEM = id(14);
const flat = (a) => [...a.lead, ...a.rows.flatMap((r) => [r.title, r.detail]), ...a.notes, a.empty ?? '', a.unread ?? ''].join('\n').replace(/\u00a0/g, ' ');

// ── Quais operações explicam cada índice ──
const op = (facility_id, operation, currency, indexer, indexer_label, outstanding) => ({ facility_id, operation, currency, indexer, indexer_label, outstanding, institution: 'Atlas', entity: 'Empresa A' });
const structure = (operations, currencies) => ({ structure: { status: 'available', operations_total: operations.length, group_level: null, unit_level: null, operations,
  by_currency: currencies.map((currency) => ({ currency, operations_without_balance: operations.filter((o) => o.currency === currency && o.outstanding === null).length, operations_not_started: 0 })) } });

test('índices: a parte de cada operação é do saldo do próprio índice, em centavos exatos e sem juntar moedas', () => {
  const out = economicAnswer('drivers', structure([op(GIRO, 'Giro', 'BRL', 'cdi', 'CDI', '100.01'), op(PONTE, 'Ponte', 'BRL', 'cdi', 'CDI', '300.02'), op(ORDEM, 'Sem índice', 'BRL', null, 'Não informado', '50.00'), op(DOLAR, 'Dólar', 'USD', 'sofr', 'SOFR', '900.00'), op(id(15), 'Nova', 'BRL', 'cdi', 'CDI', null)], ['BRL', 'USD']));
  assert.deepEqual(out.lead.map((t) => t.replace(/\u00a0/g, ' ')), ['CDI: R$ 400,03 em 2 operações. Uma delas concentra 75,0%.', 'Índice não informado: R$ 50,00 em 1 operação.', 'SOFR: US$ 900,00 em 1 operação.']);
  assert.deepEqual(out.rows.map((r) => r.title), ['CDI: Ponte', 'CDI: Giro', 'Índice não informado: Sem índice', 'SOFR: Dólar']);
  assert.match(out.rows[0].detail.replace(/\u00a0/g, ' '), /^R\$ 300,02 · 75,0% do saldo em CDI \(BRL\) · Atlas · Empresa A$/);
  assert.match(flat(out), /BRL: 1 operação sem saldo utilizável não entra na conta/);
  assert.doesNotMatch(flat(out), /1\.350/);
  assert.match(out.source, /não o efeito de uma variação/);
});

test('com uma empresa só, ou uma escolhida, o nome dela não se repete em cada linha', () => {
  const data = structure([op(GIRO, 'Giro', 'BRL', 'cdi', 'CDI', '100.00')], ['BRL']);
  assert.match(economicAnswer('drivers', data).rows[0].detail, /Empresa A$/);
  for (const options of [{ entity: ENT }, { single: true }]) assert.doesNotMatch(economicAnswer('drivers', data, options).rows[0].detail, /Empresa A/);
});

test('índices: lista longa diz quantas ficaram de fora, e saldo igual entre todas não aponta uma maior', () => {
  const many = Array.from({ length: 9 }, (_, i) => op(id(20 + i), `Op ${i}`, 'BRL', 'cdi', 'CDI', '10.00'));
  const out = economicAnswer('drivers', structure(many, ['BRL']));
  assert.equal(out.rows.length, 6);
  assert.match(flat(out), /As 5 maiores concentram 55,6%/);
  assert.match(flat(out), /a lista mostra as 6 maiores de 9; o total inclui todas/);
  assert.match(flat(economicAnswer('drivers', structure(many.slice(0, 2), ['BRL']))), /O saldo se divide entre todas/);
  const blind = economicAnswer('drivers', structure([op(GIRO, 'Giro', 'BRL', 'cdi', 'CDI', null)], ['BRL']));
  assert.match(blind.empty, /Sem saldo não dá para dizer/);
});

// ── O que mudou ──
const side = (facility_id, name, over = {}) => ({ facility_id, name, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', balance: { as_of: '2026-11-28', outstanding: '100.00', conflict: false }, ...over });
const changes = (over) => ({ reference: { kind: 'day', day: '2026-11-30' }, comparison: twinChanges({ since: '2026-11-30T23:59:59.999Z', until: '2026-12-24T12:00:00.000Z', payments: [], periods: [], measurements: [], reviews: [], ...over }) });

test('mudanças: diz de quando a quando, por moeda, com o que entrou e o que variou, sem explicar a causa', () => {
  const out = economicAnswer('changes', changes({ before: [side(GIRO, 'Giro'), side(DOLAR, 'Dólar', { currency: 'USD' })],
    after: [side(GIRO, 'Giro', { balance: { as_of: '2026-12-10', outstanding: '80.25', conflict: false } }), side(DOLAR, 'Dólar', { currency: 'USD' }), side(PONTE, 'Ponte', { balance: { as_of: '2026-12-10', outstanding: '500.00', conflict: false } })],
    created: new Map([[PONTE, '2026-12-10T10:00:00Z']]) }), { entity: ENT });
  const text = flat(out);
  assert.match(text, /^Desde o fim de 30\/11\/2026: 2 operações mudaram/);
  assert.match(text, /BRL: antes, R\$ 100,00; agora, R\$ 580,25 \(\+R\$ 480,25\)\./);
  assert.match(text, /USD: US\$ 100,00, igual nos dois momentos\./);
  assert.deepEqual(out.rows.map((r) => r.title), ['Ponte', 'Giro']);
  assert.match(out.rows[0].detail, /^Entrou no cadastro/);
  assert.match(text, /1 operação ativa continua sem mudança/);
  assert.match(text, /não explica a causa/);
  assert.equal(out.more.href, `/finance/twin.html?entidade=${ENT}&desde=2026-11-30#mudancas`);
});

test('mudanças: passado vazio, nada mudado e comparação que não veio são respostas diferentes', () => {
  const first = flat(economicAnswer('changes', changes({ before: [], after: [side(GIRO, 'Giro')], created: new Map([[GIRO, '2026-12-10T10:00:00Z']]) })));
  assert.match(first, /a operação foi registrada depois da data escolhida/);
  assert.match(first, /BRL: R\$ 100,00 agora\./);
  assert.doesNotMatch(first, /antes, /);
  const same = economicAnswer('changes', changes({ before: [side(GIRO, 'Giro')], after: [side(GIRO, 'Giro')] }));
  assert.deepEqual([same.rows.length, same.empty], [0, null], 'a primeira frase já diz, sem repetir');
  assert.match(flat(same), /nada mudou nas operações nem nos covenants/);
  const none = economicAnswer('changes', { reference: { kind: 'day', day: '2026-11-30' }, comparison: null });
  assert.match(none.unread, /não indica que nada tenha mudado/);
  assert.equal(none.empty, null);
});

test('mudanças de uma empresa dizem a dívida do grupo que fica fora, ou que isso não pôde ser verificado', () => {
  const data = changes({ before: [side(GIRO, 'Giro')], after: [side(GIRO, 'Giro')] });
  const around = { group_level: { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '6000000.00' }] }, unit_level: null };
  assert.match(flat(economicAnswer('changes', data, { entity: ENT, structure: around })), /1 operação no nível do grupo/);
  assert.match(flat(economicAnswer('changes', data, { entity: ENT, structure: null })), /Não foi possível verificar se há dívida no nível do grupo/);
  assert.doesNotMatch(flat(economicAnswer('changes', data)), /nível do grupo/);
});

test('fim do mês passado atravessa o ano e não depende do tamanho do mês', () => {
  assert.deepEqual(['2026-12-30', '2027-01-01', '2028-03-31'].map(lastMonthEnd), ['2026-11-30', '2026-12-31', '2028-02-29']);
});

// ── Pagamentos contra o cronograma ──
const facilities = [{ id: GIRO, name: 'Giro', provider_id: 'p1', currency: 'BRL', indexer: 'cdi', status: 'active' }];
let n = 0;
const pay = (month, principal_amount, more = {}) => ({ id: `pay-${n += 1}`, facility_id: GIRO, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'verified', principal_amount, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...more });
const due = (month, principal_amount) => ({ facility_id: GIRO, schedule_version: 1, due_on: `${month}-15`, principal_amount });
const history = (more) => buildPaymentHistory({ asOf: '2026-12-23', months: 6, facilities, providerNames: new Map([['p1', 'Atlas']]), ...more });

test('pagamentos: diferença confirmada vem com os dois valores, e parcela sem lançamento não vira inadimplência', () => {
  const data = history({ payments: [pay('2026-10', '800.00'), pay('2026-11', '700.00')], repayments: [due('2026-10', '800.00'), due('2026-11', '800.00'), due('2026-12', '800.00')] });
  const out = economicAnswer('payments', data, { edits: true }), text = flat(out);
  assert.match(text, /^De julho a dezembro de 2026: 1 diferença confirmada, 1 parcela sem dado para comparar e 1 parcela igual ao cronograma\./);
  assert.deepEqual(out.rows.map((r) => r.title), ['Giro, novembro de 2026', 'Giro, dezembro de 2026']);
  assert.match(out.rows[0].detail.replace(/\u00a0/g, ' '), /parcela de R\$ 800,00 · pago R\$ 700,00 · diferença de −R\$ 100,00/);
  assert.match(text, /não é, por si, cobrança indevida/);
  assert.match(out.rows[1].detail, /venceu e não tem pagamento lançado$/);
  assert.equal(text.match(/não prova inadimplência/g).length, 1, 'o motivo repetido é dito uma vez');
  assert.deepEqual(out.rows.map((r) => r.step?.label ?? null), [null, 'Registrar pagamento']);
  assert.equal(economicAnswer('payments', data).rows[1].step, undefined, 'quem só consulta não recebe o registro');
});

test('pagamentos: cronograma não lido, nada no período e tudo igual não se confundem', () => {
  assert.match(economicAnswer('payments', history({ repayments: null })).unread, /não indica que não exista diferença/);
  assert.match(economicAnswer('payments', history({})).empty, /não há o que comparar/);
  const equal = economicAnswer('payments', history({ payments: [pay('2026-10', '800.00')], repayments: [due('2026-10', '800.00')] }));
  assert.equal(equal.rows.length, 0);
  assert.match(equal.empty, /^Nenhuma diferença entre o principal pago e a parcela declarada/);
  assert.match(equal.lead[0], /1 parcela igual ao cronograma/);
  const outside = { ...history({}), group_level: { status: 'unavailable' }, unit_level: null };
  assert.match(flat(economicAnswer('payments', outside, { entity: ENT })), /Não foi possível verificar agora se há pagamentos/);
});

// ── Missões ──
const NOW = '2026-12-23T12:00:00.000Z';
const mission = (k, fields) => ({ id: id(k), legal_entity_id: ENT, kind: 'debt_service_review', objective: `Missão ${k}`, created_at: '2026-12-20T00:00:00Z', ...fields });
const queue = (fields) => buildOperationsQueue({ open: [], completed: [], tasks: new Map(), observations: new Map(), now: NOW, ...fields });

test('missões: quem precisa agir, desde quando e onde abrir, sem mudar decisão', () => {
  const data = queue({ open: [mission(40, { state: 'proposed', proposed_at: '2026-12-21T12:00:00Z' }), mission(41, { state: 'approved', approval_expires_at: '2026-12-23T11:59:00Z' })] });
  const out = economicAnswer('missions', data, { entityName: () => 'Empresa A' }), text = flat(out);
  assert.match(text, /^2 missões: 1 precisa de ação e 1 aguarda decisão\./);
  assert.deepEqual(out.rows.map((r) => r.title), ['Missão 41', 'Missão 40']);
  assert.match(out.rows[1].detail, /^Aguardando decisão · Empresa A · desde 21\/12\/2026 às 09:00 · /);
  assert.equal(out.rows[0].href, `/finance/missions.html?entidade=${ENT}&missao=${id(41)}`);
  assert.match(flat(economicAnswer('missions', queue({ open: [mission(40, { state: 'proposed', proposed_at: NOW })] }))), /^1 missão aguarda decisão\./);
  assert.match(text, /A decisão tomada e a conclusão anterior não mudam/);
});

test('missões: nenhuma, leitura parcial e leitura que falhou', () => {
  assert.match(economicAnswer('missions', queue({})).empty, /Nenhuma missão espera/);
  const partial = economicAnswer('missions', queue({ tasks: null }));
  assert.match(partial.empty, /no que foi possível ler/);
  assert.equal(partial.notes.length, 1);
  assert.match(economicAnswer('missions', {}).unread, /não indica que não existam/);
});

test('nenhuma resposta mostra código, data técnica ou valor vazio', () => {
  const answers = [economicAnswer('changes', changes({ before: [], after: [side(GIRO, 'Giro')] })), economicAnswer('payments', history({ payments: [pay('2026-11', '700.00')], repayments: [due('2026-11', '800.00')] })),
    economicAnswer('missions', queue({ open: [mission(40, { state: 'proposed', proposed_at: NOW })] }))];
  for (const out of answers) assert.doesNotMatch(flat(out), /\d{4}-\d{2}-\d{2}|undefined|null|NaN|[a-z]_[a-z]|[0-9a-f]{8}-[0-9a-f]{4}/);
  assert.deepEqual(ECONOMIC_QUESTIONS.filter((q) => q.read).map((q) => [q.key, q.read]), [['changes', 'changes'], ['payments', 'payments'], ['missions', 'missions']]);
});
