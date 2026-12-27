import { test, expect } from '@playwright/test';
import { paymentsToReview } from '../../lib/finance/payment-review.mjs';

// Conferência de vários pagamentos (ARA-34). API simulada sobre as regras do módulo; a segregação de funções é do banco
// (tests/database) e aqui só se confere que a tela a respeita.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2);
const op = (n, name, over = {}) => ({ id: id(n), organization_id: ORG, legal_entity_id: ENT, provider_id: id(3), provider_name: 'Banco Alfa', contract_id: null, kind: 'term_loan', name, currency: 'BRL', principal_amount: 1000000, approved_limit: null,
  indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, amortization: 'sac', starts_on: '2020-03-01', maturity_on: '2099-01-10', status: 'active', source: 'import', source_reference: `CCB-${n}`, schedule_version: 1, ...over });
const FACILITIES = [op(10, 'Giro Alfa'), op(11, 'Câmbio Beta', { provider_name: 'Banco Beta', currency: 'USD' })];
const pay = (n, facility, paid_on, over = {}) => ({ id: id(n), facility_id: id(facility), entry_kind: 'payment', reverses_payment_id: null, competence: `${paid_on.slice(0, 7)}-01`, paid_on, currency: facility === 11 ? 'USD' : 'BRL', verification_status: 'unverified', recorded_by: 'u2',
  recorded_at: `${paid_on}T12:00:00Z`, source_type: 'bank_statement', source_reference: 'Extratos de novembro', evidence_reference: 'Pasta de novembro', principal_amount: '10000.00', interest_amount: '850.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...over });
const PAYMENTS = [pay(20, 10, '2026-11-10'), pay(21, 11, '2026-11-10', { principal_amount: '1900.00', interest_amount: null }), pay(22, 10, '2026-10-13', { source_type: 'other_import', source_reference: 'Planilha pagos.xlsx, linha 7', evidence_reference: 'DOC-7', recorded_at: '2026-11-20T12:00:00Z' }), pay(23, 10, '2026-09-10', { recorded_by: 'u1' })];
const SCHEDULE = [[10, '2026-09-10', '10000.00'], [10, '2026-10-10', '10000.00'], [10, '2026-11-10', '10000.00'], [11, '2026-11-10', '2000.00']].map(([n, due_on, principal_amount]) => ({ facility_id: id(n), schedule_version: 1, due_on, principal_amount }));

async function setup(page, { role = 'finance_manager', payments = PAYMENTS, onVerify = null } = {}) {
  const calls = [], state = { payments: payments.map((row) => ({ ...row })) };
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }, { user_id: 'u2', role: 'analyst', display_name: 'Rui Prado' }, { user_id: 'u3', role: 'admin', display_name: 'Inês Matos' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: FACILITIES, balances: [], repayments: [], guarantees: [], leftovers: [], views: { horizon_months: 12, currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] }, debt_schedule: { items: [] } });
    if (path === 'facility-payments/unverified') return json({ ok: true, ...paymentsToReview({ facilities: FACILITIES, payments: state.payments, repayments: SCHEDULE, viewer: 'u1', today: '2026-12-27' }) });
    if (path === 'facility-payments/verify') {
      const mark = () => Object.assign(state.payments.find((row) => row.id === body.payment_id), { verification_status: body.status });
      const forced = onVerify?.(body, mark); if (forced) return json(forced.body, forced.status);
      mark(); return json({ ok: true, id: body.payment_id });
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const dialogOf = (page) => page.getByRole('dialog', { name: 'Conferir pagamentos', exact: true });
const rowOf = (dialog, n) => dialog.locator(`[data-payment="${id(n)}"]`);
const sent = (calls) => calls.filter((call) => call.path === 'facility-payments/verify').map((call) => call.body);
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` }); };

test('por extrato: a pessoa marca o que confere, diz com o que comparou e o resto continua esperando', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Mais ações da carteira' }).click();
  await page.getByRole('menuitem', { name: 'Conferir pagamentos' }).click();
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Extrato bancário: Extratos de novembro', 'Outra importação: Planilha pagos.xlsx']);
  await expect(dialog).toContainText('Lançado por Rui Prado');
  await expect(rowOf(dialog, 20)).toContainText('Principal do mês igual ao cronograma.');
  await expect(rowOf(dialog, 21)).toContainText(/Principal do mês US\$\s100,00 abaixo do cronograma\./);
  await expect(rowOf(dialog, 21)).toContainText('Juros não informados.');
  await expect(rowOf(dialog, 22)).toContainText('linha 7');
  await expect(rowOf(dialog, 22)).toContainText('pago 3 dias depois do vencimento');
  // O próprio lançamento fica com outra pessoa, e a tela diz quem.
  await expect(rowOf(dialog, 23)).toHaveCount(0);
  await expect(dialog).toContainText('1 pagamento lançado por você fica com outra pessoa. Quem pode conferir: Inês Matos.');
  await expect(rowOf(dialog, 21).getByRole('link', { name: /^Não confere/ })).toHaveAttribute('href', /operation|operacao|portfolio/);

  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Conferir os marcados' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Marque ao menos um pagamento.');
  await rowOf(dialog, 20).getByRole('checkbox').check();
  await rowOf(dialog, 21).getByRole('checkbox').check();
  await expect(dialog.getByTestId('payment-review-total')).toHaveText(/2 pagamentos marcados: R\$\s10\.850,00 e US\$\s1\.900,00\./);
  await shot(page, 'conferir-pagamentos');
  await dialog.getByRole('button', { name: 'Conferir os marcados' }).click();
  await expect(dialog).toContainText('Diga com o que você comparou.');
  expect(sent(calls)).toEqual([]);
  await dialog.getByLabel(/^Com o que você comparou/).fill('Extratos dos dois bancos');
  await dialog.getByRole('button', { name: 'Conferir os marcados' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 pagamentos conferidos.');
  // Um pedido por pagamento, na ordem da lista: data e, no mesmo dia, nome da operação.
  expect(sent(calls)).toEqual([21, 20].map((n) => ({ payment_id: id(n), status: 'verified', reason: 'Extratos dos dois bancos' })));
  await dialog.getByRole('button', { name: 'Conferir 1 restante' }).click();
  await expect(rowOf(dialog, 22)).toBeVisible();
  await expect(rowOf(dialog, 20)).toHaveCount(0);
});

test('resposta que não chega: continuar lê a lista antes de enviar de novo, e a recusa do servidor é dita', async ({ page }) => {
  let lost = 0;
  const calls = await setup(page, { onVerify: (body, mark) => {
    if (body.payment_id === id(21)) return { status: 409, body: { ok: false, error: 'Este pagamento já foi verificado ou rejeitado.' } };
    if (body.payment_id === id(20) && !lost++) { mark(); return { status: 502, body: { ok: false, error: 'Sem resposta.' } }; }
    return null;
  } });
  await page.goto('/finance/portfolio.html?acao=conferir-pagamentos');
  const dialog = dialogOf(page);
  for (const n of [20, 21]) await rowOf(dialog, n).getByRole('checkbox').check();
  await dialog.getByLabel(/^Com o que você comparou/).fill('Extrato');
  await dialog.getByRole('button', { name: 'Conferir os marcados' }).click();
  await expect(dialog.getByRole('status')).toContainText('Nenhum pagamento conferido ainda. 2 ficaram pendentes.');
  await expect(dialog).toContainText('Câmbio Beta, novembro de 2026: Não conferido. Este pagamento já foi verificado ou rejeitado.');
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 pagamento conferido. 1 ficou pendente.');
  expect(sent(calls).filter((body) => body.payment_id === id(20))).toHaveLength(1);
});

test('sem nada a conferir, a tela diz por quê; quem não gere a equipe não vê a ação', async ({ page }) => {
  await setup(page, { payments: [PAYMENTS[3]] });
  await page.goto('/finance/portfolio.html?acao=conferir-pagamentos');
  await expect(dialogOf(page)).toContainText('Nenhum pagamento espera a sua conferência');
  await expect(dialogOf(page)).toContainText('1 pagamento lançado por você fica com outra pessoa.');
  await page.unroute('**/api/finance/**');
  await setup(page, { role: 'analyst' });
  await page.goto('/finance/portfolio.html?acao=conferir-pagamentos');
  await page.getByRole('button', { name: 'Mais ações da carteira' }).click();
  await expect(page.getByRole('menuitem', { name: 'Registrar pagamentos' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Conferir pagamentos' })).toHaveCount(0);
});
