import { test, expect } from '@playwright/test';

// Cronogramas de várias operações de uma vez (ARA-34). API simulada; as regras são as do módulo (tests/unit/portfolio/schedule-batch.test.mjs).
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), ENT = id(2), BANK = id(3);
const ahead = (months, day = 15) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, day)).toISOString().slice(0, 10); };
const op = (n, name, over = {}) => ({ id: id(n), organization_id: ORG, legal_entity_id: ENT, provider_id: BANK, provider_name: 'Banco Sintético', contract_id: null, kind: 'term_loan', name, currency: 'BRL', principal_amount: 1000000, approved_limit: null,
  indexer: 'cdi', spread_pct_year: 2.1, rate_pct_year: null, amortization: null, starts_on: '2026-03-01', maturity_on: ahead(12), status: 'active', source: 'import', source_reference: `CCB-${n}`, schedule_version: 0, ...over });
const BASE = [op(10, 'Giro A'), op(11, 'Giro B', { amortization: 'bullet' }), op(12, 'Sem saldo'), op(13, 'Com cronograma', { schedule_version: 1 })];

async function setup(page, { role = 'finance_manager', onSave = null, onRead = null, terms = null, facilities: FACILITIES = BASE } = {}) {
  const calls = [], versions = new Map();
  const balance = new Map([[id(10), 1200000.5], [id(11), 650000], [id(13), 100], ...FACILITIES.filter((row) => !BASE.includes(row)).map((row) => [row.id, 900000])]);
  const entity = { id: ENT, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Teste S.A.', short_name: 'Vitta', status: 'active', currency: 'BRL' };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body, query: Object.fromEntries(url.searchParams) });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts: [], providers: [{ id: BANK, name: 'Banco Sintético', kind: 'bank', status: 'active' }] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [entity], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json({ ok: true, facilities: FACILITIES.map((row) => ({ ...row, ...(terms !== null && row.id === id(10) ? { contract_id: id(90), starts_on: ahead(-9) } : {}), schedule_version: versions.get(row.id) ?? row.schedule_version })), balances: [], repayments: [], guarantees: [],
      views: { horizon_months: 12, currencies: [], guarantees: [], refinancing_windows: [], review_due: [], definitions: {} }, debt: { currencies: [] },
      debt_schedule: { items: FACILITIES.map((row) => ({ facility_id: row.id, currency: 'BRL', as_of: balance.has(row.id) ? ahead(-1, 1) : null, outstanding: balance.get(row.id) ?? null, status: 'unavailable', reasons: ['future_schedule_missing'], cashflows: [] })) } });
    if (path === 'facility-schedule/from-contracts') return terms ? json({ ok: true, rows: terms }) : json({ ok: false, error: 'Leitura indisponível.' }, 503);
    if (path === 'facility-schedule' && request.method() === 'GET') return json({ ok: true, version: 0, items: [], balance: null, ...(onRead?.(url.searchParams.get('facility_id'), calls) ?? {}) });
    if (path === 'facility-schedule') { const forced = onSave?.(body, calls); if (forced) return json(forced.body, forced.status); versions.set(body.facility_id, 1); return json({ ok: true, version: 1 }, 201); }
    return json({ ok: true, rows: [] });
  });
  return calls;
}
const dialogOf = (page) => page.getByRole('dialog', { name: 'Registrar cronogramas', exact: true });
const itemOf = (dialog, name) => dialog.getByRole('group', { name, exact: true });
const saved = (calls) => calls.filter((call) => call.path === 'facility-schedule' && call.method === 'POST').map((call) => call.body);
async function fillA(dialog) {
  const a = itemOf(dialog, 'Giro A');
  await a.getByLabel(/^Como o principal é pago/).selectOption('sac');
  await a.getByLabel(/^Próxima parcela/).fill(ahead(1));
  await a.getByLabel(/^Periodicidade/).selectOption('1');
}

test('da carteira aos cronogramas: o que a operação informa vem pronto, o resto é copiado, conferido e gravado', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('group')).toHaveCount(2);
  // Quem veio da Central termina o lote com o caminho de volta à mesma empresa.
  const central = `/finance/economic-center.html?entidade=${ENT}`;
  await page.evaluate((href) => sessionStorage.setItem('arandu-volta', JSON.stringify({ at: 'da Central econômica', back: 'Voltar à Central', entity: null, org: window.__aranduCtx.organization.id, href })), central);
  await expect(dialog.getByTestId('schedule-batch-skipped').getByRole('link', { name: 'Sem saldo' })).toHaveAttribute('href', `/finance/portfolio.html?acao=registrar-saldo#facility-${id(12)}`);
  // Pagamento único: sistema e vencimento já estão na operação; periodicidade e número de parcelas não se aplicam.
  const single = itemOf(dialog, 'Giro B');
  await expect(single.getByLabel(/^Vencimento/)).toHaveValue(ahead(12));
  await expect(single.getByLabel(/^Periodicidade/)).toBeHidden();
  await dialog.getByRole('button', { name: 'Conferir parcelas' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Falta completar 4 campos.');
  // Aviso de erro tem cor de erro: a classe já ficou sem estilo e saía como uma caixa neutra.
  await expect(dialog.getByRole('alert')).toHaveCSS('background-color', 'rgb(253, 238, 236)');
  await expect(itemOf(dialog, 'Giro A')).toContainText('Informe a data da próxima parcela.');

  await fillA(dialog);
  await expect(itemOf(dialog, 'Giro A').locator('.field-error:visible')).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  // O número de parcelas é sugerido até o vencimento registrado e continua editável.
  await expect(itemOf(dialog, 'Giro A').getByLabel(/^Número de parcelas/)).toHaveValue('12');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cronogramas-preencher-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Conferir parcelas' }).click();
  await expect(dialog.getByRole('row', { name: /Giro A/ })).toContainText('12 parcelas, mensal');
  await expect(dialog.getByRole('row', { name: /Giro B/ })).toContainText('Parcela única');
  await dialog.getByText('Ver as 12 parcelas de Giro A').click();
  await expect(dialog.locator('.batch-parcels li')).toHaveCount(12);
  expect(saved(calls)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cronogramas-conferir-${test.info().project.name}.png` });

  await dialog.getByRole('button', { name: 'Registrar 2 cronogramas' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 cronogramas registrados.');
  await expect(dialog.getByRole('link', { name: 'Ver calendário' })).toHaveAttribute('href', `/finance/calendar.html?entidade=${ENT}`);
  await expect(dialog.getByRole('link', { name: 'Voltar à Central' })).toHaveAttribute('href', central);
  const [a, b] = saved(calls);
  expect([a.facility_id, a.expected_version, a.items.length, a.items.reduce((sum, item) => sum + Math.round(item.principal_amount * 100), 0)]).toEqual([id(10), 0, 12, 120000050]);
  expect(b).toEqual({ facility_id: id(11), expected_version: 0, items: [{ due_on: ahead(12), principal_amount: 650000 }] });
  await page.getByRole('button', { name: 'Fechar painel' }).click();
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  await expect(dialogOf(page)).toContainText('As operações sem cronograma também estão sem saldo.');
});

test('vencimentos com as duas ações de cronograma no cartão: nada passa da largura da tela', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/portfolio.html#vencimentos');
  await expect(page.getByRole('button', { name: 'Registrar cronogramas' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar cronogramas' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test('resposta que não chega: continuar lê o cronograma gravado; o de outra pessoa nunca é sobrescrito', async ({ page }) => {
  const lost = new Map();
  const calls = await setup(page, {
    onSave: (body) => { lost.set(body.facility_id, body.items); return { status: 502, body: { ok: false, error: 'Falha temporária.' } }; },
    onRead: (facility) => ({ version: 1, items: facility === id(10) ? lost.get(facility) : [{ due_on: ahead(5), principal_amount: '1.00' }] })
  });
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  const dialog = dialogOf(page);
  await fillA(dialog);
  await dialog.getByRole('button', { name: 'Conferir parcelas' }).click();
  await dialog.getByRole('button', { name: 'Registrar 2 cronogramas' }).click();
  await expect(dialog).toContainText('Giro A: O servidor não confirmou.');
  await dialog.getByRole('button', { name: 'Continuar o que faltou' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 cronograma registrado. 1 ficou pendente.');
  await expect(dialog).toContainText('Giro B: Não registrado. Outra pessoa registrou um cronograma nesta operação.');
  expect(saved(calls)).toHaveLength(2);
});

test('quem só consulta não abre o registro de cronogramas', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  await expect(page.getByRole('button', { name: 'Giro A' })).toBeVisible();
  await expect(dialogOf(page)).toHaveCount(0);
});

test('operação com contrato: periodicidade, próxima parcela e sistema vêm do contrato, com a origem dita', async ({ page }) => {
  await setup(page, { terms: [{ facility_id: id(10), contract_id: id(90), contract_version: 1, monthly: true, amortization: 'sac' }] });
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  const dialog = dialogOf(page), a = itemOf(dialog, 'Giro A');
  await expect(a).toContainText('Do contrato, versão 1: amortização SAC; pagamento mensal, no dia 15. Confira.');
  await expect(a.getByLabel(/^Como o principal é pago/)).toHaveValue('sac');
  await expect(a.getByLabel(/^Periodicidade/)).toHaveValue('1');
  // A primeira data depois do saldo, que é do dia 1º do mês passado.
  await expect(a.getByLabel(/^Próxima parcela/)).toHaveValue(ahead(-1));
  // Ao trocar para pagamento único a data sugerida vira o vencimento, e volta quando a escolha volta.
  await a.getByLabel(/^Como o principal é pago/).selectOption('bullet');
  await expect(a.getByLabel(/^Vencimento/)).toHaveValue(ahead(12));
  await a.getByLabel(/^Como o principal é pago/).selectOption('sac');
  await expect(a.getByLabel(/^Próxima parcela/)).toHaveValue(ahead(-1));
  // O saldo é anterior à última parcela: a data sugerida não esconde isso.
  await dialog.getByRole('button', { name: 'Conferir parcelas' }).click();
  await expect(a).toContainText('Registre um saldo mais recente ou informe a próxima parcela.');
  await expect(itemOf(dialog, 'Giro B')).not.toContainText('Do contrato');
});

test('contratos que não puderam ser lidos: o lote abre igual, com os campos em branco', async ({ page }) => {
  await setup(page, { terms: false });
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  const a = itemOf(dialogOf(page), 'Giro A');
  await expect(a.getByLabel(/^Próxima parcela/)).toHaveValue('');
  await expect(a.getByLabel(/^Periodicidade/)).toHaveValue('');
});

test('carteira grande: nenhuma vem marcada, a planilha é o caminho curto, e a pessoa marca o que vai preencher', async ({ page }) => {
  const many = Array.from({ length: 14 }, (_, n) => op(n < 2 ? 10 + n : 30 + n, `CCB ${100 + n}`));
  const calls = await setup(page, { facilities: many });
  await page.goto('/finance/portfolio.html?acao=registrar-cronogramas');
  const dialog = dialogOf(page);
  await expect(dialog.getByTestId('batch-pick')).toContainText('Nenhuma de 14 marcada');
  await expect(dialog.getByTestId('schedule-batch-sheet').getByRole('link')).toHaveAttribute('href', /acao=importar-dividas/);
  await expect(dialog.getByLabel(/^Próxima parcela/)).toHaveCount(14);
  for (const field of await dialog.getByLabel(/^Próxima parcela/).all()) await expect(field).toBeHidden();
  await dialog.getByRole('button', { name: 'Marcar todas', exact: true }).click();
  await expect(dialog.getByTestId('batch-pick')).toContainText('14 de 14');
  await dialog.getByRole('button', { name: 'Desmarcar todas', exact: true }).click();
  await expect(dialog.getByTestId('batch-pick')).toContainText('Nenhuma de 14 marcada');
  expect(saved(calls)).toHaveLength(0);
});
