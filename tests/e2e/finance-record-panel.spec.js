import { test, expect } from '@playwright/test';

// Painel de registro: o clique na tabela ou na busca abre o registro ao lado, sem trocar de tela. API simulada; quem pode ler e
// gravar é decidido pelo servidor e está testado no banco.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(1), CONTRACT = id(30), BANK = id(20), COV = id(40), COV_OLD = id(41), CLAUSE = id(42), DOC = id(50), OP = id(60), TASK = id(70);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
const facts = (extra = {}) => ({ status: 'under_review', has_data: true, metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', measured_value: '2.1', factual_result: true, review_id: null, grace_until: null, waiver_id: null, ...extra });
const period = (pid, due, extra) => ({ id: pid, obligation_id: CLAUSE, contract_id: CONTRACT, provider_id: BANK, title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', owner_id: 'u1', frequency: 'quarterly', source_clause: 'Cláusula 11.2', source_reference: 'CCB 11.2',
  period_start: '2026-09-01', period_end: '2026-11-30', due_on: due, facts: facts(extra) });
const FORM = { label: 'Revisar período', title: 'Revisar período', intro: 'A revisão fica registrada.', post: 'covenants/review', fixed: { period_id: COV }, fields: [['reason', 'Motivo', 'textarea', { required: true }]] };

async function setup(page, { role = 'finance_manager', fail = {}, entity = null } = {}) {
  const calls = [], state = { reviewed: false, fail };
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/finance/', ''), q = url.searchParams;
    calls.push({ method: request.method(), path, section: q.get('section'), id: q.get('id'), body: request.postData() ? JSON.parse(request.postData()) : null });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: status < 400, ...payload }) });
    const key = q.get('section') ? `${path}:${q.get('section')}` : path;
    if (state.fail[key]) return json({ error: 'Falha', code: state.fail[key] === 404 ? 'not_found' : 'x' }, state.fail[key]);
    if (path === 'organizations') return json({ rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json({ organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], tasks: [], rfqs: [], providers: [{ id: BANK, name: 'Banco Carteira', kind: 'bank', status: 'active' }],
      contracts: [{ id: CONTRACT, provider_id: BANK, provider_name: 'Banco Carteira', product: 'credit', status: 'active', title: null, ends_on: '2027-03-18', renewal_notice_days: 60 }] });
    if (path === 'members') return json({ rows: [{ user_id: 'u1', role, display_name: 'Paula Nogueira' }], viewer_id: 'u1' });
    if (path === 'economic-investigations' && entity && q.get('legal_entity_id') === entity && q.get('organization_id') === ORG) {
      return json({ investigations: [{ id: id(90), title: 'Cenário de juros', as_of: '2026-11-01' }] });
    }
    if (path === 'entities') return json({ rows: entity ? [{ id: entity, legal_name: 'Empresa Alfa' }] : [], scope: 'group', can_admin: false, base_currency: 'BRL' });
    if (path === 'tasks') return json({ rows: Array.from({ length: 24 }, (_, i) => ({ id: i ? id(700 + i) : TASK, title: i ? `Conferir extrato ${i}` : 'Revisar covenant do trimestre', due_on: '2027-02-01', status: 'open', related_type: i % 5 ? null : 'contract', related_id: i % 5 ? null : CONTRACT, assignee_id: 'u1', assignee_name: 'Paula Nogueira', created_at: '2026-12-01T10:00:00Z' })), page: { has_more: false, next_cursor: null, limit: 50 } });
    if (path === 'contract-detail' && !q.get('section')) return json({ contract: { id: CONTRACT, legal_entity_id: entity, organization_id: ORG, provider_id: BANK, provider_name: 'Banco Carteira', product: 'credit', starts_on: '2025-03-03', ends_on: '2027-03-18', renewal_notice_days: 60, auto_renew: false, owner_id: 'u1', status: 'active', origin: 'manual', title: null, currency: 'BRL', current_version: 0 },
      source_rfq: null, effective: null, versions: [], amendments: [], milestones: [], renewal_milestones: [], children: [], coverage: { sections: {} }, information_quality: { fields: {}, signals: [], renewal: { stage: 'window', deadline: '2027-01-17', daysToDeadline: 25 } } });
    if (path === 'contract-detail') return json({ page: { has_more: false }, rows: { obligations: [period(COV_OLD, '2026-09-03', { status: 'compliant', review_id: 'r0' }), period(COV, '2026-12-03', state.reviewed ? { status: 'compliant', review_id: 'r1' } : {})],
      tasks: [{ id: TASK, title: 'Revisar covenant do trimestre', due_on: '2027-02-01', status: 'open', assignee_name: 'Paula Nogueira' }], documents: [{ id: DOC, title: 'Cédula assinada', current: { completed_at: '2026-11-01T13:00:00Z' } }] }[q.get('section')] ?? [] });
    if (path === 'portfolio/context') return json({ section: 'facilities', page: { has_more: false }, rows: [{ id: OP, name: 'Capital de giro', currency: 'BRL', maturity_on: '2027-03-18', status: 'active', latest_balance: { outstanding_amount: 6000000, as_of: '2026-12-22' } }] });
    if (path === 'covenants') return json({ rows: [period(COV_OLD, '2026-09-03', { status: 'compliant', review_id: 'r0' }), period(COV, '2026-12-03')] });
    if (path === 'covenants/detail' && q.get('format') !== 'records') return json({ title: 'Dívida líquida / EBITDA', lines: [], sections: [], links: [], actions: [FORM] });
    if (path === 'covenants/detail') { const old = q.get('id') === COV_OLD; return json({ record: period(q.get('id'), old ? '2026-09-03' : '2026-12-03', old || state.reviewed ? { status: 'compliant', review_id: 'r1' } : {}), measurements: [{ measured_value: '2.1', measured_on: '2026-12-01', source_reference: 'Demonstrações', provenance: 'Apuração da controladoria', recorded_by: 'u2' }], evidence: [],
      reviews: old || state.reviewed ? [{ status: 'compliant', reviewed_at: '2026-12-05T12:00:00Z', reviewed_by: 'u1', reason: 'Fontes conferidas.' }] : [], waivers: [] }); }
    if (path === 'covenants/review') { state.reviewed = true; return json({}); }
    if (path === 'private-documents/versions') return json({ document: { id: DOC, entity_type: 'contract', entity_id: CONTRACT, title: 'Cédula assinada', visibility: 'internal', current_version: 1 }, rows: [{ version: 1, status: 'available', mime_type: 'application/pdf', size_bytes: 1958, sha256: 'c980ac0e25a6'.padEnd(64, '0'), uploaded_by: 'u1', completed_at: '2026-11-01T13:00:00Z' }] });
    if (path === 'search') return json({ rows: [{ kind: 'document', id: DOC, title: 'Cédula assinada', detail: '', status: null, stored: true, href: `/finance/contracts.html?abrir=contrato#contract-${CONTRACT}` }], has_more: false, unavailable: [] });
    return json({ rows: [] });
  });
  return { calls, state };
}
const panel = (page) => page.locator('dialog.drawer-record');
const contractLink = (page) => page.locator(`#task-${TASK}`).getByRole('link', { name: /Banco Carteira · / });

test('da tabela ao contrato, ao covenant e de volta: filtro, rolagem e foco ficam onde estavam', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto('/finance/tasks.html?filtro=abertas');
  const link = page.locator(`#task-${id(715)}`).getByRole('link', { name: /Banco Carteira · / });
  await link.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  await expect(link).toHaveAttribute('aria-haspopup', 'dialog');
  await link.click();
  await expect(panel(page).getByRole('heading', { name: 'Contrato com Banco Carteira' })).toBeVisible();
  await expect(page).toHaveURL(`/finance/tasks.html?filtro=abertas&painel=contrato:${CONTRACT}`);
  await expect(panel(page).getByTestId('record-operations')).toContainText('R$ 6.000.000');
  // Da cláusula com dois períodos, aparece o que ainda pede conclusão.
  const obligations = panel(page).getByTestId('record-obligations');
  await expect(obligations.getByRole('link')).toHaveCount(1);
  await expect(obligations).toContainText('Prazo 03 de dez de 2026');
  await obligations.getByRole('link', { name: 'Dívida líquida / EBITDA' }).click();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).getByRole('heading', { level: 2, name: 'Dívida líquida / EBITDA' })).toBeFocused();
  await expect(panel(page).getByTestId('record-measure')).toContainText('2,1x');
  await expect(panel(page).getByTestId('record-measure')).toContainText('A conclusão depende da revisão');
  await expect(page).toHaveURL(new RegExp(`painel=covenant:${COV}`));
  const reads = calls.filter((c) => c.path === 'contract-detail' && !c.section).length;
  await panel(page).getByRole('button', { name: 'Voltar para Contrato com Banco Carteira' }).click();
  await expect(panel(page).getByRole('heading', { name: 'Contrato com Banco Carteira' })).toBeFocused();
  await expect(panel(page).getByRole('button', { name: /^Voltar para/ })).toHaveCount(0);
  expect(calls.filter((c) => c.path === 'contract-detail' && !c.section), 'voltar não lê de novo').toHaveLength(reads);
  const text = await panel(page).innerText();
  expect(text).not.toMatch(UUID); expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}|undefined|null|NaN|financial_covenant|under_review/);
  expect(await panel(page).locator('.drawer-body').evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL('/finance/tasks.html?filtro=abertas');
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
});

test('Ctrl+clique segue o link em outra aba; o endereço com painel reabre a mesma tela com o registro', async ({ page, context }) => {
  await setup(page);
  await page.goto('/finance/tasks.html');
  const [other] = await Promise.all([context.waitForEvent('page'), contractLink(page).click({ modifiers: ['ControlOrMeta'] })]);
  expect(other.url()).toContain(`/finance/contracts.html?abrir=contrato#contract-${CONTRACT}`);
  await other.close();
  await expect(panel(page)).toHaveCount(0);
  await page.goto(`/finance/tasks.html?painel=covenant:${COV}`);
  await expect(panel(page).getByRole('heading', { name: 'Dívida líquida / EBITDA' })).toBeVisible();
  await expect(panel(page).getByRole('link', { name: 'Abrir página' })).toHaveAttribute('href', `/finance/covenants.html?id=${COV}`);
  await page.goto('/finance/tasks.html?painel=contrato:nao-e-um-registro');
  await expect(contractLink(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('busca abre o documento guardado sem sair da tela; Ctrl+Enter leva à página; o recente reabre o painel', async ({ page, context }) => {
  await setup(page);
  await page.goto('/finance/tasks.html');
  const dialog = page.locator('#command-center');
  const search = async (text) => { await page.locator('.topbar').getByRole('button', { name: /Buscar/ }).first().click(); if (text) await dialog.getByRole('combobox').fill(text); };
  await search('cédula');
  await dialog.getByRole('option', { name: /Cédula assinada/ }).click();
  await expect(panel(page).getByRole('heading', { name: 'Cédula assinada' })).toBeVisible();
  await expect(panel(page)).toContainText('PDF, 2 KB');
  await expect(panel(page).getByRole('button', { name: 'Baixar' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`tasks\\.html\\?painel=documento:${DOC}`));
  await panel(page).getByRole('link', { name: 'Contrato com Banco Carteira' }).click();
  await expect(panel(page).getByRole('button', { name: 'Voltar para Cédula assinada' })).toBeVisible();
  await page.keyboard.press('Escape');
  await search();
  await dialog.getByRole('option', { name: /Cédula assinada/ }).click();
  await expect(panel(page).getByRole('heading', { name: 'Cédula assinada' })).toBeVisible();
  await page.keyboard.press('Escape');
  await search('cédula');
  await expect(dialog.getByRole('option', { name: /Cédula assinada/ })).toHaveCount(1);
  await expect(dialog.getByRole('status')).toHaveText('1 resultado.');
  const [other] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('ControlOrMeta+Enter')]);
  expect(other.url()).toContain('/finance/contracts.html');
});

test('gravar no painel relê o registro na hora e a tela de baixo ao fechar', async ({ page }) => {
  const { calls } = await setup(page);
  await page.goto(`/finance/tasks.html?painel=covenant:${COV}`);
  await expect(panel(page)).toContainText('Os dados esperam a revisão de quem não os registrou.');
  await panel(page).getByRole('button', { name: 'Revisar período' }).click();
  const form = page.getByRole('dialog', { name: 'Revisar período' });
  await form.getByLabel('Motivo').fill('Fontes conferidas.');
  await form.locator('button[type="submit"]').click();
  await expect(panel(page)).toContainText('Conforme após revisão');
  await expect(panel(page).getByTestId('record-measure')).not.toContainText('A conclusão depende da revisão');
  expect(calls.find((c) => c.path === 'covenants/review').body).toEqual({ organization_id: ORG, period_id: COV, reason: 'Fontes conferidas.' });
  const before = calls.filter((c) => c.path === 'tasks').length;
  await page.keyboard.press('Escape');
  await expect.poll(() => calls.filter((c) => c.path === 'tasks').length).toBeGreaterThan(before);
});

test('quem só lê não recebe ação; falha de uma parte não derruba o resto; registro fora do acesso é dito', async ({ page }) => {
  const { state, calls } = await setup(page, { role: 'viewer', fail: { 'contract-detail:obligations': 500 } });
  await page.goto(`/finance/tasks.html?painel=contrato:${CONTRACT}`);
  const obligations = panel(page).locator('.context-section', { has: page.getByRole('heading', { name: 'Covenants e obrigações' }) });
  await expect(obligations).toContainText('Não foi possível ler isto agora');
  await expect(panel(page).getByTestId('record-operations')).toContainText('Capital de giro');
  state.fail = {};
  await obligations.getByRole('button', { name: 'Tentar de novo' }).click();
  await obligations.getByRole('link', { name: 'Dívida líquida / EBITDA' }).click();
  await expect(panel(page).getByTestId('record-measure')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Revisar período' })).toHaveCount(0);
  expect(calls.filter((c) => c.method !== 'GET' && c.path !== 'auth')).toHaveLength(0);

  state.fail = { 'contract-detail': 404 };
  await page.goto(`/finance/tasks.html?painel=contrato:${CONTRACT}`);
  await expect(panel(page)).toContainText('O registro não existe mais ou está fora do acesso da sua conta.');
  state.fail = { 'contract-detail': 500 };
  await page.goto(`/finance/tasks.html?painel=contrato:${CONTRACT}&x=1`);
  await expect(panel(page).getByRole('heading', { name: 'Não foi possível abrir' })).toBeVisible();
  state.fail = {};
  await panel(page).getByRole('button', { name: /Tentar novamente/ }).click();
  await expect(panel(page).getByRole('heading', { name: 'Contrato com Banco Carteira' })).toBeVisible();
});

test('contrato consulta investigações da entidade somente a pedido', async ({ page }) => {
  const { calls } = await setup(page, { entity: id(80) });
  await page.goto('/finance/tasks.html?painel=contrato:' + CONTRACT);
  const action = panel(page).getByRole('button', { name: 'Consultar investigações da entidade' });
  await expect(action).toBeVisible();
  expect(calls.some(c => c.path === 'economic-investigations')).toBe(false);
  await action.click();
  await expect(panel(page).getByRole('link', { name: 'Cenário de juros' })).toHaveAttribute('data-record', 'investigacao:' + id(90));
  await expect(panel(page)).toContainText('não prova que o contrato foi analisado');
});

test('covenant: ações que não carregam são ditas no painel e voltam a pedido', async ({ page }) => {
  await setup(page);
  let down = true;
  await page.route('**/api/finance/covenants/detail?**', (route) => (down && new URL(route.request().url()).searchParams.get('format') !== 'records'
    ? route.fulfill({ status: 503, json: { ok: false, error: 'Serviço temporariamente indisponível.' } }) : route.fallback()));
  await page.goto(`/finance/covenants.html?painel=covenant:${COV}`);
  const missing = panel(page).getByTestId('record-missing');
  await expect(missing.getByRole('alert')).toContainText('As ações deste período não carregaram agora.');
  await expect(panel(page).getByRole('button', { name: 'Revisar período' })).toHaveCount(0);
  down = false;
  await missing.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(panel(page).getByRole('button', { name: 'Revisar período' })).toBeVisible();
  await expect(panel(page).getByText('não carregaram agora')).toHaveCount(0);
});
