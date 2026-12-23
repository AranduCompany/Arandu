import { test, expect } from '@playwright/test';
import { pagedRfqs } from './helpers/rfq-pages.js';
import { mkdir, readFile } from 'node:fs/promises';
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
  ['/finance/passport.html', 'Financial Passport'],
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

test('estrutura capitalizada, custos e amortizações são revisáveis no navegador', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await page.getByRole('tab', { name: 'Comparação' }).click();
  const panel = page.locator('#structured-credit-simulator');
  await panel.locator(':scope > summary').click();
  const structure = panel.getByRole('form', { name: 'Premissas da estrutura financeira', exact: true });
  const refinancing = panel.getByRole('form', { name: 'Premissas do refinanciamento', exact: true });
  await structure.getByLabel('Principal liberado (R$)', { exact: true }).fill('1000');
  await structure.getByLabel('Taxa efetiva mensal (%)', { exact: true }).fill('1');
  await structure.getByLabel('Prazo total (meses)', { exact: true }).fill('4');
  await structure.getByLabel('Carência capitalizada (meses)', { exact: true }).fill('2');
  await structure.getByLabel('Estrutura', { exact: true }).selectOption('sac');
  await structure.getByRole('button', { name: 'Calcular estrutura financeira' }).click();
  await expect(panel).toContainText('R$ 1.035,40');
  await expect(panel.locator('tbody tr')).toHaveCount(4);
  await structure.getByLabel('Taxa efetiva mensal (%)', { exact: true }).fill('0');
  await structure.getByLabel('Custos financiados (R$)', { exact: true }).fill('100');
  await structure.getByLabel('Custos à vista (R$)', { exact: true }).fill('20');
  await structure.getByLabel('Custos por período: período=valor (R$)', { exact: true }).fill('1=5\n4=5');
  await structure.getByRole('button', { name: 'Calcular estrutura financeira' }).click();
  await expect(panel).toContainText('líquido recebido R$ 980');
  await expect(panel).toContainText('R$ 1.110');
  await structure.getByLabel('Estrutura', { exact: true }).selectOption('custom');
  await structure.getByLabel('Custos financiados (R$)', { exact: true }).fill('0');
  await structure.getByLabel('Custos à vista (R$)', { exact: true }).fill('0');
  await structure.getByLabel('Custos por período: período=valor (R$)', { exact: true }).fill('');
  await structure.getByLabel('Carência capitalizada (meses)', { exact: true }).fill('0');
  await structure.getByLabel('Amortizações personalizadas: período=valor (R$)', { exact: true }).fill('1=200\n4=700');
  await structure.getByLabel('Amortizações extraordinárias: período=valor (R$)', { exact: true }).fill('2=100');
  await structure.getByRole('button', { name: 'Calcular estrutura financeira' }).click();
  await expect(panel.locator('[role="alert"]')).toHaveCount(0);
  const pendingDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Exportar cenário com versões' }).click();
  const download = await pendingDownload;
  const payload = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(payload.versions).toHaveLength(1);
  expect(payload.versions[0].input.system).toBe('custom');
  await panel.getByLabel('Importar cenário JSON').setInputFiles({ name: 'scenario.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  await expect(panel).toContainText('Cenário importado: 1 versões');
  const history = structuredClone(payload);
  history.versions.push({ ...history.versions[0], number: 2, assumptions: 'Alternativa a 1%', input: { ...history.versions[0].input, monthlyRatePct: 1 } });
  await panel.getByLabel('Importar cenário JSON').setInputFiles({ name: 'history.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(history)) });
  await expect(panel).toContainText('Cenário importado: 2 versões');
  await panel.getByRole('button', { name: 'Comparar versões do arquivo', exact: true }).click();
  await expect(panel).toContainText('Pagamentos: R$ 1.000 → R$ 1.032. Diferença R$ 32,00.');
  await panel.getByLabel('Versão alternativa do arquivo').selectOption('1');
  await panel.getByRole('button', { name: 'Carregar versão alternativa no simulador', exact: true }).click();
  await expect(structure.getByLabel('Taxa efetiva mensal (%)', { exact: true })).toHaveValue('0');

  await refinancing.getByLabel('Refinanciamento após período', { exact: true }).fill('2');
  await refinancing.getByLabel('Custo conhecido de liquidação (R$)', { exact: true }).fill('5');
  await refinancing.getByLabel('Nova taxa efetiva mensal (%)', { exact: true }).fill('0');
  await refinancing.getByLabel('Novo prazo total (meses)', { exact: true }).fill('2');
  await refinancing.getByLabel('Novos custos à vista (R$)', { exact: true }).fill('10');
  await refinancing.getByLabel('Taxa mensal de desconto comum (%)', { exact: true }).fill('0');
  await refinancing.getByRole('button', { name: 'Comparar refinanciamento', exact: true }).click();
  await expect(panel).toContainText('Refinanciar R$ 715. Diferença');
  await expect(panel).toContainText('Liquidação estimada R$ 705');
  await expect(panel).toContainText('pagamentos e custos à vista R$ 715');
  await panel.getByLabel('Primeiro vencimento projetado', { exact: true }).fill('2027-01-15');
  await panel.getByRole('button', { name: 'Projetar calendário de captação', exact: true }).click();
  await expect(panel).toContainText('15/01/2027: pagamento projetado R$ 200');
  await expect(panel).toContainText('16/12/2026 pela antecedência informada');



  await structure.getByLabel('Amortizações extraordinárias: período=valor (R$)', { exact: true }).fill('2=2000');
  await structure.getByRole('button', { name: 'Calcular estrutura financeira' }).click();
  await expect(panel.getByRole('alert')).toContainText('excede o saldo');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('cenário da organização é retomado após recarregar o Financial Lab', async ({ page }) => {
  await mockSession(page);
  const scenario = { id: '00000000-0000-4000-8000-0000000000c1', name: 'Meu cenário' };
  const versions = [];
  await page.route('**/api/finance/lab-scenarios**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/create')) {
      const body = request.postDataJSON();
      expect(body.organization_id).toBe(ORG);
      expect(body.input.principal).toBe(100.01);
      versions.push({ version: 1, methodology: 'structured-credit-v1', inputs: body.input, assumptions: body.assumptions });
      return route.fulfill({ json: { ok: true, scenario, version: versions[0] } });
    }
    return route.fulfill({ json: { ok: true, rows: path.endsWith('/versions') ? versions : versions.length ? [scenario] : [] } });
  });
  async function openLab() {
    await page.goto(`/finance/rfq.html?id=${RFQ}`);
    await page.getByRole('tab', { name: 'Comparação' }).click();
    const panel = page.locator('#structured-credit-simulator');
    await panel.locator(':scope > summary').click();
    return panel;
  }
  let panel = await openLab();
  const principal = () => panel.getByLabel('Principal liberado (R$)', { exact: true });
  await expect(panel.getByText('Nenhum cenário salvo na organização.')).toBeVisible();
  await principal().fill('100.01');
  await panel.getByLabel('Taxa efetiva mensal (%)', { exact: true }).fill('0');
  await panel.getByLabel('Prazo total (meses)', { exact: true }).fill('2');
  await panel.getByRole('button', { name: 'Calcular estrutura financeira' }).click();
  await panel.getByRole('button', { name: 'Salvar novo cenário' }).click();
  await expect(panel.getByText('Cenário salvo na organização.')).toBeVisible();
  panel = await openLab();
  await expect(panel.getByLabel('Cenário salvo', { exact: true })).toHaveValue(scenario.id);
  await panel.getByRole('button', { name: 'Abrir cenário salvo' }).click();
  await expect(principal()).toHaveValue('100.01');
  await expect(panel.getByText(/Dívida inicial R\$\s100,01/)).toBeVisible();
});

test('análise recolhida baixa o próprio código ao abrir; sem rede, avisa e recarregar recupera', async ({ page }) => {
  await mockSession(page);
  let block = true, asked = 0;
  await page.route(/\/assets\/structured-simulator-[^/]+\.js$/, (route) => { asked += 1; return block ? route.abort('internetdisconnected') : route.continue(); });
  await page.goto(`/finance/rfq.html?id=${RFQ}#comparacao`);
  const panel = page.locator('#structured-credit-simulator');
  const summary = panel.locator(':scope > summary');
  await expect(summary).toHaveText('Estruturar crédito: carência capitalizada, amortizações e custos');
  expect(asked).toBe(0);
  await summary.click();
  await expect(panel.getByRole('alert')).toContainText('Uma parte da página não carregou');
  block = false;
  await panel.getByRole('button', { name: 'Recarregar a página' }).click();
  // Aberta pelo teclado: o conteúdo entra no lugar, a análise continua aberta e o foco continua no resumo.
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('form', { name: 'Premissas da estrutura financeira', exact: true })).toBeVisible();
  await expect(summary).toBeFocused();
  await summary.click();
  await expect(panel.getByRole('form', { name: 'Premissas da estrutura financeira', exact: true })).toBeHidden();
});
