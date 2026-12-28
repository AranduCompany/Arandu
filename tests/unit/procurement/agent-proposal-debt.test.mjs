import test from 'node:test';
import assert from 'node:assert/strict';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { INVESTIGATION_TOOLS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { buildArgs, hasParamForm } from '../../../lib/finance/economic-investigation-params.mjs';
import { TOOL_LABEL } from '../../../lib/finance/tool-labels.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Propostas contra a dívida por instituição e o limite de um covenant, na conversa e na investigação (ARA-51, ARA-31). Dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const TOOL = 'compare_proposal_debt_effect', LIMIT = 'Dívida líquida / EBITDA';
const RFQ = '00000000-0000-4000-8000-000000000a01', FROM_A = '00000000-0000-4000-8000-000000000b01', FROM_B = '00000000-0000-4000-8000-000000000b02';
const tool = (said = '', asOf = TODAY) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext(), userTexts: [said] })[TOOL];
const run = async (input, said = JSON.stringify(input)) => { const t = tool(said), check = t.schema.validate(input); assert.equal(check.success, true, 'argumentos aceitos'); return t.execute(input); };
const cells = (result) => result.blocks.flatMap((b) => [b.title ?? '', ...(b.rows ?? []).flatMap((r) => Object.values(r)), b.text ?? '']).join(' | ').replace(/\u00a0/g, ' ');
const offer = (more = {}) => ({ offered_amount: 1000000, interest_rate_month: 1.5, index: 'pre', term_months: 24, grace_months: 0, amortization: 'price', ...more });
function setup({ limit = true } = {}) {
  h.reset();
  state.facilities.forEach((f, i) => { f.name = ['Linha CDI', 'Prefixada', 'Giro Beta'][[h.FAC_CDI, h.FAC_PRE, h.FAC_CDI2].indexOf(f.id)] ?? `Operação ${i}`; });
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'comparing' }];
  state.proposals = [[FROM_A, h.PROVIDER_A], [FROM_B, h.PROVIDER_B]].map(([id, provider]) => ({ id, rfq_id: RFQ, provider_id: provider, status: 'submitted', current_version: 1 }));
  state.proposalVersions = [{ proposal_id: FROM_A, version: 1, terms: offer() }, { proposal_id: FROM_B, version: 1, terms: offer({ offered_amount: 2000000 }) }];
  if (!limit) return;
  state.obligations = [{ id: 'o1', title: LIMIT, kind: 'financial_covenant', status: 'active' }, { id: 'o2', title: 'Cobertura de juros', kind: 'financial_covenant', status: 'active' }];
  state.covenants = [{ obligation_id: 'o1', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', currency: null }, { obligation_id: 'o2', metric: 'EBITDA / juros', operator: 'ge', threshold: '2', unit: 'ratio', currency: null }];
}
const CASE = { covenant_title: LIMIT, ebitda_brl: 2000000, debt_brl: 4000000 };

test('está no catálogo da investigação, com nome legível e formulário; não está entre as leituras', () => {
  assert.ok(INVESTIGATION_TOOLS.scenarios.includes(TOOL) && !INVESTIGATION_TOOLS.reads.includes(TOOL));
  assert.ok(TOOL_LABEL[TOOL] && hasParamForm(TOOL));
  assert.deepEqual(buildArgs(TOOL, {}), { args: {} });
  assert.deepEqual(buildArgs(TOOL, { covenant_title: LIMIT, ebitda_brl: '2.000.000,00', debt_brl: '4.000.000,00', ebitda_drop_pct: '10' }).args, { ...CASE, ebitda_drop_pct: 10 });
  assert.deepEqual(buildArgs(TOOL, { covenant_title: LIMIT, ebitda_brl: '2.000.000,00' }).errors, ['Covenant: informe também Dívida declarada.']);
  assert.deepEqual(buildArgs(TOOL, { ebitda_drop_pct: '10' }).errors, ['Queda do EBITDA: informe também EBITDA declarado.']);
});

test('dívida por instituição: antes e depois na ordem do registro, sem recomendar', async () => {
  setup();
  const { data, blocks, coverage, ...result } = await run({});
  assert.equal(result.error, undefined);
  assert.equal(data.total_before_brl, '4000000.00');
  assert.deepEqual(data.proposals.map((p) => [p.institution, p.debt_before_brl, p.share_before, p.debt_after_brl, p.share_after, p.largest_after.institution]), [
    ['Banco Sintético Alfa', '3000000.00', '75%', '4000000.00', '80%', 'Banco Sintético Alfa'], ['Banco Sintético Beta', '1000000.00', '25%', '3000000.00', '50%', 'Banco Sintético Beta']]);
  assert.deepEqual([coverage, data.covenant, data.debt_limits_available], ['calculated', null, [LIMIT]], 'só o limite de dívida entra; cobertura de juros não');
  assert.match(data.note, /precisa informar o EBITDA e a dívida/);
  assert.match(cells({ blocks }), /Dívida de Empresa Sintética\. Considera cada proposta como dívida nova\./);
  assert.doesNotMatch(cells({ blocks }), /[0-9a-f]{8}-[0-9a-f]{4}|undefined|null|NaN|melhor|recomend|vencedor/i);
  assert.equal(state.writes, 0);
});

test('validade vencida é dita na lista e na comparação, com a instituição e a data; sem nenhuma vencida nada muda', async () => {
  setup();
  const listed = async () => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(), userTexts: [''] }).list_credit_proposals.execute({});
  const before = await run({}), plainList = await listed();
  assert.equal(before.blocks.length, 2);
  assert.deepEqual([Object.hasOwn(before.data, 'expired'), Object.hasOwn(plainList.data, 'expired')], [false, false]);
  const past = new Date(Date.parse(`${TODAY}T00:00:00Z`) - 3 * 86400000).toISOString().slice(0, 10), said = `Proposta com a validade vencida: Banco Sintético Alfa (Capital de giro 2027), em ${past.split('-').reverse().join('/')}. Confirme com a instituição se as condições continuam valendo.`;
  state.proposalVersions[0].terms = offer({ valid_until: past });
  state.proposalVersions[1].terms = offer({ offered_amount: 2000000, valid_until: TODAY });
  const after = await run({}), list = await listed();
  assert.deepEqual([after.data.expired, list.data.expired].map((text) => text.replace(/\u00a0/g, ' ')), [said, said], 'a que vale até hoje não entra');
  assert.ok(cells(after).includes(said) && cells(list).includes(said));
  assert.deepEqual(after.data.proposals, before.data.proposals, 'a conta não muda nem a proposta some');
});

test('covenant com os valores da pessoa: índice de hoje e de cada proposta, com queda e quitação', async () => {
  setup();
  const plainCase = (await run(CASE)).data.covenant;
  assert.deepEqual(plainCase.today.map((c) => [c.ratio, c.situation, c.room_brl]), [['2x', 'Dentro do limite', '1000000.00']]);
  assert.deepEqual(plainCase.proposals.map((p) => p.cases[0]).map((c) => [c.ratio, c.situation]), [['2,5x', 'Dentro do limite'], ['3x', 'Acima do limite']]);
  const result = await run({ ...CASE, ebitda_drop_pct: 20, settles_operation: 'Linha CDI', proposal_ids: [FROM_B] });
  assert.deepEqual(result.data.settles, { operation: 'Linha CDI', balance_brl: '2500000.00' });
  assert.deepEqual(result.data.covenant.proposals[0].cases.map((c) => c.ratio), ['2x', '2,5x'], 'quitar mais do que o crédito novo não reduz dívida líquida');
  assert.match(cells(result), /Considera quitar Linha CDI \(R\$ 2\.500\.000,00\)/);
  assert.match(cells(result), /Supõe que o dinheiro novo sai do caixa/);
  assert.match(cells(result), /Não confirma conformidade nem prevê EBITDA/);
  assert.equal(result.methodology, 'covenant-proposals-v1');
  assert.equal(state.writes, 0);
});

test('nada é assumido: valor ou operação que a pessoa não escreveu é recusado', async () => {
  setup();
  for (const [input, said] of [[CASE, 'As propostas cabem no covenant?'], [CASE, 'EBITDA de 2.000.000'], [{ ...CASE, ebitda_drop_pct: 15 }, 'EBITDA de 2.000.000 e dívida de 4.000.000'], [{ settles_operation: 'Linha CDI' }, 'E se uma operação for quitada?']]) {
    const result = await run(input, said);
    assert.deepEqual([result.error, result.coverage], ['assumption_not_declared', 'needs_user_input'], said);
  }
  const said = await run({ ...CASE, ebitda_drop_pct: 15 }, 'EBITDA de R$ 2.000.000,00, dívida de 4.000.000 e queda de 15%');
  assert.equal(said.error, undefined);
});

test('nome que não existe devolve os registrados; cláusula que não é limite de dívida não entra', async () => {
  setup();
  const covenant = await run({ ...CASE, covenant_title: 'Cobertura de juros' });
  assert.deepEqual([covenant.error, covenant.data.registered_debt_limits], ['covenant_not_found', [LIMIT]]);
  assert.deepEqual(covenant.coverage_gaps, [`Não há limite de dívida sobre EBITDA ativo com esse título. Registrado: ${LIMIT}.`]);
  const operation = await run({ settles_operation: 'Linha inexistente' });
  assert.deepEqual([operation.error, operation.data.registered_operations.length], ['operation_not_found', 3]);
  assert.equal((await run({ proposal_ids: ['00000000-0000-4000-8000-000000000bff'] })).error, 'proposal_unavailable');
});

test('proposta em outra moeda ou sem valor fica sem conta, com o motivo; saldo ausente é dito', async () => {
  setup();
  state.proposalVersions = [{ proposal_id: FROM_A, version: 1, terms: offer({ currency: 'USD' }) }, { proposal_id: FROM_B, version: 1, terms: offer({ offered_amount: undefined }) }];
  state.balances = state.balances.filter((b) => b.facility_id !== h.FAC_CDI2);
  const result = await run(CASE);
  assert.deepEqual(result.data.proposals.map((p) => [p.debt_after_brl, p.not_calculated]), [[null, 'Proposta em outra moeda, fora desta conta'], [null, 'Valor da proposta não informado']]);
  assert.ok(result.data.covenant.proposals.every((p) => p.not_calculated && !p.cases.length));
  assert.equal(result.coverage, 'none_calculable');
  assert.match(result.coverage_gaps.join(' '), /1 operação sem saldo fica fora/);
  assert.match(cells(result), /Sem saldo registrado/);
});

test('sem proposta não há conta; corte passado e falha de leitura não viram resultado', async () => {
  h.reset();
  assert.deepEqual([(await run({})).coverage, (await run({})).data.proposals], ['none_registered', []]);
  assert.equal((await tool('', '2026-01-10').execute({})).data.status, 'historical_cutoff_not_provable');
  setup();
  state.failTable = 'fin_rfqs';
  await assert.rejects(() => run({}));
});

test('argumentos: covenant é um bloco inteiro, e a queda só existe com ele', () => {
  const ok = (input) => tool().schema.validate(input).success;
  assert.ok(ok({}) && ok(CASE) && ok({ ...CASE, ebitda_drop_pct: 12.5 }) && ok({ proposal_ids: [FROM_A] }));
  for (const bad of [{ covenant_title: LIMIT }, { ebitda_brl: 1 }, { ebitda_drop_pct: 10 }, { ...CASE, ebitda_brl: 0 }, { ...CASE, ebitda_drop_pct: 100 }, { ...CASE, ebitda_drop_pct: 0 }, { proposal_ids: [] }, { proposal_ids: [FROM_A, FROM_A] }, { proposal_ids: ['x'] }, { entity: ENT }]) assert.equal(ok(bad), false, JSON.stringify(bad));
});

test('plano: a etapa entra só com proposta recebida, nos objetivos em que responde; falha de leitura é dita', async () => {
  const plan = async (goal) => (await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(), userTexts: [] }).plan_investigation.execute({ goal })).data.steps.find((s) => s.tool === TOOL);
  h.reset();
  assert.equal(await plan('refinancing'), undefined);
  setup();
  for (const goal of ['refinancing', 'concentration', 'covenants']) assert.equal((await plan(goal)).status, 'needs_input', goal);
  assert.equal(await plan('inflation'), undefined);
  state.failTable = 'fin_rfqs';
  assert.deepEqual([(await plan('refinancing')).status, (await plan('refinancing')).note], ['no_coverage', 'Propostas recebidas não lidas agora.']);
});

test('covenant no nível do grupo vale para a empresa escolhida e a tela diz de onde ele é; leitura que falha não vira "nenhum"', async () => {
  setup();
  state.obligations.forEach((o) => { o.legal_entity_id = null; });
  const all = economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: TODAY, declared: declaredContext(), userTexts: [] });
  const registered = await all.get_covenants.execute({});
  assert.deepEqual(registered.data.covenants.map((c) => c.registered_at), ['nível do grupo', 'nível do grupo']);
  assert.match(cells(registered), /Dívida líquida \/ EBITDA \(nível do grupo\)/);
  const step = async () => (await all.plan_investigation.execute({ goal: 'covenants' })).data.steps.find((s) => s.tool === 'get_covenants');
  assert.equal((await step()).status, 'available');
  // O recorte pede os da empresa e os do grupo, sempre dentro da organização, e em tabela que tem essas colunas.
  const asked = state.sent.map((s) => decodeURIComponent(s.url)).filter((url) => /fin_(obligations|covenants)\?/.test(url));
  assert.ok(asked.length && asked.every((url) => url.includes(`organization_id=eq.${ORG}`)));
  assert.ok(asked.filter((url) => url.includes('fin_obligations?')).every((url) => url.includes(`or=(legal_entity_id.eq.${ENT},legal_entity_id.is.null)`)));
  assert.ok(asked.filter((url) => url.includes('fin_covenants?')).every((url) => !url.includes('legal_entity_id')), 'fin_covenants não tem empresa');
  state.failTable = 'fin_obligations';
  assert.deepEqual([(await step()).status, (await step()).note], ['no_coverage', 'Covenants não lidos agora.']);
});

test('proposta contratada que ainda não começou entra na conta, dita como contratada; a recusada da mesma solicitação não', async () => {
  setup({ limit: false });
  const [y, m] = TODAY.split('-').map(Number), start = new Date(Date.UTC(y, m, 14)).toISOString().slice(0, 10), contract = '00000000-0000-4000-8000-000000000f01', decision = '00000000-0000-4000-8000-000000000e01';
  state.rfqs = [{ id: RFQ, title: 'Capital de giro 2027', status: 'contracted' }];
  assert.equal((await run({})).data.proposals.length, 0, 'sem contrato à espera do crédito, a solicitação fechada fica fora');
  state.contracts = [{ id: contract, decision_id: decision, starts_on: start, product: 'credit', status: 'active' }];
  state.decisions = [{ id: decision, rfq_id: RFQ, proposal_id: FROM_A, external_proposal_id: null }];
  const { data } = await run({});
  assert.deepEqual(data.proposals.map((row) => [row.proposal_id, row.request]), [[FROM_A, `Capital de giro 2027 (contratada, começa em ${start.split('-').reverse().join('/')})`]]);
  assert.ok(data.proposals[0].debt_after_brl);
});
