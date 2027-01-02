import { test, expect } from '@playwright/test';
import { reconcileBalances } from '../../lib/finance/balance-reconciliation.mjs';

// Financial Portfolio e Provider Relationship na interface publicada. A
// sessão é simulada por `page.route`; regras de escopo, imutabilidade e
// versões estão em tests/database/financial-relationships-portfolio.sql e as
// visões por moeda em scripts/test-finance-portfolio.mjs.

const ORG = '00000000-0000-4000-8000-0000000000a1';
const PROVIDER = '00000000-0000-4000-8000-0000000000e1';
const CONTRACT = '00000000-0000-4000-8000-000000000008';
const FACILITY = '00000000-0000-4000-8000-0000000000f1';
const DEFINITIONS = { approved_limit: 'Soma dos limites aprovados.', used_limit: 'Uso.', available_limit: 'Aprovado menos uso.', outstanding: 'Saldo.', maturity_wall: 'Principal a vencer por ano.',
  indexer_mix: 'Participação de cada indexador.', provider_concentration: 'Participação de cada provedor. É fato registrado, não avaliação.', refinancing_window: 'Vencimento no horizonte.', committed_guarantees: 'Garantias ativas.', review_due: 'Revisão.' };
const PORTFOLIO = {
  ok: true,
  facilities: [{ id: FACILITY, provider_id: PROVIDER, provider_name: 'Banco Um', name: 'Conta garantida', kind: 'revolving_credit', currency: 'BRL', approved_limit: 10000000, indexer: 'cdi', spread_pct_year: 1.8,
    maturity_on: '2027-06-30', status: 'active', source: 'contract', verified_at: '2026-09-30T00:00:00Z', schedule_version: 0, legal_entity_id: null }],
  guarantees: [{ id: 'g1', kind: 'receivables', description: 'Cessão de duplicatas', currency: 'BRL', committed_amount: 3000000, status: 'active', legal_entity_id: null }],
  balances: [{ facility_id: FACILITY, as_of: '2026-09-30', used_limit_amount: 6000000, outstanding_amount: 6000000, source: 'statement' }],
  views: {
    as_of: '2026-10-03', horizon_months: 12,
    currencies: [
      { currency: 'BRL', facilities: 1, approved_limit: 10000000, used_limit: 6000000, available_limit: 4000000, limit_without_usage: 0, outstanding: 6000000, outstanding_unknown: 0,
        indexer_mix: [{ key: 'cdi', amount: 6000000, share_pct: 100 }], provider_concentration: { outstanding: [{ key: PROVIDER, provider: 'Banco Um', amount: 6000000, share_pct: 100 }], approved_limit: [] },
        maturity_wall: [{ year: '2027', scheduled: 0, final_balance: 6000000 }] },
      { currency: 'USD', facilities: 1, approved_limit: 2000000, used_limit: 0, available_limit: 0, limit_without_usage: 1, outstanding: 0, outstanding_unknown: 1, indexer_mix: [], provider_concentration: { outstanding: [], approved_limit: [] }, maturity_wall: [] }
    ],
    guarantees: [{ currency: 'BRL', count: 1, committed: 3000000, unknown_amount: 0, by_kind: [] }],
    refinancing_windows: [{ id: FACILITY, name: 'Conta garantida', provider: 'Banco Um', currency: 'BRL', maturity_on: '2027-06-30', outstanding: 6000000, as_of: '2026-09-30', legal_entity_id: null }],
    review_due: [], definitions: DEFINITIONS
  },
  boundary: 'Visão de procurement e relacionamento. O Arandu não calcula juros nem substitui contabilidade ou TMS.'
};
const RELATIONSHIP = {
  ok: true, provider: { id: PROVIDER, name: 'Banco Um' }, contacts: [{ id: 'c1', name: 'Ana Gerente', title: 'Corporate', email: 'ana@banco.example', is_primary: true }],
  relationships: [], issues: [{ id: 'i1', title: 'Tarifa em duplicidade', category: 'billing', severity: 'high', status: 'open', opened_on: '2026-09-20' }],
  reviews: [{ id: 'r1', template_id: 't1', period_start: '2026-01-01', period_end: '2026-06-30', weighted_result: '80.000', answered_weight: '60.000' }],
  templates: [{ id: 't1', name: 'Relacionamento bancário', version: 1, criteria: [{ key: 'atendimento', label: 'Atendimento', weight: 60, scale_max: 5 }, { key: 'prazo', label: 'Prazo', weight: 40, scale_max: 5 }] }],
  contracts: [{ id: CONTRACT, title: 'Contrato de crédito', status: 'active', ends_on: null }, { id: '00000000-0000-4000-8000-00000000c0c2', title: null, product: 'credit', status: 'active', starts_on: '2025-01-01', ends_on: '2027-01-09' }], facilities: [{ id: FACILITY, name: 'Limite sem saldo', kind: 'revolving_credit', currency: 'BRL', approved_limit: 100000 }], map: [],
  rfqs: [{ id: '00000000-0000-4000-8000-000000000009', title: 'Renegociação de crédito', status: 'comparing' }], invites: [], proposals: [], balances: [],
  metrics: { invited: 3, responded: 2, response_rate: 66.67, median_response_days: 3, proposals: 2, active_contracts: 1, active_facilities: 1, open_issues: 1, median_resolution_days: null,
    definitions: { response_rate: 'Respondidos ÷ convidados. Fato do histórico, não nota.', responded: 'Convites com proposta.', median_response_days: 'Mediana.', active_contracts: 'Ativos.', open_issues: 'Abertas.', median_resolution_days: 'Mediana.', review: 'Avaliação conforme critérios e pesos definidos pela sua empresa. O Arandu não atribui nota própria a instituições.' } },
  timeline: [{ at: '2026-09-20T10:00:00Z', kind: 'issue', text: 'Pendência aberta: Tarifa em duplicidade' }],
  neutrality: 'Fatos do histórico da sua empresa e avaliações definidas por ela. O Arandu não classifica nem recomenda instituições.'
};

const ENTITY_SOLE = '00000000-0000-4000-8000-0000000000e9';
async function mockSession(page, role = 'finance_manager', { providers = [{ id: PROVIDER, name: 'Banco Um', kind: 'bank', status: 'active' }], portfolio = PORTFOLIO, contracts = [], linkFails = false, schedule = null } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body, search: url.search });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], contracts,
      providers });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'portfolio') return json(portfolio);
    if (path === 'provider-relationship') return json(RELATIONSHIP);
    if (path === 'facility-schedule' && request.method() === 'GET') return schedule === 'falha' ? json({ ok: false, error: 'Leitura indisponível.' }, 503) : json({ ok: true, ...(schedule ?? { version: 0, items: [], balance: { as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '6000000.00' } }) });
    if (path === 'contract-import') return json({ ok: true, id: CONTRACT.replace(/-0000-4000-/, '-0000-4001-') }, 201);
    if (path === 'facilities' && linkFails) return json({ ok: false, error: 'Não foi possível gravar agora.' }, 503);
    if (['facilities', 'facility-balances', 'facility-schedule', 'guarantees', 'provider-reviews', 'provider-issues', 'provider-contacts'].includes(path)) return json({ ok: true, id: 'x' }, 201);
    if (['approvals', 'notifications', 'events', 'tasks'].includes(path)) return json({ ok: true, rows: [] });
    if (path === 'signals') return json({ ok: true });
    return json({ ok: false }, 404);
  });
  return calls;
}

test('resposta perdida: enviar de novo mostra a operação já gravada, e a dívida não entra duas vezes', async ({ page }) => {
  await mockSession(page);
  // O servidor grava e a resposta se perde; no segundo envio ele reconhece o registro. Só grava outro quando a pessoa diz que é outro.
  const sent = [];
  await page.route('**/api/finance/facilities', (route) => {
    const body = route.request().postDataJSON(); sent.push(body.repeated === true);
    if (sent.length === 1) return route.abort('connectionreset');
    if (body.repeated) return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'novo' }) });
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'already_registered', error: 'Já existe uma operação registrada com os mesmos dados. Nada foi gravado.',
      existing: { id: FACILITY, name: 'Giro BB', provider_id: PROVIDER, currency: 'BRL', principal_amount: '500000.00', approved_limit: null, maturity_on: '2028-12-01', created_at: '2026-10-03T12:00:00Z' } }) });
  });
  const open = async () => {
    await page.goto('/finance/portfolio.html?acao=registrar-facility');
    const form = page.getByRole('dialog', { name: 'Registrar operação', exact: true });
    await form.getByLabel(/^Nome/).fill('Giro BB'); await form.getByLabel('Principal contratado').fill('500000');
    return form;
  };
  const save = (form) => form.getByRole('button', { name: 'Registrar', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Esta operação já está registrada?' });
  let form = await open();
  await save(form);
  await expect(page.locator('.toast')).toContainText('O servidor não confirmou se o registro foi gravado');
  await expect(form.getByLabel(/^Nome/)).toHaveValue('Giro BB');
  await save(form);
  await expect(ask).toContainText('R$ 500.000,00'); await expect(ask).toContainText('01 de dez de 2028');
  await noHorizontalOverflow(page);
  // Fechar sem responder não grava nem perde o que foi digitado.
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0); await expect(form.getByLabel(/^Nome/)).toHaveValue('Giro BB');
  await save(form);
  await ask.getByRole('button', { name: 'É a mesma: não repetir' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator('.toast').last()).toContainText('Nada foi gravado de novo');
  expect(sent).toEqual([false, false, false]);
  // Outra dívida, com os mesmos números: a pessoa diz, e o registro entra.
  form = await open(); await save(form);
  await ask.getByRole('button', { name: 'É outra dívida: registrar' }).click();
  await expect(form).toHaveCount(0);
  expect(sent.slice(3)).toEqual([false, true]);
});

for (const role of ['admin', 'finance_manager', 'analyst', 'approver', 'viewer']) {
  test(`intake facility alcança a ação final conforme o papel: ${role}`, async ({ page }) => {
    const calls = await mockSession(page, role);
    const allowed = ['admin', 'finance_manager', 'analyst'].includes(role);
    await page.goto('/finance/dashboard.html');
    await page.getByRole('button', { name: 'Começar' }).click();
    const entry = page.getByRole('dialog').getByRole('link', { name: /Registrar operação ou limite/ });
    if (allowed) await entry.click();
    else {
      await expect(entry).toHaveCount(0);
      await page.goto('/finance/portfolio.html?acao=registrar-facility');
    }
    const dialog = page.getByRole('dialog', { name: 'Registrar operação', exact: true });
    if (!allowed) {
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('[data-intent="registrar-facility"]')).toHaveCount(0);
      expect(calls.some((call) => call.method === 'POST')).toBe(false);
      return;
    }
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/^Nome/).fill('Limite existente');
    await dialog.getByLabel('Limite aprovado').fill('100000');
    await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls.find((call) => call.path === 'facilities' && call.method === 'POST').body).toMatchObject({ organization_id: ORG, name: 'Limite existente', approved_limit: '100000' });
    await noHorizontalOverflow(page);
  });
}

// A tela tira a ação do endereço depois de abrir o formulário: recarregar em seguida dependia de chegar antes disso.
async function openAgain(page) {
  await page.goto('about:blank');
  await page.goto(`/finance/portfolio.html?acao=registrar-cronograma#facility-${FACILITY}`);
}
async function noHorizontalOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

test('portfólio por moeda: limites, ausência explícita, vencimentos e fronteira declarada', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/portfolio.html');
  const brl = page.getByRole('region', { name: 'Posição em BRL' });
  await expect(brl).toContainText('R$ 6.000.000');
  await expect(brl).toContainText('Usado R$ 6.000.000 de R$ 10.000.000');
  // Sem saldo conhecido a posição diz isso; nunca mostra zero.
  const usd = page.getByRole('region', { name: 'Posição em USD' });
  await expect(usd).toContainText('Sem saldo registrado');
  await expect(usd).toContainText('1 operação sem uso registrado');
  // Sem uso registrado, o limite disponível não é zero: não foi informado.
  await expect(usd).toContainText(/Não informado/);
  await expect(usd).toContainText(/US\$\s2\.000\.000 de limite em 1 operação/);
  await expect(usd).not.toContainText(/US\$\s0/);
  await expect(page.getByText(/não calcula juros/)).toBeVisible();
  await expect(page.locator('.facility-table')).toContainText(/30 de set( de 2026)? · Extrato/);
  await page.getByText('Como cada número é formado').click();
  await expect(page.getByText(/não avaliação/).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Vencimentos' }).click();
  await expect(page.getByRole('heading', { name: 'Vencimento final por operação' })).toBeVisible();
  await page.getByRole('tab', { name: 'Exposição e custo' }).click();
  await expect(page.getByRole('heading', { name: 'Composição do saldo em BRL' })).toBeVisible();
  await page.getByRole('tab', { name: 'Garantias' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Garantias' })).toContainText('Cessão de duplicatas');
  await noHorizontalOverflow(page);
});

test('leitura incompleta é dita com o que faltou, e ler de novo tira o aviso', async ({ page }) => {
  const portfolio = { ...PORTFOLIO, incomplete: ['repayments', 'balances'] };
  await mockSession(page, 'finance_manager', { portfolio });
  await page.goto('/finance/portfolio.html');
  const note = page.getByTestId('portfolio-incomplete');
  await expect(note).toContainText('Só parte dos saldos e das parcelas foi lida agora.');
  await expect(note).toContainText('podem estar menores do que o real');
  await noHorizontalOverflow(page);
  portfolio.incomplete = [];
  await note.getByRole('button', { name: 'Ler de novo' }).click();
  await expect(page.getByRole('region', { name: 'Posição em BRL' })).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('painel da operação mostra a cláusula do grupo que conta esta dívida; leitura que falha é dita e pode ser refeita', async ({ page }) => {
  await mockSession(page);
  const clause = (over) => ({ obligation_id: CONTRACT.replace(/8$/, '9'), contract_id: null, title: 'Dívida líquida / EBITDA', attention: 'awaiting_data', overdue_periods: 1, overdue_since: '2026-12-03', last_measurement: null, reach: { counts: 'debt', currency: null, entities: null }, ...over });
  let items = null; const asked = [];
  await page.route('**/api/finance/economic-twin/structure?**', (route) => { asked.push(new URL(route.request().url()).searchParams.get('legal_entity_id')); return items ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, covenants: { status: 'available', items } }) }) : route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }); });
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const section = page.getByTestId('operation-wide-covenants');
  await expect(section).toContainText('Não foi possível ler isto agora.');
  items = [clause(), clause({ title: 'Dívida em dólar / EBITDA', reach: { counts: 'debt', currency: 'USD', entities: null } })];
  await section.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(section.getByRole('link')).toHaveText(['Dívida líquida / EBITDA']);
  await expect(section).toContainText('Medição em atraso');
  await expect(section).toContainText('Mede a dívida de todo o grupo. 1 período vencido sem medição registrada, desde 03 de dez de 2026');
  expect(asked).toEqual([null, null]);
  await noHorizontalOverflow(page);
  // A última medição é de antes de esta dívida começar: o número medido não fala dela.
  items = [clause({ attention: 'ok', overdue_periods: 0, overdue_since: null, last_measurement: { period_end: '2020-12-31', value: '2.1', within_limit: true } })];
  const started = { ...PORTFOLIO, facilities: [{ ...PORTFOLIO.facilities[0], starts_on: '2021-02-10' }, ...PORTFOLIO.facilities.slice(1)] };
  await page.route('**/api/finance/portfolio?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...started }) }));
  await page.reload();
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  await expect(section).toContainText('Mede a dívida de todo o grupo. Medido em 31 de dez de 2020, antes de esta dívida começar');
  // Nenhuma cláusula conta esta dívida: a seção sai, porque a do contrato já diz o que há nele.
  items = [];
  await page.reload();
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Conta garantida' })).toBeVisible();
  await expect(section).toHaveCount(0);
});

test('registrar saldo envia data, origem e valor', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  await page.getByRole('dialog', { name: 'Conta garantida' }).getByRole('button', { name: 'Registrar saldo' }).click();
  await page.getByLabel(/Uso do limite/).fill('6500000');
  await page.getByLabel('Origem', { exact: true }).selectOption('statement');
  await page.getByRole('dialog', { name: 'Saldo de Conta garantida' }).getByRole('button', { name: 'Registrar saldo' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'facility-balances')?.body).toMatchObject({ facility_id: FACILITY, used_limit_amount: '6500000', source: 'statement' });
});

test('dado que falta: o link abre o formulário da operação, grava e oferece a volta à Central; recarregar não reabre', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto(`/finance/portfolio.html?acao=registrar-saldo&de=central#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Saldo de Conta garantida' });
  await expect(dialog).toBeVisible();
  // O pedido sai do endereço; a operação em foco continua nele.
  await expect(page).toHaveURL(`/finance/portfolio.html#facility-${FACILITY}`);
  await dialog.getByLabel('Saldo devedor').fill('5000000');
  await dialog.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'facility-balances' && c.method === 'POST').length).toBe(1);
  expect(calls.find((c) => c.path === 'facility-balances' && c.method === 'POST').body).toMatchObject({ facility_id: FACILITY, outstanding_amount: '5000000' });
  await expect(page.getByRole('link', { name: 'Voltar à Central' })).toHaveAttribute('href', '/finance/economic-center.html');
  await page.reload();
  await expect(page.locator(`#facility-${FACILITY}`)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('quem veio de um cenário volta a ele com um toque depois de gravar, e de outra organização o caminho não vale', async ({ page }) => {
  await mockSession(page);
  const back = '/finance/economic-impact.html?entidade=e1&cenario=fx#fatores';
  const seed = (org) => page.evaluate(([href, id]) => sessionStorage.setItem('arandu-volta', JSON.stringify({ at: 'de Cenários', back: 'Voltar ao cenário', entity: 'Empresa A', org: id, href })), [back, org]);
  await page.goto('/finance/portfolio.html');
  await expect(page.locator('#view')).toHaveAttribute('aria-busy', 'false');
  await seed('outra-organizacao');
  await page.reload();
  await expect(page.locator(`#facility-${FACILITY}`)).toBeVisible();
  await expect(page.getByTestId('return-strip')).toHaveCount(0);
  await seed(await page.evaluate(() => window.__aranduCtx.organization.id));
  await page.goto(`/finance/portfolio.html?acao=registrar-saldo#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Saldo de Conta garantida' });
  await dialog.getByLabel('Saldo devedor').fill('5000000');
  await dialog.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect(page.getByRole('status').getByRole('link', { name: 'Voltar ao cenário' })).toHaveAttribute('href', back);
  await expect(page.getByTestId('return-strip')).toContainText('Você saiu de Cenários (Empresa A).');
});

test('dado que falta: quem só lê chega à operação sem formulário; operação fora da leitura não abre nada', async ({ page }) => {
  const calls = await mockSession(page, 'viewer');
  await page.goto(`/finance/portfolio.html?acao=registrar-saldo#facility-${FACILITY}`);
  await expect(page.locator(`#facility-${FACILITY}`)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/finance/portfolio.html?acao=completar-operacao#facility-00000000-0000-4000-8000-0000000000ff');
  await expect(page.locator(`#facility-${FACILITY}`)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('editar garantia mantém contrato, instituição e origem que a pessoa não mudou', async ({ page }) => {
  const contracts = [{ id: CONTRACT, title: 'Cédula de crédito', provider_id: PROVIDER, legal_entity_id: null, status: 'active' }];
  const guarantee = { ...PORTFOLIO.guarantees[0], facility_id: FACILITY, contract_id: CONTRACT, provider_id: PROVIDER, source: 'contract', ends_on: '2027-01-31' };
  const calls = await mockSession(page, 'finance_manager', { contracts, portfolio: { ...PORTFOLIO, guarantees: [guarantee] } });
  await page.goto('/finance/portfolio.html#garantias');
  await page.getByRole('button', { name: 'Editar garantia Cessão de duplicatas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar garantia' });
  await expect(dialog.getByLabel('Contrato', { exact: true })).toHaveValue(CONTRACT);
  await expect(dialog.getByLabel('Instituição')).toHaveValue(PROVIDER);
  await expect(dialog.getByLabel('Origem do dado')).toHaveValue('contract');
  await dialog.getByLabel('Fim').fill('2028-06-30');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  const sent = () => calls.find((call) => call.path === 'guarantees' && call.method === 'POST')?.body;
  await expect.poll(sent).toMatchObject({ guarantee_id: 'g1', facility_id: FACILITY, contract_id: CONTRACT, provider_id: PROVIDER, source: 'contract', ends_on: '2028-06-30' });
});

test('editar garantia: trocar a empresa diz qual dívida deixa de ser coberta, e desfazer a troca traz o vínculo de volta', async ({ page }) => {
  const NORTH = '00000000-0000-4000-8000-0000000000e7';
  const contracts = [{ id: CONTRACT, title: 'Cédula de crédito', provider_id: PROVIDER, legal_entity_id: null, status: 'active' }];
  await mockSession(page, 'finance_manager', { contracts, portfolio: { ...PORTFOLIO, guarantees: [{ ...PORTFOLIO.guarantees[0], facility_id: FACILITY, contract_id: CONTRACT, provider_id: PROVIDER }] } });
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ id: NORTH, legal_name: 'Unidade Norte', status: 'active' }], scope: 'group' }) }));
  await page.goto('/finance/portfolio.html#garantias');
  await page.getByRole('button', { name: 'Editar garantia Cessão de duplicatas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar garantia' }), note = dialog.getByText(/da empresa escolhida: ao salvar, a garantia deixa de cobrir essa dívida\./);
  await dialog.getByLabel('Entidade').selectOption(NORTH);
  await expect(note).toBeVisible();
  await expect(note).toContainText('o contrato “Cédula de crédito” não são da empresa escolhida');
  await expect(dialog.getByLabel('Operação vinculada')).toHaveValue('');
  await dialog.getByLabel('Entidade').selectOption('');
  await expect(note).toBeHidden();
  await expect(dialog.getByLabel('Operação vinculada')).toHaveValue(FACILITY);
  await expect(dialog.getByLabel('Contrato', { exact: true })).toHaveValue(CONTRACT);
});

test('garantia de operação que mudou de empresa: abre na empresa da dívida, diz o que muda e não desliga a cobertura', async ({ page }) => {
  const NORTH = '00000000-0000-4000-8000-0000000000e7';
  const calls = await mockSession(page, 'finance_manager', { contracts: [{ id: CONTRACT, title: 'Cédula de crédito', provider_id: PROVIDER, legal_entity_id: null, status: 'active' }],
    portfolio: { ...PORTFOLIO, facilities: [{ ...PORTFOLIO.facilities[0], legal_entity_id: NORTH }], guarantees: [{ ...PORTFOLIO.guarantees[0], facility_id: FACILITY, contract_id: CONTRACT, provider_id: PROVIDER, owner_entity_id: NORTH }] } });
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ id: NORTH, legal_name: 'Unidade Norte', status: 'active' }], scope: 'group' }) }));
  await page.goto(`/finance/portfolio.html?entidade=${NORTH}#garantias`);
  await expect(page.locator('.guarantee-row')).toContainText('Conta garantida · Unidade Norte · registrada no nível do grupo');
  await page.getByRole('button', { name: 'Editar garantia Cessão de duplicatas' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar garantia' });
  await expect(dialog.getByLabel('Entidade')).toHaveValue(NORTH);
  await expect(dialog.getByLabel('Operação vinculada')).toHaveValue(FACILITY);
  const note = dialog.getByText('Esta garantia está no nível do grupo, e a operação “Conta garantida” é de Unidade Norte. Ao salvar, ela passa para a mesma empresa e continua cobrindo essa dívida.');
  await expect(note).toBeVisible();
  await expect(dialog.getByText('O contrato “Cédula de crédito” não é da empresa escolhida: ao salvar, ele sai do registro, e a cobertura da operação continua.')).toBeVisible();
  await dialog.getByLabel('Entidade').selectOption('');
  await expect(note).toBeHidden();
  await expect(dialog.getByText('A operação “Conta garantida” não é do nível do grupo: ao salvar, a garantia deixa de cobrir essa operação.')).toBeVisible();
  await dialog.getByLabel('Entidade').selectOption(NORTH);
  await dialog.getByLabel('Fim').fill('2028-06-30');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'guarantees').length).toBe(1);
  expect(calls.find((c) => c.path === 'guarantees').body).toMatchObject({ guarantee_id: 'g1', legal_entity_id: NORTH, facility_id: FACILITY, ends_on: '2028-06-30' });
});

test('mudar a empresa de uma operação leva a garantia junto, a menos que a pessoa desmarque', async ({ page }) => {
  const NORTH = '00000000-0000-4000-8000-0000000000e7';
  const guarantees = [{ ...PORTFOLIO.guarantees[0], facility_id: FACILITY, provider_id: PROVIDER, ends_on: '2028-01-31' }, { ...PORTFOLIO.guarantees[0], id: 'g2', description: 'Aval liberado', facility_id: FACILITY, status: 'released' }];
  const calls = await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, guarantees } });
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ id: NORTH, legal_name: 'Unidade Norte', status: 'active' }], scope: 'group' }) }));
  const dialog = page.getByRole('dialog', { name: 'Editar operação' }), carry = dialog.getByLabel('Passar também a garantia “Cessão de duplicatas”.');
  const sent = () => calls.filter((c) => c.method === 'POST' && ['facilities', 'guarantees'].includes(c.path)).map((c) => [c.path, c.body.legal_entity_id]);
  await page.goto(`/finance/portfolio.html?acao=completar-operacao#facility-${FACILITY}`);
  await expect(carry).toBeHidden();
  await dialog.getByLabel('Entidade devedora').selectOption(NORTH);
  await expect(carry).toBeChecked();
  await carry.uncheck();
  await expect(dialog.getByText('Ela continua cobrindo esta operação, mas quem só acessa a empresa escolhida pode não ver.')).toBeVisible();
  await carry.check();
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent()).toEqual([['facilities', NORTH], ['guarantees', NORTH]]);
  expect(calls.find((c) => c.path === 'guarantees').body).toEqual({ organization_id: ORG, guarantee_id: 'g1', kind: 'receivables', description: 'Cessão de duplicatas', currency: 'BRL', committed_amount: 3000000, facility_id: FACILITY,
    provider_id: PROVIDER, ends_on: '2028-01-31', status: 'active', legal_entity_id: NORTH });
});

test('vincular contrato: só os da mesma entidade, os da instituição primeiro, e a edição envia só o que mudou', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager', { contracts: [
    { id: '00000000-0000-4000-8000-00000000c0c3', title: 'Aluguel de máquinas', provider_id: 'outro', legal_entity_id: null, status: 'active' },
    { id: CONTRACT, title: 'Contrato de crédito', provider_id: PROVIDER, legal_entity_id: null, status: 'active' },
    { id: '00000000-0000-4000-8000-00000000c0c4', title: 'Contrato da controlada', provider_id: PROVIDER, legal_entity_id: '00000000-0000-4000-8000-0000000000e9', status: 'active' }] });
  await page.goto(`/finance/portfolio.html?acao=completar-operacao#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Editar operação' });
  const contract = dialog.getByLabel('Contrato', { exact: true });
  await expect(contract.locator('option')).toHaveText(['Sem contrato vinculado', 'Contrato de crédito', 'Aluguel de máquinas']);
  await contract.selectOption({ label: 'Contrato de crédito' });
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'facilities' && c.method === 'POST').length).toBe(1);
  expect(calls.find((c) => c.path === 'facilities' && c.method === 'POST').body).toEqual({ organization_id: ORG, facility_id: FACILITY, contract_id: CONTRACT });
});

test('mudar a empresa de uma operação com contrato: o vínculo não some calado, e o contrato do grupo pode passar junto', async ({ page }) => {
  const NORTH = '00000000-0000-4000-8000-0000000000e1', order = [];
  let refuse = true;
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, facilities: [{ ...PORTFOLIO.facilities[0], legal_entity_id: null, contract_id: CONTRACT }] },
    contracts: [{ id: CONTRACT, title: 'Contrato de crédito', provider_id: PROVIDER, legal_entity_id: null, status: 'active' }] });
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ id: NORTH, legal_name: 'Unidade Norte', status: 'active' }], scope: 'group' }) }));
  await page.route('**/api/finance/contract-entity', (route) => { order.push(['contract-entity', route.request().postDataJSON()]); return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
  await page.route('**/api/finance/facilities', (route) => {
    order.push(['facilities', route.request().postDataJSON()]);
    const failed = refuse; refuse = false;
    return route.fulfill({ status: failed ? 409 : 200, contentType: 'application/json', body: JSON.stringify(failed ? { error: 'Alteração concorrente.' } : { ok: true, id: FACILITY }) });
  });
  await page.goto(`/finance/portfolio.html?acao=completar-operacao#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Editar operação' }), contract = dialog.getByLabel('Contrato', { exact: true });
  await expect(contract).toHaveValue(CONTRACT);
  await expect(dialog.getByText(/não é da empresa escolhida/)).toHaveCount(0);
  await dialog.getByLabel('Entidade devedora').selectOption(NORTH);
  await expect(dialog.getByText('O contrato “Contrato de crédito” não é da empresa escolhida: ao salvar, a operação fica sem contrato, e os covenants e termos dele deixam de se ligar a ela.')).toBeVisible();
  await expect(contract).toHaveValue('');
  // Voltar atrás restaura o vínculo sem deixar escolha escondida.
  await dialog.getByLabel(/Passar o contrato para esta empresa também/).check();
  await expect(contract).toHaveValue(CONTRACT);
  await dialog.getByLabel('Entidade devedora').selectOption('');
  await expect(dialog.getByText(/passam juntos/)).toBeHidden();
  await dialog.getByLabel('Entidade devedora').selectOption(NORTH);
  await expect(dialog.getByLabel(/Passar o contrato para esta empresa também/)).not.toBeChecked();
  await dialog.getByLabel(/Passar o contrato para esta empresa também/).check();
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  // Só a segunda gravação falhou: a mensagem diz o que valeu, e salvar de novo não repete a atribuição do contrato.
  await expect(page.getByText(/O contrato já passou para a empresa, mas a operação não foi gravada/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(order).toEqual([['contract-entity', { contract_id: CONTRACT, legal_entity_id: NORTH }],
    ['facilities', { organization_id: ORG, facility_id: FACILITY, legal_entity_id: NORTH }], ['facilities', { organization_id: ORG, facility_id: FACILITY, legal_entity_id: NORTH }]]);
});

for (const linkFails of [false, true]) {
  test(`contrato a partir da operação: vem preenchido, guarda o calendário e ${linkFails ? 'diz quando só o vínculo falhou' : 'vincula no fim'}`, async ({ page }) => {
    const facility = { ...PORTFOLIO.facilities[0], name: 'Capital de giro', kind: 'term_loan', approved_limit: null, principal_amount: 3000000, spread_pct_year: 2.9, starts_on: '2026-11-01', maturity_on: '2027-01-31', source_reference: 'Contrato DIST-001' };
    const calls = await mockSession(page, 'finance_manager', { linkFails, portfolio: { ...PORTFOLIO, facilities: [facility] } });
    await page.goto(`/finance/portfolio.html?acao=vincular-contrato#facility-${FACILITY}`);
    const edit = page.getByRole('dialog', { name: 'Editar operação' });
    await expect(edit.getByLabel('Contrato', { exact: true })).toBeFocused();
    await edit.getByRole('button', { name: 'Registrar o contrato desta operação' }).click();
    const form = page.locator('#contract-import-form'), value = (name) => form.locator(`[name="${name}"]`);
    await expect(value('provider_id')).toHaveValue(PROVIDER);
    await expect(value('title')).toHaveValue('Capital de giro');
    await expect(value('ends_on')).toHaveValue('2027-01-31');
    await value('renewal_notice_days').fill('30');
    await form.getByRole('button', { name: 'Preencher os termos com estas condições' }).click();
    await expect(value('spread_pct_year')).toHaveValue('2,9');
    await expect(value('contract_number')).toHaveValue('DIST-001');
    // O que a carteira não sabe fica para quem lê o contrato, com opções por extenso e datas como se escreve.
    await expect(value('di_percentage')).toHaveValue('');
    await value('di_percentage').fill('100');
    await value('di_convention').selectOption({ label: 'Dias úteis (base 252), juros compostos' });
    await form.getByRole('button', { name: 'Usar feriados bancários nacionais da vigência' }).click();
    await expect(value('di_calendar')).toHaveValue('02/11/2026, 15/11/2026, 20/11/2026, 25/12/2026, 01/01/2027');
    await page.getByRole('button', { name: 'Revisar registro' }).click();
    expect(calls.filter((c) => c.path === 'contract-import')).toHaveLength(0);
    await page.getByRole('button', { name: 'Confirmar registro' }).click();
    await expect(page.getByText(linkFails ? /O contrato foi registrado, mas não foi vinculado à operação/ : 'Contrato registrado e vinculado à operação.')).toBeVisible();
    expect(calls.find((c) => c.path === 'contract-import').body).toMatchObject({ product: 'credit', provider_id: PROVIDER, legal_entity_id: null, starts_on: '2026-11-01', ends_on: '2027-01-31',
      terms: { contract_number: 'DIST-001', currency: 'BRL', principal_amount: 3000000, indexer: 'cdi', spread_pct_year: 2.9, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: '2026-11-02,2026-11-15,2026-11-20,2026-12-25,2027-01-01' } });
    expect(calls.filter((c) => c.path === 'facilities' && c.method === 'POST').map((c) => c.body)[0]).toEqual({ organization_id: ORG, facility_id: FACILITY, contract_id: CONTRACT.replace(/-0000-4000-/, '-0000-4001-') });
  });
}

test('contrato de operação em IPCA: as condições que o cálculo exige são declaradas na tela, e texto já escrito não é trocado', async ({ page }) => {
  const facility = { ...PORTFOLIO.facilities[0], name: 'Debênture IPCA', kind: 'term_loan', approved_limit: null, principal_amount: 3000000, indexer: 'ipca', spread_pct_year: 6, amortization: 'bullet', starts_on: '2026-11-15', maturity_on: '2028-11-15' };
  const calls = await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, facilities: [facility] } });
  await page.goto(`/finance/portfolio.html?acao=vincular-contrato#facility-${FACILITY}`);
  await page.getByRole('dialog', { name: 'Editar operação' }).getByRole('button', { name: 'Registrar o contrato desta operação' }).click();
  const form = page.locator('#contract-import-form'), value = (name) => form.locator(`[name="${name}"]`);
  await value('renewal_notice_days').fill('30');
  await form.getByRole('button', { name: 'Preencher os termos com estas condições' }).click();
  await expect(value('indexer')).toHaveValue('ipca');
  await expect(value('amortization')).toHaveValue('bullet');
  // Os termos de CDI, vazios, não se aplicam e saem da tela; voltam se o indexador mudar.
  for (const name of ['di_percentage', 'di_convention', 'di_calendar']) await expect(value(name)).toBeHidden();
  await value('indexer').selectOption('cdi');
  await expect(value('di_percentage')).toBeVisible();
  await expect(value('ipca_lag_months')).toBeHidden();
  // Campo com valor nunca some, mesmo com outro índice escolhido.
  await value('di_percentage').fill('100');
  await value('indexer').selectOption('ipca');
  await expect(value('di_percentage')).toBeVisible();
  await expect(value('di_convention')).toBeHidden();
  await value('di_percentage').fill('');
  // Convenção, defasagem, inflação negativa e cronograma são do contrato: nada vem marcado.
  for (const name of ['ipca_convention', 'ipca_lag_months', 'ipca_negative_policy', 'payment_schedule']) await expect(value(name)).toHaveValue('');
  const needs = form.getByRole('group', { name: 'O que falta para os cenários' });
  await expect(needs).toContainText('Falta para a dívida entrar nos cenários de IPCA:');
  await expect(needs.getByRole('button')).toHaveText(['Convenção de atualização pelo IPCA', 'Defasagem do IPCA (meses)', 'Quando a inflação é negativa', 'Cronograma de pagamento (resumo)']);
  await value('ipca_convention').selectOption({ label: 'IPCA mensal, com juro real composto ao ano' });
  await expect(form.getByText('Parcela de julho corrigida pelo IPCA de junho: 1.')).toBeVisible();
  await value('ipca_lag_months').fill('1');
  await value('ipca_negative_policy').selectOption({ label: 'Reduz o saldo' });
  const declare = form.getByRole('button', { name: 'Declarar pagamento mensal, sem carência, no fim do período' });
  await value('payment_schedule').fill('Mensal, conforme cláusula 4');
  await declare.click();
  await expect(form.getByText('O campo já tem outro texto. Apague o texto para usar esta declaração.')).toBeVisible();
  await expect(value('payment_schedule')).toHaveValue('Mensal, conforme cláusula 4');
  await value('payment_schedule').fill('');
  await declare.click();
  await expect(value('payment_schedule')).toHaveValue('Mensal; sem carência; pagamento: fim do período');
  await expect(form.getByText('O campo já tem outro texto.')).toHaveCount(0);
  await expect(needs).toHaveText('Estes termos bastam para os cenários de IPCA.');
  await page.getByRole('button', { name: 'Revisar registro' }).click();
  await page.getByRole('button', { name: 'Confirmar registro' }).click();
  await expect(page.getByText('Contrato registrado e vinculado à operação.')).toBeVisible();
  expect(calls.find((c) => c.path === 'contract-import').body.terms).toMatchObject({ indexer: 'ipca', spread_pct_year: 6, amortization: 'bullet', ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed', payment_schedule: 'Mensal; sem carência; pagamento: fim do período' });
});

test('cronograma: as condições do contrato viram parcelas à vista, conferidas com o saldo, e só o que está na lista é gravado', async ({ page }) => {
  // As parcelas são de 2027: lida depois da primeira, a conferência seria outra.
  await page.clock.setFixedTime(new Date('2026-12-20T15:00:00Z'));
  const calls = await mockSession(page);
  await page.goto(`/finance/portfolio.html?acao=registrar-cronograma#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Cronograma de Conta garantida' });
  const system = dialog.getByLabel('Como o principal é pago');
  // Operação em CDI: a prestação fixa não é oferecida, e a tela diz por quê.
  await expect(system.locator('option')).toHaveText(['Escolha, como está no contrato', 'Principal igual em todas as parcelas (SAC)', 'Tudo em uma parcela, no vencimento']);
  await expect(dialog.getByText(/o principal da prestação fixa \(Price\) muda com o índice/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Preencher parcelas' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Escolha como o principal é pago, como está no contrato.');
  await system.selectOption('sac');
  await dialog.getByLabel('Primeira parcela').fill('2027-01-31');
  await dialog.getByLabel('Primeira parcela').blur();
  await expect(dialog.getByLabel('Número de parcelas')).toHaveValue('6');
  await dialog.getByRole('button', { name: 'Preencher parcelas' }).click();
  await expect(dialog.getByLabel('Vencimento da parcela')).toHaveCount(6);
  await expect(dialog.getByLabel('Vencimento da parcela').nth(1)).toHaveValue('2027-02-28');
  await expect(dialog.getByRole('status')).toContainText(/6 parcelas, R\$\s6\.000\.000,00 de principal\. As parcelas futuras fecham com o saldo/);
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  // Cada parcela continua editável; a diferença para o saldo aparece antes de gravar.
  await dialog.getByLabel('Principal da parcela').first().fill('900000');
  await expect(dialog.getByRole('status')).toContainText(/Faltam R\$\s100\.000,00 para o saldo/);
  await dialog.getByLabel('Principal da parcela').first().fill('1100000');
  await expect(dialog.getByRole('status')).toContainText('somam mais que o saldo registrado');
  await dialog.getByLabel('Principal da parcela').first().fill('1000000');
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'facility-schedule' && c.method === 'POST')?.body).toEqual({ facility_id: FACILITY, expected_version: 0,
    items: ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30'].map((due_on) => ({ due_on, principal_amount: 1000000 })) });
});

test('cronograma: Price registrado em dívida de taxa variável não se monta aqui; a tela diz por quê e leva à planilha, sem sugerir outro sistema', async ({ page }, info) => {
  const calls = await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, facilities: [{ ...PORTFOLIO.facilities[0], amortization: 'price' }] } });
  await page.goto(`/finance/portfolio.html?acao=registrar-cronograma#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Cronograma de Conta garantida' });
  await expect(dialog).toContainText('A operação está registrada com prestação fixa (Price). Com taxa variável, o principal de cada parcela muda com o índice: use a planilha da instituição.');
  await expect(dialog.getByLabel('Como o principal é pago')).toBeHidden();
  await expect(dialog.getByRole('button', { name: /planilha/i })).toHaveCount(1);
  if (process.env.SHOTS) await dialog.screenshot({ path: `${process.env.SHOTS}/cronograma-price-${info.project.name}.png` });
  await dialog.getByRole('button', { name: 'Importar da planilha' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('dialog')).toContainText(/planilha|CSV/i);
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('cronograma prefixado: a prestação fixa pede a taxa mensal, que não é gravada; trocar para parcela única usa o vencimento', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, facilities: [{ ...PORTFOLIO.facilities[0], indexer: 'pre', amortization: 'price' }] },
    schedule: { version: 0, items: [], balance: { as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '1000.00' } } });
  await page.goto(`/finance/portfolio.html?acao=registrar-cronograma#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Cronograma de Conta garantida' });
  const system = dialog.getByLabel('Como o principal é pago'), rate = dialog.getByLabel('Taxa mensal (%)');
  await expect(system).toHaveValue('price');
  await expect(dialog.getByLabel('Periodicidade')).toBeHidden();
  await dialog.getByLabel('Primeira parcela').fill('2027-01-15');
  await dialog.getByLabel('Número de parcelas').fill('2');
  // Condições informadas e parcelas ainda não montadas: o passo que falta é dito, com o foco no botão.
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Use "Preencher parcelas" e confira antes de registrar.');
  await expect(dialog.getByRole('button', { name: 'Preencher parcelas' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Preencher parcelas' }).click();
  await expect(dialog.getByText('informe a taxa mensal do contrato')).toBeVisible();
  await rate.fill('1');
  await dialog.getByRole('button', { name: 'Preencher parcelas' }).click();
  await expect(dialog.getByLabel('Principal da parcela').first()).toHaveValue('497,51');
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'facility-schedule' && c.method === 'POST')?.body).toEqual({ facility_id: FACILITY, expected_version: 0,
    items: [{ due_on: '2027-01-15', principal_amount: 497.51 }, { due_on: '2027-02-15', principal_amount: 502.49 }] });
  await openAgain(page);
  await system.selectOption('bullet');
  await expect(rate).toBeHidden();
  await expect(dialog.getByLabel('Vencimento', { exact: true })).toHaveValue('2027-06-30');
});

test('cronograma já registrado: abre com as parcelas gravadas e corrige uma sem redigitar o resto; leitura que falha não abre lista vazia', async ({ page }) => {
  const items = [{ due_on: '2026-08-31', principal_amount: '500000.00' }, { due_on: '2027-01-31', principal_amount: '3000000.00' }, { due_on: '2027-06-30', principal_amount: '3000000.00' }];
  const calls = await mockSession(page, 'finance_manager', { schedule: { version: 2, items, balance: null } });
  await page.goto(`/finance/portfolio.html?acao=registrar-cronograma#facility-${FACILITY}`);
  const dialog = page.getByRole('dialog', { name: 'Cronograma de Conta garantida' });
  await expect(dialog.getByText('Versão 2, com 3 parcelas.')).toBeVisible();
  await expect(dialog.getByLabel('Como o principal é pago')).toBeHidden();
  await dialog.getByLabel('Vencimento da parcela').nth(1).fill('2027-02-28');
  await dialog.getByRole('button', { name: 'Adicionar parcela' }).click();
  await dialog.getByLabel('Principal da parcela').nth(3).fill('10');
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  // O que falta é dito junto da lista, com o foco na parcela a completar, e some quando a pessoa corrige.
  await expect(dialog.getByRole('alert')).toHaveText('Há parcela sem data ou sem valor. Complete ou remova.');
  await expect(dialog.getByLabel('Vencimento da parcela').nth(3)).toBeFocused();
  await dialog.getByLabel('Vencimento da parcela').nth(3).fill('2027-06-30');
  await expect(dialog.getByRole('alert')).toBeHidden();
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Há duas parcelas na mesma data. Some as do mesmo dia.');
  await expect(dialog.getByLabel('Vencimento da parcela').nth(3)).toHaveAttribute('aria-invalid', 'true');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Remover' }).nth(3).click();
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'facility-schedule' && c.method === 'POST')?.body).toEqual({ facility_id: FACILITY, expected_version: 2,
    items: [{ due_on: '2026-08-31', principal_amount: 500000 }, { due_on: '2027-02-28', principal_amount: 3000000 }, { due_on: '2027-06-30', principal_amount: 3000000 }] });
  await page.unrouteAll();
  const again = await mockSession(page, 'finance_manager', { schedule: 'falha' });
  await openAgain(page);
  await expect(dialog.getByText('Não foi possível carregar')).toBeVisible();
  await dialog.getByRole('button', { name: 'Registrar cronograma' }).click();
  expect(again.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('registrar operação exige instituição e envia allowlist', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Registrar operação' }).click();
  await page.locator('#facility-form input[name="name"]').fill('CCB capital de giro');
  await page.locator('#facility-form input[name="principal_amount"]').fill('5000000');
  await page.locator('#facility-form select[name="indexer"]').selectOption('pre');
  await page.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect.poll(() => calls.find((call) => call.path === 'facilities')?.body).toMatchObject({ organization_id: ORG, name: 'CCB capital de giro', provider_id: PROVIDER, principal_amount: '5000000', indexer: 'pre', currency: 'BRL' });
});

test('valor digitado como se escreve: "1.500.000,00" chega como um milhão e meio; o que não dá para ler não é enviado', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Registrar operação' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name=name]').fill('Capital de giro 2026');
  await dialog.locator('[name=kind]').selectOption({ index: 1 });
  await dialog.locator('[name=provider_id]').selectOption(PROVIDER);
  // Tecla por tecla: no campo numérico do navegador isto virava 1,5 e 400, sem aviso.
  const principal = dialog.locator('[name=principal_amount]'), limit = dialog.locator('[name=approved_limit]');
  await principal.pressSequentially('1.500.000,00');
  await limit.pressSequentially('400.000');
  // No navegador em inglês dos testes, o campo numérico transformava esta taxa em 145.
  await dialog.locator('[name=rate_pct_year]').pressSequentially('1,45');
  await expect(dialog.getByText('= 1.500.000,00')).toBeVisible();
  await expect(dialog.getByText('= 400.000,00')).toBeVisible();
  let sent = 0;
  page.on('request', (r) => { if (r.url().includes('/facilities') && r.method() === 'POST') sent += 1; });
  await principal.fill('1.50.000');
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByText('Escreva o valor em números, como 1.500.000,00.')).toBeVisible();
  await expect(principal).toBeFocused();
  expect(sent).toBe(0);
  await principal.fill('1.500.000,00');
  await expect(dialog.getByText('Escreva o valor em números, como 1.500.000,00.')).toBeHidden();
  const request = page.waitForRequest((r) => r.url().includes('/facilities') && r.method() === 'POST');
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({ principal_amount: '1500000', approved_limit: '400000', rate_pct_year: '1.45' });
});

test('relacionamento com provedor: fatos, neutralidade e avaliação do cliente', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto('/finance/providers.html');
  await page.getByRole('button', { name: 'Relacionamento com Banco Um' }).click();
  const panel = page.getByRole('dialog');
  // Indicadores e avaliações são consulta: ficam a um clique, abaixo do trabalho.
  await expect(panel.getByText('2 de 3 respondidos')).toBeHidden();
  await panel.getByText('Indicadores, mapa e avaliações').click();
  await expect(panel.getByText(/não classifica nem recomenda/)).toBeVisible();
  await expect(panel.getByText('2 de 3 respondidos')).toBeVisible();
  await expect(panel.getByText('Tarifa em duplicidade').first()).toBeVisible();
  await expect(panel.getByText(/80 de 100/)).toBeVisible();
  await expect(panel.getByText(/definidos pela sua empresa/).first()).toBeVisible();
  await panel.getByRole('button', { name: 'Registrar avaliação' }).click();
  await panel.getByLabel(/Atendimento \(peso 60/).fill('4');
  await panel.getByLabel(/Início do período/).fill('2026-07-01');
  await panel.getByLabel(/Fim do período/).fill('2026-12-31');
  await panel.getByRole('button', { name: 'Registrar avaliação' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'provider-reviews')?.body).toMatchObject({ provider_id: PROVIDER, template_id: 't1', scores: { atendimento: 4 }, period_start: '2026-07-01' });
  await noHorizontalOverflow(page);
});


test('instituição: deep link reúne contratos, limites, processos e pendências sem zeros inventados', async ({ page }, testInfo) => {
  await mockSession(page, 'viewer');
  await page.goto(`/finance/providers.html?provider_id=${PROVIDER}`);
  const dialog = page.getByRole('dialog', { name: 'Banco Um' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('não o histórico completo');
  await expect(dialog).toContainText('Saldo e utilização não registrados');
  await expect(dialog.getByRole('link', { name: 'Contrato de crédito' })).toHaveAttribute('href', `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  // Contrato sem título é nomeado pela categoria e vencimento, não por um rótulo genérico igual para todos.
  await expect(dialog.getByRole('link', { name: /^Crédito.* · até 09 de jan de 2027$/ })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Contrato registrado' })).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: 'Limite sem saldo' })).toHaveAttribute('href', `/finance/portfolio.html#facility-${FACILITY}`);
  await expect(dialog.getByRole('link', { name: 'Renegociação de crédito' })).toHaveAttribute('href', /finance\/rfq.html\?id=/);
  await expect(dialog.getByRole('link', { name: 'Obrigações e covenants' })).toHaveAttribute('href', `/finance/covenants.html?provider_id=${PROVIDER}`);
  await expect(dialog.getByRole('button', { name: 'Adicionar contato' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Registrar avaliação' })).toHaveCount(0);
  await noHorizontalOverflow(page);
  await testInfo.attach('instituicao-contextual-sintetica', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/provider_id=/);
});

test('instituição como workspace: resumo, pendências classificadas e ação conforme o papel', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-20T12:00:00Z'));
  await mockSession(page);
  await page.goto(`/finance/providers.html?provider_id=${PROVIDER}`);
  const dialog = page.getByRole('dialog', { name: 'Banco Um' });
  const head = dialog.getByRole('region', { name: 'Resumo do relacionamento' });
  await expect(head).toContainText('Ana Gerente · Corporate');
  await expect(head).toContainText('Vence em 81 dias');
  const attention = dialog.locator('.rel-attention');
  const rows = attention.locator('.milestone-row');
  // Próximo do vencimento, depois questão e negociação; término ausente é "Não informado", não "em dia".
  await expect(rows.nth(0)).toContainText('Próximo');
  await expect(rows.nth(0)).toContainText('Vence em 81 dias');
  await expect(attention).toContainText('Questão aberta: Tarifa em duplicidade');
  await expect(attention).toContainText('Negociação em andamento: Renegociação de crédito');
  await expect(attention.locator('.milestone-row', { hasText: 'Término não informado: Contrato de crédito' })).toContainText('Não informado');
  await expect(attention.getByRole('link', { name: 'Abrir negociação' })).toHaveAttribute('href', /finance\/rfq.html\?id=/);
  await expect(attention.getByRole('button', { name: 'Resolver' })).toBeVisible();
  // Nada de nota ou ranking no topo.
  await expect(head).not.toContainText(/nota|score|melhor/i);
  await noHorizontalOverflow(page);
});

test('instituição sem contatos nem registros: lacunas explícitas; leitor não recebe ação de escrita', async ({ page }) => {
  await mockSession(page, 'viewer');
  await page.route('**/api/finance/provider-relationship**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...RELATIONSHIP, contacts: [], issues: [], contracts: [], facilities: [], rfqs: [], timeline: [] }) }));
  await page.goto(`/finance/providers.html?provider_id=${PROVIDER}`);
  const dialog = page.getByRole('dialog', { name: 'Banco Um' });
  const head = dialog.getByRole('region', { name: 'Resumo do relacionamento' });
  await expect(head).toContainText('Contato principal');
  await expect(head).toContainText('Não registrado');
  await expect(head).toContainText('Nenhum prazo futuro registrado');
  await expect(dialog.locator('.rel-attention')).toContainText('Nenhum contato registrado');
  await expect(dialog.getByRole('button', { name: 'Adicionar contato' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Resolver' })).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test('primeiro valor sem banco: começar sugere registrar o que existe; instituição cadastrada abre o relacionamento', async ({ page }) => {
  const providers = [];
  const calls = await mockSession(page, 'finance_manager', { providers });
  await page.route('**/api/finance/providers', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    providers.push({ id: PROVIDER, name: 'Banco Um', kind: 'bank', status: 'active' });
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, row: { id: PROVIDER } }) });
  });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  const panel = page.getByRole('dialog', { name: 'O que você precisa fazer?' });
  await expect(panel).toContainText('Nenhuma instituição precisa ter conta no Arandu');
  await expect(panel.locator('.intent-group-title').first()).toHaveText('Registrar o que já existe');
  // Atalhos que levariam a listas vazias não aparecem.
  await expect(panel.getByRole('link', { name: /Comparar propostas recebidas/ })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: /Renovar ou renegociar/ })).toHaveCount(0);
  await panel.getByRole('link', { name: /Cadastrar uma instituição/ }).click();
  const form = page.getByRole('dialog', { name: 'Cadastrar instituição' });
  await form.getByLabel(/^Nome/).fill('Banco Um');
  await form.getByRole('button', { name: 'Cadastrar instituição' }).click();
  await expect(page.getByText(/não precisa ter conta no Arandu/)).toBeVisible();
  const workspace = page.getByRole('dialog', { name: 'Banco Um' });
  await expect(workspace.getByRole('region', { name: 'Resumo do relacionamento' })).toBeVisible();
  await expect(page).toHaveURL(/provider_id=/);
  expect(calls.some((call) => call.method === 'POST' && call.path === 'contract-import')).toBe(false);
});

test('instituição de outro escopo em deep link não abre relacionamento', async ({ page }) => {
  const calls = await mockSession(page);
  await page.route('**/api/finance/provider-relationship**',route=>route.fulfill({status:404,json:{ok:false,error:'Instituição indisponível.'}}));
  await page.goto('/finance/providers.html?provider_id=00000000-0000-4000-8000-000000000099');
  await expect(page.getByText('Instituição indisponível no seu escopo autorizado. Tente novamente pela lista.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // A ausência no índice não é autorização: a consulta canônica recusou o objeto.
  expect(calls.some(call => call.method === 'POST')).toBe(false);
});

test('facility de origem contextual recebe foco no destino autorizado', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/portfolio.html#facility-${FACILITY}`);
  await expect(page.locator(`[id="facility-${FACILITY}"]`)).toBeFocused();
  await noHorizontalOverflow(page);
});


test('primeiro registro sem instituição: quem só registra a carteira lê quem cadastra', async ({ page }) => {
  const calls = await mockSession(page, 'analyst', { providers: [] });
  await page.goto('/finance/portfolio.html?acao=registrar-facility');
  const dialog = page.getByRole('dialog', { name: 'Instituição necessária' });
  await expect(dialog).toContainText('pessoa administradora ou gestora financeira');
  await expect(page.locator('#facility-form')).toHaveCount(0);
  expect(calls.some((call) => call.method === 'POST')).toBe(false);
});

test('primeiro registro sem instituição: ela é cadastrada junto, e tentar de novo não a duplica', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager', { providers: [] });
  let refused = true;
  await page.route('**/api/finance/providers', (route) => { calls.push({ method: 'POST', path: 'providers', body: route.request().postDataJSON() }); return route.fulfill({ status: 201, json: { ok: true, id: PROVIDER, row: { id: PROVIDER } } }); });
  await page.route('**/api/finance/facilities', (route) => { if (!refused) return route.fallback(); refused = false; return route.fulfill({ status: 503, json: { ok: false, error: 'Não foi possível gravar agora.' } }); });
  await page.goto('/finance/portfolio.html?acao=registrar-facility');
  const dialog = page.getByRole('dialog', { name: 'Registrar operação', exact: true });
  // Tudo o que falta é dito de uma vez, cada um no seu campo, com o foco no primeiro.
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByText('Informe o nome da operação.')).toBeVisible();
  await expect(dialog.getByText('Informe o nome da nova instituição.')).toBeVisible();
  await expect(dialog.locator('[name=name]')).toBeFocused();
  await dialog.locator('[name=name]').fill('Capital de giro CDI');
  await expect(dialog.getByText('Informe o nome da operação.')).toBeHidden();
  await dialog.locator('[name=principal_amount]').fill('3.000.000,00');
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog.getByText('Informe o nome da nova instituição.')).toBeVisible();
  await expect(dialog.getByLabel(/^Nome da instituição/)).toBeFocused();
  expect(calls.some((call) => call.method === 'POST')).toBe(false);
  await dialog.getByLabel(/^Nome da instituição/).fill('Banco Horizonte');
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(page.getByText('Não foi possível gravar agora.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const made = calls.filter((call) => call.path === 'providers' && call.method === 'POST');
  expect(made).toHaveLength(1);
  expect(made[0].body).toMatchObject({ name: 'Banco Horizonte', kind: 'bank' });
  expect(calls.find((call) => call.path === 'facilities' && call.method === 'POST').body.provider_id).toBe(PROVIDER);
});

test('dívida nova entra na única empresa do grupo; sem nenhuma, a empresa é cadastrada antes', async ({ page }) => {
  const company = { id: ENTITY_SOLE, kind: 'legal_entity', legal_name: 'Serra Azul Alimentos Ltda.', status: 'active' };
  const calls = await mockSession(page, 'admin');
  let rows = [];
  await page.route('**/api/finance/entities**', (route) => {
    if (route.request().method() === 'POST') { calls.push({ method: 'POST', path: 'entities', body: route.request().postDataJSON() }); rows = [company]; return route.fulfill({ status: 201, json: { ok: true, id: ENTITY_SOLE } }); }
    return route.fulfill({ json: { ok: true, rows, scope: 'group', can_admin: true, base_currency: 'BRL' } });
  });
  const first = page.getByRole('dialog', { name: 'Cadastre a empresa que tem a dívida' }), form = page.getByRole('dialog', { name: 'Registrar operação', exact: true });
  await page.goto('/finance/portfolio.html?acao=registrar-facility');
  // Quem tem dívida só no nível do grupo segue sem cadastrar nada.
  await first.getByRole('button', { name: 'Seguir sem empresa' }).click();
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Entidade devedora')).toHaveCount(0);
  await page.goto('/finance/portfolio.html?acao=registrar-facility');
  await first.getByRole('button', { name: 'Cadastrar empresa' }).click();
  await expect(form.getByLabel('Entidade devedora')).toHaveValue(ENTITY_SOLE);
  expect(calls.filter((call) => call.path === 'entities' && call.method === 'POST')).toHaveLength(1);
  // Já com a empresa, e sem nenhuma em foco: planilha, operação, contrato e garantia abrem nela, não no nível do grupo.
  await page.goto('/finance/portfolio.html?acao=registrar-facility');
  await expect(form.getByLabel('Entidade devedora')).toHaveValue(ENTITY_SOLE);
  await page.goto('/finance/contracts.html?acao=registrar-contrato');
  await expect(page.locator('#contract-import-form').getByLabel('Entidade', { exact: true })).toHaveValue(ENTITY_SOLE);
});

test('edição reutiliza instituição da própria facility fora do índice carregado', async ({ page }) => {
  await mockSession(page, 'analyst', { providers: [] });
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  await page.getByRole('dialog', { name: 'Conta garantida' }).getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Editar operação' }).getByLabel('Instituição')).toHaveValue(PROVIDER);
});

test('retorno ao relacionamento recupera instituição autorizada fora do índice carregado',async({page})=>{
 await mockSession(page);
 const target='00000000-0000-4000-8000-000000000099';
 let reads=0;
 await page.route('**/api/finance/provider-relationship**',route=>{reads++;return route.fulfill({json:{...RELATIONSHIP,provider:{id:target,name:'Instituição fora do índice'}}});});
 await page.goto(`/finance/providers.html?provider_id=${target}`);
 await expect(page.getByRole('dialog',{name:'Instituição fora do índice'})).toBeVisible();
 expect(reads).toBe(1);
});

test('janela de refinanciamento abre solicitação pré-preenchida pela facility, sem vazar provedor atual', async ({ page }) => {
  const calls = await mockSession(page);
  await page.route('**/api/finance/rfq-editor**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, draft: null }) }));
  await page.goto('/finance/portfolio.html#vencimentos');
  const prepare = page.locator('[data-intent="preparar-refinanciamento"]');
  await expect(prepare).toHaveText('Preparar refinanciamento');
  await prepare.click();
  await expect(page).toHaveURL(/new-rfq\.html\?refinance=/);
  await expect(page.locator(`[data-refinance-facility="${FACILITY}"]`)).toContainText('Conta garantida');
  await expect(page.locator('input[name="title"]')).toHaveValue('Refinanciamento — crédito rotativo');
  const description = await page.locator('textarea[name="description"]').inputValue();
  expect(description).toContain('30/06/2027');
  expect(description).not.toContain('Banco Um');
  expect(description).not.toContain('Conta garantida');
  expect(calls.some((call) => call.path === 'portfolio')).toBe(true);
  await noHorizontalOverflow(page);
});

test('operação que já tem solicitação: vencimentos e painel dizem em que pé está e levam a ela, sem oferecer outra', async ({ page }) => {
  const RFQ = '00000000-0000-4000-8000-000000000071', request = (status) => [{ facility_id: FACILITY, state: 'request', request: { id: RFQ, title: 'Renovação da conta', status } }];
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, replacements: request('collecting') } });
  await page.goto('/finance/portfolio.html#vencimentos');
  const row = page.locator('.refinancing-row').filter({ hasText: 'Conta garantida' });
  await expect(row).toContainText('Solicitação em coleta de propostas');
  await expect(row.getByRole('link', { name: 'Ver solicitação de Conta garantida' })).toHaveAttribute('href', `/finance/rfq.html?id=${RFQ}`);
  await expect(row.locator('[data-intent="preparar-refinanciamento"]')).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel).toContainText('A solicitação "Renovação da conta", criada a partir do contrato, está em coleta de propostas.');
  await expect(panel.getByRole('link', { name: 'Ver solicitação' })).toHaveAttribute('href', `/finance/rfq.html?id=${RFQ}`);
  await expect(panel.getByRole('link', { name: 'Preparar refinanciamento' })).toHaveCount(0);
});

test('solicitação já contratada permite preparar outra; leitura que falha é dita e não esconde a ação', async ({ page }) => {
  const RFQ = '00000000-0000-4000-8000-000000000071', portfolio = { ...PORTFOLIO, replacements: [{ facility_id: FACILITY, state: 'request', request: { id: RFQ, title: 'Renovação da conta', status: 'contracted' } }] };
  await mockSession(page, 'finance_manager', { portfolio });
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel).toContainText('já foi contratada.');
  await expect(panel.getByRole('link', { name: 'Ver solicitação' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Preparar refinanciamento' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, replacements: [{ facility_id: FACILITY, state: 'unread', request: null }] } });
  await page.goto('/finance/portfolio.html?r=2#vencimentos');
  const row = page.locator('.refinancing-row').filter({ hasText: 'Conta garantida' });
  await expect(row).toContainText('Não foi possível ler se já há solicitação');
  await expect(row.locator('[data-intent="preparar-refinanciamento"]')).toBeVisible();
});

test('empresa em foco: o saldo só diz que inclui vencidas ou substituídas quando elas são desta empresa', async ({ page }) => {
  const NORTH = '00000000-0000-4000-8000-0000000000e7', OTHER = '00000000-0000-4000-8000-0000000000f2';
  const old = (facility_id, operation) => ({ facility_id, operation, legal_entity_id: null, contract_id: null, currency: 'BRL', reason: 'matured', since: '2026-09-15', matured: true, maturity_on: '2026-09-15', shared: false, successor: null, request: null, outstanding: '100.00', balance_as_of: '2026-09-01', balance_state: 'known' });
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, focus: NORTH,
    facilities: [{ ...PORTFOLIO.facilities[0], legal_entity_id: NORTH }, { ...PORTFOLIO.facilities[0], id: OTHER, name: 'Dívida do grupo', legal_entity_id: null }], leftovers: [old(OTHER, 'Dívida do grupo')] } });
  await page.route('**/api/finance/entities?**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [{ id: NORTH, legal_name: 'Unidade Norte', status: 'active' }], scope: 'group' }) }));
  await page.goto(`/finance/portfolio.html?entidade=${NORTH}`);
  await expect(page.getByTestId('position-BRL')).toContainText('Saldo devedor');
  await expect(page.getByTestId('position-leftovers')).toHaveCount(0);
  await page.goto('/finance/portfolio.html');
  await expect(page.getByTestId('position-leftovers')).toHaveText('Inclui 1 operação vencida ou já substituída');
});

// ARA-51: a operação antiga seguia na soma depois de trocada, e só quem abrisse o painel certo saberia encerrá-la.
test('operação já substituída: a lista e o painel pedem a confirmação, e a quitação abre com a data em que a nova começou', async ({ page }) => {
  const NEXT = '00000000-0000-4000-8000-0000000000f2';
  const portfolio = { ...PORTFOLIO, facilities: [...PORTFOLIO.facilities, { ...PORTFOLIO.facilities[0], id: NEXT, name: 'Empréstimo novo', kind: 'term_loan', starts_on: '2026-10-15', maturity_on: '2028-10-15' }],
    leftovers: [{ facility_id: FACILITY, operation: 'Conta garantida', legal_entity_id: null, contract_id: CONTRACT, currency: 'BRL', reason: 'replaced', since: '2026-10-15', matured: false, maturity_on: '2027-06-30', shared: false,
      successor: { facility_id: NEXT, operation: 'Empréstimo novo', starts_on: '2026-10-15' }, request: { id: '00000000-0000-4000-8000-000000000071', title: 'Troca da conta' }, outstanding: '6000000.00', balance_as_of: '2026-09-30', balance_state: 'known' }] };
  const calls = await mockSession(page, 'finance_manager', { portfolio });
  await page.clock.setFixedTime(new Date('2026-10-20T15:00:00Z'));
  await page.goto('/finance/portfolio.html');
  await page.getByTestId('position-leftovers').click();
  await expect(page.locator('.facility-table tbody tr')).toHaveCount(1);
  await expect(page.locator(`#facility-${FACILITY}`)).toContainText('Substituída e ainda ativa');
  await noHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel.getByTestId('operation-leftover')).toContainText(/Empréstimo novo começou em 15\/10\/2026 no lugar dela, e esta operação continua ativa, com R\$\s6\.000\.000,00 de saldo em 30\/09\/2026\./);
  await expect(panel.getByRole('button', { name: 'Encerrar operação' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Registrar quitação' }).click();
  const form = page.getByRole('dialog', { name: 'Encerrar Conta garantida' });
  await expect(form.locator('[name="settled_on"]')).toHaveValue('2026-10-15');
  await expect(form).toContainText('Sugerida pela data em que a substituta começou. Confira no comprovante.');
  await form.locator('[name="source_reference"]').fill('Termo de quitação sintético');
  await form.getByRole('button', { name: 'Encerrar operação' }).click();
  await expect.poll(() => calls.filter((call) => call.method === 'POST').map((call) => [call.path, call.body.as_of ?? call.body.status])).toEqual([['facility-balances', '2026-10-15'], ['facilities', 'matured']]);
});

test('link da Central abre a comparação da operação repetida; retirar volta à Central e a linha diz o que há', async ({ page }) => {
  const TWIN = '00000000-0000-4000-8000-0000000000d9', [first] = PORTFOLIO.facilities;
  const portfolio = { ...PORTFOLIO, facilities: [{ ...first, created_at: '2026-10-01T10:00:00Z' }, { ...first, id: TWIN, created_at: '2026-10-02T10:00:00Z' }], repeated: [{ facility_id: TWIN, first_id: FACILITY }] };
  const calls = await mockSession(page, 'finance_manager', { portfolio });
  await page.goto(`/finance/portfolio.html?acao=comparar-operacao&de=central#facility-${TWIN}`);
  const panel = page.getByRole('dialog', { name: 'São a mesma dívida?' });
  await expect(panel).toContainText('Conta garantida, a mais antiga');
  await noHorizontalOverflow(page);
  await page.keyboard.press('Escape');
  // O mesmo caminho está na posição e na linha da operação mais recente.
  await expect(page.locator(`#facility-${FACILITY}`)).not.toContainText('Parece repetida');
  await page.getByTestId('position-repeated').click();
  await expect(panel).toBeVisible(); await page.keyboard.press('Escape');
  await page.locator(`#facility-${TWIN}`).getByRole('button', { name: 'Parece repetida: comparar registros de Conta garantida' }).click();
  await panel.getByRole('button', { name: 'Retirar este registro: Conta garantida, a mais recente' }).click();
  await page.getByRole('dialog', { name: 'Retirar este registro?' }).getByRole('button', { name: 'Retirar registro' }).click();
  await expect.poll(() => calls.filter((call) => call.method === 'POST').map((call) => call.body)).toEqual([{ organization_id: ORG, facility_id: TWIN, status: 'cancelled' }]);
  await expect(page.locator('.toast').getByRole('link', { name: 'Voltar à Central' })).toHaveAttribute('href', /economic-center/);
  // Quem só consulta vê o aviso, sem a ação.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSession(page, 'viewer', { portfolio });
  await page.goto(`/finance/portfolio.html?r=2&acao=comparar-operacao#facility-${TWIN}`);
  await expect(page.locator(`#facility-${TWIN}`)).toContainText('Parece repetida');
  await expect(page.getByRole('button', { name: /comparar registros/ })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('saldo com data futura: o erro é dito no campo e nada é enviado', async ({ page }) => {
  const calls = await mockSession(page);
  await page.clock.setFixedTime(new Date('2026-10-20T15:00:00Z'));
  await page.goto(`/finance/portfolio.html?acao=registrar-saldo#facility-${FACILITY}`);
  const form = page.getByRole('dialog', { name: 'Saldo de Conta garantida' });
  await form.getByLabel(/^Data de referência/).fill('2027-10-20');
  await form.getByLabel(/^Saldo devedor/).fill('100');
  await form.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect(form.getByText('Informe a data do saldo, até hoje.')).toBeVisible();
  await expect(form.getByLabel(/^Data de referência/)).toBeFocused();
  expect(calls.some((call) => call.method === 'POST')).toBe(false);
});

test('link da Central abre a quitação da operação vencida; sem poder editar, só mostra a linha; verificação que falha é dita', async ({ page }) => {
  const leftovers = [{ facility_id: FACILITY, operation: 'Conta garantida', legal_entity_id: null, contract_id: null, currency: 'BRL', reason: 'matured', since: '2026-09-15', matured: true, maturity_on: '2026-09-15', shared: false, successor: null, request: null, outstanding: '6000000.00', balance_as_of: '2026-09-30', balance_state: 'known' }];
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, leftovers } });
  await page.clock.setFixedTime(new Date('2026-10-20T15:00:00Z'));
  await page.goto(`/finance/portfolio.html?acao=encerrar-operacao&de=central#facility-${FACILITY}`);
  const form = page.getByRole('dialog', { name: 'Encerrar Conta garantida' });
  // O último saldo é posterior ao vencimento: a data dele não serve de sugestão.
  await expect(form.locator('[name="settled_on"]')).toHaveValue('2026-10-20');
  await expect(form).not.toContainText('Sugerida pela data');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSession(page, 'viewer', { portfolio: { ...PORTFOLIO, leftovers } });
  await page.goto(`/finance/portfolio.html?r=2&acao=encerrar-operacao&de=central#facility-${FACILITY}`);
  await expect(page.locator(`#facility-${FACILITY}`)).toContainText('Vencida e ainda ativa');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSession(page, 'finance_manager', { portfolio: { ...PORTFOLIO, leftovers: null } });
  await page.goto('/finance/portfolio.html?r=3');
  await expect(page.getByTestId('leftovers-unread')).toHaveText('Não foi possível verificar se há dívida vencida ou já substituída que continua ativa.');
});

test('refinanciamento com facility fora do escopo avisa e não pré-preenche', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/rfq-editor**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, draft: null }) }));
  await page.goto('/finance/new-rfq.html?refinance=00000000-0000-4000-8000-000000000099');
  await expect(page.getByText(/não foi encontrada no portfólio/)).toBeVisible();
  await expect(page.locator('input[name="title"]')).toHaveValue('');
});


test('calendário usa pagamentos declarados e sinaliza operações sem cobertura', async ({ page }) => {
  const missing = { ...PORTFOLIO.facilities[0], id: 'facility-missing', name: 'Operação sem cronograma' };
  const zero = { ...missing, id: 'facility-zero', name: 'Operação quitada' };
  await mockSession(page, 'viewer', { portfolio: {
    ...PORTFOLIO,
    facilities: [...PORTFOLIO.facilities, missing, zero],
    debt_schedule: { items: [
      { facility_id: FACILITY, currency: 'BRL', status: 'available', as_of: '2026-09-30',
        cashflows: [{ due_on: '2027-06-30', principal: 10000.25 }] },
      { facility_id: missing.id, status: 'unavailable', reasons: ['payment_on_balance_date_unknown'], cashflows: [] },
      { facility_id: zero.id, currency: 'BRL', status: 'unavailable', outstanding: 0, reasons: ['payment_on_balance_date_unknown'], cashflows: [] }
    ] }
  } });
  await page.goto('/finance/portfolio.html#vencimentos');
  await expect(page.getByRole('heading', { name: 'Principal declarado por mês' })).toBeVisible();
  const month = page.locator('.month-row');
  await expect(month).toHaveCount(1);
  await expect(month.locator('summary')).toContainText('jun de 2027');
  await expect(month.locator('summary')).toContainText('R$ 10.000,25');
  await month.locator('summary').click();
  await expect(month.getByRole('listitem')).toContainText('30 de jun de 2027');
  await expect(page.getByText(/Operação sem cronograma: projeção indisponível\. Há parcela na mesma data do saldo/)).toBeVisible();
  await expect(page.getByText(/Operação quitada: projeção indisponível/)).toBeVisible();
  await expect(page.getByText('Operação quitada: saldo registrado de R$ 0,00.', { exact: true })).toBeVisible();
});

// Carteira com três operações: uma com saldo e contrato, uma sem saldo e uma com dado a confirmar.
const THREE = (() => {
  const [first] = PORTFOLIO.facilities;
  const id = (n) => `00000000-0000-4000-8000-0000000000f${n}`;
  return { ...PORTFOLIO,
    facilities: [{ ...first, contract_id: CONTRACT }, { ...first, id: id(2), name: 'Frota nova', provider_name: 'Banco Ágil', indexer: 'pre', spread_pct_year: null, rate_pct_year: 12.5, maturity_on: '2029-01-10' }, { ...first, id: id(3), name: 'Antecipação', maturity_on: null }],
    balances: [...PORTFOLIO.balances, { facility_id: FACILITY, as_of: '2026-08-31', outstanding_amount: 6500000, source: 'statement' }, { facility_id: id(3), as_of: '2026-09-30', outstanding_amount: 250000.5, source: 'declared' }],
    views: { ...PORTFOLIO.views, review_due: [{ id: id(3), name: 'Antecipação', verified_at: '2026-01-01', review_after_days: 90 }] },
    debt_schedule: { items: [{ facility_id: FACILITY, currency: 'BRL', status: 'available', as_of: '2026-09-30', cashflows: [1, 2, 3, 4].map((n) => ({ due_on: `2027-0${n}-10`, principal: 1000 * n, principal_cents: 100000 * n })) }] } };
})();

test('operações: filtro, busca e grupo ficam no endereço e sobrevivem a uma gravação', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager', { portfolio: THREE });
  await page.goto('/finance/portfolio.html');
  const rows = page.locator('.facility-table tbody tr[data-entity="facility"]');
  await expect(rows).toHaveCount(3);
  // A posição leva ao recorte: o número clicado vira filtro da lista.
  const chips = page.getByRole('group', { name: 'Filtrar operações' });
  await expect(chips.getByRole('button')).toHaveText(['Todas3', 'Vencem em 12 meses1', 'Sem saldo1', 'Dado a confirmar1']);
  await page.getByRole('region', { name: 'Posição em BRL' }).getByRole('button', { name: /^Próximo em/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/filtro=vencem/);
  await chips.getByRole('button', { name: /Sem saldo/ }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'Registrar saldo de Frota nova' }).click();
  const dialog = page.getByRole('dialog', { name: 'Saldo de Frota nova' });
  await dialog.getByLabel('Saldo devedor').fill('100');
  await dialog.getByRole('button', { name: 'Registrar saldo' }).click();
  await expect.poll(() => calls.filter((c) => c.path === 'facility-balances').length).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(chips.getByRole('button', { name: /Sem saldo/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(1);
  // Busca sem acento; sem resultado, a saída é limpar.
  await chips.getByRole('button', { name: /Todas/ }).click();
  await page.getByLabel('Buscar operação').fill('agil');
  await expect(rows).toHaveText(/Frota nova/);
  await expect(page.locator('.operations-status')).toHaveText('1 de 3 operações');
  await page.getByLabel('Buscar operação').fill('inexistente');
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(rows).toHaveCount(3);
  await page.getByLabel('Agrupar por').selectOption('instituicao');
  await expect(page.getByRole('rowheader', { name: /Banco Um/ })).toContainText('2 operações · saldo R$ 6.250.001');
  await expect(page.getByRole('rowheader', { name: /Banco Ágil/ })).toContainText('1 operação · 1 sem saldo');
  await page.reload();
  await expect(page.getByLabel('Agrupar por')).toHaveValue('instituicao');
  await noHorizontalOverflow(page);
});

test('painel da operação: registro, parcelas, histórico e ações do papel, com foco de volta na linha', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager', { portfolio: THREE });
  await page.goto('/finance/portfolio.html');
  const open = page.getByRole('button', { name: 'Conta garantida', exact: true });
  await open.click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel).toContainText('R$ 6.000.000,00 em 30 de set de 2026');
  await expect(panel).toContainText(/CDI.\+.1,8%.a\.a\./);
  await expect(panel).toContainText('Mais 1 parcela até 10 de abr de 2027.');
  await expect(panel).toContainText('R$ 6.500.000,00');
  await expect(panel.getByRole('link', { name: 'Abrir contrato' })).toHaveAttribute('href', new RegExp(CONTRACT));
  await expect(panel.getByRole('link', { name: 'Preparar refinanciamento' })).toHaveAttribute('href', `/finance/new-rfq.html?refinance=${FACILITY}`);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  // Dado vencido para revisão: confirmar vira a ação principal.
  await page.getByRole('button', { name: 'Antecipação', exact: true }).click();
  await page.route('**/api/finance/facilities/confirm', (route) => { calls.push({ path: 'facilities/confirm', body: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.getByRole('dialog', { name: 'Antecipação' }).getByRole('button', { name: 'Confirmar dado' }).click();
  await expect.poll(() => calls.find((c) => c.path === 'facilities/confirm')?.body).toMatchObject({ facility_id: '00000000-0000-4000-8000-0000000000f3' });
});

test('operação que ainda não começou: diz a data em vez de cobrar o saldo, e o registro continua à mão no painel', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-20T12:00:00Z'));
  const later = { ...THREE.facilities[1], starts_on: '2026-11-14' };
  await mockSession(page, 'finance_manager', { portfolio: { ...THREE, facilities: [THREE.facilities[0], later, THREE.facilities[2]] } });
  await page.goto('/finance/portfolio.html');
  const row = page.locator('.facility-table tbody tr', { hasText: 'Frota nova' });
  await expect(row).toContainText('Ainda não começou');
  await expect(row).toContainText('saldo a partir de 14 de nov de 2026');
  await expect(row.getByRole('button', { name: /Registrar saldo/ })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Filtrar operações' }).getByRole('button', { name: /Sem saldo/ })).toHaveCount(0);
  await row.getByRole('button', { name: 'Frota nova', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Frota nova' });
  await expect(panel).toContainText('Começa em 14 de nov de 2026');
  await expect(panel).not.toContainText('Sem saldo registrado');
  await expect(panel.getByRole('button', { name: 'Registrar saldo' })).toBeVisible();
});

test('encerrar operação: saldo zero com data e referência, depois sai das ativas; falha no meio não repete a fotografia', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-05T15:00:00Z'));
  const calls = await mockSession(page, 'analyst', { portfolio: THREE });
  let fail = true;
  await page.route('**/api/finance/facilities', async (route) => {
    calls.push({ path: 'facilities', method: 'POST', body: route.request().postDataJSON() });
    await route.fulfill(fail ? { status: 503, json: { ok: false, error: 'Serviço indisponível.' } } : { json: { ok: true, id: FACILITY } });
    fail = false;
  });
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  await page.getByRole('dialog', { name: 'Conta garantida' }).getByRole('button', { name: 'Encerrar operação' }).click();
  const form = page.getByRole('dialog', { name: 'Encerrar Conta garantida' });
  await expect(form).toContainText('O histórico fica.');
  await expect(form.getByLabel(/^Data da quitação/)).toHaveAttribute('min', '2026-09-30');
  await expect(form.getByLabel(/^Data da quitação/)).toHaveAttribute('max', '2026-10-05');
  await form.getByRole('button', { name: 'Encerrar operação' }).click();
  await expect(form.getByText('Informe a referência da quitação.')).toBeVisible();
  await expect(form.getByLabel(/^Referência/)).toBeFocused();
  await form.getByLabel(/^Referência/).fill('Termo de quitação 77');
  await form.getByRole('button', { name: 'Encerrar operação' }).click();
  await expect(page.getByText(/O saldo zero foi registrado, mas a operação continua ativa/)).toBeVisible();
  await form.getByRole('button', { name: 'Encerrar operação' }).click();
  await expect(form).toBeHidden();
  const sent = calls.filter((call) => call.method === 'POST' && ['facility-balances', 'facilities'].includes(call.path));
  expect(sent.map((call) => call.path)).toEqual(['facility-balances', 'facilities', 'facilities']);
  expect(sent[0].body).toEqual({ facility_id: FACILITY, as_of: '2026-10-05', outstanding_amount: 0, used_limit_amount: 0, source: 'statement', source_reference: 'Termo de quitação 77' });
  expect(sent[2].body).toEqual({ organization_id: ORG, facility_id: FACILITY, status: 'matured' });
});

// ARA-51: depois do saldo zero, o pagamento ficava sem lançamento e o contrato seguia pedindo renovação, sem ninguém avisar.
// O servidor é simulado com a mesma conta do real: cada passo só some quando o registro que faltava existe.
async function settling(page, role, state) {
  const loan = () => ({ ...PORTFOLIO.facilities[0], kind: 'term_loan', contract_id: CONTRACT, status: state.settled ? 'matured' : 'active' });
  const balances = () => [['2026-09-30', 6000000], ...(state.settled ? [['2026-10-05', 0]] : [])].map(([as_of, amount]) => ({ ...PORTFOLIO.balances[0], as_of, used_limit_amount: amount, outstanding_amount: amount, recorded_at: `${as_of}T12:00:00Z` }));
  const calls = await mockSession(page, role, {});
  const answer = (path, body) => page.route(`**/api/finance/${path}`, (route) => {
    const request = route.request(), sent = request.postDataJSON();
    if (request.method() !== 'GET') calls.push({ path, body: sent });
    return route.fulfill({ json: { ok: true, ...body(request.method(), sent) } });
  });
  await answer('portfolio?**', () => ({ ...PORTFOLIO, facilities: [loan()], balances: balances().slice(-1) }));
  await answer('facilities', (_, sent) => { state.settled = sent.status === 'matured'; return { id: FACILITY }; });
  await answer('facility-payments', (_, sent) => { state.payments.push({ id: 'p1', facility_id: FACILITY, entry_kind: 'payment', currency: 'BRL', verification_status: 'unverified', ...sent }); return { id: 'p1' }; });
  await answer('balance-reconciliation?**', () => reconcileBalances({ today: '2026-10-05', facilities: [loan()], balances: balances(), payments: state.payments, repayments: [] }));
  await answer('contract-detail?**', () => ({ contract: { id: CONTRACT, title: 'CCB conta', product: 'credit', provider_name: 'Banco Um', status: state.closed ? 'terminated' : 'active', ends_on: '2027-06-30', debt_closed: state.settled ? [{ facility_id: FACILITY, operation: 'Conta garantida' }] : null } }));
  await answer('contract-operations?**', () => ({ operations: [loan()], candidates: [], draft: null }));
  await answer('transition', () => { state.closed = true; return {}; });
  return calls;
}

test('depois de encerrar, o painel leva ao pagamento da quitação e ao contrato que ficou sem dívida, e some com o último passo', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-10-05T15:00:00Z'));
  const state = { settled: false, closed: false, payments: [] }, calls = await settling(page, 'finance_manager', state);
  await page.goto('/finance/portfolio.html');
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida', exact: true });
  await expect(panel.getByTestId('operation-settlement')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Encerrar operação' }).click();
  const settle = page.getByRole('dialog', { name: 'Encerrar Conta garantida' });
  await expect(settle).toContainText('O pagamento da quitação é lançado no passo seguinte.');
  await settle.getByLabel(/^Referência/).fill('Termo de quitação 77');
  await settle.getByRole('button', { name: 'Encerrar operação' }).click();

  // O painel volta sozinho, com o que falta em primeiro lugar.
  const left = panel.getByTestId('operation-settlement');
  await expect(left.locator('[data-done="false"]')).toHaveCount(2);
  await expect(left).toContainText(/Pagamento da quitação, em 05 de out de 2026: R\$\s6\.000\.000,00 de principal sem lançamento\./);
  await expect(left).toContainText('O contrato "CCB conta" continua entre os vigentes e não tem outra dívida.');
  await noHorizontalOverflow(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/quitacao-${info.project.name}.png` });

  await left.getByRole('button', { name: 'Registrar pagamento da quitação de Conta garantida' }).click();
  const pay = page.getByRole('dialog', { name: 'Registrar pagamento de Conta garantida' });
  await expect(pay).toContainText(/O saldo em 30 de set de 2026 era de R\$\s6\.000\.000,00\. Data e principal vêm daí/);
  await expect(pay.getByLabel(/^Data do pagamento/)).toHaveValue('2026-10-05');
  await expect(pay.getByLabel(/^Competência/)).toHaveValue('2026-10');
  await expect(pay.getByLabel('Principal')).toHaveValue('6000000,00');
  // Juros não saem do saldo: ficam em branco para quem tem o comprovante.
  await expect(pay.getByLabel('Juros')).toHaveValue('');
  await pay.getByLabel('Referência da fonte').fill('Extrato de outubro, linha 4');
  await pay.getByLabel('Comprovante').fill('Termo de quitação 77');
  await pay.getByRole('button', { name: /^Registrar|^Salvar|^Gravar/ }).click();
  await expect(left.locator('[data-done="true"]')).toContainText('Pagamento da quitação lançado.');
  const { interest_amount: interest, ...paid } = state.payments[0];
  expect(paid).toMatchObject({ facility_id: FACILITY, paid_on: '2026-10-05', principal_amount: 6000000 });
  expect(interest ?? null).toBeNull();

  await left.getByRole('button', { name: 'Encerrar contrato: CCB conta' }).click();
  await page.getByRole('dialog', { name: 'Encerrar contrato' }).getByRole('button', { name: 'Encerrar contrato' }).click();
  await expect(panel.getByTestId('operation-settlement')).toHaveCount(0);
  expect(calls.find((call) => call.path === 'transition').body).toMatchObject({ kind: 'contract', id: CONTRACT, from: 'active' });
  // Fechado o painel, recarregar a página não o traz de volta.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page).not.toHaveURL(/painel=/);
});

test('quitação já feita: quem só lê vê o que falta sem ação; leitura de pagamentos que falha não vira pagamento que falta', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-05T15:00:00Z'));
  const state = { settled: true, closed: false, payments: [] };
  await settling(page, 'viewer', state);
  await page.goto(`/finance/portfolio.html?painel=operacao:${FACILITY}`);
  const left = page.getByTestId('operation-settlement');
  await expect(left).toContainText('de principal sem lançamento');
  await expect(left.getByRole('button', { name: /^(Registrar|Encerrar)/ })).toHaveCount(0);
  await expect(left.getByRole('link', { name: /Abrir contrato/ })).toBeVisible();
  state.payments = null;
  await page.reload();
  await expect(left.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
  await expect(left).not.toContainText('sem lançamento');
});

test('operação encerrada: o painel diz e deixa reabrir com confirmação', async ({ page }) => {
  const closed = { ...THREE, facilities: THREE.facilities.map((row) => (row.id === FACILITY ? { ...row, status: 'matured' } : row)) };
  const calls = await mockSession(page, 'finance_manager', { portfolio: closed });
  await page.goto(`/finance/portfolio.html#facility-${FACILITY}`);
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel).toContainText('Encerrada por engano?');
  await expect(panel.getByRole('button', { name: 'Encerrar operação' })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'Preparar refinanciamento' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Reabrir operação' }).click();
  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect.poll(() => calls.find((call) => call.path === 'facilities' && call.method === 'POST')?.body).toEqual({ organization_id: ORG, facility_id: FACILITY, status: 'active' });
});

test('painel da operação: quem só lê não vê ação de registro', async ({ page }) => {
  await mockSession(page, 'viewer', { portfolio: THREE });
  await page.goto('/finance/portfolio.html');
  await expect(page.getByRole('button', { name: /^Registrar/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Conta garantida', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conta garantida' });
  await expect(panel).toContainText('Limite aprovado');
  await expect(panel.getByRole('button', { name: /Registrar|Confirmar|Editar|cronograma/ })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'Preparar refinanciamento' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Encerrar operação' })).toHaveCount(0);
});

test('horizonte e variação releem só o que muda: aba e valores digitados ficam', async ({ page }) => {
  const debt = { currencies: [{ currency: 'BRL', fixed_rate_avg: null, spread_avg: [], sensitivity: [{ indexer: 'cdi', exposed_outstanding: 6000000, per_1pp_estimate: 60000, shock_pp: 2.5, annual_impact_estimate: 150000 }], facilities_without_balance: 0, facilities_without_indexer: 0 }],
    definitions: { sensitivity: 'Estimativa linear.', fixed_rate_avg: 'Média.', spread_avg: 'Média.' } };
  const calls = await mockSession(page, 'finance_manager', { portfolio: { ...THREE, debt } });
  await page.goto('/finance/portfolio.html#vencimentos');
  await page.getByLabel('Horizonte de refinanciamento').selectOption('24');
  await expect.poll(() => calls.filter((c) => c.path === 'portfolio').at(-1).search).toContain('horizon_months=24');
  await expect(page.getByRole('tab', { name: 'Vencimentos' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Exposição e custo' }).click();
  const shock = page.getByLabel('Variação do CDI em pontos percentuais');
  await shock.fill('2.5');
  await shock.press('Tab');
  await expect.poll(() => calls.filter((c) => c.path === 'portfolio').at(-1).search).toContain('shock_cdi=2.5');
  await expect(page.getByRole('row', { name: /CDI/ })).toContainText('+2,5 p.p.');
  await expect(page.getByLabel('Variação do Selic em pontos percentuais')).toBeFocused();
});

test('lista de empresas que não carrega: a Carteira aparece com aviso, e nenhum cadastro nasce sem empresa', async ({ page }) => {
  const calls = await mockSession(page, 'finance_manager');
  let down = true;
  await page.route('**/api/finance/entities?**', (route) => (down ? route.fulfill({ status: 503, json: { ok: false, error: 'Serviço temporariamente indisponível.' } }) : route.fallback()));
  await page.goto('/finance/portfolio.html');
  const notice = page.locator('[data-entities-failed]');
  await expect(notice).toContainText('A lista de empresas do grupo não carregou');
  await expect(page.getByText('Conta garantida').first()).toBeVisible();
  await page.getByRole('button', { name: 'Registrar operação' }).first().click();
  await expect(page.getByText(/o registro ficaria sem empresa/)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Registrar operação' })).toHaveCount(0);
  // Solicitação nova nasce numa empresa: sem a lista, a etapa não abre como se o grupo não tivesse nenhuma.
  await page.goto('/finance/new-rfq.html');
  await expect(page.getByText('Não foi possível ler as empresas do grupo')).toBeVisible();
  await expect(page.locator('#rfq-form')).toHaveCount(0);
  await page.goto('/finance/portfolio.html');
  await expect(notice).toBeVisible();
  down = false;
  await notice.getByRole('button', { name: 'Ler de novo' }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Registrar operação' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Registrar operação' })).toBeVisible();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('refinanciar uma operação que não foi lida: a solicitação não abre em branco como se ela não existisse', async ({ page }) => {
  await mockSession(page, 'finance_manager');
  let down = true;
  await page.route('**/api/finance/portfolio?**', (route) => (down ? route.fulfill({ status: 503, json: { ok: false, error: 'Serviço temporariamente indisponível.' } }) : route.fallback()));
  await page.goto(`/finance/new-rfq.html?refinance=${FACILITY}`);
  await expect(page.getByText('Não foi possível ler a operação a refinanciar')).toBeVisible();
  await expect(page.getByText('não foi encontrada no portfólio')).toHaveCount(0);
  await expect(page.locator('#rfq-form')).toHaveCount(0);
  down = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('#rfq-form')).toBeVisible();
});
