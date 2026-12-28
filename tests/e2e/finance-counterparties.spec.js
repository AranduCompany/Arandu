import { test, expect } from '@playwright/test';
import { buildComparison } from '../../lib/finance/comparison.mjs';
import { counterpartyBoard } from '../../lib/finance/counterparty-board.mjs';
import { covenantBoard } from '../../lib/finance/covenant-board.mjs';
import { buildDebtStructure } from '../../lib/finance/debt-structure.mjs';

// Contrapartes: dívida por instituição e efeito de cada proposta na concentração. API simulada com a composição do servidor;
// escopo e fontes estão em tests/unit/portfolio/counterparties-api.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, MATRIZ, FILIAL, ATLAS, BOREAL, NOVO, RFQ, GIRO, PONTE, LINHA] = [1, 2, 3, 10, 11, 12, 20, 30, 31, 32].map(id);
const RAW = /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|NaN/;
const TODAY = '2026-12-23';
const PROVIDERS = [[ATLAS, 'Atlas Bank'], [BOREAL, 'Banco Boreal'], [NOVO, 'Cedro Crédito']].map(([key, name]) => ({ id: key, name, kind: 'bank', status: 'active' }));

function board({ entity = null, read = true, pontal = '2027-01-15', stale = false, ended = [] } = {}) {
  const exposure = (facility_id, name, outstanding, legal_entity_id, more = {}) => ({ facility_id, name, legal_entity_id, status: 'active', currency: 'BRL', indexer: 'cdi', contract_id: null, balance: outstanding && { outstanding, as_of: TODAY }, ...more });
  const exposures = [exposure(GIRO, 'Capital de giro', '7000000.00', MATRIZ, { contract_id: id(40) }), exposure(PONTE, 'Ponte IPCA', '3000000.00', FILIAL), exposure(LINHA, 'Linha sem extrato', null, MATRIZ)].filter((row) => !entity || row.legal_entity_id === entity);
  const registry = new Map([[GIRO, { provider_id: ATLAS, provider: 'Atlas Bank', maturity_on: '2029-01-10' }], [PONTE, { provider_id: BOREAL, provider: 'Banco Boreal', maturity_on: pontal }], [LINHA, { provider_id: ATLAS, provider: 'Atlas Bank', maturity_on: null }]]);
  const structure = buildDebtStructure({ asOf: TODAY, exposures, registry, group: !entity, entryLimit: 5000, institutionLimit: 5000,
    scheduleItems: [stale ? { facility_id: GIRO, status: 'unavailable', reasons: ['payments_since_balance_unknown'] } : { facility_id: GIRO, status: 'available', cashflows: [{ due_on: '2027-02-10', principal: 2000000 }, { due_on: '2029-01-10', principal: 5000000 }] }] });
  return counterpartyBoard({ today: TODAY, structure, contracts: read ? [{ id: id(40), provider_id: ATLAS, status: 'active', ends_on: '2029-01-10' }, ...ended] : null,
    guarantees: [{ id: id(41), facility_id: GIRO, currency: 'BRL', committed_amount: '2400000.00' }], covenants: [] });
}

async function setup(page, { read = true, fail = false, usd = false, own = [], entity = null, pontal, unit = false, stale = false } = {}) {
  const calls = [], state = { fail };
  const terms = (offered_amount, more = {}) => ({ index: 'pre', offered_amount, interest_rate_month: 1.4, term_months: 24, ...more });
  const rfq = { id: RFQ, title: 'Nova linha', product: 'credit', status: 'comparing', revision: 1, demand: { amount: 5000000, purpose: 'capital_de_giro', term_months: 24 }, owner_id: 'u1', created_at: '2026-12-01T10:00:00Z', invites: [], ...(entity ? { legal_entity_id: entity } : {}),
    proposals: [[NOVO, 'Cedro Crédito', 5000000], [ATLAS, 'Atlas Bank', 5000000]].map(([provider_id, provider_name, amount], i) => ({ id: `p${i}`, provider_id, provider_name, status: 'submitted', currency: usd && i ? 'USD' : 'BRL', version: 1, rfq_revision: 1, submitted_at: '2026-12-10T10:00:00Z', terms: terms(amount, own[i]) })) };
  const overview = { organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], contracts: [], providers: PROVIDERS, rfqs: [rfq] };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', '');
    calls.push({ path, entity: url.searchParams.get('legal_entity_id') });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json(overview);
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role: 'finance_manager', display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [{ id: MATRIZ, legal_name: 'Matriz', status: 'active' }, { id: FILIAL, legal_name: 'Filial', status: 'active', ...(unit ? { kind: 'business_unit', parent_id: MATRIZ } : {}) }], scope: 'group', can_admin: false });
    if (path === 'rfqs') return json({ rows: [rfq], next: null });
    if (path === 'comparison') return json({ comparison: buildComparison(rfq.product, rfq.proposals, rfq.demand, { revision: 1 }) });
    if (path === 'counterparties') return state.fail ? json({ error: 'Fonte indisponível' }, 502) : json(board({ entity: url.searchParams.get('legal_entity_id'), read, pontal, stale }));
    return json({ rows: [] });
  });
  return { calls, state };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('dívida por instituição: participação, vencimento em 12 meses e vínculos; a operação sem saldo é dita', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  await expect(card).toContainText('Dívida em BRL: R$ 10.000.000,00');
  await expect(card).toContainText('1 operação sem saldo fica fora da conta');
  const rows = card.getByTestId('counterparty');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Atlas Bank');
  for (const text of ['70%', 'R$ 7.000.000,00', 'R$ 2.000.000,00', '10 de fev de 2027', '2 operações · 1 sem saldo · 1 contrato vigente · R$ 2.400.000,00 em garantia']) await expect(rows.first()).toContainText(text);
  await expect(rows.last()).toContainText('30%');
  await expect(rows.first().getByRole('link', { name: 'Atlas Bank' })).toHaveAttribute('data-record', `instituicao:${ATLAS}`);
  await expect(card.getByRole('link', { name: 'Ver vencimentos no Twin' })).toHaveAttribute('href', /twin\.html#vencimentos/);
  await expect(card.getByRole('link', { name: /Ver o caixa sem/ })).toHaveCount(0);
  expect(await card.innerText()).not.toMatch(RAW);
  for (const banned of [/melhor/i, /recomendad/i, /\bnota\b/i]) await expect(card.getByText(banned)).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('entidade: a leitura leva o recorte e a participação é refeita dentro dele', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  await card.getByLabel('Entidade da dívida').selectOption(FILIAL);
  await expect(card.getByTestId('counterparty')).toHaveCount(1);
  await expect(card.getByTestId('counterparty')).toContainText('100%');
  await expect(card.getByRole('link', { name: 'Ver vencimentos no Twin' })).toHaveAttribute('href', new RegExp(`entidade=${FILIAL}#vencimentos`));
  // O plano de caixa é de uma empresa: o caminho para ele aparece com a entidade escolhida.
  await expect(card.getByRole('link', { name: 'Ver o caixa sem Banco Boreal' })).toHaveAttribute('href', new RegExp(`economic-impact\\.html\\?entidade=${FILIAL}&cenario=liquidity&perda=${BOREAL}$`));
  expect(calls.filter((c) => c.path === 'counterparties').map((c) => c.entity)).toEqual([null, FILIAL]);
});

test('contrato cuja vigência terminou não é contado como vigente na linha da instituição', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/counterparties**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...board({ ended: [{ id: id(47), provider_id: ATLAS, status: 'active', ends_on: '2026-03-20' }, { id: id(48), provider_id: BOREAL, status: 'renewing', ends_on: '2026-03-20' }] }) }) }));
  await page.goto('/finance/providers.html');
  const rows = page.locator('#counterparty-exposure').getByTestId('counterparty');
  await expect(rows.first()).toContainText('1 contrato vigente · 1 contrato com a vigência encerrada');
  await expect(rows.last()).toContainText('1 contrato com a vigência encerrada');
  await expect(rows.last()).not.toContainText('contrato vigente');
});

test('covenants da instituição dizem quantos são do nível do grupo e das unidades da empresa escolhida', async ({ page }) => {
  await setup(page);
  let covenants = { total: 3, act: 0, outside: 0, group_level: 1, unit_level: 1 }, holder = ATLAS;
  await page.route('**/api/finance/counterparties**', (route) => {
    const data = board({ entity: new URL(route.request().url()).searchParams.get('legal_entity_id') });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...data, relations: data.relations.map((row) => (row.provider_id === holder ? { ...row, covenants } : row)) }) });
  });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure'), atlas = card.getByTestId('counterparty').filter({ hasText: 'Atlas Bank' });
  await expect(atlas).toContainText('3 covenants acompanhados');
  await expect(atlas).not.toContainText('das unidades');
  await card.getByLabel('Entidade da dívida').selectOption(MATRIZ);
  await expect(atlas).toContainText('3 covenants acompanhados (1 do nível do grupo, 1 das unidades)');
  covenants = { total: 1, act: 1, outside: 0, group_level: 0, unit_level: 1 };
  await page.reload();
  await card.getByLabel('Entidade da dívida').selectOption(MATRIZ);
  await expect(atlas).toContainText('1 covenant pede ação (das unidades)');
  // Com uma unidade em foco, a cláusula da empresa dela também é contada e nomeada.
  covenants = { total: 2, act: 0, outside: 0, group_level: 0, unit_level: 0, company_level: 1 };
  holder = BOREAL;
  await card.getByLabel('Entidade da dívida').selectOption(FILIAL);
  await expect(card.getByTestId('counterparty')).toHaveCount(1);
  await expect(card.getByTestId('counterparty').filter({ hasText: 'Banco Boreal' })).toContainText('2 covenants acompanhados (1 da empresa desta unidade)');
});

test('entidade: dívida no nível do grupo é dita, inclusive quando a empresa não tem operação', async ({ page }) => {
  await setup(page);
  await page.route('**/api/finance/counterparties**', (route) => {
    const entity = new URL(route.request().url()).searchParams.get('legal_entity_id'), data = entity ? { ...board({ entity }), ...(entity === FILIAL ? { by_currency: [], relations: [], operations: [] } : {}), group_level: { operations: 2, without_balance: 2, totals: [] } } : board();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...data }) });
  });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure'), note = card.getByTestId('group-level-debt');
  await expect(card.getByTestId('counterparty').first()).toBeVisible();
  await expect(note).toHaveCount(0);
  for (const entity of [MATRIZ, FILIAL]) {
    await card.getByLabel('Entidade da dívida').selectOption(entity);
    await expect(note).toContainText('2 operações no nível do grupo, sem uma empresa específica, ficam fora desta leitura: 2 sem saldo registrado.');
  }
  await expect(card).toContainText('Esta entidade não tem operação de dívida ativa.');
});

test('instituição sem dívida na entidade, mas com covenant, continua no cartão, com o caminho para as cláusulas', async ({ page }, info) => {
  await setup(page, { unit: true });
  const none = { total: 0, act: 0, outside: 0, group_level: 0, unit_level: 0, company_level: 0 };
  let empty = false, read = { contracts: true, guarantees: true, covenants: true };
  await page.route('**/api/finance/counterparties**', (route) => {
    const entity = new URL(route.request().url()).searchParams.get('legal_entity_id'), data = board({ entity });
    const linked = [{ provider_id: ATLAS, debt: [], contracts: { live: 0 }, guarantees: [], covenants: read.covenants ? { ...none, total: 4, act: 2, outside: 1, group_level: 4 } : null },
      { provider_id: NOVO, debt: [], contracts: { live: 1 }, guarantees: [], covenants: read.covenants ? none : null }];
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...data, read, by_currency: empty ? [] : data.by_currency, relations: entity ? [...(empty ? [] : data.relations), ...linked] : data.relations }) });
  });
  await page.goto(`/finance/providers.html?entidade=${FILIAL}`);
  const card = page.locator('#counterparty-exposure'), linked = card.getByTestId('linked-without-debt');
  await card.getByLabel('Entidade da dívida').selectOption(FILIAL);
  await expect(linked.getByRole('heading')).toHaveText('Sem dívida ativa nesta entidade, com vínculo que pesa nela');
  // Só contrato vigente, sem covenant nem garantia, não pesa na dívida: fica fora da lista.
  await expect(linked.getByRole('listitem')).toHaveCount(1);
  await expect(linked.getByRole('listitem')).toContainText('2 covenants pedem ação (do nível do grupo)');
  await expect(linked.getByRole('link', { name: 'Atlas Bank', exact: true })).toHaveAttribute('data-record', `instituicao:${ATLAS}`);
  await expect(linked.getByRole('link', { name: 'Ver covenants com Atlas Bank' })).toHaveAttribute('href', `/finance/covenants.html?provider_id=${ATLAS}&legal_entity_id=${FILIAL}`);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await card.screenshot({ path: `${process.env.SHOTS}/vinculo-sem-divida-${info.project.name}.png` });
  // Sem dívida nenhuma na entidade, o vínculo também aparece; e covenant não lido não vira "sem covenant".
  empty = true;
  await page.reload();
  await card.getByLabel('Entidade da dívida').selectOption(FILIAL);
  await expect(card).toContainText('Esta entidade não tem operação de dívida ativa.');
  await expect(linked.getByRole('listitem')).toHaveCount(1);
  read = { ...read, covenants: false };
  await page.reload();
  await card.getByLabel('Entidade da dívida').selectOption(FILIAL);
  await expect(card).toContainText('Covenants não puderam ser lidos agora.');
  await expect(linked).toHaveCount(0);
  // Na visão do grupo, toda instituição com vínculo tem dívida: a leitura chega e o bloco não existe.
  [empty, read] = [false, { ...read, covenants: true }];
  await card.getByLabel('Entidade da dívida').selectOption('all');
  await expect(card.getByTestId('counterparty')).toHaveCount(2);
  await expect(linked).toHaveCount(0);
});

test('fonte não lida é dita e a falha geral fica no cartão, com nova tentativa', async ({ page }) => {
  const { state } = await setup(page, { read: false, fail: true });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  await expect(card).toContainText('Não foi possível ler a dívida por instituição');
  await expect(page.locator('#provider-' + ATLAS)).toBeVisible();
  state.fail = false;
  await card.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(card.getByTestId('counterparty').first()).toContainText('contratos não puderam ser lidos agora');
});

test('comparação: cada proposta mostra a dívida hoje e depois; quitar uma operação refaz a conta', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#exposure-effect-panel');
  await expect(panel).toBeVisible();
  expect(calls.some((c) => c.path === 'counterparties')).toBe(false);
  await panel.locator('summary').click();
  const rows = panel.getByTestId('exposure-effect-row');
  // A ordem é a das propostas, não a do resultado.
  await expect(rows.first()).toContainText('Cedro Crédito');
  for (const text of ['Nenhuma registrada', 'R$ 5.000.000,00', '33,3%', 'Maior participação depois: Atlas Bank, 46,7%']) await expect(rows.first()).toContainText(text);
  for (const text of ['R$ 7.000.000,00', 'R$ 12.000.000,00', '70%', '80%']) await expect(rows.last()).toContainText(text);
  await panel.getByLabel('Esta contratação quita alguma operação atual?').selectOption(GIRO);
  await expect(rows.first()).toContainText('62,5%');
  await expect(rows.last()).toContainText('62,5%');
  await expect(rows.last()).toContainText('R$ 5.000.000,00');
  // Operação sem saldo não entra na escolha: não há quanto tirar.
  await expect(panel.locator('option', { hasText: 'Linha sem extrato' })).toHaveCount(0);
  for (const banned of [/melhor/i, /recomend/i, /vencedor/i]) await expect(panel.getByText(banned)).toHaveCount(0);
  expect(await panel.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('comparação: o plano de caixa abre com as propostas da solicitação já marcadas', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const link = page.locator('.analysis-tools').getByRole('link', { name: 'Ver no plano de caixa' });
  await expect(link).toBeVisible();
  const target = new URL(await link.getAttribute('href'), page.url());
  expect(target.pathname).toBe('/finance/economic-impact.html');
  const ids = target.searchParams.get('propostas').split(',');
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});

test('comparação: planos de caixa guardados aparecem como foram gravados e a versão que mudou é dita', async ({ page }, info) => {
  await setup(page);
  const outcome = (lowest, month, closing) => ({ lowest: { month, balance: lowest }, closing, first_negative_month: null, first_month_below_minimum: null, below_minimum: null });
  const plan = { id: id(70), title: 'Caixa do segundo semestre', as_of: '2026-12-20', saved_at: '2026-12-20T12:00:00Z', legal_entity_id: MATRIZ, entity_name: 'Matriz', horizon_months: 12, received_on: '2027-01-15', settles: { operation: 'Ponte', amount: '500000.00', interest_note: 'Os juros de Ponte não foram calculados.' }, minimum_cash: '100000.00',
    base: outcome('280000.00', '2027-02', '590000.00'), proposals: [{ proposal_id: 'p0', label: 'Cedro Crédito', version: 1, outcome: outcome('900000.00', '2026-12', '1080759.00') }, { proposal_id: 'p1', label: 'Atlas Bank', version: 3, outcome: outcome('726945.32', '2027-11', '726945.32') }] };
  const reads = [];
  await page.route('**/api/finance/economic-scenarios/cash-plans?**', async (route) => {
    reads.push(new URL(route.request().url()).searchParams.get('rfq_id'));
    await route.fulfill(reads.length === 1 ? { status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Fonte indisponível' }) } : { contentType: 'application/json', body: JSON.stringify({ ok: true, plans: [plan], truncated: false }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#cash-plans-panel');
  await expect(panel).toBeVisible();
  expect(reads).toEqual([]);
  await panel.locator('summary').click();
  await panel.getByRole('button', { name: 'Tentar novamente' }).click();
  const table = panel.getByRole('table', { name: 'Plano Caixa do segundo semestre' });
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('row').nth(1)).toContainText('Sem proposta');
  await expect(table.getByRole('row').nth(3)).toContainText('Calculado com a versão 3; a atual é a 1');
  await expect(panel).toContainText('Condições mudaram');
  await expect(panel).toContainText('quita Ponte');
  await expect(panel).toContainText('Os juros de Ponte não foram calculados.');
  await expect(panel.getByRole('link', { name: 'Reabrir premissas' })).toHaveAttribute('href', new RegExp(`entidade=${MATRIZ}&reabrir=${id(70)}`));
  expect(await panel.innerText()).not.toMatch(RAW);
  for (const banned of [/melhor/i, /recomend/i]) await expect(panel.getByText(banned)).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/planos-${info.project.name}.png` });
});

// Aprovação: quem decide vê o efeito no caixa que alguém calculou e a comparação enxuta, sem sair do pedido.
test('aprovação: efeito no caixa da proposta em aprovação e comparação aberta no que difere', async ({ page }, info) => {
  await setup(page);
  const outcome = (lowest, month, closing) => ({ lowest: { month, balance: lowest }, closing, first_negative_month: null, first_month_below_minimum: null, below_minimum: null });
  const plan = (n, title, proposals) => ({ id: id(n), title, as_of: '2026-12-20', saved_at: '2026-12-20T12:00:00Z', legal_entity_id: MATRIZ, entity_name: 'Matriz', horizon_months: 12, received_on: '2027-01-15', settles: null, minimum_cash: null, base: outcome('280000.00', '2027-02', '590000.00'), proposals });
  const cedro = { proposal_id: 'p0', label: 'Cedro Crédito', version: 1, outcome: outcome('900000.00', '2026-12', '1080759.00') };
  const atlas = { proposal_id: 'p1', label: 'Atlas Bank', version: 1, outcome: outcome('726945.32', '2027-11', '726945.32'), fees_known: false, checks: [{ code: 'expired_before_credit', text: 'A proposta vale até 10/01/2027, antes do crédito em 15/01/2027. Confirme com a instituição se as condições continuam.' }] };
  // O plano também estudou perder o Cedro: só a proposta de outra instituição entra no lugar.
  const loss = { institution: 'Cedro Crédito', on: '2027-03-31', called: '350000.00', outcome: outcome('-70000.00', '2027-03', '240000.00'), proposals: [{ proposal_id: 'p1', label: 'Atlas Bank', outcome: outcome('376945.32', '2027-11', '376945.32'), fees_known: false }] };
  const studied = plan(70, 'Caixa do segundo semestre', [cedro, atlas]);
  studied.base = { ...studied.base, margin: { state: 'room', monthly: '50000.00', pct: 12.5, month: '2027-02' } };
  const changes = { id: id(70), since: '2026-12-20T12:00:00.000Z', unread: [], covenants: [], operations: [{ facility_id: id(80), name: 'Giro CDI', lines: ['Cronograma de principal revisado.'] }] };
  let plans = [{ ...studied, stressed: { label: 'entradas −20%', ...outcome('90000.00', '2027-02', '190000.00') }, changes, loss }, plan(71, 'Só com o Cedro', [cedro])];
  await page.route('**/api/finance/economic-scenarios/cash-plans?**', (route) => route.fulfill({ json: { ok: true, plans, truncated: false } }));
  await page.route('**/api/finance/approvals?*', (route) => route.fulfill({ json: { ok: true, viewer_id: 'u1', rows: [{ id: 'ap1', rfq_id: RFQ, proposal_id: 'p1', proposal_version: 1, status: 'pending', stale: false, freshness: 'current', context_coverage: 'complete', viewer_can_act: true,
    requested_at: '2026-12-21T10:00:00Z', requested_by: 'u2', rationale: 'Prazo e valor atendem à demanda.', steps: [{ id: 's1', position: 1, approver_id: 'u1', status: 'pending' }] }] } }));
  await page.route('**/api/finance/covenants?**', (route) => route.fulfill({ json: { ok: true, ...covenantBoard({ rows: [NET], waivers: [], today: TODAY }) } }));
  await page.goto('/finance/approvals.html');
  const open = async () => { await page.locator('#request-ap1').getByRole('button', { name: 'Ver contexto' }).click(); return page.getByRole('dialog'); };
  let dialog = await open();
  const cash = dialog.getByTestId('approval-cash');
  const table = cash.getByRole('table', { name: 'Plano Caixa do segundo semestre' });
  await expect(table.getByRole('row')).toHaveCount(6);
  await expect(table.getByRole('row').nth(4)).toContainText('cobra R$ 350.000,00 em 31 de mar de 2027');
  await expect(table.getByRole('row').nth(5)).toContainText('Sem Cedro Crédito, com Atlas Bank');
  await expect(table.getByRole('row', { name: /Com Atlas Bank \(em aprovação\)/ })).toContainText('R$ 726.945,32');
  // Quem aprova vê que o saldo está sem as tarifas e que a proposta vence antes do crédito do plano.
  await expect(table.getByRole('row', { name: /^Com Atlas Bank/ }).getByText(/sem as tarifas/)).toHaveCount(2);
  await expect(table.getByRole('row', { name: /Com Cedro Crédito/ })).not.toContainText('sem as tarifas');
  await expect(cash).toContainText('Atlas Bank: A proposta vale até 10/01/2027, antes do crédito em 15/01/2027.');
  // O plano que não estudou a proposta em aprovação não responde à pergunta: é contado, não mostrado.
  await expect(cash.getByRole('table')).toHaveCount(1);
  await expect(cash).toContainText('1 plano guardado estudou só outras propostas desta solicitação.');
  // Estresse e folga gravados com o plano, e o aviso de que os registros já são outros.
  await expect(table.getByRole('columnheader').last()).toHaveText('Folga das entradas');
  await expect(table.getByRole('row').nth(1)).toContainText('com entradas −20%, R$ 190.000,00');
  await expect(table.getByRole('row').nth(1)).toContainText('12,5%');
  await expect(table.getByRole('row').nth(4)).toContainText('Não calculada');
  await cash.getByText('Registros mudaram').click();
  await expect(cash.getByRole('link', { name: 'Giro CDI' })).toBeVisible();
  await expect(cash).toContainText('Cronograma de principal revisado.');
  // Efeito na dívida: concentração da proposta em aprovação e, sob pedido, o limite do covenant com a mesma quitação.
  const debt = dialog.getByTestId('approval-debt');
  await expect(debt.getByTestId('exposure-effect-row')).toHaveCount(1);
  for (const text of ['Atlas Bank', '70%', '80%']) await expect(debt.getByTestId('exposure-effect-row')).toContainText(text);
  await debt.getByText('Covenants: esta proposta contra o limite').click();
  await expect(debt.getByLabel('Esta contratação quita alguma operação atual?')).toHaveCount(1);
  await debt.getByLabel('EBITDA (R$)', { exact: true }).fill('20000000');
  await debt.getByLabel('Dívida líquida hoje (R$)').fill('48000000');
  await debt.getByRole('button', { name: 'Calcular' }).click();
  await expect(debt.getByTestId('covenant-effect-row')).toContainText('Acima do limite');
  // Mudar a quitação na concentração limpa a conta, que já não vale; a nova usa a mesma escolha.
  await debt.getByLabel('Esta contratação quita alguma operação atual?').selectOption(GIRO);
  await expect(debt.getByTestId('covenant-effect-row')).toHaveCount(0);
  await debt.getByRole('button', { name: 'Calcular' }).click();
  await expect(debt.getByTestId('covenant-effect-row')).toContainText('Dentro do limite');
  await expect(debt).toContainText('Considera quitar Capital de giro (R$ 7.000.000,00).');
  for (const banned of [/melhor/i, /recomend/i]) await expect(debt.getByText(banned)).toHaveCount(0);
  expect(await debt.innerText()).not.toMatch(RAW);
  // Comparação enxuta: só diferenças, coluna em aprovação nomeada, origem por condição na solicitação.
  await expect(dialog.getByLabel('Foco da comparação')).toHaveValue('differences');
  await expect(dialog.getByText('Origem e contexto')).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: 'Ver a comparação completa, com a origem de cada condição' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}#comparacao`));
  if (!info.project.name.startsWith('mobile')) await expect(dialog.getByRole('columnheader', { name: /Atlas Bank/ })).toContainText('Em aprovação');
  await expect(dialog.getByRole('button', { name: 'Aprovar' })).toBeVisible();
  for (const banned of [/melhor/i, /recomend/i]) await expect(cash.getByText(banned)).toHaveCount(0);
  expect(await cash.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await dialog.screenshot({ path: `${process.env.SHOTS}/aprovacao-${info.project.name}.png` });
  // Sem plano com esta proposta: diz que não foi estudado e leva ao cálculo já com ela marcada.
  await page.keyboard.press('Escape');
  plans = [];
  dialog = await open();
  await expect(dialog.getByTestId('approval-cash')).toContainText('o efeito no caixa ainda não foi estudado');
  await expect(dialog.getByTestId('approval-cash').getByRole('link', { name: 'Ver no plano de caixa' })).toHaveAttribute('href', /economic-impact\.html\?propostas=p1/);
});

const clause = (n, title, facts, more = {}) => ({ id: id(n), obligation_id: id(n), title, kind: 'financial_covenant', contract_id: id(40), provider_id: ATLAS, legal_entity_id: null, owner_id: 'u1', source_clause: null, cancellation_reason: null,
  period_start: '2026-07-01', period_end: '2026-09-30', due_on: '2026-10-10', facts: { status: 'compliant', has_data: true, unit: 'ratio', operator: 'le', currency: null, measured_value: null, ...facts }, ...more });
const NET = clause(50, 'Dívida líquida / EBITDA', { metric: 'Dívida líquida / EBITDA', threshold: 2.5, measured_value: 2.1, factual_result: true }, { source_clause: 'Contrato Atlas — cláusula 11.2' });
const COVERAGE = clause(51, 'Cobertura de juros', { metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: 2 });
const GROSS = clause(52, 'Dívida bruta / EBITDA', { metric: 'Dívida bruta / EBITDA', threshold: 3 });
const LIQUIDITY = clause(53, 'Liquidez corrente', { metric: 'Liquidez corrente', operator: 'ge', threshold: 1.2 });
async function covenants(page, answers) {
  const reads = [];
  await page.route('**/api/finance/covenants?**', async (route) => {
    const rows = answers[Math.min(reads.length, answers.length - 1)];
    reads.push(new URL(route.request().url()).searchParams.get('format'));
    await route.fulfill(rows ? { contentType: 'application/json', body: JSON.stringify({ ok: true, ...covenantBoard({ rows, waivers: [], today: TODAY }) }) }
      : { status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Fonte indisponível' }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#covenant-effect-panel');
  await expect(panel).toBeVisible();
  expect(reads).toEqual([]);
  await panel.locator('summary').click();
  return { panel, reads, rows: panel.getByTestId('covenant-effect-row'), calc: panel.getByRole('button', { name: 'Calcular' }) };
}

test('solicitação de uma unidade: a cláusula da empresa entra na conta com o nome dela e pede os valores da empresa', async ({ page }, info) => {
  await setup(page, { entity: FILIAL, unit: true });
  const own = { ...GROSS, legal_entity_id: FILIAL }, company = { ...NET, legal_entity_id: MATRIZ }, group = COVERAGE;
  const { panel, rows, calc } = await covenants(page, [[own, company, group, { ...LIQUIDITY, legal_entity_id: BOREAL }]]);
  const clauses = panel.getByLabel('Cláusula');
  await expect(clauses.locator('option')).toHaveText(['Cobertura de juros (nível do grupo), ≥ 2x', 'Dívida bruta / EBITDA, ≤ 3x', 'Dívida líquida / EBITDA (Matriz), ≤ 2,5x']);
  await clauses.selectOption({ index: 1 });
  await expect(panel).not.toContainText('informe os valores d');
  await clauses.selectOption({ index: 2 });
  await expect(panel).toContainText('Cláusula de Matriz, a empresa desta unidade: informe os valores da empresa inteira.');
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20.000.000,00');
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('45.000.000,00');
  await calc.click();
  await expect(rows.first()).toContainText('2,5x');
  await clauses.selectOption({ index: 0 });
  await expect(panel).toContainText('Cláusula do nível do grupo: informe os valores do grupo.');
  // A de outra empresa fica fora, e a tela diz qual é.
  await expect(panel).toContainText('Fora desta conta, por serem de outra empresa ou unidade: Liquidez corrente');
  expect(await panel.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/clausula-da-empresa-${info.project.name}.png` });
});

test('a dívida de hoje pode vir da carteira, no alcance da cláusula escolhida; a cobertura de juros não a oferece', async ({ page }) => {
  await setup(page, { entity: FILIAL, unit: true });
  const asked = [];
  await page.route('**/api/finance/registered-debt?**', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('legal_entity_id'));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, registry: { on: TODAY, scope: 'entity_with_units', status: 'complete', movements_read: true, group_level: 1, guarantees: [], missing: [], oldest: TODAY, newest: TODAY,
      currencies: [{ currency: 'BRL', total: '45000000.00', operations: 1 }], operations: [{ facility_id: id(90), operation: 'Capital de giro', legal_entity_id: MATRIZ, currency: 'BRL', amount: '45000000.00', balance_as_of: TODAY }] } }) });
  });
  const { panel, rows, calc } = await covenants(page, [[{ ...GROSS, legal_entity_id: MATRIZ }, COVERAGE]]);
  const clauses = panel.getByLabel('Cláusula'), known = panel.getByTestId('registered-debt');
  await clauses.selectOption({ label: 'Cobertura de juros (nível do grupo), ≥ 2x' });
  await expect(known).toHaveCount(0);
  await clauses.selectOption({ label: 'Dívida bruta / EBITDA (Matriz), ≤ 3x' });
  await known.getByRole('button').click();
  await expect(known).toContainText('Fora da soma: 1 operação no nível do grupo, sem uma empresa específica.');
  await expect(known.getByLabel(/Caixa/)).toHaveCount(0);
  await known.getByRole('button', { name: 'Usar esta dívida' }).click();
  await expect(panel.getByLabel('Dívida bruta hoje (R$)')).toHaveValue('45.000.000,00');
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20.000.000,00');
  await calc.click();
  await expect(rows.first()).toContainText('Dívida bruta depois');
  expect(asked).toEqual([MATRIZ]);
  // O valor é da dívida daquela cláusula: em outra, o campo pede de novo.
  await clauses.selectOption({ label: 'Cobertura de juros (nível do grupo), ≥ 2x' });
  await clauses.selectOption({ label: 'Dívida bruta / EBITDA (Matriz), ≤ 3x' });
  await expect(panel.getByLabel('Dívida bruta hoje (R$)')).toHaveValue('');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('solicitação da empresa: a cláusula só da unidade é nomeada, e não entra na conta', async ({ page }) => {
  await setup(page, { entity: MATRIZ, unit: true });
  const { panel } = await covenants(page, [[{ ...GROSS, legal_entity_id: FILIAL }]]);
  await expect(panel).toContainText('Nenhum limite de dívida ou de cobertura de juros registrado');
  await expect(panel).toContainText('Fora desta conta, por serem de outra empresa ou unidade: Dívida bruta / EBITDA (Matriz › Filial).');
  await expect(panel.getByLabel('Cláusula')).toHaveCount(0);
});

test('comparação: cada proposta contra o limite de dívida, com o EBITDA informado e com a queda declarada', async ({ page }) => {
  const { calls } = await setup(page);
  const { panel, rows, calc } = await covenants(page, [[NET, LIQUIDITY]]);
  for (const text of ['Contrato Atlas — cláusula 11.2', 'Última medição: 2,1x', 'Fora desta conta, por não serem limite de dívida sobre EBITDA nem cobertura de juros: Liquidez corrente.']) await expect(panel).toContainText(text);
  // Sem os dois valores não há número: o erro diz o que falta e o foco vai para o campo.
  await calc.click();
  await expect(panel.getByRole('alert')).toHaveText('Informe o EBITDA em reais, maior que zero.');
  await expect(panel.getByLabel('EBITDA (R$)', { exact: true })).toBeFocused();
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20.000.000,00');
  await calc.click();
  await expect(panel.getByRole('alert')).toContainText('Informe a dívida líquida em reais');
  await expect(rows).toHaveCount(0);
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('45.000.000,00');
  await calc.click();
  await expect(panel).toContainText('Hoje: 2,25x. O limite permite mais R$ 5.000.000,00 de dívida líquida.');
  // Chegar exatamente ao limite ainda o atende.
  await expect(rows.first()).toContainText('Cedro Crédito');
  for (const text of ['R$ 50.000.000,00', '2,5x', 'Dentro do limite', 'Folga de R$ 0,00']) await expect(rows.first()).toContainText(text);
  await panel.getByLabel('Queda do EBITDA (%)').fill('10');
  await calc.click();
  await expect(panel).toContainText('Com o EBITDA 10% menor (R$ 18.000.000,00), sem contratar nada: 2,5x. Está exatamente no limite.');
  for (const text of ['Índice com EBITDA 10% menor', '2,78x', 'Acima do limite', 'R$ 5.000.000,00 além do limite']) await expect(rows.last()).toContainText(text);
  // Um centavo a mais não pode aparecer como "2,5x" dentro do limite.
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('45.000.000,01');
  await calc.click();
  await expect(rows.first().locator('.cpx-cell').nth(2)).toContainText('Acima do limite');
  await panel.getByLabel('Queda do EBITDA (%)').fill('100');
  await calc.click();
  await expect(panel.getByRole('alert')).toContainText('A queda do EBITDA vai de');
  await expect(rows).toHaveCount(0);
  for (const banned of [/melhor/i, /recomend/i, /vencedor/i]) await expect(panel.getByText(banned)).toHaveCount(0);
  expect(await panel.innerText()).not.toMatch(RAW);
  expect(calls.every((c) => !c.path.startsWith('covenants/'))).toBe(true);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('comparação: na dívida bruta, quitar uma operação tira o saldo dela; na líquida, não', async ({ page }) => {
  await setup(page);
  const { panel, rows, calc } = await covenants(page, [[NET, GROSS]]);
  await expect(panel.getByLabel('Esta contratação quita alguma operação atual?')).toHaveValue('');
  // Partir de dívida nova é suposição enquanto ninguém escolhe; a escolha tira o aviso.
  await expect(panel.getByText('A conta parte de dívida nova; se ela substitui uma operação, escolha qual.')).toBeVisible();
  await panel.getByLabel('Cláusula').selectOption({ label: 'Dívida líquida / EBITDA, ≤ 2,5x' });
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20000000');
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('40000000');
  await panel.getByLabel('Esta contratação quita alguma operação atual?').selectOption(GIRO);
  await expect(panel.getByText('A conta parte de dívida nova;')).toHaveCount(0);
  await calc.click();
  // A proposta (R$ 5 mi) é menor que o saldo quitado (R$ 7 mi): a diferença sai do caixa e a dívida líquida fica igual.
  await expect(rows.first()).toContainText('R$ 40.000.000,00');
  await panel.getByLabel('Cláusula').selectOption({ label: 'Dívida bruta / EBITDA, ≤ 3x' });
  await expect(rows).toHaveCount(0);
  await expect(panel.getByLabel('Dívida bruta hoje (R$)')).toHaveValue('40000000');
  await calc.click();
  await expect(rows.first()).toContainText('R$ 38.000.000,00');
  await expect(panel).toContainText('Considera quitar Capital de giro (R$ 7.000.000,00).');
  await expect(panel).toContainText('o saldo da operação quitada sai');
});

test('comparação: solicitação nascida de um contrato já traz marcada a operação dele, e a pessoa pode trocar', async ({ page }) => {
  await setup(page);
  let origin = 'fail';
  await page.route('**/api/finance/events?**', (route) => (origin === 'fail' ? route.fulfill({ status: 502, json: { ok: false, error: 'Fonte indisponível' } })
    : route.fulfill({ json: { ok: true, rows: [{ id: id(90), event_type: 'rfq_created_from_contract', metadata: { contract_id: origin } }] } })));
  const open = async () => {
    await page.goto(`/finance/rfq.html?id=${RFQ}`);
    await page.getByRole('tab', { name: 'Comparação' }).click();
    const panel = page.locator('#exposure-effect-panel');
    await panel.locator('summary').click();
    return { panel, payoff: panel.getByLabel('Esta contratação quita alguma operação atual?'), rows: panel.getByTestId('exposure-effect-row') };
  };
  // Sem a origem lida, nada é marcado e a tela diz que não conferiu.
  let view = await open();
  await expect(view.payoff).toHaveValue('');
  await expect(view.panel).toContainText('Não foi possível conferir agora se a solicitação nasceu de um contrato');
  origin = id(40);
  view = await open();
  await expect(view.payoff).toHaveValue(GIRO);
  await expect(view.panel).toContainText('A solicitação nasceu do contrato da operação Capital de giro.');
  await expect(view.rows.first()).toContainText('62,5%');
  await view.payoff.selectOption('');
  await expect(view.rows.first()).toContainText('33,3%');
  // Contrato sem operação na carteira não marca nenhuma outra.
  origin = id(41);
  view = await open();
  await expect(view.payoff).toHaveValue('');
});

test('comparação: proposta em outra moeda não soma com a dívida em reais', async ({ page }) => {
  await setup(page, { usd: true });
  const { panel, rows, calc } = await covenants(page, [[NET]]);
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20000000');
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('40000000');
  await calc.click();
  await expect(rows.last()).toContainText('Proposta em outra moeda: sem conta em reais.');
  const debt = page.locator('#exposure-effect-panel');
  await debt.locator('summary').click();
  await expect(debt.getByTestId('exposure-effect-row').first()).toContainText('33,3%');
  await expect(debt.getByTestId('exposure-effect-row').last()).toContainText('Proposta em outra moeda: fora desta conta.');
});

test('comparação: cobertura de juros soma os juros de cada proposta no período informado; sem CDI, só a proposta em CDI fica sem conta', async ({ page }) => {
  // 5 milhões com carência a 1% ao mês: 50 mil por mês. A outra é em CDI.
  await setup(page, { entity: MATRIZ, own: [{ interest_rate_month: 1, amortization: 'price', grace_months: 6 }, { index: 'cdi', index_spread: 3, amortization: 'sac', grace_months: 6 }] });
  let observed = null;
  await page.route('**/api/finance/economic-twin/events?**', (route) => route.fulfill(observed ? { json: { ok: true, events: [{ kind: 'cdi', state: 'steady', after: { value: observed, date: '2026-12-22' } }] } } : { status: 502, json: { ok: false, error: 'Fonte indisponível' } }));
  let { panel, rows, calc } = await covenants(page, [[NET, COVERAGE]]);
  await panel.getByLabel('Cláusula').selectOption({ label: 'Cobertura de juros (nível do grupo), ≥ 2x' });
  await expect(panel.getByLabel('Dívida líquida hoje (R$)')).toHaveCount(0);
  const fill = async () => {
    await panel.getByLabel('EBITDA do período (R$)').fill('4.600.000,00');
    await panel.getByLabel('Despesa financeira do período (R$)').fill('2.150.000,00');
  };
  await fill();
  await calc.click();
  // O período não é presumido: a cláusula pode ser apurada por trimestre ou em 12 meses.
  await expect(panel.getByRole('alert')).toHaveText('Escolha o período dos valores informados.');
  await panel.getByLabel('Período dos dois valores').selectOption('3');
  await calc.click();
  await expect(panel).toContainText('Hoje: 2,14x. O limite permite mais R$ 150.000,00 de despesa financeira no período.');
  for (const text of ['R$ 150.000,00', 'R$ 2.300.000,00', '2x', 'Dentro do limite', 'Folga de R$ 0,00']) await expect(rows.first()).toContainText(text);
  await expect(rows.last()).toContainText('Proposta em CDI: informe o CDI para ter a conta.');
  await panel.getByLabel('CDI (% ao ano)').fill('14,90');
  await panel.getByLabel('Queda do EBITDA (%)').fill('10');
  await calc.click();
  // Cobertura tem piso: o índice que não atende está abaixo dele.
  await expect(rows.last()).toContainText('Abaixo do mínimo');
  await expect(panel).not.toContainText('Acima do limite');
  await expect(rows.first()).toContainText('Índice com EBITDA 10% menor');
  await expect(panel).toContainText('CDI de 14,9% ao ano, constante. Tarifas, tributos e rendimento do dinheiro em caixa ficam fora.');
  // Juros de uma operação só saem com a operação escolhida.
  await panel.getByLabel('Juros da operação quitada no período (R$)').fill('100.000,00');
  await calc.click();
  await expect(panel.getByRole('alert')).toContainText('Escolha a operação que a contratação quita');
  await expect(rows).toHaveCount(0);
  await panel.getByLabel('Esta contratação quita alguma operação atual?').selectOption(PONTE);
  await calc.click();
  await expect(rows.first()).toContainText('R$ 2.200.000,00');
  await expect(panel).toContainText('Considera quitar Ponte IPCA, com R$ 100.000,00 de juros a menos.');
  for (const banned of [/melhor/i, /recomend/i, /vencedor/i]) await expect(panel.getByText(banned)).toHaveCount(0);
  expect(await panel.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/cobertura-${test.info().project.name}.png` });
  // Outra cláusula não herda o EBITDA de outro período; o dossiê leva as duas contas.
  await panel.getByLabel('Cláusula').selectOption({ label: 'Dívida líquida / EBITDA (nível do grupo), ≤ 2,5x' });
  await expect(panel.getByLabel('EBITDA (R$)', { exact: true })).toHaveValue('');
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20000000');
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('45000000');
  await panel.getByLabel('Queda do EBITDA (%)').fill('');
  await calc.click();
  await page.locator('#estudio-decisao').getByRole('button', { name: 'Abrir dossiê da análise' }).click();
  const dossier = page.locator('#dossie');
  await expect(dossier).toContainText('Valores informados nesta sessão: valores de um trimestre, EBITDA de R$ 4.600.000,00, despesa financeira de R$ 2.150.000,00, CDI de 14,9% ao ano');
  await expect(dossier).toContainText('dívida líquida de R$ 45.000.000,00');
  // Com o CDI lido, o campo já vem preenchido e diz de quando é.
  observed = '14.9000';
  await page.unroute('**/api/finance/covenants?**');
  ({ panel, rows, calc } = await covenants(page, [[COVERAGE]]));
  await expect(panel.getByLabel('CDI (% ao ano)')).toHaveValue('14,9');
  await expect(panel).toContainText('Último CDI lido do Banco Central, de 22 de dez de 2026.');
  await fill();
  await panel.getByLabel('Período dos dois valores').selectOption('12');
  await calc.click();
  await expect(rows.last()).toContainText('Juros da proposta no período');
});

test('comparação: falha na leitura dos covenants permite nova tentativa; sem limite de dívida, a tela diz e aponta o registro', async ({ page }) => {
  const { state } = await setup(page);
  state.fail = true;
  const { panel, calc } = await covenants(page, [null, [NET]]);
  await panel.getByRole('button', { name: 'Tentar novamente' }).click();
  // A carteira não pôde ser lida: a conta continua, sem a escolha da operação a quitar.
  await expect(calc).toBeVisible();
  await expect(panel).toContainText('As operações atuais não puderam ser lidas agora');
  await expect(panel.getByLabel('Esta contratação quita alguma operação atual?')).toHaveCount(0);
  await page.unroute('**/api/finance/covenants?**');
  const empty = await covenants(page, [[LIQUIDITY]]);
  await expect(empty.panel).toContainText('Nenhum limite de dívida ou de cobertura de juros registrado');
  await expect(empty.panel.getByRole('link', { name: 'Ver covenants' })).toHaveAttribute('href', /\/finance\/covenants\.html/);
});

test('dossiê da análise: leva caixa, dívida e covenant com as premissas, também no arquivo baixado', async ({ page }) => {
  await setup(page);
  let plans = null;
  await page.route('**/api/finance/economic-scenarios/cash-plans?**', (route) => route.fulfill(plans ? { json: { ok: true, plans, truncated: false } } : { status: 502, json: { ok: false, error: 'Fonte indisponível' } }));
  const { panel, calc } = await covenants(page, [[NET]]);
  const studio = page.locator('#estudio-decisao'), dossier = page.locator('#dossie');
  const open = async () => { await studio.getByRole('button', { name: 'Abrir dossiê da análise' }).click(); await expect(dossier.getByRole('heading', { name: 'Efeito no caixa' })).toBeVisible(); };
  // Antes de qualquer conta: a leitura que falhou e o que não foi estudado são ditos, sem número.
  await open();
  await expect(dossier).toContainText('Não foi possível ler os planos de caixa guardados agora. Esta seção está incompleta');
  await expect(dossier).toContainText('Cedro Crédito: de nenhuma dívida registrada para R$ 5.000.000,00 (33,3%).');
  await expect(dossier).toContainText('Considera a contratação como dívida nova.');
  await expect(dossier).toContainText('Nenhuma conta de covenant feita nesta sessão.');
  await page.keyboard.press('Escape');
  await panel.getByLabel('EBITDA (R$)', { exact: true }).fill('20000000');
  await panel.getByLabel('Dívida líquida hoje (R$)').fill('45000000');
  await panel.getByLabel('Esta contratação quita alguma operação atual?').selectOption(PONTE);
  await calc.click();
  const outcome = (lowest, month, closing) => ({ lowest: { month, balance: lowest }, closing, first_negative_month: null, first_month_below_minimum: null, below_minimum: null });
  plans = [{ id: id(70), title: 'Caixa do semestre', as_of: '2026-12-20', saved_at: '2026-12-20T12:00:00Z', legal_entity_id: MATRIZ, entity_name: 'Matriz', horizon_months: 12, received_on: '2027-01-15', settles: null, minimum_cash: null, base: outcome('280000.00', '2027-02', '590000.00'),
    proposals: [{ proposal_id: 'p0', label: 'Cedro Crédito', version: 1, outcome: outcome('900000.00', '2026-12', '1080759.00') }] }];
  await open();
  await expect(dossier).toContainText('Com Cedro Crédito: menor saldo R$ 900.000,00 em dez/2026, saldo no fim R$ 1.080.759,00.');
  // A quitação escolhida na conta do covenant vale para a dívida também, e é dita nas duas seções.
  await expect(dossier).toContainText('Considera quitar Ponte IPCA (R$ 3.000.000,00).');
  await expect(dossier).toContainText('Valores informados nesta sessão: EBITDA de R$ 20.000.000,00, dívida líquida de R$ 45.000.000,00, quitação de Ponte IPCA.');
  await expect(dossier).toContainText('Com Cedro Crédito: 2,35x, dentro do limite, com folga de R$ 3.000.000,00.');
  for (const banned of [/melhor/i, /vencedor/i]) await expect(dossier.getByText(banned)).toHaveCount(0);
  expect(await dossier.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar dossiê (HTML)' }).click()]);
  const html = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  for (const text of ['Efeito no caixa', 'Efeito na dívida por instituição', 'Limites de covenant', 'Caixa do semestre', '2,35x']) expect(html).toContain(text);
});

test('operação sem cronograma e com vencimento distante não aparece como zero a vencer', async ({ page }) => {
  await setup(page, { pontal: '2029-09-15' });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  await expect(card).toContainText('R$ 2.000.000,00 vencem em 12 meses, parcial: 1 operação sem cronograma');
  const boreal = card.getByTestId('counterparty').last();
  await expect(boreal).toContainText('Não informado');
  await expect(boreal).toContainText('1 operação sem cronograma');
  await expect(boreal).toContainText('15 de set de 2029');
  await expect(boreal).toContainText('vencimento final');
  await expect(boreal).not.toContainText('R$ 0,00');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('dívida vencida e saldo antigo são ditos pelo nome, com o caminho para atualizar os saldos', async ({ page }) => {
  await setup(page, { pontal: '2026-12-10', stale: true });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  await expect(card).toContainText(/vencimentos em 12 meses não informados: R\$\s3\.000\.000,00 com vencimento já passado e R\$\s7\.000\.000,00 com o saldo a atualizar/);
  await expect(card.getByTestId('counterparty').filter({ hasText: 'Banco Boreal' })).toContainText(/R\$\s3\.000\.000,00 com vencimento já passado/);
  await expect(card.getByTestId('counterparty').filter({ hasText: 'Atlas Bank' })).toContainText(/R\$\s7\.000\.000,00 com o saldo a atualizar/);
  await expect(card).not.toContainText('sem data');
  await expect(card.getByRole('link', { name: 'Atualizar saldos' })).toHaveAttribute('href', '/finance/portfolio.html?acao=atualizar-saldos');
  await card.getByLabel('Entidade').selectOption(FILIAL);
  // Só a dívida vencida: saldo novo não é o que falta.
  await expect(card).toContainText('com vencimento já passado');
  await expect(card.getByRole('link', { name: 'Atualizar saldos' })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('saldo sem data não aparece como "zero vence": o cabeçalho e a instituição dizem o que falta', async ({ page }) => {
  await setup(page, { pontal: null });
  await page.goto('/finance/providers.html');
  const card = page.locator('#counterparty-exposure');
  // No grupo há o que vence, e a parte sem data vai junto.
  await expect(card).toContainText(/R\$\s2\.000\.000,00 vencem em 12 meses, parcial: R\$\s3\.000\.000,00 sem data/);
  const ponte = card.getByTestId('counterparty').filter({ hasText: 'Banco Boreal' });
  await expect(ponte).toContainText('Não informado');
  await expect(ponte).toContainText('falta o vencimento ou o cronograma');
  await expect(ponte).not.toContainText(/R\$\s0,00/);
  // Só com essa dívida, nada se sabe sobre os 12 meses.
  await card.getByLabel('Entidade').selectOption(FILIAL);
  await expect(card).toContainText(/vencimentos em 12 meses não informados: R\$\s3\.000\.000,00 sem data/);
  await expect(card).not.toContainText(/R\$\s0,00/);
  expect(await card.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
