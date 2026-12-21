import { test, expect } from '@playwright/test';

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

async function setup(page) {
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
      if (url.searchParams.has('mission_id')) data = { mission: PROPOSED, events: [], task: null, outcome: null };
    }
    if (path === 'economic-twin/di-exposures') {
      if (url.searchParams.get('legal_entity_id') === ENT2) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Fonte indisponível.' }) });
      data = TWIN;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  return seen;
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
  await expect(main.getByRole('button', { name: 'Serviço da dívida sob alta de 2 p.p. no CDI' })).toBeVisible();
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
  await expect(main.locator('details.mission-item').first().locator('summary')).toContainText('Aguardando aprovação');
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

test('Visão do Twin: grupo → entidade → operação → evidência, sem total parcial e sem esconder leitura que falhou', async ({ page }) => {
  const seen = await setup(page);
  await page.goto('/finance/twin.html');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão do Digital Twin' })).toBeVisible();
  const rows = page.getByTestId('twin-entity-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Entidade Teste 1');
  await expect(rows.nth(0)).toContainText('Total não consolidado');
  // A segunda entidade falhou na leitura: diz isso, sem zero.
  await expect(rows.nth(1)).toContainText('Leitura indisponível. Nada é presumido.');
  // Entidade → operações: as com pendência primeiro, cada uma com o que falta e a evidência usada.
  await expect(page.getByTestId('twin-consolidated')).toHaveAttribute('data-status', 'partial');
  await expect(page.getByTestId('twin-consolidated')).not.toContainText('R$');
  const exposures = page.getByTestId('twin-exposure');
  await expect(exposures).toHaveCount(3);
  await expect(exposures.nth(0)).toHaveAttribute('data-classification', 'candidate_incomplete');
  await expect(exposures.nth(0)).toContainText('nenhum saldo registrado até a data de corte');
  await expect(exposures.nth(0)).toContainText('operação sem contrato vinculado');
  await expect(exposures.nth(0)).toContainText('Saldo não registrado');
  await expect(exposures.nth(1)).toContainText('Capital de giro Banco Sintético');
  await expect(exposures.nth(1)).toContainText('Contrato, versão 2');
  await expect(exposures.nth(1).getByRole('link', { name: 'Abrir o contrato' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  await expect(exposures.nth(2)).toContainText('Outro índice');
  await expect(page.getByRole('link', { name: 'Simular um choque no CDI' })).toHaveAttribute('href', `/finance/economic-impact.html?entidade=${ENT}`);
  await expect(page.getByRole('link', { name: 'Abrir investigações da entidade' })).toHaveAttribute('href', `/finance/investigations.html?entidade=${ENT}`);
  await expect(page.getByRole('link', { name: 'Ver missões da entidade' })).toHaveAttribute('href', `/finance/missions.html?entidade=${ENT}`);
  // Leitura por data de corte, sob a organização; a tela não pede nada além do snapshot.
  expect(seen.filter((q) => q.startsWith('economic-twin/di-exposures?')).every((q) => q.includes(`organization_id=${ORG}`) && /as_of=\d{4}-\d{2}-\d{2}/.test(q))).toBe(true);
  // Escolher a entidade que falhou mostra o erro dela, não a anterior.
  await rows.nth(1).getByRole('button', { name: 'Ver operações de Entidade Teste 2 Ltda' }).click();
  await expect(page.getByText('Não foi possível ler o Twin de Entidade Teste 2')).toBeVisible();
  await expect(page.getByTestId('twin-exposure')).toHaveCount(0);
  const text = await page.locator('#main').innerText();
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  expect(text).not.toMatch(/candidate_incomplete|calculable_di_252|balance_known_at_cutoff/);
});
