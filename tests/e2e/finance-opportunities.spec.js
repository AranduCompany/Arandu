import { test, expect } from '@playwright/test';
import { presentOpportunityPage, presentOpportunityDetail } from '../../lib/finance/opportunity-presenter.mjs';
// Mocks usam o apresentador real do servidor: o teste cobre a cópia que o usuário vê.
const ORG = '00000000-0000-4000-8000-0000000000a1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const P1 = '00000000-0000-4000-8000-0000000000d1';
const O1 = '00000000-0000-4000-8000-0000000000e1';
const O2 = '00000000-0000-4000-8000-0000000000e2';
const U2 = '00000000-0000-4000-8000-0000000000f2';
const renewal = { id: O1, organization_id: ORG, opportunity_type: 'contract_renewal', status: 'open', rule_version: 2, rule_snapshot: { parameters: { lead_days: 30, cooldown_days: 10 } },
  facts_snapshot: { notice_date: '2026-03-16', ends_on: '2026-04-15', days_to_notice: 15 }, current_facts: { notice_date: '2026-03-16', ends_on: '2026-04-15', days_to_notice: 14 },
  source_object_type: 'contract', source_object_id: C1, discriminator: '', deadline: '2026-03-16', opened_at: '2026-03-01T09:00:00Z', last_seen_at: '2026-03-02T09:00:00Z', possible_action: 'open_sourcing', reopen_count: 0, provider_id: P1 };
const concentration = { ...renewal, id: O2, opportunity_type: 'provider_concentration', rule_version: 1, rule_snapshot: { parameters: { max_share_pct: 60, cooldown_days: 30 } },
  facts_snapshot: { share_pct: 80, currency: 'BRL' }, current_facts: { share_pct: 80, currency: 'BRL' }, source_object_type: 'provider', source_object_id: P1, discriminator: 'BRL', deadline: null, possible_action: 'open_sourcing' };
const rules = [{ rule_key: 'contract_renewal', version: 2, enabled: true, parameters: { lead_days: 30, cooldown_days: 10 } }, { rule_key: 'provider_concentration', version: 1, enabled: true, parameters: { max_share_pct: 60, cooldown_days: 30 } }];

async function setup(page, { role = 'admin', fail = false, today = '2026-03-02', over = {} } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname.replace('/api/finance/', '');
    calls.push({ path, method: req.method(), query: Object.fromEntries(u.searchParams), body: req.postData() ? JSON.parse(req.postData()) : null });
    const json = (v, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Opportunity test group' }] });
    if (path === 'overview') return json({ ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Opportunity test group' }, providers: [{ id: P1, name: 'Banco fixture' }], contracts: [{ id: C1, title: 'Contrato fixture', status: 'active' }], rfqs: [], tasks: [] });
    if (path === 'members') return json({ ok: true, rows: [{ user_id: 'u1', role, display_name: 'Test actor' }, { user_id: U2, role: 'finance_manager', display_name: 'Revisora fixture' }], viewer_id: 'u1' });
    if (path === 'entities') return json({ ok: true, rows: [], scope: 'group', can_admin: role === 'admin' });
    if (path === 'opportunities' && req.method() === 'GET') return fail ? json({ ok: false, error: 'Falha controlada no teste' }, 503)
      : json({ ok: true, ...presentOpportunityPage({ rows: [renewal, concentration], summary: [{ status: 'open', opportunities: 2, due_30: 1, overdue: 0 }], next: null, rules, today, names: { over, contracts: { [C1]: 'Contrato fixture' }, providers: { [P1]: 'Banco fixture' }, owners: { [C1]: U2 } } }) });
    if (path === 'opportunities/detail') return json({ ok: true, ...presentOpportunityDetail({ opportunity: renewal, events: [{ created_at: '2026-03-01T09:00:00Z', event_type: 'opened', to_status: 'open', actor_id: null }], reviewers: [{ user_id: U2, display_name: 'Revisora fixture', role: 'finance_manager' }], entity: 'Entidade A', today, names: { over } }) });
    if (path.startsWith('opportunities/')) return json({ ok: true, id: O1, status: 'acknowledged' }, 201);
    if (path.startsWith('graph')) return json({ ok: true, rows: [], next_offset: null });
    return json({ ok: true, rows: [] });
  });
  return calls;
}

test('worklist explica fato, regra, fonte, prazo e ação possível; filtros no servidor', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/finance/opportunities.html');
  await expect(page.getByRole('heading', { name: 'Sinais da empresa', exact: true }).first()).toBeVisible();
  await expect(page.locator('.ledger-metric', { hasText: 'Ativos' }).locator('.ledger-value')).toHaveText('2');
  await expect(page.getByRole('cell', { name: /Aviso prévio em 16 de mar de 2026/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /80% dos limites aprovados em BRL.*máximo da sua política: 60%/ })).toBeVisible();
  // As regras vêm depois dos sinais; as que a empresa não configurou ficam recolhidas.
  const active = page.locator('.ledger-items li', { hasText: 'Concentração acima da política da sua empresa' });
  await expect(active).toContainText('v1'); await expect(active.locator('.tag')).toHaveText('Ativa');
  const missing = page.locator('.ledger-items li', { hasText: 'Utilização acima da política da sua empresa' });
  await expect(missing).toBeHidden();
  await page.getByText(/regras não configuradas/).click();
  await expect(missing).toContainText('O limite é definido pela sua empresa');
  await page.getByLabel('Estado').selectOption('open');
  await page.getByLabel('Prazo até').fill('2026-04-01');
  await expect.poll(() => calls.filter((c) => c.path === 'opportunities').at(-1)?.query).toMatchObject({ status: 'open', due_before: '2026-04-01' });
  for (const banned of [/recomend/i, /melhor banco/i, /cobrança indevida/i]) await expect(page.getByText(banned)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('o sinal leva à ação e diz com quem está; o nome abre o detalhe', async ({ page }) => {
  await setup(page);
  await page.goto('/finance/opportunities.html');
  const row = page.locator('.ledger-table tbody tr').first();
  await expect(row).toContainText('Com Revisora fixture');
  const act = row.getByRole('link', { name: /^Decidir a renovação/ });
  await expect(act).toHaveAttribute('href', new RegExp(`#contract-${C1}$`));
  // O que a regra sugere continua no detalhe; na lista, o botão já diz o que fazer.
  await expect(page.getByRole('columnheader', { name: 'Ação possível' })).toHaveCount(0);
  await row.getByRole('button', { name: /^Renovação de contrato se aproxima/ }).click();
  await expect(page.getByRole('dialog').getByText(/sugestão de trabalho, sem execução automática/)).toBeVisible();
});

test('regra que não roda há dias e renovação já resolvida: a lista diz as duas coisas', async ({ page }) => {
  await setup(page, { today: '2026-03-06', over: { [C1]: 'Novo contrato já assinado com Banco Novo' } });
  await page.goto('/finance/opportunities.html');
  const summary = page.locator('.ledger-card').first(), row = page.locator('.ledger-table tbody tr').first();
  await expect(summary).toContainText('Regras verificadas pela última vez em 02 de mar de 2026');
  await expect(summary.locator('.tag')).toHaveText('Verificação atrasada');
  // Dias contados de hoje, e não os 14 guardados quando a regra rodou.
  await expect(row).toContainText('(em 10 dias)');
  await expect(row).toContainText('Novo contrato já assinado com Banco Novo: não há renovação a decidir.');
  await expect(row.getByRole('link', { name: /^Ver o contrato/ })).toHaveAttribute('href', new RegExp(`#contract-${C1}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await row.getByRole('button', { name: /^Renovação de contrato se aproxima/ }).click();
  await expect(page.getByRole('dialog')).toContainText('não há renovação a decidir');
  await expect(page.getByRole('dialog').getByRole('button', { name: /Criar rascunho de solicitação/ })).toHaveCount(0);
});

test('quem só acompanha vê o detalhe no lugar da ação', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto('/finance/opportunities.html');
  const row = page.locator('.ledger-table tbody tr').first();
  await expect(row.getByRole('button', { name: /^Detalhe/ })).toBeVisible();
  await expect(row.getByRole('link', { name: /^Decidir a renovação/ })).toHaveCount(0);
});

test('o recorte fica no endereço, sobrevive ao recarregar e se desfaz de uma vez', async ({ page }) => {
  const calls = await setup(page); const last = () => calls.filter((c) => c.path === 'opportunities').at(-1)?.query;
  await page.goto('/finance/opportunities.html');
  await expect(page.locator('.ledger-table tbody tr')).toHaveCount(2);
  const clear = page.getByRole('button', { name: 'Limpar filtros' });
  await expect(clear).toBeHidden();
  await page.getByLabel('Estado').selectOption('open');
  await expect(page).toHaveURL(/[?&]status=open/);
  await page.reload();
  await expect(page.getByLabel('Estado')).toHaveValue('open');
  await expect.poll(last).toMatchObject({ status: 'open' });
  await clear.click();
  await expect(page.getByLabel('Estado')).toHaveValue('');
  await expect(page).not.toHaveURL(/status=/);
  await expect.poll(() => last()?.status).toBeUndefined();
  await expect(clear).toBeHidden();
});

test('detalhe com regra e histórico; revisão com revisor; RFQ só com confirmação', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/finance/opportunities.html?id=${O1}`);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/^Aviso prévio em 16 de mar de 2026/).first()).toBeVisible();
  await expect(dialog.getByText(/Antecedência \(dias\): 30.*Versão 2\./)).toBeVisible();
  await expect(dialog.getByText(/sugestão de trabalho, sem execução automática/)).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Abrir contrato' })).toHaveAttribute('href', /^\/finance\/contracts\.html\?abrir=contrato#contract-/);
  expect(await dialog.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d{2}-\d{2}|undefined|null|_/);
  await dialog.getByRole('button', { name: 'Iniciar revisão' }).click();
  const form = page.getByRole('dialog').last();
  await form.getByLabel(/^Revisor/).selectOption(U2);
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path === 'opportunities/transition')?.body).toMatchObject({ opportunity_id: O1, expected_status: 'open', to_status: 'under_review', reviewer_id: U2 });
  await page.goto(`/finance/opportunities.html?id=${O1}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Criar rascunho de solicitação' }).click();
  const rfq = page.getByRole('dialog').last();
  await rfq.getByRole('button', { name: 'Registrar', exact: true }).click();
  expect(calls.some((c) => c.path === 'opportunities/rfq')).toBe(false);
  await rfq.getByLabel('Confirmo criar o rascunho').check();
  await rfq.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path === 'opportunities/rfq')?.body).toMatchObject({ opportunity_id: O1, confirmed: true });
});

test('viewer lê sem ações materiais nem configuração de regra', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.goto(`/finance/opportunities.html?id=${O1}`);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Por que este sinal existe' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Configurar regra' })).toHaveCount(0);
});

test('indisponibilidade oferece recuperação sem inventar contagem', async ({ page }) => {
  await setup(page, { fail: true });
  await page.goto('/finance/opportunities.html');
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible();
  await expect(page.locator('.ledger-metric')).toHaveCount(0);
});

// Radar-to-Action: resultado e conclusão confirmada pela decisão registrada.
const RFQ = '00000000-0000-4000-8000-0000000000aa';
const DEC = '00000000-0000-4000-8000-0000000000ab';
const outcome = (over = {}) => ({ ok: true, opportunity: { ...renewal, status: 'acknowledged', linked_rfq_id: RFQ }, completion: [], absence: null,
  processes: [{ rfq: { id: RFQ, title: 'Renovação: Contrato fixture', status: 'comparing', href: `/finance/rfq.html?id=${RFQ}` }, proposals: [{ id: 'p1' }], external_proposals: [{ id: 'x1' }],
    decisions: [{ id: DEC, decided_at: '2026-03-10T15:00:00Z', rationale: 'Critérios da empresa' }], resulting_contracts: [], missing: ['resulting_contract_not_recorded'] }], ...over });

test('outcome: sinal mostra negociação, decisão e etapa ausente; conclusão exige confirmação e envia a decisão', async ({ page }) => {
  await setup(page);
  let state = outcome(); const posts = [];
  await page.route('**/api/finance/opportunities/outcome?*', (route) => route.fulfill({ json: state }));
  await page.route('**/api/finance/opportunities/complete-negotiation', (route) => { posts.push(route.request().postDataJSON());
    state = outcome({ completion: [{ id: 'ev', happened_at: '2026-03-11T10:00:00Z', metadata: { decision_id: DEC } }], opportunity: { ...renewal, status: 'acted', linked_rfq_id: RFQ } });
    return route.fulfill({ json: { ok: true, status: 'acted', decision_id: DEC, replayed: false } }); });
  await page.goto(`/finance/opportunities.html?id=${O1}`);
  const box = page.locator('#opportunity-outcome');
  await expect(box.getByRole('link', { name: 'Renovação: Contrato fixture' })).toHaveAttribute('href', new RegExp(`rfq\\.html\\?id=${RFQ}`));
  await expect(box).toContainText('1 pelo portal, 1 registradas pela empresa (canal externo)');
  await expect(box.locator('[data-missing="resulting_contract_not_recorded"]')).toBeVisible();
  await box.getByRole('button', { name: 'Concluir sinal com a decisão registrada' }).click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toContainText('Não aprova, não decide e não contrata nada');
  await dialog.locator('textarea').fill('Nova condição registrada no contrato');
  await dialog.getByRole('button', { name: 'Registrar conclusão' }).click();
  await expect(box.locator('[data-completed="true"]')).toBeVisible();
  expect(posts).toEqual([{ opportunity_id: O1, decision_id: DEC, expected_status: 'acknowledged', confirmed: true, resolution: 'Nova condição registrada no contrato' }]);
  await expect(box.getByRole('button', { name: /Concluir sinal/ })).toHaveCount(0);
});

test('outcome: resposta incerta consulta o resultado antes de nova tentativa; sem decisão não há conclusão', async ({ page }) => {
  await setup(page);
  let state = outcome(); let calls = 0;
  await page.route('**/api/finance/opportunities/outcome?*', (route) => { calls += 1; return route.fulfill({ json: state }); });
  await page.route('**/api/finance/opportunities/complete-negotiation', (route) => {
    state = outcome({ completion: [{ id: 'ev', happened_at: '2026-03-11T10:00:00Z', metadata: { decision_id: DEC } }] });
    return route.fulfill({ status: 504, json: { ok: false, error: 'Tempo esgotado.' } }); });
  await page.goto(`/finance/opportunities.html?id=${O1}`);
  const box = page.locator('#opportunity-outcome');
  await box.getByRole('button', { name: 'Concluir sinal com a decisão registrada' }).click();
  await page.getByRole('dialog').last().locator('textarea').fill('Concluído após decisão');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Registrar conclusão' }).click();
  await expect(page.getByText('A conclusão foi registrada (confirmado no servidor).')).toBeVisible();
  await expect(box.locator('[data-completed="true"]')).toBeVisible();
  expect(calls).toBeGreaterThanOrEqual(2);
});

test('outcome: sinal sem negociação explica a ausência; leitor não conclui', async ({ page }) => {
  await setup(page, { role: 'viewer' });
  await page.route('**/api/finance/opportunities/outcome?*', (route) => route.fulfill({ json: { ok: true, opportunity: { ...concentration }, processes: [], completion: [], absence: 'no_linked_negotiation' } }));
  await page.goto(`/finance/opportunities.html?id=${O2}`);
  await expect(page.locator('#opportunity-outcome')).toContainText('nenhuma solicitação é criada automaticamente');
  await expect(page.locator('#opportunity-outcome').getByRole('button')).toHaveCount(0);
});
