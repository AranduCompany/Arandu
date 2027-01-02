import { test, expect } from '@playwright/test';
import { pagedRfqs } from './helpers/rfq-pages.js';
import { openFilters } from './helpers/list-filters.js';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { buildComparison, applyUserWeights } from '../../lib/finance/comparison.mjs';
import { buildAmortizationSchedule } from '../../lib/finance/amortization.mjs';
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 });
const BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

// Jornadas do Arandu Financial Procurement no build publicado (sem
// demonstração). Sem sessão, o portal pede login; com sessão simulada por
// `page.route`, verificamos o transporte HTTP real da interface: rascunho no
// servidor, busca autorizada e comparação. O fluxo com dados reais é coberto
// por `npm run test:database` (Postgres real) e pelas suítes de API.

const COMPANY_PAGES = [
  ['/finance/index.html', 'Painel'],
  ['/finance/dashboard.html', 'Painel'],
  ['/finance/rfqs.html', 'Solicitações'],
  ['/finance/new-rfq.html', 'Nova solicitação'],
  ['/finance/rfq.html', 'Detalhe da solicitação'],
  ['/finance/approvals.html', 'Aprovações'],
  ['/finance/providers.html', 'Instituições'],
  ['/finance/passport.html', 'Perfil financeiro'],
  ['/finance/proposals.html', 'Propostas recebidas'],
  ['/finance/contracts.html', 'Contratos e renovações'],
  ['/finance/portfolio.html', 'Dívida, limites e garantias'],
  ['/finance/tasks.html', 'Tarefas'],
  ['/finance/notifications.html', 'Notificações'],
  ['/finance/settings.html', 'Configurações'],
  ['/finance/boundaries.html', 'Limites do produto'],
  ['/finance/ops.html', 'Console operacional']
];
const PROVIDER_PAGES = [
  ['/provider/index.html', 'Portal da instituição'],
  ['/provider/invite.html', 'Aceitar convite'],
  ['/provider/rfqs.html', 'Oportunidades'],
  ['/provider/proposal.html', 'Responder proposta']
];

const ORG = '00000000-0000-4000-8000-0000000000a1';
const RFQ = '00000000-0000-4000-8000-0000000000b1';
function overview(extra = {}) {
  return {
    ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Empresa de teste' }, profile: [], providers: [], contracts: [], tasks: [],
    rfqs: [{ id: RFQ, title: 'Crédito expansão', product: 'credit', status: 'comparing', revision: 2, response_deadline: '2027-10-01',
      demand: { amount: 500000, purpose: 'expansao', term_months: 24 }, invites_count: 2, owner_id: 'u1', created_at: '2026-09-01T10:00:00Z',
      proposals: [
        { id: 'p1', provider_id: 'x1', provider_name: 'Banco Um', status: 'submitted', version: 1, rfq_revision: 2, submitted_at: '2026-09-10T10:00:00Z',
          terms: { index: 'pre', offered_amount: 500000, interest_rate_month: 1.4, term_months: 24, cet_year: 19 } },
        { id: 'p2', provider_id: 'x2', provider_name: 'Banco Dois', status: 'submitted', version: 1, rfq_revision: 1, submitted_at: '2026-09-09T10:00:00Z',
          terms: { index: 'pre', offered_amount: 450000, interest_rate_month: 1.2, term_months: 24 } }
      ] }],
    ...extra
  };
}
/** Sessão simulada: responde as rotas que a interface usa. */
async function mockSession(page, { organizations = [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa de teste' }], data = overview(), editor = {}, onSearch = null, onDocuments = null, viewerRole = 'finance_manager' } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    calls.push(`${request.method()} ${path}`);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    // Arandu 10.1: sem a API renewal-operations (503 = schema não aplicado), o plano cai no modo local degradado que estes testes cobrem.
    if (path === 'renewal-operations') return json({ ok: false, error: 'Indisponível', code: 'schema_incompatible' }, 503);
    if (path === 'organizations') return json({ ok: true, rows: organizations });
    if (path === 'overview') return json(data);
    if (path === 'rfqs' && request.method() === 'GET') { const page = pagedRfqs(data.rfqs, url); return json(page.body, page.status); }
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role: viewerRole, display_name: 'Paula Nogueira', title: 'Gerente Financeira' }, { user_id: 'u2', role: 'analyst', display_name: 'Rui Tavares', title: 'Analista de Crédito' }], viewer_id: 'u1' });
    if (path.startsWith('private-documents') || path.startsWith('ops/')) return onDocuments ? onDocuments(path, request, json) : json({ ok: true, rows: [] });
    if (path === 'search') { onSearch?.(url); return json({ ok: true, rows: [{ kind: 'rfq', id: RFQ, title: 'Crédito expansão', detail: 'comparing', href: `/finance/rfq.html?id=${RFQ}` }] }); }
    if (path === 'rfq-editor' && request.method() === 'GET') return json({ ok: true, draft: editor.draft || null });
    if (path === 'rfq-editor' && request.method() === 'PATCH') return editor.patchStatus ? json({ ok: false, error: 'Esta solicitação foi alterada em outra aba.' }, editor.patchStatus) : json({ ok: true, revision: (editor.revision = (editor.revision || 0) + 1), updated_at: new Date().toISOString() });
    if (['approvals', 'notifications', 'decisions', 'events', 'comments', 'rfq-revisions', 'tasks'].includes(path)) return json({ ok: true, rows: [] });
    if (path === 'approval-policy') return json({ ok: true, required_for_decision: false });
    if (path === 'approval-policies/preview') return json({ ok: true, evaluation: { approval_required: false } });
    if (path === 'comparison') { const rfq = data.rfqs.find(row => row.id === request.postDataJSON().rfq_id); return json({ ok: true, comparison: buildComparison(rfq.product, rfq.proposals, rfq.demand, { revision: rfq.revision }), weighted: applyUserWeights(rfq.product, rfq.proposals, request.postDataJSON().weights) }); }
    if (path === 'signals') return json({ ok: true });
    return json({ ok: false }, 404);
  });
  return calls;
}

test('capturas reproduzíveis das superfícies financeiras', async ({ page }, testInfo) => {
  if (!['chromium-desktop', 'mobile-chrome'].includes(testInfo.project.name)) test.skip();
  const folder = join(process.cwd(), 'reports', 'financial-visual', testInfo.project.name);
  await mkdir(folder, { recursive: true });
  for (const [name, path] of [
    ['home', '/'], ['login', '/login.html'], ['signup', '/cadastro.html'],
    ['dashboard', '/finance/dashboard.html'], ['rfqs', '/finance/rfqs.html'], ['rfq', '/finance/rfq.html'],
    ['contracts', '/finance/contracts.html'], ['provider', '/provider/index.html'], ['provider-invite', '/provider/invite.html']
  ]) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: join(folder, name + '.png'), fullPage: true });
  }
});

test('portais da empresa e do provedor abrem, são acessíveis e cabem na viewport', async ({ page }) => {
  for (const [path, heading] of [...COMPANY_PAGES, ...PROVIDER_PAGES]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toHaveAttribute('href', '#main');
    await expect(page.locator('#view [aria-busy=true], #view .loading-state')).toHaveCount(0);
    const unlabeled = await page.locator('input:not([type=hidden]),select,textarea')
      .evaluateAll((nodes) => nodes.filter((node) => !node.getAttribute('aria-label') && !node.labels?.length).map((node) => node.outerHTML));
    expect(unlabeled, `controles sem rótulo em ${path}`).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `overflow horizontal em ${path}`).toBeLessThanOrEqual(1);
    if (path === '/finance/boundaries.html') await expect(page.locator('main')).toContainText('não concede crédito');
    else await expect(page.getByRole('link', { name: 'Limites do produto' }).first()).toBeAttached();
  }
});

test('página inicial apresenta inteligência econômica e mantém procurement como ferramenta de execução', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Quando a economia muda');
  await expect(page.locator('.hero .eyebrow')).toHaveText('INTELIGÊNCIA ECONÔMICA CORPORATIVA');
  await expect(page.locator('main')).toContainText('Renegociar é um desdobramento, não o ponto de partida.');
  await expect(page.locator('.public-header nav')).not.toContainText(/Crédito|Adquirência/);
  await expect(page.locator('body')).not.toContainText(/Comprar arte|Portal do artista|Enviar portfólio/);
  // Build publicado sem demonstração: nenhum atalho para /demo.
  await expect(page.locator('[data-demo-cta]')).toHaveCount(0);
  await page.getByRole('link', { name: /Acessar plataforma/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('processo financeiro');
  await expect(page.locator('form[data-finance-auth="login"]')).toBeVisible();
  await page.getByRole('link', { name: 'Criar conta' }).click();
  await expect(page.locator('form[data-finance-auth="signup"]')).toBeVisible();
});

test('login do provedor retorna ao portal atribuído sem redirect externo', async ({ page }) => {
  await page.route('**/api/auth/login', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto('/login.html?next=%2Fprovider%2Findex.html');
  await page.getByLabel('E-mail corporativo').fill('provedor@example.invalid');
  await page.getByLabel('Senha').fill('example-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/provider\/index\.html$/);
  await page.goto('/login.html?next=https%3A%2F%2Fevil.example');
  await page.getByLabel('E-mail corporativo').fill('provedor@example.invalid');
  await page.getByLabel('Senha').fill('example-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/finance\/economic-center\.html$/);
  // Link compartilhado com o id do registro volta ao registro; query fora da regra não passa.
  for (const [next, landing] of [
    [`/finance/rfq.html?id=${RFQ}`, new RegExp(`/finance/rfq\\.html\\?id=${RFQ}$`)],
    ['/finance/rfq.html?id=<script>', /\/finance\/economic-center\.html$/],
    ['//evil.example/finance/rfq.html', /\/finance\/economic-center\.html$/],
    ['/finance/rfq.html?id=1#x', /\/finance\/economic-center\.html$/]
  ]) {
    await page.goto(`/login.html?next=${encodeURIComponent(next)}`);
    await page.getByLabel('E-mail corporativo').fill('provedor@example.invalid');
    await page.getByLabel('Senha').fill('example-password');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page, next).toHaveURL(landing);
  }
});

test('a navegação entre os portais funciona por links reais, sem depender de JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/finance/index.html');
  await page.getByRole('navigation', { name: 'Navegacao do portal' }).getByRole('link', { name: 'Contratos' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contratos e renovações');
  await page.getByRole('link', { name: 'Portal da instituição' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Portal da instituição');
  expect(await page.locator('#view').textContent()).toContain('depende de JavaScript');
  await context.close();
});

test('app real: sem sessão o portal exige login e nunca cai na demonstração', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/finance/dashboard.html');
  const view = page.locator('#view');
  await expect(view).toContainText('Entre para usar o portal');
  await expect(view.getByRole('link', { name: 'Entrar na conta' })).toHaveAttribute('href', '/login.html?next=%2Ffinance%2Fdashboard.html');
  await expect(view.getByRole('link', { name: /demonstração/ })).toHaveCount(0);
  await expect(page.locator('.demo-banner')).toHaveCount(0);
  // Sem sessão nada de dado aparece — nem fictício.
  await expect(view).not.toContainText(/DEMO|Acme/);
  const stored = await page.evaluate(() => Object.keys(localStorage));
  expect(stored.filter((key) => key.startsWith('arandu_demo') || key.startsWith('arandu-finance-draft'))).toEqual([]);
  expect(requests.filter((url) => /engine-|demo\//.test(url))).toEqual([]);
  expect(requests.some((url) => url.includes('/api/finance/workspace'))).toBe(true);
});

test('app real: /demo não existe no build publicado', async ({ page }) => {
  for (const path of ['/demo/index.html', '/demo/finance/dashboard.html', '/demo/provider/index.html']) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test('sem sessão o portal do provedor não presume organização criada', async ({ page }) => {
  await page.goto('/provider/index.html');
  await expect(page.locator('#view')).toContainText('Entre para usar o portal');
  await expect(page.locator('#view')).not.toContainText('Organização criada');
  await page.goto('/provider/proposal.html');
  await expect(page.locator('#proposal-form')).toHaveCount(0);
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('arandu-finance-draft-')));
  expect(keys).toEqual([]);
});

test('nenhuma página do portal promete aprovação, recomendação ou ranking', async ({ page }) => {
  const operational = [...COMPANY_PAGES, ...PROVIDER_PAGES].filter(([path]) => path !== '/finance/boundaries.html');
  for (const [path] of operational) {
    await page.goto(path);
    const text = (await page.locator('body').innerText()).toLowerCase();
    expect(text, path).not.toMatch(/recomendação do arandu|melhor banco|melhor instituição|aprovação garantida|garantimos aprovação/);
  }
});

test('a página de convite trata cada estado do token em vez de dar erro genérico', async ({ page }) => {
  await page.goto('/provider/invite.html');
  await expect(page.locator('#invite-state')).toContainText('Nenhum token no endereço');
  await page.goto('/provider/invite.html?token=nao-e-um-token');
  await expect(page.locator('#invite-state')).toContainText('não tem o formato de um convite');
  await page.goto(`/provider/invite.html?token=${'a'.repeat(64)}`);
  await expect(page.locator('#invite-state')).toContainText('Confirme a organização');
  await expect(page.getByLabel('Token do convite')).toHaveValue('a'.repeat(64));
  await expect(page.locator('#view')).toContainText('vale uma vez e expira');
});

test('a página de convite não entrega o token a analytics, ao histórico nem ao referrer', async ({ page, baseURL }) => {
  const token = 'b'.repeat(64);
  const externalRequests = [];
  page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(baseURL).origin) externalRequests.push(request.url()); });
  await page.goto(`/provider/invite.html#token=${token}`);
  await expect(page.locator('#invite-state')).toContainText('Confirme a organização');
  await expect(page.getByLabel('Token do convite')).toHaveValue(token);
  expect(externalRequests, `requisições externas: ${externalRequests.join(', ')}`).toEqual([]);
  expect(await page.locator('script[src*="speed-insights"]').count()).toBe(0);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  await page.goto(`/provider/invite.html?token=${token}`);
  await expect(page.getByLabel('Token do convite')).toHaveValue(token);
  expect(page.url()).not.toContain(token);
});

test('uma conta sem organização recebe o formulário de criação, não um beco sem saída', async ({ page }) => {
  await mockSession(page, { organizations: [] });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#create-organization')).toContainText('Crie a organização da sua empresa');
  await expect(page.getByLabel('Razão social')).toBeVisible();
});

test('criar a organização já cadastra a empresa das dívidas, e a barra do topo fica completa sem recarregar', async ({ page }) => {
  const calls = await mockSession(page);
  let made = false;
  const sent = [];
  await page.route('**/api/finance/organizations', (route) => {
    if (route.request().method() === 'POST') { made = true; sent.push(['organizations', route.request().postDataJSON()]); return route.fulfill({ status: 201, json: { ok: true, id: '00000000-0000-4000-8000-000000000001' } }); }
    return made ? route.fallback() : route.fulfill({ json: { ok: true, rows: [] } });
  });
  await page.route('**/api/finance/entities', (route) => { sent.push(['entities', route.request().postDataJSON()]); return route.fulfill({ status: 201, json: { ok: true, id: 'e1' } }); });
  await page.goto('/finance/dashboard.html');
  await page.getByLabel('Razão social').fill('Serra Azul Alimentos Ltda.');
  await expect(page.getByLabel(/As dívidas e os contratos são desta empresa/)).toBeChecked();
  await page.getByRole('button', { name: 'Criar organização' }).click();
  await expect(page.getByText('Organização criada.')).toBeVisible();
  expect(sent.map(([path]) => path)).toEqual(['organizations', 'entities']);
  expect(sent[1][1]).toMatchObject({ kind: 'legal_entity', legal_name: 'Serra Azul Alimentos Ltda.' });
  await expect(page.locator('.topbar').getByRole('button', { name: /Notificações/ })).toBeVisible();
  expect(calls.length).toBeGreaterThan(0);
});

test('o teclado alcança a navegação e o conteúdo principal', async ({ page }) => {
  await page.goto('/finance/rfqs.html');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Pular para o conteúdo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
});

test('o assistente avança por etapas, valida em linha e salva o rascunho no servidor', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto('/finance/new-rfq.html');
  const form = page.locator('#rfq-form');
  await expect(form.locator('fieldset[data-step="0"]')).toBeVisible();
  await expect(form.locator('fieldset[data-step="1"]')).toBeHidden();
  // O número da etapa aparece uma vez (no círculo), não "1 1. Produto".
  await expect(page.locator('.stepper-item[aria-current="step"] .stepper-index')).toHaveText('1');
  await expect(page.locator('.stepper-item[aria-current="step"] .stepper-label')).toHaveText('Produto');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(form.locator('fieldset[data-step="1"]')).toBeHidden();
  await expect(page.getByRole('alert')).toContainText('Corrija 1 campo');
  await form.getByLabel('Título da solicitação').fill('Capital de giro do teste');
  await expect(page.locator('.save-indicator').first()).toContainText(/Salvo às/);
  expect(calls.filter((call) => call === 'PATCH rfq-editor').length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(form.locator('fieldset[data-step="1"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Voltar' })).toBeVisible();
  const stored = await page.evaluate(() => Object.keys(localStorage));
  expect(stored, 'rascunho real nunca vai ao navegador').toEqual([]);
});

test('entrada por objetivo leva ao fluxo existente e só oferece o que o papel permite', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  const panel = page.getByRole('dialog', { name: 'O que você precisa fazer?' });
  await expect(panel.getByRole('heading', { name: 'Contratar' })).toBeVisible();
  await expect(panel.getByRole('link', { name: /Registrar um contrato existente/ })).toHaveAttribute('href', /contracts\.html\?acao=registrar-contrato$/);
  await panel.getByRole('link', { name: /Contratar crédito/ }).click();
  await expect(page).toHaveURL(/new-rfq\.html\?product=credit$/);
  await expect(page.locator('#product-credit')).toBeChecked();
  // Ação pedida pela URL abre o formulário do fluxo de destino e sai da URL.
  await page.goto('/finance/contracts.html?acao=registrar-contrato');
  await expect(page.getByRole('dialog', { name: 'Registrar contrato existente' })).toBeVisible();
  await expect(page).toHaveURL(/contracts\.html$/);
  // Valor fora da lista fechada não aciona nada.
  await page.goto('/finance/contracts.html?acao=logout');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('leitor não recebe ações de criação na entrada por objetivo', async ({ page }) => {
  await mockSession(page, { viewerRole: 'viewer' });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  const panel = page.getByRole('dialog', { name: 'O que você precisa fazer?' });
  await expect(panel.getByRole('link', { name: /Comparar propostas recebidas/ })).toBeVisible();
  for (const name of [/Contratar crédito/, /Avaliar adquirência/, /Registrar um contrato existente/, /Cadastrar uma instituição/, /Registrar tarifa/]) await expect(panel.getByRole('link', { name })).toHaveCount(0);
  // Sem permissão, a ação pedida pela URL não encontra botão e nada abre.
  await page.goto('/finance/contracts.html?acao=registrar-contrato');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('índice de instituições declara recorte e distingue vencimento ausente', async ({ page }) => {
  await mockSession(page, { data: overview({ providers: [{ id: 'x1', name: 'Banco Um', kind: 'bank' }], contracts: [{ id: 'c1', provider_id: 'x1', status: 'active', ends_on: null }] }) });
  await page.goto('/finance/providers.html');
  await expect(page.getByRole('note')).toContainText('Contagens e vencimentos não representam o histórico completo');
  // Até 200 contratos lidos: o recorte fica na nota, e a coluna conta só os vigentes entre eles.
  await expect(page.getByRole('note')).toContainText('Até 200 instituições, 200 contratos');
  await expect(page.getByRole('columnheader', { name: 'Contratos vigentes' })).toBeVisible();
  await expect(page.locator('#provider-x1')).toContainText('Vencimento não informado');
  await expect(page.locator('#provider-x1')).not.toContainText('Sem contrato vigente');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('conflito de rascunho entre abas é explicado e para de salvar', async ({ page }) => {
  await mockSession(page, { editor: { patchStatus: 409 } });
  await page.goto('/finance/new-rfq.html');
  await page.locator('#rfq-form').getByLabel('Título da solicitação').fill('Aba antiga');
  await expect(page.locator('.conflict')).toContainText('alterado em outra aba');
  await expect(page.getByRole('button', { name: 'Carregar a versão da outra aba' })).toBeVisible();
});

test('criação sem resposta: reenviar o mesmo conteúdo reabre a RFQ registrada em vez de duplicar', async ({ page }) => {
  await mockSession(page);
  const keys = [];
  // Rota mais recente tem precedência: a primeira criação "cai" depois de gravar.
  await page.route('**/api/finance/rfqs', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.push(route.request().postDataJSON().request_key);
    if (keys.length === 1) return route.abort('connectionreset');
    const replayed = keys[1] === keys[0];
    return route.fulfill({ status: replayed ? 200 : 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: RFQ, replayed, warnings: [] }) });
  });
  await page.goto('/finance/new-rfq.html');
  const form = page.locator('#rfq-form');
  await form.getByLabel('Título da solicitação').fill('Capital de giro sem resposta');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await form.getByLabel('Valor desejado (R$)').fill('500000');
  await form.getByLabel('Finalidade').selectOption('capital_de_giro');
  await form.getByLabel('Prazo desejado (meses)').fill('24');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect(page.getByText(/não foi possível confirmar se a operação foi registrada/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Criar solicitação' })).toBeEnabled();
  await page.getByRole('button', { name: 'Criar solicitação' }).click();
  await expect(page).toHaveURL(new RegExp(`/finance/rfq\\.html\\?id=${RFQ}&created=1`));
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
});

test('o mix de recebimentos que não fecha 100% é avisado antes do envio', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/new-rfq.html');
  const form = page.locator('#rfq-form');
  await form.getByText('Adquirência e meios de pagamento').click();
  await form.getByLabel('Título da solicitação').fill('Adquirência do teste');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await form.getByLabel('Faturamento mensal em cartões (R$)').fill('1200000');
  await form.getByLabel('Percentual débito (%)').fill('80');
  await form.getByLabel('Percentual crédito à vista (%)').fill('60');
  await form.getByLabel('Percentual parcelado (%)').fill('40');
  await expect(page.locator('#share-meter')).toContainText('180%');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('#rfq-review')).toContainText('180%');
  await expect(page.getByRole('button', { name: 'Criar solicitação' })).toBeDisabled();
});

test('a comparação usa tabela fixa no desktop e seletor de pares no celular', async ({ page }, testInfo) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  const mobile = (testInfo.project.use.viewport?.width ?? 1280) < 760;
  await expect(page.locator('#comparison-notice')).toContainText('O Arandu não recomenda instituições.');
  if (mobile) {
    await expect(page.locator('.comparison-wide')).toBeHidden();
    await expect(page.getByLabel('Primeira proposta')).toBeVisible();
    await expect(page.locator('.pair-value.best').first()).toBeVisible();
  } else {
    await expect(page.locator('.compare-mobile')).toBeHidden();
    const rate = page.locator('tr', { has: page.getByRole('rowheader', { name: /Taxa \(% a\.m\.\)/ }) });
    await expect(rate.locator('td.best')).toHaveCount(1);
    await expect(rate.locator('td.best')).toContainText('menor valor informado');
    await expect(page.locator('.matrix-flag')).toContainText('Respondeu à revisão 1');
  }
  await expect(page.locator('#view')).toContainText('não informado');
  const body = (await page.locator('body').innerText()).toLowerCase();
  expect(body).not.toMatch(/melhor proposta|recomendado pelo arandu/);
});

test('busca por teclado e duplicação da demanda preservam o contexto da empresa', async ({ page }) => {
  await mockSession(page, { onSearch: (url) => { expect(url.searchParams.get('organization_id')).toBe(ORG); } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.getByRole('button', { name: /Buscar/ })).toBeVisible();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Buscar no espaço da empresa' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox').fill('credito expansao');
  await expect(dialog.getByRole('option', { name: /Crédito expansão/ }).first()).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Criar nova solicitação com estes dados' }).click();
  await expect(page).toHaveURL(/new-rfq\.html\?clone=/);
  const form = page.locator('#rfq-form');
  await expect(form.getByLabel('Título da solicitação')).toHaveValue(/Nova solicitação/);
  await form.getByRole('button', { name: 'Continuar' }).click();
  await expect(form.getByLabel('Valor desejado (R$)')).toHaveValue('500000');
});

test('app real: console operacional exige login e não é atalho para dados de empresas', async ({ page }) => {
  await page.goto('/finance/ops.html');
  await expect(page.locator('#view')).toContainText('Entre para usar o portal');
  // Sessão de empresa sem papel de operador: o servidor nega e a tela explica.
  await mockSession(page, { onDocuments: (path, request, json) => json({ ok: false, error: 'Sua conta não tem permissão para esta operação nesta organização.', code: 'forbidden' }, 403) });
  await page.goto('/finance/ops.html');
  await expect(page.locator('#view')).toContainText('Acesso restrito a operadores da plataforma');
  await expect(page.locator('#view')).not.toContainText(/Crédito expansão|Banco Um/);
});

test('app real: documento privado sobe por URL assinada, baixa sob demanda e nenhuma URL fica guardada', async ({ page }) => {
  const DOC = '00000000-0000-4000-8000-0000000000d9';
  const uploads = [];
  let available = false;
  const signedUpload = 'https://proj.supabase.co/storage/v1/object/upload/sign/fin-documents/a/b/v1-c?token=up';
  // Como em lib/finance/document-storage.mjs: a URL assinada leva `download=<nome>`
  // e o Storage responde como anexo — o navegador baixa sem sair da página.
  const signedDownload = 'https://proj.supabase.co/storage/v1/object/sign/fin-documents/a/b/v1-c?token=down&download=Balan%C3%A7o%202025.pdf';
  await page.route('https://proj.supabase.co/**', (route) => {
    uploads.push(`${route.request().method()} ${route.request().url()} ${route.request().headers()['content-type']}`);
    const attachment = route.request().method() === 'GET' && new URL(route.request().url()).searchParams.has('download');
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4', headers: attachment ? { 'Content-Disposition': 'attachment; filename="balanco-2025.pdf"' } : {} });
  });
  const calls = await mockSession(page, { onDocuments: (path, request, json) => {
    if (path === 'private-documents' && request.method() === 'GET') {
      return json({ ok: true, rows: available ? [{ id: DOC, organization_id: ORG, buyer_organization_id: ORG, entity_type: 'rfq', entity_id: RFQ, title: 'Balanço 2025', visibility: 'internal', current_version: 1, created_by: 'u2', created_at: '2026-09-26T10:00:00Z',
        versions: [{ document_id: DOC, version: 1, mime_type: 'application/pdf', size_bytes: 8, uploaded_by: 'u2', completed_at: '2026-09-26T10:00:00Z' }] }] : [] });
    }
    if (path === 'private-documents/upload') {
      const body = request.postDataJSON();
      expect(body).toMatchObject({ organization_id: ORG, entity_type: 'rfq', entity_id: RFQ, mime_type: 'application/pdf', size: 8, title: 'Balanço 2025' });
      expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
      return json({ ok: true, document_id: DOC, version: 1, upload_url: signedUpload, expires_in: 120 }, 201);
    }
    if (path === 'private-documents/complete') { available = true; return json({ ok: true, status: 'available' }); }
    if (path === 'private-documents/download') return json({ ok: true, url: signedDownload, version: 1, expires_in: 60 });
    return json({ ok: false }, 404);
  } });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const docs = page.locator('#documentos');
  await expect(docs).toContainText('Nenhum documento anexado');
  await docs.getByText('Anexar documento', { exact: true }).first().click();
  // Tipo fora da lista é recusado antes de qualquer rede.
  await docs.locator('.document-form input[type=file]').setInputFiles({ name: 'macro.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') });
  await expect(docs.locator('.document-status')).toContainText('Tipo de arquivo não aceito');
  await docs.locator('.document-form input[type=file]').setInputFiles({ name: 'Balanço 2025.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await docs.locator('.document-form').getByRole('button', { name: 'Anexar documento' }).click();
  await expect(docs.locator('.document-status')).toContainText('Documento anexado');
  await expect(docs).toContainText('Balanço 2025');
  await expect(docs).toContainText('Rui Tavares');
  expect(uploads[0]).toMatch(/^PUT https:\/\/proj\.supabase\.co\/storage\/v1\/object\/upload\/sign\/.* application\/pdf$/);
  expect(calls).toEqual(expect.arrayContaining(['POST private-documents/upload', 'POST private-documents/complete']));
  // Sem esperar o evento `download` do Playwright: no WebKit ele não dispara para
  // resposta interceptada como anexo. O que importa é o GET assinado e a
  // permanência na solicitação.
  await docs.getByRole('button', { name: /Baixar Balanço 2025/ }).click();
  await expect.poll(() => uploads.some((entry) => entry.startsWith('GET ') && entry.includes('token=down'))).toBe(true);
  // O download não tira a pessoa da solicitação.
  await expect(page).toHaveURL(new RegExp(`/finance/rfq\\.html\\?id=${RFQ}$`));
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/token=|supabase\.co/);
});

test('comparação financeira: filtros, versões, origem e moedas incompatíveis', async ({ page }) => {
  const data = overview();
  const [first, second] = data.rfqs[0].proposals;
  first.version = 2;
  first.terms.valid_until = '2020-01-01';
  first.previous_version = { version: 1, submitted_at: '2026-08-01T10:00:00Z', terms: { ...first.terms, interest_rate_month: 2.5 } };
  second.currency = 'USD';
  second.terms.index = 'cdi';
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await expect(page.locator('.comparison')).toContainText('Moedas diferentes');
  await expect(page.locator('.comparison')).toContainText('Proposta vencida');
  await expect(page.locator('.comparison .best')).toHaveCount(0);
  const wide = page.locator('.comparison-wide');
  const mobile = page.locator('.compare-mobile');
  const surface = await wide.isVisible() ? wide : mobile;
  if (surface === wide) {
    // Cada aviso da coluna em sua linha: "…desde a v1" e "Proposta vencida" não se fundem num texto só.
    const flags = wide.locator('.matrix-provider', { hasText: 'Banco Um' }).locator('.matrix-flag');
    await expect(flags).toHaveCount(2);
    const [a, b] = [await flags.nth(0).boundingBox(), await flags.nth(1).boundingBox()];
    expect(b.y, 'avisos em linhas separadas').toBeGreaterThanOrEqual(a.y + a.height - 1);
  }
  const cell = surface.locator('[data-condition="interest_rate_month"]').first();
  await cell.locator('summary').first().click();
  await expect(cell).toContainText('sem vínculo de evidência por campo');
  await expect(cell).toContainText('não verificado');
  await page.getByLabel('Foco da comparação').selectOption('changed');
  await expect(surface.locator('[data-condition="interest_rate_month"]')).toBeVisible();
  await expect(surface.locator('[data-condition="term_months"]')).toHaveCount(0);
  await page.getByLabel('Versão de Banco Um').selectOption('previous');
  await expect(surface.locator('[data-condition="interest_rate_month"]')).toContainText('2,5%');
  await page.getByLabel('Foco da comparação').selectOption('missing');
  await expect(surface.locator('[data-condition="fees_amount"]')).toContainText('não informado');
  await page.getByLabel('Peso de Taxa (% a.m.)', { exact: true }).focus();
  await page.getByLabel('Peso de Taxa (% a.m.)', { exact: true }).press('End');
  await page.getByRole('button', { name: 'Aplicar meus pesos' }).click();
  await expect(page.locator('#weights-output')).toContainText('bases incompatíveis');
  await expect(page.locator('.score-row')).toHaveCount(0);
  await page.getByLabel('Foco da comparação').focus();
  await expect(page.getByLabel('Foco da comparação')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `reports/financial-visual/comparison-context-${Math.round((await page.viewportSize()).width)}.png`, fullPage: true });
});

test('cenário comum de crédito: cronograma PRICE, SAC e pagamento único, recusa e celular', async ({ page, isMobile }) => {
  // Valores esperados vêm do próprio motor de cronograma, formatados como a interface formata.
  const data = overview();
  const proposals = data.rfqs[0].proposals;
  Object.assign(proposals[0].terms, { amortization: 'price', fees_amount: 0, grace_months: 0 });
  Object.assign(proposals[1].terms, { amortization: 'sac', fees_amount: 0, grace_months: 0 });
  proposals.push(
    { id: 'p3', provider_id: 'x3', provider_name: 'Banco Três', status: 'submitted', version: 1, rfq_revision: 2, submitted_at: '2026-09-08T10:00:00Z',
      terms: { index: 'pre', offered_amount: 500000, interest_rate_month: 1.3, term_months: 24, amortization: 'bullet', fees_amount: 0, grace_months: 0 } },
    { id: 'p4', provider_id: 'x4', provider_name: 'Banco Quatro', status: 'submitted', version: 1, rfq_revision: 2, submitted_at: '2026-09-07T10:00:00Z',
      terms: { index: 'pre', offered_amount: 500000, interest_rate_month: 1.5, term_months: 24, amortization: 'customizada', fees_amount: 0, grace_months: 0 } }
  );
  const price = buildAmortizationSchedule({ system: 'price', principal: 100000, monthlyRatePct: 1.4, termMonths: 12 });
  const sac = buildAmortizationSchedule({ system: 'sac', principal: 100000, monthlyRatePct: 1.2, termMonths: 12 });
  const bullet = buildAmortizationSchedule({ system: 'bullet', principal: 100000, monthlyRatePct: 1.3, termMonths: 12 });
  expect(price.ok && sac.ok && bullet.ok).toBe(true);
  const money = (value) => (Number.isInteger(value) ? BRL0 : BRL).format(value);

  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#common-credit-scenario');
  await panel.locator(':scope > summary').click();
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('textbox', { name: 'Valor (R$)', exact: true }).fill('100000');
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('spinbutton', { name: 'Prazo (meses)', exact: true }).fill('12');
  await panel.getByRole('button', { name: 'Calcular cenário comum' }).click();
  const result = panel.locator('[aria-label="Resultado do Cenário 1"]');
  const row = (name) => result.locator('tr', { hasText: name });

  // Parcelas por sistema: PRICE mostra a parcela; SAC mostra primeira e última; pagamento único, no vencimento.
  await expect(row('Banco Um')).toContainText(money(price.first_installment));
  await expect(row('Banco Dois')).toContainText(`1ª ${money(sac.first_installment)}`);
  await expect(row('Banco Dois')).toContainText(`última ${money(sac.last_installment)}`);
  await expect(row('Banco Três')).toContainText(`${money(bullet.first_installment)} no vencimento`);
  // Amortização customizada é recusada com motivo, sem número.
  await expect(row('Banco Quatro')).toContainText('CUSTOMIZADA');

  // Cronograma: abre com todas as linhas e os valores da primeira e da última parcela.
  await row('Banco Dois').getByText('Ver cronograma').click();
  const schedule = row('Banco Dois').locator('table.data-table tbody tr');
  await expect(schedule).toHaveCount(12);
  await expect(schedule.first()).toContainText(money(sac.rows[0].interest));
  await expect(schedule.last()).toContainText(money(sac.last_installment));
  // Resíduo aparece quando não é zero (SAC de R$ 100 mil em 12 meses).
  await expect(row('Banco Dois')).toContainText(`Resíduo de arredondamento de ${money(sac.residue)} na última amortização`);

  // Celular: sem overflow horizontal e com o cronograma dentro de área rolável.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await expect(row('Banco Dois').locator('.table-scroll')).toHaveCount(1);
});

test('comparação com coleta aberta: diz quantas convidadas responderam, sem tratar ausência como pior', async ({ page }) => {
  const data = overview();
  const rfq = data.rfqs[0];
  rfq.status = 'collecting';
  rfq.proposals = [rfq.proposals[0]];
  rfq.invites = [{ provider_id: 'x1', provider_name: 'Banco Um', status: 'accepted' }, { provider_id: 'x2', provider_name: 'Banco Dois', status: 'accepted' },
    { provider_id: 'x3', provider_name: 'Banco Três', status: 'revoked' }];
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const note = page.locator('#comparison-partial');
  // Convite revogado não conta como "aguardando"; a proposta recebida conta uma vez.
  await expect(note).toContainText('Coleta em andamento: 1 de 2 instituições convidadas enviaram proposta');
  await expect(note).toContainText('com uma só proposta não há comparação lado a lado');
  await expect(page.locator('.comparison')).not.toContainText('Banco Dois');
  await expect(page.locator('.comparison .best')).toHaveCount(0);
  // Avaliação (coleta encerrada) não mostra o aviso.
  rfq.status = 'comparing';
  await page.reload();
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await expect(page.locator('.comparison')).toBeVisible();
  await expect(page.locator('#comparison-partial')).toHaveCount(0);
});

test('leitor: conversa do processo em leitura, sem formulário que o banco recusaria', async ({ page }) => {
  await mockSession(page, { viewerRole: 'viewer' });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Atividade' }).click();
  await expect(page.locator('#comment-readonly')).toContainText('Seu papel lê os comentários deste processo');
  await expect(page.getByLabel('Comentário', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Publicar comentário' })).toHaveCount(0);
});

test('gestão financeira: conversa do processo com formulário', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Atividade' }).click();
  await expect(page.getByLabel('Comentário', { exact: true })).toBeVisible();
  await expect(page.locator('#comment-readonly')).toHaveCount(0);
});

test('configurações: "Seu acesso" diz papel, organização, o que pode e o que fica com outros papéis', async ({ page }) => {
  await mockSession(page, { viewerRole: 'viewer' });
  await page.goto('/finance/settings.html');
  const access = page.locator('#acesso');
  await expect(access).toContainText('Leitura e aprovação em Empresa de teste');
  await expect(access.locator('#access-scope')).toContainText('Aprovar ou pedir alterações quando for aprovador designado');
  await expect(access.locator('#access-scope')).toContainText('Concluir, criar ou atribuir tarefas');
  await expect(access).toContainText('Peça a um administrador');
  // Campo que o papel não altera parece desabilitado (não só para o leitor de tela).
  await page.getByRole('navigation', { name: 'Assuntos de configuração' }).getByRole('link', { name: 'Empresa e equipe' }).click();
  const trade = page.locator('#organization-form input[name=trade_name]');
  await expect(trade).toBeDisabled();
  expect(await trade.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe('rgb(255, 255, 255)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('comparação indisponível recusa cálculo local silencioso e oferece repetição', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/comparison', route => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Acesso não autorizado.' }) }));
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await expect(page.getByText('Comparação indisponível')).toBeVisible();
  await expect(page.locator('.matrix')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
  await page.getByLabel('Peso de Taxa (% a.m.)', { exact: true }).focus();
  await page.getByLabel('Peso de Taxa (% a.m.)', { exact: true }).press('End');
  await page.getByRole('button', { name: 'Aplicar meus pesos' }).click();
  await expect(page.locator('#weights-output')).toContainText('Não foi possível calcular');
  await expect(page.locator('.score-row')).toHaveCount(0);
});

test('menu "Mais ações": teclado completo e Tab para fora fecha o menu', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const trigger = page.getByRole('button', { name: 'Mais ações' });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await trigger.click();
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('propostas recebidas: condições principais na lista, ausência como "não informado" e retirada sinalizada', async ({ page }) => {
  const data = overview();
  data.rfqs[0].proposals[1] = { ...data.rfqs[0].proposals[1], status: 'withdrawn', terms: { offered_amount: 450000 } };
  await mockSession(page, { data });
  await page.goto('/finance/proposals.html');
  const one = page.locator('tr', { hasText: 'Banco Um' });
  await expect(one).toContainText(/R\$\s?500\.000/);
  await expect(one).toContainText('1,4');
  await expect(one).toContainText('24 meses');
  // As respostas de uma solicitação ficam no mesmo quadro, com as condições em colunas e o atalho para comparar.
  const group = page.locator('.proposal-group').first();
  await expect(group.locator('thead th')).toHaveText(['Instituição', 'Valor ofertado', 'Taxa', 'Prazo', 'Enviada', 'Validade', 'Cobertura']);
  await expect(group.getByRole('link', { name: /^Comparar as propostas de/ })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}#comparacao`));
  const two = page.locator('tr', { hasText: 'Banco Dois' });
  await expect(two).toContainText('Retirada');
  await expect(two).toContainText('não informado');
  await expect(two.locator('td.num')).toHaveText([/R\$\s?450\.000/, 'não informado', 'não informado']);
  await expect(one).not.toContainText('após o prazo');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('propostas recebidas: resposta depois do prazo informado aparece como tal', async ({ page }) => {
  const data = overview();
  data.rfqs[0].response_deadline = '2026-09-09';
  await mockSession(page, { data });
  await page.goto('/finance/proposals.html');
  await expect(page.locator('tr', { hasText: 'Banco Um' })).toContainText('após o prazo de resposta');
  await expect(page.locator('tr', { hasText: 'Banco Dois' })).not.toContainText('após o prazo');
});

test('convite aberto: prazo e link acessíveis depois; o encerrado não é oferecido de novo e diz a saída', async ({ page }) => {
  const data = overview(), sent = [];
  data.providers = [['x3', 'Banco Três'], ['x5', 'Banco Cinco'], ['x7', 'Banco Sete']].map(([id, name]) => ({ id, name, kind: 'bank', status: 'active' }));
  Object.assign(data.rfqs[0], { status: 'collecting', response_deadline: '2099-01-10', proposals: [], invites: [
    { id: 'i3', provider_id: 'x3', provider_name: 'Banco Três', status: 'expired' },
    { id: 'i5', provider_id: 'x5', provider_name: 'Banco Cinco', status: 'invited', expires_at: '2099-01-15T15:00:00Z' },
    { id: 'i8', provider_id: 'x8', provider_name: 'Banco Oito', status: 'invited', expires_at: '2099-01-15T15:00:00Z', contact_changed: true }
  ] });
  await mockSession(page, { data });
  await page.route('**/api/finance/invites/send', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true, invitationToken: 'c'.repeat(64), recipient_mode: 'exact_email', outcome: 'replayed' } }); });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const invites = page.locator('#convites'), open = invites.locator('.invite-row', { hasText: 'Banco Cinco' });
  // Botão longo no celular não pode espremer o nome da instituição.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 780 });
  const moved = invites.locator('.invite-row', { hasText: 'Banco Oito' });
  await expect(moved.getByRole('button')).toHaveText('Passar ao contato atual');
  await expect(moved).toContainText('O contato da instituição mudou depois do convite');
  expect(await moved.locator('.person-name').evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(120);
  await page.setViewportSize(size);
  await expect(open).toContainText('Aguardando aceite até 15 de jan de 2099');
  await expect(invites.locator('.invite-row', { hasText: 'Banco Três' })).toContainText('Convite expirou sem aceite');
  await expect(invites.locator('.invite-row', { hasText: 'Banco Três' }).getByRole('button')).toHaveCount(0);
  await expect(invites.getByLabel('Convidar instituição').locator('option')).toHaveText(['Banco Sete · Banco']);
  await expect(invites).toContainText('não pode ser convidado de novo nesta solicitação');
  await expect(invites.getByRole('link', { name: 'registre em Propostas' })).toHaveAttribute('href', '#propostas');
  await open.getByRole('button', { name: 'Ver link: convite de Banco Cinco' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convite já enviado' });
  await expect(dialog).toContainText('nenhum e-mail novo foi enviado');
  await expect(dialog.getByLabel('Link de convite')).toHaveValue(new RegExp(`#token=${'c'.repeat(64)}$`));
  expect(sent).toEqual([{ rfq_id: RFQ, provider_id: 'x5' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('todos os convites fechados sem proposta: o próximo passo é convidar, não esperar', async ({ page }) => {
  const data = overview();
  Object.assign(data.rfqs[0], { status: 'collecting', response_deadline: '2099-01-10', proposals: [], invites: [{ id: 'i3', provider_id: 'x3', provider_name: 'Banco Três', status: 'expired' }] });
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.locator('.next-step-bar');
  await expect(next).toContainText('Convidar outras instituições');
  await expect(next).toContainText('Ninguém mais pode responder pelo portal');
  await expect(next.getByRole('link', { name: 'Ver convites' })).toHaveAttribute('href', '#convites');
});

test('proposta sem dado para as parcelas: a comparação leva à pergunta pronta, que só sai quando a pessoa publica', async ({ page }) => {
  const data = overview(), posts = [];
  Object.assign(data.rfqs[0], { status: 'collecting', response_deadline: '2099-01-10' });
  data.rfqs[0].proposals = data.rfqs[0].proposals.slice(0, 1);
  data.rfqs[0].proposals[0].terms = { institution: 'Banco Um', product_name: 'Giro', offered_amount: 1000000, interest_rate_month: 1.25, term_months: 24, amortization: 'price' };
  await mockSession(page, { data });
  await page.route('**/api/finance/comments**', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, rows: [] } });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, id: 'c1' } });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  // Uma proposta só, sem indexador: a base não foi informada. Não há outra com que ser incompatível.
  const comparison = page.locator('.comparison');
  await expect(comparison).toContainText('Indexador não informado; não dá para saber a base da taxa.');
  await expect(comparison).toContainText('Base não informada');
  await expect(comparison).not.toContainText('Bases incompatíveis');
  await page.locator('#antes-de-comparar').getByRole('link', { name: 'Pedir às instituições o que falta' }).click();
  const question = page.getByRole('textbox', { name: 'Comentário' });
  await expect(question).toHaveValue('Para calcularmos as parcelas, confira se a sua proposta informa: indexador e carência. Se não há carência, informe 0. Se faltar algum dado, envie uma nova versão da proposta.');
  await expect(question).toBeFocused();
  await expect(page.getByRole('radio', { checked: true })).toHaveAttribute('data-visibility', 'provider_visible');
  // O que fica acima carrega depois e empurra a página: a pergunta continua à vista.
  await page.evaluate(() => { const late = document.createElement('div'); late.style.height = '1400px'; document.querySelector('.tabset').before(late); });
  await expect(question).toBeInViewport();
  // Depois do primeiro gesto a rolagem é da pessoa.
  await question.press('End');
  await page.evaluate(() => { const late = document.createElement('div'); late.style.height = '3000px'; document.querySelector('.tabset').before(late); window.scrollTo(0, 0); });
  await page.waitForTimeout(300);
  await expect(question).not.toBeInViewport();
  await expect(page.locator('.composer-help')).toContainText('Todas as instituições convidadas para esta solicitação leem.');
  expect(posts).toHaveLength(0);
  await page.getByRole('button', { name: 'Publicar comentário' }).click();
  await expect(page.getByText('Comentário publicado.')).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ visibility: 'provider_visible', object_id: RFQ, mention_ids: [] });
  expect(posts[0].body).not.toContain('Banco Um');
  // Recarregar depois de publicar não escreve a pergunta de novo.
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Comentário' })).toHaveValue('');
});

test('processo contratado: quem não respondeu deixa de "preparar", e a empresa é lembrada de escrever às instituições, sem envio automático', async ({ page }) => {
  const rfq = { ...overview().rfqs[0], organization_id: ORG, status: 'contracted' }, posts = [];
  const invites = [{ id: 'i1', provider_id: 'x1', provider_name: 'Banco Um', status: 'accepted' }, { id: 'i2', provider_id: 'x3', provider_name: 'Banco Três', status: 'accepted' }, { id: 'i3', provider_id: 'x4', provider_name: 'Banco Quatro', status: 'invited' }];
  let comments = [{ id: 'c0', visibility: 'provider_visible', author_id: 'u1', author_is_provider: false, body: 'Bom dia', created_at: '2026-10-01T12:00:00Z' }];
  await mockSession(page, { data: overview({ rfqs: [], contracts: [] }) });
  await page.route('**/api/finance/rfq/*', (route) => route.fulfill({ json: { ok: true, rfq, invites, proposals: rfq.proposals.slice(0, 1) } }));
  await page.route('**/api/finance/decisions?*', (route) => route.fulfill({ json: { ok: true, rows: [{ id: 'd1', rfq_id: RFQ, proposal_id: 'p1', decided_at: '2026-10-23T12:00:00Z', selected_proposal: { proposal_id: 'p1', version: 1, terms: rfq.proposals[0].terms }, contract: { id: 'k1', decision_id: 'd1', status: 'active' } }] } }));
  await page.route('**/api/finance/comments**', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, rows: comments } });
    posts.push(route.request().postDataJSON());
    comments = [...comments, { id: 'c1', visibility: 'provider_visible', author_id: 'u1', author_is_provider: false, body: posts[0].body, created_at: '2026-10-24T12:00:00Z' }];
    return route.fulfill({ json: { ok: true, id: 'c1' } });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const card = page.locator('#convites');
  await expect(card.locator('.invite-row', { hasText: 'Banco Três' })).toContainText('Aceitou o convite e não enviou proposta');
  await expect(card.locator('.invite-row', { hasText: 'Banco Quatro' })).toContainText('Não aceitou o convite');
  await expect(card).not.toContainText('Preparando');
  const notice = page.getByTestId('closing-notice');
  await expect(notice).toContainText('As instituições não veem a decisão no portal. Nenhuma mensagem foi publicada para elas depois disso.');
  await notice.getByRole('link', { name: 'Escrever às instituições' }).click();
  const text = page.getByRole('textbox', { name: 'Comentário' });
  await expect(text).toHaveValue(/^Este processo foi encerrado\./);
  await expect(page.locator('.composer-help')).toContainText('Todas as instituições convidadas para esta solicitação leem.');
  expect(posts).toHaveLength(0);
  await page.getByRole('button', { name: 'Publicar comentário' }).click();
  await expect(page.getByText('Comentário publicado.')).toBeVisible();
  expect(posts[0]).toMatchObject({ visibility: 'provider_visible', object_id: RFQ });
  expect(posts[0].body).not.toContain('Banco Um');
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(notice).toHaveText('A empresa escreveu às instituições em 24 de out de 2026, depois da decisão.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('convites encerrados aparecem em português e não contam como "ainda sem resposta"', async ({ page }) => {
  const data = overview();
  data.rfqs[0].status = 'collecting';
  data.rfqs[0].invites = [
    { id: 'i1', provider_id: 'x1', provider_name: 'Banco Um', status: 'accepted' },
    { id: 'i3', provider_id: 'x3', provider_name: 'Banco Três', status: 'revoked' },
    { id: 'i4', provider_id: 'x4', provider_name: 'Banco Quatro', status: 'declined' },
    { id: 'i5', provider_id: 'x5', provider_name: 'Banco Cinco', status: 'invited' }
  ];
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const invites = page.locator('#convites');
  await expect(invites.locator('.invite-row', { hasText: 'Banco Três' })).toContainText('Revogado');
  await expect(invites.locator('.invite-row', { hasText: 'Banco Quatro' })).toContainText('Recusou o convite');
  await expect(invites).not.toContainText(/revoked|declined/);
  await page.goto(`/finance/rfq.html?id=${RFQ}#propostas`);
  const waiting = page.locator('.card', { hasText: 'Ainda sem resposta' });
  await expect(waiting).toContainText('Banco Cinco');
  await expect(waiting).not.toContainText('Banco Três');
  await expect(waiting).not.toContainText('Banco Quatro');
  // Coleta encerrada: ninguém mais está preparando resposta, e a lista diz isso.
  data.rfqs[0].status = 'comparing';
  await page.reload();
  const silent = page.locator('.card', { hasText: 'Não responderam' });
  await expect(silent).toContainText('Banco Cinco');
  await expect(silent).toContainText('Não aceitou o convite');
  await expect(silent).not.toContainText(/Banco Três|Banco Quatro/);
  await expect(page.locator('.card', { hasText: 'Ainda sem resposta' })).toHaveCount(0);
});

test('primeiros passos levam a registrar um contrato existente, com o formulário já aberto', async ({ page }) => {
  const data = overview();
  data.rfqs = [];
  await mockSession(page, { data });
  await page.goto('/finance/dashboard.html');
  const steps = page.locator('#buyer-onboarding');
  await steps.getByRole('radio', { name: /Acompanhar um contrato vigente/ }).click();
  await steps.getByRole('link', { name: 'Registre o contrato vigente' }).click();
  await page.waitForURL(/\/finance\/contracts\.html$/);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText(/contrato/i);
  // Intent desconhecido ou malformado não faz nada.
  await page.goto('/finance/contracts.html?acao=%22%5D,body');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('comparação: condição alterada na versão atual mostra o valor anterior e a cobertura de cada proposta', async ({ page }) => {
  const data = overview();
  const [first] = data.rfqs[0].proposals;
  first.version = 2;
  first.previous_version = { version: 1, submitted_at: '2026-08-01T10:00:00Z', terms: { ...first.terms, interest_rate_month: 2.5 } };
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const wide = page.locator('.comparison-wide');
  const surface = await wide.isVisible() ? wide : page.locator('.compare-mobile');
  // A mudança aparece sem precisar do filtro "Alterações de versão".
  await expect(surface.locator('[data-condition="interest_rate_month"]').first()).toContainText('Alterado na v2 · antes: 2,5%');
  await expect(surface.locator('[data-condition="term_months"]').first()).not.toContainText('Alterado');
  await expect(page.locator('.comparison')).toContainText('condições comparáveis informadas');
  if (await wide.isVisible()) await expect(wide.locator('thead')).toContainText('1 condição mudou desde a v1');
  // A marca é informação, não destaque de "melhor": nunca usa a classe de extremo.
  await expect(surface.locator('.changed-mark')).not.toHaveCount(0);
  // Consulta da versão anterior não carrega a marca de alteração.
  await page.getByLabel('Versão de Banco Um').selectOption('previous');
  await expect(surface.locator('[data-condition="interest_rate_month"]').first()).not.toContainText('Alterado na v2');
  // Recorte técnico fica sob demanda, não na primeira leitura.
  await expect(page.getByText('Recorte: até 500 propostas')).toBeHidden();
  await page.getByText('Como ler esta comparação').click();
  await expect(page.getByText(/Recorte: até 500 propostas/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('decisão com versão alterada pelo provedor: nada é registrado, a mudança aparece e exige confirmação', async ({ page }) => {
  const data = overview();
  await mockSession(page, { data });
  // Depois da recusa, a próxima leitura traz a versão 2 do Banco Um.
  let overviews = 0;
  const posts = [];
  await page.route('**/api/finance/overview**', (route) => {
    overviews += 1;
    const next = overview();
    if (posts.length) {
      const proposal = next.rfqs[0].proposals[0];
      proposal.previous_version = { version: 1, submitted_at: '2026-09-10T10:00:00Z', terms: { ...proposal.terms } };
      proposal.version = 2;
      proposal.terms = { ...proposal.terms, interest_rate_month: 1.9 };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(next) });
  });
  await page.route('**/api/finance/decisions', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) });
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'proposal_version_changed', error: 'A instituição enviou uma versão nova desta proposta depois que você abriu a página. Nada foi registrado: confira as condições atualizadas e decida de novo.' }) });
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'd1' }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  await page.getByRole('radio', { name: /Banco Um/ }).check();
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar decisão' }).click();
  await expect.poll(() => overviews).toBeGreaterThan(1);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  const conflict = page.locator('#decision-conflict');
  await expect(conflict).toContainText('mudou para a versão 2');
  await expect(conflict).toContainText('Nada foi registrado');
  await expect(conflict).toContainText('Taxa (% a.m.): 1,4% → 1,9%');
  await expect(page.getByRole('radio', { name: /Banco Um/ })).toBeChecked();
  // Sem confirmar a revisão, a nova tentativa não chega ao servidor.
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posts).toHaveLength(1);
  await page.getByLabel('Revisei as condições da versão 2 e quero seguir com a decisão').check();
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar decisão' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[0].expected_version).toBe(1);
  expect(posts[1]).toMatchObject({ proposal_id: 'p1', expected_version: 2 });
});

test('painel e contratos contam os mesmos dias e nunca mostram o código da categoria', async ({ page }) => {
  const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const data = overview({ contracts: [{ id: '00000000-0000-4000-8000-0000000000c1', organization_id: ORG, provider_id: 'x1', provider_name: 'Banco Garantidor', product: 'guarantee', status: 'active',
    starts_on: day(-60), ends_on: day(300), renewal_notice_days: 120, review_from: day(180), days_to_end: 299, current_version: 1, currency: 'BRL', legal_entity_id: null }] });
  await mockSession(page, { data });
  await page.goto('/finance/dashboard.html#renovacoes');
  const card = page.locator('.mini-row', { hasText: 'Banco Garantidor' });
  await expect(card).toContainText('Garantia');
  await expect(card).toContainText('vence em 300 dias');
  await expect(page.locator('#view')).not.toContainText('guarantee');
  // Concorrência em avaliação: o prazo de resposta já passou de propósito e não é urgência.
  await page.getByRole('tab', { name: /^Concorrências/ }).click();
  await expect(page.locator('.process-row', { hasText: 'Crédito expansão' })).toContainText('coleta encerrada');
  await expect(page.locator('.process-row .process-deadline.urgent')).toHaveCount(0);
  await page.goto('/finance/contracts.html');
  // A página usa o calendário de quem lê, não o days_to_end arredondado da API.
  await expect(page.locator('.contract-card', { hasText: 'Banco Garantidor' }).locator('.contract-days')).toHaveText('vence em 300 dias');
});

for (const [status, warned] of [[503, true], [200, false]]) {
  test(`sair: resposta ${status} do logout ${warned ? 'avisa que o encerramento não foi confirmado' : 'volta ao login sem aviso'}`, async ({ page }) => {
    await mockSession(page);
    await page.route('**/api/auth/logout', (route) => route.fulfill({ status, contentType: 'application/json',
      body: JSON.stringify(status === 200 ? { ok: true, authenticated: false } : { ok: false, code: 'auth_logout_unconfirmed', error: 'A sessão local foi encerrada, mas não foi possível confirmar o encerramento das sessões no serviço de contas.' }) }));
    await page.goto('/finance/dashboard.html');
    // 11.3: dados da aba ligados à conta não sobrevivem à saída, confirmada ou não.
    await page.evaluate(() => { sessionStorage.setItem('arandu.pending-invite', 'a'.repeat(64)); sessionStorage.setItem('arandu-finance-org', 'org-x'); });
    await page.getByRole('button', { name: /^Conta de / }).click();
    await page.getByRole('button', { name: 'Sair' }).click();
    await page.waitForURL(/\/login\.html/);
    expect(await page.evaluate(() => [sessionStorage.getItem('arandu.pending-invite'), sessionStorage.getItem('arandu-finance-org')])).toEqual([null, null]);
    if (warned) await expect(page.getByRole('alert')).toContainText('Não foi possível confirmar o encerramento da sua sessão em outros dispositivos');
    else await expect(page.locator('#logout-unconfirmed')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test('decisão e pedido de aprovação: com mais de uma proposta nada vem marcado; a escolha é explícita', async ({ page }) => {
  await mockSession(page);
  const posts = [];
  await page.route('**/api/finance/decisions', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'd1' }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  // A primeira da lista não é recomendação: nenhuma proposta pré-selecionada.
  await expect(page.getByRole('radio', { name: /Banco Um/ })).not.toBeChecked();
  await expect(page.getByRole('radio', { name: /Banco Dois/ })).not.toBeChecked();
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(page.locator('#decision-form').getByRole('alert')).toHaveText('Escolha a proposta da decisão.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /Banco Um/ })).toBeFocused();
  await page.getByRole('radio', { name: /Banco Dois/ }).check();
  await expect(page.locator('#decision-form').getByRole('alert')).toBeHidden();
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await expect(page.getByRole('dialog')).toContainText('Registrar a escolha de Banco Dois?');
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar decisão' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ proposal_id: 'p2', expected_version: 1 });

  // Pedido de aprovação: mesma regra; sem escolha, nada é enviado.
  let requested = 0;
  await page.route('**/api/finance/approvals/request', (route) => { requested += 1; return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) }); });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  await page.getByRole('tab', { name: /Aprovações/ }).click();
  const form = page.locator('#approval-request');
  await expect(form.getByRole('radio', { name: /Banco Um/ })).not.toBeChecked();
  await expect(form.getByText(/Escolha a proposta para ver quem aprova/)).toBeVisible();
  await form.locator('textarea[name="rationale"]').fill('Contexto para quem aprova.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect(form.getByText('Escolha a proposta que vai para aprovação.')).toBeVisible();
  expect(requested).toBe(0);
  await form.getByRole('radio', { name: /Banco Dois/ }).check();
  await expect(form.getByText('Aprovadores, na ordem em que devem decidir')).toBeVisible();
  await form.getByLabel(/Rui Tavares/).check();
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect.poll(() => requested).toBe(1);
});

test('texto digitado enquanto a tela relê depois de gravar passa para a tela nova, com o cursor no lugar', async ({ page }) => {
  await mockSession(page);
  let hold = null, release = () => {}, reads = 0;
  await page.route('**/api/finance/decisions**', async (route) => {
    if (route.request().method() === 'POST') { hold = new Promise((resolve) => { release = resolve; }); return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'd1' }) }); }
    if (hold) { reads += 1; await hold; }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  await page.getByRole('radio', { name: /Banco Dois/ }).check();
  await page.getByRole('button', { name: 'Registrar decisão' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Registrar decisão' }).click();
  await expect.poll(() => reads).toBeGreaterThan(0);
  // A releitura ainda não voltou e a pessoa já está em outra aba, escrevendo.
  await page.getByRole('tab', { name: /Aprovações/ }).click();
  const form = page.locator('#approval-request');
  await form.getByRole('radio', { name: /Banco Dois/ }).check();
  await form.locator('textarea[name="rationale"]').fill('Contexto para quem aprova.');
  await form.evaluate((node) => { node.dataset.old = 'sim'; });
  release();
  await expect(page.locator('#approval-request[data-old]')).toHaveCount(0);
  await expect(form.locator('textarea[name="rationale"]')).toHaveValue('Contexto para quem aprova.');
  await expect(form.locator('textarea[name="rationale"]')).toBeFocused();
  await expect(form.getByRole('radio', { name: /Banco Dois/ })).toBeChecked();
  await expect(form.getByText('Aprovadores, na ordem em que devem decidir')).toBeVisible();
});

test('painel sem contrato: o cartão leva a registrar o contrato existente, mesmo depois da primeira solicitação', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/dashboard.html');
  // Com solicitação criada, os primeiros passos somem; o caminho de primeiro valor não pode sumir junto.
  await expect(page.locator('#buyer-onboarding')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Contratos' }).click();
  const card = page.locator('.card', { hasText: 'Nenhum contrato vigente' });
  await expect(card).not.toContainText('depois de uma decisão');
  await card.getByRole('link', { name: 'Registrar contrato existente' }).click();
  await page.waitForURL(/\/finance\/contracts\.html$/);
  await expect(page.getByRole('dialog', { name: 'Registrar contrato existente' })).toBeVisible();
});

test('leitor não recebe o atalho de registrar contrato no painel', async ({ page }) => {
  await mockSession(page, { viewerRole: 'viewer' });
  await page.goto('/finance/dashboard.html#renovacoes');
  await expect(page.locator('.card', { hasText: 'Nenhum contrato vigente' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Registrar contrato existente' })).toHaveCount(0);
});

// ------------------------------------------- falhas previsíveis na governança e no transporte
test('governança que não carregou: a solicitação em avaliação não oferece decidir nem afirma "sem aprovação"', async ({ page }) => {
  await mockSession(page);
  // Aprovações recusadas por limite (429) e política fora do ar (503): nenhuma das duas é "vazio".
  let failing = true;
  await page.route('**/api/finance/approvals**', (route) => failing
    ? route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' }) })
    : route.fallback());
  await page.route('**/api/finance/approval-policy**', (route) => failing
    ? route.fulfill({ status: 503, contentType: 'text/html', body: '<html>indisponível</html>' })
    : route.fallback());
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Indisponível até recarregar');
  await expect(page.locator('.governance-gap')).toHaveCount(1);
  const notice = page.locator('.governance-gap');
  await expect(notice).toContainText('Não conseguimos carregar a política de aprovação e as aprovações desta solicitação');
  await expect(notice).toContainText('Nada foi alterado');
  await expect(page.locator('#decision-form')).toHaveCount(0);
  await expect(page.locator('.page-actions, .header-actions').getByRole('link', { name: 'Registrar decisão' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Visão geral' }).click();
  await expect(page.getByRole('region', { name: 'Próximo passo' })).toContainText('Recarregue antes de seguir');
  // Quando a leitura volta, o fluxo normal reaparece sem recarregar a página inteira.
  failing = false;
  await page.locator('.governance-gap').first().getByRole('button', { name: 'Recarregar' }).click();
  // O aviso só sai quando a tela relida entra: um clique entre as duas cairia na aba que está sendo trocada.
  await expect(page.locator('.governance-gap')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Decisão' }).click();
  await expect(page.locator('#decision-form')).toBeVisible();
});

test('aprovações que não carregaram não viram fila vazia no painel nem caixa vazia na lista', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/approvals**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Falha temporária.', requestId: 'a1b2c3d4-0000-4000-8000-000000000000' }) }));
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  await expect(attention.getByRole('alert').filter({ hasText: 'aprovações' })).toContainText('Não conseguimos carregar as aprovações agora');
  await expect(attention).not.toContainText('Nenhum passo espera você');
  await page.goto('/finance/approvals.html');
  const error = page.locator('#view').getByRole('alert');
  await expect(error).toContainText('Não foi possível carregar as aprovações');
  // Referência curta para o suporte; o identificador inteiro não aparece.
  await expect(error).toContainText('Referência para o suporte: A1B2C3D4.');
  await expect(page.locator('#view')).not.toContainText('a1b2c3d4-0000');
  await expect(page.locator('#view')).not.toContainText('Nada aguardando');
});

test('429 com Retry-After: a tela diz quanto esperar e só libera "Tentar novamente" depois', async ({ page }) => {
  await page.clock.install();
  await mockSession(page);
  let limited = true;
  let hits = 0;
  await page.route('**/api/finance/overview**', (route) => {
    hits += 1;
    return limited
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '20' }, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' }) })
      : route.fallback();
  });
  await page.goto('/finance/dashboard.html');
  const error = page.locator('#view').getByRole('alert');
  await expect(error).toContainText('Tente de novo em 20 segundos.');
  const retry = error.getByRole('button', { name: 'Tentar novamente' });
  await expect(retry).toBeDisabled();
  const before = hits;
  await page.clock.runFor(10_000);
  await expect(retry).toBeDisabled();
  expect(hits).toBe(before);
  limited = false;
  await page.clock.runFor(11_000);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.locator('#precisa-de-voce')).toBeVisible();
});

test('sessão expirada ao enviar: nada é dado como feito, o formulário fica e há caminho para entrar de novo', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/comments**', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Sessão inválida.' }) })
    : route.fallback());
  await page.goto(`/finance/rfq.html?id=${RFQ}#atividade`);
  await page.getByRole('tab', { name: 'Atividade' }).click();
  const box = page.getByRole('tabpanel').locator('textarea').first();
  await box.fill('Pedir ao Banco Um a minuta da cédula.');
  await page.getByRole('tabpanel').getByRole('button', { name: 'Publicar comentário' }).click();
  const alert = page.getByRole('tabpanel').locator('.field-error, [role=alert]').filter({ hasText: 'Sua sessão expirou' }).first();
  await expect(alert).toContainText('Sua sessão expirou e nada foi registrado');
  const login = alert.getByRole('link', { name: 'Entrar em outra aba' });
  await expect(login).toHaveAttribute('target', '_blank');
  await expect(login).toHaveAttribute('href', `/login.html?next=${encodeURIComponent(`/finance/rfq.html?id=${RFQ}`)}`);
  await expect(box).toHaveValue('Pedir ao Banco Um a minuta da cédula.');
});

test('membros que não carregam não viram "seu papel não permite": a tela diz que não carregou', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/members**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Serviço temporariamente indisponível.' }) }));
  await page.goto('/finance/tasks.html');
  await expect(page.locator('#view').getByRole('alert')).toContainText('Serviço temporariamente indisponível');
  await expect(page.locator('#view').getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
  await expect(page.locator('#view')).not.toContainText('Seu papel');
});

test('propostas recebidas: validade de processo encerrado é histórica (com ano, sem alarme) e "1 dia" no singular', async ({ page }) => {
  const data = overview();
  data.rfqs.push({ id: '00000000-0000-4000-8000-0000000000b2', title: 'Adquirência encerrada', product: 'acquiring', status: 'contracted', revision: 1, response_deadline: '2024-08-01',
    demand: {}, invites_count: 1, owner_id: 'u1', created_at: '2024-07-01T10:00:00Z',
    proposals: [{ id: 'p9', provider_id: 'x9', provider_name: 'Lumina Teste', status: 'submitted', version: 1, rfq_revision: 1, submitted_at: '2024-08-10T10:00:00Z',
      terms: { mdr_debit: 0.89, mdr_credit_cash: 1.99, settlement_days: 1, valid_until: '2024-09-06' } }] });
  data.rfqs[0].proposals[0].terms.valid_until = '2020-01-01';
  await mockSession(page, { data });
  await page.goto('/finance/proposals.html');
  const closed = page.locator('tr', { hasText: 'Lumina Teste' });
  await expect(closed.locator('td[data-label="Prazo de liquidação"]')).toHaveText('1 dia');
  const validity = closed.locator('td[data-label="Validade"]');
  await expect(validity).toContainText('06 de set de 2024');
  await expect(validity).toContainText('expirou');
  await expect(validity).not.toHaveClass(/urgent/);
  // Processo ainda em avaliação: a validade vencida continua sendo alerta.
  const live = page.locator('tr', { hasText: 'Banco Um' }).locator('td[data-label="Validade"]');
  await expect(live).toContainText('vencida');
  await expect(live).toHaveClass(/urgent/);
});

test('solicitações: prazo não quebra em duas linhas e o nome do responsável aparece inteiro no desktop', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'layout de tabela só no desktop');
  // Condições da Demo real: títulos longos competem com as colunas curtas (1440 px).
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = overview().rfqs[0];
  await mockSession(page, { data: overview({ rfqs: [
    { ...base, owner_name: 'Juliana Ramos', title: 'Capital de giro sazonal — safra de inverno (R$ 5 milhões / 12 meses)' },
    { ...base, id: '00000000-0000-4000-8000-0000000000b3', owner_name: 'Juliana Ramos', title: 'Adquirência — revisão de MDR e antecipação (R$ 12 milhões/mês)' }
  ] }) });
  await page.goto('/finance/rfqs.html');
  const date = page.locator('.rfq-table .date-cell > span').first();
  const box = await date.boundingBox();
  const lineHeight = await date.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight) || 20);
  expect(box.height).toBeLessThan(lineHeight * 1.5);
  const name = page.locator('.rfq-table .person-name').first();
  expect(await name.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test('solicitações no celular: filtros ocupam a linha e o rótulo não é cortado', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'só celular');
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page);
  await page.goto('/finance/rfqs.html');
  for (const select of await page.locator('.toolbar select').all()) {
    const fits = await select.evaluate((node) => {
      const probe = document.createElement('span');
      probe.style.cssText = `font:${getComputedStyle(node).font};position:absolute;visibility:hidden;white-space:nowrap`;
      probe.textContent = node.selectedOptions[0].text;
      document.body.append(probe);
      const ok = probe.offsetWidth + 40 <= node.clientWidth;
      probe.remove();
      return ok;
    });
    expect(fits).toBe(true);
  }
});

test('contrato nascido de decisão leva ao processo e à decisão de origem; ?id= destaca o contrato', async ({ page }) => {
  // A API devolve decision_id no contrato (não rfq_id); a solicitação traz decision_id.
  const contract = { id: '00000000-0000-4000-8000-0000000000c1', decision_id: '00000000-0000-4000-8000-0000000000d1', provider_id: 'x1', provider_name: 'Banco Um', product: 'credit',
    status: 'active', starts_on: '2026-01-10', ends_on: '2028-01-10', renewal_notice_days: 60, review_from: '2027-11-11', origin: 'sourcing' };
  const imported = { ...contract, id: '00000000-0000-4000-8000-0000000000c2', decision_id: null, origin: 'imported', title: 'Fiança da sede', provider_name: 'Banco Dois', product: 'guarantee' };
  const base = overview().rfqs[0];
  await mockSession(page, { data: overview({ contracts: [contract, imported], rfqs: [{ ...base, status: 'contracted', decision_id: contract.decision_id }] }) });
  await page.goto(`/finance/contracts.html?id=${contract.id}`);
  const card = page.locator(`#contract-${contract.id}`);
  await expect(card).toHaveClass(/highlighted/);
  await expect(card.locator('.contract-kicker')).toContainText('Crédito expansão');
  await expect(card.getByRole('link', { name: 'Ver processo e decisão de origem' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}#decisao$`));
  // Contrato da carteira existente não inventa origem.
  await expect(page.locator(`#contract-${imported.id}`).getByRole('link', { name: /decisão de origem/ })).toHaveCount(0);
});

test('painel: acompanhamento em abas, trabalho antes de indicador; valor só é lido quando a aba abre', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page);
  let reads = 0;
  await page.route('**/api/finance/executive**', (route) => { reads += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, cards: [{ title: 'Valor de procurement', lines: ['Sem registros de valor no período.'], note: 'Cobertura 0/0.', links: [] }] }) }); });
  await page.goto('/finance/dashboard.html');
  await expect(page.getByRole('tablist', { name: 'Acompanhamento' }).getByRole('tab')).toHaveText([/^Concorrências/, /^Contratos/, /^Tarefas/, 'Valor']);
  await expect(page.getByRole('heading', { name: 'Concorrências em andamento' })).toBeVisible();
  expect(reads).toBe(0);
  await page.getByRole('tab', { name: /^Contratos/ }).click();
  await expect(page.getByRole('heading', { name: 'Contratos e renovações' })).toBeVisible();
  // A aba fica no endereço: recarregar ou voltar de outra página reabre onde a pessoa estava.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Contratos e renovações' })).toBeVisible();
  await page.getByRole('tab', { name: 'Valor' }).click();
  await expect(page.locator('#value-intelligence')).toContainText('Sem registros de valor no período.');
  expect(reads).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('painel: até cinco pendências à vista, sem tarefas soterrando processos, o restante sob demanda; atividade só é buscada ao abrir', async ({ page }) => {
  const data = overview();
  data.tasks = Array.from({ length: 7 }, (_, index) => ({ id: `late-${index}`, title: `Tarefa atrasada ${index + 1}`, status: 'open', due_on: '2020-01-0' + (index + 1) }));
  const events = [];
  page.on('request', (request) => { if (/\/api\/finance\/events/.test(request.url())) events.push(request.url()); });
  await mockSession(page, { data });
  await page.goto('/finance/dashboard.html');
  const attention = page.locator('#precisa-de-voce');
  await expect(attention).toContainText('8 itens pedem ação');
  // Sete tarefas vencidas não escondem o passo do processo: só três entram à vista.
  await expect(attention.locator('.action-row:visible')).toHaveCount(4);
  await expect(attention.locator('.action-row:visible', { hasText: 'Avaliar propostas' })).toHaveCount(1);
  const more = attention.getByText('Mostrar mais 4 pendências');
  await more.click();
  await expect(attention.locator('.action-row:visible')).toHaveCount(8);
  // Nada some: a contagem por etapa e o histórico continuam a um clique.
  await expect(page.locator('.pipeline')).toBeHidden();
  await page.getByText('Ver solicitações por etapa').click();
  await expect(page.locator('.pipeline')).toBeVisible();
  expect(events).toEqual([]);
  await page.getByText('Atividade recente da empresa').click();
  await expect.poll(() => events.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('solicitação: próximo passo visível em qualquer aba, com atalho e quem age; comparação abre com resumo factual', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#atividade`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toBeVisible();
  await expect(next).toContainText('Você pode agir nesta etapa.');
  await next.getByRole('link', { name: 'Ver comparação' }).click();
  await expect(page.getByRole('tab', { name: /Comparação/ })).toHaveAttribute('aria-selected', 'true');
  const summary = page.getByRole('list', { name: 'Resumo da comparação' });
  await expect(summary).toContainText('2 propostas na versão atual');
  await expect(summary).toContainText(/condições comparáveis com valores diferentes/);
  await expect(page.locator('#view')).not.toContainText(/melhor proposta|recomendad/i);
  // Uma só região de próximo passo: o cartão lateral da Visão geral saiu.
  await page.getByRole('tab', { name: 'Visão geral' }).click();
  await expect(page.getByRole('region', { name: 'Próximo passo' })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('solicitação para leitor: próximo passo diz quem age e não oferece ação de gestão', async ({ page }) => {
  await mockSession(page, { viewerRole: 'viewer' });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const next = page.getByRole('region', { name: 'Próximo passo' });
  await expect(next).toContainText('Ação de quem gerencia a solicitação; você acompanha.');
  await expect(page.getByRole('button', { name: 'Encerrar coleta e avaliar' })).toHaveCount(0);
});

test('instituições: a coluna de verificação cabe no desktop e as contagens usam singular/plural', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'tabela só no desktop');
  await page.setViewportSize({ width: 1440, height: 900 });
  const providers = [{ id: 'x1', name: 'Banco Um', kind: 'bank', region: 'Nacional — São Paulo (SP)', website: 'https://bancoum.example' },
    { id: 'x2', name: 'Banco Dois', kind: 'bank', region: 'Nacional — Belo Horizonte (MG)', website: 'https://bancodois.example' }];
  const base = overview().rfqs[0];
  await mockSession(page, { data: overview({ providers, rfqs: [{ ...base, proposals: [base.proposals[0]], invites: [{ provider_id: 'x1', status: 'accepted', provider_name: 'Banco Um' }, { provider_id: 'x2', status: 'invited', provider_name: 'Banco Dois' }] }] }) });
  await page.goto('/finance/providers.html');
  const table = page.locator('.provider-table');
  await expect(table.getByRole('columnheader', { name: 'Verificação' })).toBeVisible();
  const scroller = table.locator('xpath=..');
  expect(await scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator('#provider-x2')).toContainText('1 convite · 0 propostas');
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.locator('#convites')).toContainText('2 convidados · 1 respondeu');
});

test('Demo canônica: o selo do ambiente vem com "Trocar persona" para a entrada por persona; fora da Demo, nada', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/organizations', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, environment: 'demo', rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Empresa de teste' }] }) }));
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#environment-chip')).toBeVisible();
  const change = page.getByRole('link', { name: 'Trocar persona da demonstração' });
  await expect(change).toHaveAttribute('href', '/login.html#demonstracao');
  const box = await change.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(page.viewportSize().width < 760 ? 40 : 32);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockSession(page);
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('#persona-switch')).toHaveCount(0);
});

test('link aberto sem sessão: "Entrar na conta" leva de volta ao mesmo registro', async ({ page }) => {
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const login = page.locator('#view').getByRole('link', { name: 'Entrar na conta' });
  await expect(login).toHaveAttribute('href', `/login.html?next=${encodeURIComponent(`/finance/rfq.html?id=${RFQ}`)}`);
});

test('site público no celular: "Entrar" inteiro no cabeçalho, sem botão cortado', async ({ page }) => {
  for (const path of ['/', '/login.html', '/produto.html']) {
    await page.goto(path);
    const box = await page.locator('.public-header .nav-cta').boundingBox();
    const width = page.viewportSize().width;
    expect(box, path).not.toBeNull();
    expect(box.x, path).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${path}: "Entrar" cabe na tela`).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(1);
  }
});

// Continuidade do processo: UI real, API fictícia interceptada; não é prova canônica.
test('lifecycle: RFQ fora do resumo abre decisão e contrato reais do processo', async ({page}, info) => {
  const rfq={...overview().rfqs[0],organization_id:ORG,status:'contracted'};
  await mockSession(page,{data:overview({rfqs:[],contracts:[]})});
  const urls=[];
  await page.route('**/api/finance/rfq/*',route=>route.fulfill({json:{ok:true,rfq,invites:[],proposals:rfq.proposals}}));
  await page.route('**/api/finance/decisions?*',route=>{urls.push(route.request().url());return route.fulfill({json:{ok:true,rows:[{id:'decision-old',rfq_id:RFQ,proposal_id:'p1',decided_at:'2026-10-23T12:00:00Z',selected_proposal:{proposal_id:'p1',version:1,terms:rfq.proposals[0].terms},contract:{id:'contract-old',decision_id:'decision-old',starts_on:'2026-10-23',ends_on:'2029-10-23',renewal_notice_days:60}}]}});});
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await page.waitForLoadState('networkidle');
  if(process.env.PROCUREMENT_CAPTURE){await mkdir('reports',{recursive:true});await page.screenshot({path:`reports/procurement-${process.env.PROCUREMENT_CAPTURE}-${info.project.name}.png`,fullPage:true});}
  await expect(page.getByRole('heading',{level:1})).toHaveText(rfq.title);
  await expect(page.locator('#decisao-registrada')).toContainText('Condições preservadas no momento da decisão · proposta v1');
  await expect(page.getByRole('link',{name:'Abrir ciclo de vida do contrato'})).toHaveAttribute('href','/finance/contracts.html?abrir=contrato#contract-contract-old');
  await expect(page.getByRole('link',{name:'Ver o que a negociação mudou no custo'})).toHaveCount(0); // proposta v1: não houve negociação
  await expect(page.locator('#contract-form')).toHaveCount(0);
  expect(new URL(urls[0]).searchParams.get('rfq_id')).toBe(RFQ);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('lifecycle: registro incerto preserva formulário e encontra contrato sem segundo POST',async({page})=>{
  // Outra pessoa concluiu a decisão v2 depois da leitura do resumo v1.
  // A proposta não é revisada depois da decisão: o resumo é que ficou antigo.
  const rfq={...overview().rfqs[0],status:'comparing'};
  await mockSession(page,{data:overview({rfqs:[rfq]})});
  let posts=0, registered=false;
  const decision={id:'decision-now',rfq_id:RFQ,proposal_id:'p1',selected_proposal:{proposal_id:'p1',version:2,terms:{interest_rate_month:0.8,term_months:36}}};
  await page.route('**/api/finance/decisions?*',route=>route.fulfill({json:{ok:true,rows:[{...decision,contract:registered?{id:'00000000-0000-4000-8000-0000000000c1',decision_id:decision.id}:null}]}}));
  await page.route('**/api/finance/contracts',route=>{posts++;registered=true;return route.fulfill({status:503,json:{ok:false,error:'Resposta interrompida.'}});});
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  const form=page.locator('#contract-form');
  await expect(form).toBeVisible();
  await expect(page.locator('.lifecycle-step[aria-current=step]')).toContainText('Decisão');
  await expect(form.getByLabel('Resumo do custo')).toHaveValue(/0,8.*36 meses/);
  await form.getByLabel('Condições principais').fill('Conferido pela equipe financeira');
  await form.getByLabel(/^Aviso prévio/).fill('60');
  await form.getByRole('button',{name:'Registrar contrato',exact:true}).click();
  await expect(form).toContainText('A resposta não confirmou o registro');
  await expect(form.getByLabel('Condições principais')).toHaveValue('Conferido pela equipe financeira');
  await expect(form.getByRole('button',{name:'Registrar contrato',exact:true})).toBeDisabled();
  await form.getByRole('button',{name:'Conferir registro do contrato'}).click();
  await expect(form).toContainText('Contrato localizado');
  await expect(form.getByRole('link',{name:'Abrir ciclo de vida do contrato'})).toBeVisible();
  expect(posts).toBe(1);
});

test('lifecycle: falha de decisão contextual bloqueia novo contrato e decisão',async({page})=>{
  await mockSession(page,{data:overview({rfqs:[{...overview().rfqs[0],status:'decided'}]})});
  await page.route('**/api/finance/decisions?*',route=>route.fulfill({status:503,json:{ok:false,error:'Indisponível'}}));
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  await expect(page.locator('.governance-gap')).toBeVisible();
  await expect(page.locator('#contract-form, #decision-form')).toHaveCount(0);
});

test('lifecycle: RFQ oculta não abre contexto de outra organização',async({page})=>{
  await mockSession(page,{data:overview({rfqs:[]})});
  await page.route('**/api/finance/rfq/*',route=>route.fulfill({status:404,json:{ok:false,error:'Não encontrada'}}));
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.getByText('Solicitação não encontrada',{exact:true})).toBeVisible();
  await expect(page.locator('#decision-form, #contract-form')).toHaveCount(0);
});

test('lifecycle: contrato da decisão não presume aviso prévio nem guarda erro já corrigido',async({page})=>{
  const rfq={...overview().rfqs[0],status:'comparing'};
  await mockSession(page,{data:overview({rfqs:[rfq]})});
  const bodies=[];
  const decision={id:'decision-now',rfq_id:RFQ,proposal_id:'p1',selected_proposal:{proposal_id:'p1',version:2,terms:{interest_rate_month:0.8,term_months:36}}};
  await page.route('**/api/finance/decisions?*',route=>route.fulfill({json:{ok:true,rows:[{...decision,contract:null}]}}));
  await page.route('**/api/finance/contracts',route=>{bodies.push(route.request().postDataJSON());return route.fulfill({status:201,json:{ok:true,id:'00000000-0000-4000-8000-0000000000c1'}});});
  await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
  const form=page.locator('#contract-form');
  const notice=form.getByLabel(/^Aviso prévio/);
  await expect(notice).toHaveValue('');
  // Fim sugerido pelo prazo declarado na proposta, em meses de calendário, com a origem dita.
  const starts=await form.getByLabel('Início da vigência').inputValue();
  const [y,m,d]=starts.split('-').map(Number);
  const target=new Date(Date.UTC(y,m-1+36,1));target.setUTCDate(Math.min(d,new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate()));
  await expect(form.getByLabel('Fim da vigência')).toHaveValue(target.toISOString().slice(0,10));
  await expect(form).toContainText('Sugerido pelo prazo de 36 meses da proposta escolhida');
  // O fim sugerido acompanha o início; depois que a pessoa escreve outro, fica o dela.
  await form.getByLabel('Início da vigência').fill('2027-01-31');
  await expect(form.getByLabel('Fim da vigência')).toHaveValue('2030-01-31');
  await form.getByLabel('Fim da vigência').fill('2029-06-30');
  await form.getByLabel('Início da vigência').fill('2027-02-10');
  await expect(form.getByLabel('Fim da vigência')).toHaveValue('2029-06-30');
  await form.getByRole('button',{name:'Registrar contrato',exact:true}).click();
  await expect(form).toContainText('Informe o aviso prévio em dias');
  await expect(notice).toBeFocused();
  await notice.fill('2.5');
  await form.getByRole('button',{name:'Registrar contrato',exact:true}).click();
  await expect(form).toContainText('Use um número inteiro de dias');
  expect(bodies).toHaveLength(0);
  await notice.fill('0');
  await form.getByRole('button',{name:'Registrar contrato',exact:true}).click();
  await expect(page.getByText('Contrato registrado. Os marcos de renovação já estão no calendário.')).toBeVisible();
  // Crédito: o passo seguinte (levar a dívida para a carteira) está nesta solicitação, então a pessoa fica nela.
  await expect(page).toHaveURL(/rfq\.html\?id=/);
  expect(bodies).toHaveLength(1);
  expect(bodies[0].renewal_notice_days).toBe(0);
});

test('convite sem confirmação não é reenviado às cegas: cada envio cria um convite novo',async({page})=>{
  const rfq={...overview().rfqs[0],status:'collecting',proposals:[],invites:[]};
  await mockSession(page,{data:overview({rfqs:[rfq],providers:[{id:'x3',name:'Banco Três',kind:'bank',status:'active'}]})});
  let sends=0, mode='drop';
  await page.route('**/api/finance/invites/send',route=>{sends++;return mode==='drop'?route.abort('connectionreset'):route.fulfill({status:400,json:{ok:false,error:'Instituição inválida.'}});});
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const submit=page.getByRole('button',{name:'Convidar',exact:true});
  await submit.click();
  await expect(page.getByText(/Não foi possível confirmar o convite para Banco Três/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Atualizar e conferir'})).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(sends).toBe(1);
  // Recusa definitiva (4xx) não criou nada: o envio volta a ficar disponível.
  await page.reload(); mode='reject';
  await page.getByRole('button',{name:'Convidar',exact:true}).click();
  await expect(page.getByText('Instituição inválida.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Convidar',exact:true})).toBeEnabled();
  expect(sends).toBe(2);
});

test('lifecycle: fotografia ausente não preenche contrato com condições atuais',async({page})=>{
 await mockSession(page,{data:overview({rfqs:[{...overview().rfqs[0],status:'decided'}]})});
 await page.route('**/api/finance/decisions?*',route=>route.fulfill({json:{ok:true,rows:[{id:'d',rfq_id:RFQ,proposal_id:'p1',selected_proposal:null,contract:null}]}}));
 await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
 await expect(page.getByText('Condições da decisão indisponíveis',{exact:true})).toBeVisible();
 await expect(page.locator('#contract-form')).toHaveCount(0);
});

test('lifecycle: falha temporária no detalhe permite tentar novamente',async({page})=>{
 await mockSession(page,{data:overview({rfqs:[]})});
 let failing=true;
 const rfq={...overview().rfqs[0],organization_id:ORG};
 await page.route('**/api/finance/rfq/*',route=>route.fulfill(failing?{status:503,json:{ok:false,error:'Temporariamente indisponível'}}:{json:{ok:true,rfq,proposals:rfq.proposals,invites:[]}}));
 await page.goto(`/finance/rfq.html?id=${RFQ}`);
 await expect(page.getByRole('button',{name:'Tentar novamente'})).toBeVisible();
 failing=false;
 await page.getByRole('button',{name:'Tentar novamente'}).click();
 await expect(page.getByRole('heading',{level:1})).toHaveText(rfq.title);
});

test('lifecycle: conferência incerta não libera reenvio nem perde dados',async({page})=>{
 await mockSession(page,{data:overview({rfqs:[{...overview().rfqs[0],status:'decided'}]})});
 let failedRead=false, reads=0, posts=0;
 await page.route('**/api/finance/decisions?*',route=>{
  reads++;
  return route.fulfill(failedRead?{status:503,json:{ok:false,error:'Conferência indisponível'}}:{json:{ok:true,rows:[{id:'d',rfq_id:RFQ,proposal_id:'p1',contract:null,selected_proposal:{proposal_id:'p1',version:1,terms:{term_months:24}}}]}});
 });
 await page.route('**/api/finance/contracts',route=>{posts++;return route.fulfill({json:{ok:true}});});
 await page.goto(`/finance/rfq.html?id=${RFQ}#decisao`);
 const form=page.locator('#contract-form');
 await form.getByLabel('Condições principais').fill('Preservar estas condições');
 await form.getByLabel(/^Aviso prévio/).fill('30');
 await form.getByRole('button',{name:'Registrar contrato',exact:true}).click();
 await form.getByRole('button',{name:'Conferir registro do contrato'}).click();
 await expect(form).toContainText('O contrato ainda não foi localizado');
 failedRead=true;
 await form.getByRole('button',{name:'Conferir registro do contrato'}).click();
 await expect(form.getByRole('alert')).toBeVisible();
 await expect(form.getByRole('button',{name:'Conferir registro do contrato'})).toBeEnabled();
 await expect(form.getByRole('button',{name:'Registrar contrato',exact:true})).toBeDisabled();
 await expect(form.getByLabel('Condições principais')).toHaveValue('Preservar estas condições');
 expect(posts).toBe(1);expect(reads).toBe(3);
});

test('buyer-first: organização vazia começa pelo que já existe; acompanhar só aparece com contrato registrado', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: [], contracts: [] }) });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  let panel = page.getByRole('dialog', { name: 'O que você precisa fazer?' });
  await expect(panel.locator('.intent-group-title').first()).toHaveText('Registrar o que já existe');
  await expect(panel.getByText(/Nenhuma instituição precisa ter conta no Arandu/)).toBeVisible();
  for (const name of [/Acompanhar vencimentos/, /Revisar condições de um contrato/, /Renovar ou renegociar/]) await expect(panel.getByRole('link', { name })).toHaveCount(0);
  await mockSession(page, { data: overview({ contracts: [{ id: 'c1', provider_id: 'x1', provider_name: 'Banco Um', status: 'active', product: 'credit', starts_on: '2026-01-01', ends_on: '2027-01-01', renewal_notice_days: 60 }] }) });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  panel = page.getByRole('dialog', { name: 'O que você precisa fazer?' });
  await expect(panel.getByRole('link', { name: /Acompanhar vencimentos e próximas ações/ })).toHaveAttribute('href', /tasks\.html$/);
  await expect(panel.getByRole('link', { name: /Revisar condições de um contrato/ })).toHaveAttribute('href', /contracts\.html$/);
});

// Arandu 9.1 — lista de solicitações sobre GET rfqs?paged=1 (API SIMULADA com
// o formato do contrato v1.1; a leitura real é provada na integração do Codex).
function manyRfqs(n) {
  const base = overview().rfqs[0];
  return Array.from({ length: n }, (_, i) => ({ ...base, id: `00000000-0000-4000-8000-${String(1000 + i).padStart(12, '0')}`, title: `Solicitação ${String(i + 1).padStart(2, '0')}`, product: i % 3 ? 'credit' : 'acquiring', proposals: [] }));
}
async function rfqRequests(page) {
  const seen = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/api/finance/rfqs' && r.method() === 'GET') seen.push(u.searchParams); });
  return seen;
}

test('solicitações paginadas: carrega mais pelo cursor e nunca chama a página de carteira completa', async ({ page }) => {
  const rows = manyRfqs(30);
  await mockSession(page, { data: overview({ rfqs: rows }) });
  const seen = await rfqRequests(page);
  await page.goto('/finance/rfqs.html');
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await expect(page.locator('.result-count')).toHaveText('25 de 25 carregadas · há mais neste filtro');
  expect(seen[0].get('paged')).toBe('1');
  expect(seen[0].get('cursor')).toBeNull();
  await page.getByRole('button', { name: 'Carregar mais solicitações' }).click();
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(30);
  await expect(page.locator('.result-count')).toHaveText('30 de 30 carregadas · todas deste filtro');
  await expect(page.getByRole('button', { name: 'Carregar mais solicitações' })).toBeHidden();
  expect(seen).toHaveLength(2);
  expect(seen[1].get('cursor')).toBeTruthy();
});

test('solicitações paginadas: mudar o filtro descarta o cursor, vai ao servidor e fica na URL', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: manyRfqs(30) }) });
  const seen = await rfqRequests(page);
  await page.goto('/finance/rfqs.html');
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await openFilters(page);
  await page.getByLabel('Filtrar por produto').selectOption('acquiring');
  await expect(page.locator('.result-count')).toHaveText('10 de 10 carregadas · todas deste filtro');
  const last = seen.at(-1);
  expect(last.get('product')).toBe('acquiring');
  expect(last.get('cursor')).toBeNull();
  await expect(page).toHaveURL(/[?&]product=acquiring/);
  await page.reload();
  await expect(page.getByLabel('Filtrar por produto')).toHaveValue('acquiring');
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(10);
});

test('solicitações paginadas: falha ao carregar mais mantém as exibidas e declara cobertura incompleta', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: manyRfqs(30) }) });
  await page.route('**/api/finance/rfqs?*cursor=*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Serviço indisponível.' }) }));
  await page.goto('/finance/rfqs.html');
  await page.getByRole('button', { name: 'Carregar mais solicitações' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'a lista deste filtro está incompleta' })).toBeVisible();
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await expect(page.getByRole('button', { name: 'Carregar mais solicitações' })).toBeVisible();
  await expect(page.getByText('Nenhuma solicitação ainda')).toHaveCount(0);
});

test('solicitações paginadas: falha na primeira página não vira lista vazia', async ({ page }) => {
  await mockSession(page);
  let fail = true;
  await page.route('**/api/finance/rfqs?*', (route) => fail ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Falha.' }) }) : route.fallback());
  await page.goto('/finance/rfqs.html');
  await expect(page.getByText('Não foi possível carregar as solicitações')).toBeVisible();
  await expect(page.getByText('Nenhuma solicitação ainda')).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(1);
});

test('solicitação fora do contexto da visão geral não recebe respostas nem próximo passo inventados', async ({ page }) => {
  const data = overview();
  const outside = { ...data.rfqs[0], id: '00000000-0000-4000-8000-0000000009f9', title: 'Solicitação antiga', proposals: [], invites_count: 0 };
  await mockSession(page, { data });
  await page.route('**/api/finance/rfqs?*', (route) => { const u = new URL(route.request().url()); const r = pagedRfqs([...data.rfqs, outside], u); return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) }); });
  await page.goto('/finance/rfqs.html');
  const row = page.locator('tr[data-id="00000000-0000-4000-8000-0000000009f9"]');
  await expect(row).toContainText('Abra para ver convites e respostas');
  await expect(row).toContainText('Abra a solicitação para ver o próximo passo');
  await expect(row).not.toContainText('sem convites');
});

test('lista vazia de verdade orienta a primeira solicitação', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: [] }) });
  await page.goto('/finance/rfqs.html');
  await expect(page.getByText('Nenhuma solicitação ainda')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Criar a primeira solicitação' })).toHaveAttribute('href', '/finance/new-rfq.html');
});

// Integration contract v1.2: server filters/cursors, with an explicit page scope.
test('RFQs paginadas: percorre 101 registros e reinicia o cursor ao mudar o filtro', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/organizations', route => route.fulfill({ json: { ok: true, rows: [{ id: 'org1', kind: 'BUYER', legal_name: 'Empresa de teste' }], capabilities: { operational_pagination: true } } }));
  const requests = [];
  await page.route('**/api/finance/rfqs?**', route => {
    const q = new URL(route.request().url()).searchParams;
    requests.push(Object.fromEntries(q));
    const offset = Number(q.get('cursor') || 0);
    const count = q.get('status') ? 1 : 101;
    const rows = Array.from({ length: Math.max(0, Math.min(25, count - offset)) }, (_, i) => ({ id: `paged-${offset + i}`, title: `Solicitação paginada ${offset + i + 1}`, product: 'credit', status: q.get('status') || 'open', owner_id: 'u1', invites: [], proposals: [], demand: {} }));
    return route.fulfill({ json: { ok: true, rows, page: { limit: 25, has_more: offset + 25 < count, next_cursor: offset + 25 < count ? String(offset + 25) : null } } });
  });
  await page.goto('/finance/rfqs.html');
  await expect(page.getByText('Solicitação paginada 1', { exact: true })).toBeVisible();
  for (let i = 0; i < 4; i++) { await page.getByRole('button', { name: 'Carregar mais solicitações', exact: true }).click(); await expect(page.getByText(`Solicitação paginada ${26 + i * 25}`, { exact: true })).toBeVisible(); }
  await expect(page.getByText('Solicitação paginada 101', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Carregar mais solicitações', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Rascunho', exact: true }).click();
  await expect(page.getByText('Solicitação paginada 1', { exact: true })).toBeVisible();
  expect(requests.at(-1).status).toBe('draft');
  expect(requests.at(-1).cursor).toBeUndefined();
  expect(requests.every(q => q.paged === '1' && q.context === '1')).toBe(true);
  await expect(page.getByText(/todas deste filtro/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('RFQs paginadas: falha na continuação não vira fim do acervo e permite tentar de novo', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/organizations', route => route.fulfill({ json: { ok: true, rows: [{ id: 'org1', kind: 'BUYER', legal_name: 'Empresa de teste' }], capabilities: { operational_pagination: true } } }));
  let failed = false;
  await page.route('**/api/finance/rfqs?**', route => {
    const after = new URL(route.request().url()).searchParams.has('cursor');
    if (after && !failed) { failed = true; return route.fulfill({ status: 503, json: { ok: false, code: 'unavailable', error: 'Temporariamente indisponível.' } }); }
    return route.fulfill({ json: { ok: true, rows: [{ id: after ? 'second' : 'first', title: after ? 'Página recuperada' : 'Página inicial', product: 'credit', status: 'draft', invites: [], proposals: [] }], page: { has_more: !after, next_cursor: after ? null : 'next' } } });
  });
  await page.goto('/finance/rfqs.html');
  await page.getByRole('button', { name: 'Carregar mais solicitações', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'lista deste filtro está incompleta' })).toBeVisible();
  await expect(page.getByText('Página inicial', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Carregar mais solicitações', exact: true }).click();
  await expect(page.getByText('Página recuperada', { exact: true })).toBeVisible();
});

test('portal institucional paginado: 101 oportunidades e continuidade após erro de backend', async ({ page }) => {
  await mockSession(page, { organizations: [{ id: 'provider-org', kind: 'PROVIDER', legal_name: 'Instituição sintética' }], viewerRole: 'provider_user' });
  await page.route('**/api/finance/organizations', route => route.fulfill({ json: { ok: true, rows: [{ id: 'provider-org', kind: 'PROVIDER', legal_name: 'Instituição sintética' }], capabilities: { operational_pagination: true } } }));
  let failed = false;
  await page.route('**/api/finance/assignments?**', route => {
    const q = new URL(route.request().url()).searchParams;
    expect(q.get('organization_id')).toBe('provider-org');
    expect(q.get('paged')).toBe('1');
    const offset = Number(q.get('cursor') || 0);
    if (offset === 25 && !failed) { failed = true; return route.fulfill({ status: 503, json: { ok: false, code: 'unavailable', error: 'Indisponível' } }); }
    const rows = Array.from({ length: Math.min(25, 101 - offset) }, (_, i) => ({ proposal_id: `proposal-${offset+i}`, rfq_id: `rfq-${offset+i}`, title: `Oportunidade sintética ${offset+i+1}`, product: 'credit', rfq_status: 'open', version: 0, demand: {}, terms: {} }));
    return route.fulfill({ json: { ok: true, rows, page: { has_more: offset + 25 < 101, next_cursor: offset + 25 < 101 ? String(offset+25) : null }, coverage: { history: 'current_snapshot_only' } } });
  });
  await page.goto('/provider/rfqs.html');
  await expect(page.getByText('Oportunidade sintética 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Próxima página', exact: true }).click();
  await expect(page.getByText('Não foi possível carregar esta página. Tente novamente.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await expect(page.getByText('Oportunidade sintética 26', { exact: true })).toBeVisible();
  for (let i=0;i<3;i++) { await page.getByRole('button', { name: 'Próxima página', exact: true }).click(); await expect(page.getByText(`Oportunidade sintética ${51+i*25}`, { exact: true })).toBeVisible(); }
  await expect(page.getByRole('button', { name: 'Próxima página', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('busca e ordem por respostas avisam que valem só para as carregadas quando há mais páginas', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: manyRfqs(30) }) });
  await page.goto('/finance/rfqs.html');
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await page.getByPlaceholder('Buscar por título…').fill('Solicitação 0');
  await expect(page.getByText('Busca: aplicado só às 25 carregadas, não a todas as solicitações.')).toBeVisible();
  await page.getByPlaceholder('Buscar por título…').fill('');
  await expect(page.getByText(/aplicado só às/)).toBeHidden();
  await openFilters(page);
  await page.getByLabel('Ordenar solicitações').selectOption('responses');
  await expect(page.getByText('Ordem por respostas: aplicado só às 25 carregadas, não a todas as solicitações.')).toBeVisible();
  await page.getByRole('button', { name: 'Carregar mais solicitações' }).click();
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(30);
  await expect(page.getByText(/aplicado só às/)).toBeHidden();
});

// Enquanto a leitura de aprovações não expõe `stale` (pendência do backend 9.1),
// a interface não apresenta como válida a aprovação de uma versão já substituída.
test('aprovação de versão substituída aparece desatualizada mesmo sem o campo stale na API', async ({ page }) => {
  const data = overview();
  const rfq = { ...data.rfqs[0], organization_id: ORG, proposals: data.rfqs[0].proposals.map((p) => p.id === 'p1' ? { ...p, version: 2 } : p) };
  await mockSession(page, { data: overview({ rfqs: [rfq] }) });
  await page.route('**/api/finance/rfq/*', (route) => route.fulfill({ json: { ok: true, rfq, invites: [], proposals: rfq.proposals } }));
  await page.route('**/api/finance/approvals?*', (route) => route.fulfill({ json: { ok: true, rows: [{ id: 'ap1', rfq_id: RFQ, proposal_id: 'p1', proposal_version: 1, status: 'pending', requested_at: '2026-10-20T10:00:00Z', requested_by: 'u2', rationale: 'Melhor custo', steps: [{ id: 's1', position: 1, approver_id: 'u1', status: 'pending' }] }] } }));
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  await page.getByRole('tab', { name: /Aprovações/ }).click();
  await expect(page.getByText('Desatualizada')).toBeVisible();
  await expect(page.getByText('Esta aprovação não vale para a versão atual; peça uma nova.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Aprovar/ })).toHaveCount(0);
});

async function pagedProvider(page, pages) {
  await mockSession(page, { organizations: [{ id: 'provider-org', kind: 'PROVIDER', legal_name: 'Instituição sintética' }], viewerRole: 'provider_user' });
  await page.route('**/api/finance/organizations', route => route.fulfill({ json: { ok: true, rows: [{ id: 'provider-org', kind: 'PROVIDER', legal_name: 'Instituição sintética' }], capabilities: { operational_pagination: true } } }));
  await page.route('**/api/finance/assignments?**', route => { const q = new URL(route.request().url()).searchParams; return route.fulfill({ json: pages(q.get('cursor')) }); });
}

test('portal institucional paginado sem nenhuma oportunidade orienta pelo convite, não por filtro vazio', async ({ page }) => {
  await pagedProvider(page, () => ({ ok: true, rows: [], page: { has_more: false, next_cursor: null } }));
  await page.goto('/provider/rfqs.html');
  await expect(page.getByText('Nenhuma oportunidade ainda')).toBeVisible();
  await expect(page.getByText(/quando uma empresa convida a sua instituição/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Aceitar convite' })).toHaveAttribute('href', '/provider/invite.html');
  await expect(page.getByText('Nada neste filtro')).toHaveCount(0);
});

test('portal institucional paginado: filtro vazio na página não vira "nenhuma oportunidade"', async ({ page }) => {
  const row = (i, status) => ({ proposal_id: `proposal-${i}`, rfq_id: `rfq-${i}`, title: `Oportunidade ${i}`, product: 'credit', rfq_status: status, version: 0, demand: {} });
  await pagedProvider(page, (cursor) => cursor ? { ok: true, rows: [row(2, 'closed')], page: { has_more: false, next_cursor: null } } : { ok: true, rows: [row(1, 'open')], page: { has_more: true, next_cursor: 'c2' } });
  await page.goto('/provider/rfqs.html');
  await expect(page.getByText('Oportunidade 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Encerradas/ }).click();
  await expect(page.getByText('Nada neste filtro nesta página')).toBeVisible();
  await expect(page.getByText('Nenhuma oportunidade ainda')).toHaveCount(0);
});

test('painel sem concorrências oferece a primeira solicitação a quem pode criar', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: [] }) });
  await page.goto('/finance/dashboard.html');
  await expect(page.getByText('Nenhuma concorrência em andamento')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nova solicitação' }).last()).toHaveAttribute('href', '/finance/new-rfq.html');
});

test('escala: 230 solicitações percorridas por cursor sem duplicar nem inventar total', async ({ page }) => {
  await mockSession(page, { data: overview({ rfqs: manyRfqs(230) }) });
  const seen = await rfqRequests(page);
  await page.goto('/finance/rfqs.html');
  const more = page.getByRole('button', { name: 'Carregar mais solicitações' });
  for (let loaded = 25; loaded < 230; loaded += 25) {
    await expect(page.locator('.result-count')).toHaveText(`${loaded} de ${loaded} carregadas · há mais neste filtro`);
    await more.click();
  }
  await expect(page.locator('.result-count')).toHaveText('230 de 230 carregadas · todas deste filtro');
  const ids = await page.locator('.rfq-table tbody tr').evaluateAll((rows) => rows.map((row) => row.dataset.id));
  expect(new Set(ids).size).toBe(230);
  expect(seen).toHaveLength(10);
  expect(new Set(seen.slice(1).map((q) => q.get('cursor'))).size).toBe(9);
  await expect(page.locator('main')).not.toContainText(/total de \d+/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('escala: trocar o produto enquanto a página anterior carrega não mistura recortes', async ({ page }) => {
  const rows = manyRfqs(120);
  await mockSession(page, { data: overview({ rfqs: rows }) });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/finance/rfqs?*', async (route) => {
    const u = new URL(route.request().url());
    if (u.searchParams.get('cursor')) await gate; // continuação do recorte antigo atrasa
    const r = pagedRfqs(rows, u);
    return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  await page.goto('/finance/rfqs.html?status=comparing');
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await page.getByRole('button', { name: 'Carregar mais solicitações' }).click();
  await openFilters(page);
  await page.getByLabel('Filtrar por produto').selectOption('acquiring');
  await expect(page.locator('.result-count')).toHaveText('25 de 25 carregadas · há mais neste filtro');
  release();
  await page.waitForTimeout(300);
  const products = await page.locator('.rfq-table .row-sub').allTextContents();
  expect(products.every((text) => /Adquir/i.test(text))).toBe(true);
  await expect(page.locator('.rfq-table tbody tr')).toHaveCount(25);
  await page.reload();
  await expect(page.getByLabel('Filtrar por produto')).toHaveValue('acquiring');
  await expect(page.locator('[data-status="comparing"]')).toHaveAttribute('aria-pressed', 'true');
});

// Busca → registro: a busca do servidor devolve a página da lista para contratos,
// instituições e tarefas; a interface abre o próprio registro pelo id da linha.
// API SIMULADA com o formato de fin_search (kind, id, title, detail, href).
const SEARCH_CONTRACT = '00000000-0000-4000-8000-00000000c0c1';
const SEARCH_PROVIDER = '00000000-0000-4000-8000-00000000b0b1';
const SEARCH_TASK = '00000000-0000-4000-8000-00000000d0d1';
async function openSearch(page, rows, hasMore = false) {
  await page.route('**/api/finance/search?*', (route) => route.fulfill({ json: { ok: true, rows, has_more: hasMore } }));
  await page.goto('/finance/dashboard.html');
  await expect(page.getByRole('button', { name: /Buscar/ })).toBeVisible();
  await page.keyboard.press('Control+k');
  return page.getByRole('dialog', { name: 'Buscar no espaço da empresa' });
}

test('busca abre o contrato, a instituição e a tarefa encontrados, não a lista do tipo', async ({ page }) => {
  await mockSession(page);
  const dialog = await openSearch(page, [
    { kind: 'contract', id: SEARCH_CONTRACT, title: 'Atlas Bank', detail: '2027-05-01', href: '/finance/contracts.html' },
    { kind: 'provider', id: SEARCH_PROVIDER, title: 'Atlas Bank', detail: 'Sudeste', href: '/finance/providers.html' },
    { kind: 'task', id: SEARCH_TASK, title: 'Atlas: renovar garantia', detail: '', href: '/finance/dashboard.html' },
    { kind: 'proposal', id: 'p9', title: 'Atlas Bank', detail: 'Crédito expansão', href: `/finance/rfq.html?id=${RFQ}` }
  ]);
  await dialog.getByRole('combobox').fill('atlas');
  await expect(dialog.getByRole('option', { name: /Atlas: renovar garantia/ })).toBeVisible();
  const hrefs = await dialog.locator('[role=option]').evaluateAll((nodes) => nodes.map((node) => node.dataset.href));
  expect(hrefs).toEqual(expect.arrayContaining([
    `/finance/contracts.html?abrir=contrato#contract-${SEARCH_CONTRACT}`,
    `/finance/providers.html?provider_id=${SEARCH_PROVIDER}`,
    `/finance/tasks.html#task-${SEARCH_TASK}`,
    `/finance/rfq.html?id=${RFQ}#propostas`
  ]));
  expect(hrefs).not.toContain('/finance/dashboard.html');
  await page.route('**/api/finance/search?*', (route) => route.fulfill({ json: { ok: true, rows: [{ kind: 'contract', id: SEARCH_CONTRACT, title: 'Atlas Bank', detail: '', href: '/finance/contracts.html' }], has_more: false } }));
  await dialog.getByRole('combobox').fill('atlas bank');
  await expect(dialog.getByRole('option', { name: /Atlas Bank/ })).toHaveCount(1);
  await page.keyboard.press('Enter');
  // O contrato encontrado abre ao lado, na tela em que a busca foi feita.
  await expect(page).toHaveURL(new RegExp(`[?&]painel=contrato:${SEARCH_CONTRACT}$`));
  await expect(page.locator('dialog.drawer-record')).toBeVisible();
});

test('busca com mais resultados no servidor avisa que a lista não é exaustiva', async ({ page }) => {
  await mockSession(page);
  const rows = Array.from({ length: 20 }, (_, i) => ({ kind: 'rfq', id: `00000000-0000-4000-8000-${String(5000 + i).padStart(12, '0')}`, title: `Capital ${i}`, detail: 'open', href: `/finance/rfq.html?id=x${i}` }));
  const dialog = await openSearch(page, rows, true);
  await dialog.getByRole('combobox').fill('capital');
  await expect(dialog.getByRole('status')).toHaveText('20 resultados exibidos; há outros para este termo. Refine a busca para encontrá-los.');
});

test('busca com uma letra sem resultado local não afirma que nada existe na organização', async ({ page }) => {
  await mockSession(page);
  const dialog = await openSearch(page, []);
  await dialog.getByRole('combobox').fill('z');
  await expect(dialog.getByRole('status')).toHaveText('Digite ao menos 2 letras para buscar em toda a organização.');
  await expect(dialog.getByText('Nenhum resultado nesta organização')).toHaveCount(0);
});

// Retomar a análise: a leitura da comparação volta igual depois de recarregar
// ou de ir à aprovação e voltar. Só opções de tela e ids de proposta vão ao endereço.
test('comparação retoma foco, detalhe e versão anterior consultada depois de recarregar', async ({ page }) => {
  const data = overview();
  const [first] = data.rfqs[0].proposals;
  first.version = 2;
  first.previous_version = { version: 1, submitted_at: '2026-08-01T10:00:00Z', terms: { ...first.terms, interest_rate_month: 2.5 } };
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await page.getByLabel('Foco da comparação').selectOption('changed');
  await page.getByLabel('Detalhamento da comparação').selectOption('summary');
  await page.getByLabel('Versão de Banco Um').selectOption('previous');
  await expect(page).toHaveURL(/foco=changed/);
  await expect(page).toHaveURL(/detalhe=resumo/);
  await expect(page).toHaveURL(/anterior=p1/);
  expect(new URL(page.url()).searchParams.get('id')).toBe(RFQ);
  expect(page.url()).not.toMatch(/interest|500000|2\.5/);
  await page.getByRole('tab', { name: /Aprovações/ }).click();
  await page.reload();
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await expect(page.getByLabel('Foco da comparação')).toHaveValue('changed');
  await expect(page.getByLabel('Detalhamento da comparação')).toHaveValue('summary');
  await expect(page.getByLabel('Versão de Banco Um')).toHaveValue('previous');
  await page.getByLabel('Foco da comparação').selectOption('all');
  await page.getByLabel('Versão de Banco Um').selectOption('current');
  await expect(page).not.toHaveURL(/foco=|anterior=/);
});

test('comparação indisponível mantém a causa informada pelo servidor', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/finance/comparison', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'forbidden', error: 'Sua função não pode consultar a comparação desta entidade.' }) }));
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await expect(page.getByText('Sua função não pode consultar a comparação desta entidade.')).toBeVisible();
  await expect(page.getByText('As condições não puderam ser consultadas')).toHaveCount(0);
});

test('comparação → proposta completa → volta à comparação com a mesma leitura', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await page.getByLabel('Foco da comparação').selectOption('differences');
  const toProposal = page.getByRole('link', { name: /Ver proposta (e documentos|de Banco Um)/ }).filter({ visible: true }).first();
  await toProposal.click();
  await expect(page.getByRole('tab', { name: /Propostas/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#proposal-p1')).toBeFocused();
  await expect(page).toHaveURL(/foco=differences.*#proposal-p1$/);
  await page.locator('#proposal-p1').getByRole('link', { name: 'Ver esta proposta na comparação' }).click();
  await expect(page.getByRole('tab', { name: 'Comparação' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Foco da comparação')).toHaveValue('differences');
  await page.goBack();
  await expect(page.getByRole('tab', { name: /Propostas/ })).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('link direto para uma proposta abre a aba de propostas e o cartão dela', async ({ page }) => {
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#proposal-p2`);
  await expect(page.getByRole('tab', { name: /Propostas/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#proposal-p2')).toBeFocused();
});

// Estúdio de decisão: cenários de pesos sobre o MESMO motor (POST comparison com
// pesos → applyUserWeights no mock). API SIMULADA; não prova o servidor real.
async function openStudio(page, data = overview(), approvals = null) {
  await mockSession(page, { data });
  if (approvals) await page.route('**/api/finance/approvals?*', (route) => route.fulfill({ json: { ok: true, rows: approvals } }));
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const studio = page.locator('#estudio-decisao');
  await expect(studio).toBeVisible();
  return studio;
}
async function setWeight(studio, scenario, label, value) {
  await studio.getByLabel(`${scenario}: peso de ${label}`).fill(String(value));
}

test('estúdio: dois cenários pelo mesmo motor mostram que a primeira posição depende dos pesos', async ({ page }) => {
  const studio = await openStudio(page);
  // 10.1: salvos guardam só nome, pesos e contexto; nada de pontuação ou decisão.
  await expect(studio).toContainText('nunca guardam pontuação, escolha de instituição ou decisão');
  await setWeight(studio, 'Cenário A', 'Valor ofertado (R$)', 70);
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 30);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\. Pesos: Valor ofertado \(R\$\) 70% · Taxa \(% a\.m\.\) 30%/)).toBeVisible();
  await studio.getByRole('button', { name: 'Novo cenário a partir do último' }).click();
  // Teclado no controle deslizante (Home = 0), como faria quem usa o teclado.
  await studio.getByLabel('Cenário B: peso de Valor ofertado (R$)').press('Home');
  await expect(studio.getByLabel('Cenário B: peso de Valor ofertado (R$)')).toHaveValue('0');
  await studio.getByRole('button', { name: 'Calcular Cenário B' }).click();
  const table = studio.getByRole('region', { name: 'Tabela de cenários' });
  await expect(table.locator('tr[data-proposal="p1"]')).toContainText('1º');
  await expect(table.locator('tr[data-proposal="p1"]')).toContainText('2º');
  await expect(table.locator('tr[data-proposal="p1"]')).toContainText('Posição muda');
  await expect(studio.getByText('A primeira posição muda conforme os pesos')).toBeVisible();
  // Sensibilidade: sem "valor", a ordem do cenário A se inverte; sem "taxa", se mantém.
  await studio.getByRole('button', { name: 'Analisar sensibilidade' }).click();
  const sens = studio.locator('.studio-sensitivity');
  await expect(sens.locator('[data-criterion="offered_amount"]')).toContainText('a ordem muda para Banco Dois → Banco Um');
  await expect(sens.locator('[data-criterion="interest_rate_month"]')).toContainText('a ordem se mantém');
  await expect(studio).not.toContainText(/recomend|melhor proposta/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('estúdio: cenários continuam ao ir à proposta e voltar; pesos alterados invalidam o resultado', async ({ page }) => {
  const studio = await openStudio(page);
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 50);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\./)).toBeVisible();
  await studio.getByRole('button', { name: 'Novo cenário a partir do último' }).click();
  await studio.getByRole('button', { name: 'Calcular Cenário B' }).click();
  await studio.getByRole('region', { name: 'Tabela de cenários' }).getByRole('link', { name: 'Banco Dois' }).click();
  await expect(page.locator('#proposal-p2')).toBeFocused();
  await page.locator('#proposal-p2').getByRole('link', { name: 'Ver esta proposta na comparação' }).click();
  const back = page.locator('#estudio-decisao');
  await expect(back.getByRole('region', { name: 'Tabela de cenários' })).toBeVisible();
  await expect(back.getByLabel('Cenário B: peso de Taxa (% a.m.)')).toHaveValue('50');
  await back.getByLabel('Cenário B: peso de Taxa (% a.m.)').press('End');
  await expect(back.getByText('Pesos alterados: calcule de novo.')).toBeVisible();
  await expect(back.locator('[data-state="single-scenario"]')).toContainText('calcule um segundo cenário');
  await expect(back.getByRole('region', { name: 'Tabela de cenários' })).toBeVisible();
});

test('estúdio: falha do cálculo não vira resultado e mantém a causa do servidor', async ({ page }) => {
  const studio = await openStudio(page);
  await page.route('**/api/finance/comparison', (route) => {
    const body = route.request().postDataJSON();
    if (body.weights && Object.keys(body.weights).length) return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'forbidden', error: 'Sua função não pode calcular pesos nesta entidade.' }) });
    return route.fallback();
  });
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 50);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText('Sua função não pode calcular pesos nesta entidade.')).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Analisar sensibilidade' })).toHaveCount(0);
});

test('estúdio: dossiê factual traz versões, pendências, cenários, aprovação e decisão sem recomendação', async ({ page }) => {
  const data = overview();
  data.rfqs[0].proposals[0].version = 2;
  data.rfqs[0].proposals[0].previous_version = { version: 1, submitted_at: '2026-08-01T10:00:00Z', terms: { ...data.rfqs[0].proposals[0].terms, interest_rate_month: 2.5 } };
  const studio = await openStudio(page, data, [{ id: 'ap1', rfq_id: RFQ, proposal_id: 'p1', proposal_version: 1, status: 'pending', requested_at: '2026-10-20T10:00:00Z', rationale: 'Prazo maior', steps: [] }]);
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 50);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\./)).toBeVisible();
  await studio.getByRole('button', { name: 'Abrir dossiê da análise' }).click();
  const dossier = page.locator('#dossie');
  await expect(dossier).toContainText('Não é recomendação do Arandu');
  await expect(dossier).toContainText('Banco Um: versão 2');
  await expect(dossier).toContainText(/\d+ condiç(ão alterada|ões alteradas) em relação à versão anterior/);
  await expect(dossier).toContainText(/Condições com informação pendente: .*CET informado/);
  await expect(dossier).toContainText('Cenário A — pesos: Taxa (% a.m.) 100%');
  // Aprovação da v1 com proposta já na v2: aparece desatualizada (regra conservadora da 9.1).
  await expect(dossier).toContainText('Desatualizada');
  await expect(dossier).toContainText('Nenhuma decisão registrada.');
  await expect(dossier).not.toContainText(/recomendad|melhor opção/i);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar dossiê (HTML)' }).click();
  expect((await download).suggestedFilename()).toMatch(/^arandu-dossie-[0-9a-f-]{8}\.html$/);
});

test('intenção "Renovar ou renegociar" abre o plano de renovações já aberto', async ({ page }) => {
  await mockSession(page, { data: overview({ contracts: [{ id: '00000000-0000-4000-8000-00000000c7a1', provider_id: 'x1', provider_name: 'Banco Um', status: 'active', product: 'credit', starts_on: '2026-01-01', ends_on: new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10), renewal_notice_days: 30, owner_id: 'u1', current_version: 1 }] }) });
  await page.goto('/finance/dashboard.html');
  await page.getByRole('button', { name: 'Começar' }).click();
  const link = page.getByRole('dialog', { name: 'O que você precisa fazer?' }).getByRole('link', { name: /Renovar ou renegociar/ });
  await expect(link).toHaveAttribute('href', '/finance/contracts.html?plano=renovacoes');
  await link.click();
  await expect(page.locator('#plano-renovacoes [data-contract="00000000-0000-4000-8000-00000000c7a1"]')).toBeVisible();
});

// Estúdio sob concorrência: resposta fora de ordem, limite de consultas e exportação segura.
test('estúdio: resposta atrasada de pesos antigos não vira resultado dos pesos novos', async ({ page }) => {
  const studio = await openStudio(page);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/finance/comparison', async (route) => {
    const body = route.request().postDataJSON();
    if (body.weights?.offered_amount === 50) await gate; // primeira conta (pesos antigos) atrasa
    return route.fallback();
  });
  await setWeight(studio, 'Cenário A', 'Valor ofertado (R$)', 50);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText('Calculando com o motor de comparação…')).toBeVisible();
  await studio.getByLabel('Cenário A: peso de Taxa (% a.m.)').press('End');
  await expect(studio.getByText('Pesos alterados: calcule de novo.')).toBeVisible();
  release();
  await page.waitForTimeout(300);
  await expect(studio.getByText(/Calculado\./)).toHaveCount(0);
  await expect(studio.getByText('Pesos alterados: calcule de novo.')).toBeVisible();
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\. Pesos: Valor ofertado \(R\$\) 33% · Taxa \(% a\.m\.\) 67%/)).toBeVisible();
});

test('estúdio: sensibilidade para no limite de consultas e não insiste sozinha', async ({ page }) => {
  const data = overview();
  await openStudio(page, data);
  const studio = page.locator('#estudio-decisao');
  for (const [label, value] of [['Valor ofertado (R$)', 40], ['Taxa (% a.m.)', 30], ['Prazo (meses)', 30]]) await setWeight(studio, 'Cenário A', label, value);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\./)).toBeVisible();
  let after = 0;
  await page.route('**/api/finance/comparison', (route) => { after += 1; return route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'limite' }) }); });
  await studio.getByRole('button', { name: 'Analisar sensibilidade' }).click();
  const sens = studio.locator('.studio-sensitivity');
  await expect(sens.locator('[data-criterion="interest_rate_month"]')).toContainText('limite de consultas atingido');
  await expect(sens.locator('[data-criterion="term_months"]')).toContainText('limite de consultas atingido');
  await page.waitForTimeout(300);
  expect(after).toBe(1);
});

test('estúdio: dossiê baixado trata título como texto, sem marcação executável', async ({ page }) => {
  const data = overview();
  data.rfqs[0].title = 'Giro <img src=x onerror="alert(1)"><script>alert(2)</script>';
  const studio = await openStudio(page, data);
  await studio.getByRole('button', { name: 'Abrir dossiê da análise' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar dossiê (HTML)' }).click();
  const file = await (await download).path();
  const html = (await import('node:fs')).readFileSync(file, 'utf8');
  expect(html).not.toMatch(/<script>|<img /i);
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('Não é recomendação do Arandu');
});

// Jornada conectada (API SIMULADA; não é validação hospedada): central de ações →
// comparação → Estúdio → proposta → volta com o cenário → dossiê → aprovações,
// sempre a mesma solicitação (id canônico na URL).
test('jornada conectada: do Painel ao Estúdio, à proposta e de volta, sem perder o processo', async ({ page }) => {
  await mockSession(page);
  await page.goto('/finance/dashboard.html');
  await page.locator('#precisa-de-voce').getByRole('link', { name: /Avaliar propostas: Crédito expansão/ }).click();
  await expect(page).toHaveURL(new RegExp(`rfq\\.html\\?id=${RFQ}#comparacao$`));
  const studio = page.locator('#estudio-decisao');
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 60);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\./)).toBeVisible();
  await page.getByRole('link', { name: /Ver proposta (e documentos|de Banco Dois)/ }).filter({ visible: true }).last().click();
  await expect(page.getByRole('tab', { name: /Propostas/ })).toHaveAttribute('aria-selected', 'true');
  expect(new URL(page.url()).searchParams.get('id')).toBe(RFQ);
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Comparação' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#estudio-decisao').getByText(/Calculado\. Pesos: Taxa \(% a\.m\.\) 100%/)).toBeVisible();
  await page.locator('#estudio-decisao').getByRole('button', { name: 'Abrir dossiê da análise' }).click();
  await expect(page.locator('#dossie')).toContainText('Cenário A — pesos: Taxa (% a.m.) 100%');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /Aprovações/ }).click();
  await expect(page).toHaveURL(new RegExp(`id=${RFQ}#aprovacoes$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Arandu 10 — Approval Workspace: resumo "Antes de decidir", motivo de
// desatualização devolvido pelo servidor (stale_reason) e busca. API SIMULADA.
test('caixa de aprovações: motivo de desatualização do servidor, resumo antes de decidir e busca', async ({ page }) => {
  const data = overview();
  const rfq = { ...data.rfqs[0], organization_id: ORG };
  await mockSession(page, { data: overview({ rfqs: [rfq] }) });
  const p1 = rfq.proposals[0];
  const rows = [
    { id: 'ap2', rfq_id: RFQ, proposal_id: p1.id, proposal_version: 1, status: 'pending', stale: false, freshness: 'current', viewer_can_act: true, requested_at: '2026-10-21T10:00:00Z', requested_by: 'u2', rationale: 'Prazo melhor', steps: [{ id: 's2', position: 1, approver_id: 'u1', status: 'pending' }] },
    { id: 'ap1', rfq_id: RFQ, proposal_id: p1.id, proposal_version: 1, status: 'pending', stale: true, stale_reason: 'proposal_changed', freshness: 'stale', requested_at: '2026-10-20T10:00:00Z', requested_by: 'u1', rationale: 'Melhor custo', steps: [{ id: 's1', position: 1, approver_id: 'u2', status: 'pending' }] }
  ];
  await page.route('**/api/finance/approvals?*', (route) => route.fulfill({ json: { ok: true, viewer_id: 'u1', rows } }));
  await page.goto('/finance/approvals.html');
  await page.locator('#request-ap2').getByRole('button', { name: 'Ver contexto' }).click();
  const brief = page.getByRole('dialog').locator('.approval-brief');
  await expect(brief).toContainText('Antes de decidir');
  await expect(brief).toContainText('versão submetida v1');
  await expect(brief).toContainText('Sua decisão pode ser registrada');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Aprovar' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /Solicitadas por você/ }).click();
  const staleRow = page.locator('#request-ap1');
  await expect(staleRow).toContainText('A proposta recebeu nova versão depois do pedido.');
  await staleRow.getByRole('button', { name: 'Ver contexto' }).click();
  const stale = page.getByRole('dialog').locator('.approval-brief');
  await expect(stale).toHaveAttribute('data-freshness', 'stale');
  await expect(stale).toContainText('Desatualizado: não aceita decisão');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Aprovar' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByLabel('Buscar aprovações').fill('zzz-sem-resultado');
  await expect(page.getByRole('tabpanel').getByText('Nenhum pedido corresponde à busca')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

// Arandu 10 — Decision Studio: duplicar qualquer cenário e recalcular os
// desatualizados de forma explícita. Persistência aguarda o backend do Codex.
test('estúdio: duplicar cenário copia pesos sem resultado e "Recalcular" atualiza só os sem resultado atual', async ({ page }) => {
  const studio = await openStudio(page);
  await setWeight(studio, 'Cenário A', 'Taxa (% a.m.)', 60);
  await studio.getByRole('button', { name: 'Calcular Cenário A' }).click();
  await expect(studio.getByText(/Calculado\./)).toBeVisible();
  await studio.getByRole('button', { name: 'Duplicar Cenário A' }).click();
  await expect(studio.getByLabel('Cenário A (cópia): peso de Taxa (% a.m.)')).toHaveValue('60');
  const recalc = studio.getByRole('button', { name: /Recalcular 1 cenário/ });
  await expect(recalc).toBeVisible();
  let calls = 0;
  page.on('request', (req) => { if (req.url().endsWith('/api/finance/comparison') && req.method() === 'POST') calls += 1; });
  await recalc.click();
  await expect(studio.getByRole('region', { name: 'Tabela de cenários' })).toBeVisible();
  expect(calls).toBe(1);
  await expect(studio.getByRole('button', { name: /Recalcular .* cenário/ })).toBeHidden();
  await expect(studio).not.toContainText(/recomend|melhor proposta/i);
});

// Arandu 11.3 — proposta retirada não conta como "respondeu" no cartão de convites. API SIMULADA.
test('11.3 convites da RFQ: proposta retirada aparece como retirada e não entra em "responderam"', async ({ page }) => {
  const base = overview().rfqs[0];
  const proposals = [base.proposals[0], { ...base.proposals[1], status: 'withdrawn' }];
  await mockSession(page, { data: overview({ rfqs: [{ ...base, proposals, invites: [{ provider_id: 'x1', status: 'accepted', provider_name: 'Banco Um' }, { provider_id: 'x2', status: 'accepted', provider_name: 'Banco Dois' }] }] }) });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  const card = page.locator('#convites');
  await expect(card).toContainText('2 convidados · 1 respondeu');
  await expect(card.locator('[data-provider="x2"]')).toContainText('Proposta retirada');
  await expect(card.locator('[data-provider="x1"]')).toContainText('Respondeu');
});


test('simulação CDI compara prefixado, importa SGS e informa premissas', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await mockSession(page, { data: overview() });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  await page.locator('#common-credit-scenario > summary').click();
  const panel = page.locator('#indexed-credit-simulator');
  await panel.locator(':scope > summary').click();
  await panel.getByLabel('Principal (R$)').fill('1000');
  await panel.getByLabel('Prazo simulado (meses)').fill('2');
  await panel.getByLabel('Data inicial (dia 1 a 28)').fill('2024-01-02');
  await panel.getByLabel('CDI projetado (% ao ano; só projeção)').fill('10.5');
  await panel.getByLabel('Spread efetivo (% ao ano)').fill('2');
  await panel.getByLabel('Taxa prefixada (% ao mês)').fill('1');
  await panel.getByLabel('Fonte da projeção e calendário').fill('Cenário de teste');
  await panel.getByLabel('Feriados ISO separados por vírgula, ou nenhum').fill('2024-02-12, 2024-02-13');
  await panel.getByRole('button', { name: 'Simular estruturas' }).click();
  await expect(panel).toContainText('Projeção informada, não garantida');
  await expect(panel).toContainText('Prefixado informado');
  await expect(panel).toContainText('Cenário de teste');
  await expect(panel.locator('tbody tr')).toHaveCount(2);
  await panel.getByLabel('CDI alternativo (% ao ano; opcional)').fill('15');
  await panel.getByLabel('Spread alternativo (% ao ano; opcional)').fill('3');
  await panel.getByRole('button', { name: 'Simular estruturas' }).click();
  const sensitivity = panel.getByRole('region', { name: 'Sensibilidade CDI e spread' });
  await expect(sensitivity).toContainText('CDI 15% a.a. e spread 3% a.a.');
  await expect(sensitivity).toContainText('não é previsão');
  await expect(sensitivity.locator('tbody tr')).toHaveCount(2);
  const first = sensitivity.locator('tbody tr').first().locator('td');
  expect(await first.nth(1).textContent()).not.toBe(await first.nth(2).textContent());
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await panel.getByLabel('CDI alternativo (% ao ano; opcional)').fill('');
  await panel.getByRole('button', { name: 'Simular estruturas' }).click();
  await expect(panel.getByRole('alert')).toContainText('informe CDI e spread alternativos');
  await panel.getByLabel('Spread alternativo (% ao ano; opcional)').fill('');
  await panel.getByLabel('Feriados ISO separados por vírgula, ou nenhum').fill('');
  await panel.getByRole('button', { name: 'Simular estruturas' }).click();
  await expect(panel.getByRole('alert')).toContainText('Informe os feriados');
  await panel.getByLabel('Tipo de trajetória CDI').selectOption('observed');
  await panel.getByLabel('Data inicial (dia 1 a 28)').fill('2024-02-01');
  await panel.getByLabel('Prazo simulado (meses)').fill('1');
  await panel.getByLabel('Referência da série histórica (só histórico)').fill('2024-02-29');
  await panel.getByLabel('Feriados ISO separados por vírgula, ou nenhum').fill('2024-02-12, 2024-02-13');
  const observations = [];
  for (let t = Date.UTC(2024, 1, 1); t < Date.UTC(2024, 2, 1); t += 86400000) {
    const d = new Date(t), key = d.toISOString().slice(0, 10);
    if (![0, 6].includes(d.getUTCDay()) && !['2024-02-12', '2024-02-13'].includes(key)) observations.push(`${key}=0.00041957`);
  }
  const raw = { collectedAt: '2024-02-29T15:00:00.000Z', rows: observations.map(entry => {
    const [date] = entry.split('=');
    return { data: date.split('-').reverse().join('/'), valor: '0.041957' };
  }) };
  await panel.getByLabel('Importar arquivo da série DI (SGS 12)').setInputFiles({
    name: 'sgs-12.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(raw))
  });
  await expect(panel.getByLabel('Taxas históricas: uma linha AAAA-MM-DD=fração diária')).toHaveValue(observations.join('\n'));

  await panel.getByRole('button', { name: 'Simular estruturas' }).click();
  await expect(panel).toContainText('Série histórica informada pelo usuário, não verificada');
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await page.route('https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?*', route => route.fulfill({
    json: [{ data: '02/01/2024', valor: '0.043739' }], headers: { 'Access-Control-Allow-Origin': '*' }
  }));
  await panel.getByText('Consultar histórico DI do Banco Central', { exact: true }).click();
  await panel.getByLabel('Data inicial da consulta DI', { exact: true }).fill('2024-01-02');
  await panel.getByLabel('Data final da consulta DI', { exact: true }).fill('2024-01-02');
  await panel.getByRole('button', { name: 'Consultar DI no Banco Central', exact: true }).click();
  await expect(panel).toContainText('1 observações retornadas pelo Banco Central');
  const series = panel.getByLabel('Taxas históricas: uma linha AAAA-MM-DD=fração diária');
  await expect(series).toHaveValue(observations.join('\n'));
  await panel.getByRole('button', { name: 'Aplicar série consultada', exact: true }).click();
  await expect(series).toHaveValue('2024-01-02=0.00043739');
  await expect(panel.getByLabel('Fonte da projeção e calendário')).toHaveValue(/coleta direta UTC/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('cronograma permite estimar valor presente e recusa taxa ausente', async ({ page }) => {
  const data = overview();
  for (const proposal of data.rfqs[0].proposals) Object.assign(proposal.terms, { amortization: 'price', fees_amount: 0, grace_months: 0 });
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#common-credit-scenario');
  await panel.locator(':scope > summary').click();
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('textbox', { name: 'Valor (R$)', exact: true }).fill('100000');
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('spinbutton', { name: 'Prazo (meses)', exact: true }).fill('12');
  await panel.getByRole('button', { name: 'Calcular cenário comum' }).click();
  const row = panel.locator('[aria-label="Resultado do Cenário 1"] tr', { hasText:'Banco Um' });
  await row.getByText('Ver cronograma').click();
  await row.getByRole('button', { name:'Calcular valor presente' }).click();
  await expect(row.getByRole('alert')).toContainText('Informe taxa');
  await row.getByLabel('Taxa de desconto (% ao mês)').fill('0');
  await row.getByRole('button', { name:'Calcular valor presente' }).click();
  await expect(row).toContainText('Valor presente estimado');
  await expect(row).toContainText('Não é CET nem valor de liquidação antecipada');
});

test('carência comum, valor presente e liquidação mantêm hipóteses explícitas', async ({ page, isMobile }) => {
  const data = overview();
  Object.assign(data.rfqs[0].proposals[0].terms, { amortization: 'sac', fees_amount: 0, grace_months: 0, interest_rate_month: 1 });
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await mockSession(page, { data });
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#common-credit-scenario');
  await panel.locator(':scope > summary').click();
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('textbox', { name: 'Valor (R$)', exact: true }).fill('1000');
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByRole('spinbutton', { name: 'Prazo (meses)', exact: true }).fill('4');
  await panel.getByRole('form', { name: 'Premissas do cenário comum', exact: true }).getByLabel('Carência de principal (meses; juros pagos)').fill('2');
  await panel.getByRole('button', { name: 'Calcular cenário comum' }).click();
  const row = panel.locator('tr', { hasText: 'Banco Um' }).first();
  await expect(row).toContainText('1.035');
  await row.getByText('Ver cronograma').click();
  await row.getByLabel('Taxa de desconto (% ao mês)').fill('1');
  await row.getByRole('button', { name: 'Calcular valor presente' }).click();
  await expect(row).toContainText('Valor presente estimado: R$ 1.000');
  await row.getByLabel('Após período (zero para início)').fill('2');
  await row.getByLabel('Custo de liquidação (R$)').fill('5');
  await row.getByRole('button', { name: 'Estimar liquidação' }).click();
  await expect(row).toContainText('liquidação estimada R$ 1.005');
  await expect(row).toContainText('não substitui o saldo de quitação');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
