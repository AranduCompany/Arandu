import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { readableText } from '../../../lib/finance/economic-report.mjs';
import { buildExecutiveReport } from '../../../lib/finance/executive-report.mjs';
import { buildPaymentHistory } from '../../../lib/finance/payment-history.mjs';
import { CALENDAR_SOURCES } from '../../../lib/finance/financial-calendar.mjs';
import { applyChoices, choicesFrom, modelOf, orderedSections, REPORT_MODELS, REPORT_SECTIONS, reportCsv, reportMarkdown, reportView } from '../../../lib/finance/executive-report-copy.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Relatório executivo (ARA-31, ARA-51): sem modelo de IA, só leitura, falta escrita em vez de zero. Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call({ group = false, ...params } = {}, method = 'GET') {
  const url = `/api/finance/economic-report?${new URLSearchParams({ organization_id: h.ORG, ...(group ? {} : { legal_entity_id: h.ENT }), ...params })}`;
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(Object.assign(Readable.from([]), { method, url, headers: {} }), res, 'economic-report', h.deps);
  return res.payload;
}
const KEYS = REPORT_SECTIONS.map((row) => row.key);
const section = (report, key) => report.sections.find((row) => row.key === key);
const text = (row) => [row.text, ...(row.list ?? [])].filter(Boolean).join('\n');
const ID = '00000000-0000-4000-8000-0000000000aa';
const money = (value) => new RegExp(value.replace(/[.$+]/g, '\\$&').replace(' ', '\\s'));
const NONE = { decide: [], act_now: [], reevaluate: [] };
const empty = {
  asOf: '2026-05-30', today: '2026-05-30', group: true, structure: { operations: [], by_currency: [] }, calendar: { as_of: '2026-05-30', until: '2027-04-30', months: ['2026-05', '2026-06', '2026-11', '2026-12'], items: [], outside: [], unread: [] },
  guarantees: { status: 'available', items: [], unlinked: 0 }, board: { items: [], outside: 0, late: 0 }, history: { currencies: [], window: { from: '2026-03-01', to: '2026-05-30' }, previous_window: { from: '2025-12-01', to: '2026-02-28' }, plan: null }, events: [], monitorOn: true,
  queue: { groups: NONE, gaps: [] }, approvals: { items: [], above: [] }, requests: { items: [], above: [] }, results: [], saved: [], quality: { dimensions: [], outside: [], operations_total: 0, operations_ready: 0 }
};
const operation = (over) => ({ facility_id: ID, operation: 'Giro Alfa', entity: 'Alfa', institution: 'Banco Um', indexer_label: 'CDI', maturity_on: '2027-10-15', currency: 'BRL', outstanding: '8000000.00', ...over });
const structure = {
  operations: [operation(), operation({ operation: 'Linha Beta', entity: 'Beta', indexer_label: 'IPCA', outstanding: null }), operation({ operation: 'Dólar Gama', currency: 'USD', outstanding: '500000.00' })],
  by_currency: [
    { currency: 'BRL', outstanding: '8000000.00', operations: 2, operations_without_balance: 1, oldest_balance_on: '2026-05-02', dimensions: { institution: [{ label: 'Banco Um S.A.', outstanding: '8000000.00', share_bps: 10000 }], indexer: [{ label: 'CDI', outstanding: '6000000.00', share_bps: 7500 }, { label: 'IPCA', outstanding: '2000000.00', share_bps: 2500 }], entity: [] } },
    { currency: 'USD', outstanding: '500000.00', operations: 1, operations_without_balance: 0, oldest_balance_on: '2026-05-20', dimensions: { institution: [], indexer: [], entity: [] } }
  ]
};
const due = (over) => ({ on: '2026-06-15', group: 'principal', kind: 'installment', title: 'Giro Alfa', entity: 'Alfa', amount: '100000.00', currency: 'BRL', overdue: false, record: { kind: 'operacao', id: ID }, ...over });
const clause = (over) => ({ period_id: ID, title: 'Dívida líquida / EBITDA', metric: 'net_debt_ebitda', operator: 'le', threshold: '2.5', unit: 'ratio', status: 'pending', due_on: '2026-06-10', last: { value: '2.1', within_limit: true, headroom: '0.4', period_end: '2026-03-31' }, ...over });

test('API: lê o recorte sem gravar e devolve todas as seções, na ordem do documento', async () => {
  const report = await call();
  assert.equal(report.model_used, false);
  assert.equal(h.state.writes, 0);
  assert.equal(report.scope, 'entity');
  assert.deepEqual(report.sections.map((row) => row.key), KEYS);
  assert.equal(report.period.to, h.TODAY);
  assert.equal(report.period.months, 3);
  assert.ok(report.headline.length >= 3);
  assert.doesNotMatch(JSON.stringify(report.sections.map((row) => [row.text, row.list])), /undefined|NaN|\bget_|[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test('API: solicitação à espera da empresa vem da regra da lista, sem rascunho e sem repetir o grupo', async () => {
  const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`, at = '2026-05-20T10:00:00Z';
  const rfq = (tail, title, more) => ({ id: id(tail), title, product: 'credit', status: 'comparing', revision: 1, updated_at: at, legal_entity_id: h.ENT, demand: { amount: 5000000 }, response_deadline: null, owner_id: null, ...more });
  const before = [h.state.rfqs, h.state.proposals];
  h.state.rfqs = [rfq('c1', 'Para avaliar'), rfq('c2', 'Da holding', { legal_entity_id: null }), rfq('c3', 'Rascunho', { status: 'draft' })];
  h.state.proposals = [];
  const decided = section(await call(), 'decisoes'), table = decided.tables.find((row) => row.title === 'Solicitações à espera da empresa');
  assert.deepEqual(table.rows.map((row) => [row.what, row.state]), [['Para avaliar', 'Sem proposta pelo portal']]);
  assert.match(text(decided), /1 solicitação do nível do grupo espera um passo da empresa .*: Da holding/);
  [h.state.rfqs, h.state.proposals] = before;
});

test('API: propostas em aprovação entram pelo recorte da solicitação, com o contexto conferido', async () => {
  const at = '2026-05-20T10:00:00Z';
  const [A, B, PA, PB] = ['a1', 'b1', 'a2', 'b2'].map((tail) => `00000000-0000-4000-8000-0000000000${tail}`);
  const row = (id, rfq, proposal, version = 1) => ({ id, rfq_id: rfq, proposal_id: proposal, proposal_version: version, rfq_updated_at: at, requested_at: at, status: 'pending', expires_at: null, snapshot: { terms: { institution: 'Banco Alfa', offered_amount: 12000000 } } });
  h.state.rfqs = [{ id: A, title: 'Linha da entidade', status: 'comparing', updated_at: at, legal_entity_id: h.ENT }, { id: B, title: 'Linha do grupo', status: 'comparing', updated_at: at, legal_entity_id: null }];
  h.state.proposals = [{ id: PA, rfq_id: A, status: 'submitted', current_version: 1 }, { id: PB, rfq_id: B, status: 'submitted', current_version: 2 }];
  h.state.approvals = [row(A, A, PA), row(B, B, PB)];
  h.state.approvalSteps = [{ request_id: A, position: 1, status: 'approved' }, { request_id: A, position: 2, status: 'pending' }, { request_id: B, position: 1, status: 'pending' }];
  const own = section(await call(), 'decisoes');
  assert.deepEqual(own.tables.find((table) => table.title === 'Propostas em aprovação').rows.map((r) => [r.what, r.state]), [['Linha da entidade', 'Etapa 2 de 2']]);
  assert.match(text(own), /1 pedido de aprovação está no nível do grupo/);
  // Proposta registrada de fora: vale a moeda declarada na versão enviada.
  h.state.externalProposals = [{ id: PA, rfq_id: A, state: 'reviewed', current_version: 1, currency: 'USD', rfq_revision_matches: true, document_id: null }];
  h.state.approvals = [{ ...row(A, A, null), external_proposal_id: PA }, row(B, B, PB)];
  assert.match(section(await call(), 'decisoes').tables.find((table) => table.title === 'Propostas em aprovação').rows[0].amount, /^US\$\s?12\.000\.000,00$/);
  // A proposta do grupo ganhou outra versão depois do pedido: ninguém decide sobre ela até um pedido novo.
  const all = section(await call({ group: true }), 'decisoes');
  assert.deepEqual(all.tables.find((table) => table.title === 'Propostas em aprovação').rows.map((r) => [r.what, r.state]), [['Linha da entidade', 'Etapa 2 de 2'], ['Linha do grupo', 'Precisa de novo pedido']]);
  assert.equal(h.state.writes, 0);
});

test('API: sem entidade o relatório é do grupo; período, método e entidade fora do escopo são recusados', async () => {
  const group = await call({ group: true });
  assert.equal(group.scope, 'group');
  await assert.rejects(call({ months: '5' }), (e) => e.status === 400 && e.code === 'invalid_report_period');
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

test('API: uma fonte que falha não derruba as outras e aparece como não lida', async () => {
  h.state.failTable = 'fin_events';
  const report = await call();
  assert.match(text(section(report, 'mudancas')), /mudanças do CDI não puderam ser lidas/);
  assert.equal(section(report, 'mudancas').text, undefined);
  assert.notEqual(section(report, 'divida').state, 'unread');
});

test('API: data passada só traz o que o registro prova', async () => {
  const report = await call({ as_of: '2026-05-01' });
  for (const key of ['garantias', 'vencimentos', 'covenants', 'decisoes', 'dados']) assert.equal(section(report, key).state, 'now_only', key);
  assert.ok(report.headline.every((row) => !['vencimentos', 'covenants', 'decisoes'].includes(row.section)));
  assert.match(report.method.list.join(' '), /conhecidos na data de corte/);
});

test('nada lido nunca parece "nenhum" nem zero', () => {
  const report = buildExecutiveReport({ ...empty, structure: null, guarantees: null, calendar: null, board: null, history: null, events: null, monitorOn: null, queue: null, approvals: null, requests: null, results: null, saved: null, quality: null });
  for (const key of ['divida', 'garantias', 'vencimentos', 'covenants', 'custos', 'decisoes', 'cenarios', 'dados']) assert.equal(section(report, key).state, 'unread', key);
  assert.match(text(section(report, 'mudancas')), /missões concluídas não puderam ser lidas/);
  assert.deepEqual(report.headline, []);
  assert.deepEqual(report.attention, []);
  assert.doesNotMatch(JSON.stringify(report.sections), /Nenhum/);
});

test('cronograma não lido não vira "nenhum vencimento", e operação não conferida não vira lacuna', () => {
  const calendar = { ...empty.calendar, unread: [CALENDAR_SOURCES.debt] };
  const dims = [{ key: 'payments', label: 'Pagamentos', effect: 'O custo pago fica parcial.', total: 2, ok: 0, gap: 0, check: 0, unread: 2 }];
  const quality = { dimensions: dims, outside: [], operations_total: 2, operations_ready: 0, operations_unsure: 2 };
  const report = buildExecutiveReport({ ...empty, calendar, quality });
  assert.match(text(section(report, 'vencimentos')), /O principal a vencer não pôde ser lido agora\. Isso não indica que não exista\./);
  assert.doesNotMatch(text(section(report, 'vencimentos')), /Nenhum vencimento de principal/);
  assert.equal(report.headline.find((row) => row.section === 'vencimentos').value, 'Não lido');
  const data = section(report, 'dados');
  assert.deepEqual([data.metrics[0].items[0].value, data.metrics[0].items[0].hint], ['Não conferido', '2 operações não puderam ser conferidas por inteiro agora']);
  assert.deepEqual([data.tables[0].rows[0].missing, data.tables[0].rows[0].check], ['Não lido', 'Não lido']);
  const said = report.attention.filter((row) => row.section === 'dados').map((row) => row.text);
  assert.deepEqual(said, ['2 operações não puderam ser conferidas por inteiro agora.']);
  // Lido e sem vencimento continua sendo uma afirmação.
  assert.match(text(section(buildExecutiveReport(empty), 'vencimentos')), /Nenhum vencimento de principal registrado/);
});

test('base vazia diz que está vazia', () => {
  const report = buildExecutiveReport(empty);
  assert.match(section(report, 'divida').text, /Nenhuma operação ativa/);
  assert.match(section(report, 'mudancas').text, /Nenhuma mudança material/);
  assert.match(section(report, 'custos').text, /Nenhum pagamento lançado/);
  assert.equal(section(report, 'custos').metrics, undefined);
});

test('dívida de uma empresa: a que está no nível do grupo é dita, com ou sem operação própria', () => {
  const group_level = { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '6000000.00' }] };
  const note = /1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R\$ 6\.000\.000,00 de saldo\./;
  assert.match(text(section(buildExecutiveReport({ ...empty, structure: { ...structure, group_level } }), 'divida')), note);
  assert.match(section(buildExecutiveReport({ ...empty, structure: { ...empty.structure, group_level } }), 'divida').text, note);
  assert.doesNotMatch(JSON.stringify(section(buildExecutiveReport({ ...empty, structure }), 'divida')), /nível do grupo/);
  // As unidades (filiais) da empresa também ficam fora, e são ditas junto.
  const unit_level = { operations: 2, without_balance: 1, totals: [{ currency: 'USD', outstanding: '300000.00' }], entity: 'e', units: [{ id: 'u1', name: 'Campinas' }, { id: 'u2', name: 'Recife' }] };
  const units = /2 operações em unidades desta empresa \(Campinas e Recife\) ficam fora desta leitura: US\$ 300\.000,00 de saldo; 1 sem saldo registrado\./;
  const both = section(buildExecutiveReport({ ...empty, structure: { ...empty.structure, group_level, unit_level } }), 'divida').text;
  assert.match(both, note); assert.match(both, units);
  assert.match(text(section(buildExecutiveReport({ ...empty, structure: { ...structure, unit_level } }), 'divida')), units);
});

test('custos de uma empresa: o que foi pago ou cobrado no nível do grupo é dito, e leitura que falhou também', () => {
  const costs = (group_level) => section(buildExecutiveReport({ ...empty, group: false, history: { ...empty.history, group_level } }), 'custos').text;
  assert.match(costs({ status: 'available', payments: [], fees: [{ currency: 'BRL', total: '7140.00' }] }), /há R\$ 7\.140,00 em tarifas observadas no período\. Nada disso entra nesta leitura\./);
  assert.match(costs({ status: 'unavailable' }), /Não foi possível verificar agora/);
  assert.doesNotMatch(costs(null), /nível do grupo/);
  const units = (unit_level) => section(buildExecutiveReport({ ...empty, group: false, history: { ...empty.history, unit_level } }), 'custos').text;
  assert.match(units({ status: 'available', payments: [{ currency: 'BRL', entries: 1, cost_total: '700.00', principal_paid: null }], fees: null }),
    /Nas unidades desta empresa há 1 lançamento de pagamento \(R\$ 700,00 de custo informado\) no período\. Nada disso entra nesta leitura\. As tarifas das unidades não puderam ser lidas agora\./);
  assert.match(units({ status: 'unavailable' }), /pagamentos ou tarifas nas unidades desta empresa/);
});

test('custos: com um mês a menos lançado, a tabela diz a contagem junto da diferença', () => {
  const pay = (month) => ({ id: month, facility_id: 'f1', entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'verified', principal_amount: null, interest_amount: '100.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null });
  const table = (asOf, months) => section(buildExecutiveReport({ ...empty, history: buildPaymentHistory({ asOf, months: 3, facilities: [{ id: 'f1', name: 'Equipamentos', provider_id: 'p1', currency: 'BRL', indexer: 'pre' }], payments: months.map(pay) }) }), 'custos').tables[0];
  const before = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  assert.match(table('2027-01-02', before).note, /Juros pagos: 2 meses lançados contra 3\. A diferença inclui essa contagem\.$/);
  assert.doesNotMatch(table('2027-01-31', [...before, '2027-01']).note, /contra 3/);
});

test('API: o relatório da empresa traz a tarifa do grupo na seção de custos', async () => {
  const month = h.TODAY.slice(0, 7);
  h.state.fees = [{ legal_entity_id: null, provider_id: null, service: 'Terminais', currency: 'BRL', period_start: `${month}-01`, period_end: `${month}-01`, observed_amount: '7140.00', verification_status: 'verified' }];
  assert.match(text(section(await call(), 'custos')), /No nível do grupo, sem uma empresa específica, há R\$ 7\.140,00/);
});

test('dívida: moedas separadas, operação sem saldo fora do total e fatia única em frase', () => {
  const debt = section(buildExecutiveReport({ ...empty, structure }), 'divida');
  assert.deepEqual(debt.metrics[0].items.map((row) => row.label), ['Saldo em BRL', 'Saldo em USD']);
  assert.equal(debt.metrics[0].items[0].hint, '1 de 2 operações com saldo');
  assert.deepEqual(debt.tables.map((row) => row.title), ['Saldo em BRL por indexador', 'Operações']);
  assert.match(text(debt), /Todo o saldo em BRL está com Banco Um S\.A\.(\n|$)/);
  assert.match(text(debt), /Fora do total por falta de saldo: Linha Beta\./);
  assert.match(text(debt), /mais antigo usado aqui é de 02\/05\/2026/);
  // Real primeiro; dentro da moeda, do maior ao menor, com quem não tem saldo no fim.
  assert.deepEqual(debt.tables[1].rows.map((row) => [row.operation, row.outstanding.replace(/\s/g, ' ')]), [['Giro Alfa', 'R$ 8.000.000,00'], ['Linha Beta', 'Sem saldo registrado'], ['Dólar Gama', 'US$ 500.000,00']]);
});

test('vencimentos: soma por moeda, 90 dias na dica e o que já passou fora da soma', () => {
  const calendar = { ...empty.calendar, outside: [{ operation: 'Linha Beta', record: 'operacao:b', amount: null, currency: 'BRL', reason: 'sem saldo registrado' }], unread: ['covenants'], items: [due(), due({ on: '2026-12-15', amount: '900000.00' }), due({ on: '2026-11-10', currency: 'USD', amount: '5000.00' }), due({ on: '2026-05-10', group: 'contract', kind: 'notice', amount: null, currency: null, overdue: true })] };
  const report = buildExecutiveReport({ ...empty, calendar });
  const [brl, usd] = section(report, 'vencimentos').metrics[0].items;
  assert.match(brl.value, money('R$ 1.000.000,00'));
  assert.match(brl.hint, money('R$ 100.000,00'));
  assert.equal(usd.hint, 'nenhum vencimento nos próximos 90 dias');
  assert.equal(section(report, 'vencimentos').charts.length, 1);
  assert.match(text(section(report, 'vencimentos')), /Em USD, há um único mês com vencimento/);
  assert.match(text(section(report, 'vencimentos')), /Uma data já passou e continua em aberto/);
  assert.match(text(section(report, 'vencimentos')), /Fora da conta: Linha Beta, sem saldo registrado\.\nNão foi possível ler agora: covenants\./);
  assert.equal(report.attention[0].section, 'vencimentos');
  // Contrato do grupo no relatório de uma empresa: a linha diz de quem é. No relatório do grupo isso já é sabido.
  const ended = { ...empty.calendar, items: [{ kind: 'contract_end', group: 'contract', on: '2026-06-01', title: 'Contrato-quadro', entity: 'Nível de grupo', overdue: true }] };
  assert.match(buildExecutiveReport({ ...empty, group: false, calendar: ended }).attention[0].text, /Contrato-quadro, no nível do grupo: a data era 01\/06\/2026\./);
  assert.match(buildExecutiveReport({ ...empty, group: true, calendar: ended }).attention[0].text, /Contrato-quadro: a data era/);
});

test('vencimentos: várias operações sem cronograma são ditas uma vez, e sem elas ninguém afirma que nada vence', () => {
  const loose = (operation, amount, maturity_on) => ({ operation, facility_id: operation, record: `operacao:${operation}`, amount, currency: 'BRL', maturity_on });
  const calendar = { ...empty.calendar, items: [due({ on: '2026-11-15', title: 'Conta garantida' })], unscheduled: [loose('Giro A', '100.00', '2028-06-10'), loose('CCB B', '200.00', '2028-09-15')] };
  const report = buildExecutiveReport({ ...empty, calendar }), said = text(section(report, 'vencimentos')).replace(/\u00a0/g, ' ');
  assert.equal(said.match(/Total parcial/g).length, 1);
  assert.match(said, /Total parcial: 2 operações não têm cronograma, .*: Giro A, R\$ 100,00 em 10\/06\/2028; CCB B, R\$ 200,00 em 15\/09\/2028\./);
  assert.match(section(report, 'vencimentos').metrics[0].items[0].hint, /^sem data conhecida nos próximos 90 dias$/);
  assert.equal(report.headline.find((item) => item.label === 'Vence em 90 dias').value, 'Não dá para dizer');
  const one = text(section(buildExecutiveReport({ ...empty, calendar: { ...calendar, unscheduled: calendar.unscheduled.slice(0, 1) } }), 'vencimentos'));
  assert.match(one, /Total parcial: Giro A não tem cronograma\. O saldo de/);
});

test('organização de uma empresa só: o nome dela fica no título, e a linha do nível do grupo mantém a coluna', () => {
  const names = (...list) => new Map(list.map((name, i) => [String(i), name])), one = structure.operations.map((row) => ({ ...row, entity: 'Única Ltda.' }));
  const mine = { ...structure, operations: one, by_currency: structure.by_currency.map((block) => ({ ...block, dimensions: { ...block.dimensions, entity: [{ label: 'Única Ltda.', outstanding: '1.00', share_bps: 10000 }] } })) };
  const columns = (report) => section(report, 'divida').tables.find((row) => row.title === 'Operações').columns.map((column) => column.key);
  const build = (own, entityNames) => buildExecutiveReport({ ...empty, group: true, entityNames, structure: own });
  assert.ok(!columns(build(mine, names('Única Ltda.'))).includes('entity'));
  assert.doesNotMatch(text(section(build(mine, names('Única Ltda.')), 'divida')), /está .*Única/);
  assert.match(text(section(build(mine, names('Única Ltda.', 'Outra Ltda.')), 'divida')), /Todo o saldo em BRL está com Banco Um S\.A\. e em Única Ltda\./);
  const above = { ...mine, operations: [{ ...one[0], entity: 'Nível de grupo' }, ...one.slice(1)] };
  assert.ok(columns(build(above, names('Única Ltda.'))).includes('entity'));
});

test('covenants: fora do limite vem primeiro, exceção é dita e cláusula do grupo é contada à parte', () => {
  const breach = clause({ title: 'Cobertura de juros', operator: 'ge', threshold: '2', status: 'waived', waiver_until: '2026-12-31', last: { value: '1.8', within_limit: false, headroom: '-0.2', period_end: '2026-03-31' } });
  const report = buildExecutiveReport({ ...empty, group: false, board: { items: [clause(), breach, clause({ title: 'Demonstrações', metric: null, threshold: null, last: null }), clause({ title: 'Nova cláusula', last: null })], outside: 1, late: 0 }, boardAbove: { items: [clause(), clause()], outside: 0, late: 0 } });
  const rows = section(report, 'covenants').tables[0].rows;
  assert.deepEqual(rows.map((row) => [row.measured, row.limit, row.room]), [['2,1x', '≤ 2,5x', '0,4x'], ['1,8x', '≥ 2x', '0,2x fora'], ['Só entrega', 'Não se aplica', 'Não se aplica'], ['Nunca medido', '≤ 2,5x', 'Sem medição']]);
  assert.match(text(section(report, 'covenants')), /2 cláusulas estão registradas no nível do grupo e não entram no recorte desta entidade\./);
  assert.match(report.attention[0].text, /Cobertura de juros está fora do limite: 1,8x, com limite ≥ 2x\. A exceção vale até 31\/12\/2026\./);
  // A entrega de documento não tem índice: não conta como medição que falta.
  const { value, hint } = report.headline.find((row) => row.section === 'covenants');
  assert.deepEqual([value, hint.split(' · ')[0]], ['1 de 2', '1 nunca medida']);
  const paper = buildExecutiveReport({ ...empty, group: false, board: { items: [clause({ metric: null, threshold: null, last: null })], outside: 0, late: 0 } }).headline.find((row) => row.section === 'covenants');
  assert.deepEqual([paper.value, paper.hint], ['Só entregas', null]);
  // Conclusão de revisão é dita quando existe; medição sem revisão continua só como medição.
  const said = (status) => buildExecutiveReport({ ...empty, group: false, board: { items: [clause({ status, last: { value: '2.5852', within_limit: false, headroom: '-0.0852', period_end: '2026-03-31', status } })], outside: 1, late: 0 } }).attention[0].text;
  assert.equal(said('non_compliant'), 'Dívida líquida / EBITDA está fora do limite: 2,5852x, com limite ≤ 2,5x. A revisão concluiu que não foi cumprido.');
  const next = clause({ status: 'not_due', waiver_until: null, last: { value: '2.5852', within_limit: false, headroom: '-0.0852', period_end: '2026-03-31', status: 'waived', waiver_until: '2027-02-28' } });
  assert.match(buildExecutiveReport({ ...empty, group: false, board: { items: [next], outside: 1, late: 0 } }).attention[0].text, /com limite ≤ 2,5x\. A exceção vale até 28\/02\/2027\.$/);
  assert.equal(said('under_review'), 'Dívida líquida / EBITDA está fora do limite: 2,5852x, com limite ≤ 2,5x.');
});

test('covenants do grupo: o que está fora do limite ou vencido é dito no relatório da empresa, com ou sem cláusula própria', () => {
  const breach = clause({ title: 'Cobertura de juros', operator: 'ge', threshold: '2', status: 'waived', waiver_until: '2026-12-31', last: { value: '1.8', within_limit: false, headroom: '-0.2', period_end: '2026-03-31' } });
  const boardAbove = { items: [clause({ title: 'Dívida do grupo', due_on: '2026-05-01', late: true, step: 'measure' }), breach], outside: 1, late: 1 };
  const own = buildExecutiveReport({ ...empty, group: false, board: { items: [clause({ last: null })], outside: 0, late: 0 }, boardAbove });
  const top = (report) => report.headline.find((row) => row.section === 'covenants');
  assert.deepEqual([top(own).value, top(own).hint], ['Nenhuma medida', '1 nunca medida · no nível do grupo: 1 fora do limite e 1 com prazo vencido']);
  assert.match(text(section(own, 'covenants')), /não entram no recorte desta entidade: 1 fora do limite e 1 com prazo vencido\./);
  assert.deepEqual(own.attention.map((row) => row.text), ['Cobertura de juros, no nível do grupo, está fora do limite: 1,8x, com limite ≥ 2x. A exceção vale até 31/12/2026.',
    'Dívida do grupo, no nível do grupo: prazo de 01/05/2026 vencido. Falta a medição deste período.']);
  const none = buildExecutiveReport({ ...empty, group: false, boardAbove });
  assert.deepEqual([top(none).value, top(none).hint], ['Nenhuma registrada', 'no nível do grupo: 1 fora do limite e 1 com prazo vencido']);
  // Nada fora do limite nem vencido lá: o relatório não conclui que estão cumpridas.
  assert.equal(top(buildExecutiveReport({ ...empty, group: false, boardAbove: { items: [clause()], outside: 0, late: 0 } })), undefined);
  assert.deepEqual(buildExecutiveReport({ ...empty, asOf: '2026-04-30', group: false, boardAbove }).attention, []);
});

test('mudanças e decisões: origem, efeito estimado e nenhum benefício presumido', () => {
  const report = buildExecutiveReport({ ...empty, monitorOn: false,
    events: [{ happened_at: '2026-05-10T12:00:00Z', metadata: { before: { annual_pct: '14.1500' }, after: { annual_pct: '15.0000' }, exposures: [{ name: 'CCB Alfa', delta_cents: '1250000', horizon_months: 12, material: true }], gaps: [{}] } }],
    queue: { groups: { ...NONE, decide: [{ mission_id: ID, reason: 'awaiting_decision', objective: 'Rever CCB Alfa.', since: '2026-05-12', estimate: null }] }, gaps: ['open_truncated'] },
    results: [{ id: ID, closed_at: '2026-04-02T10:00:00Z', objective: 'Conferir pagamentos', task_status: 'done', review_notes: 1, observed_status: null }] });
  const rows = section(report, 'mudancas').tables[0].rows;
  assert.match(rows[0].what, /de 14,15% para 15,00% ao ano; maior efeito em CCB Alfa: \+R\$\s?12\.500,00 nas parcelas em 12 meses; 1 operação ficou fora do cálculo/);
  assert.equal(rows[1].what, 'Conferir pagamentos.');
  assert.match(rows[1].detail, /Benefício atribuível à missão: não comprovado/);
  assert.match(text(section(report, 'mudancas')), /está pausado/);
  assert.deepEqual(section(report, 'decisoes').tables[0].rows.map((row) => [row.what, row.effect, row.since]), [['Rever CCB Alfa', 'Sem estimativa', '12/05/2026']]);
  assert.ok(section(report, 'decisoes').list.length >= 2);
  assert.equal(report.headline.find((row) => row.section === 'decisoes').value, '1');
});

const pending = (over) => ({ id: ID, title: 'Capital de giro', legal_entity_id: null, provider: 'Banco Alfa', offered: { amount: '12000000', currency: 'BRL' }, since: '2026-05-20T10:00:00Z', open: true, progress: 'Etapa 2 de 2', ...over });

test('decisões: a proposta em aprovação conta, com o valor enviado; pedido a refazer não conta como decisão', () => {
  const report = buildExecutiveReport({ ...empty, approvals: { items: [pending(), pending({ title: 'Linha antiga', open: false, offered: null, provider: null })], above: [] },
    queue: { groups: { ...NONE, decide: [{ mission_id: ID, reason: 'awaiting_decision', objective: 'Rever CCB Alfa.', since: '2026-05-12', estimate: null }] }, gaps: [] } });
  const [approvals, missions] = section(report, 'decisoes').tables;
  assert.deepEqual(approvals.rows.map((row) => [row.what, row.provider, row.state, row.since]), [['Capital de giro', 'Banco Alfa', 'Etapa 2 de 2', '20/05/2026'], ['Linha antiga', 'Não informada', 'Precisa de novo pedido', '20/05/2026']]);
  assert.match(approvals.rows[0].amount, money('R$ 12.000.000,00'));
  assert.equal(approvals.rows[1].amount, 'Sem valor');
  // Validade vencida muda o tom do ponto de atenção e aparece na linha: quem lê o relatório também decide.
  const lapsed = { validity: 'A validade da proposta venceu em 25/05/2026.', validity_expired: true };
  const told = (items) => { const out = buildExecutiveReport({ ...empty, approvals: { items, above: [] } }); return [out.attention.filter((row) => /aprovação/.test(row.text)).map((row) => [row.level ?? row.tone, row.text]), section(out, 'decisoes').tables[0].rows[0].state]; };
  const [[[tone, text]], state] = told([pending(lapsed)]);
  assert.deepEqual([tone, state], ['warning', 'Etapa 2 de 2 · A validade da proposta venceu em 25/05/2026']);
  assert.match(text, /^Espera aprovação: Capital de giro.* A validade da proposta venceu em 25\/05\/2026\.$/);
  assert.match(told([pending(lapsed), pending({ title: 'Outra' })])[0][0][1], /^2 propostas esperam aprovação: .*\. Uma já passou da validade\.$/);
  assert.equal(told([pending()])[0][0][0], 'info');
  assert.equal(missions.rows.length, 1);
  assert.equal(report.headline.find((row) => row.section === 'decisoes').value, '2');
  const notes = report.attention.filter((row) => row.section === 'decisoes').map((row) => row.text);
  assert.match(notes[0], /^Espera aprovação: Capital de giro, com Banco Alfa \(R\$\s12\.000\.000,00\)\.$/);
  assert.match(notes[1], /1 pedido de aprovação precisa ser refeito/);
  // Proposta registrada de fora sem moeda no material: o número aparece, nunca como real.
  const external = buildExecutiveReport({ ...empty, approvals: { items: [pending({ offered: { amount: '500000', currency: null } })], above: [] } });
  assert.equal(section(external, 'decisoes').tables[0].rows[0].amount, '500.000,00, moeda não declarada');
});

const asked = (over) => ({ id: ID, title: 'Giro sazonal', legal_entity_id: null, state: 'Prazo de resposta encerrado', turn: 'Falta encerrar a coleta e avaliar.', late: true, deadline: '2026-05-10', asked: { amount: '5000000', currency: 'BRL' }, ...over });
const other = (tail) => ID.replace(/aa$/, tail);

test('decisões: solicitação à espera da empresa é dita com o passo e o prazo, e não vira decisão pendente', () => {
  const build = (over) => buildExecutiveReport({ ...empty, ...over }), notes = (out) => out.attention.map((row) => [row.section, row.tone, row.text.replace(/\s/g, ' '), row.unless ?? null]);
  const one = build({ requests: { items: [asked()], above: [] } });
  const [table] = section(one, 'decisoes').tables;
  assert.equal(table.title, 'Solicitações à espera da empresa');
  assert.deepEqual(table.rows.map((row) => [row.what, row.entity, row.state, row.step, row.deadline, row.amount.replace(/\s/g, ' ')]), [['Giro sazonal', 'Nível de grupo', 'Prazo de resposta encerrado', 'Falta encerrar a coleta e avaliar', '10/05/2026', 'R$ 5.000.000,00']]);
  assert.deepEqual(notes(one), [['decisoes', 'warning', 'Espera a empresa: Giro sazonal, R$ 5.000.000,00 pedidos. O prazo de resposta terminou em 10/05/2026. Falta encerrar a coleta e avaliar.', null]]);
  assert.deepEqual((({ value, hint }) => [value, hint])(one.headline.find((row) => row.section === 'decisoes')), ['0', '1 solicitação espera a empresa']);
  const two = build({ requests: { items: [asked(), asked({ id: other('ab'), title: 'Linha nova', late: false, deadline: null, asked: null })], above: [] } });
  assert.deepEqual(notes(two), [['decisoes', 'warning', '2 solicitações esperam um passo da empresa: Giro sazonal, R$ 5.000.000,00 pedidos e Linha nova. Uma já passou do prazo de resposta.', null]]);
  assert.equal(section(two, 'decisoes').tables[0].rows[1].amount, 'Sem valor');
  // O pedido de aprovação já representa a solicitação, mesmo quando precisa ser refeito.
  const told = build({ requests: { items: [asked()], above: [] }, approvals: { items: [pending({ rfq_id: ID, open: false })], above: [] } });
  assert.deepEqual(section(told, 'decisoes').tables.map((row) => row.title), ['Propostas em aprovação']);
  assert.ok(notes(told).every(([, , line]) => !line.startsWith('Espera a empresa')));
  // No relatório de uma empresa, a do nível do grupo é dita à parte.
  assert.match(text(section(build({ group: false, requests: { items: [], above: [asked()] } }), 'decisoes')), /1 solicitação do nível do grupo espera um passo da empresa e não entra no recorte desta entidade: Giro sazonal, R\$\s5\.000\.000,00 pedidos \(prazo de resposta encerrado\)\./);
});

test('atenção: a solicitação que substitui uma operação fica na linha dela, com o passo', () => {
  const ending = { facility_id: other('ac'), operation: 'Ponte', entity: 'Alfa', legal_entity_id: ID, maturity_on: '2026-07-15', currency: 'BRL', outstanding: '4200000.00', balance_state: 'known', state: 'request', request: { id: ID, title: 'Giro sazonal', status: 'collecting', response_deadline: '2026-05-10', offers: { received: 1, late: [] } } };
  const lines = buildExecutiveReport({ ...empty, endings: [ending], requests: { items: [asked()], above: [] } }).attention;
  const [own, alone] = [lines.find((row) => row.section === 'vencimentos'), lines.find((row) => row.section === 'decisoes')];
  assert.match(own.text, /^Ponte.*Falta encerrar a coleta e avaliar\.$/);
  assert.equal(own.tone, 'warning');
  // Só volta à própria linha quando a seção dos vencimentos está escondida.
  assert.equal(alone.unless, 'vencimentos');
  assert.match(alone.text, /^Espera a empresa: Giro sazonal/);
});

test('decisões: o que fica no nível do grupo é dito no relatório da entidade; fila não lida não vira "nenhuma"', () => {
  const above = buildExecutiveReport({ ...empty, group: false, approvals: { items: [], above: [pending()] } });
  assert.match(text(section(above, 'decisoes')), /1 pedido de aprovação está no nível do grupo e não entra no recorte desta entidade: Capital de giro, com Banco Alfa/);
  assert.deepEqual((({ value, hint }) => [value, hint])(above.headline.find((row) => row.section === 'decisoes')), ['0', 'mais 1 no nível do grupo']);
  for (const over of [{ approvals: null }, { queue: null }, { requests: null }]) {
    const report = buildExecutiveReport({ ...empty, ...over });
    assert.match(text(section(report, 'decisoes')), /não (puderam|foi)/);
    assert.doesNotMatch(text(section(report, 'decisoes')), /Nenhuma/);
    assert.match(report.headline.find((row) => row.section === 'decisoes').hint, /não lidas/);
  }
  assert.match(section(buildExecutiveReport(empty), 'decisoes').text, /Nenhuma aprovação, solicitação ou missão/);
});

test('missões: revisão em aberto e comparação possível também esperam alguém, uma linha por missão; fila incompleta não vira "nenhuma"', () => {
  const row = (reason, over) => ({ mission_id: ID, reason, objective: 'Conferir pagamentos.', since: '2026-05-12', estimate: null, ...over });
  const report = (groups, gaps = []) => buildExecutiveReport({ ...empty, queue: { groups: { ...NONE, ...groups }, gaps } });
  const open = report({ review_open: [row('review_task_open')] });
  assert.deepEqual(section(open, 'decisoes').tables[0].rows.map((item) => [item.what, item.state]), [['Conferir pagamentos', 'Revisão em aberto']]);
  assert.doesNotMatch(text(section(open, 'decisoes')), /Nenhuma|A decisão é/);
  assert.deepEqual([open.headline.find((item) => item.section === 'decisoes').hint, open.attention.map((item) => item.text)], ['e 1 outra ação', ['1 missão está com a revisão em aberto.']]);
  const both = report({ reevaluate: [row('reevaluation_due')], review_open: [row('review_task_open')], comparable: [row('comparison_ready', { mission_id: 'outra' })] });
  assert.deepEqual(section(both, 'decisoes').tables[0].rows.map((item) => item.state), ['Reavaliação devida e revisão em aberto', 'Já dá para comparar']);
  assert.deepEqual([both.headline.find((item) => item.section === 'decisoes').hint, both.attention.map((item) => item.text)], ['e 2 outras ações', ['1 missão pede execução ou reavaliação.', '1 missão já pode ser comparada.']]);
  const unread = section(report({}, ['tasks_not_read']), 'decisoes');
  assert.doesNotMatch(text(unread), /Nenhuma/);
  assert.match(text(unread), /revisões em aberto podem estar faltando/);
});

test('escolhas: o endereço reabre o mesmo recorte e o que não é reconhecido cai no padrão', () => {
  const today = '2026-12-23';
  const base = choicesFrom(new URLSearchParams(''), today);
  assert.deepEqual(base, { months: 3, asOf: today, sections: ['divida', 'garantias', 'vencimentos', 'covenants', 'decisoes'] });
  assert.deepEqual(choicesFrom(new URLSearchParams('meses=7&data=2027-01-01&modelo=outro&secoes=nada'), today), base);
  const own = { months: 12, asOf: '2026-11-30', sections: ['custos', 'divida'] };
  const params = applyChoices(new URLSearchParams('entidade=grupo&modelo=conselho'), own, today);
  assert.equal(params.toString(), 'entidade=grupo&meses=12&data=2026-11-30&secoes=divida%2Ccustos');
  assert.deepEqual(choicesFrom(params, today), { ...own, sections: ['divida', 'custos'] });
  for (const model of REPORT_MODELS) {
    assert.equal(modelOf([...model.sections].reverse())?.key, model.key);
    assert.deepEqual(orderedSections(model.sections), [...model.sections]);
    assert.deepEqual(choicesFrom(applyChoices(new URLSearchParams(), { months: 3, asOf: today, sections: model.sections }, today), today).sections, [...model.sections]);
  }
});

test('arquivos: saem com o recorte à vista, a nota de quem preparou e todas as colunas', () => {
  const report = { ...buildExecutiveReport({ ...empty, structure }), scope_label: 'Grupo', as_of_label: '30/05/2026', generated_at: '30/05/2026, 10:00' };
  const view = reportView(report, ['divida']);
  assert.deepEqual(view.sections.map((row) => row.key), ['divida']);
  assert.ok(view.headline.every((row) => row.section === 'divida') && view.attention.every((row) => row.section === 'divida'));
  const markdown = reportMarkdown(report, ['divida'], 'Conferir com a tesouraria');
  assert.match(markdown, /Nota de quem preparou: Conferir com a tesouraria/);
  assert.match(markdown, /Dívida registrada/);
  assert.doesNotMatch(markdown, /Covenants e obrigações|undefined|null|00000000-/);
  const csv = reportCsv(report, ['divida']);
  for (const column of ['Entidade', 'Instituição', 'Indexador', 'Vencimento final']) assert.match(csv, new RegExp(column));
  assert.doesNotMatch(csv, /Nota de quem preparou|undefined|00000000-/);
});

test('nome interno de ferramenta nunca chega à tela', () => {
  assert.equal(readableText('Garantias e covenants: use get_covenants.'), 'Garantias e covenants: use "Covenants".');
  assert.equal(readableText('use get_unknown_thing'), 'use outra consulta');
  assert.equal(readableText('Sem código'), 'Sem código');
});

test('vencimentos: total com operação sem cronograma sai como parcial, com o nome e o vencimento final', () => {
  const calendar = { ...empty.calendar, items: [due()], unscheduled: [{ operation: 'Frota', amount: '980000.00', currency: 'BRL', maturity_on: '2029-09-15' }] };
  const report = buildExecutiveReport({ ...empty, calendar });
  assert.match(text(section(report, 'vencimentos')).replace(/\s/g, ' '), /Total parcial: Frota não tem cronograma\. O saldo de R\$ 980\.000,00 vence por inteiro em 15\/09\/2029/);
  const hint = (over) => buildExecutiveReport({ ...empty, calendar: { ...calendar, ...over } }).headline.find((row) => row.section === 'vencimentos').hint;
  assert.match(hint({}), /parcial: 1 operação sem cronograma$/);
  const outside = [{ operation: 'Dólar', record: 'operacao:a', amount: '10.00', currency: 'USD', reason: 'as parcelas declaradas somam mais que o saldo' }, { operation: 'Linha', record: 'operacao:b', amount: null, currency: 'BRL', reason: 'sem saldo registrado' }];
  assert.match(hint({ outside }), /parcial: 1 operação sem cronograma, 1 com cronograma a conferir e 1 sem saldo registrado$/);
  // Saldo anterior a uma parcela vencida: nada com data não é o mesmo que nada a vencer.
  const stale = ['Giro A', 'Giro B'].map((operation) => ({ operation, record: `operacao:${operation}`, amount: '100.00', currency: 'BRL', reason: 'há parcelas vencidas depois do último saldo: atualize o saldo' }));
  const blind = buildExecutiveReport({ ...empty, calendar: { ...calendar, items: [], unscheduled: [], outside: stale } }), top = blind.headline.find((row) => row.section === 'vencimentos');
  assert.equal(top.value, 'Não dá para dizer');
  assert.match(top.hint, /parcial: 2 operações com o saldo a atualizar$/);
  assert.match(text(section(blind, 'vencimentos')), /Não dá para dizer quanto de principal vence até abr\/2027: 2 operações com o saldo a atualizar\./);
  assert.doesNotMatch(text(section(blind, 'vencimentos')), /Nenhum vencimento de principal/);
  const full = buildExecutiveReport({ ...empty, calendar: { ...calendar, unscheduled: [] } });
  assert.doesNotMatch(text(full), /parcial/i);
});

test('garantias: moedas separadas, sem valor fora do total e o que venceu dito uma vez só', () => {
  const [F1, F2, F3] = ['f1', 'f2', 'f3'].map((tail) => `00000000-0000-4000-8000-0000000000${tail}`);
  const own = { ...structure, operations: structure.operations.map((row, i) => ({ ...row, facility_id: [F1, F2, F3][i] })) };
  const held = (over) => ({ title: 'Aval', kind_label: 'Aval ou fiança', currency: 'BRL', amount: '1000000.00', ends_on: null, facility_ids: [F1], ends_before: [], attention: 'no_end', ...over });
  const panel = { status: 'available', unlinked: 1, items: [held({ title: 'Recebíveis', attention: 'expired', ends_on: '2026-04-30' }), held({ title: 'Carta', currency: 'USD', amount: '200000.10', attention: 'ends_before_debt', ends_on: '2026-08-28', facility_ids: [F1, F3], ends_before: [F3] }),
    held({ title: 'Longe', attention: 'ends_before_debt', ends_on: '2026-08-29', ends_before: [F1] }), held({ amount: null })] };
  const overdue = { on: '2026-04-30', group: 'contract', kind: 'guarantee', title: 'Recebíveis', entity: 'Alfa', overdue: true, record: null, href: '/finance/portfolio.html#garantias' };
  const report = buildExecutiveReport({ ...empty, structure: own, guarantees: panel, calendar: { ...empty.calendar, items: [overdue, { ...overdue, title: 'Outra' }] } });
  const part = section(report, 'garantias');
  assert.deepEqual(part.metrics[0].items.map((row) => [row.label, row.hint]), [['Comprometido em BRL', '2 garantias'], ['Comprometido em USD', '1 garantia']]);
  assert.match(part.metrics[0].items[0].value, money('R$ 2.000.000,00'));
  assert.deepEqual(part.tables[0].rows.map((row) => [row.title, row.debt, row.until]), [['Recebíveis', 'Giro Alfa', '30/04/2026'], ['Carta', 'Giro Alfa e Dólar Gama', '28/08/2026'], ['Longe', 'Giro Alfa', '29/08/2026'], ['Aval', 'Giro Alfa', 'Sem data de término']]);
  assert.equal(part.tables[0].rows[3].amount, 'Não informado');
  assert.match(text(part), /1 garantia não tem operação nem contrato/);
  assert.match(text(part), /1 garantia sem valor registrado fora do total/);
  assert.match(text(part), /1 operação sem garantia registrada aqui\. Falta de registro não quer dizer/);
  // Fora da janela de 90 dias não pede atenção; a vencida sai pela seção de garantias ou pela de vencimentos, nunca pelas duas.
  assert.deepEqual(report.attention.filter((row) => row.section === 'garantias').map((row) => row.text), ['Recebíveis: venceu em 30/04/2026 e continua ativa no cadastro. Confira se foi renovada ou liberada.', 'Carta: termina em 28/08/2026, antes de Dólar Gama (15/10/2027). O contrato diz se ela precisa ser renovada.']);
  const named = (keys) => reportView(report, keys).attention.filter((row) => /Recebíveis/.test(row.text)).map((row) => row.section);
  assert.deepEqual([named(['garantias', 'vencimentos']), named(['vencimentos']), named(['garantias'])], [['garantias'], ['vencimentos'], ['garantias']]);
  assert.equal(reportView(report, ['garantias', 'vencimentos']).attention.filter((row) => /Outra/.test(row.text)).length, 1);
  assert.doesNotMatch(JSON.stringify([part, report.attention]), /suficiente para|descobert|undefined|null,"text/);
});

test('API: garantias do recorte entram no relatório; leitura que falha é dita', async () => {
  const ops = section(await call(), 'garantias');
  assert.equal(ops.state, 'empty');
  h.state.failTable = 'fin_guarantees';
  assert.equal(section(await call(), 'garantias').state, 'unread');
});

test('vencimentos: operação que termina em 90 dias sai com o valor e o que há registrado para substituí-la', () => {
  const ending = (over) => ({ facility_id: ID, operation: 'Giro Alfa', legal_entity_id: ID, entity: 'Alfa', place: null, contract_id: ID, currency: 'BRL', maturity_on: '2026-07-15', outstanding: '4200000.00', balance_state: 'known', last_principal: '4200000.00', limit: null, state: 'none', request: null, ...over });
  const endings = [ending(), ending({ operation: 'Linha do grupo', place: 'no nível do grupo', entity: 'Nível de grupo', outstanding: null, last_principal: null, balance_state: 'missing', state: 'request', request: { id: ID, title: 'Nova linha', status: 'comparing' } }), ending({ operation: 'Já trocada', state: 'request', request: { id: ID, title: 'X', status: 'contracted' } })];
  const report = buildExecutiveReport({ ...empty, group: false, endings });
  const lines = report.attention.filter((row) => row.section === 'vencimentos').map((row) => [row.tone, row.text.replace(/\u00a0/g, ' ')]);
  assert.deepEqual(lines, [['warning', 'Giro Alfa: o saldo inteiro, R$ 4.200.000,00, vence em 15/07/2026. Nenhuma renovação nem solicitação registrada a partir do contrato.'],
    ['info', 'Linha do grupo, no nível do grupo: termina em 15/07/2026, sem saldo registrado. Solicitação em avaliação.']]);
  const table = section(report, 'vencimentos').tables.find((row) => /terminam em 90 dias/.test(row.title));
  assert.deepEqual(table.rows.map((row) => [row.operation, row.owed.replace(/\u00a0/g, ' '), row.state]), [['Giro Alfa', 'R$ 4.200.000,00', 'Nada registrado'], ['Linha do grupo, no nível do grupo', 'Não informado', 'Solicitação em avaliação'], ['Já trocada', 'R$ 4.200.000,00', 'Solicitação já contratada']]);
  assert.match(table.note, /Quitar com o próprio caixa não aparece aqui/);
  assert.match(text(section(buildExecutiveReport({ ...empty, endings: [] }), 'vencimentos')), /Nenhuma operação com vencimento registrado termina nos próximos 90 dias\./);
  assert.match(text(section(buildExecutiveReport(empty), 'vencimentos')), /Não foi possível ler quais operações terminam em 90 dias\./);
});

test('dívida vencida ou já substituída que continua ativa pede confirmação uma vez só, sem afirmar quitação', () => {
  const row = { facility_id: ID, operation: 'Giro Alfa', legal_entity_id: ID, entity: 'Alfa', place: null, contract_id: ID, currency: 'BRL', maturity_on: '2026-07-15', outstanding: '4200000.00', balance_as_of: '2026-05-01', balance_state: 'known' };
  const leftovers = [{ ...row, reason: 'replaced', since: '2026-05-20', matured: false, shared: false, successor: { facility_id: 'x', operation: 'Crédito novo', starts_on: '2026-05-20' }, request: null }];
  const report = buildExecutiveReport({ ...empty, group: false, leftovers, endings: [{ ...row, last_principal: '4200000.00', limit: null, state: 'none', request: null }] });
  assert.deepEqual(report.attention.filter((line) => /Giro Alfa/.test(line.text)).map((line) => [line.section, line.tone, line.text.replace(/\u00a0/g, ' ')]),
    [['divida', 'warning', 'Giro Alfa: foi substituída por Crédito novo em 20/05/2026 e continua ativa, com R$ 4.200.000,00 de saldo em 01/05/2026. Falta confirmar se foi quitada por inteiro.']]);
  assert.doesNotMatch(text(section(report, 'vencimentos')), /Não foi possível verificar/);
  // O contrato dela, que também terminou, é dito na mesma linha. A linha dele só aparece quando a seção da dívida não está à vista.
  const ENDED = '00000000-0000-4000-8000-0000000000e1';
  const calendar = { status: 'available', items: [{ kind: 'contract_end', group: 'contract', overdue: true, on: '2026-05-21', title: 'Giro Alfa', entity: ID, record: `contrato:${ID}` }, { kind: 'contract_end', group: 'contract', overdue: true, on: '2026-05-22', title: 'Outro', entity: ID, record: `contrato:${ENDED}` }] };
  const both = buildExecutiveReport({ ...empty, group: false, leftovers, calendar: { ...empty.calendar, ...calendar } }).attention.filter((line) => /Giro Alfa|Outro/.test(line.text));
  assert.deepEqual(both.map((line) => [line.section, line.unless ?? null]), [['divida', null], ['vencimentos', 'divida'], ['vencimentos', null]]);
  assert.match(both[0].text, /se foi quitada por inteiro; o contrato, que terminou em 21\/05\/2026, continua aberto\.$/);
  assert.match(text(section(buildExecutiveReport(empty), 'vencimentos')), /Não foi possível verificar se há dívida vencida ou já substituída que continua ativa\./);
});

test('atenção: cada assunto uma vez, na ordem de leitura, com as cláusulas paradas no mesmo passo juntas', () => {
  const plain = (rows) => rows.map((row) => [row.section, row.text.replace(/\u00a0/g, ' ')]);
  const late = (title, due_on, over) => clause({ title, due_on, late: true, step: 'measure', last: null, period_id: ID, ...over });
  const four = [late('Liquidez', '2026-05-10'), late('Cobertura', '2026-04-30'), late('Alavancagem', '2026-05-20'), late('Balanço auditado', '2026-05-15', { step: 'deliver', metric: null })];
  const say = (items, over = {}) => buildExecutiveReport({ ...empty, group: false, board: { items, outside: 0, late: items.length }, ...over }).attention;
  const [together, alone] = say(four);
  assert.equal(together.text, '3 cláusulas com o prazo vencido e sem a medição do período: Cobertura (30/04/2026), Liquidez (10/05/2026) e Alavancagem (20/05/2026).');
  assert.deepEqual([together.tone, together.href], ['warning', '/finance/covenants.html']);
  assert.match(alone.text, /^Balanço auditado: prazo de 15\/05\/2026 vencido\. Falta a evidência de entrega/);
  // Duas ainda cabem uma a uma, cada uma com o próprio link; a sexta em diante é contada, não some.
  assert.equal(say(four.slice(0, 2)).length, 2);
  assert.match(say(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => late(name, '2026-05-10')))[0].text, /^7 cláusulas .*E \(10\/05\/2026\) e mais 2\.$/);
  // Cláusula do grupo no relatório de uma empresa continua dizendo onde está.
  assert.match(say(four.slice(0, 2), { boardAbove: { items: [late('Do grupo', '2026-05-01')], outside: 0, late: 1 } })[0].text, /Do grupo \(01\/05\/2026, no nível do grupo\)/);

  // Dívida que termina: o aviso prévio do contrato dela vai na mesma linha, e ela vem antes das medições.
  const row = { operation: 'Giro Beta', legal_entity_id: ID, entity: 'Alfa', place: null, contract_id: ID, currency: 'BRL', maturity_on: '2026-07-15', outstanding: '4200000.00', balance_state: 'known', last_principal: '4200000.00', limit: null, state: 'none', request: null, facility_id: other('b1') };
  const dates = [{ kind: 'notice', group: 'contract', overdue: true, on: '2026-05-16', title: 'Contrato Beta', entity: ID, record: `contrato:${ID}` }, { kind: 'notice', group: 'contract', overdue: true, on: '2026-05-18', title: 'Contrato Gama', entity: ID, record: `contrato:${other('b2')}` }];
  const lines = plain(say(four, { endings: [row], calendar: { ...empty.calendar, items: dates } }));
  assert.deepEqual(lines.map(([key]) => key), ['vencimentos', 'covenants', 'covenants', 'vencimentos']);
  assert.match(lines[0][1], /^Giro Beta: .*O aviso prévio do contrato venceu em 16\/05\/2026\.$/);
  assert.match(lines[3][1], /^Aviso prévio de Contrato Gama: a data era 18\/05\/2026\.$/);
});

test('dívida registrada diz quanto do total ainda depende de confirmar quitação; operação fora do total não conta', () => {
  const [F1, F2, F3] = ['f1', 'f2', 'f3'].map(other);
  const own = { ...structure, operations: structure.operations.map((row, i) => ({ ...row, facility_id: [F1, F2, F3][i] })) };
  const left = (facility_id, outstanding) => ({ facility_id, operation: 'Giro', reason: 'matured', maturity_on: '2026-05-01', balance_as_of: '2026-04-01', balance_state: 'known', outstanding, currency: 'BRL', place: null });
  const hint = (leftovers) => buildExecutiveReport({ ...empty, structure: own, leftovers }).headline.find((row) => row.section === 'divida').hint.replace(/\u00a0/g, ' ');
  const known = own.operations.find((row) => row.outstanding !== null);
  assert.match(hint([left(known.facility_id, known.outstanding), left(other('f9'), '999.00')]), /inclui .+ de 1 operação vencida ou substituída, a confirmar$/);
  for (const none of [[], null, [left(other('f9'), '999.00')]]) assert.doesNotMatch(hint(none), /inclui/);
});

test('dívida que parece registrada duas vezes: o topo diz quanto pode contar em dobro, e a segunda não cobra prazo nem quitação', () => {
  const [F1, F2, F3] = ['f1', 'f2', 'f3'].map(other), own = { ...structure, operations: structure.operations.map((row, i) => ({ ...row, facility_id: [F1, F2, F3][i] })) };
  const twin = own.operations.find((row) => row.outstanding !== null && Number(row.outstanding)), first = own.operations.find((row) => row !== twin);
  const row = { facility_id: twin.facility_id, operation: twin.operation, legal_entity_id: ID, entity: 'Alfa', place: null, contract_id: null, currency: twin.currency, maturity_on: '2026-07-15', outstanding: twin.outstanding, balance_as_of: '2026-05-01', balance_state: 'known' };
  const read = (repeated, over = {}) => buildExecutiveReport({ ...empty, structure: { ...own, repeated }, leftovers: [], endings: [{ ...row, last_principal: null, limit: null, state: 'none', request: null }], ...over });
  const pair = [{ facility_id: twin.facility_id, first: { facility_id: first.facility_id, operation: first.operation } }], out = read(pair);
  assert.match(out.headline.find((item) => item.section === 'divida').hint, / podem contar em dobro: 1 operação parece repetida$/);
  const own2 = out.attention.filter((line) => line.record === `operacao:${twin.facility_id}`);
  assert.equal(own2.length, 1, 'um assunto só: o vencimento dela espera saber se é a mesma dívida');
  assert.match(own2[0].text, new RegExp(`^${twin.operation} parece registrada duas vezes, a outra como “${first.operation}”\\. Se for a mesma dívida, .+ contam duas vezes no total\\.$`));
  assert.ok(!read(pair, { leftovers: [{ ...row, reason: 'matured', since: '2026-05-20', successor: null, shared: false }] }).attention.some((line) => /Falta confirmar se foi quitada/.test(line.text)));
  for (const none of [[], null, undefined]) assert.doesNotMatch(JSON.stringify(read(none)), /em dobro|duas vezes/);
});

test('atenção: propostas da substituição são contadas, e leitura que falhou é dita', () => {
  const said = (request) => buildExecutiveReport({ ...empty, endings: [{ facility_id: ID, operation: 'Ponte', entity: 'Alfa', legal_entity_id: ID, place: null, maturity_on: '2026-07-15', currency: 'BRL', outstanding: '4200000.00', balance_state: 'known', last_principal: null, state: 'request', request: { id: ID, title: 'Nova', ...request } }] }).attention[0].text;
  assert.match(said({ status: 'comparing', offers: { received: 2, reviewing: 0, late: [], expired: 0, unknown: 0, standing: 2 } }), /Solicitação em avaliação, com 2 propostas recebidas\.$/);
  assert.match(said({ status: 'comparing', offers: { received: 1, reviewing: 0, late: [], expired: 1, unknown: 0, standing: 0 } }), /Solicitação em avaliação; a validade da proposta venceu\.$/);
  assert.match(said({ status: 'comparing', offers: null }), /As propostas recebidas não puderam ser lidas agora\.$/);
});

test('API: a operação da empresa e a do grupo que terminam em 90 dias entram com o lugar delas; a de outra empresa não', async () => {
  const soon = new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10);
  for (const row of h.state.facilities) row.maturity_on = soon;
  h.state.facilities[1].legal_entity_id = h.OTHER_ENT;
  h.state.facilities[2].legal_entity_id = null;
  h.state.contracts = [{ id: h.CONTRACT, status: 'active' }, { id: h.CONTRACT2, status: 'active' }];
  const rows = section(await call(), 'vencimentos').tables.find((row) => /terminam em 90 dias/.test(row.title)).rows;
  assert.deepEqual(rows.map((row) => [row.operation, row.state]).sort(), [['Capital de giro Alfa', 'Nada registrado'], ['Financiamento prefixado, no nível do grupo', 'Sem contrato vinculado']]);
  h.state.failTable = 'fin_events?select=id,entity_id';
  assert.match(JSON.stringify(section(await call(), 'vencimentos')), /Não foi possível ler"/, 'solicitação que não foi lida não é "nada registrado"');
});
