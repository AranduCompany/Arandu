import { buildOperationsQueue } from '../../lib/finance/economic-operations-queue.mjs';
import { test, expect } from '@playwright/test';
import { buildDebtStructure } from '../../lib/finance/debt-structure.mjs';
import { declaredDebtSchedule } from '../../lib/finance/debt-intelligence.mjs';
import { covenantPanel } from '../../lib/finance/covenant-panel.mjs';
import { guaranteePanel } from '../../lib/finance/debt-guarantees.mjs';
import { buildRecordAgreement } from '../../lib/finance/record-agreement.mjs';
import { realizedPaymentsAnalysis } from '../../lib/finance/realized-payments.mjs';
import { groupLevelDebt, unitLevelDebt } from '../../lib/finance/group-level-debt.mjs';

// Arquitetura de informação da convergência B+ (docs/ARANDU_PRODUCT_CONVERGENCE.md §3):
// seis áreas do ciclo econômico, procurement numa área secundária recolhida, deep links
// legados preservados e as áreas Investigações e Missões como páginas próprias que
// reutilizam os painéis existentes. API simulada (mock rotulado); dados sintéticos.

const ORG = '00000000-0000-4000-8000-000000000001';
const ENT = '00000000-0000-4000-8000-0000000000e1';
const ENT2 = '00000000-0000-4000-8000-0000000000e2';
const INV = '00000000-0000-4000-8000-0000000000d1';
const ME = '00000000-0000-4000-8000-0000000000c1';
const ANALYST = '00000000-0000-4000-8000-0000000000c2';
const MISSION = '00000000-0000-4000-8000-0000000000a9';

const PROPOSED = {
  id: MISSION, organization_id: ORG, legal_entity_id: ENT, state: 'proposed', version: 1,
  objective: 'Revisar a dívida indexada ao CDI diante de aumento material estimado do serviço da dívida.',
  plan: { methodology: 'economic-mission-plan-v1', kind: 'debt_service_review', objective: 'Revisar a dívida indexada ao CDI diante de aumento material estimado do serviço da dívida.',
    problem: { statement: 'Choque declarado de 1 p.p. no CDI.' }, facts: { as_of: '2026-06-30' }, assumptions: [], estimates: {}, materiality: {}, alternatives: [], proposal: {}, action: {}, invalidated_if: [], missing_information: [] },
  plan_hash: 'a'.repeat(64), as_of: '2026-06-30', proposed_by: ANALYST, proposed_at: '2026-06-30T10:00:00Z', task_id: null, evidence: null, closed_reason: null
};

const OUT = { status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Serviço temporariamente indisponível.' }) };

async function setup(page, { agreement = null } = {}) {
  const seen = [];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    seen.push(`${path}?${url.searchParams}`);
    let data = { rows: [] };
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: ME, role: 'finance_manager', display_name: 'Gestora Teste' }, { user_id: ANALYST, role: 'analyst', display_name: 'Analista Teste' }], viewer_id: ME };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste 1', legal_name: 'Entidade Teste 1 Ltda', status: 'active' }, { id: ENT2, name: 'Entidade Teste 2', legal_name: 'Entidade Teste 2 Ltda', status: 'active' }], scope: 'group', can_admin: true, base_currency: 'BRL' };
    if (path === 'economic-investigations' && !url.searchParams.has('investigation_id')) {
      const mine = url.searchParams.get('legal_entity_id') === ENT;
      data = { investigations: mine ? [{ id: INV, title: 'Serviço da dívida sob alta de 2 p.p. no CDI', objective_kind: 'debt_service', state: 'open', as_of: '2026-06-30', updated_at: '2026-06-30T12:00:00Z', origin_event_id: null }] : [], objective_kinds: ['debt_service'] };
    }
    if (path === 'economic-missions') {
      const forEntity = url.searchParams.get('legal_entity_id');
      data = url.searchParams.get('queue') === 'decisions' ? { rows: [PROPOSED] } : { rows: forEntity && forEntity !== ENT ? [] : [PROPOSED] };
      if (url.searchParams.get('queue') === 'operations') data = buildOperationsQueue({ open: [PROPOSED, { ...PROPOSED, id: FAC(9), state: 'verifying', task_id: FAC(8), lease_expires_at: '2026-01-01T00:00:00Z' }], completed: [], tasks: new Map(), observations: new Map(), now: Date.now() });
      if (url.searchParams.has('mission_id')) data = { mission: PROPOSED, events: [], task: null, outcome: null };
    }
    if (path === 'economic-twin/di-exposures') {
      if (url.searchParams.get('legal_entity_id') === ENT2) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Fonte indisponível.' }) });
      data = TWIN;
    }
    if (path === 'economic-twin/structure') data = structureOf(url.searchParams.get('legal_entity_id'));
    if (path === 'record-agreement') { if (agreement === 'falha') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Indisponível.' }) }); data = agreement ?? agreementOf(); }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  return seen;
}

// Estrutura sintética montada pelos MESMOS módulos do servidor: o mock não reimplementa a forma nem os cálculos.
const FAC = (n) => `00000000-0000-4000-8000-0000000000b${n}`;
const DAY = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
function structureOf(entity) {
  const asOf = DAY(0);
  const debt = [
    { id: FAC(1), name: 'Capital de giro Banco Sintético', ent: ENT, contract_id: CONTRACT, indexer: 'cdi', outstanding: '2000000.00', provider: 'Banco Sintético', maturity_on: DAY(300), schedule_version: 1 },
    { id: FAC(2), name: 'Nota de crédito Banco Exemplo', ent: ENT, contract_id: null, indexer: 'cdi', outstanding: null, provider: 'Banco Exemplo', maturity_on: DAY(120) },
    { id: FAC(3), name: 'Debênture IPCA', ent: ENT, contract_id: null, indexer: 'ipca', outstanding: '1500000.00', provider: 'Agente Exemplo', maturity_on: DAY(900) },
    { id: FAC(4), name: 'Conta garantida', ent: ENT2, contract_id: null, indexer: 'pre', outstanding: '500000.00', provider: 'Banco Exemplo', maturity_on: null }
  ].filter((f) => !entity || f.ent === entity);
  const balances = debt.filter((f) => f.outstanding).map((f) => ({ facility_id: f.id, as_of: DAY(-5), recorded_at: `${DAY(-5)}T10:00:00Z`, outstanding_amount: f.outstanding }));
  const repayments = [[20, '500000.00'], [80, '500000.00'], [300, '1000000.00']].map(([d, principal_amount]) => ({ facility_id: FAC(1), schedule_version: 1, due_on: DAY(d), principal_amount }));
  const names = new Map([[ENT, 'Entidade Teste 1'], [ENT2, 'Entidade Teste 2']]);
  const structure = { status: 'available', ...buildDebtStructure({
    asOf, group: !entity, entityNames: names, contractVersions: new Map([[CONTRACT, 2]]),
    exposures: debt.map((f) => ({ facility_id: f.id, name: f.name, legal_entity_id: f.ent, contract_id: f.contract_id, currency: 'BRL', indexer: f.indexer, status: 'active', balance: f.outstanding ? { as_of: DAY(-5), outstanding: f.outstanding, conflict: false } : null })),
    registry: new Map(debt.map((f) => [f.id, { provider_id: `p:${f.provider}`, provider: f.provider, maturity_on: f.maturity_on }])),
    scheduleItems: declaredDebtSchedule({ today: asOf, balances, repayments, facilities: debt.map((f) => ({ id: f.id, currency: 'BRL', status: 'active', schedule_version: f.schedule_version ?? 0 })) }).items
  }) };
  const facts = { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5', unit: 'x' };
  const period = (obligation_id, title, due, more) => ({ obligation_id, title, contract_id: CONTRACT, legal_entity_id: ENT, period_end: DAY(due), due_on: DAY(due), cancellation_reason: null, facts: { ...facts, has_data: false, ...more } });
  const covenants = entity === ENT2 ? { status: 'unavailable', reason: 'source_unavailable' } : { status: 'available', ...covenantPanel({ today: asOf, entityNames: names, rows: [
    period('o1', 'Alavancagem máxima', -60, { status: 'under_review', has_data: true, measured_value: '3.75', factual_result: false }), period('o1', 'Alavancagem máxima', 30, { status: 'due_soon' }),
    period('o2', 'Cobertura de juros', 60, { status: 'not_due', operator: 'ge', threshold: '1.5', metric: 'EBITDA / juros' })
  ] }) };
  const paid = realizedPaymentsAnalysis({ from: DAY(-300), to: asOf, asOf, facilities: [{ id: FAC(1), name: 'Capital de giro Banco Sintético', currency: 'BRL', indexer: 'cdi' }],
    payments: [{ id: 'p1', facility_id: FAC(1), entry_kind: 'payment', competence: DAY(-40), paid_on: DAY(-40), currency: 'BRL', principal_amount: '100000.00', interest_amount: '21500.00', monetary_correction_amount: null, fees_amount: '300.00', charges_amount: null, verification_status: 'unverified' }] });
  const costs = { status: 'available', months: 12, window: paid.window, by_currency: entity === ENT2 ? [] : paid.by_currency.map((c) => ({ currency: c.currency, unverified_entries: c.unverified_entries, components: c.components, cost_complete: c.cost_complete, operations_total: 1,
    by_operation: c.by_operation.map((o) => ({ facility_id: o.facility_id, operation: o.operation, principal: o.components.principal.total, cost_informed_total: o.cost_informed_total, cost_complete: o.cost_complete })) })) };
  const guarantee = (id, description, more) => ({ id, description, legal_entity_id: ENT, facility_id: null, contract_id: null, currency: 'BRL', committed_amount: null, ends_on: null, ...more });
  const guarantees = entity === ENT2 ? { status: 'unavailable', reason: 'source_unavailable' } : { status: 'available', ...guaranteePanel({ today: asOf, entity, operations: structure.operations, rows: [
    guarantee('g1', 'Cessão de recebíveis de cartões', { kind: 'receivables', contract_id: CONTRACT, committed_amount: '2400000.00', ends_on: DAY(200) }),
    guarantee('g2', 'Aval da controladora', { kind: 'aval', facility_id: FAC(3) }), guarantee('g3', 'Seguro sem vínculo', { kind: 'surety' })
  ] }) };
  return { scope: entity ? 'entity' : 'group', structure, covenants, costs, guarantees };
}

// Cadastro × contrato: só o capital de giro tem contrato. `provider` e `indexer` são o que o contrato registra.
function agreementOf({ provider = 'p:Banco Sintético', indexer = 'cdi' } = {}) {
  const { operations } = structureOf(null).structure;
  return buildRecordAgreement({ today: DAY(0), operations, facilities: operations.map((o) => ({ id: o.facility_id, contract_id: o.contract_id, provider_id: o.institution_id, currency: o.currency, indexer: o.indexer })),
    contracts: [{ id: CONTRACT, title: 'Cédula de giro', provider_id: provider, currency: 'BRL' }], versions: [{ contract_id: CONTRACT, version: 2, effective_from: DAY(-400), terms: { indexer } }], documents: [], extractions: [], facts: [],
    providerNames: new Map([['p:banco sintético', 'Banco Sintético'], ['p:banco exemplo', 'Banco Exemplo']]) });
}

// Snapshot sintético do Twin (forma de economic-twin.mjs): uma operação calculável, uma em CDI sem dado e uma em IPCA.
const CONTRACT = '00000000-0000-4000-8000-0000000000f1';
const TWIN = {
  methodology: 'economic-twin-di-exposure-v2', as_of: '2026-06-30', cutoff: '2026-06-30T23:59:59.999Z',
  summary: { counts: { calculable_di_252: 1, candidate_incomplete: 1, outside_di: 1, unknown_indexer: 0, out_of_scope: 0, evidence_conflict: 0 }, unavailable_balance_count: 0,
    registered_outstanding_by_currency: { BRL: '3500000.00' }, calculable_outstanding_by_currency: { BRL: '2000000.00' }, di_rows: 2,
    consolidated_di_exposure: { status: 'partial', by_currency: null, blocking: ['candidate_incomplete'], note: 'x' } },
  exposures: [
    { facility_id: '00000000-0000-4000-8000-0000000000b1', name: 'Capital de giro Banco Sintético', contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', status: 'active', classification: 'calculable_di_252', contract_version: 2,
      balance: { as_of: '2026-06-28', recorded_at: '2026-06-28T15:00:00Z', outstanding: '2000000.00', conflict: false }, missing_terms: [], conflicts: [], reasons: [], attributes_changed_after_cutoff: false },
    { facility_id: '00000000-0000-4000-8000-0000000000b2', name: 'Nota de crédito Banco Exemplo', contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', classification: 'candidate_incomplete', contract_version: null,
      balance: null, missing_terms: ['balance_known_at_cutoff', 'contract'], conflicts: [], reasons: [], attributes_changed_after_cutoff: false },
    { facility_id: '00000000-0000-4000-8000-0000000000b3', name: 'Debênture IPCA', contract_id: null, currency: 'BRL', indexer: 'ipca', status: 'active', classification: 'outside_di', contract_version: null,
      balance: { as_of: '2026-06-28', recorded_at: '2026-06-28T15:00:00Z', outstanding: '1500000.00', conflict: false }, missing_terms: [], conflicts: [], reasons: ['indexer_not_di'], attributes_changed_after_cutoff: false }
  ],
  ipca: { coverage: { status: 'partial', calculable: 0, total: 1, calculable_outstanding_brl: '0.00', note: 'x' },
    exposures: [{ facility_id: '00000000-0000-4000-8000-0000000000b3', contract_version: null, classification: 'candidate_incomplete', missing_terms: ['contract'], conflicts: [] }] },
  excluded: { other_organization: 0, other_entity_at_cutoff: 0, created_after_cutoff: 0 },
  limitations: ['impact_not_calculated_by_snapshot', 'no_currency_conversion']
};

test('menu com seis áreas do ciclo econômico e procurement recolhido por padrão', async ({ page, isMobile }) => {
  test.skip(isMobile, 'barra lateral é do desktop; o celular é coberto abaixo');
  await setup(page);
  await page.goto('/finance/economic-center.html');
  const nav = page.getByRole('navigation', { name: 'Navegacao do portal' });
  await expect(nav.locator('.side-area-toggle .side-area-label')).toHaveText(['Central econômica', 'Digital Twin', 'Investigações', 'Cenários', 'Missões', 'Dados e governança', 'Operações financeiras']);
  await expect(nav.getByRole('link', { name: 'Central econômica' })).toHaveAttribute('aria-current', 'page');
  // Área secundária fechada: as ferramentas de contratação não competem com o núcleo.
  const operations = nav.getByRole('button', { name: /Operações financeiras/ });
  await expect(operations).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Solicitações' })).toBeHidden();
  await operations.click();
  await expect(nav.getByRole('link', { name: 'Solicitações' })).toBeVisible();
  // A escolha é lembrada no navegador.
  await page.reload();
  await expect(nav.getByRole('button', { name: /Operações financeiras/ })).toHaveAttribute('aria-expanded', 'true');
});

test('deep link legado de procurement abre com a área secundária aberta', async ({ page, isMobile }) => {
  test.skip(isMobile, 'barra lateral é do desktop');
  await setup(page);
  await page.goto('/finance/rfqs.html');
  const nav = page.getByRole('navigation', { name: 'Navegacao do portal' });
  await expect(nav.getByRole('button', { name: /Operações financeiras/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Solicitações' })).toHaveAttribute('aria-current', 'page');
});

test('Investigações: página própria lista as investigações da entidade escolhida', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/investigations.html');
  await expect(page.getByRole('heading', { level: 1, name: 'Investigações econômicas' })).toBeVisible();
  const main = page.locator('#main');
  await expect(main.getByRole('button', { name: 'Serviço da dívida sob alta de 2 p.p. no CDI', exact: true })).toBeVisible();
  expect(seen.some((entry) => entry.startsWith('economic-investigations?') && entry.includes(`legal_entity_id=${ENT}`))).toBe(true);
  await main.getByLabel('Entidade').selectOption(ENT2);
  await expect(main.getByText('Nenhuma investigação salva')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Central econômica' })).toHaveAttribute('href', '/finance/economic-center.html');
});

test('Missões: página própria mostra a fila de decisão e a missão pedida pelo link', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/missions.html?entidade=${ENT}&missao=${MISSION}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Missões econômicas' })).toBeVisible();
  const main = page.locator('#main');
  await expect(main.getByLabel('Entidade')).toHaveValue(ENT);
  await expect(main.locator('details.mission-item').first().locator('> summary')).toContainText('Aguardando aprovação');
  // A fila do grupo avisa a execução interrompida; a proposta em decisão fica só na fila de decisões.
  const operations = main.getByTestId('operations-queue');
  await expect(operations.getByTestId('operations-item')).toHaveCount(1);
  await expect(operations).toContainText('Falta conferir o efeito');
  // Propor exige leitura calculada: a página encaminha para Cenários, sem formulário próprio.
  await expect(main.getByRole('form', { name: 'Propor missão econômica' })).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Cenários' })).toHaveAttribute('href', '/finance/economic-impact.html');
});

test('celular: barra inferior leva às áreas econômicas', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'barra inferior só no celular');
  await setup(page);
  await page.goto('/finance/missions.html');
  const bar = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(bar.locator('.tab-label')).toHaveText(['Central', 'Carteira', 'Missões', 'Aprovações', 'Mais']);
  await expect(bar.getByRole('link', { name: 'Missões' })).toHaveAttribute('aria-current', 'page');
});

const noInternals = (text) => {
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  expect(text).not.toMatch(/candidate_incomplete|calculable_di_252|balance_known_at_cutoff|final_maturity|schedule_remainder|outside_limit|floating|undefined|null|NaN/);
};

// Operação sem empresa não entra na conta de nenhuma: quem lê empresa por empresa precisa saber que ela existe.
test('Visão do Twin de uma empresa: a dívida no nível do grupo é dita à parte e o caminho leva ao grupo', async ({ page }) => {
  await setup(page);
  const above = groupLevelDebt([{ status: 'active', currency: 'BRL', balance: { outstanding: '6000000.00' } }]);
  await page.route('**/api/finance/economic-twin/structure?**', (route) => {
    const entity = new URL(route.request().url()).searchParams.get('legal_entity_id'), body = structureOf(entity);
    if (entity) body.structure.group_level = above;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) });
  });
  await page.goto('/finance/twin.html');
  const note = page.getByTestId('group-level-debt'), scope = page.getByLabel('Entidade', { exact: true });
  await expect(page.getByTestId('twin-currency')).toBeVisible();
  await expect(note).toHaveCount(0);
  await scope.selectOption(ENT);
  await expect(note).toContainText(/1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R\$\s6\.000\.000,00 de saldo\./);
  // O total da empresa segue sendo só o dela.
  await expect(page.getByTestId('twin-currency')).toContainText('R$ 3.500.000,00');
  // A empresa escolhida fica lembrada, e mesmo assim o link abre o grupo.
  await note.getByRole('link', { name: 'Ver o grupo' }).click();
  await expect(scope).toHaveValue('grupo');
  await expect(page.getByTestId('twin-currency')).toContainText('R$ 4.000.000,00');
  await expect(note).toHaveCount(0);
});

test('Visão do Twin de uma empresa: a dívida das unidades dela é dita pelo nome, fora do total, e a Carteira abre com as duas', async ({ page }) => {
  await setup(page);
  const exposure = (outstanding) => [{ status: 'active', currency: 'BRL', balance: { outstanding } }];
  await page.route('**/api/finance/economic-twin/structure?**', (route) => {
    const entity = new URL(route.request().url()).searchParams.get('legal_entity_id'), body = structureOf(entity);
    if (entity) Object.assign(body.structure, { group_level: groupLevelDebt(exposure('6000000.00')), unit_level: unitLevelDebt([{ id: 'u1', name: 'Campinas', exposures: exposure('750000.00') }, { id: 'u2', name: 'Recife', exposures: [] }], entity) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) });
  });
  await page.goto(`/finance/twin.html?entidade=${ENT}`);
  const note = page.getByTestId('unit-level-debt');
  await expect(note).toContainText(/1 operação em unidade desta empresa \(Campinas\) fica fora desta leitura: R\$\s750\.000,00 de saldo\./);
  await expect(page.getByTestId('group-level-debt')).toBeVisible();
  await expect(page.getByTestId('twin-currency')).toContainText('R$ 3.500.000,00');
  await expect(note.getByRole('link', { name: 'Ver com as unidades na Carteira' })).toHaveAttribute('href', new RegExp(`/finance/portfolio\\.html\\?entidade=${ENT}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Visão do Twin: total que pode contar a mesma dívida duas vezes diz isso e leva à comparação; quem só consulta só lê', async ({ page }) => {
  const open = async (role) => {
    await setup(page);
    if (role) await page.route('**/api/finance/members?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ user_id: ME, role, display_name: 'Leitora Teste' }], viewer_id: ME }) }));
    await page.route('**/api/finance/economic-twin/structure?**', (route) => {
      const body = structureOf(ENT), [first, twin] = body.structure.operations.filter((row) => row.currency === 'BRL');
      body.structure.repeated = [{ facility_id: twin.facility_id, first: { facility_id: first.facility_id, operation: first.operation } }];
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...body }) });
    });
    await page.goto(`/finance/twin.html?entidade=${ENT}`);
    return page.getByTestId('twin-currency').first();
  };
  const currency = await open();
  await expect(currency.getByTestId('twin-repeated')).toHaveText('1 operação parece repetida: comparar');
  await expect(currency.getByTestId('twin-repeated')).toHaveAttribute('href', /^\/finance\/portfolio\.html\?acao=comparar-operacao#facility-[0-9a-f-]{36}$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const reader = await open('viewer');
  await expect(reader).toContainText('1 operação parece repetida');
  await expect(reader.getByTestId('twin-repeated')).toHaveCount(0);
});

test('Visão do Twin: grupo → participação → operação, com saldo ausente fora do total', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/twin.html');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão do Digital Twin' })).toBeVisible();
  // O grupo abre primeiro e é uma leitura só, sem pedir o CDI de cada entidade.
  await expect(page.getByLabel('Entidade', { exact: true })).toHaveValue('grupo');
  const brl = page.getByTestId('twin-currency');
  await expect(brl).toContainText('R$ 4.000.000,00');
  await expect(brl).toContainText('4 operações ativas');
  const operations = page.getByTestId('twin-operations');
  await expect(operations.locator('tbody tr')).toHaveCount(4);
  await expect(operations.getByRole('row', { name: /Nota de crédito Banco Exemplo/ })).toContainText('Sem saldo');
  // Próximo vencimento: vencimento final não passa por parcela, e a falta de data diz o motivo.
  await expect(operations.getByRole('row', { name: /Debênture IPCA/ })).toContainText('Vencimento final: falta o cronograma');
  await expect(operations.getByRole('row', { name: /Nota de crédito Banco Exemplo/ })).toContainText('falta o saldo registrado');
  await expect(operations.getByRole('row', { name: /Conta garantida/ })).toContainText('falta o vencimento ou o cronograma');
  // Drill-down: a participação leva às operações que a formam e de lá à operação e ao contrato.
  const share = brl.getByRole('button', { name: /Banco Sintético/ });
  await expect(share).toContainText('50,0%');
  await share.click();
  await expect(share).toHaveAttribute('aria-pressed', 'true');
  await expect(operations.locator('tbody tr')).toHaveCount(1);
  // A operação abre ao lado, sem sair do Twin nem pedir nova leitura; a carteira fica a um toque.
  await operations.getByRole('button', { name: 'Capital de giro Banco Sintético', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Capital de giro Banco Sintético' });
  await expect(panel.getByRole('link', { name: 'Ver na carteira' })).toHaveAttribute('href', `/finance/portfolio.html#facility-${FAC(1)}`);
  await expect(panel.getByRole('link', { name: 'Comparar estruturas' })).toHaveAttribute('href', new RegExp(`^/finance/economic-impact\\.html\\?entidade=.*&operacao=${FAC(1)}$`));
  await expect(panel).toContainText('Banco Sintético');
  noInternals(await panel.innerText());
  await page.keyboard.press('Escape');
  await expect(operations.getByRole('button', { name: 'Capital de giro Banco Sintético', exact: true })).toBeFocused();
  await expect(operations.getByRole('link', { name: 'Versão 2 do contrato de Capital de giro Banco Sintético' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  await operations.getByRole('button', { name: 'Ver todas as operações' }).click();
  await expect(operations.locator('tbody tr')).toHaveCount(4);
  // O que ficou fora das participações também se abre: qual operação está sem saldo.
  await brl.getByRole('button', { name: '1 operação sem saldo, fora das participações' }).click();
  await expect(operations.locator('tbody tr')).toHaveCount(1);
  await expect(operations.locator('tbody tr')).toContainText('Nota de crédito Banco Exemplo');
  expect(seen.filter((q) => q.startsWith('economic-twin/structure?'))).toHaveLength(1);
  expect(seen.some((q) => q.startsWith('economic-twin/di-exposures?'))).toBe(false);
  noInternals(await page.locator('#main').innerText());
});

test('Dependências no Twin: escolher um item acende o que depende dele, com o número do servidor e o caminho para agir', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  await expect(summary).toHaveText('Escolha um item para ver o que depende dele.');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await node('Banco Sintético').click();
  await expect(node('Banco Sintético')).toHaveAttribute('aria-pressed', 'true');
  await expect(node('Capital de giro Banco Sintético')).toHaveClass(/is-on/);
  await expect(node('Nota de crédito Banco Exemplo')).not.toHaveClass(/is-on/);
  await expect(summary).toContainText(/R\$\s2\.000\.000,00 50,0% do saldo em BRL/);
  await expect(summary).toContainText('1 operação ligada, em 1 entidade');
  // Da operação à leitura dela ao lado, sem sair do mapa nem reler o Twin.
  await node('Capital de giro Banco Sintético').click();
  await expect(summary).toContainText('Entidade Teste 1 deve a Banco Sintético, com indexador CDI. 2 covenants no contrato: Alavancagem máxima e Cobertura de juros.');
  await expect(summary.getByRole('link', { name: 'Abrir contrato' })).toHaveAttribute('href', new RegExp(`#contract-${CONTRACT}$`));
  await summary.getByRole('button', { name: 'Abrir operação' }).click();
  await expect(page.getByRole('dialog', { name: 'Capital de giro Banco Sintético' })).toBeVisible();
  await page.keyboard.press('Escape');
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  await expect(node('Capital de giro Banco Sintético')).toBeFocused();
  await expect(map.locator('.map-node.is-on')).toHaveCount(0);
  if (page.viewportSize().width >= 760) await expect.poll(() => map.locator('.map-lines path').count()).toBeGreaterThan(3);
  expect(seen.filter((q) => q.startsWith('economic-twin/structure?'))).toHaveLength(1);
  noInternals(await page.locator('#main').innerText());
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Covenant no mapa do Twin: abre a cláusula e a leva ao cenário; a que o cenário não sabe ler só abre', async ({ page }) => {
  await setup(page);
  await page.route('**/economic-twin/structure?**', (route) => { const data = structureOf(null); data.covenants.items[0].unit = 'ratio'; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) }); });
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await node('Alavancagem máxima').click();
  await expect(summary.getByRole('link', { name: 'Abrir covenant' })).toBeVisible();
  await expect(summary.getByRole('link', { name: 'Simular' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT}&cenario=combined&clausula=o1`);
  await node('Cobertura de juros').click();
  await expect(summary.getByRole('link', { name: 'Abrir covenant' })).toBeVisible();
  await expect(summary.getByRole('link', { name: 'Simular' })).toHaveCount(0);
});

test('Garantias no Twin: o mapa liga cada uma à dívida que ela cobre e avisa quando termina antes', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await expect(node('Cessão de recebíveis de cartões')).toContainText(/Até .+, antes da dívida/);
  await node('Cessão de recebíveis de cartões').click();
  await expect(node('Capital de giro Banco Sintético')).toHaveClass(/is-on/);
  await expect(node('Debênture IPCA')).not.toHaveClass(/is-on/);
  await expect(summary).toContainText(/R\$\s2\.400\.000,00 Recebíveis/);
  await expect(summary).toContainText('Cobre Capital de giro Banco Sintético, pelo contrato vinculado.');
  await expect(summary).toContainText(/Termina em .+, antes de Capital de giro Banco Sintético \(.+\)\. O contrato diz se ela precisa ser renovada\./);
  await expect(summary).toContainText('O mapa mostra o vínculo, não se a garantia é suficiente.');
  await expect(summary.getByRole('link', { name: 'Ver garantias' })).toHaveAttribute('href', /portfolio\.html#garantias/);
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  await expect(map.getByTestId('map-loose-guarantees')).toContainText('1 garantia sem operação nem contrato fica fora do mapa.');
  await expect(map.getByText('Seguro sem vínculo')).toHaveCount(0);
  // Sem valor nem término: o que falta é dito, nunca vira zero.
  await node('Aval da controladora').click();
  await expect(summary).toContainText('Valor não informado Aval');
  await expect(summary).toContainText('Sem data de término registrada');
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  // A operação conta as garantias dela no resumo e no painel ao lado.
  await node('Capital de giro Banco Sintético').click();
  await expect(summary).toContainText('Garantida por Cessão de recebíveis de cartões.');
  await summary.getByRole('button', { name: 'Abrir operação' }).click();
  const section = page.getByTestId('operation-guarantees');
  await expect(section).toContainText('Cessão de recebíveis de cartões');
  await expect(section).toContainText(/Termina em .+, antes do vencimento desta operação, em .+\. O contrato diz se ela precisa ser renovada\./);
  await page.keyboard.press('Escape');
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  await node('Nota de crédito Banco Exemplo').click();
  await expect(summary).toContainText('Nenhuma garantia registrada para ela.');
  noInternals(await page.locator('#main').innerText());
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Situação dos vínculos: comprovado, declarado e divergente, com o caminho para comparar os registros', async ({ page }) => {
  await setup(page, { agreement: agreementOf({ provider: 'p:Banco Exemplo' }) });
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary'), evidence = page.getByTestId('map-evidence');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await node('Capital de giro Banco Sintético').click();
  const row = (label) => evidence.getByRole('listitem').filter({ has: page.getByText(label, { exact: true }) });
  await expect(row('Indexador')).toContainText('ComprovadoCadastro e contrato trazem o mesmo indexador.');
  await expect(row('Instituição')).toContainText('DivergenteCadastro: Banco Sintético; contrato: Banco Exemplo.');
  await expect(row('Garantia')).toContainText('DeclaradoDeclarada pela empresa.');
  await expect(summary.getByRole('link', { name: 'Comparar registros' })).toHaveAttribute('href', new RegExp(`data-quality\\.html\\?entidade=${ENT}#divergencias$`));
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  // Sem contrato, o motivo é um só e aparece uma vez para todos os vínculos.
  await node('Debênture IPCA').click();
  await expect(row('Entidade, instituição e indexador')).toContainText('DeclaradoSó no cadastro: a operação não tem contrato vinculado.');
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  // Num item com várias operações, a situação é contada, e quem diverge aparece pelo nome.
  await node('Banco Sintético').click();
  await expect(evidence).toHaveText('1 vínculo: 1 divergente. Cadastro e contrato não concordam em Capital de giro Banco Sintético.');
  await summary.getByRole('button', { name: 'Limpar seleção' }).click();
  await node('CDI').click();
  await expect(evidence).toHaveText('2 vínculos: 1 comprovado e 1 só declarado.');
  if (page.viewportSize().width >= 760) {
    await expect(page.getByTestId('map-legend')).toContainText('Vermelha: cadastro e contrato não concordam.');
    expect(await map.locator('.map-lines path.is-conflict').count()).toBe(1);
  }
  noInternals(await page.locator('#main').innerText());
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('Câmbio no mapa: a dívida em dólar aparece na moeda dela, e simular já abre no fator e na empresa', async ({ page }) => {
  await setup(page);
  await page.route('**/economic-twin/structure?**', (route) => {
    const data = structureOf(null), { operations, by_currency: totals } = data.structure, base = operations.find((o) => o.facility_id === FAC(3));
    operations.push({ ...base, facility_id: FAC(5), operation: 'Financiamento em dólar', currency: 'USD', indexer: 'sofr', indexer_label: 'SOFR', outstanding: '450000.00' }, { ...base, facility_id: FAC(6), operation: 'Linha em euro', currency: 'EUR', indexer: 'pre', indexer_label: 'Prefixado', outstanding: null });
    totals.push({ ...totals[0], currency: 'USD', outstanding: '450000.00', dimensions: {} });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  const clear = () => summary.getByRole('button', { name: 'Limpar seleção' }).click();
  const simulate = summary.getByRole('link', { name: 'Simular uma mudança' });
  await node('Dólar americano').click();
  await expect(node('Financiamento em dólar')).toHaveClass(/is-on/);
  await expect(summary).toContainText(/US\$\s450\.000,00/);
  await expect(summary).not.toContainText('%');
  await expect(simulate).toHaveAttribute('href', new RegExp(`economic-impact\\.html\\?entidade=${ENT}&cenario=fx#fatores$`));
  await clear();
  // Sem cotação de euro no cenário, o mapa diz isso em vez de oferecer uma conta que não existe.
  await node('Euro').click();
  await expect(summary).toContainText('O cenário de câmbio só cobre o dólar.');
  await expect(simulate).toHaveCount(0);
  await clear();
  await node('CDI').click();
  await expect(simulate).toHaveAttribute('href', new RegExp(`\\?entidade=${ENT}#juros$`));
  await clear();
  await node('IPCA').click();
  await expect(simulate).toHaveAttribute('href', new RegExp(`\\?entidade=${ENT}&cenario=ipca#fatores$`));
  await clear();
  // Taxa contratada não tem mudança de mercado para simular; no painel da operação o cenário já abre no fator dela.
  await node('Prefixado').click();
  await expect(summary).toContainText('A taxa contratada não muda com o mercado.');
  await expect(simulate).toHaveCount(0);
  await clear();
  await node('Financiamento em dólar').click();
  await summary.getByRole('button', { name: 'Abrir operação' }).click();
  await expect(page.getByRole('dialog', { name: 'Financiamento em dólar' }).getByRole('link', { name: 'Simular cenário' })).toHaveAttribute('href', new RegExp(`\\?entidade=${ENT}&cenario=fx#fatores$`));
  await page.keyboard.press('Escape');
  noInternals(await page.locator('#main').innerText());
});

test('Situação dos vínculos: comparação não lida ou data passada são ditas, e o mapa continua', async ({ page }) => {
  await setup(page, { agreement: 'falha' });
  await page.goto('/finance/twin.html#dependencias');
  const map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  await map.locator('.map-node', { hasText: 'Debênture IPCA' }).click();
  await expect(summary).toContainText('A comparação com o contrato não pôde ser lida agora');
  await expect(page.getByTestId('map-legend')).toBeHidden();
  // Data passada: os registros comparados são os de hoje, e o mapa diz isso em vez de aplicar a comparação para trás.
  await page.route('**/economic-twin/structure?**', (route) => { const past = structureOf(null); past.covenants = past.guarantees = { status: 'unavailable', reason: 'historical_cutoff_not_provable' };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...past }) }); });
  await page.goto(`/finance/twin.html?corte=${DAY(-30)}#dependencias`);
  await expect(map).toContainText('Só existem na data de hoje.');
  await map.locator('.map-node', { hasText: 'Debênture IPCA' }).click();
  await expect(summary).toContainText('A comparação com o contrato usa os registros de hoje.');
});

test('Garantias não lidas são ditas como não lidas no mapa e na operação', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/twin.html?entidade=${ENT2}#dependencias`);
  const map = page.getByTestId('twin-map');
  await expect(map.locator('.map-group', { hasText: 'Garantias' })).toContainText('Não lidas agora.');
  await map.locator('.map-node', { hasText: 'Conta garantida' }).click();
  await expect(page.getByTestId('map-summary')).toContainText('As garantias não puderam ser lidas agora.');
});

test('Twin guarda a data de corte no endereço; data futura ou inválida vale hoje', async ({ page }) => {
  const seen = await setup(page);
  const last = () => new URLSearchParams(seen.filter((q) => q.startsWith('economic-twin/structure?')).at(-1)?.split('?')[1]).get('as_of');
  await page.goto('/finance/twin.html');
  await expect.poll(last).toBe(DAY(0));
  await expect(page).not.toHaveURL(/corte=/);
  await page.getByLabel('Data de corte').fill('2026-03-31');
  await expect(page).toHaveURL(/[?&]corte=2026-03-31/);
  await page.reload();
  await expect(page.getByLabel('Data de corte')).toHaveValue('2026-03-31');
  await expect.poll(last).toBe('2026-03-31');
  for (const bad of ['2099-01-01', 'ontem', '2026-02-31']) {
    await page.goto(`/finance/twin.html?corte=${bad}`);
    await expect(page.getByLabel('Data de corte'), bad).toHaveValue(DAY(0));
  }
});

test('covenant registrado numa unidade aparece na empresa dela com a coluna que diz de onde é; só com os próprios, a coluna não aparece', async ({ page }) => {
  await setup(page);
  let unit = false;
  await page.route('**/economic-twin/structure?**', (route) => {
    const data = structureOf(ENT);
    if (unit) Object.assign(data.covenants.items[1], { legal_entity_id: FAC(90), entity: 'Campinas' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto(`/finance/twin.html?entidade=${ENT}#covenants`);
  const covenants = page.getByTestId('twin-covenants');
  await expect(covenants.locator('tbody tr')).toHaveCount(2);
  await expect(covenants.locator('thead')).not.toContainText('Entidade');
  unit = true;
  await page.reload();
  await expect(covenants.locator('thead')).toContainText('Entidade');
  await expect(covenants.locator('tbody tr').nth(1)).toContainText('Campinas');
});

test('aba de covenants do Twin diz quando a última medição é anterior a uma dívida nova', async ({ page }) => {
  await setup(page);
  await page.route('**/economic-twin/structure?**', (route) => {
    const data = structureOf(ENT), [clause] = data.covenants.items, [first, second] = data.structure.operations;
    clause.reach = { counts: 'debt', currency: null, entities: [ENT] };
    Object.assign(first, { legal_entity_id: ENT, outstanding: '100.00', began_on: DAY(-10) });
    Object.assign(second, { legal_entity_id: ENT, outstanding: '100.00', began_on: DAY(-400) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto(`/finance/twin.html?entidade=${ENT}#covenants`);
  const rows = page.getByTestId('twin-covenants').locator('tbody tr');
  await expect(rows.filter({ hasText: 'Alavancagem máxima' })).toContainText('antes de 1 dívida nova');
  await expect(rows.filter({ hasText: 'Cobertura de juros' })).not.toContainText('dívida nova');
});

test('Visão do Twin: vencimentos por prazo, covenants, custos e cobertura da entidade', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/twin.html?entidade=${ENT}#vencimentos`);
  const ladder = page.getByTestId('twin-ladder');
  await expect(ladder.getByRole('row', { name: /Até 30 dias/ })).toContainText('R$ 500.000,00');
  await expect(ladder.getByRole('row', { name: /Acima de 365 dias/ })).toContainText('R$ 1.500.000,00');
  await ladder.getByText('Acima de 365 dias: 1 vencimento em 1 operação').click();
  await expect(ladder.getByText('(saldo no vencimento final)')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Importar cronogramas' })).toHaveAttribute('href', `/finance/portfolio.html?acao=importar-cronogramas&entidade=${ENT}`);
  noInternals(await page.locator('#main').innerText());
  await page.getByRole('tab', { name: 'Covenants' }).click();
  const covenants = page.getByTestId('twin-covenants');
  await expect(covenants.locator('tbody tr')).toHaveCount(2);
  await expect(covenants.locator('tbody tr').nth(0)).toContainText('Medição fora do limite');
  await expect(covenants.locator('tbody tr').nth(0)).toContainText('-0,25x');
  await expect(covenants.locator('tbody tr').nth(1)).toContainText('Sem medição');
  await page.getByRole('tab', { name: 'Custos pagos' }).click();
  await expect(page.getByTestId('twin-costs').getByRole('row', { name: /^Correção monetária/ })).toContainText('Não informado');
  await expect(page.getByTestId('twin-costs').getByRole('row', { name: /^Juros/ })).toContainText('R$ 21.500,00');
  await page.getByRole('tab', { name: 'Cobertura dos dados' }).click();
  const coverage = page.getByTestId('twin-coverage');
  await coverage.getByText('Saldo conhecido na data de corte').click();
  await expect(coverage.getByRole('link', { name: 'Nota de crédito Banco Exemplo' }).first()).toHaveAttribute('href', `/finance/portfolio.html#facility-${FAC(2)}`);
  await coverage.getByText('Cronograma de principal coerente com o saldo').click();
  await expect(coverage.getByRole('link', { name: 'Registrar cronograma: Debênture IPCA' })).toHaveAttribute('href', `/finance/portfolio.html?acao=registrar-cronograma#facility-${FAC(3)}`);
  noInternals(await page.locator('#main').innerText());
  // Trocar a entidade troca o recorte, o endereço e as continuações; seção que falhou diz isso.
  await page.getByLabel('Entidade', { exact: true }).selectOption(ENT2);
  await expect(page).toHaveURL(new RegExp(`entidade=${ENT2}`));
  await expect(page.getByRole('link', { name: 'Simular cenários' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT2}`);
  await expect(page.getByRole('link', { name: 'Investigar a posição completa' })).toHaveAttribute('href', `/finance/investigations.html?entidade=${ENT2}&corte=${DAY(0)}&iniciar=diagnosis`);
  await expect(page.getByRole('link', { name: 'Ver missões' })).toHaveAttribute('href', `/finance/missions.html?entidade=${ENT2}`);
  await page.getByRole('tab', { name: 'Covenants' }).click();
  await expect(page.getByText('Covenants não lidos')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Simular o EBITDA' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT2}&cenario=covenant`);
  await page.getByRole('tab', { name: 'Custos pagos' }).click();
  await expect(page.getByText('Ausência de lançamento não é custo zero.')).toBeVisible();
  await page.getByRole('tab', { name: 'Vencimentos' }).click();
  await expect(page.getByTestId('twin-unallocated')).toContainText('sem vencimento final nem cronograma registrado');
  await expect(page.getByRole('link', { name: 'Simular o saldo de caixa' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT2}&cenario=liquidity`);
});

test('Vencimentos: saldo sem data nenhuma não vira uma tabela de zeros', async ({ page }) => {
  await setup(page);
  await page.route('**/economic-twin/structure?**', (route) => { const data = structureOf(ENT2); data.covenants = data.guarantees = { status: 'unavailable', reason: 'source_unavailable' }; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) }); });
  await page.goto(`/finance/twin.html?entidade=${ENT2}#vencimentos`);
  const ladder = page.getByTestId('twin-ladder');
  await expect(ladder).toContainText('Nenhuma parte deste saldo tem data de vencimento que se possa usar.');
  await expect(ladder.getByTestId('twin-unallocated')).toContainText('sem vencimento final nem cronograma registrado');
  await expect(ladder.getByRole('table')).toHaveCount(0);
  await expect(ladder).not.toContainText(/R\$\s0,00/);
});

test('Vencimentos: saldo anterior a uma parcela vencida pede o saldo de hoje, não outro cronograma', async ({ page }) => {
  await setup(page);
  const reason = 'há parcelas vencidas depois do último saldo: atualize o saldo';
  await page.route('**/economic-twin/structure?**', (route) => { const data = structureOf(ENT2); for (const view of data.structure.by_currency) for (const left of view.ladder.unallocated) left.reason = reason; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) }); });
  await page.goto(`/finance/twin.html?entidade=${ENT2}#vencimentos`);
  await expect(page.getByTestId('twin-unallocated')).toContainText(reason);
  await expect(page.getByRole('link', { name: 'Atualizar saldos' })).toHaveAttribute('href', `/finance/portfolio.html?acao=atualizar-saldos&entidade=${ENT2}`);
  await expect(page.getByRole('link', { name: 'Registrar cronogramas' })).toHaveCount(0);
});

test('Visão do Twin: estrutura que falha mostra erro com nova tentativa, sem número', async ({ page }) => {
  await setup(page);
  let fail = true;
  await page.route('**/api/finance/economic-twin/structure?*', (route) => (fail ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Fonte indisponível.' }) }) : route.fallback()));
  await page.goto(`/finance/twin.html?entidade=${ENT}`);
  await expect(page.getByText('Não foi possível ler a estrutura')).toBeVisible();
  await expect(page.locator('#main')).not.toContainText('R$');
  fail = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('twin-currency')).toBeVisible();
});

test('Exposição ao CDI no Twin: saldo antigo não aparece como calculável nem na lista nem na conta por entidade', async ({ page }) => {
  await setup(page);
  const [ready] = TWIN.exposures;
  await page.route('**/api/finance/economic-twin/di-exposures?*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...TWIN, ipca: null,
    summary: { ...TWIN.summary, counts: { ...TWIN.summary.counts, calculable_di_252: 2, candidate_incomplete: 0 }, di_rows: 2, consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '4000000.00' }, blocking: [] } },
    exposures: [ready, { ...ready, facility_id: '00000000-0000-4000-8000-0000000000b9', name: 'Giro com saldo antigo', schedule_gaps: ['balance_older_than_last_due_date'] }, { ...ready, facility_id: '00000000-0000-4000-8000-0000000000b8', name: 'Giro do dia 30', schedule_gaps: ['due_day_after_28'] }] }) }));
  await page.goto('/finance/twin.html#cdi');
  await expect(page.getByTestId('twin-entity-row').first().getByRole('cell')).toHaveText([/Entidade Teste 1/, '2', '0', '2', /R\$/, 'Nenhuma em IPCA']);
  await page.goto('about:blank');
  await page.goto(`/finance/twin.html?entidade=${ENT}#cdi`);
  const first = page.getByTestId('twin-exposure').first();
  await expect(first).toContainText('Giro com saldo antigo');
  await expect(first).toContainText('Saldo antigo');
  await expect(first).toContainText('Sem um saldo mais novo, o efeito do CDI não é calculado.');
  await expect(first.getByRole('list')).toHaveCount(0);
  await expect(first.getByRole('link', { name: /^Registrar saldo/ })).toBeVisible();
  // O dia de vencimento está certo: é a conta que não o cobre. O passo não manda conferir a data.
  const limit = page.getByTestId('twin-exposure').filter({ hasText: 'Giro do dia 30' });
  await expect(limit).toContainText('nada a corrigir no registro');
  await expect(limit.getByRole('listitem')).toHaveText(['parcelas depois do dia 28 do mês, que a conta ainda não cobre']);
  await expect(limit.getByRole('link', { name: /Conferir datas/ })).toHaveCount(0);
  await expect(limit.getByRole('link', { name: /^Declarar as parcelas em Cenários/ })).toHaveAttribute('href', new RegExp(`economic-impact.html\\?entidade=${ENT}#juros$`));
  await expect(page.getByTestId('twin-exposure').nth(2)).toContainText('Calculável');
  await expect(page.getByTestId('twin-consolidated')).toContainText('Em 1 operação o saldo é anterior à última parcela vencida');
});

test('Exposição ao CDI no Twin: dívida contratada que ainda não começou diz a data e não pede termos nem saldo', async ({ page }) => {
  await setup(page);
  const [ready] = TWIN.exposures;
  const next = { ...ready, facility_id: '00000000-0000-4000-8000-0000000000b7', name: 'Capital de giro novo', classification: 'out_of_scope', reasons: ['starts_after_cutoff'], begins_on: '2027-04-15', balance: null, contract_version: null, missing_terms: [], conflicts: [] };
  await page.route('**/api/finance/economic-twin/di-exposures?*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...TWIN, ipca: null,
    summary: { ...TWIN.summary, counts: { ...TWIN.summary.counts, calculable_di_252: 1, candidate_incomplete: 0, out_of_scope: 1 }, di_rows: 1, consolidated_di_exposure: { status: 'complete', by_currency: { BRL: '2000000.00' }, blocking: [] } },
    exposures: [next, ready] }) }));
  await page.goto(`/finance/twin.html?entidade=${ENT}#cdi`);
  await expect(page.getByTestId('twin-consolidated')).toContainText('1 operação contratada ainda não começou e entra quando o saldo for registrado.');
  const row = page.getByTestId('twin-exposure').nth(1);
  await expect(row).toContainText('Capital de giro novo');
  await expect(row).toContainText('Ainda não começou');
  await expect(row).toContainText('A operação começa em 15/04/2027. Entra na conta quando o valor for liberado e o saldo, registrado.');
  await expect(row).not.toContainText(/Falta dado|Saldo não registrado|sem versão conhecida/);
  await expect(row.getByRole('link', { name: /^Registrar/ })).toHaveCount(0);
});

test('Exposição ao CDI no Twin: várias operações sem contrato levam ao registro em conjunto; uma só, não', async ({ page }) => {
  await setup(page);
  let copies = 2;
  await page.route('**/api/finance/economic-twin/di-exposures?*', (route) => {
    const loose = TWIN.exposures.find((row) => row.missing_terms.includes('contract'));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...TWIN, exposures: Array.from({ length: copies }, (_, i) => ({ ...loose, facility_id: `00000000-0000-4000-8000-0000000009${10 + i}`, name: `Giro ${i + 1}` })) }) });
  });
  await page.goto(`/finance/twin.html?entidade=${ENT}#cdi`);
  await expect(page.getByTestId('twin-register-contracts')).toContainText('2 operações esperam os termos do contrato.');
  await expect(page.getByTestId('twin-register-contracts').getByRole('link', { name: 'Registrar os contratos' })).toHaveAttribute('href', `/finance/portfolio.html?acao=registrar-contratos&entidade=${ENT}`);
  copies = 1;
  await page.reload();
  await expect(page.getByTestId('twin-exposure')).toHaveCount(1);
  await expect(page.getByTestId('twin-register-contracts')).toHaveCount(0);
});

test('Exposição ao CDI no Twin: entidade → operação → evidência, sem total parcial e sem esconder leitura que falhou', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/twin.html#cdi');
  const rows = page.getByTestId('twin-entity-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Entidade Teste 1');
  await expect(rows.nth(0)).toContainText('Total não consolidado');
  await expect(rows.nth(0).getByRole('cell').last()).toHaveText('0 de 1');
  // A segunda entidade falhou na leitura: diz isso, sem zero.
  await expect(rows.nth(1)).toContainText('Leitura indisponível. Nada é presumido.');
  await rows.nth(0).getByRole('button', { name: /Ver operações de Entidade Teste 1/ }).click();
  // Entidade → operações: as com pendência primeiro, cada uma com o que falta e a evidência usada.
  await expect(page.getByTestId('twin-consolidated')).toHaveAttribute('data-status', 'partial');
  await expect(page.getByTestId('twin-consolidated')).not.toContainText('R$');
  const exposures = page.getByTestId('twin-exposure');
  await expect(exposures).toHaveCount(3);
  await expect(exposures.nth(0)).toHaveAttribute('data-classification', 'candidate_incomplete');
  await expect(exposures.nth(0)).toContainText('nenhum saldo registrado até a data de corte');
  await expect(exposures.nth(0)).toContainText('operação sem contrato vinculado');
  await expect(exposures.nth(0)).toContainText('Saldo não registrado');
  await expect(exposures.nth(0).getByRole('link')).toHaveText(['Vincular contrato', 'Registrar saldo']);
  await expect(exposures.nth(0).getByRole('link', { name: /^Vincular contrato/ })).toHaveAttribute('href', /portfolio\.html\?acao=vincular-contrato#facility-/);
  // IPCA tem a própria leitura: o que falta aparece aqui, com o passo, e o total fica à parte do CDI.
  await expect(exposures.nth(1)).toContainText('Debênture IPCA');
  await expect(exposures.nth(1)).toContainText('Corrigida pelo IPCA, mas faltam termos, datas ou saldo para calcular.');
  await expect(exposures.nth(1).getByRole('link')).toHaveText(['Vincular contrato']);
  await expect(page.getByTestId('twin-ipca')).toContainText('0 de 1 operação tem termos, datas e saldo para calcular.');
  await expect(page.getByTestId('twin-ipca')).not.toContainText('R$');
  await expect(page.getByTestId('twin-ipca').getByRole('link', { name: 'Simular a inflação' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT}&cenario=ipca`);
  await expect(exposures.nth(2)).toContainText('Capital de giro Banco Sintético');
  await expect(exposures.nth(2)).toContainText('Contrato, versão 2');
  await expect(exposures.nth(2).getByRole('link', { name: 'Abrir o contrato' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  // Leitura por data de corte, sob a organização; a tela não pede nada além do snapshot.
  expect(seen.filter((q) => q.startsWith('economic-twin/di-exposures?')).every((q) => q.includes(`organization_id=${ORG}`) && /as_of=\d{4}-\d{2}-\d{2}/.test(q))).toBe(true);
  // Escolher a entidade que falhou mostra o erro dela, não a anterior.
  await page.getByLabel('Entidade', { exact: true }).selectOption(ENT2);
  await expect(page.getByText('Não foi possível ler o Twin de Entidade Teste 2')).toBeVisible();
  await expect(page.getByTestId('twin-exposure')).toHaveCount(0);
  noInternals(await page.locator('#main').innerText());
});

test('Missões: aprovação vencida não oferece execução, só o encerramento', async ({ page }) => {
  await setup(page);
  const expired = { ...PROPOSED, state: 'approved', version: 2, decided_by: ANALYST, decided_at: '2026-06-30T10:00:00Z', approval_expires_at: '2026-06-30T14:00:00Z' };
  await page.route('**/api/finance/economic-missions?**', async (route) => {
    const queue = new URL(route.request().url()).searchParams.get('queue');
    const data = queue === 'operations' ? buildOperationsQueue({ open: [expired], completed: [], tasks: new Map(), observations: new Map(), now: Date.now() }) : { rows: queue ? [] : [expired] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto(`/finance/missions.html?entidade=${ENT}`);
  await expect(page.getByTestId('operations-item')).toContainText('Aprovação vencida');
  const mission = page.locator('details.mission-item').first();
  await expect(mission.getByRole('button', { name: 'Encerrar missão vencida' })).toBeVisible();
  await expect(mission.getByRole('button', { name: 'Executar ação aprovada' })).toHaveCount(0);
  await expect(mission.getByTestId('resolution-trail').locator('[data-step="execution"]')).toHaveAttribute('data-state', 'stopped');
  await expect(mission.getByRole('heading', { name: 'Aprovação vencida' })).toBeVisible();
  await expect(mission).toContainText('O prazo da aprovação passou sem execução e nada foi feito.');
});

test('Missões: quando o prazo de comparação se completa, a missão de juros volta à fila sem ser dada como devida', async ({ page }) => {
  await setup(page);
  const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
  const done = { ...PROPOSED, kind: 'debt_service_review', state: 'completed', version: 4, decided_by: ANALYST, decided_at: ago(32), closed_at: ago(32), task_id: FAC(8), evidence: { task_id: FAC(8) } };
  await page.route('**/api/finance/economic-missions?**', async (route) => {
    const queue = new URL(route.request().url()).searchParams.get('queue');
    const data = queue === 'operations' ? buildOperationsQueue({ open: [], completed: [done], tasks: new Map([[FAC(8), 'done']]), observations: new Map(), now: Date.now() }) : { rows: queue ? [] : [done] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto(`/finance/missions.html?entidade=${ENT}`);
  const group = page.locator('[data-operations="comparable"]');
  await expect(group.getByRole('heading', { name: 'Comparações já possíveis (1)' })).toBeVisible();
  const item = group.getByTestId('operations-item');
  await expect(item).toContainText('Já dá para comparar');
  await expect(item).toContainText('30 dias da aprovação completados em');
  await expect(item).toContainText('A diferença não prova efeito da missão.');
  await expect(item.getByRole('link')).toHaveAttribute('href', new RegExp(`missao=${done.id}`));
  await expect(page.getByText('Reavaliação devida')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/comparavel-${test.info().project.name}.png`, fullPage: true });
  noInternals(await page.locator('#main').innerText());
});

test('Twin → investigação: o link só prepara; criar é um clique com a entidade e a data à vista', async ({ page }) => {
  await setup(page);
  const writes = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('economic-investigations')) writes.push(r.postDataJSON()); });
  await page.goto(`/finance/twin.html?entidade=${ENT}#covenants`);
  await page.getByRole('link', { name: 'Investigar os covenants' }).click();
  const start = page.getByTestId('investigation-start');
  await expect(start).toContainText('Nova investigação: Covenants e folgas');
  await expect(page.getByLabel('Entidade')).toHaveValue(ENT);
  await expect(page.getByLabel('Data de corte')).toHaveValue(DAY(0));
  expect(writes).toHaveLength(0);
  await start.getByRole('button', { name: 'Abrir esta investigação' }).click();
  await expect.poll(() => writes[0]).toMatchObject({ legal_entity_id: ENT, objective_kind: 'covenants', as_of: DAY(0) });
  // Link com tema desconhecido não oferece nada.
  await page.goto('/finance/investigations.html?iniciar=qualquer');
  await expect(page.getByRole('heading', { level: 1, name: 'Investigações econômicas' })).toBeVisible();
  await expect(page.getByTestId('investigation-start')).toHaveCount(0);
});

test('Investigações: o formulário da própria página cria a investigação na entidade e na data à vista', async ({ page }) => {
  await setup(page);
  const writes = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('economic-investigations')) writes.push(r.postDataJSON()); });
  await page.goto(`/finance/investigations.html?entidade=${ENT}`);
  await page.getByLabel('Título').fill('Dívida do semestre');
  await page.getByRole('button', { name: 'Abrir investigação' }).click();
  await expect.poll(() => writes[0]).toMatchObject({ legal_entity_id: ENT, objective_kind: 'debt_service', title: 'Dívida do semestre', as_of: DAY(0), premises: {} });
});

test('entidade escolhida segue a pessoa entre as telas, fica no endereço e não vem de link', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/twin.html');
  const scope = page.getByLabel('Entidade', { exact: true });
  await expect(scope).toHaveValue('grupo');
  const other = await scope.locator('option').last().getAttribute('value');
  await scope.selectOption(other);
  await expect(page).toHaveURL(new RegExp(`entidade=${other}`));
  for (const path of ['/finance/economic-center.html', '/finance/economic-impact.html', '/finance/investigations.html', '/finance/missions.html', '/finance/executive-report.html']) {
    await page.goto(path);
    await expect(page.locator('select[name=legal_entity_id], select[name=entidade]').first(), path).toHaveValue(other);
  }
  // Um link para outra entidade vale só na tela que ele abre.
  await page.goto('/finance/twin.html?entidade=grupo');
  await expect(scope).toHaveValue('grupo');
  await page.goto('/finance/missions.html');
  await expect(page.getByLabel('Entidade', { exact: true }).first()).toHaveValue(other);
});

test('Twin adia a nova consulta de CDI enquanto a aba está oculta', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/twin.html#cdi');
  await expect(page.getByTestId('twin-entity-row')).toHaveCount(2);
  const reads = () => seen.filter(q => q.startsWith('economic-twin/di-exposures?'));
  expect(reads()).toHaveLength(2);
  await page.getByRole('tab', { name: 'Estrutura da dívida' }).click();
  await expect(page.getByTestId('twin-currency').first()).toBeVisible();
  await page.getByLabel('Entidade', { exact: true }).selectOption(ENT2);
  await expect.poll(() => seen.some(q => q.startsWith('economic-twin/structure?') && q.includes(ENT2))).toBe(true);
  expect(reads()).toHaveLength(2);
  await page.getByRole('tab', { name: 'CDI e IPCA' }).click();
  await expect(page.getByText('Não foi possível ler o Twin de Entidade Teste 2')).toBeVisible();
  expect(reads()).toHaveLength(3);
});

test('lista de empresas que não carrega: a tela diz que não leu, não manda cadastrar, e lê de novo a pedido', async ({ page }) => {
  await setup(page);
  let down = true;
  await page.route('**/api/finance/entities?**', (route) => (down ? route.fulfill(OUT) : route.fallback()));
  for (const path of ['twin.html', 'economic-center.html', 'calendar.html', 'economic-impact.html', 'investigations.html', 'missions.html', 'data-quality.html', 'executive-report.html']) {
    await page.goto(`/finance/${path}`);
    await expect(page.getByRole('alert').filter({ hasText: 'Não foi possível ler as empresas do grupo' }), path).toBeVisible();
    await expect(page.getByText(/Nenhuma empresa cadastrada|Cadastre a empresa que tem a dívida/), path).toHaveCount(0);
    // Um aviso só: a página inteira já diz o que houve.
    await expect(page.locator('[data-entities-failed]'), path).toHaveCount(1);
  }
  await page.goto('/finance/twin.html');
  await expect(page.getByText('Não foi possível ler as empresas do grupo')).toBeVisible();
  down = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByText('Não foi possível ler as empresas do grupo')).toHaveCount(0);
  await expect(page.getByText('Capital de giro Banco Sintético').first()).toBeVisible();
});

test('sem empresa cadastrada continua sendo dito como ausência, e não como falha', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ json: { ok: true, rows: [], scope: 'group' } }));
  await page.goto('/finance/twin.html');
  await expect(page.getByText('Nenhuma empresa cadastrada')).toBeVisible();
  // Quem não administra o grupo lê quem faz, e não recebe um botão que o servidor recusaria.
  await expect(page.getByText('Quem cadastra é o administrador do grupo.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cadastrar empresa' })).toHaveCount(0);
  await expect(page.locator('[data-entities-failed]')).toHaveCount(0);
  // Acesso por empresa sem nenhuma liberada é outra situação: não falta cadastro, falta acesso.
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ json: { ok: true, rows: [], scope: 'entities' } }));
  await page.reload();
  await expect(page.getByText('Nenhuma empresa liberada para você')).toBeVisible();
});

test('administrador sem empresa cadastrada cadastra a primeira em qualquer tela econômica, e a tela abre nela', async ({ page }) => {
  await setup(page);
  const sent = [];
  let made = false;
  await page.route('**/api/finance/entities**', (route) => {
    if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); made = true; return route.fulfill({ status: 201, json: { ok: true, id: ENT } }); }
    return made ? route.fallback() : route.fulfill({ json: { ok: true, rows: [], scope: 'group', can_admin: true, base_currency: null } });
  });
  for (const path of ['twin.html', 'economic-center.html', 'calendar.html', 'economic-impact.html', 'investigations.html', 'missions.html', 'data-quality.html', 'executive-report.html']) {
    await page.goto(`/finance/${path}`);
    await expect(page.getByRole('button', { name: 'Cadastrar empresa' }), path).toBeVisible();
  }
  await page.goto('/finance/twin.html?acao=cadastrar-empresa');
  const dialog = page.getByRole('dialog', { name: 'Cadastre a empresa que tem a dívida' });
  const name = dialog.getByLabel(/^Razão social/);
  await expect(name).not.toHaveValue('');
  await name.fill('Serra Azul Alimentos Ltda.');
  await dialog.getByRole('button', { name: 'Cadastrar empresa' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Entidade', { exact: true })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ kind: 'legal_entity', legal_name: 'Serra Azul Alimentos Ltda.', country: 'BR', currency: 'BRL' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
