import { test, expect } from '@playwright/test';
import { presentSpendPage, presentSpendDetail } from '../../lib/finance/spend-presenter.mjs';
import { buildPaymentHistory } from '../../lib/finance/payment-history.mjs';

// Custos financeiros. API simulada com a mesma composição do servidor; fontes e escopo estão em tests/unit/portfolio/payment-history-api.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ID = id(1), MATRIZ = id(2), FILIAL = id(3), GIRO = id(10), EQUIP = id(11), DOLAR = id(12);
const row = { id: ID, contract_id: ID, organization_id: ID, provider_id: ID, value_kind: 'observed', currency: 'BRL', amount: '100.00', source_table: 'fin_spend_records', source_id: ID, source_reference: 'Arquivo 001', source_line: '1', reconciliation_status: 'unreviewed', included: false, period_start: '2026-09-01', period_end: '2026-09-30' };

const facilities = [{ id: GIRO, name: 'Capital de giro', provider_id: 'p1', currency: 'BRL', indexer: 'cdi' }, { id: EQUIP, name: 'Equipamentos', provider_id: 'p2', currency: 'BRL', indexer: 'pre' }, { id: DOLAR, name: 'Trade finance', provider_id: 'p1', currency: 'USD', indexer: 'sofr' }];
const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const payment = (facility_id, month, values, currency = 'BRL') => ({ id: `${facility_id}-${month}`, facility_id, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency, verification_status: 'verified',
  principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...values });
const payments = [
  ...months.map((month, i) => payment(EQUIP, month, { principal_amount: month === '2026-11' ? '90776.33' : '88976.33', interest_amount: `${26000 - i * 900}.00`, ...(i > 3 ? { fees_amount: '420.00' } : {}) })),
  payment(GIRO, '2026-10', { principal_amount: '800000.00' }), payment(DOLAR, '2026-11', { interest_amount: '8125.00' }, 'USD')];
const repayments = [...months.map((month) => ({ facility_id: EQUIP, schedule_version: 1, due_on: `${month}-15`, principal_amount: '88976.33' })),
  ...['2026-10', '2026-11', '2026-12'].map((month) => ({ facility_id: GIRO, schedule_version: 1, due_on: `${month}-15`, principal_amount: '800000.00' }))];
const fees = [{ id: 'f', provider_id: 'p1', service: 'Aluguel de terminais', currency: 'BRL', period_start: '2026-11-01', period_end: '2026-11-30', observed_amount: '7140.00', verification_status: 'verified' }];
const history = (count, more = {}) => ({ ...buildPaymentHistory({ asOf: '2026-12-23', months: count, payments, repayments, facilities, providerNames: new Map([['p1', 'Banco Atlas'], ['p2', 'Banco Horizonte']]), fees, ...more }), group_level: more.group_level ?? null, unit_level: more.unit_level ?? null,
  scope: 'group', entities: { [GIRO]: 'Matriz', [EQUIP]: 'Filial', [DOLAR]: 'Matriz' }, boundary: 'Só o que foi lançado. Moedas não são somadas.' });

async function setup(page, { role = 'admin', source = 'fin_spend_records', fail = false, more = {}, providers = [], contracts = [], onRecords = null } = {}) {
  const calls = [], state = { fail };
  await page.route('**/api/finance/**', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/api/finance/', '');
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    if (path === 'organizations') return json({ rows: [{ id: ID, kind: 'BUYER', legal_name: 'Teste' }] });
    if (path === 'overview') return json({ organization: { id: ID, kind: 'BUYER', legal_name: 'Teste' }, providers, contracts, rfqs: [], tasks: [] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role }], viewer_id: 'u1' });
    if (path === 'entities') return json({ rows: [{ id: MATRIZ, legal_name: 'Matriz' }, { id: FILIAL, legal_name: 'Filial' }], scope: 'group', can_admin: role === 'admin' });
    if (path === 'spend/history') { calls.push(url.searchParams.toString()); return state.fail ? json({ error: 'Fonte indisponível' }, 502) : json(history(Number(url.searchParams.get('months')), more)); }
    if (path === 'spend') onRecords?.(url.searchParams.toString());
    if (path === 'spend') return json(presentSpendPage({ rows: [row], contracts, summary: { rows: [{ currency: 'BRL', value_kind: 'observed', amount: null, included_records: 0, records: 1, outside_complete_period: 0 }] }, next: null }));
    if (path === 'spend/detail') return json(presentSpendDetail({ row: { ...row, source_table: source }, history: [], reviews: [] }));
    return json({ rows: [] });
  });
  return { calls, state };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('empresa em foco: diz o que foi pago no nível do grupo, sem somar, e leva à leitura do grupo no mesmo período', async ({ page }) => {
  const group_level = { status: 'available', payments: [{ currency: 'BRL', entries: 3, cost_total: '21500.00', principal_paid: '500000.00' }], fees: [] };
  const unit_level = { status: 'available', payments: [{ currency: 'BRL', entries: 1, cost_total: '700.00', principal_paid: null }], fees: [] };
  const records = [];
  await setup(page, { more: { group_level, unit_level }, onRecords: (query) => records.push(query) });
  await page.goto(`/finance/spend.html?entidade=${MATRIZ}&meses=6`);
  // Um campo de entidade só: ele vale para o topo e para os registros.
  await page.getByRole('tab', { name: 'Registros' }).click();
  await expect(page.getByText('Registros no nível do grupo ficam fora deste recorte.')).toBeVisible();
  await expect(page.getByLabel('Entidade')).toHaveCount(1);
  expect(records.at(-1)).toContain(`legal_entity_id=${MATRIZ}`);
  const note = page.getByTestId('group-level-debt');
  await expect(note).toContainText(/3 lançamentos de pagamento \(R\$\s21\.500,00 de custo informado, R\$\s500\.000,00 de principal\) no período\. Nada disso entra nesta leitura\./);
  await expect(page.getByTestId('unit-level-debt')).toContainText(/Nas unidades desta empresa há 1 lançamento de pagamento \(R\$\s700,00 de custo informado\) no período\./);
  await expect(page.getByTestId('history-BRL')).not.toContainText('21.500,00');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await expect(note.getByRole('link', { name: 'Ver o grupo' })).toHaveAttribute('href', /entidade=grupo&meses=6/);
});

test('no começo do mês, um pagamento a menos não aparece como queda do custo', async ({ page }) => {
  const paid = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((month) => payment(EQUIP, month, { interest_amount: '1000.00' }));
  await setup(page, { more: { asOf: '2027-01-02', payments: paid, repayments: [], fees: [] } });
  await page.goto('/finance/spend.html?meses=3');
  const brl = page.getByTestId('history-BRL');
  await expect(brl).toContainText(/−R\$\s1\.000,00Juros pagos, com 2 meses lançados contra 3\./);
  await expect(page.locator('.hist-compare summary')).toContainText('2 meses lançados contra 3.');
  await expect(page.locator('.hist-compare')).toContainText('Janeiro de 2027 entra só até 02 de jan de 2027.');
  await expect(page.locator('main')).not.toContainText('33,3%');
  // O link da operação cabe no dedo, também na lista aberta.
  await page.locator('.hist-compare summary').click();
  expect((await page.locator('.hist-parts').getByRole('link', { name: 'Equipamentos' }).boundingBox()).height).toBeGreaterThanOrEqual(24);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test('instituição do link: o topo e os registros são só dela, e trocar a escolha atualiza os dois', async ({ page }) => {
  const P1 = id(21), P2 = id(22), records = [];
  const { calls } = await setup(page, { providers: [{ id: P1, name: 'Banco Atlas' }, { id: P2, name: 'Banco Horizonte' }], onRecords: (query) => records.push(query) });
  await page.goto(`/finance/spend.html?provider_id=${P1}`);
  const choice = page.getByLabel('Instituição');
  await expect(choice).toHaveCount(1);
  await expect(choice).toHaveValue(P1);
  await expect(page.getByRole('cell', { name: 'Observado · BRL' })).toBeVisible();
  expect(calls.at(-1)).toContain(`provider_id=${P1}`);
  expect(records.at(-1)).toContain(`provider_id=${P1}`);
  await choice.selectOption(P2);
  await expect.poll(() => [calls.at(-1), records.at(-1)].every((query) => query.includes(`provider_id=${P2}`))).toBe(true);
  await expect(page).toHaveURL(new RegExp(`provider_id=${P2}`));
  await choice.selectOption('');
  await expect.poll(() => [calls.at(-1), records.at(-1)].some((query) => query.includes('provider_id'))).toBe(false);
  await expect(page).not.toHaveURL(/provider_id/);
  // Instituição que a lista carregada não traz continua escolhida, em vez de a tela mostrar o total de todas.
  await page.goto(`/finance/spend.html?provider_id=${id(99)}`);
  await expect(choice.locator('option:checked')).toHaveText('Instituição do link');
  await expect.poll(() => calls.at(-1)).toContain(`provider_id=${id(99)}`);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test('sem conferência: quem gere chega à conferência da empresa em foco; os demais só leem a contagem', async ({ page }) => {
  const more = { payments: payments.map((entry) => (entry.id === `${EQUIP}-2026-12` ? { ...entry, verification_status: 'unverified' } : entry)) };
  await setup(page, { more });
  await page.goto('/finance/spend.html');
  await expect(page.getByTestId('history-BRL').getByRole('link', { name: '1 sem conferência' })).toHaveAttribute('href', /portfolio\.html\?.*acao=conferir-pagamentos/);
  await page.unroute('**/api/finance/**');
  await setup(page, { more, role: 'viewer' });
  await page.reload();
  await expect(page.getByTestId('history-BRL')).toContainText('1 sem conferência');
  await expect(page.getByRole('link', { name: '1 sem conferência' })).toHaveCount(0);
});

test('evolução: compara componente a componente, abre a contribuição e o endereço guarda o período', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/spend.html');
  const brl = page.getByTestId('history-BRL');
  await expect(brl).toContainText('R$ 68.040,00');
  // O capital de giro não informa juros: o total não se compara, a operação que informa sim.
  await expect(brl).toContainText('Nem toda operação informa juros. Equipamentos: −R$ 8.100,00 (−10,8%).');
  await expect(brl).toContainText('Correção monetária e encargos: sem lançamento, o que não é zero.');
  // Moedas ficam em linhas separadas; o dólar não tem período anterior com que comparar.
  await expect(page.getByTestId('history-USD')).toContainText('Não comparável');
  const interest = page.locator('.hist-open').filter({ hasText: 'Juros pagos' });
  await interest.locator('summary').click();
  await expect(interest.getByRole('link', { name: 'Equipamentos' })).toBeVisible();
  await expect(interest).toContainText('Há lançamentos sem este componente na janela atual.');
  await expect(interest).toContainText('Banco Horizonte · Filial');
  // O gráfico diz "sem registro" onde não houve lançamento, em vez de zero.
  await page.getByRole('group', { name: /Custo pago por mês em BRL/ }).focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.eco-tip').first()).toContainText('Sem registro');
  await page.getByLabel('Período').selectOption('6');
  await expect.poll(() => calls.at(-1)).toContain('months=6');
  await expect(page).toHaveURL(/meses=6/);
  await page.reload();
  await expect(page.getByLabel('Período')).toHaveValue('6');
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test('pago × cronograma: o quadro situa cada mês e a lista diz o que conferir, sem afirmar a causa', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/spend.html#cronograma');
  const grid = page.getByRole('table', { name: /Principal pago contra o cronograma/ });
  await expect(grid.locator('.plan-cell[data-state="above"]')).toContainText('Acima do cronograma, parcela de R$ 88.976,33, pago R$ 90.776,33, diferença de +R$ 1.800,00');
  await expect(grid.locator('.plan-cell[data-state="missing"]')).toHaveCount(2);
  const items = page.locator('.plan-item');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('Diferença confirmada');
  await expect(items.first()).toContainText('não é, por si, cobrança indevida');
  await expect(items.nth(1)).toContainText('ausência de registro não prova inadimplência');
  await expect(items.nth(1)).toContainText('Sem registro');
  await expect(page.getByRole('link', { name: 'Investigar custos' })).toHaveAttribute('href', /iniciar=costs/);
  await expect(page.locator('#view')).not.toContainText(/\d{4}-\d{2}-\d{2}|confirmed_difference/);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test('pagamento estornado: o mês pede outro lançamento, depois a conferência, e só então confirma a diferença', async ({ page }) => {
  const wrong = payments.find((entry) => entry.id === `${GIRO}-2026-10`);
  const undo = { ...wrong, id: 'undo', entry_kind: 'reversal', reverses_payment_id: wrong.id, paid_on: '2026-11-03', verification_status: 'unverified' };
  const right = { ...wrong, id: 'right', principal_amount: '790000.00', verification_status: 'unverified' };
  const october = page.locator('.plan-item').filter({ hasText: 'outubro de 2026' });
  const read = async (list, role) => {
    await page.unroute('**/api/finance/**');
    await setup(page, { role, more: { payments: [...payments, ...list] } });
    await page.goto('/finance/spend.html#cronograma');
    await page.reload();
  };
  await read([undo]);
  await expect(october).toContainText('O pagamento lançado foi estornado e não há outro no lugar');
  await expect(october).toContainText('Sem registro');
  await expect(october.getByRole('button', { name: 'Registrar pagamento de Capital de giro, outubro de 2026' })).toBeVisible();
  await expect(october.getByRole('link', { name: /^Conferir pagamentos/ })).toHaveCount(0);
  await read([undo, right]);
  await expect(october).toContainText('ainda sem verificação por outra pessoa');
  await expect(october.getByRole('link', { name: 'Conferir pagamentos de Capital de giro, outubro de 2026' })).toHaveAttribute('href', /portfolio\.html\?.*acao=conferir-pagamentos/);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await read([undo, right], 'analyst');
  await expect(october).toContainText('ainda sem verificação por outra pessoa');
  await expect(october.getByRole('link', { name: /^Conferir pagamentos/ })).toHaveCount(0);
  await read([undo, { ...right, verification_status: 'verified' }]);
  await expect(october).toContainText('Diferença confirmada');
  await expect(october).toContainText('−R$ 10.000,00');
  await expect(october.getByRole('link', { name: /^Conferir pagamentos/ })).toHaveCount(0);
});

test('divisão e tarifas: cada recorte na própria moeda; tarifa observada não se soma ao pago', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/spend.html#divisao');
  await expect(page.getByRole('region', { name: 'Custo pago em BRL' })).toContainText('Custo não informado');
  await page.getByRole('button', { name: 'Indexador' }).click();
  await expect(page.getByRole('region', { name: 'Custo pago em BRL' })).toContainText('Prefixado');
  await page.getByRole('tab', { name: 'Tarifas' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Tarifas' })).toContainText('não se soma ao que foi pago');
  await expect(page.getByRole('tabpanel', { name: 'Tarifas' })).toContainText('R$ 7.140,00');
});

test('fonte que falha: cronograma não lido é dito; sem pagamentos a tela tenta de novo e os registros seguem abertos', async ({ page }) => {
  const { state } = await setup(page, { more: { repayments: null } });
  await page.goto('/finance/spend.html#cronograma');
  await expect(page.getByText('O cronograma não pôde ser lido agora')).toBeVisible();
  state.fail = true;
  await page.reload();
  await expect(page.getByText('Não foi possível ler os pagamentos')).toBeVisible();
  await page.getByRole('tab', { name: 'Registros' }).click();
  await expect(page.getByRole('cell', { name: 'Observado · BRL' })).toBeVisible();
  state.fail = false;
  await page.getByRole('tab', { name: 'Evolução' }).click();
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByTestId('history-BRL')).toBeVisible();
});

test('reconciliação exige confirmação explícita de duplicatas', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/spend.html?id=${ID}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Reconciliar', exact: true }).click();
  await expect(page.getByRole('dialog').last().getByLabel('Comparou com tarifas e outras fontes?')).toHaveValue('false');
});

test('viewer inspeciona origem sem alterações e sem overflow', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto(`/finance/spend.html?id=${ID}`);
  await expect(page.getByRole('dialog').getByText(/Arquivo 001/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconciliar', exact: true })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test('evidência derivada de tarifa é somente leitura', async ({ page }) => {
  await setup(page, { source: 'fin_fee_observations' });
  await page.goto(`/finance/spend.html?id=${ID}`);
  await expect(page.getByRole('dialog').getByText(/Tarifa observada/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Corrigir registro' })).toHaveCount(0);
});

test('registrar gasto não abre com um contrato escolhido, e mostra a empresa de cada contrato', async ({ page }) => {
  const contract = (n, title, legal_entity_id) => ({ id: id(n), title, provider_name: 'Banco Atlas', product: 'credit', status: 'active', legal_entity_id });
  await setup(page, { contracts: [contract(71, 'Capital de giro', FILIAL), contract(72, 'Capital de giro', MATRIZ)] });
  await page.goto('/finance/spend.html');
  await page.getByRole('tab', { name: 'Registros' }).click();
  await page.getByRole('button', { name: 'Registrar gasto' }).click();
  const form = page.getByRole('dialog'), select = form.getByRole('combobox', { name: 'Contrato', exact: true });
  await expect(select).toHaveValue('');
  expect(await select.locator('optgroup').evaluateAll((groups) => groups.map((group) => [group.label, group.children.length]))).toEqual([['Filial', 1], ['Matriz', 1]]);
  await select.selectOption(id(71));
  await expect(form.getByText('O registro fica em Filial, a empresa do contrato.')).toBeVisible();
});
