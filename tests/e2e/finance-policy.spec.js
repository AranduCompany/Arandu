import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// Policy & Approval Engine v2 na interface publicada: governança em
// Configurações, editor de versão com validação, prévia do plano no pedido de
// aprovação (indicação por etapa), linha do tempo da policy no pedido gravado
// e exceção. A sessão é simulada por `page.route`; precedência, SoD, versão
// imutável e isolamento são provados em tests/database/financial-policy-engine.sql.

const ORG = '00000000-0000-4000-8000-0000000000a1';
const RFQ = '00000000-0000-4000-8000-0000000000b1';
const ENTITY_A = '00000000-0000-4000-8000-00000000e0a1';
const POLICY_GROUP = '00000000-0000-4000-8000-0000000001a1';
const VERSION_GROUP = '00000000-0000-4000-8000-0000000001b1';
const REQUEST = '00000000-0000-4000-8000-0000000001c1';
const STAGE_LOCAL = '00000000-0000-4000-8000-0000000001d1';
const STAGE_GROUP = '00000000-0000-4000-8000-0000000001d2';
const U = { paula: 'u1', rui: 'u2', ana: 'u3', bia: 'u4' };

const GROUP_DOCUMENT = {
  rules: [
    { id: 'above_1m', label: 'Acima de R$ 1 milhão exige tesouraria do grupo', when: [{ fact: 'amount', op: 'gte', value: 1000000, currency: 'BRL' }],
      stages: [{ key: 'group_treasury', label: 'Tesouraria do grupo', sequence: 2, roles: ['admin', 'finance_manager'], scope: 'group', min_approvals: 1, due_hours: 24 }] },
    { id: 'competition', label: 'Crédito exige ao menos duas propostas', when: [{ fact: 'product', op: 'in', value: ['credit'] }], requirements: { min_proposals: 2 } }
  ],
  sod: { requester_cannot_decide: true }, exception_approver_roles: ['admin'], expire_after_hours: 336
};
const POLICIES = { ok: true, can_admin: true, flags: [{ key: 'sanctions_review', label: 'Revisão de sanções', kind: 'compliance', active: true }], rows: [
  { id: POLICY_GROUP, legal_entity_id: null, name: 'Alçadas do grupo', status: 'active', versions: [
    { id: VERSION_GROUP, policy_id: POLICY_GROUP, version: 2, status: 'active', document: GROUP_DOCUMENT, change_note: 'Sobe o limite', activated_by: U.paula, activated_at: '2026-10-01T12:00:00Z' },
    { id: '00000000-0000-4000-8000-0000000001b0', policy_id: POLICY_GROUP, version: 1, status: 'superseded', document: GROUP_DOCUMENT, activated_by: U.paula, activated_at: '2026-09-01T12:00:00Z', ended_at: '2026-10-01T12:00:00Z' }
  ] }
] };
const STAGES = [
  { key: 'entity.local', label: 'Aprovação local', sequence: 1, roles: ['finance_manager', 'analyst'], scope: 'entity', min_approvals: 1, due_hours: 48, allow_delegation: true, sources: [] },
  { key: 'group.group_treasury', label: 'Tesouraria do grupo', sequence: 2, roles: ['admin', 'finance_manager'], scope: 'group', min_approvals: 1, due_hours: 24, allow_delegation: true, sources: [] }
];
const EVALUATION = {
  engine: 'policy', approval_required: true,
  policies: [{ version_id: VERSION_GROUP, version: 2, name: 'Alçadas do grupo', scope: 'group' }, { version_id: 'v-a', version: 1, name: 'Alçada local A', scope: 'entity' }],
  matched: [{ policy_version_id: VERSION_GROUP, rule_id: 'above_1m', label: 'Acima de R$ 1 milhão exige tesouraria do grupo', conservative: false, unknown_facts: [] },
    { policy_version_id: VERSION_GROUP, rule_id: 'competition', label: 'Crédito exige ao menos duas propostas', conservative: false, unknown_facts: [] },
    { policy_version_id: 'v-a', rule_id: 'local', label: 'Toda operação da A passa pelo aprovador local', conservative: false, unknown_facts: [] }],
  stages: STAGES, blockers: [{ policy_version_id: VERSION_GROUP, rule_id: 'competition', kind: 'min_proposals', required: 2, actual: 1 }],
  requirements: { min_proposals: 2, justification: false }, unknown_facts: [], sod: { requester_cannot_decide: true, decider_not_sole_final_approver: true }
};
const PROPOSAL = { id: 'p1', provider_id: 'x1', provider_name: 'Banco Um', status: 'submitted', version: 1, rfq_revision: 1, submitted_at: '2026-09-10T10:00:00Z',
  terms: { offered_amount: 2000000, interest_rate_month: 1.4, term_months: 24 } };
const OVERVIEW = { ok: true, organization: { id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }, profile: [], providers: [], contracts: [], tasks: [],
  rfqs: [{ id: RFQ, title: 'Capital de giro Alimentos', product: 'credit', status: 'comparing', revision: 1, response_deadline: '2027-10-01', legal_entity_id: ENTITY_A,
    demand: { amount: 2000000, purpose: 'capital_de_giro', term_months: 24 }, invites_count: 1, owner_id: U.paula, created_at: '2026-09-01T10:00:00Z', proposals: [PROPOSAL] }] };
const MEMBERS = [
  { user_id: U.paula, role: 'admin', entity_scope: 'group', display_name: 'Paula Nogueira', title: 'Tesouraria' },
  { user_id: U.rui, role: 'finance_manager', entity_scope: 'entities', display_name: 'Rui Tavares', title: 'Financeiro Alimentos' },
  { user_id: U.ana, role: 'finance_manager', entity_scope: 'group', display_name: 'Ana Lima', title: 'Tesouraria do grupo' },
  { user_id: U.bia, role: 'viewer', entity_scope: 'group', display_name: 'Bia Souza', title: 'Controladoria' }
];
function policyRequest({ viewerCanAct = false } = {}) {
  return { id: REQUEST, organization_id: ORG, rfq_id: RFQ, proposal_id: 'p1', proposal_version: 1, requested_by: U.rui, requested_at: '2026-10-02T10:00:00Z', status: 'pending',
    rationale: 'Linha com o banco de relacionamento.', policy_snapshot: EVALUATION, policy_version_ids: [VERSION_GROUP, 'v-a'], evaluated_at: '2026-10-02T10:00:00Z', expires_at: '2026-10-16T10:00:00Z',
    engine: 'policy', viewer_can_act: viewerCanAct,
    stages: [{ ...STAGES[0], id: STAGE_LOCAL, stage_key: 'entity.local', status: 'approved' }, { ...STAGES[1], id: STAGE_GROUP, stage_key: 'group.group_treasury', status: 'active', due_at: '2026-10-05T10:00:00Z' }],
    steps: [{ id: 's1', request_id: REQUEST, position: 1, approver_id: U.bia, status: 'approved', stage_id: STAGE_LOCAL, acted_at: '2026-10-02T12:00:00Z', acted_by: U.bia },
      { id: 's2', request_id: REQUEST, position: 2, approver_id: U.paula, status: 'pending', stage_id: STAGE_GROUP }],
    exceptions: [{ id: 'e1', request_id: REQUEST, policy_version_id: VERSION_GROUP, rule_id: 'competition', requested_by: U.rui, reason_code: 'market_constraint', reason: 'Só um banco atende no prazo', evidence: [{ label: 'Ata', reference: 'Comitê 2026-09' }], status: 'requested', created_at: '2026-10-02T11:00:00Z' }] };
}

async function mockSession(page, { approvals = [], preview = EVALUATION, deadlinesGate = null } = {}) {
  const calls = [];
  await page.route('**/api/finance/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/finance/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path, body });
    const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (path === 'organizations') return json({ ok: true, rows: [{ id: ORG, kind: 'BUYER', legal_name: 'Grupo Vitta' }] });
    if (path === 'overview') return json(OVERVIEW);
    if (path === 'members') return json({ ok: true, rows: MEMBERS, viewer_id: U.paula });
    if (path === 'entities') return json({ ok: true, rows: [{ id: ENTITY_A, organization_id: ORG, kind: 'legal_entity', parent_id: null, legal_name: 'Vitta Alimentos Ltda', short_name: 'Alimentos', currency: 'BRL', status: 'active', depth: 0 }], scope: 'group', can_admin: true, base_currency: 'BRL' });
    if (path === 'entity-scopes') return json({ ok: true, rows: [], viewer_id: U.paula });
    if (path === 'approval-policies' && request.method() === 'GET') return json(POLICIES);
    if (path === 'approval-policies' && request.method() === 'POST') return json({ ok: true, version_id: '00000000-0000-4000-8000-0000000001b9' }, 201);
    if (path === 'approval-policies/preview') return preview ? json({ ok: true, evaluation: preview }) : json({ ok: false }, 404);
    if (path === 'approval-policies/simulate') return json({ ok: true, evaluation: { ...EVALUATION, simulation: true } });
    if (path === 'approval-policies/process-deadlines') { await deadlinesGate; return json({ ok: true, processed: 2 }); }
    if (path === 'approval-delegations') return json({ ok: true, rows: [], viewer_id: U.paula });
    if (path === 'approvals') return json({ ok: true, rows: approvals, viewer_id: U.paula });
    if (path === 'approvals/request') return json({ ok: true, id: REQUEST, engine: 'policy' }, 201);
    if (path === 'approvals/act') return json({ ok: true, status: 'pending' });
    if (path === 'approval-exceptions/decide') return json({ ok: true, request_status: 'approved' });
    if (['notifications', 'decisions', 'events', 'comments', 'rfq-revisions', 'tasks', 'notification-preferences', 'scorecard-templates'].includes(path) || path.startsWith('private-documents')) return json({ ok: true, rows: [] });
    if (path === 'approval-policy') return json({ ok: true, required_for_decision: false });
    if (path === 'signals') return json({ ok: true });
    return json({ ok: false }, 404);
  });
  return calls;
}

const TEMPLATE = { id: 't1', template_key: 'relacionamento_bancario', version: 2, name: 'Relacionamento bancário', status: 'active',
  criteria: [{ key: 'atendimento', label: 'Atendimento', weight: 60, scale_max: 5 }, { key: 'prazo_de_resposta', label: 'Prazo de resposta', weight: 40, scale_max: 10 }] };

async function noHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test('governança: política do grupo com versão, regras e histórico; editor valida antes de salvar', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto('/finance/settings.html#governanca');
  const section = page.locator('#governanca');
  await expect(section.getByRole('heading', { name: 'Governança: políticas de aprovação' })).toBeVisible();
  const card = section.locator('.policy-card', { hasText: 'Alçadas do grupo' });
  await expect(card.getByText(/versão 2 ativa desde/)).toBeVisible();
  await expect(card.getByText('Acima de R$ 1 milhão exige tesouraria do grupo')).toBeVisible();
  await expect(card.getByText(/Quando: Valor da operação maior ou igual a R\$ 1\.000\.000/)).toBeVisible();
  await expect(card.getByText(/Quem pede a aprovação não registra a decisão/)).toBeVisible();
  await card.getByText('Histórico de versões (2)').click();
  await expect(card.getByText(/substituída/)).toBeVisible();
  // Entidade sem policy: admin vê o convite para criar.
  await expect(section.locator('.policy-card', { hasText: 'Alimentos' }).getByRole('button', { name: 'Criar política' })).toBeVisible();
  await noHorizontalOverflow(page);

  await card.getByRole('button', { name: 'Nova versão' }).click();
  const drawer = page.locator('dialog.drawer');
  await expect(drawer.getByRole('heading', { name: /Nova versão/ })).toBeVisible();
  // Regra sem nada exigido é recusada antes de chegar à API.
  const firstRule = drawer.locator('.policy-rule-editor').first();
  await firstRule.getByRole('button', { name: 'Remover etapa' }).click();
  await drawer.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(drawer.getByRole('alert')).toContainText(/precisa exigir/);
  expect(calls.some((call) => call.method === 'POST' && call.path === 'approval-policies')).toBe(false);
  // Corrige com mínimo de propostas e salva: o documento sai estruturado.
  await firstRule.getByLabel('Mínimo de propostas').fill('3');
  await drawer.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect.poll(() => calls.find((call) => call.method === 'POST' && call.path === 'approval-policies')?.body?.document?.rules?.[0]?.requirements?.min_proposals).toBe(3);
  const saved = calls.find((call) => call.method === 'POST' && call.path === 'approval-policies').body;
  expect(saved.legal_entity_id).toBeNull();
  expect(JSON.stringify(saved.document)).not.toMatch(/_keyEdited|_idEdited/);
});

test('pedido de aprovação: prévia mostra política, regras, plano local → tesouraria e bloqueio; envia indicações por etapa', async ({ page }) => {
  const calls = await mockSession(page);
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const form = page.locator('#approval-request');
  await expect(form.getByText(/Política aplicável: Alçadas do grupo v2 \(grupo\) \+ Alçada local A v1 \(entidade\)/)).toBeVisible();
  await expect(form.getByText('Acima de R$ 1 milhão exige tesouraria do grupo')).toBeVisible();
  await expect(form.getByText(/A regra exige ao menos 2 propostas; há 1/)).toBeVisible();
  // Etapa local só lista quem tem concessão de entidade; tesouraria só escopo de grupo.
  const local = form.locator('fieldset', { hasText: '1. Aprovação local' });
  await expect(local.getByText(/Rui Tavares/)).toBeVisible();
  await expect(local.getByText(/Ana Lima/)).toHaveCount(0);
  const treasury = form.locator('fieldset', { hasText: '2. Tesouraria do grupo' });
  await expect(treasury.getByText(/Ana Lima/)).toBeVisible();
  await expect(treasury.getByText(/Rui Tavares/)).toHaveCount(0);
  await form.locator('textarea[name="rationale"]').fill('Linha com o banco de relacionamento.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect(form.getByRole('alert')).toContainText('Aprovação local');
  await local.getByLabel(/Rui Tavares/).check();
  await treasury.getByLabel(/Ana Lima/).check();
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'approvals/request')?.body?.assignments).toEqual({ 'entity.local': [U.rui], 'group.group_treasury': [U.ana] });
  expect(calls.find((call) => call.path === 'approvals/request').body.approver_ids).toBeUndefined();
});

test('sem política (ou transporte sem o engine), o pedido continua com aprovadores em ordem', async ({ page }) => {
  const calls = await mockSession(page, { preview: null });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const form = page.locator('#approval-request');
  await expect(form.getByText('Aprovadores, na ordem em que devem decidir')).toBeVisible();
  await form.getByLabel(/Ana Lima/).check();
  await form.locator('textarea[name="rationale"]').fill('Sem política configurada.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'approvals/request')?.body?.approver_ids).toEqual([U.ana]);
});

test('pedido gravado: linha do tempo da política, prazo, exceção e motivo estruturado ao devolver', async ({ page }) => {
  const calls = await mockSession(page, { approvals: [policyRequest({ viewerCanAct: true })] });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const card = page.locator(`#request-${REQUEST}`);
  await expect(card.getByText(/Política: Alçadas do grupo v2 \+ Alçada local A v1/)).toBeVisible();
  await expect(card.getByText('1. Aprovação local')).toBeVisible();
  await expect(card.getByText(/2\. Tesouraria do grupo/)).toBeVisible();
  await expect(card.getByText(/Aguardando · prazo/)).toBeVisible();
  await expect(card.getByText('1 de 2 etapas', { exact: false })).toBeVisible();
  await expect(card.getByText(/Só um banco atende no prazo/)).toBeVisible();
  await expect(card.getByText('Você é aprovador(a) de uma etapa ativa.')).toBeVisible();
  // Devolver com motivo estruturado.
  await card.getByLabel('Motivo ao devolver ou rejeitar (opcional)').selectOption('risk_review');
  await card.getByRole('button', { name: 'Pedir alterações' }).click();
  const why = page.getByRole('dialog', { name: 'Pedir alterações' });
  await why.getByLabel('Motivo').fill('Revisar a garantia exigida');
  // Escape com o motivo escrito pergunta antes de descartar.
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Descartar o que foi preenchido?' }).getByRole('button', { name: 'Continuar preenchendo' }).click();
  await expect(why.getByLabel('Motivo')).toHaveValue('Revisar a garantia exigida');
  // Recusa do servidor não apaga o motivo: a nova tentativa já o traz.
  await page.route('**/api/finance/approvals/act', (route) => route.fulfill({ status: 409, json: { ok: false, error: 'O pedido mudou. Tente de novo.' } }), { times: 1 });
  await why.getByRole('button', { name: 'Pedir alterações' }).click();
  await card.getByRole('button', { name: 'Pedir alterações' }).click();
  await expect(why.getByLabel('Motivo')).toHaveValue('Revisar a garantia exigida');
  await why.getByRole('button', { name: 'Pedir alterações' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'approvals/act')?.body).toEqual({ request_id: REQUEST, action: 'changes_requested', comment: 'Revisar a garantia exigida', reason_code: 'risk_review' });
  await noHorizontalOverflow(page);
});

test('exceção: admin que não pediu decide com motivo registrado', async ({ page }) => {
  const calls = await mockSession(page, { approvals: [policyRequest()] });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const card = page.locator(`#request-${REQUEST}`);
  await card.getByRole('button', { name: 'Aprovar exceção' }).click();
  await page.getByRole('dialog').getByLabel('Motivo da decisão').fill('Aceita pelo comitê');
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar exceção' }).click();
  await expect.poll(() => calls.find((call) => call.path === 'approval-exceptions/decide')?.body).toEqual({ exception_id: 'e1', decision: 'approved', comment: 'Aceita pelo comitê' });
});

test('caixa de aprovações usa a vez informada pelo servidor (etapa ativa própria ou delegada)', async ({ page }) => {
  await mockSession(page, { approvals: [policyRequest({ viewerCanAct: true })] });
  await page.goto('/finance/approvals.html');
  await expect(page.getByRole('tab', { name: /Aguardando você/ })).toContainText('1');
  const row = page.locator(`#request-${REQUEST}`);
  await expect(row.getByText('Aguardando você')).toBeVisible();
  // Quem decide vê as condições-chave antes dos botões, sem abrir o contexto.
  const terms = row.locator('.key-terms');
  await expect(terms).toContainText('R$ 2.000.000');
  await expect(terms).toContainText('1,4');
  await expect(terms).toContainText('24 meses');
  await noHorizontalOverflow(page);
});

test('pedido desatualizado não conta como pendência de quem decide nem mostra botões', async ({ page }) => {
  await mockSession(page, { approvals: [{ ...policyRequest({ viewerCanAct: true }), stale: true }] });
  await page.goto('/finance/approvals.html');
  await expect(page.getByRole('tab', { name: /Aguardando você/ })).not.toContainText('1');
  await expect(page.getByText('Nenhuma decisão esperando por você')).toBeVisible();
});

test('ação em andamento: clicar de novo não manda a mesma gravação duas vezes', async ({ page }) => {
  let release;
  const calls = await mockSession(page, { deadlinesGate: new Promise((resolve) => { release = resolve; }) });
  await page.goto('/finance/settings.html#governanca');
  const run = page.getByRole('button', { name: 'Processar prazos de aprovação agora' });
  await run.click();
  await expect(run).toHaveAttribute('aria-busy', 'true');
  await run.click();
  await run.press('Enter');
  release();
  await expect(page.getByText('2 pendências de prazo tratadas: escaladas ou expiradas.')).toBeVisible();
  await expect(run).not.toHaveAttribute('aria-busy', 'true');
  expect(calls.filter((call) => call.path === 'approval-policies/process-deadlines')).toHaveLength(1);
  // Terminada a primeira, a ação volta a funcionar.
  await run.click();
  await expect.poll(() => calls.filter((call) => call.path === 'approval-policies/process-deadlines').length).toBe(2);
});

test('erro da plataforma sem corpo da API: mensagem em português; escrita avisa que o resultado é incerto', async ({ page }) => {
  await mockSession(page);
  let status = 504;
  await page.route('**/api/finance/approval-policies/process-deadlines', (route) => route.fulfill({ status, contentType: 'text/html', body: '<html><body>An error occurred with your deployment</body></html>' }));
  await page.goto('/finance/settings.html#governanca');
  const run = page.getByRole('button', { name: 'Processar prazos de aprovação agora' });
  await run.click();
  await expect(page.getByText(/O servidor não confirmou a operação: não foi possível saber se ela foi registrada\. Recarregue a página e confira antes de repetir\./)).toBeVisible();
  await expect(page.getByText(/Falha 504|An error occurred/)).toHaveCount(0);
  status = 503;
  await run.click();
  await expect(page.getByText(/O serviço está temporariamente indisponível\. Tente novamente em instantes\./)).toBeVisible();
});

test('início e solicitação usam a mesma vez da caixa: etapa delegada aparece, pedido desatualizado não', async ({ page }) => {
  // Etapa ativa delegada a quem vê: o próximo passo em ordem é de outra pessoa.
  const delegated = policyRequest({ viewerCanAct: true });
  delegated.steps = delegated.steps.map((step) => (step.status === 'pending' ? { ...step, approver_id: U.ana } : step));
  await mockSession(page, { approvals: [delegated] });
  await page.goto('/finance/dashboard.html');
  await expect(page.getByText('Aprovar: Capital de giro Alimentos')).toBeVisible();
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.getByRole('link', { name: 'Decidir aprovação' })).toBeVisible();
});

test('pedido desatualizado não vira "Aprovar" no início nem "Decidir aprovação" na solicitação', async ({ page }) => {
  await mockSession(page, { approvals: [{ ...policyRequest({ viewerCanAct: true }), stale: true }] });
  await page.goto('/finance/dashboard.html');
  await expect(page.locator('#view')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.getByText('Aprovar: Capital de giro Alimentos')).toHaveCount(0);
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.getByRole('link', { name: 'Acompanhar aprovação' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Decidir aprovação' })).toHaveCount(0);
});

test('prévia da política que falha não vira "sem política": o pedido não sai com aprovadores livres', async ({ page }) => {
  const calls = await mockSession(page);
  // A página carrega normalmente; só a prévia da proposta escolhida falha (5xx).
  let failing = true;
  await page.route('**/api/finance/approval-policies/preview', (route) => {
    const body = route.request().postDataJSON() || {};
    return failing && body.proposal_id
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Serviço temporariamente indisponível.' }) })
      : route.fallback();
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const form = page.locator('#approval-request');
  await form.getByRole('radio').first().check();
  await expect(form.getByRole('alert').filter({ hasText: 'Não conseguimos conferir a política de aprovação desta proposta' })).toBeVisible();
  await expect(form.getByText('Aprovadores, na ordem em que devem decidir')).toHaveCount(0);
  await form.locator('textarea[name="rationale"]').fill('Contexto para aprovação.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect(form.getByText('A política desta proposta ainda não foi conferida')).toBeVisible();
  expect(calls.filter((call) => call.path === 'approvals/request')).toHaveLength(0);
  // Quando a prévia volta, o fluxo da policy reaparece pelo "Tentar novamente".
  failing = false;
  await form.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(form.getByText('Não conseguimos conferir a política')).toHaveCount(0);
});

test('aprovador que perdeu o acesso: voto recusado não reabre os botões nem parece registrado', async ({ page }) => {
  const calls = await mockSession(page, { approvals: [policyRequest({ viewerCanAct: true })] });
  await page.route('**/api/finance/approvals/act', (route) => {
    calls.push({ path: 'approvals/act', body: route.request().postDataJSON() });
    return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'forbidden', error: 'Sua conta não tem permissão para esta ação.' }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const card = page.locator(`#request-${REQUEST}`);
  await card.locator('.approval-actions').getByRole('button', { name: 'Aprovar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect(card.locator('.approval-actions').getByRole('alert')).toContainText('Você não pode mais decidir este pedido');
  await expect(card.locator('.approval-actions').getByRole('alert')).toContainText('Nada foi registrado');
  await expect(card.locator('.approval-actions').getByRole('button', { name: 'Aprovar', exact: true })).toHaveCount(0);
  await expect(page.getByText('Aprovação registrada')).toHaveCount(0);
  expect(calls.filter((call) => call.path === 'approvals/act')).toHaveLength(1);
});

test('voto sem resposta do servidor: a tela pede conferência antes de votar de novo', async ({ page }) => {
  await mockSession(page, { approvals: [policyRequest({ viewerCanAct: true })] });
  await page.route('**/api/finance/approvals/act', (route) => route.abort('failed'));
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const card = page.locator(`#request-${REQUEST}`);
  await card.locator('.approval-actions').getByRole('button', { name: 'Aprovar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Aprovar' }).click();
  await expect(card.locator('.approval-actions').getByRole('alert')).toContainText('Não confirmamos se a sua decisão foi registrada');
  await expect(card.getByRole('button', { name: 'Conferir o pedido' })).toBeVisible();
  await expect(card.locator('.approval-actions').getByRole('button', { name: 'Aprovar', exact: true })).toHaveCount(0);
});

test('pedido de aprovação sem resposta: não reabre o envio; sessão expirada oferece entrar em outra aba', async ({ page }) => {
  const calls = await mockSession(page, { preview: null });
  let mode = 'network';
  await page.route('**/api/finance/approvals/request', (route) => {
    calls.push({ path: 'approvals/request' });
    return mode === 'network' ? route.abort('failed') : route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Sessão inválida.' }) });
  });
  await page.goto(`/finance/rfq.html?id=${RFQ}#aprovacoes`);
  const form = page.locator('#approval-request');
  await form.getByLabel(/Ana Lima/).check();
  await form.locator('textarea[name="rationale"]').fill('Contexto preservado.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect(form.getByRole('button', { name: 'Recarregar e conferir' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Solicitar aprovação' })).toBeDisabled();
  expect(calls.filter((call) => call.path === 'approvals/request')).toHaveLength(1);
  // Sessão expirada: recusa explícita, nada registrado, texto preservado e caminho para entrar.
  mode = 'session';
  await page.reload();
  await form.getByLabel(/Ana Lima/).check();
  await form.locator('textarea[name="rationale"]').fill('Contexto preservado.');
  await form.getByRole('button', { name: 'Solicitar aprovação' }).click();
  await expect(form.getByRole('alert').filter({ hasText: 'Sua sessão expirou e nada foi registrado' })).toBeVisible();
  await expect(form.getByRole('link', { name: 'Entrar em outra aba' })).toHaveAttribute('target', '_blank');
  await expect(form.locator('textarea[name="rationale"]')).toHaveValue('Contexto preservado.');
  await expect(form.getByRole('button', { name: 'Solicitar aprovação' })).toBeEnabled();
});

test('RFQ: o módulo de políticas só carrega ao abrir aprovação; falha do chunk fica visível', async ({ page }) => {
  await mockSession(page);
  const chunks=[];
  const profile=JSON.parse(readFileSync(new URL('../../reports/bundle-profile.json',import.meta.url),'utf8'));
  const policyChunk=profile.chunks.find(chunk=>chunk.modules.some(module=>module.source==='finance/src/views/policy.js'));
  expect(policyChunk).toBeTruthy();
  await page.route(`**/${policyChunk.file}`, route=>{chunks.push(route.request().url());return route.abort('failed');});
  await page.goto(`/finance/rfq.html?id=${RFQ}`);
  await expect(page.getByRole('tab',{name:/Aprovações/})).toBeVisible();
  expect(chunks).toHaveLength(0);
  await page.getByRole('tab',{name:/Aprovações/}).click();
  await expect(page.getByText('Não conseguimos carregar as etapas de aprovação')).toBeVisible();
  // O navegador guarda a falha do módulo: a ação oferecida é recarregar, sem
  // expor a URL do chunk nem prometer nova tentativa que falharia de novo.
  await expect(page.getByRole('button',{name:'Recarregar a página'})).toBeVisible();
  await expect(page.getByText(/dynamically|assets\//)).toHaveCount(0);
  expect(chunks.length).toBeGreaterThan(0);
  await noHorizontalOverflow(page);
});

test('modelo de avaliação: critérios em linhas, a partir da versão vigente, sem formato para decorar', async ({ page }) => {
  await mockSession(page);
  let saved = null;
  await page.route('**/api/finance/scorecard-templates**', (route) => {
    if (route.request().method() === 'POST') { saved = JSON.parse(route.request().postData()); return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 't2' }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [TEMPLATE], notice: 'Critérios e pesos são da sua empresa.' }) });
  });
  await page.goto('/finance/settings.html#scorecards');
  const box = page.locator('#scorecards');
  await expect(box.getByText('Relacionamento bancário (v2)')).toBeVisible();
  await box.getByText('Nova versão ou outro modelo').click();
  // A versão vigente é o ponto de partida: nada para copiar ou redigitar.
  const rows = box.locator('.criteria-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByLabel('Critério')).toHaveValue('Prazo de resposta');
  await expect(rows.nth(1).getByLabel('Nota')).toHaveValue('10');
  await expect(box.getByRole('status')).toContainText('Pesos somam 100.');

  await box.getByRole('button', { name: 'Adicionar critério' }).click();
  await expect(rows.nth(2).getByLabel('Critério')).toBeFocused();
  // Critério sem peso não sai da tela; o campo que falta recebe o foco.
  await rows.nth(2).getByLabel('Critério').fill('Atendimento');
  await box.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(rows.nth(2).getByLabel('Peso')).toBeFocused();
  await rows.nth(2).getByLabel('Peso').fill('12.5');
  await expect(box.getByRole('status')).toContainText('Pesos somam 112,5.');
  await box.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText('O critério "Atendimento" aparece mais de uma vez.')).toBeVisible();
  expect(saved).toBeNull();

  await rows.nth(2).getByLabel('Critério').fill('Qualidade da implantação');
  await rows.nth(0).getByRole('button', { name: 'Remover' }).click();
  await expect(rows).toHaveCount(2);
  await noHorizontalOverflow(page);
  await box.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText('Modelo salvo.')).toBeVisible();
  expect(saved.template_key).toBe('relacionamento_bancario');
  expect(saved.criteria).toEqual([
    { key: 'prazo_de_resposta', label: 'Prazo de resposta', weight: 40, scale_max: 10 },
    { key: 'qualidade_da_implantacao', label: 'Qualidade da implantação', weight: 12.5, scale_max: 5 }
  ]);
});
