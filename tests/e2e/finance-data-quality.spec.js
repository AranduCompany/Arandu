import { test, expect } from '@playwright/test';
import { buildDataQuality } from '../../lib/finance/data-quality.mjs';
import { buildPaymentHistory } from '../../lib/finance/payment-history.mjs';

// Qualidade dos dados. API simulada com a mesma composição do servidor; escopo e fontes estão em tests/unit/portfolio/data-quality-api.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), MATRIZ = id(2), FILIAL = id(3), GIRO = id(10), LINHA = id(11), OK = id(12), CONTRACT = id(30), COV = id(40), DOC = id(50);
const RAW = /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|NaN|maturity_on|awaiting_data/;
const facility = (fid, name, more = {}) => ({ id: fid, name, provider_id: 'p1', provider_name: 'Banco Carteira', kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, status: 'active', source: 'declared',
  legal_entity_id: MATRIZ, contract_id: CONTRACT, maturity_on: '2028-03-18', verified_at: '2026-12-01T12:00:00Z', review_after_days: 90, schedule_version: 1, ...more });
const BASE = [facility(GIRO, 'Capital de giro', { maturity_on: null }), facility(LINHA, 'Linha sem saldo'), facility(OK, 'Equipamentos')];

async function setup(page, { role = 'finance_manager', more = {}, empty = false } = {}) {
  const calls = [], state = { balance: false, maturity: null, fail: false };
  const quality = (entity) => {
    const facilities = empty ? [] : BASE.map((row) => (row.id === GIRO && state.maturity ? { ...row, maturity_on: state.maturity } : row));
    const payments = facilities.filter((row) => row.id === OK).map((row) => ({ id: id(90), facility_id: row.id, entry_kind: 'payment', competence: '2026-11-01', paid_on: '2026-11-15', currency: 'BRL', verification_status: 'verified', principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null }));
    return buildDataQuality({ today: '2026-12-23', facilities, payments, history: buildPaymentHistory({ asOf: '2026-12-23', months: 3, payments, facilities, fees: [],
      repayments: [OK, GIRO].map((fid) => ({ facility_id: fid, schedule_version: 1, due_on: '2026-11-15', principal_amount: '100.00' })) }),
    structure: { ladder_status: 'available', operations: facilities.map((row) => { const known = row.id !== LINHA || state.balance; return { facility_id: row.id, operation: row.name, legal_entity_id: MATRIZ, entity: 'Matriz', institution: 'Banco Carteira', contract_id: row.contract_id, contract_version: 1, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI',
      outstanding: known ? '1000.00' : null, balance_state: known ? 'known' : 'missing', balance_as_of: known ? '2026-12-20T10:00:00Z' : null, maturity_on: row.maturity_on, schedule_state: known ? 'declared' : 'no_balance' }; }) },
    covenants: [{ id: COV, obligation_id: id(41), title: 'Dívida líquida / EBITDA', due_on: '2026-12-03', period_start: '2026-09-01', period_end: '2026-11-30', facts: { status: 'awaiting_data', metric: 'x', has_data: false } }],
    contracts: [{ id: CONTRACT, title: 'Cédula', ends_on: '2028-01-01' }], guarantees: [], facts: entity ? undefined : [{ extraction_id: DOC, title: 'Aditivo assinado', status: 'needs_review' }],
    sources: [{ name: 'CDI diário', publisher: 'Banco Central', through: '2026-12-22', collected_at: '2026-12-23T10:00:00Z' }], ...more });
  };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body, entity: url.searchParams.get('legal_entity_id') });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [{ id: 'p1', name: 'Banco Carteira' }], contracts: [{ id: CONTRACT, title: 'Cédula', legal_entity_id: MATRIZ, provider_id: 'p1' }] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [{ id: MATRIZ, legal_name: 'Matriz', status: 'active' }, { id: FILIAL, legal_name: 'Filial', status: 'active' }], scope: 'group', can_admin: false });
    if (path === 'data-quality') return state.fail ? json({ error: 'Fonte indisponível' }, 502) : json(quality(url.searchParams.get('legal_entity_id')));
    if (path === 'portfolio') return json({ facilities: BASE, balances: [], guarantees: [], views: {} });
    if (path === 'facility-balances') { state.balance = true; return json({ id: id(99) }, 201); }
    if (path === 'facilities') { state.maturity = body.maturity_on; return json({ id: GIRO }); }
    return json({ rows: [] });
  });
  return { calls, state };
}
const row = (page, name) => page.locator('.dq-row').filter({ hasText: name });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('resolver sem sair da tela: o saldo registrado relê a conferência e destrava o cronograma', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/data-quality.html');
  await expect(page.getByTestId('quality-summary')).toContainText('1 de 3');
  await expect(page.getByTestId('quality-summary')).toContainText('R$ 1.000,00');
  await expect(page.getByTestId('quality-summary')).toContainText('1 operação sem saldo fica fora desta conta');
  const line = row(page, 'Linha sem saldo');
  await line.locator('summary').click();
  await expect(line).toContainText('Fica fora da dívida total, da concentração e dos cenários.');
  await expect(line).toContainText('Depende do saldo para ser conferido.');
  await line.getByRole('button', { name: 'Registrar saldo: Linha sem saldo, saldo' }).click();
  const dialog = page.locator('dialog.drawer');
  await dialog.getByLabel('Saldo devedor').fill('1000');
  await dialog.getByRole('button', { name: 'Registrar fotografia' }).click();
  await expect(page.getByTestId('quality-summary')).toContainText('2 de 3');
  await expect(row(page, 'Linha sem saldo')).toContainText('Em dia');
  expect(calls.find((c) => c.path === 'facility-balances').body).toMatchObject({ facility_id: LINHA, outstanding_amount: '1000' });
});

test('escolher um dado filtra as operações, fica no endereço e o formulário abre no campo que falta', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/data-quality.html');
  await page.getByRole('button', { name: 'Vencimento: 2 de 3 operações em dia' }).click();
  await expect(page).toHaveURL(/dado=maturity/);
  await expect(page.locator('.dq-row')).toHaveCount(1);
  await expect(row(page, 'Capital de giro')).toContainText('Vencimento final não informado.');
  // Com um dado escolhido, só ele é listado; o resto continua a um clique.
  await expect(row(page, 'Capital de giro').locator('.dq-pending > li')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.dq-row')).toHaveCount(1);
  await row(page, 'Capital de giro').getByRole('button', { name: /^Completar cadastro/ }).click();
  const field = page.locator('dialog.drawer').getByLabel('Vencimento final');
  await expect(field).toBeFocused();
  await field.fill('2029-01-15');
  await page.locator('dialog.drawer').getByRole('button', { name: /^Salvar|^Registrar|^Gravar/ }).click();
  await expect(page.getByText('Todas as operações têm este dado em dia.')).toBeVisible();
  await page.getByRole('button', { name: 'Ver todas' }).click();
  await expect(page.locator('.dq-row')).toHaveCount(3);
});

test('parcela sem lançamento abre o pagamento já preenchido; covenant e documento levam ao registro', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/data-quality.html');
  await row(page, 'Capital de giro').locator('summary').click();
  await expect(row(page, 'Capital de giro')).toContainText('1 parcela vencida sem pagamento lançado: novembro de 2026.');
  await row(page, 'Capital de giro').getByRole('button', { name: /^Registrar pagamento/ }).click();
  await expect(page.locator('dialog.drawer').getByLabel('Principal')).toHaveValue('100.00');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-group=covenants]').getByRole('link', { name: 'Registrar medição' })).toHaveAttribute('data-record', `covenant:${COV}`);
  await expect(page.locator('[data-group=documents]').getByRole('link', { name: 'Conferir dados' })).toHaveAttribute('href', new RegExp(`extractions.html\\?id=${DOC}`));
  const text = await page.locator('main').innerText();
  expect(text).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('entidade: a leitura leva o recorte e os documentos saem com aviso', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/data-quality.html');
  await expect(page.locator('[data-group=documents]')).toBeVisible();
  await page.getByLabel('Entidade').selectOption(MATRIZ);
  await expect(page.locator('[data-group=documents]')).toHaveCount(0);
  await expect(page.getByText('Documentos aparecem na visão do grupo.')).toBeVisible();
  expect(calls.filter((c) => c.path === 'data-quality').at(-1).entity).toBe(MATRIZ);
});

test('quem só lê vê o que falta sem formulário; fonte não lida é dita e a falha geral pode ser refeita', async ({ page }) => {
  const { state } = await setup(page, { role: 'viewer', more: { guarantees: null, history: null, payments: null } });
  state.fail = true;
  await page.goto('/finance/data-quality.html');
  await expect(page.getByText('Não foi possível conferir os dados')).toBeVisible();
  state.fail = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('[data-group=guarantees]')).toContainText('Isso não quer dizer que estejam em dia.');
  await expect(page.getByTestId('quality-summary')).toContainText('0 de 3');
  await row(page, 'Linha sem saldo').locator('summary').click();
  await expect(row(page, 'Linha sem saldo')).toContainText('Os pagamentos não puderam ser lidos agora.');
  await expect(row(page, 'Linha sem saldo').getByRole('button')).toHaveCount(0);
});

test('sem operação ativa: a tela diz por onde começar', async ({ page }) => {
  await setup(page, { empty: true });
  await page.goto('/finance/data-quality.html');
  await expect(page.getByText('Nenhuma operação ativa')).toBeVisible();
  await expect(page.getByTestId('quality-summary')).toHaveCount(0);
});
