import test from 'node:test';
import assert from 'node:assert/strict';
import { ECONOMIC_QUESTIONS, economicAnswer } from '../../../lib/finance/economic-questions.mjs';

// Perguntas sobre a dívida respondidas sem modelo (ARA-31). Dados sintéticos, no formato de economic-twin/structure.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const GIRO = id(1), DOLAR = id(2), NOVA = id(3), ATLAS = id(20), CONTRATO = id(30), EMPRESA = id(40);
const bucket = (key, label, entries = []) => ({ key, label, amount: entries.reduce((t, e) => t + Number(e.amount), 0).toFixed(2), entries, entries_total: entries.length });
const due = (facility_id, operation, due_on, amount, basis = 'schedule') => ({ facility_id, operation, entity: 'Empresa A', due_on, amount, basis });
const share = (key, label, outstanding, share_bps, operations = 1) => ({ key, label, outstanding, share_bps, operations });
const base = () => ({
  structure: {
    status: 'available', scope: 'group', operations_total: 4, ladder_status: 'available', group_level: null, unit_level: null,
    by_currency: [
      { currency: 'BRL', operations: 3, operations_without_balance: 2, operations_not_started: 1, outstanding: '1000000.00',
        dimensions: { indexer: [share('cdi', 'CDI', '1000000.00', 10000)], institution: [share(ATLAS, 'Atlas Bank', '1000000.00', 10000)] },
        ladder: { buckets: [bucket('d30', 'Até 30 dias', [due(GIRO, 'Giro', '2027-01-20', '100000.00')]), bucket('d90', '31 a 90 dias', [due(GIRO, 'Giro', '2027-02-20', '900000.00', 'final_maturity')]), bucket('d180', '91 a 180 dias', [due(GIRO, 'Longe', '2027-05-20', '1.00')])], unallocated: [], unallocated_total: '0.00' } },
      { currency: 'USD', operations: 1, operations_without_balance: 0, operations_not_started: 0, outstanding: '500000.00',
        dimensions: { indexer: [share('sofr', 'SOFR', '500000.00', 10000)], institution: [share('unknown', 'Instituição não informada', '500000.00', 10000)] },
        ladder: { buckets: [bucket('d30', 'Até 30 dias'), bucket('d90', '31 a 90 dias')], unallocated: [{ facility_id: DOLAR, operation: 'Dólar', entity: 'Empresa A', amount: '500000.00', reason: 'x' }], unallocated_total: '500000.00' } }
    ],
    operations: [{ facility_id: GIRO, contract_id: CONTRATO }, { facility_id: DOLAR, contract_id: null }, { facility_id: NOVA, contract_id: null }],
    coverage: [
      { id: 'balance', label: 'Saldo conhecido', missing_total: 1, missing: [{ facility_id: NOVA, operation: 'Nova', entity: 'Empresa A', reason: 'nenhum saldo registrado' }] },
      { id: 'terms', label: 'Termos', missing_total: 2, missing: [{ facility_id: DOLAR, operation: 'Dólar', entity: 'Empresa A', reason: 'operação sem contrato vinculado' }] },
      { id: 'contract', label: 'Contrato', missing_total: 1, missing: [{ facility_id: DOLAR, operation: 'Dólar', entity: 'Empresa A', reason: 'operação sem contrato vinculado' }] },
      { id: 'schedule', label: 'Cronograma', missing_total: 1, missing: [{ facility_id: NOVA, operation: 'Nova', entity: 'Empresa A', reason: 'sem cronograma', fix: 'schedule_missing' }] }
    ]
  },
  covenants: { status: 'available', items: [
    { obligation_id: id(50), title: 'Dívida líquida / EBITDA', entity: 'Empresa A', operator: '≤', threshold: '2.5', unit: 'ratio', currency: null, attention: 'outside_limit', next: null, last_measurement: { period_end: '2026-09-30', value: '2.8', waived_until: '2027-01-19' } },
    { obligation_id: id(51), title: 'Caixa mínimo', entity: 'Empresa A', operator: '≥', threshold: '1000000', unit: 'currency', currency: 'BRL', attention: 'not_measured', next: { due_on: '2027-02-15' }, last_measurement: null },
    { obligation_id: id(52), title: 'Cobertura', entity: 'Empresa A', operator: '≥', threshold: '2', unit: 'ratio', currency: null, attention: 'ok', next: null, last_measurement: { period_end: '2026-09-30', value: '3', waived_until: null } }
  ] },
  endings: { status: 'available', items: [{ facility_id: GIRO, operation: 'Giro', contract_id: CONTRATO, currency: 'BRL', maturity_on: '2027-02-20', outstanding: '1000000.00', balance_state: 'known', last_principal: null, used: null, limit: null, state: 'none', request: null }] }
});
const flat = (a) => [...a.lead, ...a.rows.flatMap((r) => [r.title, r.detail]), ...a.notes, a.empty ?? '', a.unread ?? ''].join('\n').replace(/\u00a0/g, ' ');

test('saldo por índice e por instituição: moedas separadas, e o que ficou fora da conta é dito', () => {
  const debt = economicAnswer('debt', base());
  assert.deepEqual(debt.rows.map((r) => r.title.replace(/\u00a0/g, ' ')), ['CDI: R$ 1.000.000,00', 'SOFR: US$ 500.000,00']);
  assert.match(flat(debt), /R\$ 1\.000\.000,00 em 1 operação\./);
  assert.match(flat(debt), /BRL: 1 operação sem saldo utilizável não entra na conta/);
  assert.match(flat(debt), /BRL: 1 operação contratada ainda não começou/);
  assert.doesNotMatch(flat(debt), /1\.500\.000/);
  const lenders = economicAnswer('lenders', base(), { entity: EMPRESA });
  assert.equal(lenders.rows[0].href, `/finance/providers.html?provider_id=${ATLAS}`);
  assert.equal(lenders.rows[1].href, `/finance/twin.html?entidade=${EMPRESA}#estrutura`, 'instituição desconhecida não vira link quebrado');
});

test('moeda sem nenhum saldo conhecido não vira zero', () => {
  const data = base();
  Object.assign(data.structure.by_currency[1], { outstanding: null, operations_without_balance: 1, dimensions: { indexer: [], institution: [] }, ladder: null });
  const debt = flat(economicAnswer('debt', data));
  assert.match(debt, /USD: nenhuma operação com saldo conhecido/);
  assert.doesNotMatch(debt, /US\$ 0,00/);
});

test('vencimentos em 90 dias: só as duas primeiras faixas, em ordem, e o valor sem data é avisado', () => {
  const out = economicAnswer('due', base());
  assert.deepEqual(out.rows.map((r) => r.title), ['20/01/2027: Giro', '20/02/2027: Giro']);
  assert.match(out.rows[1].detail, /saldo inteiro no vencimento final, sem cronograma registrado/);
  assert.match(flat(out), /US\$ 500\.000,00 em 1 operação sem data que se possa usar/);
  const cut = base(); cut.structure.by_currency[0].ladder.buckets[0].entries_total = 40;
  assert.match(flat(economicAnswer('due', cut)), /a lista mostra 1 de 40; o total inclui todos/);
  const none = base(); for (const c of none.structure.by_currency) for (const b of c.ladder.buckets) { b.entries = []; b.entries_total = 0; }
  const empty = economicAnswer('due', none);
  assert.equal(empty.rows.length, 0);
  assert.match(flat(empty), /Nenhum principal com data conhecida/);
  assert.match(flat(empty), /US\$ 500\.000,00 em 1 operação sem data/, 'lista vazia ainda diz o que não tem data');
});

test('operação que termina leva à solicitação quando ela existe, senão ao contrato', () => {
  const data = base();
  assert.equal(economicAnswer('ending', data).rows[0].href, `/finance/contracts.html?abrir=contrato#contract-${CONTRATO}`);
  Object.assign(data.endings.items[0], { state: 'request', request: { id: id(60), title: 'Refinanciar', status: 'comparing' } });
  const [row] = economicAnswer('ending', data).rows;
  assert.equal(row.href, `/finance/rfq.html?id=${id(60)}`);
  assert.match(row.detail, /está em avaliação/);
});

test('covenants: o que está fora ou sem medição aparece, sem concluir conformidade', () => {
  const out = economicAnswer('covenants', base());
  assert.deepEqual(out.rows.map((r) => r.title), ['Dívida líquida / EBITDA', 'Caixa mínimo']);
  assert.match(out.rows[0].detail, /Medição fora do limite, com exceção vigente · Empresa A · limite ≤ 2,5x · última medição 2,8x em 30\/09\/2026 · exceção até 19\/01\/2027/);
  assert.match(out.rows[1].detail.replace(/\u00a0/g, ' '), /limite ≥ R\$ 1\.000\.000,00 · próximo prazo 15\/02\/2027/);
  assert.match(flat(out), /1 outro covenant tem a última medição dentro do limite/);
  assert.doesNotMatch(flat(out), /\bconforme\b|cumprid/i);
  // Vencido sem medição diz desde quando; o próximo prazo é de outro período e só aparece quando é outro.
  const late = base(); Object.assign(late.covenants.items[1], { attention: 'awaiting_data', overdue_periods: 1, overdue_since: '2026-12-03', next: { due_on: '2027-03-03' } });
  assert.match(economicAnswer('covenants', late).rows[1].detail, /1 período vencido sem medição registrada, desde 03\/12\/2026 · próximo prazo 03\/03\/2027$/);
  late.covenants.items[1].next = { due_on: '2026-12-03' };
  assert.doesNotMatch(economicAnswer('covenants', late).rows[1].detail, /próximo prazo/);
  const noDebt = base(); noDebt.structure = { status: 'available', operations_total: 0 };
  assert.equal(economicAnswer('covenants', noDebt).rows.length, 2, 'cláusula existe mesmo sem operação');
});

test('lacunas: uma linha por operação, só o que é causa, com o passo que a pessoa pode dar', () => {
  const rows = economicAnswer('gaps', base(), { edits: true }).rows;
  assert.deepEqual(rows.map((r) => [r.title, r.detail, r.step.label]), [
    ['Nova', 'Empresa A · Nenhum saldo registrado.', 'Registrar saldo'], ['Dólar', 'Empresa A · Operação sem contrato vinculado.', 'Vincular contrato']]);
  assert.match(flat(economicAnswer('gaps', base())), /Termos: falta em 2; a lista mostra 1/);
  assert.deepEqual(economicAnswer('gaps', base()).rows.map((r) => r.step.label), ['Ver operação', 'Ver operação'], 'quem só consulta não recebe passo que não pode dar');
});

test('leitura que falhou nunca vira "não há", e carteira vazia não é dívida zero', () => {
  for (const { key } of ECONOMIC_QUESTIONS) {
    const out = economicAnswer(key, { structure: { status: 'unavailable', reason: 'source_unavailable' }, covenants: { status: 'unavailable', reason: 'source_unavailable' }, endings: null });
    assert.ok(out.unread, key); assert.equal(out.rows.length, 0); assert.equal(out.empty, null, key);
  }
  const partial = base(); partial.endings = { status: 'unavailable' }; partial.structure.ladder_status = 'source_unavailable';
  assert.match(economicAnswer('ending', partial).unread, /não indica que nenhuma termine/);
  assert.match(economicAnswer('due', partial).unread, /não puderam ser lidos/);
  assert.match(economicAnswer('debt', { structure: { status: 'available', operations_total: 0 } }).empty, /não é dívida zero/);
});

test('empresa em foco diz a dívida que está fora da leitura', () => {
  const data = base();
  data.structure.group_level = { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '6000000.00' }] };
  assert.match(flat(economicAnswer('debt', data, { entity: EMPRESA })), /no nível do grupo/);
  assert.match(flat(economicAnswer('gaps', data, { entity: EMPRESA })), /no nível do grupo/);
});
