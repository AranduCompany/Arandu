import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecordAgreement } from '../../../lib/finance/record-agreement.mjs';
import { agreementHeadline, agreementLine, agreementTaskTitle, differenceText, notComparedText, sourceNote } from '../../../lib/finance/record-agreement-copy.mjs';

// Documento × contrato × cadastro (ARA-34): o que diverge, o que só falta conferir e o que não pode ser comparado.
const today = '2026-12-24';
const facility = (more = {}) => ({ id: 'f1', contract_id: 'c1', currency: 'BRL', indexer: 'cdi', spread_pct_year: '3.4000', rate_pct_year: null, principal_amount: '8000000.00', approved_limit: null, amortization: 'price', maturity_on: '2027-03-19', ...more });
const contract = (more = {}) => ({ id: 'c1', title: 'Cédula Atlas', currency: 'BRL', starts_on: '2025-03-19', ends_on: '2027-03-19', renewal_notice_days: 60, ...more });
const version = (terms, more = {}) => ({ contract_id: 'c1', version: 1, effective_from: '2025-03-19', terms, ...more });
const TERMS = { indexer: 'cdi', spread_pct_year: 3.4, currency: 'BRL', principal_amount: 8000000, amortization: 'price' };
const operation = (id = 'f1', more = {}) => ({ facility_id: id, operation: 'Capital de giro', legal_entity_id: 'e', currency: 'BRL', outstanding: '6000000.00', ...more });
const fact = (field_key, normalized_value, more = {}) => ({ extraction_id: 'x1', document_id: 'd1', field_key, normalized_value, value_state: 'present', status: 'confirmed', unit: null, currency: null, page: 1, ...more });
const reading = (more = {}) => ({ id: 'x1', document_id: 'd1', document_version: 1, schema_key: 'contract_terms', created_at: '2026-12-01T10:00:00Z', ...more });
const build = (more = {}) => buildRecordAgreement({ today, operations: [operation()], facilities: [facility()], contracts: [contract()], versions: [version(TERMS)],
  documents: [{ id: 'd1', title: 'Cédula assinada', entity_id: 'c1' }], extractions: [reading()], facts: [], ...more });
const item = (result, field) => result.items.find((i) => i.field === field);

test('mesmo valor escrito de formas diferentes não é divergência', () => {
  const result = build({ facts: [fact('indexer', 'CDI'), fact('spread_pct_year', 3.4, { unit: 'percent' }), fact('currency', 'BRL'), fact('amount_limit', 8000000, { currency: 'BRL' }), fact('end_date', '2027-03-19'), fact('notice_days', 60, { unit: 'days' }), fact('start_date', '2025-03-19')] });
  assert.deepEqual([result.items, result.not_compared, result.without_document, result.without_terms], [[], [], [], []]);
  assert.deepEqual([result.compared, result.agreeing], [8, 8]);
  assert.equal(agreementHeadline(result), '8 condições comparadas, todas iguais.');
});

test('contrato e cadastro diferentes: mostra os dois, mede os juros sobre o saldo e avisa que os cenários param', () => {
  const result = build({ versions: [version({ ...TERMS, spread_pct_year: 3.2 })] });
  const spread = item(result, 'spread');
  assert.deepEqual([spread.state, spread.blocks_scenarios, spread.difference.points, spread.difference.annual_effect], ['conflict', true, '0.2000', '12000.00']);
  assert.equal(agreementLine(spread), 'cadastro: 3,40% a.a.; contrato: 3,20% a.a.');
  assert.match(differenceText(spread), /^Diferença de 0,20 ponto percentual\. Sobre o saldo de R\$ 6\.000\.000,00, são R\$ 12\.000,00 de juros em 12 meses, em conta linear\. Não é valor pago a mais\.$/);
  // Prefixada e em dólar não passam pelos cenários de CDI e IPCA: diferença existe, bloqueio não.
  const fixed = build({ facilities: [facility({ indexer: 'sofr' })], versions: [version({ ...TERMS, indexer: 'sofr', spread_pct_year: 3.2 })] });
  assert.equal(item(fixed, 'spread').blocks_scenarios, false);
});

test('sem saldo registrado a diferença de juros não vira zero nem valor', () => {
  const spread = item(build({ operations: [operation('f1', { outstanding: null })], versions: [version({ ...TERMS, spread_pct_year: 3.2 })] }), 'spread');
  assert.equal(spread.difference.annual_effect, null);
  assert.match(differenceText(spread), /Sem saldo registrado, não dá para dizer quanto isso representa\./);
});

test('leitura sem confirmação nunca é divergência; vira conferência só quando mudaria alguma coisa', () => {
  const waiting = { status: 'needs_review', unit: 'percent' };
  assert.equal(item(build({ facts: [fact('spread_pct_year', 3.4, waiting)] }), 'spread'), undefined);
  const spread = item(build({ facts: [fact('spread_pct_year', 3.2, waiting)] }), 'spread');
  assert.deepEqual([spread.state, spread.difference.annual_effect], ['to_confirm', '12000.00']);
  assert.equal(agreementLine(spread), 'cadastro e contrato: 3,40% a.a.; documento (sem confirmação): 3,20% a.a.');
  assert.equal(sourceNote(spread.sources.at(-1)), 'Página 1, sem confirmação');
  // Contrato já diverge do cadastro: a leitura entra ao lado, mas a medida usa só o que foi confirmado.
  const both = item(build({ versions: [version({ ...TERMS, spread_pct_year: 3.3 })], facts: [fact('spread_pct_year', 1, waiting)] }), 'spread');
  assert.deepEqual([both.state, both.difference.points, both.sources.length], ['conflict', '0.1000', 3]);
  const confirmed = item(build({ facts: [fact('spread_pct_year', 3.2, { unit: 'percent' })] }), 'spread');
  assert.deepEqual([confirmed.state, confirmed.blocks_scenarios], ['conflict', false], 'contrato e cadastro concordam: os cenários continuam');
});

test('de cada documento vale a leitura mais nova; recusado, substituído, ausente e proposta ficam fora', () => {
  const old = [reading({ id: 'x0', created_at: '2026-11-01T10:00:00Z' }), reading()];
  assert.equal(item(build({ extractions: old, facts: [fact('spread_pct_year', 9, { extraction_id: 'x0', unit: 'percent' })] }), 'spread'), undefined);
  const second = [reading({ created_at: '2026-12-20T10:00:00Z' }), reading({ id: 'x2', document_version: 2, created_at: '2026-12-10T10:00:00Z' })];
  const result = build({ extractions: second, facts: [fact('end_date', '2027-01-01'), fact('end_date', '2027-03-18', { extraction_id: 'x2' })] });
  assert.equal(item(result, 'end').sources.at(-1).value, '2027-03-18', 'versão nova do documento vence leitura mais recente da versão antiga');
  for (const more of [{ status: 'rejected' }, { status: 'superseded' }, { value_state: 'not_provided' }]) assert.equal(item(build({ facts: [fact('end_date', '2030-01-01', more)] }), 'end'), undefined);
  assert.equal(build({ extractions: [reading({ schema_key: 'credit_proposal' })], facts: [fact('spread_pct_year', 1, { unit: 'percent' })] }).items.length, 0);
});

test('data e aviso prévio medem dias; a ordem começa pelo que diverge', () => {
  const result = build({ facts: [fact('end_date', '2027-03-18'), fact('notice_days', 90, { unit: 'days', status: 'extracted' })] });
  assert.deepEqual(result.items.map((i) => [i.field, i.state, i.difference.days]), [['end', 'conflict', 1], ['notice', 'to_confirm', 30]]);
  assert.equal(differenceText(result.items[0]), 'Diferença de 1 dia.');
  assert.equal(agreementLine(result.items[0]), 'cadastro e contrato: 19/03/2027; documento: 18/03/2027');
  assert.equal(agreementHeadline(result), `${result.compared} condições comparadas: 1 não concorda e 1 depende de conferir a leitura do documento.`);
});

test('valor do documento concorda com o limite ou com o valor contratado; só diverge quando não bate com nenhum', () => {
  const both = { facilities: [facility({ approved_limit: '10000000.00' })], versions: [version({ ...TERMS, limit_amount: 10000000 })] };
  const amount = (value, more = {}) => build({ ...both, facts: [fact('amount_limit', value, { currency: 'BRL', ...more })] });
  assert.equal(amount(8000000).items.length + amount(10000000).items.length, 0);
  assert.deepEqual([item(amount(9000000), 'limit').difference, item(amount(9000000), 'principal')], [{ amount: '1000000.00' }, undefined]);
  const usd = amount(9000000, { currency: 'USD' });
  assert.deepEqual([usd.items.length, usd.not_compared[0].reason], [0, 'currency']);
});

test('o que não dá para comparar é declarado: unidade, período e contrato com mais de uma operação', () => {
  const unit = build({ facts: [fact('spread_pct_year', 0.3, { unit: 'percent_per_month' })] });
  assert.deepEqual([unit.items.length, unit.not_compared.map((r) => r.reason)], [0, ['unit']]);
  assert.match(notComparedText(unit.not_compared[0]), /Cédula Atlas, spread: o documento traz o valor em outra unidade/);
  const period = build({ facilities: [facility({ indexer: 'pre', spread_pct_year: null, rate_pct_year: '12.6825' })], versions: [version({ indexer: 'pre', currency: 'BRL', rate_pct_month: 1 })] });
  assert.deepEqual([period.items.length, period.not_compared.map((r) => r.reason)], [0, ['period']]);
  const shared = build({ operations: [operation(), operation('f2')], facilities: [facility(), facility({ id: 'f2', spread_pct_year: '9.0000' })], facts: [fact('end_date', '2027-03-18')] });
  assert.deepEqual([shared.not_compared.map((r) => [r.reason, r.operations]), shared.items.map((i) => [i.field, i.facility_id])], [[['shared', 2]], [['end', null]]]);
});

test('documento não lido é diferente de contrato sem documento; operação encerrada não entra', () => {
  const failed = build({ documents: null, extractions: null, facts: null });
  assert.deepEqual([failed.documents_read, failed.without_document.length], [false, 0]);
  assert.ok(failed.compared > 0, 'contrato × cadastro continua');
  assert.deepEqual(build({ extractions: [] }).without_document.map((r) => r.contract), ['Cédula Atlas']);
  assert.equal(build({ versions: [] }).without_terms.length, 1);
  const closed = build({ operations: [] });
  assert.deepEqual([closed.compared, agreementHeadline(closed)], [0, 'Nenhuma condição aparece em mais de um registro. Ainda não há o que comparar.']);
});

test('termos valem a partir da vigência: versão futura não cria divergência hoje', () => {
  const result = build({ versions: [version(TERMS), version({ ...TERMS, spread_pct_year: 5 }, { version: 2, effective_from: '2027-01-01' })] });
  assert.equal(result.items.length, 0);
});

test('título da tarefa cabe no limite do banco', () => {
  assert.equal(agreementTaskTitle({ label: 'Spread', contract: 'Cédula Atlas' }), 'Conferir spread no documento: Cédula Atlas');
  assert.equal(agreementTaskTitle({ label: 'Spread', contract: 'x'.repeat(200) }).length, 200);
});

test('instituição: contrato de outra contraparte aparece pelo nome, também quando várias operações usam o mesmo contrato', () => {
  const providerNames = new Map([['pa', 'Banco Alfa'], ['pb', 'Banco Beta']]);
  const one = build({ facilities: [facility({ provider_id: 'pa' })], contracts: [contract({ provider_id: 'pb' })], providerNames });
  const found = item(one, 'institution');
  assert.deepEqual([found.state, found.blocks_scenarios, found.difference], ['conflict', false, null]);
  assert.equal(agreementLine(found), 'cadastro: Banco Alfa; contrato: Banco Beta');
  // Nome que não foi lido não vira identificador na tela.
  assert.equal(agreementLine(item(build({ facilities: [facility({ provider_id: 'pa' })], contracts: [contract({ provider_id: 'pc' })], providerNames }), 'institution')), 'cadastro: Banco Alfa; contrato: Instituição não consultada');
  const shared = build({ operations: [operation(), operation('f2', { operation: 'Segunda' })], facilities: [facility({ provider_id: 'pb' }), facility({ id: 'f2', provider_id: 'pa' })], contracts: [contract({ provider_id: 'pb' })], providerNames });
  assert.deepEqual(shared.items.filter((i) => i.field === 'institution').map((i) => [i.facility_id, i.operation]), [['f2', 'Segunda']]);
  assert.deepEqual(shared.links.map((l) => [l.facility_id, l.shared, l.agreed]), [['f1', true, ['institution']], ['f2', true, []]]);
});

test('links dizem em que condições cadastro e contrato concordam; leitura sem confirmação não conta como prova', () => {
  const [link] = build().links;
  assert.deepEqual([link.facility_id, link.contract_id, link.shared, link.has_terms], ['f1', 'c1', false, true]);
  assert.deepEqual(link.agreed, ['indexer', 'spread', 'currency', 'principal', 'amortization', 'end']);
  assert.equal(build({ versions: [version({ ...TERMS, indexer: 'ipca' })] }).links[0].agreed.includes('indexer'), false);
  const bare = build({ versions: [], facts: [fact('indexer', 'CDI', { status: 'extracted' })] }).links[0];
  assert.deepEqual([bare.has_terms, bare.agreed.includes('indexer')], [false, false]);
  assert.equal(build({ versions: [], facts: [fact('indexer', 'CDI')] }).links[0].agreed.includes('indexer'), true);
});
