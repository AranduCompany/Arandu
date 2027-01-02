import { test, expect } from '@playwright/test';

// Contratos das operações em CDI e IPCA de uma vez (ARA-34). API simulada; as regras são as do módulo (tests/unit/portfolio/contract-batch.test.mjs).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2), BANK = id(3);
const op = (n, name, over = {}) => ({ id: id(n), organization_id: ORG, legal_entity_id: ENT, provider_id: BANK, provider_name: 'Banco Sintético', contract_id: null, kind: 'term_loan', name, currency: 'BRL', principal_amount: 1000000, approved_limit: null,
  indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, amortization: null, starts_on: '2026-03-01', maturity_on: '2028-03-01', status: 'active', source: 'import', source_reference: `Contrato CCB-${n}`, ...over });

async function setup(page, { facilities, role = 'finance_manager', contracts = [], onImport = null, onLink = null, onGroup = null, receipt = null } = {}) {
  const calls = [];
  const rows = facilities ?? [op(10, 'Giro A'), op(11, 'Giro B', { spread_pct_year: null }), op(12, 'Máquinas', { indexer: 'pre' })];
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body, query: Object.fromEntries(url.searchParams) });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts, providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: rows, balances: [], repayments: [], guarantees: [], views: { horizon_months: 12, currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] } });
    if (path === 'contract-import') { const forced = onImport?.(body, calls); return forced ? json(forced.body, forced.status) : json({ ok: true, id: id(200 + rows.findIndex((row) => row.name === body.title)), replayed: false }, 201); }
    if (path === 'contract-import-result') return json({ ok: true, ...(receipt ?? { state: 'unconfirmed' }) });
    if (path === 'facilities') { const forced = onLink?.(body, calls); if (forced) return json(forced.body, forced.status); rows.find((row) => row.id === body.facility_id).contract_id = body.contract_id; return json({ ok: true, id: body.facility_id }); }
    if (path === 'batch-writes') {
      const forced = onGroup?.(body, calls); if (forced) return json(forced.body, forced.status);
      return json({ ok: true, results: body.writes.map(({ path: to, body: one }) => {
        if (to === 'contract-import') return { status: 201, body: { ok: true, id: id(200 + rows.findIndex((row) => row.name === one.title)) } };
        rows.find((row) => row.id === one.facility_id).contract_id = one.contract_id; return { status: 200, body: { ok: true, id: one.facility_id } };
      }) });
    }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const dialogOf = (page) => page.getByRole('dialog', { name: 'Registrar contratos das operações em CDI' });
const itemOf = (dialog, name) => dialog.getByRole('group', { name, exact: true });
async function fill(dialog, { both = true } = {}) {
  await dialog.getByLabel(/^Convenção de cálculo/).selectOption('di_252_effective_multiplicative');
  await dialog.getByLabel(/^Feriados do calendário/).selectOption('national');
  await dialog.getByLabel(/^Quando os contratos em CDI pagam/).selectOption('monthly');
  await dialog.getByLabel(/^Aviso prévio de todos/).fill('30');
  await itemOf(dialog, 'Giro A').getByLabel(/^Amortização/).selectOption('sac');
  await itemOf(dialog, 'Giro A').getByLabel(/^Percentual do CDI/).fill('100');
  if (both) { await itemOf(dialog, 'Giro B').getByLabel(/^Percentual do CDI/).fill('112,5'); await itemOf(dialog, 'Giro B').getByLabel(/^Spread/).fill('0'); await itemOf(dialog, 'Giro B').getByLabel(/^Amortização/).selectOption('bullet'); }
}

test('da carteira aos contratos: preenche, confere e grava cada um com o vínculo', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html');
  await expect(page.getByTestId('index-without-contract')).toContainText('2 operações em CDI sem contrato registrado');
  await page.getByRole('button', { name: 'Registrar os contratos' }).click();
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('group')).toHaveCount(2);
  // A conta de CDI não usa a tarifa: ela não é perguntada para entrar nos cenários.
  await expect(dialog.getByLabel(/^Tarifas/)).toHaveCount(0);
  // O que a operação já diz vem preenchido; o que só o contrato diz fica vazio.
  await expect(itemOf(dialog, 'Giro A').getByLabel(/^Spread/)).toHaveValue('2,1');
  await expect(itemOf(dialog, 'Giro A').getByLabel(/^Percentual do CDI/)).toHaveValue('');
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Falta completar');
  await expect(itemOf(dialog, 'Giro B')).toContainText('Informe o spread, ou 0 quando o contrato só tem o percentual do CDI.');
  // O aviso prévio que falta em todos é pedido uma vez só, e nenhum dos dois campos se diz opcional.
  await expect(dialog.getByText('Informe o de todos aqui, ou o de cada contrato.')).toBeVisible();
  await expect(dialog.getByText('Informe o aviso prévio aqui ou o de todos.')).toHaveCount(0);
  await expect(dialog.getByText('(opcional)')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/contratos-preencher-${test.info().project.name}.png` });

  await fill(dialog);
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog.getByRole('row', { name: /Giro A/ })).toContainText('CDI + 2,1% a.a.');
  await expect(dialog.getByRole('row', { name: /Giro B/ })).toContainText('112,5% do CDI');
  await expect(dialog.getByRole('row', { name: /Giro B/ })).toContainText('30 dias');
  await expect(dialog.getByRole('row', { name: /Giro B/ })).toContainText('Completa na operação: amortização.');
  await expect(dialog).toContainText('todo mês, sem carência, no fim do período.');
  expect(calls.some((call) => call.method === 'POST')).toBe(false);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/contratos-conferir-${test.info().project.name}.png` });

  await dialog.getByRole('button', { name: 'Registrar 2 contratos' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 contratos registrados e vinculados.');
  await expect(dialog.getByRole('link', { name: 'Ver posição econômica' })).toHaveAttribute('href', `/finance/twin.html?entidade=${ENT}#cdi`);
  const sent = calls.filter((call) => call.path === 'contract-import').map((call) => call.body);
  expect(sent.map((body) => [body.title, body.terms.di_percentage, body.terms.spread_pct_year, body.renewal_notice_days])).toEqual([['Giro A', 100, 2.1, 30], ['Giro B', 112.5, 0, 30]]);
  expect(new Set(sent.map((body) => body.request_key)).size).toBe(2);
  expect(calls.filter((call) => call.path === 'facilities').map((call) => call.body)).toEqual([{ organization_id: ORG, facility_id: id(10), contract_id: id(200), amortization: 'sac' }, { organization_id: ORG, facility_id: id(11), contract_id: id(201), amortization: 'bullet' }]);
  await page.getByRole('button', { name: 'Fechar painel' }).click();
  await expect(page.getByTestId('index-without-contract')).toHaveCount(0);
});

test('resposta que não chega: continuar lê o recibo e só faz o vínculo; recusa volta para correção', async ({ page }) => {
  let failed = false;
  const calls = await setup(page, { receipt: { state: 'confirmed', id: id(200) }, onImport: (body) => {
    if (body.title === 'Giro A' && !failed) { failed = true; return { status: 502, body: { ok: false, error: 'Falha temporária.' } }; }
    return body.title === 'Giro B' ? { status: 409, body: { ok: false, error: 'Já existe um contrato igual nesta instituição.', code: 'contract_duplicate' } } : null;
  } });
  await page.goto('/finance/portfolio.html?acao=registrar-contratos');
  const dialog = dialogOf(page);
  await fill(dialog);
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 contratos' }).click();
  await expect(dialog).toContainText('Giro A: O servidor não confirmou.');
  await expect(dialog).toContainText('Giro B: Não registrado. Já existe um contrato igual nesta instituição.');
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 contrato registrado e vinculado. 1 ficou pendente.');
  // O contrato que o servidor já tinha gravado não é enviado de novo.
  expect(calls.filter((call) => call.path === 'contract-import' && call.body.title === 'Giro A')).toHaveLength(1);
  expect(calls.find((call) => call.path === 'contract-import-result').query.request_key).toBe(calls.find((call) => call.path === 'contract-import').body.request_key);
  await dialog.getByRole('button', { name: 'Corrigir os recusados' }).click();
  await expect(dialog.getByRole('group')).toHaveCount(1);
  await expect(itemOf(dialog, 'Giro B')).toContainText('Não registrado. Já existe um contrato igual nesta instituição.');
});

test('contrato solto da mesma instituição: a operação vem desmarcada e o caminho é vincular', async ({ page }) => {
  await setup(page, { facilities: [op(10, 'Giro A')], contracts: [{ id: id(300), provider_id: BANK, legal_entity_id: ENT, product: 'credit', title: 'CCB antiga', status: 'active', starts_on: '2026-01-01', ends_on: '2028-01-01' }] });
  await page.goto('/finance/portfolio.html?acao=registrar-contratos');
  const item = itemOf(dialogOf(page), 'Giro A');
  await expect(item.getByRole('checkbox')).not.toBeChecked();
  await expect(item.getByLabel(/^Percentual do CDI/)).toBeHidden();
  await expect(item.getByRole('link', { name: 'vincule em vez de registrar outro' })).toHaveAttribute('href', `/finance/portfolio.html?acao=vincular-contrato#facility-${id(10)}`);
  await dialogOf(page).getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialogOf(page).getByRole('alert')).toContainText('Marque ao menos uma operação.');
});

test('quem só consulta não vê o registro de contratos', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=registrar-contratos');
  await expect(page.getByRole('button', { name: 'Giro A' })).toBeVisible();
  await expect(page.getByTestId('index-without-contract')).toHaveCount(0);
  await expect(dialogOf(page)).toHaveCount(0);
});

test('carteira com CDI e IPCA: cada operação pede só os termos do seu índice, e a divergência aparece antes de gravar', async ({ page }) => {
  const calls = await setup(page, { facilities: [op(10, 'Giro A'), op(20, 'Debênture', { indexer: 'ipca', spread_pct_year: 6.5, amortization: 'sac' }), op(21, 'Nota comercial', { indexer: 'ipca', spread_pct_year: 7, amortization: null })] });
  await page.goto('/finance/portfolio.html');
  await expect(page.getByTestId('index-without-contract')).toContainText('3 operações em CDI e IPCA sem contrato registrado');
  await page.getByRole('button', { name: 'Registrar os contratos' }).click();
  const dialog = page.getByRole('dialog', { name: 'Registrar contratos das operações em CDI e IPCA' }), debt = itemOf(dialog, 'Debênture'), note = itemOf(dialog, 'Nota comercial');
  await expect(debt.getByLabel(/^Percentual do CDI/)).toHaveCount(0);
  await expect(itemOf(dialog, 'Giro A').getByLabel(/^Amortização/)).toHaveValue('');
  await expect(debt.getByLabel(/^Amortização/)).toHaveValue('sac');
  await expect(note.getByLabel(/^Amortização/)).toHaveValue('');
  await fill(dialog, { both: false });
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog).toContainText('Escolha de qual mês é o IPCA que corrige a parcela.');
  await expect(note).toContainText('Escolha a amortização que está no contrato.');
  await expect(dialog.getByLabel(/^Convenção de atualização pelo IPCA/)).toBeFocused();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/contratos-ipca-preencher-${test.info().project.name}.png` });
  await dialog.getByLabel(/^Convenção de atualização pelo IPCA/).selectOption('ipca_monthly_lag_real_12m_v1');
  await dialog.getByLabel(/^Qual IPCA corrige a parcela/).selectOption({ label: 'IPCA do mês anterior' });
  await dialog.getByLabel(/^Quando a inflação é negativa/).selectOption({ label: 'Conta como zero' });
  await dialog.getByLabel(/^Quando os contratos em IPCA pagam/).selectOption({ label: 'Todo mês, sem carência, no fim do período' });
  await debt.getByLabel(/^Amortização/).selectOption('bullet');
  await note.getByLabel(/^Amortização/).selectOption('sac');
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog.getByRole('row', { name: /Debênture/ })).toContainText('IPCA + 6,5% a.a.');
  await expect(dialog.getByRole('row', { name: /Debênture/ })).toContainText('Amortização diferente da que está na operação');
  await expect(dialog.getByRole('row', { name: /Nota comercial/ })).not.toContainText('diferente');
  await expect(dialog).toContainText('Nos contratos em IPCA: IPCA mensal, com juro real composto ao ano; IPCA do mês anterior; inflação negativa conta como zero; todo mês, sem carência, no fim do período.');
  await expect(dialog).not.toContainText(/ipca_|floor_zero|undefined|\bnull\b/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/contratos-ipca-conferir-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Registrar 3 contratos' }).click();
  await expect(dialog.getByRole('status')).toContainText('3 contratos registrados e vinculados.');
  const sent = calls.filter((call) => call.path === 'contract-import').map((call) => call.body), real = sent.find((body) => body.title === 'Nota comercial').terms;
  expect([real.indexer, real.spread_pct_year, real.amortization, real.ipca_convention, real.ipca_lag_months, real.ipca_negative_policy, real.payment_schedule]).toEqual(['ipca', 7, 'sac', 'ipca_monthly_lag_real_12m_v1', 1, 'floor_zero', 'Mensal; sem carência; pagamento: fim do período']);
  expect(Object.keys(sent.find((body) => body.title === 'Giro A').terms).some((key) => key.startsWith('ipca_'))).toBe(false);
});

test('carteira grande: o que a planilha já trouxe fica resumido, o percentual é pedido uma vez, e o limite da conta é uma pausa', async ({ page }) => {
  const many = Array.from({ length: 30 }, (_, n) => op(10 + n, `CCB ${100 + n}`, { amortization: n === 29 ? null : 'sac', maturity_on: n < 20 ? '2028-03-20' : '2028-03-01', ...(n === 25 ? { starts_on: '2026-03-30', maturity_on: '2028-03-30' } : {}) }));
  let paused = false;
  const calls = await setup(page, { facilities: many, onGroup: (body) => {
    if (paused || body.writes[0].path !== 'facilities') return null;
    paused = true; return { status: 429, body: { ok: false, error: 'Muitas tentativas.', code: 'rate_limited' } };
  } });
  await page.goto('/finance/portfolio.html?acao=registrar-contratos');
  const dialog = dialogOf(page);
  // Marcadas só as que já têm o que o contrato pede; a que falta completar fica para a pessoa escolher.
  await expect(dialog.getByTestId('batch-pick')).toContainText('29 de 30');
  const first = itemOf(dialog, 'CCB 100');
  await expect(first).toContainText('Spread 2,1% · SAC');
  await expect(first.getByLabel(/^Spread/)).toBeHidden();
  await dialog.getByLabel(/^Convenção de cálculo/).selectOption('di_252_effective_multiplicative');
  await dialog.getByLabel(/^Feriados do calendário/).selectOption('national');
  await dialog.getByLabel(/^Quando os contratos em CDI pagam/).selectOption('monthly');
  await dialog.getByLabel(/^Aviso prévio de todos/).fill('30');
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog.getByText('Informe o percentual de todos aqui, ou o de cada contrato.')).toHaveCount(1);
  await dialog.getByLabel(/^Percentual do CDI de todos/).fill('100');
  // Um contrato diferente dos outros abre e é corrigido nele mesmo.
  await first.locator('summary').click();
  await first.getByLabel(/^Percentual do CDI/).fill('110');
  await first.getByLabel(/^Spread/).fill('0');
  await first.getByLabel(/^Spread/).blur();
  await expect(first.locator('summary')).toContainText('110% do CDI · Spread 0%');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/contratos-muitos-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Conferir contratos' }).click();
  await expect(dialog.getByRole('row', { name: /CCB 100/ })).toContainText('110% do CDI');
  // A ressalva de muitos é dita uma vez; a de um só fica na linha dele.
  await expect(dialog.getByText(/Início e vencimento em dias diferentes do mês/)).toHaveCount(1);
  await expect(dialog.getByText(/^Em 20 de 29 contratos\. Início e vencimento/)).toBeVisible();
  await expect(dialog.getByRole('row', { name: /CCB 125/ })).toContainText('Parcelas depois do dia 28 do mês');
  await dialog.getByRole('button', { name: 'Registrar 29 contratos' }).click();

  await expect(dialog.getByRole('status')).toContainText('29 ficaram pendentes.');
  await expect(dialog).toContainText('Espere 1 minuto e continue: o que já foi gravado não se repete.');
  await expect(dialog).not.toContainText('Nada foi registrado');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'CCB 100, CCB 101, CCB 102 e mais 22' })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('29 contratos registrados e vinculados.');
  // Poucas requisições, e nenhum contrato enviado duas vezes.
  const groups = calls.filter((call) => call.path === 'batch-writes').map((call) => call.body.writes), imported = groups.flat().filter((one) => one.path === 'contract-import');
  expect(calls.filter((call) => call.method === 'POST' && call.path !== 'batch-writes')).toHaveLength(0);
  expect(groups.length).toBeLessThan(7);
  expect(imported).toHaveLength(29);
  expect(new Set(imported.map((one) => one.body.request_key)).size).toBe(29);
  expect(imported.slice(0, 2).map((one) => [one.body.terms.di_percentage, one.body.terms.spread_pct_year])).toEqual([[110, 0], [100, 2.1]]);
});
