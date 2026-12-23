import { test, expect } from '@playwright/test';
import { paymentLedger } from '../../lib/finance/payment-ledger.mjs';
import { buildPaymentHistory } from '../../lib/finance/payment-history.mjs';

// Pagamentos de uma operação: lançar, conferir e estornar. API simulada com a mesma composição do servidor; papel, segregação e
// histórico imutável estão testados no banco (tests/database).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), OP = id(60), DEAD = /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|NaN|bank_statement|unverified/i;
const facility = { id: OP, name: 'Capital de giro', provider_id: 'p1', provider_name: 'Banco Carteira', kind: 'working_capital', currency: 'BRL', indexer: 'cdi', spread_pct_year: 2.1, status: 'active', source: 'declared', maturity_on: '2028-03-18', verified_at: '2026-12-20T12:00:00Z', review_after_days: 90, schedule_version: 1 };
const values = { principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null };
const payment = (n, month, amounts, more = {}) => ({ id: id(n), facility_id: OP, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', schedule_due_on: null, source_type: 'bank_statement', source_reference: 'Extrato, linha 14', evidence_reference: 'Comprovante 881',
  verification_status: 'verified', verified_by: 'u1', verified_at: `${month}-17T12:00:00Z`, verification_reason: 'Igual ao extrato', recorded_by: 'u2', recorded_at: `${month}-16T12:00:00Z`, ...values, ...amounts, ...more });
const repayments = ['2026-09', '2026-10', '2026-11'].map((month) => ({ facility_id: OP, schedule_version: 1, due_on: `${month}-15`, principal_amount: '80000.00' }));

async function setup(page, { role = 'finance_manager', viewer = 'u1', facilities = [facility] } = {}) {
  const calls = [], state = { fail: {}, payments: [payment(1, '2026-09', { principal_amount: '80000.00', interest_amount: '9100.50' }), payment(2, '2026-10', { principal_amount: '80000.00' }, { verification_status: 'unverified', verified_by: null, verified_at: null, verification_reason: null })] };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (state.fail[path]) return json(state.fail[path].body, state.fail[path].status);
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [], contracts: [] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }, { user_id: 'u2', role: 'analyst', display_name: 'Rafael Menezes' }], viewer_id: viewer });
    if (path === 'entities') return json({ rows: [], scope: 'group', can_admin: false });
    if (path === 'portfolio') return json({ facilities: [facility], balances: [{ facility_id: OP, as_of: '2026-12-01', outstanding_amount: 900000, used_limit_amount: null }], guarantees: [], exposures: [], concentration_limits: [], views: { refinancing_windows: [], review_due: [], by_currency: [] }, debt_schedule: { items: [] } });
    if (path === 'spend/history') return json({ ...buildPaymentHistory({ asOf: '2026-12-23', months: Number(url.searchParams.get('months')), payments: state.payments, repayments, facilities, providerNames: new Map([['p1', 'Banco Carteira']]), fees: [] }), scope: 'group', entities: {}, boundary: '' });
    if (path === 'facility-payments' && request.method() === 'GET') return json(paymentLedger({ facility, payments: state.payments, repayments, today: '2026-12-23' }));
    if (path === 'facility-payments') { state.payments.push(payment(9, body.competence.slice(0, 7), body, { ...body, recorded_by: viewer, verification_status: 'unverified', verified_by: null, verified_at: null, verification_reason: null })); return json({ id: id(9) }, 201); }
    if (path === 'facility-payments/verify') { Object.assign(state.payments.find((row) => row.id === body.payment_id), { verification_status: body.status, verified_by: viewer, verified_at: '2026-12-23T12:00:00Z', verification_reason: body.reason }); return json({ id: body.payment_id }); }
    if (path === 'facility-payments/reverse') { state.payments.push({ ...state.payments.find((row) => row.id === body.payment_id), id: id(10), entry_kind: 'reversal', reverses_payment_id: body.payment_id, evidence_reference: body.reason, recorded_by: viewer, recorded_at: '2026-12-23T12:00:00Z' }); return json({ id: id(10) }, 201); }
    return json({ rows: [] });
  });
  return { calls, state, sent: (path) => calls.filter((c) => c.path === path && c.method === 'POST').map((c) => c.body) };
}
const section = (page) => page.getByTestId('record-payments');
const form = (page) => page.locator('dialog.drawer').last();
const open = async (page) => { await page.goto(`/finance/tasks.html?painel=operacao:${OP}`); await expect(section(page).locator('.pay-row').first()).toBeVisible(); };

test('parcela vencida sem lançamento: o formulário já vem com ela, e o que a fonte não informa não vira zero', async ({ page }) => {
  const { sent } = await setup(page);
  await open(page);
  await expect(section(page)).toContainText('Novembro de 2026: parcela de R$ 80.000,00 vencida, sem pagamento lançado.');
  await section(page).getByRole('button', { name: 'Registrar pagamento de novembro de 2026' }).click();
  await expect(form(page).getByLabel('Data do pagamento')).toHaveValue('2026-11-15');
  await expect(form(page).getByLabel('Principal')).toHaveValue('80000.00');
  await form(page).getByLabel('Juros').fill('8750.25');
  await expect(form(page).getByText('Valores pagos em BRL')).toBeVisible();
  await expect(form(page).locator('.pay-total')).toContainText('R$ 88.750,25');
  await form(page).getByLabel('Referência da fonte').fill('Extrato de novembro, linha 9');
  await form(page).getByLabel('Comprovante').fill('Comprovante 902');
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(section(page).locator('.pay-open')).toHaveCount(0);
  expect(sent('facility-payments')).toEqual([{ facility_id: OP, competence: '2026-11-01', paid_on: '2026-11-15', currency: 'BRL', principal_amount: 80000, interest_amount: 8750.25, source_type: 'bank_statement',
    source_reference: 'Extrato de novembro, linha 9', evidence_reference: 'Comprovante 902', schedule_due_on: '2026-11-15' }]);
  // Quem lançou não confere: a tela diz de quem é a vez, sem botão que o servidor recusaria.
  const row = section(page).locator('.pay-row').first();
  await row.locator('summary').click();
  await expect(row).toContainText('Você lançou este pagamento. Outra pessoa da gestão confere.');
  await expect(row).toContainText('Não informados pela fonte: correção monetária, tarifas e encargos.');
  await expect(row.getByRole('button', { name: 'Conferir' })).toHaveCount(0);
});

test('conferir e estornar pedem motivo e ficam no histórico', async ({ page }) => {
  const { sent } = await setup(page);
  await open(page);
  await expect(section(page)).toContainText('1 sem conferência');
  const row = section(page).locator('.pay-row').first();
  await row.locator('summary').click();
  await expect(row).toContainText('Rafael Menezes');
  await row.getByRole('button', { name: 'Conferir' }).click();
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  expect(sent('facility-payments/verify'), 'sem motivo não envia').toHaveLength(0);
  await form(page).getByLabel('Com o que você comparou').fill('Extrato de outubro');
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(section(page).getByText('1 sem conferência')).toHaveCount(0);
  expect(sent('facility-payments/verify')).toEqual([{ payment_id: id(2), status: 'verified', reason: 'Extrato de outubro' }]);
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'Estornar' }).click();
  await form(page).getByLabel('Motivo do estorno').fill('Lançado em dobro');
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(row).toHaveAttribute('data-state', 'reversed');
  await row.locator('summary').click();
  await expect(row).toContainText('Lançado em dobro');
  await expect(row.getByRole('button')).toHaveCount(0);
  const text = await section(page).innerText();
  expect(text).not.toMatch(DEAD);
  expect(await page.locator('.drawer-body').first().evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);
});

test('Custos financeiros: registra a parcela sem lançamento e a tela relê; resposta incerta não convida a repetir', async ({ page }) => {
  const { calls, state, sent } = await setup(page);
  await page.goto('/finance/spend.html#cronograma');
  await page.getByRole('button', { name: 'Registrar pagamento de Capital de giro, novembro de 2026' }).click();
  await form(page).getByLabel('Referência da fonte').fill('Extrato');
  await form(page).getByLabel('Comprovante').fill('Comprovante 902');
  state.fail['facility-payments'] = { status: 502, body: { error: 'Sem resposta do banco de dados.' } };
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(form(page).getByRole('button', { name: 'Confira antes de repetir' })).toBeDisabled();
  delete state.fail['facility-payments'];
  const reads = calls.filter((c) => c.path === 'spend/history').length;
  await form(page).getByRole('button', { name: 'Fechar e conferir a lista' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'spend/history').length).toBe(reads + 1);
  await page.locator('.page-header, header').getByRole('button', { name: 'Registrar pagamento', exact: true }).click();
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(form(page)).toBeVisible();
  expect(sent('facility-payments')).toHaveLength(1);
});

test('quem só lê vê os lançamentos sem ações; falha da leitura é dita e pode ser refeita', async ({ page }) => {
  const { state } = await setup(page, { role: 'viewer' });
  state.fail['facility-payments'] = { status: 502, body: { error: 'x' } };
  await page.goto(`/finance/tasks.html?painel=operacao:${OP}`);
  await expect(section(page)).toContainText('Não foi possível ler os pagamentos agora.');
  delete state.fail['facility-payments'];
  await section(page).getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(section(page).locator('.pay-row')).toHaveCount(2);
  await section(page).locator('.pay-row summary').first().click();
  await expect(section(page)).toContainText('Espera a conferência de alguém da gestão.');
  await expect(section(page).getByRole('button')).toHaveCount(0);
});

test('com várias operações, a moeda dos valores segue a operação escolhida', async ({ page }) => {
  const { sent } = await setup(page, { facilities: [facility, { ...facility, id: id(61), name: 'Trade finance', currency: 'USD' }] });
  await page.goto('/finance/spend.html');
  await page.getByRole('button', { name: 'Registrar pagamento', exact: true }).click();
  await expect(form(page).getByText('Valores pagos em BRL')).toBeVisible();
  await expect(form(page).locator('.pay-total')).toContainText('Nenhum valor');
  await form(page).getByLabel('Operação').selectOption({ label: 'Trade finance · USD' });
  await form(page).getByLabel('Juros').fill('8125');
  await expect(form(page).getByText('Valores pagos em USD')).toBeVisible();
  await expect(form(page).locator('.pay-total')).toContainText('US$ 8.125,00');
  await form(page).getByLabel('Referência da fonte').fill('Extrato');
  await form(page).getByLabel('Comprovante').fill('Comprovante 77');
  await form(page).getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect.poll(() => sent('facility-payments').at(-1)?.currency).toBe('USD');
  expect(sent('facility-payments')[0]).toMatchObject({ facility_id: id(61), interest_amount: 8125 });
});
