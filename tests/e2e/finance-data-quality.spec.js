import { test, expect } from '@playwright/test';
import { buildDataQuality } from '../../lib/finance/data-quality.mjs';
import { buildPaymentHistory } from '../../lib/finance/payment-history.mjs';
import { buildRecordAgreement } from '../../lib/finance/record-agreement.mjs';
import { agreementTaskTitle } from '../../lib/finance/record-agreement-copy.mjs';
import { reconcileBalances } from '../../lib/finance/balance-reconciliation.mjs';
import { pendingMovement, reconciliationTaskTitle } from '../../lib/finance/balance-reconciliation-copy.mjs';

// Qualidade dos dados. API simulada com a mesma composição do servidor; escopo e fontes estão em tests/unit/portfolio/data-quality-api.test.mjs.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), MATRIZ = id(2), FILIAL = id(3), GIRO = id(10), LINHA = id(11), OK = id(12), CONTRACT = id(30), COV = id(40), DOC = id(50);
const RAW = /[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|NaN|maturity_on|awaiting_data/;
const facility = (fid, name, more = {}) => ({ id: fid, name, provider_id: 'p1', provider_name: 'Banco Carteira', kind: 'term_loan', currency: 'BRL', indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, status: 'active', source: 'declared',
  legal_entity_id: MATRIZ, contract_id: CONTRACT, maturity_on: '2028-03-18', verified_at: '2026-12-01T12:00:00Z', review_after_days: 90, schedule_version: 1, ...more });
const BASE = [facility(GIRO, 'Capital de giro', { maturity_on: null }), facility(LINHA, 'Linha sem saldo'), facility(OK, 'Equipamentos')];

// Documento, contrato e cadastro: spread do cadastro (2,10%) diferente do contrato (1,90%); vencimento lido do documento, sem confirmação.
const agreement = (state, more = {}) => {
  const data = buildRecordAgreement({ today: '2026-12-23', operations: [{ facility_id: GIRO, operation: 'Capital de giro', legal_entity_id: MATRIZ, currency: 'BRL', outstanding: '500000.00' }],
    facilities: [{ ...BASE[0], maturity_on: '2028-01-01' }], contracts: [{ id: CONTRACT, title: 'Cédula', currency: 'BRL', starts_on: '2026-01-01', ends_on: '2028-01-01', renewal_notice_days: null }],
    versions: [{ contract_id: CONTRACT, version: 2, effective_from: '2026-01-01', terms: { indexer: 'cdi', spread_pct_year: state.aligned ? 2.1 : 1.9 } }],
    documents: [{ id: id(51), title: 'Aditivo assinado', entity_id: CONTRACT }], extractions: [{ id: DOC, document_id: id(51), document_version: 1, schema_key: 'contract_terms', created_at: '2026-12-01T10:00:00Z' }],
    facts: [{ extraction_id: DOC, document_id: id(51), field_key: 'end_date', status: 'needs_review', value_state: 'present', normalized_value: '2027-12-31', unit: null, currency: null, page: 4 }], ...more });
  return { ...data, items: data.items.map((item) => ({ ...item, task: state.task?.title === agreementTaskTitle(item) ? state.task : null })) };
};

// Saldo e pagamentos: uma operação em que o saldo acompanha o cronograma, outra em que o saldo caiu sem pagamento, uma que fecha.
const settled = (state, { schedule = true, paymentsRead = true } = {}) => {
  const names = { [GIRO]: 'Capital de giro', [LINHA]: 'Linha sem saldo', [OK]: 'Equipamentos' }, days = ['2026-10-15', '2026-11-15'];
  const balance = (facility_id, as_of, outstanding_amount) => ({ facility_id, as_of, outstanding_amount, recorded_at: `${as_of}T12:00:00Z`, source: 'import', source_reference: `Planilha carteira ${as_of}.xlsx, linha 3` });
  const payment = (facility_id, paid_on, principal_amount) => ({ id: `${facility_id}${paid_on}`, facility_id, entry_kind: 'payment', paid_on, principal_amount, currency: 'BRL', schedule_due_on: paid_on, verification_status: 'verified' });
  const data = reconcileBalances({ today: '2026-12-23', facilities: BASE.map((row) => ({ ...row, name: names[row.id], contract_id: row.id === LINHA ? null : row.contract_id })),
    balances: [balance(GIRO, '2026-09-30', '1000.00'), balance(GIRO, '2026-11-30', '800.00'), balance(LINHA, '2026-09-30', '500.00'), balance(LINHA, '2026-11-30', '450.00'), balance(OK, '2026-09-30', '300.00'), balance(OK, '2026-11-30', '200.00')],
    payments: paymentsRead ? [payment(GIRO, days[0], '100.00'), payment(GIRO, days[1], '118.00'), payment(OK, days[1], '100.00'), ...(state.paid ? [payment(LINHA, days[1], '50.00')] : [])] : null,
    repayments: schedule ? days.map((due_on) => ({ facility_id: GIRO, schedule_version: 1, due_on, principal_amount: '100.00' })) : null });
  return { ...data, operations: data.operations.map((row) => ({ ...row, movements: pendingMovement(row) ? [pendingMovement(row)] : [], task: pendingMovement(row) && state.task?.title === reconciliationTaskTitle(row) ? state.task : null })) };
};

async function setup(page, { role = 'finance_manager', more = {}, empty = false, records = {}, settle = {}, mismatch = {}, values = {} } = {}) {
  const calls = [], state = { balance: false, maturity: null, fail: false, failRecords: false, failBalances: false, paid: false, aligned: false, task: null, saved: {} };
  const quality = (entity) => {
    const facilities = empty ? [] : BASE.map((row) => ({ ...row, ...values[row.id], ...state.saved[row.id], ...(row.id === GIRO && state.maturity ? { maturity_on: state.maturity } : {}) }));
    const payments = facilities.filter((row) => row.id === OK).map((row) => ({ id: id(90), facility_id: row.id, entry_kind: 'payment', competence: '2026-11-01', paid_on: '2026-11-15', currency: 'BRL', verification_status: 'verified', principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null }));
    return buildDataQuality({ today: '2026-12-23', facilities, payments, history: buildPaymentHistory({ asOf: '2026-12-23', months: 3, payments, facilities, fees: [],
      repayments: [OK, GIRO].map((fid) => ({ facility_id: fid, schedule_version: 1, due_on: '2026-11-15', principal_amount: '100.00' })) }),
    structure: { ladder_status: 'available', group_level: entity && facilities.some((row) => !row.legal_entity_id) ? { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '1000.00' }] } : null, operations: facilities.filter((row) => !entity || row.legal_entity_id).map((row) => { const known = row.id !== LINHA || state.balance; return { facility_id: row.id, operation: row.name, legal_entity_id: row.legal_entity_id, entity: row.legal_entity_id ? 'Matriz' : 'Nível de grupo', institution: 'Banco Carteira', contract_id: row.contract_id, contract_version: 1, currency: 'BRL', indexer: 'cdi', indexer_label: 'CDI',
      outstanding: known ? '1000.00' : null, balance_state: known ? 'known' : 'missing', balance_as_of: known ? '2026-12-20T10:00:00Z' : null, maturity_on: row.maturity_on, schedule_state: mismatch[row.id] ? 'inconsistent' : known ? 'declared' : 'no_balance', schedule_reasons: mismatch[row.id] ?? [] }; }) },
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
    if (path === 'record-agreement') return state.failRecords ? json({ error: 'Fonte indisponível' }, 502) : json({ ...agreement(state, records), tasks_read: !state.failTasks });
    if (path === 'balance-reconciliation') return state.failBalances ? json({ error: 'Fonte indisponível' }, 502) : json({ ...settled(state, settle), tasks_read: !state.failTasks });
    if (path === 'facility-payments' && request.method() === 'POST') { state.paid = true; return json({ id: id(98) }, 201); }
    if (path === 'tasks' && request.method() === 'POST') { state.task = { id: id(80), title: body.title, due_on: body.due_on, assignee_id: body.assignee_id ?? null }; return json({ row: state.task }, 201); }
    if (path === 'portfolio') return json({ facilities: BASE.map((row) => ({ ...row, ...values[row.id] })), balances: [], guarantees: [], views: {} });
    if (path === 'facility-balances') { state.balance = true; return json({ id: id(99) }, 201); }
    if (path === 'facilities') { if (values[body.facility_id]) state.saved[body.facility_id] = { principal_amount: body.principal_amount }; else state.maturity = body.maturity_on; return json({ id: GIRO }); }
    return json({ rows: [] });
  });
  return { calls, state };
}
const row = (page, name) => page.locator('.dq-row').filter({ hasText: name });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('dívida que parece registrada duas vezes: compara os dois registros e retira um, sem apagar', async ({ page }) => {
  const twin = (created_at) => ({ principal_amount: '500000.00', maturity_on: '2028-12-01', starts_on: '2026-12-01', created_at });
  const { calls } = await setup(page, { values: { [OK]: { ...twin('2026-12-01T10:00:00Z'), name: 'Giro BB' }, [LINHA]: { ...twin('2026-12-02T10:00:00Z'), name: 'Giro BB', contract_id: null } } });
  await page.goto('/finance/data-quality.html');
  const repeated = page.locator('.dq-row').first();
  await expect(repeated.locator('.dq-status')).toHaveText('Parece repetida');
  await expect(page.locator('.dq-status', { hasText: 'Parece repetida' })).toHaveCount(1);
  await repeated.locator('summary').click();
  await expect(repeated).toContainText('contam o valor em dobro');
  await repeated.getByRole('button', { name: /^Comparar registros/ }).click();
  const panel = page.getByRole('dialog', { name: 'São a mesma dívida?' });
  // O que é igual aparece uma vez; em cada registro, só o que o separa do outro.
  await expect(panel.getByText('R$ 500.000,00')).toHaveCount(1);
  await expect(panel.getByText('Sem contrato vinculado')).toHaveCount(1);
  expect(await panel.innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // São diferentes: o caminho é informar a referência.
  await panel.getByRole('button', { name: 'Informar referência: Giro BB, a mais recente' }).click();
  await expect(page.locator('dialog.drawer[open] [name="source_reference"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await repeated.getByRole('button', { name: /^Comparar registros/ }).click();
  await panel.getByRole('button', { name: 'Retirar este registro: Giro BB, a mais recente' }).click();
  const confirm = page.getByRole('dialog', { name: 'Retirar este registro?' });
  await expect(confirm).toContainText('dá para reabrir na Carteira');
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  expect(calls.filter((call) => call.path === 'facilities')).toEqual([]);
  await panel.getByRole('button', { name: 'Retirar este registro: Giro BB, a mais recente' }).click();
  await confirm.getByRole('button', { name: 'Retirar registro' }).click();
  await expect.poll(() => calls.filter((call) => call.path === 'facilities').map((call) => call.body)).toEqual([{ organization_id: ORG, facility_id: LINHA, status: 'cancelled' }]);
});

test('cronograma que existe e não confere: o motivo aparece e o botão abre o registro que resolve', async ({ page }) => {
  await setup(page, { mismatch: { [OK]: ['principal_exceeds_balance'], [GIRO]: ['payments_since_balance_unknown'] } });
  await page.goto('/finance/data-quality.html');
  const [exceeds, stale] = [OK, GIRO].map((key) => row(page, BASE.find((item) => item.id === key).name));
  // Nada falta nesta operação: o que existe não confere.
  await expect(exceeds.locator('.dq-status')).toHaveText('1 dado não confere');
  await expect(page.locator('.dq-legend')).toContainText('Falta ou não confere');
  await exceeds.locator('summary').click();
  await expect(exceeds).toContainText('as parcelas declaradas somam mais que o saldo');
  await expect(exceeds.getByRole('button', { name: /^Corrigir cronograma/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Registrar cronograma/ })).toHaveCount(0);
  // Parcela vencida depois do último saldo: o que se atualiza é o saldo.
  await stale.locator('summary').click();
  await expect(stale).toContainText('atualize o saldo');
  await stale.getByRole('button', { name: /^Atualizar saldo/ }).click();
  await expect(page.getByRole('dialog', { name: 'Saldo de Capital de giro' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('operação no nível do grupo: a tela diz o que ela não alcança e abre a escolha da empresa; na empresa, há o aviso com o caminho', async ({ page }) => {
  await setup(page, { values: { [OK]: { legal_entity_id: null } } });
  await page.goto('/finance/data-quality.html');
  const group = page.locator('[data-group="group-level"]');
  await expect(group).toContainText('Operações no nível do grupo');
  await expect(group).toContainText('Se a dívida é de uma empresa, escolha qual; se é do grupo todo, deixe como está.');
  await expect(group.locator('.dq-list > li')).toHaveCount(1);
  await expect(group).toContainText(/Equipamentos.*saldo de R\$\s1\.000,00/);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await group.getByRole('button', { name: 'Escolher empresa: Equipamentos' }).click();
  await expect(page.locator('dialog.drawer').getByLabel('Entidade devedora')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByLabel('Entidade', { exact: true }).selectOption(MATRIZ);
  const note = page.getByTestId('group-level-debt');
  await expect(note).toContainText(/1 operação no nível do grupo.*R\$\s1\.000,00 de saldo\./);
  await expect(group).toHaveCount(0);
  await expect(note.getByRole('link', { name: 'Ver o grupo' })).toHaveAttribute('href', '/finance/data-quality.html?entidade=grupo');
  await note.getByRole('link').click();
  await expect(group).toBeVisible();
});

test('saldo antigo que trava o cronograma de duas operações leva aos saldos em conjunto', async ({ page }) => {
  const stale = ['payments_since_balance_unknown'];
  await setup(page, { mismatch: { [GIRO]: stale, [OK]: stale } });
  await page.goto(`/finance/data-quality.html?entidade=${MATRIZ}&dado=schedule`);
  await expect(page.getByRole('link', { name: 'Atualizar 2 saldos' })).toHaveAttribute('href', `/finance/portfolio.html?acao=atualizar-saldos&entidade=${MATRIZ}`);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('a mesma lacuna em várias operações leva ao registro em conjunto; em uma só, não', async ({ page }) => {
  const loose = { contract_id: null };
  await setup(page, { values: { [GIRO]: loose, [LINHA]: loose } });
  await page.goto(`/finance/data-quality.html?entidade=${MATRIZ}&dado=contract`);
  await expect(page.locator('.dq-row')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Registrar 2 contratos' })).toHaveAttribute('href', `/finance/portfolio.html?acao=registrar-contratos&entidade=${MATRIZ}`);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Sem escolher o dado, o registro em conjunto continua à mão.
  await page.getByRole('button', { name: 'Ver todas' }).click();
  await expect(page.locator('.dq-card').getByRole('link', { name: 'Registrar 2 contratos' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('uma operação só com a lacuna não oferece registro em conjunto', async ({ page }) => {
  await setup(page, { values: { [GIRO]: { contract_id: null } } });
  await page.goto(`/finance/data-quality.html?entidade=${MATRIZ}`);
  await expect(page.locator('.dq-row').first()).toBeVisible();
  await expect(page.locator('.dq-card').getByRole('link', { name: /contratos$/ })).toHaveCount(0);
});

test('quem sai da Qualidade para registrar leva o caminho de volta; quem veio de um cenário mantém o do cenário', async ({ page }) => {
  const loose = { contract_id: null }, kept = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('arandu-volta') || 'null')?.back ?? null);
  await setup(page, { values: { [GIRO]: loose, [LINHA]: loose } });
  await page.route('**/finance/portfolio.html*', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Carteira</title>' }));
  await page.goto(`/finance/data-quality.html?entidade=${MATRIZ}`);
  await page.locator('.dq-card').getByRole('link', { name: 'Registrar 2 contratos' }).click();
  await expect(page).toHaveTitle('Carteira');
  expect(await kept()).toBe('Voltar à Qualidade dos dados');
  // De volta ao lugar, o caminho já não existe.
  await page.goto(`/finance/data-quality.html?entidade=${MATRIZ}`);
  await expect(page.locator('.dq-row').first()).toBeVisible();
  await expect.poll(kept).toBeNull();
  await expect(page.getByTestId('return-strip')).toHaveCount(0);
  await page.evaluate((org) => sessionStorage.setItem('arandu-volta', JSON.stringify({ at: 'de Cenários', back: 'Voltar ao cenário', entity: 'Matriz', org, href: '/finance/economic-impact.html?cenario=liquidity' })), await page.evaluate(() => window.__aranduCtx.organization.id));
  await page.reload();
  await expect(page.getByTestId('return-strip')).toContainText('Você saiu de Cenários');
  await page.locator('.dq-card').getByRole('link', { name: 'Registrar 2 contratos' }).click();
  await expect(page).toHaveTitle('Carteira');
  expect(await kept()).toBe('Voltar ao cenário');
});

test('principal gravado sem os milhares: a tela mostra os dois valores e a correção abre no campo', async ({ page }) => {
  const { calls } = await setup(page, { values: { [OK]: { principal_amount: '1.50' } } });
  await page.goto('/finance/data-quality.html');
  await expect(page.getByTestId('quality-summary')).toContainText('0 de 3');
  const line = row(page, 'Equipamentos');
  await line.locator('summary').click();
  await expect(line).toContainText(/O principal contratado, R\$\s1,50, é muito menor que o saldo, R\$\s1\.000,00\./);
  await expect(line).toContainText('A carteira e as comparações usam este valor como está.');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await line.getByRole('button', { name: /^Conferir cadastro/ }).click();
  const field = page.locator('dialog.drawer').getByLabel('Principal contratado');
  await expect(field).toBeFocused();
  await field.fill('1.500,00');
  await page.locator('dialog.drawer').getByRole('button', { name: /^Salvar|^Registrar|^Gravar/ }).click();
  await expect(page.getByTestId('quality-summary')).toContainText('1 de 3');
  expect(calls.find((c) => c.path === 'facilities').body).toMatchObject({ facility_id: OK, principal_amount: '1500' });
});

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
  await dialog.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect(page.getByTestId('quality-summary')).toContainText('2 de 3');
  await expect(row(page, 'Linha sem saldo')).toContainText('Em dia');
  expect(calls.find((c) => c.path === 'facility-balances').body).toMatchObject({ facility_id: LINHA, outstanding_amount: '1000' });
});

test('corrigir um dado mostra o que ele destravou desde a primeira conferência; recarregar mantém e dispensar recomeça', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/data-quality.html');
  const change = page.getByTestId('quality-change');
  await expect(page.getByTestId('quality-summary')).toContainText('1 de 3');
  await expect(change).toHaveCount(0);
  await row(page, 'Linha sem saldo').locator('summary').click();
  await page.getByRole('button', { name: 'Registrar saldo: Linha sem saldo, saldo' }).click();
  const dialog = page.locator('dialog.drawer');
  await dialog.getByLabel('Saldo devedor').fill('1000');
  await dialog.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect(change).toContainText('Operações com tudo registrado: de 1 para 2, em 3.');
  await expect(change).toContainText(/Saldo em BRL nessas operações: de R\$\s1\.000,00 para R\$\s2\.000,00\./);
  await expect(change).toContainText('Saldo em dia. Passa a contar na dívida total e na concentração.');
  await expect(change).toContainText('Cronograma em dia. As parcelas entram no calendário');
  await expect(change).toContainText('Tudo registrado');
  await expect(row(page, 'Linha sem saldo')).toContainText('Em dia agora: saldo e cronograma.');
  await expect(change.getByRole('link', { name: 'Ver cobertura no Twin' })).toHaveAttribute('href', /twin\.html\?entidade=grupo#cobertura$/);
  expect(await change.innerText()).not.toMatch(RAW);
  // Botões ao lado do título não o espremem numa coluna estreita, nem no celular.
  expect(await change.locator('.card-head-text').evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(200);
  await page.reload();
  await expect(change).toContainText('de 1 para 2');
  // Outra empresa tem a própria comparação.
  await page.getByLabel('Entidade').selectOption(MATRIZ);
  await expect(change).toHaveCount(0);
  await page.getByLabel('Entidade').selectOption('grupo');
  await change.getByRole('button', { name: 'Dispensar o resumo do que mudou' }).click();
  await expect(change).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('quality-summary')).toContainText('2 de 3');
  await expect(change).toHaveCount(0);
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
  await expect(page.locator('dialog.drawer').getByLabel('Principal')).toHaveValue('100,00');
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
  // Sem ler os pagamentos, a operação sem falta conhecida não vira "0 de 3": a tela diz que não conferiu, e o que faltou ler não é pendência.
  await expect(page.getByTestId('quality-summary')).toContainText('Não conferido');
  await expect(page.getByTestId('quality-summary')).toContainText('1 operação não pôde ser conferida por inteiro agora.');
  await expect(page.getByTestId('quality-summary')).not.toContainText('R$ 0,00');
  await expect(row(page, 'Equipamentos').locator('.dq-missing')).toHaveText('Não lido: pagamentos.');
  await expect(row(page, 'Linha sem saldo').locator('.dq-missing')).toHaveText(/^Pendente: saldo.*\. Não lido: pagamentos\.$/);
  await row(page, 'Linha sem saldo').locator('summary').click();
  await expect(row(page, 'Linha sem saldo')).toContainText('Os pagamentos não puderam ser lidos agora.');
  await expect(row(page, 'Linha sem saldo').getByRole('button')).toHaveCount(0);
  // Covenant e documento abrem o mesmo registro, com o nome do que esta conta faz lá.
  await expect(page.locator('[data-group=covenants]').getByRole('link', { name: 'Ver período' })).toHaveAttribute('data-record', `covenant:${COV}`);
  await expect(page.locator('[data-group=documents]').getByRole('link', { name: 'Ver dados' })).toHaveAttribute('href', new RegExp(`extractions.html\\?id=${DOC}`));
});

test('sem operação ativa: a tela diz por onde começar', async ({ page }) => {
  await setup(page, { empty: true });
  await page.goto('/finance/data-quality.html');
  await expect(page.getByText('Nenhuma operação ativa')).toBeVisible();
  await expect(page.getByTestId('quality-summary')).toHaveCount(0);
});

const records = (page) => page.getByTestId('record-agreement');
const condition = (page, name) => records(page).getByTestId('agreement-item').filter({ hasText: name });

test('documento, contrato e cadastro lado a lado: diferença medida, limite dito e nada escolhido', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/data-quality.html#divergencias');
  await expect(records(page)).toContainText('4 condições comparadas: 1 não concorda e 1 depende de conferir a leitura do documento.');
  const spread = condition(page, 'Spread');
  await expect(spread.locator('[data-source=registry]')).toContainText('2,10% a.a.');
  await expect(spread.locator('[data-source=contract]')).toContainText('1,90% a.a.');
  await expect(spread.locator('[data-source=contract]')).toContainText('Versão 2 dos termos');
  await expect(spread.locator('[data-source=document]')).toContainText('Não informado');
  await expect(spread).toContainText('Sobre o saldo de R$ 500.000,00, são R$ 1.000,00 de juros em 12 meses, em conta linear. Não é valor pago a mais.');
  await expect(spread).toContainText('os cenários de juros não calculam esta operação');
  const end = condition(page, 'Vencimento');
  await expect(end).toHaveAttribute('data-state', 'to_confirm');
  await expect(end.locator('[data-source=document]')).toContainText('Página 4, sem confirmação');
  await expect(end.getByRole('link', { name: 'Conferir no documento' })).toHaveAttribute('href', new RegExp(`extractions.html\\?id=${DOC}`));
  // Leitura sem confirmação não oferece mudar o cadastro.
  await expect(end.getByRole('button', { name: /^Corrigir cadastro/ })).toHaveCount(0);
  await expect(records(page)).toContainText('não qual valor está certo');
  expect(await records(page).innerText()).not.toMatch(RAW);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('pedir conferência cria a tarefa do contrato e a tela passa a mostrá-la; corrigir abre no campo certo', async ({ page }) => {
  const { calls, state } = await setup(page);
  await page.goto('/finance/data-quality.html');
  const spread = condition(page, 'Spread');
  await spread.getByRole('button', { name: 'Pedir conferência: Cédula, spread' }).click();
  await spread.getByLabel('Responsável').selectOption('u1');
  await spread.getByRole('button', { name: 'Atribuir' }).click();
  await expect(condition(page, 'Spread')).toContainText('Tarefa aberta');
  await expect(condition(page, 'Spread')).toContainText('Paula Nogueira');
  await expect(condition(page, 'Spread').getByRole('button', { name: /^Pedir conferência/ })).toHaveCount(0);
  expect(calls.find((c) => c.path === 'tasks' && c.method === 'POST').body).toMatchObject({ title: 'Conferir spread no documento: Cédula', related_type: 'contract', related_id: CONTRACT, assignee_id: 'u1' });
  state.aligned = true;
  await condition(page, 'Spread').getByRole('button', { name: 'Corrigir cadastro: Cédula, spread' }).click();
  await expect(page.locator('dialog.drawer [name=spread_pct_year]')).toBeFocused();
});

test('quem só lê vê a diferença sem ações de escrita; documento não lido e falha são ditos', async ({ page }) => {
  const { state } = await setup(page, { role: 'viewer', records: { documents: null, extractions: null, facts: null } });
  state.failRecords = true;
  await page.goto('/finance/data-quality.html');
  await expect(records(page)).toContainText('Não foi possível comparar os registros');
  // A conferência por operação não depende desta leitura.
  await expect(page.getByTestId('quality-summary')).toBeVisible();
  state.failRecords = false;
  await records(page).getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(records(page)).toContainText('Os documentos não puderam ser lidos agora.');
  await expect(condition(page, 'Spread')).toBeVisible();
  await expect(records(page).getByRole('button', { name: /^(Corrigir|Pedir)/ })).toHaveCount(0);
  await expect(records(page)).not.toContainText('Sem documento lido');
});

const balances = (page) => page.getByTestId('balance-reconciliation');
const settlement = (page, name) => balances(page).getByTestId('reconciliation-item').filter({ hasText: name });

test('saldo e pagamentos: a conta à vista, o mês em que nasce a diferença e nenhuma causa afirmada', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/data-quality.html#saldos');
  await expect(balances(page)).toContainText('3 operações conferidas: 2 não fecham.');
  const giro = settlement(page, 'Capital de giro');
  for (const [label, value] of [['Saldo em 30 de set de 2026', 'R$ 1.000,00'], ['Principal lançado', 'R$ 218,00'], ['Principal no cronograma', 'R$ 200,00'], ['Saldo esperado', 'R$ 782,00'], ['Saldo em 30 de nov de 2026', 'R$ 800,00']])
    await expect(giro.locator('dl > div').filter({ hasText: label })).toContainText(value);
  await expect(giro).toContainText('Diferença de R$ 18,00. O saldo acompanha o cronograma, não os pagamentos lançados.');
  await expect(giro).toContainText('Em novembro de 2026, o lançamento foi de R$ 118,00 e a parcela, de R$ 100,00.');
  await giro.getByText('De onde vieram os saldos').click();
  await expect(giro).toContainText('30/11/2026: Planilha carteira 30/11/2026.xlsx, linha 3');
  // O lançamento é que precisa ser conferido: a ação leva aos pagamentos da operação.
  await expect(giro.getByRole('link', { name: 'Ver pagamentos: Capital de giro' })).toHaveAttribute('data-record', `operacao:${GIRO}`);
  await expect(balances(page)).toContainText('O Arandu mostra a conta, não a causa.');
  const text = await balances(page).innerText();
  expect(text).not.toMatch(RAW);
  expect(text).not.toMatch(/indevid|recuperar|erro do banco/i);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('pagamento que faltava fecha o saldo; a conferência pedida vira tarefa do contrato', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/data-quality.html');
  const giro = settlement(page, 'Capital de giro');
  await giro.getByRole('button', { name: 'Pedir conferência: saldo de Capital de giro' }).click();
  await giro.getByLabel('Responsável').selectOption('u1');
  await giro.getByRole('button', { name: 'Atribuir' }).click();
  await expect(settlement(page, 'Capital de giro')).toContainText('Tarefa aberta');
  expect(calls.find((c) => c.path === 'tasks' && c.method === 'POST').body).toMatchObject({ title: 'Conferir saldo de 30/11/2026: Capital de giro', related_type: 'contract', related_id: CONTRACT });
  // Operação sem contrato não tem a quem ligar a tarefa: só o registro.
  const linha = settlement(page, 'Linha sem saldo');
  await expect(linha).toContainText('Não há pagamento lançado no período.');
  await expect(linha.getByRole('button', { name: /^Pedir/ })).toHaveCount(0);
  await linha.getByRole('button', { name: 'Registrar pagamento: Linha sem saldo' }).click();
  const dialog = page.locator('dialog.drawer');
  await dialog.getByLabel('Principal').fill('50');
  await dialog.getByLabel('Data do pagamento').fill('2026-11-15');
  await dialog.getByLabel('Referência da fonte').fill('Extrato de novembro');
  await dialog.getByLabel('Comprovante').fill('Comprovante 12');
  await dialog.getByRole('button', { name: /^Registrar|^Salvar|^Gravar/ }).click();
  await expect(balances(page)).toContainText('3 operações conferidas: 1 não fecha.');
  await expect(settlement(page, 'Linha sem saldo')).toHaveCount(0);
});

test('tarefas não lidas: as duas conferências avisam que alguém pode já estar cuidando do item', async ({ page }) => {
  const { state } = await setup(page);
  state.failTasks = true;
  await page.goto('/finance/data-quality.html');
  for (const card of [balances(page), records(page)]) {
    await expect(card.getByTestId('unread-tasks')).toContainText('As tarefas não puderam ser lidas agora, e alguém pode já estar conferindo um destes itens.');
    await expect(card.getByTestId('unread-tasks').getByRole('link', { name: 'Ver as tarefas' })).toHaveAttribute('href', '/finance/tasks.html');
  }
  state.failTasks = false;
  await page.reload();
  await expect(settlement(page, 'Capital de giro')).toBeVisible();
  await expect(condition(page, 'Cédula').first()).toBeVisible();
  await expect(page.getByTestId('unread-tasks')).toHaveCount(0);
});

test('fonte não lida é dita: sem cronograma a conta segue, sem pagamentos nada é conferido, e a falha não leva a tela', async ({ page }) => {
  const { state } = await setup(page, { role: 'viewer', settle: { schedule: false } });
  state.failBalances = true;
  await page.goto('/finance/data-quality.html');
  await expect(balances(page)).toContainText('Não foi possível conferir os saldos');
  await expect(page.getByTestId('quality-summary')).toBeVisible();
  state.failBalances = false;
  await balances(page).getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(balances(page)).toContainText('O cronograma não pôde ser lido agora.');
  await expect(settlement(page, 'Capital de giro')).toContainText('O saldo caiu menos do que o principal lançado.');
  await expect(balances(page).getByRole('button', { name: /^(Registrar|Pedir)/ })).toHaveCount(0);
});

test('contrato de crédito sem operação na carteira: registrar abre na própria tela, com o que o contrato já diz', async ({ page }) => {
  await setup(page, { more: { contracts: [{ id: id(31), title: null, provider_name: 'Banco Novo', product: 'credit', ends_on: '2028-01-01' }] } });
  await page.route('**/api/finance/contract-operations?**', (route) => route.fulfill({ json: { ok: true, operations: [], candidates: [], draft: { name: 'Empréstimo novo', contract_id: CONTRACT, provider_id: 'p1', legal_entity_id: MATRIZ, currency: 'BRL', principal_amount: 900000, source: 'contract' }, accepted: { status: 'unavailable', version: null, terms: [], draft_fields: [], monthly_rate_pct: null } } }));
  await page.goto('/finance/data-quality.html');
  const row = page.locator('li').filter({ hasText: 'Contrato com Banco Novo' });
  await expect(row).toContainText('Contrato de crédito vigente sem operação ativa na carteira.');
  await row.getByRole('button', { name: 'Registrar operação: Contrato com Banco Novo' }).click();
  const form = page.getByRole('dialog', { name: 'Registrar operação' });
  await expect(form.getByLabel('Principal contratado')).toHaveValue('900000');
  await expect(form).toContainText(/proposta aceita não p[ôu]de/i);
});

test('dívida já encerrada: a quitação sem lançamento abre preenchida, e o contrato pede o encerramento em vez de uma operação nova', async ({ page }) => {
  const day = '2026-12-10', CCB = id(31), closed = { ...BASE[2], contract_id: CCB, status: 'matured' }, state = { payments: [], closed: false, sent: [] };
  await setup(page, { more: { facilities: [...BASE.slice(0, 2), closed], get contracts() { return state.closed ? [] : [{ id: CCB, title: 'CCB Equipamentos', product: 'credit', status: 'active', ends_on: '2028-01-01' }]; } } });
  await page.route('**/api/finance/balance-reconciliation?**', (route) => {
    const data = reconcileBalances({ today: '2026-12-23', facilities: [closed], payments: state.payments, repayments: [], balances: [['2026-11-30', '200000.00'], [day, '0.00']].map(([as_of, outstanding_amount]) => ({ facility_id: OK, as_of, outstanding_amount, recorded_at: `${as_of}T12:00:00Z`, source: 'statement', source_reference: 'Termo' })) });
    return route.fulfill({ json: { ok: true, ...data, operations: data.operations.map((row) => ({ ...row, movements: pendingMovement(row) ? [pendingMovement(row)] : [], task: null })), tasks_read: true } });
  });
  await page.route('**/api/finance/facility-payments', (route) => { const body = route.request().postDataJSON(); state.payments = [{ id: id(98), facility_id: OK, entry_kind: 'payment', currency: 'BRL', verification_status: 'unverified', ...body }]; return route.fulfill({ status: 201, json: { ok: true, id: id(98) } }); });
  await page.route('**/api/finance/contract-operations?**', (route) => route.fulfill({ json: { ok: true, operations: [closed], candidates: [], draft: null } }));
  await page.route('**/api/finance/contract-detail?**', (route) => route.fulfill({ json: { ok: true, contract: { id: CCB, title: 'CCB Equipamentos', product: 'credit', status: 'active', ends_on: '2028-01-01' } } }));
  await page.route('**/api/finance/transition', (route) => { state.sent.push(route.request().postDataJSON()); state.closed = true; return route.fulfill({ json: { ok: true } }); });
  await page.goto('/finance/data-quality.html');
  const payoff = settlement(page, 'Equipamentos');
  await expect(payoff).toContainText('A operação foi encerrada, e o pagamento da quitação não está lançado.');
  await payoff.getByRole('button', { name: 'Registrar pagamento: Equipamentos' }).click();
  const form = page.locator('dialog.drawer');
  await expect(form.getByLabel('Data do pagamento')).toHaveValue(day);
  await expect(form.getByLabel('Principal')).toHaveValue('200000,00');
  await form.getByLabel('Referência da fonte').fill('Extrato de dezembro');
  await form.getByLabel('Comprovante').fill('Termo 12');
  await form.getByRole('button', { name: /^Registrar|^Salvar|^Gravar/ }).click();
  await expect(payoff).toHaveCount(0);
  const contract = page.locator('li').filter({ hasText: 'CCB Equipamentos' });
  await expect(contract.getByRole('button', { name: /^Registrar operação/ })).toHaveCount(0);
  await contract.getByRole('button', { name: /^Encerrar contrato/ }).click();
  await page.getByRole('dialog', { name: 'Encerrar contrato' }).getByRole('button', { name: 'Encerrar contrato' }).click();
  await expect(contract).toHaveCount(0);
  expect(state.sent).toEqual([expect.objectContaining({ kind: 'contract', id: CCB, from: 'active' })]);
});
