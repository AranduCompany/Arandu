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

test('covenant do grupo aparece mesmo fora do contrato da dívida: na cadeia, no mapa e no painel da operação, com o vínculo que ele tem', async ({ page }) => {
  const group = { obligation_id: id('b2'), title: 'Dívida líquida do grupo / EBITDA', contract_id: id('c9'), legal_entity_id: null, entity: 'Nível de grupo', operator: '≤', threshold: '2.5', unit: 'ratio', currency: null, attention: 'awaiting_data', overdue_periods: 1, overdue_since: '2026-12-03',
    reach: { counts: 'debt', entities: null }, last_measurement: { value: '2.1', period_end: '2026-08-31', within_limit: true }, next: null };
  const other = { ...group, obligation_id: id('b3'), title: 'Dívida da outra empresa', legal_entity_id: OTHER, reach: { counts: 'debt', entities: [OTHER] } };
  await setup(page, { links: { covenants: [...covenants, group, other] } });
  await page.route('**/economic-twin/structure?**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...structure(), covenants: { status: 'available', items: [...covenants, group, other] } }) }));
  const chain = await start(page, '&acontecimento=fx&elo=risk'), panel = page.getByTestId('chain-panel'), map = page.getByTestId('twin-map'), summary = page.getByTestId('map-summary');
  await expect(step(chain, 'Risco')).toContainText('1 covenant ligado e 1 que inclui esta dívida na conta');
  await expect(panel.getByRole('heading', { name: 'Covenants que incluem esta dívida na conta' })).toBeVisible();
  const wide = page.getByTestId('chain-covenant').filter({ hasText: 'Dívida líquida do grupo / EBITDA' });
  await expect(wide).toContainText('Mede a dívida de todo o grupo');
  await expect(wide).toContainText('Medição em atraso');
  await expect(wide).toContainText('1 período vencido sem medição registrada, desde 03 de dez de 2026');
  await expect(panel.getByRole('listitem').filter({ hasText: 'há medição vencida. A folga conhecida é a da última medida.' }).getByRole('link', { name: 'Abrir covenant' })).toBeVisible();
  await expect(panel).not.toContainText('Dívida da outra empresa');
  // Sem contrato, a segunda operação só entra pela conta.
  await chain.getByRole('group', { name: 'Operação' }).getByRole('button', { name: 'Segunda em dólar' }).click();
  await expect(page.getByTestId('chain-covenant')).toHaveCount(1);
  await expect(panel).toContainText('Nenhum covenant financeiro ativo nesses contratos.');
  const node = (name) => map.locator('.map-node').filter({ has: page.getByText(name, { exact: true }) });
  await expect(map.getByTestId('map-loose-covenants')).toContainText('1 covenant fica fora do mapa: não está no contrato destas operações nem diz que a dívida delas entra na conta.');
  await node('Dívida líquida do grupo / EBITDA').click();
  await expect(node('Segunda em dólar')).toHaveClass(/is-on/);
  await expect(summary).toContainText('Mede a dívida de todo o grupo, em qualquer contrato.');
  await node('Segunda em dólar').click();
  await expect(summary).toContainText('Sem contrato vinculado: não dá para saber que covenants a prendem. Dívida líquida do grupo / EBITDA inclui esta dívida na conta.');
  await summary.getByRole('button', { name: 'Abrir operação' }).click();
  await expect(page.getByRole('dialog', { name: 'Segunda em dólar' }).getByTestId('operation-wide-covenants')).toContainText('Mede a dívida de todo o grupo. Última medição em 31 de ago de 2026');
  // Nome longo de cláusula não toma a coluna da situação: no celular ela saía com uma letra por linha.
  const facts = page.getByRole('dialog', { name: 'Segunda em dólar' }).getByTestId('operation-wide-covenants').locator('dl');
  expect(await facts.evaluate((dl) => dl.querySelector('dd').clientWidth / dl.clientWidth)).toBeGreaterThan(0.45);
  await page.keyboard.press('Escape');
  expect(await page.locator('#main').innerText()).not.toMatch(INTERNAL);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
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

test('renegociação contratada mostra o estado e as propostas que recebeu; a aberta sem resposta diz que ainda não há', async ({ page }) => {
  const deal = (n, over) => ({ rfq_id: `00000000-0000-4000-8000-00000000d00${n}`, response_deadline: null, contract_id: CONTRACT, ...over });
  await setup(page, { links: { renegotiations: [deal(1, { title: 'Troca do dólar', status: 'contracted', proposals: 1 }), deal(2, { title: 'Alongamento', status: 'open', proposals: 0 }), deal(3, { title: 'Rascunho de troca', status: 'draft', proposals: 0 })] } });
  const chain = await start(page, '&acontecimento=fx&elo=alternative'), item = (name) => page.getByTestId('chain-panel').getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
  await expect(step(chain, 'Alternativas')).toContainText('2 renegociações em curso e 1 renegociação contratada');
  await expect(item('Troca do dólar')).toContainText('Contratada · 1 proposta recebida');
  await expect(item('Alongamento')).toContainText('Aberta · nenhuma proposta ainda');
  await expect(item('Rascunho de troca')).toContainText('Rascunho');
  await expect(item('Rascunho de troca')).not.toContainText('proposta');
});
