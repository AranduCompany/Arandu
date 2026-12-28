import { test, expect } from '@playwright/test';

// Acontecimentos econômicos na Central (ARA-24/ARA-44): do fato publicado à investigação. A API é simulada com dados SINTÉTICOS
// no formato de economic-twin/events; o cálculo e as recusas são provados nos testes unitários e na suíte contra o banco.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id('e1'), OPERATION = id('f7'), CDI_OPERATION = id('f8'), CONTRACT = id('c1'), INV = id('a1');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const source = (series) => ({ name: 'Banco Central do Brasil', series, page: 'https://dadosabertos.bcb.gov.br/' });
const row = (over = {}) => ({ facility_id: OPERATION, name: 'Empréstimo em dólar', contract_id: CONTRACT, currency: 'USD', outstanding: '500000.00', balance_as_of: '2026-12-01', evidence: { basis: 'contract', contract_version: 1 }, ...over });
const exposure = (over = {}) => ({ direct: [], related: [], undetermined: [], unsupported: [], active: 2, ...over });
const nothing = (reason) => ({ status: 'not_calculated', reason, stock: null, flow: null, operations: [] });
const fx = (over = {}) => ({ id: 'fx:2026-12', kind: 'fx', nature: 'fact', state: 'changed', before: { date: '2026-11-23', value: '5.0000' }, after: { date: '2026-12-23', value: '5.5000' }, since: '2026-11-23', known_from: '2026-01-02',
  change: { unit: 'pct', value: '10.00' }, revisions: [{ date: '2026-12-23', before: '5.4000', after: '5.5000', read_at: '2026-12-24T11:00:00.000Z' }], read_at: '2026-12-24T11:00:00.000Z', age_days: 1, source: source(1), exposure: exposure({ direct: [row()] }),
  impact: { status: 'calculated', reason: null, methodology: 'fx-translation-v1', hypothesis: 'fx_constant', stock: { delta: '250000.00', operations: 1 }, flow: { delta: '40000.00', operations: 1, horizon_months: 12 }, operations: [{ facility_id: OPERATION, stock: '250000.00', flow: '40000.00', reason: null }], incomplete: 0 },
  limit: { state: 'no_limit', limit: null }, investigation: null, ...over });
const events = [fx(),
  { id: 'ipca:2026-11', kind: 'ipca', nature: 'fact', state: 'changed', before: { date: '2026-10-01', value: '0.14' }, after: { date: '2026-11-01', value: '0.36' }, since: '2026-11-01', known_from: '2025-11-01', change: { unit: 'pp', value: '0.22' }, trailing: { after: { value: '4.8164' }, before: null }, revisions: [], read_at: '2026-12-24T11:00:00.000Z', age_days: 53, source: source(433), exposure: exposure(), impact: nothing('no_exposure'), limit: { state: 'no_limit', limit: null }, investigation: null },
  { id: 'selic:2026-09-17', kind: 'selic', nature: 'fact', state: 'steady', before: { date: '2026-09-16', value: '14.00' }, after: { date: '2026-12-24', value: '13.75' }, since: '2026-09-17', known_from: '2025-12-24', change: { unit: 'pp', value: '-0.25' }, revisions: [], read_at: '2026-12-24T11:00:00.000Z', age_days: 0, source: source(432), exposure: exposure({ related: [{ facility_id: CDI_OPERATION, name: 'Giro em CDI', contract_id: null, currency: 'BRL', outstanding: '9000000.00', balance_as_of: '2026-12-01' }] }), impact: nothing('selic_not_cdi'), limit: { state: 'no_limit', limit: null }, investigation: null },
  { id: null, kind: 'cdi', state: 'unavailable', before: null, after: null, read_at: null, source: source(12), exposure: exposure(), impact: nothing('no_reading'), limit: { state: 'no_limit', limit: null }, investigation: null }];
const structure = { structure: { status: 'available', ladder_status: 'available', operations_total: 1, operations: [{ facility_id: OPERATION, operation: 'Empréstimo em dólar', legal_entity_id: ENT, entity: 'Entidade Teste 1', institution: 'Banco Alfa', contract_id: CONTRACT, currency: 'USD', indexer: 'fixed', indexer_label: 'Prefixado', outstanding: '500000.00', balance_as_of: '2026-12-01', next_due_on: '2027-03-15', maturity_on: '2028-03-15' }], coverage: [], by_currency: [] },
  covenants: { status: 'available', counts: { not_measured: 0 }, items: [{ title: 'Dívida líquida sobre EBITDA', obligation_id: id('b1'), contract_id: CONTRACT, next: { due_on: '2027-01-31' }, attention: 'ok', last_measurement: null }] }, costs: { status: 'available', window: null, by_currency: [] } };
const investigation = { id: INV, organization_id: ORG, legal_entity_id: ENT, objective_kind: 'scenario', title: 'Dólar de R$ 5,0000 para R$ 5,5000 (23 de dez de 2026)', as_of: '2026-12-24', state: 'open', version: 1, premises: {}, premises_version: 1, created_at: '2026-12-24T12:00:00Z', updated_at: '2026-12-24T12:00:00Z' };

async function setup(page, { role = 'finance_manager', list = events, reply = null, failFirst = false, twin = structure } = {}) {
  const calls = { opened: [], reads: 0, steps: [] };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', '');
    let data = { rows: [] }, status = 200;
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: 'u1', role }], viewer_id: 'u1' };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste 1', legal_name: 'Entidade Teste 1 Ltda', status: 'active' }], scope: 'group', can_admin: false, base_currency: 'BRL' };
    if (path === 'economic-agent/status') data = { available: false, notice: 'Nenhum modelo de IA está habilitado neste ambiente.' };
    if (path === 'economic-agent/briefing') data = { model_used: false, entity: 'Entidade Teste 1', monitor: { enabled: false, note: null }, material_events: [], pending_decisions: [], pending_decisions_total: 0, in_flight: [], recent_results: [], suggestions: [], boundary: 'Resumo determinístico.' };
    if (path === 'economic-twin/structure') data = twin;
    if (path === 'economic-twin/events') { calls.reads += 1; if (failFirst && calls.reads === 1) { status = 502; data = { error: 'Fonte indisponível.' }; } else data = { events: typeof list === 'function' ? list(calls) : list, investigations_read: true }; }
    // Sem pesquisa no período: as expectativas têm a suíte delas (finance-market-expectations).
    if (path === 'economic-twin/expectations') { const kind = url.searchParams.get('event'); data = { kind, surveyed_kind: kind, as_of: '2026-12-24', survey_state: 'missing', survey: null, observed: null, result: null, if_confirmed: { status: 'not_calculated', reason: 'no_survey', stock: null, flow: null, operations: [] }, source: source(1) }; }
    if (path === 'economic-investigations/from-indicator') { calls.opened.push(request.postDataJSON()); [status, data] = reply?.(calls) ?? [201, { created: true, linked: 'created', investigation }]; }
    if (path === 'economic-investigations' && url.searchParams.has('investigation_id')) data = { investigation, steps: [], next: null };
    if (path === 'economic-investigations/steps') { calls.steps.push(request.postDataJSON()); data = { version: 2, step: { seq: 1, tool: 'plan_investigation', status: 'ok' } }; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status < 300 ? { ok: true, ...data } : data) });
  });
  return calls;
}
async function openCenter(page, search = '') {
  await page.goto(`/finance/economic-center.html${search}`);
  const rail = page.getByTestId('rail-economia');
  await expect(rail).toBeVisible();
  // No celular o bloco começa fechado.
  if (!(await rail.evaluate((node) => node.open))) await rail.locator('summary').click();
  return rail;
}

test('séries que o Arandu ainda não leu ficam numa linha só, e a que foi lida continua com a dela', async ({ page }) => {
  const blank = (kind) => ({ ...events[3], kind });
  let list = ['ipca', 'fx', 'selic', 'cdi'].map(blank);
  await setup(page, { list: () => list });
  const rail = await openCenter(page);
  await expect(rail.getByRole('listitem')).toHaveCount(1);
  await expect(rail.getByRole('listitem')).toContainText('IPCA, Dólar, Meta Selic e CDI: ainda não lidos');
  list = [events[1], blank('fx'), blank('cdi')];
  const again = await openCenter(page);
  await expect(again.getByRole('listitem')).toHaveCount(2);
  await expect(again.getByTestId('events-unread')).toContainText('Dólar e CDI: ainda não lidos');
});

test('do acontecimento à investigação: fato, operação, efeito separado por natureza e covenant do mesmo contrato', async ({ page }) => {
  const calls = await setup(page);
  const rail = await openCenter(page);
  await expect(rail.getByRole('listitem')).toHaveCount(4);
  await expect(rail.getByRole('listitem').first()).toContainText(/Dólar de R\$\s5,0000 para R\$\s5,5000/);
  await expect(rail.getByRole('listitem').first()).toContainText(/1 operação · \+R\$\s40\.000,00 nas parcelas em 12 meses/);
  await expect(rail).toContainText('Nenhuma operação desta entidade depende do IPCA');
  await expect(rail).toContainText('CDI: ainda não lido');
  await rail.getByRole('button', { name: /^Dólar/ }).click();
  const panel = page.getByTestId('event-panel');
  await expect(page).toHaveURL(/acontecimento=fx:2026-12/);
  await expect(panel.getByTestId('event-fact')).toContainText('+10,00%');
  await expect(panel.getByTestId('event-fact').getByRole('link', { name: 'Banco Central do Brasil, série 1' })).toBeVisible();
  await expect(panel.getByTestId('event-fact')).toContainText(/A fonte reviu o valor.*era R\$\s5,4000 e passou a R\$\s5,5000/);
  const operation = panel.getByTestId('event-operation');
  await expect(operation).toHaveCount(1);
  await expect(operation).toContainText(/US\$\s500\.000,00/);
  await expect(operation).toContainText('No contrato');
  await expect(operation.getByRole('link', { name: 'Contrato com Banco Alfa' })).toBeVisible();
  const effect = panel.getByTestId('event-effect');
  await expect(effect).toContainText(/\+R\$\s40\.000,00 em 12 meses/);
  await expect(effect).toContainText(/\+R\$\s250\.000,00/);
  await expect(effect).toContainText('não se somam');
  expect(await effect.innerText()).not.toMatch(/290\.000/);
  await expect(effect).toContainText('A empresa não declarou um limite nesta entidade');
  await expect(panel.getByTestId('event-covenants')).toContainText('O efeito sobre o índice não foi calculado.');
  expect(await panel.innerText()).not.toMatch(UUID);
  await expect(panel.getByRole('link', { name: 'Comparar cenários' })).toHaveAttribute('href', /cenario=fx#fatores$/);
  await panel.getByRole('button', { name: 'Investigar' }).click();
  await expect(page).toHaveURL(new RegExp(`investigations\\.html\\?entidade=${ENT}&investigacao=${INV}$`));
  expect(calls.opened).toEqual([{ organization_id: ORG, legal_entity_id: ENT, event_id: 'fx:2026-12' }]);
  // O plano da investigação nova é pedido uma vez; recarregar não pede outro.
  await expect.poll(() => calls.steps.length).toBe(1);
  expect(calls.steps[0]).toMatchObject({ investigation_id: INV, tool: 'plan_investigation' });
});

test('Selic é relação indireta, sem número; sem operação ligada não há o que investigar', async ({ page }) => {
  await setup(page);
  const rail = await openCenter(page);
  await rail.getByRole('button', { name: /^Meta Selic/ }).click();
  let panel = page.getByTestId('event-panel');
  await expect(panel.getByTestId('event-operations')).toContainText('Nenhuma das 2 operações ativas desta entidade depende da Meta Selic.');
  await expect(panel.getByTestId('event-related-list')).toContainText('Hipótese, não vínculo');
  await expect(panel.getByTestId('event-related')).toContainText('Giro em CDI');
  await expect(panel.getByTestId('event-effect')).toContainText('não converte a Meta Selic em CDI');
  await expect(panel.getByTestId('event-effect')).not.toContainText('R$');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page).not.toHaveURL(/acontecimento=/);
  await rail.getByRole('button', { name: /^IPCA/ }).click();
  panel = page.getByTestId('event-panel');
  await expect(panel).toContainText('Sem operação ligada, não há o que investigar nesta entidade.');
  await expect(panel.getByRole('button', { name: 'Investigar' })).toHaveCount(0);
  await expect(panel).toContainText('4,82%');
});

test('link abre o acontecimento; investigação em curso é continuada, não repetida', async ({ page }) => {
  const calls = await setup(page, { list: [fx({ investigation: { id: INV, title: investigation.title, state: 'open', active: true, used: 1 } })] });
  await openCenter(page, `?entidade=${ENT}&acontecimento=fx:2026-12`);
  const panel = page.getByTestId('event-panel');
  await expect(panel.getByTestId('event-follow')).toContainText('Aberta');
  await expect(panel.getByRole('button', { name: 'Investigar' })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'Continuar investigação' })).toHaveAttribute('href', new RegExp(`investigacao=${INV}`));
  expect(calls.opened).toEqual([]);
});

test('indicador que mudou nesse meio tempo: recusa explicada, lista relida e nada aberto', async ({ page }) => {
  const calls = await setup(page, { reply: () => [409, { error: 'O indicador mudou desde a última leitura. Atualize a tela e confira de novo.', code: 'economic_event_changed' }],
    list: (seen) => (seen.opened.length ? [fx({ id: 'fx:2027-01', after: { date: '2027-01-04', value: '5.6000' } })] : [fx()]) });
  const rail = await openCenter(page);
  await rail.getByRole('button', { name: /^Dólar/ }).click();
  const panel = page.getByTestId('event-panel');
  await panel.getByRole('button', { name: 'Investigar' }).click();
  await expect(panel.getByRole('alert')).toContainText('O indicador mudou');
  await expect(panel.getByRole('button', { name: 'Investigar' })).toBeEnabled();
  await expect(rail).toContainText(/para R\$\s5,6000/);
  expect(calls.opened).toHaveLength(1);
});

test('quem só consulta lê a cadeia sem o botão; falha de leitura não vira "nada mudou"', async ({ page }) => {
  await setup(page, { role: 'viewer', failFirst: true });
  const rail = await openCenter(page);
  await expect(rail).toContainText('Isso não indica que nada mudou.');
  await rail.getByRole('button', { name: 'Tentar de novo' }).click();
  await rail.getByRole('button', { name: /^Dólar/ }).click();
  const panel = page.getByTestId('event-panel');
  await expect(panel.getByTestId('event-operation')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Investigar' })).toHaveCount(0);
});

test('covenant que mede a dívida do grupo aparece à parte no painel, mesmo com a operação sem contrato', async ({ page }) => {
  const group = { title: 'Dívida líquida do grupo / EBITDA', obligation_id: id('b2'), contract_id: null, reach: { counts: 'debt', entities: null }, next: null, attention: 'outside_limit', overdue_periods: 0, last_measurement: { value: '3.8', period_end: '2026-09-30', within_limit: false } };
  await setup(page, { list: [fx({ exposure: exposure({ direct: [row({ contract_id: null, evidence: { basis: 'registry' } })] }) }), ...events.slice(1)], twin: { ...structure, covenants: { status: 'available', counts: {}, items: [...structure.covenants.items, group] } } });
  const rail = await openCenter(page);
  await rail.getByRole('listitem').first().getByRole('button').first().click();
  const panel = page.getByTestId('event-panel'), wide = panel.getByTestId('event-covenants-scope');
  await expect(wide.getByRole('heading', { name: 'Covenants que incluem esta dívida na conta' })).toBeVisible();
  await expect(wide.getByRole('listitem')).toHaveCount(1);
  await expect(wide).toContainText('Mede a dívida de todo o grupo');
  await expect(wide).toContainText('Medição fora do limite');
  await expect(wide).toContainText('O efeito sobre o índice não foi calculado.');
  await expect(panel.getByTestId('event-covenants')).toHaveCount(0);
});
