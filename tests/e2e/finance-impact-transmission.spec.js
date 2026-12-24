import { test, expect } from '@playwright/test';
import { impactTransmission } from '../../lib/finance/impact-transmission.mjs';

// Transmissão de impacto no Digital Twin (ARA-44): do acontecimento à decisão, elo por elo, com o mapa aceso no mesmo caminho.
// Dados SINTÉTICOS; a cadeia servida aqui sai do mesmo motor da API, para a tela nunca ser provada contra um formato inventado.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id('e1'), OTHER = id('e2'), DOLLAR = id('f7'), SECOND = id('f6'), GIRO = id('f8'), LOOSE = id('f9'), CONTRACT = id('c1'), COVENANT = id('b1'), INV = id('a1'), MISSION = id('d1');
const INTERNAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b(?:facility|contract|registry|undefined|null|NaN|not_calculated|no_change)\b|\d{4}-\d{2}-\d{2}/;
const source = { name: 'Banco Central do Brasil', series: 1, page: 'https://dadosabertos.bcb.gov.br/' };
const row = (over = {}) => ({ facility_id: DOLLAR, name: 'Empréstimo em dólar', contract_id: CONTRACT, currency: 'USD', outstanding: '500000.00', balance_as_of: '2026-12-01', evidence: { basis: 'contract', contract_version: 1 }, ...over });
const giro = row({ facility_id: GIRO, name: 'Giro CDI', contract_id: null, currency: 'BRL', outstanding: '900000.00' });
const exposure = (over = {}) => ({ direct: [], related: [], undetermined: [], unsupported: [], active: 3, ...over });
const none = (reason) => ({ status: 'not_calculated', reason, stock: null, flow: null, operations: [] });
const fx = (over = {}) => ({ id: 'fx:2026-12', kind: 'fx', nature: 'fact', state: 'changed', before: { date: '2026-11-23', value: '5.0000' }, after: { date: '2026-12-23', value: '5.5000' }, since: '2026-11-23', known_from: '2026-01-02', change: { unit: 'pct', value: '10.00' },
  revisions: [], first_read: { at: '2026-12-24T11:00:00.000Z', exact: true }, read_at: '2026-12-24T11:00:00.000Z', age_days: 1, source, exposure: exposure({ direct: [row(), row({ facility_id: SECOND, name: 'Segunda em dólar', contract_id: null, outstanding: null, evidence: { basis: 'registry' } })] }),
  impact: { status: 'calculated', reason: null, methodology: 'fx-translation-v1', hypothesis: 'fx_constant', stock: { delta: '250000.00', operations: 1 }, flow: { delta: '40000.00', operations: 1, horizon_months: 12 },
    operations: [{ facility_id: DOLLAR, stock: '250000.00', flow: '40000.00', reason: null, dues: [{ due_on: '2027-03-15', delta: '15000.00' }, { due_on: '2027-09-15', delta: '25000.00' }] }, { facility_id: SECOND, stock: null, flow: null, reason: 'balance_missing' }] },
  limit: { state: 'no_limit', limit: null }, investigation: null, ...over });
const selic = { ...fx(), id: 'selic:2026-12-10', kind: 'selic', before: { date: '2026-12-09', value: '14.00' }, after: { date: '2026-12-24', value: '13.75' }, since: '2026-12-10', change: { unit: 'pp', value: '-0.25' }, exposure: exposure({ related: [giro] }), impact: none('selic_not_cdi') };
const ipca = { ...fx(), id: 'ipca:2026-11', kind: 'ipca', before: { date: '2026-10-01', value: '0.14' }, after: { date: '2026-11-01', value: '0.36' }, change: { unit: 'pp', value: '0.22' }, trailing: { before: { value: '4.00' }, after: { value: '4.10' } }, exposure: exposure(), impact: none('no_exposure') };
const operation = (over) => ({ facility_id: DOLLAR, operation: 'Empréstimo em dólar', legal_entity_id: ENT, entity: 'Entidade Teste 1', institution: 'Banco Alfa', provider_id: id('ba'), contract_id: CONTRACT, contract_version: 1, currency: 'USD', indexer: 'pre', indexer_label: 'Prefixado', kind: 'term_loan',
  outstanding: '500000.00', balance_as_of: '2026-12-01', balance_state: 'known', next_due_on: '2027-03-15', maturity_on: '2028-01-31', ...over });
const structure = (group) => ({ structure: { status: 'available', ladder_status: 'available', operations_total: 3, by_currency: [], coverage: [], limitations: [], ladder: { by_currency: [] }, operations: [operation(), operation({ facility_id: SECOND, operation: 'Segunda em dólar', contract_id: null, outstanding: null }),
  operation({ facility_id: GIRO, operation: 'Giro CDI', institution: 'Banco Beta', provider_id: id('bb'), contract_id: null, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI', outstanding: '900000.00' }), ...(group ? [operation({ facility_id: LOOSE, operation: 'Linha sem entidade', legal_entity_id: null, entity: 'Nível de grupo' })] : [])] },
covenants: { status: 'available', items: [] }, costs: { status: 'available', by_currency: [], window: { from: '2026-01-01', to: '2026-12-24' } } });
const covenants = [{ obligation_id: COVENANT, title: 'Dívida líquida / EBITDA', contract_id: CONTRACT, operator: '≤', threshold: '3.5', unit: 'ratio', currency: null, attention: 'ok', last_measurement: { value: '3.2', period_end: '2026-09-30', within_limit: true }, next: { due_on: '2027-01-31' } }];

async function setup(page, { role = 'finance_manager', events = [fx(), ipca, selic], links = {}, fail = [] } = {}) {
  const calls = { opened: [], chains: [] }, broken = [...fail];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', '');
    let data = { rows: [] }, status = 200;
    if (path === 'organizations') data = { rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }] };
    if (path === 'overview') data = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa Teste Ltda' }, providers: [], contracts: [], rfqs: [], tasks: [] };
    if (path === 'members') data = { rows: [{ user_id: 'u1', role }], viewer_id: 'u1' };
    if (path === 'entities') data = { rows: [{ id: ENT, name: 'Entidade Teste 1', legal_name: 'Entidade Teste 1 Ltda', status: 'active' }, { id: OTHER, name: 'Entidade Teste 2', legal_name: 'Entidade Teste 2 Ltda', status: 'active' }], scope: 'group', can_admin: false, base_currency: 'BRL' };
    if (path === 'economic-agent/status') data = { available: false, notice: 'Nenhum modelo de IA está habilitado neste ambiente.' };
    if (path === 'economic-twin/structure') data = structure(!url.searchParams.get('legal_entity_id'));
    if (path === 'economic-twin/events') data = { events, investigations_read: true };
    if (path === 'economic-twin/transmission') {
      const kind = url.searchParams.get('event');
      calls.chains.push(kind);
      if (broken.length) { broken.pop(); status = 502; data = { error: 'Fonte indisponível.' }; }
      else data = { ...impactTransmission({ event: events.find((event) => event.kind === kind), structure: structure().structure, covenants, plan: null, saved: [], renegotiations: [], missions: [], ...links }), superseded: false };
    }
    // Sem pesquisa no período: as expectativas têm a suíte delas (finance-market-expectations).
    if (path === 'economic-twin/expectations') { const kind = url.searchParams.get('event'); data = { kind, surveyed_kind: kind, as_of: '2026-12-24', survey_state: 'missing', survey: null, observed: null, result: null, if_confirmed: { status: 'not_calculated', reason: 'no_survey', stock: null, flow: null, operations: [] }, source }; }
    if (path === 'economic-investigations/from-indicator') { calls.opened.push(request.postDataJSON()); [status, data] = [409, { error: 'O indicador mudou. Recarregue.', code: 'economic_event_changed' }]; }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status < 300 ? { ok: true, ...data } : data) });
  });
  return calls;
}
const start = async (page, search = '') => { await page.goto(`/finance/twin.html?entidade=${ENT}${search}#dependencias`); const chain = page.getByTestId('twin-chain'); await expect(chain).toBeVisible(); return chain; };
const step = (chain, name) => chain.locator('.chain-step').filter({ has: chain.page().locator('.chain-label > span:first-child').getByText(name, { exact: true }) });

test('escolher o dólar mostra o caminho inteiro, abre no efeito e acende o mapa', async ({ page }) => {
  const calls = await setup(page), chain = await start(page), map = page.getByTestId('twin-map'), panel = page.getByTestId('chain-panel');
  await expect(chain.locator('.chain-step')).toHaveCount(0);
  await chain.getByRole('button', { name: /^Dólar/ }).click();
  await expect(chain.locator('.chain-headline')).toHaveText(/2 operações ligadas\. \+R\$\s40\.000,00 nas parcelas dos próximos 12 meses, com o maior mês em set de 2027/);
  await expect(chain.locator('.chain-step')).toHaveCount(8);
  await expect(step(chain, 'Parcelas e saldo')).toHaveAttribute('aria-current', 'step');
  await expect(panel).toContainText('Parcelas e saldo são duas leituras da mesma dívida: não se somam.');
  await expect(page.getByTestId('chain-flow').locator('li')).toHaveText([/mar de 2027\+R\$\s15\.000,00/, /set de 2027\+R\$\s25\.000,00/]);
  await expect(panel.getByRole('listitem').filter({ hasText: 'Segunda em dólar: saldo não informado' })).toHaveCount(0);
  await expect(map.locator('.map-node').filter({ hasText: 'Empréstimo em dólar' })).toHaveClass(/is-on/);
  await expect(map.locator('.map-node').filter({ hasText: 'Giro CDI' })).not.toHaveClass(/is-on/);
  await expect(page).toHaveURL(/acontecimento=fx/);
  expect(calls.chains).toEqual(['fx']);
  expect(await page.locator('#main').innerText()).not.toMatch(INTERNAL);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('seguir elo a elo pelo teclado: covenant com folga, lacuna com a ação que resolve e o link guarda o ponto', async ({ page }) => {
  await setup(page);
  const chain = await start(page, '&acontecimento=fx&elo=operation'), panel = page.getByTestId('chain-panel');
  await expect(step(chain, 'Operação')).toHaveAttribute('aria-current', 'step');
  await expect(panel).toContainText(/Empréstimo em dólar\s*US\$\s500\.000,00/);
  await expect(panel.getByRole('listitem').filter({ hasText: 'saldo não informado.' }).getByRole('link', { name: 'Registrar saldo' })).toHaveAttribute('href', new RegExp(`acao=registrar-saldo#facility-${SECOND}$`));
  await panel.getByRole('button', { name: 'Seguir: parcelas e saldo' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeFocused();
  await panel.getByRole('button', { name: 'Seguir: risco' }).click();
  await expect(page).toHaveURL(/elo=risk/);
  const covenant = page.getByTestId('chain-covenant');
  await expect(covenant).toContainText('3,2x para limite ≤ 3,5x');
  await expect(covenant).toContainText('Pode variar 9,4% até o limite');
  await expect(covenant).toContainText('Hipótese: custo ou dívida maior aproxima o índice do limite.');
  await expect(panel).toContainText('O índice não foi recalculado.');
  await expect(panel.getByRole('link', { name: 'Montar plano de caixa' })).toHaveAttribute('href', new RegExp(`entidade=${ENT}&cenario=liquidity$`));
  expect(await page.locator('#main').innerText()).not.toMatch(INTERNAL);
});

test('filtrar por operação muda os números do elo e o caminho aceso no mapa', async ({ page }) => {
  await setup(page);
  const chain = await start(page, '&acontecimento=fx'), panel = page.getByTestId('chain-panel'), map = page.getByTestId('twin-map');
  await chain.getByRole('group', { name: 'Operação' }).getByRole('button', { name: 'Segunda em dólar' }).click();
  await expect(page.getByTestId('chain-flow')).toHaveCount(0);
  await expect(panel).not.toContainText('40.000,00');
  await expect(map.locator('.map-node').filter({ hasText: 'Empréstimo em dólar' })).not.toHaveClass(/is-on/);
  await step(chain, 'Contrato').click();
  await expect(panel).toContainText('Sem contrato vinculado');
  await expect(panel.getByRole('link', { name: 'Vincular contrato' })).toBeVisible();
});

test('Selic com dívida em CDI é hipótese: sem valor e sem elo adiante; IPCA sem operação diz que a cadeia para', async ({ page }) => {
  await setup(page);
  const chain = await start(page), panel = page.getByTestId('chain-panel');
  await chain.getByRole('button', { name: /^Meta Selic/ }).click();
  await expect(panel).toContainText('estas operações seguem o CDI, que é outra série');
  await expect(chain.locator('.chain-step:disabled')).toHaveCount(6);
  await expect(chain.getByTestId('chain-body')).not.toContainText('R$');
  await chain.getByRole('button', { name: /^IPCA/ }).click();
  await expect(chain.locator('.chain-headline')).toHaveText('Nenhuma operação depende do IPCA nesta entidade. A cadeia para aqui.');
  await expect(chain.getByRole('button', { name: 'Investigar' })).toHaveCount(0);
});

test('próximo passo: abre a investigação da mudança; missão que espera decisão vem antes; quem só lê não vê botão', async ({ page }) => {
  const calls = await setup(page);
  let chain = await start(page, '&acontecimento=fx');
  await chain.getByRole('button', { name: 'Investigar' }).click();
  await expect.poll(() => calls.opened.length).toBe(1);
  expect(calls.opened[0]).toEqual({ organization_id: ORG, legal_entity_id: ENT, event_id: 'fx:2026-12' });
  await expect.poll(() => calls.chains.length, 'a mudança já era outra: a cadeia é relida').toBeGreaterThan(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { events: [fx({ investigation: { id: INV, title: 'Dólar em alta', state: 'open', active: true } })], links: { missions: [{ id: MISSION, state: 'proposed', objective: 'Revisar a dívida em dólar', relation: 'investigation', legal_entity_id: ENT }] } });
  chain = await start(page, '&acontecimento=fx&elo=decision');
  await expect(chain.getByRole('link', { name: 'Abrir missão' })).toHaveAttribute('href', new RegExp(MISSION));
  await expect(page.getByTestId('chain-mission')).toContainText('Aguardando aprovação');
  await expect(page.getByTestId('chain-panel').getByRole('link', { name: 'Dólar em alta' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { role: 'viewer' });
  chain = await start(page, '&acontecimento=fx');
  await expect(chain.locator('.chain-step')).toHaveCount(8);
  await expect(chain.getByRole('button', { name: 'Investigar' })).toHaveCount(0);
});

test('falha ao ler a cadeia se recupera no lugar; no grupo a pessoa escolhe a entidade e vê o que ficou de fora', async ({ page }) => {
  await setup(page, { fail: [1] });
  let chain = await start(page, '&acontecimento=fx');
  await expect(chain).toContainText('Não foi possível seguir o impacto');
  await chain.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(chain.locator('.chain-step')).toHaveCount(8);
  await page.goto('/finance/twin.html?entidade=grupo#dependencias');
  chain = page.getByTestId('twin-chain');
  await expect(chain).toContainText('Linha sem entidade: registrada sem entidade, não entra em nenhum caminho.');
  await chain.getByRole('button', { name: /^Entidade Teste 1/ }).click();
  await expect(chain.getByRole('button', { name: /^Dólar/ })).toBeVisible();
});
