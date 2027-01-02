import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/economic-twin/structure (ARA-58): escopo, grupo, seções independentes e corte passado. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const url = `/api/finance/economic-twin/structure?${new URLSearchParams({ organization_id: h.ORG, ...params })}`;
  const req = Object.assign(Readable.from([]), { method, url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/structure', h.deps);
  return res.payload;
}

test('entidade: composição, escada, covenants e custos sob organização e entidade, sem escrita', async () => {
  h.state.payments = [{ id: 'p1', facility_id: h.FAC_CDI, entry_kind: 'payment', competence: `${h.TODAY.slice(0, 7)}-01`, paid_on: h.TODAY, currency: 'BRL', principal_amount: '1000.00', interest_amount: '250.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'unverified' }];
  h.state.periods = [{ obligation_id: 'o1', title: 'Alavancagem', legal_entity_id: h.ENT, contract_id: h.CONTRACT, period_end: '2026-09-30', due_on: '2026-10-31', facts: { status: 'awaiting_data', operator: 'le', threshold: '3.5' } }];
  const out = await call({ legal_entity_id: h.ENT });
  assert.equal(out.scope, 'entity');
  assert.equal(out.structure.status, 'available');
  assert.equal(out.structure.by_currency[0].outstanding, '4000000.00');
  assert.deepEqual(out.structure.by_currency[0].dimensions.institution.map((i) => [i.label, i.outstanding]), [['Banco Sintético Alfa', '3000000.00'], ['Banco Sintético Beta', '1000000.00']]);
  assert.equal(out.structure.by_currency[0].dimensions.entity, undefined);
  assert.equal(out.structure.operations.find((o) => o.facility_id === h.FAC_CDI).contract_version, 1);
  assert.equal(out.covenants.counts.awaiting_data, 1);
  const [brl] = out.costs.by_currency;
  assert.equal(brl.components.interest.total, '250.00');
  assert.equal(brl.components.monetary_correction.total, null, 'componente não informado não é zero');
  assert.equal(brl.cost_complete, false);
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.every((e) => e.url.includes(`organization_id=eq.${h.ORG}`) || e.url.includes('fin_organizations')));
});

test('duas operações ativas que parecem a mesma dívida voltam em par; em corte passado, a leitura não afirma nada', async () => {
  assert.deepEqual((await call({ legal_entity_id: h.ENT })).structure.repeated, []);
  const first = h.state.facilities.find((row) => row.id === h.FAC_CDI), twin = { ...first, id: '00000000-0000-4000-8000-0000000000aa', principal_amount: '5000.00', created_at: '2026-12-20T10:00:00Z' };
  Object.assign(first, { principal_amount: '5000.00', created_at: '2026-01-01T10:00:00Z' });
  h.state.facilities.push(twin);
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.structure.repeated, [{ facility_id: twin.id, first: { facility_id: first.id, operation: first.name } }]);
  assert.equal(out.structure.operations.filter((row) => [twin.id, first.id].includes(row.facility_id)).length, 2, 'nenhuma sai da leitura sozinha');
  assert.equal((await call({ legal_entity_id: h.ENT, as_of: '2026-12-22' })).structure.repeated, null);
});

test('grupo: soma as entidades visíveis e a operação sem entidade aparece no nível de grupo', async () => {
  h.state.facilities[1].legal_entity_id = h.OTHER_ENT;
  h.state.facilities[2].legal_entity_id = null;
  const out = await call();
  assert.equal(out.scope, 'group');
  const [brl] = out.structure.by_currency;
  assert.equal(brl.outstanding, '4000000.00');
  assert.deepEqual(brl.dimensions.entity.map((e) => [e.label, e.outstanding]), [['Empresa Sintética', '2500000.00'], ['Outra Entidade Sintética', '1000000.00'], ['Nível de grupo', '500000.00']]);
  assert.ok(out.structure.limitations.some((l) => /Não é consolidação contábil/.test(l)));
});

test('entidade: a dívida no nível do grupo é dita à parte, no mesmo corte, e não entra em nenhum total', async () => {
  const before = await call({ legal_entity_id: h.ENT });
  assert.equal(before.structure.group_level, null, 'sem operação do grupo não há aviso');
  h.state.facilities[2].legal_entity_id = null;
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.structure.group_level, { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '500000.00' }] });
  assert.equal(out.structure.by_currency[0].outstanding, '3500000.00');
  assert.ok(out.structure.operations.every((o) => o.entity !== 'Nível de grupo'));
  // Na visão do grupo ela já está dentro: não há aviso.
  assert.equal((await call()).structure.group_level, null);
});

test('entidade: a dívida das unidades dela é dita à parte, com o nome da unidade, e a unidade lida sozinha não repete o aviso', async () => {
  const unit = '00000000-0000-4000-8000-0000000000e8', before = await call({ legal_entity_id: h.ENT });
  assert.equal(before.structure.unit_level, null, 'empresa sem unidade não tem aviso');
  h.state.entities.push({ id: unit, legal_name: 'Filial Campinas', short_name: 'Campinas', kind: 'business_unit', parent_id: h.ENT });
  assert.equal((await call({ legal_entity_id: h.ENT })).structure.unit_level, null, 'unidade sem dívida não tem aviso');
  h.state.facilities[2].legal_entity_id = unit;
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.structure.unit_level, { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '500000.00' }], entity: h.ENT, units: [{ id: unit, name: 'Campinas' }] });
  assert.equal(out.structure.by_currency[0].outstanding, '3500000.00');
  assert.equal(out.structure.group_level, null);
  const own = await call({ legal_entity_id: unit });
  assert.equal(own.structure.by_currency[0].outstanding, '500000.00');
  assert.equal(own.structure.unit_level, null);
  // Na visão do grupo ela já está somada: não há aviso.
  assert.equal((await call()).structure.unit_level, null);
});

test('falha de uma seção não apaga as outras nem vira vazio', async () => {
  h.state.failTable = 'fin_obligation_monitor';
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.covenants, { status: 'unavailable', reason: 'source_unavailable' });
  assert.equal(out.structure.status, 'available');
  h.reset(); h.installFetch(); h.state.failTable = 'fin_facility_repayments';
  const noSchedule = await call({ legal_entity_id: h.ENT });
  assert.equal(noSchedule.structure.ladder_status, 'source_unavailable');
  assert.equal(noSchedule.structure.by_currency[0].ladder, null);
  h.reset(); h.installFetch(); h.state.failTable = 'fin_facility_payments';
  assert.equal((await call({ legal_entity_id: h.ENT })).costs.status, 'unavailable');
});

test('corte passado: composição no corte; escada e covenants não são prováveis', async () => {
  const out = await call({ legal_entity_id: h.ENT, as_of: '2026-10-31' });
  assert.equal(out.structure.by_currency[0].outstanding, '4000000.00');
  assert.equal(out.structure.ladder_status, 'historical_cutoff_not_provable');
  assert.equal(out.covenants.reason, 'historical_cutoff_not_provable');
  assert.equal(h.state.sent.some((e) => e.url.includes('fin_facility_repayments') || e.url.includes('fin_obligation_monitor')), false);
});

const pledge = (id, more = {}) => ({ id, legal_entity_id: h.ENT, facility_id: null, contract_id: null, kind: 'equipment', description: `Garantia ${id}`, currency: 'BRL', committed_amount: '900000.00', ends_on: null, status: 'active', ...more });

test('garantia ativa chega ligada à operação ou, sem ela, às operações do contrato; liberada não entra e a sem vínculo é contada', async () => {
  h.state.guarantees = [pledge('g1', { facility_id: h.FAC_CDI, ends_on: '2027-01-31' }), pledge('g2', { contract_id: h.CONTRACT2 }), pledge('g3'), pledge('g4', { facility_id: h.FAC_CDI, status: 'released' })];
  const { guarantees, structure } = await call({ legal_entity_id: h.ENT });
  assert.equal(guarantees.status, 'available');
  assert.deepEqual(guarantees.items.map((g) => [g.id, g.basis, g.facility_ids, g.attention]), [
    ['g1', 'operation', [h.FAC_CDI], 'ends_before_debt'], ['g2', 'contract', [h.FAC_CDI2], 'no_end']]);
  assert.equal(guarantees.unlinked, 1);
  // O valor da garantia não mexe no saldo da dívida.
  assert.equal(structure.by_currency[0].outstanding, '4000000.00');
  assert.equal(h.state.writes, 0);
});

test('garantias não lidas são ditas como não lidas; corte passado não as prova', async () => {
  h.state.failTable = 'fin_guarantees';
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.guarantees, { status: 'unavailable', reason: 'source_unavailable' });
  assert.equal(out.structure.status, 'available');
  h.reset(); h.installFetch();
  assert.deepEqual((await call({ legal_entity_id: h.ENT, as_of: '2026-10-31' })).guarantees, { status: 'unavailable', reason: 'historical_cutoff_not_provable' });
  assert.equal(h.state.sent.some((e) => e.url.includes('fin_guarantees')), false);
});

test('escopo inválido é recusado antes de qualquer leitura de carteira', async () => {
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
  await assert.rejects(call({ legal_entity_id: 'x' }), (e) => e.status === 400);
  await assert.rejects(call({ as_of: '2999-01-01' }), (e) => e.status === 400);
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
  assert.equal(h.state.sent.some((e) => e.url.includes('fin_facilities')), false);
});

test('vizinhança do CDI só percorre operações autorizadas e não grava', async () => {
  const params = { legal_entity_id: h.ENT, focus: 'indexer:cdi' };
  const { graph } = await call(params);
  assert.deepEqual(graph.neighbors.map(n => n.node.id), [h.FAC_CDI, h.FAC_CDI2]);
  const back = await call({ ...params, focus: graph.neighbors[0].node.key, relation: 'indexer' });
  assert.deepEqual(back.graph.neighbors.map(n => n.node.key), [params.focus]);
  assert.equal(h.state.writes, 0);
});

test('foco não amplia escopo nem aceita filtro arbitrário', async () => {
  const focus = 'indexer:cdi';
  for (const [params, status] of [
    [{ focus, legal_entity_id: '00000000-0000-4000-8000-00000000dead' }, 404],
    [{ focus: 'operation:unavailable' }, 404], [{ focus, relation: 'constructor' }, 400],
    [{ focus, offset: '-1' }, 400], [{ focus, offset: '10001' }, 400]
  ]) await assert.rejects(call(params), e => e.status === status);
});

test('forma de amortizar vem do cadastro ou, sem ela, dos termos do contrato; o cadastro prevalece', async () => {
  const operation = async () => (await call({ legal_entity_id: h.ENT })).structure.operations.find((o) => o.facility_id === h.FAC_CDI);
  const facility = h.state.facilities.find((f) => f.id === h.FAC_CDI), version = h.state.versions.find((v) => v.contract_id === h.CONTRACT);
  const unknown = await operation();
  assert.deepEqual([unknown.schedule_state, unknown.maturity_only], ['missing', true], 'sem forma declarada não se presume pagamento único');
  version.terms = { ...h.TERMS, amortization: 'bullet' };
  assert.equal((await operation()).maturity_only, false);
  facility.amortization = 'price';
  assert.equal((await operation()).maturity_only, true);
});

test('operações que terminam em 90 dias vêm com a solicitação aberta a partir do contrato, para todas as empresas que a pessoa lê', async () => {
  const soon = new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10), rfq = '00000000-0000-4000-8000-0000000000b7';
  h.state.facilities[0].maturity_on = soon;
  h.state.facilities[1].maturity_on = soon;
  h.state.facilities[1].legal_entity_id = h.OTHER_ENT;
  h.state.contracts = [{ id: h.CONTRACT, status: 'active' }, { id: h.CONTRACT2, status: 'renewing' }];
  h.state.events = [{ id: 'ev1', event_type: 'rfq_created_from_contract', entity_type: 'rfq', entity_id: rfq, metadata: { contract_id: h.CONTRACT } }];
  h.state.rfqs = [{ id: rfq, title: 'Capital de giro novo', status: 'collecting', created_at: '2026-12-01T10:00:00Z', response_deadline: soon }];
  const { endings } = await call({ legal_entity_id: h.ENT });
  assert.equal(endings.status, 'available');
  assert.deepEqual(endings.items.map((row) => [row.facility_id, row.legal_entity_id, row.state, row.request?.id ?? null]).sort((a, b) => a[2].localeCompare(b[2])), [[h.FAC_CDI2, h.OTHER_ENT, 'renewing', null], [h.FAC_CDI, h.ENT, 'request', rfq]]);
  // O prazo das instituições vem junto, para dizer se ele ainda cabe antes do vencimento.
  assert.ok(h.state.sent.some((e) => /fin_rfqs\?select=[^&]*response_deadline/.test(e.url)));
  assert.deepEqual(endings.items.find((row) => row.request).request.response, { state: 'late', days: 0, deadline: soon });
  const asked = h.state.sent.find((e) => e.url.includes('event_type=eq.rfq_created_from_contract')).url;
  assert.ok(asked.includes(`organization_id=eq.${h.ORG}`) && asked.includes('entity_type=eq.rfq'));
  assert.equal(h.state.writes, 0);
  // As propostas recebidas vêm pela versão atual de cada uma; a registrada pela empresa só conta depois de conferida.
  const offers = async () => (await call({ legal_entity_id: h.ENT })).endings.items.find((row) => row.request).request.offers;
  assert.deepEqual(await offers(), { received: 0, reviewing: 0, late: [], unknown: 0, choice: null });
  const [P1, P2, P3] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000c10${n}`), provider = h.state.providers[0];
  h.state.proposals = [{ id: P1, rfq_id: rfq, provider_id: provider.id, current_version: 2 }];
  h.state.proposalVersions = [{ proposal_id: P1, version: 1, contracting_days: '5' }, { proposal_id: P1, version: 2, contracting_days: '45' }];
  h.state.externalProposals = [{ id: P2, rfq_id: rfq, provider_name: 'Banco Externo', state: 'pending_review', document_id: null, rfq_revision_matches: true, contracting_days: '10' }, { id: P3, rfq_id: rfq, provider_name: 'Banco Conferido', state: 'reviewed', document_id: null, rfq_revision_matches: true, contracting_days: null }];
  const late = new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + 45 * 86400000).toISOString().slice(0, 10);
  assert.deepEqual(await offers(), { received: 2, reviewing: 1, late: [{ provider: provider.name, days: 45, available_on: late }], unknown: 1, choice: null });
  const proposalsAsked = h.state.sent.findLast((e) => e.url.includes('fin_proposals?select=')).url;
  assert.ok(proposalsAsked.includes(`buyer_organization_id=eq.${h.ORG}`) && proposalsAsked.includes('status=in.(submitted,revised)'));
  h.state.rfqs[0].status = 'decided';
  h.state.decisions = [{ id: 'd1', rfq_id: rfq, proposal_id: P1, external_proposal_id: null, decided_at: `${h.TODAY}T12:00:00Z` }];
  assert.deepEqual((await offers()).choice, { provider: provider.name, available_on: late, late: true });
  // A validade vem da versão atual: a da anterior não conta, e a que não foi informada não é dada como vencida.
  h.state.proposalVersions = [{ proposal_id: P1, version: 1, contracting_days: '5', valid_until: '2099-01-01' }, { proposal_id: P1, version: 2, contracting_days: '5', valid_until: '2020-01-02' }];
  h.state.rfqs[0].status = 'comparing';
  assert.deepEqual([(await offers()).expired, (await offers()).standing], [1, 1]);
  assert.ok(['fin_proposal_versions?', 'fin_external_proposal_current?'].every((table) => /valid_until:terms->>valid_until/.test(decodeURIComponent(h.state.sent.findLast((e) => e.url.includes(table)).url))));
  // A proposta que não pôde ser lida é dita; o resto da leitura continua.
  h.state.failTable = 'fin_proposals?select=';
  assert.equal(await offers(), null);
  h.state.failTable = null;
  // Uma leitura que falha não vira "nada registrado", e a lista que falha não vira lista vazia.
  h.state.failTable = 'fin_rfqs?select=id,title,status';
  assert.equal((await call()).endings.items.find((row) => row.facility_id === h.FAC_CDI).state, 'unread');
  h.state.failTable = 'fin_facilities?select=id,name,kind,legal_entity_id';
  assert.equal((await call()).endings.status, 'unavailable');
});

test('dívida vencida ou já substituída que continua ativa vem com a substituta; saldo confirmado depois encerra o aviso', async () => {
  const shift = (days) => new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10), rfq = '00000000-0000-4000-8000-0000000000b8', signed = '00000000-0000-4000-8000-0000000000b9';
  const [cdi, second, pre] = h.state.facilities;
  Object.assign(cdi, { maturity_on: shift(300) });
  Object.assign(second, { maturity_on: shift(-3), contract_id: null, legal_entity_id: h.OTHER_ENT });
  Object.assign(pre, { name: 'Crédito novo', contract_id: signed, starts_on: shift(-2), maturity_on: shift(700) });
  h.state.events = [{ id: 'ev1', event_type: 'rfq_created_from_contract', entity_type: 'rfq', entity_id: rfq, metadata: { contract_id: cdi.contract_id } }];
  h.state.rfqs = [{ id: rfq, title: 'Troca do CDI', status: 'contracted', created_at: '2026-12-01T10:00:00Z' }];
  h.state.decisions = [{ id: 'd1', rfq_id: rfq }];
  h.state.contracts = [{ id: cdi.contract_id, status: 'active' }, { id: signed, decision_id: 'd1', starts_on: shift(-2), status: 'active' }];
  h.state.balances = [{ facility_id: cdi.id, as_of: shift(-10), recorded_at: `${shift(-10)}T10:00:00Z`, outstanding_amount: '2500000.00' }, { facility_id: second.id, as_of: shift(-20), recorded_at: `${shift(-20)}T10:00:00Z`, outstanding_amount: '900.00' }];
  const { leftovers } = await call({ legal_entity_id: h.ENT });
  assert.equal(leftovers.status, 'available');
  assert.deepEqual(leftovers.items.map((row) => [row.facility_id, row.reason, row.since, row.outstanding, row.successor?.facility_id ?? null, row.request?.title ?? null]),
    [[second.id, 'matured', shift(-3), '900.00', null, null], [cdi.id, 'replaced', shift(-2), '2500000.00', pre.id, 'Troca do CDI']]);
  assert.equal(h.state.writes, 0);
  h.state.balances.push({ facility_id: cdi.id, as_of: shift(-1), recorded_at: `${shift(-1)}T10:00:00Z`, outstanding_amount: '100.00' });
  assert.deepEqual((await call()).leftovers.items.map((row) => row.facility_id), [second.id]);
  h.state.failTable = 'fin_decisions';
  const failed = await call();
  assert.equal(failed.leftovers.status, 'unavailable', 'leitura que falha não vira "nenhuma"');
  assert.equal(failed.endings.status, 'available');
});

test('data de corte passada não mostra operações que terminam: contrato e solicitação são os de hoje', async () => {
  const past = await call({ legal_entity_id: h.ENT, as_of: '2026-06-30' });
  assert.deepEqual([past.endings.items, past.leftovers.items], [null, null]);
});

test('contrato que ainda não começou: os termos já registrados contam, mesmo valendo só a partir do início', async () => {
  const facility = h.state.facilities.find((f) => f.id === h.FAC_CDI), version = h.state.versions.find((v) => v.contract_id === h.CONTRACT);
  Object.assign(facility, { starts_on: '2099-01-10', maturity_on: '2100-01-10' });
  h.state.balances = h.state.balances.filter((b) => b.facility_id !== h.FAC_CDI);
  const read = async () => { const { structure } = await call({ legal_entity_id: h.ENT }); return [structure.operations.find((o) => o.facility_id === h.FAC_CDI), structure.coverage.find((c) => c.id === 'terms')]; };
  version.effective_from = '2099-01-10';
  const [operation, terms] = await read();
  assert.deepEqual([operation.balance_state, operation.contract_version], ['not_started', version.version]);
  assert.equal(terms.missing.some((row) => row.facility_id === h.FAC_CDI), false);
  h.state.versions = h.state.versions.filter((v) => v.contract_id !== h.CONTRACT);
  assert.equal((await read())[0].contract_version, null, 'sem termos registrados, a falta continua dita');
});
