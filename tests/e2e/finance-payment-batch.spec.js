import { test, expect } from '@playwright/test';

// Pagamentos de várias operações de uma vez (ARA-34). API simulada; as regras são as do módulo (tests/unit/portfolio/payment-batch.test.mjs).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2);
const iso = (date) => date.toISOString().slice(0, 10);
const now = new Date();
/** Dia 10 de um mês passado: sempre vencido, em qualquer data em que o teste rode. */
const past = (back) => iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 10)));
const monthOf = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const D1 = past(1), D2 = past(2);
const op = (n, name, over = {}) => ({ id: id(n), organization_id: ORG, legal_entity_id: ENT, provider_id: id(3), provider_name: 'Banco Alfa', contract_id: null, kind: 'term_loan', name, currency: 'BRL', principal_amount: 1000000, approved_limit: null,
  indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, amortization: 'sac', starts_on: '2020-03-01', maturity_on: '2099-01-10', status: 'active', source: 'import', source_reference: `CCB-${n}`, schedule_version: 1, ...over });
const FACILITIES = [op(10, 'Giro Alfa'), op(11, 'Câmbio Beta', { provider_id: id(4), provider_name: 'Banco Beta', currency: 'USD', indexer: 'pre' }), op(12, 'Nota IPCA', { indexer: 'ipca' }), op(13, 'Encerrada', { status: 'closed' })];
const due = (n, due_on, principal) => ({ facility_id: id(n), month: due_on.slice(0, 7), principal, due_on });

async function setup(page, { role = 'finance_manager', onSave = null, installments = [due(10, D1, '10000.00'), due(11, D1, '2000.00'), due(10, D2, '10000.00')], openStatus = () => 200 } = {}) {
  const calls = [];
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: FACILITIES, balances: [], repayments: [], guarantees: [], leftovers: [], views: { horizon_months: 12, currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] }, debt_schedule: { items: [] } });
    if (path === 'facility-payments/open') {
      const status = openStatus();
      return status === 200 ? json({ ok: true, installments, payments: [{ facility_id: id(10), competence: `${past(3).slice(0, 7)}-01`, paid_on: past(3), currency: 'BRL', principal_amount: '10000.00', interest_amount: '850.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null }] }) : json({ ok: false, error: 'Fonte operacional indisponível. Tente novamente.' }, status);
    }
    if (path === 'facility-payments') { const forced = onSave?.(body); return forced ? json(forced.body, forced.status) : json({ ok: true, id: id(99) }, 201); }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const dialogOf = (page) => page.getByRole('dialog', { name: 'Registrar pagamentos', exact: true });
const itemOf = (dialog, name, day) => dialog.getByRole('group', { name: day ? `${name}, ${monthOf(day)}` : `${name}, sem parcela`, exact: true });
const saved = (calls) => calls.filter((call) => call.path === 'facility-payments').map((call) => call.body);
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` }); };
const describe = async (dialog) => { await dialog.getByLabel(/^Referência da fonte/).fill('Extratos do mês'); await dialog.getByLabel(/^Comprovantes/).fill('Pasta do mês'); };

test('do extrato aos pagamentos: a pessoa marca o que saiu, confere contra a parcela e grava uma vez só', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Mais ações da carteira' }).click();
  await page.getByRole('menuitem', { name: 'Registrar pagamentos' }).click();
  const dialog = dialogOf(page), alfa = itemOf(dialog, 'Giro Alfa', D1), beta = itemOf(dialog, 'Câmbio Beta', D1);
  await expect(alfa).toContainText(/Parcela de R\$\s10\.000,00, vencida em/);
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Banco Alfa', 'Banco Beta', 'Pagamento fora do cronograma']);
  // O mês mais antigo fica fechado, com a conta à vista.
  await expect(dialog.locator('.batch-month > summary').nth(1)).toContainText('1 parcela');
  await expect(itemOf(dialog, 'Giro Alfa', D2)).toBeHidden();

  // Vencer não é ser paga: nada vem marcado.
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Marque ao menos um pagamento.');
  await alfa.getByRole('checkbox').check();
  await expect(alfa.getByLabel(/^Pago em/)).toHaveValue(D1);
  await expect(alfa.getByLabel('Principal', { exact: true })).toHaveValue('10000,00');
  await alfa.getByLabel('Juros', { exact: true }).fill('8.500,00');
  await beta.getByRole('checkbox').check();
  await beta.getByLabel('Principal em USD').fill('1.900,00');
  await shot(page, 'pagamentos-preencher');
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Falta acertar 2 campos.');
  await describe(dialog);
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();

  const one = dialog.getByRole('row', { name: /Giro Alfa/ }), two = dialog.getByRole('row', { name: /Câmbio Beta/ });
  await expect(one).toContainText(/Os juros são dez vezes os do último pagamento ou mais, que foram de R\$\s850,00/);
  await expect(two).toContainText(/Principal US\$\s100,00 abaixo da parcela registrada\./);
  await expect(two).toContainText('Sem os juros, o custo pago desta operação fica incompleto.');
  // Moedas não se somam.
  await expect(dialog.getByTestId('payment-batch-total')).toHaveText(/Total a lançar: R\$\s18\.500,00 e US\$\s1\.900,00\. Compare com o extrato\. Nada foi gravado ainda\./);
  await shot(page, 'pagamentos-conferir');
  expect(saved(calls)).toEqual([]);

  await dialog.getByRole('button', { name: 'Voltar e corrigir' }).click();
  await expect(beta.getByLabel('Principal em USD')).toHaveValue('1.900,00');
  await alfa.getByLabel('Juros', { exact: true }).fill('870');
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 pagamentos' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 pagamentos registrados.');
  await expect(dialog).toContainText('Falta outra pessoa conferir cada um.');
  await expect(dialog.getByRole('link', { name: 'Ver contra o cronograma' })).toHaveAttribute('href', '/finance/spend.html#cronograma');
  const base = { competence: `${D1.slice(0, 7)}-01`, paid_on: D1, schedule_due_on: D1, source_type: 'bank_statement', source_reference: 'Extratos do mês', evidence_reference: 'Pasta do mês' };
  expect(saved(calls)).toEqual([{ facility_id: id(10), currency: 'BRL', principal_amount: 10000, interest_amount: 870, ...base }, { facility_id: id(11), currency: 'USD', principal_amount: 1900, ...base }]);
});

test('pagamento fora do cronograma: a pessoa inclui a operação, e a competência é o mês em que saiu', async ({ page }) => {
  const calls = await setup(page, { installments: [] });
  await page.goto('/finance/portfolio.html?acao=registrar-pagamentos');
  const dialog = dialogOf(page);
  await expect(dialog).toContainText('Nenhuma parcela vencida sem pagamento');
  // Encerrada não recebe pagamento novo.
  await expect(dialog.getByLabel('Operação', { exact: true }).locator('option')).toHaveText(['Escolha a operação', 'Giro Alfa, Banco Alfa', 'Câmbio Beta, Banco Beta', 'Nota IPCA, Banco Alfa']);
  await dialog.getByLabel('Operação', { exact: true }).selectOption(id(12));
  await dialog.getByRole('button', { name: 'Incluir' }).click();
  const item = itemOf(dialog, 'Nota IPCA');
  await expect(item.getByLabel(/^Pago em/)).toBeFocused();
  await item.getByLabel(/^Pago em/).fill(D1);
  await item.getByLabel('Juros', { exact: true }).fill('300');
  // Em operação ligada à inflação, a correção fica à vista; o resto abre quando precisa.
  await item.getByLabel('Correção monetária', { exact: true }).fill('120,50');
  await item.getByText('Tarifas e encargos').click();
  await item.getByLabel('Tarifas', { exact: true }).fill('9,90');
  await describe(dialog);
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();
  await expect(dialog.getByRole('row', { name: /Nota IPCA/ })).toContainText(/Correção monetária: R\$\s120,50.*Tarifas: R\$\s9,90.*R\$\s430,40/);
  await shot(page, 'pagamentos-avulso');
  await dialog.getByRole('button', { name: 'Registrar 1 pagamento' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 pagamento registrado.');
  expect(saved(calls)).toEqual([{ facility_id: id(12), competence: `${D1.slice(0, 7)}-01`, paid_on: D1, currency: 'BRL', interest_amount: 300, monetary_correction_amount: 120.5, fees_amount: 9.9, source_type: 'bank_statement', source_reference: 'Extratos do mês', evidence_reference: 'Pasta do mês' }]);
});

test('resposta que não chega e recusa: continuar repete o mesmo envio, e o recusado volta com o que foi digitado', async ({ page }) => {
  let lost = 0;
  const calls = await setup(page, { onSave: (body) => (body.facility_id === id(11) ? { status: 409, body: { ok: false, error: 'Já existe pagamento desta fonte e competência com valores diferentes.' } } : lost++ ? null : { status: 502, body: { ok: false, error: 'Sem resposta.' } }) });
  await page.goto('/finance/portfolio.html?acao=registrar-pagamentos');
  const dialog = dialogOf(page);
  for (const name of ['Giro Alfa', 'Câmbio Beta']) { await itemOf(dialog, name, D1).getByRole('checkbox').check(); await itemOf(dialog, name, D1).getByLabel(/^Juros/).fill('10'); }
  await describe(dialog);
  await dialog.getByRole('button', { name: 'Conferir pagamentos' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 pagamentos' }).click();
  await expect(dialog.getByRole('status')).toContainText('Nenhum pagamento registrado ainda. 2 ficaram pendentes.');
  await expect(dialog).toContainText(`Giro Alfa, ${monthOf(D1)}: O servidor não confirmou.`);
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 pagamento registrado. 1 ficou pendente.');
  const sent = saved(calls).filter((body) => body.facility_id === id(10));
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  await dialog.getByRole('button', { name: 'Corrigir os recusados' }).click();
  const beta = itemOf(dialog, 'Câmbio Beta', D1);
  await expect(beta).toContainText('Não registrado. Já existe pagamento desta fonte e competência com valores diferentes.');
  await expect(beta.getByRole('checkbox')).toBeChecked();
  await expect(beta.getByLabel(/^Juros/)).toHaveValue('10');
  await expect(itemOf(dialog, 'Giro Alfa', D1)).toHaveCount(0);
});

test('leitura que falha oferece nova tentativa, e quem só consulta não vê a ação', async ({ page }) => {
  let status = 502;
  await setup(page, { openStatus: () => status });
  await page.goto('/finance/portfolio.html?acao=registrar-pagamentos');
  const dialog = dialogOf(page);
  await expect(dialog).toContainText('Não foi possível ler as parcelas');
  status = 200;
  await dialog.getByRole('button', { name: /Tentar/ }).click();
  await expect(itemOf(dialog, 'Giro Alfa', D1)).toBeVisible();
  await page.unroute('**/api/finance/**');
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=registrar-pagamentos');
  await page.getByRole('button', { name: 'Mais ações da carteira' }).click();
  await expect(page.getByRole('menuitem', { name: 'Registrar pagamentos' })).toHaveCount(0);
  await expect(dialogOf(page)).toHaveCount(0);
});
