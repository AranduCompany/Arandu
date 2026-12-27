import { test, expect } from '@playwright/test';

// Saldos de várias operações de uma vez (ARA-34). API simulada; as regras são as do módulo (tests/unit/portfolio/balance-batch.test.mjs).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2);
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const op = (n, name, over = {}) => ({ id: id(n), organization_id: ORG, legal_entity_id: ENT, provider_id: id(3), provider_name: 'Banco Alfa', contract_id: null, kind: 'term_loan', name, currency: 'BRL', principal_amount: 1000000, approved_limit: null,
  indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, amortization: 'sac', starts_on: '2026-03-01', maturity_on: day(300), status: 'active', source: 'import', source_reference: `CCB-${n}`, schedule_version: 0, ...over });
const FACILITIES = [op(10, 'Giro Alfa', { schedule_version: 1 }), op(11, 'Giro novo'), op(12, 'Conta garantida', { provider_id: id(4), provider_name: 'Banco Beta', kind: 'revolving_credit', approved_limit: 500000, principal_amount: null }), op(13, 'Ponte vencida', { maturity_on: day(-20) })];
const snapshot = (n, offset, outstanding_amount, used_limit_amount = null) => ({ facility_id: id(n), as_of: day(offset), recorded_at: `${day(offset)}T10:00:00Z`, outstanding_amount, used_limit_amount, source: 'statement', source_reference: null });

async function setup(page, { role = 'finance_manager', onSave = null } = {}) {
  const calls = [], balances = [snapshot(10, -60, '1200000.00'), snapshot(12, -45, '300000.00', '300000.00'), snapshot(13, -50, '90000.00')];
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: FACILITIES, balances, repayments: [], guarantees: [], leftovers: [{ facility_id: id(13), reason: 'expired', since: day(-20), currency: 'BRL', outstanding: '90000.00' }],
      views: { horizon_months: 12, currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] },
      due_since_balance: [{ facility_id: id(10), due_on: day(-30), principal_amount: '100000.00' }],
      debt_schedule: { items: [{ facility_id: id(10), currency: 'BRL', as_of: day(-60), outstanding: 1200000, status: 'unavailable', reasons: ['payments_since_balance_unknown'], cashflows: [{ due_on: day(30), principal: 1100000, principal_cents: 110000000 }] }] } });
    if (path === 'facility-balances') {
      const forced = onSave?.(body, balances); if (forced) return json(forced.body, forced.status);
      balances.push({ ...body, recorded_at: new Date().toISOString() }); return json({ ok: true, id: id(99) }, 201);
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const dialogOf = (page) => page.getByRole('dialog', { name: 'Atualizar saldos', exact: true });
const itemOf = (dialog, name) => dialog.getByRole('group', { name, exact: true });
const saved = (calls) => calls.filter((call) => call.path === 'facility-balances').map((call) => call.body);
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` }); };

test('dos extratos à carteira: um valor por operação, conferido contra o último saldo e o cronograma antes de gravar', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Mais ações da carteira' }).click();
  await page.getByRole('menuitem', { name: 'Atualizar saldos' }).click();
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('group')).toHaveCount(3);
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Banco Alfa', 'Banco Beta']);
  await expect(itemOf(dialog, 'Giro Alfa')).toContainText(/Último: R\$\s1\.200\.000,00 em .*, há 60 dias\./);
  await expect(itemOf(dialog, 'Giro novo')).toContainText('Nenhum saldo registrado ainda.');
  // Vencida não pede saldo novo: pede a confirmação da quitação.
  await expect(dialog.getByTestId('balance-batch-ending').getByRole('link', { name: 'Ponte vencida' })).toHaveAttribute('href', `/finance/portfolio.html?acao=encerrar-operacao#facility-${id(13)}`);

  // A data não é presumida, e sem nenhum valor não há o que conferir.
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();
  await expect(dialog).toContainText('Informe a data dos saldos.');
  await dialog.getByLabel(/^Data dos saldos/).fill(day(-1));
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Informe o saldo de ao menos uma operação.');

  await dialog.getByLabel('Origem').selectOption('statement');
  await itemOf(dialog, 'Giro Alfa').getByLabel(/^Saldo devedor/).fill('1.100.000,00');
  await itemOf(dialog, 'Conta garantida').getByLabel(/^Limite usado/).fill('600.000');
  await shot(page, 'saldos-preencher');
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();
  await expect(itemOf(dialog, 'Conta garantida')).toContainText(/Passa do limite aprovado registrado, de R\$\s500\.000,00/);
  await itemOf(dialog, 'Conta garantida').getByLabel(/^Limite usado/).fill('280.000');
  await itemOf(dialog, 'Conta garantida').getByLabel(/^Saldo devedor/).fill('28.000');
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();

  const alfa = dialog.getByRole('row', { name: /Giro Alfa/ }), line = dialog.getByRole('row', { name: /Conta garantida/ });
  await expect(alfa).toContainText('O cronograma registrado passa a conferir com o saldo.');
  await expect(alfa).toContainText(/−R\$\s100\.000,00/);
  await expect(line).toContainText('O valor é um décimo do anterior ou menos. Confira as casas.');
  await expect(dialog.getByRole('row', { name: /Giro novo/ })).toHaveCount(0);
  await shot(page, 'saldos-conferir');
  expect(saved(calls)).toEqual([]);

  // Voltar não perde o que foi digitado.
  await dialog.getByRole('button', { name: 'Voltar e corrigir' }).click();
  await expect(itemOf(dialog, 'Giro Alfa').getByLabel(/^Saldo devedor/)).toHaveValue('1.100.000,00');
  await itemOf(dialog, 'Conta garantida').getByLabel(/^Saldo devedor/).fill('280.000');
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 saldos' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 saldos registrados.');
  await expect(dialog.getByRole('link', { name: 'Conferir com os pagamentos' })).toHaveAttribute('href', `/finance/data-quality.html?entidade=${ENT}#saldos`);
  expect(saved(calls)).toEqual([
    { facility_id: id(10), as_of: day(-1), outstanding_amount: 1100000, used_limit_amount: null, source: 'statement', source_reference: null },
    { facility_id: id(12), as_of: day(-1), outstanding_amount: 280000, used_limit_amount: 280000, source: 'statement', source_reference: null }]);
});

test('resposta que não chega: continuar lê o histórico antes de enviar, e o mesmo saldo não entra duas vezes', async ({ page }) => {
  let lost = 0;
  const calls = await setup(page, { onSave: (body, balances) => {
    if (body.facility_id === id(11)) return { status: 400, body: { ok: false, error: 'Data inválida.' } };
    if (lost++) return null;
    balances.push({ ...body, outstanding_amount: '1100000.00', recorded_at: new Date().toISOString() });
    return { status: 502, body: { ok: false, error: 'Falha temporária.' } };
  } });
  await page.goto('/finance/portfolio.html?acao=atualizar-saldos');
  const dialog = dialogOf(page);
  await dialog.getByLabel(/^Data dos saldos/).fill(day(-1));
  await itemOf(dialog, 'Giro Alfa').getByLabel(/^Saldo devedor/).fill('1100000');
  await itemOf(dialog, 'Giro novo').getByLabel(/^Saldo devedor/).fill('50.000');
  await dialog.getByRole('button', { name: 'Conferir saldos' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 saldos' }).click();
  await expect(dialog).toContainText('Giro Alfa: O servidor não confirmou.');
  await expect(dialog).toContainText('Giro novo: Não registrado. Data inválida.');
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 saldo registrado. 1 ficou pendente.');
  expect(saved(calls).filter((body) => body.facility_id === id(10))).toHaveLength(1);
  // O recusado volta com o valor digitado, e só ele.
  await dialog.getByRole('button', { name: 'Corrigir os recusados' }).click();
  await expect(itemOf(dialog, 'Giro Alfa')).toHaveCount(0);
  await expect(itemOf(dialog, 'Giro novo').getByLabel(/^Saldo devedor/)).toHaveValue('50000');
});

test('o formulário de uma operação mostra o último saldo e avisa o que o número novo muda', async ({ page }) => {
  await setup(page);
  await page.goto(`/finance/portfolio.html?acao=registrar-saldo#facility-${id(12)}`);
  const dialog = page.getByRole('dialog', { name: 'Saldo de Conta garantida' });
  await expect(dialog).toContainText(/Último: R\$\s300\.000,00 de saldo e R\$\s300\.000,00 de limite usado em/);
  await dialog.getByLabel(/^Saldo devedor/).fill('280.000');
  await dialog.getByLabel(/^Saldo devedor/).blur();
  await expect(dialog.getByTestId('balance-notes')).toContainText(/Sem o uso do limite, que era de R\$\s300\.000,00, o limite disponível desta operação deixa de aparecer/);
  await dialog.getByLabel(/^Uso do limite/).fill('280.000');
  await dialog.getByLabel(/^Uso do limite/).blur();
  await expect(dialog.getByTestId('balance-notes')).toBeHidden();
});

test('quem só consulta não abre a atualização de saldos', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=atualizar-saldos');
  await expect(page.getByRole('button', { name: 'Giro Alfa' })).toBeVisible();
  await expect(dialogOf(page)).toHaveCount(0);
});
